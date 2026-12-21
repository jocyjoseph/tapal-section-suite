const POSTAL_FORMATS = ['code_128', 'code_39'];
const SCAN_INTERVAL_NATIVE_MS = 90;
const SCAN_INTERVAL_WASM_MS = 160;
const MAX_FRAME_WIDTH = 1600;
const CAMERA_PREF_KEY = 'vhse_postal_scanner_cam_v1';

export class BarcodeEngine {
  constructor(videoEl, callbacks = {}) {
    this.videoEl = videoEl;
    this.onResult = callbacks.onResult || (() => {});
    this.onStatus = callbacks.onStatus || (() => {});
    this.onDiag = callbacks.onDiag || (() => {});

    this.detector = null;
    this.engineLabel = 'Not started';
    this.isNative = false;

    this.stream = null;
    this.track = null;
    this.videoDevices = [];
    this.currentDeviceIndex = 0;

    this.running = false;
    this.inFlight = false;
    this.frameCounter = 0;
    this.lastScanAt = 0;
    this.rafId = 0;
    this.sessionToken = 0;

    this.zoomEnabled = false;
    this.torchEnabled = false;

    this.canvas = document.createElement('canvas');
    this.ctx = this.canvas.getContext('2d', { willReadFrequently: true });
  }

  async ensureDetector() {
    if (this.detector) return this.detector;

    // 1. Prefer browser-native BarcodeDetector (Android Chrome / ML Kit — offline & fast).
    if ('BarcodeDetector' in window) {
      try {
        const supported = await window.BarcodeDetector.getSupportedFormats();
        const usable = POSTAL_FORMATS.filter((f) => supported.includes(f));
        if (usable.length === POSTAL_FORMATS.length) {
          this.detector = new window.BarcodeDetector({ formats: POSTAL_FORMATS });
          this.isNative = true;
          this.engineLabel = 'Native BarcodeDetector';
          this.onDiag({ engine: this.engineLabel });
          return this.detector;
        }
      } catch (_) {
        // Fall through to WASM ponyfill.
      }
    }

    // 2. Fallback for Windows Chrome/Edge, Firefox, or browsers missing native support.
    this.onStatus('Loading WASM scanner engine', 'active');
    try {
      const mod = await import('https://esm.sh/barcode-detector@2/ponyfill');
      const Polyfill = mod.BarcodeDetector;
      if (!Polyfill) {
        throw new Error('Ponyfill export unavailable');
      }
      this.detector = new Polyfill({ formats: POSTAL_FORMATS });
      this.isNative = false;
      this.engineLabel = 'WASM Ponyfill (barcode-detector)';
      this.onDiag({ engine: this.engineLabel });
      return this.detector;
    } catch (err) {
      this.engineLabel = 'Unavailable (offline or blocked)';
      this.onDiag({ engine: this.engineLabel });
      throw new Error(
        'Scanner engine could not load. Use Chrome on Android for offline scanning, or check internet access to esm.sh.'
      );
    }
  }

  loadSavedCamera() {
    try {
      const raw = localStorage.getItem(CAMERA_PREF_KEY);
      return raw ? JSON.parse(raw) : null;
    } catch (_) {
      return null;
    }
  }

  saveCameraPref(device) {
    if (!device?.deviceId) return;
    try {
      localStorage.setItem(
        CAMERA_PREF_KEY,
        JSON.stringify({ deviceId: device.deviceId, label: device.label || '' })
      );
    } catch (_) {
      // Ignore storage quota errors.
    }
  }

  pickPreferredRearCamera(saved, activeId, caps) {
    if (this.videoDevices.length < 2) return null;

    if (saved) {
      const byId = this.videoDevices.find((d) => d.deviceId === saved.deviceId);
      if (byId && byId.deviceId !== activeId) return byId;
      if (saved.label) {
        const byLabel = this.videoDevices.find((d) => d.label === saved.label);
        if (byLabel && byLabel.deviceId !== activeId) return byLabel;
      }
      if (byId || (saved.label && this.videoDevices.some((d) => d.label === saved.label))) {
        return null;
      }
    }

    const activeLabel = this.track?.label || '';
    const hasMainCaps = Boolean(caps.torch && caps.focusMode?.includes('continuous'));
    if (/\bcamera\s*0\b/i.test(activeLabel) || hasMainCaps) {
      return null;
    }

    const cam0 = this.videoDevices.find((d) => /\bcamera\s*0\b/i.test(d.label));
    if (cam0 && cam0.deviceId !== activeId) return cam0;
    return null;
  }

