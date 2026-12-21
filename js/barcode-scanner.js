import { BarcodeEngine } from './barcode-engine.js';
import { validateIndiaPostBarcode } from './india-post-validator.js';

const DUPLICATE_COOLDOWN_MS = 2000;
const CODE39_CONFIRM_WINDOW_MS = 1200;

let initialized = false;
let isOpen = false;
let mode = 'batch';
let sortMode = 'serial';
let lastAddedCode = '';
let camClosedByUser = false;
let batchItems = [];
let singleItem = null;
let existingCodes = new Set();
let historyMap = new Map();
let batchTitle = '';
let onApplyCallback = null;

let engine = null;
let audioCtx = null;
let toastTimer = 0;
let flashTimer = 0;
let pendingConfirm = { code: '', at: 0 };
const recentCodeMap = new Map();

const el = {};

function bindDomRefs() {
  const ids = [
    'barcodeScannerModal',
    'bsBatchPill',
    'bsCloseBtn',
    'bsModeBatch',
    'bsModeSingle',
    'bsViewport',
    'bsVideo',
    'bsIdleOverlay',
    'bsIdleText',
    'bsFlash',
    'bsStatus',
    'bsStatusText',
    'bsBtnTorch',
    'bsBtnZoom',
    'bsBtnLens',
    'bsBtnPhoto',
    'bsBtnToggleCam',
    'bsPhotoInput',
    'bsDiagToggle',
    'bsDiagPanel',
    'bsDiagEngine',
    'bsDiagRes',
    'bsDiagCam',
    'bsDiagRaw',
    'bsScanListWrap',
    'bsScanCount',
    'bsSortToggle',
    'bsEmptyState',
    'bsScanList',
    'bsSinglePreview',
    'bsSingleCode',
    'bsSingleMeta',
    'bsSingleRescan',
    'bsDiscardBar',
    'bsDiscardText',
    'bsBtnDiscardCancel',
    'bsBtnDiscardConfirm',
    'bsBtnCancel',
    'bsBtnApply',
    'bsToast'
  ];
  ids.forEach((id) => {
    el[id] = document.getElementById(id);
  });
  el.bsShell = el.barcodeScannerModal?.querySelector('.bs-shell') || null;
  el.bsListScroll = el.bsScanListWrap?.querySelector('.bs-list-scroll') || null;
}

function classifyPostageBucket(code) {
  return code.startsWith('C') || code.startsWith('R') ? 'R Parcel' : 'Speed';
}

function unlockAudio() {
  const Ctx = window.AudioContext || window.webkitAudioContext;
  if (!Ctx) return;
  if (!audioCtx) audioCtx = new Ctx();
  if (audioCtx.state === 'suspended') {
    audioCtx.resume().catch(() => {});
  }
}

function beep(type = 'ok') {
  if (!audioCtx || audioCtx.state !== 'running') return;
  const now = audioCtx.currentTime;
  const osc = audioCtx.createOscillator();
  const gain = audioCtx.createGain();
  osc.connect(gain);
  gain.connect(audioCtx.destination);
  if (type === 'ok') {
    osc.type = 'sine';
    osc.frequency.setValueAtTime(1040, now);
    gain.gain.setValueAtTime(0.14, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.11);
    osc.start(now);
    osc.stop(now + 0.12);
  } else {
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(320, now);
    gain.gain.setValueAtTime(0.14, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.18);
    osc.start(now);
    osc.stop(now + 0.19);
  }
}

function vibrate(pattern) {
  if (typeof navigator.vibrate === 'function') {
    navigator.vibrate(pattern);
  }
}

function flash(kind) {
  clearTimeout(flashTimer);
  el.bsFlash.classList.remove('is-ok', 'is-warn');
  void el.bsFlash.offsetWidth;
  el.bsFlash.classList.add(kind === 'ok' ? 'is-ok' : 'is-warn');
  flashTimer = setTimeout(() => {
    el.bsFlash.classList.remove('is-ok', 'is-warn');
  }, 190);
}

function showLocalToast(msg) {
  clearTimeout(toastTimer);
  el.bsToast.textContent = msg;
  el.bsToast.classList.remove('hidden');
  toastTimer = setTimeout(() => {
    el.bsToast.classList.add('hidden');
  }, 2400);
}

