Object.assign(AddressModule, {

  // =========================================================
  // MULTIPLE NAMED PRINT BATCHES & PER-LABEL POSTAGE TYPE
  // =========================================================
  createNewPrintBatch() {
    const name = prompt("Enter a name for the new Print Batch:", `Batch ${this.printBatches.length + 1}`);
    if (!name || !name.trim()) return;
    const chk = this.validateTextField(name, { label: "Print Batch Name", required: true, minLen: 1, maxLen: 60 });
    if (!chk.ok) { showToast(chk.error); return; }
    const newBatch = {
      id: "PB-" + Date.now(),
      name: chk.value,
      createdAt: DateTimeHelper.nowLocalISO(),
      items: []
    };
    this.printBatches.unshift(newBatch);
    this.activePrintBatchId = newBatch.id;
    this.checkedQueueKeys.clear();
    this.savePrintBatchesState();
    this.renderDirectory();
    this.renderQueue();
    showToast(`Created "${newBatch.name}" ✓`);
  },

  renameCurrentPrintBatch() {
    const activeBatch = this.getActivePrintBatch();
    if (!activeBatch) return;
    const newName = prompt("Rename Print Batch:", activeBatch.name);
    if (!newName || !newName.trim()) return;
    const chk = this.validateTextField(newName, { label: "Print Batch Name", required: true, minLen: 1, maxLen: 60 });
    if (!chk.ok) { showToast(chk.error); return; }
    activeBatch.name = chk.value;
    this.savePrintBatchesState();
    this.renderQueue();
    showToast(`Renamed to "${activeBatch.name}" ✓`);
  },

  addToQueue(addrObj, customDesig = "", silent = false) {
    const activeBatch = this.getActivePrintBatch();
    if (!activeBatch) return;
    const profile = this.getContactProfile(addrObj);
    const qKey = "Q-" + Date.now() + "-" + Math.random().toString(36).slice(2, 6);
    const entry = {
      ...addrObj,
      _qKey: qKey,
      Recipient_Designation: customDesig || (profile.hasDesignation ? (addrObj.Designation || "") : ""),
      Postage_Type: addrObj.Postage_Type || ""
    };
    activeBatch.items.push(entry);
    this.checkedQueueKeys.add(qKey);
    this.savePrintBatchesState();
    if (!silent) {
      this.renderDirectory();
      this.renderQueue();
    }
  },

  removeOneFromPrintQueue(code) {
    const activeBatch = this.getActivePrintBatch();
    if (!activeBatch) return;
    for (let i = activeBatch.items.length - 1; i >= 0; i--) {
      if (String(activeBatch.items[i].Code) === String(code)) {
        const removed = activeBatch.items[i];
        activeBatch.items.splice(i, 1);
        this.checkedQueueKeys.delete(removed._qKey);
        this.savePrintBatchesState();
        this.renderDirectory();
        this.renderQueue();
        break;
      }
    }
  },

  renderQueue() {
    this.updateBadges();
    const batchSel = document.getElementById("printBatchSelector");
    if (batchSel) {
      batchSel.innerHTML = this.printBatches.map(b =>
        `<option value="${this.escapeHTML(b.id)}" ${b.id === this.activePrintBatchId ? "selected" : ""}>${this.escapeHTML(b.name)} (${b.items.length})</option>`
      ).join("");
    }

    const activeBatch = this.getActivePrintBatch();
    const items = activeBatch ? activeBatch.items : [];

    const desigs = AppStore.rankByFrequency(
      items.map(q => q.Recipient_Designation),
      CONFIG.DEFAULT_DESIGNATIONS
    ).slice(0, 6);

    document.getElementById("bulkDesigPills").innerHTML = desigs.map(d =>
      `<button type="button" class="smart-chip" data-pick-desig="${this.escapeHTML(d)}">${this.escapeHTML(d)}</button>`
    ).join("");

    const masterPrintChk = document.getElementById("chkSelectAllPrint");
    if (masterPrintChk) {
      masterPrintChk.checked = items.length > 0 && items.every(q => this.checkedQueueKeys.has(q._qKey));
    }

    const wrap = document.getElementById("dispatchQueueList");
    if (!items.length) {
      wrap.innerHTML = `<div class="card muted small"><strong>${this.escapeHTML(activeBatch ? activeBatch.name : "Print batch")}</strong> is empty. Select contacts in Directory and tap <strong>🖨️ + Print</strong>, or tap <strong>+ New Address</strong> above.</div>`;
      return;
    }

    wrap.innerHTML = items.map((item, idx) => {
      const checked = this.checkedQueueKeys.has(item._qKey);
      const pType = item.Postage_Type || "";
      const safeQKey = this.escapeHTML(item._qKey);
      return `
        <div class="history-item ${checked ? "checked" : ""}">
          <div class="row-between">
            <label class="row-gap" style="margin:0; cursor:pointer; flex:1; min-width:0;">
              <input type="checkbox" data-qchk="${safeQKey}" ${checked ? "checked" : ""} style="width:18px; height:18px; flex-shrink:0;" />
              <div style="min-width:0;">
                <strong style="display:block; overflow:hidden; text-overflow:ellipsis; white-space:nowrap;">${idx + 1}. ${this.escapeHTML(item.School)}</strong>
                <div class="small muted">${this.escapeHTML(item.District || "")} ${item.PIN ? "• PIN: " + this.escapeHTML(item.PIN) : ""}</div>
              </div>
            </label>
            <button type="button" class="btn-mini" data-rm-q="${safeQKey}" title="Remove from batch">×</button>
          </div>
          <div class="row-gap mt-8">
            <input type="text" class="q-desig-input" data-qdesig="${safeQKey}" value="${this.escapeHTML(item.Recipient_Designation || "")}" maxlength="80" placeholder="To: (Designation)" style="flex:1.4; min-width:0;" />
            <select data-qptype="${safeQKey}" style="flex:1; min-width:0; font-size:0.78rem; padding:7px 6px;">
              <option value="" ${pType === "" ? "selected" : ""}>Postage: None</option>
              <option value="SPEED POST" ${pType === "SPEED POST" ? "selected" : ""}>SPEED POST</option>
              <option value="REGISTERED PARCEL" ${pType === "REGISTERED PARCEL" ? "selected" : ""}>REGISTERED PARCEL</option>
              <option value="ORDINARY" ${pType === "ORDINARY" ? "selected" : ""}>ORDINARY</option>
              <option value="BOOK POST" ${pType === "BOOK POST" ? "selected" : ""}>BOOK POST</option>
            </select>
          </div>
        </div>`;
    }).join("");
  },

  // =========================================================
  // LARGE-FONT READER
  // =========================================================
  openLargeReader(items, startIndex = 0) {
    if (!items.length) {
      showToast("No addresses to display.");
      return;
    }
    this.largeList = items;
    this.largeIdx = startIndex;
    this.renderLargeReaderCard();
    document.getElementById("largeReaderModal").classList.remove("hidden");
  },

  renderLargeReaderCard() {
    const item = this.largeList[this.largeIdx];
    const profile = this.getContactProfile(item);
    document.getElementById("largeReaderIndex").textContent = `${this.largeIdx + 1} of ${this.largeList.length}`;
    const body = document.getElementById("largeReaderBody");
    body.style.fontSize = `${this.largeFontSize}px`;

    const desig = item.Recipient_Designation || (profile.hasDesignation ? (item.Designation || "") : "");
    const lines = [
      desig ? `To: ${desig}` : "",
      ...this.formatAddressLines(item)
    ].filter(Boolean);

    body.innerHTML = lines.map((l, i) =>
      `<div style="${i === 0 ? "font-weight:800; color:#0f4c81;" : ""}">${this.escapeHTML(l)}</div>`
    ).join("");
  },

  // =========================================================
  // PER-FORMAT SHEET POSITION MEMORY & PER-PAGE A4 RENDERING
  // =========================================================
  getFormatCapacity(format) {
    const capMap = { "grid-2x4": 8, "grid-2x5": 10, "grid-3x7": 21 };
    return capMap[format] || 10;
  },

  getFormatSheetMemory() {
    try {
      const raw = JSON.parse(localStorage.getItem("tapal_sheet_memory_v2") || "null");
      if (raw && typeof raw === "object") {
        return {
          lastUsedFormat: raw.lastUsedFormat || "grid-2x5",
          formats: raw.formats || {}
        };
      }
    } catch (e) {}
    return { lastUsedFormat: "grid-2x5", formats: {} };
  },

  saveFormatSheetMemory(format, nextSlot) {
    const mem = this.getFormatSheetMemory();
    const maxCap = this.getFormatCapacity(format);
    const normalizedNext = nextSlot > maxCap ? 1 : Math.max(1, nextSlot);
    mem.lastUsedFormat = format;
    mem.formats[format] = {
      nextSlot: normalizedNext,
      updatedAt: DateTimeHelper.nowLocalISO()
    };
    localStorage.setItem("tapal_sheet_memory_v2", JSON.stringify(mem));
  },

  syncFormatSlotControls(format) {
    const maxCap = this.getFormatCapacity(format);
    const slotSel = document.getElementById("labelStartSlot");

    Array.from(slotSel.options).forEach(opt => {
      const val = parseInt(opt.value, 10);
      opt.hidden = val > maxCap;
      opt.disabled = val > maxCap;
    });

    const mem = this.getFormatSheetMemory();
    const fmtState = mem.formats[format];
    const savedNext = fmtState && fmtState.nextSlot >= 1 && fmtState.nextSlot <= maxCap ? fmtState.nextSlot : 1;
    slotSel.value = String(savedNext);

    const banner = document.getElementById("sheetResumeBanner");
    if (savedNext > 1) {
      banner.innerHTML = `Resumed this format at <strong>Label ${savedNext}</strong> (${savedNext - 1} used) — <button type="button" id="btnResetSheetSlot1" class="btn-mini" style="padding:2px 6px;">Reset to Label 1</button>`;
      banner.classList.remove("hidden");
    } else {
      banner.classList.add("hidden");
    }
  },

  openPrintPreview(items) {
    if (!items.length) {
      showToast("Add at least 1 contact to print.");
      return;
    }
    this.largeList = items;

    if (!this.savedDocTitle) this.savedDocTitle = document.title || "VHSE Tapal Suite";
    document.title = `Address_Labels_${this.getTimestampFileSlug()}`;

    const mem = this.getFormatSheetMemory();
    const gridSel = document.getElementById("labelGridSelect");
    gridSel.value = mem.lastUsedFormat || "grid-2x5";
    this.syncFormatSlotControls(gridSel.value);

    document.getElementById("printPreviewModal").classList.remove("hidden");
    this.renderPrintSheet();
  },

  closePrintPreview() {
    document.getElementById("printPreviewModal").classList.add("hidden");
    document.title = this.savedDocTitle || "VHSE Tapal Suite";
  },

  buildStickerLines(item, showCode, compactMode = false) {
    const profile = this.getContactProfile(item);
    const codeStr = String(item.Code || "");
    const isCustomCode = codeStr.startsWith("CUSTOM-") || codeStr.startsWith("CNT-");
    const codeText = (showCode && profile.hasCode && item.Code && !isCustomCode) ? ` (${item.Code})` : "";
    const schoolWithCode = `${item.School || ""}${codeText}`;
    const desig = item.Recipient_Designation || (profile.hasDesignation ? (item.Designation || "") : "");

    const statePin = [item.State && item.State !== "Kerala" ? item.State : "", item.PIN ? `PIN: ${item.PIN}` : ""].filter(Boolean).join(" - ");
    const cLine = item.Country && item.Country.toLowerCase() !== "india" ? item.Country : "";

    if (!compactMode) {
      return [desig, schoolWithCode, item.Address_Line_1, item.Address_Line_2, item.District, statePin, cLine].filter(Boolean);
    }

    const streetCombined = [item.Address_Line_1, item.Address_Line_2].filter(Boolean).join(", ");
    const locCombined = [item.District, statePin, cLine].filter(Boolean).join(", ");
    return [desig, schoolWithCode, streetCombined, locCombined].filter(Boolean);
  },

  renderPrintSheet() {
    const container = document.getElementById("printableSheet");
    const gridClass = document.getElementById("labelGridSelect").value;
    const maxCap = this.getFormatCapacity(gridClass);
    const startSlot = Math.min(maxCap, Math.max(1, parseInt(document.getElementById("labelStartSlot").value || "1", 10)));
    const globalTagMode = document.getElementById("labelTagSelect").value;
    const showCode = document.getElementById("chkShowCodeOnLabel").checked;
    const cutMarksOn = document.getElementById("chkShowCutMarks").checked;

    const allSlots = [];
    for (let s = 1; s < startSlot; s++) {
      allSlots.push({ type: "empty" });
    }
    this.largeList.forEach((item, idx) => {
      allSlots.push({ type: "label", item, idx });
    });

    const pages = [];
    for (let p = 0; p < allSlots.length; p += maxCap) {
      const slice = allSlots.slice(p, p + maxCap);
      while (slice.length < maxCap) {
        slice.push({ type: "empty" });
      }
      pages.push(slice);
    }

    container.innerHTML = pages.map(pageSlots => {
      const cellsHTML = pageSlots.map(slot => {
        if (slot.type === "empty") {
          return `<div class="sticker-cell empty"></div>`;
        }
        const { item, idx } = slot;
        const lines = this.buildStickerLines(item, showCode, false);
        const effectiveTag = globalTagMode === "PER_LABEL" ? (item.Postage_Type || "") : globalTagMode;
        return `
          <div class="sticker-cell" data-sticker-idx="${idx}">
            ${effectiveTag ? `<div class="sticker-tag">${this.escapeHTML(effectiveTag)}</div>` : ""}
            <div class="sticker-to-word">To</div>
            <div class="sticker-indented-body">
              ${lines.map(l => `<div>${this.escapeHTML(l)}</div>`).join("")}
            </div>
          </div>
        `;
      }).join("");

      return `<div class="a4-sheet-page ${gridClass} ${cutMarksOn ? "cut-marks-on" : "cut-marks-off"}">${cellsHTML}</div>`;
    }).join("");

    let adjustedCount = 0;
    container.querySelectorAll(".sticker-cell[data-sticker-idx]").forEach(cell => {
      const idx = parseInt(cell.dataset.stickerIdx, 10);
      const item = this.largeList[idx];
      if (!item) return;

      if (cell.scrollHeight > cell.clientHeight + 1) {
        const compactedLines = this.buildStickerLines(item, showCode, true);
        const bodyEl = cell.querySelector(".sticker-indented-body");
        if (bodyEl) {
          bodyEl.innerHTML = compactedLines.map(l => `<div>${this.escapeHTML(l)}</div>`).join("");
          cell.classList.add("auto-compacted");
          adjustedCount++;
        }
      }

      if (cell.scrollHeight > cell.clientHeight + 1) {
        let currentPx = parseFloat(window.getComputedStyle(cell).fontSize) || 14;
        while (cell.scrollHeight > cell.clientHeight + 1 && currentPx > 8.5) {
          currentPx -= 0.75;
          cell.style.fontSize = `${currentPx}px`;
          cell.style.lineHeight = "1.22";
        }
        cell.classList.remove("auto-compacted");
        cell.classList.add("auto-shrunk");
      }
    });

    const pageNote = pages.length > 1 ? ` • ${pages.length} A4 pages` : "";
    const fitNote = adjustedCount ? ` • ${adjustedCount} long address auto-fitted` : "";
    document.getElementById("printSummaryLabel").textContent = `${this.largeList.length} label(s) • From Label ${startSlot}${pageNote}${fitNote}`;
  },

  triggerLabelPrintWithFilename() {
    const gridClass = document.getElementById("labelGridSelect").value;
    const maxCap = this.getFormatCapacity(gridClass);
    const startSlot = Math.min(maxCap, Math.max(1, parseInt(document.getElementById("labelStartSlot").value || "1", 10)));
    const totalUsed = (startSlot - 1) + this.largeList.length;
    const remainderOnLastSheet = totalUsed % maxCap;
    const nextSlot = remainderOnLastSheet === 0 ? 1 : (remainderOnLastSheet + 1);
    this.saveFormatSheetMemory(gridClass, nextSlot);

    document.title = `Address_Labels_${this.getTimestampFileSlug()}`;
    window.print();
  }

});
