import { DocCaptureStore } from './doc-capture-store.js';

const CAMERA_PREF_KEY = 'vhse_postal_scanner_cam_v1';
const MAX_FILES = 30;

let initialized = false;
let isOpen = false;
let mode = 'review'; // 'capture' | 'review'
let contextKind = 'stage1'; // 'stage1' | 'pickup' | 'task'
let contextTaskId = '';
let contextIsEnquiry = false;
let contextLabel = '';
let items = [];
let activeFileIdx = 0;
let activePageIdx = 0;
let replaceTarget = null; // { fileIdx, pageIdx } | null
let addPageTargetIdx = null; // number | null
let isCapturing = false;
let sessionUndoStack = []; // [{ docFileId, scanId, createdRow }]
let captureColorMode = 'color';
let previewBw = false;

let stream = null;
let track = null;
let videoDevices = [];
let currentDeviceIdx = 0;
let torchOn = false;
let zoomOn = false;
let camSessionToken = 0;

let previewUrl = '';
let thumbUrls = [];
let fetchSeq = 0;
let viewZoom = 1;
let panX = 0;
let panY = 0;
let dragging = false;
let dragStartX = 0;
let dragStartY = 0;
let dragOriginX = 0;
let dragOriginY = 0;
let toastTimer = 0;
let flashTimer = 0;
let taskSaveTimer = 0;

const el = {};

function isMobileViewport() {
  return window.innerWidth <= 540 || /Android|iPhone|iPad|iPod/i.test(navigator.userAgent);
}

function normalizeItem(raw, fallbackNature = 'File') {
  const scans = Array.isArray(raw?.scans) ? raw.scans.filter((s) => s && s.scanId) : [];
  return {
    nature: String(raw?.nature || fallbackNature).trim() || fallbackNature,
    number: String(raw?.number || '').trim(),
    date: String(raw?.date || '').trim(),
    description: String(raw?.description || '').trim(),
    docFileId: String(raw?.docFileId || (scans.length ? DocCaptureStore.makeFileId() : '')),
    scans,
    retained: Boolean(raw?.retained),
    scanDeleted: Boolean(raw?.scanDeleted)
  };
}

function isRowEmpty(it) {
  return !it.number && !it.date && !it.description && (!it.scans || it.scans.length === 0);
}

function isFileComplete(it) {
  return Boolean(it && it.number.trim() && it.description.trim());
}

function isScanSharedByOtherTask(scanId, currentTaskId) {
  if (!scanId || typeof AppStore === 'undefined' || !Array.isArray(AppStore.deliveries)) return false;
  return AppStore.deliveries.some((t) => {
    if (String(t.Task_ID) === String(currentTaskId)) return false;
    try {
      const arr = JSON.parse(t.Items_JSON || '[]');
      return Array.isArray(arr) && arr.some((it) => Array.isArray(it?.scans) && it.scans.some((s) => s && s.scanId === scanId));
    } catch (_) {
      return false;
    }
  });
}

function getStage1DefaultNature() {
  return document.getElementById('dNature')?.value.trim() || 'File';
}

function getStage1ScopeLabel() {
  const dir = DeliveryModule?.currentTask?.Direction || 'Outward';
  if (dir === 'Outward') return 'Delivery';
  if (dir === 'Round-Trip') return 'Round-Trip';
  if (dir === 'Enquiry') return 'Enquiry Ref';
  return 'Collection';
}

function toast(msg) {
  clearTimeout(toastTimer);
  el.dcToast.textContent = msg;
  el.dcToast.classList.remove('hidden');
  toastTimer = setTimeout(() => el.dcToast.classList.add('hidden'), 2400);
}

/* =========================================================
   CAMERA MANAGER (REUSES SAVED camera 0 PREFERENCE)
   ========================================================= */
