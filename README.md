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

## Full 7-Step Client Acquisition Setup (v2)

1. **Automated Email Sending & Reply/Opt-Out Detection (Steps 4–5):**
   - Enable 2-Step Verification on your outreach Gmail (e.g., `work.markkevincacho@gmail.com`), create a free 16-character **Google App Password** at [myaccount.google.com/apppasswords](https://myaccount.google.com/apppasswords), and enter your Gmail + App Password in **Settings → Email Automation**.
   - Click **Test SMTP + IMAP Connection** to verify both sending (TLS `465`) and strictly read-only reply/opt-out scanning (`EXAMINE INBOX` / `BODY.PEEK` on TLS `993`).
   - Every cold email includes an explicit opt-out line, enforces your **Daily Email Safety Cap** (default `15/day`), verifies DNS MX records before sending, and automatically stops follow-ups the moment a prospect replies or opts out.
2. **Appointment Booking (Step 6):**
   - Paste any free booking link (Google Calendar Appointment Schedule, Cal.com, or Calendly) into **Settings → Consultation Booking Link**. Book calls in the Lead Drawer and download `.ics` calendar invites.
3. **Call-Prep & ₱ Proposal Briefs (Step 7):**
   - Adjust your 3 PH web package price tiers in **Settings**, then click **Generate Call-Prep & Proposal** on any lead to get talking points, discovery questions, and a copy-ready proposal summary.

---

## CLI Runner (for Weekday Scheduled Automation)

```powershell
# Check pipeline counts, consultations, daily email usage, and API quotas
node src/cli.js status

# Run one saved campaign by ID
node src/cli.js run --campaign 1

# Run all active campaigns marked as scheduled
node src/cli.js run-all-scheduled

# Run IMAP reply/opt-out sync + send eligible Day-3/Day-7 follow-ups
node src/cli.js run-followups
```

---

## Running Tests

```powershell
node --test tests/*.test.js
```
