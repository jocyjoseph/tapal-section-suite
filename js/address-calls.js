Object.assign(AddressModule, {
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

  bindCallEvents() {
    document.getElementById("view-address").addEventListener("click", (e) => {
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
  }
});