function loadSavedCam() {
  try {
    const raw = localStorage.getItem(CAMERA_PREF_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch (_) {
    return null;
  }
}

function saveCamPref(dev) {
  if (!dev?.deviceId) return;
  try {
    localStorage.setItem(CAMERA_PREF_KEY, JSON.stringify({ deviceId: dev.deviceId, label: dev.label || '' }));
  } catch (_) {}
}

function getCaps() {
  if (!track || typeof track.getCapabilities !== 'function') return {};
  try {
    return track.getCapabilities() || {};
  } catch (_) {
    return {};
  }
}

async function refreshRearCameras() {
  try {
    const devices = await navigator.mediaDevices.enumerateDevices();
    const vids = devices.filter((d) => d.kind === 'videoinput');
    const rear = vids.filter((d) => /back|rear|environment/i.test(d.label));
    videoDevices = rear.length >= 2 ? rear : vids;
    const activeId = track?.getSettings?.().deviceId;
    const idx = videoDevices.findIndex((d) => d.deviceId === activeId);
    if (idx >= 0) currentDeviceIdx = idx;
  } catch (_) {
    videoDevices = [];
  }
}

function pickPreferredRearCamera(saved, activeId, caps) {
  if (videoDevices.length < 2) return null;
  if (saved) {
    const byId = videoDevices.find((d) => d.deviceId === saved.deviceId);
    if (byId && byId.deviceId !== activeId) return byId;
    if (saved.label) {
      const byLabel = videoDevices.find((d) => d.label === saved.label);
      if (byLabel && byLabel.deviceId !== activeId) return byLabel;
    }
    if (byId || (saved.label && videoDevices.some((d) => d.label === saved.label))) return null;
  }
  const activeLabel = track?.label || '';
  const hasMainCaps = Boolean(caps.torch && caps.focusMode?.includes('continuous'));
  if (/\bcamera\s*0\b/i.test(activeLabel) || hasMainCaps) return null;
  const cam0 = videoDevices.find((d) => /\bcamera\s*0\b/i.test(d.label));
  if (cam0 && cam0.deviceId !== activeId) return cam0;
  return null;
}

function stopCameraTracks() {
  if (stream) {
    stream.getTracks().forEach((t) => t.stop());
    stream = null;
  }
  track = null;
  if (el.dcVideo) el.dcVideo.srcObject = null;
}

function stopCamera(msg = 'Tap here to start camera') {
  camSessionToken += 1;
  stopCameraTracks();
  torchOn = false;
  zoomOn = false;
  if (el.dcIdleOverlay) {
    el.dcIdleText.textContent = msg;
    el.dcIdleOverlay.classList.remove('hidden');
  }
  if (el.dcBtnTorch) {
    el.dcBtnTorch.disabled = true;
    el.dcBtnTorch.classList.remove('is-on');
  }
  if (el.dcBtnZoom) {
    el.dcBtnZoom.disabled = true;
    el.dcBtnZoom.textContent = '1x';
    el.dcBtnZoom.classList.remove('is-on');
  }
  if (el.dcBtnLens) el.dcBtnLens.classList.add('hidden');
}

async function startCamera(preferredDeviceId = null, skipAutoSwitch = false) {
  if (!isOpen || mode !== 'capture') return;
  const token = ++camSessionToken;
  stopCameraTracks();

  if (!navigator.mediaDevices?.getUserMedia) {
    stopCamera('Camera unavailable. Use Photo or Upload.');
    return;
  }

  el.dcIdleText.textContent = 'Opening camera';
  el.dcIdleOverlay.classList.remove('hidden');

  const saved = !preferredDeviceId && !skipAutoSwitch ? loadSavedCam() : null;
  const reqId = preferredDeviceId || saved?.deviceId || null;

  const openStream = (deviceId) =>
    navigator.mediaDevices.getUserMedia({
      audio: false,
      video: deviceId
        ? { deviceId: { exact: deviceId }, width: { ideal: 1920 }, height: { ideal: 1080 } }
        : { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 } }
    });

  let nextStream;
  try {
    nextStream = await openStream(reqId);
  } catch (_) {
    if (!preferredDeviceId && reqId) {
      try {
        nextStream = await openStream(null);
      } catch (__) {
        stopCamera('Camera blocked or busy. Use Photo or Upload.');
        return;
      }
    } else {
      stopCamera('Camera blocked or busy. Use Photo or Upload.');
      return;
    }
  }

  if (token !== camSessionToken || !isOpen || mode !== 'capture') {
    nextStream.getTracks().forEach((t) => t.stop());
    return;
  }

  stream = nextStream;
  track = nextStream.getVideoTracks()[0] || null;
  el.dcVideo.srcObject = nextStream;
  await el.dcVideo.play().catch(() => {});

  const caps = getCaps();
  if (track && caps.focusMode?.includes('continuous')) {
    track.applyConstraints({ advanced: [{ focusMode: 'continuous' }] }).catch(() => {});
  }
  await refreshRearCameras();

  if (!skipAutoSwitch) {
    const activeId = track?.getSettings?.().deviceId;
    const better = pickPreferredRearCamera(saved, activeId, caps);
    if (better) {
      saveCamPref(better);
      return startCamera(better.deviceId, true);
    }
  }

  torchOn = false;
  zoomOn = false;
  el.dcIdleOverlay.classList.add('hidden');
  el.dcBtnTorch.disabled = !caps.torch;
  el.dcBtnTorch.classList.remove('is-on');
  el.dcBtnZoom.disabled = !(caps.zoom && caps.zoom.max >= 1.8);
  el.dcBtnZoom.textContent = '1x';
  el.dcBtnZoom.classList.remove('is-on');
  el.dcBtnLens.classList.toggle('hidden', videoDevices.length < 2);
}

/* =========================================================
   PERSIST BACK TO FORM OR SAVED TASK
   ========================================================= */
function writeItemsToCurrentContext(pushRemote = false) {
  if (contextKind === 'stage1') {
    const countInp = document.getElementById('dItemCount');
    if (countInp) countInp.value = String(Math.max(1, items.length));
    const nats = new Set(items.map((it) => it.nature).filter(Boolean));
    if (items.length > 1 && nats.size > 1) {
      DeliveryModule.natureMode = 'Various';
    }
    DeliveryModule.renderDynamicItems(items);
    if (DeliveryModule.currentTask) {
      DeliveryModule.currentTask.Items_JSON = JSON.stringify(items);
      DeliveryModule.currentTask.Item_Count = items.length;
    }
    renderAllBars();
    return;
  }

  if (contextKind === 'pickup') {
    DeliveryModule.renderPickupItems(items);
    if (DeliveryModule.currentTask) {
      DeliveryModule.currentTask.Items_JSON = JSON.stringify(items);
      DeliveryModule.currentTask.Item_Count = items.length;
    }
    renderAllBars();
    return;
  }

  if (contextKind === 'task') {
    const t = AppStore.deliveries.find((x) => String(x.Task_ID) === String(contextTaskId));
    if (!t) return;
    t.Items_JSON = JSON.stringify(items);
    t.Item_Count = items.length;
    if ((t.Direction || 'Outward') !== 'Enquiry') {
      const primaryNat = (items[0] && items[0].nature) || t.Nature || 'File';
      t.Nature = primaryNat;
      t.Items_Summary = DeliveryModule.formatItemsSummary(items, primaryNat);
      t.Description = items.map((it) => it.description).filter(Boolean).join(' | ');
      const nats = new Set(items.map((it) => it.nature).filter(Boolean));
      t.Nature_Mode = items.length > 1 && nats.size > 1 ? 'Various' : t.Nature_Mode || 'Same';
    }
    DeliveryModule.upsertLocalTask(t);
    if (DeliveryModule.currentTask && String(DeliveryModule.currentTask.Task_ID) === String(t.Task_ID)) {
      DeliveryModule.currentTask = { ...t };
      if (DeliveryModule.isScheduledPickup(t)) DeliveryModule.renderPickupItems(items);
      else DeliveryModule.renderDynamicItems(items);
    }
    DeliveryModule.renderActiveTasks();
    DeliveryModule.renderUnreportedTasks();
    DeliveryModule.renderHistory();
    if (!document.getElementById('deliveryReportModal')?.classList.contains('hidden') && DeliveryModule._tdrContext) {
      DeliveryModule.openReportModal(DeliveryModule.inspectingTaskId || t.Task_ID);
    }
    renderAllBars();

    clearTimeout(taskSaveTimer);
    if (pushRemote) {
      AppStore.pushAction('saveDelivery', t);
    } else {
      taskSaveTimer = setTimeout(() => AppStore.pushAction('saveDelivery', t), 550);
    }
  }
}

function flushTaskSaveNow() {
  if (taskSaveTimer) {
    clearTimeout(taskSaveTimer);
    taskSaveTimer = 0;
    if (contextKind === 'task') {
      const t = AppStore.deliveries.find((x) => String(x.Task_ID) === String(contextTaskId));
      if (t) AppStore.pushAction('saveDelivery', t);
    }
  }
}

/* =========================================================
   CAPTURE & PAGE MUTATIONS
   ========================================================= */
function triggerFlash() {
  clearTimeout(flashTimer);
  el.dcFlash.classList.add('is-on');
  flashTimer = setTimeout(() => el.dcFlash.classList.remove('is-on'), 120);
  if (typeof navigator.vibrate === 'function') navigator.vibrate(35);
}

async function storeNewPageRecord(encoded, docFileId, pageIndex) {
  const scanId = DocCaptureStore.makeScanId();
  const createdAt = new Date().toISOString();
  await DocCaptureStore.saveLocalRecord({
    scanId,
    blob: encoded.blob,
    sizeKB: encoded.sizeKB,
    colorMode: encoded.colorMode,
    taskId: contextTaskId,
    docFileId,
    pageIndex,
    syncStatus: 'pending',
    driveFileId: '',
    createdAt
  });
  DocCaptureStore.syncPending();
  return {
    scanId,
    sizeKB: encoded.sizeKB,
    colorMode: encoded.colorMode,
    driveFileId: '',
    createdAt
  };
}

async function addCapturedEncodedPage(encoded, opts = {}) {
  const { asExtraPage = false, targetFileIdx = null } = opts;

  if (replaceTarget) {
    const f = items[replaceTarget.fileIdx];
    if (f) {
      if (!f.docFileId) f.docFileId = DocCaptureStore.makeFileId();
      const oldScan = f.scans[replaceTarget.pageIdx];
      const newMeta = await storeNewPageRecord(encoded, f.docFileId, replaceTarget.pageIdx);
      if (oldScan) {
        f.scans[replaceTarget.pageIdx] = newMeta;
        if (!isScanSharedByOtherTask(oldScan.scanId, contextTaskId)) {
          await DocCaptureStore.queueDelete(oldScan.scanId, oldScan.driveFileId);
        }
      } else {
        f.scans.push(newMeta);
      }
      f.scanDeleted = false;
      activeFileIdx = replaceTarget.fileIdx;
      activePageIdx = Math.min(replaceTarget.pageIdx, f.scans.length - 1);
      replaceTarget = null;
      writeItemsToCurrentContext(true);
      setMode('review');
      toast(`Replaced page on File ${activeFileIdx + 1}`);
      return;
    }
    replaceTarget = null;
  }

  let createdRow = false;
  let fIdx;
  const effectiveExtraIdx = asExtraPage
    ? (addPageTargetIdx !== null ? addPageTargetIdx : targetFileIdx)
    : addPageTargetIdx;

  if ((asExtraPage || addPageTargetIdx !== null) && items.length > 0) {
    fIdx = effectiveExtraIdx !== null
      ? Math.max(0, Math.min(effectiveExtraIdx, items.length - 1))
      : items.length - 1;
    const f = items[fIdx];
    if (!f.docFileId) f.docFileId = DocCaptureStore.makeFileId();
    const meta = await storeNewPageRecord(encoded, f.docFileId, f.scans.length);
    f.scans.push(meta);
    f.scanDeleted = false;
    activeFileIdx = fIdx;
    activePageIdx = f.scans.length - 1;
    addPageTargetIdx = null;
    sessionUndoStack.push({ docFileId: f.docFileId, scanId: meta.scanId, createdRow: false });
    writeItemsToCurrentContext(true);
    updateCaptureHud();
    toast(`Added Page ${f.scans.length} to File ${fIdx + 1}`);
    return;
  }

  // Reuse single blank placeholder row on first capture so Count stays exact
  if (items.length === 1 && isRowEmpty(items[0])) {
    const f = items[0];
    if (!f.docFileId) f.docFileId = DocCaptureStore.makeFileId();
    const meta = await storeNewPageRecord(encoded, f.docFileId, 0);
    f.scans = [meta];
    f.scanDeleted = false;
    fIdx = 0;
    createdRow = false;
    activeFileIdx = 0;
    activePageIdx = 0;
    sessionUndoStack.push({ docFileId: f.docFileId, scanId: meta.scanId, createdRow });
  } else {
    if (items.length >= MAX_FILES) {
      toast(`Maximum ${MAX_FILES} files per task reached.`);
      return;
    }
    const docFileId = DocCaptureStore.makeFileId();
    const meta = await storeNewPageRecord(encoded, docFileId, 0);
    const defaultNat = contextIsEnquiry ? 'File' : getStage1DefaultNature();
    items.push({
      nature: items[0]?.nature || defaultNat,
      number: '',
      date: '',
      description: '',
      docFileId,
      scans: [meta],
      retained: false,
      scanDeleted: false
    });
    fIdx = items.length - 1;
    createdRow = true;
    activeFileIdx = fIdx;
    activePageIdx = 0;
    sessionUndoStack.push({ docFileId, scanId: meta.scanId, createdRow });
  }

  writeItemsToCurrentContext(true);
  updateCaptureHud();
  toast(`Saved File ${fIdx + 1} (1 pg)`);
}

async function handleShutter(asExtraPage = false) {
  if (isCapturing) return;
  if (!stream || !el.dcVideo.videoWidth) {
    toast('Start camera first, or use Photo / Upload');
    return;
  }
  isCapturing = true;
  triggerFlash();
  try {
    const encoded = await DocCaptureStore.encodeSourceToBlob(
      el.dcVideo,
      el.dcVideo.videoWidth,
      el.dcVideo.videoHeight,
      captureColorMode
    );
    await addCapturedEncodedPage(encoded, { asExtraPage });
  } catch (_) {
    toast('Could not capture frame');
  } finally {
    isCapturing = false;
  }
}

async function handleUndoLast() {
  if (!sessionUndoStack.length) return;
  const last = sessionUndoStack.pop();
  const fIdx = items.findIndex((f) => f.docFileId === last.docFileId);
  if (fIdx >= 0) {
    const f = items[fIdx];
    const removed = f.scans.find((s) => s.scanId === last.scanId);
    f.scans = f.scans.filter((s) => s.scanId !== last.scanId);
    if (removed && !isScanSharedByOtherTask(removed.scanId, contextTaskId)) {
      await DocCaptureStore.queueDelete(removed.scanId, removed.driveFileId);
    }
    if (last.createdRow && !f.scans.length && !f.number && !f.description && items.length > 1) {
      items.splice(fIdx, 1);
    }
  }
  activeFileIdx = Math.max(0, Math.min(activeFileIdx, Math.max(0, items.length - 1)));
  activePageIdx = 0;
  addPageTargetIdx = null;
  writeItemsToCurrentContext(true);
  updateCaptureHud();
  toast('Undid last capture');
}

function getScannedFileCount() {
  return items.filter((f) => f.scans.length > 0).length;
}

function updateCaptureHud() {
  const total = items.length;
  const lastIdx = total - 1;
  const last = lastIdx >= 0 ? items[lastIdx] : null;
  const reuseBlank = total === 1 && isRowEmpty(items[0]);
  const armedIdx = addPageTargetIdx !== null && items[addPageTargetIdx] ? addPageTargetIdx : null;
  const armedFile = armedIdx !== null ? items[armedIdx] : null;

  el.dcReplaceBanner.classList.toggle('hidden', !replaceTarget);
  if (replaceTarget) {
    el.dcReplaceText.textContent = `Replacing page on File ${replaceTarget.fileIdx + 1}`;
  }
  el.dcCaptureBadge.textContent = replaceTarget
    ? 'Tap shutter to replace blurry page'
    : armedFile
      ? `Next shutter adds Page ${armedFile.scans.length + 1} to File ${armedIdx + 1}`
      : reuseBlank
        ? 'Next shutter saves File 1'
        : `Last: File ${total} (${last?.scans.length || 0} pg) • Next: File ${total + 1}`;
  el.dcLastFileLabel.textContent = reuseBlank
    ? 'No scans yet'
    : `File ${total}: ${last?.scans.length || 0} pg`;
  el.dcBtnAddPage.disabled = reuseBlank || Boolean(replaceTarget) || !last?.scans.length;
  el.dcBtnAddPage.classList.toggle('is-on', armedIdx !== null);
  el.dcBtnAddPage.textContent = armedIdx !== null ? 'Cancel +Pg' : '+ Page';
  el.dcBtnUndo.disabled = sessionUndoStack.length === 0;
  el.dcBtnGoReview.textContent = `Review (${getScannedFileCount()})`;
  el.dcBtnColor.textContent = captureColorMode === 'bw' ? 'B&W' : 'Color';
  el.dcBtnColor.classList.toggle('is-on', captureColorMode === 'bw');
  el.dcViewport.classList.toggle('is-bw', captureColorMode === 'bw');
}

/* =========================================================
   REVIEW MODE, ZOOM/PAN & DELETE LOCK
   ========================================================= */
function revokePreviewUrl() {
  if (previewUrl) {
    URL.revokeObjectURL(previewUrl);
    previewUrl = '';
  }
}

function resetZoom() {
  viewZoom = 1;
  panX = 0;
  panY = 0;
  applyImgTransform();
}

function applyImgTransform() {
  if (!el.dcPreviewImg) return;
  el.dcPreviewImg.style.transform = `translate(${panX}px, ${panY}px) scale(${viewZoom})`;
  el.dcZoomLabel.textContent = `${Math.round(viewZoom * 100)}%`;
  el.dcViewerStage.classList.toggle('is-zoomed', viewZoom > 1);
}

function updateDeleteLockUI(item) {
  if (!item) {
    el.dcBtnRetain.disabled = true;
    el.dcBtnDeleteScan.disabled = true;
    el.dcDeleteHint.textContent = '';
    return;
  }
  const hasImgs = item.scans.length > 0;
  const complete = isFileComplete(item);

  el.dcBtnRetain.disabled = !hasImgs;
  el.dcBtnRetain.classList.toggle('is-on', Boolean(item.retained));
  el.dcBtnRetain.textContent = item.retained ? 'Kept' : 'Keep';

  if (!hasImgs) {
    el.dcBtnDeleteScan.disabled = true;
    el.dcBtnDeleteScan.textContent = item.scanDeleted ? 'Scan Deleted' : 'No Scan';
    el.dcDeleteHint.textContent = item.scanDeleted
      ? 'Image deleted. Typed file details are safely kept.'
      : 'No image attached to this file yet.';
    el.dcDeleteHint.className = item.scanDeleted ? 'dc-delete-hint is-ready' : 'dc-delete-hint';
    return;
  }

  if (complete) {
    el.dcBtnDeleteScan.disabled = false;
    el.dcBtnDeleteScan.textContent = 'Delete Scan';
    el.dcDeleteHint.textContent = item.retained
      ? 'Marked Keep. You can still delete manually (keeps typed details).'
      : 'Ready. Deleting removes only the image; typed details stay safe.';
    el.dcDeleteHint.className = 'dc-delete-hint is-ready';
  } else {
    const missing = [];
    if (!item.number.trim()) missing.push('File No.');
    if (!item.description.trim()) missing.push('Description');
    el.dcBtnDeleteScan.disabled = true;
    el.dcBtnDeleteScan.textContent = 'Delete Locked';
    el.dcDeleteHint.textContent = `Enter ${missing.join(' & ')} to unlock delete. Use Replace for blurry shots.`;
    el.dcDeleteHint.className = 'dc-delete-hint';
  }
}

async function renderReviewImage(scanMeta) {
  revokePreviewUrl();
  const seq = ++fetchSeq;
  el.dcRetryFetchBtn.classList.add('hidden');

  if (!scanMeta) {
    el.dcPreviewImg.removeAttribute('src');
    el.dcPreviewImg.classList.add('hidden');
    const cur = items[activeFileIdx];
    el.dcViewerEmptyMsg.textContent = cur?.scanDeleted
      ? 'Scan deleted for this file. Typed details remain saved.'
      : 'No scan yet. Use Capture on mobile or Upload Images.';
    el.dcViewerEmpty.classList.remove('hidden');
    return;
  }

  el.dcPreviewImg.classList.add('hidden');
  el.dcViewerEmptyMsg.textContent = 'Loading scan...';
  el.dcViewerEmpty.classList.remove('hidden');

  const res = await DocCaptureStore.getBlobForScan(scanMeta);
  if (seq !== fetchSeq) return;

  if (res.blob) {
    previewUrl = URL.createObjectURL(res.blob);
    el.dcPreviewImg.src = previewUrl;
    el.dcPreviewImg.classList.remove('hidden');
    el.dcPreviewImg.classList.toggle('is-bw', previewBw);
    el.dcViewerEmpty.classList.add('hidden');
    return;
  }

  el.dcViewerEmptyMsg.textContent =
    res.reason === 'not_synced_yet'
      ? 'Waiting for upload from phone. Tap Sync on the phone, then Retry.'
      : res.reason === 'offline'
        ? 'Connect to Google Sheets (Settings) to load remote scans.'
        : 'Could not load image right now. Check connection and retry.';
  el.dcRetryFetchBtn.classList.remove('hidden');
  el.dcViewerEmpty.classList.remove('hidden');
}

function renderReview() {
  const count = items.length;
  if (!count) {
    renderReviewImage(null);
    el.dcPageStrip.innerHTML = '';
    el.dcFilePos.textContent = 'No files';
    el.dcFileStatusPill.textContent = 'Empty';
    el.dcFileStatusPill.className = 'dc-pill is-local';
    updateDeleteLockUI(null);
    updateFooter();
    return;
  }

  activeFileIdx = Math.max(0, Math.min(activeFileIdx, count - 1));
  const item = items[activeFileIdx];
  activePageIdx = Math.max(0, Math.min(activePageIdx, Math.max(0, item.scans.length - 1)));
  const scanMeta = item.scans[activePageIdx] || null;

  el.dcFilePos.textContent = `File ${activeFileIdx + 1} of ${count}`;
  el.dcBtnPrevFile.disabled = activeFileIdx === 0;
  el.dcBtnNextFile.disabled = activeFileIdx >= count - 1;

  const complete = isFileComplete(item);
  el.dcFileStatusPill.textContent = item.scans.length
    ? complete
      ? 'Details Done'
      : 'Pending'
    : complete
      ? 'Text Only'
      : 'No Scan';
  el.dcFileStatusPill.className = complete ? 'dc-pill is-ready' : item.scans.length ? 'dc-pill is-pending' : 'dc-pill is-local';

  resetZoom();
  renderReviewImage(scanMeta);

  const hasPage = Boolean(scanMeta);
  el.dcBtnZoomOut.disabled = !hasPage;
  el.dcBtnZoomIn.disabled = !hasPage;
  el.dcBtnRotate.disabled = !hasPage;
  el.dcBtnPreviewBw.disabled = !hasPage;
  el.dcBtnPreviewBw.classList.toggle('is-on', previewBw);
  el.dcBtnRetake.disabled = false;
  el.dcBtnRetake.textContent = hasPage ? 'Replace' : 'Add Scan';
  el.dcBtnAddMorePage.disabled = !hasPage;
  el.dcBtnRemovePage.disabled = item.scans.length <= 1;

  el.dcPageStrip.innerHTML = '';
  item.scans.forEach((s, idx) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = idx === activePageIdx ? 'dc-page-chip is-active' : 'dc-page-chip';
    btn.textContent = `Page ${idx + 1} (${s.sizeKB || 0} KB)`;
    btn.addEventListener('click', () => {
      activePageIdx = idx;
      renderReview();
    });
    el.dcPageStrip.appendChild(btn);
  });
  if (scanMeta) {
    const tag = document.createElement('span');
    tag.className = 'dc-sync-tag';
    tag.textContent = DocCaptureStore.getScanSyncLabel(scanMeta);
    el.dcPageStrip.appendChild(tag);
  }

  el.dcFieldDocType.disabled = false;
  el.dcFieldFileNo.disabled = false;
  el.dcFieldFileDate.disabled = false;
  el.dcFieldDesc.disabled = false;
  el.dcFieldDocType.value = item.nature || 'File';
  el.dcFieldFileNo.value = item.number || '';
  el.dcFieldFileDate.value = item.date || '';
  el.dcFieldDesc.value = item.description || '';

  updateDeleteLockUI(item);
  updateFooter();
}