  async start(preferredDeviceId = null, skipAutoSwitch = false) {
    const token = ++this.sessionToken;
    this.stopTracksOnly();

    await this.ensureDetector();
    if (token !== this.sessionToken) return null;

    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      throw new Error('Camera API requires HTTPS (or localhost in VS Code).');
    }

    const saved = !preferredDeviceId && !skipAutoSwitch ? this.loadSavedCamera() : null;
    const requestedId = preferredDeviceId || saved?.deviceId || null;

    const getStream = (deviceId) =>
      navigator.mediaDevices.getUserMedia({
        audio: false,
        video: deviceId
          ? {
              deviceId: { exact: deviceId },
              width: { ideal: 1920 },
              height: { ideal: 1080 }
            }
          : {
              facingMode: { ideal: 'environment' },
              width: { ideal: 1920 },
              height: { ideal: 1080 }
            }
      });

    let stream;
    try {
      stream = await getStream(requestedId);
    } catch (err) {
      if (!preferredDeviceId && requestedId) {
        stream = await getStream(null);
      } else {
        throw err;
      }
    }

    if (token !== this.sessionToken) {
      stream.getTracks().forEach((t) => t.stop());
      return null;
    }

    this.stream = stream;
    this.track = stream.getVideoTracks()[0] || null;
    this.videoEl.srcObject = stream;
    await this.videoEl.play();

    if (token !== this.sessionToken) {
      this.stopTracksOnly();
      return null;
    }

    await this.applyContinuousFocus();
    await this.refreshRearCameras();

    const caps = this.getCapabilities();
    if (!skipAutoSwitch) {
      const activeId = this.track?.getSettings?.().deviceId;
      const betterCam = this.pickPreferredRearCamera(saved, activeId, caps);
      if (betterCam) {
        this.saveCameraPref(betterCam);
        return this.start(betterCam.deviceId, true);
      }
    }

    this.zoomEnabled = false;
    this.torchEnabled = false;
    this.running = true;
    this.frameCounter = 0;
    this.lastScanAt = 0;

    const resText = `${this.videoEl.videoWidth || 0}x${this.videoEl.videoHeight || 0}`;
    this.onDiag({
      engine: this.engineLabel,
      resolution: resText,
      camera: this.track?.label || 'Default camera'
    });

