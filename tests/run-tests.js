/**
 * Comprehensive Automated Verification Suite for TriageBridge
 * Run via: node tests/run-tests.js
 */

"use strict";

const assert = require("assert");
const fs = require("fs");
const path = require("path");

const rootDir = path.resolve(__dirname, "..");
const db = require(path.join(rootDir, "clinical-db.js"));
const engine = require(path.join(rootDir, "app.js"));
const qr = require(path.join(rootDir, "qr-svg.js"));

let passed = 0;

function test(name, fn) {
  fn();
  passed++;
  console.log(`PASS: ${name}`);
}

// 1. All 5 Messy Real-World Scenarios
test("Scenario 1: Cardiac chest pain + Sildenafil/Nitrostat fatal interaction (no Penicillin false med)", () => {
  const s = db.DEMO_SCENARIOS.find((x) => x.id === "cardiac_nitrate");
  const ext = engine.extractOffline({
    voiceText: s.voiceText,
    messyNotes: s.messyNotes,
    hazardContext: s.hazardContext,
    age: s.age,
    sex: s.sex,
    allergies: s.allergies
  }, db);
  const ver = engine.verifyClinicalCase(ext, s.region, db);

  assert.strictEqual(ver.urgencyTier, "RED");
  assert(ver.alerts.some((a) => a.id === "DDI_NITRATE_PDE5"));
  assert(!ver.alerts.some((a) => a.id === "ALG_PENICILLIN"));
  assert(ext.medications.some((m) => m.key === "nitroglycerin" && /0\.4\s*mg/i.test(m.matchedEvidence)));
  assert(ext.medications.some((m) => m.key === "sildenafil" && /50\s*mg/i.test(m.matchedEvidence)));
});

test("Scenario 2: Elderly fall + Coumadin/Brufen + Head CT & Metformin contrast warnings", () => {
  const s = db.DEMO_SCENARIOS.find((x) => x.id === "elderly_fall");
  const ext = engine.extractOffline({
    voiceText: s.voiceText,
    messyNotes: s.messyNotes,
    hazardContext: s.hazardContext,
    age: s.age,
    sex: s.sex,
    allergies: s.allergies
  }, db);
  const ver = engine.verifyClinicalCase(ext, s.region, db);

  assert.strictEqual(ver.urgencyTier, "RED");
  assert.strictEqual(ver.emergencyNumber, "112 / 108");
  assert(ver.alerts.some((a) => a.id === "DDI_ANTICOAG_NSAID"));
  assert(ver.alerts.some((a) => a.id === "CTX_HEAD_BLEED_ANTICOAG"));
  assert(ver.alerts.some((a) => a.id === "CTX_METFORMIN_CONTRAST"));
  assert(ext.medications.some((m) => m.key === "warfarin" && /5\s*mg/i.test(m.matchedEvidence)));
});

test("Scenario 3: Pediatric wheezing + Penicillin allergy vs Augmentin", () => {
  const s = db.DEMO_SCENARIOS.find((x) => x.id === "pediatric_allergy");
  const ext = engine.extractOffline({
    voiceText: s.voiceText,
    messyNotes: s.messyNotes,
    hazardContext: s.hazardContext,
    age: s.age,
    sex: s.sex,
    allergies: s.allergies
  }, db);
  const ver = engine.verifyClinicalCase(ext, s.region, db);

  assert.strictEqual(ver.urgencyTier, "RED");
  assert(ver.alerts.some((a) => a.id === "ALG_PENICILLIN"));
});

test("Scenario 4: Climate heatwave + flood route + Lithium/Lasix toxicity", () => {
  const s = db.DEMO_SCENARIOS.find((x) => x.id === "climate_hazard");
  const ext = engine.extractOffline({
    voiceText: s.voiceText,
    messyNotes: s.messyNotes,
    hazardContext: s.hazardContext,
    age: s.age,
    sex: s.sex,
    allergies: s.allergies
  }, db);
  const ver = engine.verifyClinicalCase(ext, s.region, db);

  assert.strictEqual(ver.urgencyTier, "RED");
  assert(ver.alerts.some((a) => a.id === "DDI_LITHIUM_NSAID_DIURETIC"));
  assert(ver.alerts.some((a) => a.id === "ENV_HEAT_TOXICITY"));
  assert(ver.alerts.some((a) => a.id === "ENV_ROUTE_DISRUPTION"));
  assert(ver.dos.some((d) => /flooded streets/i.test(d)));
});

