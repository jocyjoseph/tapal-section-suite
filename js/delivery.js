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
  activeItemIdx: 0,
  serialFillState: null,
  lastFillContext: null,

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
    if (!t) return { _relayMeta: true, chainId: "", legNumber: 1, isReturnCollection: false, isForward: false, attemptCount: 1, events: [] };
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
            isForward: Boolean(parsed.isForward),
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
      isForward: false,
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
      isForward: Boolean(meta.isForward),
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

  getLinkedUnreportedEnquiry(task) {
    if (!task || (task.Direction || "Outward") !== "Inward") return null;
    const legs = this.getLinkedRelayLegs(task);
    return legs.find(x =>
      String(x.Task_ID) !== String(task.Task_ID) &&
      (x.Direction || "Outward") === "Enquiry" &&
      !this.isCompletedLifecycle(x)
    ) || null;
  },

  getLinkedPendingCollection(task) {
    if (!task || (task.Direction || "Outward") !== "Enquiry") return null;
    const legs = this.getLinkedRelayLegs(task);
    return legs.find(x =>
      String(x.Task_ID) !== String(task.Task_ID) &&
      (x.Direction || "Outward") === "Inward" &&
      !this.isScheduledPickup(x) &&
      !this.isNilCollection(x) &&
      !this.isCancelledTask(x) &&
      x.Delivery_Status !== "Delivered"
    ) || null;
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
    if (dir === "Enquiry") {
      if (String(t.Report_Status || "").startsWith("Converted to Collection")) return true;
      return Boolean(t.Reply_Text) && t.Report_Status === "Reported";
    }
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
      const scans = this.getActiveItemScans(it);
      const scanBadge = scans.length
        ? (this.isItemScanLocked(it)
            ? `<span class="dc-mini-badge is-pending">Scan ${scans.length}p • Pending</span>`
            : `<span class="dc-mini-badge">Scan ${scans.length}p</span>`)
        : "";
      return `<div class="card-line small"><span class="card-line-text">${idx + 1}. ${filePart}${itemDesc ? " - " + itemDesc : ""}${scanBadge}</span></div>`;
    }).join("");
  },

  encodeDocMeta(it) {
    const meta = {
      docFileId: (it && it.docFileId) ? String(it.docFileId) : "",
      scans: Array.isArray(it && it.scans) ? it.scans.filter(s => s && s.scanId) : [],
      retained: Boolean(it && it.retained),
      scanDeleted: Boolean(it && it.scanDeleted)
    };
    return JSON.stringify(meta)
      .replace(/&/g, "&amp;")
      .replace(/"/g, "&quot;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;");
  },

  decodeDocMeta(cardEl) {
    try {
      const raw = cardEl?.dataset?.docMeta;
      if (!raw) return { docFileId: "", scans: [], retained: false, scanDeleted: false };
      const parsed = JSON.parse(raw);
      return {
        docFileId: String(parsed.docFileId || ""),
        scans: Array.isArray(parsed.scans) ? parsed.scans.filter(s => s && s.scanId) : [],
        retained: Boolean(parsed.retained),
        scanDeleted: Boolean(parsed.scanDeleted)
      };
    } catch (e) {
      return { docFileId: "", scans: [], retained: false, scanDeleted: false };
    }
  },

  getActiveItemScans(it) {
    return Array.isArray(it && it.scans) ? it.scans.filter(s => s && s.scanId) : [];
  },

  itemHasActiveScan(it) {
    return this.getActiveItemScans(it).length > 0;
  },

  isItemScanLocked(it) {
    if (!this.itemHasActiveScan(it)) return false;
    return !String(it.number || "").trim() || !String(it.description || "").trim();
  },

  getTaskScanSummary(t) {
    let items = [];
    try { items = JSON.parse((t && t.Items_JSON) || "[]"); } catch (e) {}
    if (!Array.isArray(items)) return { totalScans: 0, scannedFiles: 0, pendingFiles: 0 };
    let totalScans = 0;
    let scannedFiles = 0;
    let pendingFiles = 0;
    items.forEach(it => {
      const scans = this.getActiveItemScans(it);
      if (scans.length) {
        totalScans += scans.length;
        scannedFiles += 1;
        if (this.isItemScanLocked(it)) pendingFiles += 1;
      }
    });
    return { totalScans, scannedFiles, pendingFiles };
  },

  buildTaskScanBarHTML(t) {
    const sum = this.getTaskScanSummary(t);
    if (!sum.totalScans) return "";
    const pill = sum.pendingFiles > 0
      ? `<span class="dc-pill is-pending">${sum.pendingFiles} Pending Details</span>`
      : `<span class="dc-pill is-ready">${sum.totalScans} Scan(s)</span>`;
    const btnLbl = sum.pendingFiles > 0 ? "Review Scans" : "View Scans";
    return `<div class="dc-card-scan-row">${pill}<button type="button" class="btn-mini accent" data-open-docscans="${t.Task_ID}">${btnLbl}</button></div>`;
  },

  getActiveStageDTInfo(stageNum) {
    const t = this.currentTask || {};
    const dir = t.Direction || "Outward";
    if (stageNum === 1) {
      return { inpId: "dCreatedDT", wrapId: "dCreatedDTWrap", savedVal: t.Created_DateTime || "" };
    }
    if (stageNum === 2) {
      if (dir === "Round-Trip") return null;
      if (this.isScheduledPickup(t)) return { inpId: "dPickupDT", wrapId: "dPickupDTWrap", savedVal: "" };
      if (dir === "Enquiry") return { inpId: "dReplyDT", wrapId: "dReplyDTWrap", savedVal: t.Reply_DateTime || "" };
      return { inpId: "dCompletedDT", wrapId: "dCompletedDTWrap", savedVal: t.Completed_DateTime || "" };
    }
    if (stageNum === 3) {
      if (dir === "Inward") return null;
      if (dir === "Enquiry") return { inpId: "dEnquiryReportedDT", wrapId: "dEnquiryReportedDTWrap", savedVal: t.Reported_DateTime || "" };
      if (dir === "Round-Trip") return { inpId: "dRtReturnDT", wrapId: "dRtReturnDTWrap", savedVal: t.Reported_DateTime || "" };
      if (t.Delivery_Status === "Returned" || this.getToggle("dStatusGroup") === "Returned") {
        return { inpId: "dReturnHandoverDT", wrapId: "dReturnHandoverDTWrap", savedVal: t.Reported_DateTime || "" };
      }
      return { inpId: "dReportedDT", wrapId: "dReportedDTWrap", savedVal: t.Reported_DateTime || "" };
    }
    return null;
  },

  cleanupClosedStageDT(stageNum) {
    const info = this.getActiveStageDTInfo(stageNum);
    if (!info) return;
    const inp = document.getElementById(info.inpId);
    const wrap = document.getElementById(info.wrapId);
    if (wrap) wrap.classList.add("hidden");
    if (inp) {
      // Wipe unsaved timestamp when leaving stage; restore saved time if already saved
      inp.value = info.savedVal ? DateTimeHelper.toDateTimeLocalValue(info.savedVal) : "";
    }
  },

  updateAutoLabels() {
    [1, 2, 3].forEach(stageNum => {
      const hdrDT = document.getElementById(`dStage${stageNum}HdrDT`);
      const lbl = document.getElementById(`dStage${stageNum}DTLabel`);
      const body = document.getElementById(`dBody${stageNum}`);
      if (!hdrDT || !lbl) return;

      const info = this.getActiveStageDTInfo(stageNum);
      const isOpen = body && !body.classList.contains("collapsed");
      if (!info) {
        hdrDT.classList.add("hidden");
        return;
      }

      const inp = document.getElementById(info.inpId);
      const hasSaved = Boolean(info.savedVal);
      if (isOpen || hasSaved) {
        const val = (inp && inp.value)
          ? DateTimeHelper.formatShort(inp.value)
          : (hasSaved ? DateTimeHelper.formatShort(info.savedVal) : "Now");
        lbl.textContent = val;
        hdrDT.classList.remove("hidden");
      } else {
        hdrDT.classList.add("hidden");
      }
    });
    this.syncEnquiryCommentStar();
  },

  syncEnquiryCommentStar() {
    const lbl = document.getElementById("lblDEnquiryComments");
    if (!lbl) return;
    const isNotRep = this.getToggle("dEnquiryReportStatusGroup") === "Not Reported";
    lbl.innerHTML = isNotRep ? `Comments <span class="req-star">*</span>` : "Comments";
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

    document.getElementById("dsub-entry")?.classList.toggle("sched-new-mode", !isExisting && !this.allExpanded);
    document.getElementById("dSchedulingInstruction").textContent = isExisting
      ? `Editing ${dirTitles[dir]}: ${this.currentTask.Office_Name || "Task"}`
      : "New Task";
    document.getElementById("btnNewDelivery").classList.toggle("hidden", !isExisting);

    const hasEnqRef = isEnquiry && this.getToggle("dEnquiryHasRefGroup") === "Yes";
    const attToggleGroupEl = document.getElementById("lblDAttachments")?.closest(".form-group");

    document.getElementById("dCollectionModeGroup").classList.toggle("hidden", !isInward || isRetCol);
    document.getElementById("dEnquiryStage1Wrap").classList.toggle("hidden", !isEnquiry);
    document.getElementById("dDocumentStage1Wrap").classList.toggle("hidden", isEnquiry && !hasEnqRef);
    document.getElementById("dSectionGroup").classList.toggle("hidden", isEnquiry);
    if (attToggleGroupEl) attToggleGroupEl.classList.toggle("hidden", isEnquiry);

    if (isEnquiry) {
      document.getElementById("dTitle1").textContent = "Enquiry";
      document.getElementById("dRtFileGivenByGroup").classList.add("hidden");
      document.getElementById("dOfficeNameGroup").classList.add("hidden");
      document.getElementById("dDesignationGroup").classList.add("hidden");
      document.getElementById("dNilVisitRemarksGroup").classList.add("hidden");
      document.getElementById("dPlannedDTGroup").classList.add("hidden");
      document.getElementById("dAttachmentsBox").classList.add("hidden");
      document.getElementById("dFileItemsSectionWrap").classList.toggle("hidden", !hasEnqRef);
      if (hasEnqRef) {
        document.getElementById("lblDNature").innerHTML = `Reference Type <span class="req-star">*</span>`;
        document.getElementById("lblDItemCount").innerHTML = `Count <span class="req-star">*</span>`;
        document.getElementById("lblDItemNumbers").innerHTML = `Reference Files <span class="req-star">*</span>`;
      }
      document.getElementById("lblDUrgency").textContent = "Priority";
      document.getElementById("dUrgencyFieldGroup").classList.remove("hidden");
      document.getElementById("btnSaveDStage1").textContent = "Save Enquiry";
    } else if (isRoundTrip) {
      document.getElementById("dTitle1").textContent = "Preparation";
      document.getElementById("dRtFileGivenByGroup").classList.remove("hidden");
      document.getElementById("dOfficeNameGroup").classList.add("hidden");
      document.getElementById("dDesignationGroup").classList.add("hidden");
      document.getElementById("dNilVisitRemarksGroup").classList.add("hidden");
      document.getElementById("dFileItemsSectionWrap").classList.remove("hidden");
      document.getElementById("lblDSection").textContent = "Section";
      document.getElementById("lblDNature").innerHTML = `Document Type <span class="req-star">*</span>`;
      document.getElementById("lblDItemCount").innerHTML = `Count <span class="req-star">*</span>`;
      document.getElementById("lblDItemNumbers").innerHTML = `File Details <span class="req-star">*</span>`;
      document.getElementById("lblDAttachments").textContent = "Attachments";
      document.getElementById("dPlannedDTGroup").classList.add("hidden");
      document.getElementById("dUrgencyFieldGroup").classList.remove("hidden");
      document.getElementById("lblDUrgency").textContent = "Priority";
      document.getElementById("btnSaveDStage1").textContent = "Save Round-Trip";
    } else if (isInward) {
      this.applyCollectionResultUI(this.getToggle("dCollectionResultToggle") || "Docs");
    } else {
      document.getElementById("dTitle1").textContent = "Preparation";
      document.getElementById("dRtFileGivenByGroup").classList.add("hidden");
      document.getElementById("dOfficeNameGroup").classList.remove("hidden");
      document.getElementById("dDesignationGroup").classList.remove("hidden");
      document.getElementById("dNilVisitRemarksGroup").classList.add("hidden");
      document.getElementById("dFileItemsSectionWrap").classList.remove("hidden");
      document.getElementById("lblDOfficeName").innerHTML = `To Office <span class="req-star">*</span>`;
      document.getElementById("lblDDesignation").textContent = "Designation";
      document.getElementById("lblDSection").textContent = "Section";
      document.getElementById("lblDNature").innerHTML = `Document Type <span class="req-star">*</span>`;
      document.getElementById("lblDItemCount").innerHTML = `Count <span class="req-star">*</span>`;
      document.getElementById("lblDItemNumbers").innerHTML = `File Details <span class="req-star">*</span>`;
      document.getElementById("lblDAttachments").textContent = "Attachments";
      document.getElementById("dPlannedDTGroup").classList.remove("hidden");
      document.getElementById("dUrgencyFieldGroup").classList.remove("hidden");
      document.getElementById("lblDUrgency").textContent = "Priority";
      document.getElementById("btnSaveDStage1").textContent = "Save Delivery";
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
      const leadsCol = this.getToggle("dEnquiryLeadColGroup") === "Yes";
      document.getElementById("dTitle2").textContent = "Reply";
      document.getElementById("btnSaveDStage2").textContent = leadsCol ? "Save & Continue to Collection →" : "Save Reply";
      const lblRep = document.getElementById("lblDEnquiryReply");
      if (lblRep) lblRep.innerHTML = `Reply <span class="req-star">*</span>`;
    } else if (isRoundTrip) {
      document.getElementById("dTitle2").textContent = "Movement";
      document.getElementById("btnSaveDStage2").textContent = "Save Movement";
    } else if (isSchedPickup) {
      document.getElementById("dTitle2").textContent = "Pickup at Office";
    } else if (isInward) {
      const s2Val = this.getToggle("dStatusGroup") || (this.currentTask && this.currentTask.Delivery_Status) || "";
      document.getElementById("dTitle2").textContent = isRetCol ? "Return Handover to Section" : "Handover";
      document.getElementById("lblDStage2Status").textContent = "Handover Status";
      document.getElementById("lblDStage2Receiver").innerHTML = s2Val === "Returned"
        ? "Receiver's Name"
        : `Receiver's Name <span class="req-star">*</span>`;
      document.getElementById("dStage2ReceiverName").placeholder = "Staff in our office who received the file/doc";
      document.getElementById("btnSaveDStage2").textContent = isRetCol ? "Save Return Handover" : "Save Handover";
    } else {
      const s2Val = this.getToggle("dStatusGroup") || (this.currentTask && this.currentTask.Delivery_Status) || "";
      const isRetOutcome = s2Val === "Returned";
      document.getElementById("dTitle2").textContent = attNum > 1 ? `Delivery (Attempt #${attNum})` : "Delivery";
      document.getElementById("lblDStage2Status").innerHTML = `Delivery Outcome <span class="req-star">*</span>`;
      document.getElementById("lblDStage2Receiver").innerHTML = isRetOutcome
        ? `Rejected/Returned by <span class="req-star">*</span>`
        : `Receiver's Name <span class="req-star">*</span>`;
      document.getElementById("dStage2ReceiverName").placeholder = isRetOutcome
        ? "Person at external office who rejected/returned the file"
        : "Person at external office who accepted the file";
      document.getElementById("btnSaveDStage2").textContent = "Save Delivery";
    }

    const isReturnedOutward = isOutward && this.currentTask && (this.currentTask.Delivery_Status === "Returned" || this.getToggle("dStatusGroup") === "Returned");
    document.getElementById("dCard3").classList.toggle("hidden", isInward);
    document.getElementById("dStage3OutwardWrap").classList.toggle("hidden", !isOutward || isReturnedOutward);
    document.getElementById("dStage3ReturnWrap").classList.toggle("hidden", !isReturnedOutward);
    document.getElementById("dStage3EnquiryWrap").classList.toggle("hidden", !isEnquiry);
    document.getElementById("dStage3RoundTripWrap").classList.toggle("hidden", !isRoundTrip);

    const linkedEnqBox = document.getElementById("dLinkedEnquiryReportBox");
    if (linkedEnqBox) {
      const linkedEnq = (isInward && !isSchedPickup && !isRetCol) ? this.getLinkedUnreportedEnquiry(this.currentTask) : null;
      linkedEnqBox.classList.toggle("hidden", !linkedEnq);
      if (linkedEnq) {
        const chk = document.getElementById("chkAlsoReportLinkedEnq");
        if (chk) chk.checked = true;
        const txt = document.getElementById("dLinkedEnqSummaryText");
        if (txt) txt.textContent = `Enquirer: ${linkedEnq.Enquirer_Name || "Staff"} • ${String(linkedEnq.Enquiry_Text || "").slice(0, 60)}`;
      }
    }

    const linkedColBox = document.getElementById("dLinkedCollectionHandoverBox");
    if (linkedColBox) {
      const linkedCol = isEnquiry ? this.getLinkedPendingCollection(this.currentTask) : null;
      linkedColBox.classList.toggle("hidden", !linkedCol);
      if (linkedCol) {
        const chk = document.getElementById("chkAlsoHandoverLinkedCol");
        const recWrap = document.getElementById("dLinkedColReceiverWrap");
        const recInp = document.getElementById("dLinkedColReceiverName");
        const txt = document.getElementById("dLinkedColSummaryText");
        if (chk) chk.checked = false;
        if (recWrap) recWrap.classList.add("hidden");
        if (recInp) recInp.value = (this.currentTask && this.currentTask.Enquirer_Name) || "";
        if (txt) txt.textContent = `${linkedCol.Items_Summary || linkedCol.Nature || "File"} from ${linkedCol.Office_Name || "Office"}`;
      }
    }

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
      document.getElementById("lblDOfficeName").innerHTML = `Office Visited <span class="req-star">*</span>`;
      document.getElementById("dDesignationGroup").classList.add("hidden");
      document.getElementById("lblDSection").innerHTML = `Section / Counter <span class="muted small">(Optional)</span>`;
      document.getElementById("dNilVisitRemarksGroup").classList.remove("hidden");
      document.getElementById("dFileItemsSectionWrap").classList.add("hidden");
      document.getElementById("dUrgencyFieldGroup").classList.add("hidden");
      document.getElementById("dCard2").classList.add("hidden");
      document.getElementById("btnSaveDStage1").textContent = "Save Nil Visit";
    } else {
      document.getElementById("dTitle1").textContent = isRetCol ? "Return Collection" : isSched ? "Schedule Pickup" : "Collection";
      document.getElementById("lblDOfficeName").innerHTML = `From Office <span class="req-star">*</span>`;
      document.getElementById("dDesignationGroup").classList.remove("hidden");
      document.getElementById("lblDDesignation").textContent = "Designation";
      document.getElementById("lblDSection").textContent = "Receiving Section";
      document.getElementById("dNilVisitRemarksGroup").classList.add("hidden");
      document.getElementById("dFileItemsSectionWrap").classList.remove("hidden");
      document.getElementById("lblDNature").innerHTML = `Document Type <span class="req-star">*</span>`;
      document.getElementById("lblDItemCount").innerHTML = `Count <span class="req-star">*</span>`;
      document.getElementById("lblDItemNumbers").innerHTML = isSched
        ? "Expected Files (Optional before pickup)"
        : `File Details <span class="req-star">*</span>`;
      document.getElementById("lblDAttachments").textContent = "Attachments";
      document.getElementById("dUrgencyFieldGroup").classList.remove("hidden");
      document.getElementById("lblDUrgency").textContent = "Priority";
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
      document.getElementById("lblDReceiptReceiver").innerHTML = isVerbal
        ? `Reported to <span class="req-star">*</span>`
        : `Receiver's Name <span class="req-star">*</span>`;
      document.getElementById("dReceiverName").placeholder = isVerbal ? "Staff name" : "Staff who received the signed receipt";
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
    document.getElementById("dPickupItemsWrap").innerHTML = list.map((it, idx) => {
      const scanCnt = this.getActiveItemScans(it).length;
      const scanTag = scanCnt ? `<span class="dc-mini-badge ${this.isItemScanLocked(it) ? "is-pending" : ""}" style="margin-left:0;">Scan ${scanCnt}p</span>` : "";
      return `
      <div class="file-item-card pickup-item-card" data-pitem-idx="${idx}" data-doc-meta="${this.encodeDocMeta(it)}">
        <div class="file-item-top" style="flex-wrap:wrap;">
          <span class="badge primary" style="min-width:26px; text-align:center;">${idx + 1}</span>
          ${scanTag}
          <input type="text" class="p-item-nature" list="dNatureList" value="${it.nature || defaultNature}" placeholder="Nature" style="max-width:105px;" />
          <input type="text" class="p-item-number" value="${it.number || ""}" placeholder="No. #${idx + 1}" style="flex:1.4; min-width:110px;" />
          <input type="date" class="p-item-date" value="${it.date || ""}" style="flex:1; min-width:120px; max-width:145px;" />
          ${list.length > 1 ? `<button type="button" class="btn-mini" data-rm-pitem="${idx}" style="padding:2px 7px; color:var(--danger);">×</button>` : ""}
        </div>
        <input type="text" class="p-item-desc" value="${it.description || ""}" placeholder="Description (Optional)..." />
        <div style="display:flex; justify-content:flex-end; margin-top:5px;">
          <button type="button" class="btn-mini" data-insert-pitem-after="${idx}" style="padding:2px 8px; font-size:0.72rem;">+ Insert Below</button>
        </div>
      </div>
    `;
    }).join("");
    if (window.DocCapture && typeof window.DocCapture.refresh === "function") window.DocCapture.refresh();
  },

  collectPickupItems() {
    const defaultNature = (this.currentTask && this.currentTask.Nature) || "File";
    return [...document.querySelectorAll("#dPickupItemsWrap .pickup-item-card")].map(c => {
      const meta = this.decodeDocMeta(c);
      return {
        nature: c.querySelector(".p-item-nature").value.trim() || defaultNature,
        number: c.querySelector(".p-item-number").value.trim(),
        date: c.querySelector(".p-item-date").value.trim(),
        description: c.querySelector(".p-item-desc").value.trim(),
        docFileId: meta.docFileId,
        scans: meta.scans,
        retained: meta.retained,
        scanDeleted: meta.scanDeleted
      };
    });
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
    this.openStage(1);
    if (typeof this.updateChainLinkBanner === "function") this.updateChainLinkBanner();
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
    if (typeof this.updateChainLinkBanner === "function") this.updateChainLinkBanner();
    window.scrollTo({ top: 0, behavior: "smooth" });
  },

  openStage(stageNum) {
    this.allExpanded = false;
    document.getElementById("btnToggleExpandAllDelivery").textContent = "All Stages";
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

    [1, 2, 3].forEach(n => {
      const open = n === stageNum;
      document.getElementById(`dBody${n}`).classList.toggle("collapsed", !open);
      document.getElementById(`dChev${n}`).textContent = open ? "▼" : "▶";
      if (!open) this.cleanupClosedStageDT(n);
    });
    this.updateAutoLabels();
  },

  collapseAllStages() {
    this.allExpanded = false;
    document.getElementById("btnToggleExpandAllDelivery").textContent = "All Stages";
    const isExisting = this.currentTask && AppStore.deliveries.some(t => t.Task_ID === this.currentTask.Task_ID);
    document.getElementById("dsub-entry")?.classList.toggle("sched-new-mode", !isExisting);
    [1, 2, 3].forEach(n => {
      const keepOpen = !isExisting && n === 1;
      document.getElementById(`dBody${n}`).classList.toggle("collapsed", !keepOpen);
      document.getElementById(`dChev${n}`).textContent = keepOpen ? "▼" : "▶";
      if (!keepOpen) this.cleanupClosedStageDT(n);
    });
    this.updateAutoLabels();
  },

  toggleExpandAll() {
    this.allExpanded = !this.allExpanded;
    document.getElementById("btnToggleExpandAllDelivery").textContent = this.allExpanded ? "Single Stage" : "All Stages";
    const isExisting = this.currentTask && AppStore.deliveries.some(t => t.Task_ID === this.currentTask.Task_ID);
    document.getElementById("dsub-entry")?.classList.toggle("sched-new-mode", !isExisting && !this.allExpanded);
    if (this.allExpanded) {
      ["dCreatedDT", "dCompletedDT", "dPickupDT", "dReportedDT", "dReplyDT", "dEnquiryReportedDT", "dRtReturnDT", "dReturnHandoverDT"].forEach(id => {
        const inp = document.getElementById(id);
        if (inp && !inp.value) inp.value = DateTimeHelper.nowLocalISO();
        if (inp) inp.max = DateTimeHelper.nowLocalISO();
      });
    }
    [1, 2, 3].forEach(n => {
      const open = this.allExpanded || (!isExisting && n === 1);
      document.getElementById(`dBody${n}`).classList.toggle("collapsed", !open);
      document.getElementById(`dChev${n}`).textContent = open ? "▼" : "▶";
      if (!open) this.cleanupClosedStageDT(n);
    });
    this.updateAutoLabels();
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
    let parsedItems = [];
    try { parsedItems = JSON.parse(t.Items_JSON || "[]"); } catch (e) {}
    const hasEnqRefItems = dir === "Enquiry" && Array.isArray(parsedItems) && parsedItems.some(it =>
      it && (
        String(it.number || "").trim() ||
        String(it.date || "").trim() ||
        String(it.description || "").trim() ||
        this.itemHasActiveScan(it)
      )
    );
    this.setToggle("dEnquiryHasRefGroup", hasEnqRefItems ? "Yes" : "No");
    this.setToggle("dEnquiryLeadColGroup", "No");
    this.setToggle("dEnquiryCollectedStatusGroup", "Yes");
    const colPromptBox = document.getElementById("dEnquiryCollectedPromptBox");
    if (colPromptBox) colPromptBox.classList.add("hidden");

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
    document.getElementById("dNature").value = (isNil || dir === "Enquiry")
      ? ((parsedItems[0] && parsedItems[0].nature) || "File")
      : (t.Nature || "File");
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
    document.getElementById("lblDNotDelivReason").innerHTML = s2Status === "Returned"
      ? `Rejection/Return Reason <span class="req-star">*</span>`
      : `Not Delivered Reason <span class="req-star">*</span>`;
    document.getElementById("dNotDelivReason").value = t.Not_Delivered_Reason || "";
    const recGrp = document.getElementById("dStage2ReceiverGroup");
    if (recGrp) recGrp.classList.toggle("hidden", s2Status === "Not Delivered");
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
    if (window.DocCapture && typeof window.DocCapture.refresh === "function") window.DocCapture.refresh();
  },

  // =========================================================
  // ENQUIRY & ROUND-TRIP RENDERERS
  // =========================================================
  renderDynamicEnquiries(enquiries = []) {
    const list = enquiries.length ? enquiries : [{ question: "" }];
    document.getElementById("dDynamicEnquiriesWrap").innerHTML = list.map((item, idx) => `
      <div class="dynamic-item-row" style="align-items:flex-start;">
        <span class="badge primary" style="min-width:26px; text-align:center; margin-top:8px;">${idx + 1}</span>
        <textarea class="d-enquiry-q" rows="2" placeholder="Enquiry #${idx + 1}" style="flex:1;">${item.question || ""}</textarea>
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
  // DYNAMIC ITEMS, ROW FILL MENU (OPTION B) & DELETE WARNING
  // =========================================================
  closeRowFillMenu() {
    const menu = document.getElementById("dRowFillMenu");
    if (menu) menu.classList.add("hidden");
    this.openFillRowIdx = null;
  },

  clearQuickFillHelpers() {
    this.closeRowFillMenu();
    this.serialFillState = null;
    this.lastFillContext = null;
    document.querySelectorAll("#dDynamicItemsWrap .d-row-seg-bar").forEach(bar => {
      bar.classList.add("hidden");
      bar.innerHTML = "";
    });
  },

  findFieldSource(inputs, rowIdx, getVal) {
    if (getVal(inputs[rowIdx])) {
      return { srcIdx: rowIdx, startFillIdx: rowIdx + 1, fromAbove: false };
    }
    for (let j = rowIdx - 1; j >= 0; j--) {
      if (getVal(inputs[j])) {
        return { srcIdx: j, startFillIdx: rowIdx, fromAbove: true };
      }
    }
    return null;
  },

  parseSerialSegments(str) {
    const raw = String(str || "").trim();
    if (!raw) return null;
    const segments = [];
    const rx = /\d+/g;
    let m;
    while ((m = rx.exec(raw)) !== null) {
      segments.push({
        text: m[0],
        start: m.index,
        end: m.index + m[0].length,
        num: parseInt(m[0], 10)
      });
    }
    if (!segments.length) return null;

    let bestIdx = segments.length - 1;
    if (segments.length > 1) {
      const fyMatch = raw.match(/^(.*?)(\d+)(\/(?:20\d{2}|\d{2}-\d{2})[^\d]*)$/);
      if (fyMatch) {
        const targetStart = fyMatch[1].length;
        const found = segments.findIndex(s => s.start === targetStart && s.text === fyMatch[2]);
        if (found !== -1) bestIdx = found;
      } else {
        const last = segments[segments.length - 1];
        const prevChar = last.start > 0 ? raw[last.start - 1] : "";
        if (/^20\d{2}$/.test(last.text) && (prevChar === "/" || prevChar === "-")) {
          bestIdx = segments.length - 2;
        }
      }
    }
    return { raw, segments, bestIdx };
  },

  buildIncrementedString(raw, segments, activeSegIdxs, stepOffset) {
    if (!activeSegIdxs || !activeSegIdxs.size) return raw;
    let out = raw;
    for (let k = segments.length - 1; k >= 0; k--) {
      if (!activeSegIdxs.has(k)) continue;
      const seg = segments[k];
      const nextNum = String(seg.num + stepOffset).padStart(seg.text.length, "0");
      out = out.slice(0, seg.start) + nextNum + out.slice(seg.end);
    }
    return out;
  },

  matchesSerialPrefix(val, prefix) {
    const cleanVal = String(val || "").trim();
    if (!cleanVal) return true;
    const normPref = String(prefix || "").toLowerCase();
    if (!normPref.trim()) return /^\d/.test(cleanVal);
    return cleanVal.toLowerCase().startsWith(normPref.trimStart());
  },

  renderRowHelperBar(displayRowIdx, showOverwrite = false) {
    document.querySelectorAll("#dDynamicItemsWrap .d-row-seg-bar").forEach(b => {
      b.classList.add("hidden");
      b.innerHTML = "";
    });
    const card = document.querySelector(`#dDynamicItemsWrap .file-item-card[data-item-idx="${displayRowIdx}"]`);
    const bar = card ? card.querySelector(".d-row-seg-bar") : null;
    if (!bar) return;

    const st = this.serialFillState;
    const parts = [];
    if (st && st.segments && st.segments.length) {
      const noneActive = st.activeSegIdxs.size === 0;
      parts.push(`<span class="small muted" style="font-weight:700;">Increment:</span>`);
      parts.push(`<button type="button" class="btn-mini ${noneActive ? "active-filter" : ""}" data-serial-seg="NONE" style="padding:2px 8px;">None</button>`);
      st.segments.forEach((seg, i) => {
        const isOn = st.activeSegIdxs.has(i);
        parts.push(`<button type="button" class="btn-mini ${isOn ? "active-filter" : ""}" data-serial-seg="${i}" style="padding:2px 8px;">${seg.text}${isOn ? " ✓" : ""}</button>`);
      });
    }
    if (showOverwrite) {
      parts.push(`<button type="button" class="btn-mini" style="color:#b45309; border-color:#f59e0b; background:#fffbeb; padding:2px 8px;" data-item-action="OVERWRITE_BELOW">↻ Overwrite Below</button>`);
    }
    if (parts.length) {
      bar.innerHTML = parts.join("");
      bar.classList.remove("hidden");
    }
  },

  openRowFillMenu(rowIdx, anchorBtn) {
    if (this.openFillRowIdx === rowIdx) {
      this.closeRowFillMenu();
      return;
    }
    let menu = document.getElementById("dRowFillMenu");
    if (!menu) {
      menu = document.createElement("div");
      menu.id = "dRowFillMenu";
      menu.className = "row-fill-menu hidden";
      menu.innerHTML = `
        <button type="button" class="row-fill-item" data-row-fill="FILL_ALL_SERIAL">
          <span>⚡ Fill All (Serial)</span>
          <span class="row-fill-sub">Increment File No. + Date + Desc</span>
        </button>
        <button type="button" class="row-fill-item" data-row-fill="FILL_ALL_SAME">
          <span>⚡ Fill All (Same No.)</span>
          <span class="row-fill-sub">Exact File No. + Date + Desc</span>
        </button>
        <div class="row-fill-divider"></div>
        <button type="button" class="row-fill-item" data-row-fill="FILL_SERIALS"><span>🔢 Fill Serials (No. only)</span></button>
        <button type="button" class="row-fill-item" data-row-fill="COPY_NUM"><span>📄 Copy File No.</span></button>
        <button type="button" class="row-fill-item" data-row-fill="COPY_DATE"><span>📅 Copy Date</span></button>
        <button type="button" class="row-fill-item" data-row-fill="COPY_DESC"><span>📝 Copy Description</span></button>
      `;
      document.body.appendChild(menu);
    }

    this.openFillRowIdx = rowIdx;
    menu.classList.remove("hidden");

    const rect = anchorBtn.getBoundingClientRect();
    const menuW = menu.offsetWidth || 245;
    const menuH = menu.offsetHeight || 240;
    const left = Math.max(8, Math.min(rect.left, window.innerWidth - menuW - 8));
    const spaceBelow = window.innerHeight - rect.bottom;
    const top = (spaceBelow < menuH + 10 && rect.top > menuH + 10)
      ? Math.max(8, rect.top - menuH - 4)
      : rect.bottom + 4;

    menu.style.left = `${left}px`;
    menu.style.top = `${top}px`;
  },

  runRowFillAction(action, rowIdx, overwrite = false, forcedSegIdxs = null) {
    this.closeRowFillMenu();
    if (action === "FILL_ALL_SERIAL") this.fillAllFromRow(rowIdx, true, overwrite, forcedSegIdxs);
    else if (action === "FILL_ALL_SAME") this.fillAllFromRow(rowIdx, false, overwrite, null);
    else if (action === "FILL_SERIALS") this.fillSerialNumbersFromRow(rowIdx, overwrite, forcedSegIdxs);
    else if (action === "COPY_NUM") this.copyFieldFromRow("NUM", rowIdx, overwrite);
    else if (action === "COPY_DATE") this.copyFieldFromRow("DATE", rowIdx, overwrite);
    else if (action === "COPY_DESC") this.copyFieldFromRow("DESC", rowIdx, overwrite);
  },

  fillAllFromRow(rowIdx, incrementSerial = true, overwrite = false, forcedSegIdxs = null) {
    const numInputs = [...document.querySelectorAll("#dDynamicItemsWrap .d-item-number")];
    const dateInputs = [...document.querySelectorAll("#dDynamicItemsWrap .d-item-date")];
    const descInputs = [...document.querySelectorAll("#dDynamicItemsWrap .d-item-desc")];
    if (numInputs.length < 2) return;

    const numSrc = this.findFieldSource(numInputs, rowIdx, el => el.value.trim());
    const dateSrc = this.findFieldSource(dateInputs, rowIdx, el => el.value);
    const descSrc = this.findFieldSource(descInputs, rowIdx, el => el.value.trim());

    if (!numSrc && !dateSrc && !descSrc) {
      showToast("Enter File No., Date, or Description in this row or a row above first.");
      return;
    }

    let filledCount = 0;
    let stoppedAtNonEmpty = false;
    this.serialFillState = null;

    // 1. File Number (Serial or Exact; falls back to exact if no digits)
    if (numSrc && numSrc.startFillIdx < numInputs.length) {
      const baseNum = numInputs[numSrc.srcIdx].value.trim();
      const parsed = incrementSerial ? this.parseSerialSegments(baseNum) : null;
      const activeSegIdxs = parsed
        ? ((forcedSegIdxs instanceof Set) ? new Set([...forcedSegIdxs].filter(i => parsed.segments[i])) : new Set([parsed.bestIdx]))
        : null;
      const firstActive = parsed && activeSegIdxs.size ? Math.min(...activeSegIdxs) : (parsed ? parsed.bestIdx : 0);
      const prefix = parsed ? parsed.raw.slice(0, parsed.segments[firstActive].start) : null;
      let endIdx = numSrc.startFillIdx - 1;

      for (let i = numSrc.startFillIdx; i < numInputs.length; i++) {
        const existing = numInputs[i].value.trim();
        if (!overwrite) {
          if (existing) { stoppedAtNonEmpty = true; break; }
        } else if (prefix !== null && existing && !this.matchesSerialPrefix(existing, prefix)) {
          break;
        }
        numInputs[i].value = parsed
          ? this.buildIncrementedString(parsed.raw, parsed.segments, activeSegIdxs, i - numSrc.srcIdx)
          : baseNum;
        filledCount++;
        endIdx = i;
      }

      if (parsed && endIdx >= numSrc.startFillIdx) {
        this.serialFillState = {
          srcIdx: numSrc.srcIdx,
          startFillIdx: numSrc.startFillIdx,
          endIdx,
          displayRowIdx: rowIdx,
          raw: parsed.raw,
          segments: parsed.segments,
          activeSegIdxs
        };
      }
    }

    // 2. Date (stops if a subsequent row already has a date or a different batch boundary)
    if (dateSrc && dateSrc.startFillIdx < dateInputs.length) {
      const baseDate = dateInputs[dateSrc.srcIdx].value;
      for (let i = dateSrc.startFillIdx; i < dateInputs.length; i++) {
        if (!overwrite && dateInputs[i].value) { stoppedAtNonEmpty = true; break; }
        if (!overwrite && i > rowIdx && numSrc && !numSrc.fromAbove && numInputs[i].value.trim() && !dateInputs[i].value && this.serialFillState && i > this.serialFillState.endIdx) {
          break;
        }
        dateInputs[i].value = baseDate;
        filledCount++;
      }
    }

    // 3. Description
    if (descSrc && descSrc.startFillIdx < descInputs.length) {
      const baseDesc = descInputs[descSrc.srcIdx].value.trim();
      for (let i = descSrc.startFillIdx; i < descInputs.length; i++) {
        if (!overwrite && descInputs[i].value.trim()) { stoppedAtNonEmpty = true; break; }
        if (!overwrite && i > rowIdx && numSrc && !numSrc.fromAbove && numInputs[i].value.trim() && !descInputs[i].value.trim() && this.serialFillState && i > this.serialFillState.endIdx) {
          break;
        }
        descInputs[i].value = baseDesc;
        filledCount++;
      }
    }

    this.lastFillContext = { action: incrementSerial ? "FILL_ALL_SERIAL" : "FILL_ALL_SAME", rowIdx };
    this.renderRowHelperBar(rowIdx, stoppedAtNonEmpty);

    if (filledCount > 0) {
      showToast(incrementSerial ? "Filled All (Serial + Date + Desc) ✓" : "Filled All (Same No. + Date + Desc) ✓");
    } else if (stoppedAtNonEmpty) {
      showToast('Rows below already have data — tap "↻ Overwrite Below" to replace.');
    } else {
      showToast("Nothing blank left to fill.");
    }
  },

  fillSerialNumbersFromRow(rowIdx, overwrite = false, forcedSegIdxs = null) {
    const numInputs = [...document.querySelectorAll("#dDynamicItemsWrap .d-item-number")];
    if (numInputs.length < 2) return;

    const src = this.findFieldSource(numInputs, rowIdx, el => el.value.trim());
    if (!src) {
      showToast(`Enter a number in Row #${rowIdx + 1} or a row above first (e.g. CB 57/26-27).`);
      numInputs[rowIdx]?.focus();
      return;
    }
    if (src.startFillIdx >= numInputs.length) {
      showToast("Already on the last row — nothing below to fill.");
      return;
    }

    const parsed = this.parseSerialSegments(numInputs[src.srcIdx].value.trim());
    if (!parsed) {
      showToast(`No number found in Row #${src.srcIdx + 1} (e.g. CB 57/26-27).`);
      numInputs[src.srcIdx].focus();
      return;
    }

    const activeSegIdxs = (forcedSegIdxs instanceof Set)
      ? new Set([...forcedSegIdxs].filter(i => parsed.segments[i]))
      : new Set([parsed.bestIdx]);

    const firstActiveIdx = activeSegIdxs.size ? Math.min(...activeSegIdxs) : parsed.bestIdx;
    const prefix = parsed.raw.slice(0, parsed.segments[firstActiveIdx].start);

    let filled = 0;
    let stoppedAtNonEmpty = false;
    let endIdx = src.startFillIdx - 1;

    for (let i = src.startFillIdx; i < numInputs.length; i++) {
      const existing = numInputs[i].value.trim();
      if (!overwrite) {
        if (existing) { stoppedAtNonEmpty = true; break; }
      } else if (existing && !this.matchesSerialPrefix(existing, prefix)) {
        break;
      }
      numInputs[i].value = this.buildIncrementedString(parsed.raw, parsed.segments, activeSegIdxs, i - src.srcIdx);
      filled++;
      endIdx = i;
    }

    this.serialFillState = {
      srcIdx: src.srcIdx,
      startFillIdx: src.startFillIdx,
      endIdx,
      displayRowIdx: rowIdx,
      raw: parsed.raw,
      segments: parsed.segments,
      activeSegIdxs
    };
    this.lastFillContext = { action: "FILL_SERIALS", rowIdx };
    this.renderRowHelperBar(rowIdx, stoppedAtNonEmpty);

    if (filled > 0) {
      showToast(`Filled ${filled} row(s) from #${src.srcIdx + 1}${stoppedAtNonEmpty ? " (stopped at next entry)" : ""} ✓`);
    } else if (stoppedAtNonEmpty) {
      showToast('Stopped at existing entry — tap "↻ Overwrite Below" to re-sequence.');
    } else {
      showToast("No matching rows below to update.");
    }
  },

  toggleSerialSegment(segKey) {
    const st = this.serialFillState;
    if (!st) return;

    if (segKey === "NONE") {
      st.activeSegIdxs.clear();
    } else {
      const idx = parseInt(segKey, 10);
      if (isNaN(idx) || !st.segments[idx]) return;
      if (st.activeSegIdxs.has(idx)) st.activeSegIdxs.delete(idx);
      else st.activeSegIdxs.add(idx);
    }

    const numInputs = [...document.querySelectorAll("#dDynamicItemsWrap .d-item-number")];
    for (let i = st.startFillIdx; i <= st.endIdx && i < numInputs.length; i++) {
      numInputs[i].value = this.buildIncrementedString(st.raw, st.segments, st.activeSegIdxs, i - st.srcIdx);
    }
    this.renderRowHelperBar(st.displayRowIdx, false);

    if (st.endIdx >= st.startFillIdx) {
      if (!st.activeSegIdxs.size) showToast("Copied exact text without serializing ✓");
      else {
        const labels = [...st.activeSegIdxs].sort((a, b) => a - b).map(i => st.segments[i].text).join(" + ");
        showToast(`Incrementing [${labels}] ✓`);
      }
    }
  },

  copyFieldFromRow(kind, rowIdx, overwrite = false) {
    const selectorMap = { NUM: ".d-item-number", DATE: ".d-item-date", DESC: ".d-item-desc" };
    const labelMap = { NUM: "file number", DATE: "date", DESC: "description" };
    const actionMap = { NUM: "COPY_NUM", DATE: "COPY_DATE", DESC: "COPY_DESC" };

    const inputs = [...document.querySelectorAll(`#dDynamicItemsWrap ${selectorMap[kind]}`)];
    const numInputs = [...document.querySelectorAll("#dDynamicItemsWrap .d-item-number")];
    if (inputs.length < 2) return;

    const getVal = kind === "DATE" ? (el => el.value) : (el => el.value.trim());
    const src = this.findFieldSource(inputs, rowIdx, getVal);
    if (!src) {
      showToast(`Enter a ${labelMap[kind]} in Row #${rowIdx + 1} or a row above first.`);
      inputs[rowIdx]?.focus();
      return;
    }
    if (src.startFillIdx >= inputs.length) {
      showToast("Already on the last row — nothing below to copy.");
      return;
    }

    const baseVal = getVal(inputs[src.srcIdx]);
    const parsedNum = this.parseSerialSegments(numInputs[src.srcIdx]?.value || "");
    const basePrefix = parsedNum ? parsedNum.raw.slice(0, parsedNum.segments[parsedNum.bestIdx].start) : null;

    let filled = 0;
    let stoppedAtNonEmpty = false;

    for (let i = src.startFillIdx; i < inputs.length; i++) {
      if (!overwrite) {
        if (getVal(inputs[i])) { stoppedAtNonEmpty = true; break; }
      } else if (basePrefix !== null && numInputs[i]?.value.trim() && !this.matchesSerialPrefix(numInputs[i].value, basePrefix)) {
        break;
      }
      inputs[i].value = baseVal;
      filled++;
    }

    this.serialFillState = null;
    this.lastFillContext = { action: actionMap[kind], rowIdx };
    this.renderRowHelperBar(rowIdx, stoppedAtNonEmpty);

    if (filled > 0) {
      showToast(`Copied ${labelMap[kind]} to ${filled} row(s)${stoppedAtNonEmpty ? " (stopped at next entry)" : ""} ✓`);
    } else if (stoppedAtNonEmpty) {
      showToast(`Row below already has a ${labelMap[kind]} — tap "↻ Overwrite Below" to replace.`);
    }
  },

  runOverwriteBelow() {
    if (!this.lastFillContext) return;
    const segSet = this.serialFillState ? this.serialFillState.activeSegIdxs : null;
    this.runRowFillAction(this.lastFillContext.action, this.lastFillContext.rowIdx, true, segSet);
  },

  insertDynamicItemAt(insertIdx) {
    const items = this.collectDynamicItems();
    if (items.length >= 30) {
      showToast("Maximum 30 items reached.");
      return;
    }
    const idx = Math.max(0, Math.min(items.length, insertIdx));
    items.splice(idx, 0, { nature: "", number: "", date: "", description: "" });
    document.getElementById("dItemCount").value = items.length;
    this.activeItemIdx = idx;
    this.renderDynamicItems(items);
    const newInp = document.querySelector(`#dDynamicItemsWrap .file-item-card[data-item-idx="${idx}"] .d-item-number`);
    if (newInp) newInp.focus();
    showToast(`Inserted blank row at #${idx + 1}`);
  },

  removeDynamicItemAt(idx) {
    const items = this.collectDynamicItems();
    if (items.length <= 1) return;
    items.splice(idx, 1);
    document.getElementById("dItemCount").value = items.length;
    this.activeItemIdx = Math.max(0, Math.min(idx, items.length - 1));
    this.renderDynamicItems(items);
    showToast(`Removed Item #${idx + 1}`);
  },

  renderDynamicItems(existingItems = []) {
    this.clearQuickFillHelpers();
    const nature = document.getElementById("dNature").value.trim() || "File";
    const count = Math.max(1, Math.min(30, parseInt(document.getElementById("dItemCount").value || "1", 10)));
    const isEnq = (this.currentTask && this.currentTask.Direction === "Enquiry");
    const isSched = (this.currentTask && this.currentTask.Direction === "Inward" && this.getToggle("dCollectionResultToggle") === "Schedule");

    if (isEnq) {
      document.getElementById("lblDItemCount").innerHTML = `Count <span class="req-star">*</span>`;
      document.getElementById("lblDItemNumbers").innerHTML = `${count > 1 ? `Reference ${nature}s` : `Reference ${nature}`} <span class="req-star">*</span>`;
    } else {
      document.getElementById("lblDItemCount").innerHTML = `Count <span class="req-star">*</span>`;
      document.getElementById("lblDItemNumbers").innerHTML = isSched
        ? `Expected ${nature}s (Optional before pickup)`
        : `${nature} Details <span class="req-star">*</span>`;
    }

    document.getElementById("dSameVariousWrap").classList.toggle("hidden", count <= 1);
    document.getElementById("btnDModeSame").classList.toggle("selected", this.natureMode === "Same");
    document.getElementById("btnDModeVarious").classList.toggle("selected", this.natureMode === "Various");

    const topBtn = document.getElementById("btnInsertTopRow");
    if (topBtn) topBtn.classList.toggle("hidden", count <= 1);

    const isVarious = count > 1 && this.natureMode === "Various";
    const rows = [];
    for (let i = 0; i < count; i++) {
      const prev = existingItems[i] || {};
      const numVal = prev.number || "";
      const natVal = prev.nature || "";
      const dateVal = prev.date || "";
      const descVal = prev.description || "";
      const itemLabel = isVarious && natVal ? natVal : nature;

      const scanCnt = this.getActiveItemScans(prev).length;
      const scanTag = scanCnt ? `<span class="dc-mini-badge ${this.isItemScanLocked(prev) ? "is-pending" : ""}" style="margin-left:0;">Scan ${scanCnt}p</span>` : "";

      rows.push(`
        <div class="file-item-card" data-item-idx="${i}" data-doc-meta="${this.encodeDocMeta(prev)}">
          ${count > 1 ? `
          <div class="file-item-hdr">
            <div class="row-gap">
              <span class="badge primary" style="min-width:24px; text-align:center;">${i + 1}</span>
              ${scanTag}
              <button type="button" class="btn-mini accent row-fill-btn" data-open-row-fill="${i}">⚡ Fill ▾</button>
            </div>
            <div class="row-gap">
              <button type="button" class="btn-mini" data-insert-after-idx="${i}" style="padding:2px 8px; font-size:0.72rem;">+ Below</button>
              <button type="button" class="btn-mini" data-rm-item-idx="${i}" title="Remove Item #${i + 1}" style="padding:2px 8px; color:var(--danger);">×</button>
            </div>
          </div>` : ""}
          <div class="file-item-top sched-file-row ${isVarious ? "is-various" : ""}">
            ${count === 1 ? `<span class="badge primary" style="min-width:24px; text-align:center;">1</span>${scanTag}` : ""}
            ${isVarious
              ? `<input type="text" class="d-item-nature" list="dNatureList" value="${natVal}" placeholder="Type" />`
              : ""}
            <input type="text" class="d-item-number" value="${numVal}" placeholder="${itemLabel} No." />
            <input type="date" class="d-item-date" value="${dateVal}" title="Document Date (Optional)" />
            <input type="text" class="d-item-desc" value="${descVal}" placeholder="Description (Optional)" />
          </div>
          ${count === 1 ? `
          <div style="display:flex; justify-content:flex-end; margin-top:5px;">
            <button type="button" class="btn-mini" data-insert-after-idx="0" style="padding:2px 8px; font-size:0.72rem;">+ Insert Below</button>
          </div>` : ""}
          <div class="d-row-seg-bar hidden"></div>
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
    if (window.DocCapture && typeof window.DocCapture.refresh === "function") window.DocCapture.refresh();
  },

  getActiveRowIndex(totalRows) {
    const activeEl = document.activeElement;
    if (activeEl) {
      const card = activeEl.closest && activeEl.closest("#dDynamicItemsWrap .file-item-card");
      if (card && card.dataset.itemIdx !== undefined) {
        const idx = parseInt(card.dataset.itemIdx, 10);
        if (!isNaN(idx) && idx >= 0 && idx < totalRows) {
          this.activeItemIdx = idx;
          return idx;
        }
      }
    }
    return Math.max(0, Math.min(totalRows - 1, this.activeItemIdx || 0));
  },

  parseSerialSegments(str) {
    const raw = String(str || "").trim();
    if (!raw) return null;
    const segments = [];
    const rx = /\d+/g;
    let m;
    while ((m = rx.exec(raw)) !== null) {
      segments.push({
        text: m[0],
        start: m.index,
        end: m.index + m[0].length,
        num: parseInt(m[0], 10)
      });
    }
    if (!segments.length) return null;

    let bestIdx = segments.length - 1;
    if (segments.length > 1) {
      const fyMatch = raw.match(/^(.*?)(\d+)(\/(?:20\d{2}|\d{2}-\d{2})[^\d]*)$/);
      if (fyMatch) {
        const targetStart = fyMatch[1].length;
        const found = segments.findIndex(s => s.start === targetStart && s.text === fyMatch[2]);
        if (found !== -1) bestIdx = found;
      } else {
        const last = segments[segments.length - 1];
        const prevChar = last.start > 0 ? raw[last.start - 1] : "";
        if (/^20\d{2}$/.test(last.text) && (prevChar === "/" || prevChar === "-")) {
          bestIdx = segments.length - 2;
        }
      }
    }
    return { raw, segments, bestIdx };
  },

  buildIncrementedString(raw, segments, activeSegIdxs, stepOffset) {
    if (!activeSegIdxs || !activeSegIdxs.size) return raw;
    let out = raw;
    for (let k = segments.length - 1; k >= 0; k--) {
      if (!activeSegIdxs.has(k)) continue;
      const seg = segments[k];
      const nextNum = String(seg.num + stepOffset).padStart(seg.text.length, "0");
      out = out.slice(0, seg.start) + nextNum + out.slice(seg.end);
    }
    return out;
  },

  matchesSerialPrefix(val, prefix) {
    const cleanVal = String(val || "").trim();
    if (!cleanVal) return true;
    const normPref = String(prefix || "").toLowerCase();
    if (!normPref.trim()) return /^\d/.test(cleanVal);
    return cleanVal.toLowerCase().startsWith(normPref.trimStart());
  },

  renderSerialSegmentSwitcher() {
    const bar = document.getElementById("dSerialSegmentBar");
    if (!bar) return;
    const st = this.serialFillState;
    if (!st || !st.segments || !st.segments.length) {
      bar.classList.add("hidden");
      bar.innerHTML = "";
      return;
    }
    const noneActive = st.activeSegIdxs.size === 0;
    bar.innerHTML = `<span class="small muted" style="font-weight:700;">Incrementing:</span>` +
      `<button type="button" class="btn-mini ${noneActive ? "active-filter" : ""}" data-serial-seg="NONE" style="padding:2px 8px;">None</button>` +
      st.segments.map((seg, i) => {
        const isOn = st.activeSegIdxs.has(i);
        return `<button type="button" class="btn-mini ${isOn ? "active-filter" : ""}" data-serial-seg="${i}" style="padding:2px 8px;">${seg.text}${isOn ? " ✓" : ""}</button>`;
      }).join("");
    bar.classList.remove("hidden");
  },

  fillSerialNumbersFromFirst(overwrite = false, forcedSegIdxs = null) {
    const numInputs = [...document.querySelectorAll("#dDynamicItemsWrap .d-item-number")];
    if (numInputs.length < 2) return;

    const startIdx = (overwrite && this.lastFillContext && this.lastFillContext.type === "SERIAL")
      ? this.lastFillContext.startIdx
      : this.getActiveRowIndex(numInputs.length);

    if (startIdx >= numInputs.length - 1) {
      showToast("Cursor is on the last row — nothing below to fill.");
      return;
    }

    const parsed = this.parseSerialSegments(numInputs[startIdx].value.trim());
    if (!parsed) {
      showToast(`No number found in Row #${startIdx + 1} (e.g. CB 57/26-27).`);
      numInputs[startIdx].focus();
      return;
    }

    const activeSegIdxs = (forcedSegIdxs instanceof Set)
      ? new Set([...forcedSegIdxs].filter(i => parsed.segments[i]))
      : new Set([parsed.bestIdx]);

    const firstActiveIdx = activeSegIdxs.size ? Math.min(...activeSegIdxs) : parsed.bestIdx;
    const prefix = parsed.raw.slice(0, parsed.segments[firstActiveIdx].start);

    let filled = 0;
    let stoppedAtNonEmpty = false;
    let endIdx = startIdx;

    for (let i = startIdx + 1; i < numInputs.length; i++) {
      const existing = numInputs[i].value.trim();
      if (!overwrite) {
        if (existing) {
          stoppedAtNonEmpty = true;
          break;
        }
      } else if (existing && !this.matchesSerialPrefix(existing, prefix)) {
        break;
      }
      numInputs[i].value = this.buildIncrementedString(parsed.raw, parsed.segments, activeSegIdxs, i - startIdx);
      filled++;
      endIdx = i;
    }

    this.serialFillState = {
      startIdx,
      raw: parsed.raw,
      segments: parsed.segments,
      activeSegIdxs,
      endIdx
    };
    this.lastFillContext = { type: "SERIAL", startIdx };

    const ovBtn = document.getElementById("btnOverwriteBelow");
    if (ovBtn) ovBtn.classList.toggle("hidden", !stoppedAtNonEmpty);
    this.renderSerialSegmentSwitcher();

    if (filled > 0) {
      showToast(`Filled ${filled} row(s) from #${startIdx + 1}${stoppedAtNonEmpty ? " (stopped at next entry)" : ""} ✓`);
    } else if (stoppedAtNonEmpty) {
      showToast(`Stopped at Row #${startIdx + 2} — tap "↻ Overwrite Below" to re-sequence.`);
    } else {
      showToast("No matching rows below to update.");
    }
  },

  toggleSerialSegment(segKey) {
    const st = this.serialFillState;
    if (!st) return;

    if (segKey === "NONE") {
      st.activeSegIdxs.clear();
    } else {
      const idx = parseInt(segKey, 10);
      if (isNaN(idx) || !st.segments[idx]) return;
      if (st.activeSegIdxs.has(idx)) st.activeSegIdxs.delete(idx);
      else st.activeSegIdxs.add(idx);
    }

    const numInputs = [...document.querySelectorAll("#dDynamicItemsWrap .d-item-number")];
    for (let i = st.startIdx + 1; i <= st.endIdx && i < numInputs.length; i++) {
      numInputs[i].value = this.buildIncrementedString(st.raw, st.segments, st.activeSegIdxs, i - st.startIdx);
    }
    this.renderSerialSegmentSwitcher();

    if (st.endIdx > st.startIdx) {
      if (!st.activeSegIdxs.size) showToast("Copied exact text without serializing ✓");
      else {
        const labels = [...st.activeSegIdxs].sort((a, b) => a - b).map(i => st.segments[i].text).join(" + ");
        showToast(`Incrementing [${labels}] ✓`);
      }
    }
  },

  copyFirstNumberToAll(overwrite = false) {
    const numInputs = [...document.querySelectorAll("#dDynamicItemsWrap .d-item-number")];
    if (numInputs.length < 2) return;

    const startIdx = (overwrite && this.lastFillContext && this.lastFillContext.type === "COPY_NUM")
      ? this.lastFillContext.startIdx
      : this.getActiveRowIndex(numInputs.length);

    if (startIdx >= numInputs.length - 1) {
      showToast("Cursor is on the last row — nothing below to copy.");
      return;
    }

    const baseVal = numInputs[startIdx].value.trim();
    if (!baseVal) {
      showToast(`Enter a file/doc number in Row #${startIdx + 1} first.`);
      numInputs[startIdx].focus();
      return;
    }

    const parsedNum = this.parseSerialSegments(baseVal);
    const basePrefix = parsedNum ? parsedNum.raw.slice(0, parsedNum.segments[parsedNum.bestIdx].start) : null;

    let filled = 0;
    let stoppedAtNonEmpty = false;

    for (let i = startIdx + 1; i < numInputs.length; i++) {
      const existing = numInputs[i].value.trim();
      if (!overwrite) {
        if (existing) {
          stoppedAtNonEmpty = true;
          break;
        }
      } else if (basePrefix !== null && existing && !this.matchesSerialPrefix(existing, basePrefix)) {
        break;
      }
      numInputs[i].value = baseVal;
      filled++;
    }

    this.serialFillState = null;
    this.renderSerialSegmentSwitcher();
    this.lastFillContext = { type: "COPY_NUM", startIdx };
    const ovBtn = document.getElementById("btnOverwriteBelow");
    if (ovBtn) ovBtn.classList.toggle("hidden", !stoppedAtNonEmpty);

    if (filled > 0) showToast(`Copied exact number to ${filled} row(s)${stoppedAtNonEmpty ? " (stopped at next entry)" : ""} ✓`);
    else if (stoppedAtNonEmpty) showToast(`Row #${startIdx + 2} already has text — tap "↻ Overwrite Below" to replace.`);
  },

  copyFirstDateToAll(overwrite = false) {
    const dateInputs = [...document.querySelectorAll("#dDynamicItemsWrap .d-item-date")];
    const numInputs = [...document.querySelectorAll("#dDynamicItemsWrap .d-item-number")];
    if (dateInputs.length < 2) return;

    const startIdx = (overwrite && this.lastFillContext && this.lastFillContext.type === "DATE")
      ? this.lastFillContext.startIdx
      : this.getActiveRowIndex(dateInputs.length);

    if (startIdx >= dateInputs.length - 1) {
      showToast("Cursor is on the last row — nothing below to fill.");
      return;
    }

    const baseDate = dateInputs[startIdx].value;
    if (!baseDate) {
      showToast(`Select a date in Row #${startIdx + 1} first.`);
      dateInputs[startIdx].focus();
      return;
    }

    const parsedNum = this.parseSerialSegments(numInputs[startIdx]?.value || "");
    const basePrefix = parsedNum ? parsedNum.raw.slice(0, parsedNum.segments[parsedNum.bestIdx].start) : null;

    let filled = 0;
    let stoppedAtNonEmpty = false;

    for (let i = startIdx + 1; i < dateInputs.length; i++) {
      if (!overwrite) {
        if (dateInputs[i].value) {
          stoppedAtNonEmpty = true;
          break;
        }
      } else if (basePrefix !== null && numInputs[i]?.value.trim() && !this.matchesSerialPrefix(numInputs[i].value, basePrefix)) {
        break;
      }
      dateInputs[i].value = baseDate;
      filled++;
    }

    this.serialFillState = null;
    this.renderSerialSegmentSwitcher();
    this.lastFillContext = { type: "DATE", startIdx };
    const ovBtn = document.getElementById("btnOverwriteBelow");
    if (ovBtn) ovBtn.classList.toggle("hidden", !stoppedAtNonEmpty);

    if (filled > 0) showToast(`Copied date to ${filled} row(s)${stoppedAtNonEmpty ? " (stopped at next date)" : ""} ✓`);
    else if (stoppedAtNonEmpty) showToast(`Row #${startIdx + 2} already has a date — tap "↻ Overwrite Below" to replace.`);
  },

  copyFirstDescToAll(overwrite = false) {
    const descInputs = [...document.querySelectorAll("#dDynamicItemsWrap .d-item-desc")];
    const numInputs = [...document.querySelectorAll("#dDynamicItemsWrap .d-item-number")];
    if (descInputs.length < 2) return;

    const startIdx = (overwrite && this.lastFillContext && this.lastFillContext.type === "DESC")
      ? this.lastFillContext.startIdx
      : this.getActiveRowIndex(descInputs.length);

    if (startIdx >= descInputs.length - 1) {
      showToast("Cursor is on the last row — nothing below to fill.");
      return;
    }

    const baseDesc = descInputs[startIdx].value.trim();
    if (!baseDesc) {
      showToast(`Enter a description in Row #${startIdx + 1} first.`);
      descInputs[startIdx].focus();
      return;
    }

    const parsedNum = this.parseSerialSegments(numInputs[startIdx]?.value || "");
    const basePrefix = parsedNum ? parsedNum.raw.slice(0, parsedNum.segments[parsedNum.bestIdx].start) : null;

    let filled = 0;
    let stoppedAtNonEmpty = false;

    for (let i = startIdx + 1; i < descInputs.length; i++) {
      if (!overwrite) {
        if (descInputs[i].value.trim()) {
          stoppedAtNonEmpty = true;
          break;
        }
      } else if (basePrefix !== null && numInputs[i]?.value.trim() && !this.matchesSerialPrefix(numInputs[i].value, basePrefix)) {
        break;
      }
      descInputs[i].value = baseDesc;
      filled++;
    }

    this.serialFillState = null;
    this.renderSerialSegmentSwitcher();
    this.lastFillContext = { type: "DESC", startIdx };
    const ovBtn = document.getElementById("btnOverwriteBelow");
    if (ovBtn) ovBtn.classList.toggle("hidden", !stoppedAtNonEmpty);

    if (filled > 0) showToast(`Copied description to ${filled} row(s)${stoppedAtNonEmpty ? " (stopped at next desc)" : ""} ✓`);
    else if (stoppedAtNonEmpty) showToast(`Row #${startIdx + 2} already has a description — tap "↻ Overwrite Below" to replace.`);
  },

  runOverwriteBelow() {
    if (!this.lastFillContext) return;
    if (this.lastFillContext.type === "SERIAL") {
      const segSet = this.serialFillState ? this.serialFillState.activeSegIdxs : null;
      this.fillSerialNumbersFromFirst(true, segSet);
    } else if (this.lastFillContext.type === "COPY_NUM") {
      this.copyFirstNumberToAll(true);
    } else if (this.lastFillContext.type === "DATE") {
      this.copyFirstDateToAll(true);
    } else if (this.lastFillContext.type === "DESC") {
      this.copyFirstDescToAll(true);
    }
  },

  insertDynamicItemAt(insertIdx) {
    const items = this.collectDynamicItems();
    if (items.length >= 30) {
      showToast("Maximum 30 items reached.");
      return;
    }
    const idx = Math.max(0, Math.min(items.length, insertIdx));
    items.splice(idx, 0, { nature: "", number: "", date: "", description: "" });
    document.getElementById("dItemCount").value = items.length;
    this.activeItemIdx = idx;
    this.renderDynamicItems(items);
    const newInp = document.querySelector(`#dDynamicItemsWrap .file-item-card[data-item-idx="${idx}"] .d-item-number`);
    if (newInp) newInp.focus();
    showToast(`Inserted blank row at #${idx + 1}`);
  },

  removeDynamicItemAt(idx) {
    const items = this.collectDynamicItems();
    if (items.length <= 1) return;
    items.splice(idx, 1);
    document.getElementById("dItemCount").value = items.length;
    this.activeItemIdx = Math.max(0, Math.min(idx, items.length - 1));
    this.renderDynamicItems(items);
    showToast(`Removed Item #${idx + 1}`);
  },

  renderDynamicItems(existingItems = []) {
    this.clearQuickFillHelpers();
    const nature = document.getElementById("dNature").value.trim() || "File";
    const count = Math.max(1, Math.min(30, parseInt(document.getElementById("dItemCount").value || "1", 10)));
    const isEnq = (this.currentTask && this.currentTask.Direction === "Enquiry");
    const isRt = (this.currentTask && this.currentTask.Direction === "Round-Trip");
    const isSched = (this.currentTask && this.currentTask.Direction === "Inward" && this.getToggle("dCollectionResultToggle") === "Schedule");

    if (isEnq) {
      document.getElementById("lblDItemCount").innerHTML = `Count <span class="req-star">*</span>`;
      document.getElementById("lblDItemNumbers").innerHTML = `${count > 1 ? `Reference ${nature}s` : `Reference ${nature}`} <span class="req-star">*</span>`;
    } else {
      document.getElementById("lblDItemCount").innerHTML = `Count <span class="req-star">*</span>`;
      document.getElementById("lblDItemNumbers").innerHTML = isSched
        ? `Expected ${nature}s (Optional before pickup)`
        : `${count > 1 ? `${nature} Details` : `${nature} Details`} <span class="req-star">*</span>`;
    }

    document.getElementById("dSameVariousWrap").classList.toggle("hidden", count <= 1);
    document.getElementById("btnDModeSame").classList.toggle("selected", this.natureMode === "Same");
    document.getElementById("btnDModeVarious").classList.toggle("selected", this.natureMode === "Various");

    const qfBar = document.getElementById("dQuickFillToolbar");
    if (qfBar) qfBar.classList.toggle("hidden", count <= 1);

    const isVarious = count > 1 && this.natureMode === "Various";
    const rows = [];
    for (let i = 0; i < count; i++) {
      const prev = existingItems[i] || {};
      const numVal = prev.number || "";
      const natVal = prev.nature || "";
      const dateVal = prev.date || "";
      const descVal = prev.description || "";
      const itemLabel = isVarious && natVal ? natVal : nature;

      const scanCnt = this.getActiveItemScans(prev).length;
      const scanTag = scanCnt ? `<span class="dc-mini-badge ${this.isItemScanLocked(prev) ? "is-pending" : ""}" style="margin-left:0;">Scan ${scanCnt}p</span>` : "";

      rows.push(`
        <div class="file-item-card" data-item-idx="${i}" data-doc-meta="${this.encodeDocMeta(prev)}">
          <div class="file-item-top sched-file-row ${isVarious ? "is-various" : ""}">
            <span class="badge primary" style="min-width:24px; text-align:center;">${i + 1}</span>
            ${scanTag}
            ${isVarious
              ? `<input type="text" class="d-item-nature" list="dNatureList" value="${natVal}" placeholder="Type" />`
              : ""}
            <input type="text" class="d-item-number" value="${numVal}" placeholder="${itemLabel} No." />
            <input type="date" class="d-item-date" value="${dateVal}" title="Document Date (Optional)" />
            <input type="text" class="d-item-desc" value="${descVal}" placeholder="Description (Optional)" />
            ${count > 1
              ? `<button type="button" class="btn-mini" data-rm-item-idx="${i}" title="Remove Item #${i + 1}" style="padding:3px 8px; color:var(--danger); flex-shrink:0;">×</button>`
              : ""}
          </div>
          <div style="display:flex; justify-content:flex-end; margin-top:5px;">
            <button type="button" class="btn-mini" data-insert-after-idx="${i}" style="padding:2px 8px; font-size:0.72rem;">+ Insert Below</button>
          </div>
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
    if (window.DocCapture && typeof window.DocCapture.refresh === "function") window.DocCapture.refresh();
  },

  collectDynamicItems() {
    const defaultNature = document.getElementById("dNature").value.trim() || "File";
    return [...document.querySelectorAll("#dDynamicItemsWrap .file-item-card")].map(card => {
      const natInp = card.querySelector(".d-item-nature");
      const meta = this.decodeDocMeta(card);
      return {
        nature: (natInp && natInp.value.trim()) ? natInp.value.trim() : defaultNature,
        number: card.querySelector(".d-item-number").value.trim(),
        date: card.querySelector(".d-item-date").value.trim(),
        description: card.querySelector(".d-item-desc").value.trim(),
        docFileId: meta.docFileId,
        scans: meta.scans,
        retained: meta.retained,
        scanDeleted: meta.scanDeleted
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
        <div class="dynamic-item-row sched-att-row">
          <span class="badge primary" style="min-width:22px; text-align:center;">${i + 1}</span>
          <input type="text" class="d-att-nature" list="dNatureList" value="${prev.nature || ""}" placeholder="Nature" />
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
  // SUMMARIES & LEARNED OPTIONS
  // =========================================================
  updateStageSummaries() {
    const t = this.currentTask;
    const dir = t.Direction || "Outward";

    if (dir === "Enquiry") {
      const s1Done = Boolean(t.Office_Name && t.Enquiry_Text);
      document.getElementById("dSummary1").textContent = s1Done ? `To ${t.Office_Name} (Enquirer: ${t.Enquirer_Name || "Staff"})` : "Not saved";
      const s2Done = Boolean(t.Reply_Text);
      document.getElementById("dSummary2").textContent = s2Done ? `Reply${t.Respondent_Name ? " by " + t.Respondent_Name : ""} (${DateTimeHelper.formatShort(t.Reply_DateTime)})` : "Pending";
      const s3Done = t.Report_Status === "Reported" || String(t.Report_Status || "").startsWith("Converted to Collection");
      document.getElementById("dSummary3").textContent = t.Report_Status ? `${t.Report_Status}${t.Report_Method ? " via " + t.Report_Method : ""}` : "Pending";
      document.getElementById("dCard1").classList.toggle("completed", s1Done);
      document.getElementById("dCard2").classList.toggle("completed", s2Done);
      document.getElementById("dCard3").classList.toggle("completed", s3Done);
      return;
    }

    if (dir === "Round-Trip") {
      const s1Done = Boolean(t.File_Given_By && t.Created_DateTime);
      document.getElementById("dSummary1").textContent = s1Done ? `${t.Items_Summary || t.Nature} (Given by ${t.File_Given_By})` : "Not saved";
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
      : "Not saved";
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
      ? AppStore.addresses.filter(a => typeof AddressModule !== "undefined" && ["Offices", "Regional Office", "Treasury", "Exam Camp"].includes(AddressModule.getCategory(a))).map(a => a.School)
      : [];
    const offices = AppStore.rankByFrequency([...AppStore.deliveries.map(t => t.Office_Name), ...dirOffices], CONFIG.DEFAULT_OFFICES);
    const desigs = AppStore.rankByFrequency(AppStore.deliveries.map(t => t.Designation), CONFIG.DEFAULT_DESIGNATIONS);
    const sections = AppStore.rankByFrequency(AppStore.deliveries.map(t => t.Section), CONFIG.DEFAULT_SECTIONS);
    const natures = AppStore.rankByFrequency(AppStore.deliveries.map(t => t.Nature).filter(n => n !== "Nil Visit"), CONFIG.DEFAULT_NATURES);

    document.getElementById("dOfficeList").innerHTML = offices.map(v => `<option value="${v}">`).join("");
    document.getElementById("dDesigList").innerHTML = desigs.map(v => `<option value="${v}">`).join("");
    document.getElementById("dSectionList").innerHTML = sections.map(v => `<option value="${v}">`).join("");
    document.getElementById("dNatureList").innerHTML = natures.map(v => `<option value="${v}">`).join("");

    const notDelivReasons = AppStore.rankByFrequency(AppStore.deliveries.map(t => t.Not_Delivered_Reason), [...CONFIG.DEFAULT_NOT_DELIVERED_REASONS, "Signature missing", "Wrong enclosure", "Treasury objection"]).slice(0, 8);
    const ourStaff = AppStore.rankByFrequency([
      ...AppStore.deliveries.map(t => t.Enquirer_Name),
      ...AppStore.deliveries.map(t => t.File_Given_By),
      ...AppStore.deliveries.map(t => t.Receiver_Name),
      ...AppStore.deliveries.filter(t => (t.Direction === "Inward" && !this.isNilCollection(t)) || t.Direction === "Round-Trip").map(t => t.Stage2_Receiver_Name)
    ]).slice(0, 10);
    const respondents = AppStore.rankByFrequency(AppStore.deliveries.map(t => t.Respondent_Name)).slice(0, 10);
    const isInward = (this.currentTask && (this.currentTask.Direction || "Outward") === "Inward");
    const s2Pool = isInward ? ourStaff : AppStore.rankByFrequency(AppStore.deliveries.filter(t => (t.Direction || "Outward") === "Outward").map(t => t.Stage2_Receiver_Name)).slice(0, 10);
    const recNoReasons = AppStore.rankByFrequency(AppStore.deliveries.map(t => t.Receipt_No_Reason), CONFIG.DEFAULT_RECEIPT_NO_REASONS).slice(0, 8);

    // Group B: Text Box + Floating List (long lists)
    HybridDropdown.bindCombo("dOfficeName", offices, { chipContainerId: "dOfficeChips" });
    HybridDropdown.bindCombo("dEnquiryOfficeName", offices, { chipContainerId: "dEnquiryOfficeChips" });
    HybridDropdown.bindCombo("dDesignation", desigs, { chipContainerId: "dDesigChips" });

    // Group A: Native <select> + "+ Type manually..." (short repeating lists)
    HybridDropdown.bindSelect("dNature", natures, {
      placeholder: "Select Document Type",
      chipContainerId: "dNatureChips",
      onChange: () => this.renderDynamicItems(this.collectDynamicItems())
    });
    HybridDropdown.bindSelect("dSection", sections, { placeholder: "Select Section", chipContainerId: "dSectionChips" });
    HybridDropdown.bindSelect("dEnquirerName", ourStaff, { placeholder: "Select Enquirer", chipContainerId: "dEnquirerChips" });
    HybridDropdown.bindSelect("dFileGivenBy", ourStaff, { placeholder: "Select Staff", chipContainerId: "dFileGivenByChips" });
    HybridDropdown.bindSelect("dPickupReceiverName", ourStaff, { placeholder: "Select Staff (optional)", chipContainerId: "dPickupReceiverChips" });
    HybridDropdown.bindSelect("dRtDocReceiverName", ourStaff, { placeholder: "Select Staff", chipContainerId: "dRtDocReceiverChips" });
    HybridDropdown.bindSelect("dRtReceiptReceiverName", ourStaff, { placeholder: "Select Staff", chipContainerId: "dRtReceiptReceiverChips" });
    HybridDropdown.bindSelect("dReturnSectionReceiver", [...ourStaff, ...sections.slice(0, 4)], { placeholder: "Select Staff / Section", chipContainerId: "dReturnSectionChips" });
    HybridDropdown.bindSelect("dRespondentName", respondents, { placeholder: "Select Respondent", chipContainerId: "dRespondentChips" });
    HybridDropdown.bindSelect("dStage2ReceiverName", s2Pool, { placeholder: "Select Receiver", chipContainerId: "dStage2ReceiverChips" });
    HybridDropdown.bindSelect("dNotDelivReason", notDelivReasons, { placeholder: "Select Reason", chipContainerId: "dNotDelivChips" });
    HybridDropdown.bindSelect("dPickupNotColReason", notDelivReasons, { placeholder: "Select Reason", chipContainerId: "dPickupNotColChips" });
    HybridDropdown.bindSelect("dReceiptNoReason", recNoReasons, { placeholder: "Select Reason", chipContainerId: "dReceiptNoChips" });
    HybridDropdown.bindSelect("dRtReceiptNoReason", recNoReasons, { placeholder: "Select Reason", chipContainerId: "dRtReceiptNoChips" });
    HybridDropdown.bindSelect("dReceiverName", ourStaff, { placeholder: "Select Staff", chipContainerId: "dReceiverChips" });
    HybridDropdown.bindSelect("dReportMethodInput", ["Direct", "Phone Call", "SMS", "WhatsApp", "Voice Message"], { placeholder: "Select Method", chipContainerId: "dReportMethodGroup" });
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

    document.querySelectorAll("[data-stage-dt-edit]").forEach(btn => {
      btn.addEventListener("click", (e) => {
        e.stopPropagation();
        const stageNum = parseInt(btn.dataset.stageDtEdit, 10);
        const body = document.getElementById(`dBody${stageNum}`);
        if (body && body.classList.contains("collapsed")) {
          this.openStage(stageNum);
        }
        const info = this.getActiveStageDTInfo(stageNum);
        if (!info) return;
        const wrap = document.getElementById(info.wrapId);
        if (wrap) wrap.classList.toggle("hidden");
        this.updateAutoLabels();
      });
    });

    document.querySelectorAll("#dEnquiryReportStatusGroup button").forEach(btn => {
      btn.addEventListener("click", () => {
        setTimeout(() => this.syncEnquiryCommentStar(), 0);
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
        if (list[idx] && this.isItemScanLocked(list[idx])) {
          showToast("Enter File No. & Description (or delete scan in Review) before removing this row.");
          return;
        }
        if (list.length > 1) { list.splice(idx, 1); this.renderPickupItems(list); }
      }
      if (e.target.dataset.insertPitemAfter !== undefined) {
        const idx = parseInt(e.target.dataset.insertPitemAfter, 10);
        const list = this.collectPickupItems();
        if (list.length >= 30) { showToast("Maximum 30 items reached."); return; }
        list.splice(idx + 1, 0, { nature: (this.currentTask && this.currentTask.Nature) || "File", number: "", date: "", description: "" });
        this.renderPickupItems(list);
        const newInp = document.querySelector(`#dPickupItemsWrap .pickup-item-card[data-pitem-idx="${idx + 1}"] .p-item-number`);
        if (newInp) newInp.focus();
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

    document.querySelectorAll("#dEnquiryHasRefGroup button").forEach(btn => {
      btn.addEventListener("click", () => {
        this.setToggle("dEnquiryHasRefGroup", btn.dataset.val);
        this.applyDirectionUI("Enquiry");
        if (btn.dataset.val === "Yes") {
          this.renderDynamicItems(this.collectDynamicItems());
        } else if (window.DocCapture && typeof window.DocCapture.refresh === "function") {
          window.DocCapture.refresh();
        }
      });
    });

    document.querySelectorAll("#dEnquiryLeadColGroup button").forEach(btn => {
      btn.addEventListener("click", () => {
        this.setToggle("dEnquiryLeadColGroup", btn.dataset.val);
        const isYes = btn.dataset.val === "Yes";
        document.getElementById("dEnquiryCollectedPromptBox").classList.toggle("hidden", !isYes);
        this.applyDirectionUI("Enquiry");
      });
    });

    document.querySelectorAll("#dEnquiryCollectedStatusGroup button").forEach(btn => {
      btn.addEventListener("click", () => {
        this.setToggle("dEnquiryCollectedStatusGroup", btn.dataset.val);
      });
    });

    const chkLinkedCol = document.getElementById("chkAlsoHandoverLinkedCol");
    if (chkLinkedCol) {
      chkLinkedCol.addEventListener("change", () => {
        const wrap = document.getElementById("dLinkedColReceiverWrap");
        if (wrap) wrap.classList.toggle("hidden", !chkLinkedCol.checked);
      });
    }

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
      const currentItems = this.collectDynamicItems();
      const next = Math.max(1, parseInt(inp.value || "1", 10) - 1);
      if (next < currentItems.length && this.isItemScanLocked(currentItems[currentItems.length - 1])) {
        showToast("Last row has a locked scan. Enter File No. & Description first.");
        return;
      }
      inp.value = next;
      this.renderDynamicItems(currentItems);
    });
    document.getElementById("dItemCount").addEventListener("input", () => {
      const inp = document.getElementById("dItemCount");
      const currentItems = this.collectDynamicItems();
      const target = Math.max(1, Math.min(30, parseInt(inp.value || "1", 10)));
      if (target < currentItems.length && currentItems.slice(target).some(it => this.isItemScanLocked(it))) {
        inp.value = String(currentItems.length);
        showToast("Cannot shrink count past rows holding locked scans.");
        return;
      }
      this.renderDynamicItems(currentItems);
    });
    document.getElementById("btnDModeSame").addEventListener("click", () => { this.natureMode = "Same"; this.renderDynamicItems(this.collectDynamicItems()); });
    document.getElementById("btnDModeVarious").addEventListener("click", () => { this.natureMode = "Various"; this.renderDynamicItems(this.collectDynamicItems()); });

    document.getElementById("dDynamicItemsWrap").addEventListener("focusin", (e) => {
      const card = e.target.closest(".file-item-card");
      if (card && card.dataset.itemIdx !== undefined) {
        this.activeItemIdx = parseInt(card.dataset.itemIdx, 10) || 0;
      }
    });

    document.getElementById("dDynamicItemsWrap").addEventListener("click", (e) => {
      if (e.target.dataset.insertAfterIdx !== undefined) {
        this.insertDynamicItemAt(parseInt(e.target.dataset.insertAfterIdx, 10) + 1);
      }
      if (e.target.dataset.rmItemIdx !== undefined) {
        const idx = parseInt(e.target.dataset.rmItemIdx, 10);
        const card = e.target.closest(".file-item-card");
        if (!card) return;
        const rowItems = this.collectDynamicItems();
        if (rowItems[idx] && this.isItemScanLocked(rowItems[idx])) {
          showToast("Enter File No. & Description (or delete scan in Review) before removing this row.");
          return;
        }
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

    document.querySelectorAll("#dUrgencyGroup button").forEach(btn => btn.addEventListener("click", () => this.setToggle("dUrgencyGroup", btn.dataset.val)));

    document.querySelectorAll("#dStatusGroup button").forEach(btn => {
      btn.addEventListener("click", () => {
        const val = btn.dataset.val;
        this.setToggle("dStatusGroup", val);
        document.getElementById("dNotDeliveredBox").classList.toggle("hidden", val !== "Not Delivered" && val !== "Returned");
        document.getElementById("lblDNotDelivReason").innerHTML = val === "Returned"
          ? `Rejection/Return Reason <span class="req-star">*</span>`
          : `Not Delivered Reason <span class="req-star">*</span>`;
        const recGrp = document.getElementById("dStage2ReceiverGroup");
        if (recGrp) recGrp.classList.toggle("hidden", val === "Not Delivered");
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

    document.addEventListener("pointerdown", (e) => {
      const rowFillAction = e.target.closest("[data-row-fill]");
      if (rowFillAction) {
        e.preventDefault();
        if (this.openFillRowIdx !== null) {
          this.runRowFillAction(rowFillAction.dataset.rowFill, this.openFillRowIdx, false);
        }
        return;
      }
      const openFillBtn = e.target.closest("[data-open-row-fill]");
      if (openFillBtn) {
        e.preventDefault();
        this.openRowFillMenu(parseInt(openFillBtn.dataset.openRowFill, 10), openFillBtn);
        return;
      }
      const menu = document.getElementById("dRowFillMenu");
      if (menu && !menu.classList.contains("hidden") && !menu.contains(e.target)) {
        this.closeRowFillMenu();
      }
    });

    document.addEventListener("scroll", (e) => {
      const menu = document.getElementById("dRowFillMenu");
      if (menu && !menu.classList.contains("hidden") && !menu.contains(e.target)) {
        this.closeRowFillMenu();
      }
    }, true);

    document.getElementById("view-delivery").addEventListener("pointerdown", (e) => {
      const itemBtn = e.target.closest("[data-item-action]");
      if (itemBtn) {
        e.preventDefault();
        const act = itemBtn.dataset.itemAction;
        if (act === "INSERT_TOP") this.insertDynamicItemAt(0);
        if (act === "OVERWRITE_BELOW") this.runOverwriteBelow();
        return;
      }
      const segBtn = e.target.closest("[data-serial-seg]");
      if (segBtn) {
        e.preventDefault();
        this.toggleSerialSegment(segBtn.dataset.serialSeg);
      }
    });

    document.getElementById("view-delivery").addEventListener("click", (e) => {
      if (e.target.dataset.toggleEdit) { document.getElementById(e.target.dataset.toggleEdit).classList.toggle("hidden"); this.updateAutoLabels(); }
      if (e.target.dataset.stepDt || e.target.dataset.nowDt) { setTimeout(() => this.updateAutoLabels(), 0); }
      if (e.target.dataset.loadDtask) this.loadTask(e.target.dataset.loadDtask, parseInt(e.target.dataset.dopenStage || "1", 10));
      if (e.target.dataset.cancelDtask) this.openCancelTaskModal(e.target.dataset.cancelDtask);
      if (e.target.dataset.inspectDtask) this.openReportModal(e.target.dataset.inspectDtask);
      const docScanBtn = e.target.closest("[data-open-docscans]");
      if (docScanBtn && window.DocCapture && typeof window.DocCapture.openForTask === "function") {
        window.DocCapture.openForTask(docScanBtn.dataset.openDocscans, "review");
        return;
      }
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
        (AppStore.batches || []).filter(b => {
          if (b.Given_To_Tapal === "Yes") return false;
          if (typeof PostageModule !== "undefined" && typeof PostageModule.isBatchReadyForFullReport === "function") {
            return PostageModule.isSentBatch(b) && PostageModule.isBatchReadyForFullReport(b);
          }
          return Boolean(b.SOM_Received && b.Receipt_Received);
        }).forEach(b => this.selectedUnrepPostageIds.add(String(b.Batch_ID)));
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
