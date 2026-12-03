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
  // MULTIPLE NAMED CALL LISTS, EVENT INFO & MASS MESSAGING
  // =========================================================
  createNewCallList() {
    const name = prompt("Enter a name for the new Call List:", `Call List ${this.callLists.length + 1}`);
    if (!name || !name.trim()) return;
    const newList = {
      id: "CL-" + Date.now(),
      name: name.trim(),
      eventInfo: "",
      createdAt: DateTimeHelper.nowLocalISO(),
      items: []
    };
    this.callLists.unshift(newList);
    this.activeCallListId = newList.id;
    this.checkedCallKeys.clear();
    this.saveCallListsState();
    this.renderDirectory();
    this.renderCallQueue();
    showToast(`Created "${newList.name}" ✓`);
  },

  renameCurrentCallList() {
    const activeList = this.getActiveCallList();
    if (!activeList) return;
    const newName = prompt("Rename Call List:", activeList.name);
    if (!newName || !newName.trim()) return;
    activeList.name = newName.trim();
    this.saveCallListsState();
    this.renderCallQueue();
    showToast(`Renamed to "${activeList.name}" ✓`);
  },

  restartCurrentCallList() {
    const activeList = this.getActiveCallList();
    if (!activeList || !activeList.items.length) {
      showToast("No contacts in this list to restart.");
      return;
    }
    if (!confirm(`Restart "${activeList.name}"? This will reset all call statuses and attempt logs in this list back to Pending.`)) {
      return;
    }
    activeList.items.forEach(item => {
      item.status = "Pending";
      item.attempts = [];
      item.messagesSent = 0;
    });
    this.saveCallListsState();
    this.renderCallQueue();
    showToast(`Restarted "${activeList.name}" ✓`);
  },

  toggleInCallQueue(addrObj) {
    const activeList = this.getActiveCallList();
    if (!activeList) return;
    const existingIdx = activeList.items.findIndex(c => String(c.Code) === String(addrObj.Code));
    if (existingIdx !== -1) {
      const removed = activeList.items[existingIdx];
      activeList.items.splice(existingIdx, 1);
      this.checkedCallKeys.delete(removed._cKey);
      this.saveCallListsState();
      this.renderDirectory();
      this.renderCallQueue();
      showToast(`Removed from "${activeList.name}"`);
      return;
    }
    this.addToCallQueue(addrObj, false);
  },

  addToCallQueue(addrObj, silent = false) {
    const activeList = this.getActiveCallList();
    if (!activeList) return false;
    const existing = activeList.items.find(c => String(c.Code) === String(addrObj.Code));
    if (existing) {
      if (!silent) showToast(`${addrObj.School} is already in "${activeList.name}"`);
      return false;
    }
    const cKey = "CALL-" + Date.now() + "-" + Math.random().toString(36).slice(2, 6);
    const entry = {
      ...addrObj,
      _cKey: cKey,
      status: "Pending",
      attempts: [],
      messagesSent: 0
    };
    activeList.items.unshift(entry);
    this.checkedCallKeys.add(cKey);
    this.saveCallListsState();
    if (!silent) {
      this.renderDirectory();
      this.renderCallQueue();
      showToast(`Added to "${activeList.name}"`);
    }
    return true;
  },

  renderCallQueue() {
    this.updateBadges();
    const listSel = document.getElementById("callListSelector");
    if (listSel) {
      listSel.innerHTML = this.callLists.map(l =>
        `<option value="${l.id}" ${l.id === this.activeCallListId ? "selected" : ""}>${l.name} (${l.items.length})</option>`
      ).join("");
    }

    const activeList = this.getActiveCallList();
    const eventInput = document.getElementById("callEventInfoInput");
    if (eventInput && activeList) {
      eventInput.value = activeList.eventInfo || "";
    }

    const items = activeList ? activeList.items : [];
    const total = items.length;
    const called = items.filter(c => (c.attempts || []).length > 0).length;
    const completed = items.filter(c => c.status === "Completed").length;
    const incomplete = items.filter(c => c.status === "Incomplete").length;
    const noResp = items.filter(c => c.status === "No Response").length;
    const notConn = items.filter(c => c.status === "Not Connected").length;

    const statsBar = document.getElementById("callCampaignStatsBar");
    if (statsBar) {
      statsBar.innerHTML = `
        <span class="badge primary">Total: ${total}</span>
        <span class="badge offline">Called: ${called}</span>
        <span class="badge online">Done: ${completed}</span>
        ${incomplete ? `<span class="badge" style="background:#fef3c7; color:#92400e;">Incomp: ${incomplete}</span>` : ""}
        ${noResp ? `<span class="badge" style="background:#fef9c3; color:#854d0e;">No Resp: ${noResp}</span>` : ""}
        ${notConn ? `<span class="badge cancelled">Not Conn: ${notConn}</span>` : ""}
      `;
    }

    const masterChk = document.getElementById("chkSelectAllCalls");
    if (masterChk) {
      masterChk.checked = total > 0 && items.every(c => this.checkedCallKeys.has(c._cKey));
    }

    const wrap = document.getElementById("callQueueList");
    if (!wrap) return;
    if (!total) {
      wrap.innerHTML = `
        <div class="card" style="text-align:center; padding:18px;">
          <div class="small muted mb-8"><strong>${activeList ? activeList.name : "This Call List"}</strong> has no contacts yet.</div>
          <button type="button" class="btn btn-primary btn-sm" id="btnEmptyListPickContacts">+ Select Contacts from Directory</button>
        </div>`;
      return;
    }

    const sorted = [...items].sort((a, b) => {
      const aDone = a.status === "Completed" ? 1 : 0;
      const bDone = b.status === "Completed" ? 1 : 0;
      return aDone - bDone;
    });

    wrap.innerHTML = sorted.map(item => {
      const checked = this.checkedCallKeys.has(item._cKey);
      const attempts = item.attempts || [];
      const lastAttempt = attempts[attempts.length - 1];
      const isSchool = this.isSchoolRecord(item);

      const statusClassMap = {
        "Completed": "status-completed",
        "Incomplete": "status-incomplete",
        "No Response": "status-no-response",
        "Not Connected": "status-not-connected",
        "Other": "status-other"
      };
      const statusBadgeMap = {
        "Completed": `<span class="badge online">✓ Completed</span>`,
        "Incomplete": `<span class="badge" style="background:#fef3c7; color:#92400e;">Incomplete</span>`,
        "No Response": `<span class="badge" style="background:#fef9c3; color:#854d0e;">No Response</span>`,
        "Not Connected": `<span class="badge cancelled">Not Connected</span>`,
        "Other": `<span class="badge offline">Other</span>`,
        "Pending": `<span class="badge primary">Pending</span>`
      };

      const cardStatusClass = statusClassMap[item.status] || "";
      const statusBadge = statusBadgeMap[item.status] || statusBadgeMap["Pending"];
      const attemptPill = `<span class="badge offline" style="font-size:0.68rem;">${attempts.length} Att.</span>`;

      let phoneRowsHTML = "";
      if (!isSchool) {
        const ph1 = item.Principal_Phone
          ? `<div class="contact-line-row"><span><strong>Phone 1:</strong> ${item.Principal_Phone}</span><button type="button" class="btn-call-pill" data-dial-ckey="${item._cKey}" data-dial-role="Phone 1" data-dial-num="${item.Principal_Phone}" data-dial-name="${item.School}">📞 Call</button></div>`
          : `<div class="contact-line-row"><span class="muted"><strong>Phone 1:</strong> Not added</span><button type="button" class="btn-add-phone-pill" data-edit-addr="${item.Code}">+ Add</button></div>`;
        const ph2 = item.Clerk_Phone
          ? `<div class="contact-line-row"><span><strong>Phone 2:</strong> ${item.Clerk_Phone}</span><button type="button" class="btn-call-pill" data-dial-ckey="${item._cKey}" data-dial-role="Phone 2" data-dial-num="${item.Clerk_Phone}" data-dial-name="${item.School}">📞 Call</button></div>`
          : "";
        phoneRowsHTML = ph1 + ph2;
      } else {
        const prinRow = item.Principal_Phone
          ? `<div class="contact-line-row"><span><strong>Principal:</strong> ${item.Principal_Phone}${item.Principal_Name ? ` (${item.Principal_Name})` : ""}</span><button type="button" class="btn-call-pill" data-dial-ckey="${item._cKey}" data-dial-role="Principal" data-dial-num="${item.Principal_Phone}" data-dial-name="${item.Principal_Name || "Principal"}">📞 Call</button></div>`
          : `<div class="contact-line-row"><span class="muted"><strong>Principal:</strong> Not added</span><button type="button" class="btn-add-phone-pill" data-edit-addr="${item.Code}">+ Add</button></div>`;

        const clerkRow = item.Clerk_Phone
          ? `<div class="contact-line-row"><span><strong>Clerk:</strong> ${item.Clerk_Phone}${item.Clerk_Name ? ` (${item.Clerk_Name})` : ""}</span><button type="button" class="btn-call-pill" data-dial-ckey="${item._cKey}" data-dial-role="Clerk" data-dial-num="${item.Clerk_Phone}" data-dial-name="${item.Clerk_Name || "Clerk"}">📞 Call</button></div>`
          : `<div class="contact-line-row"><span class="muted"><strong>Clerk:</strong> Not added</span><button type="button" class="btn-add-phone-pill" data-edit-addr="${item.Code}">+ Add</button></div>`;
        phoneRowsHTML = prinRow + clerkRow;
      }

      return `
        <div class="history-item call-card ${cardStatusClass} ${checked ? "checked" : ""}">
          <div class="row-between">
            <label class="row-gap" style="margin:0; cursor:pointer; flex:1; min-width:0;">
              <input type="checkbox" data-cchk="${item._cKey}" ${checked ? "checked" : ""} style="width:16px; height:16px; flex-shrink:0;" />
              <strong style="overflow:hidden; text-overflow:ellipsis; white-space:nowrap;">${item.School}</strong>
              ${attemptPill}
            </label>
            <div class="row-gap" style="flex-shrink:0;">
              ${statusBadge}
              <button type="button" class="btn-mini" data-rm-call="${item._cKey}" title="Remove from Call List">×</button>
            </div>
          </div>

          <div class="contact-strip">
            ${phoneRowsHTML}
          </div>

          ${lastAttempt ? `
            <div class="small mt-6" style="color:#1e293b;">
              Last (#${attempts.length} ${lastAttempt.role}): <strong>${lastAttempt.outcome}</strong> (${DateTimeHelper.formatShort(lastAttempt.dt)})${lastAttempt.notes ? ` — <em>${lastAttempt.notes}</em>` : ""}
            </div>` : ""}

          <div class="row-between mt-8">
            <button type="button" class="btn-mini" data-log-manual-ckey="${item._cKey}">Log Status</button>
            <div class="row-gap">
              ${item.messagesSent ? `<span class="small muted">💬 ${item.messagesSent}</span>` : ""}
              <button type="button" class="btn-mini accent" data-msg-ckey="${item._cKey}">💬 Message</button>
            </div>
          </div>
        </div>`;
    }).join("");
  },

  // Mass Messaging Builder & Launchers
  getMassMessageRecipients() {
    const activeList = this.getActiveCallList();
    if (!activeList) return [];
    const roleFilter = document.getElementById("massMsgRoleFilter").value;
    const scopeFilter = document.getElementById("massMsgScopeFilter").value;

    const targetCards = activeList.items.filter(item => {
      if (scopeFilter === "CHECKED" && !this.checkedCallKeys.has(item._cKey)) return false;
      if (scopeFilter === "UNANSWERED" && item.status === "Completed") return false;
      return true;
    });

    const recipients = [];
    targetCards.forEach(item => {
      const isSchool = this.isSchoolRecord(item);
      if ((roleFilter === "PRINCIPAL" || roleFilter === "BOTH") && item.Principal_Phone) {
        recipients.push({
          cKey: item._cKey,
          school: item.School,
          role: isSchool ? "Principal" : "Phone 1",
          name: item.Principal_Name || "Sir/Madam",
          phone: item.Principal_Phone
        });
      }
      if ((roleFilter === "CLERK" || roleFilter === "BOTH") && item.Clerk_Phone) {
        recipients.push({
          cKey: item._cKey,
          school: item.School,
          role: isSchool ? "Clerk" : "Phone 2",
          name: item.Clerk_Name || "Sir/Madam",
          phone: item.Clerk_Phone
        });
      }
    });
    return recipients;
  },

  openMassMessageModal() {
    const activeList = this.getActiveCallList();
    if (!activeList || !activeList.items.length) {
      showToast("Add contacts to the Call List first.");
      return;
    }
    const savedDraft = localStorage.getItem("tapal_mass_msg_body") ||
      `Dear {Name}, this is from Directorate of General Education (VHSE Wing). Please contact us regarding ${activeList.name}.`;
    document.getElementById("massMsgBody").value = savedDraft;
    document.getElementById("massWaRunnerBox").classList.add("hidden");
    this.updateMassMessageSummary();
    document.getElementById("massMessageModal").classList.remove("hidden");
  },

  updateMassMessageSummary() {
    const list = this.getMassMessageRecipients();
    document.getElementById("massMsgTargetSummary").textContent = `${list.length} phone number(s) matched`;
  },

  launchMassSMS() {
    const recipients = this.getMassMessageRecipients();
    if (!recipients.length) {
      showToast("No phone numbers matched.");
      return;
    }
    const rawBody = document.getElementById("massMsgBody").value.trim();
    if (!rawBody) {
      showToast("Enter a message first.");
      return;
    }
    localStorage.setItem("tapal_mass_msg_body", rawBody);

    const nums = [...new Set(recipients.map(r => String(r.phone).replace(/\D/g, "")).filter(Boolean))];
    const commonBody = rawBody.replace(/\{Name\}/gi, "Sir/Madam");
    window.location.href = `sms:${nums.join(",")}?body=${encodeURIComponent(commonBody)}`;
  },

  startMassWhatsAppQueue() {
    const recipients = this.getMassMessageRecipients();
    if (!recipients.length) {
      showToast("No phone numbers matched.");
      return;
    }
    const rawBody = document.getElementById("massMsgBody").value.trim();
    if (!rawBody) {
      showToast("Enter a message first.");
      return;
    }
    localStorage.setItem("tapal_mass_msg_body", rawBody);

    this.massWaQueue = recipients;
    this.massWaIdx = 0;
    document.getElementById("massWaRunnerBox").classList.remove("hidden");
    this.renderCurrentMassWaStep();
  },

  renderCurrentMassWaStep() {
    if (this.massWaIdx >= this.massWaQueue.length) {
      document.getElementById("massWaRunnerBox").classList.add("hidden");
      showToast("Completed WhatsApp queue ✓");
      return;
    }
    const cur = this.massWaQueue[this.massWaIdx];
    document.getElementById("massWaStepLabel").textContent = `${this.massWaIdx + 1} of ${this.massWaQueue.length}`;
    document.getElementById("massWaRecipientDetail").innerHTML =
      `<strong>${cur.school}</strong> — ${cur.role}: ${cur.phone} (${cur.name})`;
  },

  sendCurrentMassWaStep() {
    const cur = this.massWaQueue[this.massWaIdx];
    if (!cur) return;
    const rawBody = document.getElementById("massMsgBody").value.trim();
    const personalized = rawBody.replace(/\{Name\}/gi, cur.name || "Sir/Madam");
    const digits = String(cur.phone).replace(/\D/g, "");
    const waNum = digits.length === 10 ? `91${digits}` : digits;

    const activeList = this.getActiveCallList();
    if (activeList) {
      const card = activeList.items.find(c => c._cKey === cur.cKey);
      if (card) {
        card.messagesSent = (card.messagesSent || 0) + 1;
        if (!card.attempts) card.attempts = [];
        card.attempts.push({
          dt: DateTimeHelper.nowLocalISO(),
          role: "WhatsApp",
          phone: cur.phone,
          outcome: "Mass WhatsApp Sent",
          notes: personalized.slice(0, 60) + (personalized.length > 60 ? "..." : "")
        });
        this.saveCallListsState();
        this.renderCallQueue();
      }
    }

    window.open(`https://wa.me/${waNum}?text=${encodeURIComponent(personalized)}`, "_blank");
    this.massWaIdx++;
    this.renderCurrentMassWaStep();
  },

  triggerCallAndLogModal(cKey, role, phoneNum, personName) {
    const activeList = this.getActiveCallList();
    if (!activeList) return;
    const item = activeList.items.find(c => c._cKey === cKey);
    if (!item) return;

    this.activeCallCtx = { cKey, role, phoneNum, personName };
    if (phoneNum) {
      window.location.href = `tel:${phoneNum}`;
    }

    document.getElementById("logCallTargetInfo").innerHTML = `
      <div>
        <strong>${item.School}</strong>
        <div class="small muted">${role}${personName && personName !== role ? ` (${personName})` : ""}${phoneNum ? ` • ${phoneNum}` : ""} • Next: Attempt #${(item.attempts || []).length + 1}</div>
      </div>
    `;
    document.querySelectorAll("#callOutcomeGroup .call-outcome-btn").forEach(b => {
      b.classList.toggle("selected", b.dataset.outcome === "Completed");
    });
    document.getElementById("callAttemptNotes").value = "";
    document.getElementById("logCallModal").classList.remove("hidden");
  },

  saveCallAttempt(openMessageAfter = false) {
    if (!this.activeCallCtx) return;
    const activeList = this.getActiveCallList();
    if (!activeList) return;
    const { cKey, role, phoneNum } = this.activeCallCtx;
    const item = activeList.items.find(c => c._cKey === cKey);
    if (!item) return;

    const selBtn = document.querySelector("#callOutcomeGroup .call-outcome-btn.selected");
    const outcome = selBtn ? selBtn.dataset.outcome : "Completed";
    const notes = document.getElementById("callAttemptNotes").value.trim();

    if (!item.attempts) item.attempts = [];
    item.attempts.push({
      dt: DateTimeHelper.nowLocalISO(),
      role: role || "Contact",
      phone: phoneNum || "",
      outcome,
      notes
    });
    item.status = outcome;

    this.saveCallListsState();
    this.renderCallQueue();
    document.getElementById("logCallModal").classList.add("hidden");
    showToast(`Attempt #${item.attempts.length} saved (${outcome})`);

    if (openMessageAfter) {
      this.openMessageModal(cKey);
    }
    this.activeCallCtx = null;
  },

  openMessageModal(cKey) {
    const activeList = this.getActiveCallList();
    if (!activeList) return;
    const item = activeList.items.find(c => c._cKey === cKey);
    if (!item) return;

    const isSchool = this.isSchoolRecord(item);
    const options = [];
    if (item.Principal_Phone) {
      options.push({
        role: isSchool ? "Principal" : "Phone 1",
        name: isSchool ? (item.Principal_Name || "Principal") : (item.School || "Sir/Madam"),
        phone: item.Principal_Phone
      });
    }
    if (item.Clerk_Phone) {
      options.push({
        role: isSchool ? "Clerk" : "Phone 2",
        name: isSchool ? (item.Clerk_Name || "Clerk") : (item.School || "Sir/Madam"),
        phone: item.Clerk_Phone
      });
    }

    const defaultOpt = options[0] || { role: "Contact", name: item.Principal_Name || "Sir/Madam", phone: "" };
    this.activeMsgCtx = { cKey, options };

    document.getElementById("msgRecipientBanner").textContent = item.School;
    const selectorWrap = document.getElementById("msgRecipientSelector");
    if (options.length) {
      selectorWrap.innerHTML = options.map((opt, idx) =>
        `<button type="button" class="pill-btn ${idx === 0 ? "selected" : ""}" data-msg-opt-idx="${idx}">${opt.role}: ${opt.phone}${isSchool && opt.name !== opt.role ? ` (${opt.name})` : ""}</button>`
      ).join("");
    } else {
      selectorWrap.innerHTML = `<span class="small muted">No saved phone numbers — enter number below:</span>`;
    }

    document.getElementById("msgTargetPhone").value = defaultOpt.phone;
    document.getElementById("msgVarName").value = defaultOpt.name;
    document.getElementById("msgVarAction").value = localStorage.getItem("tapal_msg_action") || "inform";
    document.getElementById("msgVarDept").value = localStorage.getItem("tapal_msg_dept") || "Directorate of General Education (VHSE Wing)";
    document.getElementById("msgVarMatter").value = localStorage.getItem("tapal_msg_matter") || "";
    document.getElementById("msgVarTimingPreset").value = localStorage.getItem("tapal_msg_preset") || "as soon as you see this message";
    document.getElementById("msgVarDateTime").value = localStorage.getItem("tapal_msg_dt") || "";

    const needsDt = ["at", "after", "between"].includes(document.getElementById("msgVarTimingPreset").value);
    document.getElementById("msgVarDateTime").classList.toggle("hidden", !needsDt);

    document.getElementById("msgConfirmSentBox").classList.add("hidden");
    document.getElementById("msgSendButtonsRow").classList.remove("hidden");
    this.pendingMsgChannel = null;

    this.buildMessagePreview();
    document.getElementById("callMessageModal").classList.remove("hidden");
  },

  buildMessagePreview() {
    const name = document.getElementById("msgVarName").value.trim() || "Sir/Madam";
    const action = document.getElementById("msgVarAction").value;
    const dept = document.getElementById("msgVarDept").value.trim() || "{department & section}";
    const matter = document.getElementById("msgVarMatter").value.trim() || "{matter}";
    const preset = document.getElementById("msgVarTimingPreset").value;
    const dtVal = document.getElementById("msgVarDateTime").value.trim();

    localStorage.setItem("tapal_msg_action", action);
    localStorage.setItem("tapal_msg_dept", dept);
    localStorage.setItem("tapal_msg_matter", document.getElementById("msgVarMatter").value.trim());
    localStorage.setItem("tapal_msg_preset", preset);
    localStorage.setItem("tapal_msg_dt", dtVal);

    const timingPhrase = preset === "as soon as you see this message"
      ? "as soon as you see this message"
      : `${preset} ${dtVal || "{date/time}"}`;

    document.getElementById("msgFinalPreview").value =
      `Dear ${name}, this is from ${dept}. We tried to call you to ${action} about ${matter}. Please call me back ${timingPhrase}.`;
  },

  launchFollowUpMessage(channel) {
    if (!this.activeMsgCtx) return;
    const phone = document.getElementById("msgTargetPhone").value.trim();
    const text = document.getElementById("msgFinalPreview").value.trim();
    if (!text) {
      showToast("Message cannot be empty.");
      return;
    }

    const digits = String(phone || "").replace(/\D/g, "");
    if (!digits) {
      showToast("Enter or select a valid phone number.");
      document.getElementById("msgTargetPhone").focus();
      return;
    }

    this.pendingMsgChannel = channel;
    document.getElementById("msgConfirmSentText").textContent = `Did you send the ${channel} message to ${phone}?`;
    document.getElementById("msgSendButtonsRow").classList.add("hidden");
    document.getElementById("msgConfirmSentBox").classList.remove("hidden");

    const encoded = encodeURIComponent(text);
    if (channel === "WhatsApp") {
      const waNum = digits.length === 10 ? `91${digits}` : digits;
      window.open(`https://wa.me/${waNum}?text=${encoded}`, "_blank");
    } else {
      window.location.href = `sms:${digits}?body=${encoded}`;
    }
  },

  confirmMessageSentLog() {
    if (!this.activeMsgCtx || !this.pendingMsgChannel) return;
    const activeList = this.getActiveCallList();
    if (!activeList) return;
    const { cKey } = this.activeMsgCtx;
    const item = activeList.items.find(c => c._cKey === cKey);
    const phone = document.getElementById("msgTargetPhone").value.trim();
    const text = document.getElementById("msgFinalPreview").value.trim();

    if (item) {
      item.messagesSent = (item.messagesSent || 0) + 1;
      if (!item.attempts) item.attempts = [];
      item.attempts.push({
        dt: DateTimeHelper.nowLocalISO(),
        role: this.pendingMsgChannel,
        phone,
        outcome: `${this.pendingMsgChannel} Sent`,
        notes: text.slice(0, 60) + (text.length > 60 ? "..." : "")
      });
      this.saveCallListsState();
      this.renderCallQueue();
      showToast(`${this.pendingMsgChannel} message logged ✓`);
    }

    this.pendingMsgChannel = null;
    document.getElementById("callMessageModal").classList.add("hidden");
  },

  openCallReportModal() {
    const activeList = this.getActiveCallList();
    const items = activeList ? activeList.items : [];
    const total = items.length;
    const called = items.filter(c => (c.attempts || []).length > 0).length;
    const uncalled = total - called;
    const completed = items.filter(c => c.status === "Completed").length;
    const incomplete = items.filter(c => c.status === "Incomplete").length;
    const noResp = items.filter(c => c.status === "No Response").length;
    const notConn = items.filter(c => c.status === "Not Connected").length;
    const other = items.filter(c => c.status === "Other").length;

    const breakdownLines = items.map((c, i) => {
      const cnt = (c.attempts || []).length;
      const last = cnt ? c.attempts[cnt - 1] : null;
      return `<div class="report-item-line"><strong>${i + 1}. ${c.School}</strong> — ${c.status} (${cnt} attempt${cnt === 1 ? "" : "s"})${last && last.notes ? ` • <em>${last.notes}</em>` : ""}</div>`;
    }).join("");

    document.getElementById("callExportMenuBox").classList.add("hidden");
    document.getElementById("callReportBody").innerHTML = `
      <div class="report-section">
        <div class="report-section-title">List: ${activeList ? activeList.name : "Call List"}</div>
        <div class="report-kv"><span class="report-kv-lbl">Total Contacts</span><span class="report-kv-val">${total}</span></div>
        <div class="report-kv"><span class="report-kv-lbl">Called / Uncalled</span><span class="report-kv-val">${called} / ${uncalled}</span></div>
        <div class="report-kv"><span class="report-kv-lbl">Completed</span><span class="report-kv-val">${completed}</span></div>
        <div class="report-kv"><span class="report-kv-lbl">Incomplete</span><span class="report-kv-val">${incomplete}</span></div>
        <div class="report-kv"><span class="report-kv-lbl">No Response</span><span class="report-kv-val">${noResp}</span></div>
        <div class="report-kv"><span class="report-kv-lbl">Not Connected</span><span class="report-kv-val">${notConn}</span></div>
        ${other ? `<div class="report-kv"><span class="report-kv-lbl">Other</span><span class="report-kv-val">${other}</span></div>` : ""}
      </div>
      <div class="report-section">
        <div class="report-section-title">Contact-Wise Status</div>
        ${breakdownLines || "<div class='small muted'>No contacts in list</div>"}
      </div>
    `;
    document.getElementById("callReportModal").classList.remove("hidden");
  },

  exportCallReportExcel() {
    const activeList = this.getActiveCallList();
    if (!activeList || !activeList.items.length) {
      showToast("No contacts in this list to export.");
      return;
    }
    if (typeof XLSX === "undefined") {
      showToast("Excel export library unavailable offline.");
      return;
    }

    const rows = activeList.items.map((c, idx) => {
      const attempts = c.attempts || [];
      const last = attempts.length ? attempts[attempts.length - 1] : null;
      return {
        "Sl No": idx + 1,
        "Code": String(c.Code || "").startsWith("CUSTOM-") ? "" : (c.Code || ""),
        "Name / School / Office": c.School || "",
        "District": c.District || "",
        "Phone 1 / Principal": c.Principal_Phone || "",
        "Phone 2 / Clerk": c.Clerk_Phone || "",
        "Current Status": c.status || "Pending",
        "Total Attempts": attempts.length,
        "Last Attempt Time": last ? DateTimeHelper.formatShort(last.dt) : "",
        "Last Attempt Notes": last ? (last.notes || "") : "",
        "Messages Sent": c.messagesSent || 0
      };
    });

    const ws = XLSX.utils.json_to_sheet(rows);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, "Call List Report");
    const safeName = activeList.name.replace(/[^a-zA-Z0-9_-]/g, "_");
    const stamp = this.getTimestampFileSlug();
    XLSX.writeFile(wb, `Call_Report_${safeName}_${stamp}.xlsx`);
    showToast("Excel report downloaded ✓");
  },

  exportCallReportPDF() {
    const activeList = this.getActiveCallList();
    if (!activeList || !activeList.items.length) {
      showToast("No contacts in this list to export.");
      return;
    }

    const reportHTML = document.getElementById("callReportBody").innerHTML;
    document.getElementById("callReportPrintableDoc").innerHTML = `
      <h2 style="margin:0 0 4px; color:#0f4c81;">VHSE Tapal Suite — Call List Report</h2>
      <div style="font-size:12px; color:#64748b; margin-bottom:14px;">Generated: ${this.formatLastUpdated(DateTimeHelper.nowLocalISO())}</div>
      ${reportHTML}
    `;

    const origTitle = document.title;
    const safeName = activeList.name.replace(/[^a-zA-Z0-9_-]/g, "_");
    document.title = `Call_Report_${safeName}_${this.getTimestampFileSlug()}`;

    document.getElementById("callReportModal").classList.add("hidden");
    document.getElementById("callReportPrintOverlay").classList.remove("hidden");

    const cleanup = () => {
      document.title = origTitle;
      document.getElementById("callReportPrintOverlay").classList.add("hidden");
      window.removeEventListener("afterprint", cleanup);
    };
    window.addEventListener("afterprint", cleanup);
    window.print();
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

  // =========================================================
  // MULTIPLE NAMED PRINT BATCHES & PER-LABEL POSTAGE TYPE
  // =========================================================
  createNewPrintBatch() {
    const name = prompt("Enter a name for the new Print Batch:", `Batch ${this.printBatches.length + 1}`);
    if (!name || !name.trim()) return;
    const newBatch = {
      id: "PB-" + Date.now(),
      name: name.trim(),
      createdAt: DateTimeHelper.nowLocalISO(),
      items: []
    };
    this.printBatches.unshift(newBatch);
    this.activePrintBatchId = newBatch.id;
    this.checkedQueueKeys.clear();
    this.savePrintBatchesState();
    this.renderDirectory();
    this.renderQueue();
    showToast(`Created "${newBatch.name}" ✓`);
  },

  renameCurrentPrintBatch() {
    const activeBatch = this.getActivePrintBatch();
    if (!activeBatch) return;
    const newName = prompt("Rename Print Batch:", activeBatch.name);
    if (!newName || !newName.trim()) return;
    activeBatch.name = newName.trim();
    this.savePrintBatchesState();
    this.renderQueue();
    showToast(`Renamed to "${activeBatch.name}" ✓`);
  },

  addToQueue(addrObj, customDesig = "", silent = false) {
    const activeBatch = this.getActivePrintBatch();
    if (!activeBatch) return;
    const qKey = "Q-" + Date.now() + "-" + Math.random().toString(36).slice(2, 6);
    const entry = {
      ...addrObj,
      _qKey: qKey,
      Recipient_Designation: customDesig || (this.getCategory(addrObj) === "Office" ? (addrObj.Designation || "") : ""),
      Postage_Type: addrObj.Postage_Type || ""
    };
    activeBatch.items.push(entry);
    this.checkedQueueKeys.add(qKey);
    this.savePrintBatchesState();
    if (!silent) {
      this.renderDirectory();
      this.renderQueue();
    }
  },

  removeOneFromPrintQueue(code) {
    const activeBatch = this.getActivePrintBatch();
    if (!activeBatch) return;
    for (let i = activeBatch.items.length - 1; i >= 0; i--) {
      if (String(activeBatch.items[i].Code) === String(code)) {
        const removed = activeBatch.items[i];
        activeBatch.items.splice(i, 1);
        this.checkedQueueKeys.delete(removed._qKey);
        this.savePrintBatchesState();
        this.renderDirectory();
        this.renderQueue();
        break;
      }
    }
  },

  renderQueue() {
    this.updateBadges();
    const batchSel = document.getElementById("printBatchSelector");
    if (batchSel) {
      batchSel.innerHTML = this.printBatches.map(b =>
        `<option value="${b.id}" ${b.id === this.activePrintBatchId ? "selected" : ""}>${b.name} (${b.items.length})</option>`
      ).join("");
    }

    const activeBatch = this.getActivePrintBatch();
    const items = activeBatch ? activeBatch.items : [];

    const desigs = AppStore.rankByFrequency(
      items.map(q => q.Recipient_Designation),
      CONFIG.DEFAULT_DESIGNATIONS
    ).slice(0, 6);

    document.getElementById("bulkDesigPills").innerHTML = desigs.map(d =>
      `<button type="button" class="smart-chip" data-pick-desig="${d}">${d}</button>`
    ).join("");

    const masterPrintChk = document.getElementById("chkSelectAllPrint");
    if (masterPrintChk) {
      masterPrintChk.checked = items.length > 0 && items.every(q => this.checkedQueueKeys.has(q._qKey));
    }

    const wrap = document.getElementById("dispatchQueueList");
    if (!items.length) {
      wrap.innerHTML = `<div class="card muted small"><strong>${activeBatch ? activeBatch.name : "Print batch"}</strong> is empty. Select contacts in Directory and tap <strong>🖨️ + Print</strong>, or tap <strong>+ New Address</strong> above.</div>`;
      return;
    }

    wrap.innerHTML = items.map((item, idx) => {
      const checked = this.checkedQueueKeys.has(item._qKey);
      const pType = item.Postage_Type || "";
      return `
        <div class="history-item ${checked ? "checked" : ""}">
          <div class="row-between">
            <label class="row-gap" style="margin:0; cursor:pointer; flex:1; min-width:0;">
              <input type="checkbox" data-qchk="${item._qKey}" ${checked ? "checked" : ""} style="width:18px; height:18px; flex-shrink:0;" />
              <div style="min-width:0;">
                <strong style="display:block; overflow:hidden; text-overflow:ellipsis; white-space:nowrap;">${idx + 1}. ${item.School}</strong>
                <div class="small muted">${item.District || ""} ${item.PIN ? "• PIN: " + item.PIN : ""}</div>
              </div>
            </label>
            <button type="button" class="btn-mini" data-rm-q="${item._qKey}" title="Remove from batch">×</button>
          </div>
          <div class="row-gap mt-8">
            <input type="text" class="q-desig-input" data-qdesig="${item._qKey}" value="${item.Recipient_Designation || ""}" placeholder="To: (Designation)" style="flex:1.4; min-width:0;" />
            <select data-qptype="${item._qKey}" style="flex:1; min-width:0; font-size:0.78rem; padding:7px 6px;">
              <option value="" ${pType === "" ? "selected" : ""}>Postage: None</option>
              <option value="SPEED POST" ${pType === "SPEED POST" ? "selected" : ""}>SPEED POST</option>
              <option value="REGISTERED PARCEL" ${pType === "REGISTERED PARCEL" ? "selected" : ""}>REGISTERED PARCEL</option>
              <option value="ORDINARY" ${pType === "ORDINARY" ? "selected" : ""}>ORDINARY</option>
              <option value="BOOK POST" ${pType === "BOOK POST" ? "selected" : ""}>BOOK POST</option>
            </select>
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

  openLargeReader(items, startIndex = 0) {
    if (!items.length) {
      showToast("No addresses to display.");
      return;
    }
    this.largeList = items;
    this.largeIdx = startIndex;
    this.renderLargeReaderCard();
    document.getElementById("largeReaderModal").classList.remove("hidden");
  },

  renderLargeReaderCard() {
    const item = this.largeList[this.largeIdx];
    document.getElementById("largeReaderIndex").textContent = `${this.largeIdx + 1} of ${this.largeList.length}`;
    const body = document.getElementById("largeReaderBody");
    body.style.fontSize = `${this.largeFontSize}px`;

    const desig = item.Recipient_Designation || (this.getCategory(item) === "Office" ? (item.Designation || "") : "");
    const lines = [
      desig ? `To: ${desig}` : "",
      ...this.formatAddressLines(item)
    ].filter(Boolean);

    body.innerHTML = lines.map((l, i) =>
      `<div style="${i === 0 ? "font-weight:800; color:#0f4c81;" : ""}">${l}</div>`
    ).join("");
  },

  // =========================================================
  // PER-FORMAT SHEET POSITION MEMORY & PER-PAGE A4 RENDERING
  // =========================================================
  getFormatCapacity(format) {
    const capMap = { "grid-2x4": 8, "grid-2x5": 10, "grid-3x7": 21 };
    return capMap[format] || 10;
  },

  getFormatSheetMemory() {
    try {
      const raw = JSON.parse(localStorage.getItem("tapal_sheet_memory_v2") || "null");
      if (raw && typeof raw === "object") {
        return {
          lastUsedFormat: raw.lastUsedFormat || "grid-2x5",
          formats: raw.formats || {}
        };
      }
    } catch (e) {}
    return { lastUsedFormat: "grid-2x5", formats: {} };
  },

  saveFormatSheetMemory(format, nextSlot) {
    const mem = this.getFormatSheetMemory();
    const maxCap = this.getFormatCapacity(format);
    const normalizedNext = nextSlot > maxCap ? 1 : Math.max(1, nextSlot);
    mem.lastUsedFormat = format;
    mem.formats[format] = {
      nextSlot: normalizedNext,
      updatedAt: DateTimeHelper.nowLocalISO()
    };
    localStorage.setItem("tapal_sheet_memory_v2", JSON.stringify(mem));
  },

  syncFormatSlotControls(format) {
    const maxCap = this.getFormatCapacity(format);
    const slotSel = document.getElementById("labelStartSlot");

    Array.from(slotSel.options).forEach(opt => {
      const val = parseInt(opt.value, 10);
      opt.hidden = val > maxCap;
      opt.disabled = val > maxCap;
    });

    const mem = this.getFormatSheetMemory();
    const fmtState = mem.formats[format];
    const savedNext = fmtState && fmtState.nextSlot >= 1 && fmtState.nextSlot <= maxCap ? fmtState.nextSlot : 1;
    slotSel.value = String(savedNext);

    const banner = document.getElementById("sheetResumeBanner");
    if (savedNext > 1) {
      banner.innerHTML = `Resumed this format at <strong>Label ${savedNext}</strong> (${savedNext - 1} used) — <button type="button" id="btnResetSheetSlot1" class="btn-mini" style="padding:2px 6px;">Reset to Label 1</button>`;
      banner.classList.remove("hidden");
    } else {
      banner.classList.add("hidden");
    }
  },

  openPrintPreview(items) {
    if (!items.length) {
      showToast("Add at least 1 contact to print.");
      return;
    }
    this.largeList = items;

    if (!this.savedDocTitle) this.savedDocTitle = document.title || "VHSE Tapal Suite";
    document.title = `Address_Labels_${this.getTimestampFileSlug()}`;

    const mem = this.getFormatSheetMemory();
    const gridSel = document.getElementById("labelGridSelect");
    gridSel.value = mem.lastUsedFormat || "grid-2x5";
    this.syncFormatSlotControls(gridSel.value);

    document.getElementById("printPreviewModal").classList.remove("hidden");
    this.renderPrintSheet();
  },

  closePrintPreview() {
    document.getElementById("printPreviewModal").classList.add("hidden");
    document.title = this.savedDocTitle || "VHSE Tapal Suite";
  },

  buildStickerLines(item, showCode, compactMode = false) {
    const isSchool = this.isSchoolRecord(item);
    const isCustomCode = String(item.Code || "").startsWith("CUSTOM-");
    const codeText = (showCode && isSchool && item.Code && !isCustomCode) ? ` (${item.Code})` : "";
    const schoolWithCode = `${item.School || ""}${codeText}`;
    const desig = item.Recipient_Designation || (this.getCategory(item) === "Office" ? (item.Designation || "") : "");

    const statePin = [item.State && item.State !== "Kerala" ? item.State : "", item.PIN ? `PIN: ${item.PIN}` : ""].filter(Boolean).join(" - ");
    const countryLine = aCountry => (aCountry && aCountry.toLowerCase() !== "india" ? aCountry : "");
    const cLine = countryLine(item.Country);

    if (!compactMode) {
      return [desig, schoolWithCode, item.Address_Line_1, item.Address_Line_2, item.District, statePin, cLine].filter(Boolean);
    }

    const streetCombined = [item.Address_Line_1, item.Address_Line_2].filter(Boolean).join(", ");
    const locCombined = [item.District, statePin, cLine].filter(Boolean).join(", ");
    return [desig, schoolWithCode, streetCombined, locCombined].filter(Boolean);
  },

  renderPrintSheet() {
    const container = document.getElementById("printableSheet");
    const gridClass = document.getElementById("labelGridSelect").value;
    const maxCap = this.getFormatCapacity(gridClass);
    const startSlot = Math.min(maxCap, Math.max(1, parseInt(document.getElementById("labelStartSlot").value || "1", 10)));
    const globalTagMode = document.getElementById("labelTagSelect").value;
    const showCode = document.getElementById("chkShowCodeOnLabel").checked;
    const cutMarksOn = document.getElementById("chkShowCutMarks").checked;

    const allSlots = [];
    for (let s = 1; s < startSlot; s++) {
      allSlots.push({ type: "empty" });
    }
    this.largeList.forEach((item, idx) => {
      allSlots.push({ type: "label", item, idx });
    });

    const pages = [];
    for (let p = 0; p < allSlots.length; p += maxCap) {
      const slice = allSlots.slice(p, p + maxCap);
      while (slice.length < maxCap) {
        slice.push({ type: "empty" });
      }
      pages.push(slice);
    }

    container.innerHTML = pages.map(pageSlots => {
      const cellsHTML = pageSlots.map(slot => {
        if (slot.type === "empty") {
          return `<div class="sticker-cell empty"></div>`;
        }
        const { item, idx } = slot;
        const lines = this.buildStickerLines(item, showCode, false);
        const effectiveTag = globalTagMode === "PER_LABEL" ? (item.Postage_Type || "") : globalTagMode;
        return `
          <div class="sticker-cell" data-sticker-idx="${idx}">
            ${effectiveTag ? `<div class="sticker-tag">${effectiveTag}</div>` : ""}
            <div class="sticker-to-word">To</div>
            <div class="sticker-indented-body">
              ${lines.map(l => `<div>${l}</div>`).join("")}
            </div>
          </div>
        `;
      }).join("");

      return `<div class="a4-sheet-page ${gridClass} ${cutMarksOn ? "cut-marks-on" : "cut-marks-off"}">${cellsHTML}</div>`;
    }).join("");

    let adjustedCount = 0;
    container.querySelectorAll(".sticker-cell[data-sticker-idx]").forEach(cell => {
      const idx = parseInt(cell.dataset.stickerIdx, 10);
      const item = this.largeList[idx];
      if (!item) return;

      if (cell.scrollHeight > cell.clientHeight + 1) {
        const compactedLines = this.buildStickerLines(item, showCode, true);
        const bodyEl = cell.querySelector(".sticker-indented-body");
        if (bodyEl) {
          bodyEl.innerHTML = compactedLines.map(l => `<div>${l}</div>`).join("");
          cell.classList.add("auto-compacted");
          adjustedCount++;
        }
      }

      if (cell.scrollHeight > cell.clientHeight + 1) {
        let currentPx = parseFloat(window.getComputedStyle(cell).fontSize) || 14;
        while (cell.scrollHeight > cell.clientHeight + 1 && currentPx > 8.5) {
          currentPx -= 0.75;
          cell.style.fontSize = `${currentPx}px`;
          cell.style.lineHeight = "1.22";
        }
        cell.classList.remove("auto-compacted");
        cell.classList.add("auto-shrunk");
      }
    });

    const pageNote = pages.length > 1 ? ` • ${pages.length} A4 pages` : "";
    const fitNote = adjustedCount ? ` • ${adjustedCount} long address auto-fitted` : "";
    document.getElementById("printSummaryLabel").textContent = `${this.largeList.length} label(s) • From Label ${startSlot}${pageNote}${fitNote}`;
  },

  triggerLabelPrintWithFilename() {
    const gridClass = document.getElementById("labelGridSelect").value;
    const maxCap = this.getFormatCapacity(gridClass);
    const startSlot = Math.min(maxCap, Math.max(1, parseInt(document.getElementById("labelStartSlot").value || "1", 10)));
    const totalUsed = (startSlot - 1) + this.largeList.length;
    const remainderOnLastSheet = totalUsed % maxCap;
    const nextSlot = remainderOnLastSheet === 0 ? 1 : (remainderOnLastSheet + 1);
    this.saveFormatSheetMemory(gridClass, nextSlot);

    document.title = `Address_Labels_${this.getTimestampFileSlug()}`;
    window.print();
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
      const newObj = {
        District_Sl: "",
        Code: (isOffice ? "CUSTOM-OFF-" : "CUSTOM-PER-") + Date.now().toString().slice(-5),
        Category: isOffice ? "Office" : "Personal",
        School: name,
        Designation: desig,
        Address_Line_1: document.getElementById("bAddrLine1").value.trim(),
        Address_Line_2: document.getElementById("bAddrLine2").value.trim(),
        District: document.getElementById("bAddrDistrict").value.trim(),
        State: document.getElementById("bAddrState").value.trim() || "Kerala",
        PIN: document.getElementById("bAddrPin").value.trim(),
        Country: document.getElementById("bAddrCountry").value.trim() || "India",
        Principal_Name: "",
        Principal_Phone: document.getElementById("bAddrPhone").value.trim(),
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
