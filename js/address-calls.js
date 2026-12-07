Object.assign(AddressModule, {

  // =========================================================
  // MULTIPLE NAMED CALL LISTS, EVENT INFO & MASS MESSAGING
  // =========================================================
  createNewCallList() {
    const name = prompt("Enter a name for the new Call List:", `Call List ${this.callLists.length + 1}`);
    if (!name || !name.trim()) return;
    const chk = this.validateTextField(name, { label: "Call List Name", required: true, minLen: 1, maxLen: 60 });
    if (!chk.ok) { showToast(chk.error); return; }
    const newList = {
      id: "CL-" + Date.now(),
      name: chk.value,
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
    const chk = this.validateTextField(newName, { label: "Call List Name", required: true, minLen: 1, maxLen: 60 });
    if (!chk.ok) { showToast(chk.error); return; }
    activeList.name = chk.value;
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
        `<option value="${this.escapeHTML(l.id)}" ${l.id === this.activeCallListId ? "selected" : ""}>${this.escapeHTML(l.name)} (${l.items.length})</option>`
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
          <div class="small muted mb-8"><strong>${this.escapeHTML(activeList ? activeList.name : "This Call List")}</strong> has no contacts yet.</div>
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

      const safeCKey = this.escapeHTML(item._cKey);
      const safeCode = this.escapeHTML(item.Code);
      const slots = this.getContactPhoneSlots(item);
      const phoneRowsHTML = slots.map(slot => {
        if (slot.phone) {
          const namePart = slot.personName ? ` (${this.escapeHTML(slot.personName)})` : "";
          const dialName = this.escapeHTML(slot.personName || slot.role || item.School);
          return `<div class="contact-line-row"><span><strong>${this.escapeHTML(slot.role)}:</strong> ${this.escapeHTML(slot.phone)}${namePart}</span><button type="button" class="btn-call-pill" data-dial-ckey="${safeCKey}" data-dial-role="${this.escapeHTML(slot.role)}" data-dial-num="${this.escapeHTML(slot.phone)}" data-dial-name="${dialName}">📞 Call</button></div>`;
        }
        if (slot.alwaysShow) {
          return `<div class="contact-line-row"><span class="muted"><strong>${this.escapeHTML(slot.role)}:</strong> Not added</span><button type="button" class="btn-add-phone-pill" data-edit-addr="${safeCode}">+ Add</button></div>`;
        }
        return "";
      }).join("");

      return `
        <div class="history-item call-card ${cardStatusClass} ${checked ? "checked" : ""}">
          <div class="row-between">
            <label class="row-gap" style="margin:0; cursor:pointer; flex:1; min-width:0;">
              <input type="checkbox" data-cchk="${safeCKey}" ${checked ? "checked" : ""} style="width:16px; height:16px; flex-shrink:0;" />
              <strong style="overflow:hidden; text-overflow:ellipsis; white-space:nowrap;">${this.escapeHTML(item.School)}</strong>
              ${attemptPill}
            </label>
            <div class="row-gap" style="flex-shrink:0;">
              ${statusBadge}
              <button type="button" class="btn-mini" data-rm-call="${safeCKey}" title="Remove from Call List">×</button>
            </div>
          </div>

          <div class="contact-strip">
            ${phoneRowsHTML}
          </div>

          ${lastAttempt ? `
            <div class="small mt-6" style="color:#1e293b;">
              Last (#${attempts.length} ${this.escapeHTML(lastAttempt.role)}): <strong>${this.escapeHTML(lastAttempt.outcome)}</strong> (${this.escapeHTML(DateTimeHelper.formatShort(lastAttempt.dt))})${lastAttempt.notes ? ` — <em>${this.escapeHTML(lastAttempt.notes)}</em>` : ""}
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
      const slots = this.getContactPhoneSlots(item).filter(s => s.phone);
      slots.forEach(slot => {
        if (roleFilter === "PRINCIPAL" && slot.tier !== "primary") return;
        if (roleFilter === "CLERK" && slot.tier !== "secondary") return;
        recipients.push({
          cKey: item._cKey,
          school: item.School,
          role: slot.role,
          name: slot.personName || "Sir/Madam",
          phone: slot.phone
        });
      });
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
    const massBodyEl = document.getElementById("massMsgBody");
    const rawBody = massBodyEl.value.trim();
    if (rawBody.length < 5 || rawBody.length > 1000) {
      this.showFieldError(massBodyEl, "Message must be between 5 and 1000 characters.");
      massBodyEl.focus();
      return;
    }
    this.clearFieldError(massBodyEl);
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
    const massBodyEl = document.getElementById("massMsgBody");
    const rawBody = massBodyEl.value.trim();
    if (rawBody.length < 5 || rawBody.length > 1000) {
      this.showFieldError(massBodyEl, "Message must be between 5 and 1000 characters.");
      massBodyEl.focus();
      return;
    }
    this.clearFieldError(massBodyEl);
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
      `<strong>${this.escapeHTML(cur.school)}</strong> — ${this.escapeHTML(cur.role)}: ${this.escapeHTML(cur.phone)} (${this.escapeHTML(cur.name)})`;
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
        <strong>${this.escapeHTML(item.School)}</strong>
        <div class="small muted">${this.escapeHTML(role)}${personName && personName !== role ? ` (${this.escapeHTML(personName)})` : ""}${phoneNum ? ` • ${this.escapeHTML(phoneNum)}` : ""} • Next: Attempt #${(item.attempts || []).length + 1}</div>
      </div>
    `;
    this.clearFormErrors(document.getElementById("logCallModal"));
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
    const notesEl = document.getElementById("callAttemptNotes");
    const notes = notesEl.value.trim();
    if (notes.length > 300) {
      this.showFieldError(notesEl, "Conversation notes must be under 300 characters.");
      notesEl.focus();
      return;
    }
    this.clearFieldError(notesEl);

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

    const slots = this.getContactPhoneSlots(item).filter(s => s.phone);
    const options = slots.map(s => ({
      role: s.role,
      name: s.personName || (s.role === "Principal" || s.role === "Clerk" ? s.role : "Sir/Madam"),
      phone: s.phone
    }));

    const defaultOpt = options[0] || { role: "Contact", name: item.Principal_Name || "Sir/Madam", phone: "" };
    this.activeMsgCtx = { cKey, options };

    document.getElementById("msgRecipientBanner").textContent = item.School;
    const selectorWrap = document.getElementById("msgRecipientSelector");
    if (options.length) {
      selectorWrap.innerHTML = options.map((opt, idx) =>
        `<button type="button" class="pill-btn ${idx === 0 ? "selected" : ""}" data-msg-opt-idx="${idx}">${this.escapeHTML(opt.role)}: ${this.escapeHTML(opt.phone)}${opt.name && opt.name !== opt.role && opt.name !== "Sir/Madam" ? ` (${this.escapeHTML(opt.name)})` : ""}</button>`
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
    const msgModal = document.getElementById("callMessageModal");
    this.clearFormErrors(msgModal);

    const phoneEl = document.getElementById("msgTargetPhone");
    const phoneCheck = this.validatePhone(phoneEl.value, { required: true, label: "Recipient Phone Number" });
    if (!phoneCheck.ok) {
      this.showFieldError(phoneEl, phoneCheck.error);
      phoneEl.focus();
      return;
    }

    const varChecks = [
      ["msgVarName", "Recipient Name"],
      ["msgVarDept", "Department & Section"],
      ["msgVarMatter", "Matter / Subject"],
      ["msgVarDateTime", "Callback Timing"]
    ];
    for (const [id, lbl] of varChecks) {
      const el = document.getElementById(id);
      if (el && !el.classList.contains("hidden")) {
        const c = this.validateTextField(el.value, { label: lbl, maxLen: 120, rejectFormula: false });
        if (!c.ok) {
          this.showFieldError(el, c.error);
          el.focus();
          return;
        }
      }
    }

    const previewEl = document.getElementById("msgFinalPreview");
    const text = previewEl.value.trim();
    if (text.length < 5 || text.length > 1000) {
      this.showFieldError(previewEl, "Message must be between 5 and 1000 characters.");
      previewEl.focus();
      return;
    }

    const phone = phoneCheck.value;
    const digits = String(phone || "").replace(/\D/g, "");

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
      return `<div class="report-item-line"><strong>${i + 1}. ${this.escapeHTML(c.School)}</strong> — ${this.escapeHTML(c.status)} (${cnt} attempt${cnt === 1 ? "" : "s"})${last && last.notes ? ` • <em>${this.escapeHTML(last.notes)}</em>` : ""}</div>`;
    }).join("");

    document.getElementById("callExportMenuBox").classList.add("hidden");
    document.getElementById("callReportBody").innerHTML = `
      <div class="report-section">
        <div class="report-section-title">List: ${this.escapeHTML(activeList ? activeList.name : "Call List")}</div>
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
        "Category": this.getCategory(c),
        "Name / School / Office": c.School || "",
        "District": c.District || "",
        "Office / School Phone": c.Office_Phone || "",
        "Phone 1 / Principal / AD": c.Principal_Phone || "",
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
  }

});
