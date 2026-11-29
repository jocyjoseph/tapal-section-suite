const AddressModule = {
  selectedDistrict: "ALL",
  selectedCategory: "ALL",
  selectedDirCodes: new Set(),
  queue: [],
  checkedQueueKeys: new Set(),
  callLists: [],
  activeCallListId: null,
  checkedCallKeys: new Set(),
  activeCallCtx: null,
  activeMsgCtx: null,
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

    this.initCallLists();

    this.bindEvents();
    AppStore.onUpdate(() => {
      this.renderDistrictFilters();
      this.renderDirectory();
      this.renderQueue();
      this.renderCallQueue();
    });
  },

  initCallLists() {
    try {
      const savedLists = JSON.parse(localStorage.getItem("tapal_call_lists_v1") || "null");
      if (Array.isArray(savedLists) && savedLists.length) {
        this.callLists = savedLists;
        this.activeCallListId = localStorage.getItem("tapal_active_call_list_id") || savedLists[0].id;
      } else {
        // Migrate any v19 single callQueue if present
        const legacyQueue = JSON.parse(localStorage.getItem("tapal_call_queue_v1") || "[]");
        const defaultList = {
          id: "CL-" + Date.now(),
          name: "Call List 1",
          createdAt: DateTimeHelper.nowLocalISO(),
          items: Array.isArray(legacyQueue) ? legacyQueue : []
        };
        this.callLists = [defaultList];
        this.activeCallListId = defaultList.id;
      }
    } catch (e) {
      const fallback = { id: "CL-" + Date.now(), name: "Call List 1", createdAt: DateTimeHelper.nowLocalISO(), items: [] };
      this.callLists = [fallback];
      this.activeCallListId = fallback.id;
    }

    const active = this.getActiveCallList();
    if (active) {
      active.items.forEach(item => this.checkedCallKeys.add(item._cKey));
    }
    this.saveCallListsState();
  },

  getActiveCallList() {
    let found = this.callLists.find(l => l.id === this.activeCallListId);
    if (!found && this.callLists.length) {
      found = this.callLists[0];
      this.activeCallListId = found.id;
    }
    return found;
  },

  get callQueue() {
    const active = this.getActiveCallList();
    return active ? active.items : [];
  },

  set callQueue(arr) {
    const active = this.getActiveCallList();
    if (active) active.items = arr;
  },

  saveQueueState() {
    localStorage.setItem("tapal_addr_queue_v2", JSON.stringify(this.queue));
    this.updateBadges();
  },

  saveCallListsState() {
    localStorage.setItem("tapal_call_lists_v1", JSON.stringify(this.callLists));
    if (this.activeCallListId) {
      localStorage.setItem("tapal_active_call_list_id", this.activeCallListId);
    }
    this.updateBadges();
  },

  formatDDMMYYTime(isoStr) {
    if (!isoStr) return "Not recorded";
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

  updateBadges() {
    const totalPendingCalls = this.callLists.reduce(
      (sum, list) => sum + (list.items || []).filter(c => c.status !== "Completed").length,
      0
    );
    const totalPending = this.queue.length + totalPendingCalls;
    const navPill = document.getElementById("printCountBadge");
    if (navPill) {
      navPill.textContent = totalPending;
      navPill.classList.toggle("hidden", totalPending === 0);
    }
    const btnCount = document.getElementById("btnPrintCount");
    if (btnCount) btnCount.textContent = this.queue.length;
    const chkCount = document.getElementById("checkedQueueCount");
    if (chkCount) chkCount.textContent = this.checkedQueueKeys.size;
    const chkCountBar = document.getElementById("checkedQueueCountBar");
    if (chkCountBar) chkCountBar.textContent = this.checkedQueueKeys.size;
    const dirSelCount = document.getElementById("dirSelectedCount");
    if (dirSelCount) dirSelCount.textContent = this.selectedDirCodes.size;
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

  inferCategory(a) {
    if (a.Category) return a.Category;
    const name = String(a.School || "").trim().toUpperCase();
    if (name.startsWith("GVHSS") || name.startsWith("G.V.H.S.S") || name.startsWith("GOVT") || name.includes("GOVERNMENT")) {
      return "Government";
    }
    if (name.includes("VHSS") || name.includes("V.H.S.S") || name.includes("SCHOOL") || name.includes("HSS")) {
      return "Aided";
    }
    return "Office";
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
      if (this.selectedCategory !== "ALL" && this.inferCategory(a) !== this.selectedCategory) {
        return false;
      }
      if (!rawQuery) return true;

      const haystack = [
        a.Code, a.School, a.Address_Line_1, a.Address_Line_2,
        a.District, a.PIN, a.Principal_Name, a.Principal_Phone,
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

    sel.innerHTML = `<option value="ALL">District: All</option>` +
      districts.map(d => `<option value="${d}">${d}</option>`).join("");

    if (this.selectedDistrict !== "ALL" && districts.includes(this.selectedDistrict)) {
      sel.value = this.selectedDistrict;
    } else {
      this.selectedDistrict = "ALL";
      sel.value = "ALL";
    }
  },

  formatAddressLines(a) {
    return [a.School, a.Address_Line_1, a.Address_Line_2, a.District, a.PIN ? `PIN: ${a.PIN}` : ""].filter(Boolean);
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

    const wrap = document.getElementById("addressDirectoryList");
    if (!shown.length) {
      wrap.innerHTML = `<div class="card muted small">No matching contact found. Try another filter or add a new contact.</div>`;
      return;
    }

    wrap.innerHTML = shown.map(a => {
      const codeStr = String(a.Code);
      const isChecked = this.selectedDirCodes.has(codeStr);
      const cat = this.inferCategory(a);
      const catBadge = cat === "Government"
        ? `<span class="badge online">Govt</span>`
        : cat === "Aided"
          ? `<span class="badge" style="background:#fef3c7; color:#92400e;">Aided</span>`
          : "";

      const queuedCount = this.queue.filter(q => String(q.Code) === codeStr).length;
      const inCalls = this.callQueue.some(c => String(c.Code) === codeStr);
      const addrSummary = [a.Address_Line_1, a.Address_Line_2, a.District, a.PIN ? `PIN ${a.PIN}` : ""].filter(Boolean).join(", ");

      const prinRow = a.Principal_Phone
        ? `<div class="contact-line-row">
             <span><strong>Principal:</strong> ${a.Principal_Phone}${a.Principal_Name ? ` (${a.Principal_Name})` : ""}</span>
             <a href="tel:${a.Principal_Phone}" class="btn-call-pill">📞 Call</a>
           </div>`
        : `<div class="contact-line-row">
             <span class="muted"><strong>Principal:</strong> —</span>
             <button type="button" class="link-add-phone" data-edit-addr="${a.Code}">+ Add</button>
           </div>`;

      const clerkRow = a.Clerk_Phone
        ? `<div class="contact-line-row">
             <span><strong>Clerk:</strong> ${a.Clerk_Phone}${a.Clerk_Name ? ` (${a.Clerk_Name})` : ""}</span>
             <a href="tel:${a.Clerk_Phone}" class="btn-call-pill">📞 Call</a>
           </div>`
        : `<div class="contact-line-row">
             <span class="muted"><strong>Clerk:</strong> —</span>
             <button type="button" class="link-add-phone" data-edit-addr="${a.Code}">+ Add</button>
           </div>`;

      return `
        <div class="history-item ${isChecked ? "checked" : ""}">
          <div class="row-between">
            <label class="row-gap" style="margin:0; cursor:pointer; flex:1; min-width:0;">
              <input type="checkbox" data-dirchk="${codeStr}" ${isChecked ? "checked" : ""} style="width:16px; height:16px; flex-shrink:0;" />
              ${a.Code ? `<span class="badge primary">${a.Code}</span>` : ""}
              ${catBadge}
              <strong style="word-break:break-word;">${a.School}</strong>
            </label>
          </div>

          <div class="small muted mt-6">${addrSummary || "No street line entered"}</div>

          <div class="contact-strip">
            ${prinRow}
            ${clerkRow}
          </div>

          <div class="card-actions-4">
            <button type="button" class="btn-mini" data-edit-addr="${a.Code}">✎ Details</button>
            <button type="button" class="btn-mini" data-large-single="${a.Code}">👁️ Enlarge</button>
            <button type="button" class="btn-mini ${inCalls ? "active-filter" : ""}" data-callq-addr="${a.Code}">
              ${inCalls ? "✓ Listed" : "+ Call List"}
            </button>
            <button type="button" class="btn-mini ${queuedCount ? "active-filter" : "accent"}" data-queue-addr="${a.Code}">
              ${queuedCount ? `✓ Print (${queuedCount})` : "+ Print"}
            </button>
          </div>
        </div>`;
    }).join("");
  },

  // =========================================================
  // MULTI-LIST CALL QUEUE, OUTCOME LOGGING & PERSONALIZED MESSAGES
  // =========================================================
  renderCallListSelector() {
    const sel = document.getElementById("callListSelect");
    if (!sel) return;
    sel.innerHTML = this.callLists.map(l => {
      const done = (l.items || []).filter(i => i.status === "Completed").length;
      const tot = (l.items || []).length;
      return `<option value="${l.id}">${l.name} (${done}/${tot})</option>`;
    }).join("");
    if (this.activeCallListId) sel.value = this.activeCallListId;
  },

  createNewCallList() {
    const defaultName = `Call List ${this.callLists.length + 1}`;
    const name = prompt("Enter name for the new Call List:", defaultName);
    if (name === null) return;
    const cleanName = name.trim() || defaultName;
    const newList = {
      id: "CL-" + Date.now(),
      name: cleanName,
      createdAt: DateTimeHelper.nowLocalISO(),
      items: []
    };
    this.callLists.unshift(newList);
    this.activeCallListId = newList.id;
    this.checkedCallKeys.clear();
    this.saveCallListsState();
    this.renderDirectory();
    this.renderCallQueue();
    showToast(`Created "${cleanName}"`);
  },

  renameActiveCallList() {
    const active = this.getActiveCallList();
    if (!active) return;
    const name = prompt("Rename Call List:", active.name);
    if (name === null) return;
    const clean = name.trim();
    if (!clean) return;
    active.name = clean;
    this.saveCallListsState();
    this.renderCallQueue();
    showToast(`Renamed to "${clean}"`);
  },

  deleteActiveCallList() {
    const active = this.getActiveCallList();
    if (!active) return;
    if (this.callLists.length <= 1) {
      if (!confirm(`Clear all contacts in "${active.name}"?`)) return;
      active.items = [];
      this.checkedCallKeys.clear();
      this.saveCallListsState();
      this.renderDirectory();
      this.renderCallQueue();
      showToast(`Cleared "${active.name}"`);
      return;
    }
    if (!confirm(`Delete "${active.name}"?`)) return;
    this.callLists = this.callLists.filter(l => l.id !== active.id);
    this.activeCallListId = this.callLists[0].id;
    this.checkedCallKeys = new Set(this.callQueue.map(c => c._cKey));
    this.saveCallListsState();
    this.renderDirectory();
    this.renderCallQueue();
    showToast(`Deleted "${active.name}"`);
  },

  addToCallQueue(addrObj, silent = false) {
    const active = this.getActiveCallList();
    if (!active) return false;
    const existing = active.items.find(c => String(c.Code) === String(addrObj.Code));
    if (existing) {
      if (!silent) showToast(`${addrObj.School} is already in ${active.name}`);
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
    active.items.unshift(entry);
    this.checkedCallKeys.add(cKey);
    this.saveCallListsState();
    if (!silent) {
      this.renderDirectory();
      this.renderCallQueue();
      showToast(`Added to ${active.name}`);
    }
    return true;
  },

  renderCallQueue() {
    this.renderCallListSelector();
    this.updateBadges();
    const list = this.callQueue;
    const total = list.length;
    const called = list.filter(c => (c.attempts || []).length > 0).length;
    const completed = list.filter(c => c.status === "Completed").length;
    const incomplete = list.filter(c => c.status === "Incomplete").length;
    const noResp = list.filter(c => c.status === "No Response").length;
    const notConn = list.filter(c => c.status === "Not Connected").length;

    const statsBar = document.getElementById("callCampaignStatsBar");
    if (statsBar) {
      statsBar.innerHTML = `
        <span class="badge primary">Total: ${total}</span>
        <span class="badge offline">Called: ${called}</span>
        <span class="badge online">Completed: ${completed}</span>
        ${incomplete ? `<span class="badge" style="background:#fef3c7; color:#92400e;">Incomplete: ${incomplete}</span>` : ""}
        ${noResp ? `<span class="badge" style="background:#fef9c3; color:#854d0e;">No Resp: ${noResp}</span>` : ""}
        ${notConn ? `<span class="badge cancelled">Not Conn: ${notConn}</span>` : ""}
      `;
    }

    const masterChk = document.getElementById("chkSelectAllCalls");
    if (masterChk) {
      masterChk.checked = total > 0 && list.every(c => this.checkedCallKeys.has(c._cKey));
    }

    const wrap = document.getElementById("callQueueList");
    if (!wrap) return;
    if (!total) {
      wrap.innerHTML = `<div class="card muted small">This Call List is empty. Select contacts in Directory and tap <strong>+ Call List</strong>.</div>`;
      return;
    }

    const sorted = [...list].sort((a, b) => {
      const aDone = a.status === "Completed" ? 1 : 0;
      const bDone = b.status === "Completed" ? 1 : 0;
      return aDone - bDone;
    });

    wrap.innerHTML = sorted.map(item => {
      const checked = this.checkedCallKeys.has(item._cKey);
      const attempts = item.attempts || [];
      const lastAttempt = attempts[attempts.length - 1];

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

      const prinBtn = item.Principal_Phone
        ? `<button type="button" class="btn-call-pill" data-dial-ckey="${item._cKey}" data-dial-role="Principal" data-dial-num="${item.Principal_Phone}" data-dial-name="${item.Principal_Name || "Principal"}">📞 Principal (${item.Principal_Phone})</button>`
        : "";
      const clerkBtn = item.Clerk_Phone
        ? `<button type="button" class="btn-call-pill" data-dial-ckey="${item._cKey}" data-dial-role="Clerk" data-dial-num="${item.Clerk_Phone}" data-dial-name="${item.Clerk_Name || "Clerk"}">📞 Clerk (${item.Clerk_Phone})</button>`
        : "";
      const noPhoneNote = (!item.Principal_Phone && !item.Clerk_Phone)
        ? `<span class="small muted">No phone number saved — <button type="button" class="link-add-phone" data-edit-addr="${item.Code}">+ Add</button></span>`
        : "";

      return `
        <div class="history-item call-card ${cardStatusClass} ${checked ? "checked" : ""}">
          <div class="row-between">
            <label class="row-gap" style="margin:0; cursor:pointer; flex:1; min-width:0;">
              <input type="checkbox" data-cchk="${item._cKey}" ${checked ? "checked" : ""} style="width:16px; height:16px; flex-shrink:0;" />
              <strong style="word-break:break-word;">${item.School}</strong>
            </label>
            <div class="row-gap" style="flex-shrink:0;">
              ${statusBadge}
              <button type="button" class="btn-mini" data-rm-call="${item._cKey}" title="Remove">×</button>
            </div>
          </div>

          <div class="small muted mt-6">
            ${item.District || ""}${attempts.length ? ` • <strong>${attempts.length} Attempt(s)</strong>` : " • 0 Attempts"}${item.messagesSent ? ` • 💬 ${item.messagesSent} Msg` : ""}
          </div>

          ${lastAttempt ? `
            <div class="small mt-6" style="color:#1e293b;">
              Last (#${attempts.length} ${lastAttempt.role}): <strong>${lastAttempt.outcome}</strong> (${DateTimeHelper.formatShort(lastAttempt.dt)})${lastAttempt.notes ? ` — <em>${lastAttempt.notes}</em>` : ""}
            </div>` : ""}

          <div class="row-between mt-8" style="flex-wrap:wrap; gap:6px;">
            <div class="row-gap" style="flex-wrap:wrap;">
              ${prinBtn}
              ${clerkBtn}
              ${noPhoneNote}
            </div>
            <div class="row-gap">
              <button type="button" class="btn-mini" data-log-manual-ckey="${item._cKey}">Log Status</button>
              <button type="button" class="btn-mini accent" data-msg-ckey="${item._cKey}">💬 Message</button>
            </div>
          </div>
        </div>`;
    }).join("");
  },

  triggerCallAndLogModal(cKey, role, phoneNum, personName) {
    const item = this.callQueue.find(c => c._cKey === cKey);
    if (!item) return;

    this.activeCallCtx = { cKey, role, phoneNum, personName };
    if (phoneNum) {
      window.location.href = `tel:${phoneNum}`;
    }

    document.getElementById("logCallTargetInfo").innerHTML = `
      <div>
        <strong>${item.School}</strong>
        <div class="small muted">${role}${personName && personName !== role ? ` (${personName})` : ""}${phoneNum ? ` • ${phoneNum}` : ""} • Attempt #${(item.attempts || []).length + 1}</div>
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
    const { cKey, role, phoneNum } = this.activeCallCtx;
    const item = this.callQueue.find(c => c._cKey === cKey);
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
    showToast(`Attempt #${item.attempts.length} logged (${outcome})`);

    if (openMessageAfter) {
      this.openMessageModal(cKey);
    }
    this.activeCallCtx = null;
  },

  openMessageModal(cKey) {
    const item = this.callQueue.find(c => c._cKey === cKey);
    if (!item) return;

    const defaultName = item.Principal_Name || (item.Principal_Phone ? "Sir/Madam" : (item.Clerk_Name || "Sir/Madam"));
    const defaultPhone = item.Principal_Phone || item.Clerk_Phone || "";

    this.activeMsgCtx = { cKey, phone: defaultPhone };
    document.getElementById("msgRecipientBanner").textContent = `${item.School}${defaultPhone ? ` • ${defaultPhone}` : " (No phone number)"}`;
    document.getElementById("msgVarName").value = defaultName;
    document.getElementById("msgVarAction").value = localStorage.getItem("tapal_msg_action") || "inform";
    document.getElementById("msgVarDept").value = localStorage.getItem("tapal_msg_dept") || "Directorate of General Education (VHSE Wing)";
    document.getElementById("msgVarMatter").value = localStorage.getItem("tapal_msg_matter") || "";
    document.getElementById("msgVarTimingPreset").value = localStorage.getItem("tapal_msg_preset") || "as soon as you see this message";
    document.getElementById("msgVarDateTime").value = localStorage.getItem("tapal_msg_dt") || "";

    const needsDt = ["at", "after", "between"].includes(document.getElementById("msgVarTimingPreset").value);
    document.getElementById("msgVarDateTime").classList.toggle("hidden", !needsDt);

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

  sendFollowUpMessage(channel) {
    if (!this.activeMsgCtx) return;
    const { cKey, phone } = this.activeMsgCtx;
    const item = this.callQueue.find(c => c._cKey === cKey);
    const text = document.getElementById("msgFinalPreview").value.trim();
    if (!text) {
      showToast("Message cannot be empty.");
      return;
    }

    const digits = String(phone || "").replace(/\D/g, "");
    if (!digits) {
      showToast("No phone number saved for this contact.");
      return;
    }

    if (item) {
      item.messagesSent = (item.messagesSent || 0) + 1;
      if (!item.attempts) item.attempts = [];
      item.attempts.push({
        dt: DateTimeHelper.nowLocalISO(),
        role: channel,
        phone,
        outcome: `Message Sent (${channel})`,
        notes: text.slice(0, 60) + (text.length > 60 ? "..." : "")
      });
      this.saveCallListsState();
      this.renderCallQueue();
    }

    document.getElementById("callMessageModal").classList.add("hidden");
    const encoded = encodeURIComponent(text);
    if (channel === "WhatsApp") {
      const waNum = digits.length === 10 ? `91${digits}` : digits;
      window.open(`https://wa.me/${waNum}?text=${encoded}`, "_blank");
    } else {
      window.location.href = `sms:${digits}?body=${encoded}`;
    }
  },

  openCallReportModal() {
    const active = this.getActiveCallList();
    const list = this.callQueue;
    const total = list.length;
    const called = list.filter(c => (c.attempts || []).length > 0).length;
    const uncalled = total - called;
    const completed = list.filter(c => c.status === "Completed").length;
    const incomplete = list.filter(c => c.status === "Incomplete").length;
    const noResp = list.filter(c => c.status === "No Response").length;
    const notConn = list.filter(c => c.status === "Not Connected").length;
    const other = list.filter(c => c.status === "Other").length;

    document.getElementById("callReportTitle").textContent = `${active ? active.name : "Call List"} Report`;
    document.getElementById("callExportDropdown").classList.add("hidden");

    const breakdownLines = list.map((c, i) => {
      const cnt = (c.attempts || []).length;
      const last = cnt ? c.attempts[cnt - 1] : null;
      return `<div class="report-item-line"><strong>${i + 1}. ${c.School}</strong> — ${c.status} (${cnt} attempt${cnt === 1 ? "" : "s"})${last && last.notes ? ` • <em>${last.notes}</em>` : ""}</div>`;
    }).join("");

    document.getElementById("callReportBody").innerHTML = `
      <div class="report-section">
        <div class="report-section-title">Overview</div>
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
    const active = this.getActiveCallList();
    const list = this.callQueue;
    if (!list.length) {
      showToast("No contacts in Call List to export.");
      return;
    }

    const rows = list.map((c, idx) => {
      const attempts = c.attempts || [];
      const last = attempts.length ? attempts[attempts.length - 1] : {};
      return {
        "Sl. No.": idx + 1,
        "Code": c.Code || "",
        "Institution / Office": c.School || "",
        "District": c.District || "",
        "Principal Phone": c.Principal_Phone || "",
        "Clerk Phone": c.Clerk_Phone || "",
        "Status": c.status || "Pending",
        "Total Attempts": attempts.length,
        "Last Attempt Time": last.dt ? DateTimeHelper.formatShort(last.dt) : "",
        "Comments / Remarks": last.notes || ""
      };
    });

    if (typeof XLSX !== "undefined") {
      const wb = XLSX.utils.book_new();
      const ws = XLSX.utils.json_to_sheet(rows);
      XLSX.utils.book_append_sheet(wb, ws, "Call Report");
      const safeName = (active ? active.name : "Call_List").replace(/[^a-zA-Z0-9_-]/g, "_");
      XLSX.writeFile(wb, `${safeName}_Report_${DateTimeHelper.nowLocalISO().replace(":", "-")}.xlsx`);
      showToast("Excel report downloaded ✓");
    } else {
      showToast("Excel library unavailable offline.");
    }
    document.getElementById("callExportDropdown").classList.add("hidden");
  },

  exportCallReportPDF() {
    const active = this.getActiveCallList();
    const list = this.callQueue;
    if (!list.length) {
      showToast("No contacts in Call List to export.");
      return;
    }
    document.getElementById("callExportDropdown").classList.add("hidden");

    const reportHTML = document.getElementById("callReportBody").innerHTML;
    const win = window.open("", "_blank");
    if (!win) {
      showToast("Allow popups to export PDF.");
      return;
    }
    const titleStr = `${active ? active.name : "Call List"} Report`;
    win.document.write(`
      <!DOCTYPE html>
      <html>
      <head>
        <title>${titleStr}</title>
        <style>
          body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; padding: 24px; color: #0f172a; }
          h2 { margin: 0 0 4px 0; color: #0f4c81; }
          .sub { font-size: 12px; color: #64748b; margin-bottom: 16px; }
          .report-section { border: 1px solid #cbd5e1; border-radius: 8px; padding: 12px; margin-bottom: 14px; }
          .report-section-title { font-weight: 700; font-size: 12px; text-transform: uppercase; color: #0f4c81; margin-bottom: 8px; border-bottom: 1px solid #e2e8f0; padding-bottom: 4px; }
          .report-kv { display: flex; justify-content: space-between; padding: 3px 0; font-size: 13px; }
          .report-item-line { padding: 5px 0; border-bottom: 1px dashed #e2e8f0; font-size: 13px; }
          .report-item-line:last-child { border-bottom: none; }
        </style>
      </head>
      <body>
        <h2>${titleStr}</h2>
        <div class="sub">Generated on ${DateTimeHelper.formatShort(DateTimeHelper.nowLocalISO())}</div>
        ${reportHTML}
        <script>window.onload = function() { window.print(); };<\/script>
      </body>
      </html>
    `);
    win.document.close();
  },

  // =========================================================
  // PRINT QUEUE & RECIPIENT DESIGNATION ASSIGNMENT
  // =========================================================
  addToQueue(addrObj, customDesig = "") {
    const qKey = "Q-" + Date.now() + "-" + Math.random().toString(36).slice(2, 6);
    const entry = {
      ...addrObj,
      _qKey: qKey,
      Recipient_Designation: customDesig || ""
    };
    this.queue.push(entry);
    this.checkedQueueKeys.add(qKey);
    this.saveQueueState();
    this.renderDirectory();
    this.renderQueue();
  },

  renderQueue() {
    this.updateBadges();
    const desigs = AppStore.rankByFrequency(
      this.queue.map(q => q.Recipient_Designation),
      CONFIG.DEFAULT_DESIGNATIONS
    ).slice(0, 6);

    document.getElementById("bulkDesigPills").innerHTML = desigs.map(d =>
      `<button type="button" class="smart-chip" data-pick-desig="${d}">${d}</button>`
    ).join("");

    const masterPrintChk = document.getElementById("chkSelectAllPrint");
    if (masterPrintChk) {
      masterPrintChk.checked = this.queue.length > 0 && this.queue.every(q => this.checkedQueueKeys.has(q._qKey));
    }

    const wrap = document.getElementById("dispatchQueueList");
    if (!this.queue.length) {
      wrap.innerHTML = `<div class="card muted small">Print list is empty. Add contacts from Directory or Add Contact.</div>`;
      return;
    }

    wrap.innerHTML = this.queue.map((item, idx) => {
      const checked = this.checkedQueueKeys.has(item._qKey);
      return `
        <div class="history-item ${checked ? "checked" : ""}">
          <div class="row-between">
            <label class="row-gap" style="margin:0; cursor:pointer; flex:1;">
              <input type="checkbox" data-qchk="${item._qKey}" ${checked ? "checked" : ""} style="width:18px; height:18px;" />
              <div>
                <strong>${idx + 1}. ${item.School}</strong>
                <div class="small muted">${item.District || ""} ${item.PIN ? "• PIN: " + item.PIN : ""}</div>
              </div>
            </label>
            <button type="button" class="btn-mini" data-rm-q="${item._qKey}" title="Remove from print">×</button>
          </div>
          <div class="row-gap mt-8">
            <span class="small muted" style="min-width:34px;">To:</span>
            <input type="text" class="q-desig-input" data-qdesig="${item._qKey}" value="${item.Recipient_Designation || ""}" placeholder="No designation (prints School/Office name first)" />
          </div>
        </div>`;
    }).join("");
  },

  openEditAddressModal(code) {
    const addr = AppStore.addresses.find(a => String(a.Code) === String(code));
    if (!addr) return;
    this.editingAddrCode = code;

    document.getElementById("edLastUpdatedLabel").textContent =
      `Last updated: ${this.formatDDMMYYTime(addr.Updated_DateTime)}`;

    document.getElementById("edCode").value = addr.Code || "";
    document.getElementById("edCategory").value = this.inferCategory(addr);
    document.getElementById("edSchool").value = addr.School || "";
    document.getElementById("edLine1").value = addr.Address_Line_1 || "";
    document.getElementById("edLine2").value = addr.Address_Line_2 || "";
    document.getElementById("edDistrict").value = addr.District || "";
    document.getElementById("edPin").value = addr.PIN || "";
    document.getElementById("edPrinName").value = addr.Principal_Name || "";
    document.getElementById("edPrinPhone").value = addr.Principal_Phone || "";
    document.getElementById("edClerkName").value = addr.Clerk_Name || "";
    document.getElementById("edClerkPhone").value = addr.Clerk_Phone || "";

    this.setEditFieldsDisabled(true);
    document.getElementById("addrLockBanner").classList.remove("hidden");
    document.getElementById("editAddrFooterBtns").classList.add("hidden");
    document.getElementById("addrDiffConfirmBox").classList.add("hidden");
    document.getElementById("editAddressModal").classList.remove("hidden");
  },

  setEditFieldsDisabled(disabled) {
    ["edCategory", "edSchool", "edLine1", "edLine2", "edDistrict", "edPin", "edPrinName", "edPrinPhone", "edClerkName", "edClerkPhone"].forEach(id => {
      document.getElementById(id).disabled = disabled;
    });
  },

  reviewAddressChanges() {
    const orig = AppStore.addresses.find(a => String(a.Code) === String(this.editingAddrCode));
    if (!orig) return;

    const updated = {
      ...orig,
      Category: document.getElementById("edCategory").value,
      School: document.getElementById("edSchool").value.trim(),
      Address_Line_1: document.getElementById("edLine1").value.trim(),
      Address_Line_2: document.getElementById("edLine2").value.trim(),
      District: document.getElementById("edDistrict").value.trim(),
      PIN: document.getElementById("edPin").value.trim(),
      Principal_Name: document.getElementById("edPrinName").value.trim(),
      Principal_Phone: document.getElementById("edPrinPhone").value.trim(),
      Clerk_Name: document.getElementById("edClerkName").value.trim(),
      Clerk_Phone: document.getElementById("edClerkPhone").value.trim(),
      Updated_DateTime: DateTimeHelper.nowLocalISO()
    };

    const fieldLabels = {
      Category: "Category",
      School: "Name",
      Address_Line_1: "Address Line 1",
      Address_Line_2: "Address Line 2",
      District: "District",
      PIN: "PIN",
      Principal_Name: "Principal Name",
      Principal_Phone: "Principal Phone",
      Clerk_Name: "Clerk Name",
      Clerk_Phone: "Clerk Phone"
    };

    const diffs = [];
    Object.keys(fieldLabels).forEach(k => {
      const oldVal = k === "Category" ? this.inferCategory(orig) : String(orig[k] || "");
      if (oldVal !== String(updated[k] || "")) {
        diffs.push(`<div><strong>${fieldLabels[k]}:</strong> "${oldVal || "empty"}" → <strong>"${updated[k] || "empty"}"</strong></div>`);
      }
    });

    if (!diffs.length) {
      showToast("No changes were made.");
      return;
    }

    this.pendingAddrUpdate = updated;
    document.getElementById("addrDiffSummary").innerHTML = diffs.join("");
    document.getElementById("editAddrFooterBtns").classList.add("hidden");
    document.getElementById("addrDiffConfirmBox").classList.remove("hidden");
  },

  async confirmSaveAddressUpdate() {
    if (!this.pendingAddrUpdate) return;
    const idx = AppStore.addresses.findIndex(a => String(a.Code) === String(this.pendingAddrUpdate.Code));
    if (idx !== -1) AppStore.addresses[idx] = { ...this.pendingAddrUpdate };

    this.queue = this.queue.map(q =>
      String(q.Code) === String(this.pendingAddrUpdate.Code)
        ? { ...this.pendingAddrUpdate, _qKey: q._qKey, Recipient_Designation: q.Recipient_Designation }
        : q
    );
    this.saveQueueState();

    this.callLists.forEach(list => {
      list.items = (list.items || []).map(c =>
        String(c.Code) === String(this.pendingAddrUpdate.Code)
          ? { ...c, ...this.pendingAddrUpdate }
          : c
      );
    });
    this.saveCallListsState();

    document.getElementById("editAddressModal").classList.add("hidden");
    await AppStore.pushAction("saveAddress", this.pendingAddrUpdate);
    this.pendingAddrUpdate = null;
    this.renderDistrictFilters();
    this.renderDirectory();
    this.renderQueue();
    this.renderCallQueue();
    showToast("Contact updated & synced ✓");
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

    const lines = [
      item.Recipient_Designation ? `To: ${item.Recipient_Designation}` : "",
      ...this.formatAddressLines(item)
    ].filter(Boolean);

    body.innerHTML = lines.map((l, i) =>
      `<div style="${i === 0 ? "font-weight:800; color:#0f4c81;" : ""}">${l}</div>`
    ).join("");
  },

  // =========================================================
  // PRINT PREVIEW: TOP-LEFT, "To" BOLD, 3MM INDENT, MERGE-FIRST AUTO-FIT
  // =========================================================
  openPrintPreview(items) {
    if (!items.length) {
      showToast("Add at least 1 contact to print.");
      return;
    }
    this.largeList = items;
    document.getElementById("printPreviewModal").classList.remove("hidden");
    this.renderPrintSheet();
  },

  buildStickerLines(item, showCode, mergedMode = false) {
    const schoolWithCode = (showCode && item.Code)
      ? `${item.School} (${item.Code})`
      : item.School;

    if (!mergedMode) {
      return [
        item.Recipient_Designation || "",
        schoolWithCode,
        item.Address_Line_1 || "",
        item.Address_Line_2 || "",
        item.District || "",
        item.PIN ? `PIN: ${item.PIN}` : ""
      ].filter(Boolean);
    }

    // Pass 2 (Merged Mode): Combine Line 1 + Line 2 and District + PIN to save vertical lines
    const mergedStreet = [item.Address_Line_1, item.Address_Line_2].filter(Boolean).join(", ");
    const mergedDistPin = [item.District, item.PIN ? `PIN: ${item.PIN}` : ""].filter(Boolean).join(" - ");
    return [
      item.Recipient_Designation || "",
      schoolWithCode,
      mergedStreet,
      mergedDistPin
    ].filter(Boolean);
  },

  renderPrintSheet() {
    const sheet = document.getElementById("printableSheet");
    const gridClass = document.getElementById("labelGridSelect").value;
    const startSlot = Math.max(1, parseInt(document.getElementById("labelStartSlot").value || "1", 10));
    const topTag = document.getElementById("labelTagSelect").value;
    const showCode = document.getElementById("chkShowCodeOnLabel").checked;

    // Proportionate base font sizes per sticker size
    const baseFontMap = {
      "grid-2x4": 15,
      "grid-2x5": 13,
      "grid-3x7": 10.5
    };
    const baseFontPt = baseFontMap[gridClass] || 13;

    sheet.className = `a4-sheet ${gridClass}`;
    const slots = [];

    for (let s = 1; s < startSlot; s++) {
      slots.push(`<div class="sticker-cell empty"></div>`);
    }

    this.largeList.forEach((item, idx) => {
      const lines = this.buildStickerLines(item, showCode, false);
      slots.push(`
        <div class="sticker-cell" data-sticker-idx="${idx}" style="font-size:${baseFontPt}pt;">
          ${topTag ? `<div class="sticker-tag">${topTag}</div>` : ""}
          <div class="sticker-to-hdr">To</div>
          <div class="sticker-indented-body">
            ${lines.map(l => `<div>${l}</div>`).join("")}
          </div>
        </div>
      `);
    });

    sheet.innerHTML = slots.join("");
    document.getElementById("printSummaryLabel").textContent = `${this.largeList.length} label(s) • Starting at slot #${startSlot}`;

    // Overflow Handler: 1) Merge lines first -> 2) Decrease font size second
    requestAnimationFrame(() => {
      sheet.querySelectorAll(".sticker-cell[data-sticker-idx]").forEach(cell => {
        const idx = parseInt(cell.dataset.stickerIdx, 10);
        const item = this.largeList[idx];
        if (!item) return;

        // Check if overflowing at base font size
        if (cell.scrollHeight > cell.clientHeight + 1) {
          // Step 1: Try merging address lines while keeping full font size
          const mergedLines = this.buildStickerLines(item, showCode, true);
          const bodyEl = cell.querySelector(".sticker-indented-body");
          if (bodyEl) {
            bodyEl.innerHTML = mergedLines.map(l => `<div>${l}</div>`).join("");
          }

          // Step 2: If still overflowing after merge, step down font size
          let currentPt = baseFontPt;
          while (cell.scrollHeight > cell.clientHeight + 1 && currentPt > 8) {
            currentPt = Math.round((currentPt - 0.5) * 10) / 10;
            cell.style.fontSize = `${currentPt}pt`;
          }
        }
      });
    });
  },

  triggerBrowserPrintWithFilename() {
    const origTitle = document.title;
    const now = new Date();
    const yyyy = now.getFullYear();
    const mm = String(now.getMonth() + 1).padStart(2, "0");
    const dd = String(now.getDate()).padStart(2, "0");
    const hh = String(now.getHours()).padStart(2, "0");
    const min = String(now.getMinutes()).padStart(2, "0");
    document.title = `Address_Labels_${yyyy}-${mm}-${dd}_${hh}-${min}`;
    window.print();
    setTimeout(() => { document.title = origTitle; }, 1000);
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

    // Directory multi-select checkbox & bulk add to Call List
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
      let added = 0;
      this.selectedDirCodes.forEach(code => {
        const found = AppStore.addresses.find(a => String(a.Code) === String(code));
        if (found && this.addToCallQueue(found, true)) added++;
      });
      this.selectedDirCodes.clear();
      this.renderDirectory();
      this.renderCallQueue();
      this.switchSubView("calls");
      const active = this.getActiveCallList();
      showToast(`Added ${added} contact(s) to ${active ? active.name : "Call List"} ✓`);
    });

    document.getElementById("view-address").addEventListener("click", (e) => {
      if (e.target.dataset.queueAddr) {
        const found = AppStore.addresses.find(a => String(a.Code) === String(e.target.dataset.queueAddr));
        if (found) {
          this.addToQueue(found);
          showToast(`Added ${found.School} to Print`);
        }
      }
      if (e.target.dataset.callqAddr) {
        const found = AppStore.addresses.find(a => String(a.Code) === String(e.target.dataset.callqAddr));
        if (found) this.addToCallQueue(found, false);
      }
      if (e.target.dataset.largeSingle) {
        const found = AppStore.addresses.find(a => String(a.Code) === String(e.target.dataset.largeSingle));
        if (found) this.openLargeReader([found], 0);
      }
      if (e.target.dataset.editAddr) {
        this.openEditAddressModal(e.target.dataset.editAddr);
      }
      if (e.target.dataset.rmQ) {
        this.queue = this.queue.filter(q => q._qKey !== e.target.dataset.rmQ);
        this.checkedQueueKeys.delete(e.target.dataset.rmQ);
        this.saveQueueState();
        this.renderDirectory();
        this.renderQueue();
      }
      if (e.target.dataset.pickDesig) {
        document.getElementById("bulkDesigInput").value = e.target.dataset.pickDesig;
        document.getElementById("bulkDesigPills").classList.add("hidden");
      }

      // Call List Tab Actions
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
        this.callQueue = this.callQueue.filter(c => c._cKey !== e.target.dataset.rmCall);
        this.checkedCallKeys.delete(e.target.dataset.rmCall);
        this.saveCallListsState();
        this.renderDirectory();
        this.renderCallQueue();
      }
    });

    // Multi-Call-List Controls
    document.getElementById("callListSelect").addEventListener("change", (e) => {
      this.activeCallListId = e.target.value;
      this.checkedCallKeys = new Set(this.callQueue.map(c => c._cKey));
      this.saveCallListsState();
      this.renderDirectory();
      this.renderCallQueue();
    });
    document.getElementById("btnNewCallList").addEventListener("click", () => this.createNewCallList());
    document.getElementById("btnRenameCallList").addEventListener("click", () => this.renameActiveCallList());
    document.getElementById("btnDeleteCallList").addEventListener("click", () => this.deleteActiveCallList());

    // Call List Checkboxes & Bulk Actions
    document.getElementById("callQueueList").addEventListener("change", (e) => {
      if (e.target.dataset.cchk) {
        if (e.target.checked) this.checkedCallKeys.add(e.target.dataset.cchk);
        else this.checkedCallKeys.delete(e.target.dataset.cchk);
        this.renderCallQueue();
      }
    });
    document.getElementById("chkSelectAllCalls").addEventListener("change", (e) => {
      if (e.target.checked) {
        this.callQueue.forEach(c => this.checkedCallKeys.add(c._cKey));
      } else {
        this.checkedCallKeys.clear();
      }
      this.renderCallQueue();
    });
    document.getElementById("btnRemoveSelectedCalls").addEventListener("click", () => {
      if (!this.checkedCallKeys.size) {
        showToast("Select contacts in Call List to remove.");
        return;
      }
      this.callQueue = this.callQueue.filter(c => !this.checkedCallKeys.has(c._cKey));
      this.checkedCallKeys.clear();
      this.saveCallListsState();
      this.renderDirectory();
      this.renderCallQueue();
      showToast("Removed selected contacts");
    });
    document.getElementById("btnClearCompletedCalls").addEventListener("click", () => {
      this.callQueue = this.callQueue.filter(c => c.status !== "Completed");
      this.checkedCallKeys = new Set(this.callQueue.map(c => c._cKey));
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
    document.getElementById("btnCloseLogCallModal").addEventListener("click", () => document.getElementById("logCallModal").classList.add("hidden"));
    document.getElementById("btnSaveCallAttempt").addEventListener("click", () => this.saveCallAttempt(false));
    document.getElementById("btnSaveAndDraftMsg").addEventListener("click", () => this.saveCallAttempt(true));

    // Message Modal Listeners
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
    document.getElementById("btnCloseCallMsgModal").addEventListener("click", () => document.getElementById("callMessageModal").classList.add("hidden"));
    document.getElementById("btnSendCallWhatsApp").addEventListener("click", () => this.sendFollowUpMessage("WhatsApp"));
    document.getElementById("btnSendCallSMS").addEventListener("click", () => this.sendFollowUpMessage("SMS"));

    // Call Report Modal & Excel/PDF Export Menu
    document.getElementById("btnOpenCallReportModal").addEventListener("click", () => this.openCallReportModal());
    document.getElementById("btnCloseCallReportModal").addEventListener("click", () => document.getElementById("callReportModal").classList.add("hidden"));
    document.getElementById("btnCloseCallReportModal2").addEventListener("click", () => document.getElementById("callReportModal").classList.add("hidden"));
    document.getElementById("btnToggleCallExportMenu").addEventListener("click", () => {
      document.getElementById("callExportDropdown").classList.toggle("hidden");
    });
    document.getElementById("btnExportCallExcel").addEventListener("click", () => this.exportCallReportExcel());
    document.getElementById("btnExportCallPDF").addEventListener("click", () => this.exportCallReportPDF());

    // Print Tab Listeners (Reveal designation pills only when clicking/focusing inside input)
    const bulkDesigInput = document.getElementById("bulkDesigInput");
    const bulkDesigPills = document.getElementById("bulkDesigPills");
    bulkDesigInput.addEventListener("focus", () => {
      bulkDesigPills.classList.remove("hidden");
    });
    bulkDesigInput.addEventListener("click", () => {
      bulkDesigPills.classList.remove("hidden");
    });

    document.getElementById("dispatchQueueList").addEventListener("change", (e) => {
      if (e.target.dataset.qchk) {
        if (e.target.checked) this.checkedQueueKeys.add(e.target.dataset.qchk);
        else this.checkedQueueKeys.delete(e.target.dataset.qchk);
        this.renderQueue();
      }
    });
    document.getElementById("dispatchQueueList").addEventListener("input", (e) => {
      if (e.target.dataset.qdesig) {
        const item = this.queue.find(q => q._qKey === e.target.dataset.qdesig);
        if (item) {
          item.Recipient_Designation = e.target.value;
          this.saveQueueState();
        }
      }
    });

    document.getElementById("chkSelectAllPrint").addEventListener("change", (e) => {
      if (e.target.checked) {
        this.queue.forEach(q => this.checkedQueueKeys.add(q._qKey));
      } else {
        this.checkedQueueKeys.clear();
      }
      this.renderQueue();
    });

    document.getElementById("btnApplyBulkDesig").addEventListener("click", () => {
      const val = document.getElementById("bulkDesigInput").value.trim();
      if (!this.checkedQueueKeys.size) {
        showToast("Check at least 1 item in the print list.");
        return;
      }
      this.queue.forEach(q => {
        if (this.checkedQueueKeys.has(q._qKey)) q.Recipient_Designation = val;
      });
      this.saveQueueState();
      this.renderQueue();
      bulkDesigPills.classList.add("hidden");
      showToast(val ? `Assigned "${val}" to ${this.checkedQueueKeys.size} item(s)` : "Cleared designation on selected items");
    });

    document.getElementById("btnClearQueue").addEventListener("click", () => {
      this.queue = [];
      this.checkedQueueKeys.clear();
      this.saveQueueState();
      this.renderDirectory();
      this.renderQueue();
      showToast("Print list cleared");
    });

    const getPrintItems = () => this.queue.length ? this.queue : this.getFilteredAddresses().slice(0, 30);
    document.getElementById("btnQuickLargeView").addEventListener("click", () => this.openLargeReader(getPrintItems(), 0));
    document.getElementById("btnQuickPrint").addEventListener("click", () => this.openPrintPreview(getPrintItems()));
    document.getElementById("btnQueuePrint").addEventListener("click", () => this.openPrintPreview(this.queue));

    const saveNewContact = async (permanent) => {
      const school = document.getElementById("newAddrSchool").value.trim();
      if (!school) {
        showToast("Enter Name / Office / Institution.");
        return;
      }
      const code = document.getElementById("newAddrCode").value.trim() || ("CUSTOM-" + Date.now().toString().slice(-5));
      const newObj = {
        District_Sl: "",
        Code: code,
        Category: document.getElementById("newAddrCategory").value,
        School: school,
        Address_Line_1: document.getElementById("newAddrLine1").value.trim(),
        Address_Line_2: document.getElementById("newAddrLine2").value.trim(),
        District: document.getElementById("newAddrDistrict").value.trim(),
        PIN: document.getElementById("newAddrPin").value.trim(),
        Designation: "",
        Principal_Name: document.getElementById("newAddrPrinName").value.trim(),
        Principal_Phone: document.getElementById("newAddrPrinPhone").value.trim(),
        Clerk_Name: document.getElementById("newAddrClerkName").value.trim(),
        Clerk_Phone: document.getElementById("newAddrClerkPhone").value.trim(),
        Updated_DateTime: DateTimeHelper.nowLocalISO()
      };

      if (permanent) {
        AppStore.addresses.unshift(newObj);
        await AppStore.pushAction("saveAddress", newObj);
      }

      this.addToQueue(newObj);
      ["newAddrCode", "newAddrSchool", "newAddrLine1", "newAddrLine2", "newAddrDistrict", "newAddrPin", "newAddrPrinName", "newAddrPrinPhone", "newAddrClerkName", "newAddrClerkPhone"].forEach(id => {
        document.getElementById(id).value = "";
      });
      this.renderDistrictFilters();
      this.switchSubView("queue");
      showToast(permanent ? "Saved & added to Print ✓" : "Added to today's Print list");
    };

    document.getElementById("btnSaveNewAddrPerm").addEventListener("click", () => saveNewContact(true));
    document.getElementById("btnSaveNewAddrTemp").addEventListener("click", () => saveNewContact(false));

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

    ["labelGridSelect", "labelStartSlot", "labelTagSelect", "chkShowCodeOnLabel"].forEach(id => {
      document.getElementById(id).addEventListener("change", () => this.renderPrintSheet());
    });
    document.getElementById("btnTriggerBrowserPrint").addEventListener("click", () => this.triggerBrowserPrintWithFilename());
    document.getElementById("btnClosePrintPreview").addEventListener("click", () => document.getElementById("printPreviewModal").classList.add("hidden"));
  }
};

document.addEventListener("DOMContentLoaded", () => AddressModule.init());