function updateFooter() {
  const scannedCount = getScannedFileCount();
  const pending = items.filter((f) => f.scans.length > 0 && !isFileComplete(f)).length;
  const deletable = items.filter((f) => f.scans.length > 0 && isFileComplete(f) && !f.retained).length;

  el.dcBtnDeleteDone.disabled = deletable === 0;
  el.dcBtnDeleteDone.textContent = deletable ? `Delete Done (${deletable})` : 'Delete Done';

  if (!scannedCount) {
    el.dcFooterStatus.textContent = 'No scanned images attached yet';
  } else if (pending > 0) {
    el.dcFooterStatus.textContent = `${scannedCount} scanned file(s) • ${pending} pending details`;
  } else {
    el.dcFooterStatus.textContent = `${scannedCount} scanned file(s) • All details entered`;
  }
}

/* =========================================================
   INLINE SCAN BARS IN #dsub-entry
   ========================================================= */
function clearThumbUrls() {
  thumbUrls.forEach((u) => URL.revokeObjectURL(u));
  thumbUrls = [];
}

function getBarData(kind) {
  if (kind === 'pickup') return DeliveryModule.collectPickupItems().map((it) => normalizeItem(it));
  return DeliveryModule.collectDynamicItems().map((it) => normalizeItem(it));
}

