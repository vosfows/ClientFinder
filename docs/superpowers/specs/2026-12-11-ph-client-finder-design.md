# PH Client Finder — Design Document

**Date:** 2026-12-11
**Target Project Directory (upon approval):** `C:\Users\Kevin\.gemini\antigravity\scratch\ph-client-finder`

---

## 1. Intent & Why

Kevin builds websites (along with e-commerce and CRM solutions) for local small and medium businesses — salons, barbershops, restaurants, coffee shops, pet shops, vet clinics, dental clinics, and similar local service businesses — starting in the **Philippines (PH)**. Building the websites is not the bottleneck; **consistently finding qualified clients** is.

Cold-blasting generic "I build websites" messages gets ignored and risks email spam blocks or social media bans. What actually converts local PH businesses is finding **active, reputable businesses** that have a clear, fixable online gap (for example, thriving Google Maps reviews with no website or only a Facebook page, a broken/non-mobile site, or no online booking) and reaching out personally with specific observations — plus, for the strongest prospects, an instant custom preview of what their new site could look like.

**PH Client Finder** is a single-user local web app + CLI automation that handles the repetitive 90% of client acquisition (discovering businesses, auditing websites, extracting PH contact details, scoring buying signals, drafting tailored outreach, generating screenshot-ready preview mockups, and tracking follow-ups), leaving Kevin ~15 minutes a day to review top leads and personally click send.

---

## 2. Goals, Non-Goals, and Anti-Goals

### Goals
- **Targeted PH Discovery:** Find local businesses by niche and Philippine city/area (e.g., Makati, BGC, Quezon City, Cebu, Davao) across repeatable campaigns without surfacing duplicates.
- **Fact-Based Website Auditing & Scoring:** Inspect each business's web presence and score leads **Hot / Warm / Skip** with plain-English audit findings, explicitly treating **"Facebook/Social-only (no owned website)"** and **"No website"** as high-value PH buying signals.
- **PH Contact Extraction & One-Click Outreach Prep:** Extract public phone numbers, emails, Facebook pages, and Instagram handles; normalize PH mobile numbers (`09XX...` ↔ `639XX...`) for working `wa.me` links; provide one-click copy/open actions for WhatsApp, Email, and Facebook.
- **Personalized Outreach Drafting:** Generate short, natural, non-salesy pitches tailored to each business's verified audit findings across Email, WhatsApp/SMS, and Facebook/IG DM formats, with an **English / Taglish** toggle and Kevin's contact details pre-filled.
- **On-Demand 1-Page Preview Mockup + Screenshot Export:** For selected Hot leads, generate a tailored single-page website concept mockup and export it as a **crisp PNG screenshot** (Desktop or Mobile frame, ready to paste directly into Messenger, WhatsApp, or email) as well as a **standalone HTML download** (for optional hosting on Vercel/Netlify/GitHub Pages).
- **Lightweight CRM & Follow-up Discipline:** Track leads through `New → Contacted → Replied → Call Booked → Won / Lost / Skip`, log notes/outreach history, and automatically surface **Day-3 and Day-7 follow-ups** in a daily queue.
- **Optional Scheduled Runs:** Support running saved discovery campaigns from a CLI entry point so an Antigravity weekday scheduled automation can populate fresh leads automatically before Kevin opens the dashboard.

### Non-Goals
- Automatically sending emails, WhatsApp messages, SMS, or Facebook/Instagram DMs on Kevin's behalf.
- Scraping behind logins (e.g., private Facebook pages) or bypassing CAPTCHAs / anti-bot walls.
- Multi-user SaaS features (cloud hosting, login accounts, team roles, billing).
- Generating complete multi-page production websites (the mockup is a visual 1-page sales concept).

