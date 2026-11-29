const AddressModule = {
  selectedDistrict: "ALL",
  selectedCategory: "ALL",
  selectedDirCodes: new Set(),
  queue: [],
  checkedQueueKeys: new Set(),

  // Multiple Named Call Lists
  callLists: [],
  activeCallListId: null,
  checkedCallKeys: new Set(),

  activeCallCtx: null,
  activeMsgCtx: null,
  pendingMsgChannel: null,
  largeList: [],
  largeIdx: 0,
  largeFontSize: 24,
  editingAddrCode: null,
  pendingAddrUpdate: null,

  init() {
    try {
      const savedQ = JSON.parse(localStorage.getItem("tapal_addr_queue_v2") || "[]");
      this.queue = savedQ;
      savedQ.forEach(item => this.checkedQueueKeys.add(item._qKey));
    } catch (e) {}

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
      this.callLists = [{ id: fallbackId, name: "General Call List", createdAt: DateTimeHelper.nowLocalISO(), items: [] }];
      this.activeCallListId = fallbackId;
    }

    this.bindEvents();
    AppStore.onUpdate(() => {
      this.renderDistrictFilters();
      this.renderDirectory();
      this.renderQueue();
      this.renderCallQueue();
    });
  },

  getActiveCallList() {
    let found = this.callLists.find(l => l.id === this.activeCallListId);
    if (!found && this.callLists.length) {
      found = this.callLists[0];
      this.activeCallListId = found.id;
    }
    return found;
  },

  saveQueueState() {
    localStorage.setItem("tapal_addr_queue_v2", JSON.stringify(this.queue));
    this.updateBadges();
  },

  saveCallListsState() {
    localStorage.setItem("tapal_call_lists_v1", JSON.stringify(this.callLists));
    localStorage.setItem("tapal_active_call_list_id", this.activeCallListId || "");
    this.updateBadges();
  },

  updateBadges() {
    const activeList = this.getActiveCallList();
    const activeItems = activeList ? activeList.items : [];
    const pendingCallsCount = activeItems.filter(c => c.status !== "Completed").length;
    const totalPending = this.queue.length + pendingCallsCount;

    const navPill = document.getElementById("printCountBadge");
    if (navPill) {
      navPill.textContent = totalPending;
      navPill.classList.toggle("hidden", totalPending === 0);
    }

    const queueTabCount = document.getElementById("queueTabCount");
    if (queueTabCount) queueTabCount.textContent = this.queue.length;
    const callsTabCount = document.getElementById("callsTabCount");
    if (callsTabCount) callsTabCount.textContent = activeItems.length;

    const dirSelCalls = document.getElementById("dirSelectedCallsCount");
    if (dirSelCalls) dirSelCalls.textContent = this.selectedDirCodes.size;
    const dirSelPrint = document.getElementById("dirSelectedPrintCount");
    if (dirSelPrint) dirSelPrint.textContent = this.selectedDirCodes.size;

    const chkCount = document.getElementById("checkedQueueCount");
    if (chkCount) chkCount.textContent = this.checkedQueueKeys.size;
    const chkCount2 = document.getElementById("checkedQueueCount2");
    if (chkCount2) chkCount2.textContent = this.checkedQueueKeys.size;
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
    return String(a.Category || "").trim();
  },

  isSchoolRecord(a) {
    const cat = this.getCategory(a);
    if (cat === "Office" || cat === "Personal") return false;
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
      const isPersonal = cat === "Personal";
      const showCodeBadge = a.Code && !isPersonal && !codeStr.startsWith("CUSTOM-");
      const catBadge = cat ? `<span class="badge offline">${cat}</span>` : "";

      const queuedCount = this.queue.filter(q => String(q.Code) === codeStr).length;
      const inCalls = activeCallItems.some(c => String(c.Code) === codeStr);
      const addrSummary = [
        a.Address_Line_1, a.Address_Line_2, a.District,
        a.State && a.State !== "Kerala" ? a.State : "",
        a.PIN ? `PIN ${a.PIN}` : "",
        a.Country && a.Country.toLowerCase() !== "india" ? a.Country : ""
      ].filter(Boolean).join(", ");

      let contactLinesHTML = "";
      if (cat === "Office") {
        contactLinesHTML = a.Principal_Phone
          ? `<div class="contact-line-row"><span><strong>Office:</strong> ${a.Principal_Phone}</span><a href="tel:${a.Principal_Phone}" class="btn-call-pill">📞 Call</a></div>`
          : `<div class="contact-line-row"><span class="muted"><strong>Office:</strong> Not added</span><button type="button" class="btn-add-phone-pill" data-edit-addr="${a.Code}">+ Add</button></div>`;
      } else if (isPersonal) {
        contactLinesHTML = a.Principal_Phone
          ? `<div class="contact-line-row"><span><strong>Phone:</strong> ${a.Principal_Phone}</span><a href="tel:${a.Principal_Phone}" class="btn-call-pill">📞 Call</a></div>`
          : `<div class="contact-line-row"><span class="muted"><strong>Phone:</strong> Not added</span><button type="button" class="btn-add-phone-pill" data-edit-addr="${a.Code}">+ Add</button></div>`;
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
          <label class="row-gap" style="margin:0; cursor:pointer; width:100%;">
            <input type="checkbox" data-dirchk="${codeStr}" ${isChecked ? "checked" : ""} style="width:16px; height:16px; flex-shrink:0;" />
            ${showCodeBadge ? `<span class="badge primary">${a.Code}</span>` : ""}
            ${catBadge}
            <strong style="line-height:1.35;">${a.School}</strong>
          </label>

          ${a.Designation ? `<div class="small muted mt-6">Head / To: <strong>${a.Designation}</strong></div>` : ""}
          <div class="small muted mt-6">${addrSummary || "No street line entered"}</div>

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
  // MULTIPLE NAMED CALL LISTS
  // =========================================================
  createNewCallList() {
    const name = prompt("Enter a name for the new Call List:", `Call List ${this.callLists.length + 1}`);
    if (!name || !name.trim()) return;
    const newList = {
      id: "CL-" + Date.now(),
      name: name.trim(),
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
      const cat = this.getCategory(item);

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

      let phoneRowsHTML = "";
      if (cat === "Office") {
        phoneRowsHTML = item.Principal_Phone
          ? `<div class="contact-line-row"><span><strong>Office:</strong> ${item.Principal_Phone}</span><button type="button" class="btn-call-pill" data-dial-ckey="${item._cKey}" data-dial-role="Office" data-dial-num="${item.Principal_Phone}" data-dial-name="${item.School}">📞 Call</button></div>`
          : `<div class="contact-line-row"><span class="muted"><strong>Office:</strong> Not added</span><button type="button" class="btn-add-phone-pill" data-edit-addr="${item.Code}">+ Add</button></div>`;
      } else if (cat === "Personal") {
        phoneRowsHTML = item.Principal_Phone
          ? `<div class="contact-line-row"><span><strong>Phone:</strong> ${item.Principal_Phone}</span><button type="button" class="btn-call-pill" data-dial-ckey="${item._cKey}" data-dial-role="Phone" data-dial-num="${item.Principal_Phone}" data-dial-name="${item.School}">📞 Call</button></div>`
          : `<div class="contact-line-row"><span class="muted"><strong>Phone:</strong> Not added</span><button type="button" class="btn-add-phone-pill" data-edit-addr="${item.Code}">+ Add</button></div>`;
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
            </label>
            <div class="row-gap" style="flex-shrink:0;">
              ${statusBadge}
              <button type="button" class="btn-mini" data-rm-call="${item._cKey}" title="Remove from Call List">×</button>
            </div>
          </div>

          <div class="small muted mt-6">
            ${item.District || ""}${attempts.length ? ` • <strong>${attempts.length} Attempt(s)</strong>` : " • 0 Attempts"}${item.messagesSent ? ` • 💬 ${item.messagesSent} Msg` : ""}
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
            <button type="button" class="btn-mini accent" data-msg-ckey="${item._cKey}">💬 Message</button>
          </div>
        </div>`;
    }).join("");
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

    const cat = this.getCategory(item);
    const primaryRole = cat === "Office" ? "Office" : cat === "Personal" ? "Phone" : "Principal";
    const options = [];
    if (item.Principal_Phone) {
      options.push({
        role: primaryRole,
        name: item.Principal_Name || primaryRole,
        phone: item.Principal_Phone
      });
    }
    if (item.Clerk_Phone && cat !== "Office" && cat !== "Personal") {
      options.push({
        role: "Clerk",
        name: item.Clerk_Name || "Clerk",
        phone: item.Clerk_Phone
      });
    }

    const defaultOpt = options[0] || { role: "Contact", name: item.Principal_Name || "Sir/Madam", phone: "" };
    this.activeMsgCtx = { cKey, options };

    document.getElementById("msgRecipientBanner").textContent = item.School;
    const selectorWrap = document.getElementById("msgRecipientSelector");
    if (options.length) {
      selectorWrap.innerHTML = options.map((opt, idx) =>
        `<button type="button" class="pill-btn ${idx === 0 ? "selected" : ""}" data-msg-opt-idx="${idx}">${opt.role}: ${opt.phone}${opt.name !== opt.role ? ` (${opt.name})` : ""}</button>`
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
    const total = items.
