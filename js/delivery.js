const DeliveryModule = {
  currentTask: null,
  natureMode: "Same",
  selectedUnrepIds: new Set(),
  selectedUnrepPostageIds: new Set(),
  batchReportIds: [],
  groupReportIds: [],
  groupReportPostageIds: [],
  inspectingTaskId: null,
  latestLegTaskId: null,
  lastReportPlainText: "",
  cancellingTaskId: null,
  allExpanded: false,
  filtersOpen: false,

  // Guided Trip & Gate Pin State
  tripPlannerOpen: false,
  tripDraftStops: [],
  activeTrip: null,
  tripReorderOpen: false,
  pinningStopIdx: null,

  init() {
    try {
      const savedTrip = JSON.parse(localStorage.getItem("tapal_active_trip_v1") || "null");
      if (savedTrip && Array.isArray(savedTrip.stops) && savedTrip.stops.length) {
        this.activeTrip = savedTrip;
      }
    } catch (e) {}

    this.bindEvents();
    this.startNewTask(false);
    AppStore.onUpdate(() => {
      this.refreshLearnedOptions();
      this.renderActiveTasks();
      this.renderUnreportedTasks();
      this.renderHistory();
    });
  },

  switchSubView(subName) {
    document.querySelectorAll("[data-dsub]").forEach(b => b.classList.toggle("active", b.dataset.dsub === subName));
    document.querySelectorAll(".dsub-panel").forEach(p => p.classList.add("hidden"));
    document.getElementById(`dsub-${subName}`).classList.remove("hidden");
    if (subName === "tasks") this.renderActiveTasks();
    if (subName === "unreported") this.renderUnreportedTasks();
    if (subName === "history") this.renderHistory();
  },

  // =========================================================
  // RELAY CHAIN PERSISTENCE
  // =========================================================
  getRelayMeta(t) {
    if (!t) return { _relayMeta: true, chainId: "", legNumber: 1, isReturnCollection: false, attemptCount: 1, events: [] };
    const dir = t.Direction || "Outward";
    if (dir !== "Round-Trip" && t.RoundTrip_Stops_JSON) {
      try {
        const parsed = JSON.parse(t.RoundTrip_Stops_JSON);
        if (parsed && !Array.isArray(parsed) && parsed._relayMeta) {
          return {
            _relayMeta: true,
            chainId: String(parsed.chainId || t.Task_ID),
            legNumber: Math.max(1, Number(parsed.legNumber || 1)),
            isReturnCollection: Boolean(parsed.isReturnCollection),
            attemptCount: Math.max(1, Number(parsed.attemptCount || 1)),
            events: Array.isArray(parsed.events) ? parsed.events : []
          };
        }
      } catch (e) {}
    }

    let legacyEvents = [];
    try {
      const arr = JSON.parse(t.Movement_Chain_JSON || "[]");
      if (Array.isArray(arr)) legacyEvents = arr;
    } catch (e) {}

    const metaEntry = legacyEvents.find(e => e && (e.chainId || e.legNumber || e.isReturnCollection)) || {};
    const chainId = String(t.Chain_ID || metaEntry.chainId || t.Task_ID);
    const legNumber = Math.max(1, Number(t.Leg_Number || metaEntry.legNumber || 1));
    const isReturnCollection = t.Return_Collection === "Yes" || Boolean(metaEntry.isReturnCollection);
    const maxAtt = legacyEvents.reduce((m, e) => Math.max(m, Number((e && e.attempt) || 0)), 0);
    const attemptCount = Math.max(1, Number(t.Attempt_Count || 0), maxAtt);

    return {
      _relayMeta: true,
      chainId,
      legNumber,
      isReturnCollection,
      attemptCount,
      events: legacyEvents.filter(e => e && e.outcome)
    };
  },

  saveRelayMeta(t, meta) {
    if (!t) return;
    const normalized = {
      _relayMeta: true,
      chainId: String(meta.chainId || t.Task_ID),
      legNumber: Math.max(1, Number(meta.legNumber || 1)),
      isReturnCollection: Boolean(meta.isReturnCollection),
      attemptCount: Math.max(1, Number(meta.attemptCount || 1)),
      events: Array.isArray(meta.events) ? meta.events : []
    };
    t.Chain_ID = normalized.chainId;
    t.Leg_Number = normalized.legNumber;
    t.Return_Collection = normalized.isReturnCollection ? "Yes" : "";
    t.Attempt_Count = normalized.attemptCount;
    t.Movement_Chain_JSON = JSON.stringify(normalized.events);
    if ((t.Direction || "Outward") !== "Round-Trip") {
      t.RoundTrip_Stops_JSON = JSON.stringify(normalized);
    }
  },

  appendRelayEvent(t, evObj, metaOverrides = {}) {
    const meta = this.getRelayMeta(t);
    Object.assign(meta, metaOverrides);
    if (evObj && evObj.outcome) meta.events.push(evObj);
    this.saveRelayMeta(t, meta);
  },

  getMovementChain(t) { return this.getRelayMeta(t).events; },
  getChainId(t) { return this.getRelayMeta(t).chainId; },
  getLegNumber(t) { return this.getRelayMeta(t).legNumber; },
  isReturnCollection(t) { return Boolean(t) && (t.Direction || "Outward") === "Inward" && this.getRelayMeta(t).isReturnCollection; },
  isScheduledPickup(t) { return Boolean(t) && (t.Direction || "Outward") === "Inward" && t.Delivery_Status === "Scheduled Pickup"; },
  getAttemptNumber(t) { return this.getRelayMeta(t).attemptCount; },

  getLinkedRelayLegs(t) {
    const cid = this.getChainId(t);
    return (AppStore.deliveries || [])
      .filter(x => this.getChainId(x) === cid)
      .sort((a, b) => (this.getLegNumber(a) - this.getLegNumber(b)) ||
        (DateTimeHelper.timestampMs(a.Created_DateTime, a.Task_ID) - DateTimeHelper.timestampMs(b.Created_DateTime, b.Task_ID)));
  },

  isNilCollection(t) { return (t.Direction || "Outward") === "Inward" && (t.Nature === "Nil Visit" || Number(t.Item_Count) === 0) && !this.isScheduledPickup(t); },
  isCancelledTask(t) { return t.Delivery_Status === "Cancelled"; },
  isHeldForCorrection(t) { return t.Delivery_Status === "Held for Correction"; },
  isReturnedClosed(t) { return t.Delivery_Status === "Returned & Closed"; },
  isReturnPickup(t) { return t.Delivery_Status === "Return Pickup"; },

  isCompletedLifecycle(t) {
    if (this.isCancelledTask(t) || this.isHeldForCorrection(t) || this.isReturnedClosed(t)) return true;
    const dir = t.Direction || "Outward";
    if (dir === "Inward") return t.Delivery_Status === "Delivered";
    if (dir === "Enquiry") return Boolean(t.Reply_Text) && t.Report_Status === "Reported";
    if (dir === "Round-Trip") return t.Delivery_Status === "Returned" && Boolean(t.Receipt_Given);
    return t.Delivery_Status === "Delivered" && Boolean(t.Receipt_Given);
  },

  formatItemDateDisplay(isoDate) {
    const s = String(isoDate || "").trim();
    const m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
    return m ? `${m[3]}/${m[2]}/${m[1]}` : s;
  },

  getDirectionBadgeHTML(t) {
    const legNum = this.getLegNumber(t);
    const legSuffix = legNum > 1 ? ` • Leg #${legNum}` : "";
    if (this.isCancelledTask(t)) return `<span class="badge cancelled">✕ Cancelled</span>`;
    if (this.isHeldForCorrection(t)) return `<span class="badge" style="background:#fef3c7; color:#92400e; border:1px solid #f59e0b;">⏸ Held${legSuffix}</span>`;
    if (this.isReturnedClosed(t)) return `<span class="badge cancelled">↩ Returned & Closed</span>`;
    if (this.isReturnPickup(t)) return `<span class="badge" style="background:#fee2e2; color:#991b1b;">↩ Return Pickup</span>`;

    const d = t.Direction || "Outward";
    const att = this.getAttemptNumber(t);
    const attSuffix = att > 1 ? ` • Attempt #${att}` : "";
    if (d === "Inward") {
      if (this.isScheduledPickup(t)) return `<span class="badge" style="background:#e0f2fe; color:#0369a1;">🕒 Scheduled Pickup${legSuffix}</span>`;
      if (this.isNilCollection(t)) return `<span class="badge" style="background:#f1f5f9; color:#334155; border:1px solid #cbd5e1;">📥 Nil Visit</span>`;
      if (this.isReturnCollection(t)) return `<span class="badge" style="background:#fee2e2; color:#991b1b;">↩ Return Collection${legSuffix}</span>`;
      return `<span class="badge" style="background:#ccfbf1; color:#0f766e;">📥 Collection${legSuffix}</span>`;
    }
    if (d === "Enquiry") return `<span class="badge" style="background:#fef3c7; color:#92400e;">🔍 Enquiry</span>`;
    if (d === "Round-Trip") return `<span class="badge" style="background:#ede9fe; color:#5b21b6;">🔄 Round-Trip</span>`;
    if (t.Delivery_Status === "Returned") return `<span class="badge" style="background:#fee2e2; color:#991b1b;">↩ Returned (Attempt #${att})</span>`;
    return `<span class="badge primary">📤 Delivery${legSuffix}${attSuffix}</span>`;
  },

  buildItemLinesHTML(t) {
    const dir = t.Direction || "Outward";
    const legacyDesc = String(t.Description || "").trim();
    if (this.isNilCollection(t)) {
      return `<div class="card-line small"><span class="card-line-text">${legacyDesc ? `1. Nil - ${legacyDesc}` : "1. Nil (No documents)"}</span></div>`;
    }
    if (dir === "Enquiry") {
      let enqs = [];
      try { enqs = JSON.parse(t.Enquiries_JSON || "[]"); } catch (e) {}
      const valid = enqs.filter(e => e && String(e.question || "").trim());
      if (valid.length) {
        return valid.map((e, idx) => `<div class="card-line small"><span class="card-line-text">${idx + 1}. ${String(e.question).trim()}</span></div>`).join("");
      }
      return `<div class="card-line small"><span class="card-line-text">1. ${t.Enquiry_Text || "Enquiry"}</span></div>`;
    }
    let items = [];
    try { items = JSON.parse(t.Items_JSON || "[]"); } catch (e) {}
    if (!items.length) items = [{ nature: t.Nature || "File", number: "", date: "", description: legacyDesc }];

    return items.map((it, idx) => {
      const nat = String(it.nature || t.Nature || "File").trim();
      const num = String(it.number || "").trim();
      const dtStr = this.formatItemDateDisplay(it.date);
      const itemDesc = String(it.description !== undefined ? it.description : legacyDesc).trim();
      const filePart = `${num ? `${nat} #${num}` : nat}${dtStr ? ` (${dtStr})` : ""}`;
      return `<div class="card-line small"><span class="card-line-text">${idx + 1}. ${filePart}${itemDesc ? " - " + itemDesc : ""}</span></div>`;
    }).join("");
  },

  updateAutoLabels() {
    [
      ["dCreatedDT", "dCreatedDTLabel", "Date & Time"],
      ["dCompletedDT", "dCompletedDTLabel", "Date & Time"],
      ["dPickupDT", "dPickupDTLabel", "Visit Time"],
      ["dReplyDT", "dReplyDTLabel", "Reply Time"],
      ["dReportedDT", "dReportedDTLabel", "Reporting Time"],
      ["dEnquiryReportedDT", "dEnquiryReportedDTLabel", "Reporting Time"],
      ["dRtReturnDT", "dRtReturnDTLabel", "Return Time"],
      ["dReturnHandoverDT", "dReturnHandoverDTLabel", "Return Handover Time"]
    ].forEach(([inpId, lblId, prefix]) => {
      const inp = document.getElementById(inpId);
      const lbl = document.getElementById(lblId);
      if (inp && lbl) lbl.textContent = `${prefix}: ${inp.value ? DateTimeHelper.formatShort(inp.value) : "Now"}`;
    });
  },

  // =========================================================
  // DIRECTION-AWARE UI LABELS & STAGE VISIBILITY
  // =========================================================
  applyDirectionUI(direction) {
    const dir = direction || "Outward";
    const isOutward = dir === "Outward";
    const isInward = dir === "Inward";
    const isEnquiry = dir === "Enquiry";
    const isRoundTrip = dir === "Round-Trip";
    const isRetCol = isInward && this.isReturnCollection(this.currentTask);
    const isSchedPickup = isInward && this.isScheduledPickup(this.currentTask);

    this.setToggle("dDirectionGroup", dir);

    const isExisting = this.currentTask && AppStore.deliveries.some(t => t.Task_ID === this.currentTask.Task_ID);
    const attNum = this.currentTask ? this.getAttemptNumber(this.currentTask) : 1;
    const legNum = this.currentTask ? this.getLegNumber(this.currentTask) : 1;
    const dirTitles = {
      "Outward": attNum > 1 ? `Delivery (Attempt #${attNum})` : legNum > 1 ? `Delivery (Leg #${legNum})` : "Delivery",
      "Inward": isRetCol ? `Return Collection (Leg #${legNum})` : isSchedPickup ? "Scheduled Pickup" : legNum > 1 ? `Collection (Leg #${legNum})` : "Collection",
      "Enquiry": "Enquiry",
      "Round-Trip": "Round-Trip"
    };

    document.getElementById("dSchedulingInstruction").textContent = isExisting
      ? `Editing ${dirTitles[dir]}: ${this.currentTask.Office_Name || "Task"}`
      : "Choose the task type";
    document.getElementById("btnNewDelivery").classList.toggle("hidden", !isExisting);

    document.getElementById("dCollectionModeGroup").classList.toggle("hidden", !isInward || isRetCol);
    document.getElementById("dEnquiryStage1Wrap").classList.toggle("hidden", !isEnquiry);
    document.getElementById("dDocumentStage1Wrap").classList.toggle("hidden", isEnquiry);

    if (isEnquiry) {
      document.getElementById("dTitle1").textContent = "Enquiry";
      document.getElementById("lblDUrgency").textContent = "4. Urgency Scale";
      document.getElementById("dUrgencyFieldGroup").classList.remove("hidden");
      document.getElementById("btnSaveDStage1").textContent = "Save Enquiry";
    } else if (isRoundTrip) {
      document.getElementById("dTitle1").textContent = "Preparation";
      document.getElementById("dRtFileGivenByGroup").classList.remove("hidden");
      document.getElementById("dOfficeNameGroup").classList.add("hidden");
      document.getElementById("dDesignationGroup").classList.add("hidden");
      document.getElementById("dNilVisitRemarksGroup").classList.add("hidden");
      document.getElementById("dFileItemsSectionWrap").classList.remove("hidden");
      document.getElementById("lblDSection").textContent = "2. Section";
      document.getElementById("lblDNature").textContent = "3. Nature of File / Document";
      document.getElementById("lblDItemCount").textContent = "4. No. of File / Document";
      document.getElementById("lblDItemNumbers").textContent = "5. File Number, Date & Description";
      document.getElementById("lblDAttachments").textContent = "6. Attachments?";
      document.getElementById("dPlannedDTGroup").classList.add("hidden");
      document.getElementById("dUrgencyFieldGroup").classList.remove("hidden");
      document.getElementById("lblDUrgency").textContent = "7. Urgency Scale";
      document.getElementById("btnSaveDStage1").textContent = "Save Preparation";
    } else if (isInward) {
      this.applyCollectionResultUI(this.getToggle("dCollectionResultToggle") || "Docs");
    } else {
      document.getElementById("dTitle1").textContent = "Preparation";
      document.getElementById("dRtFileGivenByGroup").classList.add("hidden");
      document.getElementById("dOfficeNameGroup").classList.remove("hidden");
      document.getElementById("dDesignationGroup").classList.remove("hidden");
      document.getElementById("dNilVisitRemarksGroup").classList.add("hidden");
      document.getElementById("dFileItemsSectionWrap").classList.remove("hidden");
      document.getElementById("lblDOfficeName").textContent = "1. To Office Name";
      document.getElementById("lblDDesignation").textContent = "2. Designation";
      document.getElementById("lblDSection").textContent = "3. Section";
      document.getElementById("lblDNature").textContent = "4. Nature of File / Document";
      document.getElementById("lblDItemCount").textContent = "5. No. of File / Document";
      document.getElementById("lblDItemNumbers").textContent = "6. File Number, Date & Description";
      document.getElementById("lblDAttachments").textContent = "7. Attachments?";
      document.getElementById("dPlannedDTGroup").classList.remove("hidden");
      document.getElementById("dUrgencyFieldGroup").classList.remove("hidden");
      document.getElementById("lblDUrgency").textContent = "9. Urgency Scale";
      document.getElementById("btnSaveDStage1").textContent = "Save Preparation";
    }

    const colMode = this.getToggle("dCollectionResultToggle") || "Docs";
    const isNilCol = isInward && colMode === "Nil";
    document.getElementById("dCard2").classList.toggle("hidden", isNilCol);

    document.getElementById("dStage2ScheduledPickupWrap").classList.toggle("hidden", !isSchedPickup);
    document.getElementById("dStage2StandardWrap").classList.toggle("hidden", isSchedPickup || isEnquiry || isRoundTrip);
    document.getElementById("dStage2EnquiryWrap").classList.toggle("hidden", !isEnquiry);
    document.getElementById("dStage2RoundTripWrap").classList.toggle("hidden", !isRoundTrip);
    document.getElementById("dStage2ActionsRow").classList.toggle("hidden", isSchedPickup);

    // Show "Save & Continue Trip" buttons when an active trip is running
    const inTrip = Boolean(this.activeTrip && this.currentTask && this.isItemInActiveTrip("delivery", this.currentTask.Task_ID));
    const btnS2Trip = document.getElementById("btnSaveDStage2ContinueTrip");
    if (btnS2Trip) btnS2Trip.classList.toggle("hidden", !inTrip || isRoundTrip);
    const btnPickTrip = document.getElementById("btnSavePickupContinueTrip");
    if (btnPickTrip) btnPickTrip.classList.toggle("hidden", !inTrip || !isSchedPickup);
    const btnPickNilTrip = document.getElementById("btnSavePickupNilContinueTrip");
    if (btnPickNilTrip) btnPickNilTrip.classList.toggle("hidden", !inTrip || !isSchedPickup);

    document.querySelectorAll("#dStatusGroup button").forEach(b => {
      if (b.dataset.val === "Returned") b.classList.toggle("hidden", !isOutward);
    });

    const inwardRetBox = document.getElementById("dInwardReturnNextBox");
    if (inwardRetBox) {
      inwardRetBox.classList.toggle("hidden", !isRetCol);
      if (isRetCol) {
        document.getElementById("dInwardReturnDefectBanner").textContent = `Objection / Reason: ${this.currentTask.Not_Delivered_Reason || "Returned for correction"}`;
      }
    }

    const btnInwardNextLeg = document.getElementById("btnSaveInwardAndNextLeg");
    if (btnInwardNextLeg) {
      btnInwardNextLeg.classList.toggle("hidden", !isInward || isNilCol || isRetCol || isSchedPickup);
    }

    if (isEnquiry) {
      document.getElementById("dTitle2").textContent = "Reply";
      document.getElementById("btnSaveDStage2").textContent = "Save Reply";
    } else if (isRoundTrip) {
      document.getElementById("dTitle2").textContent = "Movement";
      document.getElementById("btnSaveDStage2").textContent = "Save Movement";
    } else if (isSchedPickup) {
      document.getElementById("dTitle2").textContent = "Pickup at Office";
    } else if (isInward) {
      document.getElementById("dTitle2").textContent = isRetCol ? "Return Handover to Section" : "Handover";
      document.getElementById("lblDStage2Status").textContent = "1. Handover Status";
      document.getElementById("lblDStage2Receiver").textContent = "3. Receiver's Name (Our Office Staff)";
      document.getElementById("dStage2ReceiverName").placeholder = "Staff in our office who received the file/doc...";
      document.getElementById("btnSaveDStage2").textContent = isRetCol ? "Save Return Handover" : "Save Handover";
    } else {
      document.getElementById("dTitle2").textContent = attNum > 1 ? `Delivery (Attempt #${attNum})` : "Delivery";
      document.getElementById("lblDStage2Status").textContent = "1. Delivery Outcome";
      document.getElementById("lblDStage2Receiver").textContent = "3. Receiver's Name (At External Office)";
      document.getElementById("dStage2ReceiverName").placeholder = "Person at external office who accepted / returned the file...";
      document.getElementById("btnSaveDStage2").textContent = "Save Delivery";
    }

    const isReturnedOutward = isOutward && this.currentTask && (this.currentTask.Delivery_Status === "Returned" || this.getToggle("dStatusGroup") === "Returned");
    document.getElementById("dCard3").classList.toggle("hidden", isInward);
    document.getElementById("dStage3OutwardWrap").classList.toggle("hidden", !isOutward || isReturnedOutward);
    document.getElementById("dStage3ReturnWrap").classList.toggle("hidden", !isReturnedOutward);
    document.getElementById("dStage3EnquiryWrap").classList.toggle("hidden", !isEnquiry);
    document.getElementById("dStage3RoundTripWrap").classList.toggle("hidden", !isRoundTrip);

    if (isEnquiry) {
      document.getElementById("dTitle3").textContent = "Reporting";
      document.getElementById("btnSaveDStage3").textContent = "Save Reporting";
    } else if (isRoundTrip) {
      document.getElementById("dTitle3").textContent = "Return";
      document.getElementById("btnSaveDStage3").textContent = "Save Return";
    } else if (isReturnedOutward) {
      document.getElementById("dTitle3").textContent = "Return Handover";
      document.getElementById("dReturnDefectBanner").textContent = `Reason: ${this.currentTask.Not_Delivered_Reason || document.getElementById("dNotDelivReason").value || "Returned for correction"}`;
      document.getElementById("btnSaveDStage3").textContent = "Save Return Handover";
    } else {
      document.getElementById("dTitle3").textContent = "Reporting";
      document.getElementById("btnSaveDStage3").textContent = "Save Reporting";
    }
  },

  applyCollectionResultUI(mode) {
    const isNil = mode === "Nil";
    const isSched = mode === "Schedule";
    const isRetCol = this.isReturnCollection(this.currentTask);
    this.setToggle("dCollectionResultToggle", mode);

    document.getElementById("dRtFileGivenByGroup").classList.add("hidden");
    document.getElementById("dOfficeNameGroup").classList.remove("hidden");
    document.getElementById("dPlannedDTGroup").classList.add("hidden");

    const btnInwardNextLeg = document.getElementById("btnSaveInwardAndNextLeg");
    if (btnInwardNextLeg) btnInwardNextLeg.classList.toggle("hidden", isNil || isRetCol || isSched);

    if (isNil) {
      document.getElementById("dTitle1").textContent = "Collection";
      document.getElementById("lblDOfficeName").textContent = "1. Office Visited";
      document.getElementById("dDesignationGroup").classList.add("hidden");
      document.getElementById("lblDSection").innerHTML = `2. Section / Counter Checked <span class="muted small">(Optional)</span>`;
      document.getElementById("dNilVisitRemarksGroup").classList.remove("hidden");
      document.getElementById("dFileItemsSectionWrap").classList.add("hidden");
      document.getElementById("dUrgencyFieldGroup").classList.add("hidden");
      document.getElementById("dCard2").classList.add("hidden");
      document.getElementById("btnSaveDStage1").textContent = "Save Nil Visit";
    } else {
      document.getElementById("dTitle1").textContent = isRetCol ? "Return Collection" : isSched ? "Schedule Pickup" : "Collection";
      document.getElementById("lblDOfficeName").textContent = "1. From Office Name";
      document.getElementById("dDesignationGroup").classList.remove("hidden");
      document.getElementById("lblDDesignation").textContent = "2. Designation";
      document.getElementById("lblDSection").textContent = "3. Receiving Section (Our Office)";
      document.getElementById("dNilVisitRemarksGroup").classList.add("hidden");
      document.getElementById("dFileItemsSectionWrap").classList.remove("hidden");
      document.getElementById("lblDNature").textContent = "4. Nature of File / Document";
      document.getElementById("lblDItemCount").textContent = "5. No. of File / Document";
      document.getElementById("lblDItemNumbers").textContent = isSched
        ? "6. File Number, Date & Description (Optional before pickup)"
        : "6. File Number, Date & Description";
      document.getElementById("lblDAttachments").textContent = "7. Attachments?";
      document.getElementById("dUrgencyFieldGroup").classList.remove("hidden");
      document.getElementById("lblDUrgency").textContent = "8. Urgency Scale";
      document.getElementById("dCard2").classList.remove("hidden");
      document.getElementById("btnSaveDStage1").textContent = isSched ? "Schedule Pickup" : "Save Collection";
    }
  },

  applyReceiptModeUI(prefix, val) {
    const isNo = val === "No";
    const isYesOrVerbal = val === "Yes" || val === "Not Required";
    const isVerbal = val === "Not Required";

    if (prefix === "d") {
      document.getElementById("dReceiptNoBox").classList.toggle("hidden", !isNo);
      document.getElementById("dReceiptYesFields").classList.toggle("hidden", !isYesOrVerbal);
      document.getElementById("lblDReceiptReceiver").textContent = isVerbal ? "2. Reported To (Staff Name)" : "2. Receipt Receiver's Name";
      document.getElementById("dReceiverName").placeholder = isVerbal ? "Staff informed verbally..." : "Staff who received the signed receipt";
    } else if (prefix === "rt") {
      document.getElementById("dRtReceiptNoBox").classList.toggle("hidden", !isNo);
      document.getElementById("dRtReceiptYesFields").classList.toggle("hidden", !isYesOrVerbal);
      document.getElementById("lblDRtReceiptReceiver").textContent = isVerbal ? "Reported To (Staff Name)" : "Receipt Received By (Staff Name)";
    } else if (prefix === "grp") {
      document.getElementById("grpReceiptNoBox").classList.toggle("hidden", !isNo);
      document.getElementById("grpReceiptYesFields").classList.toggle("hidden", !isYesOrVerbal);
      document.getElementById("lblGrpReceiver").textContent = isVerbal ? "3. Reported To (Staff Name)" : "3. Receiver's Name";
    }
  },

  applyPickupOutcomeUI(outcome) {
    this.setToggle("dPickupOutcomeGroup", outcome);
    document.getElementById("dPickupCollectedFields").classList.toggle("hidden", outcome !== "Collected");
    document.getElementById("dPickupNilFields").classList.toggle("hidden", outcome !== "Nil");
    document.getElementById("dPickupNotColFields").classList.toggle("hidden", outcome !== "Not Collected");
  },

  renderPickupItems(existingItems = []) {
    const defaultNature = (this.currentTask && this.currentTask.Nature) || "File";
    const list = existingItems.length ? existingItems : [{ nature: defaultNature, number: "", date: "", description: "" }];
    document.getElementById("dPickupItemsWrap").innerHTML = list.map((it, idx) => `
      <div class="file-item-card pickup-item-card" data-pitem-idx="${idx}">
        <div class="file-item-top" style="flex-wrap:wrap;">
          <span class="badge primary" style="min-width:26px; text-align:center;">${idx + 1}</span>
          <input type="text" class="p-item-nature" list="dNatureList" value="${it.nature || defaultNature}" placeholder="Nature" style="max-width:105px;" />
          <input type="text" class="p-item-number" value="${it.number || ""}" placeholder="No. #${idx + 1}" style="flex:1.4; min-width:110px;" />
          <input type="date" class="p-item-date" value="${it.date || ""}" style="flex:1; min-width:120px; max-width:145px;" />
          ${list.length > 1 ? `<button type="button" class="btn-mini" data-rm-pitem="${idx}" style="padding:2px 7px; color:var(--danger);">×</button>` : ""}
        </div>
        <input type="text" class="p-item-desc" value="${it.description || ""}" placeholder="Description (Optional)..." />
      </div>
    `).join("");
  },

  collectPickupItems() {
    const defaultNature = (this.currentTask && this.currentTask.Nature) || "File";
    return [...document.querySelectorAll("#dPickupItemsWrap .pickup-item-card")].map(c => ({
      nature: c.querySelector(".p-item-nature").value.trim() || defaultNature,
      number: c.querySelector(".p-item-number").value.trim(),
      date: c.querySelector(".p-item-date").value.trim(),
      description: c.querySelector(".p-item-desc").value.trim()
    }));
  },

  // =========================================================
  // STAGE ACCORDIONS & TASK STATE
  // =========================================================
  startNewTask(notify = true) {
    this.batchReportIds = [];
    document.getElementById("dBatchReportBanner").classList.add("hidden");
    this.natureMode = "Same";
    this.setToggle("dCollectionResultToggle", "Docs");

    const newId = "TASK-" + Date.now();
    this.currentTask = {
      Task_ID: newId,
      Chain_ID: newId,
      Leg_Number: 1,
      Return_Collection: "",
      Direction: "Outward",
      Created_DateTime: "",
      Office_Name: "",
      Designation: "",
      Section: "",
      Nature: "File",
      Item_Count: 1,
      Nature_Mode: "Same",
      Items_JSON: JSON.stringify([{ number: "", date: "", description: "" }]),
      Items_Summary: "",
      Description: "",
      Has_Attachments: "No",
      Attachment_Count: 0,
      Attachments_JSON: "[]",
      Planned_Delivery_DT: "",
      Urgency: "Normal",
      Delivery_Status: "",
      Not_Delivered_Reason: "",
      Completed_DateTime: "",
      Stage2_Receiver_Name: "",
      Stage2_Comments: "",
      Receipt_Given: "",
      Receipt_No_Reason: "",
      Receiver_Name: "",
      Reported_DateTime: "",
      Enquirer_Name: "",
      Enquiry_Text: "",
      Enquiries_JSON: JSON.stringify([{ question: "" }]),
      Respondent_Name: "",
      Reply_Text: "",
      Reply_DateTime: "",
      Report_Status: "",
      Report_Method: "",
      File_Given_By: "",
      RoundTrip_Purpose: "",
      RoundTrip_Stops_JSON: JSON.stringify({ _relayMeta: true, chainId: newId, legNumber: 1, isReturnCollection: false, attemptCount: 1, events: [] }),
      RoundTrip_Custody: "With Me / In Transit",
      Attempt_Count: 1,
      Movement_Chain_JSON: "[]"
    };

    this.populateForm(this.currentTask);
    this.collapseAllStages();
    if (notify) showToast("Form cleared");
  },

  loadTask(taskId, stageToOpen = 1) {
    const found = AppStore.deliveries.find(t => String(t.Task_ID) === String(taskId));
    if (!found) return;
    this.batchReportIds = [];
    document.getElementById("dBatchReportBanner").classList.add("hidden");
    this.currentTask = AppStore.normalizeDeliveryRow(found);
    this.natureMode = this.currentTask.Nature_Mode || "Same";
    document.querySelectorAll(".nav-tab").forEach(t => t.classList.toggle("active", t.dataset.tab === "delivery"));
    document.querySelectorAll(".module-view").forEach(v => v.classList.toggle("hidden", v.id !== "view-delivery"));
    this.switchSubView("entry");
    this.populateForm(this.currentTask);
    this.openStage(stageToOpen);
    window.scrollTo({ top: 0, behavior: "smooth" });
  },

  openStage(stageNum) {
    this.allExpanded = false;
    document.getElementById("btnToggleExpandAllDelivery").textContent = "Expand All";
    const dir = this.currentTask.Direction || "Outward";

    if (stageNum === 1) {
      const inp = document.getElementById("dCreatedDT");
      if (!inp.value) inp.value = DateTimeHelper.toDateTimeLocalValue(this.currentTask.Created_DateTime) || DateTimeHelper.nowLocalISO();
      inp.max = DateTimeHelper.nowLocalISO();
      document.getElementById("dCreatedDTWrap").classList.add("hidden");
    }
    if (stageNum === 2) {
      if (this.isScheduledPickup(this.currentTask)) {
        const pInp = document.getElementById("dPickupDT");
        if (!pInp.value) pInp.value = DateTimeHelper.nowLocalISO();
        pInp.max = DateTimeHelper.nowLocalISO();
        document.getElementById("dPickupDTWrap").classList.add("hidden");
      } else if (dir === "Enquiry") {
        const rInp = document.getElementById("dReplyDT");
        if (!rInp.value) rInp.value = DateTimeHelper.toDateTimeLocalValue(this.currentTask.Reply_DateTime) || DateTimeHelper.nowLocalISO();
        rInp.max = DateTimeHelper.nowLocalISO();
        document.getElementById("dReplyDTWrap").classList.add("hidden");
      } else if (dir !== "Round-Trip") {
        const inp = document.getElementById("dCompletedDT");
        if (!inp.value) inp.value = DateTimeHelper.toDateTimeLocalValue(this.currentTask.Completed_DateTime) || DateTimeHelper.nowLocalISO();
        inp.max = DateTimeHelper.nowLocalISO();
        document.getElementById("dCompletedDTWrap").classList.add("hidden");
      }
    }
    if (stageNum === 3) {
      if (dir === "Enquiry") {
        const repInp = document.getElementById("dEnquiryReportedDT");
        if (!repInp.value) repInp.value = DateTimeHelper.toDateTimeLocalValue(this.currentTask.Reported_DateTime) || DateTimeHelper.nowLocalISO();
        repInp.max = DateTimeHelper.nowLocalISO();
        document.getElementById("dEnquiryReportedDTWrap").classList.add("hidden");
      } else if (dir === "Round-Trip") {
        const rtInp = document.getElementById("dRtReturnDT");
        if (!rtInp.value) rtInp.value = DateTimeHelper.toDateTimeLocalValue(this.currentTask.Reported_DateTime) || DateTimeHelper.nowLocalISO();
        rtInp.max = DateTimeHelper.nowLocalISO();
        document.getElementById("dRtReturnDTWrap").classList.add("hidden");
      } else if (this.currentTask.Delivery_Status === "Returned") {
        const rhInp = document.getElementById("dReturnHandoverDT");
        if (!rhInp.value) rhInp.value = DateTimeHelper.nowLocalISO();
        rhInp.max = DateTimeHelper.nowLocalISO();
        document.getElementById("dReturnHandoverDTWrap").classList.add("hidden");
      } else {
        const inp = document.getElementById("dReportedDT");
        if (!inp.value) inp.value = DateTimeHelper.toDateTimeLocalValue(this.currentTask.Reported_DateTime) || DateTimeHelper.nowLocalISO();
        inp.max = DateTimeHelper.nowLocalISO();
        document.getElementById("dReportedDTWrap").classList.add("hidden");
      }
    }

    this.updateAutoLabels();
    [1, 2, 3].forEach(n => {
      const open = n === stageNum;
      document.getElementById(`dBody${n}`).classList.toggle("collapsed", !open);
      document.getElementById(`dChev${n}`).textContent = open ? "▼" : "▶";
    });
  },

  collapseAllStages() {
    this.allExpanded = false;
    document.getElementById("btnToggleExpandAllDelivery").textContent = "Expand All";
    [1, 2, 3].forEach(n => {
      document.getElementById(`dBody${n}`).classList.add("collapsed");
      document.getElementById(`dChev${n}`).textContent = "▶";
    });
  },

  toggleExpandAll() {
    this.allExpanded = !this.allExpanded;
    document.getElementById("btnToggleExpandAllDelivery").textContent = this.allExpanded ? "Collapse All" : "Expand All";
    if (this.allExpanded) {
      ["dCreatedDT", "dCompletedDT", "dPickupDT", "dReportedDT", "dReplyDT", "dEnquiryReportedDT", "dRtReturnDT", "dReturnHandoverDT"].forEach(id => {
        const inp = document.getElementById(id);
        if (inp && !inp.value) inp.value = DateTimeHelper.nowLocalISO();
        if (inp) inp.max = DateTimeHelper.nowLocalISO();
      });
      this.updateAutoLabels();
    }
    [1, 2, 3].forEach(n => {
      document.getElementById(`dBody${n}`).classList.toggle("collapsed", !this.allExpanded);
      document.getElementById(`dChev${n}`).textContent = this.allExpanded ? "▼" : "▶";
    });
  },

  populateForm(t) {
    const dir = t.Direction || "Outward";
    const isNil = this.isNilCollection(t);
    const isSched = this.isScheduledPickup(t);
    const isRetCol = this.isReturnCollection(t);
    if (dir === "Inward") {
      this.setToggle("dCollectionResultToggle", isNil ? "Nil" : isSched ? "Schedule" : "Docs");
    }

    let s2Status = ["Return Pickup", "Held for Correction", "Returned & Closed", "Scheduled Pickup"].includes(t.Delivery_Status)
      ? ""
      : (t.Delivery_Status || "");
    if (isRetCol && !s2Status) s2Status = "Delivered";
    this.setToggle("dStatusGroup", s2Status);
    this.applyDirectionUI(dir);

    document.getElementById("dCreatedDT").value = DateTimeHelper.toDateTimeLocalValue(t.Created_DateTime);
    document.getElementById("dEnquirerName").value = t.Enquirer_Name || "";
    document.getElementById("dEnquiryOfficeName").value = t.Office_Name || "";
    let enqList = [];
    try { enqList = JSON.parse(t.Enquiries_JSON || "[]"); } catch (e) {}
    if (!enqList.length) enqList = t.Enquiry_Text ? [{ question: t.Enquiry_Text }] : [{ question: "" }];
    this.renderDynamicEnquiries(enqList);

    document.getElementById("dFileGivenBy").value = t.File_Given_By || "";
    document.getElementById("dOfficeName").value = t.Office_Name || "";
    document.getElementById("dDesignation").value = t.Designation || "";
    document.getElementById("dSection").value = t.Section || "";
    document.getElementById("dNilVisitRemarks").value = isNil ? (t.Description || "") : "";
    document.getElementById("dNature").value = isNil ? "File" : (t.Nature || "File");
    document.getElementById("dItemCount").value = Math.max(1, t.Item_Count || 1);

    let items = [];
    try { items = JSON.parse(t.Items_JSON || "[]"); } catch (e) {}
    if (items.length && !items[0].description && t.Description && !isNil) items[0].description = t.Description;
    this.renderDynamicItems(items);

    if (isSched) {
      this.applyPickupOutcomeUI("Collected");
      document.getElementById("dPickupDT").value = DateTimeHelper.nowLocalISO();
      this.renderPickupItems(items);
      document.getElementById("dPickupReceiverName").value = "";
      document.getElementById("dPickupComments").value = t.Stage2_Comments || "";
      document.getElementById("dPickupNilRemarks").value = "";
      document.getElementById("dPickupNotColReason").value = "";
    }

    this.setToggle("dAttachToggleGroup", t.Has_Attachments || "No");
    const hasAtt = t.Has_Attachments === "Yes";
    document.getElementById("dAttachmentsBox").classList.toggle("hidden", !hasAtt);
    document.getElementById("dAttachCount").value = t.Attachment_Count || 1;
    let atts = [];
    try { atts = JSON.parse(t.Attachments_JSON || "[]"); } catch (e) {}
    if (hasAtt) this.renderAttachmentRows(atts);

    document.getElementById("dPlannedDT").value = DateTimeHelper.toDateTimeLocalValue(t.Planned_Delivery_DT);
    this.setToggle("dUrgencyGroup", t.Urgency || "Normal");

    const showReason = s2Status === "Not Delivered" || s2Status === "Returned";
    document.getElementById("dNotDeliveredBox").classList.toggle("hidden", !showReason);
    document.getElementById("lblDNotDelivReason").textContent = s2Status === "Returned" ? "2. Defect / Return Reason (Required)" : "2. Not Delivered Reason (Required)";
    document.getElementById("dNotDelivReason").value = t.Not_Delivered_Reason || "";
    document.getElementById("dCompletedDT").value = DateTimeHelper.toDateTimeLocalValue(t.Completed_DateTime);
    document.getElementById("dStage2ReceiverName").value = t.Stage2_Receiver_Name || "";
    document.getElementById("dStage2Comments").value = t.Stage2_Comments || "";

    document.querySelectorAll("#dInwardReturnNextGroup button").forEach(b => b.classList.toggle("selected", b.dataset.irnext === "HOLD"));
    document.getElementById("dReturnSectionReceiver").value = t.Receiver_Name || t.Section || "";
    document.getElementById("dReturnHandoverDT").value = DateTimeHelper.toDateTimeLocalValue(t.Reported_DateTime) || DateTimeHelper.nowLocalISO();
    document.getElementById("dReturnHandoverComments").value = "";
    document.querySelectorAll("#dReturnNextActionGroup button").forEach(b => b.classList.toggle("selected", b.dataset.rnext === "HOLD"));

    document.getElementById("dReplyText").value = t.Reply_Text || "";
    document.getElementById("dRespondentName").value = t.Respondent_Name || "";
    document.getElementById("dReplyDT").value = DateTimeHelper.toDateTimeLocalValue(t.Reply_DateTime);

    let stops = [];
    try {
      const parsedStops = JSON.parse(t.RoundTrip_Stops_JSON || "[]");
      if (Array.isArray(parsedStops)) stops = parsedStops;
    } catch (e) {}
    if (!stops.length) stops = [{ office: "", designation: "", section: "", action: "", dt: DateTimeHelper.nowLocalISO(), connectNext: "No" }];
    this.renderRoundTripStops(stops);

    this.setToggle("dReceiptGivenGroup", t.Receipt_Given || "");
    this.applyReceiptModeUI("d", t.Receipt_Given || "");
    document.getElementById("dReceiptNoReason").value = t.Receipt_No_Reason || "";
    document.getElementById("dReceiverName").value = t.Receiver_Name || "";
    document.getElementById("dReportedDT").value = DateTimeHelper.toDateTimeLocalValue(t.Reported_DateTime);

    this.setToggle("dEnquiryReportStatusGroup", t.Report_Status || "");
    document.getElementById("dEnquiryReportedDetails").classList.toggle("hidden", t.Report_Status !== "Reported");
    document.getElementById("dEnquiryReportedDT").value = DateTimeHelper.toDateTimeLocalValue(t.Reported_DateTime);
    document.getElementById("dReportMethodInput").value = t.Report_Method || "";
    document.getElementById("dEnquiryComments").value = t.Stage2_Comments || "";

    document.getElementById("dRtDocReceiverName").value = t.Stage2_Receiver_Name || "";
    document.getElementById("dRtReturnDT").value = DateTimeHelper.toDateTimeLocalValue(t.Reported_DateTime);
    this.setToggle("dRtReceiptGivenGroup", t.Receipt_Given || "");
    this.applyReceiptModeUI("rt", t.Receipt_Given || "");
    document.getElementById("dRtReceiptNoReason").value = t.Receipt_No_Reason || "";
    document.getElementById("dRtReceiptReceiverName").value = t.Receiver_Name || "";
    document.getElementById("dRtComments").value = t.Stage2_Comments || "";

    this.updateAutoLabels();
    this.updateStageSummaries();
    this.refreshLearnedOptions();
  },

  // =========================================================
  // ENQUIRY & ROUND-TRIP RENDERERS
  // =========================================================
  renderDynamicEnquiries(enquiries = []) {
    const list = enquiries.length ? enquiries : [{ question: "" }];
    document.getElementById("dDynamicEnquiriesWrap").innerHTML = list.map((item, idx) => `
      <div class="dynamic-item-row" style="align-items:flex-start;">
        <span class="badge primary" style="min-width:26px; text-align:center; margin-top:8px;">${idx + 1}</span>
        <textarea class="d-enquiry-q" rows="2" placeholder="Enquiry #${idx + 1}..." style="flex:1;">${item.question || ""}</textarea>
        ${list.length > 1 ? `<button type="button" class="btn-mini" data-rm-enq="${idx}" style="margin-top:6px;">×</button>` : ""}
      </div>
    `).join("");
  },

  collectDynamicEnquiries() {
    return [...document.querySelectorAll("#dDynamicEnquiriesWrap .d-enquiry-q")].map(ta => ({ question: ta.value.trim() }));
  },

  renderRoundTripStops(stops = []) {
    const list = stops.length ? stops : [{ office: "", designation: "", section: "", action: "", dt: DateTimeHelper.nowLocalISO(), connectNext: "No" }];
    document.getElementById("dRoundTripStopsList").innerHTML = list.map((st, idx) => {
      const connectVal = idx === list.length - 1 ? (st.connectNext || "No") : "Yes";
      return `
        <div class="dynamic-schema-box mb-8 rt-stop-card" data-stop-idx="${idx}">
          <div class="row-between mb-6">
            <span class="badge primary">Office #${idx + 1}</span>
            ${list.length > 1 ? `<button type="button" class="btn-mini" data-rm-rtstop="${idx}">× Remove</button>` : ""}
          </div>
          <div class="form-group" style="margin-top:0;">
            <label>To Office</label>
            <input type="text" class="rt-stop-office" list="dOfficeList" value="${st.office || ""}" placeholder="Select or type office name..." />
          </div>
          <div class="row-gap">
            <div class="form-group" style="flex:1; margin-top:6px;">
              <label>Designation</label>
              <input type="text" class="rt-stop-desig" list="dDesigList" value="${st.designation || ""}" placeholder="Designation..." />
            </div>
            <div class="form-group" style="flex:1; margin-top:6px;">
              <label>Section</label>
              <input type="text" class="rt-stop-section" list="dSectionList" value="${st.section || ""}" placeholder="Section..." />
            </div>
          </div>
          <div class="form-group" style="margin-top:6px;">
            <label>Action</label>
            <input type="text" class="rt-stop-action" value="${st.action || ""}" placeholder="Signing, countersigning, approving, rejecting..." />
            <div class="chip-wrap">
              <button type="button" class="smart-chip" data-rtaction="Signing">Signing</button>
              <button type="button" class="smart-chip" data-rtaction="Countersigning">Countersigning</button>
              <button type="button" class="smart-chip" data-rtaction="Approving">Approving</button>
              <button type="button" class="smart-chip" data-rtaction="Verification">Verification</button>
              <button type="button" class="smart-chip" data-rtaction="Rejecting">Rejecting</button>
            </div>
          </div>
          <div class="form-group" style="margin-top:6px;">
            <label>Date & Time</label>
            <input type="datetime-local" class="rt-stop-dt" value="${DateTimeHelper.toDateTimeLocalValue(st.dt) || DateTimeHelper.nowLocalISO()}" />
          </div>
          <div class="form-group" style="margin-top:8px; padding-top:8px; border-top:1px dashed #cbd5e1;">
            <label>Connect to another office?</label>
            <div class="toggle-row rt-connect-group" data-stop-idx="${idx}">
              <button type="button" class="toggle-btn ${connectVal === "Yes" ? "selected" : ""}" data-connect="Yes">Yes</button>
              <button type="button" class="toggle-btn ${connectVal === "No" ? "selected" : ""}" data-connect="No">No</button>
            </div>
          </div>
        </div>
      `;
    }).join("");
  },

  collectRoundTripStops() {
    const cards = [...document.querySelectorAll("#dRoundTripStopsList .rt-stop-card")];
    return cards.map((c, idx) => {
      const selBtn = c.querySelector(".rt-connect-group button.selected");
      return {
        office: c.querySelector(".rt-stop-office").value.trim(),
        designation: c.querySelector(".rt-stop-desig").value.trim(),
        section: c.querySelector(".rt-stop-section").value.trim(),
        action: c.querySelector(".rt-stop-action").value.trim(),
        dt: c.querySelector(".rt-stop-dt").value || DateTimeHelper.nowLocalISO(),
        connectNext: idx < cards.length - 1 ? "Yes" : (selBtn ? selBtn.dataset.connect : "No")
      };
    });
  },

  // =========================================================
  // DYNAMIC ITEMS, QUICK FILL & INLINE ROW DELETE WARNING
  // =========================================================
  parseSerialPattern(str) {
    const raw = String(str || "").trim();
    if (!raw) return null;
    const fyMatch = raw.match(/^(.*?)(\d+)(\/(?:20\d{2}|\d{2}-\d{2}).*)$/);
    if (fyMatch) return { prefix: fyMatch[1], numStr: fyMatch[2], startNum: parseInt(fyMatch[2], 10), suffix: fyMatch[3] };
    const tailMatch = raw.match(/^(.*?)(\d+)([^\d]*)$/);
    if (tailMatch) return { prefix: tailMatch[1], numStr: tailMatch[2], startNum: parseInt(tailMatch[2], 10), suffix: tailMatch[3] };
    return null;
  },

  fillSerialNumbersFromFirst() {
    const numInputs = [...document.querySelectorAll("#dDynamicItemsWrap .d-item-number")];
    if (numInputs.length < 2) return;
    const parsed = this.parseSerialPattern(numInputs[0].value.trim());
    if (!parsed) {
      showToast("Enter a starting number in Item #1 first (e.g. CB 57/26-27).");
      numInputs[0].focus();
      return;
    }
    for (let i = 1; i < numInputs.length; i++) {
      numInputs[i].value = `${parsed.prefix}${String(parsed.startNum + i).padStart(parsed.numStr.length, "0")}${parsed.suffix}`;
    }
    showToast(`Filled ${numInputs.length} serial numbers ✓`);
  },

  copyFirstDateToAll() {
    const dateInputs = [...document.querySelectorAll("#dDynamicItemsWrap .d-item-date")];
    if (dateInputs.length < 2 || !dateInputs[0].value) {
      if (dateInputs[0]) { showToast("Select a date in Item #1 first."); dateInputs[0].focus(); }
      return;
    }
    for (let i = 1; i < dateInputs.length; i++) dateInputs[i].value = dateInputs[0].value;
    showToast("Copied date to all items ✓");
  },

  copyFirstDescToAll() {
    const descInputs = [...document.querySelectorAll("#dDynamicItemsWrap .d-item-desc")];
    if (descInputs.length < 2 || !descInputs[0].value.trim()) {
      if (descInputs[0]) { showToast("Enter a description in Item #1 first."); descInputs[0].focus(); }
      return;
    }
    for (let i = 1; i < descInputs.length; i++) descInputs[i].value = descInputs[0].value.trim();
    showToast("Copied description to all items ✓");
  },

  removeDynamicItemAt(idx) {
    const items = this.collectDynamicItems();
    if (items.length <= 1) return;
    items.splice(idx, 1);
    document.getElementById("dItemCount").value = items.length;
    this.renderDynamicItems(items);
    showToast(`Removed Item #${idx + 1}`);
  },

  renderDynamicItems(existingItems = []) {
    const nature = document.getElementById("dNature").value.trim() || "File";
    const count = Math.max(1, Math.min(30, parseInt(document.getElementById("dItemCount").value || "1", 10)));
    const isRt = (this.currentTask && this.currentTask.Direction === "Round-Trip");
    const isSched = (this.currentTask && this.currentTask.Direction === "Inward" && this.getToggle("dCollectionResultToggle") === "Schedule");

    document.getElementById("lblDItemCount").textContent = `${isRt ? "4" : "5"}. No. of ${nature}`;
    document.getElementById("lblDItemNumbers").textContent = isSched
      ? `6. ${nature} Number, Date & Description (Optional before pickup)`
      : `${isRt ? "5" : "6"}. ${count > 1 ? nature + " Numbers, Dates & Descriptions" : nature + " Number, Date & Description"}`;

    document.getElementById("dSameVariousWrap").classList.toggle("hidden", count <= 1);
    document.getElementById("btnDModeSame").classList.toggle("selected", this.natureMode === "Same");
    document.getElementById("btnDModeVarious").classList.toggle("selected", this.natureMode === "Various");

    const qfBar = document.getElementById("dQuickFillToolbar");
    if (qfBar) qfBar.classList.toggle("hidden", count <= 1);

    const rows = [];
    for (let i = 0; i < count; i++) {
      const prev = existingItems[i] || {};
      const numVal = prev.number || "";
      const natVal = prev.nature || "";
      const dateVal = prev.date || "";
      const descVal = prev.description || "";
      const itemLabel = this.natureMode === "Various" && natVal ? natVal : nature;

      rows.push(`
        <div class="file-item-card" data-item-idx="${i}">
          <div class="file-item-top" style="flex-wrap:wrap;">
            <span class="badge primary" style="min-width:26px; text-align:center;">${i + 1}</span>
            ${count > 1 && this.natureMode === "Various"
              ? `<input type="text" class="d-item-nature" list="dNatureList" value="${natVal}" placeholder="Nature" style="max-width:110px;" />`
              : ""}
            <input type="text" class="d-item-number" value="${numVal}" placeholder="${itemLabel} No. #${i + 1}" style="flex:1.4; min-width:115px;" />
            <input type="date" class="d-item-date" value="${dateVal}" title="Document Date (Optional)" style="flex:1; min-width:120px; max-width:145px;" />
            ${count > 1
              ? `<button type="button" class="btn-mini" data-rm-item-idx="${i}" title="Remove Item #${i + 1}" style="padding:3px 8px; color:var(--danger);">×</button>`
              : ""}
          </div>
          <input type="text" class="d-item-desc" value="${descVal}" placeholder="Description for #${i + 1} (Optional)..." />
          <div class="no-reason-box hidden mt-6 d-item-del-warn" style="padding:6px 8px;">
            <div class="row-between" style="flex-wrap:wrap; gap:6px;">
              <span class="small" style="font-weight:700; color:var(--danger);">⚠️ Remove Item #${i + 1}${numVal ? ` (${numVal})` : ""}?</span>
              <div class="row-gap">
                <button type="button" class="btn btn-danger btn-sm" style="padding:3px 8px; font-size:0.74rem;" data-confirm-rm-item="${i}">Yes, Remove</button>
                <button type="button" class="btn btn-secondary btn-sm" style="padding:3px 8px; font-size:0.74rem;" data-cancel-rm-item="${i}">Cancel</button>
              </div>
            </div>
          </div>
        </div>
      `);
    }
    document.getElementById("dDynamicItemsWrap").innerHTML = rows.join("");
  },

  collectDynamicItems() {
    const defaultNature = document.getElementById("dNature").value.trim() || "File";
    return [...document.querySelectorAll("#dDynamicItemsWrap .file-item-card")].map(card => {
      const natInp = card.querySelector(".d-item-nature");
      return {
        nature: (natInp && natInp.value.trim()) ? natInp.value.trim() : defaultNature,
        number: card.querySelector(".d-item-number").value.trim(),
        date: card.querySelector(".d-item-date").value.trim(),
        description: card.querySelector(".d-item-desc").value.trim()
      };
    });
  },

  formatItemsSummary(items, fallbackNature = "File") {
    if (!items || !items.length) return fallbackNature;
    return items.map((it, idx) => {
      const nat = it.nature || fallbackNature;
      const dtStr = this.formatItemDateDisplay(it.date);
      const base = `${it.number ? `${nat} #${it.number}` : `${nat} (${idx + 1})`}${dtStr ? ` (${dtStr})` : ""}`;
      return it.description ? `${base} - ${it.description}` : base;
    }).join(", ");
  },

  renderAttachmentRows(existingAtts = []) {
    const count = Math.max(1, Math.min(20, parseInt(document.getElementById("dAttachCount").value || "1", 10)));
    const rows = [];
    for (let i = 0; i < count; i++) {
      const prev = existingAtts[i] || {};
      rows.push(`
        <div class="dynamic-item-row">
          <span class="badge offline" style="min-width:26px; text-align:center;">${i + 1}</span>
          <input type="text" class="d-att-nature" list="dNatureList" value="${prev.nature || ""}" placeholder="Nature (e.g. Cheque, Bill)" style="max-width:140px;" />
          <input type="text" class="d-att-number" value="${prev.number || ""}" placeholder="No. / Ref" />
        </div>
      `);
    }
    document.getElementById("dAttachRowsWrap").innerHTML = rows.join("");
  },

  collectAttachments() {
    if (this.getToggle("dAttachToggleGroup") !== "Yes") return [];
    return [...document.querySelectorAll("#dAttachRowsWrap .dynamic-item-row")].map(row => ({
      nature: row.querySelector(".d-att-nature").value.trim() || "Attachment",
      number: row.querySelector(".d-att-number").value.trim()
    }));
  },

  // =========================================================
  // SAVE STAGES 1, 2 & 3 (WITH SAVE & CONTINUE TRIP)
  // =========================================================
  async saveStage1() {
    const direction = this.getToggle("dDirectionGroup") || "Outward";
    this.currentTask.Direction = direction;
    this.currentTask.Created_DateTime = document.getElementById("dCreatedDT").value || DateTimeHelper.nowLocalISO();
    this.currentTask.Urgency = this.getToggle("dUrgencyGroup") || "Normal";

    if (direction === "Enquiry") {
      const enquirer = document.getElementById("dEnquirerName").value.trim();
      const toOffice = document.getElementById("dEnquiryOfficeName").value.trim();
      const enquiries = this.collectDynamicEnquiries().filter(e => e.question);
      if (!enquirer) { showToast("Enter Enquirer's Name."); document.getElementById("dEnquirerName").focus(); return; }
      if (!toOffice) { showToast("Enter To Office Name."); document.getElementById("dEnquiryOfficeName").focus(); return; }
      if (!enquiries.length) { showToast("Enter at least 1 Enquiry."); return; }

      this.currentTask.Enquirer_Name = enquirer;
      this.currentTask.Office_Name = toOffice;
      this.currentTask.Enquiries_JSON = JSON.stringify(enquiries);
      this.currentTask.Enquiry_Text = enquiries.map((e, i) => enquiries.length > 1 ? `${i + 1}. ${e.question}` : e.question).join(" | ");
      this.currentTask.Nature = "Enquiry";
      this.currentTask.Items_Summary = this.currentTask.Enquiry_Text.slice(0, 70);
    } else if (direction === "Round-Trip") {
      const givenBy = document.getElementById("dFileGivenBy").value.trim();
      if (!givenBy) { showToast("Enter File Given by."); document.getElementById("dFileGivenBy").focus(); return; }
      const nature = document.getElementById("dNature").value.trim() || "File";
      const items = this.collectDynamicItems();
      const hasAtt = this.getToggle("dAttachToggleGroup") || "No";
      const atts = this.collectAttachments();

      this.currentTask.File_Given_By = givenBy;
      this.currentTask.Section = document.getElementById("dSection").value.trim();
      this.currentTask.Nature = nature;
      this.currentTask.Item_Count = items.length;
      this.currentTask.Nature_Mode = this.natureMode;
      this.currentTask.Items_JSON = JSON.stringify(items);
      this.currentTask.Items_Summary = this.formatItemsSummary(items, nature);
      this.currentTask.Description = items.map(it => it.description).filter(Boolean).join(" | ");
      this.currentTask.Has_Attachments = hasAtt;
      this.currentTask.Attachment_Count = hasAtt === "Yes" ? atts.length : 0;
      this.currentTask.Attachments_JSON = JSON.stringify(atts);
      if (!this.currentTask.Office_Name) this.currentTask.Office_Name = `From ${givenBy}`;
    } else if (direction === "Inward" && this.getToggle("dCollectionResultToggle") === "Nil") {
      const office = document.getElementById("dOfficeName").value.trim();
      if (!office) { showToast("Enter Office Visited."); document.getElementById("dOfficeName").focus(); return; }
      const visitDT = document.getElementById("dCreatedDT").value || DateTimeHelper.nowLocalISO();
      const remarks = document.getElementById("dNilVisitRemarks").value.trim();

      Object.assign(this.currentTask, {
        Office_Name: office,
        Designation: "",
        Section: document.getElementById("dSection").value.trim(),
        Nature: "Nil Visit",
        Item_Count: 0,
        Items_JSON: "[]",
        Items_Summary: "Nil (No Documents to Collect)",
        Description: remarks,
        Has_Attachments: "No",
        Attachment_Count: 0,
        Attachments_JSON: "[]",
        Urgency: "Normal",
        Delivery_Status: "Delivered",
        Completed_DateTime: visitDT,
        Stage2_Receiver_Name: "Nil (No Docs)",
        Stage2_Comments: remarks
      });

      this.saveRelayMeta(this.currentTask, this.getRelayMeta(this.currentTask));
      this.upsertLocalTask(this.currentTask);
      this.updateStageSummaries();
      await AppStore.pushAction("saveDelivery", this.currentTask);
      showToast("Nil Visit logged to Reported ✓");
      this.collapseAllStages();
      this.switchSubView("history");
      return;
    } else {
      const office = document.getElementById("dOfficeName").value.trim();
      if (!office) { showToast("Enter Office Name."); document.getElementById("dOfficeName").focus(); return; }
      const isSchedPickup = direction === "Inward" && this.getToggle("dCollectionResultToggle") === "Schedule";
      const nature = document.getElementById("dNature").value.trim() || "File";
      const items = this.collectDynamicItems();
      const hasAtt = this.getToggle("dAttachToggleGroup") || "No";
      const atts = this.collectAttachments();

      Object.assign(this.currentTask, {
        Office_Name: office,
        Designation: document.getElementById("dDesignation").value.trim(),
        Section: document.getElementById("dSection").value.trim(),
        Nature: nature,
        Item_Count: items.length,
        Nature_Mode: this.natureMode,
        Items_JSON: JSON.stringify(items),
        Items_Summary: this.formatItemsSummary(items, nature),
        Description: items.map(it => it.description).filter(Boolean).join(" | "),
        Has_Attachments: hasAtt,
        Attachment_Count: hasAtt === "Yes" ? atts.length : 0,
        Attachments_JSON: JSON.stringify(atts),
        Planned_Delivery_DT: direction === "Outward" ? document.getElementById("dPlannedDT").value : ""
      });

      if (isSchedPickup) {
        this.currentTask.Delivery_Status = "Scheduled Pickup";
      } else if (direction === "Inward" && this.currentTask.Delivery_Status === "Scheduled Pickup") {
        this.currentTask.Delivery_Status = "";
      }

      const meta = this.getRelayMeta(this.currentTask);
      if (!meta.events.length) {
        meta.events.push({
          attempt: meta.attemptCount,
          outcome: isSchedPickup ? "Scheduled for Pickup" : direction === "Inward" ? "Collected from Office" : "Prepared for Delivery",
          dt: this.currentTask.Created_DateTime
        });
      }
      this.saveRelayMeta(this.currentTask, meta);
    }

    this.upsertLocalTask(this.currentTask);
    this.updateStageSummaries();
    await AppStore.pushAction("saveDelivery", this.currentTask);

    if (direction === "Inward" && this.isScheduledPickup(this.currentTask)) {
      showToast("Pickup scheduled ✓");
      this.collapseAllStages();
      this.switchSubView("tasks");
    } else if (direction === "Inward" && this.getLegNumber(this.currentTask) <= 1) {
      showToast("Collection saved — moved to Completed ✓");
      this.collapseAllStages();
      this.switchSubView("unreported");
    } else {
      showToast("Saved to Scheduled ✓");
      this.collapseAllStages();
    }
  },

  async saveScheduledPickupOutcome(actionMode, continueTrip = false) {
    const t = this.currentTask;
    if (!t) return;
    const visitDT = document.getElementById("dPickupDT").value || DateTimeHelper.nowLocalISO();

    if (actionMode === "NIL") {
      const remarks = document.getElementById("dPickupNilRemarks").value.trim();
      Object.assign(t, {
        Nature: "Nil Visit",
        Item_Count: 0,
        Items_JSON: "[]",
        Items_Summary: "Nil (No Documents to Collect)",
        Description: remarks,
        Delivery_Status: "Delivered",
        Completed_DateTime: visitDT,
        Stage2_Receiver_Name: "Nil (No Docs)",
        Stage2_Comments: remarks
      });

      this.appendRelayEvent(t, {
        attempt: this.getAttemptNumber(t),
        outcome: "Visited Office — Nil (No Documents)",
        dt: visitDT,
        comments: remarks
      });

      this.upsertLocalTask(t);
      this.updateStageSummaries();
      await AppStore.pushAction("saveDelivery", t);
      showToast("Nil Visit logged to Reported ✓");
      this.collapseAllStages();
      this.advanceTripAfterStopAction("delivery", t.Task_ID, "history", continueTrip);
      return;
    }

    if (actionMode === "NOT_COLLECTED") {
      const reason = document.getElementById("dPickupNotColReason").value.trim();
      if (!reason) { showToast("Enter reason why documents were not collected."); document.getElementById("dPickupNotColReason").focus(); return; }
      t.Delivery_Status = "Scheduled Pickup";
      t.Not_Delivered_Reason = reason;
      this.appendRelayEvent(t, { attempt: this.getAttemptNumber(t), outcome: "Pickup Attempted — Not Collected", dt: visitDT, reason });
      this.upsertLocalTask(t);
      this.updateStageSummaries();
      await AppStore.pushAction("saveDelivery", t);
      showToast("Kept in Scheduled with reason ✓");
      this.collapseAllStages();
      if (this.activeTrip) this.skipCurrentTripStop(true);
      else this.switchSubView("tasks");
      return;
    }

    const items = this.collectPickupItems();
    const primaryNat = (items[0] && items[0].nature) || t.Nature || "File";
    const receiver = document.getElementById("dPickupReceiverName").value.trim();
    const comments = document.getElementById("dPickupComments").value.trim();

    if (actionMode === "HANDOVER_NOW" && !receiver) {
      showToast("Enter our office staff name who received the file.");
      document.getElementById("dPickupReceiverName").focus();
      return;
    }

    Object.assign(t, {
      Nature: primaryNat,
      Item_Count: items.length,
      Items_JSON: JSON.stringify(items),
      Items_Summary: this.formatItemsSummary(items, primaryNat),
      Description: items.map(it => it.description).filter(Boolean).join(" | "),
      Created_DateTime: visitDT,
      Not_Delivered_Reason: "",
      Stage2_Comments: comments
    });

    if (actionMode === "HANDOVER_NOW") {
      t.Delivery_Status = "Delivered";
      t.Completed_DateTime = visitDT;
      t.Stage2_Receiver_Name = receiver;
      this.appendRelayEvent(t, { attempt: this.getAttemptNumber(t), outcome: "Collected & Handed Over to Section", dt: visitDT, receiver, comments });
      this.upsertLocalTask(t);
      this.updateStageSummaries();
      await AppStore.pushAction("saveDelivery", t);
      showToast("Collected & handed over — moved to Reported ✓");
      this.collapseAllStages();
      this.advanceTripAfterStopAction("delivery", t.Task_ID, "history", continueTrip);
    } else {
      t.Delivery_Status = "";
      t.Completed_DateTime = "";
      t.Stage2_Receiver_Name = "";
      this.appendRelayEvent(t, { attempt: this.getAttemptNumber(t), outcome: "Collected from Office (Awaiting Handover)", dt: visitDT, comments });
      this.upsertLocalTask(t);
      this.updateStageSummaries();
      await AppStore.pushAction("saveDelivery", t);
      showToast("Collected — moved to Completed for office handover ✓");
      this.collapseAllStages();
      this.advanceTripAfterStopAction("delivery", t.Task_ID, "unreported", continueTrip);
    }
  },

  async saveStage2(spawnFollowUpDelivery = false, continueTrip = false) {
    const dir = this.currentTask.Direction || "Outward";
    const isRetCol = dir === "Inward" && this.isReturnCollection(this.currentTask);

    if (dir === "Enquiry") {
      if (!this.currentTask.Enquiry_Text) { showToast("Save Enquiry first."); this.openStage(1); return; }
      const reply = document.getElementById("dReplyText").value.trim();
      if (!reply) { showToast("Enter the Reply."); document.getElementById("dReplyText").focus(); return; }
      this.currentTask.Reply_Text = reply;
      this.currentTask.Respondent_Name = document.getElementById("dRespondentName").value.trim();
      this.currentTask.Reply_DateTime = document.getElementById("dReplyDT").value || DateTimeHelper.nowLocalISO();
      this.currentTask.Delivery_Status = "Delivered";

      this.upsertLocalTask(this.currentTask);
      this.updateStageSummaries();
      await AppStore.pushAction("saveDelivery", this.currentTask);

      if (this.activeTrip && this.isItemInActiveTrip("delivery", this.currentTask.Task_ID)) {
        showToast("Reply saved ✓ Advancing trip...");
        this.collapseAllStages();
        this.advanceTripAfterStopAction("delivery", this.currentTask.Task_ID, "tasks", continueTrip);
      } else {
        showToast("Reply saved ✓ Proceed to Reporting");
        this.openStage(3);
      }
      return;
    }

    if (dir === "Round-Trip") {
      if (!this.currentTask.File_Given_By && !document.getElementById("dFileGivenBy").value.trim()) {
        showToast("Save Preparation first."); this.openStage(1); return;
      }
      if (!this.currentTask.File_Given_By) await this.saveStage1();
      const stops = this.collectRoundTripStops().filter(s => s.office);
      if (!stops.length) { showToast("Enter at least Office #1."); return; }

      this.currentTask.RoundTrip_Stops_JSON = JSON.stringify(stops);
      this.currentTask.Office_Name = stops.map(s => s.office).join(" → ");
      this.currentTask.Designation = stops[0].designation || "";
      this.currentTask.Completed_DateTime = stops[stops.length - 1].dt || DateTimeHelper.nowLocalISO();
      if (this.currentTask.Delivery_Status !== "Returned") this.currentTask.Delivery_Status = "In Progress";

      this.upsertLocalTask(this.currentTask);
      this.updateStageSummaries();
      await AppStore.pushAction("saveDelivery", this.currentTask);

      if (stops[stops.length - 1].connectNext === "Yes") {
        showToast("Movement saved ✓");
        this.collapseAllStages();
      } else {
        showToast("Movement saved ✓ Proceed to Return");
        this.openStage(3);
      }
      return;
    }

    if (!this.currentTask.Office_Name) {
      if (!document.getElementById("dOfficeName").value.trim()) { showToast("Save Preparation first."); return; }
      await this.saveStage1();
    }

    const status = this.getToggle("dStatusGroup");
    if (!status) { showToast("Select Outcome."); return; }

    const reason = document.getElementById("dNotDelivReason").value.trim();
    if ((status === "Not Delivered" || status === "Returned") && !reason) {
      showToast(status === "Returned" ? "Enter defect / return reason." : "Enter reason why it was not delivered.");
      document.getElementById("dNotDelivReason").focus();
      return;
    }

    const s2Receiver = document.getElementById("dStage2ReceiverName").value.trim();
    if (status === "Delivered" && !s2Receiver) {
      showToast("Enter Receiver's Name.");
      document.getElementById("dStage2ReceiverName").focus();
      return;
    }

    const eventDT = document.getElementById("dCompletedDT").value || DateTimeHelper.nowLocalISO();
    const comments = document.getElementById("dStage2Comments").value.trim();

    if (isRetCol && status === "Delivered") {
      const nextBtn = document.querySelector("#dInwardReturnNextGroup button.selected");
      const nextAction = nextBtn ? nextBtn.dataset.irnext : "HOLD";
      this.appendRelayEvent(this.currentTask, { attempt: 1, outcome: "Returned File Handed Over to Section", dt: eventDT, receiver: s2Receiver, nextAction, comments });

      Object.assign(this.currentTask, {
        Completed_DateTime: eventDT,
        Reported_DateTime: eventDT,
        Stage2_Receiver_Name: s2Receiver,
        Receiver_Name: s2Receiver,
        Stage2_Comments: comments
      });

      if (nextAction === "CLOSE" || nextAction === "HOLD") {
        this.currentTask.Delivery_Status = nextAction === "CLOSE" ? "Returned & Closed" : "Held for Correction";
        this.upsertLocalTask(this.currentTask);
        this.updateStageSummaries();
        await AppStore.pushAction("saveDelivery", this.currentTask);
        showToast(nextAction === "CLOSE" ? "Return closed & moved to Reported ✓" : "Held with Section in Reported ✓");
        this.collapseAllStages();
        this.advanceTripAfterStopAction("delivery", this.currentTask.Task_ID, "history", continueTrip);
        return;
      }

      this.currentTask.Delivery_Status = "Delivered";
      this.upsertLocalTask(this.currentTask);
      this.updateStageSummaries();
      await AppStore.pushAction("saveDelivery", this.currentTask);
      const nextLeg = await this.createRelayLegFromTask(this.currentTask, { direction: "Outward", office: this.currentTask.Office_Name, timing: "NOW" });
      showToast(`Handover saved & Leg #${this.getLegNumber(nextLeg)} Delivery queued ✓`);
      this.collapseAllStages();
      this.advanceTripAfterStopAction("delivery", this.currentTask.Task_ID, "tasks", continueTrip);
      return;
    }

    this.currentTask.Delivery_Status = status;
    if (!isRetCol) this.currentTask.Not_Delivered_Reason = (status === "Not Delivered" || status === "Returned") ? reason : "";
    this.currentTask.Completed_DateTime = eventDT;
    this.currentTask.Stage2_Receiver_Name = s2Receiver;
    this.currentTask.Stage2_Comments = comments;

    const attNum = this.getAttemptNumber(this.currentTask);
    if (["Delivered", "Returned", "Not Delivered"].includes(status)) {
      this.appendRelayEvent(this.currentTask, {
        attempt: attNum,
        outcome: dir === "Inward" ? "Handed Over to Section" : status === "Returned" ? "Returned / Rejected at Office" : status,
        dt: eventDT,
        receiver: s2Receiver,
        reason: (status === "Returned" || status === "Not Delivered") ? reason : "",
        comments
      });
    }

    this.applyDirectionUI(dir);
    this.upsertLocalTask(this.currentTask);
    this.updateStageSummaries();
    await AppStore.pushAction("saveDelivery", this.currentTask);

    if (status === "Delivered" && dir === "Inward") {
      if (spawnFollowUpDelivery) {
        const nextLeg = await this.createRelayLegFromTask(this.currentTask, { direction: "Outward", office: this.currentTask.Office_Name, timing: "NOW" });
        showToast(`Handover saved & Leg #${this.getLegNumber(nextLeg)} Delivery queued ✓`);
        this.collapseAllStages();
        this.advanceTripAfterStopAction("delivery", this.currentTask.Task_ID, "tasks", continueTrip);
      } else {
        showToast("Handover saved & moved to Reported ✓");
        this.collapseAllStages();
        this.advanceTripAfterStopAction("delivery", this.currentTask.Task_ID, "history", continueTrip);
      }
    } else if (status === "Delivered") {
      if (this.activeTrip && this.isItemInActiveTrip("delivery", this.currentTask.Task_ID)) {
        showToast("Delivered ✓ Advancing trip...");
        this.collapseAllStages();
        this.advanceTripAfterStopAction("delivery", this.currentTask.Task_ID, "tasks", continueTrip);
      } else {
        showToast("Delivered ✓ Proceed to Reporting");
        this.openStage(3);
      }
    } else if (status === "Returned") {
      showToast("Marked Returned ✓ Log handover to section in Stage 3");
      this.openStage(3);
    } else {
      showToast("Marked Not Delivered — remains in Scheduled");
      this.collapseAllStages();
      if (this.activeTrip && this.isItemInActiveTrip("delivery", this.currentTask.Task_ID)) this.skipCurrentTripStop(true);
    }
  },

  async saveStage3() {
    const dir = this.currentTask.Direction || "Outward";

    if (dir === "Outward" && this.currentTask.Delivery_Status === "Returned") {
      const secReceiver = document.getElementById("dReturnSectionReceiver").value.trim();
      if (!secReceiver) { showToast("Enter Staff / Section Name who received the returned file."); document.getElementById("dReturnSectionReceiver").focus(); return; }
      const nextBtn = document.querySelector("#dReturnNextActionGroup button.selected");
      const nextAction = nextBtn ? nextBtn.dataset.rnext : "HOLD";
      const handoverDT = document.getElementById("dReturnHandoverDT").value || DateTimeHelper.nowLocalISO();
      const handoverComments = document.getElementById("dReturnHandoverComments").value.trim();
      const attNum = this.getAttemptNumber(this.currentTask);

      this.appendRelayEvent(this.currentTask, { attempt: attNum, outcome: "Returned to Section", dt: handoverDT, receiver: secReceiver, nextAction, comments: handoverComments });
      this.currentTask.Receiver_Name = secReceiver;
      this.currentTask.Reported_DateTime = handoverDT;
      if (handoverComments) this.currentTask.Stage2_Comments = handoverComments;

      if (nextAction === "CLOSE" || nextAction === "HOLD") {
        this.currentTask.Delivery_Status = nextAction === "CLOSE" ? "Returned & Closed" : "Held for Correction";
        this.upsertLocalTask(this.currentTask);
        this.updateStageSummaries();
        await AppStore.pushAction("saveDelivery", this.currentTask);
        showToast(nextAction === "CLOSE" ? "Returned file closed & moved to Reported ✓" : "Placed on Hold in Reported ✓");
        this.collapseAllStages();
        this.advanceTripAfterStopAction("delivery", this.currentTask.Task_ID, "history", false);
        return;
      }

      const nextAtt = attNum + 1;
      this.appendRelayEvent(this.currentTask, { attempt: nextAtt, outcome: "Re-Queued for Delivery", dt: handoverDT }, { attemptCount: nextAtt });
      Object.assign(this.currentTask, {
        Delivery_Status: "",
        Not_Delivered_Reason: "",
        Completed_DateTime: "",
        Stage2_Receiver_Name: "",
        Receipt_Given: "",
        Receipt_No_Reason: "",
        Reported_DateTime: ""
      });
      this.upsertLocalTask(this.currentTask);
      this.updateStageSummaries();
      await AppStore.pushAction("saveDelivery", this.currentTask);
      showToast(`Re-queued in Scheduled as Attempt #${nextAtt} ✓`);
      this.collapseAllStages();
      this.switchSubView("tasks");
      return;
    }

    if (dir === "Enquiry") {
      if (!this.currentTask.Reply_Text) { showToast("Save Reply first."); this.openStage(2); return; }
      const repStatus = this.getToggle("dEnquiryReportStatusGroup");
      if (!repStatus) { showToast("Select Reported or Not Reported."); return; }
      const method = document.getElementById("dReportMethodInput").value.trim();
      if (repStatus === "Reported" && !method) { showToast("Select or enter Method of Reporting."); document.getElementById("dReportMethodInput").focus(); return; }

      this.currentTask.Report_Status = repStatus;
      this.currentTask.Reported_DateTime = repStatus === "Reported" ? (document.getElementById("dEnquiryReportedDT").value || DateTimeHelper.nowLocalISO()) : "";
      this.currentTask.Report_Method = repStatus === "Reported" ? method : "";
      this.currentTask.Stage2_Comments = document.getElementById("dEnquiryComments").value.trim();

      this.upsertLocalTask(this.currentTask);
      this.updateStageSummaries();
      await AppStore.pushAction("saveDelivery", this.currentTask);

      if (repStatus === "Reported") {
        showToast("Reported & moved to Reported tab ✓");
        this.collapseAllStages();
        this.switchSubView("history");
      } else {
        showToast("Saved — remains in Completed tab");
        this.collapseAllStages();
      }
      return;
    }

    if (dir === "Round-Trip") {
      const docReceiver = document.getElementById("dRtDocReceiverName").value.trim();
      if (!docReceiver) { showToast("Enter File / Doc Received By."); document.getElementById("dRtDocReceiverName").focus(); return; }
      const recGiven = this.getToggle("dRtReceiptGivenGroup");
      if (!recGiven) { showToast("Select Receipt option."); return; }
      const recNoReason = document.getElementById("dRtReceiptNoReason").value.trim();
      const recReceiver = document.getElementById("dRtReceiptReceiverName").value.trim();

      if (recGiven === "No" && !recNoReason) { showToast("Enter reason why receipt was not received."); document.getElementById("dRtReceiptNoReason").focus(); return; }
      if ((recGiven === "Yes" || recGiven === "Not Required") && !recReceiver) {
        showToast(recGiven === "Not Required" ? "Enter staff informed verbally." : "Enter who received the receipt.");
        document.getElementById("dRtReceiptReceiverName").focus();
        return;
      }

      Object.assign(this.currentTask, {
        Delivery_Status: "Returned",
        Stage2_Receiver_Name: docReceiver,
        Reported_DateTime: document.getElementById("dRtReturnDT").value || DateTimeHelper.nowLocalISO(),
        Receipt_Given: recGiven,
        Receipt_No_Reason: recGiven === "No" ? recNoReason : "",
        Receiver_Name: (recGiven === "Yes" || recGiven === "Not Required") ? recReceiver : "",
        Stage2_Comments: document.getElementById("dRtComments").value.trim()
      });

      this.upsertLocalTask(this.currentTask);
      this.updateStageSummaries();
      await AppStore.pushAction("saveDelivery", this.currentTask);
      showToast("Return saved & moved to Reported ✓");
      this.collapseAllStages();
      this.advanceTripAfterStopAction("delivery", this.currentTask.Task_ID, "history", false);
      return;
    }

    const given = this.getToggle("dReceiptGivenGroup");
    if (!given) { showToast("Select Receipt / Reporting option."); return; }
    const noReason = document.getElementById("dReceiptNoReason").value.trim();
    const receiver = document.getElementById("dReceiverName").value.trim();
    const repDT = document.getElementById("dReportedDT").value || DateTimeHelper.nowLocalISO();

    if (given === "No" && !noReason) { showToast("Enter reason why receipt was not given."); document.getElementById("dReceiptNoReason").focus(); return; }
    if ((given === "Yes" || given === "Not Required") && !receiver) {
      showToast(given === "Not Required" ? "Enter staff informed verbally." : "Enter Receiver's Name.");
      document.getElementById("dReceiverName").focus();
      return;
    }
    if (this.currentTask.Delivery_Status !== "Delivered") { showToast("Mark Delivery as Delivered first."); this.openStage(2); return; }

    this.currentTask.Receipt_Given = given;
    this.currentTask.Receipt_No_Reason = given === "No" ? noReason : "";
    this.currentTask.Receiver_Name = (given === "Yes" || given === "Not Required") ? receiver : "";
    this.currentTask.Reported_DateTime = (given === "Yes" || given === "Not Required") ? repDT : DateTimeHelper.nowLocalISO();

    this.appendRelayEvent(this.currentTask, {
      attempt: this.getAttemptNumber(this.currentTask),
      outcome: given === "Yes" ? "Receipt Submitted" : given === "Not Required" ? "Reported (Verbal — No Receipt Required)" : "Reported (No Receipt)",
      dt: this.currentTask.Reported_DateTime,
      receiver: (given === "Yes" || given === "Not Required") ? receiver : "",
      reason: given === "No" ? noReason : ""
    });

    this.upsertLocalTask(this.currentTask);
    this.updateStageSummaries();
    await AppStore.pushAction("saveDelivery", this.currentTask);
    showToast("Saved & moved to Reported ✓");
    this.collapseAllStages();
    this.switchSubView("history");
  },

  // =========================================================
  // SMART CONTACT MATCHING, GATE PINS & NAVIGATION ENGINE
  // =========================================================
  saveActiveTripState() {
    if (this.activeTrip) localStorage.setItem("tapal_active_trip_v1", JSON.stringify(this.activeTrip));
    else localStorage.removeItem("tapal_active_trip_v1");
  },

  tokenizeOfficeName(str) {
    const stopWords = new Set(["the", "of", "and", "office", "dept", "department", "directorate", "govt", "government", "kerala", "section", "wing", "to"]);
    return String(str || "")
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, " ")
      .split(/\s+/)
      .filter(w => w.length >= 2 && !stopWords.has(w))
      .map(w => w.replace(/(ant|ing|al|s)$/, "")); // e.g., "accountant" -> "account"
  },

  resolveOfficeMatch(officeName) {
    const raw = String(officeName || "").trim();
    if (!raw) return { addressQuery: "", phone: "", coords: "", matchedContact: null };

    const lower = raw.toLowerCase();
    const list = (typeof AppStore !== "undefined" && Array.isArray(AppStore.addresses)) ? AppStore.addresses : [];
    const pinStore = typeof AddressModule !== "undefined" ? AddressModule.getGatePinStore() : { byCode: {}, byName: {}, aliases: {} };

    let matched = null;

    // 1. Check remembered alias link first (e.g. "accountant general office" -> "CUSTOM-OFF-12345")
    const aliasCode = pinStore.aliases ? pinStore.aliases[lower] : "";
    if (aliasCode) {
      matched = list.find(a => String(a.Code) === String(aliasCode)) || null;
    }

    // 2. Exact case-insensitive match
    if (!matched) {
      matched = list.find(a => String(a.School || "").trim().toLowerCase() === lower) || null;
    }

    // 3. Substring match
    if (!matched) {
      matched = list.find(a => {
        const s = String(a.School || "").trim().toLowerCase();
        return s && (s.includes(lower) || lower.includes(s));
      }) || null;
    }

    // 4. Smart root-word overlap match (matches "Accountant General Office" -> "The Account General (A & E)")
    if (!matched) {
      const qRoots = this.tokenizeOfficeName(raw);
      if (qRoots.length) {
        let bestScore = 0;
        list.forEach(a => {
          const cRoots = this.tokenizeOfficeName(a.School);
          if (!cRoots.length) return;
          let hits = 0;
          qRoots.forEach(qr => {
            if (cRoots.some(cr => cr === qr || cr.startsWith(qr) || qr.startsWith(cr))) hits++;
          });
          const score = hits / Math.max(qRoots.length, Math.min(cRoots.length, qRoots.length));
          if (hits >= Math.min(2, qRoots.length) && score > bestScore && score >= 0.65) {
            bestScore = score;
            matched = a;
          }
        });
      }
    }

    // Resolve Gate GPS Coordinates (from matched contact OR direct office name pin)
    let coords = "";
    if (matched && typeof AddressModule !== "undefined") {
      coords = AddressModule.getContactCoords(matched);
    }
    if (!coords && pinStore.byName && pinStore.byName[lower] && pinStore.byName[lower].coords) {
      coords = pinStore.byName[lower].coords;
    }

    if (!matched) {
      return { addressQuery: raw, phone: "", coords, matchedContact: null };
    }

    const addressQuery = [
      matched.School,
      matched.Address_Line_1,
      matched.Address_Line_2,
      matched.District,
      matched.State,
      matched.PIN
    ].filter(Boolean).join(", ");

    return {
      addressQuery: addressQuery || raw,
      phone: matched.Principal_Phone || matched.Clerk_Phone || "",
      coords,
      matchedContact: matched
    };
  },

  buildNavigationUrl(stop) {
    const dest = stop.coords ? stop.coords.replace(/\s+/g, "") : stop.addressQuery;
    return `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(dest)}&travelmode=driving&dir_action=navigate`;
  },

  getSchedulableTasks() {
    return AppStore.deliveries.filter(t => {
      if (this.isCompletedLifecycle(t)) return false;
      const dir = t.Direction || "Outward";
      if (dir === "Inward" && !this.isScheduledPickup(t) && this.getLegNumber(t) <= 1 && !this.isReturnCollection(t)) return false;
      if (dir === "Outward" && (t.Delivery_Status === "Delivered" || t.Delivery_Status === "Returned") && !t.Receipt_Given) return false;
      if (dir === "Enquiry" && t.Reply_Text && t.Report_Status !== "Reported") return false;
      return true;
    });
  },

  getSchedulablePostage() {
    return (AppStore.batches || []).filter(b =>
      Number(b.Total_Articles) > 0 && !(b.SOM_Received || b.Receipt_Received || b.Given_To_Tapal === "Yes")
    );
  },

  buildTripDraftStops(groupByOffice = true) {
    const tasks = this.getSchedulableTasks();
    const postage = this.getSchedulablePostage();
    tasks.sort((a, b) => this.urgencyWeight(b.Urgency) - this.urgencyWeight(a.Urgency));

    const stops = [];
    const officeMap = new Map();

    const addItemToStops = (officeLabel, itemObj) => {
      const cleanOffice = String(officeLabel || "Office").trim();
      const key = cleanOffice.toLowerCase();
      if (groupByOffice && officeMap.has(key)) {
        officeMap.get(key).items.push(itemObj);
      } else {
        const info = this.resolveOfficeMatch(cleanOffice);
        const stop = {
          stopId: "STOP-" + Date.now() + "-" + Math.random().toString(36).slice(2, 5),
          office: cleanOffice,
          addressQuery: info.addressQuery || cleanOffice,
          coords: info.coords || "",
          phone: info.phone || "",
          matchedContactCode: info.matchedContact ? String(info.matchedContact.Code) : "",
          matchedContactName: info.matchedContact ? String(info.matchedContact.School) : "",
          included: true,
          items: [itemObj]
        };
        stops.push(stop);
        if (groupByOffice) officeMap.set(key, stop);
      }
    };

    tasks.forEach(t => {
      addItemToStops(t.Office_Name, {
        kind: "delivery",
        id: String(t.Task_ID),
        label: `${t.Items_Summary || t.Nature}`,
        urgency: t.Urgency || "Normal",
        done: false
      });
    });

    postage.forEach(b => {
      addItemToStops("Post Office", {
        kind: "postage",
        id: String(b.Batch_ID),
        label: `SOM #${b.SOM_Number} (${b.Total_Articles} Postage)`,
        urgency: "Normal",
        done: false
      });
    });

    return stops;
  },

  openTripPlanner() {
    const stops = this.buildTripDraftStops(true);
    if (!stops.length) { showToast("No scheduled tasks available to plan a trip."); return; }
    this.tripDraftStops = stops;
    this.tripPlannerOpen = true;
    this.renderTripPlannerCard();
  },

  renderTripPlannerCard() {
    const card = document.getElementById("dTripPlannerCard");
    if (!card) return;
    if (!this.tripPlannerOpen) { card.classList.add("hidden"); return; }

    const includedCount = this.tripDraftStops.filter(s => s.included).length;
    card.innerHTML = `
      <div class="row-between mb-6">
        <div>
          <strong style="color:#0f4c81; font-size:0.95rem;">🗺️ Plan Guided Trip</strong>
          <div class="small muted">Arrange visit order (${includedCount} of ${this.tripDraftStops.length} stops selected)</div>
        </div>
        <button type="button" class="btn-mini" id="btnCloseTripPlanner">×</button>
      </div>
      <div style="margin:8px 0;">
        ${this.tripDraftStops.map((st, idx) => `
          <div class="history-item ${st.included ? "checked" : ""}" style="padding:8px 10px; margin-bottom:6px;">
            <div class="row-between">
              <label class="row-gap" style="margin:0; cursor:pointer; flex:1; min-width:0;">
                <input type="checkbox" data-trip-chk="${idx}" ${st.included ? "checked" : ""} style="width:16px; height:16px; flex-shrink:0;" />
                <span class="badge primary" style="min-width:22px; text-align:center;">${idx + 1}</span>
                <div style="min-width:0;">
                  <strong style="display:block; overflow:hidden; text-overflow:ellipsis; white-space:nowrap;">${st.office} ${st.coords ? "📍" : ""}</strong>
                  <div class="small muted">${st.items.map(i => i.label).join(" • ")}</div>
                </div>
              </label>
              <div class="row-gap" style="flex-shrink:0;">
                <button type="button" class="btn-mini" data-trip-up="${idx}" ${idx === 0 ? "disabled" : ""} style="padding:3px 7px;">▲</button>
                <button type="button" class="btn-mini" data-trip-down="${idx}" ${idx === this.tripDraftStops.length - 1 ? "disabled" : ""} style="padding:3px 7px;">▼</button>
              </div>
            </div>
          </div>
        `).join("")}
      </div>
      <div class="row-gap mt-8" style="flex-wrap:wrap;">
        <button type="button" id="btnPreviewTripRouteMap" class="btn btn-secondary btn-sm" style="flex:1;">🗺️ Preview Route</button>
        <button type="button" id="btnStartGuidedTrip" class="btn btn-success btn-sm" style="flex:1.4;">▶ Start Trip (${includedCount})</button>
      </div>
    `;
    card.classList.remove("hidden");
  },

  previewFullTripOnMaps() {
    const selected = this.tripDraftStops.filter(s => s.included);
    if (!selected.length) { showToast("Select at least 1 stop."); return; }
    const getTarget = (s) => encodeURIComponent(s.coords ? s.coords.replace(/\s+/g, "") : s.addressQuery);
    const dest = getTarget(selected[selected.length - 1]);
    const waypoints = selected.slice(0, -1).slice(0, 9).map(getTarget).join("|");
    const url = waypoints
      ? `https://www.google.com/maps/dir/?api=1&destination=${dest}&waypoints=${waypoints}&travelmode=driving`
      : `https://www.google.com/maps/dir/?api=1&destination=${dest}&travelmode=driving`;
    window.open(url, "_blank", "noopener");
  },

  startGuidedTrip() {
    const selected = this.tripDraftStops.filter(s => s.included);
    if (!selected.length) { showToast("Select at least 1 stop to start the trip."); return; }
    this.activeTrip = {
      id: "TRIP-" + Date.now(),
      startedAt: DateTimeHelper.nowLocalISO(),
      stops: selected.map(s => ({
        stopId: s.stopId,
        office: s.office,
        addressQuery: s.addressQuery,
        coords: s.coords || "",
        phone: s.phone || "",
        matchedContactCode: s.matchedContactCode || "",
        matchedContactName: s.matchedContactName || "",
        items: s.items.map(i => ({ ...i, done: false }))
      }))
    };
    this.tripPlannerOpen = false;
    this.tripReorderOpen = false;
    this.saveActiveTripState();
    this.renderActiveTasks();
    showToast(`Trip started (${selected.length} stops) ✓`);
  },

  isItemInActiveTrip(kind, id) {
    if (!this.activeTrip) return false;
    return this.activeTrip.stops.some(st => st.items.some(it => it.kind === kind && String(it.id) === String(id)));
  },

  syncTripItemStatuses() {
    if (!this.activeTrip) return;
    let changed = false;
    this.activeTrip.stops.forEach(st => {
      st.items.forEach(it => {
        if (it.done) return;
        if (it.kind === "delivery") {
          const stillScheduled = this.getSchedulableTasks().some(x => String(x.Task_ID) === String(it.id));
          if (!stillScheduled) { it.done = true; changed = true; }
        } else if (it.kind === "postage") {
          const stillScheduled = this.getSchedulablePostage().some(b => String(b.Batch_ID) === String(it.id));
          if (!stillScheduled) { it.done = true; changed = true; }
        }
      });
    });
    if (changed) this.saveActiveTripState();
  },

  advanceTripAfterStopAction(kind, id, fallbackSubView, autoContinue = false) {
    if (!this.activeTrip || !this.isItemInActiveTrip(kind, id)) {
      if (fallbackSubView) this.switchSubView(fallbackSubView);
      return;
    }

    let currentStop = null;
    this.activeTrip.stops.forEach(st => {
      st.items.forEach(it => {
        if (it.kind === kind && String(it.id) === String(id)) {
          it.done = true;
          currentStop = st;
        }
      });
    });
    this.saveActiveTripState();

    // If autoContinue ("Save & Continue Trip →") was clicked:
    if (autoContinue && currentStop) {
      // 1. Check if another task remains at this SAME stop
      const nextSameStopItem = currentStop.items.find(it => !it.done);
      if (nextSameStopItem) {
        if (nextSameStopItem.kind === "delivery") {
          const nextTask = AppStore.deliveries.find(x => String(x.Task_ID) === String(nextSameStopItem.id));
          if (nextTask) {
            const targetStage = (nextTask.Direction === "Round-Trip") ? 2 : 2;
            showToast(`Opening next task at ${currentStop.office}...`);
            this.loadTask(nextTask.Task_ID, targetStage);
            return;
          }
        }
      }

      // 2. Otherwise move to the NEXT stop and launch Google Maps automatically
      const nextStop = this.activeTrip.stops.find(st => st.items.some(it => !it.done));
      this.switchSubView("tasks");
      if (nextStop) {
        showToast(`Navigating to next stop: ${nextStop.office} 🧭`);
        window.open(this.buildNavigationUrl(nextStop), "_blank", "noopener");
      }
      return;
    }

    this.switchSubView("tasks");
  },

  skipCurrentTripStop(silent = false) {
    if (!this.activeTrip) return;
    const idx = this.activeTrip.stops.findIndex(st => st.items.some(it => !it.done));
    if (idx === -1 || idx === this.activeTrip.stops.length - 1) {
      if (!silent) showToast("This is already the last stop.");
      return;
    }
    const [skipped] = this.activeTrip.stops.splice(idx, 1);
    this.activeTrip.stops.push(skipped);
    this.saveActiveTripState();
    this.renderActiveTasks();
    if (!silent) showToast(`Moved ${skipped.office} to end of trip`);
  },

  cancelActiveTrip() {
    this.activeTrip = null;
    this.tripReorderOpen = false;
    this.saveActiveTripState();
    this.renderActiveTasks();
    showToast("Trip cancelled — schedule remains intact");
  },

  // =========================================================
  // GATE PIN & CONTACT LINK MODAL FOR TRIP STOPS
  // =========================================================
  openTripPinModal(stopIdx) {
    if (!this.activeTrip || !this.activeTrip.stops[stopIdx]) return;
    this.pinningStopIdx = stopIdx;
    const stop = this.activeTrip.stops[stopIdx];

    document.getElementById("tripPinStopBanner").innerHTML = `
      <div>
        <strong>Stop: ${stop.office}</strong>
        <div class="small muted">${stop.matchedContactName ? `Linked to: ${stop.matchedContactName}` : "Not linked to a Directory contact yet"}</div>
      </div>
    `;

    const coordsInp = document.getElementById("tripPinCoordsInput");
    const statusEl = document.getElementById("tripPinGpsStatus");
    coordsInp.value = stop.coords || "";
    delete coordsInp.dataset.gpsAccuracy;

    if (stop.coords) {
      statusEl.style.color = "#15803d";
      statusEl.innerHTML = `✓ Current Gate Pin: <strong>${stop.coords}</strong>`;
    } else {
      statusEl.style.color = "#64748b";
      statusEl.textContent = "No Gate Pin saved yet — capture GPS at the reception gate or paste a Maps link.";
    }

    const searchInp = document.getElementById("tripPinContactSearch");
    searchInp.value = stop.office;
    this.renderTripPinContactMatches(stop.office);

    document.getElementById("tripPinModal").classList.remove("hidden");
  },

  renderTripPinContactMatches(query) {
    const wrap = document.getElementById("tripPinContactResults");
    if (!wrap) return;
    const q = String(query || "").trim();
    const list = (typeof AppStore !== "undefined" && Array.isArray(AppStore.addresses)) ? AppStore.addresses : [];

    let matches = [];
    if (q && typeof AddressModule !== "undefined") {
      matches = AddressModule.findFuzzyDuplicates(q);
      const qRoots = this.tokenizeOfficeName(q);
      if (qRoots.length) {
        list.forEach(a => {
          if (matches.some(m => String(m.Code) === String(a.Code))) return;
          const cRoots = this.tokenizeOfficeName(a.School);
          if (qRoots.some(qr => cRoots.some(cr => cr === qr || cr.startsWith(qr) || qr.startsWith(cr)))) {
            matches.push(a);
          }
        });
      }
    } else {
      matches = list.slice(0, 8);
    }

    matches = matches.slice(0, 8);
    if (!matches.length) {
      wrap.innerHTML = `<div class="small muted">No matching contact found in Directory. You can still save a Gate Pin directly by office name above.</div>`;
      return;
    }

    wrap.innerHTML = matches.map(a => {
      const coords = typeof AddressModule !== "undefined" ? AddressModule.getContactCoords(a) : "";
      const sub = [a.Address_Line_1, a.District].filter(Boolean).join(", ");
      return `
        <div class="row-between mb-6" style="padding:6px 8px; background:#f8fafc; border:1px solid #e2e8f0; border-radius:8px;">
          <div style="min-width:0; flex:1;">
            <div class="small" style="font-weight:700; color:#0f172a;">${a.School} ${coords ? "📍" : ""}</div>
            ${sub ? `<div class="small muted" style="font-size:0.72rem;">${sub}</div>` : ""}
          </div>
          <button type="button" class="btn-mini accent" data-link-stop-contact="${a.Code}">🔗 Link</button>
        </div>
      `;
    }).join("");
  },

  async saveTripStopGatePin() {
    if (this.pinningStopIdx === null || !this.activeTrip) return;
    const stop = this.activeTrip.stops[this.pinningStopIdx];
    if (!stop) return;

    const inp = document.getElementById("tripPinCoordsInput");
    const raw = inp.value.trim();
    if (!raw) { showToast("Capture GPS or paste coordinates first."); return; }

    const parsed = typeof AddressModule !== "undefined" ? AddressModule.parseCoordsFromText(raw) : null;
    if (!parsed || !parsed.formatted) {
      showToast("Enter valid coordinates (e.g. 8.501200, 76.948500) or paste a Google Maps link.");
      return;
    }

    const acc = inp.dataset.gpsAccuracy ? parseInt(inp.dataset.gpsAccuracy, 10) : null;
    stop.coords = parsed.formatted;

    if (typeof AddressModule !== "undefined") {
      AddressModule.setContactCoords(stop.matchedContactCode || "", stop.office, parsed.formatted, acc);
      if (stop.matchedContactName && stop.matchedContactName.toLowerCase() !== stop.office.toLowerCase()) {
        AddressModule.setContactCoords(stop.matchedContactCode || "", stop.matchedContactName, parsed.formatted, acc);
      }
      if (stop.matchedContactCode) {
        const contact = AppStore.addresses.find(a => String(a.Code) === String(stop.matchedContactCode));
        if (contact) {
          contact.Location_Coords = parsed.formatted;
          contact.Updated_At = DateTimeHelper.nowLocalISO();
          await AppStore.pushAction("saveAddress", contact);
        }
      }
    }

    this.saveActiveTripState();
    this.renderActiveTasks();
    document.getElementById("tripPinModal").classList.add("hidden");
    showToast(`Gate Pin saved (${parsed.formatted}) ✓`);
  },

  clearTripStopGatePin() {
    if (this.pinningStopIdx === null || !this.activeTrip) return;
    const stop = this.activeTrip.stops[this.pinningStopIdx];
    if (!stop) return;

    stop.coords = "";
    if (typeof AddressModule !== "undefined") {
      AddressModule.setContactCoords(stop.matchedContactCode || "", stop.office, "");
    }
    this.saveActiveTripState();
    this.renderActiveTasks();
    document.getElementById("tripPinModal").classList.add("hidden");
    showToast("Gate Pin cleared");
  },

  linkStopToContact(contactCode) {
    if (this.pinningStopIdx === null || !this.activeTrip) return;
    const stop = this.activeTrip.stops[this.pinningStopIdx];
    const contact = (AppStore.addresses || []).find(a => String(a.Code) === String(contactCode));
    if (!stop || !contact) return;

    if (typeof AddressModule !== "undefined") {
      const store = AddressModule.getGatePinStore();
      store.aliases[stop.office.trim().toLowerCase()] = String(contact.Code);
      AddressModule.saveGatePinStore(store);
    }

    const resolved = this.resolveOfficeMatch(stop.office);
    stop.matchedContactCode = String(contact.Code);
    stop.matchedContactName = String(contact.School);
    stop.addressQuery = resolved.addressQuery || stop.addressQuery;
    stop.phone = resolved.phone || stop.phone;
    if (resolved.coords) stop.coords = resolved.coords;

    this.saveActiveTripState();
    this.renderActiveTasks();
    document.getElementById("tripPinModal").classList.add("hidden");
    showToast(`Linked "${stop.office}" → "${contact.School}" ✓`);
  },

  renderActiveTripCard() {
    const card = document.getElementById("dActiveTripCard");
    if (!card) return;
    if (!this.activeTrip) { card.classList.add("hidden"); return; }

    this.syncTripItemStatuses();
    const totalStops = this.activeTrip.stops.length;
    const completedStops = this.activeTrip.stops.filter(st => st.items.every(it => it.done)).length;
    const currentStopIdx = this.activeTrip.stops.findIndex(st => st.items.some(it => !it.done));

    if (currentStopIdx === -1) {
      card.innerHTML = `
        <div class="row-between">
          <div>
            <strong style="color:#15803d; font-size:0.98rem;">🎉 Guided Trip Completed!</strong>
            <div class="small muted mt-6">All ${totalStops} stop(s) finished. Remember to submit collected receipts in Completed tab.</div>
          </div>
          <button type="button" id="btnFinishGuidedTrip" class="btn btn-success btn-sm">Done ✓</button>
        </div>
      `;
      card.classList.remove("hidden");
      return;
    }

    const stop = this.activeTrip.stops[currentStopIdx];
    const navUrl = this.buildNavigationUrl(stop);

    const stopItemsHTML = stop.items.map(it => {
      if (it.kind === "postage") {
        const b = (AppStore.batches || []).find(x => String(x.Batch_ID) === String(it.id));
        if (!b) return "";
        return `
          <div class="row-between mt-6" style="padding:6px 8px; background:#fff; border:1px solid #bbf7d0; border-radius:8px;">
            <span class="small">✉️ <strong>SOM #${b.SOM_Number}</strong> (${b.Total_Articles} Postage)</span>
            ${it.done
              ? `<span class="badge online">✓ Done</span>`
              : `<button type="button" class="btn-mini accent" data-load-pbatch="${b.Batch_ID}" data-pstage="2">Posting →</button>`}
          </div>
        `;
      }

      const t = AppStore.deliveries.find(x => String(x.Task_ID) === String(it.id));
      if (!t) return "";
      const dir = t.Direction || "Outward";
      let btnLabel = "Delivery →";
      let targetStage = 2;
      if (this.isScheduledPickup(t)) btnLabel = "Pickup →";
      else if (this.isReturnCollection(t)) btnLabel = "Return Handover →";
      else if (dir === "Inward") btnLabel = "Handover →";
      else if (dir === "Enquiry") btnLabel = "Reply →";
      else if (dir === "Round-Trip") btnLabel = "Movement →";

      return `
        <div class="row-between mt-6" style="padding:6px 8px; background:#fff; border:1px solid #bbf7d0; border-radius:8px;">
          <div style="min-width:0; flex:1;">
            <div class="small" style="font-weight:700; overflow:hidden; text-overflow:ellipsis; white-space:nowrap;">${t.Items_Summary || t.Nature}</div>
          </div>
          ${it.done
            ? `<span class="badge online">✓ Done</span>`
            : `<button type="button" class="btn-mini accent" data-load-dtask="${t.Task_ID}" data-dopen-stage="${targetStage}">${btnLabel}</button>`}
        </div>
      `;
    }).join("");

    const reorderHTML = this.tripReorderOpen ? `
      <div class="mt-8" style="padding-top:8px; border-top:1px dashed #86efac;">
        <div class="small" style="font-weight:700; color:#166534; margin-bottom:6px;">Rearrange Trip Stops:</div>
        ${this.activeTrip.stops.map((st, idx) => {
          const isDone = st.items.every(i => i.done);
          return `
            <div class="row-between mb-6" style="padding:4px 8px; background:#fff; border-radius:6px; border:1px solid #e2e8f0; opacity:${isDone ? 0.6 : 1};">
              <span class="small"><strong>${idx + 1}.</strong> ${st.office} ${st.coords ? "📍" : ""} ${isDone ? "✓" : ""}</span>
              <div class="row-gap">
                <button type="button" class="btn-mini" data-activetrip-up="${idx}" ${idx === 0 ? "disabled" : ""} style="padding:2px 6px;">▲</button>
                <button type="button" class="btn-mini" data-activetrip-down="${idx}" ${idx === totalStops - 1 ? "disabled" : ""} style="padding:2px 6px;">▼</button>
              </div>
            </div>
          `;
        }).join("")}
      </div>
    ` : "";

    card.innerHTML = `
      <div class="row-between">
        <div class="row-gap">
          <span class="badge online">🚗 Stop ${completedStops + 1} of ${totalStops}</span>
          <span class="small muted">${totalStops - completedStops} remaining</span>
        </div>
        <div class="row-gap">
          <button type="button" id="btnToggleActiveTripReorder" class="btn-mini" style="padding:3px 7px;">⇅ Reorder</button>
          <button type="button" id="btnCancelActiveTrip" class="btn-mini" style="padding:3px 7px; color:var(--danger);">✕ Cancel</button>
        </div>
      </div>

      <div class="mt-8">
        <div style="font-size:1.02rem; font-weight:800; color:#0f172a;">${stop.office}</div>
        ${stop.matchedContactName && stop.matchedContactName.toLowerCase() !== stop.office.toLowerCase()
          ? `<div class="small" style="color:#0f4c81;">🔗 Matched: <strong>${stop.matchedContactName}</strong></div>`
          : ""}
        ${stop.addressQuery && stop.addressQuery !== stop.office ? `<div class="small muted">${stop.addressQuery}</div>` : ""}
        <div class="mt-6">
          ${stop.coords
            ? `<span class="badge online">📍 Gate Pinned (${stop.coords})</span>`
            : `<span class="badge offline">⚠️ Text Search (No Gate Pin)</span>`}
        </div>
      </div>

      <div class="row-gap mt-8" style="flex-wrap:wrap;">
        <a href="${navUrl}" target="_blank" rel="noopener" class="btn btn-primary btn-sm" style="flex:1.4; text-align:center; text-decoration:none;">🧭 Navigate</a>
        <button type="button" class="btn btn-secondary btn-sm" data-open-trippin="${currentStopIdx}">📌 ${stop.coords ? "Edit Pin" : "Pin Gate"} / Link</button>
        ${stop.phone ? `<a href="tel:${stop.phone}" class="btn-call-pill" style="padding:7px 12px;">📞 Call</a>` : ""}
        <button type="button" id="btnSkipTripStop" class="btn btn-secondary btn-sm">⏭️ Skip</button>
      </div>

      <div class="mt-8">
        <div class="micro-label" style="margin-bottom:2px;">Tasks at This Stop:</div>
        ${stopItemsHTML}
      </div>

      ${reorderHTML}
    `;
    card.classList.remove("hidden");
  },

  // =========================================================
  // RELAY CHAIN SPAWNER, RESUME HELD & RETURN COLLECTION
  // =========================================================
  async createRelayLegFromTask(sourceTask, opts = {}) {
    const srcMeta = this.getRelayMeta(sourceTask);
    const chainId = srcMeta.chainId;
    const maxLeg = this.getLinkedRelayLegs(sourceTask).reduce((m, x) => Math.max(m, this.getLegNumber(x)), 1);
    const nextLegNum = maxLeg + 1;
    const nowIso = DateTimeHelper.nowLocalISO();
    const newTaskId = "TASK-" + Date.now() + "-" + Math.random().toString(36).slice(2, 5);

    const nextDir = opts.direction || ((sourceTask.Direction || "Outward") === "Inward" ? "Outward" : "Inward");
    const nextOffice = (opts.office || sourceTask.Office_Name || "").trim();
    const timing = opts.timing || "NOW";
    const isRetCol = Boolean(opts.isReturnCollection);

    let items = [];
    try { items = JSON.parse(sourceTask.Items_JSON || "[]"); } catch (e) {}
    if (!items.length) items = [{ nature: sourceTask.Nature || "File", number: "", date: "", description: sourceTask.Description || "" }];
    if (opts.newNumber !== undefined && opts.newNumber !== "") items[0].number = opts.newNumber;
    if (opts.newDescription) items[0].description = opts.newDescription;
    const summary = this.formatItemsSummary(items, sourceTask.Nature || "File");

    const nextTask = {
      ...sourceTask,
      Task_ID: newTaskId,
      Direction: nextDir,
      Office_Name: nextOffice,
      Created_DateTime: nowIso,
      Items_JSON: JSON.stringify(items),
      Items_Summary: summary,
      Description: items.map(it => it.description).filter(Boolean).join(" | "),
      Urgency: opts.urgency || sourceTask.Urgency || "Normal",
      Delivery_Status: timing === "HOLD" ? "Held for Correction" : "",
      Not_Delivered_Reason: isRetCol ? (opts.returnReason || "Returned for correction") : timing === "HOLD" ? `Awaiting preparation for Leg #${nextLegNum}` : "",
      Completed_DateTime: "",
      Stage2_Receiver_Name: "",
      Stage2_Comments: "",
      Receipt_Given: "",
      Receipt_No_Reason: "",
      Receiver_Name: timing === "HOLD" ? (sourceTask.Section || sourceTask.Stage2_Receiver_Name || "Section") : "",
      Reported_DateTime: timing === "HOLD" ? nowIso : ""
    };

    this.saveRelayMeta(nextTask, {
      chainId,
      legNumber: nextLegNum,
      isReturnCollection: isRetCol,
      attemptCount: 1,
      events: [{
        attempt: 1,
        outcome: isRetCol ? "Return Collection Scheduled" : timing === "HOLD" ? `Held for Preparation (${nextDir === "Inward" ? "Collection" : "Delivery"})` : `Scheduled (${nextDir === "Inward" ? "Collection" : "Delivery"})`,
        dt: nowIso,
        reason: isRetCol ? (opts.returnReason || "") : ""
      }]
    });

    this.saveRelayMeta(sourceTask, srcMeta);
    this.upsertLocalTask(sourceTask);
    await AppStore.pushAction("saveDelivery", sourceTask);
    this.upsertLocalTask(nextTask);
    await AppStore.pushAction("saveDelivery", nextTask);
    return nextTask;
  },

  async confirmResumeHeldFile(taskId) {
    const t = AppStore.deliveries.find(x => String(x.Task_ID) === String(taskId));
    if (!t) return;
    const modeBtn = document.querySelector("#resumeDocModeGroup button.selected");
    const mode = modeBtn ? modeBtn.dataset.rmode : "SAME";
    const nowIso = DateTimeHelper.nowLocalISO();
    const isInwardHeld = (t.Direction || "Outward") === "Inward";

    if (mode === "REPLACEMENT") {
      const newNum = document.getElementById("resumeNewNumberInput").value.trim();
      if (!newNum) { showToast("Enter the new replacement file / bill number."); document.getElementById("resumeNewNumberInput").focus(); return; }
      const newDesc = document.getElementById("resumeNewDescInput").value.trim();

      this.appendRelayEvent(t, { attempt: this.getAttemptNumber(t), outcome: `Replaced by New File/Bill #${newNum}`, dt: nowIso });
      t.Delivery_Status = isInwardHeld ? "Delivered" : "Returned & Closed";
      t.Not_Delivered_Reason = `${t.Not_Delivered_Reason || "Returned"} → Replaced by #${newNum}`;
      await AppStore.pushAction("saveDelivery", t);

      const newLeg = await this.createRelayLegFromTask(t, { direction: "Outward", office: t.Office_Name, newNumber: newNum, newDescription: newDesc, timing: "NOW" });
      document.getElementById("deliveryReportModal").classList.add("hidden");
      this.renderActiveTasks(); this.renderUnreportedTasks(); this.renderHistory();
      this.switchSubView("tasks");
      showToast(`Replacement #${newNum} queued in Scheduled (Leg #${this.getLegNumber(newLeg)}) ✓`);
      return;
    }

    if (isInwardHeld) {
      this.appendRelayEvent(t, { attempt: 1, outcome: "Corrected File Ready — Queued Next Delivery Leg", dt: nowIso });
      t.Delivery_Status = "Delivered";
      await AppStore.pushAction("saveDelivery", t);
      const nextLeg = await this.createRelayLegFromTask(t, { direction: "Outward", office: t.Office_Name, timing: "NOW" });
      document.getElementById("deliveryReportModal").classList.add("hidden");
      this.renderActiveTasks(); this.renderUnreportedTasks(); this.renderHistory();
      this.switchSubView("tasks");
      showToast(`Resumed in Scheduled as Leg #${this.getLegNumber(nextLeg)} Delivery ✓`);
      return;
    }

    const nextAtt = this.getAttemptNumber(t) + 1;
    this.appendRelayEvent(t, { attempt: nextAtt, outcome: "Resumed from Correction Hold", dt: nowIso }, { attemptCount: nextAtt });
    Object.assign(t, {
      Delivery_Status: "",
      Not_Delivered_Reason: "",
      Completed_DateTime: "",
      Stage2_Receiver_Name: "",
      Receipt_Given: "",
      Receipt_No_Reason: "",
      Reported_DateTime: "",
      Created_DateTime: nowIso
    });
    await AppStore.pushAction("saveDelivery", t);
    document.getElementById("deliveryReportModal").classList.add("hidden");
    this.renderActiveTasks(); this.renderUnreportedTasks(); this.renderHistory();
    this.switchSubView("tasks");
    showToast(`Resumed in Scheduled as Attempt #${nextAtt} ✓`);
  },

  async confirmContinueRelay(taskId) {
    const t = AppStore.deliveries.find(x => String(x.Task_ID) === String(taskId));
    if (!t) return;
    const dirBtn = document.querySelector("#relayNextDirGroup button.selected");
    const nextDir = dirBtn ? dirBtn.dataset.rdir : "Outward";
    const nextOffice = document.getElementById("relayNextOfficeInput").value.trim() || t.Office_Name;
    const nextNum = document.getElementById("relayNextNumberInput").value.trim();
    const timingBtn = document.querySelector("#relayTimingGroup button.selected");
    const timing = timingBtn ? timingBtn.dataset.rtiming : "NOW";

    const nextLeg = await this.createRelayLegFromTask(t, { direction: nextDir, office: nextOffice, newNumber: nextNum || undefined, timing });
    document.getElementById("deliveryReportModal").classList.add("hidden");
    this.renderActiveTasks(); this.renderUnreportedTasks(); this.renderHistory();
    if (timing === "HOLD") {
      this.switchSubView("history");
      showToast(`Leg #${this.getLegNumber(nextLeg)} held in Reported until ready ✓`);
    } else {
      this.switchSubView("tasks");
      showToast(`Leg #${this.getLegNumber(nextLeg)} added to Scheduled ✓`);
    }
  },

  async confirmPostDeliveryReturn(taskId) {
    const t = AppStore.deliveries.find(x => String(x.Task_ID) === String(taskId));
    if (!t) return;
    const reason = document.getElementById("postReturnReasonInput").value.trim();
    if (!reason) { showToast("Enter the mistake / objection reported by the office."); document.getElementById("postReturnReasonInput").focus(); return; }
    const modeBtn = document.querySelector("#postReturnModeGroup button.selected");
    const mode = modeBtn ? modeBtn.dataset.prmode : "PICKUP";

    const returnColLeg = await this.createRelayLegFromTask(t, { direction: "Inward", office: t.Office_Name, isReturnCollection: true, returnReason: reason, urgency: "Urgent", timing: "NOW" });
    document.getElementById("deliveryReportModal").classList.add("hidden");
    this.renderActiveTasks(); this.renderUnreportedTasks(); this.renderHistory();
    if (mode === "PICKUP") {
      this.switchSubView("tasks");
      showToast(`Return Collection (Leg #${this.getLegNumber(returnColLeg)}) added to Scheduled ✓`);
    } else {
      this.loadTask(returnColLeg.Task_ID, 2);
      showToast(`Log handover of returned file to section`);
    }
  },

  upsertLocalTask(taskObj) {
    const idx = AppStore.deliveries.findIndex(t => String(t.Task_ID) === String(taskObj.Task_ID));
    if (idx !== -1) AppStore.deliveries[idx] = { ...taskObj };
    else AppStore.deliveries.unshift({ ...taskObj });
  },

  openCancelTaskModal(taskId) {
    const t = AppStore.deliveries.find(x => String(x.Task_ID) === String(taskId));
    if (!t) return;
    this.cancellingTaskId = taskId;
    document.getElementById("cancelTaskSummary").innerHTML = `<strong>${t.Office_Name}</strong> • ${t.Items_Summary || t.Nature}`;
    document.getElementById("cancelTaskReason").value = "";
    document.getElementById("cancelTaskModal").classList.remove("hidden");
  },

  async confirmCancelTask() {
    if (!this.cancellingTaskId) return;
    const t = AppStore.deliveries.find(x => String(x.Task_ID) === String(this.cancellingTaskId));
    if (t) {
      const reason = document.getElementById("cancelTaskReason").value.trim();
      const nowIso = DateTimeHelper.nowLocalISO();
      this.appendRelayEvent(t, { attempt: this.getAttemptNumber(t), outcome: "Cancelled", dt: nowIso, reason: reason || "Cancelled by section/user" });
      t.Delivery_Status = "Cancelled";
      t.Not_Delivered_Reason = reason || "Cancelled by user";
      t.Reported_DateTime = nowIso;
      await AppStore.pushAction("saveDelivery", t);
      showToast("Task cancelled and moved to Reported");
    }
    this.cancellingTaskId = null;
    document.getElementById("cancelTaskModal").classList.add("hidden");
    this.renderActiveTasks(); this.renderUnreportedTasks(); this.renderHistory();
  },

  // =========================================================
  // GROUP REPORTING MODAL (DELIVERIES & POSTAGE BATCHES)
  // =========================================================
  openGroupReportModal() {
    const totalSelected = this.selectedUnrepIds.size + this.selectedUnrepPostageIds.size;
    if (!totalSelected) { showToast("Select at least 1 completed task first."); return; }
    this.groupReportIds = [...this.selectedUnrepIds];
    this.groupReportPostageIds = [...this.selectedUnrepPostageIds];

    const selectedTasks = this.groupReportIds.map(id => AppStore.deliveries.find(t => String(t.Task_ID) === String(id))).filter(Boolean);
    const selectedPostage = this.groupReportPostageIds.map(id => (AppStore.batches || []).find(b => String(b.Batch_ID) === String(id))).filter(Boolean);

    const summaryParts = [];
    if (selectedTasks.length) summaryParts.push(`${selectedTasks.length} Delivery Task(s)`);
    if (selectedPostage.length) summaryParts.push(`${selectedPostage.length} Postage Batch(es)`);

    const offices = [...new Set([...selectedTasks.map(t => t.Office_Name).filter(Boolean), ...(selectedPostage.length ? ["Post Office"] : [])])];
    document.getElementById("groupReportSummary").innerHTML = `
      <span class="som-strip-title">${summaryParts.join(" + ")} Selected</span>
      <span class="small muted">${offices.slice(0, 2).join(", ")}${offices.length > 2 ? "..." : ""}</span>
    `;

    this.setToggle("grpReceiptGivenGroup", "");
    this.applyReceiptModeUI("grp", "");
    document.getElementById("grpReceiptNoReason").value = "";
    document.getElementById("grpReceiverName").value = "";
    const dtInp = document.getElementById("grpReportedDT");
    dtInp.value = DateTimeHelper.nowLocalISO();
    dtInp.max = dtInp.value;

    const noReasons = AppStore.rankByFrequency(AppStore.deliveries.map(t => t.Receipt_No_Reason), CONFIG.DEFAULT_RECEIPT_NO_REASONS).slice(0, 5);
    document.getElementById("grpReceiptNoChips").innerHTML = noReasons.map(r => `<button type="button" class="smart-chip" data-grpfill="grpReceiptNoReason" data-grpval="${r}">${r}</button>`).join("");

    const receivers = AppStore.rankByFrequency([
      ...AppStore.deliveries.map(t => t.Receiver_Name),
      ...(AppStore.batches || []).map(b => b.Received_By || b.Tapal_Received_By)
    ]).slice(0, 6);
    document.getElementById("grpReceiverChips").innerHTML = receivers.map((n, i) => `<button type="button" class="smart-chip ${i === 0 ? "top-rank" : ""}" data-grpfill="grpReceiverName" data-grpval="${n}">${n}</button>`).join("");

    document.getElementById("groupReportModal").classList.remove("hidden");
  },

  async saveGroupReport() {
    const given = this.getToggle("grpReceiptGivenGroup");
    if (!given) { showToast("Select Receipt / Reporting option."); return; }
    const noReason = document.getElementById("grpReceiptNoReason").value.trim();
    const receiver = document.getElementById("grpReceiverName").value.trim();
    const repDT = document.getElementById("grpReportedDT").value || DateTimeHelper.nowLocalISO();

    if (given === "No" && !noReason) { showToast("Enter reason why receipt was not given."); document.getElementById("grpReceiptNoReason").focus(); return; }
    if ((given === "Yes" || given === "Not Required") && !receiver) {
      showToast(given === "Not Required" ? "Enter staff informed verbally." : "Enter Receiver's Name.");
      document.getElementById("grpReceiverName").focus();
      return;
    }

    const updatedTasks = [];
    this.groupReportIds.forEach(id => {
      const t = AppStore.deliveries.find(x => String(x.Task_ID) === String(id));
      if (t) {
        t.Receipt_Given = given;
        t.Receipt_No_Reason = given === "No" ? noReason : "";
        t.Receiver_Name = (given === "Yes" || given === "Not Required") ? receiver : "";
        t.Reported_DateTime = (given === "Yes" || given === "Not Required") ? repDT : DateTimeHelper.nowLocalISO();
        this.appendRelayEvent(t, {
          attempt: this.getAttemptNumber(t),
          outcome: given === "Yes" ? "Receipt Submitted" : given === "Not Required" ? "Reported (Verbal — No Receipt Required)" : "Reported (No Receipt)",
          dt: t.Reported_DateTime,
          receiver: (given === "Yes" || given === "Not Required") ? receiver : "",
          reason: given === "No" ? noReason : ""
        });
        updatedTasks.push({ ...t });
      }
    });

    const updatedPostage = [];
    this.groupReportPostageIds.forEach(id => {
      const b = (AppStore.batches || []).find(x => String(x.Batch_ID) === String(id));
      if (b) {
        if (given === "No") { b.Given_To_Tapal = "No"; b.Tapal_No_Reason = noReason; }
        else { b.Given_To_Tapal = "Yes"; b.Received_By = receiver; b.Tapal_Received_By = receiver; b.Given_DateTime = repDT; b.Tapal_DateTime = repDT; }
        updatedPostage.push({ ...b });
      }
    });

    this.groupReportIds = [];
    this.groupReportPostageIds = [];
    this.selectedUnrepIds.clear();
    this.selectedUnrepPostageIds.clear();
    document.getElementById("groupReportModal").classList.add("hidden");

    if (updatedTasks.length) await AppStore.pushAction("saveDeliveryBatch", updatedTasks);
    for (const b of updatedPostage) await AppStore.pushAction("saveBatch", b);
    if (updatedPostage.length && typeof PostageModule !== "undefined") {
      if (typeof PostageModule.renderHistory === "function") PostageModule.renderHistory();
      if (typeof PostageModule.renderSearch === "function") PostageModule.renderSearch();
    }

    showToast(`Reported ${updatedTasks.length + updatedPostage.length} item(s) ✓`);
    this.renderUnreportedTasks();
    if (updatedTasks.length) this.switchSubView("history");
  },

  // =========================================================
  // SUMMARIES & LEARNED OPTIONS
  // =========================================================
  updateStageSummaries() {
    const t = this.currentTask;
    const dir = t.Direction || "Outward";

    if (dir === "Enquiry") {
      const s1Done = Boolean(t.Office_Name && t.Enquiry_Text);
      document.getElementById("dSummary1").textContent = s1Done ? `To ${t.Office_Name} (Enquirer: ${t.Enquirer_Name || "Staff"})` : "Not saved yet";
      const s2Done = Boolean(t.Reply_Text);
      document.getElementById("dSummary2").textContent = s2Done ? `Reply${t.Respondent_Name ? " by " + t.Respondent_Name : ""} (${DateTimeHelper.formatShort(t.Reply_DateTime)})` : "Pending";
      const s3Done = t.Report_Status === "Reported";
      document.getElementById("dSummary3").textContent = t.Report_Status ? `${t.Report_Status}${t.Report_Method ? " via " + t.Report_Method : ""}` : "Pending";
      document.getElementById("dCard1").classList.toggle("completed", s1Done);
      document.getElementById("dCard2").classList.toggle("completed", s2Done);
      document.getElementById("dCard3").classList.toggle("completed", s3Done);
      return;
    }

    if (dir === "Round-Trip") {
      const s1Done = Boolean(t.File_Given_By && t.Created_DateTime);
      document.getElementById("dSummary1").textContent = s1Done ? `${t.Items_Summary || t.Nature} (Given by ${t.File_Given_By})` : "Not saved yet";
      let stops = [];
      try { const parsed = JSON.parse(t.RoundTrip_Stops_JSON || "[]"); if (Array.isArray(parsed)) stops = parsed; } catch (e) {}
      const validStops = stops.filter(s => s.office);
      document.getElementById("dSummary2").textContent = validStops.length ? validStops.map(s => `${s.office}${s.action ? " [" + s.action + "]" : ""}`).join(" → ") : "Pending";
      const s3Done = t.Delivery_Status === "Returned" && Boolean(t.Receipt_Given);
      document.getElementById("dSummary3").textContent = s3Done ? `Received by ${t.Stage2_Receiver_Name} • ${t.Receipt_Given === "Not Required" ? "Verbal" : `Receipt: ${t.Receipt_Given}`}` : "Pending";
      document.getElementById("dCard1").classList.toggle("completed", s1Done);
      document.getElementById("dCard2").classList.toggle("completed", validStops.length > 0);
      document.getElementById("dCard3").classList.toggle("completed", s3Done);
      return;
    }

    const s1Done = Boolean(t.Office_Name && t.Created_DateTime);
    const isNil = this.isNilCollection(t) || (dir === "Inward" && this.getToggle("dCollectionResultToggle") === "Nil");
    const isSched = this.isScheduledPickup(t);
    document.getElementById("dSummary1").textContent = s1Done
      ? (isNil ? `Visited ${t.Office_Name} • Nil (${DateTimeHelper.formatShort(t.Created_DateTime)})` : isSched ? `Scheduled Pickup from ${t.Office_Name} • ${t.Items_Summary || t.Nature}` : `${dir === "Inward" ? "From" : "To"} ${t.Office_Name} • ${t.Items_Summary || t.Nature} [${t.Urgency}]`)
      : "Not saved yet";
    document.getElementById("dCard1").classList.toggle("completed", s1Done);

    const s2Done = ["Delivered", "Returned", "Held for Correction", "Returned & Closed"].includes(t.Delivery_Status);
    document.getElementById("dSummary2").textContent = isSched
      ? (t.Not_Delivered_Reason ? `Not Collected: ${t.Not_Delivered_Reason}` : "Awaiting pickup at office")
      : t.Delivery_Status ? `${t.Delivery_Status}${t.Stage2_Receiver_Name ? " → " + t.Stage2_Receiver_Name : ""} (${DateTimeHelper.formatShort(t.Completed_DateTime)})` : "Pending";
    document.getElementById("dCard2").classList.toggle("completed", s2Done);

    const s3Done = Boolean(t.Receipt_Given) || t.Delivery_Status === "Returned & Closed" || t.Delivery_Status === "Held for Correction";
    const recText = t.Receipt_Given === "Not Required" ? "Verbal (No Receipt Req.)" : `Receipt: ${t.Receipt_Given}`;
    document.getElementById("dSummary3").textContent = t.Delivery_Status === "Returned"
      ? "Awaiting handover back to section"
      : s3Done ? `${t.Delivery_Status === "Held for Correction" ? "Held for Correction" : t.Delivery_Status === "Returned & Closed" ? "Returned & Closed" : recText}${t.Receiver_Name ? " (" + t.Receiver_Name + ")" : ""}` : "Pending";
    document.getElementById("dCard3").classList.toggle("completed", s3Done);
  },

  refreshLearnedOptions() {
    const dirOffices = (typeof AppStore !== "undefined" && Array.isArray(AppStore.addresses))
      ? AppStore.addresses.filter(a => typeof AddressModule !== "undefined" && AddressModule.getCategory(a) === "Office").map(a => a.School)
      : [];
    const offices = AppStore.rankByFrequency([...AppStore.deliveries.map(t => t.Office_Name), ...dirOffices], CONFIG.DEFAULT_OFFICES);
    const desigs = AppStore.rankByFrequency(AppStore.deliveries.map(t => t.Designation), CONFIG.DEFAULT_DESIGNATIONS);
    const sections = AppStore.rankByFrequency(AppStore.deliveries.map(t => t.Section), CONFIG.DEFAULT_SECTIONS);
    const natures = AppStore.rankByFrequency(AppStore.deliveries.map(t => t.Nature).filter(n => n !== "Nil Visit"), CONFIG.DEFAULT_NATURES);

    document.getElementById("dOfficeList").innerHTML = offices.map(v => `<option value="${v}">`).join("");
    document.getElementById("dDesigList").innerHTML = desigs.map(v => `<option value="${v}">`).join("");
    document.getElementById("dSectionList").innerHTML = sections.map(v => `<option value="${v}">`).join("");
    document.getElementById("dNatureList").innerHTML = natures.map(v => `<option value="${v}">`).join("");

    document.getElementById("dOfficeChips").innerHTML = offices.slice(0, 5).map(v => `<button type="button" class="smart-chip" data-dfill="dOfficeName" data-dval="${v}">${v}</button>`).join("");
    document.getElementById("dEnquiryOfficeChips").innerHTML = offices.slice(0, 5).map(v => `<button type="button" class="smart-chip" data-dfill="dEnquiryOfficeName" data-dval="${v}">${v}</button>`).join("");
    document.getElementById("dDesigChips").innerHTML = desigs.slice(0, 5).map(v => `<button type="button" class="smart-chip" data-dfill="dDesignation" data-dval="${v}">${v}</button>`).join("");
    document.getElementById("dSectionChips").innerHTML = sections.slice(0, 5).map(v => `<button type="button" class="smart-chip" data-dfill="dSection" data-dval="${v}">${v}</button>`).join("");
    document.getElementById("dNatureChips").innerHTML = natures.slice(0, 6).map(v => `<button type="button" class="smart-chip" data-dfill="dNature" data-dval="${v}">${v}</button>`).join("");

    const prefixes = [];
    const pastDescs = [];
    AppStore.deliveries.forEach(t => {
      try {
        JSON.parse(t.Items_JSON || "[]").forEach(it => {
          const m = String(it.number || "").match(/^([A-Za-z0-9\-/]+\/)/);
          if (m) prefixes.push(m[1]);
          if (it.description && String(it.description).trim()) pastDescs.push(String(it.description).trim());
        });
      } catch (e) {}
    });

    const patternChips = AppStore.rankByFrequency(prefixes).slice(0, 3).map(p => `<button type="button" class="smart-chip" data-dpattern="${p}">+ ${p}...</button>`).join("");
    const descChips = AppStore.rankByFrequency(pastDescs).slice(0, 3).map(d => `<button type="button" class="smart-chip" data-ddesc="${d.replace(/"/g, "&quot;")}">+ ${d.slice(0, 26)}${d.length > 26 ? "…" : ""}</button>`).join("");
    document.getElementById("dPatternChips").innerHTML = patternChips + descChips;

    const notDelivReasons = AppStore.rankByFrequency(AppStore.deliveries.map(t => t.Not_Delivered_Reason), [...CONFIG.DEFAULT_NOT_DELIVERED_REASONS, "Signature missing", "Wrong enclosure", "Treasury objection"]).slice(0, 6);
    document.getElementById("dNotDelivChips").innerHTML = notDelivReasons.map(r => `<button type="button" class="smart-chip" data-dfill="dNotDelivReason" data-dval="${r}">${r}</button>`).join("");
    document.getElementById("dPickupNotColChips").innerHTML = notDelivReasons.map(r => `<button type="button" class="smart-chip" data-dfill="dPickupNotColReason" data-dval="${r}">${r}</button>`).join("");

    const ourStaff = AppStore.rankByFrequency([
      ...AppStore.deliveries.map(t => t.Enquirer_Name),
      ...AppStore.deliveries.map(t => t.File_Given_By),
      ...AppStore.deliveries.map(t => t.Receiver_Name),
      ...AppStore.deliveries.filter(t => (t.Direction === "Inward" && !this.isNilCollection(t)) || t.Direction === "Round-Trip").map(t => t.Stage2_Receiver_Name)
    ]).slice(0, 6);

    ["dEnquirerChips", "dFileGivenByChips", "dPickupReceiverChips", "dRtDocReceiverChips", "dRtReceiptReceiverChips"].forEach((chipId, i) => {
      const targetIds = ["dEnquirerName", "dFileGivenBy", "dPickupReceiverName", "dRtDocReceiverName", "dRtReceiptReceiverName"];
      document.getElementById(chipId).innerHTML = ourStaff.map(n => `<button type="button" class="smart-chip" data-dfill="${targetIds[i]}" data-dval="${n}">${n}</button>`).join("");
    });
    document.getElementById("dReturnSectionChips").innerHTML = [...ourStaff, ...sections.slice(0, 3)].slice(0, 6).map(n => `<button type="button" class="smart-chip" data-dfill="dReturnSectionReceiver" data-dval="${n}">${n}</button>`).join("");
    document.getElementById("dRespondentChips").innerHTML = AppStore.rankByFrequency(AppStore.deliveries.map(t => t.Respondent_Name)).slice(0, 6).map(n => `<button type="button" class="smart-chip" data-dfill="dRespondentName" data-dval="${n}">${n}</button>`).join("");

    const isInward = (this.currentTask && (this.currentTask.Direction || "Outward") === "Inward");
    const s2Pool = isInward ? ourStaff : AppStore.rankByFrequency(AppStore.deliveries.filter(t => (t.Direction || "Outward") === "Outward").map(t => t.Stage2_Receiver_Name)).slice(0, 6);
    document.getElementById("dStage2ReceiverChips").innerHTML = s2Pool.map((n, i) => `<button type="button" class="smart-chip ${i === 0 ? "top-rank" : ""}" data-dfill="dStage2ReceiverName" data-dval="${n}">${n}</button>`).join("");

    const recNoReasons = AppStore.rankByFrequency(AppStore.deliveries.map(t => t.Receipt_No_Reason), CONFIG.DEFAULT_RECEIPT_NO_REASONS).slice(0, 5);
    document.getElementById("dReceiptNoChips").innerHTML = recNoReasons.map(r => `<button type="button" class="smart-chip" data-dfill="dReceiptNoReason" data-dval="${r}">${r}</button>`).join("");
    document.getElementById("dRtReceiptNoChips").innerHTML = recNoReasons.map(r => `<button type="button" class="smart-chip" data-dfill="dRtReceiptNoReason" data-dval="${r}">${r}</button>`).join("");
    document.getElementById("dReceiverChips").innerHTML = ourStaff.map((n, i) => `<button type="button" class="smart-chip ${i === 0 ? "top-rank" : ""}" data-dfill="dReceiverName" data-dval="${n}">${n}</button>`).join("");
  },

  // =========================================================
  // UNIFIED SCHEDULED, COMPLETED & REPORTED LISTS
  // =========================================================
  urgencyWeight(u) { return u === "Very Urgent" ? 3 : u === "Urgent" ? 2 : 1; },

  renderActiveTasks() {
    this.renderTripPlannerCard();
    this.renderActiveTripCard();

    const activeTasks = this.getSchedulableTasks();
    const scheduledPostage = this.getSchedulablePostage();
    const totalCount = activeTasks.length + scheduledPostage.length;
    document.getElementById("dTasksCount").textContent = totalCount;

    activeTasks.sort((a, b) => (this.urgencyWeight(b.Urgency) - this.urgencyWeight(a.Urgency)) ||
      String(a.Planned_Delivery_DT || a.Created_DateTime).localeCompare(String(b.Planned_Delivery_DT || b.Created_DateTime)));

    const wrap = document.getElementById("dActiveTasksList");
    if (!totalCount) { wrap.innerHTML = `<div class="card muted small">No scheduled tasks.</div>`; return; }

    const postageCardsHTML = scheduledPostage.map(b => `
      <div class="history-item">
        <div class="card-line">
          <div class="card-line-text"><span class="badge primary">✉️ Postage</span> <strong style="margin-left:4px;">Post Office</strong> <span class="muted small">• SOM #${b.SOM_Number}</span></div>
          <div class="card-line-actions"><button type="button" class="btn-mini accent" data-inspect-pbatch="${b.Batch_ID}">View</button></div>
        </div>
        <div class="card-line small"><span class="card-line-text">1. ${b.Total_Articles} Postage (Speed: ${b.Speed_Posts || 0}, R Parcel: ${b.Registered_Parcels || 0}, Ordinary: ${b.Ordinary_Posts || 0})</span></div>
        <div class="row-between mt-8">
          <button type="button" class="btn-mini" data-load-pbatch="${b.Batch_ID}" data-pstage="1">Edit</button>
          <button type="button" class="btn-mini accent" data-load-pbatch="${b.Batch_ID}" data-pstage="2">Posting →</button>
        </div>
      </div>
    `).join("");

    const taskCardsHTML = activeTasks.map(t => {
      const dir = t.Direction || "Outward";
      const isRetCol = this.isReturnCollection(t);
      const isSchedPickup = this.isScheduledPickup(t);
      const cardClass = t.Urgency === "Very Urgent" ? "very-urgent" : t.Urgency === "Urgent" ? "urgent" : "";
      const urgPill = t.Urgency === "Very Urgent" ? `<span class="urg-pill-very">Very Urgent</span>` : t.Urgency === "Urgent" ? `<span class="urg-pill-urgent">Urgent</span>` : "";
      const info = this.resolveOfficeMatch(t.Office_Name);

      let nextBtnText = "Delivery →";
      let nextStage = 2;
      if (isSchedPickup) nextBtnText = "Pickup →";
      else if (isRetCol) nextBtnText = "Return Handover →";
      else if (this.isReturnPickup(t)) nextBtnText = "Log Pickup →";
      else if (dir === "Inward") nextBtnText = "Handover →";
      else if (dir === "Enquiry") nextBtnText = "Reply →";
      else if (dir === "Round-Trip") {
        let stops = [];
        try { const parsed = JSON.parse(t.RoundTrip_Stops_JSON || "[]"); if (Array.isArray(parsed)) stops = parsed; } catch (e) {}
        const validStops = stops.filter(s => s.office);
        if (validStops.length && validStops[validStops.length - 1].connectNext === "No") { nextBtnText = "Return →"; nextStage = 3; }
        else nextBtnText = "Movement →";
      }

      return `
        <div class="history-item ${cardClass}">
          <div class="card-line">
            <div class="card-line-text">
              ${this.getDirectionBadgeHTML(t)}
              <strong style="margin-left:4px;">${t.Office_Name}</strong>${info.coords ? " 📍" : ""}${t.Section ? ` <span class="muted small">• ${t.Section}</span>` : ""}
            </div>
            <div class="card-line-actions">
              ${urgPill}
              <button type="button" class="btn-mini accent" data-inspect-dtask="${t.Task_ID}">View</button>
            </div>
          </div>
          ${this.buildItemLinesHTML(t)}
          ${(isRetCol || this.isReturnPickup(t) || isSchedPickup) && t.Not_Delivered_Reason ? `<div class="exception-pill">Reason: ${t.Not_Delivered_Reason}</div>` : ""}
          <div class="row-between mt-8">
            <div class="row-gap">
              <button type="button" class="btn-mini" data-load-dtask="${t.Task_ID}" data-dopen-stage="1">Edit</button>
              <button type="button" class="btn-mini" style="color:var(--danger);" data-cancel-dtask="${t.Task_ID}">Cancel</button>
            </div>
            <button type="button" class="btn-mini accent" data-load-dtask="${t.Task_ID}" data-dopen-stage="${nextStage}">${nextBtnText}</button>
          </div>
        </div>`;
    }).join("");

    wrap.innerHTML = taskCardsHTML + postageCardsHTML;
  },

  renderUnreportedTasks() {
    const unrepTasks = AppStore.deliveries.filter(t => {
      if (this.isCancelledTask(t) || this.isHeldForCorrection(t) || this.isReturnedClosed(t) || this.isScheduledPickup(t)) return false;
      const dir = t.Direction || "Outward";
      if (dir === "Outward" && (t.Delivery_Status === "Delivered" || t.Delivery_Status === "Returned") && !t.Receipt_Given) return true;
      if (dir === "Inward" && this.getLegNumber(t) <= 1 && !this.isReturnCollection(t) && !this.isNilCollection(t) && t.Delivery_Status !== "Delivered") return true;
      if (dir === "Enquiry" && t.Reply_Text && t.Report_Status !== "Reported") return true;
      return false;
    });

    const unrepPostage = (AppStore.batches || []).filter(b => (b.SOM_Received || b.Receipt_Received) && b.Given_To_Tapal !== "Yes");
    const totalUnrep = unrepTasks.length + unrepPostage.length;
    document.getElementById("dUnrepCount").textContent = totalUnrep;
    document.getElementById("dSelectedUnrepCount").textContent = this.selectedUnrepIds.size + this.selectedUnrepPostageIds.size;

    const batchableTasks = unrepTasks.filter(t => (t.Direction || "Outward") === "Outward" && t.Delivery_Status === "Delivered");
    const totalSelectable = batchableTasks.length + unrepPostage.length;
    const masterChk = document.getElementById("chkSelectAllUnrep");
    if (masterChk) {
      masterChk.checked = totalSelectable > 0 &&
        batchableTasks.every(t => this.selectedUnrepIds.has(t.Task_ID)) &&
        unrepPostage.every(b => this.selectedUnrepPostageIds.has(String(b.Batch_ID)));
    }

    const wrap = document.getElementById("dUnreportedTasksList");
    if (!totalUnrep) { wrap.innerHTML = `<div class="card muted small">No completed tasks awaiting reporting.</div>`; return; }

    const taskHTML = unrepTasks.map(t => {
      const dir = t.Direction || "Outward";
      const checked = this.selectedUnrepIds.has(t.Task_ID);
      const isBatchable = dir === "Outward" && t.Delivery_Status === "Delivered";
      const isInward = dir === "Inward";
      const isEnq = dir === "Enquiry";
      const isReturned = t.Delivery_Status === "Returned";
      const row3Text = isReturned ? `Returned (${DateTimeHelper.formatShort(t.Completed_DateTime) || "—"}) — ${t.Not_Delivered_Reason || "Needs correction"}`
        : isInward ? `Collected: ${DateTimeHelper.formatShort(t.Created_DateTime) || "—"}`
        : isEnq ? `${DateTimeHelper.formatShort(t.Reply_DateTime) || "—"} - ${t.Respondent_Name || t.Reply_Text || "—"}`
        : `${DateTimeHelper.formatShort(t.Completed_DateTime) || "—"} - ${t.Stage2_Receiver_Name || "—"}`;

      return `
        <div class="history-item ${checked ? "checked" : ""}">
          <div class="card-line">
            <label class="card-line-text" style="display:flex; align-items:center; gap:6px; margin:0; cursor:pointer;">
              ${isBatchable ? `<input type="checkbox" data-unrep-chk="${t.Task_ID}" ${checked ? "checked" : ""} style="width:16px; height:16px; flex-shrink:0;" />` : ""}
              ${this.getDirectionBadgeHTML(t)}
              <strong>${t.Office_Name}</strong>${t.Section ? ` <span class="muted small">• ${t.Section}</span>` : ""}
            </label>
            <div class="card-line-actions"><button type="button" class="btn-mini accent" data-inspect-dtask="${t.Task_ID}">View</button></div>
          </div>
          ${this.buildItemLinesHTML(t)}
          <div class="card-line small muted"><span class="card-line-text">${row3Text}</span></div>
          <div class="row-between mt-8">
            <button type="button" class="btn-mini" data-load-dtask="${t.Task_ID}" data-dopen-stage="1">Edit</button>
            <button type="button" class="btn-mini accent" data-load-dtask="${t.Task_ID}" data-dopen-stage="${isInward ? 2 : 3}">${isReturned ? "Return Handover →" : isInward ? "Handover →" : "Reporting →"}</button>
          </div>
        </div>`;
    }).join("");

    const postageHTML = unrepPostage.map(b => {
      const pChecked = this.selectedUnrepPostageIds.has(String(b.Batch_ID));
      return `
        <div class="history-item ${pChecked ? "checked" : ""}">
          <div class="card-line">
            <label class="card-line-text" style="display:flex; align-items:center; gap:6px; margin:0; cursor:pointer;">
              <input type="checkbox" data-unrep-pchk="${b.Batch_ID}" ${pChecked ? "checked" : ""} style="width:16px; height:16px; flex-shrink:0;" />
              <span class="badge online">✉️ Postage</span>
              <strong style="margin-left:2px;">Post Office</strong> <span class="muted small">• SOM #${b.SOM_Number}</span>
            </label>
            <div class="card-line-actions"><button type="button" class="btn-mini accent" data-inspect-pbatch="${b.Batch_ID}">View</button></div>
          </div>
          <div class="card-line small"><span class="card-line-text">1. ${b.Total_Articles} Postage (Speed: ${b.Speed_Posts || 0}, R Parcel: ${b.Registered_Parcels || 0}, Ordinary: ${b.Ordinary_Posts || 0})</span></div>
          <div class="card-line small muted"><span class="card-line-text">${DateTimeHelper.formatShort(b.Delivered_DateTime || b.Received_DateTime)} - Counter ${b.Counter_Number || "—"}</span></div>
          <div class="row-between mt-8">
            <button type="button" class="btn-mini" data-load-pbatch="${b.Batch_ID}" data-pstage="2">Edit</button>
            <button type="button" class="btn-mini accent" data-load-pbatch="${b.Batch_ID}" data-pstage="3">Reporting →</button>
          </div>
        </div>
      `;
    }).join("");

    wrap.innerHTML = taskHTML + postageHTML;
  },

  historyTimestamp(t) {
    return DateTimeHelper.timestampMs(t.Reported_DateTime || t.Completed_DateTime || t.Reply_DateTime || t.Created_DateTime, t.Task_ID);
  },

  renderHistory() {
    const completed = AppStore.deliveries.filter(t => this.isCompletedLifecycle(t));
    this.populateSelectFilter("dHistoryFilterOffice", completed.map(t => t.Office_Name), "Office: All");
    this.populateSelectFilter("dHistoryFilterNature", completed.map(t => t.Nature).filter(n => n !== "Nil Visit"), "Nature: All");
    this.populateSelectFilter("dHistoryFilterDesig", completed.map(t => t.Designation), "Designation: All");
    const allPeople = completed.flatMap(t => [t.Stage2_Receiver_Name, t.Receiver_Name, t.Enquirer_Name, t.Respondent_Name, t.File_Given_By]).filter(p => p && p !== "Nil (No Docs)");
    this.populateSelectFilter("dHistoryFilterReceiver", allPeople, "Staff / Person: All");

    const q = document.getElementById("dHistorySearch").value.trim().toLowerCase();
    const sortBy = document.getElementById("dHistorySort").value;
    const fDir = document.getElementById("dHistoryFilterDirection").value;
    const fStatus = document.getElementById("dHistoryFilterStatus").value;
    const fOffice = document.getElementById("dHistoryFilterOffice").value;
    const fNature = document.getElementById("dHistoryFilterNature").value;
    const fDesig = document.getElementById("dHistoryFilterDesig").value;
    const fReceiver = document.getElementById("dHistoryFilterReceiver").value;
    const dFrom = document.getElementById("dHistoryDateFrom").value;
    const dTo = document.getElementById("dHistoryDateTo").value;

    const activeFilterCount = [fDir !== "ALL", fStatus !== "ALL", fOffice !== "ALL", fNature !== "ALL", fDesig !== "ALL", fReceiver !== "ALL", Boolean(dFrom), Boolean(dTo)].filter(Boolean).length;
    const toggleBtn = document.getElementById("btnToggleHistoryFilters");
    if (toggleBtn) {
      const arrow = this.filtersOpen ? "▴" : "▾";
      toggleBtn.textContent = activeFilterCount > 0 ? `Filters (${activeFilterCount}) ${arrow}` : `Filters ${arrow}`;
      toggleBtn.classList.toggle("active-filter", activeFilterCount > 0);
    }

    let list = [...completed];
    if (fDir === "Inward_Docs") list = list.filter(t => (t.Direction || "Outward") === "Inward" && !this.isNilCollection(t));
    else if (fDir === "Inward_Nil") list = list.filter(t => this.isNilCollection(t));
    else if (fDir !== "ALL") list = list.filter(t => (t.Direction || "Outward") === fDir);

    if (fStatus === "GIVEN") list = list.filter(t => t.Receipt_Given === "Yes");
    if (fStatus === "NOT_REQUIRED") list = list.filter(t => t.Receipt_Given === "Not Required");
    if (fStatus === "NOT_GIVEN") list = list.filter(t => t.Receipt_Given === "No");
    if (fStatus === "HELD") list = list.filter(t => this.isHeldForCorrection(t));
    if (fStatus === "RETURNED_CLOSED") list = list.filter(t => this.isReturnedClosed(t));
    if (fStatus === "CANCELLED") list = list.filter(t => this.isCancelledTask(t));

    if (fOffice !== "ALL") list = list.filter(t => t.Office_Name === fOffice);
    if (fNature !== "ALL") list = list.filter(t => t.Nature === fNature);
    if (fDesig !== "ALL") list = list.filter(t => t.Designation === fDesig);
    if (fReceiver !== "ALL") list = list.filter(t => [t.Stage2_Receiver_Name, t.Receiver_Name, t.Enquirer_Name, t.Respondent_Name, t.File_Given_By].includes(fReceiver));
    if (dFrom) list = list.filter(t => (t.Reported_DateTime || t.Completed_DateTime || t.Created_DateTime || "").slice(0, 10) >= dFrom);
    if (dTo) list = list.filter(t => (t.Reported_DateTime || t.Completed_DateTime || t.Created_DateTime || "").slice(0, 10) <= dTo);

    if (q) {
      list = list.filter(t => [
        t.Office_Name, t.Designation, t.Section, t.Nature, t.Items_Summary, t.Description,
        t.Stage2_Comments, t.Stage2_Receiver_Name, t.Receiver_Name, t.Enquirer_Name,
        t.Respondent_Name, t.Enquiry_Text, t.Reply_Text, t.File_Given_By, t.RoundTrip_Stops_JSON, t.Items_JSON, t.Not_Delivered_Reason
      ].filter(Boolean).join(" ").toLowerCase().includes(q));
    }

    if (sortBy === "OLDEST") list.sort((a, b) => this.historyTimestamp(a) - this.historyTimestamp(b));
    else if (sortBy === "OFFICE") list.sort((a, b) => String(a.Office_Name).localeCompare(String(b.Office_Name)));
    else if (sortBy === "NATURE") list.sort((a, b) => String(a.Nature).localeCompare(String(b.Nature)));
    else list.sort((a, b) => this.historyTimestamp(b) - this.historyTimestamp(a));

    document.getElementById("dHistoryCountLabel").textContent = `${list.length} record(s)`;
    const wrap = document.getElementById("dHistoryList");
    if (!list.length) { wrap.innerHTML = `<div class="card muted small">No matching reported records.</div>`; return; }

    const formatReceiptLine = (t) => {
      if (t.Receipt_Given === "Yes") return `${DateTimeHelper.formatShort(t.Reported_DateTime) || "—"} - ${t.Receiver_Name || "—"}`;
      if (t.Receipt_Given === "Not Required") return `Verbal (No Receipt Req.)${t.Receiver_Name ? ` - ${t.Receiver_Name}` : ""} (${DateTimeHelper.formatShort(t.Reported_DateTime) || "—"})`;
      return `No Receipt${t.Receipt_No_Reason ? " - " + t.Receipt_No_Reason : ""}`;
    };

    wrap.innerHTML = list.map(t => {
      const dir = t.Direction || "Outward";
      const isNil = this.isNilCollection(t);
      const isCancelled = this.isCancelledTask(t);
      const isHeld = this.isHeldForCorrection(t);
      const isRetClosed = this.isReturnedClosed(t);
      let row3Text = "";
      let row4Text = "";

      if (isCancelled) {
        row3Text = `${DateTimeHelper.formatShort(t.Reported_DateTime || t.Created_DateTime) || "—"} - ${t.Not_Delivered_Reason || "Cancelled"}`;
      } else if (isHeld || isRetClosed) {
        row3Text = `Held/Returned at ${t.Receiver_Name || t.Stage2_Receiver_Name || "Section"} (${DateTimeHelper.formatShort(t.Reported_DateTime || t.Completed_DateTime) || "—"})`;
        row4Text = t.Not_Delivered_Reason ? `Reason: ${t.Not_Delivered_Reason}` : "";
      } else if (isNil) {
        row3Text = `${DateTimeHelper.formatShort(t.Created_DateTime) || "—"} - Nil Visit`;
      } else if (dir === "Inward") {
        row3Text = `${DateTimeHelper.formatShort(t.Completed_DateTime) || "—"} - ${t.Stage2_Receiver_Name || "—"}`;
        row4Text = this.isReturnCollection(t) && t.Not_Delivered_Reason ? `Reason: ${t.Not_Delivered_Reason}` : "";
      } else if (dir === "Enquiry") {
        row3Text = `${DateTimeHelper.formatShort(t.Reply_DateTime) || "—"} - ${t.Respondent_Name || "—"}`;
        row4Text = `${DateTimeHelper.formatShort(t.Reported_DateTime) || "—"} - ${t.Enquirer_Name || "—"}${t.Report_Method ? " (" + t.Report_Method + ")" : ""}`;
      } else if (dir === "Round-Trip") {
        row3Text = `${DateTimeHelper.formatShort(t.Reported_DateTime) || "—"} - ${t.Stage2_Receiver_Name || "—"}`;
        row4Text = formatReceiptLine(t);
      } else {
        row3Text = `${DateTimeHelper.formatShort(t.Completed_DateTime) || "—"} - ${t.Stage2_Receiver_Name || "—"}`;
        row4Text = formatReceiptLine(t);
      }

      return `
        <div class="history-item">
          <div class="card-line">
            <div class="card-line-text">
              ${this.getDirectionBadgeHTML(t)}
              <strong style="margin-left:4px;">${t.Office_Name}</strong>${t.Section ? ` <span class="muted small">• ${t.Section}</span>` : ""}
            </div>
            <div class="card-line-actions"><button type="button" class="btn-mini accent" data-inspect-dtask="${t.Task_ID}">View</button></div>
          </div>
          ${this.buildItemLinesHTML(t)}
          <div class="card-line small muted"><span class="card-line-text">${row3Text}</span></div>
          ${row4Text ? `<div class="card-line small muted"><span class="card-line-text">${row4Text}</span></div>` : ""}
        </div>`;
    }).join("");
  },

  populateSelectFilter(selectId, rawValues, defaultLabel) {
    const sel = document.getElementById(selectId);
    const current = sel.value;
    const unique = [...new Set(rawValues.filter(Boolean))].sort();
    sel.innerHTML = `<option value="ALL">${defaultLabel}</option>` + unique.map(v => `<option value="${v}">${v}</option>`).join("");
    if (unique.includes(current)) sel.value = current;
  },

  // =========================================================
  // 4-SECTION REVERSE-CHRONOLOGICAL TASK DETAILED REPORT
  // =========================================================
  formatDurationLabel(startIso, endIso, prefix) {
    const startMs = DateTimeHelper.timestampMs(startIso, "");
    const endMs = endIso ? DateTimeHelper.timestampMs(endIso, "") : Date.now();
    if (!startMs || !endMs || endMs < startMs) return "";
    const days = Math.floor((endMs - startMs) / 86400000);
    return days <= 0 ? `${prefix}: Same day` : `${prefix}: ${days} day${days === 1 ? "" : "s"}`;
  },

  buildLegEventsNewestFirst(leg) {
    const dir = leg.Direction || "Outward";
    const stored = this.getMovementChain(leg).filter(e => e && e.outcome);
    if (stored.length) {
      return [...stored].reverse().map(ev => ({ label: ev.outcome, dt: ev.dt, actor: ev.receiver || "", reason: ev.reason || "", note: ev.comments || "" }));
    }
    const list = [];
    if (this.isCancelledTask(leg)) {
      list.push({ label: "Cancelled", dt: leg.Reported_DateTime || leg.Created_DateTime, reason: leg.Not_Delivered_Reason || "Cancelled" });
    } else if (dir === "Inward") {
      if (leg.Completed_DateTime || leg.Stage2_Receiver_Name) list.push({ label: "Handed Over to Section", dt: leg.Completed_DateTime, actor: leg.Stage2_Receiver_Name, note: leg.Stage2_Comments });
      if (leg.Not_Delivered_Reason) list.push({ label: "Return / Objection Note", dt: leg.Created_DateTime, reason: leg.Not_Delivered_Reason });
      list.push({ label: this.isScheduledPickup(leg) ? "Scheduled for Pickup" : "Collected from Office", dt: leg.Created_DateTime });
    } else {
      if (leg.Receipt_Given) {
        const repLabel = leg.Receipt_Given === "Yes" ? "Reporting: Receipt Submitted" : leg.Receipt_Given === "Not Required" ? "Reported (Verbal — No Receipt Required)" : "Reporting: No Receipt";
        list.push({ label: repLabel, dt: leg.Reported_DateTime, actor: (leg.Receipt_Given === "Yes" || leg.Receipt_Given === "Not Required") ? leg.Receiver_Name : "", reason: leg.Receipt_Given === "No" ? leg.Receipt_No_Reason : "" });
      }
      if (leg.Completed_DateTime || leg.Delivery_Status) {
        list.push({ label: `Delivery: ${leg.Delivery_Status || "Updated"}`, dt: leg.Completed_DateTime, actor: leg.Stage2_Receiver_Name, reason: leg.Not_Delivered_Reason, note: leg.Stage2_Comments });
      }
      list.push({ label: "Prepared for Delivery", dt: leg.Created_DateTime });
    }
    return list;
  },

  computeCurrentStatusMeta(latestLeg, originLeg) {
    const dir = latestLeg.Direction || "Outward";
    const isNil = this.isNilCollection(latestLeg);
    const originDT = originLeg.Created_DateTime;

    if (this.isCancelledTask(latestLeg)) return { bg: "#fef2f2", border: "#fecaca", color: "#991b1b", title: "✕ Cancelled", detail: latestLeg.Not_Delivered_Reason || "Cancelled by user", aging: this.formatDurationLabel(originDT, latestLeg.Reported_DateTime || latestLeg.Created_DateTime, "Duration") };
    if (this.isHeldForCorrection(latestLeg)) {
      const holder = latestLeg.Receiver_Name || latestLeg.Stage2_Receiver_Name || latestLeg.Section || "Section";
      return { bg: "#fffbeb", border: "#fcd34d", color: "#92400e", title: `⏸ Held at ${holder}`, detail: latestLeg.Not_Delivered_Reason || "Waiting for correction / replacement", aging: this.formatDurationLabel(latestLeg.Reported_DateTime || latestLeg.Completed_DateTime || latestLeg.Created_DateTime, "", "Held for") };
    }
    if (this.isReturnedClosed(latestLeg)) return { bg: "#fef2f2", border: "#fecaca", color: "#991b1b", title: "↩ Returned & Closed", detail: latestLeg.Not_Delivered_Reason || "Closed without re-delivery", aging: this.formatDurationLabel(originDT, latestLeg.Reported_DateTime || latestLeg.Completed_DateTime, "Total duration") };
    if (this.isCompletedLifecycle(latestLeg)) {
      const doneDT = latestLeg.Reported_DateTime || latestLeg.Completed_DateTime || latestLeg.Created_DateTime;
      const doneLabel = isNil ? `Nil Visit logged (${DateTimeHelper.formatShort(doneDT) || "—"})` : latestLeg.Receipt_Given === "Not Required" ? `Reported verbally on ${DateTimeHelper.formatShort(doneDT) || "—"} (No receipt required)` : `Completed on ${DateTimeHelper.formatShort(doneDT) || "—"}`;
      return { bg: "#f0fdf4", border: "#bbf7d0", color: "#166534", title: "✅ Completed & Reported", detail: doneLabel, aging: this.formatDurationLabel(originDT, doneDT, "Total duration") };
    }
    if (this.isScheduledPickup(latestLeg)) return { bg: "#eff6ff", border: "#93c5fd", color: "#1e40af", title: "🕒 Scheduled for Pickup", detail: `${latestLeg.Office_Name}${latestLeg.Not_Delivered_Reason ? ` • Last note: ${latestLeg.Not_Delivered_Reason}` : ""}`, aging: this.formatDurationLabel(originDT, "", "Open for") };
    if (dir === "Outward" && (latestLeg.Delivery_Status === "Delivered" || latestLeg.Delivery_Status === "Returned") && !latestLeg.Receipt_Given) return { bg: "#eff6ff", border: "#93c5fd", color: "#1e40af", title: latestLeg.Delivery_Status === "Returned" ? "↩ Pending Return Handover" : "📦 Pending Reporting", detail: latestLeg.Delivery_Status === "Returned" ? "Hand returned file back to section" : "Delivered — awaiting reporting", aging: this.formatDurationLabel(latestLeg.Completed_DateTime || originDT, "", "Open for") };
    if (dir === "Inward" && latestLeg.Delivery_Status !== "Delivered") return { bg: "#eff6ff", border: "#93c5fd", color: "#1e40af", title: this.isReturnCollection(latestLeg) ? "↩ Scheduled Return Collection" : "📥 Pending Handover", detail: `${latestLeg.Office_Name}${latestLeg.Not_Delivered_Reason ? ` • ${latestLeg.Not_Delivered_Reason}` : ""}`, aging: this.formatDurationLabel(originDT, "", "Open for") };
    if (dir === "Enquiry" && latestLeg.Reply_Text && latestLeg.Report_Status !== "Reported") return { bg: "#eff6ff", border: "#93c5fd", color: "#1e40af", title: "🔍 Reply Received — Pending Reporting", detail: `Reply from ${latestLeg.Respondent_Name || latestLeg.Office_Name}`, aging: this.formatDurationLabel(originDT, "", "Open for") };
    return { bg: "#eff6ff", border: "#93c5fd", color: "#1e40af", title: `🕒 Scheduled (${dir === "Inward" ? "Collection" : dir === "Enquiry" ? "Enquiry" : dir === "Round-Trip" ? "Round-Trip" : "Delivery"})`, detail: `${latestLeg.Office_Name}${latestLeg.Planned_Delivery_DT ? ` • Planned: ${DateTimeHelper.formatShort(latestLeg.Planned_Delivery_DT)}` : ""}`, aging: this.formatDurationLabel(originDT, "", "Open for") };
  },

  openReportModal(taskId) {
    const t = AppStore.deliveries.find(x => String(x.Task_ID) === String(taskId));
    if (!t) return;
    this.inspectingTaskId = taskId;

    const dir = t.Direction || "Outward";
    const isNil = this.isNilCollection(t);
    const linkedLegs = (dir === "Outward" || dir === "Inward") ? this.getLinkedRelayLegs(t) : [t];
    const originLeg = linkedLegs[0] || t;
    const latestLeg = linkedLegs[linkedLegs.length - 1] || t;
    this.latestLegTaskId = latestLeg.Task_ID;

    const uniqueOffices = [...new Set(linkedLegs.map(l => String(l.Office_Name || "").trim()).filter(Boolean))];
    const isMultiLeg = linkedLegs.length > 1;
    const heroBadge = isMultiLeg ? `<span class="badge primary">🔗 ${linkedLegs.length}-Leg Relay</span>` : this.getDirectionBadgeHTML(t);

    const generalHTML = `
      <div class="report-hero">
        <div class="row-between">
          <div class="row-gap" style="flex-wrap:wrap;">
            ${heroBadge}
            ${uniqueOffices.length > 1 ? `<span class="badge offline">Multi-Office</span>` : ""}
            ${latestLeg.Urgency && latestLeg.Urgency !== "Normal" ? `<span class="${latestLeg.Urgency === "Very Urgent" ? "urg-pill-very" : "urg-pill-urgent"}">${latestLeg.Urgency}</span>` : ""}
          </div>
          <button type="button" id="btnCopyTaskReportStatus" class="btn-mini accent" style="padding:3px 8px;">📋 Copy Status</button>
        </div>
        <div class="report-hero-title">${latestLeg.Office_Name}${originLeg.Section ? ` — ${originLeg.Section}` : ""}</div>
        <div class="small muted mt-6">${latestLeg.Designation ? `${latestLeg.Designation} • ` : ""}Started: ${DateTimeHelper.formatShort(originLeg.Created_DateTime) || "—"}</div>
      </div>
    `;

    let fileDetailsHTML = "";
    const plainLines = [
      `VHSE Tapal Status — ${latestLeg.Office_Name}${originLeg.Section ? " (" + originLeg.Section + ")" : ""}`,
      `Started: ${DateTimeHelper.formatShort(originLeg.Created_DateTime) || "—"}`
    ];

    if (isNil) {
      fileDetailsHTML = `<div class="report-section"><div class="report-section-title">2. Visit Details</div><div class="report-item-line">Nil Visit — No documents to collect</div>${t.Description ? `<div class="small muted mt-6">${t.Description}</div>` : ""}</div>`;
      plainLines.push(`File: Nil Visit${t.Description ? " — " + t.Description : ""}`);
    } else if (dir === "Enquiry") {
      let enqs = [];
      try { enqs = JSON.parse(t.Enquiries_JSON || "[]"); } catch (e) {}
      const validEnqs = enqs.filter(e => e && e.question);
      const qHTML = validEnqs.length ? validEnqs.map((e, i) => `<div class="report-item-line"><strong>${i + 1}.</strong> ${e.question}</div>`).join("") : `<div class="report-item-line">1. ${t.Enquiry_Text || "—"}</div>`;
      fileDetailsHTML = `<div class="report-section"><div class="report-section-title">2. Enquiry Details</div><div class="small muted mb-6">Enquirer: <strong>${t.Enquirer_Name || "—"}</strong></div>${qHTML}</div>`;
      plainLines.push(`Enquirer: ${t.Enquirer_Name || "—"}`, `Enquiry: ${t.Enquiry_Text || "—"}`);
    } else {
      let latestItems = [];
      try { latestItems = JSON.parse(latestLeg.Items_JSON || "[]"); } catch (e) {}
      if (!latestItems.length) latestItems = [{ nature: latestLeg.Nature || "File", number: "", date: "", description: latestLeg.Description || "" }];

      const activeNums = new Set(latestItems.map(it => String(it.number || "").trim()).filter(Boolean));
      const previousNums = [];
      linkedLegs.slice(0, -1).forEach(leg => {
        try {
          JSON.parse(leg.Items_JSON || "[]").forEach(it => {
            const num = String(it.number || "").trim();
            if (num && !activeNums.has(num) && !previousNums.includes(num)) previousNums.push(`${it.nature || leg.Nature || "File"} #${num}`);
          });
        } catch (e) {}
      });

      let atts = [];
      try { atts = JSON.parse(latestLeg.Attachments_JSON || "[]"); } catch (e) {}

      const itemsHTML = latestItems.map((it, idx) => {
        const nat = it.nature || latestLeg.Nature || "File";
        const num = it.number ? ` #${it.number}` : "";
        const dtStr = this.formatItemDateDisplay(it.date);
        const desc = it.description || (idx === 0 ? latestLeg.Description : "") || "";
        return `<div class="report-item-line"><strong>${idx + 1}. ${nat}${num}</strong>${dtStr ? ` <span class="small muted">(${dtStr})</span>` : ""}${desc ? ` — ${desc}` : ""}</div>`;
      }).join("");

      fileDetailsHTML = `
        <div class="report-section">
          <div class="report-section-title">2. File Details (${latestItems.length})</div>
          ${itemsHTML}
          ${previousNums.length ? `<div class="small muted mt-6"><em>Previously: ${previousNums.join(", ")}</em></div>` : ""}
          ${latestLeg.Has_Attachments === "Yes" && atts.length ? `<div class="small muted mt-6"><strong>Attachments:</strong> ${atts.map(a => `${a.nature} ${a.number}`.trim()).join(", ")}</div>` : ""}
          ${dir === "Round-Trip" && t.File_Given_By ? `<div class="small muted mt-6"><strong>File Given By:</strong> ${t.File_Given_By}</div>` : ""}
        </div>
      `;
      plainLines.push(`File: ${latestLeg.Items_Summary || latestLeg.Nature}${previousNums.length ? ` (Previously: ${previousNums.join(", ")})` : ""}`);
    }

    let movementsHTML = "";
    plainLines.push("", "Movements (Newest First):");
    if (isNil) {
      movementsHTML = `<div class="report-section"><div class="report-section-title">3. Movements & Actions</div><div class="report-item-line"><strong>📥 Nil Visit</strong> — ${t.Office_Name}</div><div class="small muted">${DateTimeHelper.formatShort(t.Created_DateTime) || "—"}${t.Description ? ` • ${t.Description}` : ""}</div></div>`;
      plainLines.push(`- Nil Visit at ${t.Office_Name} (${DateTimeHelper.formatShort(t.Created_DateTime) || "—"})`);
    } else if (dir === "Enquiry") {
      const enqSteps = [];
      if (t.Report_Status === "Reported") enqSteps.push({ title: `Reported via ${t.Report_Method || "Direct"}`, dt: t.Reported_DateTime, sub: `To ${t.Enquirer_Name || "Enquirer"}` });
      if (t.Reply_Text) enqSteps.push({ title: `Reply Received`, dt: t.Reply_DateTime, sub: `${t.Respondent_Name ? t.Respondent_Name + ": " : ""}${t.Reply_Text}` });
      enqSteps.push({ title: "Enquiry Logged", dt: t.Created_DateTime, sub: `To ${t.Office_Name}` });
      movementsHTML = `<div class="report-section"><div class="report-section-title">3. Movements & Actions (Newest First)</div>${enqSteps.map(st => `<div class="report-item-line" style="padding:5px 0; border-bottom:1px dashed #f1f5f9;"><strong>${st.title}</strong> <span class="small muted">• ${DateTimeHelper.formatShort(st.dt) || "—"}</span><div class="small">${st.sub}</div></div>`).join("")}${t.Stage2_Comments ? `<div class="report-note-box mt-6"><strong>Comments:</strong> ${t.Stage2_Comments}</div>` : ""}</div>`;
      enqSteps.forEach(st => plainLines.push(`- ${st.title} (${DateTimeHelper.formatShort(st.dt) || "—"}): ${st.sub}`));
    } else if (dir === "Round-Trip") {
      let stops = [];
      try { const parsed = JSON.parse(t.RoundTrip_Stops_JSON || "[]"); if (Array.isArray(parsed)) stops = parsed.filter(s => s.office); } catch (e) {}
      const rtBlocks = [];
      if (t.Delivery_Status === "Returned" || t.Stage2_Receiver_Name) {
        const recSummary = t.Receipt_Given === "Not Required" ? `Verbal (No Receipt Req.)${t.Receiver_Name ? " (" + t.Receiver_Name + ")" : ""}` : `${t.Receipt_Given || "—"}${t.Receipt_Given === "Yes" && t.Receiver_Name ? " (" + t.Receiver_Name + ")" : ""}${t.Receipt_No_Reason ? " (" + t.Receipt_No_Reason + ")" : ""}`;
        rtBlocks.push({ title: "Return to Office", dt: t.Reported_DateTime, detail: `Received by ${t.Stage2_Receiver_Name || "—"} • Receipt: ${recSummary}` });
      }
      [...stops].reverse().forEach((s, revIdx) => rtBlocks.push({ title: `Office #${stops.length - revIdx}: ${s.office}`, dt: s.dt, detail: [s.designation, s.section, s.action].filter(Boolean).join(" • ") || "Visited" }));
      rtBlocks.push({ title: "Prepared for Round-Trip", dt: t.Created_DateTime, detail: `File given by ${t.File_Given_By || "—"}` });
      movementsHTML = `<div class="report-section"><div class="report-section-title">3. Movements & Actions (Newest First)</div>${rtBlocks.map(b => `<div class="report-item-line" style="padding:5px 0; border-bottom:1px dashed #f1f5f9;"><strong>${b.title}</strong> <span class="small muted">• ${DateTimeHelper.formatShort(b.dt) || "—"}</span><div class="small muted">${b.detail}</div></div>`).join("")}${t.Stage2_Comments ? `<div class="report-note-box mt-6"><strong>Comments:</strong> ${t.Stage2_Comments}</div>` : ""}</div>`;
      rtBlocks.forEach(b => plainLines.push(`- ${b.title} (${DateTimeHelper.formatShort(b.dt) || "—"}): ${b.detail}`));
    } else {
      const legsHTML = [...linkedLegs].reverse().map(leg => {
        const isViewing = String(leg.Task_ID) === String(t.Task_ID);
        const legDir = leg.Direction || "Outward";
        const legNum = this.getLegNumber(leg);
        const legTypeLabel = legDir === "Inward" ? (this.isReturnCollection(leg) ? "↩ Return Collection" : "📥 Collection") : "📤 Delivery";
        const events = this.buildLegEventsNewestFirst(leg);
        plainLines.push(`Leg #${legNum} (${legTypeLabel} — ${leg.Office_Name}):`);
        events.forEach(ev => plainLines.push(`  • ${ev.label} (${DateTimeHelper.formatShort(ev.dt) || "—"})${ev.actor ? " → " + ev.actor : ""}${ev.reason ? " [Reason: " + ev.reason + "]" : ""}`));

        return `
          <div style="border:1px solid ${isViewing && isMultiLeg ? "#93c5fd" : "#e2e8f0"}; background:${isViewing && isMultiLeg ? "#f8fafc" : "#ffffff"}; border-radius:8px; padding:8px 10px; margin-bottom:8px;">
            <div class="row-between" style="padding-bottom:5px; margin-bottom:5px; border-bottom:1px solid #f1f5f9;">
              <span class="small" style="font-weight:800; color:#0f4c81;">${isMultiLeg ? `Leg #${legNum} • ` : ""}${legTypeLabel} — ${leg.Office_Name}</span>
              ${isMultiLeg ? (isViewing ? `<span class="badge primary">Viewing</span>` : `<button type="button" class="btn-mini" style="padding:2px 6px;" data-inspect-dtask="${leg.Task_ID}">Select</button>`) : ""}
            </div>
            ${events.map(ev => `
              <div class="report-item-line" style="padding:3px 0;">
                <div><strong>${ev.label}</strong> <span class="small muted">• ${DateTimeHelper.formatShort(ev.dt) || "—"}</span></div>
                ${ev.actor ? `<div class="small muted">Person: <strong>${ev.actor}</strong></div>` : ""}
                ${ev.reason ? `<div class="small" style="color:var(--danger);">Reason: ${ev.reason}</div>` : ""}
                ${ev.note ? `<div class="small muted">Note: ${ev.note}</div>` : ""}
              </div>
            `).join("")}
          </div>
        `;
      }).join("");
      movementsHTML = `<div class="report-section"><div class="report-section-title">3. Task Type, Movements & Actions (Newest First)</div>${legsHTML}</div>`;
    }

    const stMeta = this.computeCurrentStatusMeta(latestLeg, originLeg);
    const statusHTML = `
      <div class="report-section" style="background:${stMeta.bg}; border-color:${stMeta.border};">
        <div class="report-section-title" style="color:${stMeta.color}; border-bottom-color:${stMeta.border};">4. Current Status</div>
        <div style="font-weight:800; font-size:14px; color:${stMeta.color};">${stMeta.title}</div>
        <div class="small mt-6" style="color:#334155;">${stMeta.detail}</div>
        ${stMeta.aging ? `<div class="small muted mt-6">${stMeta.aging}</div>` : ""}
      </div>
    `;
    plainLines.push("", `Current Status: ${stMeta.title} — ${stMeta.detail}${stMeta.aging ? " (" + stMeta.aging + ")" : ""}`);
    this.lastReportPlainText = plainLines.join("\n");

    document.getElementById("deliveryReportBody").innerHTML = generalHTML + fileDetailsHTML + movementsHTML + statusHTML;

    const actionBox = document.getElementById("deliveryLifecycleActionBox");
    document.getElementById("resumeHeldFileBox").classList.add("hidden");
    document.getElementById("continueRelayBox").classList.add("hidden");
    document.getElementById("postDeliveryReturnBox").classList.add("hidden");

    const latestDir = latestLeg.Direction || "Outward";
    const latestIsNil = this.isNilCollection(latestLeg);
    const latestNote = isMultiLeg && String(t.Task_ID) !== String(latestLeg.Task_ID) ? ` <span class="muted">(Applies to Latest Leg #${this.getLegNumber(latestLeg)})</span>` : "";

    if (this.isHeldForCorrection(latestLeg)) {
      actionBox.innerHTML = `<div class="small" style="font-weight:700; color:#0f4c81;">Section ready to send corrected or replacement file?${latestNote}</div><button type="button" id="btnOpenResumeHeldBox" class="btn btn-primary btn-sm">🔄 Resume / Send File →</button>`;
      actionBox.classList.remove("hidden");
    } else if (latestDir === "Outward" && latestLeg.Delivery_Status === "Delivered") {
      actionBox.innerHTML = `<div class="small" style="font-weight:700; color:#0f4c81;">Follow-Up Actions${latestNote}</div><div class="row-gap"><button type="button" id="btnOpenContinueRelayBox" class="btn btn-success btn-sm" style="flex:1;">➕ Continue Relay</button><button type="button" id="btnOpenPostDeliveryReturn" class="btn btn-secondary btn-sm" style="flex:1; color:var(--danger); border-color:#fecaca;">↩ Record Rejection/Return</button></div>`;
      actionBox.classList.remove("hidden");
    } else if (latestDir === "Inward" && !latestIsNil && latestLeg.Delivery_Status === "Delivered") {
      actionBox.innerHTML = `<div class="small" style="font-weight:700; color:#0f4c81;">Send this collected file/form back or onward?${latestNote}</div><button type="button" id="btnOpenContinueRelayBox" class="btn btn-success btn-sm">➕ Continue Relay (Add Next Leg) →</button>`;
      actionBox.classList.remove("hidden");
    } else {
      actionBox.classList.add("hidden");
    }

    const curLegNum = this.getLegNumber(t);
    document.getElementById("btnRequestEditHistory").textContent = isMultiLeg ? `✎ Edit Leg #${curLegNum}` : "✎ Edit";
    document.getElementById("btnRequestDeleteHistory").textContent = isMultiLeg ? `🗑 Delete Leg #${curLegNum}` : "🗑 Delete";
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
  },

  setToggle(groupId, val) {
    document.querySelectorAll(`#${groupId} button`).forEach(b => b.classList.toggle("selected", b.dataset.val === val));
  },

  getToggle(groupId) {
    const sel = document.querySelector(`#${groupId} button.selected`);
    return sel ? sel.dataset.val : "";
  },

  bindEvents() {
    document.querySelectorAll("[data-dsub]").forEach(btn => btn.addEventListener("click", () => this.switchSubView(btn.dataset.dsub)));
    document.querySelectorAll("[data-dstage]").forEach(hdr => {
      hdr.addEventListener("click", () => {
        const n = parseInt(hdr.dataset.dstage, 10);
        const body = document.getElementById(`dBody${n}`);
        if (!body.classList.contains("collapsed") && !this.allExpanded) this.collapseAllStages();
        else this.openStage(n);
      });
    });

    document.getElementById("btnNewDelivery").addEventListener("click", () => { this.startNewTask(true); this.openStage(1); });
    document.getElementById("btnToggleExpandAllDelivery").addEventListener("click", () => this.toggleExpandAll());

    ["dCreatedDT", "dCompletedDT", "dPickupDT", "dReportedDT", "dReplyDT", "dEnquiryReportedDT", "dRtReturnDT", "dReturnHandoverDT"].forEach(id => {
      const el = document.getElementById(id);
      if (el) el.addEventListener("change", () => this.updateAutoLabels());
    });

    document.querySelectorAll("#dDirectionGroup button").forEach(btn => {
      btn.addEventListener("click", () => {
        const dir = btn.dataset.val;
        this.currentTask.Direction = dir;
        if (dir === "Inward") this.setToggle("dCollectionResultToggle", "Docs");
        this.applyDirectionUI(dir);
        this.renderDynamicItems(this.collectDynamicItems());
        this.updateStageSummaries();
        this.refreshLearnedOptions();
      });
    });

    document.querySelectorAll("#dCollectionResultToggle button").forEach(btn => {
      btn.addEventListener("click", () => {
        this.applyCollectionResultUI(btn.dataset.val);
        this.renderDynamicItems(this.collectDynamicItems());
        this.updateStageSummaries();
      });
    });

    document.querySelectorAll("#dPickupOutcomeGroup button").forEach(btn => {
      btn.addEventListener("click", () => this.applyPickupOutcomeUI(btn.dataset.val));
    });
    document.getElementById("btnAddPickupItemRow").addEventListener("click", () => {
      const list = this.collectPickupItems();
      list.push({ nature: (this.currentTask && this.currentTask.Nature) || "File", number: "", date: "", description: "" });
      this.renderPickupItems(list);
    });
    document.getElementById("dPickupItemsWrap").addEventListener("click", (e) => {
      if (e.target.dataset.rmPitem !== undefined) {
        const idx = parseInt(e.target.dataset.rmPitem, 10);
        const list = this.collectPickupItems();
        if (list.length > 1) { list.splice(idx, 1); this.renderPickupItems(list); }
      }
    });
    document.getElementById("btnSavePickupCollectedLater").addEventListener("click", () => this.saveScheduledPickupOutcome("COLLECTED_LATER", false));
    document.getElementById("btnSavePickupContinueTrip").addEventListener("click", () => this.saveScheduledPickupOutcome("COLLECTED_LATER", true));
    document.getElementById("btnSavePickupHandoverNow").addEventListener("click", () => this.saveScheduledPickupOutcome("HANDOVER_NOW", false));
    document.getElementById("btnSavePickupNil").addEventListener("click", () => this.saveScheduledPickupOutcome("NIL", false));
    document.getElementById("btnSavePickupNilContinueTrip").addEventListener("click", () => this.saveScheduledPickupOutcome("NIL", true));
    document.getElementById("btnSavePickupNotCol").addEventListener("click", () => this.saveScheduledPickupOutcome("NOT_COLLECTED", false));

    document.getElementById("btnAddEnquiryItem").addEventListener("click", () => {
      const list = this.collectDynamicEnquiries();
      list.push({ question: "" });
      this.renderDynamicEnquiries(list);
    });
    document.getElementById("dDynamicEnquiriesWrap").addEventListener("click", (e) => {
      if (e.target.dataset.rmEnq !== undefined) {
        const list = this.collectDynamicEnquiries();
        list.splice(parseInt(e.target.dataset.rmEnq, 10), 1);
        this.renderDynamicEnquiries(list);
      }
    });

    document.querySelectorAll("#dEnquiryReportStatusGroup button").forEach(btn => {
      btn.addEventListener("click", () => {
        this.setToggle("dEnquiryReportStatusGroup", btn.dataset.val);
        const isRep = btn.dataset.val === "Reported";
        document.getElementById("dEnquiryReportedDetails").classList.toggle("hidden", !isRep);
        if (isRep && !document.getElementById("dEnquiryReportedDT").value) {
          document.getElementById("dEnquiryReportedDT").value = DateTimeHelper.nowLocalISO();
          this.updateAutoLabels();
        }
      });
    });

    document.getElementById("dRoundTripStopsList").addEventListener("click", (e) => {
      if (e.target.dataset.rtaction) {
        const card = e.target.closest(".rt-stop-card");
        if (card) card.querySelector(".rt-stop-action").value = e.target.dataset.rtaction;
      }
      if (e.target.dataset.rmRtstop !== undefined) {
        const stops = this.collectRoundTripStops();
        stops.splice(parseInt(e.target.dataset.rmRtstop, 10), 1);
        this.renderRoundTripStops(stops);
      }
      if (e.target.dataset.connect) {
        const idx = parseInt(e.target.closest(".rt-connect-group").dataset.stopIdx, 10);
        const val = e.target.dataset.connect;
        const stops = this.collectRoundTripStops();
        if (val === "Yes") {
          stops[idx].connectNext = "Yes";
          if (idx === stops.length - 1) stops.push({ office: "", designation: "", section: "", action: "", dt: DateTimeHelper.nowLocalISO(), connectNext: "No" });
          this.renderRoundTripStops(stops);
        } else {
          const trimmed = stops.slice(0, idx + 1);
          trimmed[idx].connectNext = "No";
          this.renderRoundTripStops(trimmed);
        }
      }
    });

    document.querySelectorAll("#dRtReceiptGivenGroup button").forEach(btn => {
      btn.addEventListener("click", () => { this.setToggle("dRtReceiptGivenGroup", btn.dataset.val); this.applyReceiptModeUI("rt", btn.dataset.val); });
    });

    document.getElementById("dNature").addEventListener("input", () => this.renderDynamicItems(this.collectDynamicItems()));
    document.getElementById("btnDCountPlus").addEventListener("click", () => {
      const inp = document.getElementById("dItemCount");
      inp.value = Math.min(30, parseInt(inp.value || "1", 10) + 1);
      this.renderDynamicItems(this.collectDynamicItems());
    });
    document.getElementById("btnDCountMinus").addEventListener("click", () => {
      const inp = document.getElementById("dItemCount");
      inp.value = Math.max(1, parseInt(inp.value || "1", 10) - 1);
      this.renderDynamicItems(this.collectDynamicItems());
    });
    document.getElementById("dItemCount").addEventListener("input", () => this.renderDynamicItems(this.collectDynamicItems()));
    document.getElementById("btnDModeSame").addEventListener("click", () => { this.natureMode = "Same"; this.renderDynamicItems(this.collectDynamicItems()); });
    document.getElementById("btnDModeVarious").addEventListener("click", () => { this.natureMode = "Various"; this.renderDynamicItems(this.collectDynamicItems()); });

    document.getElementById("dDynamicItemsWrap").addEventListener("click", (e) => {
      if (e.target.dataset.rmItemIdx !== undefined) {
        const idx = parseInt(e.target.dataset.rmItemIdx, 10);
        const card = e.target.closest(".file-item-card");
        if (!card) return;
        const hasText = card.querySelector(".d-item-number").value.trim() || card.querySelector(".d-item-date").value.trim() || card.querySelector(".d-item-desc").value.trim();
        if (!hasText) {
          this.removeDynamicItemAt(idx);
        } else {
          document.querySelectorAll("#dDynamicItemsWrap .d-item-del-warn").forEach(w => w.classList.add("hidden"));
          const warnBox = card.querySelector(".d-item-del-warn");
          if (warnBox) warnBox.classList.remove("hidden");
        }
      }
      if (e.target.dataset.confirmRmItem !== undefined) this.removeDynamicItemAt(parseInt(e.target.dataset.confirmRmItem, 10));
      if (e.target.dataset.cancelRmItem !== undefined) {
        const warnBox = e.target.closest(".file-item-card")?.querySelector(".d-item-del-warn");
        if (warnBox) warnBox.classList.add("hidden");
      }
    });

    document.querySelectorAll("#dAttachToggleGroup button").forEach(btn => {
      btn.addEventListener("click", () => {
        this.setToggle("dAttachToggleGroup", btn.dataset.val);
        const show = btn.dataset.val === "Yes";
        document.getElementById("dAttachmentsBox").classList.toggle("hidden", !show);
        if (show) this.renderAttachmentRows(this.collectAttachments());
      });
    });
    document.getElementById("btnDAttachPlus").addEventListener("click", () => {
      const inp = document.getElementById("dAttachCount");
      inp.value = Math.min(20, parseInt(inp.value || "1", 10) + 1);
      this.renderAttachmentRows(this.collectAttachments());
    });
    document.getElementById("btnDAttachMinus").addEventListener("click", () => {
      const inp = document.getElementById("dAttachCount");
      inp.value = Math.max(1, parseInt(inp.value || "1", 10) - 1);
      this.renderAttachmentRows(this.collectAttachments());
    });

    const setTodayHour = (hr) => {
      const d = new Date(); d.setHours(hr, 0, 0, 0); d.setMinutes(d.getMinutes() - d.getTimezoneOffset());
      document.getElementById("dPlannedDT").value = d.toISOString().slice(0, 16);
    };
    document.getElementById("btnDPlanToday3PM").addEventListener("click", () => setTodayHour(15));
    document.getElementById("btnDPlanToday5PM").addEventListener("click", () => setTodayHour(17));
    document.querySelectorAll("#dUrgencyGroup button").forEach(btn => btn.addEventListener("click", () => this.setToggle("dUrgencyGroup", btn.dataset.val)));

    document.querySelectorAll("#dStatusGroup button").forEach(btn => {
      btn.addEventListener("click", () => {
        const val = btn.dataset.val;
        this.setToggle("dStatusGroup", val);
        document.getElementById("dNotDeliveredBox").classList.toggle("hidden", val !== "Not Delivered" && val !== "Returned");
        document.getElementById("lblDNotDelivReason").textContent = val === "Returned" ? "2. Defect / Return Reason (Required)" : "2. Not Delivered Reason (Required)";
        this.applyDirectionUI(this.currentTask.Direction || "Outward");
      });
    });

    document.querySelectorAll("#dInwardReturnNextGroup button").forEach(btn => {
      btn.addEventListener("click", () => { document.querySelectorAll("#dInwardReturnNextGroup button").forEach(b => b.classList.remove("selected")); btn.classList.add("selected"); });
    });
    document.querySelectorAll("#dReturnNextActionGroup button").forEach(btn => {
      btn.addEventListener("click", () => { document.querySelectorAll("#dReturnNextActionGroup button").forEach(b => b.classList.remove("selected")); btn.classList.add("selected"); });
    });
    document.querySelectorAll("#dReceiptGivenGroup button").forEach(btn => {
      btn.addEventListener("click", () => { this.setToggle("dReceiptGivenGroup", btn.dataset.val); this.applyReceiptModeUI("d", btn.dataset.val); });
    });

    document.getElementById("btnSaveDStage1").addEventListener("click", () => this.saveStage1());
    document.getElementById("btnSaveDStage2").addEventListener("click", () => this.saveStage2(false, false));
    document.getElementById("btnSaveDStage2ContinueTrip").addEventListener("click", () => this.saveStage2(false, true));
    document.getElementById("btnSaveInwardAndNextLeg").addEventListener("click", () => this.saveStage2(true, false));
    document.getElementById("btnSaveDStage3").addEventListener("click", () => this.saveStage3());

    document.getElementById("view-delivery").addEventListener("pointerdown", (e) => {
      if (e.target.dataset.dfill) {
        e.preventDefault();
        const el = document.getElementById(e.target.dataset.dfill);
        el.value = e.target.dataset.dval;
        if (e.target.dataset.dfill === "dNature") this.renderDynamicItems(this.collectDynamicItems());
      }
      if (e.target.dataset.itemAction) {
        e.preventDefault();
        if (e.target.dataset.itemAction === "FILL_SERIALS") this.fillSerialNumbersFromFirst();
        if (e.target.dataset.itemAction === "COPY_DATE") this.copyFirstDateToAll();
        if (e.target.dataset.itemAction === "COPY_DESC") this.copyFirstDescToAll();
      }
      if (e.target.dataset.dpattern) {
        e.preventDefault();
        const firstEmpty = [...document.querySelectorAll(".d-item-number")].find(i => !i.value.trim()) || document.querySelector(".d-item-number");
        if (firstEmpty) { firstEmpty.value = e.target.dataset.dpattern; firstEmpty.focus(); }
      }
      if (e.target.dataset.ddesc) {
        e.preventDefault();
        const activeDesc = (document.activeElement && document.activeElement.classList.contains("d-item-desc"))
          ? document.activeElement
          : [...document.querySelectorAll(".d-item-desc")].find(i => !i.value.trim()) || document.querySelector(".d-item-desc");
        if (activeDesc) { activeDesc.value = e.target.dataset.ddesc; activeDesc.focus(); }
      }
      if (e.target.dataset.rmethod) {
        e.preventDefault();
        document.getElementById("dReportMethodInput").value = e.target.dataset.rmethod;
      }
    });

    document.getElementById("view-delivery").addEventListener("click", (e) => {
      if (e.target.dataset.toggleEdit) { document.getElementById(e.target.dataset.toggleEdit).classList.toggle("hidden"); this.updateAutoLabels(); }
      if (e.target.dataset.loadDtask) this.loadTask(e.target.dataset.loadDtask, parseInt(e.target.dataset.dopenStage || "1", 10));
      if (e.target.dataset.cancelDtask) this.openCancelTaskModal(e.target.dataset.cancelDtask);
      if (e.target.dataset.inspectDtask) this.openReportModal(e.target.dataset.inspectDtask);
      if (e.target.dataset.loadPbatch && typeof PostageModule !== "undefined") PostageModule.loadBatch(e.target.dataset.loadPbatch, parseInt(e.target.dataset.pstage || "1", 10));
      if (e.target.dataset.inspectPbatch && typeof PostageModule !== "undefined") PostageModule.openReportModal(e.target.dataset.inspectPbatch);

      if (e.target.id === "btnOpenTripPlanner") this.openTripPlanner();
      if (e.target.id === "btnCloseTripPlanner") { this.tripPlannerOpen = false; this.renderTripPlannerCard(); }
      if (e.target.dataset.tripUp !== undefined) {
        const idx = parseInt(e.target.dataset.tripUp, 10);
        if (idx > 0) { const [moved] = this.tripDraftStops.splice(idx, 1); this.tripDraftStops.splice(idx - 1, 0, moved); this.renderTripPlannerCard(); }
      }
      if (e.target.dataset.tripDown !== undefined) {
        const idx = parseInt(e.target.dataset.tripDown, 10);
        if (idx < this.tripDraftStops.length - 1) { const [moved] = this.tripDraftStops.splice(idx, 1); this.tripDraftStops.splice(idx + 1, 0, moved); this.renderTripPlannerCard(); }
      }
      if (e.target.id === "btnPreviewTripRouteMap") this.previewFullTripOnMaps();
      if (e.target.id === "btnStartGuidedTrip") this.startGuidedTrip();
      if (e.target.dataset.openTrippin !== undefined) this.openTripPinModal(parseInt(e.target.dataset.openTrippin, 10));
      if (e.target.id === "btnToggleActiveTripReorder") { this.tripReorderOpen = !this.tripReorderOpen; this.renderActiveTripCard(); }
      if (e.target.dataset.activetripUp !== undefined && this.activeTrip) {
        const idx = parseInt(e.target.dataset.activetripUp, 10);
        if (idx > 0) { const [moved] = this.activeTrip.stops.splice(idx, 1); this.activeTrip.stops.splice(idx - 1, 0, moved); this.saveActiveTripState(); this.renderActiveTripCard(); }
      }
      if (e.target.dataset.activetripDown !== undefined && this.activeTrip) {
        const idx = parseInt(e.target.dataset.activetripDown, 10);
        if (idx < this.activeTrip.stops.length - 1) { const [moved] = this.activeTrip.stops.splice(idx, 1); this.activeTrip.stops.splice(idx + 1, 0, moved); this.saveActiveTripState(); this.renderActiveTripCard(); }
      }
      if (e.target.id === "btnSkipTripStop") this.skipCurrentTripStop(false);
      if (e.target.id === "btnCancelActiveTrip") this.cancelActiveTrip();
      if (e.target.id === "btnFinishGuidedTrip") { this.activeTrip = null; this.tripReorderOpen = false; this.saveActiveTripState(); this.renderActiveTasks(); showToast("Trip closed ✓"); }
    });

    // Gate Pin & Contact Link Modal Events
    document.getElementById("btnCloseTripPinModal").addEventListener("click", () => document.getElementById("tripPinModal").classList.add("hidden"));
    document.getElementById("btnTripPinCaptureGps").addEventListener("click", (e) => {
      if (typeof AddressModule !== "undefined") {
        AddressModule.captureGpsIntoInput(document.getElementById("tripPinCoordsInput"), document.getElementById("tripPinGpsStatus"), e.target);
      }
    });
    const tripCoordsInp = document.getElementById("tripPinCoordsInput");
    if (tripCoordsInp) {
      const norm = () => { if (typeof AddressModule !== "undefined") AddressModule.normalizeCoordsInputField(tripCoordsInp, document.getElementById("tripPinGpsStatus")); };
      tripCoordsInp.addEventListener("change", norm);
      tripCoordsInp.addEventListener("blur", norm);
    }
    document.getElementById("btnTripPinSaveCoords").addEventListener("click", () => this.saveTripStopGatePin());
    document.getElementById("btnTripPinClearCoords").addEventListener("click", () => this.clearTripStopGatePin());
    document.getElementById("btnTripPinTestMap").addEventListener("click", () => {
      const raw = document.getElementById("tripPinCoordsInput").value.trim();
      const parsed = typeof AddressModule !== "undefined" ? AddressModule.parseCoordsFromText(raw) : null;
      if (!parsed || !parsed.formatted) { showToast("Enter or capture coordinates first."); return; }
      window.open(`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(parsed.formatted)}`, "_blank", "noopener");
    });
    document.getElementById("tripPinContactSearch").addEventListener("input", (e) => this.renderTripPinContactMatches(e.target.value));
    document.getElementById("tripPinContactResults").addEventListener("click", (e) => {
      if (e.target.dataset.linkStopContact) this.linkStopToContact(e.target.dataset.linkStopContact);
    });

    document.getElementById("dTripPlannerCard").addEventListener("change", (e) => {
      if (e.target.dataset.tripChk !== undefined) {
        const idx = parseInt(e.target.dataset.tripChk, 10);
        if (this.tripDraftStops[idx]) { this.tripDraftStops[idx].included = e.target.checked; this.renderTripPlannerCard(); }
      }
    });

    document.getElementById("btnCloseCancelTaskModal").addEventListener("click", () => document.getElementById("cancelTaskModal").classList.add("hidden"));
    document.getElementById("btnAbortCancelTask").addEventListener("click", () => document.getElementById("cancelTaskModal").classList.add("hidden"));
    document.getElementById("btnConfirmCancelTask").addEventListener("click", () => this.confirmCancelTask());
    document.getElementById("btnSortTasksAuto").addEventListener("click", () => { this.renderActiveTasks(); showToast("Sorted by Urgency & Time"); });

    document.getElementById("dUnreportedTasksList").addEventListener("change", (e) => {
      if (e.target.dataset.unrepChk) {
        if (e.target.checked) this.selectedUnrepIds.add(e.target.dataset.unrepChk);
        else this.selectedUnrepIds.delete(e.target.dataset.unrepChk);
        this.renderUnreportedTasks();
      }
      if (e.target.dataset.unrepPchk) {
        const pid = String(e.target.dataset.unrepPchk);
        if (e.target.checked) this.selectedUnrepPostageIds.add(pid);
        else this.selectedUnrepPostageIds.delete(pid);
        this.renderUnreportedTasks();
      }
    });

    document.getElementById("chkSelectAllUnrep").addEventListener("change", (e) => {
      if (e.target.checked) {
        AppStore.deliveries.filter(t => !this.isCancelledTask(t) && (t.Direction || "Outward") === "Outward" && t.Delivery_Status === "Delivered" && !t.Receipt_Given).forEach(t => this.selectedUnrepIds.add(t.Task_ID));
        (AppStore.batches || []).filter(b => (b.SOM_Received || b.Receipt_Received) && b.Given_To_Tapal !== "Yes").forEach(b => this.selectedUnrepPostageIds.add(String(b.Batch_ID)));
      } else {
        this.selectedUnrepIds.clear();
        this.selectedUnrepPostageIds.clear();
      }
      this.renderUnreportedTasks();
    });

    document.getElementById("btnBatchReportUnrep").addEventListener("click", () => this.openGroupReportModal());
    document.getElementById("btnCancelBatchReport").addEventListener("click", () => { this.batchReportIds = []; document.getElementById("dBatchReportBanner").classList.add("hidden"); });

    document.querySelectorAll("#grpReceiptGivenGroup button").forEach(btn => {
      btn.addEventListener("click", () => { this.setToggle("grpReceiptGivenGroup", btn.dataset.val); this.applyReceiptModeUI("grp", btn.dataset.val); });
    });
    document.getElementById("groupReportModal").addEventListener("click", (e) => {
      if (e.target.dataset.grpfill) document.getElementById(e.target.dataset.grpfill).value = e.target.dataset.grpval;
    });
    document.getElementById("btnCloseGroupReport").addEventListener("click", () => document.getElementById("groupReportModal").classList.add("hidden"));
    document.getElementById("btnSaveGroupReport").addEventListener("click", () => this.saveGroupReport());

    document.getElementById("btnToggleHistoryFilters").addEventListener("click", () => {
      this.filtersOpen = !this.filtersOpen;
      document.getElementById("dHistoryAdvancedFilters").classList.toggle("hidden", !this.filtersOpen);
      this.renderHistory();
    });

    ["dHistorySearch", "dHistorySort", "dHistoryFilterDirection", "dHistoryFilterStatus", "dHistoryFilterOffice", "dHistoryFilterNature", "dHistoryFilterDesig", "dHistoryFilterReceiver", "dHistoryDateFrom", "dHistoryDateTo"].forEach(id => {
      const el = document.getElementById(id);
      if (el) { el.addEventListener("input", () => this.renderHistory()); el.addEventListener("change", () => this.renderHistory()); }
    });
    document.getElementById("btnResetDHistoryFilters").addEventListener("click", () => {
      document.getElementById("dHistorySearch").value = "";
      document.getElementById("dHistorySort").value = "NEWEST";
      ["dHistoryFilterDirection", "dHistoryFilterStatus", "dHistoryFilterOffice", "dHistoryFilterNature", "dHistoryFilterDesig", "dHistoryFilterReceiver"].forEach(id => document.getElementById(id).value = "ALL");
      document.getElementById("dHistoryDateFrom").value = "";
      document.getElementById("dHistoryDateTo").value = "";
      this.renderHistory();
    });

    document.getElementById("deliveryReportModal").addEventListener("click", (e) => {
      if (e.target.id === "btnCopyTaskReportStatus") {
        if (navigator.clipboard && this.lastReportPlainText) navigator.clipboard.writeText(this.lastReportPlainText).then(() => showToast("Status copied ✓")).catch(() => showToast("Copy failed"));
        return;
      }
      if (e.target.dataset.inspectDtask) this.openReportModal(e.target.dataset.inspectDtask);
      if (e.target.id === "btnOpenResumeHeldBox") {
        document.getElementById("deliveryLifecycleActionBox").classList.add("hidden");
        document.querySelectorAll("#resumeDocModeGroup button").forEach(b => b.classList.toggle("selected", b.dataset.rmode === "SAME"));
        document.getElementById("resumeReplacementFields").classList.add("hidden");
        document.getElementById("resumeNewNumberInput").value = "";
        document.getElementById("resumeNewDescInput").value = "";
        document.getElementById("resumeHeldFileBox").classList.remove("hidden");
      }
      if (e.target.dataset.rmode) {
        document.querySelectorAll("#resumeDocModeGroup button").forEach(b => b.classList.remove("selected"));
        e.target.classList.add("selected");
        document.getElementById("resumeReplacementFields").classList.toggle("hidden", e.target.dataset.rmode !== "REPLACEMENT");
      }
      if (e.target.id === "btnOpenContinueRelayBox") {
        const targetId = this.latestLegTaskId || this.inspectingTaskId;
        const t = AppStore.deliveries.find(x => String(x.Task_ID) === String(targetId));
        if (!t) return;
        document.getElementById("deliveryLifecycleActionBox").classList.add("hidden");
        const defaultNextDir = (t.Direction || "Outward") === "Inward" ? "Outward" : "Inward";
        document.querySelectorAll("#relayNextDirGroup button").forEach(b => b.classList.toggle("selected", b.dataset.rdir === defaultNextDir));
        document.getElementById("relayNextOfficeInput").value = t.Office_Name || "";
        let firstNum = "";
        try { const items = JSON.parse(t.Items_JSON || "[]"); if (items.length && items[0].number) firstNum = items[0].number; } catch (err) {}
        document.getElementById("relayNextNumberInput").value = firstNum;
        document.querySelectorAll("#relayTimingGroup button").forEach(b => b.classList.toggle("selected", b.dataset.rtiming === "NOW"));
        document.getElementById("continueRelayBox").classList.remove("hidden");
      }
      if (e.target.dataset.rdir) { document.querySelectorAll("#relayNextDirGroup button").forEach(b => b.classList.remove("selected")); e.target.classList.add("selected"); }
      if (e.target.dataset.rtiming) { document.querySelectorAll("#relayTimingGroup button").forEach(b => b.classList.remove("selected")); e.target.classList.add("selected"); }
      if (e.target.id === "btnOpenPostDeliveryReturn") { document.getElementById("deliveryLifecycleActionBox").classList.add("hidden"); document.getElementById("postReturnReasonInput").value = ""; document.getElementById("postDeliveryReturnBox").classList.remove("hidden"); }
      if (e.target.dataset.prmode) { document.querySelectorAll("#postReturnModeGroup button").forEach(b => b.classList.remove("selected")); e.target.classList.add("selected"); }
    });

    document.getElementById("btnCancelResumeHeldFile").addEventListener("click", () => { document.getElementById("resumeHeldFileBox").classList.add("hidden"); document.getElementById("deliveryLifecycleActionBox").classList.remove("hidden"); });
    document.getElementById("btnConfirmResumeHeldFile").addEventListener("click", () => { const id = this.latestLegTaskId || this.inspectingTaskId; if (id) this.confirmResumeHeldFile(id); });
    document.getElementById("btnCancelContinueRelay").addEventListener("click", () => { document.getElementById("continueRelayBox").classList.add("hidden"); document.getElementById("deliveryLifecycleActionBox").classList.remove("hidden"); });
    document.getElementById("btnConfirmContinueRelay").addEventListener("click", () => { const id = this.latestLegTaskId || this.inspectingTaskId; if (id) this.confirmContinueRelay(id); });
    document.getElementById("btnCancelPostDeliveryReturn").addEventListener("click", () => { document.getElementById("postDeliveryReturnBox").classList.add("hidden"); document.getElementById("deliveryLifecycleActionBox").classList.remove("hidden"); });
    document.getElementById("btnConfirmPostDeliveryReturn").addEventListener("click", () => { const id = this.latestLegTaskId || this.inspectingTaskId; if (id) this.confirmPostDeliveryReturn(id); });

    document.getElementById("btnCloseDeliveryReport").addEventListener("click", () => document.getElementById("deliveryReportModal").classList.add("hidden"));
    document.getElementById("btnCloseDeliveryReport2").addEventListener("click", () => document.getElementById("deliveryReportModal").classList.add("hidden"));
    document.getElementById("btnRequestEditHistory").addEventListener("click", () => { document.getElementById("deliveryEditWarningBox").classList.remove("hidden"); document.getElementById("deliveryDeleteWarningBox").classList.add("hidden"); document.getElementById("deliveryReportFooter").classList.add("hidden"); });
    document.getElementById("btnCancelHistoryEditWarn").addEventListener("click", () => { document.getElementById("deliveryEditWarningBox").classList.add("hidden"); document.getElementById("deliveryReportFooter").classList.remove("hidden"); });
    document.getElementById("btnConfirmUnlockHistoryEdit").addEventListener("click", () => { document.getElementById("deliveryReportModal").classList.add("hidden"); if (this.inspectingTaskId) this.loadTask(this.inspectingTaskId, 1); showToast("Unlocked for editing"); });
    document.getElementById("btnRequestDeleteHistory").addEventListener("click", () => { document.getElementById("deliveryDeleteWarningBox").classList.remove("hidden"); document.getElementById("deliveryEditWarningBox").classList.add("hidden"); document.getElementById("deliveryReportFooter").classList.add("hidden"); });
    document.getElementById("btnCancelHistoryDeleteWarn").addEventListener("click", () => { document.getElementById("deliveryDeleteWarningBox").classList.add("hidden"); document.getElementById("deliveryReportFooter").classList.remove("hidden"); });
    document.getElementById("btnConfirmDeleteHistory").addEventListener("click", async () => { document.getElementById("deliveryReportModal").classList.add("hidden"); if (this.inspectingTaskId) { await this.deleteSingleDelivery(this.inspectingTaskId); this.inspectingTaskId = null; } });
  }
};

document.addEventListener("DOMContentLoaded", () => DeliveryModule.init());