function populateBarThumbAsync(imgEl, scanMeta) {
  DocCaptureStore.getLocalRecord(scanMeta.scanId).then((rec) => {
    if (rec?.blob && document.body.contains(imgEl)) {
      const url = URL.createObjectURL(rec.blob);
      thumbUrls.push(url);
      imgEl.src = url;
    }
  });
}

function renderInlineBar(containerEl, kind) {
  if (!containerEl || typeof DeliveryModule === 'undefined') return;
  const list = getBarData(kind);
  const scannedFiles = list.filter((it) => it.scans.length > 0);
  const pendingCount = scannedFiles.filter((it) => !isFileComplete(it)).length;

  containerEl.innerHTML = '';

  const top = document.createElement('div');
  top.className = 'dc-bar-top';

  const actions = document.createElement('div');
  actions.className = 'dc-bar-actions';

  const scanBtn = document.createElement('button');
  scanBtn.type = 'button';
  scanBtn.className = 'dc-scan-btn';
  scanBtn.textContent = isMobileViewport() ? 'Scan Files' : 'Upload / Review';
  scanBtn.addEventListener('click', () => {
    openFromForm(kind, isMobileViewport() ? 'capture' : 'review');
  });
  actions.appendChild(scanBtn);

  if (scannedFiles.length > 0) {
    const revBtn = document.createElement('button');
    revBtn.type = 'button';
    revBtn.className = 'dc-review-btn';
    revBtn.textContent = `Review (${scannedFiles.length})`;
    revBtn.addEventListener('click', () => {
      const firstPending = list.findIndex((it) => it.scans.length > 0 && !isFileComplete(it));
      openFromForm(kind, 'review', firstPending >= 0 ? firstPending : 0);
    });
    actions.appendChild(revBtn);
  }

  const meta = document.createElement('div');
  meta.className = 'dc-bar-meta';
  if (scannedFiles.length > 0) {
    const pill = document.createElement('span');
    pill.className = pendingCount > 0 ? 'dc-pill is-pending' : 'dc-pill is-ready';
    pill.textContent = pendingCount > 0 ? `${pendingCount} Pending` : 'All Ready';
    meta.appendChild(pill);
  } else {
    const pill = document.createElement('span');
    pill.className = 'dc-pill is-local';
    pill.textContent = 'Fast Entry';
    meta.appendChild(pill);
  }

  top.append(actions, meta);
  containerEl.appendChild(top);

  if (scannedFiles.length > 0 || list.some((it) => it.scanDeleted)) {
    const strip = document.createElement('div');
    strip.className = 'dc-thumb-strip';
    list.forEach((it, idx) => {
      if (!it.scans.length && !it.scanDeleted) return;
      const chip = document.createElement('button');
      chip.type = 'button';
      const done = isFileComplete(it);
      chip.className = `dc-thumb-chip ${done ? 'is-done' : 'is-pending'} ${it.scans.length ? '' : 'is-deleted'}`;

      if (it.scans.length) {
        const img = document.createElement('img');
        img.alt = `File ${idx + 1}`;
        chip.appendChild(img);
        populateBarThumbAsync(img, it.scans[0]);
      }

      const dot = document.createElement('span');
      dot.className = `dc-dot ${done ? 'is-done' : 'is-pending'}`;
      chip.appendChild(dot);

      const lbl = document.createElement('span');
      lbl.textContent = it.number ? it.number.slice(0, 12) : `F${idx + 1} (${it.scans.length}p)`;
      chip.appendChild(lbl);

      chip.addEventListener('click', () => openFromForm(kind, 'review', idx));
      strip.appendChild(chip);
    });
    containerEl.appendChild(strip);
  }
}

