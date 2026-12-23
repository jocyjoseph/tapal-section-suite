Object.assign(DeliveryModule, {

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
      ...(AppStore.batches || []).map(b => b.Received_By_Name || b.Received_By || b.Tapal_Received_By)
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
        const pt = (typeof PostageModule !== "undefined" && typeof PostageModule.getProofTracking === "function")
          ? PostageModule.getProofTracking(b)
          : null;
        if (given === "No") {
          b.Given_To_Tapal = (pt && (pt.som.handedOver || pt.rec.handedOver)) ? "Partial" : "No";
          b.Tapal_No_Reason = noReason;
          b.Given_DateTime = DateTimeHelper.nowLocalISO();
        } else {
          if (pt) {
            if (!pt.som.handedOver && PostageModule.isProofResolved(pt.som.status)) {
              pt.som.handedOver = true;
              pt.som.handoverDt = repDT;
              pt.som.receiver = receiver;
            }
            if (!pt.rec.handedOver && PostageModule.isProofResolved(pt.rec.status)) {
              pt.rec.handedOver = true;
              pt.rec.handoverDt = repDT;
              pt.rec.receiver = receiver;
            }
            b.Proof_Tracking_JSON = JSON.stringify(pt);
          }
          b.Given_To_Tapal = "Yes";
          b.Tapal_No_Reason = "";
          b.Received_By_Name = receiver;
          b.Given_DateTime = repDT;
        }
        updatedPostage.push({ ...b });
      }
    });

    const savedTasks = [...this.groupReportIds];
    const savedPostage = [...this.groupReportPostageIds];
    this.groupReportIds = [];
    this.groupReportPostageIds = [];
    document.getElementById("groupReportModal").classList.add("hidden");

    if (updatedTasks.length) await AppStore.pushAction("saveDeliveryBatch", updatedTasks);
    for (const b of updatedPostage) await AppStore.pushAction("saveBatch", b);

    savedTasks.forEach(id => this.selectedUnrepIds.delete(id));
    savedPostage.forEach(id => this.selectedUnrepPostageIds.delete(String(id)));
    if (updatedPostage.length && typeof PostageModule !== "undefined") {
      if (typeof PostageModule.renderHistory === "function") PostageModule.renderHistory();
      if (typeof PostageModule.renderSearchResults === "function") PostageModule.renderSearchResults();
    }

    showToast(`Reported ${updatedTasks.length + updatedPostage.length} item(s) ✓`);
    this.renderUnreportedTasks();
    this.renderHistory();
    if (updatedTasks.length || updatedPostage.length) this.switchSubView("history");
  },

});
