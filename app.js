/* C3 walkthrough UI. Reads the form on every change and repaints results from scratch. */
(function () {
  const C = window.C3Calc;
  const SETTINGS_KEY = "c3.v1.settings";
  const LIST_KEY = "c3.v1.walkthroughs";
  const DRAFT_KEY = "c3.v1.draft";

  const SETTING_FIELDS = [
    ["sWage", "wage"],
    ["sBurden", "burdenPct"],
    ["sRateOffice", "rates.office"],
    ["sRateMedical", "rates.medical"],
    ["sRateAsc", "rates.asc"],
    ["sRateSchool", "rates.school"],
    ["sRateIndustrial", "rates.industrial"],
    ["sFixtureMin", "fixtureMin"],
    ["sTrashMin", "trashMin"],
    ["sExtraFloorMin", "extraFloorMin"],
    ["sMinHours", "minHours"],
    ["sWeeks", "weeksPerMonth"],
    ["sBillFloor", "billFloor"],
    ["sBillTarget", "billTarget"],
    ["sBillPremium", "billPremium"],
    ["sSupplies", "suppliesPct"],
    ["sOverheadPct", "overheadPct"],
    ["sOverheadFlat", "overheadFlat"],
    ["sMinMonthly", "minMonthly"],
    ["sBandRed", "marginRedBelow"],
    ["sBandBlue", "marginBlueAbove"],
    ["sNetHealthy", "netHealthyPct"],
    ["sAnnual", "annualIncreasePct"],
    ["sRoomOffice", "roomSqft.office"],
    ["sRoomDesk", "roomSqft.desk"],
    ["sRoomConf", "roomSqft.conference"],
    ["sRoomRest", "roomSqft.restroom"],
    ["sRoomBreak", "roomSqft.breakroom"],
    ["sRoomExam", "roomSqft.exam"],
    ["sHall", "hallPct"],
    ["sStride", "strideFt"],
  ];

  const $ = (id) => document.getElementById(id);
  let currentView = "internal";
  let currentScreen = "walk";
  let currentId = null;
  let silent = false;
  let lastResult = null;
  let draftTimer = 0;
  let toastTimer = 0;

  function esc(value) {
    return String(value ?? "").replace(/[&<>"']/g, (ch) => ({
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      '"': "&quot;",
      "'": "&#39;",
    }[ch]));
  }
  function uid() {
    return Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
  }
  function today() {
    const d = new Date();
    const m = String(d.getMonth() + 1).padStart(2, "0");
    const day = String(d.getDate()).padStart(2, "0");
    return d.getFullYear() + "-" + m + "-" + day;
  }
  function money(n) {
    return new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 }).format(Number.isFinite(n) ? n : 0);
  }
  function moneyCents(n) {
    return new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(Number.isFinite(n) ? n : 0);
  }
  function moneyRate(n) {
    if (!Number.isFinite(n) || n <= 0) return "—";
    if (n < 10) return "$" + n.toFixed(3);
    return money(n);
  }
  function pct(n) {
    return (n * 100).toFixed(1) + "%";
  }
  function sqftText(n) {
    return Math.round(n || 0).toLocaleString("en-US") + " sq ft";
  }
  function hoursText(n) {
    return (Math.round((n || 0) * 100) / 100).toFixed(2);
  }
  function prettyDate(iso) {
    if (!iso) return "";
    const parts = String(iso).split("-").map(Number);
    if (parts.length < 3 || !parts[0]) return String(iso);
    return new Date(parts[0], parts[1] - 1, parts[2]).toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric" });
  }
  function numVal(el) {
    const n = parseFloat(el && el.value);
    return Number.isFinite(n) ? n : 0;
  }
  function blankToNull(id) {
    const raw = $(id).value.trim();
    if (raw === "") return null;
    const n = parseFloat(raw);
    return Number.isFinite(n) ? n : null;
  }
  function checkedValue(name, fallback) {
    const el = document.querySelector('input[name="' + name + '"]:checked');
    return el ? el.value : fallback;
  }
  function assign(obj, path, value) {
    const parts = path.split(".");
    let cur = obj;
    for (let i = 0; i < parts.length - 1; i++) {
      cur[parts[i]] = cur[parts[i]] || {};
      cur = cur[parts[i]];
    }
    cur[parts[parts.length - 1]] = value;
  }
  function readPath(obj, path) {
    return path.split(".").reduce((cur, key) => (cur == null ? undefined : cur[key]), obj);
  }
  function storeGet(key, fallback) {
    try {
      const raw = localStorage.getItem(key);
      return raw ? JSON.parse(raw) : fallback;
    } catch (err) {
      return fallback;
    }
  }
  function storeSet(key, value) {
    try {
      localStorage.setItem(key, JSON.stringify(value));
    } catch (err) {
      toast("This phone could not store that.");
    }
  }

  function readSettings() {
    const raw = {};
    SETTING_FIELDS.forEach(([id, path]) => {
      const value = parseFloat($(id).value);
      if (Number.isFinite(value)) assign(raw, path, value);
    });
    raw.overheadMode = checkedValue("overheadMode", "percent") === "flat" ? "flat" : "percent";
    return C.mergeSettings(raw);
  }
  function writeSettings(settings) {
    const s = C.mergeSettings(settings);
    silent = true;
    SETTING_FIELDS.forEach(([id, path]) => {
      const value = readPath(s, path);
      if ($(id) && value != null) $(id).value = String(value);
    });
    const mode = s.overheadMode === "flat" ? "flat" : "percent";
    document.querySelectorAll('input[name="overheadMode"]').forEach((el) => {
      el.checked = el.value === mode;
    });
    silent = false;
    syncSettingHints(s);
  }
  function loadSettings() {
    return C.mergeSettings(storeGet(SETTINGS_KEY, null));
  }
  function persistSettings() {
    storeSet(SETTINGS_KEY, readSettings());
  }

  function syncSettingHints(s) {
    C.BUILDINGS.forEach((b) => {
      const el = document.querySelector('[data-rate-for="' + b.id + '"]');
      if (el) el.textContent = Math.round(s.rates[b.id]).toLocaleString("en-US") + " sq ft/hr";
    });
    $("hintOffice").textContent = "~" + s.roomSqft.office + " sq ft";
    $("hintDesk").textContent = "~" + s.roomSqft.desk + " sq ft";
    $("hintConf").textContent = "~" + s.roomSqft.conference + " sq ft";
    $("hintRest").textContent = "~" + s.roomSqft.restroom + " sq ft";
    $("hintBreak").textContent = "~" + s.roomSqft.breakroom + " sq ft";
    $("hintExam").textContent = "~" + s.roomSqft.exam + " sq ft";
    $("hallHint").textContent = "Halls and common areas add " + s.hallPct + "% on top of the room total.";
    $("strideHint").textContent = "Each stride is " + s.strideFt + " ft. Area = (length strides × " + s.strideFt + ") × (width strides × " + s.strideFt + ").";
    $("fixtureHint").textContent = s.fixtureMin + " min each";
    $("trashHint").textContent = s.trashMin + " min each";
    $("floorHint").textContent = s.extraFloorMin + " min per floor above the first";
  }

  function readInput() {
    const paceAreas = [...document.querySelectorAll(".pace-row")].map((row, i) => ({
      id: row.dataset.id || "area-" + (i + 1),
      name: row.querySelector(".pace-name").value,
      lengthSteps: numVal(row.querySelector(".pace-len")),
      widthSteps: numVal(row.querySelector(".pace-wid")),
    }));
    return C.mergeInput({
      clientName: $("clientName").value,
      address: $("address").value,
      date: $("jobDate").value,
      notes: $("notes").value,
      sizeMode: $("sizeMode").value,
      rooms: {
        offices: numVal($("roomOffices")),
        desks: numVal($("roomDesks")),
        conferences: numVal($("roomConferences")),
        restrooms: numVal($("roomRestrooms")),
        breakrooms: numVal($("roomBreakrooms")),
        exams: numVal($("roomExams")),
        otherSqft: numVal($("roomOther")),
      },
      fixtures: numVal($("fixtures")),
      knownSqft: numVal($("knownSqft")),
      paceAreas: paceAreas.length ? paceAreas : undefined,
      building: $("building").value,
      difficulty: $("difficulty").value,
      nights: numVal($("nights")),
      trashPoints: numVal($("trashPoints")),
      noElevator: $("noElevator").checked,
      floors: numVal($("floors")),
      addons: {
        glass: { on: $("addonGlass").checked, hours: numVal($("addonGlassHours")), freq: $("addonGlassFreq").value },
        highDust: { on: $("addonDust").checked, hours: numVal($("addonDustHours")), freq: $("addonDustFreq").value },
        terminal: { on: $("addonTerminal").checked, hours: numVal($("addonTerminalHours")), freq: $("addonTerminalFreq").value },
      },
      specialty: {
        on: $("specialtyOn").checked,
        hours: numVal($("specialtyHours")),
        freq: $("specialtyFreq").value,
        rate: numVal($("specialtyRate")),
      },
      deepClean: {
        on: $("deepCleanOn").checked,
        hours: blankToNull("deepCleanHours"),
        rate: numVal($("deepCleanRate")),
      },
      badging: { on: $("badgingOn").checked, cost: numVal($("badgingCost")) },
      afterHours: { on: $("afterHoursOn").checked, window: $("afterHoursWindow").value },
      paperSoap: checkedValue("paperSoap", "client"),
      consumables: numVal($("consumables")),
      driveMin: numVal($("driveMin")),
      proposedMonthly: blankToNull("proposedMonthly"),
      customerPriceSource: checkedValue("customerPriceSource", "target"),
      actualHours: blankToNull("actualHours"),
      laborMode: $("laborMode").value,
      crewCount: numVal($("crewCount")),
      hoursPerCleaner: numVal($("hoursPerCleaner")),
    });
  }

  function renderPaceRows(areas) {
    $("paceList").innerHTML = areas.map((a) => `
      <div class="pace-row" data-id="${esc(a.id)}">
        <label>Area name <input class="pace-name" value="${esc(a.name)}"></label>
        <div class="grid2">
          <label>Length strides <input class="pace-len" inputmode="decimal" min="0" step="1" value="${esc(a.lengthSteps)}"></label>
          <label>Width strides <input class="pace-wid" inputmode="decimal" min="0" step="1" value="${esc(a.widthSteps)}"></label>
        </div>
        <div class="pace-meta"><span class="pace-sqft">—</span><button type="button" class="linkish" data-remove-pace="${esc(a.id)}">Remove</button></div>
      </div>`).join("");
  }

  function writeInput(input) {
    const i = C.mergeInput(input);
    silent = true;
    $("clientName").value = i.clientName;
    $("address").value = i.address;
    $("jobDate").value = i.date;
    $("notes").value = i.notes;
    $("sizeMode").value = i.sizeMode;
    $("roomOffices").value = i.rooms.offices;
    $("roomDesks").value = i.rooms.desks;
    $("roomConferences").value = i.rooms.conferences;
    $("roomRestrooms").value = i.rooms.restrooms;
    $("roomBreakrooms").value = i.rooms.breakrooms;
    $("roomExams").value = i.rooms.exams;
    $("roomOther").value = i.rooms.otherSqft;
    $("fixtures").value = i.fixtures;
    $("knownSqft").value = i.knownSqft;
    renderPaceRows(i.paceAreas);
    $("building").value = i.building;
    $("difficulty").value = i.difficulty;
    $("nights").value = i.nights;
    $("trashPoints").value = i.trashPoints;
    $("noElevator").checked = i.noElevator;
    $("floors").value = i.floors;
    $("addonGlass").checked = i.addons.glass.on;
    $("addonGlassHours").value = i.addons.glass.hours;
    $("addonGlassFreq").value = i.addons.glass.freq;
    $("addonDust").checked = i.addons.highDust.on;
    $("addonDustHours").value = i.addons.highDust.hours;
    $("addonDustFreq").value = i.addons.highDust.freq;
    $("addonTerminal").checked = i.addons.terminal.on;
    $("addonTerminalHours").value = i.addons.terminal.hours;
    $("addonTerminalFreq").value = i.addons.terminal.freq;
    $("specialtyOn").checked = i.specialty.on;
    $("specialtyHours").value = i.specialty.hours;
    $("specialtyFreq").value = i.specialty.freq;
    $("specialtyRate").value = i.specialty.rate;
    $("deepCleanOn").checked = i.deepClean.on;
    $("deepCleanHours").value = i.deepClean.hours == null ? "" : i.deepClean.hours;
    $("deepCleanRate").value = i.deepClean.rate;
    $("badgingOn").checked = i.badging.on;
    $("badgingCost").value = i.badging.cost;
    $("afterHoursOn").checked = i.afterHours.on;
    $("afterHoursWindow").value = i.afterHours.window;
    document.querySelectorAll('input[name="paperSoap"]').forEach((el) => { el.checked = el.value === i.paperSoap; });
    $("consumables").value = i.consumables;
    $("driveMin").value = i.driveMin;
    $("proposedMonthly").value = i.proposedMonthly == null ? "" : i.proposedMonthly;
    document.querySelectorAll('input[name="customerPriceSource"]').forEach((el) => { el.checked = el.value === i.customerPriceSource; });
    $("actualHours").value = i.actualHours == null ? "" : i.actualHours;
    $("laborMode").value = i.laborMode;
    $("crewCount").value = i.crewCount || 1;
    $("hoursPerCleaner").value = i.hoursPerCleaner ? i.hoursPerCleaner : "";
    silent = false;
    syncConditional();
  }

  function syncChips() {
    document.querySelectorAll("[data-choice]").forEach((btn) => {
      const hidden = $(btn.dataset.choice);
      btn.setAttribute("aria-pressed", hidden && hidden.value === btn.dataset.value ? "true" : "false");
    });
  }
  function syncConditional() {
    const mode = $("sizeMode").value;
    $("panelRooms").hidden = mode !== "rooms";
    $("panelSqft").hidden = mode !== "sqft";
    $("panelPace").hidden = mode !== "pace";
    $("badgingCostWrap").hidden = !$("badgingOn").checked;
    $("consumablesWrap").hidden = checkedValue("paperSoap", "client") !== "c3";
    $("afterHoursWrap").hidden = !$("afterHoursOn").checked;
    $("floorsWrap").hidden = !$("noElevator").checked;
    $("addonGlassFields").hidden = !$("addonGlass").checked;
    $("addonDustFields").hidden = !$("addonDust").checked;
    $("addonTerminalFields").hidden = !$("addonTerminal").checked;
    $("specialtyFields").hidden = !$("specialtyOn").checked;
    $("deepFields").hidden = !$("deepCleanOn").checked;
    $("panelSchedule").hidden = $("laborMode").value !== "schedule";
    syncChips();
  }

  function modeLabel(mode) {
    if (mode === "sqft") return "entered sq ft";
    if (mode === "pace") return "the pace-off";
    return "the room count";
  }
  function bandWord(key) {
    if (key === "red") return "RED";
    if (key === "green") return "GREEN";
    if (key === "blue") return "BLUE";
    return "";
  }
  function verdictWord(level) {
    if (level === "green") return "GREEN";
    if (level === "yellow") return "YELLOW";
    if (level === "red") return "RED";
    return "";
  }

  function paintSize(r) {
    $("sqftUsed").textContent = r.sqft.used > 0 ? sqftText(r.sqft.used) : "—";
    const cells = [];
    if (r.sqft.rooms > 0) {
      cells.push(`<div><small>Room count</small><strong>${esc(sqftText(r.sqft.rooms))}</strong><small>${esc(sqftText(r.sqft.roomsRaw))} + ${esc(r.sqft.hallPct)}% halls</small></div>`);
    }
    if (r.sqft.known > 0) cells.push(`<div><small>Entered sq ft</small><strong>${esc(sqftText(r.sqft.known))}</strong></div>`);
    if (r.sqft.pace > 0) cells.push(`<div><small>Pace-off</small><strong>${esc(sqftText(r.sqft.pace))}</strong></div>`);
    let gap = "";
    if (r.sqft.crossGap != null) {
      if (Math.abs(r.sqft.crossGap) < 0.005) gap = "Room count and entered sq ft match.";
      else {
        const points = Math.abs(r.sqft.crossGap * 100).toFixed(0);
        gap = "Entered sq ft is " + points + "% " + (r.sqft.crossGap > 0 ? "higher" : "lower") + " than the room count.";
      }
    }
    const using = r.sqft.used > 0 ? "Pricing uses " + modeLabel(r.sqft.mode) + "." : "";
    $("crossCheck").innerHTML = (cells.length ? `<div class="cross">${cells.join("")}</div>` : "") +
      (gap || using ? `<p class="note">${esc(gap)} ${esc(using)}</p>` : "");
    r.sqft.paceRows.forEach((row) => {
      const el = document.querySelector('.pace-row[data-id="' + CSS.escape(row.id) + '"] .pace-sqft');
      if (el) el.textContent = sqftText(row.sqft);
    });
  }

  function paintAccess(r) {
    const drive = r.travel.minutesOneWay > 0
      ? "Round trip " + hoursText(r.travel.hoursPerVisit) + " h at " + moneyCents(r.wage.loaded) + "/hr loaded. " + money(r.travel.costPerVisit) + " per visit, " + money(r.travel.monthly) + " a month."
      : "No drive time entered. Travel cost is $0.";
    $("travelOut").innerHTML = `<p class="note">${esc(drive)}</p>`;
    const lines = [];
    if (r.input.noElevator) {
      lines.push(r.hours.extraFloors > 0
        ? r.hours.extraFloors + " floor" + (r.hours.extraFloors === 1 ? "" : "s") + " of stairs adds " + hoursText(r.hours.floors) + " h per visit."
        : "Stairs are checked. Set the floor count above 1 to add time.");
    }
    if (r.input.badging.on) lines.push("Badging is a one-time cost of " + money(r.badging.oneTime) + ", about " + money(r.badging.monthly) + " a month over " + r.badging.amortMonths + " months.");
    if (r.consumables > 0) lines.push("Paper and soap adds " + money(r.consumables) + " a month.");
    $("accessOut").innerHTML = lines.length ? `<p class="note">${lines.map(esc).join("<br>")}</p>` : "";
  }

  function paintExtras(r) {
    if (r.specialty && r.specialty.on) {
      $("specialtyOut").innerHTML = r.specialty.priced
        ? `<p class="note">${esc(money(r.specialty.freq === "month" ? r.specialty.monthly : r.specialty.perVisit))} ${r.specialty.freq === "month" ? "per month" : "per visit"} at ${esc(money(r.specialty.rate))}/hr${r.specialty.freq === "visit" ? " (" + esc(money(r.specialty.monthly)) + " a month)" : ""}. Not included in the monthly clean.</p>`
        : `<p class="note">Enter hours to price the scrub. Rate stays between $50 and $65.</p>`;
    } else $("specialtyOut").innerHTML = "";
    const deep = r.deepClean;
    $("deepCleanHours").placeholder = deep.suggestedHours ? String(deep.suggestedHours) : "Hours";
    if (deep.on) {
      const suggestion = deep.usingSuggestion ? " Using the suggestion of " + hoursText(deep.suggestedHours) + " h." : " Suggested " + hoursText(deep.suggestedHours) + " h if you clear this field.";
      $("deepOut").innerHTML = deep.price > 0
        ? `<p class="note">${esc(money(deep.price))} one time, separate proposal.${esc(suggestion)}</p>`
        : `<p class="note">Enter hours, or a size so a suggestion can be made.</p>`;
    } else $("deepOut").innerHTML = "";
    $("pickFloor").textContent = r.tiers.floor.monthly ? money(r.tiers.floor.monthly) : "—";
    $("pickTarget").textContent = r.tiers.target.monthly ? money(r.tiers.target.monthly) : "—";
    $("pickPremium").textContent = r.tiers.premium.monthly ? money(r.tiers.premium.monthly) : "—";
    $("pickProposed").textContent = r.proposed ? money(r.proposed.monthly) : "—";
    $("customerPriceNote").textContent = r.customerPrice.fallback
      ? "No proposed price yet, so the customer view shows the target price."
      : "The customer view shows the dollar amount only.";
  }

  function tierCard(tier, selected) {
    const word = bandWord(tier.band.key);
    return `<article class="tier${selected ? " selected" : ""}" id="tier-${tier.key}">
      <header><span class="tier-name">${esc(tier.name)} · ${esc(money(tier.rate))}/hr</span>
        ${word ? `<span class="band band-${tier.band.key}">${esc(word)} · ${esc(tier.band.label)}</span>` : ""}</header>
      <div class="tier-price">${esc(money(tier.monthly))}<small>/mo</small></div>
      <div class="tier-sub">${esc(moneyCents(tier.perVisit))} per visit</div>
      <div class="tier-unit">${esc(moneyRate(tier.perSqftVisit))} / sq ft / visit · ${esc(moneyRate(tier.perSqftMonth))} / sq ft / month</div>
      <div class="tier-margins">
        <div><small>Gross margin</small><strong class="margin-${tier.band.key}">${esc(pct(tier.grossMargin))}</strong></div>
        <div><small>Net after overhead</small><strong>${esc(pct(tier.netMargin))}</strong></div>
      </div>
      ${tier.floored ? `<p class="note">Raised to the monthly minimum. Before the minimum this was ${esc(money(tier.rawMonthly))}.</p>` : ""}
      ${selected ? `<p class="shown">Shown on the customer view</p>` : ""}
    </article>`;
  }

  function renderResults(r) {
    const word = verdictWord(r.verdict.level);
    const headline = word ? word + " — " + r.verdict.title : r.verdict.title;
    let html = `<section class="verdict ${esc(r.verdict.level)}" id="verdictBanner">
      <p class="kicker">Does this make sense for C3?</p>
      <h2>${esc(headline)}</h2>
      <p>${esc(r.verdict.detail)}</p>
    </section>`;
    if (!(r.hours.perVisit > 0)) {
      $("results").innerHTML = html;
      return;
    }
    const source = r.customerPrice.source;
    html += `<div class="tiers">
      ${tierCard(r.tiers.floor, source === "floor")}
      ${tierCard(r.tiers.target, source === "target")}
      ${tierCard(r.tiers.premium, source === "premium")}
    </div>`;
    const crew = r.laborMode === "schedule"
      ? r.crew.size + (r.crew.size === 1 ? " cleaner" : " cleaners") + ", " + hoursText(r.crew.onSiteHours) + " hours on site per night. Set schedule."
      : (r.crew.size === 1
        ? "1 cleaner. About " + hoursText(r.crew.onSiteHours) + " hours on site per night."
        : r.crew.size + " cleaners. About " + hoursText(r.crew.onSiteHours) + " hours on site per cleaner.");
    const crewRule = r.laborMode === "schedule"
      ? "Hours per visit are cleaners × hours on site. Prices use that schedule."
      : "One cleaner covers up to 4 hours. Past that, the crew is the hours divided by 4, rounded up.";
    html += `<section class="card" id="crewCard">
      <h2>Crew and hours</h2>
      <p>${esc(crew)}</p>
      <p class="note">${esc(hoursText(r.hours.perVisit))} labor hours per visit · ${esc(hoursText(r.hours.monthly))} hours a month · ${esc(r.visitsPerMonth.toFixed(2))} visits a month. ${esc(crewRule)}</p>
      ${r.staffing ? `<p id="staffingLine">${esc(r.staffing.text)}</p>` : ""}
      ${r.messages.map((m) => `<p class="note">${esc(m)}</p>`).join("")}
    </section>`;
    const t = r.tiers.target;
    const rows = [
      ["Cleaning labor", money(r.labor.cleaning)],
      ["Travel", money(r.labor.travel)],
      ["Supplies (" + r.settings.suppliesPct + "% of price)", money(t.supplies)],
    ];
    if (r.consumables > 0) rows.push(["Paper and soap", money(r.consumables)]);
    rows.push(["Gross profit", money(t.grossProfit) + " · " + pct(t.grossMargin)]);
    rows.push([r.settings.overheadMode === "flat" ? "Overhead (flat)" : "Overhead (" + r.settings.overheadPct + "% of price)", money(t.overhead)]);
    if (r.badging.monthly > 0) rows.push(["Badging (one-time " + money(r.badging.oneTime) + " / " + r.badging.amortMonths + " mo)", money(r.badging.monthly)]);
    rows.push(["Net profit", money(t.netProfit) + " · " + pct(t.netMargin)]);
    html += `<section class="card"><h2>Costs at the target price</h2>
      <p class="note">Loaded wage ${esc(moneyCents(r.wage.loaded))}/hr (${esc(money(r.wage.base))} + ${esc(r.wage.burdenPct)}% burden). Gross margin is after labor, travel, supplies, and paper. Net is after overhead and badging.</p>
      <dl class="stack">${rows.map((row, i) => `<div class="${i >= rows.length - 1 ? "total" : ""}"><dt>${esc(row[0])}</dt><dd>${esc(row[1])}</dd></div>`).join("")}</dl>
      <details open><summary>How the hours were built</summary><ul class="math">${breakdown(r).map((line) => `<li>${esc(line)}</li>`).join("")}</ul></details>
    </section>`;
    if (r.proposed) {
      if (r.proposed.pending) {
        html += `<section class="card" id="proposedCard"><h2>Proposed ${esc(money(r.proposed.monthly))}</h2><p>Enter the walkthrough before this price can be judged.</p></section>`;
      } else {
        const pw = bandWord(r.proposed.band.key);
        html += `<section class="card" id="proposedCard"><h2>Proposed ${esc(money(r.proposed.monthly))}</h2>
          <p><span class="band band-${r.proposed.band.key}">${esc(pw)} · ${esc(r.proposed.band.label)}</span></p>
          <div class="tier-margins">
            <div><small>Gross margin</small><strong class="margin-${r.proposed.band.key}">${esc(pct(r.proposed.grossMargin))}</strong></div>
            <div><small>Net after overhead</small><strong>${esc(pct(r.proposed.netMargin))}</strong></div>
          </div>
          <p class="note">${esc(moneyCents(r.proposed.perVisit))} per visit · ${esc(moneyRate(r.proposed.perSqftVisit))} / sq ft / visit · ${esc(moneyRate(r.proposed.perSqftMonth))} / sq ft / month.</p>
          ${r.proposed.effectiveHourly ? `<p class="note">Effective ${esc(moneyCents(r.proposed.effectiveHourly))}/hr across ${esc(hoursText(r.hours.monthly))} hours a month.</p>` : ""}
          ${r.proposed.belowMinimum ? `<p class="note">This is under the ${esc(money(r.settings.minMonthly))} monthly minimum.</p>` : ""}
        </section>`;
      }
    }
    html += `<section class="card" id="annualCard"><h2>Annual increase</h2>
      <p>Annual increase reminder: C3’s standard increase is ${esc(r.annual.pct)}% a year. On the customer price that is about ${esc(money(r.annual.increase))} a month at renewal (${esc(money(r.annual.next))}).</p>
    </section>`;
    $("results").innerHTML = html;
  }

  function breakdown(r) {
    const h = r.hours;
    const lines = [];
    if (r.laborMode === "schedule") {
      lines.push("Set schedule: " + r.crew.size + " cleaners × " + hoursText(r.crew.onSiteHours) + " h = " + hoursText(h.perVisit) + " h per visit");
    }
    lines.push(sqftText(r.sqft.used) + " ÷ " + Math.round(r.rate).toLocaleString("en-US") + " sq ft/hr × " + r.difficulty.mult + " " + r.difficulty.label.toLowerCase() + " = " + hoursText(h.production) + " h");
    if (h.fixture) lines.push("Fixtures: " + hoursText(h.fixture) + " h");
    if (h.trash) lines.push("Trash points: " + hoursText(h.trash) + " h");
    if (h.floors) lines.push("Stairs, no elevator: " + hoursText(h.floors) + " h");
    if (h.addons) lines.push("Add-ons folded into the visit: " + hoursText(h.addons) + " h");
    lines.push("Hours priced this visit: " + hoursText(h.perVisit) + (r.laborMode === "schedule" ? " (set schedule)" : (h.minApplied ? " (minimum applied)" : "")));
    lines.push(hoursText(h.perVisit) + " × " + r.nights + " nights × " + r.settings.weeksPerMonth + " weeks = " + hoursText(h.monthly) + " h/month");
    lines.push("Target price " + hoursText(h.monthly) + " h × " + money(r.settings.billTarget) + " = " + money(r.tiers.target.monthly));
    return lines;
  }

  function paintActual(r) {
    const entered = r.input.actualHours;
    if (!entered) {
      $("actualOut").innerHTML = `<p class="note">Leave this blank during the walkthrough. A visit more than 10% over the estimate should be repriced or retrained.</p>`;
      return;
    }
    if (!r.actual) {
      $("actualOut").innerHTML = `<p class="note">Price the walkthrough first so there is an estimate to compare.</p>`;
      return;
    }
    const a = r.actual;
    const over = a.overPct * 100;
    let flag;
    if (a.flag) {
      flag = `<div class="flag bad"><strong>More than 10% over the estimate.</strong><p>Estimated ${esc(hoursText(a.estimatedHours))} h, actual ${esc(hoursText(a.hoursPerVisit))} h (${esc(over.toFixed(0))}% over). Reprice or retrain before this account settles.</p></div>`;
    } else if (over > 0) {
      flag = `<div class="flag warn"><strong>Over the estimate, inside 10%.</strong><p>Estimated ${esc(hoursText(a.estimatedHours))} h, actual ${esc(hoursText(a.hoursPerVisit))} h (${esc(over.toFixed(0))}% over).</p></div>`;
    } else {
      flag = `<div class="flag ok"><strong>Within the estimate.</strong><p>Estimated ${esc(hoursText(a.estimatedHours))} h, actual ${esc(hoursText(a.hoursPerVisit))} h.</p></div>`;
    }
    $("actualOut").innerHTML = flag + `<div class="tier-margins">
      <div><small>Real gross margin</small><strong class="margin-${a.band.key}">${esc(pct(a.grossMargin))}</strong></div>
      <div><small>Real net margin</small><strong>${esc(pct(a.netMargin))}</strong></div>
    </div>
    <p class="note">Measured against the ${esc(money(a.quoted))} price on the customer view. ${esc(hoursText(a.monthlyHours))} actual hours a month.</p>
    <p class="note">Annual increase reminder: plan on ${esc(r.annual.pct)}% (${esc(money(r.annual.increase))} a month) at renewal.</p>`;
  }

  function paintLabor(r) {
    const schedule = r.laborMode === "schedule";
    $("laborModeHint").textContent = schedule
      ? "The schedule sets the hours. The size estimate is only a cross-check."
      : "Hours come from the sq ft, the production rate, and difficulty.";
    if ($("staffingOut")) $("staffingOut").textContent = r.staffing ? r.staffing.text : "";
  }

  function paintSticky(r) {
    const bar = $("stickyVerdict");
    bar.className = "sticky-verdict " + (r.verdict.level || "");
    const word = verdictWord(r.verdict.level);
    $("stickyLabel").textContent = word ? word + " — " + r.verdict.title : r.verdict.title;
    $("stickyPrice").textContent = r.tiers.target.monthly ? money(r.tiers.target.monthly) + "/mo" : "";
  }

  function renderCustomer(customer) {
    const who = customer.clientName.trim() || "Your facility";
    const meta = [customer.address, prettyDate(customer.date)].filter(Boolean).join(" · ");
    const schedule = customer.schedule.length
      ? `<ul class="check-list">${customer.schedule.map((line) => `<li>${esc(line)}</li>`).join("")}</ul>`
      : "";
    const checks = `<ul class="check-list">${customer.checklist.map((line) => `<li>${esc(line)}</li>`).join("")}</ul>`;
    const optional = customer.optional.length
      ? `<section class="card"><h2>Optional, priced separately</h2>${customer.optional.map((item) => `
          <div class="optional"><strong>${esc(item.title)}</strong><span>${esc(money(item.price))} ${esc(item.cadence)}</span>
          ${item.alsoMonthly ? `<span class="note">${esc(money(item.alsoMonthly))} a month</span>` : ""}
          <p class="note">${esc(item.detail)}</p></div>`).join("")}</section>`
      : "";
    $("customerOut").innerHTML = `<article class="proposal">
      <section class="card">
        <p class="proposal-kicker">Citius Cleaning Company</p>
        <h2>${esc(who)}</h2>
        <p class="who">${esc(meta || "Northern Illinois")}</p>
        <p>${esc(customer.paragraph)}</p>
      </section>
      <section class="card">
        <p class="proposal-kicker">Monthly price</p>
        <p class="price-hero" id="customerPrice">${customer.monthly ? esc(money(customer.monthly)) : "To be confirmed"}<span>per month</span></p>
      </section>
      ${schedule ? `<section class="card"><h2>Cleaning schedule</h2>${schedule}</section>` : ""}
      <section class="card"><h2>What’s included</h2>${checks}</section>
      ${optional}
      <section class="card">
        <p>${esc(customer.guarantee)}</p>
        <p>${esc(customer.spotCheck)}</p>
        <p class="note">Citius Cleaning Company · Northern Illinois</p>
        <a class="phone" href="tel:${esc(customer.contactTel)}">${esc(customer.contactName)} direct ${esc(customer.contactPhone)}</a>
      </section>
    </article>`;
  }

  function recalc() {
    const result = C.calculate(readInput(), readSettings());
    lastResult = result;
    paintSize(result);
    paintAccess(result);
    paintExtras(result);
    paintLabor(result);
    renderResults(result);
    paintActual(result);
    paintSticky(result);
    renderCustomer(result.customer);
    scheduleDraft();
  }

  function scheduleDraft() {
    clearTimeout(draftTimer);
    draftTimer = setTimeout(() => {
      storeSet(DRAFT_KEY, { currentId, input: readInput() });
    }, 150);
  }

  function toast(message) {
    const el = $("toast");
    el.textContent = message;
    el.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { el.hidden = true; }, 2200);
  }

  function applyChrome() {
    document.body.dataset.view = currentView;
    document.body.dataset.screen = currentScreen;
    const internalWalk = currentScreen === "walk" && currentView === "internal";
    const customerWalk = currentScreen === "walk" && currentView === "customer";
    $("screenWalk").hidden = currentScreen !== "walk";
    $("screenSettings").hidden = currentScreen !== "settings";
    $("screenSaved").hidden = currentScreen !== "saved";
    $("internalTools").hidden = !internalWalk;
    $("walkForm").hidden = !internalWalk;
    $("results").hidden = !internalWalk;
    $("actualCard").hidden = !internalWalk;
    $("saveRow").hidden = !internalWalk;
    $("customerOut").hidden = !customerWalk;
    $("stickyVerdict").hidden = !internalWalk;
    $("pageHeading").hidden = customerWalk;
    $("viewInternal").setAttribute("aria-pressed", currentView === "internal" ? "true" : "false");
    $("viewCustomer").setAttribute("aria-pressed", currentView === "customer" ? "true" : "false");
    $("tagline").textContent = currentView === "customer"
      ? "Citius Cleaning Company — Northern Illinois"
      : "Walkthrough pricing — Northern Illinois";
  }
  function showScreen(name) {
    currentScreen = name;
    if (name === "saved") renderSaved();
    applyChrome();
    window.scrollTo(0, 0);
  }
