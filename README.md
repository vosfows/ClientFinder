# PH Client Finder

Local AI-assisted lead-discovery, website-auditing, outreach-drafting, 1-page mockup screenshot exporter, and CRM dashboard built specifically for web developers serving Philippine SMBs (salons, barbershops, dental clinics, vet clinics, coffee shops, restaurants, pet shops, aesthetic spas, e-commerce, and local businesses).

**Zero external npm dependencies** — runs directly on **Node.js 24** with built-in SQLite (`node:sqlite`).

---

## Quick Start (Windows)

### Option A — Launch as a Windows Desktop App (No Terminal)
Double-click **PH Client Finder** on your Desktop or search **PH Client Finder** in the Windows Start Menu. It launches silently in its own dedicated app window and automatically shuts down the local server when you close the window.

To install or reinstall the Desktop & Start Menu shortcuts anytime:
```powershell
powershell -ExecutionPolicy Bypass -File C:\Users\Kevin\.gemini\antigravity\scratch\ph-client-finder\scripts\install-desktop-app.ps1
```
To remove the shortcuts (your leads database is never deleted):
```powershell
powershell -ExecutionPolicy Bypass -File C:\Users\Kevin\.gemini\antigravity\scratch\ph-client-finder\scripts\uninstall-desktop-app.ps1
```

### Option B — Launch via Terminal
```powershell
cd C:\Users\Kevin\.gemini\antigravity\scratch\ph-client-finder
node src/server/server.js
```

*(Note: If you use npm scripts in Windows PowerShell, run `npm.cmd start` or `npm.cmd test` instead of `npm` if PowerShell blocks `.ps1` scripts.)*

Then open **http://127.0.0.1:3456** in your browser.

---

## Day-1 Zero-Card Setup vs. Optional Free Keys

You can start discovering real PH businesses **immediately with zero API keys**:
- **OpenStreetMap (Built-in, zero key):** Finds real local businesses in PH cities immediately and flags missing websites & Facebook-only links as **Hot** leads.
- **Built-in PH Outreach Templates & Mockups:** Drafts English & Taglish DM / WhatsApp / Email pitches (pre-filled with your contact info) and builds tailored 1-page preview mockups with 2x PNG screenshot export offline.

When you want Google Maps star ratings, review counts, and richer phone/website coverage (still **no credit card required**):
1. **Serper.dev (Recommended):** Sign up at [serper.dev](https://serper.dev/) (2,500 free Google Maps searches, no card required) and paste your API key in **Settings**.
2. **Gemini API (Recommended for custom AI copy):** Create a free key in [Google AI Studio](https://aistudio.google.com/) (no card required) and paste it in **Settings**.
3. **Google Places API (Optional):** Supported with strict field masks and an editable monthly safety cap (default `800/month`) if you have a Google Cloud billing account.

*(If you start on OpenStreetMap and add Serper/Google Places later, re-running in the same cities automatically **enriches** your existing leads with ratings, phones, and websites without touching your notes or CRM stage.)*

---

## CLI Runner (for Weekday Scheduled Automation)

```powershell
# Check pipeline counts, follow-ups due, and monthly API usage
node src/cli.js status

# Run one saved campaign by ID
node src/cli.js run --campaign 1

# Run all active campaigns marked as scheduled
node src/cli.js run-all-scheduled
```

---

## Running Tests

```powershell
node --test tests/*.test.js
```