### Anti-Goals
- **Credit-card lock-in on day one:** The app must be usable immediately with zero credit card required (via OpenStreetMap fallback, manual/CSV import, and no-card Serper.dev / Gemini API free tiers) — and Day-1 OpenStreetMap runs must actually populate actionable Hot leads.
- **False technical claims:** Never tell a prospect their working website is "down/broken" just because Cloudflare or a WAF blocked automated fetching.
- **Runaway API usage:** Scheduled runs must never endlessly re-fetch the same exhausted query or exceed free monthly API allowances.
- **Wasted tokens/time:** Never auto-generate preview mockups in bulk during discovery; mockups are strictly on-demand per lead.
- **Unshareable previews:** Outputting only raw `.html` files without an easy PNG image export fails the PH Messenger/WhatsApp workflow.
- **Fragile local setup:** Must not require Python or native C++ build tools (`node-gyp`) on Windows.

---

## 3. Approaches Considered

| Approach | Description | Trade-offs | Outcome |
|---|---|---|---|
| **1. Local Lead-Finder App + Optional Daily Schedule** | Local Node.js 24 web app + `node:sqlite` + CLI runner using pluggable discovery APIs, automated HTTP site auditing, Gemini AI outreach/preview generation, and a built-in CRM dashboard. | Requires optional free API keys for Google Maps rating data and AI drafting; human clicks send (~15 min/day). Zero monthly SaaS cost, reliable local data, full control. | **Selected by user** |
| **2. Quick Scheduled Agent Automation** | Scheduled Antigravity background task using web search to write daily markdown/CSV lead lists. | Fast zero-code start, but web search misses many local PH businesses, cannot audit mobile/HTTP details thoroughly, and lacks an interactive CRM or screenshot mockup workflow. | Not chosen |
| **3. No-Code Workflow (n8n + Google Sheets + Gmail)** | Visual workflow wiring external APIs to Google Sheets and Gmail drafts. | Easy visual editing and third-party connectors, but adds n8n hosting/setup overhead and OAuth setup before validating the pipeline. | Not chosen |

---

## 4. Constraints & Environment

- **Operating System:** Windows.
- **Installed Runtimes (verified):**
  - `node` `v24.18.0` (includes native `fetch`, built-in `node:sqlite` (`DatabaseSync`), and `node:test`).
  - `npm.cmd` `11.16.0` (**Note:** PowerShell execution policy blocks `npm.ps1`; commands and README instructions must use `npm.cmd` or direct `node` invocation).
  - `git` `2.55.0`.
  - Python is **not** installed.
- **External API Realities:**
  - **Serper.dev (`/maps`):** 2,500 free Google Maps searches upon signup, **no credit card required**; returns title, address, phone, website, rating, ratingCount, category, and Maps identifiers. Paginating past page 1 requires an `ll` (`@lat,lng,zoom`) parameter.
  - **Google Places API (New):** ~1,000 free Enterprise calls/month (phone, website, ratings/reviews) and ~5,000 Pro calls/month, **requires a Google Cloud billing account (card)** even within free limits. Text Search caps at 3 pages (60 results) per query and `nextPageToken` is short-lived. Must use strict `X-Goog-FieldMask` headers.
  - **OpenStreetMap (Overpass API + Nominatim):** Free, no key, no card; works out of the box in major PH cities (lacks Google star ratings/review counts; requires polite `User-Agent`, query caching, and sensible timeouts).
  - **Gemini API (Google AI Studio):** Free tier with no card required; app also supports an optional OpenAI-compatible base URL/key and degrades gracefully to deterministic local templates when no AI key is configured.
- **Security & Privacy:** All API keys and lead data live locally on disk (SQLite / gitignored `.env`). Server binds to `127.0.0.1` by default (localhost only).

---

## 5. Decided Functionality & Proposed Design Calls

### 5.1 User Decisions (Locked In)
- **Architecture:** Approach #1 — Local Lead-Finder web app + optional daily scheduled runs.
- **Target Market:** Philippines (PH) local SMBs across Kevin's service niches (salons, barbershops, dental clinics, vet clinics, coffee shops, restaurants, pet shops, e-commerce, CRM/local businesses).
- **Pre-filled Sender Profile (editable in Settings):**
  - Email: `markkevincacho@gmail.com`
  - Phone & WhatsApp: `09454675801` (normalized `+639454675801` / `wa.me/639454675801`)
  - Facebook: `facebook.com/Mkevindesu`
