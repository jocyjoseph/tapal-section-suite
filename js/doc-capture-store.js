const DB_NAME = 'vhse_doc_capture_v1';
const DB_VERSION = 1;
const STORE_BLOBS = 'blobs';
const DELETE_QUEUE_KEY = 'vhse_dc_deleted_scans_v1';
const MAX_EDGE_PX = 1500;
const JPEG_QUALITY = 0.72;

let dbPromise = null;
let syncRunning = false;

function uid(prefix) {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
}

function openDb() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_BLOBS)) {
        db.createObjectStore(STORE_BLOBS, { keyPath: 'scanId' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbPromise;
}

function getDeleteQueue() {
  try {
    const raw = JSON.parse(localStorage.getItem(DELETE_QUEUE_KEY) || '[]');
    return Array.isArray(raw) ? raw : [];
  } catch (_) {
    return [];
  }
}

function saveDeleteQueue(list) {
  try {
    localStorage.setItem(DELETE_QUEUE_KEY, JSON.stringify(list));
  } catch (_) {}
}

function applyBwFilter(ctx, width, height) {
  const imgData = ctx.getImageData(0, 0, width, height);
  const d = imgData.data;
  for (let i = 0; i < d.length; i += 4) {
    const lum = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
    const v = Math.max(0, Math.min(255, (lum - 128) * 1.48 + 138));
    d[i] = v;
    d[i + 1] = v;
    d[i + 2] = v;
  }
  ctx.putImageData(imgData, 0, 0);
}

function canvasToJpegBlob(canvas) {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => (blob ? resolve(blob) : reject(new Error('Image encode failed'))),
      'image/jpeg',
      JPEG_QUALITY
    );
  });
}

function blobToBase64(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      const res = String(reader.result || '');
      const idx = res.indexOf(',');
      resolve(idx >= 0 ? res.slice(idx + 1) : res);
    };
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

async function dataUrlToBlob(dataUrl) {
  const res = await fetch(dataUrl);
  return res.blob();
}

