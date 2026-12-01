/* C3 walkthrough pricing.
   Pure functions — no DOM. Used by app.js and by node tests.

   Two labor modes:
   - estimate: hours come from sq ft, production rate, difficulty, and time adds.
   - schedule: hours/visit = cleaners × hours per cleaner. That drives labor
     cost and the floor, target, and premium prices. The size estimate stays
     as a cross-check only.

   ASC production rate is 1,840 sq ft/hr. At 1,500 sq ft/hr a 13,800 sq ft
   ASC at 5 nights prices near $8,000 at the $40 target rate. At 1,840 the
   size estimate is 7.50 hours and about $6,495.

   Internal check, not shown in the app (fixed-schedule contract):
   2 cleaners × 4 hours, 5 nights, 13,800 sq ft ASC, proposed $6,500.
     hours/visit = 8
     monthly hours = 8 × 5 × 4.33 = 173.2
     effective rate = 6500 / 173.2 = $37.53/hr
     gross margin ≈ 42.3% (green band, 35–45%)

   Pace-off area is (length strides × feet per stride) × (width strides ×
   feet per stride). A single × 2.5 on the product of the two counts would
   not be an area.
*/
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  if (root) root.C3Calc = api;
})(typeof globalThis !== "undefined" ? globalThis : null, function () {
  const DEFAULT_SETTINGS = {
    wage: 18,
    burdenPct: 12,
    suppliesPct: 4,
    rates: {
      office: 3000,
      medical: 2100,
      asc: 1840,
      school: 2500,
      industrial: 3500,
    },
    fixtureMin: 4,
    trashMin: 0.5,
    extraFloorMin: 10,
    minHours: 1.5,
    weeksPerMonth: 4.33,
    overheadMode: "percent",
    overheadPct: 8,
    overheadFlat: 0,
    billFloor: 33,
    billTarget: 40,
    billPremium: 43,
    marginRedBelow: 35,
    marginBlueAbove: 45,
    netHealthyPct: 20,
    minMonthly: 400,
    annualIncreasePct: 4,
    roomSqft: {
      office: 150,
      desk: 60,
      conference: 300,
      restroom: 250,
      breakroom: 250,
      exam: 120,
    },
    hallPct: 15,
    strideFt: 2.5,
    deepCleanMultiplier: 3,
    badgingAmortMonths: 12,
  };

  const BUILDINGS = [
    { id: "office", label: "Office", phrase: "office" },
    { id: "medical", label: "Medical office", phrase: "medical office" },
    { id: "asc", label: "ASC / surgical", phrase: "ASC / surgical" },
    { id: "school", label: "School / daycare", phrase: "school / daycare" },
    { id: "industrial", label: "Industrial / warehouse", phrase: "industrial / warehouse" },
  ];

  const DIFFICULTIES = [
    { id: "light", label: "Light", mult: 0.9 },
    { id: "normal", label: "Normal", mult: 1 },
    { id: "heavy", label: "Heavy", mult: 1.2 },
  ];

  const ADDON_DEFS = [
    { id: "glass", label: "Interior glass", customer: "Interior glass cleaned" },
    { id: "highDust", label: "High dusting", customer: "High dusting" },
    { id: "terminal", label: "Terminal / OR cleaning", customer: "Terminal and operating-room cleaning" },
  ];

  function num(v, fallback) {
    const x = typeof v === "number" ? v : parseFloat(v);
    return Number.isFinite(x) ? x : fallback;
  }
  function pos(v) {
    return Math.max(0, num(v, 0));
  }
  function clone(v) {
    return JSON.parse(JSON.stringify(v));
  }
  function roundHours(h) {
    return Math.round(h * 100) / 100;
  }

  function mergeSettings(partial) {
    const d = clone(DEFAULT_SETTINGS);
    if (!partial || typeof partial !== "object") return d;
    Object.keys(d).forEach((key) => {
      if (partial[key] == null) return;
      if (d[key] && typeof d[key] === "object" && !Array.isArray(d[key])) {
        Object.keys(d[key]).forEach((inner) => {
          if (partial[key][inner] != null && Number.isFinite(num(partial[key][inner], NaN))) {
            d[key][inner] = num(partial[key][inner], d[key][inner]);
          }
        });
      } else if (typeof d[key] === "number") {
        const n = num(partial[key], NaN);
        if (Number.isFinite(n)) d[key] = n;
      } else if (key === "overheadMode") {
        d[key] = partial[key] === "flat" ? "flat" : "percent";
      }
    });
    return d;
  }

  function blankAddon() {
    return { on: false, hours: 0, freq: "visit" };
  }

  function emptyInput() {
    return {
      clientName: "",
      address: "",
      date: "",
      notes: "",
      sizeMode: "rooms",
      rooms: {
        offices: 0,
        desks: 0,
        conferences: 0,
        restrooms: 0,
        breakrooms: 0,
        exams: 0,
        otherSqft: 0,
      },
      fixtures: 0,
      knownSqft: 0,
      paceAreas: [{ id: "area-1", name: "Area 1", lengthSteps: 0, widthSteps: 0 }],
      building: "office",
      difficulty: "normal",
      nights: 5,
      trashPoints: 0,
      noElevator: false,
      floors: 2,
      addons: { glass: blankAddon(), highDust: blankAddon(), terminal: blankAddon() },
      specialty: { on: false, hours: 0, freq: "visit", rate: 55 },
      deepClean: { on: false, hours: null, rate: 55 },
      badging: { on: false, cost: 0 },
      afterHours: { on: false, window: "" },
      paperSoap: "client",
      consumables: 0,
      driveMin: 0,
      proposedMonthly: null,
      customerPriceSource: "target",
      actualHours: null,
      laborMode: "estimate",
      crewCount: 1,
      hoursPerCleaner: 0,
    };
  }

  function mergeInput(partial) {
    const base = emptyInput();
    if (!partial || typeof partial !== "object") return base;
    const out = base;
    ["clientName", "address", "date", "notes", "afterHours"].forEach(() => {});
    out.clientName = String(partial.clientName || "");
    out.address = String(partial.address || "");
    out.date = String(partial.date || "");
    out.notes = String(partial.notes || "");
    out.sizeMode = ["rooms", "sqft", "pace"].includes(partial.sizeMode) ? partial.sizeMode : "rooms";
    if (partial.rooms) {
      Object.keys(out.rooms).forEach((k) => {
        out.rooms[k] = pos(partial.rooms[k]);
      });
    }
    out.fixtures = pos(partial.fixtures);
    out.knownSqft = pos(partial.knownSqft);
    if (Array.isArray(partial.paceAreas) && partial.paceAreas.length) {
      out.paceAreas = partial.paceAreas.map((a, i) => ({
        id: String(a.id || "area-" + (i + 1)),
        name: String(a.name || "Area " + (i + 1)),
        lengthSteps: pos(a.lengthSteps),
        widthSteps: pos(a.widthSteps),
      }));
    }
    out.building = BUILDINGS.some((b) => b.id === partial.building) ? partial.building : "office";
    out.difficulty = DIFFICULTIES.some((d) => d.id === partial.difficulty) ? partial.difficulty : "normal";
    out.nights = num(partial.nights, 5);
    out.trashPoints = pos(partial.trashPoints);
    out.noElevator = Boolean(partial.noElevator);
    out.floors = Math.max(1, pos(partial.floors || 1));
    ADDON_DEFS.forEach((def) => {
      const src = partial.addons && partial.addons[def.id];
      if (!src) return;
      out.addons[def.id] = {
        on: Boolean(src.on),
        hours: pos(src.hours),
        freq: src.freq === "month" ? "month" : "visit",
      };
    });
    if (partial.specialty) {
      out.specialty = {
        on: Boolean(partial.specialty.on),
        hours: pos(partial.specialty.hours),
        freq: partial.specialty.freq === "month" ? "month" : "visit",
        rate: pos(partial.specialty.rate || 55),
      };
    }
    if (partial.deepClean) {
      const hours = partial.deepClean.hours;
      out.deepClean = {
        on: Boolean(partial.deepClean.on),
        hours: hours == null || hours === "" ? null : pos(hours),
        rate: pos(partial.deepClean.rate || 55),
      };
    }
    if (partial.badging) {
      out.badging = { on: Boolean(partial.badging.on), cost: pos(partial.badging.cost) };
    }
    if (partial.afterHours) {
      out.afterHours = {
        on: Boolean(partial.afterHours.on),
        window: String(partial.afterHours.window || ""),
      };
    }
    out.paperSoap = partial.paperSoap === "c3" ? "c3" : "client";
    out.consumables = pos(partial.consumables);
    out.driveMin = pos(partial.driveMin);
    const proposed = num(partial.proposedMonthly, NaN);
    out.proposedMonthly = Number.isFinite(proposed) && proposed > 0 ? proposed : null;
    out.customerPriceSource = ["floor", "target", "premium", "proposed"].includes(partial.customerPriceSource)
      ? partial.customerPriceSource
      : "target";
    const actual = num(partial.actualHours, NaN);
    out.actualHours = Number.isFinite(actual) && actual > 0 ? actual : null;
    out.laborMode = partial.laborMode === "schedule" ? "schedule" : "estimate";
    out.crewCount = Math.max(0, Math.round(pos(partial.crewCount == null ? 1 : partial.crewCount)));
    out.hoursPerCleaner = pos(partial.hoursPerCleaner);
    return out;
  }

  /* Plainfield fixed-schedule contract check. Do not surface this name in the UI. */
  function fixedScheduleContractInput() {
    const input = emptyInput();
    input.sizeMode = "sqft";
    input.knownSqft = 13800;
    input.building = "asc";
    input.difficulty = "normal";
    input.nights = 5;
    input.laborMode = "schedule";
    input.crewCount = 2;
    input.hoursPerCleaner = 4;
    input.proposedMonthly = 6500;
    input.customerPriceSource = "proposed";
    return input;
  }

  function buildingById(id) {
    return BUILDINGS.find((b) => b.id === id) || BUILDINGS[0];
  }
  function difficultyById(id) {
    return DIFFICULTIES.find((d) => d.id === id) || DIFFICULTIES[1];
  }

  function roomEstimate(input, settings) {
    const r = input.rooms;
    const s = settings.roomSqft;
    const raw =
      pos(r.offices) * pos(s.office) +
      pos(r.desks) * pos(s.desk) +
      pos(r.conferences) * pos(s.conference) +
      pos(r.restrooms) * pos(s.restroom) +
      pos(r.breakrooms) * pos(s.breakroom) +
      pos(r.exams) * pos(s.exam) +
      pos(r.otherSqft);
    const withHalls = raw * (1 + pos(settings.hallPct) / 100);
    return { raw, withHalls };
  }

  function paceSqft(areas, strideFt) {
    const stride = pos(strideFt) || 2.5;
    let total = 0;
    const rows = (areas || []).map((a) => {
      const lengthFt = pos(a.lengthSteps) * stride;
      const widthFt = pos(a.widthSteps) * stride;
      const sqft = lengthFt * widthFt;
      total += sqft;
      return { id: a.id, name: a.name, lengthFt, widthFt, sqft };
    });
    return { total, rows };
  }

  function listJoin(parts) {
    const clean = parts.filter(Boolean);
    if (clean.length === 0) return "";
    if (clean.length === 1) return clean[0];
    if (clean.length === 2) return clean[0] + " and " + clean[1];
    return clean.slice(0, -1).join(", ") + ", and " + clean[clean.length - 1];
  }

  function countPhrase(n, singular, plural) {
    if (!(n > 0)) return "";
    return n + " " + (n === 1 ? singular : plural);
  }

  function bandFor(grossMargin, settings) {
    const red = pos(settings.marginRedBelow) / 100;
    const blue = pos(settings.marginBlueAbove) / 100;
    if (!(grossMargin >= red)) {
      return { key: "red", label: "Under " + settings.marginRedBelow + "%" };
    }
    if (grossMargin > blue) {
      return { key: "blue", label: "Premium" };
    }
    return { key: "green", label: settings.marginRedBelow + "–" + settings.marginBlueAbove + "%" };
  }

  function priceTier(name, key, billRate, monthlyHours, laborCost, consumables, badgingMonthly, settings) {
    const rate = pos(billRate);
    const rawMonthly = monthlyHours * rate;
    const hasWork = monthlyHours > 0;
    const minimum = pos(settings.minMonthly);
    const floored = hasWork && rawMonthly < minimum;
    const monthly = hasWork ? Math.max(minimum, rawMonthly) : 0;
    const supplies = monthly * (pos(settings.suppliesPct) / 100);
    const overhead =
      settings.overheadMode === "flat"
        ? pos(settings.overheadFlat)
        : monthly * (pos(settings.overheadPct) / 100);
    const grossProfit = monthly - laborCost - supplies - consumables;
    const netProfit = grossProfit - overhead - badgingMonthly;
    const grossMargin = monthly > 0 ? grossProfit / monthly : 0;
    const netMargin = monthly > 0 ? netProfit / monthly : 0;
    return {
      key,
      name,
      rate,
      rawMonthly,
      monthly,
      floored,
      supplies,
      overhead,
      laborCost,
      consumables,
      badgingMonthly,
      grossProfit,
      netProfit,
      grossMargin,
      netMargin,
      band: hasWork ? bandFor(grossMargin, settings) : { key: "none", label: "" },
    };
  }

  function attachUnitPrices(tier, visitsPerMonth, sqft) {
    tier.perVisit = visitsPerMonth > 0 ? tier.monthly / visitsPerMonth : 0;
    tier.perSqftVisit = sqft > 0 && tier.perVisit ? tier.perVisit / sqft : 0;
    tier.perSqftMonth = sqft > 0 && tier.monthly ? tier.monthly / sqft : 0;
    return tier;
  }

  function quoteAtPrice(monthly, laborCost, consumables, badgingMonthly, settings) {
    const price = pos(monthly);
    const supplies = price * (pos(settings.suppliesPct) / 100);
    const overhead =
      settings.overheadMode === "flat"
        ? pos(settings.overheadFlat)
        : price * (pos(settings.overheadPct) / 100);
    const grossProfit = price - laborCost - supplies - consumables;
    const netProfit = grossProfit - overhead - badgingMonthly;
    const grossMargin = price > 0 ? grossProfit / price : 0;
    const netMargin = price > 0 ? netProfit / price : 0;
    return {
      monthly: price,
      supplies,
      overhead,
      grossProfit,
      netProfit,
      grossMargin,
      netMargin,
      band: price > 0 ? bandFor(grossMargin, settings) : { key: "none", label: "" },
      belowMinimum: price > 0 && price < pos(settings.minMonthly),
    };
  }

  function buildScope(input, settings, sqftUsed, building) {
    const r = input.rooms;
    const parts = [];
    if (input.sizeMode === "rooms") {
      parts.push(countPhrase(r.offices, "private office", "private offices"));
      parts.push(countPhrase(r.desks, "open workstation", "open workstations"));
      parts.push(countPhrase(r.conferences, "conference room", "conference rooms"));
      parts.push(countPhrase(r.restrooms, "restroom", "restrooms"));
      parts.push(countPhrase(r.breakrooms, "breakroom", "breakrooms"));
      parts.push(countPhrase(r.exams, "exam room", "exam rooms"));
      if (r.otherSqft > 0) parts.push(Math.round(r.otherSqft).toLocaleString("en-US") + " sq ft of other rooms");
    }
    const sqftText = Math.round(sqftUsed).toLocaleString("en-US");
    let paragraph;
    if (input.sizeMode === "rooms" && parts.filter(Boolean).length) {
      paragraph =
        "Nightly commercial cleaning for " +
        listJoin(parts) +
        ", about " +
        sqftText +
        " sq ft including hallways and common areas. " +
        building.label +
        " building.";
    } else if (input.sizeMode === "pace") {
      paragraph =
        "Nightly commercial cleaning for about " +
        sqftText +
        " sq ft of " +
        building.phrase +
        " space, measured on site.";
    } else if (sqftUsed > 0) {
      paragraph =
        "Nightly commercial cleaning for about " +
        sqftText +
        " sq ft of " +
        building.phrase +
        " space.";
    } else {
      paragraph = "Nightly commercial cleaning. Add a size to describe the space.";
    }

    const checklist = [
      "Trash removed and liners replaced",
      "Horizontal surfaces dusted and wiped",
      "Carpets vacuumed",
      "Hard floors dust-mopped and damp-mopped",
    ];
    if (r.restrooms > 0 || input.fixtures > 0 || input.sizeMode !== "rooms") {
      checklist.push("Restrooms cleaned and sanitized");
    }
    if (r.breakrooms > 0) checklist.push("Breakroom and kitchen surfaces cleaned");
    if (r.exams > 0) checklist.push("Exam and procedure rooms cleaned");
    if (input.paperSoap === "c3") {
      checklist.push("Paper towels, toilet paper, and soap supplied and restocked by C3");
    } else {
      checklist.push("Paper towels, toilet paper, and soap supplied by the client");
    }
    ADDON_DEFS.forEach((def) => {
      const addon = input.addons[def.id];
      if (!addon || !addon.on) return;
      const when = addon.freq === "month" ? "once a month" : "each visit";
      checklist.push(def.customer + " (" + when + ")");
    });

    const schedule = [];
    const nights = input.nights;
    if (nights >= 1 && nights <= 7) {
      schedule.push(nights + (nights === 1 ? " night" : " nights") + " per week");
    }
    if (input.afterHours.on) {
      schedule.push(
        input.afterHours.window
          ? "After-hours only, " + input.afterHours.window
          : "After-hours only"
      );
    }
    return { paragraph, checklist, schedule };
  }

  function calculate(rawInput, rawSettings) {
    const settings = mergeSettings(rawSettings);
    const input = mergeInput(rawInput);
    const building = buildingById(input.building);
    const difficulty = difficultyById(input.difficulty);
    const rooms = roomEstimate(input, settings);
    const pace = paceSqft(input.paceAreas, settings.strideFt);
    const known = pos(input.knownSqft);
    let sqft = 0;
    if (input.sizeMode === "rooms") sqft = rooms.withHalls;
    else if (input.sizeMode === "sqft") sqft = known;
    else sqft = pace.total;

    const rate = pos(settings.rates[building.id]);
    const nightsOk = input.nights >= 1 && input.nights <= 7;
    const nights = nightsOk ? input.nights : 0;
    const weeks = pos(settings.weeksPerMonth) || 4.33;
    const visitsPerMonth = nights * weeks;
    const messages = [];
    if (!nightsOk) messages.push("Nights per week must be from 1 to 7.");

    const productionRaw = rate > 0 ? sqft / rate : 0;
    const productionHours = productionRaw * difficulty.mult;
    const fixtureHours = (pos(input.fixtures) * pos(settings.fixtureMin)) / 60;
    const trashHours = (pos(input.trashPoints) * pos(settings.trashMin)) / 60;
    const extraFloors = input.noElevator ? Math.max(0, pos(input.floors) - 1) : 0;
    const floorHours = (extraFloors * pos(settings.extraFloorMin)) / 60;

    const addonDetail = {};
    let addonHours = 0;
    ADDON_DEFS.forEach((def) => {
      const addon = input.addons[def.id];
      let perVisit = 0;
      if (addon.on && addon.hours > 0) {
        perVisit = addon.freq === "month" ? (visitsPerMonth > 0 ? addon.hours / visitsPerMonth : 0) : addon.hours;
      }
      addonDetail[def.id] = { ...addon, perVisit };
      addonHours += perVisit;
    });

    const taskHours = productionHours + fixtureHours + trashHours + floorHours + addonHours;
    const hasSize = sqft > 0;
    const hasAdds = fixtureHours + trashHours + floorHours + addonHours > 0;
    let sizeHoursPerVisit = 0;
    let sizeMinApplied = false;
    if ((hasSize || hasAdds) && nightsOk && !(hasSize && rate <= 0)) {
      const minHours = pos(settings.minHours);
      if (taskHours < minHours) {
        sizeHoursPerVisit = minHours;
        sizeMinApplied = true;
      } else {
        sizeHoursPerVisit = taskHours;
      }
    }

    const laborMode = input.laborMode === "schedule" ? "schedule" : "estimate";
    const scheduledCrew = Math.max(0, Math.round(pos(input.crewCount)));
    const scheduledEach = pos(input.hoursPerCleaner);
    const scheduledHours = scheduledCrew * scheduledEach;
    let hoursPerVisit = 0;
    let minApplied = false;
    if (laborMode === "schedule") {
      if (nightsOk && scheduledHours > 0) hoursPerVisit = scheduledHours;
      else if (nightsOk) messages.push("Enter the crew and the hours each cleaner is on site.");
    } else if ((hasSize || hasAdds) && nightsOk) {
      if (hasSize && rate <= 0) {
        messages.push("Set a production rate for " + building.label + " before this can be priced.");
      } else {
        hoursPerVisit = sizeHoursPerVisit;
        minApplied = sizeMinApplied;
        if (sizeMinApplied) messages.push("Minimum " + pos(settings.minHours) + " hours per visit applies.");
      }
    }

    const monthlyHours = hoursPerVisit * visitsPerMonth;
    const burden = pos(settings.burdenPct) / 100;
    const loadedWage = pos(settings.wage) * (1 + burden);
    const cleaningLabor = monthlyHours * loadedWage;
    const travelHoursPerVisit = (pos(input.driveMin) * 2) / 60;
    const travelCostPerVisit = travelHoursPerVisit * loadedWage;
    const travelMonthly = travelCostPerVisit * visitsPerMonth;
    const laborCost = cleaningLabor + travelMonthly;

    const consumables = input.paperSoap === "c3" ? pos(input.consumables) : 0;
    const amortMonths = pos(settings.badgingAmortMonths) || 12;
    const badgingMonthly = input.badging.on ? pos(input.badging.cost) / amortMonths : 0;

    const tiers = {
      floor: priceTier("Floor", "floor", settings.billFloor, monthlyHours, laborCost, consumables, badgingMonthly, settings),
      target: priceTier("Target", "target", settings.billTarget, monthlyHours, laborCost, consumables, badgingMonthly, settings),
      premium: priceTier("Premium", "premium", settings.billPremium, monthlyHours, laborCost, consumables, badgingMonthly, settings),
    };
    Object.keys(tiers).forEach((key) => attachUnitPrices(tiers[key], visitsPerMonth, sqft));

    const crew = laborMode === "schedule"
      ? (hoursPerVisit > 0 ? scheduledCrew : 0)
      : (hoursPerVisit <= 4 || hoursPerVisit === 0 ? (hoursPerVisit === 0 ? 0 : 1) : Math.ceil(hoursPerVisit / 4));
    const onSiteHours = laborMode === "schedule"
      ? (hoursPerVisit > 0 ? scheduledEach : 0)
      : (crew > 0 ? hoursPerVisit / crew : 0);
    const staffing = laborMode === "schedule" && scheduledHours > 0
      ? {
          sizeHours: sizeHoursPerVisit,
          scheduledHours,
          gap: sizeHoursPerVisit > 0 ? (scheduledHours - sizeHoursPerVisit) / sizeHoursPerVisit : null,
          text: staffingLine(sizeHoursPerVisit, scheduledHours),
        }
      : null;

    const redLine = pos(settings.marginRedBelow) / 100;
    const healthyLine = pos(settings.netHealthyPct) / 100;
    const target = tiers.target;
    const premium = tiers.premium;
    let verdict;
    if (!(hoursPerVisit > 0) || !nightsOk) {
      verdict = {
        level: "empty",
        title: "Enter the walkthrough",
        detail: !nightsOk
          ? "Nights per week must be from 1 to 7."
          : (messages[0] || (laborMode === "schedule"
            ? "Enter the crew and the hours each cleaner is on site."
            : "Add a size, or a fixture, trash, or floor add, to price this account.")),
      };
    } else if (target.rawMonthly < pos(settings.minMonthly)) {
      verdict = {
        level: "red",
        title: "Pass or reprice",
        detail:
          "Target price before the minimum is below the $" +
          Math.round(settings.minMonthly).toLocaleString("en-US") +
          " monthly minimum. The cards show the minimum, and this account is still below it.",
      };
    } else if (target.grossMargin < redLine && premium.grossMargin < redLine) {
      verdict = {
        level: "red",
        title: "Pass or reprice",
        detail:
          "Gross margin is under " +
          settings.marginRedBelow +
          "% at target and at premium. Raise the price, cut the hours, or pass.",
      };
    } else if (target.grossMargin < redLine && premium.grossMargin >= redLine) {
      verdict = {
        level: "yellow",
        title: "Only at premium",
        detail:
          "Target gross margin is under " +
          settings.marginRedBelow +
          "%. Premium clears the line. Do not sell this at floor or target.",
      };
    } else if (target.netMargin < healthyLine) {
      verdict = {
        level: "yellow",
        title: "Only at target or premium",
        detail:
          "Target gross margin clears " +
          settings.marginRedBelow +
          "%, but net margin after overhead is under the healthy line of " +
          settings.netHealthyPct +
          "%. Quote target or premium, and check overhead before you discount.",
      };
    } else {
      const floorNote =
        tiers.floor.grossMargin < redLine
          ? " Floor is under " + settings.marginRedBelow + "%. Quote target or premium."
          : "";
      verdict = {
        level: "green",
        title: "Take it",
        detail:
          "Margin at target is " +
          (target.grossMargin * 100).toFixed(1) +
          "% gross and " +
          (target.netMargin * 100).toFixed(1) +
          "% net after overhead. That clears " +
          settings.marginRedBelow +
          "% with a healthy net." +
          floorNote,
      };
    }

    let proposed = null;
    if (input.proposedMonthly) {
      if (monthlyHours > 0) {
        proposed = quoteAtPrice(input.proposedMonthly, laborCost, consumables, badgingMonthly, settings);
        proposed.pending = false;
        proposed.perVisit = visitsPerMonth > 0 ? proposed.monthly / visitsPerMonth : 0;
        proposed.perSqftVisit = sqft > 0 ? proposed.perVisit / sqft : 0;
        proposed.perSqftMonth = sqft > 0 ? proposed.monthly / sqft : 0;
        proposed.effectiveHourly = monthlyHours > 0 ? proposed.monthly / monthlyHours : 0;
      } else {
        proposed = {
          monthly: input.proposedMonthly,
          pending: true,
          perVisit: 0,
          perSqftVisit: 0,
          perSqftMonth: 0,
          grossMargin: 0,
          netMargin: 0,
          band: { key: "none", label: "" },
          belowMinimum: input.proposedMonthly < pos(settings.minMonthly),
        };
      }
    }

    let customerKey = input.customerPriceSource;
    let customerFallback = false;
    if (customerKey === "proposed" && !proposed) {
      customerKey = "target";
      customerFallback = true;
    }
    const customerTier = customerKey === "proposed" ? null : tiers[customerKey];
    const customerMonthly = customerKey === "proposed" ? (proposed ? proposed.monthly : 0) : customerTier.monthly;

    const specialtyRate = Math.min(65, Math.max(50, pos(input.specialty.rate) || 55));
    let specialty = null;
    if (input.specialty.on) {
      const hours = pos(input.specialty.hours);
      const perVisit = input.specialty.freq === "month" ? 0 : hours * specialtyRate;
      const monthly =
        input.specialty.freq === "month"
          ? hours * specialtyRate
          : perVisit * visitsPerMonth;
      specialty = {
        on: true,
        hours,
        rate: specialtyRate,
        freq: input.specialty.freq,
        perVisit: input.specialty.freq === "month" ? (visitsPerMonth > 0 ? monthly / visitsPerMonth : 0) : perVisit,
        monthly,
        priced: hours > 0 && specialtyRate > 0,
      };
    }

    const suggestedDeepHours = roundHours(Math.max(0, (productionHours + fixtureHours + trashHours + floorHours) * (pos(settings.deepCleanMultiplier) || 3)));
    const deepRate = Math.min(65, Math.max(50, pos(input.deepClean.rate) || 55));
    const deepHours = input.deepClean.hours == null ? suggestedDeepHours : pos(input.deepClean.hours);
    const deepClean = {
      on: Boolean(input.deepClean.on),
      hours: deepHours,
      suggestedHours: suggestedDeepHours,
      usingSuggestion: input.deepClean.hours == null,
      rate: deepRate,
      price: deepHours * deepRate,
    };

    const scope = buildScope(input, settings, sqft, building);
    if (laborMode === "schedule" && crew > 0 && onSiteHours > 0 && nightsOk) {
      const hourLabel = trimNumber(onSiteHours);
      const nightLabel = nights + (nights === 1 ? " night" : " nights");
      const crewLabel = crew + (crew === 1 ? " cleaner" : " cleaners");
      const hourWord = hourLabel === "1" ? " hour" : " hours";
      scope.schedule = scope.schedule.filter((line) => !/nights? per week/.test(line));
      scope.schedule.unshift(crewLabel + ", " + hourLabel + hourWord + " per night, " + nightLabel + " per week");
    }
    const annualPct = pos(settings.annualIncreasePct);
    const annualIncrease = customerMonthly * (annualPct / 100);

    let actual = null;
    if (input.actualHours && hoursPerVisit > 0 && customerMonthly > 0) {
      const actualMonthlyHours = input.actualHours * visitsPerMonth;
      const actualLabor = actualMonthlyHours * loadedWage + travelMonthly;
      const quote = quoteAtPrice(customerMonthly, actualLabor, consumables, badgingMonthly, settings);
      const overPct = (input.actualHours - hoursPerVisit) / hoursPerVisit;
      actual = {
        hoursPerVisit: input.actualHours,
        estimatedHours: hoursPerVisit,
        monthlyHours: actualMonthlyHours,
        overPct,
        flag: overPct > 0.1,
        grossMargin: quote.grossMargin,
        netMargin: quote.netMargin,
        grossProfit: quote.grossProfit,
        netProfit: quote.netProfit,
        quoted: customerMonthly,
        band: quote.band,
      };
    }

    const crossCheck = rooms.withHalls > 0 && (known > 0 || pace.total > 0);
    let crossGap = null;
    if (rooms.withHalls > 0 && known > 0) {
      crossGap = (known - rooms.withHalls) / rooms.withHalls;
    }

    const optional = [];
    if (deepClean.on && deepClean.price > 0) {
      optional.push({
        title: "Takeover deep clean",
        detail: "One time, on its own proposal. Not part of the monthly price.",
        price: deepClean.price,
        cadence: "one time",
      });
    }
    if (specialty && specialty.priced) {
      optional.push({
        title: "Floor scrub and burnish",
        detail: "Specialty work, priced on its own and not part of the monthly price.",
        price: specialty.freq === "month" ? specialty.monthly : specialty.perVisit,
        cadence: specialty.freq === "month" ? "per month" : "per visit",
        alsoMonthly: specialty.freq === "visit" ? specialty.monthly : 0,
      });
    }

    const customer = {
      clientName: input.clientName,
      address: input.address,
      date: input.date,
      paragraph: scope.paragraph,
      checklist: scope.checklist,
      schedule: scope.schedule,
      monthly: customerMonthly,
      optional,
      guarantee: "Satisfaction guarantee — if a clean misses the mark, call and we put it right.",
      spotCheck: "Owners do monthly on-site spot checks.",
      contactName: "Zach",
      contactPhone: "(215) 901-7844",
      contactTel: "+12159017844",
    };

    return {
      input,
      settings,
      building,
      difficulty,
      sqft: {
        used: sqft,
        mode: input.sizeMode,
        roomsRaw: rooms.raw,
        rooms: rooms.withHalls,
        known,
        pace: pace.total,
        paceRows: pace.rows,
        hallPct: settings.hallPct,
        crossCheck,
        crossGap,
      },
      nights,
      visitsPerMonth,
      rate,
      laborMode,
      staffing,
      hours: {
        production: productionHours,
        fixture: fixtureHours,
        trash: trashHours,
        floors: floorHours,
        addons: addonHours,
        addonDetail,
        task: taskHours,
        sizePerVisit: sizeHoursPerVisit,
        perVisit: hoursPerVisit,
        monthly: monthlyHours,
        minApplied,
        extraFloors,
      },
      crew: { size: crew, onSiteHours, mode: laborMode },
      wage: { base: settings.wage, burdenPct: settings.burdenPct, loaded: loadedWage },
      travel: {
        minutesOneWay: input.driveMin,
        hoursPerVisit: travelHoursPerVisit,
        costPerVisit: travelCostPerVisit,
        monthly: travelMonthly,
      },
      labor: { cleaning: cleaningLabor, travel: travelMonthly, total: laborCost },
      consumables,
      badging: {
        on: input.badging.on,
        oneTime: input.badging.on ? pos(input.badging.cost) : 0,
        monthly: badgingMonthly,
        amortMonths,
      },
      tiers,
      proposed,
      verdict,
      customerPrice: {
        source: customerKey,
        requested: input.customerPriceSource,
        fallback: customerFallback,
        monthly: customerMonthly,
      },
      specialty,
      deepClean,
      actual,
      annual: { pct: annualPct, increase: annualIncrease, next: customerMonthly + annualIncrease },
      customer,
      messages,
    };
  }

  return {
    DEFAULT_SETTINGS,
    BUILDINGS,
    DIFFICULTIES,
    ADDON_DEFS,
    mergeSettings,
    emptyInput,
    mergeInput,
    fixedScheduleContractInput,
    calculate,
  };

  function trimNumber(n) {
    const rounded = Math.round(n * 100) / 100;
    return String(rounded);
  }

  function staffingLine(sizeHours, scheduledHours) {
    const scheduledText = (Math.round(scheduledHours * 10) / 10).toFixed(1);
    if (!(sizeHours > 0)) {
      return "Add a size to compare this schedule with the sq ft estimate. Scheduled time is " + scheduledText + " hrs/night.";
    }
    const sizeText = (Math.round(sizeHours * 10) / 10).toFixed(1);
    const gap = (scheduledHours - sizeHours) / sizeHours;
    if (Math.abs(gap) < 0.005) {
      return "Size estimate: " + sizeText + " hrs/night vs scheduled " + scheduledText + ", scheduled matches the size estimate.";
    }
    const points = (Math.abs(gap) * 100).toFixed(1).replace(/\.0$/, "");
    const dir = gap > 0 ? "more" : "less";
    return "Size estimate: " + sizeText + " hrs/night vs scheduled " + scheduledText + ", scheduled is " + points + "% " + dir + ".";
  }
});
