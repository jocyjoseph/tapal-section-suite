const AppStore = {
  apiUrl: "",
  batches: [],
  barcodes: [],
  deliveries: [],
  addresses: [],
  docScans: [],
  onDataUpdatedCallbacks: [],
  isSyncing: false,
  UNSYNCED_KEYS_STORAGE: "tapal_unsynced_records_v1",

  init() {
    const hardcoded = (CONFIG.DEFAULT_API_URL && !CONFIG.DEFAULT_API_URL.includes("PASTE_YOUR"))
      ? CONFIG.DEFAULT_API_URL.trim()
      : "";
    const saved = localStorage.getItem(CONFIG.API_URL_KEY) || "";
    this.apiUrl = hardcoded || saved;

    const cached = localStorage.getItem(CONFIG.STORAGE_KEY);
    if (cached) {
      try {
        const data = JSON.parse(cached);
        this.batches = data.batches || [];
        this.barcodes = data.barcodes || [];
        this.deliveries = data.deliveries || [];
        this.docScans = Array.isArray(data.docScans) ? data.docScans : [];
        this.addresses = (data.addresses && data.addresses.length) ? data.addresses : [...SAMPLE_ADDRESSES];
      } catch (e) {
        this.addresses = [...SAMPLE_ADDRESSES];
      }
    } else {
      this.addresses = [...SAMPLE_ADDRESSES];
    }

    this.notify();
    this.syncAll();

    setInterval(() => {
      if (!document.hidden) this.syncAll(true);
    }, 20000);

    document.addEventListener("visibilitychange", () => {
      if (!document.hidden) this.syncAll(true);
    });
  },

  onUpdate(fn) {
    this.onDataUpdatedCallbacks.push(fn);
  },

  notify() {
    this.onDataUpdatedCallbacks.forEach(fn => {
      try { fn(); } catch (err) { console.error(err); }
    });
  },

  saveCache() {
    localStorage.setItem(CONFIG.STORAGE_KEY, JSON.stringify({
      batches: this.batches,
      barcodes: this.barcodes,
      deliveries: this.deliveries,
      addresses: this.addresses,
      docScans: this.docScans
    }));
  },

  getUnsyncedRegistry() {
    try {
      return JSON.parse(localStorage.getItem(this.UNSYNCED_KEYS_STORAGE) || '{"batches":{},"deliveries":{},"deletedBatches":[],"deletedDeliveries":[]}');
    } catch (e) {
      return { batches: {}, deliveries: {}, deletedBatches: [], deletedDeliveries: [] };
    }
  },

  saveUnsyncedRegistry(reg) {
    localStorage.setItem(this.UNSYNCED_KEYS_STORAGE, JSON.stringify(reg));
  },

  recordLocalMutation(action, dataObj) {
    const reg = this.getUnsyncedRegistry();
    if (action === "saveBatch" && dataObj && dataObj.Batch_ID) {
      reg.batches[String(dataObj.Batch_ID)] = { ...dataObj };
      reg.deletedBatches = reg.deletedBatches.filter(id => id !== String(dataObj.Batch_ID));
    } else if (action === "deleteBatch" && dataObj && dataObj.Batch_ID) {
      delete reg.batches[String(dataObj.Batch_ID)];
      if (!reg.deletedBatches.includes(String(dataObj.Batch_ID))) {
        reg.deletedBatches.push(String(dataObj.Batch_ID));
      }
    } else if (action === "saveDelivery" && dataObj && dataObj.Task_ID) {
      reg.deliveries[String(dataObj.Task_ID)] = { ...dataObj };
      reg.deletedDeliveries = reg.deletedDeliveries.filter(id => id !== String(dataObj.Task_ID));
    } else if (action === "saveDeliveryBatch" && Array.isArray(dataObj)) {
      dataObj.forEach(item => {
        if (item && item.Task_ID) {
          reg.deliveries[String(item.Task_ID)] = { ...item };
          reg.deletedDeliveries = reg.deletedDeliveries.filter(id => id !== String(item.Task_ID));
        }
      });
    } else if (action === "deleteDelivery" && dataObj && dataObj.Task_ID) {
      delete reg.deliveries[String(dataObj.Task_ID)];
      if (!reg.deletedDeliveries.includes(String(dataObj.Task_ID))) {
        reg.deletedDeliveries.push(String(dataObj.Task_ID));
      }
    }
    this.saveUnsyncedRegistry(reg);
  },

  dedupeByKey(arr, key) {
    const seen = new Set();
    return arr.filter(item => {
      const id = String(item[key] || "").trim();
      if (!id || seen.has(id)) return false;
      seen.add(id);
      return true;
    });
  },

  normalizeDeliveryRow(t, idx = 0) {
    return {
      Task_ID: String(t.Task_ID || `TASK-${idx + 1}`),
      Direction: String(t.Direction || "Outward"),
      Created_DateTime: String(t.Created_DateTime || ""),
      Office_Name: String(t.Office_Name || ""),
      Designation: String(t.Designation || ""),
      Section: String(t.Section || ""),
      Nature: String(t.Nature || "File"),
      Item_Count: Number(t.Item_Count || 1),
      Nature_Mode: String(t.Nature_Mode || "Same"),
      Items_JSON: typeof t.Items_JSON === "string" ? t.Items_JSON : JSON.stringify(t.Items_JSON || []),
      Items_Summary: String(t.Items_Summary || ""),
      Description: String(t.Description || ""),
      Has_Attachments: String(t.Has_Attachments || "No"),
      Attachment_Count: Number(t.Attachment_Count || 0),
      Attachments_JSON: typeof t.Attachments_JSON === "string" ? t.Attachments_JSON : JSON.stringify(t.Attachments_JSON || []),
      Planned_Delivery_DT: String(t.Planned_Delivery_DT || ""),
      Urgency: String(t.Urgency || "Normal"),
      Delivery_Status: String(t.Delivery_Status || ""),
      Not_Delivered_Reason: String(t.Not_Delivered_Reason || ""),
      Completed_DateTime: String(t.Completed_DateTime || ""),
      Stage2_Receiver_Name: String(t.Stage2_Receiver_Name || ""),
      Stage2_Comments: String(t.Stage2_Comments || ""),
      Receipt_Given: String(t.Receipt_Given || ""),
      Receipt_No_Reason: String(t.Receipt_No_Reason || ""),
      Receiver_Name: String(t.Receiver_Name || ""),
      Reported_DateTime: String(t.Reported_DateTime || ""),
      Enquirer_Name: String(t.Enquirer_Name || ""),
      Enquiry_Text: String(t.Enquiry_Text || ""),
      Enquiries_JSON: typeof t.Enquiries_JSON === "string" ? t.Enquiries_JSON : JSON.stringify(t.Enquiries_JSON || []),
      Respondent_Name: String(t.Respondent_Name || ""),
      Reply_Text: String(t.Reply_Text || ""),
      Reply_DateTime: String(t.Reply_DateTime || ""),
      Report_Status: String(t.Report_Status || ""),
      Report_Method: String(t.Report_Method || ""),
      File_Given_By: String(t.File_Given_By || ""),
      RoundTrip_Purpose: String(t.RoundTrip_Purpose || ""),
      RoundTrip_Stops_JSON: typeof t.RoundTrip_Stops_JSON === "string" ? t.RoundTrip_Stops_JSON : JSON.stringify(t.RoundTrip_Stops_JSON || []),
      RoundTrip_Custody: String(t.RoundTrip_Custody || "With Me / In Transit")
    };
  },

  async syncAll(silent = false) {
    const badge = document.getElementById("syncStatus");
    if (!this.apiUrl || this.apiUrl.includes("PASTE_YOUR")) {
      if (badge) {
        badge.textContent = "Local";
        badge.className = "badge offline";
      }
      return;
    }

    if (this.isSyncing) return;
    this.isSyncing = true;

    try {
      if (!silent && badge) badge.textContent = "Syncing...";
      await this.flushQueue();

      const reg = this.getUnsyncedRegistry();
      for (const bId of Object.keys(reg.batches)) {
        await this.sendPostRaw("saveBatch", reg.batches[bId]);
      }
      for (const delBId of reg.deletedBatches) {
        await this.sendPostRaw("deleteBatch", { Batch_ID: delBId });
      }
      for (const tId of Object.keys(reg.deliveries)) {
        await this.sendPostRaw("saveDelivery", reg.deliveries[tId]);
      }
      for (const delTId of reg.deletedDeliveries) {
        await this.sendPostRaw("deleteDelivery", { Task_ID: delTId });
      }

      const sep = this.apiUrl.includes("?") ? "&" : "?";
      const res = await fetch(`${this.apiUrl}${sep}action=getAllData&_t=${Date.now()}`, {
        cache: "no-store"
      });
      const data = await res.json();

      if (data.status === "ok") {
        const remoteBatchMap = new Map();
        (data.batches || []).forEach(b => {
          const id = String(b.Batch_ID || "").trim();
          if (id && !reg.deletedBatches.includes(id)) {
            remoteBatchMap.set(id, b);
            if (reg.batches[id]) delete reg.batches[id];
          }
        });
        reg.deletedBatches = reg.deletedBatches.filter(id =>
          (data.batches || []).some(b => String(b.Batch_ID || "").trim() === id)
        );
        Object.keys(reg.batches).forEach(id => {
          remoteBatchMap.set(id, reg.batches[id]);
        });
        this.batches = this.dedupeByKey(Array.from(remoteBatchMap.values()), "Batch_ID");

        this.barcodes = data.barcodes || [];

        const remoteDelivMap = new Map();
        (data.deliveries || []).forEach((t, idx) => {
          const norm = this.normalizeDeliveryRow(t, idx);
          const id = norm.Task_ID.trim();
          if (id && !reg.deletedDeliveries.includes(id)) {
            remoteDelivMap.set(id, norm);
            if (reg.deliveries[id]) delete reg.deliveries[id];
          }
        });
        reg.deletedDeliveries = reg.deletedDeliveries.filter(id =>
          (data.deliveries || []).some(t => String(t.Task_ID || "").trim() === id)
        );
        Object.keys(reg.deliveries).forEach(id => {
          remoteDelivMap.set(id, this.normalizeDeliveryRow(reg.deliveries[id]));
        });
        this.deliveries = this.dedupeByKey(Array.from(remoteDelivMap.values()), "Task_ID");

        this.saveUnsyncedRegistry(reg);

        if (Array.isArray(data.docScans)) {
          this.docScans = data.docScans;
        }

        if (data.addresses && data.addresses.length > 0) {
          this.addresses = data.addresses.map((a, idx) => ({
            District_Sl: String(a.District_Sl || ""),
            Code: String(a.Code || a.Address_ID || `ROW-${idx + 1}`),
            Category: String(a.Category || ""),
            School: String(a.School || a.Office_Name || ""),
            Address_Line_1: String(a.Address_Line_1 || ""),
            Address_Line_2: String(a.Address_Line_2 || ""),
            District: String(a.District || a.District_Place || ""),
            State: String(a.State || ""),
            PIN: String(a.PIN || a.PIN_Code || ""),
            Country: String(a.Country || ""),
            Designation: String(a.Designation || ""),
            Principal_Name: String(a.Principal_Name || ""),
            Principal_Phone: String(a.Principal_Phone || ""),
            Clerk_Name: String(a.Clerk_Name || ""),
            Clerk_Phone: String(a.Clerk_Phone || ""),
            Office_Phone: String(a.Office_Phone || ""),
            Location_Coords: String(a.Location_Coords || ""),
            Updated_At: String(a.Updated_At || "")
          }));
        } else if (!this.addresses.length) {
          this.addresses = [...SAMPLE_ADDRESSES];
        }

        this.saveCache();
        this.notify();
        if (window.DocCapture && typeof window.DocCapture.onAppSynced === "function") {
          window.DocCapture.onAppSynced();
        }
        if (badge) {
          badge.textContent = "Synced ✓";
          badge.className = "badge online";
        }
      }
    } catch (e) {
      if (badge) {
        badge.textContent = "Offline";
        badge.className = "badge offline";
      }
    } finally {
      this.isSyncing = false;
    }
  },

  async sendPostRaw(action, dataObj) {
    await fetch(this.apiUrl, {
      method: "POST",
      mode: "no-cors",
      headers: { "Content-Type": "text/plain;charset=utf-8" },
      body: JSON.stringify({ action, data: dataObj })
    });
  },

  async pushAction(action, dataObj) {
    this.recordLocalMutation(action, dataObj);
    this.saveCache();
    this.notify();

    if (!this.apiUrl || this.apiUrl.includes("PASTE_YOUR")) return;

    const badge = document.getElementById("syncStatus");
    try {
      if (badge) badge.textContent = "Saving...";
      await this.sendPostRaw(action, dataObj);
      if (badge) {
        badge.textContent = "Saved ✓";
        badge.className = "badge online";
      }
      setTimeout(() => this.syncAll(true), 2000);
    } catch (e) {
      const q = JSON.parse(localStorage.getItem(CONFIG.QUEUE_KEY) || "[]");
      q.push({ action, data: dataObj });
      localStorage.setItem(CONFIG.QUEUE_KEY, JSON.stringify(q));
      if (badge) {
        badge.textContent = "Queued";
        badge.className = "badge offline";
      }
    }
  },

  async flushQueue() {
    const q = JSON.parse(localStorage.getItem(CONFIG.QUEUE_KEY) || "[]");
    if (!q.length) return;
    for (const item of q) {
      await this.sendPostRaw(item.action, item.data);
    }
    localStorage.removeItem(CONFIG.QUEUE_KEY);
  },

  rankByFrequency(values, fallbackList = []) {
    const counts = {};
    fallbackList.forEach(v => { counts[v] = 0.1; });
    values.forEach((v, idx) => {
      if (!v) return;
      const clean = String(v).trim();
      if (!clean) return;
      counts[clean] = (counts[clean] || 0) + 1 + Math.max(0, (50 - idx) * 0.01);
    });
    return Object.keys(counts).sort((a, b) => counts[b] - counts[a]);
  },

  isDeliveryDeleted(t) {
    return Boolean(t && String(t.Delivery_Status || "").startsWith("__BIN__|"));
  },

  parseDeletedDelivery(t) {
    const raw = String((t && t.Delivery_Status) || "");
    if (!raw.startsWith("__BIN__|")) return null;
    const parts = raw.split("|");
    return { deletedAt: parts[1] || "", prevStatus: parts.slice(2).join("|") };
  },

  isBatchDeleted(b) {
    if (!b || !b.Proof_Tracking_JSON) return false;
    try {
      const parsed = JSON.parse(b.Proof_Tracking_JSON);
      return Boolean(parsed && parsed._deleted);
    } catch (_) {
      return false;
    }
  },

  getBatchDeletedAt(b) {
    if (!b || !b.Proof_Tracking_JSON) return "";
    try {
      const parsed = JSON.parse(b.Proof_Tracking_JSON);
      return (parsed && parsed._deletedAt) || "";
    } catch (_) {
      return "";
    }
  },

  getActiveDeliveries() {
    return (this.deliveries || []).filter(t => !this.isDeliveryDeleted(t));
  },

  getActiveBatches() {
    return (this.batches || []).filter(b => !this.isBatchDeleted(b));
  },

  getNextSomSuggestion() {
    let maxNum = 0;
    let prefix = "";
    this.getActiveBatches().forEach(b => {
      if (!b.SOM_Number) return;
      const match = String(b.SOM_Number).trim().match(/^(.*?)(\d+)$/);
      if (match) {
        const num = parseInt(match[2], 10);
        if (num > maxNum) {
          maxNum = num;
          prefix = match[1];
        }
      }
    });
    return maxNum > 0 ? `${prefix}${maxNum + 1}` : "101";
  }
};