test("Scenario 5: Safe Control (no false alerts on negated symptoms)", () => {
  const s = db.DEMO_SCENARIOS.find((x) => x.id === "safe_control");
  const ext = engine.extractOffline({
    voiceText: s.voiceText,
    messyNotes: s.messyNotes,
    hazardContext: s.hazardContext,
    age: s.age,
    sex: s.sex,
    allergies: s.allergies
  }, db);
  const ver = engine.verifyClinicalCase(ext, s.region, db);

  assert.strictEqual(ver.urgencyTier, "GREEN");
  assert.strictEqual(ver.alerts.length, 0);
});

// 2. Negated Medications & Edge Cases
test("Negation safety: stopped/not-taking medications do not trigger active interaction", () => {
  const ext = engine.extractOffline({
    voiceText: "Mild ankle ache.",
    messyNotes: "Stopped taking Warfarin last year. Not taking Ibuprofen. Currently takes Paracetamol 500mg.",
    age: "60",
    sex: "Male",
    allergies: "NKDA"
  }, db);
  const ver = engine.verifyClinicalCase(ext, "US", db);

  assert(!ext.medications.some((m) => m.key === "warfarin"));
  assert(!ext.medications.some((m) => m.key === "ibuprofen"));
  assert(ext.medications.some((m) => m.key === "acetaminophen"));
  assert.strictEqual(ver.alerts.length, 0);
});

test("Inline age & allergy inference when explicit inputs are blank", () => {
  const ext = engine.extractOffline({
    voiceText: "My 52 yo mother took TramAdol and Zoloft, allergic to Sulfa.",
    messyNotes: "",
    age: "",
    sex: "",
    allergies: ""
  }, db);
  const ver = engine.verifyClinicalCase(ext, "US", db);

  assert.strictEqual(ext.patientAge, "52");
  assert(ext.allergies.some((a) => /sulfa/i.test(a)));
  assert(ver.alerts.some((a) => a.id === "DDI_SSRI_TRAMADOL"));
});

// 3. Offline QR Code ISO Math & Compact Payload
test("QR encoder: ISO format bits, Reed-Solomon parity, and ER compact payload <= 230 bytes", () => {
  assert.strictEqual(qr.computeFormatBits(0), 0x77c4);
  const ec = qr.rsEncodeBlock([32, 91, 11, 120, 209, 114, 220, 77, 67, 64, 236, 17, 236, 17, 236, 17], 10);
  assert.deepStrictEqual(ec, [196, 35, 39, 119, 235, 215, 231, 226, 93, 23]);

  const s = db.DEMO_SCENARIOS[0];
  const ext = engine.extractOffline({ voiceText: s.voiceText, messyNotes: s.messyNotes, age: s.age, sex: s.sex, allergies: s.allergies }, db);
  const ver = engine.verifyClinicalCase(ext, s.region, db);
  const payload = engine.buildCompactQrPayload(ext, ver);
  assert(payload.length <= 230);
  const matrixRes = qr.generateMatrix(payload);
  assert(matrixRes.version >= 1 && matrixRes.version <= 10);
  assert.strictEqual(matrixRes.matrix.length, matrixRes.size);
});

