const AddressModule = {
  selectedDistrict: "ALL",
  selectedCategory: "ALL",
  selectedDirCodes: new Set(),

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
              <div class="small" style="font-weight:700; color:#0f172a; overflow:hidden; text-overflow:ellipsis; white-space:nowrap;">${m.School} <span class="badge offline" style="font-size:0.65rem;">${cat}</span></div>
              ${sub ? `<div class="small muted" style="font-size:0.7rem;">${sub}</div>` : ""}
            </div>
            <button type="button" class="btn-mini accent" data-dup-edit="${m.Code}" data-dup-input="${inputId}">Yes, Edit →</button>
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
    const rawQuery = document.getElementById("addrSearchInput").value.trim().toLowerCase();
    const phoneticQuery = this.normalizePhonetic(rawQuery);
    const list = AppStore.addresses || [];

    return list.filter(a => {
      if (this.selectedDistrict !== "ALL" && String(a.District || "").trim() !== this.selectedDistrict) {
        return false;
      }
      if (this.selectedCategory !== "ALL" && this.getCategory(a) !== this.selectedCategory) {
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
    const districts = [...new Set((AppStore.addresses || []).map(a => String(a.District || "").trim()).filter(Boolean))]
      .sort((a, b) => a.localeCompare(b));

    sel.innerHTML = `<option value="ALL">District</option>` +
      districts.map(d => `<option value="${d}">${d}</option>`).join("");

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
    const limit = 100;
    const shown = filtered.slice(0, limit);

    document.getElementById("addrResultCountLabel").textContent =
      filtered.length > limit
        ? `All (${limit}/${filtered.length})`
        : `All (${filtered.length})`;

    const masterDirChk = document.getElementById("chkSelectAllDir");
    if (masterDirChk) {
      masterDirChk.checked = shown.length > 0 && shown.every(a => this.selectedDirCodes.has(String(a.Code)));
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

    wrap.innerHTML = shown.map(a => {
      const codeStr = String(a.Code);
      const isChecked = this.selectedDirCodes.has(codeStr);
      const profile = this.getContactProfile(a);
      const showCodeBadge = profile.hasCode && a.Code && !codeStr.startsWith("CUSTOM-") && !codeStr.startsWith("CNT-");
      const catBadge = `<span class="badge ${profile.badgeClass}">${profile.label}</span>`;
      const savedCoords = this.getContactCoords(a);
      const pinBadge = savedCoords
        ? `<span class="badge online">📍 Gate Pinned</span>`
        : `<span class="badge" style="background:#f1f5f9; color:#64748b; border:1px solid #cbd5e1;">No Pin</span>`;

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
          const namePart = slot.personName ? ` (${slot.personName})` : "";
          return `<div class="contact-line-row"><span><strong>${slot.role}:</strong> ${slot.phone}${namePart}</span><a href="tel:${slot.phone}" class="btn-call-pill">📞 Call</a></div>`;
        }
        if (slot.alwaysShow) {
          return `<div class="contact-line-row"><span class="muted"><strong>${slot.role}:</strong> Not added</span><button type="button" class="btn-add-phone-pill" data-edit-addr="${a.Code}">+ Add</button></div>`;
        }
        return "";
      }).join("");

      const printControlHTML = queuedCount > 0
        ? `<div class="print-stepper-pill">
             <button type="button" data-dec-print="${a.Code}" title="Remove 1 copy">−</button>
             <span>🖨️ ${queuedCount}</span>
             <button type="button" data-queue-addr="${a.Code}" title="Add 1 copy">+</button>
           </div>`
        : `<button type="button" class="btn-mini accent" data-queue-addr="${a.Code}">+ Print</button>`;

      return `
        <div class="history-item ${profile.cardClass} ${isChecked ? "checked" : ""}">
          <label class="row-gap" style="margin:0; cursor:pointer; width:100%; flex-wrap:wrap;">
            <input type="checkbox" data-dirchk="${codeStr}" ${isChecked ? "checked" : ""} style="width:16px; height:16px; flex-shrink:0;" />
            ${showCodeBadge ? `<span class="badge primary">${a.Code}</span>` : ""}
            ${catBadge}
            ${pinBadge}
            <strong style="line-height:1.35;">${a.School}</strong>
          </label>

          ${profile.hasDesignation && a.Designation ? `<div class="small muted mt-6">Designation: <strong>${a.Designation}</strong></div>` : ""}
          <div class="small muted mt-6">
            ${addrSummary || "No street line entered"}
            ${savedCoords ? ` • <a href="https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(savedCoords)}" target="_blank" rel="noopener" style="color:#15803d; font-weight:700; text-decoration:none;">🗺️ View Pin (${savedCoords})</a>` : ""}
          </div>

          <div class="contact-strip">
            ${contactLinesHTML}
          </div>

          <div class="card-action-grid-4">
            <button type="button" class="btn-mini" data-edit-addr="${a.Code}">✎ Details</button>
            <button type="button" class="btn-mini" data-large-single="${a.Code}">👁️ Enlarge</button>
            <button type="button" class="btn-mini ${inCalls ? "active-filter" : ""}" data-toggle-callq="${a.Code}">
              ${inCalls ? "✓ Listed" : "+ Call List"}
            </button>
            ${printControlHTML}
          </div>
        </div>`;
    }).join("");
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

    const edCoordsInp = document.getElementById("edCoords");
    const rawCoords = edCoordsInp ? edCoordsInp.value.trim() : "";
    let normalizedCoords = "";
    if (rawCoords) {
      const parsed = this.parseCoordsFromText(rawCoords);
      if (!parsed || !parsed.formatted) {
        showToast("Enter valid Gate GPS coordinates (e.g. 8.501200, 76.948500) or paste a Google Maps link.");
        if (edCoordsInp) edCoordsInp.focus();
        return;
      }
      normalizedCoords = parsed.formatted;
      edCoordsInp.value = normalizedCoords;
    }

    const origCoords = this.getContactCoords(orig);

    const updated = {
      ...orig,
      Category: cat,
      School: profile.lockName ? orig.School : document.getElementById("edSchool").value.trim(),
      Designation: profile.hasDesignation ? document.getElementById("edHeadDesig").value.trim() : "",
      Address_Line_1: document.getElementById("edLine1").value.trim(),
      Address_Line_2: document.getElementById("edLine2").value.trim(),
      District: document.getElementById("edDistrict").value.trim(),
      PIN: document.getElementById("edPin").value.trim(),
      State: document.getElementById("edState").value.trim(),
      Country: document.getElementById("edCountry").value.trim(),
      Office_Phone: isPersonal ? "" : document.getElementById("edOfficePhone").value.trim(),
      Principal_Name: (isSchool || isRegional || isCamp) ? document.getElementById("edPrinName").value.trim() : "",
      Principal_Phone: isGenericOffice ? "" : document.getElementById("edPrinPhone").value.trim(),
      Clerk_Name: isSchool ? document.getElementById("edClerkName").value.trim() : "",
      Clerk_Phone: isRegional ? "" : document.getElementById("edClerkPhone").value.trim(),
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
        diffs.push(`<div><strong>${fieldLabels[k]}:</strong> "${origCompare[k] || "empty"}" → <strong>"${updated[k] || "empty"}"</strong></div>`);
      }
    });

    if (origCoords !== normalizedCoords) {
      diffs.push(`<div><strong>Gate GPS Coordinates:</strong> "${origCoords || "none"}" → <strong>"${normalizedCoords || "cleared"}"</strong></div>`);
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

    document.getElementById("addrSearchInput").addEventListener("input", () => this.renderDirectory());
    document.getElementById("addrDistrictSelect").addEventListener("change", (e) => {
      this.selectedDistrict = e.target.value;
      this.renderDirectory();
    });
    document.getElementById("addrCategorySelect").addEventListener("change", (e) => {
      this.selectedCategory = e.target.value;
      this.renderDirectory();
    });
    document.getElementById("btnClearAddrSearch").addEventListener("click", () => {
      document.getElementById("addrSearchInput").value = "";
      this.selectedDistrict = "ALL";
      this.selectedCategory = "ALL";
      document.getElementById("addrDistrictSelect").value = "ALL";
      document.getElementById("addrCategorySelect").value = "ALL";
      this.renderDirectory();
    });

    document.getElementById("addressDirectoryList").addEventListener("change", (e) => {
      if (e.target.dataset.dirchk) {
        if (e.target.checked) this.selectedDirCodes.add(e.target.dataset.dirchk);
        else this.selectedDirCodes.delete(e.target.dataset.dirchk);
        this.renderDirectory();
      }
    });

    document.getElementById("chkSelectAllDir").addEventListener("change", (e) => {
      const shown = this.getFilteredAddresses().slice(0, 100);
      if (e.target.checked) {
        shown.forEach(a => this.selectedDirCodes.add(String(a.Code)));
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
      const name = document.getElementById("bAddrName").value.trim();
      if (!name) {
        showToast("Enter a name first.");
        return;
      }
      const isOffice = document.querySelector("#batchAddrTypeGroup .selected").dataset.bctype === "Office";
      const desig = isOffice ? document.getElementById("bAddrDesig").value.trim() : "";
      const phoneVal = document.getElementById("bAddrPhone").value.trim();
      const newObj = {
        District_Sl: "",
        Code: (isOffice ? "OFF-" : "PER-") + Date.now().toString().slice(-5),
        Category: isOffice ? "Offices" : "Personal",
        School: name,
        Designation: desig,
        Address_Line_1: document.getElementById("bAddrLine1").value.trim(),
        Address_Line_2: document.getElementById("bAddrLine2").value.trim(),
        District: document.getElementById("bAddrDistrict").value.trim(),
        State: document.getElementById("bAddrState").value.trim() || "Kerala",
        PIN: document.getElementById("bAddrPin").value.trim(),
        Country: document.getElementById("bAddrCountry").value.trim() || "India",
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
        const item = activeBatch.items.find(q => q._qKey === e.target.dataset.qdesig);
        if (item) {
          item.Recipient_Designation = e.target.value;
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
      const val = document.getElementById("bulkDesigInput").value.trim();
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
      const name = document.getElementById("newOffName").value.trim();
      if (!name) {
        showToast("Enter Office / Institution Name.");
        return;
      }
      const offCat = offCatSel ? (offCatSel.value || "Offices") : "Offices";
      const profile = this.CONTACT_TYPES[offCat] || this.CONTACT_TYPES["Offices"];
      const offCoordsInp = document.getElementById("newOffCoords");
      const rawCoords = offCoordsInp ? offCoordsInp.value.trim() : "";
      let parsedCoords = "";
      if (rawCoords) {
        const parsed = this.parseCoordsFromText(rawCoords);
        if (!parsed || !parsed.formatted) {
          showToast("Enter valid Gate GPS coordinates or leave blank.");
          if (offCoordsInp) offCoordsInp.focus();
          return;
        }
        parsedCoords = parsed.formatted;
      }
      const accVal = offCoordsInp && offCoordsInp.dataset.gpsAccuracy ? parseInt(offCoordsInp.dataset.gpsAccuracy, 10) : null;
      const isRegional = offCat === "Regional Office";

      const newObj = {
        District_Sl: "",
        Code: `${profile.codePrefix}-${Date.now().toString().slice(-5)}`,
        Category: offCat,
        School: name,
        Designation: document.getElementById("newOffHeadDesig").value.trim(),
        Address_Line_1: document.getElementById("newOffLine1").value.trim(),
        Address_Line_2: document.getElementById("newOffLine2").value.trim(),
        District: document.getElementById("newOffDistrict").value.trim(),
        State: document.getElementById("newOffState").value.trim() || "Kerala",
        PIN: document.getElementById("newOffPin").value.trim(),
        Country: document.getElementById("newOffCountry").value.trim() || "India",
        Office_Phone: document.getElementById("newOffPhone").value.trim(),
        Principal_Name: isRegional ? (document.getElementById("newOffAdName")?.value.trim() || "") : "",
        Principal_Phone: isRegional ? (document.getElementById("newOffAdPhone")?.value.trim() || "") : "",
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
      const name = document.getElementById("newPerName").value.trim();
      if (!name) {
        showToast("Enter Full Name.");
        return;
      }
      const perCoordsInp = document.getElementById("newPerCoords");
      const rawCoords = perCoordsInp ? perCoordsInp.value.trim() : "";
      let parsedCoords = "";
      if (rawCoords) {
        const parsed = this.parseCoordsFromText(rawCoords);
        if (!parsed || !parsed.formatted) {
          showToast("Enter valid Location GPS coordinates or leave blank.");
          if (perCoordsInp) perCoordsInp.focus();
          return;
        }
        parsedCoords = parsed.formatted;
      }
      const accVal = perCoordsInp && perCoordsInp.dataset.gpsAccuracy ? parseInt(perCoordsInp.dataset.gpsAccuracy, 10) : null;

      const newObj = {
        District_Sl: "",
        Code: "PER-" + Date.now().toString().slice(-5),
        Category: "Personal",
        School: name,
        Designation: "",
        Address_Line_1: document.getElementById("newPerLine1").value.trim(),
        Address_Line_2: document.getElementById("newPerLine2").value.trim(),
        District: document.getElementById("newPerDistrict").value.trim(),
        State: document.getElementById("newPerState").value.trim() || "Kerala",
        PIN: document.getElementById("newPerPin").value.trim(),
        Country: document.getElementById("newPerCountry").value.trim() || "India",
        Office_Phone: "",
        Principal_Name: "",
        Principal_Phone: document.getElementById("newPerPhone").value.trim(),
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