function setStatus(text, tone = 'idle') {
  el.bsStatusText.textContent = text;
  el.bsStatus.dataset.tone = tone;
}

function updateDiag(info = {}) {
  if (info.engine) el.bsDiagEngine.textContent = info.engine;
  if (info.resolution) el.bsDiagRes.textContent = info.resolution;
  if (info.camera) el.bsDiagCam.textContent = info.camera;
  if (info.raw) el.bsDiagRaw.textContent = info.raw;
}

function applyCameraUI(running, caps = {}, idleMsg = 'Tap to resume camera') {
  el.bsIdleOverlay.classList.toggle('hidden', running);
  el.bsIdleText.textContent = idleMsg;
  el.bsBtnTorch.disabled = !running || !caps.supportsTorch;
  el.bsBtnTorch.classList.remove('is-on');
  el.bsBtnZoom.disabled = !running || !caps.supportsZoom;
  el.bsBtnZoom.textContent = '1x';
  el.bsBtnZoom.classList.remove('is-on');
  el.bsBtnLens.classList.toggle('hidden', !running || !caps.hasMultipleRear);

  if (el.bsBtnToggleCam) {
    el.bsBtnToggleCam.textContent = running ? 'Close Cam' : 'Open Camera';
    el.bsBtnToggleCam.classList.toggle('is-cam-stop', running);
    el.bsBtnToggleCam.classList.toggle('is-cam-open', !running);
  }
  el.bsShell?.classList.toggle('is-cam-closed', !running && camClosedByUser);
}

async function startCamera() {
  if (!isOpen) return;
  camClosedByUser = false;
  el.bsShell?.classList.remove('is-cam-closed');
  unlockAudio();
  setStatus('Opening camera', 'active');
  try {
    const caps = await engine.start();
    if (!caps || !isOpen) return;
    applyCameraUI(true, caps);
    setStatus('Ready. Point at an India Post barcode sticker', 'active');
  } catch (err) {
    applyCameraUI(false, {}, 'Tap to retry camera');
    setStatus(err.message || 'Could not start camera', 'error');
  }
}

function stopCamera(idleMsg = 'Tap to resume camera', collapse = false) {
  camClosedByUser = collapse;
  engine?.stop();
  applyCameraUI(false, {}, idleMsg);
}

function updateApplyButton() {
  if (mode === 'single') {
    el.bsBtnApply.disabled = !singleItem;
    el.bsBtnApply.textContent = singleItem ? 'Add 1 Barcode' : 'Add Barcode';
    return;
  }
  const n = batchItems.length;
  el.bsBtnApply.disabled = n === 0;
  el.bsBtnApply.textContent = n === 0 ? 'Add Barcodes' : n === 1 ? 'Add 1 Barcode' : `Add ${n} Barcodes`;
}

function setMode(nextMode) {
  mode = nextMode;
  const isBatch = mode === 'batch';
  el.bsModeBatch.classList.toggle('is-active', isBatch);
  el.bsModeSingle.classList.toggle('is-active', !isBatch);
  el.bsModeBatch.setAttribute('aria-selected', String(isBatch));
  el.bsModeSingle.setAttribute('aria-selected', String(!isBatch));
  el.bsScanListWrap.classList.toggle('hidden', !isBatch);
  el.bsSinglePreview.classList.toggle('hidden', isBatch);
  updateApplyButton();

  if (isOpen) {
    if (isBatch && !engine.running && !camClosedByUser) {
      startCamera();
    } else if (!isBatch && singleItem && engine.running) {
      stopCamera('Captured. Tap Rescan for another', false);
    }
  }
}

function renderSinglePreview() {
  if (!singleItem) {
    el.bsSingleCode.textContent = 'Waiting for scan';
    el.bsSingleMeta.textContent = 'Point camera at a barcode sticker';
    el.bsSingleRescan.classList.add('hidden');
    return;
  }
  const extra = singleItem.historySom ? ` | Also in SOM #${singleItem.historySom}` : '';
  el.bsSingleCode.textContent = singleItem.code;
  el.bsSingleMeta.textContent = `${singleItem.bucket} | ${singleItem.format.toUpperCase()} | ${singleItem.scannedAt}${extra}`;
  el.bsSingleRescan.classList.remove('hidden');
}

