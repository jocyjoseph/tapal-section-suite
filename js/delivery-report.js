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

    // Bind Unlink button inside Scheduling chain banner
    const banner = document.getElementById("dChainLinkBanner");
    if (banner) {
      banner.addEventListener("click", (e) => {
        if (e.target.id === "btnUnlinkCurrentChain") {
          this.unlinkCurrentChain();
        }
      });
    }

    // Bind interactive controls inside #deliveryReportBody once via delegation
    const body = document.getElementById("deliveryReportBody");
    if (body) {
      body.addEventListener("click", (e) => this.handleReportBodyClick(e));
    }

    // Bind static footer Copy / Print buttons if present in index.html
    const btnCopy = document.getElementById("btnTdrCopySummary");
    if (btnCopy) {
      btnCopy.addEventListener("click", () => this.copyReportSummaryText());
    }
    const btnPrint = document.getElementById("btnTdrPrint");
    if (btnPrint) {
      btnPrint.addEventListener("click", () => this.tdrPrintReport());
    }
  },

  updateChainLinkBanner() {
    const banner = document.getElementById("dChainLinkBanner");
    if (!banner) return;
    const t = this.currentTask;
    if (!t) {
      banner.classList.add("hidden");
      return;
    }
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

    // External-office actions first (to avoid false matches on "returned at office")
    if (
      label.includes("at office") ||
      label.includes("rejected") ||
      label.includes("not delivered") ||
      label.includes("not collected") ||
      label.includes("collected from") ||
      label.includes("pickup") ||
      label.includes("nil visit") ||
      label.includes("visited office") ||
      label.includes("reply received") ||
      label.includes("enquiry logged") ||
      (label.includes("delivered") && !label.includes("not delivered"))
    ) {
      return extOffice;
    }

    // Internal-office actions
    if (
      label.includes("prepared") ||
      label.includes("forwarding planned") ||
      label.includes("receipt") ||
      label.includes("reported") ||
      label.includes("handed over") ||
      label.includes("returned to section") ||
      label.includes("held") ||
      label.includes("resumed") ||
      label.includes("re-queued") ||
      label.includes("replaced") ||
      label.includes("cancelled") ||
      label.includes("note logged") ||
      label.includes("return to office")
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
        allEvents.push({
          dt: leg.Created_DateTime,
          action: "Enquiry Logged",
          office: leg.Office_Name || "External Office",
          actor: leg.Enquirer_Name ? `Enquirer: ${leg.Enquirer_Name}` : "",
          reason: "",
          note: leg.Enquiry_Text || "",
          method: "",
          legNum
        });
        if (leg.Reply_Text) {
          allEvents.push({
            dt: leg.Reply_DateTime,
            action: "Reply Received",
            office: leg.Office_Name || "External Office",
            actor: leg.Respondent_Name || "",
            reason: "",
            note: leg.Reply_Text,
            method: "",
            legNum
          });
        }
        if (leg.Report_Status === "Reported") {
          allEvents.push({
            dt: leg.Reported_DateTime,
            action: "Reported",
            office: myOffice,
            actor: leg.Enquirer_Name || "",
            reason: "",
            note: leg.Stage2_Comments || "",
            method: leg.Report_Method || "Direct",
            legNum
          });
        }
        // Append any extra notes logged in relay events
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
      const stored = this.getMovementChain(leg).filter(e => e && e.outcome);
      if (stored.length) {
        stored.forEach((ev) => {
          allEvents.push({
            dt: ev.dt,
            action: ev.outcome,
            office: this.resolveEventOffice(ev, leg),
            actor: ev.receiver || "",
            reason: ev.reason || "",
            note: ev.comments || "",
            method: ev.method || "",
            itemsBreakdown: Array.isArray(ev.items) ? ev.items : null,
            legNum
          });
        });
      } else {
        // Fallback synthesis for legacy rows without stored events
        if (dir === "Inward") {
          allEvents.push({
            dt: leg.Created_DateTime,
            action: this.isScheduledPickup(leg) ? "Scheduled for Pickup" : "Collected from Office",
            office: leg.Office_Name || "External Office",
            actor: "",
            reason: leg.Not_Delivered_Reason || "",
            note: "",
            method: "",
            legNum
          });
          if (leg.Completed_DateTime || leg.Stage2_Receiver_Name) {
            allEvents.push({
              dt: leg.Completed_DateTime,
              action: "Handed Over to Section",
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
              ? "Receipt Submitted"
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

    return allEvents;
  },

  computeQuietStatus(latestLeg) {
    const dir = latestLeg.Direction || "Outward";
    if (this.isCancelledTask(latestLeg)) return { label: "Cancelled", dot: "bad" };
    if (this.isReturnedClosed(latestLeg)) return { label: "Returned & Closed", dot: "bad" };
    if (this.isHeldForCorrection(latestLeg)) return { label: "Held for Correction", dot: "warn" };
    if (this.isCompletedLifecycle(latestLeg)) return { label: "Reported", dot: "ok" };
    if (this.isScheduledPickup(latestLeg)) return { label: "Scheduled Pickup", dot: "ok" };
    if (dir === "Outward" && latestLeg.Delivery_Status === "Returned") return { label: "Returned", dot: "warn" };
    if (dir === "Outward" && latestLeg.Delivery_Status === "Delivered") return { label: "Completed", dot: "ok" };
    if (dir === "Enquiry" && latestLeg.Reply_Text) return { label: "Reply Received", dot: "ok" };
    return { label: "Scheduled", dot: "ok" };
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

  buildFileSummaryText(latestLeg) {
    const dir = latestLeg.Direction || "Outward";
    if (this.isNilCollection(latestLeg)) {
      return `Nil Visit${latestLeg.Description ? " — " + latestLeg.Description : ""}`;
    }
    if (dir === "Enquiry") {
      return latestLeg.Enquiry_Text || "Enquiry";
    }
    const items = this.parseLegItems(latestLeg);
    if (items.length > 1) {
      const nat = latestLeg.Nature || items[0].nature || "Files";
      return `${items.length} ${nat}${nat.endsWith("s") ? "" : "s"}`;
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

    const dir = t.Direction || "Outward";
    const linkedLegs = (dir === "Outward" || dir === "Inward") ? this.getLinkedRelayLegs(t) : [t];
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
    if (editBtn) editBtn.textContent = isMultiLeg ? `✎ Edit Leg #${curLegNum}` : "✎ Edit";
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
    const status = this.computeQuietStatus(latestLeg);
    const flowTitle = this.buildFlowHeadline(linkedLegs);
    const routeText = this.buildRouteSummary(linkedLegs);
    const fileText = this.buildFileSummaryText(latestLeg);
    const startedText = DateTimeHelper.formatShort(originLeg.Created_DateTime) || "—";
    const events = this.buildChronologicalEvents(linkedLegs);
    const isReported = this.isCompletedLifecycle(latestLeg);
    const items = this.parseLegItems(latestLeg);

    // Build plain text summary for clipboard
    const plainLines = [
      `${originDir} • ${status.label} — ${flowTitle}`,
      `Route: ${routeText}`,
      `File: ${fileText}`,
      `Started: ${startedText}`,
      "",
      "Movement Log:"
    ];
    events.forEach(ev => {
      const dtStr = DateTimeHelper.formatShort(ev.dt) || "—";
      plainLines.push(`• ${dtStr} | ${ev.action} · ${ev.office}${ev.actor ? " (" + ev.actor + ")" : ""}${ev.reason ? " [Reason: " + ev.reason + "]" : ""}${ev.note ? " — " + ev.note : ""}`);
    });
    this.lastReportPlainText = plainLines.join("\n");

    // Render Movement Rows
    const ledgerRowsHTML = events.map((ev, idx) => {
      const { date, time } = this.formatLedgerDateParts(ev.dt);
      const dotClass = this.getEventDotClass(ev.action);
      const isExpanded = this._tdrExpandedSteps.has(idx);
      const isLast = idx === events.length - 1;

      const detailParts = [];
      if (ev.actor) detailParts.push(`<div><span class="tdr-detail-k">Person:</span> ${this.escapeReportHtml(ev.actor)}</div>`);
      if (ev.method) detailParts.push(`<div><span class="tdr-detail-k">Method:</span> ${this.escapeReportHtml(ev.method)}</div>`);
      if (ev.reason) detailParts.push(`<div style="color:#b91c1c;"><span class="tdr-detail-k">Reason:</span> ${this.escapeReportHtml(ev.reason)}</div>`);
      if (ev.note) detailParts.push(`<div><span class="tdr-detail-k">Notes:</span> ${this.escapeReportHtml(ev.note)}</div>`);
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
                <span class="tdr-step-sep">·</span>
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

    // Render File Items Breakdown (when > 1 item, collapsible or compact list)
    const fileItemsListHTML = items.length > 1
      ? `<div class="tdr-file-sublist">${items.map((it, i) => {
          const nat = it.nature || latestLeg.Nature || "File";
          const num = it.number ? ` #${it.number}` : "";
          const dt = this.formatItemDateDisplay(it.date);
          return `<div>${i + 1}. <strong>${this.escapeReportHtml(nat + num)}</strong>${dt ? ` (${this.escapeReportHtml(dt)})` : ""}${it.description ? ` — ${this.escapeReportHtml(it.description)}` : ""}</div>`;
        }).join("")}</div>`
      : "";

    // Render Add Movement / Chain Launcher Section
    let launcherHTML = "";
    if (!this._tdrLauncherOpen) {
      launcherHTML = `
        <div class="tdr-confirm-bar">
          <span class="tdr-confirm-text">${isReported ? "This task is already marked Reported. Add another movement?" : "Chain a follow-up task or add a note?"}</span>
          <button type="button" class="tdr-btn-primary" data-tdr-action="OPEN_LAUNCHER">Yes, add movement</button>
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

    // Leg Switcher (only shown if multi-leg so user can still pick a specific leg to Edit/Delete)
    const legSwitcherHTML = linkedLegs.length > 1
      ? `<div class="tdr-leg-bar">
          <span class="small muted">Legs:</span>
          ${linkedLegs.map(leg => {
            const active = String(leg.Task_ID) === String(t.Task_ID);
            return `<button type="button" class="tdr-leg-pill ${active ? "active" : ""}" data-inspect-dtask="${this.escapeReportHtml(leg.Task_ID)}">Leg #${this.getLegNumber(leg)}</button>`;
          }).join("")}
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
            <span class="tdr-meta-label">File</span>
            <span class="tdr-meta-val">${this.escapeReportHtml(fileText)}${fileItemsListHTML}</span>
          </div>
          <div class="tdr-meta-row">
            <span class="tdr-meta-label">Started</span>
            <span class="tdr-meta-val">${this.escapeReportHtml(startedText)}</span>
          </div>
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
    const toggleBtn = e.target.closest("[data-tdr-toggle]");
    if (toggleBtn) {
      const idx = parseInt(toggleBtn.dataset.tdrToggle, 10);
      if (this._tdrExpandedSteps.has(idx)) this._tdrExpandedSteps.delete(idx);
      else this._tdrExpandedSteps.add(idx);
      this.renderQuietLedgerBody();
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
        this.renderQuietLedgerBody();
      } else if (act === "CLOSE_LAUNCHER") {
        this._tdrLauncherOpen = false;
        this._tdrNoteFormOpen = false;
        this._tdrItemPickerMode = null;
        this.renderQuietLedgerBody();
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
    document.body.classList.add("tdr-printing");
    window.print();
    setTimeout(() => document.body.classList.remove("tdr-printing"), 400);
  },

  async deleteSingleDelivery(taskId) {
    const idx = AppStore.deliveries.findIndex(t => String(t.Task_ID) === String(taskId));
    if (idx === -1) return;
    const removed = AppStore.deliveries[idx];
    AppStore.deliveries.splice(idx, 1);
    await AppStore.pushAction("deleteDelivery", { Task_ID: removed.Task_ID });
    this.renderActiveTasks();
    this.renderUnreportedTasks();
    this.renderHistory();
    showToast(`Deleted record (${removed.Office_Name})`);
  }

});