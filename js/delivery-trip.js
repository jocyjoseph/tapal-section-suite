Object.assign(DeliveryModule, {

  // =========================================================
  // SMART CONTACT MATCHING, GATE PINS & NAVIGATION ENGINE
  // =========================================================
  saveActiveTripState() {
    if (this.activeTrip) localStorage.setItem("tapal_active_trip_v1", JSON.stringify(this.activeTrip));
    else localStorage.removeItem("tapal_active_trip_v1");
  },

  getRejectedMatchMap() {
    try {
      const raw = JSON.parse(localStorage.getItem("tapal_trip_rejected_matches_v1") || "null");
      if (raw && typeof raw === "object") return raw;
    } catch (e) {}
    return {};
  },

  saveRejectedMatchMap(map) {
    localStorage.setItem("tapal_trip_rejected_matches_v1", JSON.stringify(map));
  },

  isMatchRejected(officeName, contactCode) {
    const key = String(officeName || "").trim().toLowerCase();
    const code = String(contactCode || "").trim();
    if (!key || !code) return false;
    const map = this.getRejectedMatchMap();
    return Array.isArray(map[key]) && map[key].includes(code);
  },

  recordRejectedMatch(officeName, contactCode) {
    const key = String(officeName || "").trim().toLowerCase();
    const code = String(contactCode || "").trim();
    if (!key || !code) return;
    const map = this.getRejectedMatchMap();
    if (!Array.isArray(map[key])) map[key] = [];
    if (!map[key].includes(code)) map[key].push(code);
    this.saveRejectedMatchMap(map);
  },

  tokenizeOfficeName(str) {
    const stopWords = new Set(["the", "of", "and", "office", "dept", "department", "directorate", "govt", "government", "kerala", "section", "wing", "to"]);
    return String(str || "")
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, " ")
      .split(/\s+/)
      .filter(w => w.length >= 2 && !stopWords.has(w))
      .map(w => w.replace(/(ant|ing|al|s)$/, ""));
  },

  resolveOfficeMatch(officeName) {
    const raw = String(officeName || "").trim();
    if (!raw) return { addressQuery: "", phone: "", coords: "", matchedContact: null, suggestedContact: null };

    const lower = raw.toLowerCase();
    const list = (typeof AppStore !== "undefined" && Array.isArray(AppStore.addresses)) ? AppStore.addresses : [];
    const pinStore = typeof AddressModule !== "undefined" ? AddressModule.getGatePinStore() : { byCode: {}, byName: {}, aliases: {} };

    let matched = null;
    let suggested = null;

    // 1. Check remembered alias link first (explicitly approved by user)
    const aliasCode = pinStore.aliases ? pinStore.aliases[lower] : "";
    if (aliasCode) {
      matched = list.find(a => String(a.Code) === String(aliasCode)) || null;
    }

    // 2. Exact case-insensitive match
    if (!matched) {
      matched = list.find(a => String(a.School || "").trim().toLowerCase() === lower) || null;
    }

    // 3. Fuzzy suggestion only (NEVER auto-links without user consent)
    if (!matched) {
      // 3a. Substring suggestion
      suggested = list.find(a => {
        if (this.isMatchRejected(raw, a.Code)) return false;
        const s = String(a.School || "").trim().toLowerCase();
        return s && (s.includes(lower) || lower.includes(s));
      }) || null;

      // 3b. Root-word overlap suggestion
      if (!suggested) {
        const qRoots = this.tokenizeOfficeName(raw);
        if (qRoots.length) {
          let bestScore = 0;
          list.forEach(a => {
            if (this.isMatchRejected(raw, a.Code)) return;
            const cRoots = this.tokenizeOfficeName(a.School);
            if (!cRoots.length) return;
            let hits = 0;
            qRoots.forEach(qr => {
              if (cRoots.some(cr => cr === qr || cr.startsWith(qr) || qr.startsWith(cr))) hits++;
            });
            const score = hits / Math.max(qRoots.length, Math.min(cRoots.length, qRoots.length));
            if (hits >= Math.min(2, qRoots.length) && score > bestScore && score >= 0.65) {
              bestScore = score;
              suggested = a;
            }
          });
        }
      }
    }

    // Resolve Gate GPS Coordinates (from confirmed contact OR standalone office name pin)
    let coords = "";
    if (matched && typeof AddressModule !== "undefined") {
      coords = AddressModule.getContactCoords(matched);
    }
    if (!coords && pinStore.byName && pinStore.byName[lower] && pinStore.byName[lower].coords) {
      coords = pinStore.byName[lower].coords;
    }

    if (!matched) {
      return { addressQuery: raw, phone: "", coords, matchedContact: null, suggestedContact: suggested };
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
      matchedContact: matched,
      suggestedContact: null
    };
  },

  buildNavigationUrl(stop) {
    const dest = stop.coords ? stop.coords.replace(/\s+/g, "") : stop.addressQuery;
    return `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(dest)}&travelmode=driving&dir_action=navigate`;
  },

  getSchedulableTasks() {
    return AppStore.getActiveDeliveries().filter(t => {
      if (this.isCompletedLifecycle(t)) return false;
      const dir = t.Direction || "Outward";
      if (dir === "Inward" && !this.isScheduledPickup(t) && this.getLegNumber(t) <= 1 && !this.isReturnCollection(t)) return false;
      if (dir === "Outward" && (t.Delivery_Status === "Delivered" || t.Delivery_Status === "Returned") && !t.Receipt_Given) return false;
      if (dir === "Enquiry" && t.Reply_Text && t.Report_Status !== "Reported") return false;
      return true;
    });
  },

  getSchedulablePostage() {
    return AppStore.getActiveBatches().filter(b => {
      if (Number(b.Total_Articles) <= 0) return false;
      if (typeof PostageModule !== "undefined" && typeof PostageModule.isSentBatch === "function") {
        return !PostageModule.isSentBatch(b);
      }
      return !(b.SOM_Received || b.Receipt_Received || b.Delivered_DateTime || b.Given_To_Tapal === "Yes" || b.Given_To_Tapal === "Partial");
    });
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
          suggestedContactCode: info.suggestedContact ? String(info.suggestedContact.Code) : "",
          suggestedContactName: info.suggestedContact ? String(info.suggestedContact.School) : "",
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

  approveFuzzyDraftStop(idx) {
    const st = this.tripDraftStops[idx];
    if (!st || !st.suggestedContactCode) return;
    if (typeof AddressModule !== "undefined") {
      const store = AddressModule.getGatePinStore();
      store.aliases[st.office.trim().toLowerCase()] = String(st.suggestedContactCode);
      AddressModule.saveGatePinStore(store);
    }
    const resolved = this.resolveOfficeMatch(st.office);
    st.matchedContactCode = resolved.matchedContact ? String(resolved.matchedContact.Code) : st.suggestedContactCode;
    st.matchedContactName = resolved.matchedContact ? String(resolved.matchedContact.School) : st.suggestedContactName;
    st.addressQuery = resolved.addressQuery || st.addressQuery;
    st.phone = resolved.phone || st.phone;
    st.coords = resolved.coords || st.coords;
    st.suggestedContactCode = "";
    st.suggestedContactName = "";
    this.renderTripPlannerCard();
    showToast(`Linked "${st.office}" → "${st.matchedContactName}" ✓`);
  },

  rejectFuzzyDraftStop(idx) {
    const st = this.tripDraftStops[idx];
    if (!st || !st.suggestedContactCode) return;
    this.recordRejectedMatch(st.office, st.suggestedContactCode);
    const resolved = this.resolveOfficeMatch(st.office);
    st.suggestedContactCode = resolved.suggestedContact ? String(resolved.suggestedContact.Code) : "";
    st.suggestedContactName = resolved.suggestedContact ? String(resolved.suggestedContact.School) : "";
    this.renderTripPlannerCard();
    showToast(`Ignored wrong match — will search Maps for "${st.office}"`);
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
    if (!card._fuzzyConsentBound) {
      card.addEventListener("click", (e) => {
        const approveBtn = e.target.closest("[data-approve-fuzzy]");
        if (approveBtn) {
          const idx = parseInt(approveBtn.dataset.approveFuzzy, 10);
          if (!Number.isNaN(idx)) this.approveFuzzyDraftStop(idx);
          return;
        }
        const rejectBtn = e.target.closest("[data-reject-fuzzy]");
        if (rejectBtn) {
          const idx = parseInt(rejectBtn.dataset.rejectFuzzy, 10);
          if (!Number.isNaN(idx)) this.rejectFuzzyDraftStop(idx);
        }
      });
      card._fuzzyConsentBound = true;
    }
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
        ${this.tripDraftStops.map((st, idx) => {
          let matchLineHTML = "";
          if (st.matchedContactName) {
            matchLineHTML = `<div class="small" style="color:#15803d; margin-top:4px;">✓ Linked: <strong>${st.matchedContactName}</strong>${st.coords ? " • 📍 Gate Pinned" : ""}</div>`;
          } else if (st.coords) {
            matchLineHTML = `<div class="small" style="color:#15803d; margin-top:4px;">📍 Saved Gate Pin (${st.coords})</div>`;
          } else if (st.suggestedContactCode) {
            matchLineHTML = `
              <div class="no-reason-box mt-6" style="background:#fffbeb; border-color:#f59e0b; padding:6px 8px;">
                <div class="small" style="color:#92400e;">Did you mean <strong>${st.suggestedContactName}</strong>?</div>
                <div class="row-gap mt-6">
                  <button type="button" class="btn-mini accent" data-approve-fuzzy="${idx}" style="padding:2px 8px;">✓ Yes, Link</button>
                  <button type="button" class="btn-mini" data-reject-fuzzy="${idx}" style="padding:2px 8px;">✕ No, Not This</button>
                </div>
              </div>
            `;
          } else {
            matchLineHTML = `<div class="small muted" style="margin-top:4px;">🔍 Maps search: "${st.office}"</div>`;
          }

          return `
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
              ${matchLineHTML}
            </div>
          `;
        }).join("")}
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

});