function setView(view) {
  currentView = view;
  if (view === "customer") currentScreen = "walk";
  applyChrome();
  window.scrollTo(0, 0);
}

  function loadList() {
    const list = storeGet(LIST_KEY, []);
    return Array.isArray(list) ? list : [];
  }
  function saveCurrent() {
    const input = readInput();
    const list = loadList();
    if (!currentId) currentId = uid();
    const rec = { id: currentId, savedAt: Date.now(), input };
    const idx = list.findIndex((item) => item.id === currentId);
    if (idx >= 0) list[idx] = rec;
    else list.unshift(rec);
    storeSet(LIST_KEY, list);
    scheduleDraft();
    toast(input.clientName.trim() ? "Saved " + input.clientName.trim() : "Saved on this phone");
  }
  function renderSaved() {
    const list = loadList();
    const settings = readSettings();
    if (!list.length) {
      $("savedList").innerHTML = `<section class="card"><p>No walkthroughs saved on this phone yet. Finish one and tap Save walkthrough.</p></section>`;
      return;
    }
    $("savedList").innerHTML = list.map((rec) => {
      const input = C.mergeInput(rec.input);
      let line = "Not priced yet";
      try {
        const result = C.calculate(input, settings);
        const bits = [];
        if (result.sqft.used) bits.push(sqftText(result.sqft.used));
        bits.push(result.building.label);
        if (result.nights) bits.push(result.nights + " nights");
        if (input.laborMode === "schedule" && result.crew.size) bits.push(result.crew.size + " × " + hoursText(result.crew.onSiteHours) + " h");
        line = bits.join(" · ");
        if (result.tiers.target.monthly) line += " · " + money(result.tiers.target.monthly) + "/mo target";
      } catch (err) {
        line = "Could not read this one.";
      }
      const title = input.clientName.trim() || "Untitled walkthrough";
      const when = prettyDate(input.date) || new Date(rec.savedAt).toLocaleDateString("en-US");
      return `<article class="saved-item">
        <h3>${esc(title)}</h3>
        <p class="note" style="margin:0">${esc(input.address || "")}</p>
        <p>${esc(line)}</p>
        <p class="note" style="margin:0">${esc(when)}</p>
        <div class="saved-actions">
          <button type="button" class="btn btn-primary" data-act="open" data-id="${esc(rec.id)}">Open</button>
          <button type="button" class="btn" data-act="duplicate" data-id="${esc(rec.id)}">Duplicate</button>
          <button type="button" class="btn" data-act="internal" data-id="${esc(rec.id)}">Internal text</button>
          <button type="button" class="btn" data-act="customer" data-id="${esc(rec.id)}">Customer text</button>
          <button type="button" class="btn" data-act="json" data-id="${esc(rec.id)}">JSON</button>
          <button type="button" class="btn btn-danger" data-act="delete" data-id="${esc(rec.id)}">Delete</button>
        </div>
      </article>`;
    }).join("");
  }

  function customerText(customer) {
    const lines = [
      "CITIUS CLEANING COMPANY",
      "Northern Illinois",
      "",
      "Proposal for " + (customer.clientName.trim() || "your facility"),
    ];
    if (customer.address) lines.push(customer.address);
    if (customer.date) lines.push(prettyDate(customer.date));
    lines.push("", customer.paragraph, "", "Cleaning schedule");
    customer.schedule.forEach((line) => lines.push("• " + line));
    lines.push("", "Monthly price", customer.monthly ? money(customer.monthly) + " per month" : "To be confirmed", "", "What's included");
    customer.checklist.forEach((line) => lines.push("• " + line));
    if (customer.optional.length) {
      lines.push("", "Optional, priced separately");
      customer.optional.forEach((item) => {
        lines.push("• " + item.title + " — " + money(item.price) + " " + item.cadence);
        lines.push("  " + item.detail);
      });
    }
    lines.push("", customer.guarantee, customer.spotCheck, "", customer.contactName + " direct " + customer.contactPhone);
    return lines.join("\n");
  }
  function internalText(input, r) {
    const lines = [
      "CITIUS CLEANING COMPANY",
      "Walkthrough record",
      "",
      "Client: " + (input.clientName || "—"),
      "Address: " + (input.address || "—"),
      "Date: " + (prettyDate(input.date) || "—"),
      "Notes: " + (input.notes || "—"),
      "",
      "SIZE",
      "Mode: " + modeLabel(input.sizeMode),
      "Used: " + sqftText(r.sqft.used),
      "Room count: " + (r.sqft.rooms ? sqftText(r.sqft.rooms) : "—"),
      "Entered sq ft: " + (r.sqft.known ? sqftText(r.sqft.known) : "—"),
      "Pace-off: " + (r.sqft.pace ? sqftText(r.sqft.pace) : "—"),
      "",
      "JOB",
      "Building: " + r.building.label + " (" + Math.round(r.rate).toLocaleString("en-US") + " sq ft/hr)",
      "Difficulty: " + r.difficulty.label + " (×" + r.difficulty.mult + ")",
      "Nights/week: " + r.nights,
      "Labor: " + (input.laborMode === "schedule" ? "Set schedule" : "Estimate from size"),
      ...(input.laborMode === "schedule" ? [
        "Cleaners: " + input.crewCount,
        "Hours per cleaner: " + input.hoursPerCleaner,
        r.staffing ? r.staffing.text : "",
      ].filter(Boolean) : []),
      "Fixtures: " + input.fixtures,
      "Trash points: " + input.trashPoints,
      "",
      "HOURS",
      "Per visit: " + hoursText(r.hours.perVisit),
      "Monthly: " + hoursText(r.hours.monthly),
      "Crew: " + r.crew.size,
      "On site: " + hoursText(r.crew.onSiteHours) + " h",
      "Travel: " + input.driveMin + " min one way, " + money(r.travel.monthly) + "/mo",
      "",
      "PRICES",
    ];
    ["floor", "target", "premium"].forEach((key) => {
      const tier = r.tiers[key];
      lines.push(tier.name + " " + money(tier.rate) + "/hr: " + money(tier.monthly) + "/mo, " + moneyCents(tier.perVisit) + "/visit, " + moneyRate(tier.perSqftVisit) + "/sq ft/visit, " + moneyRate(tier.perSqftMonth) + "/sq ft/month");
      lines.push("  Gross " + pct(tier.grossMargin) + " (" + bandWord(tier.band.key) + ") · Net " + pct(tier.netMargin));
    });
    lines.push("", "VERDICT", verdictWord(r.verdict.level) + " — " + r.verdict.title, r.verdict.detail);
    if (r.proposed && !r.proposed.pending) {
      lines.push("", "PROPOSED " + money(r.proposed.monthly), "Gross " + pct(r.proposed.grossMargin) + " (" + bandWord(r.proposed.band.key) + ") · Net " + pct(r.proposed.netMargin), r.proposed.effectiveHourly ? "Effective " + moneyCents(r.proposed.effectiveHourly) + "/hr" : "");
    }
    if (r.actual) {
      lines.push("", "30-DAY ACTUAL", hoursText(r.actual.hoursPerVisit) + " h vs " + hoursText(r.actual.estimatedHours) + " h estimated", r.actual.flag ? "FLAG: more than 10% over. Reprice or retrain." : "Inside 10% of the estimate.", "Real gross " + pct(r.actual.grossMargin) + " · real net " + pct(r.actual.netMargin));
    }
    lines.push("", "Annual increase: " + r.annual.pct + "% (" + money(r.annual.increase) + "/mo)", "", "CUSTOMER SUMMARY", customerText(r.customer));
    return lines.join("\n");
  }
  function quoteSummary(r) {
    return {
      sqft: r.sqft.used,
      hoursPerVisit: r.hours.perVisit,
      monthlyHours: r.hours.monthly,
      crew: r.crew.size,
      onSiteHours: r.crew.onSiteHours,
      floor: r.tiers.floor.monthly,
      target: r.tiers.target.monthly,
      premium: r.tiers.premium.monthly,
      targetGrossMargin: r.tiers.target.grossMargin,
      targetNetMargin: r.tiers.target.netMargin,
      verdict: r.verdict.level,
      proposed: r.proposed && !r.proposed.pending ? r.proposed.monthly : null,
    };
  }
  function exportPayload(input, settings, result) {
    return {
      version: 1,
      kind: "c3-walkthrough",
      exportedAt: new Date().toISOString(),
      input,
      settings,
      quote: quoteSummary(result),
    };
  }
  function slug(name) {
    const clean = String(name || "walkthrough").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
    return clean || "walkthrough";
  }
  function download(filename, text, type) {
    const blob = new Blob([text], { type });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  }
  async function copyText(text) {
    try {
      await navigator.clipboard.writeText(text);
      toast("Copied");
    } catch (err) {
      $("copyBoxText").value = text;
      $("copyBox").hidden = false;
      $("copyBoxText").focus();
      $("copyBoxText").select();
    }
  }
  function resultFor(input) {
    return C.calculate(C.mergeInput(input), readSettings());
  }
  function recordById(id) {
    return loadList().find((item) => item.id === id) || null;
  }

  function hasWorkInProgress() {
    const input = readInput();
    const rooms = input.rooms;
    return Boolean(input.clientName.trim() || input.knownSqft || input.sqft || rooms.offices || rooms.desks || rooms.conferences || rooms.restrooms || rooms.breakrooms || rooms.exams || rooms.otherSqft || input.fixtures);
  }

  function bump(id, dir) {
    const el = $(id);
    const step = Number(el.step) || 1;
    const min = el.min === "" ? 0 : Number(el.min);
    const max = el.max === "" ? Infinity : Number(el.max);
    const cur = parseFloat(el.value);
    let next = (Number.isFinite(cur) ? cur : 0) + dir * step;
    next = Math.min(max, Math.max(min, next));
    if (step >= 1) next = Math.round(next);
    else next = Math.round(next * 100) / 100;
    el.value = String(next);
    el.dispatchEvent(new Event("input", { bubbles: true }));
  }

  function onWalkEdit() {
    if (silent) return;
    syncConditional();
    recalc();
  }

  function bind() {
    $("walkForm").addEventListener("input", onWalkEdit);
    $("walkForm").addEventListener("change", onWalkEdit);
    $("actualHours").addEventListener("input", onWalkEdit);
    document.body.addEventListener("click", (event) => {
      const choice = event.target.closest("[data-choice]");
      if (choice) {
        $(choice.dataset.choice).value = choice.dataset.value;
        syncConditional();
        recalc();
        return;
      }
      const step = event.target.closest("[data-step]");
      if (step) {
        bump(step.dataset.step, Number(step.dataset.dir));
        return;
      }
      const remove = event.target.closest("[data-remove-pace]");
      if (remove) {
        let areas = readInput().paceAreas.filter((area) => area.id !== remove.dataset.removePace);
        if (!areas.length) areas = [{ id: uid(), name: "Area 1", lengthSteps: 0, widthSteps: 0 }];
        renderPaceRows(areas);
        recalc();
      }
    });
    $("addPace").addEventListener("click", () => {
      const areas = readInput().paceAreas;
      areas.push({ id: uid(), name: "Area " + (areas.length + 1), lengthSteps: 0, widthSteps: 0 });
      renderPaceRows(areas);
      recalc();
    });
    $("viewInternal").addEventListener("click", () => setView("internal"));
    $("viewCustomer").addEventListener("click", () => setView("customer"));
    $("openSettings").addEventListener("click", () => showScreen("settings"));
    $("closeSettings").addEventListener("click", () => showScreen("walk"));
    $("openSaved").addEventListener("click", () => showScreen("saved"));
    $("closeSaved").addEventListener("click", () => showScreen("walk"));
    $("newWalk").addEventListener("click", () => {
      if (hasWorkInProgress() && !window.confirm("Clear this walkthrough?")) return;
      currentId = null;
      const blank = C.emptyInput();
      blank.date = today();
      writeInput(blank);
      setView("internal");
      showScreen("walk");
      recalc();
    });
    $("saveBtn").addEventListener("click", saveCurrent);
    $("copyInternalBtn").addEventListener("click", () => {
      const input = readInput();
      copyText(internalText(input, resultFor(input)));
    });
    $("copyCustomerBtn").addEventListener("click", () => copyText(customerText(lastResult.customer)));
    $("jsonBtn").addEventListener("click", () => {
      const input = readInput();
      const settings = readSettings();
      const result = C.calculate(input, settings);
      download("c3-" + slug(input.clientName) + ".json", JSON.stringify(exportPayload(input, settings, result), null, 2), "application/json");
    });
    $("settingsForm").addEventListener("input", () => {
      if (silent) return;
      persistSettings();
      syncSettingHints(readSettings());
      recalc();
    });
    $("resetSettings").addEventListener("click", () => {
      if (!window.confirm("Reset all settings to C3 defaults?")) return;
      writeSettings(C.DEFAULT_SETTINGS);
      persistSettings();
      recalc();
      toast("Settings reset");
    });
    $("savedList").addEventListener("click", (event) => {
      const btn = event.target.closest("[data-act]");
      if (!btn) return;
      const rec = recordById(btn.dataset.id);
      if (!rec) return;
      const act = btn.dataset.act;
      if (act === "open") {
        currentId = rec.id;
        writeInput(rec.input);
        setView("internal");
        showScreen("walk");
        recalc();
      } else if (act === "duplicate") {
        const copy = { id: uid(), savedAt: Date.now(), input: C.mergeInput(rec.input) };
        copy.input.clientName = (copy.input.clientName || "Untitled") + " copy";
        const list = loadList();
        list.unshift(copy);
        storeSet(LIST_KEY, list);
        renderSaved();
        toast("Duplicated");
      } else if (act === "delete") {
        if (!window.confirm("Delete this walkthrough?")) return;
        storeSet(LIST_KEY, loadList().filter((item) => item.id !== rec.id));
        if (currentId === rec.id) currentId = null;
        renderSaved();
        toast("Deleted");
      } else if (act === "internal" || act === "customer") {
        const result = resultFor(rec.input);
        copyText(act === "customer" ? customerText(result.customer) : internalText(rec.input, result));
      } else if (act === "json") {
        const settings = readSettings();
        const result = C.calculate(C.mergeInput(rec.input), settings);
        download("c3-" + slug(rec.input.clientName) + ".json", JSON.stringify(exportPayload(C.mergeInput(rec.input), settings, result), null, 2), "application/json");
      }
    });
    $("importBtn").addEventListener("click", () => $("importFile").click());
    $("importFile").addEventListener("change", async () => {
      const file = $("importFile").files && $("importFile").files[0];
      $("importFile").value = "";
      if (!file) return;
      try {
        const data = JSON.parse(await file.text());
        const input = C.mergeInput(data.input || data);
        if (data.settings) {
          writeSettings(data.settings);
          persistSettings();
        }
        currentId = uid();
        writeInput(input);
        if (!input.date) $("jobDate").value = today();
        const list = loadList();
        list.unshift({ id: currentId, savedAt: Date.now(), input: readInput() });
        storeSet(LIST_KEY, list);
        setView("internal");
        showScreen("walk");
        recalc();
        toast(data.settings ? "Imported walkthrough and its settings" : "Imported walkthrough");
      } catch (err) {
        toast("That file could not be read");
      }
    });
    $("stickyVerdict").addEventListener("click", () => {
      const banner = $("verdictBanner");
      if (banner) banner.scrollIntoView({ behavior: "smooth", block: "start" });
    });
    $("copyBoxClose").addEventListener("click", () => { $("copyBox").hidden = true; });
    $("walkForm").addEventListener("submit", (event) => event.preventDefault());
  }

  function init() {
    if (!C) return;
    writeSettings(loadSettings());
    const draft = storeGet(DRAFT_KEY, null);
    if (draft && draft.input) {
      currentId = draft.currentId || null;
      writeInput(draft.input);
      if (!$("jobDate").value) $("jobDate").value = today();
    } else {
      const blank = C.emptyInput();
      blank.date = today();
      writeInput(blank);
    }
    bind();
    recalc();
    applyChrome();
    if ("serviceWorker" in navigator) {
      window.addEventListener("load", () => {
        navigator.serviceWorker.register("./sw.js").catch(() => {});
      });
    }
  }

  init();
})();