function getDisplayedBatchItems() {
  if (sortMode === 'serial') {
    return [...batchItems].sort((a, b) => a.code.localeCompare(b.code));
  }
  return batchItems;
}

function updateSortButton() {
  if (!el.bsSortToggle) return;
  el.bsSortToggle.textContent = sortMode === 'serial' ? 'Sort: Serial ↑' : 'Sort: Scan Order';
}

function renderBatch(scrollToLatest = false) {
  const items = getDisplayedBatchItems();
  const count = items.length;
  el.bsScanCount.textContent = String(count);
  updateSortButton();
  el.bsEmptyState.classList.toggle('hidden', count > 0);
  el.bsScanList.innerHTML = '';

  const frag = document.createDocumentFragment();
  items.forEach((item, idx) => {
    const li = document.createElement('li');
    li.className = item.code === lastAddedCode ? 'bs-scan-item is-latest' : 'bs-scan-item';

    const numEl = document.createElement('span');
    numEl.className = 'bs-item-num';
    numEl.textContent = String(idx + 1);

    const main = document.createElement('div');
    main.className = 'bs-item-main';

    const topRow = document.createElement('div');
    topRow.className = 'bs-item-top';

    const codeEl = document.createElement('span');
    codeEl.className = 'bs-item-code';
    codeEl.textContent = item.code;

    const tagEl = document.createElement('span');
    tagEl.className = `bs-item-tag ${item.bucket === 'R Parcel' ? 'is-reg' : 'is-speed'}`;
    tagEl.textContent = item.bucket;

    topRow.append(codeEl, tagEl);

    const metaEl = document.createElement('div');
    metaEl.className = 'bs-item-meta';
    metaEl.textContent = `${item.format.toUpperCase()} | ${item.scannedAt}`;

    main.append(topRow, metaEl);

    if (item.historySom) {
      const warnEl = document.createElement('div');
      warnEl.className = 'bs-item-warn';
      warnEl.textContent = `Also in SOM #${item.historySom}`;
      main.appendChild(warnEl);
    }

    const removeBtn = document.createElement('button');
    removeBtn.className = 'bs-item-remove';
    removeBtn.type = 'button';
    removeBtn.setAttribute('aria-label', `Remove ${item.code}`);
    removeBtn.textContent = '×';
    removeBtn.addEventListener('click', () => {
      if (lastAddedCode === item.code) lastAddedCode = '';
      batchItems = batchItems.filter((row) => row.code !== item.code);
      renderBatch(false);
      updateApplyButton();
    });

    li.append(numEl, main, removeBtn);
    frag.appendChild(li);
  });
  el.bsScanList.appendChild(frag);
  updateApplyButton();

  if (scrollToLatest && el.bsListScroll) {
    if (sortMode === 'scan') {
      el.bsListScroll.scrollTop = el.bsListScroll.scrollHeight;
    } else {
      el.bsScanList.querySelector('.is-latest')?.scrollIntoView({ block: 'nearest' });
    }
  }
}