- **Preview Mockup Mode (Option 1):** On-demand 1-page preview mockup per lead with **PNG screenshot export** (for Messenger/WhatsApp/email) plus **standalone HTML download**.

### 5.2 Proposed Calls (Subject to User Approval)

#### A. Stack & Runtime
- **Backend:** Node.js 24, built-in `node:sqlite` for zero-compile persistence, lightweight HTTP server bound to `127.0.0.1` (default port `3456`, overridable via `PORT`).
- **Frontend:** Clean, fast local web UI served directly by the Node server, launching cleanly via `node src/server.js` (or `npm.cmd start`).
- **Sender defaults:** Display name defaults to `Mark Kevin`, optional `brand_name` and `portfolio_url` fields in Settings, all editable in UI.

#### B. Discovery, Campaigns, Pagination & Quota Safety
- Users create reusable **Campaigns** specifying:
  - `name` and `niche` (presets for Salon, Barbershop, Dental Clinic, Vet Clinic, Coffee Shop, Restaurant, Pet Shop, Aesthetic/Spa Clinic, E-Commerce/Retail, Local Service/CRM — plus custom text),
  - `locations` (one or more PH cities/areas, e.g., `["Makati", "BGC Taguig", "Ortigas Pasig", "Quezon City"]` — entered comma/newline-separated so a single campaign rotates cleanly across neighborhoods),
  - `provider` (`auto`, `serper`, `google_places`, `openstreetmap`; `auto` selects `serper` if keyed, else `google_places` if keyed, else `openstreetmap`),
  - filters (`min_rating`, `min_reviews`, `max_results_per_run` default `20`, `max_api_calls_per_run` default `3`).
- **Semantics of `max_results_per_run` & Repeated/Scheduled Runs:**
  - `max_results_per_run` is the target count of **net-new (or newly enriched) leads processed per run**, strictly bounded by `max_api_calls_per_run` (default `3` API requests per campaign run) AND a **monthly per-provider API call counter + hard safety cap** configurable in Settings (default soft/hard cap: `800/month` for Google Places, `2,000/month` for Serper) so scheduled runs never exceed free tiers.
  - Campaigns persist a cursor `(location_index, page_offset, status)` so repeated daily runs actually discover fresh leads:
    - **Serper `/maps`:** Geocodes each location once via Nominatim (cached in SQLite) to get `@lat,lng,13z` (`ll`), advances `page = 1, 2, 3...` across runs until a location yields no new results (or hits max page `5`), then advances to the next location in `locations`.
    - **Google Places API (New):** Fetches up to `min(3, max_api_calls_per_run)` pages within a single run for the current location, marks that location completed, and advances `location_index` for the next run (avoiding expired `nextPageToken` waste and repeated Page-1 billing).
    - **OpenStreetMap (Overpass):** Fetches matching POIs for the current location (cached locally for 7 days to be polite to Overpass), filters out already-known leads, and slices the next `max_results_per_run` net-new businesses to audit and save — advancing to the next location once all cached POIs are processed.
  - Once all locations in a campaign are completed, the campaign status becomes **`exhausted`** (skipped automatically by `run-all-scheduled` with a clear UI prompt to add more cities/areas or reset the cursor).
- **Manual Add & CSV Import:** Users can add a single business manually or paste/upload CSV rows directly into the auditor and CRM.

#### C. Deduplication & Cross-Provider Enrichment
- Matching keys (checked in order):
  1. `(provider, external_id)`
  2. Normalized root domain (excluding social/aggregator domains like `facebook.com`, `instagram.com`, `linktr.ee`)
  3. Normalized PH phone number
  4. Normalized `(business_name + city)`