// 4. Security & GitHub Pages Static Audit
test("Security & GitHub Pages readiness audit (no innerHTML, no eval, CSP present, relative paths)", () => {
  const html = fs.readFileSync(path.join(rootDir, "index.html"), "utf8");
  const jsFiles = ["app.js", "clinical-db.js", "qr-svg.js"].map((f) =>
    fs.readFileSync(path.join(rootDir, f), "utf8")
  );

  assert(html.includes('http-equiv="Content-Security-Policy"'), "CSP meta tag required");
  assert(html.includes('name="referrer" content="no-referrer"'), "Referrer policy required");
  assert(!/onclick=|onload=|onerror=/i.test(html), "No inline event handlers in HTML");
  assert(!/<script(?![^>]*\bsrc=)[^>]*>/i.test(html), "No inline script blocks in HTML");
  assert(!/(href|src)="\/(?!\/)/i.test(html), "Use relative ./ paths for GitHub Pages compatibility");

  for (const src of jsFiles) {
    assert(!/\.\s*innerHTML\b/.test(src), "Zero .innerHTML usage allowed");
    assert(!/\.\s*outerHTML\b/.test(src), "Zero .outerHTML usage allowed");
    assert(!/\beval\s*\(/.test(src), "Zero eval() allowed");
  }

  assert(fs.existsSync(path.join(rootDir, ".nojekyll")), ".nojekyll required for GitHub Pages");
  assert(fs.existsSync(path.join(rootDir, "favicon.svg")), "favicon.svg required");
  assert(html.includes("tesseract.js@5.1.1/dist/tesseract.min.js"), "Tesseract CDN script should be version-pinned");

  const css = fs.readFileSync(path.join(rootDir, "styles.css"), "utf8");
  assert(css.includes("--btn-primary-bg: #2563eb"), "Dark-mode primary button contrast token required");

  // Verify all local ./ references in index.html exist on disk
  const localRefs = [...html.matchAll(/(?:href|src)="\.\/([^"]+)"/g)].map((m) => m[1]);
  assert(localRefs.length >= 5, "Expected local ./ asset references in index.html");
  for (const ref of localRefs) {
    assert(fs.existsSync(path.join(rootDir, ref)), `Missing local asset referenced in index.html: ./${ref}`);
  }

  // Verify every DOM ID expected by app.js exists in index.html
  const appJs = fs.readFileSync(path.join(rootDir, "app.js"), "utf8");
  const idsBlockMatch = appJs.match(/function cacheElements\(\)\s*\{\s*const ids = \[([\s\S]*?)\];/);
  assert(idsBlockMatch, "Could not locate cacheElements() ID list in app.js");
  const expectedIds = [...idsBlockMatch[1].matchAll(/"([^"]+)"/g)].map((m) => m[1]);
  assert(expectedIds.length >= 30, "Expected full UI ID list in cacheElements()");
  for (const id of expectedIds) {
    assert(html.includes(`id="${id}"`), `Missing DOM element id="${id}" in index.html`);
  }
});

test("Empty input & regex cache repeatability safety", () => {
  const emptyExt = engine.extractOffline({}, db);
  const emptyVer = engine.verifyClinicalCase(emptyExt, "US", db);
  assert.strictEqual(emptyVer.urgencyTier, "GREEN");
  assert.strictEqual(emptyVer.alerts.length, 0);

  // Repeat multiple calls to ensure cached /g regex lastIndex resets properly
  const text = "Ventolin 2 puffs q4h, Augmentin 5mL BID, Digoxin 125 mcg daily, Amiodarone 200mg";
  const first = engine.matchMedicationsInText(text, db);
  const second = engine.matchMedicationsInText(text, db);
  assert.deepStrictEqual(first, second);
  assert(first.some((m) => m.key === "albuterol" && /2 puffs q4h/i.test(m.matchedEvidence)));
  assert(first.some((m) => m.key === "digoxin" && /125 mcg/i.test(m.matchedEvidence)));
  const ver = engine.verifyClinicalCase(
    { ...emptyExt, medications: first, combinedText: text, hazardText: text },
    "US",
    db
  );
  assert(ver.alerts.some((a) => a.id === "DDI_DIGOXIN_AMIO_LASIX"));
});

test("Compact QR payload stays <= 225 bytes even with all medications present", () => {
  const allMeds = Object.entries(db.MEDICATIONS).map(([key, info]) => ({
    key,
    generic: info.generic,
    drugClass: info.drugClass,
    matchedEvidence: info.aliases[0]
  }));
  const payload = engine.buildCompactQrPayload(
    { patientAge: "80", patientSex: "Female", allergies: ["Penicillin", "Sulfa"], medications: allMeds },
    { urgencyTier: "RED", emergencyNumber: "911", alerts: [{ id: "DDI_NITRATE_PDE5" }] }
  );
  assert(payload.length <= 225);
  const matrixRes = qr.generateMatrix(payload);
  assert(matrixRes.version >= 1 && matrixRes.version <= 10);
});

console.log(`\nALL ${passed} TESTS PASSED SUCCESSFULLY.`);