function handleDecodedRead({ rawValue, format, source }) {
  if (!isOpen) return;
  const result = validateIndiaPostBarcode(rawValue, { requireIN: true });
  updateDiag({
    raw: result.valid
      ? `${result.code} (${format}) - Valid`
      : `${rawValue} (${format}) - ${result.reason}`
  });

  if (!result.valid) {
    if (source === 'photo') {
      flash('warn');
      beep('warn');
      setStatus(`Rejected: ${result.reason}`, 'warn');
    }
    return;
  }

  const now = Date.now();

  if (source === 'video' && format !== 'code_128') {
    const isMatch =
      pendingConfirm.code === result.code &&
      now - pendingConfirm.at <= CODE39_CONFIRM_WINDOW_MS;
    if (!isMatch) {
      pendingConfirm = { code: result.code, at: now };
      return;
    }
    pendingConfirm = { code: '', at: 0 };
  }

  const prevAt = recentCodeMap.get(result.code) || 0;
  if (source === 'video' && now - prevAt < DUPLICATE_COOLDOWN_MS) {
    return;
  }
  recentCodeMap.set(result.code, now);

  if (existingCodes.has(result.code)) {
    flash('warn');
    beep('warn');
    vibrate([60, 50, 60]);
    const label = batchTitle ? `${batchTitle}` : 'this batch';
    setStatus(`Already in ${label}: ${result.code}`, 'warn');
    showLocalToast(`Already in ${label}: ${result.code}`);
    return;
  }

  const historySom = historyMap.get(result.code) || '';
  const entry = {
    code: result.code,
    bucket: classifyPostageBucket(result.code),
    format,
    historySom,
    scannedAt: new Date().toLocaleTimeString('en-IN', {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: true
    })
  };

  if (mode === 'single') {
    singleItem = entry;
    renderSinglePreview();
    updateApplyButton();
    flash('ok');
    beep('ok');
    vibrate(60);
    setStatus(
      historySom
        ? `Captured ${entry.code} (also in SOM #${historySom})`
        : `Captured ${entry.code} (${entry.bucket})`,
      historySom ? 'warn' : 'ok'
    );
    if (historySom) showLocalToast(`Note: also in SOM #${historySom}`);
    if (source === 'video') stopCamera('Captured. Tap Rescan for another');
    return;
  }

  if (batchItems.some((item) => item.code === entry.code)) {
    flash('warn');
    beep('warn');
    vibrate([60, 50, 60]);
    setStatus(`Duplicate ignored: ${entry.code}`, 'warn');
    showLocalToast(`Already scanned: ${entry.code}`);
    return;
  }

  batchItems.push(entry);
  lastAddedCode = entry.code;
  renderBatch(true);
  flash('ok');
  beep('ok');
  vibrate(50);
  if (historySom) {
    setStatus(`Added ${entry.code} (also in SOM #${historySom})`, 'warn');
    showLocalToast(`Note: also in SOM #${historySom}`);
  } else {
    setStatus(`Added ${entry.code} (${entry.bucket})`, 'ok');
  }
}

function closeModal() {
  isOpen = false;
  camClosedByUser = false;
  engine.stop();
  applyCameraUI(false, {}, 'Camera stopped');
  el.bsDiscardBar.classList.add('hidden');
  el.barcodeScannerModal.classList.add('hidden');
  onApplyCallback = null;
  existingCodes = new Set();
  historyMap = new Map();
}

function requestClose() {
  if (!isOpen) return;
  const count = mode === 'batch' ? batchItems.length : singleItem ? 1 : 0;
  if (count > 0) {
    el.bsDiscardText.textContent =
      count === 1 ? 'Discard 1 scanned barcode?' : `Discard ${count} scanned barcodes?`;
    el.bsDiscardBar.classList.remove('hidden');
    return;
  }
  closeModal();
}

function applyAndClose() {
  const codes =
    mode === 'single'
      ? singleItem
        ? [singleItem.code]
        : []
      : getDisplayedBatchItems().map((item) => item.code);

  if (!codes.length) return;
  const cb = onApplyCallback;
  closeModal();
  if (typeof cb === 'function') cb(codes);
}