- **Exact same-tier or lower-tier duplicate:** Skipped (`skipped_count++`).
- **Higher-fidelity upgrade (e.g., Serper or Google Places matching an existing OpenStreetMap / CSV / manual lead):** **Enrich in place** (`enriched_count++`) rather than discarding:
  - Fills previously missing `external_id`, `rating`, `review_count`, `google_maps_url`, `address`, `phone`, `website_url`, and updates `provider_priority`.
  - **Never overwrites** Kevin's manual edits, notes, outreach drafts, or CRM stage (`Contacted`+ remains untouched).
  - If a previously missing `website_url` is discovered (or ratings are newly populated on an active `New` lead), automatically re-audits/re-scores the lead unless stage is `Won`, `Lost`, or `Skip`.
- Every run logs and displays exact counts: **`Added`**, **`Enriched`**, **`Skipped`**, and **`API Calls Used`**.

#### D. Website Audit, Contact Enrichment & Scoring
For every newly added or re-audited lead, the backend runs a polite HTTP audit (8s timeout, max 5 redirects, desktop browser `User-Agent`, 1MB body cap):

1. **Five Website Classifications:**
   - `missing`: no website listed.
   - `social_only`: listed URL is on `facebook.com`, `fb.me`, `m.facebook.com`, `instagram.com`, `linktr.ee`, `tiktok.com` (or shortlinks redirecting there).
   - `audit_blocked`: HTTP `401`, `403`, `429`, or `503`/challenge HTML matching WAF/bot-protection signatures (Cloudflare `cf-mitigated` / "Just a moment", Akamai, Sucuri, "Access Denied"). **Scores `0` technical points**, receives a clear **"Manual check needed (site blocked automated check)"** badge, and outreach guardrails strictly forbid claiming the site is broken/down.
   - `unreachable`: True network/server failures — DNS error (`ENOTFOUND`), connection refused, timeout, HTTP `404`/`410`, or non-WAF `5xx`.
   - `live`: HTTP `2xx`/`3xx` HTML response inspected for HTTPS, response time, `<meta name="viewport">`, free-subdomain builders (`wixsite.com`, `wordpress.com`, `blogspot.com`, `weebly.com`, `sites.google.com`), stale copyright year (`<= currentYear - 3`), and niche CTA cues (booking terms/widgets for salons/barbershops/clinics; menu/order cues for cafés/restaurants; cart/shop cues for e-commerce).
   - **TLS / SSL Fallback Rule:** If `https://` fails with a TLS/certificate error (`CERT_HAS_EXPIRED`, `ERR_TLS_CERT_ALTNAME_INVALID`, `UNABLE_TO_VERIFY_LEAF_SIGNATURE`, `DEPTH_ZERO_SELF_SIGNED_CERT`), the auditor attempts `http://`:
     - If `http://` returns `2xx`/`3xx` → classify as **`live`** with explicit finding **`SSL certificate invalid / HTTP-only`** (no double-stacking with `unreachable`).
     - If `http://` also fails → classify as **`unreachable`** (noting SSL + unreachable, single base score).

2. **Contact Extraction & PH Phone Normalization:**
   - Collects listing phone plus public emails (`mailto:` and visible text on homepage + optional linked `/contact` page), Facebook URL, Instagram URL, and TikTok URL.
   - Normalizes PH numbers:
     - Mobile (`09XXXXXXXXX`, `+639XXXXXXXXX`, `639XXXXXXXXX`, `9XXXXXXXXX` → display `09XX XXX XXXX`, E.164 `+639XXXXXXXXX`, `is_mobile = true`, enables `wa.me/639XXXXXXXXX`).
     - Landline (`(02)...`, `(032)...`, `02...` → formatted cleanly, `is_mobile = false`, hides WhatsApp button and keeps Call/Copy button).

