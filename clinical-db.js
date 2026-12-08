/**
 * TriageBridge — Verified Deterministic Clinical Knowledge Base
 *
 * All safety-critical checks (drug-drug interactions, allergy cross-reactions,
 * and emergency red-flag protocols) run deterministically against this curated
 * ruleset rather than relying on unverified LLM generation.
 */

const CLINICAL_DB_EXPORT = (function () {
  "use strict";

  const EMERGENCY_NUMBERS = {
    US: { label: "United States / Canada (911)", number: "911" },
    IN: { label: "India (112 / 108 Ambulance)", number: "112 / 108" },
    UK: { label: "United Kingdom (999)", number: "999" },
    EU: { label: "European Union (112)", number: "112" },
    AU: { label: "Australia (000)", number: "000" }
  };

  /**
   * Maps brand names, regional names, and misspellings to canonical generic keys.
   */
  const MEDICATIONS = {
    nitroglycerin: {
      generic: "Nitroglycerin",
      drugClass: "Nitrate vasodilator",
      aliases: ["nitroglycerin", "nitrostat", "nitro", "glyceryl trinitrate", "sorbitrate", "isosorbide", "gtN", "gtn"]
    },
    sildenafil: {
      generic: "Sildenafil",
      drugClass: "PDE5 inhibitor",
      aliases: ["sildenafil", "viagra", "revatio", "blue pill", "kamagra"]
    },
    tadalafil: {
      generic: "Tadalafil",
      drugClass: "PDE5 inhibitor",
      aliases: ["tadalafil", "cialis", "adcirca"]
    },
    warfarin: {
      generic: "Warfarin",
      drugClass: "Vitamin K antagonist anticoagulant",
      aliases: ["warfarin", "coumadin", "jantoven", "acitrom"]
    },
    apixaban: {
      generic: "Apixaban",
      drugClass: "DOAC anticoagulant",
      aliases: ["apixaban", "eliquis"]
    },
    rivaroxaban: {
      generic: "Rivaroxaban",
      drugClass: "DOAC anticoagulant",
      aliases: ["rivaroxaban", "xarelto"]
    },
    aspirin: {
      generic: "Aspirin",
      drugClass: "NSAID / Antiplatelet",
      aliases: ["aspirin", "ecotrin", "disprin", "ecosprin", "acetylsalicylic acid", "asa"]
    },
    ibuprofen: {
      generic: "Ibuprofen",
      drugClass: "NSAID",
      aliases: ["ibuprofen", "advil", "motrin", "brufen", "nurofen", "combiflam"]
    },
    naproxen: {
      generic: "Naproxen",
      drugClass: "NSAID",
      aliases: ["naproxen", "aleve", "naprosyn"]
    },
    diclofenac: {
      generic: "Diclofenac",
      drugClass: "NSAID",
      aliases: ["diclofenac", "voltaren", "voveran"]
    },
    acetaminophen: {
      generic: "Acetaminophen / Paracetamol",
      drugClass: "Analgesic / Antipyretic",
      aliases: ["acetaminophen", "paracetamol", "tylenol", "dolo", "crocin", "calpol", "panadol"]
    },
    clopidogrel: {
      generic: "Clopidogrel",
      drugClass: "Antiplatelet",
      aliases: ["clopidogrel", "plavix", "clopilet"]
    },
    metformin: {
      generic: "Metformin",
      drugClass: "Biguanide antidiabetic",
      aliases: ["metformin", "glucophage", "glycomet"]
    },
    insulin: {
      generic: "Insulin",
      drugClass: "Antidiabetic hormone",
      aliases: ["insulin", "lantus", "novolog", "humalog", "apidra", "levemir", "mixtard"]
    },
    glimepiride: {
      generic: "Glimepiride",
      drugClass: "Sulfonylurea antidiabetic",
      aliases: ["glimepiride", "amaryl", "glipizide", "glyburide"]
    },
    lisinopril: {
      generic: "Lisinopril",
      drugClass: "ACE inhibitor",
      aliases: ["lisinopril", "zestril", "prinivil", "enalapril", "ramipril"]
    },
    losartan: {
      generic: "Losartan",
      drugClass: "ARB antihypertensive",
      aliases: ["losartan", "cozaar", "telmisartan", "telma"]
    },
    amlodipine: {
      generic: "Amlodipine",
      drugClass: "Calcium channel blocker",
      aliases: ["amlodipine", "norvasc", "amlokind"]
    },
    metoprolol: {
      generic: "Metoprolol",
      drugClass: "Beta-blocker",
      aliases: ["metoprolol", "lopressor", "toprol", "atenolol", "propranolol", "inderal"]
    },
    atorvastatin: {
      generic: "Atorvastatin",
      drugClass: "Statin",
      aliases: ["atorvastatin", "lipitor", "rosuvastatin", "crestor"]
    },
    furosemide: {
      generic: "Furosemide",
      drugClass: "Loop diuretic",
      aliases: ["furosemide", "lasix"]
    },
    potassium: {
      generic: "Potassium Chloride",
      drugClass: "Electrolyte supplement",
      aliases: ["potassium chloride", "klor-con", "k-dur", "potassium supplement"]
    },
    digoxin: {
      generic: "Digoxin",
      drugClass: "Cardiac glycoside",
      aliases: ["digoxin", "lanoxin"]
    },
    amiodarone: {
      generic: "Amiodarone",
      drugClass: "Class III antiarrhythmic",
      aliases: ["amiodarone", "cordarone", "pacerone"]
    },
    amoxicillin: {
      generic: "Amoxicillin / Augmentin",
      drugClass: "Penicillin-class antibiotic",
      aliases: ["amoxicillin", "augmentin", "amoxil", "mox", "ampicillin", "penicillin", "amox"]
    },
    azithromycin: {
      generic: "Azithromycin",
      drugClass: "Macrolide antibiotic",
      aliases: ["azithromycin", "zithromax", "z-pak", "azithral"]
    },
    ciprofloxacin: {
      generic: "Ciprofloxacin",
      drugClass: "Fluoroquinolone antibiotic",
      aliases: ["ciprofloxacin", "cipro", "ciplox", "levofloxacin"]
    },
    sertraline: {
      generic: "Sertraline / SSRI",
      drugClass: "SSRI antidepressant",
      aliases: ["sertraline", "zoloft", "fluoxetine", "prozac", "escitalopram", "lexapro", "citalopram"]
    },
    tramadol: {
      generic: "Tramadol",
      drugClass: "Opioid / SNRI analgesic",
      aliases: ["tramadol", "ultram", "ultracet"]
    },
    oxycodone: {
      generic: "Oxycodone / Opioid",
      drugClass: "Opioid analgesic",
      aliases: ["oxycodone", "percocet", "oxycontin", "hydrocodone", "vicodin", "morphine", "codeine"]
    },
    alprazolam: {
      generic: "Alprazolam / Benzodiazepine",
      drugClass: "Benzodiazepine",
      aliases: ["alprazolam", "xanax", "diazepam", "valium", "lorazepam", "ativan", "clonazepam"]
    },
    lithium: {
      generic: "Lithium",
      drugClass: "Mood stabilizer",
      aliases: ["lithium", "lithobid", "eskalith"]
    },
    albuterol: {
      generic: "Albuterol / Salbutamol",
      drugClass: "Short-acting beta-agonist bronchodilator",
      aliases: ["albuterol", "salbutamol", "ventolin", "proair", "asthalin", "inhaler"]
    },
    epinephrine: {
      generic: "Epinephrine",
      drugClass: "Alpha/Beta agonist (Anaphylaxis rescue)",
      aliases: ["epinephrine", "epipen", "adrenaline"]
    },
    prednisone: {
      generic: "Prednisone / Steroid",
      drugClass: "Corticosteroid",
      aliases: ["prednisone", "prednisolone", "methylprednisolone", "medrol", "dexamethasone"]
    }
  };

  /**
   * Verified Drug-Drug Interaction Rules.
   */
  const DRUG_INTERACTIONS = [
    {
      id: "DDI_NITRATE_PDE5",
      groupA: ["nitroglycerin"],
      groupB: ["sildenafil", "tadalafil"],
      severity: "CRITICAL",
      title: "FATAL HYPOTENSION RISK: Nitrates + PDE5 Inhibitor",
      mechanism: "Combined nitric-oxide vasodilation causes severe, refractory drop in blood pressure and cardiovascular collapse.",
      erAction: "DO NOT administer nitroglycerin or any nitrates if sildenafil/tadalafil was taken within 24–48 hours. Alert paramedics immediately.",
      source: "FDA Boxed / Contraindication Warning"
    },
    {
      id: "DDI_ANTICOAG_NSAID",
      groupA: ["warfarin", "apixaban", "rivaroxaban"],
      groupB: ["ibuprofen", "naproxen", "diclofenac", "aspirin"],
      severity: "CRITICAL",
      title: "SEVERE BLEEDING RISK: Anticoagulant + NSAID / Aspirin",
      mechanism: "Additive mucosal irritation and antiplatelet/anticoagulant inhibition markedly increases GI and intracranial hemorrhage risk.",
      erAction: "Flag for immediate coagulation panel (INR / CBC), avoid further NSAIDs, and monitor closely for internal/head bleeding.",
      source: "Clinical Anticoagulation Safety Guidelines"
    },
    {
      id: "DDI_BENZO_OPIOID",
      groupA: ["alprazolam"],
      groupB: ["oxycodone", "tramadol"],
      severity: "CRITICAL",
      title: "RESPIRATORY DEPRESSION RISK: Benzodiazepine + Opioid",
      mechanism: "Synergistic central nervous system depression can cause fatal hypoventilation and coma.",
      erAction: "Monitor airway/oxygen saturation continuously; keep naloxone (Narcan) accessible.",
      source: "FDA Boxed Warning"
    },
    {
      id: "DDI_SSRI_TRAMADOL",
      groupA: ["sertraline"],
      groupB: ["tramadol"],
      severity: "HIGH",
      title: "SEROTONIN SYNDROME & SEIZURE RISK: SSRI + Tramadol",
      mechanism: "Excessive serotonergic activity and lowered seizure threshold.",
      erAction: "Assess for agitation, clonus, hyperthermia, tachycardia, or confusion.",
      source: "FDA Drug Safety Communication"
    },
    {
      id: "DDI_DIGOXIN_AMIO_LASIX",
      groupA: ["digoxin"],
      groupB: ["amiodarone", "furosemide"],
      severity: "HIGH",
      title: "DIGOXIN TOXICITY RISK: Digoxin + Amiodarone / Loop Diuretic",
      mechanism: "Amiodarone raises serum digoxin levels; furosemide-induced hypokalemia sensitizes myocardium to digoxin arrhythmias.",
      erAction: "Obtain urgent ECG, serum potassium, and digoxin level.",
      source: "ACC/AHA Heart Failure Guidelines"
    },
    {
      id: "DDI_LITHIUM_NSAID_DIURETIC",
      groupA: ["lithium"],
      groupB: ["ibuprofen", "naproxen", "diclofenac", "furosemide", "lisinopril"],
      severity: "HIGH",
      title: "LITHIUM TOXICITY RISK: Reduced Renal Clearance",
      mechanism: "NSAIDs, loop diuretics, and ACE inhibitors impair renal lithium excretion, elevating levels into toxic range.",
      erAction: "Check serum lithium level, renal function (BMP), and assess for tremor/ataxia/confusion.",
      source: "Clinical Psychopharmacology Alert"
    },
    {
      id: "DDI_ACE_POTASSIUM",
      groupA: ["lisinopril", "losartan"],
      groupB: ["potassium"],
      severity: "HIGH",
      title: "HYPERKALEMIA RISK: ACEi/ARB + Potassium Supplement",
      mechanism: "Decreased aldosterone secretion impairs potassium excretion, risking lethal cardiac arrhythmias.",
      erAction: "Check ECG and stat serum electrolytes (potassium & creatinine).",
      source: "KDIGO / Renal Safety Guidelines"
    },
    {
      id: "DDI_TRIPLE_WHAMMY",
      groupA: ["lisinopril", "losartan"],
      groupB: ["ibuprofen", "naproxen", "diclofenac"],
      severity: "MODERATE",
      title: "ACUTE KIDNEY INJURY RISK: ACEi/ARB + NSAID",
      mechanism: "Constricts afferent while dilating efferent glomerular arterioles, sharply reducing GFR—especially with diuretics or dehydration.",
      erAction: "Hold NSAIDs; check creatinine/BUN and hydration status.",
      source: "Nephrology Safety Alert"
    },
    {
      id: "DDI_DUAL_ANTIPLATELET_NSAID",
      groupA: ["clopidogrel"],
      groupB: ["ibuprofen", "naproxen", "diclofenac"],
      severity: "HIGH",
      title: "BLEEDING RISK: Clopidogrel + NSAID",
      mechanism: "Combined platelet inhibition and GI mucosal injury increases hemorrhage risk.",
      erAction: "Avoid NSAIDs and assess for melena, bruising, or anemia.",
      source: "AHA/ACC Antiplatelet Guidelines"
    },
    {
      id: "DDI_INSULIN_SULFONYLUREA",
      groupA: ["insulin"],
      groupB: ["glimepiride"],
      severity: "MODERATE",
      title: "SEVERE HYPOGLYCEMIA RISK: Insulin + Sulfonylurea",
      mechanism: "Additive glucose-lowering effect can trigger sudden neuroglycopenia.",
      erAction: "Check point-of-care capillary blood glucose immediately.",
      source: "ADA Diabetes Standards of Care"
    }
  ];

  /**
   * Verified Drug-Allergy Cross-Reactions.
   */
  const ALLERGY_RULES = [
    {
      id: "ALG_PENICILLIN",
      allergens: ["penicillin", "amoxicillin", "augmentin", "ampicillin", "beta-lactam"],
      drugs: ["amoxicillin"],
      severity: "CRITICAL",
      title: "ALLERGY CONTRADICTION: Penicillin Allergy vs. Amoxicillin/Augmentin",
      erAction: "STOP drug immediately if active; monitor airway, tongue/lip swelling, hives, and prepare epinephrine if anaphylaxis develops."
    },
    {
      id: "ALG_NSAID",
      allergens: ["aspirin", "nsaid", "ibuprofen", "naproxen"],
      drugs: ["aspirin", "ibuprofen", "naproxen", "diclofenac"],
      severity: "HIGH",
      title: "CROSS-REACTIVE ALLERGY: NSAID / Aspirin Hypersensitivity",
      erAction: "Avoid all COX-1 NSAIDs; watch for bronchospasm, angioedema, or urticaria."
    },
    {
      id: "ALG_SULFA",
      allergens: ["sulfa", "sulfonamide", "bactrim", "sulfamethoxazole"],
      drugs: ["furosemide", "glimepiride"],
      severity: "MODERATE",
      title: "SULFA CROSS-SENSITIVITY CAUTION",
      erAction: "Verify type of prior sulfa reaction (rash vs. Stevens-Johnson) before administering sulfonamide derivatives."
    }
  ];

  /**
   * Medication-Specific ER Context Alerts (e.g., head trauma on blood thinners, Metformin before CT).
   */
  const CONTEXT_RULES = [
    {
      id: "CTX_HEAD_BLEED_ANTICOAG",
      drugs: ["warfarin", "apixaban", "rivaroxaban", "clopidogrel"],
      symptomPatterns: ["hit head", "head injury", "fall", "slipped", "fell", "confused", "confusion", "concussion", "bleed"],
      severity: "CRITICAL",
      title: "INTRACRANIAL BLEED PROTOCOL: Head Trauma on Blood Thinners",
      erAction: "Patient requires IMMEDIATE non-contrast head CT even if initially alert. Delayed intracranial hemorrhage is life-threatening."
    },
    {
      id: "CTX_METFORMIN_CONTRAST",
      drugs: ["metformin"],
      symptomPatterns: ["chest", "fall", "confused", "shortness of breath", "abdominal", "kidney", "dehydrated", "sepsis", "hit head"],
      severity: "MODERATE",
      title: "ER IMAGING PRECAUTION: Patient Takes Metformin",
      erAction: "Notify radiology/ER physician before IV iodinated contrast CT; check eGFR and hold metformin per contrast protocol to prevent lactic acidosis."
    }
  ];

  /**
   * Red-Flag Symptom Triage Protocols.
   */
  const RED_FLAG_PROTOCOLS = [
    {
      id: "RF_CARDIAC",
      urgency: "RED",
      label: "Possible Acute Coronary / Cardiac Emergency",
      keywords: ["chest pain", "chest tightness", "clutching chest", "pressure in chest", "radiating", "left arm", "jaw pain", "crushing", "sweating", "diaphoresis", "heart attack"],
      dos: [
        "Have the patient sit or rest comfortably—do NOT let them walk or exert themselves.",
        "Call emergency services immediately; unlock the front door for paramedics.",
        "Monitor breathing and consciousness; be ready for CPR if unresponsive."
      ],
      donts: [
        "Do NOT give Nitroglycerin unless confirmed they have NOT taken Sildenafil/Tadalafil in the last 48h.",
        "Do NOT give Aspirin if the patient has an aspirin allergy, active bleeding, or takes Warfarin/Eliquis without medical direction.",
        "Do NOT drive the patient yourself if emergency ambulance dispatch is available."
      ]
    },
    {
      id: "RF_ANAPHYLAXIS",
      urgency: "RED",
      label: "Possible Anaphylaxis / Airway Emergency",
      keywords: ["anaphylaxis", "hives", "swelling", "tongue", "throat closing", "wheezing", "can't breathe", "cannot breathe", "stridor", "rash after", "blue lips", "allergic reaction"],
      dos: [
        "Use prescribed Epinephrine auto-injector (EpiPen) into outer mid-thigh immediately if available.",
        "Keep the patient lying flat with legs elevated (or sitting up if breathing is severely labored).",
        "Call emergency services immediately—symptoms can rebound even after initial improvement."
      ],
      donts: [
        "Do NOT give any more doses of the suspected medication or food.",
        "Do NOT make the patient stand up suddenly (can trigger sudden blood pressure collapse).",
        "Do NOT rely solely on antihistamines or asthma inhalers for throat swelling."
      ]
    },
    {
      id: "RF_STROKE",
      urgency: "RED",
      label: "Possible Stroke / Neurological Emergency (Time-Critical)",
      keywords: ["slurred speech", "face droop", "facial droop", "arm weakness", "one side", "sudden confusion", "confused", "unresponsive", "fainted", "passed out", "seizure", "hit head", "head injury", "vision loss"],
      dos: [
        "Note the EXACT time the patient was last seen completely normal (critical for clot-buster eligibility).",
        "Keep the airway clear; place on side (recovery position) if drowsy or vomiting.",
        "Urgent ER transfer for stat brain CT—mention blood thinners immediately."
      ],
      donts: [
        "Do NOT give food, water, or oral pills (aspiration risk if swallowing is impaired).",
        "Do NOT give Aspirin before a CT scan rules out a brain bleed."
      ]
    },
    {
      id: "RF_BREATHING",
      urgency: "RED",
      label: "Acute Respiratory Distress",
      keywords: ["shortness of breath", "difficulty breathing", "struggling to breathe", "gasping", "oxygen", "spo2", "inhaler not helping", "wheezing"],
      dos: [
        "Keep the patient upright and calm; loosen tight clothing around neck/chest.",
        "Assist with prescribed rescue inhaler if conscious and able.",
        "Call emergency services if speaking in short phrases, blue lips, or inhaler fails."
      ],
      donts: [
        "Do NOT lay the patient flat if they are struggling to breathe.",
        "Do NOT give sedatives or opioids."
      ]
    },
    {
      id: "RF_HYPOGLYCEMIA",
      urgency: "ORANGE",
      label: "Possible Hypoglycemia / Metabolic Crisis",
      keywords: ["low blood sugar", "hypoglycemia", "shaky", "cold sweat", "dizzy", "dizziness", "took twice", "double dose", "missed meal"],
      dos: [
        "Check blood sugar immediately if a glucometer is available.",
        "If conscious and able to swallow safely, give 15g fast-acting sugar (juice/glucose tablets)."
      ],
      donts: [
        "Do NOT force liquids into someone who is drowsy, confused, or unable to swallow."
      ]
    }
  ];

  /**
   * Environmental, Weather, Traffic & Local News Hazard Rules.
   */
  const ENVIRONMENTAL_RULES = [
    {
      id: "ENV_HEAT_TOXICITY",
      drugs: ["lithium", "furosemide", "metformin", "lisinopril", "losartan"],
      hazardPatterns: ["heatwave", "extreme heat", "heat advisory", "40c", "41c", "42c", "105f", "110f", "power outage", "no ac", "dehydrated"],
      severity: "HIGH",
      title: "HEAT / DEHYDRATION TOXICITY RISK: Weather + High-Risk Meds",
      erAction: "Extreme heat plus diuretics/ACEi/Lithium/Metformin sharply increases acute kidney injury, electrolyte collapse, and drug toxicity. Prioritize stat BMP/electrolytes and oral/IV hydration."
    },
    {
      id: "ENV_ROUTE_DISRUPTION",
      drugs: [],
      hazardPatterns: ["flood", "flooded", "road closed", "bridge closed", "heavy rain", "cyclone", "blizzard", "traffic gridlock", "blocked road", "highway closed"],
      severity: "HIGH",
      title: "EMERGENCY ROUTE HAZARD: Flood / Road Closure / Severe Weather",
      erAction: "Inform emergency dispatch of exact local road closures or flooding immediately so ambulance/rescue routes around blocked corridors; do NOT drive through floodwater."
    },
    {
      id: "ENV_POWER_AIRWAY",
      drugs: ["albuterol"],
      hazardPatterns: ["power outage", "blackout", "wildfire", "heavy smoke", "poor air quality", "aqi"],
      severity: "HIGH",
      title: "AIRWAY & BACKUP POWER ALERT: Smoke / Outage + Respiratory Meds",
      erAction: "If nebulizer/oxygen depends on home power during blackout or smoke, transfer early to an emergency department or powered medical shelter."
    }
  ];

  /**
   * 5 Realistic Messy Demo Scenarios for 1-click Testing.
   */
  const DEMO_SCENARIOS = [
    {
      id: "cardiac_nitrate",
      badge: "CRITICAL DEMO",
      title: "Chest Pain + Hidden Pill Interaction",
      age: "68",
      sex: "Male",
      allergies: "Penicillin",
      region: "US",
      voiceText: "Please help, my dad is 68, he is clutching his chest and sweating a lot for the last 15 minutes! He took a blue pill earlier, maybe Viagra, and now he is reaching for his Nitrostat under the tongue spray. Should I give it to him?!",
      messyNotes: "Crumpled bottle labels found on nightstand:\n- NITROSTAT 0.4 mg SL PRN chest pain\n- ATORVASTATIN 40mg QHS\n- LISINOPRIL 10mg daily\n- Unmarked strip: Sildenafil 50mg (1 tab missing)\nKnown allergy: Penicillin (hives 2018).",
      hazardContext: ""
    },
    {
      id: "elderly_fall",
      badge: "CRITICAL DEMO",
      title: "Bathroom Fall + Messy Discharge Stack",
      age: "74",
      sex: "Female",
      allergies: "None reported",
      region: "IN",
      voiceText: "My grandmother Mrs. Sharma slipped in the bathroom 30 minutes ago and hit her head on the tile. She seems confused and keeps repeating the same question.",
      messyNotes: "DISCHARGE SUMMARY (faded printout + WhatsApp notes):\nDx: AFib, T2DM, Knee OA\nRx: Coumadin (Warfarin) 5mg OD - target INR 2-3\nMetformin 500mg BD\nNote from daughter: 'Started taking Brufen 400mg 3x/day and Dolo 650 since Monday for knee pain!'",
      hazardContext: ""
    },
    {
      id: "pediatric_allergy",
      badge: "CRITICAL DEMO",
      title: "Child Wheezing After Antibiotic",
      age: "8",
      sex: "Male",
      allergies: "Penicillin (rash)",
      region: "US",
      voiceText: "My 8-year-old son Leo started wheezing and broke out in red hives on his neck 20 minutes after taking the pink antibiotic syrup from urgent care! His Ventolin inhaler is not helping much.",
      messyNotes: "Urgent Care Label Photo OCR:\nRx: AUGMENTIN ES-600 (Amoxicillin/Clavulanate) 5mL BID\nAlbuterol HFA (Ventolin) 2 puffs q4h PRN\nOld sticky note on fridge: 'Leo allergic to Penicillin - got bad rash age 4!'",
      hazardContext: ""
    },
    {
      id: "climate_hazard",
      badge: "WEATHER + TRAFFIC",
      title: "Heatwave + Flooded Route + Med Crisis",
      age: "71",
      sex: "Male",
      allergies: "Sulfa",
      region: "US",
      voiceText: "My uncle is dizzy, shaky, and very confused since the power went out! His Lasix and Lithium bottles are on the counter and our street has flooding.",
      messyNotes: "Bottle labels:\n- Lithium Carbonate 300mg BID\n- Lasix (Furosemide) 40mg daily\n- Lisinopril 10mg daily",
      hazardContext: "Local Weather & Traffic News: 41C heatwave & power outage in East District; Elm St Bridge closed due to flash flood and heavy traffic gridlock."
    },
    {
      id: "safe_control",
      badge: "SAFE CONTROL",
      title: "Low-Risk Medication Check (Non-Emergency)",
      age: "35",
      sex: "Female",
      allergies: "No known drug allergies",
      region: "US",
      voiceText: "Hi, I've had a mild tension headache since this morning after staring at my laptop. No fever, no chest pain, no vision changes. Just want to make sure my meds don't clash.",
      messyNotes: "Daily meds:\n- Lisinopril 10mg every morning\n- Vitamin D3 1000 IU\n- Took Paracetamol 500mg once at 10am.",
      hazardContext: ""
    }
  ];

  return {
    EMERGENCY_NUMBERS,
    MEDICATIONS,
    DRUG_INTERACTIONS,
    ALLERGY_RULES,
    CONTEXT_RULES,
    ENVIRONMENTAL_RULES,
    RED_FLAG_PROTOCOLS,
    DEMO_SCENARIOS
  };
})();

if (typeof module !== "undefined" && module.exports) {
  module.exports = CLINICAL_DB_EXPORT;
}
if (typeof window !== "undefined") {
  window.CLINICAL_DB = CLINICAL_DB_EXPORT;
}
