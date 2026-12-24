Object.assign(DeliveryModule, {

  // =========================================================
  // UNIFIED SCHEDULED, COMPLETED & REPORTED LISTS
  // =========================================================
  urgencyWeight(u) { return u === "Very Urgent" ? 3 : u === "Urgent" ? 2 : 1; },

  renderActiveTasks() {
    this.renderTripPlannerCard();
    this.renderActiveTripCard();

    const activeTasks = this.getSchedulableTasks().filter(t => {
      const dir = t.Direction || "Outward";
      // Already-collected Inward tasks belong in Completed (Handover), not Scheduled
      if (dir === "Inward" && !this.isScheduledPickup(t) && !this.isReturnCollection(t) && !this.isReturnPickup(t) && !this.isNilCollection(t) && t.Delivery_Status !== "Delivered") {
        return false;
      }
      return true;
    });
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
          ${this.buildTaskScanBarHTML(t)}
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
    const unrepTasks = AppStore.getActiveDeliveries().filter(t => {
      if (this.isCancelledTask(t) || this.isHeldForCorrection(t) || this.isReturnedClosed(t) || this.isScheduledPickup(t)) return false;
      const dir = t.Direction || "Outward";
      if (dir === "Outward" && (t.Delivery_Status === "Delivered" || t.Delivery_Status === "Returned") && !t.Receipt_Given) return true;
      if (dir === "Inward" && !this.isReturnCollection(t) && !this.isReturnPickup(t) && !this.isNilCollection(t) && t.Delivery_Status !== "Delivered") return true;
      if (dir === "Enquiry" && t.Reply_Text && !this.isCompletedLifecycle(t)) return true;
      return false;
    });

    const isSentPostage = (b) => (typeof PostageModule !== "undefined" && typeof PostageModule.isSentBatch === "function")
      ? PostageModule.isSentBatch(b)
      : Boolean(b.SOM_Received || b.Receipt_Received || b.Delivered_DateTime);
    const isBatchablePostage = (b) => (typeof PostageModule !== "undefined" && typeof PostageModule.isBatchReadyForFullReport === "function")
      ? PostageModule.isBatchReadyForFullReport(b)
      : Boolean(b.SOM_Received && b.Receipt_Received);

    const unrepPostage = AppStore.getActiveBatches().filter(b => isSentPostage(b) && b.Given_To_Tapal !== "Yes");
    const batchablePostage = unrepPostage.filter(isBatchablePostage);
    const totalUnrep = unrepTasks.length + unrepPostage.length;
    document.getElementById("dUnrepCount").textContent = totalUnrep;
    document.getElementById("dSelectedUnrepCount").textContent = this.selectedUnrepIds.size + this.selectedUnrepPostageIds.size;

    const batchableTasks = unrepTasks.filter(t => (t.Direction || "Outward") === "Outward" && t.Delivery_Status === "Delivered");
    const totalSelectable = batchableTasks.length + batchablePostage.length;
    const masterChk = document.getElementById("chkSelectAllUnrep");
    if (masterChk) {
      masterChk.checked = totalSelectable > 0 &&
        batchableTasks.every(t => this.selectedUnrepIds.has(t.Task_ID)) &&
        batchablePostage.every(b => this.selectedUnrepPostageIds.has(String(b.Batch_ID)));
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
          ${this.buildTaskScanBarHTML(t)}
          <div class="card-line small muted"><span class="card-line-text">${row3Text}</span></div>
          <div class="row-between mt-8">
            <button type="button" class="btn-mini" data-load-dtask="${t.Task_ID}" data-dopen-stage="1">Edit</button>
            <button type="button" class="btn-mini accent" data-load-dtask="${t.Task_ID}" data-dopen-stage="${isInward ? 2 : 3}">${isReturned ? "Return Handover →" : isInward ? "Handover →" : "Reporting →"}</button>
          </div>
        </div>`;
    }).join("");

    const postageHTML = unrepPostage.map(b => {
      const canBatch = isBatchablePostage(b);
      const pChecked = canBatch && this.selectedUnrepPostageIds.has(String(b.Batch_ID));
      const pt = (typeof PostageModule !== "undefined" && typeof PostageModule.getProofTracking === "function")
        ? PostageModule.getProofTracking(b)
        : null;
      const proofLine = pt
        ? `${PostageModule.formatProofShortLabel(pt.som, "SOM")} • ${PostageModule.formatProofShortLabel(pt.rec, "Receipt")}`
        : "";
      const isPartial = b.Given_To_Tapal === "Partial";
      const hasAnyReady = pt
        ? (((pt.som.status === "Yes" || pt.som.status === "Lost") && !pt.som.handedOver) ||
           ((pt.rec.status === "Yes" || pt.rec.status === "Lost") && !pt.rec.handedOver))
        : true;
      const nextStage = hasAnyReady ? 3 : 2;
      const nextLabel = hasAnyReady ? "Reporting →" : "Update Posting →";

      return `
        <div class="history-item ${pChecked ? "checked" : ""}">
          <div class="card-line">
            <label class="card-line-text" style="display:flex; align-items:center; gap:6px; margin:0; cursor:pointer;">
              ${canBatch ? `<input type="checkbox" data-unrep-pchk="${b.Batch_ID}" ${pChecked ? "checked" : ""} style="width:16px; height:16px; flex-shrink:0;" />` : ""}
              <span class="badge ${isPartial ? "offline" : "online"}">✉️ ${isPartial ? "Postage • Partial" : "Postage"}</span>
              <strong style="margin-left:2px;">Post Office</strong> <span class="muted small">• SOM #${b.SOM_Number}</span>
            </label>
            <div class="card-line-actions"><button type="button" class="btn-mini accent" data-inspect-pbatch="${b.Batch_ID}">View</button></div>
          </div>
          <div class="card-line small"><span class="card-line-text">1. ${b.Total_Articles} Postage (Speed: ${b.Speed_Posts || 0}, R Parcel: ${b.Registered_Parcels || 0}, Ordinary: ${b.Ordinary_Posts || 0})</span></div>
          ${proofLine ? `<div class="card-line small" style="color:#0f4c81; font-weight:600;"><span class="card-line-text">${proofLine}</span></div>` : ""}
          <div class="card-line small muted"><span class="card-line-text">${DateTimeHelper.formatShort(b.Delivered_DateTime || b.Received_DateTime)} - Counter ${b.Counter_Number || "—"}</span></div>
          <div class="row-between mt-8">
            <button type="button" class="btn-mini" data-load-pbatch="${b.Batch_ID}" data-pstage="2">Update PO</button>
            <button type="button" class="btn-mini accent" data-load-pbatch="${b.Batch_ID}" data-pstage="${nextStage}">${nextLabel}</button>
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
    const completed = AppStore.getActiveDeliveries().filter(t => this.isCompletedLifecycle(t));
    const reportedPostage = AppStore.getActiveBatches().filter(b => b.Given_To_Tapal === "Yes");

    this.populateSelectFilter("dHistoryFilterOffice", [
      ...completed.map(t => t.Office_Name),
      ...(reportedPostage.length ? ["Post Office"] : [])
    ], "Office: All");
    this.populateSelectFilter("dHistoryFilterNature", [
      ...completed.map(t => t.Nature).filter(n => n !== "Nil Visit"),
      ...(reportedPostage.length ? ["Postage"] : [])
    ], "Nature: All");
    this.populateSelectFilter("dHistoryFilterDesig", completed.map(t => t.Designation), "Designation: All");
    const allPeople = [
      ...completed.flatMap(t => [t.Stage2_Receiver_Name, t.Receiver_Name, t.Enquirer_Name, t.Respondent_Name, t.File_Given_By]),
      ...reportedPostage.map(b => b.Received_By_Name || b.Received_By)
    ].filter(p => p && p !== "Nil (No Docs)");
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

    let postageList = [];
    if (fDir === "ALL" && (fStatus === "ALL" || fStatus === "GIVEN") && (fOffice === "ALL" || fOffice === "Post Office") && (fNature === "ALL" || fNature === "Postage") && fDesig === "ALL") {
      postageList = reportedPostage.filter(b => {
        const recName = b.Received_By_Name || b.Received_By || "";
        if (fReceiver !== "ALL" && recName !== fReceiver) return false;
        const rawDate = b.Given_DateTime || b.Delivered_DateTime || b.Received_DateTime || "";
        const bDateStr = rawDate instanceof Date
          ? rawDate.toISOString()
          : (typeof rawDate === "number" ? String(rawDate) : String(rawDate || ""));
        const bDate = bDateStr.slice(0, 10);
        if (dFrom && bDate < dFrom) return false;
        if (dTo && bDate > dTo) return false;
        if (q) {
          const hay = [
            "Post Office", "Postage", b.SOM_Number, recName, b.Counter_Number,
            b.Speed_Barcodes, b.Registered_Barcodes, b.PO_Comments, b.Comments
          ].filter(Boolean).join(" ").toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      });
    }

    // Group completed tasks by Chain_ID so multi-leg chains render as 1 combined card
    const chainGroups = new Map();
    list.forEach(t => {
      const cid = this.getChainId(t);
      if (!chainGroups.has(cid)) chainGroups.set(cid, []);
      chainGroups.get(cid).push(t);
    });

    const groupedDeliveries = [...chainGroups.values()].map(legs => {
      legs.sort((a, b) => (this.getLegNumber(a) - this.getLegNumber(b)) || (this.historyTimestamp(a) - this.historyTimestamp(b)));
      const latest = legs[legs.length - 1];
      const maxTs = legs.reduce((m, x) => Math.max(m, this.historyTimestamp(x)), 0);
      return {
        kind: "delivery",
        item: latest,
        chainLegs: legs,
        ts: maxTs,
        office: String(latest.Office_Name || ""),
        nature: String(latest.Nature || "")
      };
    });

    const merged = [
      ...groupedDeliveries,
      ...postageList.map(b => ({
        kind: "postage",
        item: b,
        ts: DateTimeHelper.timestampMs(b.Given_DateTime || b.Delivered_DateTime || b.Received_DateTime, b.Batch_ID),
        office: "Post Office",
        nature: "Postage"
      }))
    ];

    if (sortBy === "OLDEST") merged.sort((a, b) => a.ts - b.ts);
    else if (sortBy === "OFFICE") merged.sort((a, b) => a.office.localeCompare(b.office));
    else if (sortBy === "NATURE") merged.sort((a, b) => a.nature.localeCompare(b.nature));
    else merged.sort((a, b) => b.ts - a.ts);

    document.getElementById("dHistoryCountLabel").textContent = `${merged.length} record(s)`;
    const wrap = document.getElementById("dHistoryList");
    if (!merged.length) { wrap.innerHTML = `<div class="card muted small">No matching reported records.</div>`; return; }

    const formatReceiptLine = (t) => {
      if (t.Receipt_Given === "Yes") return `${DateTimeHelper.formatShort(t.Reported_DateTime) || "—"} - ${t.Receiver_Name || "—"}`;
      if (t.Receipt_Given === "Not Required") return `Verbal (No Receipt Req.)${t.Receiver_Name ? ` - ${t.Receiver_Name}` : ""} (${DateTimeHelper.formatShort(t.Reported_DateTime) || "—"})`;
      return `No Receipt${t.Receipt_No_Reason ? " - " + t.Receipt_No_Reason : ""}`;
    };

    wrap.innerHTML = merged.map(entry => {
      if (entry.kind === "postage") {
        const b = entry.item;
        const recName = b.Received_By_Name || b.Received_By || "Tapal";
        return `
          <div class="history-item">
            <div class="card-line">
              <div class="card-line-text">
                <span class="badge online">✉️ Postage</span>
                <strong style="margin-left:4px;">Post Office</strong> <span class="muted small">• SOM #${b.SOM_Number}</span>
              </div>
              <div class="card-line-actions"><button type="button" class="btn-mini accent" data-inspect-pbatch="${b.Batch_ID}">View</button></div>
            </div>
            <div class="card-line small"><span class="card-line-text">1. ${b.Total_Articles || 0} Postage (Speed: ${b.Speed_Posts || 0}, R Parcel: ${b.Registered_Parcels || 0}, Ordinary: ${b.Ordinary_Posts || 0})</span></div>
            <div class="card-line small muted"><span class="card-line-text">${DateTimeHelper.formatShort(b.Delivered_DateTime || b.Received_DateTime) || "—"} - Counter ${b.Counter_Number || "—"}</span></div>
            <div class="card-line small muted"><span class="card-line-text">${DateTimeHelper.formatShort(b.Given_DateTime) || "—"} - ${recName}</span></div>
          </div>`;
      }

      const t = entry.item;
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

      const chainLegs = entry.chainLegs || [t];
      const isChainCard = chainLegs.length > 1;
      const badgeHTML = isChainCard
        ? `<span class="badge primary">🔗 ${this.buildFlowHeadline(chainLegs)} (${chainLegs.length} Legs)</span>`
        : this.getDirectionBadgeHTML(t);

      return `
        <div class="history-item">
          <div class="card-line">
            <div class="card-line-text">
              ${badgeHTML}
              <strong style="margin-left:4px;">${t.Office_Name}</strong>${t.Section ? ` <span class="muted small">• ${t.Section}</span>` : ""}
            </div>
            <div class="card-line-actions"><button type="button" class="btn-mini accent" data-inspect-dtask="${t.Task_ID}">View</button></div>
          </div>
          ${this.buildItemLinesHTML(t)}
          ${this.buildTaskScanBarHTML(t)}
          <div class="card-line small muted"><span class="card-line-text">${row3Text}</span></div>
          ${row4Text ? `<div class="card-line small muted"><span class="card-line-text">${row4Text}</span></div>` : ""}
        </div>`;
    }).join("");
  },

  populateSelectFilter(selectId, rawValues, defaultLabel) {
    const sel = document.getElementById(selectId);
    if (!sel) return;
    const current = sel.value;
    const escapeAttr = (s) => String(s)
      .replace(/&/g, "&amp;")
      .replace(/"/g, "&quot;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;");
    const unique = [...new Set(rawValues.filter(Boolean))].sort();
    sel.innerHTML = `<option value="ALL">${escapeAttr(defaultLabel)}</option>` +
      unique.map(v => `<option value="${escapeAttr(v)}">${escapeAttr(v)}</option>`).join("");
    if (unique.includes(current)) sel.value = current;
  },

});