3. **Calibrated Lead Scoring (0–100 → `Hot` / `Warm` / `Skip`):**
   - **Base Opportunity Score (Web Presence Gap):**
     - `missing` (no website): **`+65`**
     - `social_only` (Facebook/Instagram/Linktree only): **`+60`**
     - `unreachable` (confirmed broken/down site): **`+60`**
     - `audit_blocked` (WAF/403/429): **`+0`** (flagged for quick manual check)
     - `live` (cumulative, capped at `80`):
       - Non-HTTPS or invalid SSL fallback to HTTP: `+25`
       - Missing mobile viewport (`<meta name="viewport">`): `+25`
       - Free-tier subdomain or stale copyright (`<= currentYear - 3`): `+20`
       - Missing niche-specific CTA (booking/menu/shop cues): `+15`
       - Slow load (`> 3.5s` TTFB): `+10`
   - **Business Vitality & Contactability Modifier:**
     - Permanently closed OR (`rating < 3.2` with `reviews >= 10`) → forced **`Skip`** (score `0`).
     - Rated leads (Serper / Google Places):
       - `rating >= 4.0` and `reviews >= 50`: **`+20`**
       - `rating >= 4.0` and `reviews >= 20`: **`+15`**
       - `rating >= 3.8` and `reviews >= 5`: **`+10`**
     - Unrated leads (OpenStreetMap / manual without rating):
       - Has at least one reachable contact channel (phone, Facebook, Instagram, or email): **`+5`** (so Day-1 OSM `missing` = `70`, `social_only` = `65`, `unreachable` = `65` — all actionable **Hot** leads, still cleanly ranked below verified 4.5★ Google Maps leads at `75–85`).
     - Zero contact channels found (no phone, no email, no social): **`-10`** (drops uncontactable leads to `Warm` so Today's Hot Queue stays immediately actionable).
   - **Final Score & Bands:** Clamped to `0–100`. **`Hot >= 65`**, **`Warm = 35–64`**, **`Skip < 35`**.
   - Every lead stores a structured list of plain-English `audit_findings` (each tagged with `safe_for_outreach: true/false`) so outreach copy only cites verified issues.

#### E. AI Outreach Drafting (with Template Fallback)
- On demand per lead (or "Draft All Hot Leads in Campaign"), generates three concise outreach variants saved to the lead:
  1. **Facebook / IG DM:** 2–3 short sentences, conversational, zero heavy jargon, references one verified finding + gentle question.
  2. **WhatsApp / SMS:** 3–4 short lines, polite, concrete hook, easy reply prompt.
  3. **Email:** Short specific subject + 4–5 sentence body highlighting 1–2 verified audit observations + Kevin's signature (`Mark Kevin`, email, phone/WhatsApp, Facebook, optional portfolio URL).
- **Guardrail:** Only `safe_for_outreach: true` findings are injected into AI prompts and templates; `audit_blocked` leads never claim the site is broken and instead focus on offering a modern redesign/booking upgrade (or prompt Kevin to inspect first).
- **Tone Toggle:** `English` (default — warm, natural PH business English) or `Taglish` (respectful, casual-professional PH Taglish).
- **Provider Strategy:** Gemini API (`gemini-2.5-flash` default, editable model ID) if configured, or optional OpenAI-compatible API; falls back cleanly to well-crafted local PH templates when no AI key is set.
- **Dashboard Quick Actions:**
  - `Open WhatsApp` (`https://wa.me/639...?text=<encoded>`) — shown only for verified PH mobile numbers
  - `Open Email` (`mailto:<lead_email>?subject=...&body=...`) — shown when email found
  - `Open Facebook` (opens discovered FB page URL + copies DM text to clipboard)
  - `Copy Pitch` (one-click copy for any variant) + editable textarea before sending.

#### F. On-Demand 1-Page Preview Mockup & Screenshot Export
- Triggered manually per lead ("Generate Preview Mockup") — never auto-run during bulk discovery.
- Generates a self-contained single-page HTML preview tailored to the business:
  - Uses business name, niche, city/address, phone, rating/reviews (if available), niche-appropriate palette, tailored service cards (e.g., haircut/color/treatments for salons; cleaning/braces/checkup for dental clinics; grooming/consult/vaccines for vet clinics; signature drinks/menu for cafés), booking/inquiry CTA section, and a toggleable subtle top bar: *"Website concept preview prepared by Mark Kevin — 09454675801 · markkevincacho@gmail.com"*.
  - Uses Gemini AI (when configured) to write localized JSON copy slots injected into a polished deterministic niche layout template (with local fallback copy when no AI key is set) — guaranteeing crisp, unbroken layouts every time.
  - **Zero cross-origin image dependencies:** Uses inline CSS styling, custom inline SVG icons/illustrations, and clean system/local typography so PNG capture never fails with CORS/tainted canvas errors.
- **Export Controls in Preview Modal:**
  - Viewport switch: **Desktop (1200px)** vs **Mobile Phone Frame (390px)** (mobile screenshots look especially sharp in Messenger/WhatsApp).
  - **Export PNG Screenshot:** Downloads a crisp 2x PNG ready to drop directly into Messenger, WhatsApp, or email.
  - **Download Standalone HTML:** Downloads a single self-contained `.html` file ready to host on Netlify Drop / Vercel / GitHub Pages.
  - **Open Full Preview:** Opens the rendered HTML in a new browser tab.

#### G. CRM Pipeline, Today's Queue & Follow-ups
- **Stages:** `New`, `Contacted`, `Replied`, `Call Booked`, `Won`, `Lost`, `Skip`.
- **Today's Action Queue (Default Landing View):**
  - Summary metrics bar (Hot Leads Ready, Follow-ups Due Today, Contacted This Week, Replies/Calls, plus a quick filter pill for `Needs Manual Check` leads from `audit_blocked`).
  - **Follow-ups Due** section: leads in `Contacted` status where `next_followup_at <= today` (auto-scheduled at `+3 days` when marked `Contacted`, then `+4 days` (Day 7) after logging follow-up #1, with quick `Log Follow-up` and `Snooze` buttons).
  - **Fresh Hot Leads** section: uncontacted Hot leads sorted by score, with inline audit badges and instant detail drawer.
- **Lead Detail Drawer:** Shows audit breakdown, contact links, editable outreach drafts, mockup generator/exporter, stage switcher, follow-up date picker, and activity/notes timeline.
- **CSV Export:** Export filtered leads to CSV at any time.

#### H. CLI & Optional Scheduled Automation
- CLI runner (`node src/cli.js`):
  - `run --campaign <id>` — runs a saved campaign (discover → dedupe/enrich → audit → score → save).
  - `run-all-scheduled` — runs all non-exhausted campaigns marked `schedule_enabled = true` (respecting monthly API caps) and prints a concise summary (`Added`, `Enriched`, `Skipped`, `Hot count`, `API calls used`, `Follow-ups due`).
  - `status` — prints current pipeline counts, monthly API quota usage, and follow-ups due today.
- Once the app is built and tested, we can optionally configure an **Antigravity scheduled automation** (e.g., weekdays at 8:00 AM `Asia/Manila`) to invoke `node src/cli.js run-all-scheduled` so fresh leads are waiting every morning.

---

## 6. What's Left to the Builder

- Exact directory layout, module boundaries, and SQLite schema/migration details (using `node:sqlite`).
- Exact frontend architecture (buildless vanilla HTML/CSS/JS vs lightweight bundler) and visual styling of the dashboard and niche mockup themes, provided `npm.cmd start` / `node src/server.js` runs cleanly on Windows with minimal setup.
- Choice of local PNG capture library (e.g., `html-to-image` / `modern-screenshot` vendored or bundled locally) so long as Desktop and Mobile 2x PNG exports work reliably offline with no CORS/tainted canvas errors.
- Exact preset definitions for the initial PH niches (salons, barbershops, dental clinics, vet clinics, coffee shops, restaurants, pet shops, aesthetic/spa clinics, e-commerce/retail, local CRM/service businesses).
- Exact Overpass QL query mapping for PH OpenStreetMap amenities/shops, Nominatim geocoding cache TTL, and HTTP retry/backoff details.
- Automated test coverage using `node:test` (scoring across all 5 audit states + unrated OSM leads, TLS fallback & WAF detection, PH phone normalization, cross-provider enrichment vs. skip deduplication, pagination/exhaustion & quota caps, template fallback, preview HTML generation, and API route integration tests).