    this.loop();
    return {
      supportsTorch: Boolean(caps.torch),
      supportsZoom: Boolean(caps.zoom && caps.zoom.max >= 1.8),
      hasMultipleRear: this.videoDevices.length > 1
    };
  }

  getCapabilities() {
    if (!this.track || typeof this.track.getCapabilities !== 'function') {
      return {};
    }
    try {
      return this.track.getCapabilities() || {};
    } catch (_) {
      return {};
    }
  }

  async applyContinuousFocus() {
    const caps = this.getCapabilities();
    if (!this.track || !caps.focusMode || !caps.focusMode.includes('continuous')) return;
    try {
      await this.track.applyConstraints({ advanced: [{ focusMode: 'continuous' }] });
    } catch (_) {
      // Ignore if driver refuses constraint.
    }
  }

  async pulseFocus() {
    const caps = this.getCapabilities();
    if (!this.track || !caps.focusMode) return;
    try {
      if (caps.focusMode.includes('single-shot')) {
        await this.track.applyConstraints({ advanced: [{ focusMode: 'single-shot' }] });
      }
      if (caps.focusMode.includes('continuous')) {
        setTimeout(() => {
          this.track?.applyConstraints({ advanced: [{ focusMode: 'continuous' }] }).catch(() => {});
        }, 250);
      }
    } catch (_) {
      // Ignore unsupported focus modes.
    }
  }

  async setTorch(on) {
    const caps = this.getCapabilities();
    if (!this.track || !caps.torch) return false;
    await this.track.applyConstraints({ advanced: [{ torch: Boolean(on) }] });
    this.torchEnabled = Boolean(on);
    return this.torchEnabled;
  }

  async toggleZoom() {
    const caps = this.getCapabilities();
    if (!this.track || !caps.zoom) return 1;
    const target = this.zoomEnabled ? Math.max(caps.zoom.min || 1, 1) : Math.min(caps.zoom.max, 2);
    await this.track.applyConstraints({ advanced: [{ zoom: target }] });
    this.zoomEnabled = target > 1.2;
    return target;
  }

  async refreshRearCameras() {
    try {
      const devices = await navigator.mediaDevices.enumerateDevices();
      const videos = devices.filter((d) => d.kind === 'videoinput');
      const rear = videos.filter((d) => /back|rear|environment/i.test(d.label));
      this.videoDevices = rear.length >= 2 ? rear : videos;
      const activeId = this.track?.getSettings?.().deviceId;
      const idx = this.videoDevices.findIndex((d) => d.deviceId === activeId);
      if (idx >= 0) this.currentDeviceIndex = idx;
    } catch (_) {
      this.videoDevices = [];
    }
  }

  async switchCamera() {
    if (this.videoDevices.length < 2) return null;
    this.currentDeviceIndex = (this.currentDeviceIndex + 1) % this.videoDevices.length;
    const next = this.videoDevices[this.currentDeviceIndex];
    this.saveCameraPref(next);
    return this.start(next.deviceId, true);
  }

  loop() {
    if (!this.running) return;
    this.rafId = requestAnimationFrame(() => this.loop());

    const now = performance.now();
    const minInterval = this.isNative ? SCAN_INTERVAL_NATIVE_MS : SCAN_INTERVAL_WASM_MS;
    if (this.inFlight || now - this.lastScanAt < minInterval) return;

    const vw = this.videoEl.videoWidth;
    const vh = this.videoEl.videoHeight;
    if (this.videoEl.readyState < 2 || !vw || !vh) return;

    this.lastScanAt = now;
    this.inFlight = true;
    this.frameCounter += 1;

    // 3 of 4 frames scan a wide horizontal optical band; every 4th frame scans full frame.
    const useFullFrame = this.frameCounter % 4 === 0;
    const sx = useFullFrame ? 0 : Math.floor(vw * 0.04);
    const sy = useFullFrame ? 0 : Math.floor(vh * 0.29);
    const sw = useFullFrame ? vw : Math.floor(vw * 0.92);
    const sh = useFullFrame ? vh : Math.floor(vh * 0.42);

    const scale = sw > MAX_FRAME_WIDTH ? MAX_FRAME_WIDTH / sw : 1;
    const dw = Math.max(1, Math.round(sw * scale));
    const dh = Math.max(1, Math.round(sh * scale));

    if (this.canvas.width !== dw || this.canvas.height !== dh) {
      this.canvas.width = dw;
      this.canvas.height = dh;
    }
    this.ctx.drawImage(this.videoEl, sx, sy, sw, sh, 0, 0, dw, dh);

    this.detector
      .detect(this.canvas)
      .then((results) => {
        if (!this.running || !results || results.length === 0) return;
        for (const item of results) {
          this.onResult({
            rawValue: item.rawValue || '',
            format: (item.format || 'unknown').toLowerCase(),
            source: 'video'
          });
        }
      })
      .catch(() => {
        // Skip isolated frame decode errors silently.
      })
      .finally(() => {
        this.inFlight = false;
      });
  }

  async decodeImageFile(file) {
    await this.ensureDetector();
    const bitmap = await createImageBitmap(file);
    try {
      const results = await this.detector.detect(bitmap);
      if (results && results.length > 0) {
        return results.map((r) => ({
          rawValue: r.rawValue || '',
          format: (r.format || 'unknown').toLowerCase(),
          source: 'photo'
        }));
      }

      // Second pass: downscale oversized phone photos in case detector skips huge bitmaps.
      const scale = Math.min(1, 1600 / Math.max(bitmap.width, bitmap.height));
      const dw = Math.max(1, Math.round(bitmap.width * scale));
      const dh = Math.max(1, Math.round(bitmap.height * scale));
      this.canvas.width = dw;
      this.canvas.height = dh;
      this.ctx.drawImage(bitmap, 0, 0, dw, dh);
      const retry = await this.detector.detect(this.canvas);
      return (retry || []).map((r) => ({
        rawValue: r.rawValue || '',
        format: (r.format || 'unknown').toLowerCase(),
        source: 'photo'
      }));
    } finally {
      bitmap.close?.();
    }
  }

  stopTracksOnly() {
    this.running = false;
    this.inFlight = false;
    if (this.rafId) {
      cancelAnimationFrame(this.rafId);
      this.rafId = 0;
    }
    if (this.stream) {
      this.stream.getTracks().forEach((t) => t.stop());
      this.stream = null;
    }
    this.track = null;
    this.videoEl.srcObject = null;
  }

  stop() {
    this.sessionToken += 1;
    this.stopTracksOnly();
  }
}