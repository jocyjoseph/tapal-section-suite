Object.assign(DeliveryModule, {

  // =========================================================
  // CONFIGURABLE "MY OFFICE NAME" & CHAIN BANNER HELPERS
  // =========================================================
  getMyOfficeName() {
    const saved = (localStorage.getItem("tapal_my_office_name") || "").trim();
    return saved || "Our Office";
  },

  initReportEnhancements() {
    if (this._reportEnhancementsBound) return;
    this._reportEnhancementsBound = true;

    // Bind "My Office Name" inside Settings modal
    const btnSettings = document.getElementById("btnSettings");
    if (btnSettings) {
      btnSettings.addEventListener("click", () => {
        const inp = document.getElementById("settingsMyOfficeName");
        if (inp) inp.value = localStorage.getItem("tapal_my_office_name") || "";
      });
    }
    const btnSaveSettings = document.getElementById("btnSaveSettings");
    if (btnSaveSettings) {
      btnSaveSettings.addEventListener("click", () => {
        const inp = document.getElementById("settingsMyOfficeName");
        if (inp) {
          const val = inp.value.trim();
          if (val) localStorage.setItem("tapal_my_office_name", val);
          else localStorage.removeItem("tapal_my_office_name");
        }
      });
    }

    // Bind Unlink, Cancel Edit & Cancel Conversion buttons inside Scheduling banner
    const banner = document.getElementById("dChainLinkBanner");
    if (banner) {
      banner.addEventListener("click", (e) => {
        if (e.target.id === "btnUnlinkCurrentChain") {
          this.unlinkCurrentChain();
        } else if (e.target.id === "btnCancelEditToReport") {
          this.cancelEditToReport();
        } else if (e.target.id === "btnCancelEnquiryConversion") {
          this.cancelEnquiryConversion();
        }
      });
    }

    // Bind interactive controls inside #deliveryReportBody once via delegation
    const body = document.getElementById("deliveryReportBody");
    if (body) {
      body.addEventListener("click", (e) => this.handleReportBodyClick(e));
    }

    // Bulletproof delegated bindings for Footer buttons (Print, Copy Summary, Edit)
    const modal = document.getElementById("deliveryReportModal");
    if (modal) {
      modal.addEventListener("click", (e) => {
        const btn = e.target.closest("button");
        if (!btn) return;
        const id = btn.id || "";
        const txt = (btn.textContent || "").trim().toLowerCase();

        // Intercept Edit button so multi-leg chains or inline events show a picker
        if (id === "btnRequestEditHistory") {
          e.preventDefault();
          e.stopImmediatePropagation();
          this.handleEditRequestFromReport();
          return;
        }

        // Handle Print regardless of button ID in index.html
        if (id === "btnTdrPrint" || id === "btnPrintDeliveryReport" || id === "btnPrintReport" || txt === "print" || txt.endsWith(" print")) {
          e.preventDefault();
          e.stopImmediatePropagation();
          this.tdrPrintReport();
          return;
        }

        // Handle Copy Summary regardless of button ID in index.html
        if (id === "btnTdrCopySummary" || id === "btnCopyDeliveryReport" || txt.includes("copy summary")) {
          e.preventDefault();
          e.stopImmediatePropagation();
          this.copyReportSummaryText();
          return;
        }
      }, true);
    }
  },

  updateChainLinkBanner() {
    const banner = document.getElementById("dChainLinkBanner");
    if (!banner) return;
    const t = this.currentTask;
    if (!t) {
      banner.classList.add("hidden");
      banner.innerHTML = "";
      return;
    }

    // Reset edit-return state if user moved on to a different task
    if (this._editingTargetTaskId && String(t.Task_ID) !== String(this._editingTargetTaskId)) {
      this._editingTargetTaskId = null;
      this._editingFromReportTaskId = null;
      this._editingReturnSubView = null;
    }

    // Mode 1: Editing an existing task opened from the View modal
    if (this._editingTargetTaskId && String(t.Task_ID) === String(this._editingTargetTaskId)) {
      const legNum = this.getLegNumber(t);
      const office = t.Office_Name || "Task";
      banner.style.background = "#fffbeb";
      banner.style.borderColor = "#fde68a";
      banner.innerHTML = `
        <span class="small" style="color:#92400e; font-weight:700;">
          ✎ Editing Leg #${legNum} — ${this.escapeReportHtml(office)}
        </span>
        <button type="button" id="btnCancelEditToReport" class="btn-mini" style="padding:3px 9px; color:#b91c1c; border-color:#fca5a5; background:#fff;">✕ Cancel &amp; Back to View</button>
      `;
      banner.classList.remove("hidden");
      return;
    }

    // Mode 1B: Converting an unfinished Enquiry into Leg #2 Collection
    if (this._pendingEnquiryConversion && String(t.Task_ID) === String(this._pendingEnquiryConversion.leg2TaskId)) {
      const legNum = this.getLegNumber(t);
      const office = t.Office_Name || "Office";
      banner.style.background = "#eff6ff";
      banner.style.borderColor = "#93c5fd";
      banner.innerHTML = `
        <span class="small" style="color:#1e40af; font-weight:700;">
          🔗 Converting Enquiry (${this.escapeReportHtml(office)}) → Leg #${legNum} Collection
        </span>
        <button type="button" id="btnCancelEnquiryConversion" class="btn-mini" style="padding:3px 9px; color:#b91c1c; border-color:#fca5a5; background:#fff;">✕ Cancel</button>
      `;
      banner.classList.remove("hidden");
      return;
    }

    // Mode 2: Adding a newly linked leg to an existing chain
    const meta = this.getRelayMeta(t);
    const isLinked = meta.legNumber > 1 && meta.chainId && meta.chainId !== t.Task_ID;
    if (!isLinked) {
      banner.classList.add("hidden");
      banner.innerHTML = "";
      return;
    }

    const legs = this.getLinkedRelayLegs(t);
    const originOffice = (legs[0] && legs[0].Office_Name) || t.Office_Name || "Previous Task";
    const modeTag = meta.isForward ? "Forwarding" : (t.Direction === "Inward" ? "Collection" : t.Direction === "Enquiry" ? "Enquiry" : t.Direction === "Round-Trip" ? "Round-Trip" : "Delivery");

    banner.style.background = "#eff6ff";
    banner.style.borderColor = "#bfdbfe";
    banner.innerHTML = `
      <span class="small" style="color:#1e40af; font-weight:700;">
        🔗 Linked to ${this.escapeReportHtml(originOffice)} • Leg #${meta.legNumber} (${this.escapeReportHtml(modeTag)})
      </span>
      <button type="button" id="btnUnlinkCurrentChain" class="btn-mini" style="padding:2px 8px; color:#b91c1c;">Unlink</button>
    `;
    banner.classList.remove("hidden");
  },

  unlinkCurrentChain() {
    if (!this.currentTask) return;
    const meta = this.getRelayMeta(this.currentTask);
    meta.chainId = this.currentTask.Task_ID;
    meta.legNumber = 1;
    meta.isForward = false;
    meta.isReturnCollection = false;
    this.saveRelayMeta(this.currentTask, meta);
    this.updateChainLinkBanner();
    showToast("Unlinked — saved as standalone task");
  },

  launchCollectionFromEnquiry(enqTask, colStatus = "Yes") {
    const chainId = this.getChainId(enqTask);
    const linked = this.getLinkedRelayLegs(enqTask);
    const maxLeg = linked.reduce((m, x) => Math.max(m, this.getLegNumber(x)), 1);
    const nextLegNum = maxLeg + 1;
    const newId = "TASK-" + Date.now();
    const isSchedule = colStatus === "Schedule";

    // Keep collected files separate from the Enquiry's reference files
    const items = [{ nature: "File", number: "", date: "", description: "" }];
    const primaryNature = "File";

    const nextTask = {
      Task_ID: newId,
      Chain_ID: chainId,
      Leg_Number: nextLegNum,
      Return_Collection: "",
      Direction: "Inward",
      Created_DateTime: "",
      Office_Name: enqTask.Office_Name || "",
      Designation: enqTask.Designation || "",
      Section: enqTask.Section || "",
      Nature: primaryNature,
      Item_Count: items.length,
      Nature_Mode: items.length > 1 && new Set(items.map(i => i.nature)).size > 1 ? "Various" : "Same",
      Items_JSON: JSON.stringify(items),
      Items_Summary: this.formatItemsSummary(items, primaryNature),
      Description: items.map(it => it.description).filter(Boolean).join(" | "),
      Has_Attachments: "No",
      Attachment_Count: 0,
      Attachments_JSON: "[]",
      Planned_Delivery_DT: "",
      Urgency: enqTask.Urgency || "Normal",
      Delivery_Status: isSchedule ? "Scheduled Pickup" : "",
      Not_Delivered_Reason: "",
      Completed_DateTime: "",
      Stage2_Receiver_Name: "",
      Stage2_Comments: "",
      Receipt_Given: "",
      Receipt_No_Reason: "",
      Receiver_Name: "",
      Reported_DateTime: "",
      Enquirer_Name: enqTask.Enquirer_Name || "",
      Enquiry_Text: "",
      Enquiries_JSON: JSON.stringify([{ question: "" }]),
      Respondent_Name: "",
      Reply_Text: "",
      Reply_DateTime: "",
      Report_Status: "",
      Report_Method: "",
      File_Given_By: "",
      RoundTrip_Purpose: "",
      RoundTrip_Stops_JSON: "",
      RoundTrip_Custody: "With Me / In Transit",
      Attempt_Count: 1,
      Movement_Chain_JSON: "[]"
    };

    this.saveRelayMeta(nextTask, {
      chainId,
      legNumber: nextLegNum,
      isReturnCollection: false,
      isForward: false,
      attemptCount: 1,
      events: []
    });

    this._pendingEnquiryConversion = {
      enquiryTaskId: String(enqTask.Task_ID),
      leg2TaskId: newId,
      colStatus
    };

    this.currentTask = nextTask;
    this.natureMode = nextTask.Nature_Mode || "Same";
    this.populateForm(this.currentTask);
    this.setToggle("dCollectionResultToggle", isSchedule ? "Schedule" : "Docs");
    this.applyCollectionResultUI(isSchedule ? "Schedule" : "Docs");
    this.openStage(1);
    this.updateChainLinkBanner();
    window.scrollTo({ top: 0, behavior: "smooth" });
    showToast(`Linked Leg #${nextLegNum} (${isSchedule ? "Scheduled Pickup" : "Collection"}) ready — save to complete conversion`);
  },

  cancelEnquiryConversion() {
    const conv = this._pendingEnquiryConversion;
    this._pendingEnquiryConversion = null;
    if (conv && conv.enquiryTaskId) {
      this.loadTask(conv.enquiryTaskId, 2);
      showToast("Conversion cancelled — returned to Enquiry");
    } else {
      this.startNewTask(false);
    }
  },

  // =========================================================
  // UNIFIED EDIT PICKER (LEGS + EXTRA INLINE EVENTS)
  // =========================================================
  getEditableInlineEvents(linkedLegs) {
    const extras = [];
    linkedLegs.forEach((leg) => {
      const meta = this.getRelayMeta(leg);
      const evs = Array.isArray(meta.events) ? meta.events : [];
      let seenClosing = false;

      evs.forEach((ev, idx) => {
        if (!ev || !ev.outcome) return;
        const l = String(ev.outcome).toLowerCase();
        const isNote = l.includes("note logged");
        const isReturnCollected = l.includes("partial return") || l.includes("return collected") || l.includes("post-delivery");

        if (isNote || isReturnCollected || seenClosing) {
          extras.push({
            legTaskId: String(leg.Task_ID),
            legNum: this.getLegNumber(leg),
            eventIndex: idx,
            ev,
            leg
          });
        }

        if (
          l.includes("receipt submitted") ||
          l.includes("reported") ||
          l.includes("handed over") ||
          l.includes("returned to office") ||
          l.includes("returned to section")
        ) {
          seenClosing = true;
        }
      });
    });
    return extras;
  },

  toDateTimeLocalInput(iso) {
    if (!iso) return "";
    const str = String(iso).trim();
    if (/^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}/.test(str)) {
      return str.slice(0, 16).replace(" ", "T");
    }
    const d = new Date(str);
    if (isNaN(d.getTime())) return "";
    const pad = (n) => String(n).padStart(2, "0");
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
  },

  handleEditRequestFromReport() {
    const ctx = this._tdrContext;
    if (!ctx) return;
    const { linkedLegs, t } = ctx;
    const inlineExtras = this.getEditableInlineEvents(linkedLegs);

    if (linkedLegs.length <= 1 && inlineExtras.length === 0) {
      this.startEditFromReport(t.Task_ID);
      return;
    }

    // Multiple legs or extra inline events: let user pick what to edit
    this._tdrEditPickerOpen = true;
    this._tdrEditingEvent = null;
    this._tdrConfirmDeleteEvent = false;
    this._tdrLauncherOpen = false;
    this._tdrNoteFormOpen = false;
    this._tdrItemPickerMode = null;
    this.renderQuietLedgerBody();

    const bodyEl = document.getElementById("deliveryReportBody");
    if (bodyEl) bodyEl.scrollTop = bodyEl.scrollHeight;
  },

  startEditFromReport(taskId) {
    const activeBtn = document.querySelector("#view-delivery .sub-nav-btn.active");
    const activeSub = activeBtn ? (activeBtn.dataset.dsub || activeBtn.dataset.sub || "history") : "history";

    this._editingFromReportTaskId = this.inspectingTaskId;
    this._editingTargetTaskId = String(taskId);
    this._editingReturnSubView = activeSub;

    document.getElementById("deliveryReportModal").classList.add("hidden");
    this.loadTask(taskId, 1);
    this.updateChainLinkBanner();
    showToast("Editing task — use Cancel & Back to View to return");
  },

  cancelEditToReport() {
    const returnTaskId = this._editingFromReportTaskId;
    const returnSub = this._editingReturnSubView || "history";

    this._editingFromReportTaskId = null;
    this._editingTargetTaskId = null;
    this._editingReturnSubView = null;

    this.startNewTask(false);
    if (typeof this.switchSubView === "function") {
      this.switchSubView(returnSub);
    }
    if (returnTaskId) {
      this.openReportModal(returnTaskId);
    }
  },

  async saveInlineEventEdit() {
    const target = this._tdrEditingEvent;
    if (!target) return;
    const leg = AppStore.deliveries.find(x => String(x.Task_ID) === String(target.legTaskId));
    if (!leg) return;

    const meta = this.getRelayMeta(leg);
    if (!Array.isArray(meta.events) || !meta.events[target.eventIndex]) return;

    const outcome = (document.getElementById("tdrEditEvOutcome")?.value || "").trim();
    if (!outcome) {
      showToast("Action / outcome cannot be empty.");
      return;
    }

    const dtVal = (document.getElementById("tdrEditEvDt")?.value || "").trim();
    const officeVal = (document.getElementById("tdrEditEvOffice")?.value || "").trim();
    const personVal = (document.getElementById("tdrEditEvPerson")?.value || "").trim();
    const reasonVal = (document.getElementById("tdrEditEvReason")?.value || "").trim();
    const noteVal = (document.getElementById("tdrEditEvNote")?.value || "").trim();

    const ev = meta.events[target.eventIndex];
    ev.outcome = outcome;
    if (dtVal) ev.dt = dtVal;
    ev.office = officeVal;
    ev.receiver = personVal;
    ev.reason = reasonVal;
    ev.comments = noteVal;

    this.saveRelayMeta(leg, meta);
    this.upsertLocalTask(leg);
    await AppStore.pushAction("saveDelivery", leg);

    this._tdrEditingEvent = null;
    this._tdrEditPickerOpen = false;
    this._tdrConfirmDeleteEvent = false;
    this.renderQuietLedgerBody();
    this.renderActiveTasks();
    this.renderUnreportedTasks();
    this.renderHistory();
    showToast("Movement event updated ✓");
  },

  async deleteInlineEvent() {
    const target = this._tdrEditingEvent;
    if (!target) return;
    const leg = AppStore.deliveries.find(x => String(x.Task_ID) === String(target.legTaskId));
    if (!leg) return;

    const meta = this.getRelayMeta(leg);
    if (!Array.isArray(meta.events) || !meta.events[target.eventIndex]) return;

    meta.events.splice(target.eventIndex, 1);
    this.saveRelayMeta(leg, meta);
    this.upsertLocalTask(leg);
    await AppStore.pushAction("saveDelivery", leg);

    this._tdrEditingEvent = null;
    this._tdrEditPickerOpen = false;
    this._tdrConfirmDeleteEvent = false;
    this.renderQuietLedgerBody();
    this.renderActiveTasks();
    this.renderUnreportedTasks();
    this.renderHistory();
    showToast("Movement event deleted ✓");
  },

  // =========================================================
  // ESCAPE, DATE & OFFICE MAPPING HELPERS
  // =========================================================
  escapeReportHtml(str) {
    return String(str == null ? "" : str)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  },

  formatDurationLabel(startIso, endIso, prefix) {
    const startMs = DateTimeHelper.timestampMs(startIso, "");
    const endMs = endIso ? DateTimeHelper.timestampMs(endIso, "") : Date.now();
    if (!startMs || !endMs || endMs < startMs) return "";
    const days = Math.floor((endMs - startMs) / 86400000);
    return days <= 0 ? `${prefix}: Same day` : `${prefix}: ${days} day${days === 1 ? "" : "s"}`;
  },

  formatLedgerDateParts(iso) {
    const full = DateTimeHelper.formatShort(iso);
    if (!full) return { date: "—", time: "" };
    const parts = full.split(",");
    if (parts.length >= 2) {
      return { date: parts[0].trim(), time: parts.slice(1).join(",").trim() };
    }
    const spaceParts = full.split(" ");
    if (spaceParts.length >= 3) {
      return { date: spaceParts.slice(0, 2).join(" "), time: spaceParts.slice(2).join(" ") };
    }
    return { date: full, time: "" };
  },

  resolveEventOffice(ev, leg) {
    if (ev && ev.office && String(ev.office).trim()) {
      return String(ev.office).trim();
    }
    const myOffice = this.getMyOfficeName();
    const extOffice = (leg && leg.Office_Name) ? String(leg.Office_Name).trim() : "External Office";
    const label = String((ev && (ev.outcome || ev.label)) || "").toLowerCase();

    // External-office actions first
    if (
      label.includes("at office") ||
      label.includes("rejected") ||
      label.includes("not delivered") ||
      label.includes("not collected") ||
      label.includes("collected") ||
      (label.includes("pickup") && !label.includes("scheduled for pickup")) ||
      label.includes("nil visit") ||
      label.includes("visited office") ||
      label.includes("reply received") ||
      (label.includes("delivered") && !label.includes("not delivered"))
    ) {
      return extOffice;
    }

    // Internal-office actions
    if (
      label.includes("prepared") ||
      label.includes("forwarding planned") ||
      label.includes("scheduled for pickup") ||
      label.includes("enquiry logged") ||
      label.includes("receipt") ||
      label.includes("reported") ||
      label.includes("handed over") ||
      label.includes("returned to section") ||
      label.includes("returned to office") ||
      label.includes("held") ||
      label.includes("resumed") ||
      label.includes("re-queued") ||
      label.includes("replaced") ||
      label.includes("cancelled") ||
      label.includes("note logged")
    ) {
      return myOffice;
    }

    return extOffice;
  },

  getEventDotClass(label) {
    const l = String(label || "").toLowerCase();
    if (
      l.includes("rejected") ||
      l.includes("cancelled") ||
      l.includes("not delivered") ||
      l.includes("not collected") ||
      l.includes("no receipt") ||
      l.includes("closed")
    ) {
      return "bad";
    }
    if (
      l.includes("partial") ||
      l.includes("returned") ||
      l.includes("held") ||
      l.includes("objection") ||
      l.includes("note logged")
    ) {
      return "warn";
    }
    return "ok";
  },

  parseLegItems(leg) {
    let items = [];
    try { items = JSON.parse((leg && leg.Items_JSON) || "[]"); } catch (e) {}
    if (!Array.isArray(items) || !items.length) {
      if (leg && !this.isNilCollection(leg) && (leg.Direction || "Outward") !== "Enquiry") {
        items = [{
          nature: leg.Nature || "File",
          number: "",
          date: "",
          description: leg.Description || ""
        }];
      } else {
        items = [];
      }
    }
    return items;
  },

  formatSingleItemLine(it, fallbackNature) {
    const nat = (it && it.nature) || fallbackNature || "File";
    const num = (it && it.number) ? ` #${it.number}` : "";
    const dt = (it && it.date) ? this.formatItemDateDisplay(it.date) : "";
    const desc = (it && it.description) ? String(it.description).trim() : "";
    return `${nat}${num}${dt ? ` (${dt})` : ""}${desc ? ` — ${desc}` : ""}`;
  },

  buildChronologicalEvents(linkedLegs) {
    const allEvents = [];
    const myOffice = this.getMyOfficeName();

    linkedLegs.forEach((leg) => {
      const dir = leg.Direction || "Outward";
      const legNum = this.getLegNumber(leg);
      const isNil = this.isNilCollection(leg);

      if (isNil) {
        allEvents.push({
          dt: leg.Created_DateTime,
          action: "Nil Visit",
          office: leg.Office_Name || "External Office",
          actor: "",
          reason: "",
          note: leg.Description || "No documents to collect",
          method: "",
          legNum
        });
        return;
      }

      if (dir === "Enquiry") {
        let refList = [];
        try {
          const parsedRef = JSON.parse(leg.Items_JSON || "[]");
          if (Array.isArray(parsedRef)) {
            refList = parsedRef.filter(it => it && (String(it.number || "").trim() || String(it.date || "").trim() || String(it.description || "").trim()));
          }
        } catch (e) {}

        allEvents.push({
          dt: leg.Created_DateTime,
          action: "Enquiry Logged at",
          office: myOffice,
          actorLabel: "Enquirer",
          actor: leg.Enquirer_Name || "",
          reason: "",
          noteLabel: "Enquiry",
          note: leg.Enquiry_Text || "",
          refFiles: refList.map(it => this.formatSingleItemLine(it, "File")),
          method: "",
          legNum
        });
        if (leg.Reply_Text) {
          allEvents.push({
            dt: leg.Reply_DateTime,
            action: "Reply Received from",
            office: leg.Office_Name || "External Office",
            actorLabel: "Respondent",
            actor: leg.Respondent_Name || "",
            reason: "",
            noteLabel: "Reply",
            note: leg.Reply_Text,
            method: "",
            legNum
          });
        }
        if (leg.Report_Status === "Reported") {
          allEvents.push({
            dt: leg.Reported_DateTime,
            action: "Reported to",
            office: myOffice,
            actor: leg.Enquirer_Name || "",
            reason: "",
            note: leg.Stage2_Comments || "",
            method: leg.Report_Method || "Direct",
            legNum
          });
        } else if (String(leg.Report_Status || "").startsWith("Converted to Collection")) {
          allEvents.push({
            dt: leg.Reported_DateTime || leg.Reply_DateTime,
            action: "Converted to Collection",
            office: leg.Office_Name || "External Office",
            actor: "",
            reason: "",
            note: leg.Report_Status,
            method: "",
            legNum
          });
        }
        this.getMovementChain(leg).filter(e => e && e.outcome === "Note Logged").forEach(ev => {
          allEvents.push({
            dt: ev.dt,
            action: ev.outcome,
            office: this.resolveEventOffice(ev, leg),
            actor: ev.receiver || "",
            reason: ev.reason || "",
            note: ev.comments || "",
            method: ev.method || "",
            legNum
          });
        });
        return;
      }

      if (dir === "Round-Trip") {
        allEvents.push({
          dt: leg.Created_DateTime,
          action: "Prepared for Round-Trip",
          office: myOffice,
          actor: leg.File_Given_By ? `Given by ${leg.File_Given_By}` : "",
          reason: "",
          note: "",
          method: "",
          legNum
        });
        let stops = [];
        try {
          const parsed = JSON.parse(leg.RoundTrip_Stops_JSON || "[]");
          if (Array.isArray(parsed)) stops = parsed.filter(s => s && s.office);
        } catch (e) {}
        stops.forEach((s) => {
          allEvents.push({
            dt: s.dt,
            action: s.action || "Visited Office",
            office: s.office,
            actor: [s.designation, s.section].filter(Boolean).join(" • "),
            reason: "",
            note: "",
            method: "",
            legNum
          });
        });
        if (leg.Delivery_Status === "Returned" || leg.Stage2_Receiver_Name) {
          const recNote = leg.Receipt_Given === "Yes"
            ? `Receipt received by ${leg.Receiver_Name || "Staff"}`
            : leg.Receipt_Given === "Not Required"
              ? `Reported verbally to ${leg.Receiver_Name || "Staff"}`
              : leg.Receipt_No_Reason ? `No receipt: ${leg.Receipt_No_Reason}` : "";
          allEvents.push({
            dt: leg.Reported_DateTime,
            action: "Returned to Office",
            office: myOffice,
            actor: leg.Stage2_Receiver_Name || "",
            reason: "",
            note: [recNote, leg.Stage2_Comments].filter(Boolean).join(" • "),
            method: "",
            legNum
          });
        }
        return;
      }

      // Standard Outward / Inward
      const formatDisplayAction = (rawAction) => {
        const s = String(rawAction || "").trim();
        if (s === "Collected from Office") return "Collected from";
        if (s === "Handed Over to Section") return "Handed Over Collection to";
        if (s === "Receipt Submitted") return "Handed Over Receipt to";
        return s;
      };
      const legFiles = (dir === "Inward" && !this.isNilCollection(leg))
        ? this.parseLegItems(leg).map(it => this.formatSingleItemLine(it, leg.Nature))
        : [];
      const stored = this.getMovementChain(leg).filter(e => e && e.outcome);
      if (stored.length) {
        stored.forEach((ev) => {
          const dispAction = formatDisplayAction(ev.outcome);
          const low = dispAction.toLowerCase();
          const isColStep = dir === "Inward" && low.includes("collected") && !low.includes("not collected");
          allEvents.push({
            dt: ev.dt,
            action: dispAction,
            office: this.resolveEventOffice(ev, leg),
            actor: ev.receiver || "",
            reason: ev.reason || "",
            note: ev.comments || "",
            method: ev.method || "",
            collectedFiles: isColStep ? legFiles : null,
            itemsBreakdown: Array.isArray(ev.items) ? ev.items : null,
            legNum
          });
        });
        // Safety net: if an Inward leg is Delivered but handover event wasn't appended, show it
        if (dir === "Inward" && leg.Delivery_Status === "Delivered") {
          const hasHandover = stored.some(e => String(e.outcome || "").toLowerCase().includes("handed over"));
          if (!hasHandover && (leg.Completed_DateTime || leg.Stage2_Receiver_Name)) {
            allEvents.push({
              dt: leg.Completed_DateTime,
              action: "Handed Over Collection to",
              office: myOffice,
              actor: leg.Stage2_Receiver_Name || "",
              reason: "",
              note: leg.Stage2_Comments || "",
              method: "",
              legNum
            });
          }
        }
      } else {
        if (dir === "Inward") {
          allEvents.push({
            dt: leg.Created_DateTime,
            action: this.isScheduledPickup(leg) ? "Scheduled for Pickup" : "Collected from",
            office: this.isScheduledPickup(leg) ? myOffice : (leg.Office_Name || "External Office"),
            actor: "",
            reason: leg.Not_Delivered_Reason || "",
            note: "",
            method: "",
            collectedFiles: this.isScheduledPickup(leg) ? null : legFiles,
            legNum
          });
          if (leg.Completed_DateTime || leg.Stage2_Receiver_Name) {
            allEvents.push({
              dt: leg.Completed_DateTime,
              action: "Handed Over Collection to",
              office: myOffice,
              actor: leg.Stage2_Receiver_Name || "",
              reason: "",
              note: leg.Stage2_Comments || "",
              method: "",
              legNum
            });
          }
        } else {
          allEvents.push({
            dt: leg.Created_DateTime,
            action: "Prepared for Delivery",
            office: myOffice,
            actor: leg.Section || "",
            reason: "",
            note: "",
            method: "",
            legNum
          });
          if (leg.Completed_DateTime || leg.Delivery_Status) {
            allEvents.push({
              dt: leg.Completed_DateTime,
              action: leg.Delivery_Status === "Returned" ? "Returned / Rejected at Office" : (leg.Delivery_Status || "Delivered"),
              office: leg.Office_Name || "External Office",
              actor: leg.Stage2_Receiver_Name || "",
              reason: leg.Not_Delivered_Reason || "",
              note: leg.Stage2_Comments || "",
              method: "",
              legNum
            });
          }
          if (leg.Receipt_Given) {
            const repAction = leg.Receipt_Given === "Yes"
              ? "Handed Over Receipt to"
              : leg.Receipt_Given === "Not Required"
                ? "Reported (Verbal)"
                : "Reported (No Receipt)";
            allEvents.push({
              dt: leg.Reported_DateTime,
              action: repAction,
              office: myOffice,
              actor: (leg.Receipt_Given === "Yes" || leg.Receipt_Given === "Not Required") ? (leg.Receiver_Name || "") : "",
              reason: leg.Receipt_Given === "No" ? (leg.Receipt_No_Reason || "") : "",
              note: "",
              method: "",
              legNum
            });
          }
        }
        if (this.isCancelledTask(leg)) {
          allEvents.push({
            dt: leg.Reported_DateTime || leg.Created_DateTime,
            action: "Cancelled",
            office: myOffice,
            actor: "",
            reason: leg.Not_Delivered_Reason || "Cancelled",
            note: "",
            method: "",
            legNum
          });
        }
      }
    });

    allEvents.forEach((ev, i) => { ev._seq = i; });
    allEvents.sort((a, b) => {
      const ta = DateTimeHelper.timestampMs(a.dt, "");
      const tb = DateTimeHelper.timestampMs(b.dt, "");
      if (ta && tb && ta !== tb) return ta - tb;
      return a._seq - b._seq;
    });

    return allEvents;
  },

  computeQuietStatus(latestLeg, events) {
    const myOffice = this.getMyOfficeName();
    const lastEv = (Array.isArray(events) && events.length) ? events[events.length - 1] : null;

    if (lastEv && lastEv.action) {
      const action = String(lastEv.action).trim();
      const l = action.toLowerCase();

      if (l.includes("cancelled")) {
        return { label: "Cancelled", dot: "bad", promptText: "This task is Cancelled. Add another movement?" };
      }
      if (l.includes("returned & closed") || l.includes("closed")) {
        return { label: "Returned & Closed", dot: "bad", promptText: "This task is marked Returned & Closed. Add another movement?" };
      }
      if (
        l.includes("receipt submitted") ||
        l.includes("reported") ||
        l.includes("handed over") ||
        l.includes("returned to office") ||
        l.includes("returned to section") ||
        l.includes("nil visit")
      ) {
        return { label: "Reported", dot: "ok", promptText: "This task is already Reported. Add another movement?" };
      }
      if (l.includes("collected")) {
        return {
          label: "Pending Handover",
          dot: "warn",
          promptText: `Last movement: ${action} (pending handover to ${myOffice}). Add next movement?`
        };
      }
      if (l.includes("delivered") && !l.includes("not delivered")) {
        return {
          label: "Delivered",
          dot: "ok",
          promptText: `Last movement: ${action} (receipt/reporting pending). Add next movement?`
        };
      }
      if (l.includes("rejected") || l.includes("not delivered") || l.includes("not collected") || l.includes("returned")) {
        return {
          label: "Action Needed",
          dot: "bad",
          promptText: `Last movement: ${action}. Schedule follow-up or add movement?`
        };
      }
      if (l.includes("held")) {
        return {
          label: "Held for Correction",
          dot: "warn",
          promptText: `Last movement: ${action}. Ready to schedule next movement?`
        };
      }
      if (l.includes("note logged")) {
        return {
          label: "Follow-up Open",
          dot: "warn",
          promptText: "Last movement: Note Logged. Schedule a follow-up movement?"
        };
      }
      if (l.includes("reply received")) {
        return {
          label: "Reply Received",
          dot: "ok",
          promptText: "Last movement: Reply Received. Add next movement?"
        };
      }
      return {
        label: "Scheduled",
        dot: "ok",
        promptText: `Last movement: ${action}. Chain a follow-up movement or add a note?`
      };
    }

    if (this.isCancelledTask(latestLeg)) return { label: "Cancelled", dot: "bad", promptText: "This task is Cancelled. Add another movement?" };
    if (this.isCompletedLifecycle(latestLeg)) return { label: "Reported", dot: "ok", promptText: "This task is already Reported. Add another movement?" };
    return { label: "Scheduled", dot: "ok", promptText: "Chain a follow-up task or add a note?" };
  },

  buildFlowHeadline(linkedLegs) {
    if (!linkedLegs.length) return "Task";
    const labels = [];
    linkedLegs.forEach((leg) => {
      const dir = leg.Direction || "Outward";
      const meta = this.getRelayMeta(leg);
      let tag = "Delivery";
      if (this.isNilCollection(leg)) tag = "Nil Visit";
      else if (dir === "Enquiry") tag = "Enquiry";
      else if (dir === "Round-Trip") tag = "Round-Trip";
      else if (dir === "Inward") tag = this.isReturnCollection(leg) ? "Return Collection" : "Collection";
      else if (meta.isForward) tag = "Forward";
      else tag = "Delivery";

      if (labels[labels.length - 1] !== tag) labels.push(tag);
    });
    return labels.join(" → ");
  },

  buildRouteSummary(linkedLegs) {
    const myOffice = this.getMyOfficeName();
    const first = linkedLegs[0];
    if (!first) return myOffice;
    const dir = first.Direction || "Outward";

    if (dir === "Round-Trip") {
      let stops = [];
      try {
        const parsed = JSON.parse(first.RoundTrip_Stops_JSON || "[]");
        if (Array.isArray(parsed)) stops = parsed.map(s => s.office).filter(Boolean);
      } catch (e) {}
      if (stops.length) return `${myOffice} → ${stops.join(" → ")} → ${myOffice}`;
      return `${myOffice} → Round-Trip`;
    }

    const offices = [];
    linkedLegs.forEach((leg) => {
      const lDir = leg.Direction || "Outward";
      const off = String(leg.Office_Name || "").trim();
      if (!off) return;
      if (lDir === "Inward") {
        if (offices[offices.length - 1] !== off) offices.push(off);
        if (offices[offices.length - 1] !== myOffice) offices.push(myOffice);
      } else {
        if (!offices.length) offices.push(myOffice);
        if (offices[offices.length - 1] !== off) offices.push(off);
      }
    });

    if (!offices.length) return myOffice;
    return offices.join(" → ");
  },

  parseEnquiryQuestions(leg) {
    if (!leg) return [];
    let list = [];
    try {
      const parsed = JSON.parse(leg.Enquiries_JSON || "[]");
      if (Array.isArray(parsed)) {
        list = parsed
          .map(q => (typeof q === "string" ? q : (q && q.question) || ""))
          .map(s => String(s).trim())
          .filter(Boolean);
      }
    } catch (e) {}
    if (!list.length && leg.Enquiry_Text && String(leg.Enquiry_Text).trim()) {
      list = [String(leg.Enquiry_Text).trim()];
    }
    return list;
  },

  buildFileSummaryText(latestLeg) {
    const dir = latestLeg.Direction || "Outward";
    if (this.isNilCollection(latestLeg)) {
      return "No file";
    }
    if (dir === "Enquiry") {
      const questions = this.parseEnquiryQuestions(latestLeg);
      if (questions.length > 1) {
        return `${questions.length} Enquiries`;
      }
      return questions[0] || "Enquiry";
    }
    const items = this.parseLegItems(latestLeg);
    if (items.length > 1) {
      const nat = latestLeg.Nature || items[0].nature || "Files";
      return `${items.length} ${nat}${nat.endsWith("s") ? "" : "s"}`;
    }
    if (items.length === 1) {
      return this.formatSingleItemLine(items[0], latestLeg.Nature);
    }
    return latestLeg.Items_Summary || latestLeg.Nature || "File";
  },

  // =========================================================
  // OPEN QUIET LEDGER REPORT MODAL
  // =========================================================
  openReportModal(taskId) {
    this.initReportEnhancements();
    const t = AppStore.deliveries.find(x => String(x.Task_ID) === String(taskId));
    if (!t) return;

    this.inspectingTaskId = taskId;
    this._tdrExpandedSteps = new Set();
    this._tdrLauncherOpen = false;
    this._tdrNoteFormOpen = false;
    this._tdrItemPickerMode = null;
    this._tdrEditPickerOpen = false;
    this._tdrEditingEvent = null;
    this._tdrConfirmDeleteEvent = false;

    const dir = t.Direction || "Outward";
    const linkedLegs = (dir === "Outward" || dir === "Inward" || dir === "Enquiry") ? this.getLinkedRelayLegs(t) : [t];
    const originLeg = linkedLegs[0] || t;
    const latestLeg = linkedLegs[linkedLegs.length - 1] || t;
    this.latestLegTaskId = latestLeg.Task_ID;

    this._tdrContext = { t, linkedLegs, originLeg, latestLeg };
    this.renderQuietLedgerBody();

    // Hide legacy action boxes so the modal stays uncluttered
    ["deliveryLifecycleActionBox", "resumeHeldFileBox", "continueRelayBox", "postDeliveryReturnBox", "deliveryEditWarningBox", "deliveryDeleteWarningBox"].forEach(id => {
      const el = document.getElementById(id);
      if (el) el.classList.add("hidden");
    });

    const isMultiLeg = linkedLegs.length > 1;
    const curLegNum = this.getLegNumber(t);
    const editBtn = document.getElementById("btnRequestEditHistory");
    const delBtn = document.getElementById("btnRequestDeleteHistory");
    if (editBtn) editBtn.textContent = isMultiLeg ? "✎ Edit Leg" : "✎ Edit";
    if (delBtn) delBtn.textContent = isMultiLeg ? `🗑 Delete Leg #${curLegNum}` : "🗑 Delete";

    const idLbl = document.getElementById("tdrTaskIdLabel");
    if (idLbl) idLbl.textContent = t.Task_ID;

    const footer = document.getElementById("deliveryReportFooter");
    if (footer) footer.classList.remove("hidden");
    document.getElementById("deliveryReportModal").classList.remove("hidden");
  },

  renderQuietLedgerBody() {
    const ctx = this._tdrContext;
    if (!ctx) return;
    const { t, linkedLegs, originLeg, latestLeg } = ctx;
    const originDir = originLeg.Direction || "Outward";
    const events = this.buildChronologicalEvents(linkedLegs);
    const status = this.computeQuietStatus(latestLeg, events);
    const flowTitle = this.buildFlowHeadline(linkedLegs);
    const routeText = this.buildRouteSummary(linkedLegs);
    const fileText = this.buildFileSummaryText(latestLeg);
    const startedText = DateTimeHelper.formatShort(originLeg.Created_DateTime) || "—";
    const items = this.parseLegItems(latestLeg);
    const isEnquiryRow = (latestLeg.Direction || "Outward") === "Enquiry";
    const metaSubjectLabel = isEnquiryRow ? "Enquiry" : "File";
    const enquiryQuestions = isEnquiryRow ? this.parseEnquiryQuestions(latestLeg) : [];

    let enqRefItems = [];
    if (isEnquiryRow) {
      try {
        const parsedRef = JSON.parse(latestLeg.Items_JSON || "[]");
        if (Array.isArray(parsedRef)) {
          enqRefItems = parsedRef.filter(it => it && (String(it.number || "").trim() || String(it.date || "").trim() || String(it.description || "").trim()));
        }
      } catch (e) {}
    }

    // Build complete plain-text summary (including full file / enquiry details)
    const plainLines = [
      `${originDir} • ${status.label} — ${flowTitle}`,
      `Route: ${routeText}`,
      `${metaSubjectLabel}: ${fileText}`
    ];
    if (isEnquiryRow && enquiryQuestions.length > 1) {
      enquiryQuestions.forEach((q, i) => {
        plainLines.push(`  ${i + 1}. ${q}`);
      });
    } else if (!isEnquiryRow && items.length > 1) {
      items.forEach((it, i) => {
        plainLines.push(`  ${i + 1}. ${this.formatSingleItemLine(it, latestLeg.Nature)}`);
      });
    }
    if (isEnquiryRow && enqRefItems.length) {
      if (enqRefItems.length === 1) {
        plainLines.push(`Ref. File: ${this.formatSingleItemLine(enqRefItems[0], "File")}`);
      } else {
        plainLines.push(`Ref. File: ${enqRefItems.length} Files`);
        enqRefItems.forEach((it, i) => {
          plainLines.push(`  ${i + 1}. ${this.formatSingleItemLine(it, "File")}`);
        });
      }
    }
    if (latestLeg.Direction === "Round-Trip" && latestLeg.RoundTrip_Purpose) {
      plainLines.push(`Purpose: ${latestLeg.RoundTrip_Purpose}`);
    }
    plainLines.push(`Started: ${startedText}`);
    plainLines.push("");
    plainLines.push("Movement Log:");
    events.forEach(ev => {
      const dtStr = DateTimeHelper.formatShort(ev.dt) || "—";
      plainLines.push(`• ${dtStr} | ${ev.action} ${ev.office}${ev.actor ? " (" + ev.actor + ")" : ""}${ev.reason ? " [Reason: " + ev.reason + "]" : ""}${ev.note ? " — " + ev.note : ""}`);
    });
    this.lastReportPlainText = plainLines.join("\n");

    // Render Movement Rows
    const ledgerRowsHTML = events.map((ev, idx) => {
      const { date, time } = this.formatLedgerDateParts(ev.dt);
      const dotClass = this.getEventDotClass(ev.action);
      const isExpanded = this._tdrExpandedSteps.has(idx);
      const isLast = idx === events.length - 1;

      const detailParts = [];
      const actorKey = ev.actorLabel || "Person";
      const noteKey = ev.noteLabel || "Notes";
      if (ev.actor) detailParts.push(`<div><span class="tdr-detail-k">${this.escapeReportHtml(actorKey)}:</span> ${this.escapeReportHtml(ev.actor)}</div>`);
      if (ev.method) detailParts.push(`<div><span class="tdr-detail-k">Method:</span> ${this.escapeReportHtml(ev.method)}</div>`);
      if (ev.reason) detailParts.push(`<div style="color:#b91c1c;"><span class="tdr-detail-k">Reason:</span> ${this.escapeReportHtml(ev.reason)}</div>`);
      if (ev.note) detailParts.push(`<div><span class="tdr-detail-k">${this.escapeReportHtml(noteKey)}:</span> ${this.escapeReportHtml(ev.note)}</div>`);
      if (ev.refFiles && ev.refFiles.length) {
        detailParts.push(`<div><span class="tdr-detail-k">Ref. File:</span> ${this.escapeReportHtml(ev.refFiles.join(", "))}</div>`);
      }
      if (ev.collectedFiles && ev.collectedFiles.length) {
        detailParts.push(`<div><span class="tdr-detail-k">Files:</span> ${this.escapeReportHtml(ev.collectedFiles.join(", "))}</div>`);
      }
      if (ev.itemsBreakdown && ev.itemsBreakdown.length) {
        detailParts.push(
          `<div class="tdr-detail-items">${ev.itemsBreakdown.map(it =>
            `<span class="tdr-pill ${it.status === "Rejected" ? "bad" : it.status === "Returned" ? "warn" : "ok"}">${this.escapeReportHtml(it.label)} · ${this.escapeReportHtml(it.status)}</span>`
          ).join("")}</div>`
        );
      }
      if (!detailParts.length) {
        detailParts.push(`<div class="muted small">No additional notes recorded for this step.</div>`);
      }

      return `
        <div class="tdr-step ${isLast ? "is-last" : ""}">
          <div class="tdr-step-date">
            <div class="tdr-date-main">${this.escapeReportHtml(date)}</div>
            ${time ? `<div class="tdr-date-sub">${this.escapeReportHtml(time)}</div>` : ""}
          </div>
          <div class="tdr-step-rail">
            <span class="tdr-dot ${dotClass}"></span>
            ${isLast ? "" : `<span class="tdr-step-line"></span>`}
          </div>
          <div class="tdr-ledger-body">
            <div class="tdr-step-header">
              <div class="tdr-step-summary">
                <strong class="tdr-step-action">${this.escapeReportHtml(ev.action)}</strong>
                <span class="tdr-step-office">${this.escapeReportHtml(ev.office)}</span>
              </div>
              <button type="button" class="tdr-toggle-btn" data-tdr-toggle="${idx}">
                ${isExpanded ? "Hide −" : "Details +"}
              </button>
            </div>
            ${isExpanded ? `<div class="tdr-step-details">${detailParts.join("")}</div>` : ""}
          </div>
        </div>
      `;
    }).join("");

    // Render File Items or Multi-Enquiry Breakdown (when > 1 entry)
    const fileItemsListHTML = (isEnquiryRow && enquiryQuestions.length > 1)
      ? `<div class="tdr-file-sublist">${enquiryQuestions.map((q, i) =>
          `<div>${i + 1}. ${this.escapeReportHtml(q)}</div>`
        ).join("")}</div>`
      : (!isEnquiryRow && items.length > 1)
        ? `<div class="tdr-file-sublist">${items.map((it, i) => {
            const nat = it.nature || latestLeg.Nature || "File";
            const num = it.number ? ` #${it.number}` : "";
            const dt = this.formatItemDateDisplay(it.date);
            return `<div>${i + 1}. <strong>${this.escapeReportHtml(nat + num)}</strong>${dt ? ` (${this.escapeReportHtml(dt)})` : ""}${it.description ? ` — ${this.escapeReportHtml(it.description)}` : ""}</div>`;
          }).join("")}</div>`
        : "";

    // Render Bottom Interactive Box (Inline Event Editor OR Unified Edit Picker OR Add Movement Launcher)
    let launcherHTML = "";
    if (this._tdrEditingEvent) {
      const target = this._tdrEditingEvent;
      const leg = AppStore.deliveries.find(x => String(x.Task_ID) === String(target.legTaskId));
      const meta = leg ? this.getRelayMeta(leg) : { events: [] };
      const ev = (meta.events && meta.events[target.eventIndex]) || {};
      const resolvedOffice = this.resolveEventOffice(ev, leg);
      const dtVal = this.toDateTimeLocalInput(ev.dt);

      const deleteZoneHTML = this._tdrConfirmDeleteEvent
        ? `<div class="row-between mt-8" style="background:#fef2f2; border:1px solid #fecaca; border-radius:8px; padding:7px 10px;">
             <span class="small" style="color:#b91c1c; font-weight:700;">Delete this movement event?</span>
             <div class="row-gap">
               <button type="button" class="tdr-btn-primary" style="background:#dc2626;" data-tdr-action="CONFIRM_DELETE_INLINE_EVENT">Yes, Delete</button>
               <button type="button" class="tdr-btn-ghost" data-tdr-action="CANCEL_DELETE_INLINE_EVENT">No</button>
             </div>
           </div>`
        : `<div class="row-gap mt-8">
             <button type="button" class="tdr-btn-primary" style="flex:1;" data-tdr-action="SAVE_INLINE_EVENT">Save Event</button>
             <button type="button" class="tdr-btn-ghost" style="color:#b91c1c; border-color:#fca5a5;" data-tdr-action="ASK_DELETE_INLINE_EVENT">🗑 Delete</button>
             <button type="button" class="tdr-btn-ghost" data-tdr-action="CLOSE_INLINE_EVENT">Back</button>
           </div>`;

      launcherHTML = `
        <div class="tdr-launcher-card" style="background:#fffbeb; border-color:#fde68a;">
          <div class="row-between mb-6">
            <strong class="small" style="color:#92400e;">✎ Edit Movement Event</strong>
            <button type="button" class="tdr-link-btn" data-tdr-action="CLOSE_INLINE_EVENT">Back</button>
          </div>
          <div class="form-group" style="margin-top:4px;">
            <label class="small">Action / Outcome</label>
            <input type="text" id="tdrEditEvOutcome" value="${this.escapeReportHtml(ev.outcome || "")}" />
          </div>
          <div class="row-gap mt-6" style="align-items:flex-end;">
            <div style="flex:1;">
              <label class="small">Date &amp; Time</label>
              <input type="datetime-local" id="tdrEditEvDt" value="${this.escapeReportHtml(dtVal)}" />
            </div>
            <div style="flex:1;">
              <label class="small">Office</label>
              <input type="text" id="tdrEditEvOffice" value="${this.escapeReportHtml(resolvedOffice)}" />
            </div>
          </div>
          <div class="row-gap mt-6">
            <div style="flex:1;">
              <label class="small">Person</label>
              <input type="text" id="tdrEditEvPerson" value="${this.escapeReportHtml(ev.receiver || "")}" placeholder="Optional" />
            </div>
            <div style="flex:1;">
              <label class="small">Reason</label>
              <input type="text" id="tdrEditEvReason" value="${this.escapeReportHtml(ev.reason || "")}" placeholder="Optional" />
            </div>
          </div>
          <div class="form-group mt-6">
            <label class="small">Notes</label>
            <textarea id="tdrEditEvNote" rows="2" placeholder="Optional notes...">${this.escapeReportHtml(ev.comments || "")}</textarea>
          </div>
          ${deleteZoneHTML}
        </div>
      `;
    } else if (this._tdrEditPickerOpen) {
      const inlineExtras = this.getEditableInlineEvents(linkedLegs);
      launcherHTML = `
        <div class="tdr-launcher-card" style="background:#fffbeb; border-color:#fde68a;">
          <div class="row-between mb-6">
            <strong class="small" style="color:#92400e;">✎ What do you want to edit?</strong>
            <button type="button" class="tdr-link-btn" data-tdr-action="CLOSE_EDIT_PICKER">Cancel</button>
          </div>
          <div class="tdr-picker-list">
            ${linkedLegs.map(leg => {
              const lNum = this.getLegNumber(leg);
              const meta = this.getRelayMeta(leg);
              const lDir = leg.Direction || "Outward";
              const typeLbl = lDir === "Inward" ? "Collection" : lDir === "Enquiry" ? "Enquiry" : lDir === "Round-Trip" ? "Round-Trip" : (meta.isForward ? "Forward" : "Delivery");
              const dtLbl = DateTimeHelper.formatShort(leg.Created_DateTime) || "";
              return `
                <button type="button" class="tdr-launch-btn" style="display:flex; justify-content:space-between; align-items:center; gap:8px;" data-tdr-edit-leg="${this.escapeReportHtml(leg.Task_ID)}">
                  <span><strong>Leg #${lNum}</strong> • ${this.escapeReportHtml(typeLbl)} — ${this.escapeReportHtml(leg.Office_Name || "Office")}</span>
                  <span class="small muted" style="font-weight:500;">${this.escapeReportHtml(dtLbl)}</span>
                </button>
              `;
            }).join("")}
            ${inlineExtras.map(ex => {
              const dtLbl = DateTimeHelper.formatShort(ex.ev.dt) || "";
              const offLbl = this.resolveEventOffice(ex.ev, ex.leg);
              return `
                <button type="button" class="tdr-launch-btn is-note" style="display:flex; justify-content:space-between; align-items:center; gap:8px;" data-tdr-edit-event-leg="${this.escapeReportHtml(ex.legTaskId)}" data-tdr-edit-event-idx="${ex.eventIndex}">
                  <span><strong>Event</strong> • ${this.escapeReportHtml(ex.ev.outcome)} — ${this.escapeReportHtml(offLbl)}</span>
                  <span class="small muted" style="font-weight:500;">${this.escapeReportHtml(dtLbl)}</span>
                </button>
              `;
            }).join("")}
          </div>
        </div>
      `;
    } else if (!this._tdrLauncherOpen) {
      launcherHTML = `
        <div class="tdr-confirm-bar">
          <span class="tdr-confirm-text">${this.escapeReportHtml(status.promptText)}</span>
          <button type="button" class="tdr-btn-primary" data-tdr-action="OPEN_LAUNCHER">Add Movement</button>
        </div>
      `;
    } else if (this._tdrNoteFormOpen) {
      launcherHTML = `
        <div class="tdr-launcher-card">
          <div class="row-between mb-6">
            <strong class="small" style="color:#0f172a;">📝 Add Quick Note / Call Update</strong>
            <button type="button" class="tdr-link-btn" data-tdr-action="CLOSE_NOTE">Back</button>
          </div>
          <textarea id="tdrQuickNoteText" rows="2" placeholder="e.g. Treasury called: Bill #3 rejected due to head of account mismatch..."></textarea>
          <div class="chip-wrap mt-6" id="tdrQuickNoteMethods">
            <button type="button" class="smart-chip" data-tdr-note-method="Phone Call">Phone Call</button>
            <button type="button" class="smart-chip" data-tdr-note-method="WhatsApp">WhatsApp</button>
            <button type="button" class="smart-chip" data-tdr-note-method="Direct">Direct</button>
            <button type="button" class="smart-chip" data-tdr-note-method="Portal Check">Portal Check</button>
          </div>
          <input type="hidden" id="tdrQuickNoteMethodVal" value="" />
          <div class="row-gap mt-8">
            <button type="button" class="tdr-btn-primary" style="flex:1;" data-tdr-action="SAVE_NOTE">Save Note</button>
            <button type="button" class="tdr-btn-ghost" data-tdr-action="CLOSE_LAUNCHER">Cancel</button>
          </div>
        </div>
      `;
    } else if (this._tdrItemPickerMode) {
      const modeLabel = this._tdrItemPickerMode === "Forward" ? "Forward" : "Collection";
      launcherHTML = `
        <div class="tdr-launcher-card">
          <div class="row-between mb-6">
            <strong class="small" style="color:#0f172a;">Select items for ${this.escapeReportHtml(modeLabel)}</strong>
            <button type="button" class="tdr-link-btn" data-tdr-action="CLOSE_PICKER">Back</button>
          </div>
          <div class="tdr-picker-list">
            ${items.map((it, idx) => {
              const nat = it.nature || latestLeg.Nature || "File";
              const num = it.number ? ` #${it.number}` : ` (${idx + 1})`;
              return `
                <label class="tdr-picker-item">
                  <input type="checkbox" class="tdr-pick-chk" value="${idx}" checked />
                  <span><strong>${this.escapeReportHtml(nat + num)}</strong>${it.description ? ` — ${this.escapeReportHtml(it.description)}` : ""}</span>
                </label>
              `;
            }).join("")}
          </div>
          <input type="text" id="tdrPickerReason" class="mt-6" placeholder="Optional note / rejection reason..." />
          <div class="row-gap mt-8">
            <button type="button" class="tdr-btn-primary" style="flex:1;" data-tdr-action="CONFIRM_PICKER">Continue to Scheduling →</button>
            <button type="button" class="tdr-btn-ghost" data-tdr-action="CLOSE_LAUNCHER">Cancel</button>
          </div>
        </div>
      `;
    } else {
      launcherHTML = `
        <div class="tdr-launcher-card">
          <div class="row-between mb-6">
            <strong class="small" style="color:#0f172a;">Schedule Next Task</strong>
            <button type="button" class="tdr-link-btn" data-tdr-action="CLOSE_LAUNCHER">Cancel</button>
          </div>
          <div class="tdr-launcher-grid">
            <button type="button" class="tdr-launch-btn" data-tdr-launch="Delivery">📤 Delivery</button>
            <button type="button" class="tdr-launch-btn" data-tdr-launch="Forward">↪️ Forward</button>
            <button type="button" class="tdr-launch-btn" data-tdr-launch="Collection">📥 Collection</button>
            <button type="button" class="tdr-launch-btn" data-tdr-launch="Enquiry">🔍 Enquiry</button>
            <button type="button" class="tdr-launch-btn" data-tdr-launch="Round-Trip">🔄 Round-Trip</button>
            <button type="button" class="tdr-launch-btn is-note" data-tdr-action="OPEN_NOTE">📝 Add Note</button>
          </div>
        </div>
      `;
    }

    // Leg Switcher (shown when multi-leg)
    const legSwitcherHTML = linkedLegs.length > 1
      ? `<div class="tdr-leg-bar">
          <span class="small muted">Legs:</span>
          ${linkedLegs.map(leg => {
            const active = String(leg.Task_ID) === String(t.Task_ID);
            return `<button type="button" class="tdr-leg-pill ${active ? "active" : ""}" data-inspect-dtask="${this.escapeReportHtml(leg.Task_ID)}">Leg #${this.getLegNumber(leg)}</button>`;
          }).join("")}
        </div>`
      : "";

    const enqRefRowHTML = (isEnquiryRow && enqRefItems.length)
      ? `<div class="tdr-meta-row">
          <span class="tdr-meta-label">Ref. File</span>
          <span class="tdr-meta-val">${
            enqRefItems.length === 1
              ? this.escapeReportHtml(this.formatSingleItemLine(enqRefItems[0], "File"))
              : `${enqRefItems.length} Files<div class="tdr-file-sublist">${enqRefItems.map((it, i) =>
                  `<div>${i + 1}. ${this.escapeReportHtml(this.formatSingleItemLine(it, "File"))}</div>`
                ).join("")}</div>`
          }</span>
        </div>`
      : "";

    const bodyEl = document.getElementById("deliveryReportBody");
    bodyEl.innerHTML = `
      <div class="tdr-sheet">
        <div class="tdr-header">
          <div class="tdr-eyebrow">
            <span class="tdr-dot ${status.dot}"></span>
            <span>${this.escapeReportHtml(originDir)} • ${this.escapeReportHtml(status.label)}</span>
          </div>
          <h4 class="tdr-headline">${this.escapeReportHtml(flowTitle)}</h4>
        </div>

        <div class="tdr-meta">
          <div class="tdr-meta-row">
            <span class="tdr-meta-label">Route</span>
            <span class="tdr-meta-val">${this.escapeReportHtml(routeText)}</span>
          </div>
          <div class="tdr-meta-row">
            <span class="tdr-meta-label">${metaSubjectLabel}</span>
            <span class="tdr-meta-val">${this.escapeReportHtml(fileText)}${fileItemsListHTML}</span>
          </div>
          ${enqRefRowHTML}
          <div class="tdr-meta-row">
            <span class="tdr-meta-label">Started</span>
            <span class="tdr-meta-val">${this.escapeReportHtml(startedText)}</span>
          </div>
          ${(() => {
            const sum = this.getTaskScanSummary(t);
            if (!sum.totalScans) return "";
            const lbl = sum.pendingFiles > 0
              ? `${sum.scannedFiles} file(s) • ${sum.pendingFiles} pending`
              : `${sum.totalScans} page(s) across ${sum.scannedFiles} file(s)`;
            const btnText = sum.pendingFiles > 0 ? "Review Scans" : "View Scans";
            return `<div class="tdr-meta-row no-print"><span class="tdr-meta-label">Scans</span><span class="tdr-meta-val" style="display:flex; align-items:center; justify-content:space-between; gap:8px; flex-wrap:wrap;"><span>${this.escapeReportHtml(lbl)}</span><button type="button" class="btn-mini accent" data-open-docscans="${this.escapeReportHtml(t.Task_ID)}">${btnText}</button></span></div>`;
          })()}
        </div>

        ${legSwitcherHTML}

        <div class="tdr-section-label">Movement Log</div>
        <div class="tdr-ledger">
          ${ledgerRowsHTML}
        </div>

        <div class="tdr-launcher-wrap no-print">
          ${launcherHTML}
        </div>
      </div>
    `;
  },

  async handleReportBodyClick(e) {
    const scanBtn = e.target.closest("[data-open-docscans]");
    if (scanBtn && window.DocCapture && typeof window.DocCapture.openForTask === "function") {
      window.DocCapture.openForTask(scanBtn.dataset.openDocscans, "review");
      return;
    }

    const toggleBtn = e.target.closest("[data-tdr-toggle]");
    if (toggleBtn) {
      const idx = parseInt(toggleBtn.dataset.tdrToggle, 10);
      if (this._tdrExpandedSteps.has(idx)) this._tdrExpandedSteps.delete(idx);
      else this._tdrExpandedSteps.add(idx);
      this.renderQuietLedgerBody();
      return;
    }

    const editLegBtn = e.target.closest("[data-tdr-edit-leg]");
    if (editLegBtn) {
      const legTaskId = editLegBtn.dataset.tdrEditLeg;
      if (legTaskId) this.startEditFromReport(legTaskId);
      return;
    }

    const editEventBtn = e.target.closest("[data-tdr-edit-event-leg]");
    if (editEventBtn) {
      const legTaskId = editEventBtn.dataset.tdrEditEventLeg;
      const eventIndex = parseInt(editEventBtn.dataset.tdrEditEventIdx, 10);
      if (legTaskId && !isNaN(eventIndex)) {
        this._tdrEditingEvent = { legTaskId, eventIndex };
        this._tdrConfirmDeleteEvent = false;
        this.renderQuietLedgerBody();
        const bodyEl = document.getElementById("deliveryReportBody");
        if (bodyEl) bodyEl.scrollTop = bodyEl.scrollHeight;
      }
      return;
    }

    const methodBtn = e.target.closest("[data-tdr-note-method]");
    if (methodBtn) {
      document.querySelectorAll("#tdrQuickNoteMethods .smart-chip").forEach(b => b.classList.remove("top-rank"));
      methodBtn.classList.add("top-rank");
      const hidden = document.getElementById("tdrQuickNoteMethodVal");
      if (hidden) hidden.value = methodBtn.dataset.tdrNoteMethod || "";
      return;
    }

    const actionBtn = e.target.closest("[data-tdr-action]");
    if (actionBtn) {
      const act = actionBtn.dataset.tdrAction;
      if (act === "OPEN_LAUNCHER") {
        this._tdrLauncherOpen = true;
        this._tdrNoteFormOpen = false;
        this._tdrItemPickerMode = null;
        this._tdrEditPickerOpen = false;
        this._tdrEditingEvent = null;
        this.renderQuietLedgerBody();
      } else if (act === "CLOSE_LAUNCHER") {
        this._tdrLauncherOpen = false;
        this._tdrNoteFormOpen = false;
        this._tdrItemPickerMode = null;
        this.renderQuietLedgerBody();
      } else if (act === "CLOSE_EDIT_PICKER") {
        this._tdrEditPickerOpen = false;
        this._tdrEditingEvent = null;
        this.renderQuietLedgerBody();
      } else if (act === "CLOSE_INLINE_EVENT") {
        this._tdrEditingEvent = null;
        this._tdrConfirmDeleteEvent = false;
        this.renderQuietLedgerBody();
      } else if (act === "SAVE_INLINE_EVENT") {
        await this.saveInlineEventEdit();
      } else if (act === "ASK_DELETE_INLINE_EVENT") {
        this._tdrConfirmDeleteEvent = true;
        this.renderQuietLedgerBody();
      } else if (act === "CANCEL_DELETE_INLINE_EVENT") {
        this._tdrConfirmDeleteEvent = false;
        this.renderQuietLedgerBody();
      } else if (act === "CONFIRM_DELETE_INLINE_EVENT") {
        await this.deleteInlineEvent();
      } else if (act === "OPEN_NOTE") {
        this._tdrNoteFormOpen = true;
        this.renderQuietLedgerBody();
        const ta = document.getElementById("tdrQuickNoteText");
        if (ta) ta.focus();
      } else if (act === "CLOSE_NOTE") {
        this._tdrNoteFormOpen = false;
        this.renderQuietLedgerBody();
      } else if (act === "SAVE_NOTE") {
        await this.saveQuickReportNote();
      } else if (act === "CLOSE_PICKER") {
        this._tdrItemPickerMode = null;
        this.renderQuietLedgerBody();
      } else if (act === "CONFIRM_PICKER") {
        this.confirmMultiItemLaunch();
      }
      return;
    }

    const launchBtn = e.target.closest("[data-tdr-launch]");
    if (launchBtn) {
      const mode = launchBtn.dataset.tdrLaunch;
      const latestLeg = this._tdrContext && this._tdrContext.latestLeg;
      if (!latestLeg) return;
      const items = this.parseLegItems(latestLeg);

      if ((mode === "Collection" || mode === "Forward") && items.length > 1) {
        this._tdrItemPickerMode = mode;
        this.renderQuietLedgerBody();
      } else {
        this.launchChainedTaskFromReport(mode, items, "");
      }
    }
  },

  async saveQuickReportNote() {
    const ta = document.getElementById("tdrQuickNoteText");
    const noteText = ta ? ta.value.trim() : "";
    if (!noteText) {
      showToast("Enter a note first.");
      if (ta) ta.focus();
      return;
    }
    const method = (document.getElementById("tdrQuickNoteMethodVal")?.value || "").trim();
    const latestLeg = this._tdrContext && this._tdrContext.latestLeg;
    if (!latestLeg) return;

    this.appendRelayEvent(latestLeg, {
      attempt: this.getAttemptNumber(latestLeg),
      outcome: "Note Logged",
      dt: DateTimeHelper.nowLocalISO(),
      office: this.getMyOfficeName(),
      method,
      comments: noteText
    });

    this.upsertLocalTask(latestLeg);
    await AppStore.pushAction("saveDelivery", latestLeg);

    this._tdrNoteFormOpen = false;
    this._tdrLauncherOpen = false;
    this.renderQuietLedgerBody();
    showToast("Note logged ✓");
  },

  confirmMultiItemLaunch() {
    const latestLeg = this._tdrContext && this._tdrContext.latestLeg;
    if (!latestLeg) return;
    const allItems = this.parseLegItems(latestLeg);
    const checkedIdxs = [...document.querySelectorAll("#deliveryReportBody .tdr-pick-chk:checked")]
      .map(el => parseInt(el.value, 10))
      .filter(i => !isNaN(i) && allItems[i]);

    if (!checkedIdxs.length) {
      showToast("Select at least 1 item to continue.");
      return;
    }
    const selectedItems = checkedIdxs.map(i => allItems[i]);
    const reason = (document.getElementById("tdrPickerReason")?.value || "").trim();
    const mode = this._tdrItemPickerMode;
    this.launchChainedTaskFromReport(mode, selectedItems, reason);
  },

  launchChainedTaskFromReport(mode, selectedItems, reasonNote) {
    const ctx = this._tdrContext;
    if (!ctx) return;
    const { latestLeg, linkedLegs } = ctx;

    this._editingFromReportTaskId = null;
    this._editingTargetTaskId = null;
    this._editingReturnSubView = null;

    const chainId = this.getChainId(latestLeg);
    const maxLeg = linkedLegs.reduce((m, x) => Math.max(m, this.getLegNumber(x)), 1);
    const nextLegNum = maxLeg + 1;
    const newId = "TASK-" + Date.now();

    let nextDir = "Outward";
    let nextOffice = latestLeg.Office_Name || "";
    let initialStatus = "";

    if (mode === "Forward") {
      nextDir = "Outward";
      nextOffice = "";
    } else if (mode === "Collection") {
      nextDir = "Inward";
      initialStatus = "Scheduled Pickup";
    } else if (mode === "Enquiry") {
      nextDir = "Enquiry";
    } else if (mode === "Round-Trip") {
      nextDir = "Round-Trip";
      nextOffice = "";
    }

    const items = (Array.isArray(selectedItems) && selectedItems.length)
      ? selectedItems.map(it => ({ ...it }))
      : [{ nature: latestLeg.Nature || "File", number: "", date: "", description: latestLeg.Description || "" }];

    if (reasonNote && items.length) {
      items[0].description = items[0].description ? `${items[0].description} (${reasonNote})` : reasonNote;
    }

    const primaryNature = (items[0] && items[0].nature) || latestLeg.Nature || "File";
    const summary = this.formatItemsSummary(items, primaryNature);
    const enquirySubject = latestLeg.Items_Summary || latestLeg.Nature || latestLeg.Enquiry_Text || "";

    const nextTask = {
      Task_ID: newId,
      Chain_ID: chainId,
      Leg_Number: nextLegNum,
      Return_Collection: "",
      Direction: nextDir,
      Created_DateTime: "",
      Office_Name: nextOffice,
      Designation: mode === "Forward" ? "" : (latestLeg.Designation || ""),
      Section: latestLeg.Section || "",
      Nature: nextDir === "Enquiry" ? "Enquiry" : primaryNature,
      Item_Count: items.length,
      Nature_Mode: items.length > 1 && new Set(items.map(i => i.nature)).size > 1 ? "Various" : "Same",
      Items_JSON: JSON.stringify(items),
      Items_Summary: nextDir === "Enquiry" ? enquirySubject : summary,
      Description: items.map(it => it.description).filter(Boolean).join(" | "),
      Has_Attachments: "No",
      Attachment_Count: 0,
      Attachments_JSON: "[]",
      Planned_Delivery_DT: "",
      Urgency: latestLeg.Urgency || "Normal",
      Delivery_Status: initialStatus,
      Not_Delivered_Reason: reasonNote || "",
      Completed_DateTime: "",
      Stage2_Receiver_Name: "",
      Stage2_Comments: "",
      Receipt_Given: "",
      Receipt_No_Reason: "",
      Receiver_Name: "",
      Reported_DateTime: "",
      Enquirer_Name: latestLeg.Enquirer_Name || "",
      Enquiry_Text: nextDir === "Enquiry" ? `Follow-up regarding ${enquirySubject}` : "",
      Enquiries_JSON: JSON.stringify([{ question: nextDir === "Enquiry" ? `Follow-up regarding ${enquirySubject}` : "" }]),
      Respondent_Name: "",
      Reply_Text: "",
      Reply_DateTime: "",
      Report_Status: "",
      Report_Method: "",
      File_Given_By: latestLeg.File_Given_By || "",
      RoundTrip_Purpose: "",
      RoundTrip_Stops_JSON: "",
      RoundTrip_Custody: "With Me / In Transit",
      Attempt_Count: 1,
      Movement_Chain_JSON: "[]"
    };

    this.saveRelayMeta(nextTask, {
      chainId,
      legNumber: nextLegNum,
      isReturnCollection: false,
      isForward: mode === "Forward",
      attemptCount: 1,
      events: []
    });

    // Close modal & hand off to Scheduling tab
    document.getElementById("deliveryReportModal").classList.add("hidden");
    this.batchReportIds = [];
    const batchBanner = document.getElementById("dBatchReportBanner");
    if (batchBanner) batchBanner.classList.add("hidden");

    this.currentTask = nextTask;
    this.natureMode = nextTask.Nature_Mode || "Same";

    document.querySelectorAll(".nav-tab").forEach(tab => tab.classList.toggle("active", tab.dataset.tab === "delivery"));
    document.querySelectorAll(".module-view").forEach(v => v.classList.toggle("hidden", v.id !== "view-delivery"));
    this.switchSubView("entry");
    this.populateForm(this.currentTask);
    this.openStage(1);
    this.updateChainLinkBanner();
    window.scrollTo({ top: 0, behavior: "smooth" });

    showToast(`Linked Leg #${nextLegNum} (${mode}) ready in Scheduling ✓`);
  },

  copyReportSummaryText() {
    if (navigator.clipboard && this.lastReportPlainText) {
      navigator.clipboard.writeText(this.lastReportPlainText)
        .then(() => showToast("Summary copied ✓"))
        .catch(() => showToast("Copy failed"));
    }
  },

  tdrPrintReport() {
    const modal = document.getElementById("deliveryReportModal");
    const hadNoPrint = modal && modal.classList.contains("no-print");
    if (hadNoPrint) modal.classList.remove("no-print");
    document.body.classList.add("tdr-printing");

    const cleanup = () => {
      document.body.classList.remove("tdr-printing");
      if (hadNoPrint && modal) modal.classList.add("no-print");
    };

    window.addEventListener("afterprint", cleanup, { once: true });
    window.print();
    setTimeout(cleanup, 1000);
  },

  async deleteSingleDelivery(taskId) {
    const t = AppStore.deliveries.find(x => String(x.Task_ID) === String(taskId));
    if (!t) return;
    const prevStatus = String(t.Delivery_Status || "");
    t.Delivery_Status = `__BIN__|${DateTimeHelper.nowLocalISO()}|${prevStatus}`;
    await AppStore.pushAction("saveDelivery", t);
    this.renderActiveTasks();
    this.renderUnreportedTasks();
    this.renderHistory();
    showToast(`Moved to Recycle Bin (${t.Office_Name || "Task"})`);
  }

});