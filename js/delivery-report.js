Object.assign(DeliveryModule, {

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

});