function renderAllBars() {
  if (!el.dcStage1Bar && !el.dcPickupBar && !el.dcEnquiryRefBar) return;
  clearThumbUrls();
  const dir = DeliveryModule?.currentTask?.Direction || 'Outward';
  renderInlineBar(el.dcStage1Bar, 'stage1');
  renderInlineBar(el.dcPickupBar, 'pickup');
  if (el.dcEnquiryRefBar) {
    const hasRef = dir === 'Enquiry' && DeliveryModule.getToggle('dEnquiryHasRefGroup') === 'Yes';
    el.dcEnquiryRefBar.classList.toggle('hidden', !hasRef);
    if (hasRef) renderInlineBar(el.dcEnquiryRefBar, 'stage1');
  }
}

/* =========================================================
   MODE & OPEN/CLOSE
   ========================================================= */
function setMode(nextMode) {
  mode = nextMode;
  const isCap = mode === 'capture';
  el.dcModeCapture.classList.toggle('is-active', isCap);
  el.dcModeReview.classList.toggle('is-active', !isCap);
  el.dcCapturePane.classList.toggle('hidden', !isCap);
  el.dcReviewPane.classList.toggle('hidden', isCap);

  if (isCap) {
    updateCaptureHud();
    startCamera();
  } else {
    stopCamera();
    renderReview();
  }
}

