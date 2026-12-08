# TriageBridge

**Universal Bridge: Messy Real-World Chaos → Verified, Life-Saving ER Actions**

TriageBridge converts unstructured, stressful, real-world inputs—frantic voice descriptions, crumpled pill-bottle photos, messy hospital discharge notes, live weather, and traffic/news hazard alerts—into a structured, deterministically verified **ER Handoff Packet** in seconds.

Runs **100% free ($0)** with zero paid APIs, and supports an optional **Google AI Studio Free Tier Gemini Key** for direct multimodal photo/handwriting extraction.

---

## Core Architecture

1. **Messy Intake (Client-Side)**
   * **Voice:** Browser Web Speech API dictation (`en-US`, `en-IN`, `en-GB`, `hi-IN`, `es-ES`).
   * **Photos & Notes:** Drag-and-drop pill bottles or discharge papers with client-side **Tesseract.js** OCR (or direct Gemini multimodal vision).
   * **Weather, Traffic & News Hazards:** Free **Open-Meteo** live weather enrichment + hazard text parsing.
   * **Intelligence Toggle ($0):**
     * **Offline Verified Engine (Default):** Zero-key local entity/dose extractor with negation & allergy-clause isolation.
     * **Gemini Free Tier (Optional BYOK):** Uses your session-only Google AI Studio key (`aistudio.google.com`, no credit card required) with automatic offline fallback.
2. **Deterministic Clinical Verification (Zero Hallucination)**
   * Normalizes brand/regional names (e.g., *Brufen → Ibuprofen*, *Coumadin → Warfarin*, *Nitrostat → Nitroglycerin*).
   * Runs curated rules for fatal drug–drug interactions, drug–allergy cross-reactions, head-trauma bleeding protocols, CT contrast warnings, and heatwave/flood advisories.
3. **Accessible, Life-Saving Outputs**
   * **Urgency Banner & Regional Emergency Number** (`911`, `112 / 108`, `999`, `112`, `000`).
   * **Read Plan Aloud (TTS)** & **Easy Large Text** + **Dark / Light** modes + full keyboard support (`Ctrl+Enter`, `Esc`).
   * **20-Second Dispatcher Script** + **DO / DO NOT** checklist.
   * **1-Page Printable ER Handoff Card** with an **offline pure-JS QR code** (`qr-svg.js`).
   * **Nearest Hospitals / ERs** via free **OpenStreetMap** (Nominatim + Overpass API, no API key).

---

## Security & Privacy Highlights

* Strict `<meta http-equiv="Content-Security-Policy">` (no inline scripts, no `eval`, explicit allowlist) and `Referrer-Policy: no-referrer`.
* Zero `innerHTML` / `outerHTML` DOM sinks (including pure `createElementNS` SVG QR rendering).
* Optional Gemini API keys stay strictly in browser page memory—never written to `localStorage`, cookies, or third-party servers.
* Upload MIME/extension allowlists and file size limits (`10 MB` images, `512 KB` text files) plus `AbortController` network timeouts.

---

## Deploy Live on GitHub Pages (`username.github.io`)

1. Push all files (`index.html`, `styles.css`, `app.js`, `clinical-db.js`, `qr-svg.js`, `favicon.svg`, `.nojekyll`, `tests/`, `.github/`) to a public GitHub repository (e.g. `triage-bridge`).
2. Open your repository on GitHub → **Settings** → **Pages**.
3. Under **Build and deployment**, set **Source** to **Deploy from a branch**, select **`main`** and folder **`/ (root)`**, then click **Save**.
4. Wait ~1 minute—your live HTTPS app will be available at:
   `https://<your-username>.github.io/<your-repo-name>/`

---

## Run Locally & Run Automated Tests

```bash
# Run verification test suite (Node 18+)
node tests/run-tests.js

# Serve locally for testing mic & GPS permissions
python -m http.server 8000
```

> **Disclaimer:** TriageBridge is a clinical handoff and decision-support tool. In any life-threatening emergency, call your local emergency number immediately.