function ensureInit() {
  if (initialized) return;
  bindDomRefs();
  if (!el.barcodeScannerModal) return;

  engine = new BarcodeEngine(el.bsVideo, {
    onResult: handleDecodedRead,
    onStatus: setStatus,
    onDiag: updateDiag
  });

  el.bsCloseBtn.addEventListener('click', requestClose);
  el.bsBtnCancel.addEventListener('click', requestClose);
  el.bsBtnDiscardCancel.addEventListener('click', () => {
    el.bsDiscardBar.classList.add('hidden');
  });
  el.bsBtnDiscardConfirm.addEventListener('click', closeModal);
  el.bsBtnApply.addEventListener('click', applyAndClose);

  el.bsModeBatch.addEventListener('click', () => setMode('batch'));
  el.bsModeSingle.addEventListener('click', () => setMode('single'));

  el.bsViewport.addEventListener('click', () => {
    if (!isOpen) return;
    if (engine.running) {
      engine.pulseFocus();
    } else {
      startCamera();
    }
  });

  el.bsSingleRescan.addEventListener('click', () => {
    singleItem = null;
    renderSinglePreview();
    updateApplyButton();
    startCamera();
  });

  el.bsBtnTorch.addEventListener('click', async () => {
    try {
      const next = !engine.torchEnabled;
      await engine.setTorch(next);
      el.bsBtnTorch.classList.toggle('is-on', next);
    } catch (_) {
      showLocalToast('Torch unavailable on this camera');
    }
  });

  el.bsBtnZoom.addEventListener('click', async () => {
    try {
      const level = await engine.toggleZoom();
      el.bsBtnZoom.textContent = Number.isInteger(level) ? `${level}x` : `${level.toFixed(1)}x`;
      el.bsBtnZoom.classList.toggle('is-on', level > 1.2);
    } catch (_) {
      showLocalToast('Zoom unavailable on this camera');
    }
  });

  el.bsBtnLens.addEventListener('click', async () => {
    try {
      setStatus('Switching camera', 'active');
      const caps = await engine.switchCamera();
      if (caps) {
        applyCameraUI(true, caps);
        setStatus('Camera switched', 'active');
      }
    } catch (err) {
      setStatus(err.message || 'Camera switch failed', 'error');
    }
  });

  el.bsBtnPhoto.addEventListener('click', () => {
    unlockAudio();
    el.bsPhotoInput.value = '';
    el.bsPhotoInput.click();
  });

  el.bsPhotoInput.addEventListener('change', async (ev) => {
    const file = ev.target.files?.[0];
    if (!file || !isOpen) return;
    stopCamera('Tap to resume camera', camClosedByUser);
    setStatus('Reading photo', 'active');
    try {
      const reads = await engine.decodeImageFile(file);
      if (!reads.length) {
        setStatus('No Code 128 or Code 39 barcode found in photo', 'warn');
        updateDiag({ raw: 'Photo: no barcode detected' });
        return;
      }
      const validOne = reads.find((r) => validateIndiaPostBarcode(r.rawValue).valid);
      handleDecodedRead({ ...(validOne || reads[0]), source: 'photo' });
    } catch (err) {
      setStatus(err.message || 'Could not decode photo', 'error');
    }
  });

  el.bsBtnToggleCam.addEventListener('click', () => {
    if (!isOpen) return;
    if (engine.running) {
      const count = mode === 'batch' ? batchItems.length : singleItem ? 1 : 0;
      stopCamera('Camera closed', true);
      setStatus(
        count > 0
          ? `Camera closed. Review ${count} barcode${count === 1 ? '' : 's'} below`
          : 'Camera closed',
        'idle'
      );
    } else {
      startCamera();
    }
  });

  el.bsSortToggle.addEventListener('click', () => {
    sortMode = sortMode === 'serial' ? 'scan' : 'serial';
    renderBatch(false);
  });

  el.bsDiagToggle.addEventListener('click', () => {
    const open = el.bsDiagPanel.classList.toggle('hidden') === false;
    el.bsDiagToggle.setAttribute('aria-expanded', String(open));
  });

  document.addEventListener('visibilitychange', () => {
    if (document.hidden && isOpen && engine.running) {
      stopCamera('Paused. Tap to resume camera');
    }
  });

  document.addEventListener('keydown', (ev) => {
    if (ev.key === 'Escape' && isOpen) {
      requestClose();
    }
  });

  window.addEventListener('beforeunload', () => engine?.stop());
  initialized = true;
}

window.BarcodeScanner = {
  open(options = {}) {
    ensureInit();
    if (!el.barcodeScannerModal) return;

    batchItems = [];
    singleItem = null;
    sortMode = 'serial';
    lastAddedCode = '';
    camClosedByUser = false;
    el.bsShell?.classList.remove('is-cam-closed');
    recentCodeMap.clear();
    pendingConfirm = { code: '', at: 0 };

    batchTitle = options.title || '';
    existingCodes = new Set(
      (options.existingCodes || []).map((c) => String(c).trim().toUpperCase()).filter(Boolean)
    );
    historyMap = options.historyMap instanceof Map ? options.historyMap : new Map();
    onApplyCallback = typeof options.onApply === 'function' ? options.onApply : null;

    el.bsBatchPill.textContent = batchTitle;
    el.bsBatchPill.classList.toggle('hidden', !batchTitle);
    el.bsDiagRaw.textContent = 'None yet';
    el.bsDiagPanel.classList.add('hidden');
    el.bsDiagToggle.setAttribute('aria-expanded', 'false');
    el.bsDiscardBar.classList.add('hidden');

    renderBatch();
    renderSinglePreview();
    setMode(options.mode === 'single' ? 'single' : 'batch');

    isOpen = true;
    el.barcodeScannerModal.classList.remove('hidden');
    startCamera();
  },
  close: closeModal
};