function openOverlay(initialMode, jumpIdx) {
  sessionUndoStack = [];
  replaceTarget = null;
  addPageTargetIdx = null;
  activeFileIdx = jumpIdx !== null ? jumpIdx : Math.max(0, items.length - 1);
  activePageIdx = 0;
  el.dcScopePill.textContent = contextLabel;
  isOpen = true;
  el.docCaptureModal.classList.remove('hidden');
  setMode(initialMode);
}

function openFromForm(kind, initialMode = 'review', jumpIdx = null) {
  ensureInit();
  if (!el.docCaptureModal || typeof DeliveryModule === 'undefined') return;
  contextKind = kind;
  contextTaskId = String(DeliveryModule.currentTask?.Task_ID || '');
  contextIsEnquiry = (DeliveryModule.currentTask?.Direction || 'Outward') === 'Enquiry';
  contextLabel = kind === 'pickup' ? 'Pickup' : getStage1ScopeLabel();

  const rawItems = kind === 'pickup'
    ? DeliveryModule.collectPickupItems()
    : DeliveryModule.collectDynamicItems();
  items = rawItems.map((it) => normalizeItem(it, contextIsEnquiry ? 'File' : getStage1DefaultNature()));
  if (!items.length) {
    items = [normalizeItem({}, contextIsEnquiry ? 'File' : getStage1DefaultNature())];
  }
  openOverlay(initialMode, jumpIdx);
}

function openForTask(taskId, initialMode = 'review', jumpIdx = null) {
  ensureInit();
  if (!el.docCaptureModal || typeof AppStore === 'undefined') return;
  const t = AppStore.deliveries.find((x) => String(x.Task_ID) === String(taskId));
  if (!t) return;

  contextKind = 'task';
  contextTaskId = String(t.Task_ID);
  contextIsEnquiry = (t.Direction || 'Outward') === 'Enquiry';
  contextLabel = t.Office_Name || (contextIsEnquiry ? 'Enquiry Ref' : 'Task');

  let parsed = [];
  try {
    parsed = JSON.parse(t.Items_JSON || '[]');
  } catch (_) {}
  if (!Array.isArray(parsed) || !parsed.length) {
    parsed = [{ nature: t.Nature || 'File', number: '', date: '', description: t.Description || '' }];
  }
  items = parsed.map((it) => normalizeItem(it, contextIsEnquiry ? 'File' : (t.Nature || 'File')));

  const firstPending = items.findIndex((it) => it.scans.length > 0 && !isFileComplete(it));
  const resolvedIdx = jumpIdx !== null ? jumpIdx : (firstPending >= 0 ? firstPending : 0);
  openOverlay(initialMode, resolvedIdx);
}

function closeModal() {
  if (!isOpen) return;
  flushTaskSaveNow();
  isOpen = false;
  replaceTarget = null;
  addPageTargetIdx = null;
  stopCamera();
  revokePreviewUrl();
  el.docCaptureModal.classList.add('hidden');
  renderAllBars();
}

/* =========================================================
   INIT & EVENT BINDING
   ========================================================= */
function bindRefs() {
  const ids = [
    'dcStage1Bar',
    'dcPickupBar',
    'dcEnquiryRefBar',
    'docCaptureModal',
    'dcTitle',
    'dcScopePill',
    'dcCloseBtn',
    'dcModeCapture',
    'dcModeReview',
    'dcCapturePane',
    'dcReplaceBanner',
    'dcReplaceText',
    'dcBtnCancelReplace',
    'dcViewport',
    'dcVideo',
    'dcCaptureBadge',
    'dcIdleOverlay',
    'dcIdleText',
    'dcFlash',
    'dcBtnTorch',
    'dcBtnZoom',
    'dcBtnLens',
    'dcBtnColor',
    'dcBtnPhoto',
    'dcBtnUpload',
    'dcBtnUndo',
    'dcBtnShutter',
    'dcBtnAddPage',
    'dcLastFileLabel',
    'dcBtnGoReview',
    'dcReviewPane',
    'dcViewerStage',
    'dcPreviewImg',
    'dcViewerEmpty',
    'dcViewerEmptyMsg',
    'dcRetryFetchBtn',
    'dcBtnZoomOut',
    'dcZoomLabel',
    'dcBtnZoomIn',
    'dcBtnRotate',
    'dcBtnPreviewBw',
    'dcBtnRetake',
    'dcBtnAddMorePage',
    'dcBtnRemovePage',
    'dcPageStrip',
    'dcBtnPrevFile',
    'dcFilePos',
    'dcBtnNextFile',
    'dcFileStatusPill',
    'dcFieldDocType',
    'dcFieldFileNo',
    'dcFieldFileDate',
    'dcFieldDesc',
    'dcBtnRetain',
    'dcBtnDeleteScan',
    'dcDeleteHint',
    'dcBtnDeleteDone',
    'dcBtnAddUploadInReview',
    'dcFooterStatus',
    'dcBtnDone',
    'dcPhotoInput',
    'dcUploadInput',
    'dcReplaceInput',
    'dcAddPageInput',
    'dcToast'
  ];
  ids.forEach((id) => {
    el[id] = document.getElementById(id);
  });
}

