Object.assign(DeliveryModule, {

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

      const hasRef = this.getToggle("dEnquiryHasRefGroup") === "Yes";
      if (hasRef) {
        const refItems = this.collectDynamicItems();
        const blankRefIdx = refItems.findIndex(it => !String(it.number || "").trim() && !this.itemHasActiveScan(it));
        if (blankRefIdx !== -1) {
          showToast(`Enter Reference File/Doc Number for Item #${blankRefIdx + 1} (or type "Unnumbered" / remove row).`);
          const targetInp = document.querySelector(`#dDynamicItemsWrap .file-item-card[data-item-idx="${blankRefIdx}"] .d-item-number`);
          if (targetInp) targetInp.focus();
          return;
        }
        this.currentTask.Item_Count = refItems.length;
        this.currentTask.Nature_Mode = this.natureMode;
        this.currentTask.Items_JSON = JSON.stringify(refItems);
        this.currentTask.Description = refItems.map(it => it.description).filter(Boolean).join(" | ");
      } else {
        this.currentTask.Item_Count = 0;
        this.currentTask.Nature_Mode = "Same";
        this.currentTask.Items_JSON = "[]";
        this.currentTask.Description = "";
      }

      this.currentTask.Enquirer_Name = enquirer;
      this.currentTask.Office_Name = toOffice;
      this.currentTask.Enquiries_JSON = JSON.stringify(enquiries);
      this.currentTask.Enquiry_Text = enquiries.map((e, i) => enquiries.length > 1 ? `${i + 1}. ${e.question}` : e.question).join(" | ");
      this.currentTask.Nature = "Enquiry";
      this.currentTask.Items_Summary = this.currentTask.Enquiry_Text.slice(0, 70);
      this.saveRelayMeta(this.currentTask, this.getRelayMeta(this.currentTask));
    } else if (direction === "Round-Trip") {
      const givenBy = document.getElementById("dFileGivenBy").value.trim();
      if (!givenBy) { showToast("Enter File Given by."); document.getElementById("dFileGivenBy").focus(); return; }
      const nature = document.getElementById("dNature").value.trim() || "File";
      const items = this.collectDynamicItems();
      const blankRtIdx = items.findIndex(it => !String(it.number || "").trim() && !this.itemHasActiveScan(it));
      if (blankRtIdx !== -1) {
        showToast(`Enter File/Doc Number for Item #${blankRtIdx + 1} (or type "Unnumbered" / remove row).`);
        const targetInp = document.querySelector(`#dDynamicItemsWrap .file-item-card[data-item-idx="${blankRtIdx}"] .d-item-number`);
        if (targetInp) targetInp.focus();
        return;
      }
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
      if (!isSchedPickup) {
        const blankIdx = items.findIndex(it => !String(it.number || "").trim() && !this.itemHasActiveScan(it));
        if (blankIdx !== -1) {
          showToast(`Enter File/Doc Number for Item #${blankIdx + 1} (or type "Unnumbered" / remove row).`);
          const targetInp = document.querySelector(`#dDynamicItemsWrap .file-item-card[data-item-idx="${blankIdx}"] .d-item-number`);
          if (targetInp) targetInp.focus();
          return;
        }
      }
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
          outcome: isSchedPickup
            ? "Scheduled for Pickup"
            : direction === "Inward"
              ? "Collected from Office"
              : meta.isForward
                ? "Forwarding Planned"
                : "Prepared for Delivery",
          dt: this.currentTask.Created_DateTime
        });
      }
      this.saveRelayMeta(this.currentTask, meta);
    }

    this.upsertLocalTask(this.currentTask);
    this.updateStageSummaries();
    await AppStore.pushAction("saveDelivery", this.currentTask);

    // If this task was launched from an Enquiry, log the link on Leg #1 while keeping Reporting & Handover flexible
    if (this._pendingEnquiryConversion && String(this._pendingEnquiryConversion.leg2TaskId) === String(this.currentTask.Task_ID)) {
      const conv = this._pendingEnquiryConversion;
      this._pendingEnquiryConversion = null;
      const enqTask = AppStore.deliveries.find(x => String(x.Task_ID) === String(conv.enquiryTaskId));
      if (enqTask) {
        const legNum = this.getLegNumber(this.currentTask);
        const convDT = this.currentTask.Created_DateTime || DateTimeHelper.nowLocalISO();
        this.appendRelayEvent(enqTask, {
          attempt: 1,
          outcome: "Converted to Collection",
          dt: convDT,
          office: enqTask.Office_Name || "",
          comments: `Linked to Leg #${legNum} (${this.currentTask.Task_ID})`
        });
        this.upsertLocalTask(enqTask);
        await AppStore.pushAction("saveDelivery", enqTask);
      }
      if (typeof this.updateChainLinkBanner === "function") this.updateChainLinkBanner();
    }

    if (direction === "Inward" && this.isScheduledPickup(this.currentTask)) {
      showToast("Pickup scheduled ✓");
      this.collapseAllStages();
      this.switchSubView("tasks");
    } else if (direction === "Inward" && !this.isScheduledPickup(this.currentTask)) {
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
      const leadsToCol = this.getToggle("dEnquiryLeadColGroup") === "Yes";
      const colStatus = this.getToggle("dEnquiryCollectedStatusGroup") || "Yes";
      let reply = document.getElementById("dReplyText").value.trim();

      if (!leadsToCol && !reply) {
        showToast("Enter the Reply.");
        document.getElementById("dReplyText").focus();
        return;
      }
      if (leadsToCol && !reply) {
        reply = colStatus === "Schedule" ? "Scheduled for pickup" : "Document handed over for collection";
      }

      this.currentTask.Reply_Text = reply;
      this.currentTask.Respondent_Name = document.getElementById("dRespondentName").value.trim();
      this.currentTask.Reply_DateTime = document.getElementById("dReplyDT").value || DateTimeHelper.nowLocalISO();
      this.currentTask.Delivery_Status = "Delivered";

      this.upsertLocalTask(this.currentTask);
      this.updateStageSummaries();
      await AppStore.pushAction("saveDelivery", this.currentTask);

      if (leadsToCol) {
        this.launchCollectionFromEnquiry(this.currentTask, colStatus);
        return;
      }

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
      let alsoReportedEnq = false;
      const linkedEnq = this.getLinkedUnreportedEnquiry(this.currentTask);
      const chkAlsoRep = document.getElementById("chkAlsoReportLinkedEnq");
      if (linkedEnq && chkAlsoRep && chkAlsoRep.checked) {
        linkedEnq.Report_Status = "Reported";
        linkedEnq.Reported_DateTime = eventDT;
        linkedEnq.Report_Method = "Direct";
        if (comments) linkedEnq.Stage2_Comments = comments;
        this.upsertLocalTask(linkedEnq);
        await AppStore.pushAction("saveDelivery", linkedEnq);
        alsoReportedEnq = true;
      }

      if (spawnFollowUpDelivery) {
        const nextLeg = await this.createRelayLegFromTask(this.currentTask, { direction: "Outward", office: this.currentTask.Office_Name, timing: "NOW" });
        showToast(`Handover saved & Leg #${this.getLegNumber(nextLeg)} Delivery queued ✓`);
        this.collapseAllStages();
        this.advanceTripAfterStopAction("delivery", this.currentTask.Task_ID, "tasks", continueTrip);
      } else {
        showToast(alsoReportedEnq ? "Handover & linked Enquiry Reporting saved ✓" : "Handover saved & moved to Reported ✓");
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

      const linkedCol = this.getLinkedPendingCollection(this.currentTask);
      const chkAlsoHo = document.getElementById("chkAlsoHandoverLinkedCol");
      const doAlsoHo = repStatus === "Reported" && linkedCol && chkAlsoHo && chkAlsoHo.checked;
      const colReceiver = (document.getElementById("dLinkedColReceiverName")?.value || "").trim();
      if (doAlsoHo && !colReceiver) {
        showToast("Enter Staff Name who received the collected file.");
        document.getElementById("dLinkedColReceiverName")?.focus();
        return;
      }

      const repDT = repStatus === "Reported" ? (document.getElementById("dEnquiryReportedDT").value || DateTimeHelper.nowLocalISO()) : "";
      const repComments = document.getElementById("dEnquiryComments").value.trim();

      this.currentTask.Report_Status = repStatus;
      this.currentTask.Reported_DateTime = repDT;
      this.currentTask.Report_Method = repStatus === "Reported" ? method : "";
      this.currentTask.Stage2_Comments = repComments;

      this.upsertLocalTask(this.currentTask);
      this.updateStageSummaries();
      await AppStore.pushAction("saveDelivery", this.currentTask);

      if (doAlsoHo) {
        linkedCol.Delivery_Status = "Delivered";
        linkedCol.Completed_DateTime = repDT;
        linkedCol.Stage2_Receiver_Name = colReceiver;
        if (repComments) linkedCol.Stage2_Comments = repComments;
        this.appendRelayEvent(linkedCol, {
          attempt: this.getAttemptNumber(linkedCol),
          outcome: "Handed Over to Section",
          dt: repDT,
          receiver: colReceiver,
          reason: "",
          comments: repComments
        });
        this.upsertLocalTask(linkedCol);
        await AppStore.pushAction("saveDelivery", linkedCol);
      }

      if (repStatus === "Reported") {
        showToast(doAlsoHo ? "Reported & linked Collection Handed Over ✓" : "Reported & moved to Reported tab ✓");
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
  }

});