export const DocCaptureStore = {
  async requestPersist() {
    try {
      if (navigator.storage?.persist) await navigator.storage.persist();
    } catch (_) {}
  },

  makeFileId() {
    return uid('DF');
  },

  makeScanId() {
    return uid('SC');
  },

  async encodeSourceToBlob(source, w, h, colorMode = 'color') {
    const scale = Math.min(1, MAX_EDGE_PX / Math.max(w, h));
    const dw = Math.max(1, Math.round(w * scale));
    const dh = Math.max(1, Math.round(h * scale));
    const canvas = document.createElement('canvas');
    canvas.width = dw;
    canvas.height = dh;
    const ctx = canvas.getContext('2d', { willReadFrequently: colorMode === 'bw' });
    ctx.drawImage(source, 0, 0, dw, dh);
    if (colorMode === 'bw') applyBwFilter(ctx, dw, dh);
    const blob = await canvasToJpegBlob(canvas);
    return {
      blob,
      sizeKB: Math.max(1, Math.round(blob.size / 1024)),
      colorMode
    };
  },

  async processFileToBlob(file, colorMode = 'color') {
    const bitmap = await createImageBitmap(file);
    try {
      return await this.encodeSourceToBlob(bitmap, bitmap.width, bitmap.height, colorMode);
    } finally {
      bitmap.close?.();
    }
  },

  async rotateBlob90(blob) {
    const bitmap = await createImageBitmap(blob);
    try {
      const canvas = document.createElement('canvas');
      canvas.width = bitmap.height;
      canvas.height = bitmap.width;
      const ctx = canvas.getContext('2d');
      ctx.translate(canvas.width / 2, canvas.height / 2);
      ctx.rotate(Math.PI / 2);
      ctx.drawImage(bitmap, -bitmap.width / 2, -bitmap.height / 2);
      const nextBlob = await canvasToJpegBlob(canvas);
      return {
        blob: nextBlob,
        sizeKB: Math.max(1, Math.round(nextBlob.size / 1024))
      };
    } finally {
      bitmap.close?.();
    }
  },

  async saveLocalRecord(rec) {
    const db = await openDb();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_BLOBS, 'readwrite');
      const req = tx.objectStore(STORE_BLOBS).put(rec);
      req.onsuccess = () => resolve(rec);
      req.onerror = () => reject(req.error);
    });
  },

  async getLocalRecord(scanId) {
    if (!scanId) return null;
    const db = await openDb();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_BLOBS, 'readonly');
      const req = tx.objectStore(STORE_BLOBS).get(scanId);
      req.onsuccess = () => resolve(req.result || null);
      req.onerror = () => reject(req.error);
    });
  },

  async deleteLocalRecord(scanId) {
    if (!scanId) return;
    const db = await openDb();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_BLOBS, 'readwrite');
      const req = tx.objectStore(STORE_BLOBS).delete(scanId);
      req.onsuccess = () => resolve();
      req.onerror = () => reject(req.error);
    });
  },

  async getAllLocalRecords() {
    const db = await openDb();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_BLOBS, 'readonly');
      const req = tx.objectStore(STORE_BLOBS).getAll();
      req.onsuccess = () => resolve(req.result || []);
      req.onerror = () => reject(req.error);
    });
  },

  getRemoteRow(scanId) {
    if (typeof AppStore === 'undefined' || !Array.isArray(AppStore.docScans)) return null;
    return AppStore.docScans.find((r) => String(r.Scan_ID || '') === String(scanId)) || null;
  },

  resolveDriveFileId(scanMeta) {
    if (!scanMeta) return '';
    if (scanMeta.driveFileId) return String(scanMeta.driveFileId);
    const remote = this.getRemoteRow(scanMeta.scanId);
    return remote && remote.Status !== 'Deleted' ? String(remote.Drive_File_ID || '') : '';
  },

  getScanSyncLabel(scanMeta) {
    const remote = this.getRemoteRow(scanMeta?.scanId);
    if (remote && remote.Status === 'Active' && remote.Drive_File_ID) return 'Synced';
    if (scanMeta?.driveFileId) return 'Synced';
    return 'Local / Syncing';
  },

  async getBlobForScan(scanMeta) {
    if (!scanMeta?.scanId) return { blob: null, reason: 'missing' };

    const local = await this.getLocalRecord(scanMeta.scanId);
    if (local?.blob) return { blob: local.blob, reason: 'local' };

    if (typeof AppStore === 'undefined' || !AppStore.apiUrl || AppStore.apiUrl.includes('PASTE_YOUR')) {
      return { blob: null, reason: 'offline' };
    }

    const driveFileId = this.resolveDriveFileId(scanMeta);
    const sep = AppStore.apiUrl.includes('?') ? '&' : '?';
    const qs = driveFileId
      ? `action=getDocScan&driveFileId=${encodeURIComponent(driveFileId)}`
      : `action=getDocScan&scanId=${encodeURIComponent(scanMeta.scanId)}`;

    try {
      const res = await fetch(`${AppStore.apiUrl}${sep}${qs}&_t=${Date.now()}`, { cache: 'no-store' });
      const data = await res.json();
      if (data.status === 'ok' && data.dataUrl) {
        const blob = await dataUrlToBlob(data.dataUrl);
        await this.saveLocalRecord({
          scanId: scanMeta.scanId,
          blob,
          sizeKB: scanMeta.sizeKB || Math.max(1, Math.round(blob.size / 1024)),
          colorMode: scanMeta.colorMode || 'color',
          driveFileId: data.driveFileId || driveFileId,
          syncStatus: 'synced',
          createdAt: scanMeta.createdAt || new Date().toISOString()
        });
        return { blob, reason: 'remote' };
      }
      return { blob: null, reason: 'not_synced_yet' };
    } catch (_) {
      return { blob: null, reason: 'fetch_error' };
    }
  },

  async queueDelete(scanId, driveFileId = '') {
    await this.deleteLocalRecord(scanId).catch(() => {});
    if (!scanId) return;
    const remote = this.getRemoteRow(scanId);
    const resolvedDriveId = driveFileId || (remote?.Drive_File_ID || '');
    const q = getDeleteQueue();
    if (!q.some((x) => x.scanId === scanId)) {
      q.push({ scanId, driveFileId: resolvedDriveId, attempts: 0 });
      saveDeleteQueue(q);
    }
    this.syncPending();
  },

  async syncPending() {
    if (syncRunning) return;
    if (typeof AppStore === 'undefined' || !AppStore.apiUrl || AppStore.apiUrl.includes('PASTE_YOUR')) return;
    if (!navigator.onLine) return;

    syncRunning = true;
    try {
      // 1. Reconcile local records against remote DocScans index
      const locals = await this.getAllLocalRecords();
      for (const rec of locals) {
        if (rec.syncStatus === 'synced') continue;
        const remote = this.getRemoteRow(rec.scanId);
        if (remote && remote.Status === 'Active' && remote.Drive_File_ID) {
          rec.syncStatus = 'synced';
          rec.driveFileId = String(remote.Drive_File_ID);
          await this.saveLocalRecord(rec);
        }
      }

      // 2. Push queued deletes
      let delQ = getDeleteQueue();
      const keptDeletes = [];
      for (const item of delQ) {
        const remote = this.getRemoteRow(item.scanId);
        if (remote && remote.Status === 'Deleted') continue;
        try {
          await AppStore.sendPostRaw('deleteDocScan', {
            Scan_ID: item.scanId,
            Drive_File_ID: item.driveFileId || remote?.Drive_File_ID || ''
          });
          if (item.attempts >= 2 && !remote) continue;
          keptDeletes.push({ ...item, attempts: (item.attempts || 0) + 1 });
        } catch (_) {
          keptDeletes.push(item);
        }
      }
      saveDeleteQueue(keptDeletes);

      // 3. Upload pending local blobs one at a time
      const freshLocals = await this.getAllLocalRecords();
      const delSet = new Set(keptDeletes.map((d) => d.scanId));
      for (const rec of freshLocals) {
        if (rec.syncStatus === 'synced' || delSet.has(rec.scanId) || !rec.blob) continue;
        const remote = this.getRemoteRow(rec.scanId);
        if (remote && remote.Status === 'Active' && remote.Drive_File_ID) {
          rec.syncStatus = 'synced';
          rec.driveFileId = String(remote.Drive_File_ID);
          await this.saveLocalRecord(rec);
          continue;
        }
        try {
          const base64 = await blobToBase64(rec.blob);
          await AppStore.sendPostRaw('uploadDocScan', {
            Scan_ID: rec.scanId,
            Task_ID: rec.taskId || '',
            Doc_File_ID: rec.docFileId || '',
            Page_Index: rec.pageIndex || 0,
            Base64: base64,
            MimeType: 'image/jpeg',
            Size_KB: rec.sizeKB || Math.max(1, Math.round(rec.blob.size / 1024)),
            Color_Mode: rec.colorMode || 'color',
            Created_At: rec.createdAt || new Date().toISOString()
          });
          rec.syncStatus = 'sent';
          await this.saveLocalRecord(rec);
        } catch (_) {
          // Leave pending for next sync cycle.
        }
      }
    } finally {
      syncRunning = false;
    }
  }
};