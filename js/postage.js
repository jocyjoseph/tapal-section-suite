const PostageModule = {
  currentBatch: null,
  activeStage: 0,
  editingBarcodeCtx: null,
  inspectingBatchId: null,
  historyFilter: "ALL",
  searchFilter: "ALL",

  init() {
    this.bindEvents();
    this.startNewEntry(false);
    AppStore.onUpdate(() => {
      this.refreshLearnedChips();
      this.renderHistory();
      this.renderSearchResults();
      if (!this.currentBatch.SOM_Number && AppStore.batches.length) {
        this.currentBatch.SOM_Number = AppStore.getNextSomSuggestion();
        this.populateForm(this.currentBatch);
      }
    });
  },

  switchSubView(subName) {
    document.querySelectorAll("[data-psub]").forEach(b => b.classList.toggle("active", b.dataset.psub === subName));
    document.querySelectorAll(".psub-panel").forEach(p => p.classList.add("hidden"));
    document.getElementById(`psub-${subName}`).classList.remove("hidden");
    if (subName === "search") this.renderSearchResults();
    if (subName === "history") this.renderHistory();
  },

  getProofTracking(b) {
    const fallbackPostDT = DateTimeHelper.toDateTimeLocalValue(b?.Delivered_DateTime) || "";
    const fallbackGivenDT = DateTimeHelper.toDateTimeLocalValue(b?.Given_DateTime) || "";
    const isFullReported = b?.Given_To_Tapal === "Yes";
    const defItem = (legacyStatus) => ({
      status: legacyStatus || "",
      dt: legacyStatus === "Yes" ? fallbackPostDT : "",
      lostBy: "",
      lostReason: "",
      lostDt: "",
      handedOver: Boolean(isFullReported && (legacyStatus === "Yes" || legacyStatus === "Lost" || legacyStatus === "NA")),
      handoverDt: isFullReported ? fallbackGivenDT : "",
      receiver: isFullReported ? (b?.Received_By_Name || "") : ""
    });

    const som = defItem(b?.SOM_Received);
    const rec = defItem(b?.Receipt_Received);

    if (b?.Proof_Tracking_JSON) {
      try {
        const parsed = JSON.parse(b.Proof_Tracking_JSON);
        if (parsed && typeof parsed === "object") {
          if (parsed.som) Object.assign(som, parsed.som);
          if (parsed.rec) Object.assign(rec, parsed.rec);
        }
      } catch (_) {}
    }

    if (b?.SOM_Received && !som.status) som.status = b.SOM_Received;
    if (b?.Receipt_Received && !rec.status) rec.status = b.Receipt_Received;
    return { som, rec };
  },

  isOrdinaryOnlyBatch(b = null) {
    const src = b || this.currentBatch || {};
    const spEl = document.getElementById("pSpeedPosts");
    const rgEl = document.getElementById("pRegParcels");
    const ordEl = document.getElementById("pOrdPosts");
    const s = b ? Number(src.Speed_Posts || 0) : parseInt(spEl ? spEl.value : (src.Speed_Posts || 0), 10) || 0;
    const r = b ? Number(src.Registered_Parcels || 0) : parseInt(rgEl ? rgEl.value : (src.Registered_Parcels || 0), 10) || 0;
    const o = b ? Number(src.Ordinary_Posts || 0) : parseInt(ordEl ? ordEl.value : (src.Ordinary_Posts || 0), 10) || 0;
    return s === 0 && r === 0 && o > 0;
  },

  updateOrdinaryProofUI() {
    const btn = document.getElementById("btnBothProofRecNow");
    if (btn) {
      btn.textContent = this.isOrdinaryOnlyBatch() ? "✓ SOM Received" : "✓ Both Received (Same Time)";
    }
  },

  isProofResolved(status) {
    return status === "Yes" || status === "Lost" || status === "NA";
  },

  isBatchReadyForFullReport(b) {
    const pt = this.getProofTracking(b);
    return this.isProofResolved(pt.som.status) && this.isProofResolved(pt.rec.status);
  },

  isSentBatch(b) {
    return Boolean(
      b.SOM_Received ||
      b.Receipt_Received ||
      b.Delivered_DateTime ||
      b.Counter_Number ||
      b.Given_To_Tapal === "Yes" ||
      b.Given_To_Tapal === "Partial"
    );
  },

  isReportedBatch(b) {
    return b.Given_To_Tapal === "Yes";
  },

  formatProofShortLabel(item, label) {
    if (item.status === "NA") return `${label}: N/A`;
    if (item.handedOver) return `${label}: Reported ✓`;
    if (item.status === "Yes") return `${label}: Rec ✓`;
    if (item.status === "Lost") return `${label}: Lost`;
    if (item.status === "No") return `${label}: Pending`;
    return `${label}: —`;
  },

  trackIndiaPostBarcode(rawCode) {
    const code = String(rawCode || "").trim().toUpperCase();
    if (!code) return;

    let copied = false;
    try {
      const ta = document.createElement("textarea");
      ta.value = code;
      ta.setAttribute("readonly", "");
      ta.style.position = "fixed";
      ta.style.opacity = "0";
      ta.style.left = "-9999px";
      document.body.appendChild(ta);
      ta.focus();
      ta.select();
      ta.setSelectionRange(0, code.length);
      copied = document.execCommand("copy");
      document.body.removeChild(ta);
    } catch (_) {
      copied = false;
    }

    const trackUrl = "https://www.indiapost.gov.in/";

    if (copied) {
      showToast(`Copied ${code} — paste on India Post`);
      window.open(trackUrl, "_blank", "noopener");
      return;
    }

    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(code)
        .then(() => showToast(`Copied ${code} — paste on India Post`))
        .catch(() => showToast(`Could not auto-copy ${code}`))
        .finally(() => window.open(trackUrl, "_blank", "noopener"));
    } else {
      showToast(`Could not auto-copy ${code}`);
      window.open(trackUrl, "_blank", "noopener");
    }
  },

  renderTrackableBarcodesHTML(codesStr) {
    const list = String(codesStr || "")
      .split(",")
      .map(s => s.trim().toUpperCase())
      .filter(Boolean);
    if (!list.length) return "";
    return list.map(code => {
      const valid = /^[A-Z]{2}\d{9}IN$/.test(code);
      return valid
        ? `<span style="display:inline-flex; align-items:center; gap:4px; margin:2px 6px 2px 0; padding:2px 6px; background:#f1f5f9; border:1px solid #cbd5e1; border-radius:6px;"><strong>${code}</strong><button type="button" class="btn-mini accent" data-track-barcode="${code}" style="padding:1px 6px; font-size:0.7rem;">Track ↗</button></span>`
        : `<span style="margin-right:6px;"><strong>${code}</strong></span>`;
    }).join("");
  },

  startNewEntry(notify = true) {
    const nextSom = AppStore.getNextSomSuggestion();
    this.currentBatch = {
      Batch_ID: "SOM-" + Date.now(),
      SOM_Number: nextSom,
      Received_DateTime: "",
      Speed_Posts: 0,
      Registered_Parcels: 0,
      Ordinary_Posts: 0,
      Total_Articles: 0,
      Speed_Barcodes: "",
      Registered_Barcodes: "",
      Counter_Number: "",
      SOM_Received: "",
      SOM_No_Reason: "",
      Receipt_Received: "",
      Receipt_No_Reason: "",
      Delivered_DateTime: "",
      PO_Comments: "",
      Given_To_Tapal: "",
      Tapal_No_Reason: "",
      Given_DateTime: "",
      Received_By_Name: "",
      Comments: "",
      Proof_Tracking_JSON: ""
    };
    this.populateForm(this.currentBatch);
    this.collapseAllStages();
    if (notify) showToast(`Ready for SOM #${nextSom}`);
  },

  loadBatch(batchId, targetStage = 1) {
    const found = AppStore.batches.find(b => String(b.Batch_ID) === String(batchId));
    if (!found) return;
    this.currentBatch = { ...found };
    document.querySelectorAll(".nav-tab").forEach(t => t.classList.toggle("active", t.dataset.tab === "postage"));
    document.querySelectorAll(".module-view").forEach(v => v.classList.toggle("hidden", v.id !== "view-postage"));
    this.switchSubView("entry");
    this.populateForm(this.currentBatch);
    this.openStage(targetStage);
    window.scrollTo({ top: 0, behavior: "smooth" });
  },

  updateAutoLabels() {
    const som = document.getElementById("pSomNumber").value.trim() || "—";
    const rdt = document.getElementById("pReceivedDT").value;
    document.getElementById("pStage1AutoLabel").textContent = `SOM #${som} • ${rdt ? DateTimeHelper.formatShort(rdt) : "Now"}`;

    const ddt = document.getElementById("pDeliveredDT").value;
    document.getElementById("pDeliveredDTLabel").textContent = `Posting Time: ${ddt ? DateTimeHelper.formatShort(ddt) : "Now"}`;

    const somDT = document.getElementById("pSomRecDT")?.value || "";
    const somLbl = document.getElementById("pSomRecDTLabel");
    if (somLbl) {
      somLbl.textContent = !somDT || (ddt && somDT === ddt)
        ? "SOM Received: Same as Posting"
        : `SOM Received: ${DateTimeHelper.formatShort(somDT)}`;
    }

    const recDT = document.getElementById("pRecRecDT")?.value || "";
    const recLbl = document.getElementById("pRecRecDTLabel");
    if (recLbl) {
      recLbl.textContent = !recDT || (ddt && recDT === ddt)
        ? "Receipt Received: Same as Posting"
        : `Receipt Received: ${DateTimeHelper.formatShort(recDT)}`;
    }

    const gdt = document.getElementById("pGivenDT").value;
    document.getElementById("pGivenDTLabel").textContent = `Reporting Time: ${gdt ? DateTimeHelper.formatShort(gdt) : "Now"}`;
  },

  applyProofStatusUI(kind, status, isUserClick = false) {
    const isSom = kind === "som";
    const recBox = document.getElementById(isSom ? "pSomRecDTBox" : "pRecRecDTBox");
    const recInp = document.getElementById(isSom ? "pSomRecDT" : "pRecRecDT");
    const noBox = document.getElementById(isSom ? "pSomNoBox" : "pRecNoBox");
    const lostBox = document.getElementById(isSom ? "pSomLostBox" : "pRecLostBox");
    const lostDtInp = document.getElementById(isSom ? "pSomLostDT" : "pRecLostDT");

    if (recBox) recBox.classList.toggle("hidden", status !== "Yes");
    if (noBox) noBox.classList.toggle("hidden", status !== "No");
    if (lostBox) lostBox.classList.toggle("hidden", status !== "Lost");

    if (status === "Yes" && recInp && (!recInp.value || isUserClick)) {
      const prevStatus = isSom ? this.currentBatch.SOM_Received : this.currentBatch.Receipt_Received;
      const postDT = document.getElementById("pDeliveredDT").value || DateTimeHelper.nowLocalISO();
      // If returning later to mark a previously pending item as Received, default to Now
      if (isUserClick && this.currentBatch.Delivered_DateTime && prevStatus === "No") {
        recInp.value = DateTimeHelper.nowLocalISO();
      } else if (!recInp.value) {
        recInp.value = postDT;
      }
      recInp.max = DateTimeHelper.nowLocalISO();
    }
    if (status === "Lost" && lostDtInp && !lostDtInp.value) {
      lostDtInp.value = DateTimeHelper.nowLocalISO();
      lostDtInp.max = DateTimeHelper.nowLocalISO();
    }
    if (!isSom) {
      const lostBtn = document.getElementById("btnRecMarkLost");
      if (lostBtn) {
        lostBtn.textContent = status === "Lost" ? "✕ Cancel Lost" : "Mark Lost";
      }
    }
    this.updateAutoLabels();
  },

  refreshStage3ProofUI() {
    const pt = this.getProofTracking(this.currentBatch);
    const banner = document.getElementById("pStage3ProofBanner");
    const statusText = document.getElementById("pStage3ProofStatusText");
    const partialRow = document.getElementById("pPartialHandoverRow");
    const partialChk = document.getElementById("chkPartialHandover");
    const partialLbl = document.getElementById("pPartialHandoverLabel");
    const priorBox = document.getElementById("pPriorHandoverInfo");
    const priorText = document.getElementById("pPriorHandoverText");
    const tapalLbl = document.getElementById("lblPTapalGiven");

    const recIsNA = pt.rec.status === "NA";
    const somReady = (pt.som.status === "Yes" || pt.som.status === "Lost") && !pt.som.handedOver;
    const recReady = (pt.rec.status === "Yes" || pt.rec.status === "Lost") && !pt.rec.handedOver;
    const somPending = !this.isProofResolved(pt.som.status);
    const recPending = !this.isProofResolved(pt.rec.status);

    // Show prior partial handover line if one item was already handed over earlier
    const priorLines = [];
    if (pt.som.handedOver && !pt.rec.handedOver && !recIsNA) {
      priorLines.push(`✓ SOM handed over${pt.som.handoverDt ? " on " + DateTimeHelper.formatShort(pt.som.handoverDt) : ""}${pt.som.receiver ? " to " + pt.som.receiver : ""}`);
    }
    if (pt.rec.handedOver && !recIsNA && !pt.som.handedOver) {
      priorLines.push(`✓ Receipt handed over${pt.rec.handoverDt ? " on " + DateTimeHelper.formatShort(pt.rec.handoverDt) : ""}${pt.rec.receiver ? " to " + pt.rec.receiver : ""}`);
    }
    if (priorBox && priorText) {
      priorBox.classList.toggle("hidden", !priorLines.length);
      priorText.textContent = priorLines.join(" • ");
    }

    if (partialRow) partialRow.classList.add("hidden");
    if (banner) banner.classList.add("hidden");
    if (tapalLbl) tapalLbl.textContent = "Given to Tapal Section?";

    // Case A: One item is ready now, the other is still Pending at Post Office (Option B available)
    if ((somReady && recPending) || (recReady && somPending)) {
      const readyName = somReady ? "SOM" : "Receipt";
      const pendingName = somPending ? "SOM" : "Receipt";
      if (banner && statusText) {
        statusText.textContent = `${pendingName} is still Pending at Post Office. Wait to report both together (default), or tick below for partial handover.`;
        banner.classList.remove("hidden");
      }
      if (partialRow && partialLbl) {
        partialLbl.textContent = `Hand over ${readyName} now (Partial)`;
        partialRow.classList.remove("hidden");
      }
      if (tapalLbl && partialChk?.checked) {
        tapalLbl.textContent = `Hand over ${readyName} to Tapal?`;
      }
      return;
    }

    // Case B: Second item arrived after an earlier partial handover
    if ((somReady && pt.rec.handedOver) || (recReady && pt.som.handedOver)) {
      const remName = somReady ? "SOM" : "Receipt";
      if (tapalLbl) tapalLbl.textContent = `Hand over remaining ${remName} to Tapal?`;
      return;
    }

    // Case C: Nothing ready to hand over yet (still waiting on pending items)
    if (!somReady && !recReady && (somPending || recPending)) {
      if (banner && statusText) {
        statusText.textContent = "Waiting for Pending SOM/Receipt from Post Office. Update Stage 2 once received or marked Lost.";
        banner.classList.remove("hidden");
      }
      return;
    }

    // Case D: Both resolved, at least one Lost
    if (pt.som.status === "Lost" || pt.rec.status === "Lost") {
      const lostNames = [pt.som.status === "Lost" ? "SOM" : "", pt.rec.status === "Lost" ? "Receipt" : ""].filter(Boolean).join(" & ");
      if (banner && statusText) {
        statusText.textContent = `${lostNames} marked Lost — log who in Tapal Section was informed to close this batch.`;
        banner.classList.remove("hidden");
      }
    }
  },

  openStage(stageNum) {
    this.activeStage = stageNum;
    const nowIso = DateTimeHelper.nowLocalISO();

    if (stageNum === 1) {
      const inp = document.getElementById("pReceivedDT");
      if (!inp.value) {
        const stored = DateTimeHelper.toDateTimeLocalValue(this.currentBatch.Received_DateTime);
        inp.value = stored || nowIso;
      }
      inp.max = nowIso;
      document.getElementById("pStage1AutoFields").classList.add("hidden");
    }
    if (stageNum === 2) {
      const inp = document.getElementById("pDeliveredDT");
      if (!inp.value) {
        const stored = DateTimeHelper.toDateTimeLocalValue(this.currentBatch.Delivered_DateTime);
        inp.value = stored || nowIso;
      }
      inp.max = nowIso;
      ["pSomRecDT", "pRecRecDT", "pSomLostDT", "pRecLostDT"].forEach(id => {
        const el = document.getElementById(id);
        if (el) el.max = nowIso;
      });
      document.getElementById("pDeliveredDTWrap").classList.add("hidden");
      document.getElementById("pSomRecDTWrap")?.classList.add("hidden");
      document.getElementById("pRecRecDTWrap")?.classList.add("hidden");
      const ordOnly = this.isOrdinaryOnlyBatch();
      const curRec = this.getToggle("pRecRecGroup");
      if (ordOnly && !curRec) {
        this.setToggle("pRecRecGroup", "NA");
        this.applyProofStatusUI("rec", "NA", false);
      } else if (!ordOnly && curRec === "NA") {
        this.setToggle("pRecRecGroup", "");
        this.applyProofStatusUI("rec", "", false);
      }
      this.updateOrdinaryProofUI();
    }
    if (stageNum === 3) {
      const inp = document.getElementById("pGivenDT");
      const pt = this.getProofTracking(this.currentBatch);
      const isSecondPartial = this.currentBatch.Given_To_Tapal === "Partial" &&
        ((this.isProofResolved(pt.som.status) && !pt.som.handedOver) ||
         (this.isProofResolved(pt.rec.status) && !pt.rec.handedOver));
      if (!inp.value || isSecondPartial) {
        const stored = !isSecondPartial ? DateTimeHelper.toDateTimeLocalValue(this.currentBatch.Given_DateTime) : "";
        inp.value = stored || nowIso;
      }
      inp.max = nowIso;
      document.getElementById("pGivenDTWrap").classList.add("hidden");
      this.refreshStage3ProofUI();
    }

    this.updateAutoLabels();

    [1, 2, 3].forEach(n => {
      const open = n === stageNum;
      document.getElementById(`pBody${n}`).classList.toggle("collapsed", !open);
      document.getElementById(`pChev${n}`).textContent = open ? "▼" : "▶";
    });
  },

  collapseAllStages() {
    this.activeStage = 0;
    [1, 2, 3].forEach(n => {
      document.getElementById(`pBody${n}`).classList.add("collapsed");
      document.getElementById(`pChev${n}`).textContent = "▶";
    });
  },

  populateForm(b) {
    document.getElementById("postageBannerTitle").textContent = `SOM #${b.SOM_Number || "—"}`;
    document.getElementById("pReceivedDT").value = DateTimeHelper.toDateTimeLocalValue(b.Received_DateTime);
    document.getElementById("pSomNumber").value = b.SOM_Number || "";
    document.getElementById("pSpeedPosts").value = b.Speed_Posts || 0;
    document.getElementById("pRegParcels").value = b.Registered_Parcels || 0;
    document.getElementById("pOrdPosts").value = b.Ordinary_Posts || 0;
    this.recalcTotal();
    this.renderScannedBarcodes();

    const pt = this.getProofTracking(b);

    document.getElementById("pCounterNumber").value = b.Counter_Number || "";
    document.getElementById("pDeliveredDT").value = DateTimeHelper.toDateTimeLocalValue(b.Delivered_DateTime);

    this.setToggle("pSomRecGroup", pt.som.status || "");
    document.getElementById("pSomRecDT").value = DateTimeHelper.toDateTimeLocalValue(pt.som.dt);
    document.getElementById("pSomNoReason").value = b.SOM_No_Reason || "";
    this.setToggle("pSomLostByGroup", pt.som.lostBy || "");
    document.getElementById("pSomLostReason").value = pt.som.lostReason || "";
    document.getElementById("pSomLostDT").value = DateTimeHelper.toDateTimeLocalValue(pt.som.lostDt);
    this.applyProofStatusUI("som", pt.som.status || "", false);

    this.setToggle("pRecRecGroup", pt.rec.status || "");
    document.getElementById("pRecRecDT").value = DateTimeHelper.toDateTimeLocalValue(pt.rec.dt);
    document.getElementById("pRecNoReason").value = b.Receipt_No_Reason || "";
    this.setToggle("pRecLostByGroup", pt.rec.lostBy || "");
    document.getElementById("pRecLostReason").value = pt.rec.lostReason || "";
    document.getElementById("pRecLostDT").value = DateTimeHelper.toDateTimeLocalValue(pt.rec.lostDt);
    this.applyProofStatusUI("rec", pt.rec.status || "", false);

    document.getElementById("pPoComments").value = b.PO_Comments || "";

    const chkPartial = document.getElementById("chkPartialHandover");
    if (chkPartial) chkPartial.checked = false;

    const tapalToggleVal = b.Given_To_Tapal === "Partial" ? "" : (b.Given_To_Tapal || "");
    this.setToggle("pTapalGroup", tapalToggleVal);
    document.getElementById("pTapalNoBox").classList.toggle("hidden", tapalToggleVal !== "No");
    document.getElementById("pTapalNoReason").value = b.Tapal_No_Reason || "";

    document.getElementById("pGivenDT").value = DateTimeHelper.toDateTimeLocalValue(b.Given_DateTime);
    document.getElementById("pReceivedBy").value = b.Received_By_Name || "";
    document.getElementById("pComments").value = b.Comments || "";

    this.updateOrdinaryProofUI();
    this.refreshStage3ProofUI();
    this.updateAutoLabels();
    this.updateStageSummaries();
    this.refreshLearnedChips();
  },

  recalcTotal() {
    const s = parseInt(document.getElementById("pSpeedPosts").value || "0", 10);
    const r = parseInt(document.getElementById("pRegParcels").value || "0", 10);
    const o = parseInt(document.getElementById("pOrdPosts").value || "0", 10);
    document.getElementById("pTotalDisplay").textContent = s + r + o;
  },

  openBarcodeScanner() {
    if (!window.BarcodeScanner || typeof window.BarcodeScanner.open !== "function") {
      showToast("Barcode scanner module failed to load. Hard refresh and retry.");
      return;
    }

    const somNum = document.getElementById("pSomNumber").value.trim() || this.currentBatch.SOM_Number || "";
    const { speed, reg } = this.getBarcodeArrays();
    const existingCodes = [...speed, ...reg].map(c => c.toUpperCase());

    const historyMap = new Map();
    AppStore.getActiveBatches().forEach(b => {
      if (String(b.Batch_ID) === String(this.currentBatch.Batch_ID)) return;
      const codes = [b.Speed_Barcodes, b.Registered_Barcodes]
        .filter(Boolean)
        .join(",")
        .split(",")
        .map(s => s.trim().toUpperCase())
        .filter(Boolean);
      codes.forEach(c => {
        if (!historyMap.has(c)) historyMap.set(c, b.SOM_Number || "?");
      });
    });

    window.BarcodeScanner.open({
      title: somNum ? `SOM #${somNum}` : "",
      mode: "batch",
      existingCodes,
      historyMap,
      onApply: (codes) => {
        let addedCount = 0;
        let duplicateCount = 0;
        codes.forEach(code => {
          const ok = this.addBarcodeToCurrentBatch(code, "AUTO", true);
          if (ok) addedCount++;
          else duplicateCount++;
        });
        if (addedCount > 0) {
          showToast(`Added ${addedCount} barcode(s)${duplicateCount ? ` (${duplicateCount} skipped)` : ""}`);
        } else if (duplicateCount > 0) {
          showToast(`All ${duplicateCount} barcode(s) were already in this batch.`);
        }
      }
    });
  },

  // =========================================================
  // LOMAG EXCEL IMPORT + MANUAL BARCODE ENTRY
  // =========================================================
  async handleLoMagFileImport(file) {
    if (!file) return;
    const fileName = file.name.toLowerCase();

    try {
      let extractedCodes = [];

      if ((fileName.endsWith(".xls") || fileName.endsWith(".xlsx")) && typeof XLSX !== "undefined") {
        const buffer = await file.arrayBuffer();
        const workbook = XLSX.read(buffer, { type: "array" });
        const firstSheetName = workbook.SheetNames[0];
        const sheet = workbook.Sheets[firstSheetName];
        const rows = XLSX.utils.sheet_to_json(sheet, { header: 1, defval: "" });

        let itemColIdx = -1;
        if (rows.length > 0 && Array.isArray(rows[0])) {
          itemColIdx = rows[0].findIndex(h => String(h).trim().toLowerCase() === "item code");
        }

        if (itemColIdx !== -1) {
          for (let r = 1; r < rows.length; r++) {
            const cellVal = String(rows[r][itemColIdx] || "").trim().toUpperCase();
            if (cellVal) extractedCodes.push(cellVal);
          }
        } else {
          rows.forEach(row => {
            if (!Array.isArray(row)) return;
            row.forEach(cell => {
              const matches = String(cell || "").toUpperCase().match(/[A-Z]{2}\d{9}IN/g);
              if (matches) extractedCodes.push(...matches);
            });
          });
        }
      } else {
        const text = await file.text();
        const matches = text.toUpperCase().match(/[A-Z]{2}\d{9}IN/g);
        if (matches) extractedCodes = matches;
      }

      if (!extractedCodes.length) {
        showToast("No valid barcodes found in the selected LoMag file.");
        return;
      }

      let addedCount = 0;
      let duplicateCount = 0;
      extractedCodes.forEach(code => {
        const ok = this.addBarcodeToCurrentBatch(code, "AUTO", true);
        if (ok) addedCount++;
        else duplicateCount++;
      });

      if (addedCount > 0) {
        const lastCode = extractedCodes[extractedCodes.length - 1];
        this.keepPreviousBarcodeInInput(lastCode);
        showToast(`Imported ${addedCount} barcode(s) from LoMag${duplicateCount ? ` (${duplicateCount} skipped)` : ""} ✓`);
      } else {
        showToast(`All ${duplicateCount} barcode(s) were already in this batch.`);
      }
    } catch (err) {
      console.error("LoMag import error:", err);
      showToast("Could not read LoMag file. Check file format.");
    }
  },

  keepPreviousBarcodeInInput(code) {
    const inp = document.getElementById("manualBarcodeText");
    if (!inp || !code) return;
    const clean = String(code).trim().toUpperCase();
    inp.value = clean;
    inp.focus();
    if (clean.length === 13 && clean.endsWith("IN")) {
      inp.setSelectionRange(2, 11);
    } else if (clean.length > 2) {
      inp.setSelectionRange(2, clean.length);
    }
  },

  classifyBarcode(rawCode, overrideType = "AUTO") {
    const code = String(rawCode || "").trim().toUpperCase();
    if (!code) return null;
    if (overrideType === "SPEED") return { code, type: "SPEED" };
    if (overrideType === "REG") return { code, type: "REG" };
    if (code.startsWith("C") || code.startsWith("R")) return { code, type: "REG" };
    return { code, type: "SPEED" };
  },

  getBarcodeArrays() {
    const speed = this.currentBatch.Speed_Barcodes
      ? String(this.currentBatch.Speed_Barcodes).split(",").map(s => s.trim()).filter(Boolean)
      : [];
    const reg = this.currentBatch.Registered_Barcodes
      ? String(this.currentBatch.Registered_Barcodes).split(",").map(s => s.trim()).filter(Boolean)
      : [];
    return { speed, reg };
  },

  addBarcodeToCurrentBatch(rawCode, overrideType = "AUTO", silent = false) {
    const parsed = this.classifyBarcode(rawCode, overrideType);
    if (!parsed) return false;

    const { speed, reg } = this.getBarcodeArrays();
    if (speed.includes(parsed.code) || reg.includes(parsed.code)) {
      if (!silent) showToast(`Already added: ${parsed.code}`);
      return false;
    }

    if (parsed.type === "SPEED") {
      speed.push(parsed.code);
      this.currentBatch.Speed_Barcodes = speed.join(", ");
      const spInp = document.getElementById("pSpeedPosts");
      if (parseInt(spInp.value || "0", 10) < speed.length) spInp.value = speed.length;
    } else {
      reg.push(parsed.code);
      this.currentBatch.Registered_Barcodes = reg.join(", ");
      const rgInp = document.getElementById("pRegParcels");
      if (parseInt(rgInp.value || "0", 10) < reg.length) rgInp.value = reg.length;
    }

    if (!silent) {
      if (navigator.vibrate) navigator.vibrate(60);
      showToast(`Added ${parsed.type === "SPEED" ? "Speed" : "R Parcel"}: ${parsed.code}`);
    }
    this.recalcTotal();
    this.renderScannedBarcodes();
    return true;
  },

  renderScannedBarcodes() {
    const { speed, reg } = this.getBarcodeArrays();
    const wrap = document.getElementById("scannedBarcodeList");
    const chips = [
      ...speed.map((c, idx) => `<button type="button" class="b-chip speed" data-edit-btype="SPEED" data-edit-bidx="${idx}">⚡ ${c}</button>`),
      ...reg.map((c, idx) => `<button type="button" class="b-chip reg" data-edit-btype="REG" data-edit-bidx="${idx}">📦 ${c}</button>`)
    ];
    wrap.innerHTML = chips.join("");
  },

  // =========================================================
  // BARCODE EDIT / DELETE MODAL
  // =========================================================
  openBarcodeEditModal(type, index) {
    const { speed, reg } = this.getBarcodeArrays();
    const list = type === "SPEED" ? speed : reg;
    const currentVal = list[index];
    if (!currentVal) return;

    this.editingBarcodeCtx = { type, index };
    document.getElementById("editBarcodeInput").value = currentVal;
    document.getElementById("editBarcodeModal").classList.remove("hidden");
  },

  saveBarcodeEdit() {
    if (!this.editingBarcodeCtx) return;
    const { type, index } = this.editingBarcodeCtx;
    const newVal = document.getElementById("editBarcodeInput").value.trim().toUpperCase();
    if (!newVal) {
      showToast("Barcode cannot be empty.");
      return;
    }
    const { speed, reg } = this.getBarcodeArrays();
    if (type === "SPEED") {
      speed[index] = newVal;
      this.currentBatch.Speed_Barcodes = speed.join(", ");
    } else {
      reg[index] = newVal;
      this.currentBatch.Registered_Barcodes = reg.join(", ");
    }
    document.getElementById("editBarcodeModal").classList.add("hidden");
    this.editingBarcodeCtx = null;
    this.renderScannedBarcodes();
    showToast("Barcode updated");
  },

  deleteBarcodeEdit() {
    if (!this.editingBarcodeCtx) return;
    const { type, index } = this.editingBarcodeCtx;
    const { speed, reg } = this.getBarcodeArrays();
    if (type === "SPEED") {
      speed.splice(index, 1);
      this.currentBatch.Speed_Barcodes = speed.join(", ");
    } else {
      reg.splice(index, 1);
      this.currentBatch.Registered_Barcodes = reg.join(", ");
    }
    document.getElementById("editBarcodeModal").classList.add("hidden");
    this.editingBarcodeCtx = null;
    this.renderScannedBarcodes();
    showToast("Barcode removed");
  },

  // =========================================================
  // STRUCTURED 3-SECTION SOM DETAILED REPORT MODAL
  // =========================================================
  openReportModal(batchId) {
    const b = AppStore.batches.find(x => String(x.Batch_ID) === String(batchId));
    if (!b) return;
    this.inspectingBatchId = batchId;

    const pt = this.getProofTracking(b);
    const sent = this.isSentBatch(b);
    const statusLabel = b.Given_To_Tapal === "Yes" ? "Reported" : b.Given_To_Tapal === "Partial" ? "Partial" : sent ? "Sent" : "Logged";

    const fmtProofDetail = (item, noReason) => {
      if (item.status === "NA") return "Not Applicable (Ordinary Only)";
      if (item.status === "Yes") return `Received (${DateTimeHelper.formatShort(item.dt || b.Delivered_DateTime) || "—"})`;
      if (item.status === "Lost") return `Lost (${item.lostBy || "Unknown"}${item.lostDt ? ", " + DateTimeHelper.formatShort(item.lostDt) : ""})`;
      if (item.status === "No") return `Pending${noReason ? " — " + noReason : ""}`;
      return "—";
    };

    const fmtHandoverLine = (item) => {
      if (item.status === "NA") return "Not Applicable";
      if (!item.handedOver) return "Not handed over yet";
      return `${DateTimeHelper.formatShort(item.handoverDt || b.Given_DateTime) || "—"}${item.receiver ? " (" + item.receiver + ")" : ""}`;
    };

    const splitHandover = pt.rec.status !== "NA" && (
      (pt.som.handedOver !== pt.rec.handedOver) ||
      (pt.som.handedOver && pt.rec.handedOver && (pt.som.handoverDt !== pt.rec.handoverDt || pt.som.receiver !== pt.rec.receiver))
    );

    const notes = [
      b.PO_Comments ? `Posting: ${b.PO_Comments}` : "",
      b.Comments ? `Tapal: ${b.Comments}` : "",
      pt.som.status === "No" && b.SOM_No_Reason ? `SOM Pending: ${b.SOM_No_Reason}` : "",
      pt.rec.status === "No" && b.Receipt_No_Reason ? `Receipt Pending: ${b.Receipt_No_Reason}` : "",
      pt.som.status === "Lost" && pt.som.lostReason ? `SOM Lost (${pt.som.lostBy || "—"}): ${pt.som.lostReason}` : "",
      pt.rec.status === "Lost" && pt.rec.lostReason ? `Receipt Lost (${pt.rec.lostBy || "—"}): ${pt.rec.lostReason}` : "",
      b.Tapal_No_Reason ? `Tapal No Reason: ${b.Tapal_No_Reason}` : ""
    ].filter(Boolean);

    document.getElementById("postageReportBody").innerHTML = `
      <div class="report-hero">
        <div class="row-between">
          <span class="badge primary">✉️ Postage (SOM)</span>
          <span class="badge ${sent ? "online" : "offline"}">${statusLabel}</span>
        </div>
        <div class="report-hero-title">SOM #${b.SOM_Number} • ${b.Total_Articles || 0} Postage</div>
        <div class="small muted mt-6">Prepared: ${DateTimeHelper.formatShort(b.Received_DateTime) || "—"}</div>
      </div>

      <div class="report-section">
        <div class="report-section-title">1. Postage Breakdown</div>
        <div class="report-kv"><span class="report-kv-lbl">Speed Post</span><span class="report-kv-val">${b.Speed_Posts || 0}</span></div>
        <div class="report-kv"><span class="report-kv-lbl">R Parcel</span><span class="report-kv-val">${b.Registered_Parcels || 0}</span></div>
        <div class="report-kv"><span class="report-kv-lbl">Ordinary</span><span class="report-kv-val">${b.Ordinary_Posts || 0}</span></div>
        ${b.Speed_Barcodes ? `<div class="report-item-line small mt-6"><strong>Speed Barcodes:</strong><div class="mt-6">${this.renderTrackableBarcodesHTML(b.Speed_Barcodes)}</div></div>` : ""}
        ${b.Registered_Barcodes ? `<div class="report-item-line small mt-6"><strong>R Parcel Barcodes:</strong><div class="mt-6">${this.renderTrackableBarcodesHTML(b.Registered_Barcodes)}</div></div>` : ""}
      </div>

      <div class="report-section">
        <div class="report-section-title">2. Posting &amp; Proof Receipt</div>
        <div class="report-kv"><span class="report-kv-lbl">Counter</span><span class="report-kv-val">${b.Counter_Number || "—"}</span></div>
        <div class="report-kv"><span class="report-kv-lbl">Posting Date &amp; Time</span><span class="report-kv-val">${DateTimeHelper.formatShort(b.Delivered_DateTime) || "—"}</span></div>
        <div class="report-kv"><span class="report-kv-lbl">SOM Status</span><span class="report-kv-val">${fmtProofDetail(pt.som, b.SOM_No_Reason)}</span></div>
        <div class="report-kv"><span class="report-kv-lbl">Receipt Status</span><span class="report-kv-val">${fmtProofDetail(pt.rec, b.Receipt_No_Reason)}</span></div>
      </div>

      <div class="report-section">
        <div class="report-section-title">3. Tapal Handover</div>
        ${splitHandover
          ? `<div class="report-kv"><span class="report-kv-lbl">SOM Handover</span><span class="report-kv-val">${fmtHandoverLine(pt.som)}</span></div>
             <div class="report-kv"><span class="report-kv-lbl">Receipt Handover</span><span class="report-kv-val">${fmtHandoverLine(pt.rec)}</span></div>`
          : `<div class="report-kv"><span class="report-kv-lbl">Given to Tapal</span><span class="report-kv-val">${b.Given_To_Tapal || "—"}${b.Received_By_Name ? " (" + b.Received_By_Name + ")" : ""}</span></div>
             <div class="report-kv"><span class="report-kv-lbl">Reporting Time</span><span class="report-kv-val">${DateTimeHelper.formatShort(b.Given_DateTime) || "—"}</span></div>`
        }
      </div>

      ${notes.length ? `<div class="report-note-box">${notes.join("<br/>")}</div>` : ""}
    `;

    document.getElementById("postageEditWarningBox").classList.add("hidden");
    document.getElementById("postageDeleteWarningBox").classList.add("hidden");
    document.getElementById("postageReportFooter").classList.remove("hidden");
    document.getElementById("postageReportModal").classList.remove("hidden");
  },

  async deleteSingleBatch(batchId) {
    const b = AppStore.batches.find(x => String(x.Batch_ID) === String(batchId));
    if (!b) return;
    const pt = this.getProofTracking(b);
    pt._deleted = true;
    pt._deletedAt = DateTimeHelper.nowLocalISO();
    b.Proof_Tracking_JSON = JSON.stringify(pt);

    await AppStore.pushAction("saveBatch", b);
    this.renderHistory();
    this.renderSearchResults();
    if (typeof DeliveryModule !== "undefined") {
      DeliveryModule.renderActiveTasks();
      DeliveryModule.renderUnreportedTasks();
      DeliveryModule.renderHistory();
    }
    showToast(`SOM #${b.SOM_Number} moved to Recycle Bin`);
  },

  // =========================================================
  // SAVE STAGES WITH MINIMUM 1 POSTAGE & DUPLICATE SOM GUARD
  // =========================================================
  collectStage1() {
    const som = document.getElementById("pSomNumber").value.trim();
    if (!som) {
      showToast("Enter SOM Number.");
      return false;
    }

    const duplicate = AppStore.getActiveBatches().find(
      b => String(b.SOM_Number).trim().toLowerCase() === som.toLowerCase() &&
           String(b.Batch_ID) !== String(this.currentBatch.Batch_ID)
    );
    if (duplicate) {
      showToast(`SOM #${som} already exists! Use a unique SOM number.`);
      document.getElementById("pStage1AutoFields").classList.remove("hidden");
      document.getElementById("pSomNumber").focus();
      return false;
    }

    const s = Math.max(0, parseInt(document.getElementById("pSpeedPosts").value || "0", 10));
    const r = Math.max(0, parseInt(document.getElementById("pRegParcels").value || "0", 10));
    const o = Math.max(0, parseInt(document.getElementById("pOrdPosts").value || "0", 10));
    const total = s + r + o;

    if (total < 1) {
      showToast("Add at least 1 postage item before saving.");
      return false;
    }

    this.currentBatch.Received_DateTime = document.getElementById("pReceivedDT").value || DateTimeHelper.nowLocalISO();
    this.currentBatch.SOM_Number = som;
    this.currentBatch.Speed_Posts = s;
    this.currentBatch.Registered_Parcels = r;
    this.currentBatch.Ordinary_Posts = o;
    this.currentBatch.Total_Articles = total;
    return true;
  },

  collectStage2() {
    const somRec = this.getToggle("pSomRecGroup");
    const recRec = this.getToggle("pRecRecGroup");
    const somReason = document.getElementById("pSomNoReason").value.trim();
    const recReason = document.getElementById("pRecNoReason").value.trim();
    const somLostBy = this.getToggle("pSomLostByGroup");
    const somLostReason = document.getElementById("pSomLostReason").value.trim();
    const recLostBy = this.getToggle("pRecLostByGroup");
    const recLostReason = document.getElementById("pRecLostReason").value.trim();

    if (somRec === "No" && !somReason) {
      showToast("Enter reason why SOM is pending.");
      document.getElementById("pSomNoReason").focus();
      return false;
    }
    if (recRec === "No" && !recReason) {
      showToast("Enter reason why Receipt is pending.");
      document.getElementById("pRecNoReason").focus();
      return false;
    }
    if (somRec === "Lost" && !somLostReason) {
      showToast("Enter remarks for lost SOM.");
      document.getElementById("pSomLostReason").focus();
      return false;
    }
    if (recRec === "Lost" && !recLostReason) {
      showToast("Enter remarks for lost Receipt.");
      document.getElementById("pRecLostReason").focus();
      return false;
    }

    const postDT = document.getElementById("pDeliveredDT").value || DateTimeHelper.nowLocalISO();
    const pt = this.getProofTracking(this.currentBatch);

    pt.som.status = somRec;
    pt.som.dt = somRec === "Yes" ? (document.getElementById("pSomRecDT").value || postDT) : "";
    pt.som.lostBy = somRec === "Lost" ? (somLostBy || "Postal Staff") : "";
    pt.som.lostReason = somRec === "Lost" ? somLostReason : "";
    pt.som.lostDt = somRec === "Lost" ? (document.getElementById("pSomLostDT").value || DateTimeHelper.nowLocalISO()) : "";

    pt.rec.status = recRec;
    pt.rec.dt = recRec === "Yes" ? (document.getElementById("pRecRecDT").value || postDT) : "";
    pt.rec.lostBy = recRec === "Lost" ? (recLostBy || "Postal Staff") : "";
    pt.rec.lostReason = recRec === "Lost" ? recLostReason : "";
    pt.rec.lostDt = recRec === "Lost" ? (document.getElementById("pRecLostDT").value || DateTimeHelper.nowLocalISO()) : "";

    this.currentBatch.Counter_Number = document.getElementById("pCounterNumber").value.trim();
    this.currentBatch.SOM_Received = somRec;
    this.currentBatch.SOM_No_Reason = somRec === "No" ? somReason : "";
    this.currentBatch.Receipt_Received = recRec;
    this.currentBatch.Receipt_No_Reason = recRec === "No" ? recReason : "";
    this.currentBatch.Delivered_DateTime = postDT;
    this.currentBatch.PO_Comments = document.getElementById("pPoComments").value.trim();
    this.currentBatch.Proof_Tracking_JSON = JSON.stringify(pt);
    return true;
  },

  collectStage3() {
    const given = this.getToggle("pTapalGroup");
    const tapalReason = document.getElementById("pTapalNoReason").value.trim();
    const givenDT = document.getElementById("pGivenDT").value || DateTimeHelper.nowLocalISO();
    const receiver = document.getElementById("pReceivedBy").value.trim();
    const comments = document.getElementById("pComments").value.trim();

    if (!given) {
      showToast("Select Yes or No for Tapal handover.");
      return false;
    }

    if (given === "No" && !tapalReason) {
      showToast("Enter reason why not given to Tapal.");
      document.getElementById("pTapalNoReason").focus();
      return false;
    }

    const pt = this.getProofTracking(this.currentBatch);
    const recIsNA = pt.rec.status === "NA";
    const somReady = (pt.som.status === "Yes" || pt.som.status === "Lost") && !pt.som.handedOver;
    const recReady = (pt.rec.status === "Yes" || pt.rec.status === "Lost") && !pt.rec.handedOver;
    const somPending = !this.isProofResolved(pt.som.status);
    const recPending = !this.isProofResolved(pt.rec.status);

    if (given === "Yes") {
      if (!somReady && !recReady && (somPending || recPending)) {
        showToast("Mark SOM or Receipt as Received/Lost in Stage 2 first.");
        return false;
      }
      if ((somReady && recPending) || (recReady && somPending)) {
        const allowPartial = Boolean(document.getElementById("chkPartialHandover")?.checked);
        if (!allowPartial) {
          showToast("One item is still Pending. Tick 'Partial' handover or wait for both.");
          return false;
        }
      }

      if (somReady || (!pt.som.handedOver && this.isProofResolved(pt.som.status))) {
        pt.som.handedOver = true;
        pt.som.handoverDt = givenDT;
        pt.som.receiver = receiver;
      }
      if (recIsNA) {
        pt.rec.handedOver = true;
      } else if (recReady || (!pt.rec.handedOver && this.isProofResolved(pt.rec.status))) {
        pt.rec.handedOver = true;
        pt.rec.handoverDt = givenDT;
        pt.rec.receiver = receiver;
      }

      const bothDone = pt.som.handedOver && (pt.rec.handedOver || recIsNA);
      this.currentBatch.Given_To_Tapal = bothDone ? "Yes" : "Partial";
      this.currentBatch.Tapal_No_Reason = "";
    } else {
      this.currentBatch.Given_To_Tapal = (pt.som.handedOver || pt.rec.handedOver) ? "Partial" : "No";
      this.currentBatch.Tapal_No_Reason = tapalReason;
    }

    this.currentBatch.Given_DateTime = givenDT;
    this.currentBatch.Received_By_Name = receiver;
    this.currentBatch.Comments = comments;
    this.currentBatch.Proof_Tracking_JSON = JSON.stringify(pt);
    return true;
  },

  async saveStage(stageNum) {
    if (stageNum === 1 && !this.collectStage1()) return;
    if (stageNum === 2) {
      if (!this.currentBatch.SOM_Number && !this.collectStage1()) return;
      if (!this.collectStage2()) return;
    }
    if (stageNum === 3) {
      if (!this.currentBatch.SOM_Number && !this.collectStage1()) return;
      if (!this.collectStage3()) return;
    }

    this.upsertLocalBatch(this.currentBatch);
    this.updateStageSummaries();
    await AppStore.pushAction("saveBatch", this.currentBatch);
    const stageNames = { 1: "Preparation", 2: "Posting", 3: "Reporting" };
    showToast(`SOM #${this.currentBatch.SOM_Number} ${stageNames[stageNum]} Saved ✓`);

    if (typeof DeliveryModule !== "undefined") {
      DeliveryModule.renderActiveTasks();
      DeliveryModule.renderUnreportedTasks();
      DeliveryModule.renderHistory();
    }

    if (stageNum === 1) {
      this.collapseAllStages();
    } else if (stageNum === 2) {
      const pt = this.getProofTracking(this.currentBatch);
      const hasHandoverItem =
        (pt.som.status === "Yes" || pt.som.status === "Lost") ||
        (pt.rec.status === "Yes" || pt.rec.status === "Lost");
      if (hasHandoverItem) {
        this.openStage(3);
      } else {
        this.collapseAllStages();
      }
    } else {
      this.collapseAllStages();
    }
  },

  async saveAllStages() {
    if (!this.collectStage1()) return;
    if (!this.collectStage2()) return;
    if (!this.collectStage3()) return;

    this.upsertLocalBatch(this.currentBatch);
    this.updateStageSummaries();
    await AppStore.pushAction("saveBatch", this.currentBatch);
    if (typeof DeliveryModule !== "undefined") {
      DeliveryModule.renderActiveTasks();
      DeliveryModule.renderUnreportedTasks();
    }
    showToast(`SOM #${this.currentBatch.SOM_Number} Saved ✓`);
    this.collapseAllStages();
  },

  upsertLocalBatch(batchObj) {
    const idx = AppStore.batches.findIndex(b => String(b.Batch_ID) === String(batchObj.Batch_ID));
    if (idx !== -1) AppStore.batches[idx] = { ...batchObj };
    else AppStore.batches.unshift({ ...batchObj });
  },

  // =========================================================
  // SUMMARIES, CHIPS, SEARCH & POSTAGE HISTORY
  // =========================================================
  updateStageSummaries() {
    const b = this.currentBatch;
    document.getElementById("postageBannerTitle").textContent = `SOM #${b.SOM_Number || "—"}`;

    const s1Done = Boolean(b.SOM_Number && b.Received_DateTime && Number(b.Total_Articles) > 0);
    document.getElementById("pSummary1").textContent = s1Done
      ? `SOM #${b.SOM_Number} • ${b.Total_Articles} Postage (${DateTimeHelper.formatShort(b.Received_DateTime)})`
      : "Not saved yet";
    document.getElementById("pCard1").classList.toggle("completed", s1Done);

    const pt = this.getProofTracking(b);
    const s2Done = this.isSentBatch(b);
    document.getElementById("pSummary2").textContent = s2Done
      ? `Counter ${b.Counter_Number || "-"} • ${this.formatProofShortLabel(pt.som, "SOM")} | ${this.formatProofShortLabel(pt.rec, "Rec")}`
      : "Pending";
    document.getElementById("pCard2").classList.toggle("completed", s2Done && this.isBatchReadyForFullReport(b));

    const s3Done = b.Given_To_Tapal === "Yes";
    document.getElementById("pSummary3").textContent = b.Given_To_Tapal === "Partial"
      ? `Partial Handover • ${this.formatProofShortLabel(pt.som, "SOM")} | ${this.formatProofShortLabel(pt.rec, "Rec")}`
      : b.Given_To_Tapal
        ? `Tapal: ${b.Given_To_Tapal}${b.Received_By_Name ? " (" + b.Received_By_Name + ")" : ""}`
        : "Pending";
    document.getElementById("pCard3").classList.toggle("completed", s3Done);

    const badge = document.getElementById("postageStageBadge");
    if (s3Done) badge.textContent = "Reported";
    else if (b.Given_To_Tapal === "Partial") badge.textContent = "Partial";
    else if (s2Done) badge.textContent = "Sent";
    else if (s1Done) badge.textContent = "Logged";
    else badge.textContent = "Ready";
  },

  refreshLearnedChips() {
    const activeBatches = AppStore.getActiveBatches();
    const counters = AppStore.rankByFrequency(activeBatches.map(b => b.Counter_Number), CONFIG.DEFAULT_COUNTERS).slice(0, 8);
    const somReasons = AppStore.rankByFrequency(activeBatches.map(b => b.SOM_No_Reason), CONFIG.DEFAULT_SOM_NO_REASONS).slice(0, 8);
    const recReasons = AppStore.rankByFrequency(activeBatches.map(b => b.Receipt_No_Reason), CONFIG.DEFAULT_REC_NO_REASONS).slice(0, 8);
    const tapalReasons = AppStore.rankByFrequency(activeBatches.map(b => b.Tapal_No_Reason), CONFIG.DEFAULT_TAPAL_NO_REASONS).slice(0, 8);
    const staff = AppStore.rankByFrequency(activeBatches.map(b => b.Received_By_Name)).slice(0, 10);
    const poComments = AppStore.rankByFrequency(activeBatches.map(b => b.PO_Comments)).slice(0, 8);
    const comments = AppStore.rankByFrequency(activeBatches.map(b => b.Comments)).slice(0, 8);

    HybridDropdown.bindCombo("pCounterNumber", counters, { chipContainerId: "pCounterPills" });
    HybridDropdown.bindCombo("pSomNoReason", somReasons, { chipContainerId: "pSomNoChips" });
    HybridDropdown.bindCombo("pRecNoReason", recReasons, { chipContainerId: "pRecNoChips" });
    HybridDropdown.bindCombo("pTapalNoReason", tapalReasons, { chipContainerId: "pTapalNoChips" });
    HybridDropdown.bindCombo("pReceivedBy", staff, { chipContainerId: "pNameChips" });
    HybridDropdown.bindCombo("pPoComments", poComments, { chipContainerId: "pPoCommentChips" });
    HybridDropdown.bindCombo("pComments", comments, { chipContainerId: "pCommentChips" });
  },

  sortNewestFirst(arr) {
    return [...arr].sort((a, b) => {
      const ta = DateTimeHelper.timestampMs(a.Delivered_DateTime || a.Received_DateTime, a.Batch_ID);
      const tb = DateTimeHelper.timestampMs(b.Delivered_DateTime || b.Received_DateTime, b.Batch_ID);
      return tb - ta;
    });
  },

  renderSearchResults() {
    const q = document.getElementById("postageSearchInput").value.trim().toLowerCase();
    let results = this.sortNewestFirst(AppStore.getActiveBatches());

    if (this.searchFilter === "LOGGED") {
      results = results.filter(b => !this.isSentBatch(b));
    } else if (this.searchFilter === "SENT") {
      results = results.filter(b => this.isSentBatch(b));
    }

    if (q) {
      results = results.filter(b => {
        const hay = [
          b.SOM_Number, b.Speed_Barcodes, b.Registered_Barcodes,
          b.Received_By_Name, b.PO_Comments, b.Comments,
          b.SOM_No_Reason, b.Receipt_No_Reason, b.Tapal_No_Reason
        ].filter(Boolean).join(" ").toLowerCase();
        return hay.includes(q);
      });
    }

    const wrap = document.getElementById("postageSearchResults");
    if (!results.length) {
      wrap.innerHTML = `<div class="card muted small">No matching SOM or barcode found.</div>`;
      return;
    }

    wrap.innerHTML = results.slice(0, 25).map(b => this.buildBatchCardHTML(b)).join("");
  },

  renderHistory() {
    let list = this.sortNewestFirst(AppStore.getActiveBatches());
    if (this.historyFilter === "LOGGED") list = list.filter(b => !this.isSentBatch(b));
    if (this.historyFilter === "SENT") list = list.filter(b => this.isSentBatch(b));

    const wrap = document.getElementById("postageHistoryList");
    if (!list.length) {
      wrap.innerHTML = `<div class="card muted small">No SOM records yet.</div>`;
      return;
    }

    wrap.innerHTML = list.slice(0, 25).map(b => this.buildBatchCardHTML(b)).join("");
  },

  buildBatchCardHTML(b) {
    const pt = this.getProofTracking(b);
    const sent = this.isSentBatch(b);
    const statusLbl = b.Given_To_Tapal === "Yes" ? "Reported" : b.Given_To_Tapal === "Partial" ? "Partial" : sent ? "Sent" : "Logged";
    const codes = [b.Speed_Barcodes, b.Registered_Barcodes].filter(Boolean).join(", ");
    const issues = [
      pt.som.status === "No" ? `SOM Pending: ${b.SOM_No_Reason || "Awaiting PO"}` : "",
      pt.rec.status === "No" ? `Receipt Pending: ${b.Receipt_No_Reason || "Awaiting PO"}` : "",
      pt.som.status === "Lost" ? `SOM Lost (${pt.som.lostBy || "—"}): ${pt.som.lostReason || ""}` : "",
      pt.rec.status === "Lost" ? `Receipt Lost (${pt.rec.lostBy || "—"}): ${pt.rec.lostReason || ""}` : "",
      b.Given_To_Tapal === "No" ? `Tapal No: ${b.Tapal_No_Reason}` : ""
    ].filter(Boolean);

    // Show Delivery/Posting time when status is Sent; Preparation time when status is Logged
    const displayDT = sent
      ? DateTimeHelper.formatShort(b.Delivered_DateTime || b.Received_DateTime)
      : DateTimeHelper.formatShort(b.Received_DateTime);

    return `
      <div class="history-item">
        <div class="row-between">
          <strong>SOM #${b.SOM_Number} • ${b.Total_Articles || 0} Postage</strong>
          <div class="row-gap">
            <span class="badge ${sent ? "online" : "offline"}">${statusLbl}</span>
            <button type="button" class="btn-mini accent" data-inspect-pbatch="${b.Batch_ID}">View</button>
          </div>
        </div>
        <div class="small muted mt-6">
          Speed: ${b.Speed_Posts || 0} | R Parcel: ${b.Registered_Parcels || 0} | Ordinary: ${b.Ordinary_Posts || 0} • ${displayDT}
        </div>
        ${sent ? `<div class="small muted mt-6">${this.formatProofShortLabel(pt.som, "SOM")} • ${this.formatProofShortLabel(pt.rec, "Receipt")}</div>` : ""}
        ${codes ? `<div class="small mt-6">${this.renderTrackableBarcodesHTML(codes)}</div>` : ""}
        ${b.Received_By_Name ? `<div class="small muted mt-6">Tapal Receiver: <strong>${b.Received_By_Name}</strong></div>` : ""}
        ${issues.map(i => `<span class="exception-pill">${i}</span>`).join(" ")}
      </div>`;
  },

  setToggle(groupId, val) {
    document.querySelectorAll(`#${groupId} button`).forEach(b => b.classList.toggle("selected", b.dataset.val === val));
  },

  getToggle(groupId) {
    const sel = document.querySelector(`#${groupId} button.selected`);
    return sel ? sel.dataset.val : "";
  },

  bindEvents() {
    document.querySelectorAll("[data-psub]").forEach(btn => {
      btn.addEventListener("click", () => this.switchSubView(btn.dataset.psub));
    });

    document.querySelectorAll("[data-pstage]").forEach(hdr => {
      hdr.addEventListener("click", () => {
        const n = parseInt(hdr.dataset.pstage, 10);
        const body = document.getElementById(`pBody${n}`);
        if (!body.classList.contains("collapsed")) {
          this.collapseAllStages();
        } else {
          this.openStage(n);
        }
      });
    });

    document.getElementById("btnNewBatch").addEventListener("click", () => {
      this.startNewEntry(true);
      this.openStage(1);
    });

    document.getElementById("btnSomPlus").addEventListener("click", () => {
      const inp = document.getElementById("pSomNumber");
      const m = String(inp.value || "100").trim().match(/^(.*?)(\d+)$/);
      inp.value = m ? `${m[1]}${parseInt(m[2], 10) + 1}` : "101";
      document.getElementById("postageBannerTitle").textContent = `SOM #${inp.value}`;
      this.updateAutoLabels();
    });
    document.getElementById("btnSomMinus").addEventListener("click", () => {
      const inp = document.getElementById("pSomNumber");
      const m = String(inp.value || "101").trim().match(/^(.*?)(\d+)$/);
      if (m && parseInt(m[2], 10) > 1) inp.value = `${m[1]}${parseInt(m[2], 10) - 1}`;
      document.getElementById("postageBannerTitle").textContent = `SOM #${inp.value}`;
      this.updateAutoLabels();
    });
    document.getElementById("pSomNumber").addEventListener("input", (e) => {
      document.getElementById("postageBannerTitle").textContent = `SOM #${e.target.value || "—"}`;
      this.updateAutoLabels();
    });
    ["pReceivedDT", "pDeliveredDT", "pSomRecDT", "pRecRecDT", "pGivenDT"].forEach(id => {
      const el = document.getElementById(id);
      if (el) el.addEventListener("change", () => this.updateAutoLabels());
    });

    document.querySelectorAll("[data-count-target]").forEach(btn => {
      btn.addEventListener("click", () => {
        const inp = document.getElementById(btn.dataset.countTarget);
        const next = Math.max(0, parseInt(inp.value || "0", 10) + parseInt(btn.dataset.delta, 10));
        inp.value = next;
        this.recalcTotal();
      });
    });
    ["pSpeedPosts", "pRegParcels", "pOrdPosts"].forEach(id => {
      document.getElementById(id).addEventListener("input", () => this.recalcTotal());
    });

    document.getElementById("btnScanBarcodes").addEventListener("click", () => {
      this.openBarcodeScanner();
    });

    const lomagInp = document.getElementById("lomagFileInput");
    document.getElementById("btnImportLoMag").addEventListener("click", () => {
      lomagInp.value = "";
      lomagInp.click();
    });
    lomagInp.addEventListener("change", (e) => {
      if (e.target.files && e.target.files[0]) {
        this.handleLoMagFileImport(e.target.files[0]);
      }
    });

    const addManualAndRepeat = () => {
      const inp = document.getElementById("manualBarcodeText");
      const type = document.getElementById("manualBarcodeType").value;
      const entered = inp.value.trim().toUpperCase();
      if (this.addBarcodeToCurrentBatch(entered, type)) {
        this.keepPreviousBarcodeInInput(entered);
      }
    };

    document.getElementById("btnAddManualBarcode").addEventListener("click", addManualAndRepeat);
    document.getElementById("manualBarcodeText").addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        addManualAndRepeat();
      }
    });

    document.getElementById("manualBarcodeText").addEventListener("paste", (e) => {
      const pasted = (e.clipboardData || window.clipboardData).getData("text");
      const codes = pasted.toUpperCase().match(/[A-Z]{2}\d{9}IN/g);
      if (codes && codes.length > 1) {
        e.preventDefault();
        let added = 0;
        codes.forEach(code => {
          if (this.addBarcodeToCurrentBatch(code, "AUTO", true)) added++;
        });
        this.keepPreviousBarcodeInInput(codes[codes.length - 1]);
        if (added > 0) showToast(`Added ${added} barcode(s)`);
      }
    });

    document.getElementById("btnBothProofRecNow")?.addEventListener("click", () => {
      const postDT = document.getElementById("pDeliveredDT").value || DateTimeHelper.nowLocalISO();
      this.setToggle("pSomRecGroup", "Yes");
      document.getElementById("pSomRecDT").value = postDT;
      this.applyProofStatusUI("som", "Yes", false);
      if (this.isOrdinaryOnlyBatch()) {
        this.setToggle("pRecRecGroup", "NA");
        this.applyProofStatusUI("rec", "NA", false);
        showToast("SOM marked Received (Receipt: N/A) ✓");
      } else {
        this.setToggle("pRecRecGroup", "Yes");
        document.getElementById("pRecRecDT").value = postDT;
        this.applyProofStatusUI("rec", "Yes", false);
        showToast("Both SOM & Receipt marked Received ✓");
      }
    });

    document.getElementById("btnRecMarkLost")?.addEventListener("click", () => {
      const cur = this.getToggle("pRecRecGroup");
      if (cur === "Lost") {
        const fallback = this.isOrdinaryOnlyBatch() ? "NA" : "";
        this.setToggle("pRecRecGroup", fallback);
        this.applyProofStatusUI("rec", fallback, false);
      } else {
        this.setToggle("pRecRecGroup", "Lost");
        this.applyProofStatusUI("rec", "Lost", true);
      }
    });

    document.querySelectorAll("#pSomRecGroup button").forEach(btn => {
      btn.addEventListener("click", () => {
        this.setToggle("pSomRecGroup", btn.dataset.val);
        this.applyProofStatusUI("som", btn.dataset.val, true);
      });
    });
    document.querySelectorAll("#pRecRecGroup button").forEach(btn => {
      btn.addEventListener("click", () => {
        this.setToggle("pRecRecGroup", btn.dataset.val);
        this.applyProofStatusUI("rec", btn.dataset.val, true);
      });
    });
    document.querySelectorAll("#pSomLostByGroup button").forEach(btn => {
      btn.addEventListener("click", () => this.setToggle("pSomLostByGroup", btn.dataset.val));
    });
    document.querySelectorAll("#pRecLostByGroup button").forEach(btn => {
      btn.addEventListener("click", () => this.setToggle("pRecLostByGroup", btn.dataset.val));
    });
    document.getElementById("chkPartialHandover")?.addEventListener("change", () => {
      this.refreshStage3ProofUI();
    });
    document.querySelectorAll("#pTapalGroup button").forEach(btn => {
      btn.addEventListener("click", () => {
        this.setToggle("pTapalGroup", btn.dataset.val);
        document.getElementById("pTapalNoBox").classList.toggle("hidden", btn.dataset.val !== "No");
      });
    });

    document.querySelectorAll("[data-save-pstage]").forEach(btn => {
      btn.addEventListener("click", () => this.saveStage(parseInt(btn.dataset.savePstage, 10)));
    });
    document.getElementById("btnSaveAllPostage").addEventListener("click", () => this.saveAllStages());

    document.getElementById("view-postage").addEventListener("pointerdown", (e) => {
      if (e.target.dataset.pfill) {
        e.preventDefault();
        document.getElementById(e.target.dataset.pfill).value = e.target.dataset.pval;
        this.refreshLearnedChips();
      }
    });

    document.getElementById("view-postage").addEventListener("click", (e) => {
      if (e.target.dataset.toggleEdit) {
        document.getElementById(e.target.dataset.toggleEdit).classList.toggle("hidden");
        this.updateAutoLabels();
      }
      if (e.target.dataset.editBtype) {
        this.openBarcodeEditModal(e.target.dataset.editBtype, parseInt(e.target.dataset.editBidx, 10));
      }
      if (e.target.dataset.trackBarcode) {
        this.trackIndiaPostBarcode(e.target.dataset.trackBarcode);
        return;
      }
      if (e.target.dataset.stepDt || e.target.dataset.nowDt) {
        setTimeout(() => this.updateAutoLabels(), 0);
      }
      if (e.target.dataset.inspectPbatch) {
        this.openReportModal(e.target.dataset.inspectPbatch);
      }
      if (e.target.dataset.kw) {
        document.querySelectorAll("[data-kw]").forEach(b => b.classList.remove("active-filter"));
        e.target.classList.add("active-filter");
        this.searchFilter = e.target.dataset.kw;
        this.renderSearchResults();
      }
      if (e.target.dataset.pfilter) {
        document.querySelectorAll("[data-pfilter]").forEach(b => b.classList.remove("active-filter"));
        e.target.classList.add("active-filter");
        this.historyFilter = e.target.dataset.pfilter;
        this.renderHistory();
      }
    });

    document.getElementById("postageReportBody").addEventListener("click", (e) => {
      if (e.target.dataset.trackBarcode) {
        this.trackIndiaPostBarcode(e.target.dataset.trackBarcode);
      }
    });
    document.getElementById("btnClosePostageReport").addEventListener("click", () => document.getElementById("postageReportModal").classList.add("hidden"));
    document.getElementById("btnClosePostageReport2").addEventListener("click", () => document.getElementById("postageReportModal").classList.add("hidden"));
    document.getElementById("btnRequestEditPostage").addEventListener("click", () => {
      document.getElementById("postageEditWarningBox").classList.remove("hidden");
      document.getElementById("postageDeleteWarningBox").classList.add("hidden");
      document.getElementById("postageReportFooter").classList.add("hidden");
    });
    document.getElementById("btnCancelPostageEditWarn").addEventListener("click", () => {
      document.getElementById("postageEditWarningBox").classList.add("hidden");
      document.getElementById("postageReportFooter").classList.remove("hidden");
    });
    document.getElementById("btnConfirmUnlockPostageEdit").addEventListener("click", () => {
      document.getElementById("postageReportModal").classList.add("hidden");
      if (this.inspectingBatchId) this.loadBatch(this.inspectingBatchId, 1);
      showToast("Unlocked for editing");
    });
    document.getElementById("btnRequestDeletePostage").addEventListener("click", () => {
      document.getElementById("postageDeleteWarningBox").classList.remove("hidden");
      document.getElementById("postageEditWarningBox").classList.add("hidden");
      document.getElementById("postageReportFooter").classList.add("hidden");
    });
    document.getElementById("btnCancelPostageDeleteWarn").addEventListener("click", () => {
      document.getElementById("postageDeleteWarningBox").classList.add("hidden");
      document.getElementById("postageReportFooter").classList.remove("hidden");
    });
    document.getElementById("btnConfirmDeletePostage").addEventListener("click", async () => {
      document.getElementById("postageReportModal").classList.add("hidden");
      if (this.inspectingBatchId) {
        await this.deleteSingleBatch(this.inspectingBatchId);
        this.inspectingBatchId = null;
      }
    });

    document.getElementById("btnReplaceBarcodeSave").addEventListener("click", () => this.saveBarcodeEdit());
    document.getElementById("btnDeleteBarcodeConfirm").addEventListener("click", () => this.deleteBarcodeEdit());
    document.getElementById("btnCancelBarcodeEdit").addEventListener("click", () => {
      document.getElementById("editBarcodeModal").classList.add("hidden");
      this.editingBarcodeCtx = null;
    });

    document.getElementById("postageSearchInput").addEventListener("input", () => this.renderSearchResults());
    document.getElementById("btnClearSearch").addEventListener("click", () => {
      document.getElementById("postageSearchInput").value = "";
      this.renderSearchResults();
    });
  }
};

document.addEventListener("DOMContentLoaded", () => PostageModule.init());
