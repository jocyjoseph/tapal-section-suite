const AddressModule = {
  selectedDistrict: "ALL",
  selectedCategory: "ALL",
  selectedDirCodes: new Set(),
  dirVisibleLimit: 100,
  EXCLUDED_DISTRICTS: ["trivandrum service centre"],

  // Multiple Named Print Batches
  printBatches: [],
  activePrintBatchId: null,
  checkedQueueKeys: new Set(),

  // Multiple Named Call Lists
  callLists: [],
  activeCallListId: null,
  checkedCallKeys: new Set(),

  // Mass WhatsApp Runner State
  massWaQueue: [],
  massWaIdx: 0,

  activeCallCtx: null,
  activeMsgCtx: null,
  pendingMsgChannel: null,
  largeList: [],
  largeIdx: 0,
  largeFontSize: 24,
  editingAddrCode: null,
  pendingAddrUpdate: null,
  dismissedDupInputs: new Set(),
  savedDocTitle: "VHSE Tapal Suite",

  // Config-driven Contact Type Profiles (Future-proof)
  CONTACT_TYPES: {
    "Government": {
      label: "Government",
      cardClass: "contact-card-govt",
      badgeClass: "cat-govt",
      isSchool: true,
      hasCode: true,
      lockName: true,
      hasDesignation: false,
      codePrefix: "CNT",
      nameLabel: "School Name (Locked)"
    },
    "Aided": {
      label: "Aided",
      cardClass: "contact-card-aided",
      badgeClass: "cat-aided",
      isSchool: true,
      hasCode: true,
      lockName: true,
      hasDesignation: false,
      codePrefix: "CNT",
      nameLabel: "School Name (Locked)"
    },
    "Regional Office": {
      label: "Regional Office",
      cardClass: "contact-card-regional",
      badgeClass: "cat-regional",
      isSchool: false,
      hasCode: false,
      lockName: false,
      hasDesignation: true,
      codePrefix: "REG",
      nameLabel: "Regional Office Name"
    },
    "Treasury": {
      label: "Treasury",
      cardClass: "contact-card-treasury",
      badgeClass: "cat-treasury",
      isSchool: false,
      hasCode: false,
      lockName: false,
      hasDesignation: true,
      codePrefix: "TR",
      nameLabel: "Treasury Name"
    },
    "Exam Camp": {
      label: "Exam Camp",
      cardClass: "contact-card-camp",
      badgeClass: "cat-camp",
      isSchool: false,
      hasCode: false,
      lockName: false,
      hasDesignation: true,
      codePrefix: "EC",
      nameLabel: "Exam Camp Name"
    },
    "Offices": {
      label: "Offices",
      cardClass: "contact-card-office",
      badgeClass: "cat-office",
      isSchool: false,
      hasCode: false,
      lockName: false,
      hasDesignation: true,
      codePrefix: "OFF",
      nameLabel: "Office / Institution Name"
    },
    "Personal": {
      label: "Personal",
      cardClass: "contact-card-personal",
      badgeClass: "cat-personal",
      isSchool: false,
      hasCode: false,
      lockName: false,
      hasDesignation: false,
      codePrefix: "PER",
      nameLabel: "Full Name"
    }
  },

  init() {
    try {
      const savedBatches = JSON.parse(localStorage.getItem("tapal_print_batches_v1") || "null");
      if (Array.isArray(savedBatches) && savedBatches.length) {
        this.printBatches = savedBatches;
        this.activePrintBatchId = localStorage.getItem("tapal_active_print_batch_id") || savedBatches[0].id;
      } else {
        const legacyQ = JSON.parse(localStorage.getItem("tapal_addr_queue_v2") || "[]");
        const defaultBatchId = "PB-" + Date.now();
        this.printBatches = [{
          id: defaultBatchId,
          name: "General Print Batch",
          createdAt: DateTimeHelper.nowLocalISO(),
          items: Array.isArray(legacyQ) ? legacyQ : []
        }];
        this.activePrintBatchId = defaultBatchId;
        this.savePrintBatchesState();
      }
      const activeBatch = this.getActivePrintBatch();
      if (activeBatch) {
        activeBatch.items.forEach(item => this.checkedQueueKeys.add(item._qKey));
      }
    } catch (e) {
      const fallbackBatchId = "PB-" + Date.now();
      this.printBatches = [{ id: fallbackBatchId, name: "General Print Batch", createdAt: DateTimeHelper.nowLocalISO(), items: [] }];
      this.activePrintBatchId = fallbackBatchId;
    }

    try {
      const savedLists = JSON.parse(localStorage.getItem("tapal_call_lists_v1") || "null");
      if (Array.isArray(savedLists) && savedLists.length) {
        this.callLists = savedLists;
        this.activeCallListId = localStorage.getItem("tapal_active_call_list_id") || savedLists[0].id;
      } else {
        const legacyCalls = JSON.parse(localStorage.getItem("tapal_call_queue_v1") || "[]");
        const defaultId = "CL-" + Date.now();
        this.callLists = [{
          id: defaultId,
          name: "General Call List",
          eventInfo: "",
          createdAt: DateTimeHelper.nowLocalISO(),
          items: Array.isArray(legacyCalls) ? legacyCalls : []
        }];
        this.activeCallListId = defaultId;
        this.saveCallListsState();
      }
      const activeList = this.getActiveCallList();
      if (activeList) {
        activeList.items.forEach(item => this.checkedCallKeys.add(item._cKey));
      }
    } catch (e) {
      const fallbackId = "CL-" + Date.now();
      this.callLists = [{ id: fallbackId, name: "General Call List", eventInfo: "", createdAt: DateTimeHelper.nowLocalISO(), items: [] }];
      this.activeCallListId = fallbackId;
    }

    // Designation is not required for Personal contacts
    const perDesigInp = document.getElementById("newPerDesig");
    if (perDesigInp && perDesigInp.closest(".form-group")) {
      perDesigInp.closest(".form-group").classList.add("hidden");
    }

    this.bindEvents();
    AppStore.onUpdate(() => {
      this.renderDistrictFilters();
      this.renderDirectory();
      this.renderQueue();
      this.renderCallQueue();
    });
  },

  // =========================================================
  // SECURITY, HTML ESCAPING & DATA VALIDATION ENGINE
  // =========================================================
  escapeHTML(str) {
    return String(str === null || str === undefined ? "" : str)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  },

  sanitizeTel(phone) {
    return String(phone || "").replace(/[^0-9+]/g, "");
  },

  cleanSingleLine(str) {
    return String(str || "").replace(/[\u0000-\u001F\u007F]/g, "").replace(/\s+/g, " ").trim();
  },

  hasAngleBrackets(str) {
    return /[<>]/.test(String(str || ""));
  },

  hasFormulaPrefix(str) {
    return /^[=@+\-]/.test(String(str || "").trim());
  },

  isRepeatedDummy(str) {
    const letters = String(str || "").replace(/\s+/g, "").toLowerCase();
    return letters.length >= 4 && /^(.)\1+$/.test(letters);
  },

  showFieldError(inputEl, message) {
    if (!inputEl) return;
    inputEl.classList.add("input-invalid");
    const anchor = inputEl.closest(".row-gap") && inputEl.closest(".row-gap").querySelector("button")
      ? inputEl.closest(".row-gap")
      : inputEl;
    const errId = `${inputEl.id || "field"}_errMsg`;
    let errEl = anchor.parentElement ? anchor.parentElement.querySelector(`#${errId}`) : null;
    if (!errEl) {
      errEl = document.createElement("div");
      errEl.id = errId;
      errEl.className = "field-error-msg";
      anchor.insertAdjacentElement("afterend", errEl);
    }
    errEl.textContent = message;
  },

  clearFieldError(inputEl) {
    if (!inputEl) return;
    inputEl.classList.remove("input-invalid");
    const container = inputEl.closest(".form-group") || inputEl.parentElement;
    if (!container) return;
    const errId = `${inputEl.id || "field"}_errMsg`;
    const errEl = container.querySelector(`#${errId}`);
    if (errEl) errEl.remove();
  },

  clearFormErrors(containerEl) {
    if (!containerEl) return;
    containerEl.querySelectorAll(".input-invalid").forEach(el => el.classList.remove("input-invalid"));
    containerEl.querySelectorAll(".field-error-msg").forEach(el => el.remove());
  },

  validateTextField(val, opts = {}) {
    const {
      label = "Field",
      required = false,
      minLen = 0,
      maxLen = 120,
      pattern = null,
      patternMsg = "",
      rejectFormula = true,
      rejectDummy = false,
      rejectValues = []
    } = opts;
    const clean = this.cleanSingleLine(val);
    if (!clean) {
      return required ? { ok: false, error: `${label} is required.` } : { ok: true, value: "" };
    }
    if (this.hasAngleBrackets(clean)) {
      return { ok: false, error: `${label} cannot contain < or > characters.` };
    }
    if (rejectFormula && this.hasFormulaPrefix(clean)) {
      return { ok: false, error: `${label} cannot start with =, @, +, or -.` };
    }
    if (minLen && clean.length < minLen) {
      return { ok: false, error: `${label} must be at least ${minLen} characters.` };
    }
    if (maxLen && clean.length > maxLen) {
      return { ok: false, error: `${label} must be under ${maxLen} characters.` };
    }
    if (rejectDummy && this.isRepeatedDummy(clean)) {
      return { ok: false, error: `Enter a valid ${label.toLowerCase()}.` };
    }
    if (rejectValues.length && rejectValues.includes(clean.toLowerCase())) {
      return { ok: false, error: `"${clean}" is not a valid ${label.toLowerCase()}.` };
    }
    if (pattern && !pattern.test(clean)) {
      return { ok: false, error: patternMsg || `${label} contains invalid characters.` };
    }
    return { ok: true, value: clean };
  },

  validatePhone(raw, { required = false, label = "Phone number" } = {}) {
    const trimmed = String(raw || "").trim();
    if (!trimmed) {
      return required ? { ok: false, error: `${label} is required.` } : { ok: true, value: "" };
    }
    if (this.hasAngleBrackets(trimmed) || /^[=@]/.test(trimmed)) {
      return { ok: false, error: `Invalid characters in ${label.toLowerCase()}.` };
    }
    if (/[,/;|\n]/.test(trimmed)) {
      return { ok: false, error: `Enter only one ${label.toLowerCase()} per field.` };
    }
    if (!/^[0-9+\-\s()]+$/.test(trimmed)) {
      return { ok: false, error: `${label} can only contain digits, spaces, +, or -.` };
    }

    let digits = trimmed.replace(/\D/g, "");
    if (digits.length === 12 && digits.startsWith("91")) {
      digits = digits.slice(2);
    } else if (digits.length === 11 && digits.startsWith("0") && /^[6-9]/.test(digits.slice(1))) {
      // Allow 0-prefixed mobile only if not STD; normalize to 10 digits
      digits = digits.slice(1);
    }

    const dummySet = new Set([
      "0000000000", "1111111111", "2222222222", "3333333333", "4444444444",
      "5555555555", "6666666666", "7777777777", "8888888888", "9999999999",
      "1234567890", "0123456789", "9876543210", "00000000000"
    ]);
    if (dummySet.has(digits) || /^(\d)\1{9,10}$/.test(digits)) {
      return { ok: false, error: `Enter a real ${label.toLowerCase()}.` };
    }

    const isMobile = /^[6-9]\d{9}$/.test(digits);
    const isLandline = /^0[1-9]\d{8,9}$/.test(digits);
    if (!isMobile && !isLandline) {
      return { ok: false, error: `Enter a valid 10-digit mobile or STD landline (e.g. 0471-2332120).` };
    }
    return { ok: true, value: trimmed.replace(/\s+/g, " ") };
  },

  validatePin(raw, country = "India") {
    const clean = this.cleanSingleLine(raw);
    if (!clean) return { ok: true, value: "" };
    const isIndia = !country || country.trim().toLowerCase() === "india";
    if (isIndia) {
      if (!/^[1-9]\d{5}$/.test(clean)) {
        return { ok: false, error: "Indian PIN code must be 6 digits (cannot start with 0)." };
      }
      return { ok: true, value: clean };
    }
    if (!/^[A-Za-z0-9 -]{4,10}$/.test(clean)) {
      return { ok: false, error: "Postal code must be 4–10 letters/digits." };
    }
    return { ok: true, value: clean };
  },

  validateCoords(raw, state = "Kerala") {
    const trimmed = String(raw || "").trim();
    if (!trimmed) return { ok: true, value: "" };
    const parsed = this.parseCoordsFromText(trimmed);
    if (parsed && parsed.isShortLink) {
      return { ok: false, error: "Short Maps link detected — open it in Google Maps and paste the coordinates (lat, lng)." };
    }
    if (!parsed || !parsed.formatted) {
      return { ok: false, error: "Enter valid GPS coordinates (e.g. 8.501200, 76.948500) or a Google Maps link." };
    }
    const isKerala = !state || state.trim().toLowerCase() === "kerala";
    if (isKerala && (parsed.lat < 8.0 || parsed.lat > 12.9 || parsed.lng < 74.8 || parsed.lng > 77.5)) {
      return { ok: false, error: "Coordinates are outside Kerala (Lat 8.0–12.9, Lng 74.8–77.5). Change State if outside Kerala." };
    }
    return { ok: true, value: parsed.formatted };
  },

  validateContactFields(containerEl, fieldChecks) {
    this.clearFormErrors(containerEl);
    let firstInvalidEl = null;
    const values = {};

    for (const check of fieldChecks) {
      const el = document.getElementById(check.id);
      if (!el || check.skip) {
        values[check.key] = "";
        continue;
      }
      const res = check.fn(el.value);
      if (!res.ok) {
        this.showFieldError(el, res.error);
        if (!firstInvalidEl) firstInvalidEl = el;
      } else {
        values[check.key] = res.value;
      }
    }

    if (firstInvalidEl) {
      firstInvalidEl.focus();
      firstInvalidEl.scrollIntoView({ behavior: "smooth", block: "center" });
      showToast("Please fix the highlighted field(s).");
      return { ok: false, values };
    }
    return { ok: true, values };
  },

  // =========================================================
  // GATE GPS COORDINATES, MAPS LINK PARSER & ACCURACY METER
  // =========================================================
  getGatePinStore() {
    try {
      const raw = JSON.parse(localStorage.getItem("tapal_gate_pins_v1") || "null");
      if (raw && typeof raw === "object") {
        return {
          byCode: raw.byCode && typeof raw.byCode === "object" ? raw.byCode : {},
          byName: raw.byName && typeof raw.byName === "object" ? raw.byName : {},
          aliases: raw.aliases && typeof raw.aliases === "object" ? raw.aliases : {}
        };
      }
    } catch (e) {}
    return { byCode: {}, byName: {}, aliases: {} };
  },

  saveGatePinStore(store) {
    localStorage.setItem("tapal_gate_pins_v1", JSON.stringify(store));
  },

  parseCoordsFromText(raw) {
    const str = String(raw || "").trim();
    if (!str) return null;

    if (/maps\.app\.goo\.gl|goo\.gl\/maps/i.test(str) && !/[-+]?\d{1,2}\.\d{3,}/.test(str)) {
      return { isShortLink: true };
    }

    const patterns = [
      /[?&](?:q|query|destination|ll|center)=([-+]?\d{1,2}\.\d+)[,\s]+([-+]?\d{1,3}\.\d+)/i,
      /@([-+]?\d{1,2}\.\d+),([-+]?\d{1,3}\.\d+)/,
      /!3d([-+]?\d{1,2}\.\d+)!4d([-+]?\d{1,3}\.\d+)/,
      /geo:([-+]?\d{1,2}\.\d+),([-+]?\d{1,3}\.\d+)/i,
      /([-+]?\d{1,2}\.\d{3,})[,\s]+([-+]?\d{1,3}\.\d{3,})/
    ];

    for (const rx of patterns) {
      const m = str.match(rx);
      if (m) {
        const lat = parseFloat(m[1]);
        const lng = parseFloat(m[2]);
        if (!isNaN(lat) && !isNaN(lng) && lat >= -90 && lat <= 90 && lng >= -180 && lng <= 180 && (lat !== 0 || lng !== 0)) {
          return {
            lat,
            lng,
            formatted: `${lat.toFixed(6)}, ${lng.toFixed(6)}`
          };
        }
      }
    }
    return null;
  },

  getContactCoords(a) {
    if (!a) return "";
    const direct = this.parseCoordsFromText(a.Location_Coords || "");
    if (direct && direct.formatted) return direct.formatted;

    const store = this.getGatePinStore();
    const code = String(a.Code || "").trim();
    if (code && store.byCode[code] && store.byCode[code].coords) {
      return store.byCode[code].coords;
    }
    const nameKey = String(a.School || "").trim().toLowerCase();
    if (nameKey && store.byName[nameKey] && store.byName[nameKey].coords) {
      return store.byName[nameKey].coords;
    }
    return "";
  },

  setContactCoords(code, schoolName, coordsStr, accuracy = null) {
    const store = this.getGatePinStore();
    const parsed = this.parseCoordsFromText(coordsStr);
    const cleanCode = String(code || "").trim();
    const cleanNameKey = String(schoolName || "").trim().toLowerCase();

    if (parsed && parsed.formatted) {
      const entry = {
        coords: parsed.formatted,
        accuracy: accuracy !== null && accuracy !== undefined ? Number(accuracy) : null,
        updatedAt: DateTimeHelper.nowLocalISO()
      };
      if (cleanCode) store.byCode[cleanCode] = entry;
      if (cleanNameKey) store.byName[cleanNameKey] = { ...entry, code: cleanCode };
    } else {
      if (cleanCode) delete store.byCode[cleanCode];
      if (cleanNameKey) delete store.byName[cleanNameKey];
    }

    this.saveGatePinStore(store);

    if (cleanCode && typeof AppStore !== "undefined" && Array.isArray(AppStore.addresses)) {
      const addr = AppStore.addresses.find(x => String(x.Code) === cleanCode);
      if (addr) {
        addr.Location_Coords = parsed && parsed.formatted ? parsed.formatted : "";
      }
    }
  },

  captureGpsIntoInput(inputEl, statusEl, triggerBtn = null) {
    if (!inputEl) return;
    if (!navigator.geolocation) {
      if (statusEl) {
        statusEl.style.color = "#dc2626";
        statusEl.textContent = "GPS location is not supported on this device/browser.";
      }
      showToast("GPS not supported on this browser");
      return;
    }

    if (triggerBtn) triggerBtn.disabled = true;
    if (statusEl) {
      statusEl.style.color = "#0f4c81";
      statusEl.textContent = "📡 Acquiring high-accuracy GPS signal...";
    }

    navigator.geolocation.getCurrentPosition(
      (pos) => {
        if (triggerBtn) triggerBtn.disabled = false;
        const lat = pos.coords.latitude;
        const lng = pos.coords.longitude;
        const acc = Math.round(pos.coords.accuracy || 0);
        const formatted = `${lat.toFixed(6)}, ${lng.toFixed(6)}`;

        inputEl.value = formatted;
        inputEl.dataset.gpsAccuracy = String(acc);

        if (statusEl) {
          if (acc > 50) {
            statusEl.style.color = "#b45309";
            statusEl.innerHTML = `⚠️ Low GPS accuracy (<strong>±${acc} m</strong>) — step near the entrance and tap Capture GPS again, or paste a Maps pin for better precision.`;
          } else {
            statusEl.style.color = "#15803d";
            statusEl.innerHTML = `✓ Gate GPS captured: <strong>${formatted}</strong> (Accuracy: <strong>±${acc} m</strong>)`;
          }
        }
        showToast(acc > 50 ? `Captured with low accuracy (±${acc} m)` : `Gate GPS captured (±${acc} m) ✓`);
      },
      (err) => {
        if (triggerBtn) triggerBtn.disabled = false;
        let msg = "Unable to capture GPS location.";
        if (err.code === 1) msg = "Location permission denied. Allow location access in browser settings.";
        else if (err.code === 2) msg = "GPS signal unavailable. Move outdoors or paste a Maps pin link.";
        else if (err.code === 3) msg = "GPS timed out. Try again near an open entrance.";

        if (statusEl) {
          statusEl.style.color = "#dc2626";
          statusEl.textContent = `✕ ${msg}`;
        }
        showToast(msg);
      },
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 0 }
    );
  },

  normalizeCoordsInputField(inputEl, statusEl) {
    if (!inputEl) return;
    const raw = inputEl.value.trim();
    if (!raw) {
      if (statusEl) statusEl.textContent = "";
      delete inputEl.dataset.gpsAccuracy;
      return;
    }
    const parsed = this.parseCoordsFromText(raw);
    if (parsed && parsed.isShortLink) {
      if (statusEl) {
        statusEl.style.color = "#b45309";
        statusEl.textContent = "⚠️ Short Maps link detected — open it in Google Maps, copy the coordinates (lat, lng), and paste here.";
      }
      return;
    }
    if (parsed && parsed.formatted) {
      inputEl.value = parsed.formatted;
      if (statusEl && !inputEl.dataset.gpsAccuracy) {
        statusEl.style.color = "#15803d";
        statusEl.innerHTML = `✓ Valid coordinates: <strong>${parsed.formatted}</strong>`;
      }
    } else if (statusEl) {
      statusEl.style.color = "#dc2626";
      statusEl.textContent = "Could not recognize coordinates. Use format: 8.501200, 76.948500 or paste a Google Maps URL.";
    }
  },

  // =========================================================
  // NAVIGATION & SHARED STATE HELPERS
  // =========================================================
  getActivePrintBatch() {
    let found = this.printBatches.find(b => b.id === this.activePrintBatchId);
    if (!found && this.printBatches.length) {
      found = this.printBatches[0];
      this.activePrintBatchId = found.id;
    }
    return found;
  },

  getActiveCallList() {
    let found = this.callLists.find(l => l.id === this.activeCallListId);
    if (!found && this.callLists.length) {
      found = this.callLists[0];
      this.activeCallListId = found.id;
    }
    return found;
  },

  savePrintBatchesState() {
    localStorage.setItem("tapal_print_batches_v1", JSON.stringify(this.printBatches));
    localStorage.setItem("tapal_active_print_batch_id", this.activePrintBatchId || "");
    this.updateBadges();
  },

  saveCallListsState() {
    localStorage.setItem("tapal_call_lists_v1", JSON.stringify(this.callLists));
    localStorage.setItem("tapal_active_call_list_id", this.activeCallListId || "");
    this.updateBadges();
  },

  updateBadges() {
    const activeBatch = this.getActivePrintBatch();
    const batchItems = activeBatch ? activeBatch.items : [];
    const activeList = this.getActiveCallList();
    const activeItems = activeList ? activeList.items : [];

    const pendingCallsCount = activeItems.filter(c => c.status !== "Completed").length;
    const totalPending = batchItems.length + pendingCallsCount;

    const navPill = document.getElementById("printCountBadge");
    if (navPill) {
      navPill.textContent = totalPending;
      navPill.classList.toggle("hidden", totalPending === 0);
    }

    const queueTabCount = document.getElementById("queueTabCount");
    if (queueTabCount) queueTabCount.textContent = batchItems.length;
    const callsTabCount = document.getElementById("callsTabCount");
    if (callsTabCount) callsTabCount.textContent = activeItems.length;

    const dirSelCalls = document.getElementById("dirSelectedCallsCount");
    if (dirSelCalls) dirSelCalls.textContent = this.selectedDirCodes.size;
    const dirSelPrint = document.getElementById("dirSelectedPrintCount");
    if (dirSelPrint) dirSelPrint.textContent = this.selectedDirCodes.size;

    const chkCount2 = document.getElementById("checkedQueueCount2");
    if (chkCount2) chkCount2.textContent = this.checkedQueueKeys.size;
    const bulkInput = document.getElementById("bulkDesigInput");
    if (bulkInput) {
      bulkInput.placeholder = `Assign Designation to selected (${this.checkedQueueKeys.size})...`;
    }
    const chkCalls = document.getElementById("checkedCallsCount");
    if (chkCalls) chkCalls.textContent = this.checkedCallKeys.size;
  },

  switchSubView(subName) {
    document.querySelectorAll("[data-asub]").forEach(b => b.classList.toggle("active", b.dataset.asub === subName));
    document.querySelectorAll(".asub-panel").forEach(p => p.classList.add("hidden"));
    document.getElementById(`asub-${subName}`).classList.remove("hidden");
    if (subName === "search") this.renderDirectory();
    if (subName === "queue") this.renderQueue();
    if (subName === "calls") this.renderCallQueue();
  },

  // =========================================================
  // CONTACT CATEGORY & PHONE SLOT RESOLVER (CONFIG-DRIVEN)
  // =========================================================
  getCategory(a) {
    const raw = String((a && a.Category) || "").trim();
    const lower = raw.toLowerCase();
    if (lower === "government" || lower === "govt") return "Government";
    if (lower === "aided") return "Aided";
    if (lower === "regional office" || lower === "vhse regional office") return "Regional Office";
    if (lower === "treasury") return "Treasury";
    if (lower === "exam camp") return "Exam Camp";
    if (lower === "office" || lower === "offices") return "Offices";
    if (lower === "personal") return "Personal";

    const code = String((a && a.Code) || "").trim().toUpperCase();
    if (code.startsWith("REG-")) return "Regional Office";
    if (code.startsWith("TR-")) return "Treasury";
    if (code.startsWith("EC-")) return "Exam Camp";
    if (code.startsWith("CUSTOM-OFF-") || code.startsWith("OFF-")) return "Offices";
    if (code.startsWith("CUSTOM-PER-") || code.startsWith("PER-")) return "Personal";
    if (raw) return raw;
    if (/^\d+$/.test(code)) return "Government";
    return "Offices";
  },

  getContactProfile(a) {
    const cat = this.getCategory(a);
    return this.CONTACT_TYPES[cat] || this.CONTACT_TYPES["Offices"];
  },

  isSchoolRecord(a) {
    return Boolean(this.getContactProfile(a).isSchool);
  },

  getContactPhoneSlots(a) {
    const cat = this.getCategory(a);
    const offPh = String((a && a.Office_Phone) || "").trim();
    const prinPh = String((a && a.Principal_Phone) || "").trim();
    const prinName = String((a && a.Principal_Name) || "").trim();
    const clerkPh = String((a && a.Clerk_Phone) || "").trim();
    const clerkName = String((a && a.Clerk_Name) || "").trim();

    if (cat === "Government" || cat === "Aided") {
      return [
        { role: "School Phone", phone: offPh, personName: "", alwaysShow: true, tier: "primary" },
        { role: "Principal", phone: prinPh, personName: prinName, alwaysShow: true, tier: "primary" },
        { role: "Clerk", phone: clerkPh, personName: clerkName, alwaysShow: true, tier: "secondary" }
      ];
    }

    if (cat === "Regional Office") {
      return [
        { role: "Office Phone", phone: offPh, personName: "", alwaysShow: true, tier: "primary" },
        { role: "AD Phone", phone: prinPh, personName: prinName, alwaysShow: true, tier: "primary" }
      ];
    }

    if (cat === "Exam Camp") {
      const slots = [
        { role: "Camp Phone", phone: offPh || prinPh, personName: "", alwaysShow: true, tier: "primary" }
      ];
      if (offPh && prinPh) {
        slots.push({ role: "Camp Officer", phone: prinPh, personName: prinName, alwaysShow: false, tier: "primary" });
      }
      if (clerkPh) {
        slots.push({ role: "Alt Phone", phone: clerkPh, personName: clerkName, alwaysShow: false, tier: "secondary" });
      }
      return slots;
    }

    if (cat === "Personal") {
      const slots = [
        { role: "Phone 1", phone: prinPh || offPh, personName: "", alwaysShow: true, tier: "primary" }
      ];
      if (clerkPh) {
        slots.push({ role: "Phone 2", phone: clerkPh, personName: "", alwaysShow: false, tier: "secondary" });
      }
      return slots;
    }

    // Treasury & Offices (and any future generic office category)
    const primaryOfficePh = offPh || prinPh;
    const altOfficePh = clerkPh || (offPh && prinPh ? prinPh : "");
    const slots = [
      { role: "Office Phone", phone: primaryOfficePh, personName: "", alwaysShow: true, tier: "primary" }
    ];
    if (altOfficePh) {
      slots.push({ role: "Alt Phone", phone: altOfficePh, personName: "", alwaysShow: false, tier: "secondary" });
    }
    return slots;
  },

  formatLastUpdated(isoStr) {
    if (!isoStr) return "Not modified yet";
    const d = new Date(isoStr);
    if (isNaN(d.getTime())) return String(isoStr);
    const dd = String(d.getDate()).padStart(2, "0");
    const mm = String(d.getMonth() + 1).padStart(2, "0");
    const yy = String(d.getFullYear()).slice(-2);
    let hrs = d.getHours();
    const mins = String(d.getMinutes()).padStart(2, "0");
    const ampm = hrs >= 12 ? "p.m." : "a.m.";
    hrs = hrs % 12 || 12;
    const hh = String(hrs).padStart(2, "0");
    return `${dd}/${mm}/${yy} ${hh}:${mins} ${ampm}`;
  },

  normalizePhonetic(str) {
    return String(str || "")
      .toLowerCase()
      .replace(/[^a-z0-9]/g, "")
      .replace(/zh/g, "l")
      .replace(/sh/g, "s")
      .replace(/ch/g, "c")
      .replace(/th/g, "t")
      .replace(/dh/g, "d")
      .replace(/bh/g, "b")
      .replace(/ph/g, "f")
      .replace(/v/g, "w")
      .replace(/z/g, "s")
      .replace(/k/g, "c")
      .replace(/q/g, "c")
      .replace(/ee/g, "i")
      .replace(/oo/g, "u")
      .replace(/([a-z0-9])\1+/g, "$1");
  },

  // =========================================================
  // FUZZY DUPLICATE CONTACT DETECTION (TYPO-TOLERANT)
  // =========================================================
  levenshteinDistance(a, b) {
    if (a === b) return 0;
    if (!a.length) return b.length;
    if (!b.length) return a.length;
    const prev = Array.from({ length: b.length + 1 }, (_, j) => j);
    const curr = new Array(b.length + 1);
    for (let i = 1; i <= a.length; i++) {
      curr[0] = i;
      for (let j = 1; j <= b.length; j++) {
        const cost = a[i - 1] === b[j - 1] ? 0 : 1;
        curr[j] = Math.min(curr[j - 1] + 1, prev[j] + 1, prev[j - 1] + cost);
      }
      for (let j = 0; j <= b.length; j++) prev[j] = curr[j];
    }
    return prev[b.length];
  },

  findFuzzyDuplicates(rawQuery) {
    const cleanQ = String(rawQuery || "").toLowerCase().replace(/[^a-z0-9\s]/g, " ").replace(/\s+/g, " ").trim();
    if (cleanQ.length < 3) return [];

    const phoneticQ = this.normalizePhonetic(cleanQ);
    const qWords = cleanQ.split(" ").filter(w => w.length >= 3);
    const scored = [];

    (AppStore.addresses || []).forEach(a => {
      const cleanName = String(a.School || "").toLowerCase().replace(/[^a-z0-9\s]/g, " ").replace(/\s+/g, " ").trim();
      if (!cleanName) return;

      let score = 0;
      if (cleanName === cleanQ) {
        score = 1.0;
      } else if (cleanName.includes(cleanQ) || (cleanQ.length >= 4 && cleanQ.includes(cleanName))) {
        score = 0.92;
      } else if (phoneticQ.length >= 4 && this.normalizePhonetic(cleanName).includes(phoneticQ)) {
        score = 0.85;
      } else {
        const maxLen = Math.max(cleanQ.length, cleanName.length);
        const fullSim = 1 - (this.levenshteinDistance(cleanQ, cleanName) / maxLen);
        if (fullSim >= 0.68) {
          score = Math.max(score, fullSim);
        }

        if (qWords.length) {
          const nameWords = cleanName.split(" ").filter(w => w.length >= 3);
          let matchedWords = 0;
          qWords.forEach(qw => {
            const tol = qw.length >= 6 ? 2 : 1;
            const hit = nameWords.some(nw =>
              nw.startsWith(qw) ||
              qw.startsWith(nw) ||
              this.levenshteinDistance(qw, nw) <= tol
            );
            if (hit) matchedWords++;
          });
          const ratio = matchedWords / qWords.length;
          if (ratio >= 0.65 && matchedWords >= 1) {
            score = Math.max(score, 0.70 + (ratio * 0.2));
          }
        }
      }

      if (score >= 0.68) {
        scored.push({ contact: a, score });
      }
    });

    return scored
      .sort((x, y) => y.score - x.score)
      .slice(0, 3)
      .map(x => x.contact);
  },

  renderDuplicateSuggestion(inputId, query) {
    const inp = document.getElementById(inputId);
    if (!inp) return;
    const boxId = `${inputId}_dupSuggestBox`;
    let box = document.getElementById(boxId);

    if (this.dismissedDupInputs.has(inputId)) {
      if (box) box.classList.add("hidden");
      return;
    }

    if (inputId === "bAddrName" && !document.getElementById("chkAlsoSaveToDir").checked) {
      if (box) box.classList.add("hidden");
      return;
    }

    const matches = this.findFuzzyDuplicates(query);
    if (!matches.length) {
      if (box) box.classList.add("hidden");
      return;
    }

    if (!box) {
      box = document.createElement("div");
      box.id = boxId;
      box.className = "no-reason-box mt-6";
      box.style.background = "#fffbeb";
      box.style.borderColor = "#f59e0b";
      inp.insertAdjacentElement("afterend", box);
    }

    box.innerHTML = `
      <div class="small" style="font-weight:800; color:#92400e;">⚠️ Similar contact already in Directory. Edit existing instead?</div>
      ${matches.map(m => {
        const cat = this.getCategory(m) || "Offices";
        const sub = [m.Address_Line_1, m.District].filter(Boolean).join(", ");
        return `
          <div class="row-between mt-6" style="padding:5px 6px; background:#fff; border:1px solid #fde68a; border-radius:6px;">
            <div style="min-width:0; flex:1;">
              <div class="small" style="font-weight:700; color:#0f172a; overflow:hidden; text-overflow:ellipsis; white-space:nowrap;">${this.escapeHTML(m.School)} <span class="badge offline" style="font-size:0.65rem;">${this.escapeHTML(cat)}</span></div>
              ${sub ? `<div class="small muted" style="font-size:0.7rem;">${this.escapeHTML(sub)}</div>` : ""}
            </div>
            <button type="button" class="btn-mini accent" data-dup-edit="${this.escapeHTML(m.Code)}" data-dup-input="${this.escapeHTML(inputId)}">Yes, Edit →</button>
          </div>
        `;
      }).join("")}
      <div class="mt-6" style="text-align:right;">
        <button type="button" class="btn-mini" data-dup-dismiss="${inputId}">No, Keep Adding New</button>
      </div>
    `;
    box.classList.remove("hidden");
  },

  clearDuplicateSuggestion(inputId) {
    this.dismissedDupInputs.delete(inputId);
    const box = document.getElementById(`${inputId}_dupSuggestBox`);
    if (box) box.classList.add("hidden");
  },

  // =========================================================
  // DIRECTORY SEARCH, FILTERS & CATEGORY-STYLED CARDS
  // =========================================================
  getFilteredAddresses() {
    const rawQuery = this.cleanSingleLine(document.getElementById("addrSearchInput").value).slice(0, 100).toLowerCase();
    const phoneticQuery = this.normalizePhonetic(rawQuery);
    const list = AppStore.addresses || [];

    return list.filter(a => {
      if (this.selectedDistrict !== "ALL" && String(a.District || "").trim() !== this.selectedDistrict) {
        return false;
      }
      if (this.selectedCategory === "Schools") {
        const cat = this.getCategory(a);
        if (cat !== "Government" && cat !== "Aided") return false;
      } else if (this.selectedCategory !== "ALL" && this.getCategory(a) !== this.selectedCategory) {
        return false;
      }
      if (!rawQuery) return true;

      const haystack = [
        a.Code, a.School, a.Designation, a.Address_Line_1, a.Address_Line_2,
        a.District, a.State, a.PIN, a.Country, a.Office_Phone,
        a.Principal_Name, a.Principal_Phone, a.Clerk_Name, a.Clerk_Phone
      ].filter(Boolean).join(" ").toLowerCase();

      if (haystack.includes(rawQuery)) return true;
      if (phoneticQuery.length >= 2 && this.normalizePhonetic(haystack).includes(phoneticQuery)) return true;
      return false;
    });
  },

  renderDistrictFilters() {
    const sel = document.getElementById("addrDistrictSelect");
    if (!sel) return;
    const districts = [...new Set(
      (AppStore.addresses || [])
        .map(a => String(a.District || "").trim())
        .filter(d => d && !this.EXCLUDED_DISTRICTS.includes(d.toLowerCase()))
    )].sort((a, b) => a.localeCompare(b));

    sel.innerHTML = `<option value="ALL">District</option>` +
      districts.map(d => `<option value="${this.escapeHTML(d)}">${this.escapeHTML(d)}</option>`).join("");

    if (this.selectedDistrict !== "ALL" && districts.includes(this.selectedDistrict)) {
      sel.value = this.selectedDistrict;
    } else {
      this.selectedDistrict = "ALL";
      sel.value = "ALL";
    }
  },

  formatAddressLines(a) {
    const statePin = [a.State && a.State !== "Kerala" ? a.State : "", a.PIN ? `PIN: ${a.PIN}` : ""].filter(Boolean).join(" - ");
    const countryLine = a.Country && a.Country.toLowerCase() !== "india" ? a.Country : "";
    return [a.School, a.Address_Line_1, a.Address_Line_2, a.District, statePin, countryLine].filter(Boolean);
  },

  renderDirectory() {
    const filtered = this.getFilteredAddresses();
    const limit = this.dirVisibleLimit || 100;
    const shown = filtered.slice(0, limit);
    const hasMore = filtered.length > shown.length;

    document.getElementById("addrResultCountLabel").textContent = hasMore
      ? `All (${shown.length}/${filtered.length})`
      : `All (${filtered.length})`;

    const showAllTopBtn = document.getElementById("btnDirShowAllTop");
    if (showAllTopBtn) {
      showAllTopBtn.classList.toggle("hidden", !hasMore);
      if (hasMore) showAllTopBtn.textContent = `Show All (${filtered.length})`;
    }

    const masterDirChk = document.getElementById("chkSelectAllDir");
    if (masterDirChk) {
      masterDirChk.checked = filtered.length > 0 && filtered.every(a => this.selectedDirCodes.has(String(a.Code)));
    }
    this.updateBadges();

    const activeBatch = this.getActivePrintBatch();
    const batchItems = activeBatch ? activeBatch.items : [];
    const activeList = this.getActiveCallList();
    const activeCallItems = activeList ? activeList.items : [];

    const wrap = document.getElementById("addressDirectoryList");
    if (!shown.length) {
      wrap.innerHTML = `<div class="card muted small">No matching contact found. Try another filter.</div>`;
      return;
    }

    const cardsHTML = shown.map(a => {
      const codeStr = String(a.Code || "");
      const safeCode = this.escapeHTML(codeStr);
      const isChecked = this.selectedDirCodes.has(codeStr);
      const profile = this.getContactProfile(a);
      const showCodeBadge = profile.hasCode && a.Code && !codeStr.startsWith("CUSTOM-") && !codeStr.startsWith("CNT-");
      const catBadge = `<span class="badge ${profile.badgeClass}">${this.escapeHTML(profile.label)}</span>`;
      const savedCoords = this.getContactCoords(a);
      const pinBadge = savedCoords
        ? `<a href="https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(savedCoords)}" target="_blank" rel="noopener" class="badge online" style="text-decoration:none;" onclick="event.stopPropagation()">🗺️ View on Map</a>`
        : `<span class="badge" style="background:#f1f5f9; color:#64748b; border:1px solid #cbd5e1;">No Location</span>`;

      const queuedCount = batchItems.filter(q => String(q.Code) === codeStr).length;
      const inCalls = activeCallItems.some(c => String(c.Code) === codeStr);
      const addrSummary = [
        a.Address_Line_1, a.Address_Line_2, a.District,
        a.State && a.State !== "Kerala" ? a.State : "",
        a.PIN ? `PIN ${a.PIN}` : "",
        a.Country && a.Country.toLowerCase() !== "india" ? a.Country : ""
      ].filter(Boolean).join(", ");

      const slots = this.getContactPhoneSlots(a);
      const contactLinesHTML = slots.map(slot => {
        if (slot.phone) {
          const namePart = slot.personName ? ` (${this.escapeHTML(slot.personName)})` : "";
          const telSafe = this.sanitizeTel(slot.phone);
          return `<div class="contact-line-row"><span><strong>${this.escapeHTML(slot.role)}:</strong> ${this.escapeHTML(slot.phone)}${namePart}</span><a href="tel:${telSafe}" class="btn-call-pill">📞 Call</a></div>`;
        }
        if (slot.alwaysShow) {
          return `<div class="contact-line-row"><span class="muted"><strong>${this.escapeHTML(slot.role)}:</strong> Not added</span><button type="button" class="btn-add-phone-pill" data-edit-addr="${safeCode}">+ Add</button></div>`;
        }
        return "";
      }).join("");

      const printControlHTML = queuedCount > 0
        ? `<div class="print-stepper-pill">
             <button type="button" data-dec-print="${safeCode}" title="Remove 1 copy">−</button>
             <span>🖨️ ${queuedCount}</span>
             <button type="button" data-queue-addr="${safeCode}" title="Add 1 copy">+</button>
           </div>`
        : `<button type="button" class="btn-mini accent" data-queue-addr="${safeCode}">+ Print</button>`;

      return `
        <div class="history-item ${profile.cardClass} ${isChecked ? "checked" : ""}">
          <label class="row-gap" style="margin:0; cursor:pointer; width:100%; flex-wrap:wrap;">
            <input type="checkbox" data-dirchk="${safeCode}" ${isChecked ? "checked" : ""} style="width:16px; height:16px; flex-shrink:0;" />
            ${showCodeBadge ? `<span class="badge primary">${safeCode}</span>` : ""}
            ${catBadge}
            ${pinBadge}
            <strong style="line-height:1.35;">${this.escapeHTML(a.School)}</strong>
          </label>

          ${profile.hasDesignation && a.Designation ? `<div class="small muted mt-6">Designation: <strong>${this.escapeHTML(a.Designation)}</strong></div>` : ""}
          <div class="small muted mt-6">
            ${addrSummary ? this.escapeHTML(addrSummary) : "No street line entered"}
          </div>

          <div class="contact-strip">
            ${contactLinesHTML}
          </div>

          <div class="card-action-grid-4">
            <button type="button" class="btn-mini" data-edit-addr="${safeCode}">✎ Details</button>
            <button type="button" class="btn-mini" data-large-single="${safeCode}">👁️ Enlarge</button>
            <button type="button" class="btn-mini ${inCalls ? "active-filter" : ""}" data-toggle-callq="${safeCode}">
              ${inCalls ? "✓ Listed" : "+ Call List"}
            </button>
            ${printControlHTML}
          </div>
        </div>`;
    }).join("");

    const remaining = filtered.length - shown.length;
    const nextChunk = Math.min(100, remaining);
    const loadMoreFooterHTML = hasMore
      ? `<div class="dir-load-more-bar">
           <div class="small muted">Showing <strong>${shown.length}</strong> of <strong>${filtered.length}</strong> contacts</div>
           <div class="row-gap" style="justify-content:center; margin-top:8px;">
             <button type="button" class="btn btn-primary btn-sm" data-dir-load-more="100">Load Next ${nextChunk}</button>
             <button type="button" class="btn btn-secondary btn-sm" data-dir-show-all="1">Show All (${filtered.length})</button>
           </div>
         </div>`
      : "";

    wrap.innerHTML = cardsHTML + loadMoreFooterHTML;
  },

  // =========================================================
  // EDIT CONTACT MODAL (CATEGORY-AWARE + OFFICE PHONE + GATE GPS)
  // =========================================================
  openEditAddressModal(code, autoUnlock = false) {
    const addr = AppStore.addresses.find(a => String(a.Code) === String(code));
    if (!addr) return;
    this.editingAddrCode = code;
    const cat = this.getCategory(addr);
    const profile = this.getContactProfile(addr);
    const isSchool = profile.isSchool;
    const isRegional = cat === "Regional Office";
    const isCamp = cat === "Exam Camp";
    const isPersonal = cat === "Personal";
    const isGenericOffice = !isSchool && !isRegional && !isCamp && !isPersonal;

    document.getElementById("edLastUpdatedLabel").textContent = `Last updated: ${this.formatLastUpdated(addr.Updated_At)}`;
    document.getElementById("edCode").value = addr.Code || "";
    document.getElementById("edCategory").value = cat;
    document.getElementById("edSchool").value = addr.School || "";
    document.getElementById("edHeadDesig").value = addr.Designation || "";
    document.getElementById("edLine1").value = addr.Address_Line_1 || "";
    document.getElementById("edLine2").value = addr.Address_Line_2 || "";
    document.getElementById("edDistrict").value = addr.District || "";
    document.getElementById("edPin").value = addr.PIN || "";
    document.getElementById("edState").value = addr.State || "Kerala";
    document.getElementById("edCountry").value = addr.Country || "India";

    const offPhEl = document.getElementById("edOfficePhone");
    const prinNameEl = document.getElementById("edPrinName");
    const prinPhEl = document.getElementById("edPrinPhone");
    const clerkNameEl = document.getElementById("edClerkName");
    const clerkPhEl = document.getElementById("edClerkPhone");

    // Populate phone inputs with backward-compatible migration for legacy rows
    if (isGenericOffice) {
      offPhEl.value = addr.Office_Phone || addr.Principal_Phone || "";
      prinNameEl.value = "";
      prinPhEl.value = "";
      clerkNameEl.value = "";
      clerkPhEl.value = addr.Clerk_Phone || (addr.Office_Phone && addr.Principal_Phone ? addr.Principal_Phone : "");
    } else if (isPersonal) {
      offPhEl.value = "";
      prinNameEl.value = "";
      prinPhEl.value = addr.Principal_Phone || addr.Office_Phone || "";
      clerkNameEl.value = "";
      clerkPhEl.value = addr.Clerk_Phone || "";
    } else {
      offPhEl.value = addr.Office_Phone || "";
      prinNameEl.value = addr.Principal_Name || "";
      prinPhEl.value = addr.Principal_Phone || "";
      clerkNameEl.value = addr.Clerk_Name || "";
      clerkPhEl.value = addr.Clerk_Phone || "";
    }

    const existingCoords = this.getContactCoords(addr);
    const edCoordsInp = document.getElementById("edCoords");
    const edGpsStatus = document.getElementById("edGpsStatus");
    if (edCoordsInp) {
      edCoordsInp.value = existingCoords;
      delete edCoordsInp.dataset.gpsAccuracy;
    }
    if (edGpsStatus) {
      const store = this.getGatePinStore();
      const pinMeta = store.byCode[String(code)] || store.byName[String(addr.School || "").trim().toLowerCase()];
      if (existingCoords) {
        const accPart = pinMeta && pinMeta.accuracy ? ` • Accuracy: ±${pinMeta.accuracy} m` : "";
        edGpsStatus.style.color = "#15803d";
        edGpsStatus.innerHTML = `✓ Saved Gate Pin: <strong>${existingCoords}</strong>${accPart}`;
      } else {
        edGpsStatus.style.color = "#64748b";
        edGpsStatus.textContent = "No Gate GPS coordinates saved yet.";
      }
    }

    // Visibility & Labels per Contact Type
    const edCodeGroup = document.getElementById("edCode").closest(".form-group");
    if (edCodeGroup) edCodeGroup.classList.toggle("hidden", !profile.hasCode);

    document.getElementById("lblEdSchool").textContent = profile.nameLabel;

    const desigGroup = document.getElementById("edHeadDesigGroup");
    desigGroup.classList.toggle("hidden", !profile.hasDesignation);
    const desigLbl = desigGroup.querySelector("label");
    if (desigLbl) desigLbl.textContent = "Designation";

    const offPhoneGroup = document.getElementById("edOfficePhoneGroup");
    const offPhoneLbl = document.getElementById("lblEdOfficePhone");
    const prinRow = prinNameEl.closest(".row-gap");
    const prinNameGroup = prinNameEl.closest(".form-group");
    const prinPhoneGroup = prinPhEl.closest(".form-group");
    const clerkRow = document.getElementById("edClerkRow");
    const clerkNameGroup = clerkNameEl.closest(".form-group");
    const clerkPhoneGroup = clerkPhEl.closest(".form-group");
    const clerkPhoneLbl = clerkPhoneGroup ? clerkPhoneGroup.querySelector("label") : null;

    if (isSchool) {
      if (offPhoneGroup) offPhoneGroup.classList.remove("hidden");
      if (offPhoneLbl) offPhoneLbl.textContent = "School Phone";
      if (prinRow) prinRow.classList.remove("hidden");
      if (prinNameGroup) prinNameGroup.classList.remove("hidden");
      if (prinPhoneGroup) prinPhoneGroup.classList.remove("hidden");
      document.getElementById("lblEdPrinName").textContent = "Principal Name";
      document.getElementById("lblEdPrinPhone").textContent = "Principal Phone";
      clerkRow.classList.remove("hidden");
      if (clerkNameGroup) clerkNameGroup.classList.remove("hidden");
      if (clerkPhoneLbl) clerkPhoneLbl.textContent = "Clerk Phone";
    } else if (isRegional) {
      if (offPhoneGroup) offPhoneGroup.classList.remove("hidden");
      if (offPhoneLbl) offPhoneLbl.textContent = "Office Phone";
      if (prinRow) prinRow.classList.remove("hidden");
      if (prinNameGroup) prinNameGroup.classList.remove("hidden");
      if (prinPhoneGroup) prinPhoneGroup.classList.remove("hidden");
      document.getElementById("lblEdPrinName").textContent = "AD Name (Optional)";
      document.getElementById("lblEdPrinPhone").textContent = "AD Phone";
      clerkRow.classList.add("hidden");
    } else if (isCamp) {
      if (offPhoneGroup) offPhoneGroup.classList.remove("hidden");
      if (offPhoneLbl) offPhoneLbl.textContent = "Camp Phone";
      if (prinRow) prinRow.classList.remove("hidden");
      if (prinNameGroup) prinNameGroup.classList.remove("hidden");
      if (prinPhoneGroup) prinPhoneGroup.classList.remove("hidden");
      document.getElementById("lblEdPrinName").textContent = "Camp Officer Name (Optional)";
      document.getElementById("lblEdPrinPhone").textContent = "Camp Officer Phone (Optional)";
      clerkRow.classList.remove("hidden");
      if (clerkNameGroup) clerkNameGroup.classList.add("hidden");
      if (clerkPhoneLbl) clerkPhoneLbl.textContent = "Alt Phone (Optional)";
    } else if (isPersonal) {
      if (offPhoneGroup) offPhoneGroup.classList.add("hidden");
      if (prinRow) prinRow.classList.remove("hidden");
      if (prinNameGroup) prinNameGroup.classList.add("hidden");
      if (prinPhoneGroup) prinPhoneGroup.classList.remove("hidden");
      document.getElementById("lblEdPrinPhone").textContent = "Phone 1";
      clerkRow.classList.remove("hidden");
      if (clerkNameGroup) clerkNameGroup.classList.add("hidden");
      if (clerkPhoneLbl) clerkPhoneLbl.textContent = "Phone 2 (Optional)";
    } else {
      // Treasury / Offices
      if (offPhoneGroup) offPhoneGroup.classList.remove("hidden");
      if (offPhoneLbl) offPhoneLbl.textContent = "Office Phone";
      if (prinRow) prinRow.classList.add("hidden");
      clerkRow.classList.remove("hidden");
      if (clerkNameGroup) clerkNameGroup.classList.add("hidden");
      if (clerkPhoneLbl) clerkPhoneLbl.textContent = "Alt Phone (Optional)";
    }

    const doBox = document.querySelector("#addrLockBanner .do-box");
    const dontBox = document.querySelector("#addrLockBanner .dont-box");
    if (doBox && dontBox) {
      if (isSchool) {
        doBox.innerHTML = "<strong>✓ DO:</strong><br/>• Add/update School, Principal & Clerk phone numbers<br/>• Correct street, PO, PIN code, or Gate GPS pin";
        dontBox.innerHTML = "<strong>✕ DON'T:</strong><br/>• Alter School Code, Name, or Category (locked)<br/>• Type temporary notes in address fields";
      } else {
        doBox.innerHTML = "<strong>✓ DO:</strong><br/>• Update Name, Address, Phone Numbers, or Gate GPS pin<br/>• Correct street, PO, or PIN code errors";
        dontBox.innerHTML = "<strong>✕ DON'T:</strong><br/>• Type temporary notes in address fields<br/>• Create duplicate entries for existing contacts";
      }
    }

    if (autoUnlock) {
      this.setEditFieldsDisabled(false);
      document.getElementById("addrLockBanner").classList.add("hidden");
      document.getElementById("editAddrFooterBtns").classList.remove("hidden");
    } else {
      this.setEditFieldsDisabled(true);
      document.getElementById("addrLockBanner").classList.remove("hidden");
      document.getElementById("editAddrFooterBtns").classList.add("hidden");
    }

    this.clearFormErrors(document.getElementById("editAddrFieldsWrap"));
    document.getElementById("addrDiffConfirmBox").classList.add("hidden");
    document.getElementById("editAddressModal").classList.remove("hidden");
  },

  setEditFieldsDisabled(disabled) {
    const orig = AppStore.addresses.find(a => String(a.Code) === String(this.editingAddrCode));
    const profile = orig ? this.getContactProfile(orig) : this.CONTACT_TYPES["Government"];

    document.getElementById("edCode").disabled = true;
    document.getElementById("edCategory").disabled = true;
    document.getElementById("edSchool").disabled = profile.lockName ? true : disabled;

    ["edHeadDesig", "edLine1", "edLine2", "edDistrict", "edPin", "edState", "edCountry", "edOfficePhone", "edPrinName", "edPrinPhone", "edClerkName", "edClerkPhone", "edCoords"].forEach(id => {
      const el = document.getElementById(id);
      if (el) el.disabled = disabled;
    });
    const capBtn = document.getElementById("btnEdCaptureGps");
    if (capBtn) capBtn.disabled = disabled;
  },

  reviewAddressChanges() {
    const orig = AppStore.addresses.find(a => String(a.Code) === String(this.editingAddrCode));
    if (!orig) return;

    const cat = this.getCategory(orig);
    const profile = this.getContactProfile(orig);
    const isSchool = profile.isSchool;
    const isRegional = cat === "Regional Office";
    const isCamp = cat === "Exam Camp";
    const isPersonal = cat === "Personal";
    const isGenericOffice = !isSchool && !isRegional && !isCamp && !isPersonal;

    const stateVal = this.cleanSingleLine(document.getElementById("edState").value) || "Kerala";
    const countryVal = this.cleanSingleLine(document.getElementById("edCountry").value) || "India";

    const vRes = this.validateContactFields(document.getElementById("editAddrFieldsWrap"), [
      {
        id: "edSchool", key: "School", skip: profile.lockName,
        fn: v => this.validateTextField(v, {
          label: profile.nameLabel.replace(" (Locked)", ""), required: true, minLen: 2, maxLen: 120,
          pattern: /^[A-Za-z0-9\s.,&()/'\-]+$/, patternMsg: "Use only letters, numbers, spaces, and standard punctuation.", rejectDummy: true
        })
      },
      {
        id: "edHeadDesig", key: "Designation", skip: !profile.hasDesignation,
        fn: v => this.validateTextField(v, {
          label: "Designation", maxLen: 80,
          pattern: /^[A-Za-z\s.,/&()\-]+$/, patternMsg: "Use only letters, spaces, and . , / & ( ) -"
        })
      },
      { id: "edLine1", key: "Address_Line_1", fn: v => this.validateTextField(v, { label: "Address Line 1", maxLen: 120 }) },
      { id: "edLine2", key: "Address_Line_2", fn: v => this.validateTextField(v, { label: "Address Line 2", maxLen: 120 }) },
      {
        id: "edDistrict", key: "District",
        fn: v => this.validateTextField(v, {
          label: "District / City", maxLen: 60,
          pattern: /^[A-Za-z\s.\-]+$/, patternMsg: "District / City must contain letters only.",
          rejectValues: this.EXCLUDED_DISTRICTS
        })
      },
      {
        id: "edState", key: "State",
        fn: v => this.validateTextField(v, { label: "State", maxLen: 50, pattern: /^[A-Za-z\s]+$/, patternMsg: "State must contain letters only." })
      },
      {
        id: "edCountry", key: "Country",
        fn: v => this.validateTextField(v, { label: "Country", maxLen: 50, pattern: /^[A-Za-z\s]+$/, patternMsg: "Country must contain letters only." })
      },
      { id: "edPin", key: "PIN", fn: v => this.validatePin(v, countryVal) },
      {
        id: "edOfficePhone", key: "Office_Phone", skip: isPersonal,
        fn: v => this.validatePhone(v, { label: isSchool ? "School Phone" : isCamp ? "Camp Phone" : "Office Phone" })
      },
      {
        id: "edPrinName", key: "Principal_Name", skip: !(isSchool || isRegional || isCamp),
        fn: v => this.validateTextField(v, {
          label: isRegional ? "AD Name" : isCamp ? "Camp Officer Name" : "Principal Name",
          minLen: 2, maxLen: 80, pattern: /^[A-Za-z\s.\-]+$/, patternMsg: "Name must contain letters, spaces, dots, or hyphens only.", rejectDummy: true
        })
      },
      {
        id: "edPrinPhone", key: "Principal_Phone", skip: isGenericOffice,
        fn: v => this.validatePhone(v, { label: isRegional ? "AD Phone" : isCamp ? "Camp Officer Phone" : isPersonal ? "Phone 1" : "Principal Phone" })
      },
      {
        id: "edClerkName", key: "Clerk_Name", skip: !isSchool,
        fn: v => this.validateTextField(v, {
          label: "Clerk Name", minLen: 2, maxLen: 80,
          pattern: /^[A-Za-z\s.\-]+$/, patternMsg: "Name must contain letters, spaces, dots, or hyphens only.", rejectDummy: true
        })
      },
      {
        id: "edClerkPhone", key: "Clerk_Phone", skip: isRegional,
        fn: v => this.validatePhone(v, { label: isSchool ? "Clerk Phone" : isPersonal ? "Phone 2" : "Alt Phone" })
      },
      { id: "edCoords", key: "Location_Coords", fn: v => this.validateCoords(v, stateVal) }
    ]);

    if (!vRes.ok) return;

    const edCoordsInp = document.getElementById("edCoords");
    const normalizedCoords = vRes.values.Location_Coords || "";
    if (edCoordsInp && normalizedCoords) edCoordsInp.value = normalizedCoords;

    const origCoords = this.getContactCoords(orig);

    const updated = {
      ...orig,
      Category: cat,
      School: profile.lockName ? orig.School : vRes.values.School,
      Designation: profile.hasDesignation ? vRes.values.Designation : "",
      Address_Line_1: vRes.values.Address_Line_1,
      Address_Line_2: vRes.values.Address_Line_2,
      District: vRes.values.District,
      PIN: vRes.values.PIN,
      State: vRes.values.State || "Kerala",
      Country: vRes.values.Country || "India",
      Office_Phone: isPersonal ? "" : vRes.values.Office_Phone,
      Principal_Name: (isSchool || isRegional || isCamp) ? vRes.values.Principal_Name : "",
      Principal_Phone: isGenericOffice ? "" : vRes.values.Principal_Phone,
      Clerk_Name: isSchool ? vRes.values.Clerk_Name : "",
      Clerk_Phone: isRegional ? "" : vRes.values.Clerk_Phone,
      Location_Coords: normalizedCoords,
      Updated_At: DateTimeHelper.nowLocalISO()
    };

    const origCompare = {
      ...orig,
      Office_Phone: isGenericOffice ? (orig.Office_Phone || orig.Principal_Phone || "") : isPersonal ? "" : (orig.Office_Phone || ""),
      Principal_Name: (isSchool || isRegional || isCamp) ? (orig.Principal_Name || "") : "",
      Principal_Phone: isGenericOffice ? "" : isPersonal ? (orig.Principal_Phone || orig.Office_Phone || "") : (orig.Principal_Phone || ""),
      Clerk_Name: isSchool ? (orig.Clerk_Name || "") : "",
      Clerk_Phone: isRegional ? "" : isGenericOffice ? (orig.Clerk_Phone || (orig.Office_Phone && orig.Principal_Phone ? orig.Principal_Phone : "")) : (orig.Clerk_Phone || "")
    };

    const fieldLabels = {
      School: profile.nameLabel.replace(" (Locked)", ""),
      Designation: "Designation",
      Address_Line_1: "Address Line 1",
      Address_Line_2: "Address Line 2",
      District: "District / City",
      PIN: "PIN",
      State: "State",
      Country: "Country",
      Office_Phone: isSchool ? "School Phone" : isCamp ? "Camp Phone" : "Office Phone",
      Principal_Name: isRegional ? "AD Name" : isCamp ? "Camp Officer Name" : "Principal Name",
      Principal_Phone: isRegional ? "AD Phone" : isCamp ? "Camp Officer Phone" : isPersonal ? "Phone 1" : "Principal Phone",
      Clerk_Name: "Clerk Name",
      Clerk_Phone: isSchool ? "Clerk Phone" : isPersonal ? "Phone 2" : "Alt Phone"
    };

    const diffs = [];
    Object.keys(fieldLabels).forEach(k => {
      if (String(origCompare[k] || "") !== String(updated[k] || "")) {
        diffs.push(`<div><strong>${this.escapeHTML(fieldLabels[k])}:</strong> "${this.escapeHTML(origCompare[k] || "empty")}" → <strong>"${this.escapeHTML(updated[k] || "empty")}"</strong></div>`);
      }
    });

    if (origCoords !== normalizedCoords) {
      diffs.push(`<div><strong>Location Coordinates:</strong> "${this.escapeHTML(origCoords || "none")}" → <strong>"${this.escapeHTML(normalizedCoords || "cleared")}"</strong></div>`);
    }

    if (!diffs.length) {
      showToast("No changes were made.");
      return;
    }

    const accVal = edCoordsInp && edCoordsInp.dataset.gpsAccuracy ? parseInt(edCoordsInp.dataset.gpsAccuracy, 10) : null;
    this.pendingAddrUpdate = { ...updated, _gpsAccuracy: accVal };
    document.getElementById("addrDiffSummary").innerHTML = diffs.join("");
    document.getElementById("editAddrFooterBtns").classList.add("hidden");
    document.getElementById("addrDiffConfirmBox").classList.remove("hidden");
  },

  async confirmSaveAddressUpdate() {
    if (!this.pendingAddrUpdate) return;
    const accVal = this.pendingAddrUpdate._gpsAccuracy || null;
    const cleanRecord = { ...this.pendingAddrUpdate };
    delete cleanRecord._gpsAccuracy;

    this.setContactCoords(cleanRecord.Code, cleanRecord.School, cleanRecord.Location_Coords || "", accVal);

    const idx = AppStore.addresses.findIndex(a => String(a.Code) === String(cleanRecord.Code));
    if (idx !== -1) AppStore.addresses[idx] = { ...cleanRecord };

    this.printBatches.forEach(batch => {
      batch.items = batch.items.map(q =>
        String(q.Code) === String(cleanRecord.Code)
          ? { ...cleanRecord, _qKey: q._qKey, Recipient_Designation: q.Recipient_Designation, Postage_Type: q.Postage_Type }
          : q
      );
    });
    this.savePrintBatchesState();

    this.callLists.forEach(list => {
      list.items = list.items.map(c =>
        String(c.Code) === String(cleanRecord.Code)
          ? { ...c, ...cleanRecord }
          : c
      );
    });
    this.saveCallListsState();

    document.getElementById("editAddressModal").classList.add("hidden");
    await AppStore.pushAction("saveAddress", cleanRecord);
    this.pendingAddrUpdate = null;
    this.renderDistrictFilters();
    this.renderDirectory();
    this.renderQueue();
    this.renderCallQueue();
    if (typeof DeliveryModule !== "undefined" && typeof DeliveryModule.renderActiveTasks === "function") {
      DeliveryModule.renderActiveTasks();
    }
    showToast("Contact & Gate Pin updated ✓");
  },

  // =========================================================
  // EVENT BINDINGS
  // =========================================================
  bindEvents() {
    document.querySelectorAll("[data-asub]").forEach(btn => {
      btn.addEventListener("click", () => this.switchSubView(btn.dataset.asub));
    });

    // Auto-clear inline validation errors as user edits
    document.addEventListener("input", (e) => {
      if (e.target && e.target.classList && e.target.classList.contains("input-invalid")) {
        this.clearFieldError(e.target);
      }
    });
    document.addEventListener("change", (e) => {
      if (e.target && e.target.classList && e.target.classList.contains("input-invalid")) {
        this.clearFieldError(e.target);
      }
    });

    document.getElementById("addrSearchInput").addEventListener("input", () => {
      this.dirVisibleLimit = 100;
      this.renderDirectory();
    });
    document.getElementById("addrDistrictSelect").addEventListener("change", (e) => {
      this.selectedDistrict = e.target.value;
      this.dirVisibleLimit = 100;
      this.renderDirectory();
    });
    document.getElementById("addrCategorySelect").addEventListener("change", (e) => {
      this.selectedCategory = e.target.value;
      this.dirVisibleLimit = 100;
      this.renderDirectory();
    });
    document.getElementById("btnClearAddrSearch").addEventListener("click", () => {
      document.getElementById("addrSearchInput").value = "";
      this.selectedDistrict = "ALL";
      this.selectedCategory = "ALL";
      this.dirVisibleLimit = 100;
      document.getElementById("addrDistrictSelect").value = "ALL";
      document.getElementById("addrCategorySelect").value = "ALL";
      this.renderDirectory();
    });

    const btnShowAllTop = document.getElementById("btnDirShowAllTop");
    if (btnShowAllTop) {
      btnShowAllTop.addEventListener("click", () => {
        this.dirVisibleLimit = this.getFilteredAddresses().length || 100;
        this.renderDirectory();
      });
    }

    document.getElementById("addressDirectoryList").addEventListener("change", (e) => {
      if (e.target.dataset.dirchk) {
        if (e.target.checked) this.selectedDirCodes.add(e.target.dataset.dirchk);
        else this.selectedDirCodes.delete(e.target.dataset.dirchk);
        this.renderDirectory();
      }
    });

    document.getElementById("chkSelectAllDir").addEventListener("change", (e) => {
      const filtered = this.getFilteredAddresses();
      if (e.target.checked) {
        filtered.forEach(a => this.selectedDirCodes.add(String(a.Code)));
      } else {
        this.selectedDirCodes.clear();
      }
      this.renderDirectory();
    });

    document.getElementById("btnAddSelectedToCalls").addEventListener("click", () => {
      if (!this.selectedDirCodes.size) {
        showToast("Select at least 1 contact first.");
        return;
      }
      const activeList = this.getActiveCallList();
      let added = 0;
      this.selectedDirCodes.forEach(code => {
        const found = AppStore.addresses.find(a => String(a.Code) === String(code));
        if (found && this.addToCallQueue(found, true)) added++;
      });
      this.selectedDirCodes.clear();
      this.renderDirectory();
      this.renderCallQueue();
      this.switchSubView("calls");
      showToast(`Added ${added} contact(s) to "${activeList ? activeList.name : "Call List"}" ✓`);
    });

    document.getElementById("btnAddSelectedToPrint").addEventListener("click", () => {
      if (!this.selectedDirCodes.size) {
        showToast("Select at least 1 contact first.");
        return;
      }
      const activeBatch = this.getActivePrintBatch();
      let added = 0;
      this.selectedDirCodes.forEach(code => {
        const found = AppStore.addresses.find(a => String(a.Code) === String(code));
        if (found) {
          this.addToQueue(found, "", true);
          added++;
        }
      });
      this.selectedDirCodes.clear();
      this.renderDirectory();
      this.renderQueue();
      this.switchSubView("queue");
      showToast(`Added ${added} contact(s) to "${activeBatch ? activeBatch.name : "Print"}" ✓`);
    });

    // Live Fuzzy Duplicate Check Listeners
    ["newOffName", "newPerName", "bAddrName"].forEach(inputId => {
      const el = document.getElementById(inputId);
      if (el) {
        el.addEventListener("input", () => {
          if (!el.value.trim()) this.dismissedDupInputs.delete(inputId);
          this.renderDuplicateSuggestion(inputId, el.value);
        });
      }
    });
    document.getElementById("chkAlsoSaveToDir").addEventListener("change", () => {
      const bInp = document.getElementById("bAddrName");
      if (bInp) this.renderDuplicateSuggestion("bAddrName", bInp.value);
    });

    document.addEventListener("click", (e) => {
      if (e.target.dataset.dupEdit) {
        const code = e.target.dataset.dupEdit;
        const inputId = e.target.dataset.dupInput;
        if (inputId) this.clearDuplicateSuggestion(inputId);
        document.getElementById("batchNewAddrModal").classList.add("hidden");
        this.openEditAddressModal(code, true);
      }
      if (e.target.dataset.dupDismiss) {
        const inputId = e.target.dataset.dupDismiss;
        this.dismissedDupInputs.add(inputId);
        const box = document.getElementById(`${inputId}_dupSuggestBox`);
        if (box) box.classList.add("hidden");
      }
      if (e.target.dataset.captureGps) {
        const inp = document.getElementById(e.target.dataset.captureGps);
        const stEl = e.target.dataset.gpsStatus ? document.getElementById(e.target.dataset.gpsStatus) : null;
        this.captureGpsIntoInput(inp, stEl, e.target);
      }
    });

    // Auto-normalize pasted Maps URLs / coordinates
    [
      ["newOffCoords", "newOffGpsStatus"],
      ["newPerCoords", "newPerGpsStatus"],
      ["edCoords", "edGpsStatus"]
    ].forEach(([inpId, stId]) => {
      const inp = document.getElementById(inpId);
      const stEl = document.getElementById(stId);
      if (inp) {
        inp.addEventListener("change", () => this.normalizeCoordsInputField(inp, stEl));
        inp.addEventListener("blur", () => this.normalizeCoordsInputField(inp, stEl));
      }
    });

    const btnEdCap = document.getElementById("btnEdCaptureGps");
    if (btnEdCap) {
      btnEdCap.addEventListener("click", () => {
        this.captureGpsIntoInput(document.getElementById("edCoords"), document.getElementById("edGpsStatus"), btnEdCap);
      });
    }
    const btnEdTest = document.getElementById("btnEdTestPin");
    if (btnEdTest) {
      btnEdTest.addEventListener("click", () => {
        const raw = document.getElementById("edCoords").value.trim();
        const parsed = this.parseCoordsFromText(raw);
        if (!parsed || !parsed.formatted) {
          showToast("Enter or capture coordinates first to test on Maps.");
          return;
        }
        window.open(`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(parsed.formatted)}`, "_blank", "noopener");
      });
    }

    document.getElementById("view-address").addEventListener("click", (e) => {
      if (e.target.dataset.dirLoadMore) {
        this.dirVisibleLimit = (this.dirVisibleLimit || 100) + parseInt(e.target.dataset.dirLoadMore, 10);
        this.renderDirectory();
        return;
      }
      if (e.target.dataset.dirShowAll) {
        this.dirVisibleLimit = this.getFilteredAddresses().length || 100;
        this.renderDirectory();
        return;
      }
      if (e.target.dataset.queueAddr) {
        const found = AppStore.addresses.find(a => String(a.Code) === String(e.target.dataset.queueAddr));
        if (found) {
          this.addToQueue(found);
          showToast(`Added ${found.School} to Print`);
        }
      }
      if (e.target.dataset.decPrint) {
        this.removeOneFromPrintQueue(e.target.dataset.decPrint);
      }
      if (e.target.dataset.toggleCallq) {
        const found = AppStore.addresses.find(a => String(a.Code) === String(e.target.dataset.toggleCallq));
        if (found) this.toggleInCallQueue(found);
      }
      if (e.target.dataset.largeSingle) {
        const found = AppStore.addresses.find(a => String(a.Code) === String(e.target.dataset.largeSingle));
        if (found) this.openLargeReader([found], 0);
      }
      if (e.target.dataset.editAddr) {
        this.openEditAddressModal(e.target.dataset.editAddr, false);
      }
      if (e.target.dataset.rmQ) {
        const activeBatch = this.getActivePrintBatch();
        if (activeBatch) {
          activeBatch.items = activeBatch.items.filter(q => q._qKey !== e.target.dataset.rmQ);
          this.checkedQueueKeys.delete(e.target.dataset.rmQ);
          this.savePrintBatchesState();
          this.renderDirectory();
          this.renderQueue();
        }
      }
      if (e.target.dataset.pickDesig) {
        document.getElementById("bulkDesigInput").value = e.target.dataset.pickDesig;
        document.activeElement.blur();
      }
      if (e.target.id === "btnEmptyListPickContacts") {
        this.switchSubView("search");
      }
      if (e.target.dataset.dialCkey) {
        this.triggerCallAndLogModal(
          e.target.dataset.dialCkey,
          e.target.dataset.dialRole,
          e.target.dataset.dialNum,
          e.target.dataset.dialName
        );
      }
      if (e.target.dataset.logManualCkey) {
        this.triggerCallAndLogModal(e.target.dataset.logManualCkey, "Contact", "", "");
      }
      if (e.target.dataset.msgCkey) {
        this.openMessageModal(e.target.dataset.msgCkey);
      }
      if (e.target.dataset.rmCall) {
        const activeList = this.getActiveCallList();
        if (activeList) {
          activeList.items = activeList.items.filter(c => c._cKey !== e.target.dataset.rmCall);
          this.checkedCallKeys.delete(e.target.dataset.rmCall);
          this.saveCallListsState();
          this.renderDirectory();
          this.renderCallQueue();
        }
      }
    });

    // Named Print Batch Switcher & Custom Batch Address Modal
    document.getElementById("printBatchSelector").addEventListener("change", (e) => {
      this.activePrintBatchId = e.target.value;
      const activeBatch = this.getActivePrintBatch();
      this.checkedQueueKeys = new Set(activeBatch ? activeBatch.items.map(q => q._qKey) : []);
      this.savePrintBatchesState();
      this.renderDirectory();
      this.renderQueue();
    });
    document.getElementById("btnNewPrintBatch").addEventListener("click", () => this.createNewPrintBatch());
    document.getElementById("btnRenamePrintBatch").addEventListener("click", () => this.renameCurrentPrintBatch());

    document.getElementById("btnAddCustomToBatch").addEventListener("click", () => {
      document.getElementById("chkAlsoSaveToDir").checked = false;
      this.clearFormErrors(document.getElementById("batchNewAddrModal"));
      this.clearDuplicateSuggestion("bAddrName");
      document.getElementById("batchNewAddrModal").classList.remove("hidden");
    });
    document.getElementById("btnCloseBatchNewAddr").addEventListener("click", () => {
      this.clearDuplicateSuggestion("bAddrName");
      document.getElementById("batchNewAddrModal").classList.add("hidden");
    });
    document.querySelectorAll("#batchAddrTypeGroup button").forEach(btn => {
      btn.addEventListener("click", () => {
        document.querySelectorAll("#batchAddrTypeGroup button").forEach(b => b.classList.remove("selected"));
        btn.classList.add("selected");
        const isOffice = btn.dataset.bctype === "Office";
        document.getElementById("lblBatchAddrName").textContent = isOffice ? "Office / Institution Name *" : "Full Name *";
        document.getElementById("lblBatchAddrDesig").textContent = "Designation";
        const bDesigGroup = document.getElementById("bAddrDesig").closest(".form-group");
        if (bDesigGroup) bDesigGroup.classList.toggle("hidden", !isOffice);
      });
    });
    document.getElementById("btnConfirmAddToBatch").addEventListener("click", async () => {
      const isOffice = document.querySelector("#batchAddrTypeGroup .selected").dataset.bctype === "Office";
      const countryVal = this.cleanSingleLine(document.getElementById("bAddrCountry").value) || "India";

      const vRes = this.validateContactFields(document.getElementById("batchNewAddrModal"), [
        {
          id: "bAddrName", key: "School",
          fn: v => this.validateTextField(v, {
            label: isOffice ? "Office / Institution Name" : "Full Name", required: true, minLen: 2, maxLen: 120,
            pattern: /^[A-Za-z0-9\s.,&()/'\-]+$/, patternMsg: "Use only letters, numbers, spaces, and standard punctuation.", rejectDummy: true
          })
        },
        {
          id: "bAddrDesig", key: "Designation", skip: !isOffice,
          fn: v => this.validateTextField(v, {
            label: "Designation", maxLen: 80,
            pattern: /^[A-Za-z\s.,/&()\-]+$/, patternMsg: "Use only letters, spaces, and . , / & ( ) -"
          })
        },
        { id: "bAddrLine1", key: "Address_Line_1", fn: v => this.validateTextField(v, { label: "Address Line 1", maxLen: 120 }) },
        { id: "bAddrLine2", key: "Address_Line_2", fn: v => this.validateTextField(v, { label: "Address Line 2", maxLen: 120 }) },
        {
          id: "bAddrDistrict", key: "District",
          fn: v => this.validateTextField(v, {
            label: "District / City", maxLen: 60,
            pattern: /^[A-Za-z\s.\-]+$/, patternMsg: "District / City must contain letters only.",
            rejectValues: this.EXCLUDED_DISTRICTS
          })
        },
        {
          id: "bAddrState", key: "State",
          fn: v => this.validateTextField(v, { label: "State", maxLen: 50, pattern: /^[A-Za-z\s]+$/, patternMsg: "State must contain letters only." })
        },
        {
          id: "bAddrCountry", key: "Country",
          fn: v => this.validateTextField(v, { label: "Country", maxLen: 50, pattern: /^[A-Za-z\s]+$/, patternMsg: "Country must contain letters only." })
        },
        { id: "bAddrPin", key: "PIN", fn: v => this.validatePin(v, countryVal) },
        { id: "bAddrPhone", key: "Phone", fn: v => this.validatePhone(v, { label: "Phone Number" }) }
      ]);
      if (!vRes.ok) return;

      const desig = isOffice ? vRes.values.Designation : "";
      const phoneVal = vRes.values.Phone;
      const newObj = {
        District_Sl: "",
        Code: (isOffice ? "OFF-" : "PER-") + Date.now().toString().slice(-5),
        Category: isOffice ? "Offices" : "Personal",
        School: vRes.values.School,
        Designation: desig,
        Address_Line_1: vRes.values.Address_Line_1,
        Address_Line_2: vRes.values.Address_Line_2,
        District: vRes.values.District,
        State: vRes.values.State || "Kerala",
        PIN: vRes.values.PIN,
        Country: vRes.values.Country || "India",
        Office_Phone: isOffice ? phoneVal : "",
        Principal_Name: "",
        Principal_Phone: isOffice ? "" : phoneVal,
        Clerk_Name: "",
        Clerk_Phone: "",
        Updated_At: DateTimeHelper.nowLocalISO()
      };

      if (document.getElementById("chkAlsoSaveToDir").checked) {
        AppStore.addresses.unshift(newObj);
        await AppStore.pushAction("saveAddress", newObj);
        this.renderDistrictFilters();
      }

      this.addToQueue(newObj, desig);
      ["bAddrName", "bAddrDesig", "bAddrLine1", "bAddrLine2", "bAddrDistrict", "bAddrPin", "bAddrPhone"].forEach(id => {
        document.getElementById(id).value = "";
      });
      document.getElementById("bAddrState").value = "Kerala";
      document.getElementById("bAddrCountry").value = "India";
      this.clearDuplicateSuggestion("bAddrName");
      document.getElementById("batchNewAddrModal").classList.add("hidden");
      showToast("Added to current batch ✓");
    });

    // Named Call List Switcher, Event Info & Controls
    document.getElementById("callListSelector").addEventListener("change", (e) => {
      this.activeCallListId = e.target.value;
      const activeList = this.getActiveCallList();
      this.checkedCallKeys = new Set(activeList ? activeList.items.map(c => c._cKey) : []);
      this.saveCallListsState();
      this.renderDirectory();
      this.renderCallQueue();
    });
    document.getElementById("btnNewCallList").addEventListener("click", () => this.createNewCallList());
    document.getElementById("btnRenameCallList").addEventListener("click", () => this.renameCurrentCallList());
    document.getElementById("btnRestartCallList").addEventListener("click", () => this.restartCurrentCallList());
    document.getElementById("btnGoAddContactsToList").addEventListener("click", () => {
      const activeList = this.getActiveCallList();
      this.switchSubView("search");
      showToast(`Select contacts to add to "${activeList ? activeList.name : "Call List"}"`);
    });

    document.getElementById("btnToggleEventInfo").addEventListener("click", () => {
      document.getElementById("callEventInfoPanel").classList.toggle("hidden");
    });
    document.getElementById("btnHideEventInfo").addEventListener("click", () => {
      document.getElementById("callEventInfoPanel").classList.add("hidden");
    });
    document.getElementById("callEventInfoInput").addEventListener("input", (e) => {
      if (e.target.value.length > 500) {
        e.target.value = e.target.value.slice(0, 500);
        showToast("Event info capped at 500 characters.");
      }
      const activeList = this.getActiveCallList();
      if (activeList) {
        activeList.eventInfo = e.target.value;
        this.saveCallListsState();
      }
    });

    // Mass Messaging Modal Listeners
    document.getElementById("btnOpenMassMsgModal").addEventListener("click", () => this.openMassMessageModal());
    document.getElementById("btnCloseMassMsgModal").addEventListener("click", () => {
      document.getElementById("massMessageModal").classList.add("hidden");
    });
    document.getElementById("massMsgRoleFilter").addEventListener("change", () => this.updateMassMessageSummary());
    document.getElementById("massMsgScopeFilter").addEventListener("change", () => this.updateMassMessageSummary());
    document.getElementById("btnLaunchMassSMS").addEventListener("click", () => this.launchMassSMS());
    document.getElementById("btnStartMassWhatsApp").addEventListener("click", () => this.startMassWhatsAppQueue());
    document.getElementById("btnSendCurrentMassWa").addEventListener("click", () => this.sendCurrentMassWaStep());
    document.getElementById("btnSkipCurrentMassWa").addEventListener("click", () => {
      this.massWaIdx++;
      this.renderCurrentMassWaStep();
    });
    document.getElementById("btnStopMassWa").addEventListener("click", () => {
      document.getElementById("massWaRunnerBox").classList.add("hidden");
    });

    // Call List Checkboxes & Destructive Actions
    document.getElementById("callQueueList").addEventListener("change", (e) => {
      if (e.target.dataset.cchk) {
        if (e.target.checked) this.checkedCallKeys.add(e.target.dataset.cchk);
        else this.checkedCallKeys.delete(e.target.dataset.cchk);
        this.renderCallQueue();
      }
    });
    document.getElementById("chkSelectAllCalls").addEventListener("change", (e) => {
      const activeList = this.getActiveCallList();
      if (!activeList) return;
      if (e.target.checked) {
        activeList.items.forEach(c => this.checkedCallKeys.add(c._cKey));
      } else {
        this.checkedCallKeys.clear();
      }
      this.renderCallQueue();
    });
    document.getElementById("btnRemoveSelectedCalls").addEventListener("click", () => {
      const activeList = this.getActiveCallList();
      if (!activeList || !this.checkedCallKeys.size) {
        showToast("Select contacts in Call List to remove.");
        return;
      }
      if (!confirm(`Remove ${this.checkedCallKeys.size} selected contact(s) from "${activeList.name}"?`)) return;
      activeList.items = activeList.items.filter(c => !this.checkedCallKeys.has(c._cKey));
      this.checkedCallKeys.clear();
      this.saveCallListsState();
      this.renderDirectory();
      this.renderCallQueue();
      showToast("Removed selected contacts");
    });
    document.getElementById("btnClearCompletedCalls").addEventListener("click", () => {
      const activeList = this.getActiveCallList();
      if (!activeList) return;
      const doneCount = activeList.items.filter(c => c.status === "Completed").length;
      if (!doneCount) {
        showToast("No completed calls to clear.");
        return;
      }
      if (!confirm(`Remove ${doneCount} completed contact(s) from "${activeList.name}"?`)) return;
      activeList.items = activeList.items.filter(c => c.status !== "Completed");
      this.checkedCallKeys = new Set(activeList.items.map(c => c._cKey));
      this.saveCallListsState();
      this.renderDirectory();
      this.renderCallQueue();
      showToast("Cleared completed calls");
    });

    // Log Call Modal Listeners
    document.querySelectorAll("#callOutcomeGroup .call-outcome-btn").forEach(btn => {
      btn.addEventListener("click", () => {
        document.querySelectorAll("#callOutcomeGroup .call-outcome-btn").forEach(b => b.classList.remove("selected"));
        btn.classList.add("selected");
      });
    });
    document.getElementById("btnCloseLogCallModal").addEventListener("click", () => {
      this.activeCallCtx = null;
      document.getElementById("logCallModal").classList.add("hidden");
    });
    document.getElementById("btnSaveCallAttempt").addEventListener("click", () => this.saveCallAttempt(false));
    document.getElementById("btnSaveAndDraftMsg").addEventListener("click", () => this.saveCallAttempt(true));

    // Message Modal Recipient Selector & Listeners
    document.getElementById("msgRecipientSelector").addEventListener("click", (e) => {
      if (e.target.dataset.msgOptIdx !== undefined && this.activeMsgCtx) {
        const idx = parseInt(e.target.dataset.msgOptIdx, 10);
        const opt = this.activeMsgCtx.options[idx];
        if (opt) {
          document.querySelectorAll("#msgRecipientSelector .pill-btn").forEach(b => b.classList.remove("selected"));
          e.target.classList.add("selected");
          document.getElementById("msgTargetPhone").value = opt.phone;
          document.getElementById("msgVarName").value = opt.name;
          this.buildMessagePreview();
        }
      }
    });

    ["msgVarName", "msgVarAction", "msgVarDept", "msgVarMatter", "msgVarDateTime"].forEach(id => {
      document.getElementById(id).addEventListener("input", () => this.buildMessagePreview());
      document.getElementById(id).addEventListener("change", () => this.buildMessagePreview());
    });
    document.getElementById("msgVarTimingPreset").addEventListener("change", (e) => {
      const needsDt = ["at", "after", "between"].includes(e.target.value);
      document.getElementById("msgVarDateTime").classList.toggle("hidden", !needsDt);
      this.buildMessagePreview();
    });
    document.getElementById("btnResetMsgTemplate").addEventListener("click", () => this.buildMessagePreview());
    document.getElementById("btnCloseCallMsgModal").addEventListener("click", () => {
      this.pendingMsgChannel = null;
      document.getElementById("callMessageModal").classList.add("hidden");
    });
    document.getElementById("btnSendCallWhatsApp").addEventListener("click", () => this.launchFollowUpMessage("WhatsApp"));
    document.getElementById("btnSendCallSMS").addEventListener("click", () => this.launchFollowUpMessage("SMS"));
    document.getElementById("btnConfirmMsgSentYes").addEventListener("click", () => this.confirmMessageSentLog());
    document.getElementById("btnConfirmMsgSentNo").addEventListener("click", () => {
      this.pendingMsgChannel = null;
      document.getElementById("msgConfirmSentBox").classList.add("hidden");
      document.getElementById("msgSendButtonsRow").classList.remove("hidden");
    });

    // Call Report & Export Menu Listeners
    document.getElementById("btnOpenCallReportModal").addEventListener("click", () => this.openCallReportModal());
    document.getElementById("btnCloseCallReportModal").addEventListener("click", () => document.getElementById("callReportModal").classList.add("hidden"));
    document.getElementById("btnCloseCallReportModal2").addEventListener("click", () => document.getElementById("callReportModal").classList.add("hidden"));
    document.getElementById("btnToggleCallExportMenu").addEventListener("click", () => {
      document.getElementById("callExportMenuBox").classList.toggle("hidden");
    });
    document.getElementById("btnExportCallExcel").addEventListener("click", () => this.exportCallReportExcel());
    document.getElementById("btnExportCallPDF").addEventListener("click", () => this.exportCallReportPDF());

    // Print Queue Listeners
    document.getElementById("dispatchQueueList").addEventListener("change", (e) => {
      const activeBatch = this.getActivePrintBatch();
      if (!activeBatch) return;
      if (e.target.dataset.qchk) {
        if (e.target.checked) this.checkedQueueKeys.add(e.target.dataset.qchk);
        else this.checkedQueueKeys.delete(e.target.dataset.qchk);
        this.renderQueue();
      }
      if (e.target.dataset.qptype) {
        const item = activeBatch.items.find(q => q._qKey === e.target.dataset.qptype);
        if (item) {
          item.Postage_Type = e.target.value;
          this.savePrintBatchesState();
        }
      }
    });
    document.getElementById("dispatchQueueList").addEventListener("input", (e) => {
      const activeBatch = this.getActivePrintBatch();
      if (!activeBatch) return;
      if (e.target.dataset.qdesig) {
        const cleanVal = String(e.target.value || "").replace(/[<>]/g, "").slice(0, 80);
        if (cleanVal !== e.target.value) e.target.value = cleanVal;
        const item = activeBatch.items.find(q => q._qKey === e.target.dataset.qdesig);
        if (item) {
          item.Recipient_Designation = cleanVal;
          this.savePrintBatchesState();
        }
      }
    });

    document.getElementById("chkSelectAllPrint").addEventListener("change", (e) => {
      const activeBatch = this.getActivePrintBatch();
      if (!activeBatch) return;
      if (e.target.checked) {
        activeBatch.items.forEach(q => this.checkedQueueKeys.add(q._qKey));
      } else {
        this.checkedQueueKeys.clear();
      }
      this.renderQueue();
    });

    document.getElementById("btnApplyBulkDesig").addEventListener("click", () => {
      const activeBatch = this.getActivePrintBatch();
      if (!activeBatch || !this.checkedQueueKeys.size) {
        showToast("Check at least 1 item in the batch.");
        return;
      }
      const bulkEl = document.getElementById("bulkDesigInput");
      const desigCheck = this.validateTextField(bulkEl.value, {
        label: "Designation", maxLen: 80,
        pattern: /^[A-Za-z\s.,/&()\-]+$/, patternMsg: "Use only letters, spaces, and . , / & ( ) -"
      });
      if (!desigCheck.ok) {
        this.showFieldError(bulkEl, desigCheck.error);
        bulkEl.focus();
        return;
      }
      this.clearFieldError(bulkEl);
      const val = desigCheck.value;
      const pTypeVal = document.getElementById("bulkPostageTypeSelect").value;

      activeBatch.items.forEach(q => {
        if (this.checkedQueueKeys.has(q._qKey)) {
          if (val !== "") q.Recipient_Designation = val;
          if (pTypeVal !== "KEEP") q.Postage_Type = pTypeVal;
        }
      });
      this.savePrintBatchesState();
      this.renderQueue();
      showToast(`Updated ${this.checkedQueueKeys.size} selected label(s) ✓`);
    });

    document.getElementById("btnClearQueue").addEventListener("click", () => {
      const activeBatch = this.getActivePrintBatch();
      if (!activeBatch || !activeBatch.items.length) return;
      if (!confirm(`Clear all ${activeBatch.items.length} label(s) from "${activeBatch.name}"?`)) return;
      activeBatch.items = [];
      this.checkedQueueKeys.clear();
      this.savePrintBatchesState();
      this.renderDirectory();
      this.renderQueue();
      showToast("Print batch cleared");
    });

    const getLargeItems = () => {
      const activeBatch = this.getActivePrintBatch();
      const batchItems = activeBatch ? activeBatch.items : [];
      if (this.selectedDirCodes.size) {
        return [...this.selectedDirCodes]
          .map(code => AppStore.addresses.find(a => String(a.Code) === String(code)))
          .filter(Boolean);
      }
      return batchItems.length ? batchItems : this.getFilteredAddresses().slice(0, 30);
    };
    document.getElementById("btnQuickLargeView").addEventListener("click", () => this.openLargeReader(getLargeItems(), 0));
    document.getElementById("btnQueuePrint").addEventListener("click", () => {
      const activeBatch = this.getActivePrintBatch();
      this.openPrintPreview(activeBatch ? activeBatch.items : []);
    });

    // Add Contact Type Toggle & Office Category Toggle
    document.querySelectorAll("#newContactTypeGroup button").forEach(btn => {
      btn.addEventListener("click", () => {
        document.querySelectorAll("#newContactTypeGroup button").forEach(b => b.classList.remove("selected"));
        btn.classList.add("selected");
        const isOffice = btn.dataset.ctype === "Office";
        document.getElementById("addOfficeFormCard").classList.toggle("hidden", !isOffice);
        document.getElementById("addPersonalFormCard").classList.toggle("hidden", isOffice);
      });
    });

    const offCatSel = document.getElementById("newOffCategory");
    if (offCatSel) {
      offCatSel.addEventListener("change", () => {
        const adRow = document.getElementById("newOffAdRow");
        if (adRow) adRow.classList.toggle("hidden", offCatSel.value !== "Regional Office");
      });
    }

    document.getElementById("btnSaveOfficePerm").addEventListener("click", async () => {
      const allowedOffCats = ["Offices", "Regional Office", "Treasury", "Exam Camp"];
      const offCat = offCatSel && allowedOffCats.includes(offCatSel.value) ? offCatSel.value : "Offices";
      const profile = this.CONTACT_TYPES[offCat] || this.CONTACT_TYPES["Offices"];
      const isRegional = offCat === "Regional Office";
      const stateVal = this.cleanSingleLine(document.getElementById("newOffState").value) || "Kerala";
      const countryVal = this.cleanSingleLine(document.getElementById("newOffCountry").value) || "India";

      const vRes = this.validateContactFields(document.getElementById("addOfficeFormCard"), [
        {
          id: "newOffName", key: "School",
          fn: v => this.validateTextField(v, {
            label: "Office / Institution Name", required: true, minLen: 2, maxLen: 120,
            pattern: /^[A-Za-z0-9\s.,&()/'\-]+$/, patternMsg: "Use only letters, numbers, spaces, and standard punctuation.", rejectDummy: true
          })
        },
        {
          id: "newOffHeadDesig", key: "Designation",
          fn: v => this.validateTextField(v, {
            label: "Designation", maxLen: 80,
            pattern: /^[A-Za-z\s.,/&()\-]+$/, patternMsg: "Use only letters, spaces, and . , / & ( ) -"
          })
        },
        { id: "newOffLine1", key: "Address_Line_1", fn: v => this.validateTextField(v, { label: "Address Line 1", maxLen: 120 }) },
        { id: "newOffLine2", key: "Address_Line_2", fn: v => this.validateTextField(v, { label: "Address Line 2", maxLen: 120 }) },
        {
          id: "newOffDistrict", key: "District",
          fn: v => this.validateTextField(v, {
            label: "District / City", maxLen: 60,
            pattern: /^[A-Za-z\s.\-]+$/, patternMsg: "District / City must contain letters only.",
            rejectValues: this.EXCLUDED_DISTRICTS
          })
        },
        {
          id: "newOffState", key: "State",
          fn: v => this.validateTextField(v, { label: "State", maxLen: 50, pattern: /^[A-Za-z\s]+$/, patternMsg: "State must contain letters only." })
        },
        {
          id: "newOffCountry", key: "Country",
          fn: v => this.validateTextField(v, { label: "Country", maxLen: 50, pattern: /^[A-Za-z\s]+$/, patternMsg: "Country must contain letters only." })
        },
        { id: "newOffPin", key: "PIN", fn: v => this.validatePin(v, countryVal) },
        { id: "newOffPhone", key: "Office_Phone", fn: v => this.validatePhone(v, { label: "Office Phone Number" }) },
        {
          id: "newOffAdName", key: "Principal_Name", skip: !isRegional,
          fn: v => this.validateTextField(v, {
            label: "AD Name", minLen: 2, maxLen: 80,
            pattern: /^[A-Za-z\s.\-]+$/, patternMsg: "Name must contain letters, spaces, dots, or hyphens only.", rejectDummy: true
          })
        },
        {
          id: "newOffAdPhone", key: "Principal_Phone", skip: !isRegional,
          fn: v => this.validatePhone(v, { label: "AD Phone" })
        },
        { id: "newOffCoords", key: "Location_Coords", fn: v => this.validateCoords(v, stateVal) }
      ]);
      if (!vRes.ok) return;

      const offCoordsInp = document.getElementById("newOffCoords");
      const parsedCoords = vRes.values.Location_Coords || "";
      const accVal = offCoordsInp && offCoordsInp.dataset.gpsAccuracy ? parseInt(offCoordsInp.dataset.gpsAccuracy, 10) : null;

      const newObj = {
        District_Sl: "",
        Code: `${profile.codePrefix}-${Date.now().toString().slice(-5)}`,
        Category: offCat,
        School: vRes.values.School,
        Designation: vRes.values.Designation,
        Address_Line_1: vRes.values.Address_Line_1,
        Address_Line_2: vRes.values.Address_Line_2,
        District: vRes.values.District,
        State: vRes.values.State || "Kerala",
        PIN: vRes.values.PIN,
        Country: vRes.values.Country || "India",
        Office_Phone: vRes.values.Office_Phone,
        Principal_Name: isRegional ? vRes.values.Principal_Name : "",
        Principal_Phone: isRegional ? vRes.values.Principal_Phone : "",
        Clerk_Name: "",
        Clerk_Phone: "",
        Location_Coords: parsedCoords,
        Updated_At: DateTimeHelper.nowLocalISO()
      };

      if (parsedCoords) {
        this.setContactCoords(newObj.Code, newObj.School, parsedCoords, accVal);
      }

      AppStore.addresses.unshift(newObj);
      await AppStore.pushAction("saveAddress", newObj);

      ["newOffName", "newOffHeadDesig", "newOffLine1", "newOffLine2", "newOffDistrict", "newOffPin", "newOffPhone", "newOffAdName", "newOffAdPhone", "newOffCoords"].forEach(id => {
        const el = document.getElementById(id);
        if (el) el.value = "";
      });
      if (offCoordsInp) delete offCoordsInp.dataset.gpsAccuracy;
      const offSt = document.getElementById("newOffGpsStatus");
      if (offSt) offSt.textContent = "";
      document.getElementById("newOffState").value = "Kerala";
      document.getElementById("newOffCountry").value = "India";
      this.clearDuplicateSuggestion("newOffName");
      this.renderDistrictFilters();
      showToast(`${offCat} saved to Directory ✓`);
    });

    document.getElementById("btnSavePersonalPerm").addEventListener("click", async () => {
      const stateVal = this.cleanSingleLine(document.getElementById("newPerState").value) || "Kerala";
      const countryVal = this.cleanSingleLine(document.getElementById("newPerCountry").value) || "India";

      const vRes = this.validateContactFields(document.getElementById("addPersonalFormCard"), [
        {
          id: "newPerName", key: "School",
          fn: v => this.validateTextField(v, {
            label: "Full Name", required: true, minLen: 2, maxLen: 120,
            pattern: /^[A-Za-z\s.\-']+$/, patternMsg: "Full Name must contain letters, spaces, dots, or hyphens only.", rejectDummy: true
          })
        },
        { id: "newPerLine1", key: "Address_Line_1", fn: v => this.validateTextField(v, { label: "Address Line 1", maxLen: 120 }) },
        { id: "newPerLine2", key: "Address_Line_2", fn: v => this.validateTextField(v, { label: "Address Line 2", maxLen: 120 }) },
        {
          id: "newPerDistrict", key: "District",
          fn: v => this.validateTextField(v, {
            label: "District / City", maxLen: 60,
            pattern: /^[A-Za-z\s.\-]+$/, patternMsg: "District / City must contain letters only.",
            rejectValues: this.EXCLUDED_DISTRICTS
          })
        },
        {
          id: "newPerState", key: "State",
          fn: v => this.validateTextField(v, { label: "State", maxLen: 50, pattern: /^[A-Za-z\s]+$/, patternMsg: "State must contain letters only." })
        },
        {
          id: "newPerCountry", key: "Country",
          fn: v => this.validateTextField(v, { label: "Country", maxLen: 50, pattern: /^[A-Za-z\s]+$/, patternMsg: "Country must contain letters only." })
        },
        { id: "newPerPin", key: "PIN", fn: v => this.validatePin(v, countryVal) },
        { id: "newPerPhone", key: "Principal_Phone", fn: v => this.validatePhone(v, { label: "Mobile / Phone Number" }) },
        { id: "newPerCoords", key: "Location_Coords", fn: v => this.validateCoords(v, stateVal) }
      ]);
      if (!vRes.ok) return;

      const perCoordsInp = document.getElementById("newPerCoords");
      const parsedCoords = vRes.values.Location_Coords || "";
      const accVal = perCoordsInp && perCoordsInp.dataset.gpsAccuracy ? parseInt(perCoordsInp.dataset.gpsAccuracy, 10) : null;

      const newObj = {
        District_Sl: "",
        Code: "PER-" + Date.now().toString().slice(-5),
        Category: "Personal",
        School: vRes.values.School,
        Designation: "",
        Address_Line_1: vRes.values.Address_Line_1,
        Address_Line_2: vRes.values.Address_Line_2,
        District: vRes.values.District,
        State: vRes.values.State || "Kerala",
        PIN: vRes.values.PIN,
        Country: vRes.values.Country || "India",
        Office_Phone: "",
        Principal_Name: "",
        Principal_Phone: vRes.values.Principal_Phone,
        Clerk_Name: "",
        Clerk_Phone: "",
        Location_Coords: parsedCoords,
        Updated_At: DateTimeHelper.nowLocalISO()
      };

      if (parsedCoords) {
        this.setContactCoords(newObj.Code, newObj.School, parsedCoords, accVal);
      }

      AppStore.addresses.unshift(newObj);
      await AppStore.pushAction("saveAddress", newObj);

      ["newPerName", "newPerDesig", "newPerLine1", "newPerLine2", "newPerDistrict", "newPerPin", "newPerPhone", "newPerCoords"].forEach(id => {
        const el = document.getElementById(id);
        if (el) el.value = "";
      });
      if (perCoordsInp) delete perCoordsInp.dataset.gpsAccuracy;
      const perSt = document.getElementById("newPerGpsStatus");
      if (perSt) perSt.textContent = "";
      document.getElementById("newPerState").value = "Kerala";
      document.getElementById("newPerCountry").value = "India";
      this.clearDuplicateSuggestion("newPerName");
      this.renderDistrictFilters();
      showToast("Contact saved to Directory ✓");
    });

    document.getElementById("btnCloseEditAddrModal").addEventListener("click", () => document.getElementById("editAddressModal").classList.add("hidden"));
    document.getElementById("btnUnlockAddrEdit").addEventListener("click", () => {
      this.setEditFieldsDisabled(false);
      document.getElementById("addrLockBanner").classList.add("hidden");
      document.getElementById("editAddrFooterBtns").classList.remove("hidden");
    });
    document.getElementById("btnReviewAddrChanges").addEventListener("click", () => this.reviewAddressChanges());
    document.getElementById("btnCancelAddrDiff").addEventListener("click", () => {
      document.getElementById("addrDiffConfirmBox").classList.add("hidden");
      document.getElementById("editAddrFooterBtns").classList.remove("hidden");
    });
    document.getElementById("btnConfirmAddrUpdateFinal").addEventListener("click", () => this.confirmSaveAddressUpdate());

    document.getElementById("btnCloseLargeReader").addEventListener("click", () => document.getElementById("largeReaderModal").classList.add("hidden"));
    document.getElementById("btnFontPlus").addEventListener("click", () => {
      this.largeFontSize = Math.min(44, this.largeFontSize + 4);
      this.renderLargeReaderCard();
    });
    document.getElementById("btnFontMinus").addEventListener("click", () => {
      this.largeFontSize = Math.max(16, this.largeFontSize - 4);
      this.renderLargeReaderCard();
    });
    document.getElementById("btnLargePrev").addEventListener("click", () => {
      this.largeIdx = (this.largeIdx - 1 + this.largeList.length) % this.largeList.length;
      this.renderLargeReaderCard();
    });
    document.getElementById("btnLargeNext").addEventListener("click", () => {
      this.largeIdx = (this.largeIdx + 1) % this.largeList.length;
      this.renderLargeReaderCard();
    });

    document.getElementById("labelGridSelect").addEventListener("change", (e) => {
      this.syncFormatSlotControls(e.target.value);
      this.renderPrintSheet();
    });

    ["labelStartSlot", "labelTagSelect", "chkShowCodeOnLabel", "chkShowCutMarks"].forEach(id => {
      document.getElementById(id).addEventListener("change", () => this.renderPrintSheet());
    });
    document.getElementById("printPreviewModal").addEventListener("click", (e) => {
      if (e.target.id === "btnResetSheetSlot1") {
        document.getElementById("labelStartSlot").value = "1";
        document.getElementById("sheetResumeBanner").classList.add("hidden");
        this.renderPrintSheet();
      }
    });
    document.getElementById("btnTriggerBrowserPrint").addEventListener("click", () => this.triggerLabelPrintWithFilename());
    document.getElementById("btnClosePrintPreview").addEventListener("click", () => this.closePrintPreview());
  }
};

document.addEventListener("DOMContentLoaded", () => AddressModule.init());
