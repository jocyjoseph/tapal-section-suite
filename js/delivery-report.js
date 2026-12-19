Object.assign(DeliveryModule, {
  // =========================================================
  // QUIET LEDGER — TASK DETAILED REPORT & INLINE ADD MOVEMENT
  // =========================================================
  tdrExpandedIds: new Set(),
  tdrSelectedMoveId: "partial",
  tdrDraftItems: [],
  tdrComposerOpen: false,

  tdrMoveTypes: [
    { id: "return", label: "Return to Origin", verb: "Returned", tone: "warn", supportsItems: true },
    { id: "forward", label: "Forward to Office", verb: "Forwarding planned", tone: "primary", supportsItems: true },
    { id: "collect", label: "Convert to Collection", verb: "Collected", tone: "primary", supportsItems: false },
    { id: "deliver", label: "Deliver / Handover", verb: "Delivered", tone: "primary", supportsItems: false },
    { id: "note", label: "Log Note / Update", verb: "Note logged", tone: "primary", supportsItems: false },
    { id: "partial", label: "Partial Return / Reject", verb: "Partial Return Collected", tone: "warn", supportsItems: true }
  ],

  tdrEscape(s) {
    return String(s ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  },

  tdrBuildItemsForTask(t) {
    const dir = t.Direction || "Outward";
    if (dir === "Enquiry") {
      return [{ id: "it-1", label: t.Enquiry_Text || "Enquiry", status: "kept", reason: "" }];
    }
    let parsed = [];
    try { parsed = JSON.parse(t.Items_JSON || "[]"); } catch (e) {}
    if (Array.isArray(parsed) && parsed.length) {
      return parsed.map((it, idx) => {
        const nat = (it && it.nature) || t.Nature || "File";
        const num = it && it.number ? ` #${it.number}` : "";
        const desc = it && it.description ? ` — ${it.description}` : "";
        return { id: `it-${idx + 1}`, label: `${nat}${num}${desc}`.trim(), status: "kept", reason: "" };
      });
    }
    return [{ id: "it-1", label: t.Items_Summary || t.Nature || "File", status: "kept", reason: "" }];
  },

  tdrBuildChronologicalEvents(linkedLegs) {
    const events = [];
    linkedLegs.forEach((leg, legIdx) => {
      const dir = leg.Direction || "Outward";
      const office = leg.Office_Name || "—";
      const stored = this.getMovementChain(leg).filter(e => e && (e.outcome || e.action));

      if (stored.length) {
        stored.forEach((ev, evIdx) => {
          const action = ev.action || ev.outcome || "Update";
          const outcomes = Array.isArray(ev.items) && ev.items.length ? ev.items : null;
          let tone = ev.tone || "primary";
          if (outcomes) {
            const hasRet = outcomes.some(o => o.status === "returned");
            const hasRej = outcomes.some(o => o.status === "rejected");
            const hasKept = outcomes.some(o => o.status === "kept");
            if (hasRej && !hasKept) tone = "bad";
            else if (hasRet || hasRej) tone = "warn";
          } else if (/return|reject|partial|cancel/i.test(action)) {
            tone = "warn";
          }

          events.push({
            id: ev.id || `leg${legIdx}-ev${evIdx}`,
            dt: ev.dt,
            action,
            office: ev.office || office,
            tone,
            receiver: ev.receiver || leg.Stage2_Receiver_Name || "—",
            method: ev.method || leg.Report_Method || "Direct",
            receipt: ev.receipt || leg.Receipt_Given || "No",
            receiptReason: ev.receiptReason || leg.Receipt_No_Reason || "",
            comment: ev.comments || ev.comment || ev.reason || "—",
            outcomes
          });
        });
        return;
      }

      if (dir === "Enquiry") {
        events.push({
          id: `leg${legIdx}-enq-log`,
          dt: leg.Created_DateTime,
          action: "Logged",
          office,
          tone: "primary",
          receiver: leg.Enquirer_Name || "—",
          method: leg.Report_Method || "Direct",
          receipt: "No",
          receiptReason: "Enquiry recorded",
          comment: leg.Enquiry_Text || "—",
          outcomes: null
        });
        if (leg.Reply_Text || leg.Reply_DateTime) {
          events.push({
            id: `leg${legIdx}-enq-reply`,
            dt: leg.Reply_DateTime || leg.Reported_DateTime,
            action: "Replied",
            office,
            tone: "primary",
            receiver: leg.Respondent_Name || "—",
            method: leg.Report_Method || "Direct",
            receipt: "No",
            receiptReason: "Reply recorded",
            comment: leg.Reply_Text || "—",
            outcomes: null
          });
        }
      } else if (this.isNilCollection(leg)) {
        events.push({
          id: `leg${legIdx}-nil`,
          dt: leg.Created_DateTime,
          action: "Nil Visit",
          office,
          tone: "primary",
          receiver: "—",
          method: "Direct",
          receipt: "No",
          receiptReason: "No documents to collect",
          comment: leg.Description || "—",
          outcomes: null
        });
      } else if (dir === "Round-Trip") {
        let stops = [];
        try {
          const parsed = JSON.parse(leg.RoundTrip_Stops_JSON || "[]");
          if (Array.isArray(parsed)) stops = parsed.filter(s => s && s.office);
        } catch (e) {}
        events.push({
          id: `leg${legIdx}-rt-start`,
          dt: leg.Created_DateTime,
          action: "Prepared",
          office: "VHSE Directorate",
          tone: "primary",
          receiver: leg.File_Given_By || "—",
          method: "Direct",
          receipt: "No",
          receiptReason: "Round-Trip initiated",
          comment: leg.Description || "—",
          outcomes: null
        });
        stops.forEach((s, sIdx) => {
          events.push({
            id: `leg${legIdx}-rt-stop-${sIdx}`,
            dt: s.dt,
            action: s.action || "Visited",
            office: s.office,
            tone: "primary",
            receiver: [s.designation, s.section].filter(Boolean).join(" • ") || "—",
            method: "Direct",
            receipt: "No",
            receiptReason: "",
            comment: s.action || "Visited",
            outcomes: null
          });
        });
        if (leg.Delivery_Status === "Returned" || leg.Stage2_Receiver_Name) {
          events.push({
            id: `leg${legIdx}-rt-return`,
            dt: leg.Reported_DateTime || leg.Completed_DateTime,
            action: "Returned",
            office: "VHSE Directorate",
            tone: "primary",
            receiver: leg.Stage2_Receiver_Name || "—",
            method: "Direct",
            receipt: leg.Receipt_Given || "No",
            receiptReason: leg.Receipt_No_Reason || "",
            comment: leg.Stage2_Comments || "—",
            outcomes: null
          });
        }
      } else {
        events.push({
          id: `leg${legIdx}-base`,
          dt: leg.Completed_DateTime || leg.Reported_DateTime || leg.Created_DateTime,
          action: dir === "Inward" ? "Collected" : (leg.Delivery_Status || "Delivered"),
          office,
          tone: /not delivered|return|cancel/i.test(String(leg.Delivery_Status || "")) ? "warn" : "primary",
          receiver: leg.Stage2_Receiver_Name || leg.Receiver_Name || "—",
          method: leg.Report_Method || "Direct",
          receipt: leg.Receipt_Given || "No",
          receiptReason: leg.Receipt_No_Reason || "",
          comment: leg.Stage2_Comments || leg.Not_Delivered_Reason || leg.Description || "—",
          outcomes: null
        });
      }
    });
    return events;
  },

  tdrPrintReport() {
    const modal = document.getElementById("deliveryReportModal");
    if (!modal) {
      window.print();
      return;
    }
    modal.classList.remove("no-print");
    modal.classList.add("tdr-printing");
    const cleanup = () => {
      modal.classList.add("no-print");
      modal.classList.remove("tdr-printing");
      window.removeEventListener("afterprint", cleanup);
    };
    window.addEventListener("afterprint", cleanup);
    window.print();
  },

  openReportModal(taskId) {
    const t = AppStore.deliveries.find(x => String(x.Task_ID) === String(taskId));
    if (!t) return;

    const isSameTask = String(this.inspectingTaskId) === String(taskId);
    this.inspectingTaskId = taskId;
    if (!isSameTask) {
      this.tdrExpandedIds = new Set();
      this.tdrComposerOpen = false;
      this.tdrDraftItems = this.tdrBuildItemsForTask(t);
      this.tdrSelectedMoveId = this.tdrDraftItems.length > 1 ? "partial" : "forward";
    }

    const dir = t.Direction || "Outward";
    const linkedLegs = (dir === "Outward" || dir === "Inward") ? this.getLinkedRelayLegs(t) : [t];
    const originLeg = linkedLegs[0] || t;
    const latestLeg = linkedLegs[linkedLegs.length - 1] || t;
    this.latestLegTaskId = latestLeg.Task_ID;

    const events = this.tdrBuildChronologicalEvents(linkedLegs);
    const lastTone = events.length ? events[events.length - 1].tone : "primary";
    const statusLabel = latestLeg.Report_Status || latestLeg.Delivery_Status || "Reported";
    const homeOffice = "VHSE Directorate";
    const fromOffice = dir === "Inward" ? (originLeg.Office_Name || "—") : homeOffice;
    const toOffice = dir === "Inward" ? homeOffice : (latestLeg.Office_Name || "—");

    let flow = dir === "Enquiry" ? "Enquiry" : dir === "Inward" ? "Collection" : dir === "Round-Trip" ? "Round-Trip" : "Delivery";
    if (this.tdrDraftItems.length > 1 && dir !== "Enquiry") flow = `Batch ${flow}`;
    if (events.some(e => /partial/i.test(e.action))) flow += " → Partial Return";
    else if (events.some(e => /forward/i.test(e.action))) flow += " → Forward";
    else if (dir === "Enquiry" && events.some(e => /collected/i.test(e.action))) flow += " → Collection";
    else if (events.some(e => /returned/i.test(e.action))) flow += " → Return";

    const fileText = dir === "Enquiry"
      ? (originLeg.Enquiry_Text || "Enquiry")
      : (latestLeg.Items_Summary || latestLeg.Nature || "File");

    const startedText = DateTimeHelper.formatShort(originLeg.Created_DateTime) || "—";

    const plainLines = [
      `${dir} • ${statusLabel} — ${flow}`,
      `Task ID: ${latestLeg.Task_ID}`,
      `Route: ${fromOffice} → ${toOffice}`,
      `File: ${fileText}`,
      `Started: ${startedText}`,
      "",
      "File Movement Log:",
      ...events.map(ev => `- ${DateTimeHelper.formatShort(ev.dt) || "—"} | ${ev.action} · ${ev.office}`)
    ];
    this.lastReportPlainText = plainLines.join("\n");

    // Populate static topbar header (preserves #btnCloseDeliveryReport listener in delivery.js)
    const dotEl = document.getElementById("tdrHeadlineDot");
    const eyeEl = document.getElementById("tdrHeadlineEyebrow");
    const flowEl = document.getElementById("tdrHeadlineFlow");
    if (dotEl) dotEl.className = "tdr-status-dot " + (lastTone || "primary");
    if (eyeEl) eyeEl.textContent = `${dir} • ${statusLabel}`;
    if (flowEl) flowEl.textContent = flow;

    const rowsHtml = events.map((ev, idx) => {
      const isOpen = this.tdrExpandedIds.has(ev.id);
      const isLatest = idx === events.length - 1;
      const dotCls = (ev.tone === "bad" ? "bad" : ev.tone === "warn" ? "warn" : "ok") + (isLatest ? " latest" : "");
      const outcomesHtml = ev.outcomes ? `
        <div class="tdr-outcomes">
          ${ev.outcomes.map(o => `
            <div class="tdr-outcome-row">
              <div>
                <div style="font-weight:500;color:#0f172a;">${this.tdrEscape(o.label)}</div>
                ${o.reason ? `<div style="font-size:11px;color:#64748b;">Reason: ${this.tdrEscape(o.reason)}</div>` : ""}
              </div>
              <span class="tdr-pill ${this.tdrEscape(o.status)}">${o.status === "kept" ? "Kept" : o.status === "returned" ? "Returned" : "Rejected"}</span>
            </div>
          `).join("")}
        </div>` : "";

      return `
        <div class="tdr-ledger-row">
          <div class="tdr-ledger-time">${this.tdrEscape(DateTimeHelper.formatShort(ev.dt) || "—")}</div>
          <div class="tdr-ledger-body">
            <span class="tdr-rail-dot ${dotCls}"></span>
            <div class="tdr-step-header">
              <div class="tdr-step-summary">
                <span class="tdr-step-action">${this.tdrEscape(ev.action)}</span>
                <span class="tdr-step-sep">·</span>
                <span class="tdr-step-office">${this.tdrEscape(ev.office)}</span>
              </div>
              <button type="button" class="tdr-toggle-btn" data-tdr-toggle="${this.tdrEscape(ev.id)}">${isOpen ? "Hide −" : "Details +"}</button>
            </div>
            ${isOpen ? `
              <div class="tdr-details-block">
                <div class="tdr-detail-row"><span class="tdr-detail-k">Receiver</span><span class="tdr-detail-v">${this.tdrEscape(ev.receiver)}</span></div>
                <div class="tdr-detail-row"><span class="tdr-detail-k">Method</span><span class="tdr-detail-v">${this.tdrEscape(ev.method)}</span></div>
                <div class="tdr-detail-row"><span class="tdr-detail-k">Receipt</span><span class="tdr-detail-v">${this.tdrEscape(ev.receipt)}${ev.receiptReason ? ` (${this.tdrEscape(ev.receiptReason)})` : ""}</span></div>
                <div class="tdr-detail-row"><span class="tdr-detail-k">Remarks</span><span class="tdr-detail-v">${this.tdrEscape(ev.comment)}</span></div>
                ${outcomesHtml}
              </div>` : ""}
          </div>
        </div>`;
    }).join("");

    const selMove = this.tdrMoveTypes.find(m => m.id === this.tdrSelectedMoveId) || this.tdrMoveTypes[0];
    const showPicker = Boolean(selMove.supportsItems && this.tdrDraftItems.length > 1);
    const pickerHtml = showPicker ? `
      <div class="tdr-picker">
        <div style="font-size:11.5px;font-weight:600;color:#475569;margin-bottom:6px;">Select status for each item</div>
        ${this.tdrDraftItems.map((it, idx) => `
          <div class="tdr-picker-row">
            <div style="display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:6px;">
              <span style="font-size:12px;font-weight:500;color:#0f172a;">${this.tdrEscape(it.label)}</span>
              <div class="tdr-tri-toggle">
                <button type="button" class="tdr-tri-btn ${it.status === "kept" ? "active-kept" : ""}" data-tdr-item="${idx}" data-tdr-st="kept">Kept</button>
                <button type="button" class="tdr-tri-btn ${it.status === "returned" ? "active-returned" : ""}" data-tdr-item="${idx}" data-tdr-st="returned">Returned</button>
                <button type="button" class="tdr-tri-btn ${it.status === "rejected" ? "active-rejected" : ""}" data-tdr-item="${idx}" data-tdr-st="rejected">Rejected</button>
              </div>
            </div>
            ${(it.status === "returned" || it.status === "rejected")
              ? `<input type="text" data-tdr-reason="${idx}" value="${this.tdrEscape(it.reason)}" placeholder="Reason for ${it.status}" style="margin-top:6px;padding:5px 8px;font-size:12px;width:100%;" />`
              : ""}
          </div>`).join("")}
      </div>` : "";

    const addSectionHtml = this.tdrComposerOpen ? `
      <div class="tdr-composer">
        <div class="row-between" style="margin-bottom:10px;">
          <span class="tdr-eyebrow">Add Movement</span>
          <button type="button" class="btn-mini" id="btnTdrCancelMove">Cancel</button>
        </div>
        <div class="tdr-chip-row">
          ${this.tdrMoveTypes.map(m => `<button type="button" class="tdr-type-chip ${m.id === this.tdrSelectedMoveId ? "selected" : ""}" data-tdr-mtype="${m.id}">${m.label}</button>`).join("")}
        </div>
        <div class="tdr-field-grid">
          <input type="text" id="tdrMoveOffice" list="dOfficeList" value="${this.tdrEscape(selMove.id === "forward" ? "" : (selMove.id === "return" ? fromOffice : toOffice))}" placeholder="Office name" />
          <input type="datetime-local" id="tdrMoveDT" value="${DateTimeHelper.nowLocalISO()}" />
        </div>
        <div class="tdr-field-grid">
          <input type="text" id="tdrMoveReceiver" placeholder="Receiver / Respondent (optional)" />
          <select id="tdrMoveMethod">
            <option value="Direct">Direct</option>
            <option value="Phone Call">Phone Call</option>
            <option value="WhatsApp">WhatsApp</option>
          </select>
        </div>
        <textarea id="tdrMoveComment" rows="2" placeholder="Comment / Remarks..." style="width:100%;margin-bottom:8px;"></textarea>
        ${pickerHtml}
        <div class="row-gap" style="justify-content:flex-end;">
          <button type="button" class="btn btn-secondary btn-sm" id="btnTdrCancelMove2">Cancel</button>
          <button type="button" class="btn btn-primary btn-sm" id="btnTdrSaveMove">Save movement</button>
        </div>
      </div>` : `
      <div class="tdr-confirm-bar">
        <span>This task is already marked <strong>${this.tdrEscape(statusLabel)}</strong>. Add another movement?</span>
        <button type="button" class="btn btn-primary btn-sm" id="btnTdrConfirmAddMove">Yes, add movement</button>
      </div>`;

    const bodyEl = document.getElementById("deliveryReportBody");
    bodyEl.innerHTML = `
      <section class="tdr-meta">
        <div class="tdr-meta-row"><span class="tdr-meta-label">Route</span><span class="tdr-meta-value">${this.tdrEscape(fromOffice)} → ${this.tdrEscape(toOffice)}</span></div>
        <div class="tdr-meta-row"><span class="tdr-meta-label">File</span><span class="tdr-meta-value">${this.tdrEscape(fileText)}</span></div>
        <div class="tdr-meta-row"><span class="tdr-meta-label">Started</span><span class="tdr-meta-value">${this.tdrEscape(startedText)}</span></div>
      </section>
      <section class="tdr-movements">
        <div class="tdr-section-head">
          <span class="tdr-eyebrow">File Movement Log</span>
          <span class="small muted">${events.length} ${events.length === 1 ? "step" : "steps"}</span>
        </div>
        <div class="tdr-ledger">${rowsHtml}</div>
      </section>
      <section class="tdr-add-section">${addSectionHtml}</section>
    `;

    // Expand/collapse movement steps
    bodyEl.querySelectorAll("[data-tdr-toggle]").forEach(btn => {
      btn.addEventListener("click", () => {
        const id = btn.dataset.tdrToggle;
        if (this.tdrExpandedIds.has(id)) this.tdrExpandedIds.delete(id);
        else this.tdrExpandedIds.add(id);
        this.openReportModal(taskId);
      });
    });

    // Guard -> Inline Composer
    const confirmBtn = bodyEl.querySelector("#btnTdrConfirmAddMove");
    if (confirmBtn) confirmBtn.addEventListener("click", () => { this.tdrComposerOpen = true; this.openReportModal(taskId); });

    const cancel1 = bodyEl.querySelector("#btnTdrCancelMove");
    const cancel2 = bodyEl.querySelector("#btnTdrCancelMove2");
    if (cancel1) cancel1.addEventListener("click", () => { this.tdrComposerOpen = false; this.openReportModal(taskId); });
    if (cancel2) cancel2.addEventListener("click", () => { this.tdrComposerOpen = false; this.openReportModal(taskId); });

    // Movement type chips
    bodyEl.querySelectorAll("[data-tdr-mtype]").forEach(chip => {
      chip.addEventListener("click", () => {
        this.tdrSelectedMoveId = chip.dataset.tdrMtype;
        this.openReportModal(taskId);
      });
    });

    // 3-way per-item status picker
    bodyEl.querySelectorAll("[data-tdr-st]").forEach(btn => {
      btn.addEventListener("click", () => {
        const idx = parseInt(btn.dataset.tdrItem, 10);
        if (this.tdrDraftItems[idx]) {
          this.tdrDraftItems[idx].status = btn.dataset.tdrSt;
          if (btn.dataset.tdrSt === "kept") this.tdrDraftItems[idx].reason = "";
          this.openReportModal(taskId);
        }
      });
    });
    bodyEl.querySelectorAll("[data-tdr-reason]").forEach(inp => {
      inp.addEventListener("input", e => {
        const idx = parseInt(inp.dataset.tdrReason, 10);
        if (this.tdrDraftItems[idx]) this.tdrDraftItems[idx].reason = e.target.value;
      });
    });

    // Save movement -> persists into _relayMeta.events in RoundTrip_Stops_JSON
    const saveBtn = bodyEl.querySelector("#btnTdrSaveMove");
    if (saveBtn) {
      saveBtn.addEventListener("click", async () => {
        const office = (bodyEl.querySelector("#tdrMoveOffice").value || "").trim() || toOffice;
        const dt = bodyEl.querySelector("#tdrMoveDT").value || DateTimeHelper.nowLocalISO();
        const receiver = (bodyEl.querySelector("#tdrMoveReceiver").value || "").trim();
        const method = bodyEl.querySelector("#tdrMoveMethod").value || "Direct";
        const comment = (bodyEl.querySelector("#tdrMoveComment").value || "").trim();
        const itemsOut = showPicker ? this.tdrDraftItems.map(it => ({ label: it.label, status: it.status, reason: it.reason })) : null;

        this.appendRelayEvent(latestLeg, {
          id: "ev-" + Date.now(),
          attempt: this.getAttemptNumber(latestLeg),
          outcome: selMove.verb,
          action: selMove.verb,
          office,
          dt,
          receiver,
          method,
          receipt: selMove.id === "note" ? "No" : "Yes",
          receiptReason: selMove.id === "note" ? "Internal note" : "",
          comments: comment || `${selMove.verb} · ${office}`,
          items: itemsOut
        });

        this.upsertLocalTask(latestLeg);
        await AppStore.pushAction("saveDelivery", latestLeg);
        this.tdrComposerOpen = false;
        this.renderActiveTasks();
        this.renderUnreportedTasks();
        this.renderHistory();
        this.openReportModal(taskId);
        showToast(`Saved "${selMove.verb}" · ${office} ✓`);
      });
    }

    const footerTaskId = document.getElementById("tdrFooterTaskId");
    if (footerTaskId) footerTaskId.textContent = latestLeg.Task_ID;

    const printBtn = document.getElementById("btnPrintTaskReport");
    if (printBtn) printBtn.onclick = () => this.tdrPrintReport();

    const curLegNum = this.getLegNumber(t);
    const isMultiLeg = linkedLegs.length > 1;
    document.getElementById("btnRequestEditHistory").textContent = isMultiLeg ? `✎ Edit Leg #${curLegNum}` : "✎ Edit";
    document.getElementById("btnRequestDeleteHistory").textContent = isMultiLeg ? `🗑 Delete Leg #${curLegNum}` : "🗑 Delete";

    document.getElementById("deliveryLifecycleActionBox").classList.add("hidden");
    document.getElementById("resumeHeldFileBox").classList.add("hidden");
    document.getElementById("continueRelayBox").classList.add("hidden");
    document.getElementById("postDeliveryReturnBox").classList.add("hidden");
    document.getElementById("deliveryEditWarningBox").classList.add("hidden");
    document.getElementById("deliveryDeleteWarningBox").classList.add("hidden");
    document.getElementById("deliveryReportFooter").classList.remove("hidden");
    document.getElementById("deliveryReportModal").classList.remove("hidden");
  },

  async deleteSingleDelivery(taskId) {
    const idx = AppStore.deliveries.findIndex(t => String(t.Task_ID) === String(taskId));
    if (idx === -1) return;
    const removed = AppStore.deliveries[idx];
    AppStore.deliveries.splice(idx, 1);
    await AppStore.pushAction("deleteDelivery", { Task_ID: removed.Task_ID });
    this.renderActiveTasks(); this.renderUnreportedTasks(); this.renderHistory();
    showToast(`Deleted record (${removed.Office_Name})`);
  }
});