function bindEvents() {
  el.dcCloseBtn.addEventListener('click', closeModal);
  el.dcBtnDone.addEventListener('click', closeModal);
  el.dcModeCapture.addEventListener('click', () => setMode('capture'));
  el.dcModeReview.addEventListener('click', () => setMode('review'));
  el.dcBtnGoReview.addEventListener('click', () => setMode('review'));
  el.dcRetryFetchBtn.addEventListener('click', () => renderReviewImage(items[activeFileIdx]?.scans[activePageIdx]));

  el.dcIdleOverlay.addEventListener('click', () => {
    if (mode === 'capture') startCamera();
  });
  el.dcBtnShutter.addEventListener('click', () => {
    handleShutter(addPageTargetIdx !== null);
  });
  el.dcBtnAddPage.addEventListener('click', () => {
    if (addPageTargetIdx !== null) {
      addPageTargetIdx = null;
      updateCaptureHud();
      toast('Cancelled + Page — next shutter starts a new file');
      return;
    }
    const targetIdx = Math.max(0, Math.min(activeFileIdx, items.length - 1));
    const targetFile = items[targetIdx];
    if (!targetFile || !targetFile.scans.length) return;
    addPageTargetIdx = targetIdx;
    updateCaptureHud();
    toast(`Tap shutter to add Page ${targetFile.scans.length + 1} to File ${targetIdx + 1}`);
  });
  el.dcBtnUndo.addEventListener('click', handleUndoLast);
  el.dcBtnCancelReplace.addEventListener('click', () => {
    replaceTarget = null;
    addPageTargetIdx = null;
    updateCaptureHud();
  });

  el.dcBtnColor.addEventListener('click', () => {
    captureColorMode = captureColorMode === 'color' ? 'bw' : 'color';
    updateCaptureHud();
  });

  el.dcBtnTorch.addEventListener('click', async () => {
    if (!track || !getCaps().torch) return;
    try {
      torchOn = !torchOn;
      await track.applyConstraints({ advanced: [{ torch: torchOn }] });
      el.dcBtnTorch.classList.toggle('is-on', torchOn);
    } catch (_) {
      toast('Torch unavailable on this lens');
    }
  });

  el.dcBtnZoom.addEventListener('click', async () => {
    const caps = getCaps();
    if (!track || !caps.zoom) return;
    try {
      const target = zoomOn ? Math.max(caps.zoom.min || 1, 1) : Math.min(caps.zoom.max, 2);
      await track.applyConstraints({ advanced: [{ zoom: target }] });
      zoomOn = target > 1.2;
      el.dcBtnZoom.textContent = Number.isInteger(target) ? `${target}x` : `${target.toFixed(1)}x`;
      el.dcBtnZoom.classList.toggle('is-on', zoomOn);
    } catch (_) {
      toast('Zoom unavailable on this lens');
    }
  });

  el.dcBtnLens.addEventListener('click', async () => {
    if (videoDevices.length < 2) return;
    currentDeviceIdx = (currentDeviceIdx + 1) % videoDevices.length;
    const next = videoDevices[currentDeviceIdx];
    saveCamPref(next);
    await startCamera(next.deviceId, true);
  });

  el.dcBtnPhoto.addEventListener('click', () => {
    el.dcPhotoInput.value = '';
    el.dcPhotoInput.click();
  });
  el.dcBtnUpload.addEventListener('click', () => {
    el.dcUploadInput.value = '';
    el.dcUploadInput.click();
  });
  el.dcBtnAddUploadInReview.addEventListener('click', () => {
    replaceTarget = null;
    el.dcUploadInput.value = '';
    el.dcUploadInput.click();
  });

  el.dcPhotoInput.addEventListener('change', async (ev) => {
    const file = ev.target.files?.[0];
    if (!file) return;
    try {
      const encoded = await DocCaptureStore.processFileToBlob(file, captureColorMode);
      await addCapturedEncodedPage(encoded, { asExtraPage: addPageTargetIdx !== null });
      if (mode === 'review') renderReview();
    } catch (_) {
      toast('Could not process photo');
    }
  });

  el.dcUploadInput.addEventListener('change', async (ev) => {
    const list = [...(ev.target.files || [])];
    if (!list.length) return;
    let added = 0;
    for (const file of list) {
      try {
        const encoded = await DocCaptureStore.processFileToBlob(file, captureColorMode);
        await addCapturedEncodedPage(encoded, { asExtraPage: addPageTargetIdx !== null });
        added += 1;
      } catch (_) {}
    }
    if (added > 0) {
      setMode('review');
      toast(`Added ${added} image(s)`);
    }
  });

  el.dcReplaceInput.addEventListener('change', async (ev) => {
    const file = ev.target.files?.[0];
    if (!file || !items[activeFileIdx]) return;
    try {
      replaceTarget = { fileIdx: activeFileIdx, pageIdx: activePageIdx };
      const encoded = await DocCaptureStore.processFileToBlob(file, captureColorMode);
      await addCapturedEncodedPage(encoded);
    } catch (_) {
      replaceTarget = null;
      toast('Could not replace image');
    }
  });

  el.dcAddPageInput.addEventListener('change', async (ev) => {
    const file = ev.target.files?.[0];
    if (!file || !items[activeFileIdx]) return;
    try {
      const encoded = await DocCaptureStore.processFileToBlob(file, captureColorMode);
      await addCapturedEncodedPage(encoded, { asExtraPage: true, targetFileIdx: activeFileIdx });
      renderReview();
    } catch (_) {
      toast('Could not add page');
    }
  });

  // Review tools
  el.dcBtnZoomIn.addEventListener('click', () => {
    viewZoom = Math.min(3.5, viewZoom + 0.5);
    applyImgTransform();
  });
  el.dcBtnZoomOut.addEventListener('click', () => {
    viewZoom = Math.max(1, viewZoom - 0.5);
    if (viewZoom === 1) {
      panX = 0;
      panY = 0;
    }
    applyImgTransform();
  });
  el.dcBtnRotate.addEventListener('click', async () => {
    const item = items[activeFileIdx];
    const oldMeta = item?.scans[activePageIdx];
    if (!oldMeta) return;
    try {
      const res = await DocCaptureStore.getBlobForScan(oldMeta);
      if (!res.blob) {
        toast('Load image first before rotating');
        return;
      }
      const rotated = await DocCaptureStore.rotateBlob90(res.blob);
      const newMeta = await storeNewPageRecord(
        { blob: rotated.blob, sizeKB: rotated.sizeKB, colorMode: oldMeta.colorMode || 'color' },
        item.docFileId || DocCaptureStore.makeFileId(),
        activePageIdx
      );
      item.scans[activePageIdx] = newMeta;
      if (!isScanSharedByOtherTask(oldMeta.scanId, contextTaskId)) {
        await DocCaptureStore.queueDelete(oldMeta.scanId, oldMeta.driveFileId);
      }
      writeItemsToCurrentContext(true);
      renderReview();
      toast('Rotated 90°');
    } catch (_) {
      toast('Could not rotate image');
    }
  });

  el.dcBtnPreviewBw.addEventListener('click', () => {
    previewBw = !previewBw;
    el.dcPreviewImg.classList.toggle('is-bw', previewBw);
    el.dcBtnPreviewBw.classList.toggle('is-on', previewBw);
  });

  el.dcBtnRetake.addEventListener('click', () => {
    if (!items[activeFileIdx]) return;
    replaceTarget = { fileIdx: activeFileIdx, pageIdx: activePageIdx };
    if (isMobileViewport()) {
      setMode('capture');
    } else {
      el.dcReplaceInput.value = '';
      el.dcReplaceInput.click();
    }
  });

  el.dcBtnAddMorePage.addEventListener('click', () => {
    if (!items[activeFileIdx]) return;
    el.dcAddPageInput.value = '';
    el.dcAddPageInput.click();
  });

  el.dcBtnRemovePage.addEventListener('click', async () => {
    const item = items[activeFileIdx];
    if (!item || item.scans.length <= 1) return;
    if (!confirm(`Remove Page ${activePageIdx + 1} from File ${activeFileIdx + 1}?`)) return;
    const [removed] = item.scans.splice(activePageIdx, 1);
    if (removed && !isScanSharedByOtherTask(removed.scanId, contextTaskId)) {
      await DocCaptureStore.queueDelete(removed.scanId, removed.driveFileId);
    }
    activePageIdx = Math.max(0, activePageIdx - 1);
    writeItemsToCurrentContext(true);
    renderReview();
    toast('Page removed');
  });

  // Pointer drag pan when zoomed
  el.dcViewerStage.addEventListener('pointerdown', (e) => {
    if (viewZoom <= 1) return;
    dragging = true;
    dragStartX = e.clientX;
    dragStartY = e.clientY;
    dragOriginX = panX;
    dragOriginY = panY;
    el.dcViewerStage.setPointerCapture?.(e.pointerId);
  });
  el.dcViewerStage.addEventListener('pointermove', (e) => {
    if (!dragging) return;
    panX = dragOriginX + (e.clientX - dragStartX);
    panY = dragOriginY + (e.clientY - dragStartY);
    applyImgTransform();
  });
  const endDrag = () => { dragging = false; };
  el.dcViewerStage.addEventListener('pointerup', endDrag);
  el.dcViewerStage.addEventListener('pointercancel', endDrag);

  // Navigation
  el.dcBtnPrevFile.addEventListener('click', () => {
    flushTaskSaveNow();
    if (activeFileIdx > 0) {
      activeFileIdx -= 1;
      activePageIdx = 0;
      renderReview();
    }
  });
  el.dcBtnNextFile.addEventListener('click', () => {
    flushTaskSaveNow();
    if (activeFileIdx < items.length - 1) {
      activeFileIdx += 1;
      activePageIdx = 0;
      renderReview();
    }
  });

  // Live editing
  const onFieldChange = () => {
    const item = items[activeFileIdx];
    if (!item) return;
    item.nature = el.dcFieldDocType.value.trim() || 'File';
    item.number = el.dcFieldFileNo.value;
    item.date = el.dcFieldFileDate.value;
    item.description = el.dcFieldDesc.value;

    const complete = isFileComplete(item);
    el.dcFileStatusPill.textContent = item.scans.length
      ? complete ? 'Details Done' : 'Pending'
      : complete ? 'Text Only' : 'No Scan';
    el.dcFileStatusPill.className = complete ? 'dc-pill is-ready' : item.scans.length ? 'dc-pill is-pending' : 'dc-pill is-local';
    updateDeleteLockUI(item);
    updateFooter();
    writeItemsToCurrentContext(false);
  };
  [el.dcFieldDocType, el.dcFieldFileNo, el.dcFieldFileDate, el.dcFieldDesc].forEach((inp) => {
    inp.addEventListener('input', onFieldChange);
    inp.addEventListener('change', onFieldChange);
  });

  el.dcBtnRetain.addEventListener('click', () => {
    const item = items[activeFileIdx];
    if (!item || !item.scans.length) return;
    item.retained = !item.retained;
    writeItemsToCurrentContext(true);
    updateDeleteLockUI(item);
    updateFooter();
    toast(item.retained ? 'Marked Keep' : 'Unmarked Keep');
  });

  el.dcBtnDeleteScan.addEventListener('click', async () => {
    const item = items[activeFileIdx];
    if (!item || !item.scans.length || !isFileComplete(item)) return;
    if (!confirm(`Delete scanned image(s) for File ${activeFileIdx + 1}? Your typed File No. & Description stay saved.`)) return;
    const toDelete = [...item.scans];
    item.scans = [];
    item.scanDeleted = true;
    item.retained = false;
    activePageIdx = 0;
    writeItemsToCurrentContext(true);
    for (const s of toDelete) {
      if (!isScanSharedByOtherTask(s.scanId, contextTaskId)) {
        await DocCaptureStore.queueDelete(s.scanId, s.driveFileId);
      }
    }
    renderReview();
    toast('Scan deleted. Typed details kept.');
  });

  el.dcBtnDeleteDone.addEventListener('click', async () => {
    const targets = items.filter((f) => f.scans.length > 0 && isFileComplete(f) && !f.retained);
    if (!targets.length) return;
    if (!confirm(`Delete images for ${targets.length} completed file(s)? Locked & Kept files will be skipped.`)) return;
    const toDelete = [];
    targets.forEach((f) => {
      toDelete.push(...f.scans);
      f.scans = [];
      f.scanDeleted = true;
    });
    writeItemsToCurrentContext(true);
    for (const s of toDelete) {
      if (!isScanSharedByOtherTask(s.scanId, contextTaskId)) {
        await DocCaptureStore.queueDelete(s.scanId, s.driveFileId);
      }
    }
    renderReview();
    toast(`Deleted ${targets.length} completed scan(s)`);
  });

  document.addEventListener('visibilitychange', () => {
    if (document.hidden && isOpen && mode === 'capture') {
      stopCamera('Paused. Tap here to resume camera');
    }
  });
  document.addEventListener('keydown', (e) => {
    if (!isOpen) return;
    if (e.key === 'Escape') closeModal();
    if (mode === 'review' && e.altKey && e.key === 'ArrowLeft') el.dcBtnPrevFile.click();
    if (mode === 'review' && e.altKey && e.key === 'ArrowRight') el.dcBtnNextFile.click();
  });
  window.addEventListener('beforeunload', () => {
    flushTaskSaveNow();
    stopCameraTracks();
  });
}

function ensureInit() {
  if (initialized) return;
  bindRefs();
  if (!el.docCaptureModal) return;
  bindEvents();
  initialized = true;
  DocCaptureStore.requestPersist();
  renderAllBars();
}

window.DocCapture = {
  openFromForm,
  openForTask,
  close: closeModal,
  refresh: renderAllBars,
  onAppSynced() {
    DocCaptureStore.syncPending().then(() => {
      if (isOpen && mode === 'review') renderReview();
      renderAllBars();
    });
  }
};

document.addEventListener('DOMContentLoaded', () => ensureInit());