const DateTimeHelper = {
  nowLocalISO() {
    const d = new Date();
    d.setMinutes(d.getMinutes() - d.getTimezoneOffset());
    return d.toISOString().slice(0, 16);
  },

  toDateTimeLocalValue(raw) {
    if (!raw) return "";
    const str = String(raw).trim();

    if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?$/.test(str)) {
      return str.slice(0, 16);
    }

    const parsed = new Date(str);
    if (!isNaN(parsed.getTime())) {
      const local = new Date(parsed.getTime() - parsed.getTimezoneOffset() * 60000);
      return local.toISOString().slice(0, 16);
    }
    return "";
  },

  timestampMs(raw, fallbackId = "") {
    if (raw) {
      const parsed = new Date(String(raw).trim());
      if (!isNaN(parsed.getTime())) return parsed.getTime();
    }
    const idDigits = String(fallbackId || "").match(/(\d{10,13})/);
    return idDigits ? parseInt(idDigits[1], 10) : 0;
  },

  enforceNoFuture(inputEl, notifyUser = false) {
    if (inputEl.dataset.allowFuture === "true") return;
    const maxISO = this.nowLocalISO();
    inputEl.max = maxISO;
    if (inputEl.value && inputEl.value > maxISO) {
      inputEl.value = maxISO;
      if (notifyUser) showToast("Future date or time is not allowed.");
    }
  },

  stepDays(inputEl, deltaDays) {
    const maxISO = this.nowLocalISO();
    let base = inputEl.value ? new Date(inputEl.value) : new Date();
    if (isNaN(base.getTime())) base = new Date();
    base.setDate(base.getDate() + deltaDays);

    const local = new Date(base.getTime() - base.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
    if (local > maxISO && inputEl.dataset.allowFuture !== "true") {
      inputEl.value = maxISO;
      showToast("Cannot move past current date & time.");
    } else {
      inputEl.value = local;
    }
    if (inputEl.dataset.allowFuture !== "true") {
      inputEl.max = maxISO;
    }
  },

  formatShort(iso) {
    if (!iso) return "";
    const d = new Date(iso);
    if (isNaN(d.getTime())) return iso;
    return d.toLocaleString([], { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
  }
};

function showToast(msg) {
  const el = document.getElementById("toast");
  if (!el) return;
  el.textContent = msg;
  el.classList.remove("hidden");
  clearTimeout(el._t);
  el._t = setTimeout(() => el.classList.add("hidden"), 2800);
}

const HybridDropdown = {
  combos: new Map(),
  activeComboId: null,
  floatEl: null,
  _boundGlobal: false,

  ensureGlobal() {
    if (this._boundGlobal) return;
    this._boundGlobal = true;
    document.addEventListener("click", (e) => {
      if (!this.floatEl || this.floatEl.classList.contains("hidden")) return;
      if (this.floatEl.contains(e.target)) return;
      const cfg = this.activeComboId ? this.combos.get(this.activeComboId) : null;
      if (cfg && cfg.wrap && cfg.wrap.contains(e.target)) return;
      this.closeFloat();
    });
    const repositionIfOpen = () => {
      if (!this.activeComboId || !this.floatEl || this.floatEl.classList.contains("hidden")) return;
      const cfg = this.combos.get(this.activeComboId);
      if (cfg && cfg.wrap) this.positionFloat(cfg.wrap);
    };
    window.addEventListener("resize", repositionIfOpen);
    if (window.visualViewport) {
      window.visualViewport.addEventListener("resize", repositionIfOpen);
      window.visualViewport.addEventListener("scroll", repositionIfOpen);
    }
    document.addEventListener("scroll", (e) => {
      if (!this.floatEl || this.floatEl.classList.contains("hidden")) return;
      if (this.floatEl.contains(e.target)) return;
      if (Date.now() - (this._openedAt || 0) < 350) return;
      repositionIfOpen();
    }, true);
  },

  cleanOptions(rawList) {
    const out = [];
    const seen = new Set();
    (rawList || []).forEach(v => {
      const s = String(v || "").trim();
      const k = s.toLowerCase();
      if (s && !seen.has(k)) {
        seen.add(k);
        out.push(s);
      }
    });
    return out;
  },

  // Unified Floating Combo for all fields (keep bindSelect as alias for safety)
  bindSelect(inputId, options, cfg = {}) {
    this.bindCombo(inputId, options, cfg);
  },

  bindCombo(inputId, options, cfg = {}) {
    this.ensureGlobal();
    const inp = document.getElementById(inputId);
    if (!inp) return;
    if (cfg.chipContainerId) {
      const chips = document.getElementById(cfg.chipContainerId);
      if (chips) {
        chips.innerHTML = "";
        chips.classList.add("hidden");
      }
    }
    inp.removeAttribute("list");

    let entry = this.combos.get(inputId);
    if (!entry) {
      const wrap = document.createElement("div");
      wrap.className = "hd-combo-wrap";
      inp.parentNode.insertBefore(wrap, inp);
      wrap.appendChild(inp);

      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "hd-combo-btn";
      btn.textContent = "▾";
      btn.setAttribute("aria-label", "Show suggestions");
      wrap.appendChild(btn);

      btn.addEventListener("click", (e) => {
        e.stopPropagation();
        if (this.activeComboId === inputId && this.floatEl && !this.floatEl.classList.contains("hidden")) {
          this.closeFloat();
        } else {
          this.openCombo(inputId, false);
        }
      });

      inp.addEventListener("input", (e) => {
        if (!e.isTrusted) return;
        const val = String(inp.value || "").trim();
        if (val) {
          if (this.activeComboId !== inputId || !this.floatEl || this.floatEl.classList.contains("hidden")) {
            this.openCombo(inputId, true);
          } else {
            this.renderComboItems(inputId, true);
          }
        } else if (this.activeComboId === inputId && this.floatEl && !this.floatEl.classList.contains("hidden")) {
          this.renderComboItems(inputId, false);
        }
      });

      entry = { inp, wrap, btn, options: [], onChange: cfg.onChange || null };
      this.combos.set(inputId, entry);
    }

    entry.options = this.cleanOptions(options);
    if (cfg.onChange) entry.onChange = cfg.onChange;
  },

  openCombo(inputId, filterByText = false) {
    const entry = this.combos.get(inputId);
    if (!entry) return;
    this.closeFloat();

    if (!this.floatEl) {
      this.floatEl = document.createElement("div");
      this.floatEl.id = "hdFloatMenu";
      this.floatEl.className = "hd-float-menu hidden";
      document.body.appendChild(this.floatEl);
    }

    this._openedAt = Date.now();
    this.activeComboId = inputId;
    entry.btn.classList.add("is-open");
    this.renderComboItems(inputId, filterByText);
    this.positionFloat(entry.wrap);
  },

  renderComboItems(inputId, filterByText) {
    const entry = this.combos.get(inputId);
    if (!entry || !this.floatEl) return;
    const q = filterByText ? String(entry.inp.value || "").trim().toLowerCase() : "";
    const curVal = String(entry.inp.value || "").trim().toLowerCase();
    const list = q ? entry.options.filter(o => o.toLowerCase().includes(q)) : entry.options;

    this.floatEl.innerHTML = "";
    if (!list.length) {
      const empty = document.createElement("div");
      empty.className = "hd-float-empty";
      empty.textContent = q ? "No match — keep typing to use custom text" : "No saved suggestions yet";
      this.floatEl.appendChild(empty);
    } else {
      list.forEach(val => {
        const item = document.createElement("button");
        item.type = "button";
        item.className = "hd-float-item" + (val.toLowerCase() === curVal ? " is-selected" : "");
        item.textContent = val;
        item.addEventListener("click", () => {
          entry.inp.value = val;
          entry.inp.dispatchEvent(new Event("input", { bubbles: true }));
          if (typeof entry.onChange === "function") entry.onChange(val);
          this.closeFloat();
        });
        this.floatEl.appendChild(item);
      });
    }
    this.floatEl.classList.remove("hidden");
    this.positionFloat(entry.wrap);
  },

  positionFloat(anchorEl) {
    if (!this.floatEl || !anchorEl) return;
    const rect = anchorEl.getBoundingClientRect();
    const vv = window.visualViewport;
    const vw = vv ? vv.width : window.innerWidth;
    const vh = vv ? vv.height : window.innerHeight;
    const vTop = vv ? vv.offsetTop : 0;

    const width = Math.max(200, Math.min(rect.width, vw - 16));
    this.floatEl.style.width = `${width}px`;
    this.floatEl.style.left = `${Math.max(8, Math.min(rect.left, vw - width - 8))}px`;

    const spaceBelow = (vTop + vh) - rect.bottom - 10;
    const spaceAbove = rect.top - vTop - 10;
    const openUp = spaceBelow < 150 && spaceAbove > spaceBelow;
    const maxH = Math.max(120, Math.min(280, openUp ? spaceAbove : spaceBelow));
    this.floatEl.style.maxHeight = `${maxH}px`;

    const actualH = Math.min(maxH, this.floatEl.scrollHeight || maxH);
    if (openUp) {
      this.floatEl.style.top = `${Math.max(vTop + 8, rect.top - actualH - 4)}px`;
    } else {
      this.floatEl.style.top = `${rect.bottom + 4}px`;
    }
  },

  closeFloat() {
    if (this.activeComboId) {
      const prev = this.combos.get(this.activeComboId);
      if (prev && prev.btn) prev.btn.classList.remove("is-open");
    }
    this.activeComboId = null;
    if (this.floatEl) this.floatEl.classList.add("hidden");
  },

  syncAll() {
    this.closeFloat();
  }
};

const RecycleBin = {
  init() {
    const btnOpen = document.getElementById("btnOpenRecycleBin");
    const btnClose1 = document.getElementById("btnCloseRecycleBin");
    const btnClose2 = document.getElementById("btnCloseRecycleBin2");
    const btnEmpty = document.getElementById("btnEmptyRecycleBin");
    const listEl = document.getElementById("recycleBinList");

    if (btnOpen) {
      btnOpen.addEventListener("click", () => {
        document.getElementById("settingsModal")?.classList.add("hidden");
        this.render();
        document.getElementById("recycleBinModal")?.classList.remove("hidden");
      });
    }
    [btnClose1, btnClose2].forEach(b => {
      if (b) b.addEventListener("click", () => document.getElementById("recycleBinModal")?.classList.add("hidden"));
    });
    if (btnEmpty) btnEmpty.addEventListener("click", () => this.emptyAll());

    if (listEl) {
      listEl.addEventListener("click", (e) => {
        const resBtn = e.target.closest("[data-bin-restore]");
        if (resBtn) {
          this.restoreItem(resBtn.dataset.binKind, resBtn.dataset.binRestore);
          return;
        }
        const delBtn = e.target.closest("[data-bin-perm]");
        if (delBtn) {
          this.deleteForever(delBtn.dataset.binKind, delBtn.dataset.binPerm);
        }
      });
    }

    AppStore.onUpdate(() => this.updateCountBadge());
  },

  getBinnedItems() {
    const delivs = (AppStore.deliveries || [])
      .filter(t => AppStore.isDeliveryDeleted(t))
      .map(t => {
        const info = AppStore.parseDeletedDelivery(t) || {};
        return {
          kind: "delivery",
          id: String(t.Task_ID),
          title: `${t.Direction || "Outward"} — ${t.Office_Name || "Task"}`,
          sub: t.Items_Summary || t.Enquiry_Text || t.Nature || "",
          deletedAt: info.deletedAt || "",
          ts: DateTimeHelper.timestampMs(info.deletedAt, t.Task_ID)
        };
      });

    const batches = (AppStore.batches || [])
      .filter(b => AppStore.isBatchDeleted(b))
      .map(b => {
        const dt = AppStore.getBatchDeletedAt(b);
        return {
          kind: "postage",
          id: String(b.Batch_ID),
          title: `✉️ Postage — SOM #${b.SOM_Number || "?"}`,
          sub: `${b.Total_Articles || 0} Postage (Speed: ${b.Speed_Posts || 0}, R Parcel: ${b.Registered_Parcels || 0}, Ordinary: ${b.Ordinary_Posts || 0})`,
          deletedAt: dt,
          ts: DateTimeHelper.timestampMs(dt, b.Batch_ID)
        };
      });

    return [...delivs, ...batches].sort((a, b) => b.ts - a.ts);
  },

  updateCountBadge() {
    const el = document.getElementById("recycleBinCount");
    if (el) el.textContent = String(this.getBinnedItems().length);
  },

  render() {
    const items = this.getBinnedItems();
    this.updateCountBadge();
    const listEl = document.getElementById("recycleBinList");
    const emptyBtn = document.getElementById("btnEmptyRecycleBin");
    if (emptyBtn) emptyBtn.classList.toggle("hidden", items.length === 0);
    if (!listEl) return;

    if (!items.length) {
      listEl.innerHTML = `<div class="card muted small" style="text-align:center;">Recycle Bin is empty.</div>`;
      return;
    }

    const esc = (s) => String(s || "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
    listEl.innerHTML = items.map(it => `
      <div class="history-item" style="margin-bottom:8px;">
        <div class="row-between">
          <strong>${esc(it.title)}</strong>
          <span class="small muted">${esc(DateTimeHelper.formatShort(it.deletedAt) || "")}</span>
        </div>
        ${it.sub ? `<div class="small muted mt-6">${esc(it.sub)}</div>` : ""}
        <div class="row-gap mt-8">
          <button type="button" class="btn-mini accent" style="flex:1;" data-bin-kind="${it.kind}" data-bin-restore="${esc(it.id)}">↩ Restore</button>
          <button type="button" class="btn-mini" style="color:var(--danger); border-color:#fecaca;" data-bin-kind="${it.kind}" data-bin-perm="${esc(it.id)}">✕ Delete Forever</button>
        </div>
      </div>
    `).join("");
  },

  async restoreItem(kind, id) {
    if (kind === "delivery") {
      const t = AppStore.deliveries.find(x => String(x.Task_ID) === String(id));
      if (!t) return;
      const info = AppStore.parseDeletedDelivery(t);
      t.Delivery_Status = info ? info.prevStatus : "";
      await AppStore.pushAction("saveDelivery", t);
      showToast(`Restored ${t.Office_Name || "task"} ✓`);
    } else if (kind === "postage") {
      const b = AppStore.batches.find(x => String(x.Batch_ID) === String(id));
      if (!b) return;
      const somConflict = AppStore.getActiveBatches().some(
        x => String(x.SOM_Number).trim().toLowerCase() === String(b.SOM_Number).trim().toLowerCase()
      );
      if (somConflict) {
        showToast(`SOM #${b.SOM_Number} is already in use by an active batch.`);
        return;
      }
      let pt = {};
      try { pt = JSON.parse(b.Proof_Tracking_JSON || "{}"); } catch (_) {}
      delete pt._deleted;
      delete pt._deletedAt;
      b.Proof_Tracking_JSON = JSON.stringify(pt);
      await AppStore.pushAction("saveBatch", b);
      showToast(`Restored SOM #${b.SOM_Number} ✓`);
    }
    this.render();
  },

  async deleteForever(kind, id) {
    if (!confirm("Permanently delete this record from Google Sheets? This cannot be undone.")) return;
    if (kind === "delivery") {
      const idx = AppStore.deliveries.findIndex(x => String(x.Task_ID) === String(id));
      if (idx !== -1) {
        const removed = AppStore.deliveries.splice(idx, 1)[0];
        await AppStore.pushAction("deleteDelivery", { Task_ID: removed.Task_ID });
      }
    } else if (kind === "postage") {
      const idx = AppStore.batches.findIndex(x => String(x.Batch_ID) === String(id));
      if (idx !== -1) {
        const removed = AppStore.batches.splice(idx, 1)[0];
        await AppStore.pushAction("deleteBatch", { Batch_ID: removed.Batch_ID });
      }
    }
    this.render();
    showToast("Permanently deleted");
  },

  async emptyAll() {
    const items = this.getBinnedItems();
    if (!items.length) return;
    if (!confirm(`Permanently delete all ${items.length} item(s) in Recycle Bin? This cannot be undone.`)) return;
    for (const it of items) {
      if (it.kind === "delivery") {
        const idx = AppStore.deliveries.findIndex(x => String(x.Task_ID) === String(it.id));
        if (idx !== -1) {
          const removed = AppStore.deliveries.splice(idx, 1)[0];
          await AppStore.pushAction("deleteDelivery", { Task_ID: removed.Task_ID });
        }
      } else if (it.kind === "postage") {
        const idx = AppStore.batches.findIndex(x => String(x.Batch_ID) === String(it.id));
        if (idx !== -1) {
          const removed = AppStore.batches.splice(idx, 1)[0];
          await AppStore.pushAction("deleteBatch", { Batch_ID: removed.Batch_ID });
        }
      }
    }
    this.render();
    showToast("Recycle Bin emptied");
  }
};

document.addEventListener("DOMContentLoaded", () => {
  const settingsModal = document.getElementById("settingsModal");
  if (settingsModal) settingsModal.classList.add("hidden");

  document.querySelectorAll(".nav-tab").forEach(tab => {
    tab.addEventListener("click", (e) => {
      e.stopPropagation();
      document.querySelectorAll(".nav-tab").forEach(t => t.classList.remove("active"));
      tab.classList.add("active");
      const target = tab.dataset.tab;
      document.querySelectorAll(".module-view").forEach(v => v.classList.add("hidden"));
      const viewEl = document.getElementById(`view-${target}`);
      if (viewEl) viewEl.classList.remove("hidden");

      if (target === "address" && typeof AddressModule !== "undefined") {
        AddressModule.renderDistrictFilters();
        AddressModule.renderDirectory();
      }
    });
  });

  document.querySelectorAll("input[type='datetime-local']").forEach(inp => {
    inp.addEventListener("focus", () => DateTimeHelper.enforceNoFuture(inp, false));
    inp.addEventListener("change", () => DateTimeHelper.enforceNoFuture(inp, true));
  });

  document.addEventListener("click", (e) => {
    if (e.target.dataset.stepDt) {
      const inp = document.getElementById(e.target.dataset.stepDt);
      DateTimeHelper.stepDays(inp, parseInt(e.target.dataset.days, 10));
    }
    if (e.target.dataset.nowDt) {
      const inp = document.getElementById(e.target.dataset.nowDt);
      inp.value = DateTimeHelper.nowLocalISO();
      if (inp.dataset.allowFuture !== "true") {
        inp.max = inp.value;
      }
    }
  });

  RecycleBin.init();

  const btnSettings = document.getElementById("btnSettings");
  if (btnSettings) {
    btnSettings.addEventListener("click", (e) => {
      e.stopPropagation();
      document.getElementById("settingsApiUrl").value = AppStore.apiUrl.includes("PASTE_YOUR") ? "" : AppStore.apiUrl;
      RecycleBin.updateCountBadge();
      settingsModal.classList.remove("hidden");
    });
  }

  const btnCloseSettings = document.getElementById("btnCloseSettings");
  if (btnCloseSettings) {
    btnCloseSettings.addEventListener("click", () => settingsModal.classList.add("hidden"));
  }

  const btnSaveSettings = document.getElementById("btnSaveSettings");
  if (btnSaveSettings) {
    btnSaveSettings.addEventListener("click", () => {
      const val = document.getElementById("settingsApiUrl").value.trim();
      if (val) {
        AppStore.apiUrl = val;
        localStorage.setItem(CONFIG.API_URL_KEY, val);
        settingsModal.classList.add("hidden");
        AppStore.syncAll();
      }
    });
  }

  const btnSyncNow = document.getElementById("btnSyncNow");
  if (btnSyncNow) {
    btnSyncNow.addEventListener("click", () => AppStore.syncAll());
  }

  AppStore.init();
});
