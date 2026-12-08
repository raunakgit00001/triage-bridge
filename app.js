/**
 * TriageBridge — Extraction, Deterministic Verification, Voice, OCR, Live Weather & ER Locator
 * Security-hardened client-side architecture ($0 offline engine + optional $0 AI Studio Gemini mode).
 */

(function (root) {
  "use strict";

  const DB = typeof window !== "undefined" ? window.CLINICAL_DB : require("./clinical-db.js");
  const QR = typeof window !== "undefined" ? window.QRSvg : require("./qr-svg.js");

  const LIMITS = {
    MAX_FILES: 5,
    MAX_IMAGE_BYTES: 10 * 1024 * 1024,
    MAX_TEXT_BYTES: 512 * 1024,
    FETCH_TIMEOUT_MS: 12000,
    ALLOWED_IMAGE_TYPES: new Set(["image/png", "image/jpeg", "image/webp", "image/gif"]),
    ALLOWED_TEXT_EXTS: /\.(txt|csv|json)$/i
  };

  function escapeRegex(str) {
    return str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  }

  function stripAllergyClausesForMedMatching(text) {
    return (text || "")
      .replace(/\b(?:known\s+)?allerg(?:y|ies|ic)(?:\s+to)?\s*[:\-]?\s*[^\n.;]+/gi, " ")
      .replace(/\b(?:penicillin|amoxicillin|aspirin|sulfa)\s+(?:rash|hives|allergy)\b/gi, " ");
  }

  const COMPILED_MED_CACHE = new WeakMap();
  const KEYWORD_REGEX_CACHE = new Map();

  function getCompiledMeds(db) {
    if (COMPILED_MED_CACHE.has(db)) return COMPILED_MED_CACHE.get(db);
    const compiled = Object.entries(db.MEDICATIONS).map(([key, info]) => ({
      key,
      generic: info.generic,
      drugClass: info.drugClass,
      aliases: info.aliases.map((alias) => ({
        alias,
        pattern: new RegExp(`(^|[^a-z0-9])(${escapeRegex(alias)})(?=$|[^a-z0-9])`, "gi")
      }))
    }));
    COMPILED_MED_CACHE.set(db, compiled);
    return compiled;
  }

  function hasNonNegatedKeyword(lowerText, keyword) {
    const key = keyword.toLowerCase();
    let pattern = KEYWORD_REGEX_CACHE.get(key);
    if (!pattern) {
      pattern = new RegExp(escapeRegex(key), "gi");
      KEYWORD_REGEX_CACHE.set(key, pattern);
    }
    pattern.lastIndex = 0;
    let match;
    while ((match = pattern.exec(lowerText)) !== null) {
      const prefix = lowerText.slice(Math.max(0, match.index - 32), match.index);
      const isNegated = /\b(?:no|not|without|denies|denied|never|negative\s+for|free\s+of)\s+(?:any\s+|history\s+of\s+)?$/i.test(prefix);
      if (!isNegated) return true;
    }
    return false;
  }

  function extractDoseNearMatch(sourceText, endIndex) {
    const windowSlice = sourceText.slice(endIndex, Math.min(sourceText.length, endIndex + 36));
    const doseMatch = windowSlice.match(
      /^\s*(?:\([^)]+\))?\s*(\d+(?:\.\d+)?\s*(?:mg|mcg|g|ml|iu|units?|puffs?|tabs?)(?:\s*(?:od|bd|tid|qid|qhs|prn|daily|twice|once|\d+x\/day|q\d+h))*)/i
    );
    return doseMatch ? doseMatch[1].trim() : "";
  }

  /**
   * Matches active medications from unstructured text using canonical dictionary + negation & dose extraction.
   */
  function matchMedicationsInText(text, db = DB) {
    const source = stripAllergyClausesForMedMatching(text).trim();
    if (!source) return [];
    const found = [];

    for (const entry of getCompiledMeds(db)) {
      const evidenceParts = [];
      let detectedDose = "";

      for (const { alias, pattern } of entry.aliases) {
        pattern.lastIndex = 0;
        let match;
        let hasPositiveMention = false;

        while ((match = pattern.exec(source)) !== null) {
          const aliasStart = match.index + match[1].length;
          const aliasEnd = aliasStart + match[2].length;
          const prefix = source.slice(Math.max(0, aliasStart - 32), aliasStart);
          const isNegatedMed = /\b(?:no|not(?:\s+taking|\s+on)?|no\s+longer(?:\s+taking|\s+on)?|stopped(?:\s+taking)?|discontinued(?:\s+taking)?|never\s+took|off)\s+(?:any\s+)?$/i.test(prefix);

          if (!isNegatedMed) {
            hasPositiveMention = true;
            if (!detectedDose) {
              detectedDose = extractDoseNearMatch(source, aliasEnd);
            }
          }
        }

        if (hasPositiveMention) {
          evidenceParts.push(alias);
        }
      }

      if (evidenceParts.length > 0) {
        found.push({
          key: entry.key,
          generic: entry.generic,
          drugClass: entry.drugClass,
          matchedEvidence: evidenceParts.join(", ") + (detectedDose ? ` (${detectedDose})` : "")
        });
      }
    }
    return found;
  }

  /**
   * Extracts allergies mentioned inline in messy notes/voice in addition to explicit field.
   */
  function extractAllergies(explicitAllergies, combinedText, db = DB) {
    const tokens = new Set();
    const cleanExplicit = (explicitAllergies || "").trim();
    if (cleanExplicit && !/^(none|no known|nkda|n\/a)/i.test(cleanExplicit)) {
      cleanExplicit.split(/[,;]+/).forEach((part) => {
        const p = part.trim();
        if (p) tokens.add(p);
      });
    }

    const lower = (combinedText || "").toLowerCase();
    const allergyClauses = lower.match(/(?:allergic to|allergy[:\s-]+)([a-z0-9\s,/-]{2,48})/gi) || [];
    const candidateTerms = ["penicillin", "amoxicillin", "augmentin", "aspirin", "nsaid", "ibuprofen", "sulfa", "sulfonamide"];

    for (const clause of allergyClauses) {
      for (const term of candidateTerms) {
        if (clause.includes(term)) {
          tokens.add(term.charAt(0).toUpperCase() + term.slice(1));
        }
      }
    }

    for (const term of candidateTerms) {
      const p = new RegExp(`${escapeRegex(term)}\\s*(?:allergy|rash|hives|\\(hives|\\(rash)`, "i");
      if (p.test(lower)) {
        tokens.add(term.charAt(0).toUpperCase() + term.slice(1));
      }
    }

    return Array.from(tokens);
  }

  /**
   * Offline NLP/Keyword Extractor ($0, zero API key required).
   */
  function extractOffline(payload, db = DB) {
    const combined = [payload.voiceText, payload.messyNotes, payload.ocrText, payload.hazardContext]
      .filter(Boolean)
      .join("\n");
    const medications = matchMedicationsInText(
      [payload.voiceText, payload.messyNotes, payload.ocrText].filter(Boolean).join("\n"),
      db
    );
    const allergies = extractAllergies(payload.allergies, combined, db);

    let age = (payload.age || "").trim();
    if (!age) {
      const ageMatch = combined.match(/\b(\d{1,3})\s*(?:yo|y\/o|yr|year[s]?\s*old)\b/i) ||
        combined.match(/\b(?:dad|mom|mother|father|patient|age)\s*(?:is|:)?\s*(\d{1,3})\b/i);
      if (ageMatch) age = ageMatch[1];
    }

    const summaryParts = [];
    if (payload.voiceText && payload.voiceText.trim()) summaryParts.push(payload.voiceText.trim());
    if (payload.messyNotes && payload.messyNotes.trim()) summaryParts.push("Notes/Labels: " + payload.messyNotes.trim());
    if (payload.hazardContext && payload.hazardContext.trim()) summaryParts.push("Weather/Traffic/News: " + payload.hazardContext.trim());

    return {
      engine: "Offline Verified Engine ($0)",
      patientAge: age || "Unknown",
      patientSex: payload.sex || "Unknown",
      allergies,
      medications,
      combinedText: combined,
      hazardText: [payload.hazardContext, payload.voiceText, payload.messyNotes].filter(Boolean).join("\n"),
      symptomSummary: summaryParts.join("\n\n") || "No symptom description provided."
    };
  }

  /**
   * Deterministic Clinical & Environmental Verification Layer.
   */
  function verifyClinicalCase(extracted, regionCode = "US", db = DB) {
    const medKeys = new Set(extracted.medications.map((m) => m.key));
    const lowerAllergies = extracted.allergies.map((a) => a.toLowerCase());
    const lowerText = (extracted.combinedText || "").toLowerCase();
    const lowerHazard = (extracted.hazardText || extracted.combinedText || "").toLowerCase();
    const alerts = [];

    // 1. Drug-Drug Interactions
    for (const rule of db.DRUG_INTERACTIONS) {
      const hasA = rule.groupA.some((k) => medKeys.has(k));
      const hasB = rule.groupB.some((k) => medKeys.has(k));
      if (hasA && hasB) {
        alerts.push({
          id: rule.id,
          severity: rule.severity,
          title: rule.title,
          detail: rule.mechanism,
          action: rule.erAction,
          source: rule.source
        });
      }
    }

    // 2. Drug-Allergy Cross-Reactions
    for (const rule of db.ALLERGY_RULES) {
      const hasAllergy = lowerAllergies.some((a) => rule.allergens.some((alg) => a.includes(alg)));
      const hasDrug = rule.drugs.some((k) => medKeys.has(k));
      if (hasAllergy && hasDrug) {
        alerts.push({
          id: rule.id,
          severity: rule.severity,
          title: rule.title,
          detail: "Detected medication conflicts with documented patient allergy.",
          action: rule.erAction,
          source: "Deterministic Allergy Cross-Check"
        });
      }
    }

    // 3. Clinical Context Warnings (Head trauma on anticoagulants, Metformin + contrast)
    for (const rule of db.CONTEXT_RULES) {
      const hasDrug = rule.drugs.some((k) => medKeys.has(k));
      const hasContext = rule.symptomPatterns.some((pat) => hasNonNegatedKeyword(lowerText, pat));
      if (hasDrug && hasContext) {
        alerts.push({
          id: rule.id,
          severity: rule.severity,
          title: rule.title,
          detail: "High-risk clinical context triggered by active medication + current symptoms.",
          action: rule.erAction,
          source: "Emergency Clinical Protocol"
        });
      }
    }

    // 4. Environmental / Weather / Traffic / Local News Hazard Rules
    const envRules = db.ENVIRONMENTAL_RULES || [];
    for (const rule of envRules) {
      const hasHazard = rule.hazardPatterns.some((pat) => hasNonNegatedKeyword(lowerHazard, pat));
      const drugMatch = rule.drugs.length === 0 || rule.drugs.some((k) => medKeys.has(k));
      if (hasHazard && drugMatch) {
        alerts.push({
          id: rule.id,
          severity: rule.severity,
          title: rule.title,
          detail: "Environmental, weather, or transport hazard impacts clinical safety or ER access.",
          action: rule.erAction,
          source: "Environmental & Disaster Protocol"
        });
      }
    }

    // 5. Red-Flag Symptom Triage
    const matchedProtocols = [];
    for (const proto of db.RED_FLAG_PROTOCOLS) {
      if (proto.keywords.some((kw) => hasNonNegatedKeyword(lowerText, kw))) {
        matchedProtocols.push(proto);
      }
    }

    const hasCriticalAlert = alerts.some((a) => a.severity === "CRITICAL");
    const hasHighAlert = alerts.some((a) => a.severity === "HIGH");
    const hasRedProtocol = matchedProtocols.some((p) => p.urgency === "RED");
    const hasOrangeProtocol = matchedProtocols.some((p) => p.urgency === "ORANGE");

    let urgencyTier = "GREEN";
    if (hasRedProtocol || hasCriticalAlert) {
      urgencyTier = "RED";
    } else if (hasOrangeProtocol || hasHighAlert || alerts.length > 0) {
      urgencyTier = "ORANGE";
    }

    let headline = "Low-Urgency Medication Check — No Critical Conflicts Found";
    if (matchedProtocols.length > 0) {
      headline = matchedProtocols[0].label;
    } else if (hasCriticalAlert) {
      headline = "CRITICAL Medication / Allergy Conflict Detected";
    } else if (urgencyTier === "ORANGE") {
      headline = "Urgent Clinical / Hazard Review Recommended";
    }

    const dos = new Set();
    const donts = new Set();

    for (const proto of matchedProtocols) {
      proto.dos.forEach((d) => dos.add(d));
      proto.donts.forEach((d) => donts.add(d));
    }

    if (alerts.some((a) => a.id === "ENV_ROUTE_DISRUPTION")) {
      dos.add("Report flooded streets or closed bridges immediately to emergency dispatch so EMS routes around hazards.");
      donts.add("Do NOT attempt to drive through flooded roads or downed power lines.");
    }
    if (alerts.some((a) => a.id === "ENV_HEAT_TOXICITY")) {
      dos.add("Move patient to coolest shaded/ventilated room and cool skin while awaiting evaluation.");
    }

    if (dos.size === 0) {
      dos.add("Bring all original pill bottles or this printed ER Handoff Card to any clinic visit.");
      dos.add("Confirm exact timing and dose of the last medication taken.");
    }
    if (donts.size === 0) {
      donts.add("Do not stop prescribed maintenance medications (like blood pressure or heart pills) without clinician advice.");
    }

    const regionInfo = db.EMERGENCY_NUMBERS[regionCode] || db.EMERGENCY_NUMBERS.US;
    const medNames = extracted.medications.map((m) => m.generic).join(", ") || "none identified";
    const allergyText = extracted.allergies.length ? extracted.allergies.join(", ") : "none reported";
    const criticalWarningLine = alerts.length > 0 ? ` CRITICAL ALERT: ${alerts[0].title}.` : "";
    const routeNote = alerts.some((a) => a.id === "ENV_ROUTE_DISRUPTION")
      ? " Local road/flood hazard reported on access route."
      : "";

    const emergencyActionPhrase = urgencyTier === "RED"
      ? `I need an emergency ambulance immediately (calling ${regionInfo.number}).`
      : `I am seeking medical guidance for a patient.`;

    const dispatcherScript =
      `${emergencyActionPhrase} Patient is ${extracted.patientAge !== "Unknown" ? `${extracted.patientAge}-year-old` : "an adult"} ${extracted.patientSex !== "Unknown" ? extracted.patientSex.toLowerCase() : "person"}. ` +
      `Main issue: ${headline}. Known allergies: ${allergyText}. ` +
      `Medications involved: ${medNames}.${criticalWarningLine}${routeNote}`;

    return {
      urgencyTier,
      headline,
      emergencyNumber: regionInfo.number,
      alerts,
      dos: Array.from(dos),
      donts: Array.from(donts),
      dispatcherScript,
      matchedProtocols: matchedProtocols.map((p) => p.label)
    };
  }

  /**
   * Builds a compact string (<= 230 bytes) so offline QR Version <= 9 scans fast and reliably.
   */
  function buildCompactQrPayload(extracted, verified) {
    const meds = extracted.medications.map((m) => m.generic.split(" / ")[0]).join(",") || "None";
    const algs = extracted.allergies.join(",") || "NKDA";
    const warns = verified.alerts.map((a) => a.id).join(",") || "None";
    const raw = `TB|${verified.urgencyTier}|${extracted.patientAge}/${extracted.patientSex}|ALG:${algs}|MED:${meds}|WARN:${warns}|CALL:${verified.emergencyNumber}`;
    return raw.slice(0, 225);
  }

  const TriageEngine = {
    matchMedicationsInText,
    extractAllergies,
    extractOffline,
    verifyClinicalCase,
    buildCompactQrPayload
  };

  if (typeof module !== "undefined" && module.exports) {
    module.exports = TriageEngine;
  }
  if (typeof window !== "undefined") {
    window.TriageEngine = TriageEngine;
  }

  // ---------------- BROWSER UI CONTROLLER ----------------
  if (typeof document === "undefined") return;

  const state = {
    attachments: [],
    recognition: null,
    isRecording: false,
    isSpeaking: false,
    activeSpeakBtn: null,
    lastReportText: "",
    lastSpeakSummary: ""
  };

  const els = {};

  function cacheElements() {
    const ids = [
      "textSizeToggle", "themeToggle", "clearAllBtn", "demoChips", "voiceLang",
      "voiceBtn", "voiceBtnLabel", "voiceInput", "voiceStatus", "ocrStatus",
      "dropZone", "fileInput", "attachmentList", "messyNotes", "hazardContext",
      "liveWeatherBtn", "weatherStatus", "patientAge", "patientSex",
      "patientAllergies", "regionSelect", "activeModeBadge", "geminiConfig",
      "geminiKey", "clearKeyBtn", "geminiModel", "analyzeBtn", "emptyState",
      "resultsContainer", "urgencyBanner", "urgencyTier", "urgencyHeadline",
      "provenanceNote", "emergencyNumberDisplay", "speakPlanBtn", "alertCountBadge",
      "alertsList", "speakScriptBtn", "copyScriptBtn", "dispatcherScript",
      "dosList", "dontsList", "copyCardBtn", "printCardBtn", "cardPatientMeta",
      "cardTimestamp", "cardAllergies", "medsTableBody", "cardSymptomSummary",
      "qrTarget", "gpsHospitalBtn", "cityInput", "searchHospitalBtn",
      "hospitalStatus", "hospitalList"
    ];
    ids.forEach((id) => {
      els[id] = document.getElementById(id);
    });
  }

  async function fetchWithTimeout(url, options = {}, timeoutMs = LIMITS.FETCH_TIMEOUT_MS) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      return await fetch(url, { ...options, signal: controller.signal });
    } finally {
      clearTimeout(timer);
    }
  }

  function initUI() {
    cacheElements();

    for (const [code, info] of Object.entries(DB.EMERGENCY_NUMBERS)) {
      const opt = document.createElement("option");
      opt.value = code;
      opt.textContent = info.label;
      els.regionSelect.appendChild(opt);
    }

    DB.DEMO_SCENARIOS.forEach((scenario) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "demo-chip";

      const badge = document.createElement("span");
      let badgeClass = "demo-chip-badge";
      if (scenario.badge.includes("SAFE")) badgeClass += " safe";
      else if (scenario.badge.includes("WEATHER")) badgeClass += " env";
      badge.className = badgeClass;
      badge.textContent = scenario.badge;

      const title = document.createElement("span");
      title.className = "demo-chip-title";
      title.textContent = scenario.title;

      btn.appendChild(badge);
      btn.appendChild(title);
      btn.addEventListener("click", () => loadScenario(scenario, btn));
      els.demoChips.appendChild(btn);
    });

    // Accessibility toggles
    els.themeToggle.addEventListener("click", () => {
      const rootEl = document.documentElement;
      const isDark = rootEl.getAttribute("data-theme") === "dark";
      const next = isDark ? "light" : "dark";
      rootEl.setAttribute("data-theme", next);
      els.themeToggle.textContent = next === "dark" ? "Light Mode" : "Dark Mode";
      els.themeToggle.setAttribute("aria-pressed", String(next === "light"));
    });

    els.textSizeToggle.addEventListener("click", () => {
      const rootEl = document.documentElement;
      const isLarge = rootEl.getAttribute("data-text-size") === "large";
      const next = isLarge ? "normal" : "large";
      rootEl.setAttribute("data-text-size", next);
      els.textSizeToggle.textContent = next === "large" ? "Standard Text" : "Easy Large Text";
      els.textSizeToggle.setAttribute("aria-pressed", String(next === "large"));
    });

    // Engine switcher & Clear Key
    document.querySelectorAll('input[name="engineMode"]').forEach((radio) => {
      radio.addEventListener("change", () => {
        const mode = getSelectedMode();
        els.geminiConfig.classList.toggle("hidden", mode !== "gemini");
        els.activeModeBadge.textContent = mode === "gemini"
          ? "Gemini Free Mode + Local Rules"
          : "Offline Verified Engine";
      });
    });

    els.clearKeyBtn.addEventListener("click", () => {
      els.geminiKey.value = "";
      els.geminiKey.focus();
    });

    els.clearAllBtn.addEventListener("click", resetAll);
    els.voiceBtn.addEventListener("click", toggleVoiceDictation);
    els.liveWeatherBtn.addEventListener("click", fetchLiveWeatherIntoContext);

    // Drop zone & File input
    els.dropZone.addEventListener("click", () => els.fileInput.click());
    els.dropZone.addEventListener("keydown", (e) => {
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        els.fileInput.click();
      }
    });
    els.dropZone.addEventListener("dragover", (e) => {
      e.preventDefault();
      els.dropZone.classList.add("dragover");
    });
    els.dropZone.addEventListener("dragleave", () => els.dropZone.classList.remove("dragover"));
    els.dropZone.addEventListener("drop", (e) => {
      e.preventDefault();
      els.dropZone.classList.remove("dragover");
      if (e.dataTransfer.files.length) handleFiles(e.dataTransfer.files);
    });
    els.fileInput.addEventListener("change", (e) => {
      if (e.target.files.length) handleFiles(e.target.files);
      e.target.value = "";
    });

    // Actions & keyboard shortcuts
    els.analyzeBtn.addEventListener("click", runAnalysis);
    document.addEventListener("keydown", (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
        runAnalysis();
      } else if (e.key === "Escape") {
        if (state.isRecording && state.recognition) state.recognition.stop();
        stopSpeech();
      }
    });

    els.printCardBtn.addEventListener("click", () => window.print());
    els.copyScriptBtn.addEventListener("click", () => copyText(els.dispatcherScript.textContent, els.copyScriptBtn));
    els.copyCardBtn.addEventListener("click", () => copyText(state.lastReportText, els.copyCardBtn));
    els.speakPlanBtn.addEventListener("click", () => toggleSpeak(state.lastSpeakSummary, els.speakPlanBtn));
    els.speakScriptBtn.addEventListener("click", () => toggleSpeak(els.dispatcherScript.textContent, els.speakScriptBtn));

    els.gpsHospitalBtn.addEventListener("click", findHospitalsByGPS);
    els.searchHospitalBtn.addEventListener("click", findHospitalsByCity);
  }

  function getSelectedMode() {
    const checked = document.querySelector('input[name="engineMode"]:checked');
    return checked ? checked.value : "offline";
  }

  function loadScenario(scenario, clickedBtn) {
    document.querySelectorAll(".demo-chip").forEach((c) => c.classList.remove("active"));
    clickedBtn.classList.add("active");

    els.voiceInput.value = scenario.voiceText;
    els.messyNotes.value = scenario.messyNotes;
    els.hazardContext.value = scenario.hazardContext || "";
    els.patientAge.value = scenario.age;
    els.patientSex.value = scenario.sex;
    els.patientAllergies.value = scenario.allergies;
    els.regionSelect.value = scenario.region;
    runAnalysis();
  }

  function resetAll() {
    document.querySelectorAll(".demo-chip").forEach((c) => c.classList.remove("active"));
    els.voiceInput.value = "";
    els.messyNotes.value = "";
    els.hazardContext.value = "";
    els.patientAge.value = "";
    els.patientSex.value = "";
    els.patientAllergies.value = "";
    state.attachments = [];
    renderAttachments();
    els.ocrStatus.textContent = "Ready";
    els.voiceStatus.textContent = "";
    els.weatherStatus.textContent = "";
    stopSpeech();
    els.emptyState.classList.remove("hidden");
    els.resultsContainer.classList.add("hidden");
  }

  // ---------------- TEXT-TO-SPEECH (ACCESSIBILITY) ----------------
  function stopSpeech() {
    if (typeof window !== "undefined" && "speechSynthesis" in window) {
      window.speechSynthesis.cancel();
    }
    state.isSpeaking = false;
    state.activeSpeakBtn = null;
    if (els.speakPlanBtn) {
      els.speakPlanBtn.textContent = "Read Plan Aloud";
      els.speakPlanBtn.setAttribute("aria-pressed", "false");
    }
    if (els.speakScriptBtn) {
      els.speakScriptBtn.textContent = "Read Script";
    }
  }

  function toggleSpeak(text, btn) {
    if (!("speechSynthesis" in window)) {
      btn.textContent = "TTS unsupported";
      return;
    }
    if (state.isSpeaking && state.activeSpeakBtn === btn) {
      stopSpeech();
      return;
    }
    const cleanText = (text || "").trim();
    if (!cleanText) return;

    stopSpeech();
    const utter = new SpeechSynthesisUtterance(cleanText);
    utter.rate = 0.96;
    utter.onend = () => stopSpeech();
    utter.onerror = () => stopSpeech();

    state.isSpeaking = true;
    state.activeSpeakBtn = btn;
    btn.textContent = "Stop Audio";
    if (btn === els.speakPlanBtn) btn.setAttribute("aria-pressed", "true");
    window.speechSynthesis.speak(utter);
  }

  // ---------------- VOICE DICTATION ----------------
  function toggleVoiceDictation() {
    const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SpeechRec) {
      els.voiceStatus.textContent = "Speech recognition unavailable in this browser. Use Chrome/Edge or type directly.";
      return;
    }

    if (state.isRecording && state.recognition) {
      state.recognition.stop();
      return;
    }

    const rec = new SpeechRec();
    rec.lang = els.voiceLang.value;
    rec.continuous = true;
    rec.interimResults = true;

    rec.onstart = () => {
      state.isRecording = true;
      els.voiceBtn.classList.add("recording");
      els.voiceBtn.setAttribute("aria-pressed", "true");
      els.voiceBtnLabel.textContent = "Stop Dictation";
      els.voiceStatus.textContent = "Listening... speak clearly (press Esc to stop).";
    };

    rec.onresult = (event) => {
      let interim = "";
      let finalChunk = "";
      for (let i = event.resultIndex; i < event.results.length; i++) {
        const transcript = event.results[i][0].transcript;
        if (event.results[i].isFinal) finalChunk += transcript + " ";
        else interim += transcript;
      }
      if (finalChunk) {
        els.voiceInput.value = (els.voiceInput.value + " " + finalChunk).trim().slice(0, 8000);
      }
      els.voiceStatus.textContent = interim ? "Hearing: " + interim : "Listening...";
    };

    rec.onerror = (event) => {
      els.voiceStatus.textContent = "Voice error: " + event.error + " (Check mic permissions or type below).";
    };

    rec.onend = () => {
      state.isRecording = false;
      els.voiceBtn.classList.remove("recording");
      els.voiceBtn.setAttribute("aria-pressed", "false");
      els.voiceBtnLabel.textContent = "Dictate Voice";
    };

    state.recognition = rec;
    rec.start();
  }

  // ---------------- FILE VALIDATION & CLIENT-SIDE OCR ----------------
  async function handleFiles(fileList) {
    for (const file of Array.from(fileList)) {
      if (state.attachments.length >= LIMITS.MAX_FILES) {
        els.ocrStatus.textContent = `Maximum ${LIMITS.MAX_FILES} attachments allowed.`;
        break;
      }

      if (LIMITS.ALLOWED_IMAGE_TYPES.has(file.type)) {
        if (file.size > LIMITS.MAX_IMAGE_BYTES) {
          els.ocrStatus.textContent = `${file.name} exceeds 10 MB limit.`;
          continue;
        }
        const dataUrl = await readAsDataURL(file);
        const base64 = dataUrl.split(",")[1] || "";
        const item = {
          name: file.name,
          type: "image",
          dataUrl,
          base64,
          mimeType: file.type,
          ocrText: ""
        };
        state.attachments.push(item);
        renderAttachments();
        await runClientOCR(item);
      } else if (LIMITS.ALLOWED_TEXT_EXTS.test(file.name)) {
        if (file.size > LIMITS.MAX_TEXT_BYTES) {
          els.ocrStatus.textContent = `${file.name} exceeds 512 KB text limit.`;
          continue;
        }
        const text = (await file.text()).slice(0, 10000);
        els.messyNotes.value = (els.messyNotes.value + `\n\n[${file.name}]\n` + text).trim().slice(0, 15000);
        els.ocrStatus.textContent = "Loaded text from " + file.name;
      } else {
        els.ocrStatus.textContent = `Skipped unsupported file type: ${file.name}`;
      }
    }
  }

  function readAsDataURL(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ""));
      reader.onerror = () => reject(new Error("Failed to read file"));
      reader.readAsDataURL(file);
    });
  }

  async function runClientOCR(item) {
    if (typeof window.Tesseract === "undefined") {
      els.ocrStatus.textContent = "Offline OCR unavailable (CDN not loaded). Paste text or use Gemini Free Mode.";
      return;
    }
    try {
      els.ocrStatus.textContent = "Running browser OCR on " + item.name + "...";
      const result = await window.Tesseract.recognize(item.dataUrl, "eng");
      const text = (result && result.data && result.data.text ? result.data.text : "").trim();
      item.ocrText = text;
      if (text) {
        els.messyNotes.value = (els.messyNotes.value + `\n\n[OCR: ${item.name}]\n` + text).trim().slice(0, 15000);
        els.ocrStatus.textContent = "OCR extracted text from " + item.name;
      } else {
        els.ocrStatus.textContent = "No clear printed text in " + item.name + " (use Gemini Free Mode for handwriting).";
      }
    } catch (err) {
      els.ocrStatus.textContent = "OCR error (" + err.message + "). Paste notes or use Gemini Free Mode.";
    }
  }

  function renderAttachments() {
    els.attachmentList.textContent = "";
    state.attachments.forEach((att, idx) => {
      const wrap = document.createElement("div");
      wrap.className = "attachment-item";

      if (att.type === "image") {
        const img = document.createElement("img");
        img.src = att.dataUrl;
        img.alt = att.name;
        wrap.appendChild(img);
      }

      const name = document.createElement("span");
      name.textContent = att.name;
      wrap.appendChild(name);

      const rm = document.createElement("button");
      rm.type = "button";
      rm.className = "attachment-remove";
      rm.setAttribute("aria-label", "Remove " + att.name);
      rm.textContent = "×";
      rm.addEventListener("click", () => {
        state.attachments.splice(idx, 1);
        renderAttachments();
      });
      wrap.appendChild(rm);

      els.attachmentList.appendChild(wrap);
    });
  }

  // ---------------- LIVE WEATHER (OPEN-METEO, $0 NO KEY) ----------------
  function fetchLiveWeatherIntoContext() {
    if (!navigator.geolocation) {
      els.weatherStatus.textContent = "GPS unavailable in browser—type weather/traffic notes directly above.";
      return;
    }
    els.weatherStatus.textContent = "Checking GPS & live Open-Meteo weather...";
    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        try {
          const lat = pos.coords.latitude;
          const lon = pos.coords.longitude;
          const url = `https://api.open-meteo.com/v1/forecast?latitude=${encodeURIComponent(lat)}&longitude=${encodeURIComponent(lon)}&current=temperature_2m,precipitation,wind_speed_10m,weather_code`;
          const res = await fetchWithTimeout(url);
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          const data = await res.json();
          const cur = data.current || {};
          const temp = cur.temperature_2m;
          const precip = cur.precipitation;
          const wind = cur.wind_speed_10m;
          const flags = [];
          if (typeof temp === "number" && temp >= 35) flags.push("extreme heat / heatwave");
          if (typeof precip === "number" && precip >= 5) flags.push("heavy rain / flood risk");
          if (typeof wind === "number" && wind >= 45) flags.push("high wind storm hazard");

          const note = `Live Weather: ${temp ?? "?"}°C, precip ${precip ?? 0}mm, wind ${wind ?? 0}km/h${flags.length ? " (" + flags.join(", ") + ")" : ""}.`;
          els.hazardContext.value = (els.hazardContext.value + " " + note).trim().slice(0, 2000);
          els.weatherStatus.textContent = "Added live Open-Meteo weather context ($0, no API key).";
        } catch (err) {
          els.weatherStatus.textContent = "Weather fetch failed (" + err.message + "). Enter manually if needed.";
        }
      },
      (err) => {
        els.weatherStatus.textContent = "GPS denied (" + err.message + "). Type weather/traffic notes directly.";
      },
      { timeout: 8000 }
    );
  }

  // ---------------- GEMINI FREE TIER EXTRACTION ----------------
  async function extractWithGemini(payload, apiKey, modelName) {
    const model = (modelName || "gemini-2.5-flash").trim();
    if (!/^[a-zA-Z0-9._-]+$/.test(model)) {
      throw new Error("Invalid Gemini model name format.");
    }
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey.trim())}`;

    const systemPrompt =
      "You are a clinical intake parser. Extract structured facts from messy voice transcripts, notes, environmental/traffic alerts, and prescription bottle photos. " +
      "Return ONLY valid JSON matching this schema: " +
      '{"patientAge":"string","patientSex":"string","allergies":["string"],"medications":[{"genericOrBrand":"string","evidence":"string"}],"symptomSummary":"string"}. ' +
      "Never invent medications not present in the input.";

    const parts = [
      {
        text: systemPrompt + "\n\nUser input:\nVoice/Situation: " + (payload.voiceText || "(none)") +
          "\nNotes/OCR: " + (payload.messyNotes || "(none)") +
          "\nWeather/Traffic/News: " + (payload.hazardContext || "(none)") +
          "\nExplicit Age: " + (payload.age || "unknown") +
          "\nExplicit Sex: " + (payload.sex || "unknown") +
          "\nExplicit Allergies: " + (payload.allergies || "unknown")
      }
    ];

    for (const att of state.attachments) {
      if (att.type === "image" && att.base64) {
        parts.push({
          inlineData: {
            mimeType: att.mimeType || "image/jpeg",
            data: att.base64
          }
        });
      }
    }

    const res = await fetchWithTimeout(
      url,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          contents: [{ role: "user", parts }],
          generationConfig: {
            temperature: 0.1,
            responseMimeType: "application/json"
          }
        })
      },
      18000
    );

    if (!res.ok) {
      const errBody = await res.text().catch(() => "");
      throw new Error(`Gemini HTTP ${res.status}: ${errBody.slice(0, 120)}`);
    }

    const data = await res.json();
    const rawText = data?.candidates?.[0]?.content?.parts?.[0]?.text || "{}";
    const parsed = JSON.parse(rawText);

    const offline = extractOffline(payload, DB);
    const medNamesFromGemini = Array.isArray(parsed.medications)
      ? parsed.medications.map((m) => `${m.genericOrBrand || ""} ${m.evidence || ""}`).join(" ")
      : "";
    const geminiMeds = matchMedicationsInText(medNamesFromGemini, DB);

    const medMap = new Map();
    [...offline.medications, ...geminiMeds].forEach((m) => {
      if (!medMap.has(m.key)) medMap.set(m.key, m);
    });

    const allergySet = new Set(offline.allergies);
    if (Array.isArray(parsed.allergies)) {
      parsed.allergies.forEach((a) => {
        if (a && !/^(none|unknown|n\/a)/i.test(String(a))) allergySet.add(String(a).trim());
      });
    }

    return {
      engine: `Gemini (${model}) + Deterministic Verification`,
      patientAge: parsed.patientAge && parsed.patientAge !== "unknown" ? String(parsed.patientAge) : offline.patientAge,
      patientSex: parsed.patientSex && parsed.patientSex !== "unknown" ? String(parsed.patientSex) : offline.patientSex,
      allergies: Array.from(allergySet),
      medications: Array.from(medMap.values()),
      combinedText: offline.combinedText + " " + (parsed.symptomSummary || ""),
      hazardText: offline.hazardText,
      symptomSummary: parsed.symptomSummary || offline.symptomSummary
    };
  }

  // ---------------- ORCHESTRATOR & RENDERING ----------------
  async function runAnalysis() {
    stopSpeech();

    const payload = {
      voiceText: els.voiceInput.value,
      messyNotes: els.messyNotes.value,
      ocrText: state.attachments.map((a) => a.ocrText).filter(Boolean).join("\n"),
      hazardContext: els.hazardContext.value,
      age: els.patientAge.value,
      sex: els.patientSex.value,
      allergies: els.patientAllergies.value
    };

    const mode = getSelectedMode();
    const apiKey = els.geminiKey.value.trim();

    els.analyzeBtn.disabled = true;
    els.analyzeBtn.textContent = "Verifying Clinical & Hazard Data...";

    let extracted;
    let fallbackReason = "";

    try {
      if (mode === "gemini" && apiKey) {
        extracted = await extractWithGemini(payload, apiKey, els.geminiModel.value);
      } else {
        if (mode === "gemini" && !apiKey) {
          fallbackReason = "No Gemini key entered — used Offline Verified Engine ($0).";
        }
        extracted = extractOffline(payload, DB);
      }
    } catch (err) {
      fallbackReason = `Gemini unavailable (${err.message}) — seamlessly fell back to Offline Verified Engine.`;
      extracted = extractOffline(payload, DB);
    } finally {
      els.analyzeBtn.disabled = false;
      els.analyzeBtn.textContent = "Convert Chaos → Verified ER Action Plan";
    }

    const verified = verifyClinicalCase(extracted, els.regionSelect.value, DB);
    renderResults(extracted, verified, fallbackReason);
  }

  function renderResults(extracted, verified, fallbackReason) {
    els.emptyState.classList.add("hidden");
    els.resultsContainer.classList.remove("hidden");

    els.urgencyBanner.className = `urgency-banner tier-${verified.urgencyTier}`;
    const tierMap = {
      RED: "IMMEDIATE EMERGENCY — CALL NOW",
      ORANGE: "URGENT EVALUATION NEEDED",
      GREEN: "STANDARD REVIEW — NO CRITICAL RED FLAGS"
    };
    els.urgencyTier.textContent = tierMap[verified.urgencyTier];
    els.urgencyHeadline.textContent = verified.headline;
    els.emergencyNumberDisplay.textContent = verified.emergencyNumber;
    els.provenanceNote.textContent = fallbackReason
      ? `${fallbackReason} | Safety checks verified deterministically.`
      : `Extracted via ${extracted.engine} | Safety checks verified deterministically.`;

    // Build spoken summary for Read Plan Aloud
    const topAlertSpeech = verified.alerts.length > 0
      ? `Warning: ${verified.alerts.map((a) => a.title + ". " + a.action).join(" ")}`
      : "No critical drug or allergy conflicts detected.";
    state.lastSpeakSummary = `${tierMap[verified.urgencyTier]}. ${verified.headline}. ${topAlertSpeech} Dispatcher script: ${verified.dispatcherScript}`;

    // Alerts
    els.alertsList.textContent = "";
    els.alertCountBadge.textContent = `${verified.alerts.length} Alert${verified.alerts.length === 1 ? "" : "s"}`;
    els.alertCountBadge.className = "pill " + (verified.alerts.length > 0 ? "pill-danger" : "pill-safe");

    if (verified.alerts.length === 0) {
      const safeCard = document.createElement("div");
      safeCard.className = "alert-item sev-SAFE";
      const strong = document.createElement("strong");
      strong.textContent = "No high-risk drug interactions, allergy conflicts, or hazard flags matched.";
      const p = document.createElement("p");
      p.textContent = "Always verify complete medication history with a licensed pharmacist or clinician.";
      safeCard.appendChild(strong);
      safeCard.appendChild(p);
      els.alertsList.appendChild(safeCard);
    } else {
      verified.alerts.forEach((alert) => {
        const item = document.createElement("div");
        item.className = `alert-item sev-${alert.severity}`;

        const top = document.createElement("div");
        top.className = "alert-top";
        const title = document.createElement("strong");
        title.textContent = alert.title;
        const sev = document.createElement("span");
        sev.className = "alert-sev";
        sev.textContent = alert.severity;
        top.appendChild(title);
        top.appendChild(sev);

        const detail = document.createElement("p");
        detail.textContent = alert.detail;

        const action = document.createElement("p");
        const actLabel = document.createElement("strong");
        actLabel.textContent = "Verified Action: ";
        action.appendChild(actLabel);
        action.appendChild(document.createTextNode(alert.action));

        item.appendChild(top);
        item.appendChild(detail);
        item.appendChild(action);
        els.alertsList.appendChild(item);
      });
    }

    els.dispatcherScript.textContent = verified.dispatcherScript;
    renderList(els.dosList, verified.dos);
    renderList(els.dontsList, verified.donts);

    els.cardPatientMeta.textContent = `Age: ${extracted.patientAge} | Sex: ${extracted.patientSex}`;
    els.cardTimestamp.textContent = new Date().toLocaleString();
    els.cardAllergies.textContent = extracted.allergies.length ? extracted.allergies.join(", ") : "None reported";
    els.cardSymptomSummary.textContent = extracted.symptomSummary;

    els.medsTableBody.textContent = "";
    if (extracted.medications.length === 0) {
      const tr = document.createElement("tr");
      const td = document.createElement("td");
      td.colSpan = 3;
      td.textContent = "No recognized medications extracted from input.";
      tr.appendChild(td);
      els.medsTableBody.appendChild(tr);
    } else {
      extracted.medications.forEach((med) => {
        const tr = document.createElement("tr");
        const td1 = document.createElement("td");
        td1.textContent = med.generic;
        const td2 = document.createElement("td");
        td2.textContent = med.matchedEvidence;
        const td3 = document.createElement("td");
        td3.textContent = med.drugClass;
        tr.appendChild(td1);
        tr.appendChild(td2);
        tr.appendChild(td3);
        els.medsTableBody.appendChild(tr);
      });
    }

    const alertLines = verified.alerts.map((a) => `[${a.severity}] ${a.title} -> ${a.action}`).join("\n");
    state.lastReportText =
      `TRIAGEBRIDGE ER HANDOFF\n` +
      `Urgency: ${verified.urgencyTier} (${verified.headline})\n` +
      `Patient: Age ${extracted.patientAge}, Sex ${extracted.patientSex}\n` +
      `Allergies: ${els.cardAllergies.textContent}\n` +
      `Meds: ${extracted.medications.map((m) => m.generic + " [" + m.matchedEvidence + "]").join(", ") || "None"}\n` +
      `Alerts:\n${alertLines || "None"}\n` +
      `Summary:\n${extracted.symptomSummary}`;

    renderQRCode(buildCompactQrPayload(extracted, verified));
  }

  function renderList(ul, items) {
    ul.textContent = "";
    items.forEach((txt) => {
      const li = document.createElement("li");
      li.textContent = txt;
      ul.appendChild(li);
    });
  }

  function renderQRCode(text) {
    els.qrTarget.textContent = "";
    if (!QR || typeof QR.createSvgElement !== "function") {
      const msg = document.createElement("small");
      msg.textContent = "Use Print / Copy Text for handoff.";
      els.qrTarget.appendChild(msg);
      return;
    }
    try {
      const svgEl = QR.createSvgElement(text, 3);
      els.qrTarget.appendChild(svgEl);
    } catch {
      const msg = document.createElement("small");
      msg.textContent = "Summary exceeded QR size — use Print / Copy Text.";
      els.qrTarget.appendChild(msg);
    }
  }

  async function copyText(text, btn) {
    try {
      await navigator.clipboard.writeText(text || "");
      const old = btn.textContent;
      btn.textContent = "Copied!";
      setTimeout(() => { btn.textContent = old; }, 1500);
    } catch {
      btn.textContent = "Copy failed";
    }
  }

  // ---------------- FREE OPENSTREETMAP ER FINDER ----------------
  function findHospitalsByGPS() {
    if (!navigator.geolocation) {
      els.hospitalStatus.textContent = "Geolocation not supported by your browser. Enter a city name instead.";
      return;
    }
    els.hospitalStatus.textContent = "Requesting GPS coordinates...";
    navigator.geolocation.getCurrentPosition(
      (pos) => queryOverpassHospitals(pos.coords.latitude, pos.coords.longitude),
      (err) => {
        els.hospitalStatus.textContent = `GPS blocked (${err.message}). Enter a city name instead.`;
      },
      { timeout: 8000 }
    );
  }

  async function findHospitalsByCity() {
    const city = els.cityInput.value.trim();
    if (!city) {
      els.hospitalStatus.textContent = "Enter a city or neighborhood first.";
      return;
    }
    els.hospitalStatus.textContent = `Looking up "${city}" via OpenStreetMap...`;
    try {
      const geoRes = await fetchWithTimeout(
        `https://nominatim.openstreetmap.org/search?format=json&limit=1&q=${encodeURIComponent(city)}`
      );
      if (!geoRes.ok) throw new Error(`HTTP ${geoRes.status}`);
      const geoData = await geoRes.json();
      if (!Array.isArray(geoData) || !geoData.length) {
        els.hospitalStatus.textContent = "Location not found. Try adding state or country.";
        return;
      }
      const lat = parseFloat(geoData[0].lat);
      const lon = parseFloat(geoData[0].lon);
      if (!Number.isFinite(lat) || !Number.isFinite(lon)) {
        els.hospitalStatus.textContent = "Invalid coordinates returned.";
        return;
      }
      await queryOverpassHospitals(lat, lon);
    } catch (err) {
      els.hospitalStatus.textContent = "OSM lookup failed (" + err.message + "). Call emergency services directly.";
    }
  }

  async function queryOverpassHospitals(lat, lon) {
    els.hospitalStatus.textContent = "Searching nearby hospitals within 10km (OpenStreetMap)...";
    els.hospitalList.textContent = "";
    const query = `[out:json][timeout:12];(node["amenity"="hospital"](around:10000,${lat},${lon});way["amenity"="hospital"](around:10000,${lat},${lon}););out center 10;`;
    try {
      const res = await fetchWithTimeout("https://overpass-api.de/api/interpreter", {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: "data=" + encodeURIComponent(query)
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      const elements = (data.elements || [])
        .map((el) => {
          const elLat = Number(el.lat || el.center?.lat);
          const elLon = Number(el.lon || el.center?.lon);
          return {
            name: el.tags?.name || "Hospital / Medical Center",
            emergency: el.tags?.emergency || "",
            lat: elLat,
            lon: elLon,
            distKm: Number.isFinite(elLat) && Number.isFinite(elLon) ? haversineKm(lat, lon, elLat, elLon) : 999
          };
        })
        .filter((h) => Number.isFinite(h.lat) && Number.isFinite(h.lon))
        .sort((a, b) => a.distKm - b.distKm)
        .slice(0, 6);

      if (!elements.length) {
        els.hospitalStatus.textContent = "No hospitals mapped within 10km in OpenStreetMap. Call local emergency services.";
        return;
      }

      els.hospitalStatus.textContent = `Found ${elements.length} nearby hospitals:`;
      elements.forEach((h) => {
        const li = document.createElement("li");
        li.className = "hospital-item";

        const info = document.createElement("div");
        const strong = document.createElement("strong");
        strong.textContent = h.name;
        const meta = document.createElement("div");
        meta.className = "helper-text";
        meta.textContent = `${h.distKm.toFixed(1)} km away` + (h.emergency === "yes" ? " • Emergency Dept tagged" : "");
        info.appendChild(strong);
        info.appendChild(meta);

        const link = document.createElement("a");
        link.href = `https://www.openstreetmap.org/directions?from=${encodeURIComponent(lat + "," + lon)}&to=${encodeURIComponent(h.lat + "," + h.lon)}`;
        link.target = "_blank";
        link.rel = "noopener noreferrer";
        link.textContent = "Directions →";

        li.appendChild(info);
        li.appendChild(link);
        els.hospitalList.appendChild(li);
      });
    } catch (err) {
      els.hospitalStatus.textContent = "Hospital lookup unavailable (" + err.message + ").";
    }
  }

  function haversineKm(lat1, lon1, lat2, lon2) {
    const toRad = (deg) => (deg * Math.PI) / 180;
    const R = 6371;
    const dLat = toRad(lat2 - lat1);
    const dLon = toRad(lon2 - lon1);
    const a = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
    return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  }

  document.addEventListener("DOMContentLoaded", initUI);
})(typeof window !== "undefined" ? window : globalThis);
