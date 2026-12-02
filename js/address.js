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
    if (typeof this.bindCallEvents === "function") this.bindCallEvents();
    if (typeof this.bindPrintEvents === "function") this.bindPrintEvents();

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
  // SHARED STATE, CATEGORY & FORMATTING HELPERS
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

  getCategory(a) {
    const raw = String((a && a.Category) || "").trim();
    const lower = raw.toLowerCase();
    if (lower === "office") return "Office";
    if (lower === "personal") return "Personal";
    if (lower === "government" || lower === "govt") return "Government";
    if (lower === "aided") return "Aided";

    const code = String((a && a.Code) || "").trim().toUpperCase();
    if (code.startsWith("CUSTOM-OFF-")) return "Office";
    if (code.startsWith("CUSTOM-PER-")) return "Personal";
    return raw;
  },

  isSchoolRecord(a) {
    const cat = this.getCategory(a);
    if (cat === "Office" || cat === "Personal") return false;
    if (cat === "Government" || cat === "Aided") return true;
    const code = String((a && a.Code) || "").trim().toUpperCase();
    if (!code || code.startsWith("CUSTOM-")) return false;
    return true;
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

  getTimestampFileSlug() {
    const now = new Date();
    const dd = String(now.getDate()).padStart(2, "0");
    const mm = String(now.getMonth() + 1).padStart(2, "0");
    const yyyy = now.getFullYear();
    const hh = String(now.getHours()).padStart(2, "0");
    const min = String(now.getMinutes()).padStart(2, "0");
    return `${dd}-${mm}-${yyyy}_${hh}-${min}`;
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
        const cat = this.getCategory(m) || "School";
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
  // DIRECTORY SEARCH, FILTERS & RENDERING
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
        a.District, a.State, a.PIN, a.Country, a.Principal_Name, a.Principal_Phone,
        a.Clerk_Name, a.Clerk_Phone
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
      const cat = this.getCategory(a);
      const isSchool = this.isSchoolRecord(a);
      const showCodeBadge = isSchool && a.Code && !codeStr.startsWith("CUSTOM-");
      const catBadge = cat ? `<span class="badge offline">${cat}</span>` : "";
      const savedCoords = this.getContactCoords(a);
      const pinBadge = savedCoords ? `<span class="badge online">📍 Gate Pinned</span>` : "";

      const queuedCount = batchItems.filter(q => String(q.Code) === codeStr).length;
      const inCalls = activeCallItems.some(c => String(c.Code) === codeStr);
      const addrSummary = [
        a.Address_Line_1, a.Address_Line_2, a.District,
        a.State && a.State !== "Kerala" ? a.State : "",
        a.PIN ? `PIN ${a.PIN}` : "",
        a.Country && a.Country.toLowerCase() !== "india" ? a.Country : ""
      ].filter(Boolean).join(", ");

      let contactLinesHTML = "";
      if (!isSchool) {
        const ph1 = a.Principal_Phone
          ? `<div class="contact-line-row"><span><strong>Phone 1:</strong> ${a.Principal_Phone}</span><a href="tel:${a.Principal_Phone}" class="btn-call-pill">📞 Call</a></div>`
          : `<div class="contact-line-row"><span class="muted"><strong>Phone 1:</strong> Not added</span><button type="button" class="btn-add-phone-pill" data-edit-addr="${a.Code}">+ Add</button></div>`;
        const ph2 = a.Clerk_Phone
          ? `<div class="contact-line-row"><span><strong>Phone 2:</strong> ${a.Clerk_Phone}</span><a href="tel:${a.Clerk_Phone}" class="btn-call-pill">📞 Call</a></div>`
          : "";
        contactLinesHTML = ph1 + ph2;
      } else {
        const prinLine = a.Principal_Phone
          ? `<div class="contact-line-row"><span><strong>Principal:</strong> ${a.Principal_Phone}${a.Principal_Name ? ` (${a.Principal_Name})` : ""}</span><a href="tel:${a.Principal_Phone}" class="btn-call-pill">📞 Call</a></div>`
          : `<div class="contact-line-row"><span class="muted"><strong>Principal:</strong> Not added</span><button type="button" class="btn-add-phone-pill" data-edit-addr="${a.Code}">+ Add</button></div>`;

        const clerkLine = a.Clerk_Phone
          ? `<div class="contact-line-row"><span><strong>Clerk:</strong> ${a.Clerk_Phone}${a.Clerk_Name ? ` (${a.Clerk_Name})` : ""}</span><a href="tel:${a.Clerk_Phone}" class="btn-call-pill">📞 Call</a></div>`
          : `<div class="contact-line-row"><span class="muted"><strong>Clerk:</strong> Not added</span><button type="button" class="btn-add-phone-pill" data-edit-addr="${a.Code}">+ Add</button></div>`;
        contactLinesHTML = prinLine + clerkLine;
      }

      const printControlHTML = queuedCount > 0
        ? `<div class="print-stepper-pill">
             <button type="button" data-dec-print="${a.Code}" title="Remove 1 copy">−</button>
             <span>🖨️ ${queuedCount}</span>
             <button type="button" data-queue-addr="${a.Code}" title="Add 1 copy">+</button>
           </div>`
        : `<button type="button" class="btn-mini accent" data-queue-addr="${a.Code}">+ Print</button>`;

      return `
        <div class="history-item ${isChecked ? "checked" : ""}">
          <label class="row-gap" style="margin:0; cursor:pointer; width:100%; flex-wrap:wrap;">
            <input type="checkbox" data-dirchk="${codeStr}" ${isChecked ? "checked" : ""} style="width:16px; height:16px; flex-shrink:0;" />
            ${showCodeBadge ? `<span class="badge primary">${a.Code}</span>` : ""}
            ${catBadge}
            ${pinBadge}
            <strong style="line-height:1.35;">${a.School}</strong>
          </label>

          ${cat === "Office" && a.Designation ? `<div class="small muted mt-6">Designation: <strong>${a.Designation}</strong></div>` : ""}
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
  // EDIT CONTACT MODAL (CATEGORY-AWARE + EDITABLE GATE GPS)
  // =========================================================
  openEditAddressModal(code, autoUnlock = false) {
    const addr = AppStore.addresses.find(a => String(a.Code) === String(code));
    if (!addr) return;
    this.editingAddrCode = code;
    const cat = this.getCategory(addr);
    const isSchool = this.isSchoolRecord(addr);
    const isOffice = cat === "Office";

    document.getElementById("edLastUpdatedLabel").textContent = `Last updated: ${this.formatLastUpdated(addr.Updated_At)}`;
    document.getElementById("edCode").value = addr.Code || "";
    document.getElementById("edCategory").value = cat || "School";
    document.getElementById("edSchool").value = addr.School || "";
    document.getElementById("edHeadDesig").value = addr.Designation || "";
    document.getElementById("edLine1").value = addr.Address_Line_1 || "";
    document.getElementById("edLine2").value = addr.Address_Line_2 || "";
    document.getElementById("edDistrict").value = addr.District || "";
    document.getElementById("edPin").value = addr.PIN || "";
    document.getElementById("edState").value = addr.State || "Kerala";
    document.getElementById("edCountry").value = addr.Country || "India";
    document.getElementById("edPrinName").value = addr.Principal_Name || "";
    document.getElementById("edPrinPhone").value = addr.Principal_Phone || "";
    document.getElementById("edClerkName").value = addr.Clerk_Name || "";
    document.getElementById("edClerkPhone").value = addr.Clerk_Phone || "";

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

    const edCodeGroup = document.getElementById("edCode").closest(".form-group");
    if (edCodeGroup) edCodeGroup.classList.toggle("hidden", !isSchool);

    document.getElementById("lblEdSchool").textContent = isSchool
      ? "School Name (Locked)"
      : isOffice
        ? "Office / Institution Name"
        : "Full Name";

    const desigGroup = document.getElementById("edHeadDesigGroup");
    desigGroup.classList.toggle("hidden", !isOffice);
    const desigLbl = desigGroup.querySelector("label");
    if (desigLbl) desigLbl.textContent = "Designation";

    const prinNameGroup = document.getElementById("edPrinName").closest(".form-group");
    const clerkNameGroup = document.getElementById("edClerkName").closest(".form-group");
    const clerkPhoneGroup = document.getElementById("edClerkPhone").closest(".form-group");
    const clerkPhoneLbl = clerkPhoneGroup ? clerkPhoneGroup.querySelector("label") : null;

    if (prinNameGroup) prinNameGroup.classList.toggle("hidden", !isSchool);
    if (clerkNameGroup) clerkNameGroup.classList.toggle("hidden", !isSchool);
    document.getElementById("edClerkRow").classList.remove("hidden");

    document.getElementById("lblEdPrinPhone").textContent = isSchool ? "Principal Phone" : "Phone Number 1";
    if (clerkPhoneLbl) clerkPhoneLbl.textContent = isSchool ? "Clerk Phone" : "Phone Number 2";

    const doBox = document.querySelector("#addrLockBanner .do-box");
    const dontBox = document.querySelector("#addrLockBanner .dont-box");
    if (doBox && dontBox) {
      if (isSchool) {
        doBox.innerHTML = "<strong>✓ DO:</strong><br/>• Add/update Principal & Clerk names & phone numbers<br/>• Correct street, PO, PIN code, or Gate GPS pin";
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
    const isSchool = orig ? this.isSchoolRecord(orig) : true;

    document.getElementById("edCode").disabled = true;
    document.getElementById("edCategory").disabled = true;
    document.getElementById("edSchool").disabled = isSchool ? true : disabled;

    ["edHeadDesig", "edLine1", "edLine2", "edDistrict", "edPin", "edState", "edCountry", "edPrinName", "edPrinPhone", "edClerkName", "edClerkPhone", "edCoords"].forEach(id => {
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
    const isSchool = this.isSchoolRecord(orig);
    const isOffice = cat === "Office";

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
      School: isSchool ? orig.School : document.getElementById("edSchool").value.trim(),
      Designation: isOffice ? document.getElementById("edHeadDesig").value.trim() : "",
      Address_Line_1: document.getElementById("edLine1").value.trim(),
      Address_Line_2: document.getElementById("edLine2").value.trim(),
      District: document.getElementById("edDistrict").value.trim(),
      PIN: document.getElementById("edPin").value.trim(),
      State: document.getElementById("edState").value.trim(),
      Country: document.getElementById("edCountry").value.trim(),
      Principal_Name: isSchool ? document.getElementById("edPrinName").value.trim() : "",
      Principal_Phone: document.getElementById("edPrinPhone").value.trim(),
      Clerk_Name: isSchool ? document.getElementById("edClerkName").value.trim() : "",
      Clerk_Phone: document.getElementById("edClerkPhone").value.trim(),
      Location_Coords: normalizedCoords,
      Updated_At: DateTimeHelper.nowLocalISO()
    };

    const fieldLabels = {
      School: isSchool ? "School Name" : isOffice ? "Office / Institution Name" : "Full Name",
      Designation: "Designation",
      Address_Line_1: "Address Line 1",
      Address_Line_2: "Address Line 2",
      District: "District / City",
      PIN: "PIN",
      State: "State",
      Country: "Country",
      Principal_Name: "Principal Name",
      Principal_Phone: isSchool ? "Principal Phone" : "Phone Number 1",
      Clerk_Name: "Clerk Name",
      Clerk_Phone: isSchool ? "Clerk Phone" : "Phone Number 2"
    };

    const diffs = [];
    Object.keys(fieldLabels).forEach(k => {
      if (String(orig[k] || "") !== String(updated[k] || "")) {
        diffs.push(`<div><strong>${fieldLabels[k]}:</strong> "${orig[k] || "empty"}" → <strong>"${updated[k] || "empty"}"</strong></div>`);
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

    // Auto-normalize pasted Maps URLs / coordinates in Add Contact & Edit Contact fields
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
    });

    // Add Contact Type Toggle
    document.querySelectorAll("#newContactTypeGroup button").forEach(btn => {
      btn.addEventListener("click", () => {
        document.querySelectorAll("#newContactTypeGroup button").forEach(b => b.classList.remove("selected"));
        btn.classList.add("selected");
        const isOffice = btn.dataset.ctype === "Office";
        document.getElementById("addOfficeFormCard").classList.toggle("hidden", !isOffice);
        document.getElementById("addPersonalFormCard").classList.toggle("hidden", isOffice);
      });
    });

    document.getElementById("btnSaveOfficePerm").addEventListener("click", async () => {
      const name = document.getElementById("newOffName").value.trim();
      if (!name) {
        showToast("Enter Office / Institution Name.");
        return;
      }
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

      const newObj = {
        District_Sl: "",
        Code: "CUSTOM-OFF-" + Date.now().toString().slice(-5),
        Category: "Office",
        School: name,
        Designation: document.getElementById("newOffHeadDesig").value.trim(),
        Address_Line_1: document.getElementById("newOffLine1").value.trim(),
        Address_Line_2: document.getElementById("newOffLine2").value.trim(),
        District: document.getElementById("newOffDistrict").value.trim(),
        State: document.getElementById("newOffState").value.trim() || "Kerala",
        PIN: document.getElementById("newOffPin").value.trim(),
        Country: document.getElementById("newOffCountry").value.trim() || "India",
        Principal_Name: "",
        Principal_Phone: document.getElementById("newOffPhone").value.trim(),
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

      ["newOffName", "newOffHeadDesig", "newOffLine1", "newOffLine2", "newOffDistrict", "newOffPin", "newOffPhone", "newOffCoords"].forEach(id => {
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
      showToast("Office saved to Directory ✓");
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
        Code: "CUSTOM-PER-" + Date.now().toString().slice(-5),
        Category: "Personal",
        School: name,
        Designation: "",
        Address_Line_1: document.getElementById("newPerLine1").value.trim(),
        Address_Line_2: document.getElementById("newPerLine2").value.trim(),
        District: document.getElementById("newPerDistrict").value.trim(),
        State: document.getElementById("newPerState").value.trim() || "Kerala",
        PIN: document.getElementById("newPerPin").value.trim(),
        Country: document.getElementById("newPerCountry").value.trim() || "India",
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
  }
};

document.addEventListener("DOMContentLoaded", () => AddressModule.init());