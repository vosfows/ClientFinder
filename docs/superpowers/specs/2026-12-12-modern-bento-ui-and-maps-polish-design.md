# PH Client Finder — Modern Minimal Bento UI/UX & Maps Rating Filter Polish Design

**Date:** 2026-12-12  
**Status:** Ready for Approval (builder-checked)  
**Target Repo:** `C:\Users\Kevin\.gemini\antigravity\scratch\ph-client-finder`

---

## 1. Intent & Why

PH Client Finder v2 already has a full 7-step client acquisition backend (discovery, audit + AI critique, scoring, tailored outreach + 1-page mockup, Gmail SMTP/IMAP follow-up automation, consultation booking + `.ics`, and ₱ proposal briefs), plus uncommitted Maps rating, geo-accuracy, and store-status filters.

However, the current dashboard feels dated and cluttered:
- A heavy dark sidebar steals horizontal width while exposing only 5 text links.
- **All Leads** stacks 8 raw form controls in one dense row, duplicates rating text across columns, and forces clicking a small `Inspect` button.
- The **Lead Detail Drawer** stacks all 7 workflow steps into one long vertical scroll wall.
- **Settings** puts all Profile, PH Pricing, Gmail SMTP/IMAP, and Discovery/AI keys into a giant two-column form where the single `Save Settings` button is easy to miss at the bottom left.
- On the discovery side, `passesCampaignFilters()` in `src/services/campaign-runner.js` currently lets unrated Google Maps (`serper` / `google_places`) listings slip past `Min Rating` and `Min Reviews` filters, and `leads-repo.js` considers `0`-star / `0`-review placeholders "rated."

This upgrade delivers a **modern Minimal Bento UI/UX (Attio / Stripe style)** with a **1-click Light / Dark mode toggle**, restructures high-friction screens (top pill nav, quick filter preset chips, 4-tab Lead Drawer, tabbed Settings with always-visible Save bar), and tightens the Maps rating/reviews filter end-to-end.

---

## 2. Baseline Preservation (Existing Uncommitted Maps/Geo/Status Work)

The working tree on `main` currently contains uncommitted Maps rating, geo-accuracy, and business-status features (86/86 tests passing):
- New files: `src/audit/geo-accuracy.js`, `src/audit/business-status.js`, `src/utils/maps-link.js`, `src/utils/text-normalize.js`, `tests/maps-filter-and-geo-accuracy.test.js`
- Modified files: `src/db/database.js`, `src/db/leads-repo.js`, `src/providers/google-places.js`, `src/providers/openstreetmap.js`, `src/providers/serper.js`, `src/server/api-routes.js`, `public/index.html`, `public/app.js`, `public/styles.css`

**Requirement:** Preserve 100% of this baseline functionality and all 86 existing tests (committing the baseline cleanly on the new feature branch before layering the UI/UX and Maps filter polish commits).

---

## 3. Goals, Non-Goals, and Anti-Goals

### Goals
1. **Modern Minimal Bento visual system** with **Light (default)** and **Dark** themes toggled via a single button in the top bar, persisted in `localStorage` with zero flash of wrong theme on page load.
2. **Edge-to-edge Top Pill Navigation** replacing the left sidebar, showing live lead/queue counts, compact quota/email status, quick search (`Ctrl+K`), and Light/Dark switch.
3. **Bento Today's Queue** with a high-contrast Hero Focus card, a clickable **★ Rated · No Website** Bento card, circular score rings, and inline quick actions (WhatsApp, Maps, Open).
4. **Streamlined All Leads workspace** with one-click filter preset chips (`All`, `★ Rated · No Site`, `★ Rated Only`, `Not Closed`, `Exact Pin`, `Hot Tier`, `Manual Check`), a collapsible **More Filters** tray keeping full multi-facet filtering, result count + Clear Filters button, click-anywhere rows, and inline quick-contact actions.
5. **4-Tab Floating Lead Drawer** (`1. Audit & AI`, `2. Outreach & Mockup`, `3. Book & ₱ Proposal`, `4. Notes & Timeline`) with a sticky top summary bar and always-visible safety banners (WAF manual check, rough/bad pin, closed store).
6. **Tabbed Settings (`Profile & Rates`, `Gmail Automation`, `Discovery & AI Keys`)** with an always-accessible sticky Save bar, plus visual area progress bars on **Campaigns**.
7. **Strict Maps Rating/Reviews Filter Polish:**
   - Campaigns gain an explicit `rated_only` option (`"Only stores with Google Maps ratings/reviews"`).
   - `passesCampaignFilters()` stops unrated Google Maps listings from slipping past `min_rating`, `min_reviews`, or `rated_only`, while keeping OpenStreetMap Day-1 mode working when `rated_only` is off (and failing fast with a clear message if `rated_only` is enabled on an OpenStreetMap-only run).
   - `leads-repo.js` `maps=rated` and `maps=rated_no_site` filters require positive rating or reviews (`> 0`).
8. **Desktop App Auto-Upgrade:** Bump `APP_VERSION` in `src/config/version.js` from `'2.0.0'` to `'2.1.0'` so double-clicking the Windows Desktop shortcut automatically restarts any running `2.0.0` server.

### Non-Goals
- No external npm dependencies, bundlers, CSS frameworks, or remote CDN fonts/icons (must remain 100% offline-capable inside the Windows Desktop App).
- No Kanban drag-and-drop board or split-pane master-detail overhaul (user selected Style #2 Minimal Bento with floating tabbed drawer).
- No changes to the 1-page preview mockup HTML/PNG export output format (`public/mockup-exporter.js`, `src/outreach/mockup-generator.js`), SMTP/IMAP protocol logic, or CLI flags.

### Anti-Goals
- Losing or regressing any of the uncommitted Maps/Geo/Status features or tests.
- Hiding Closed Store or Rough/Bad Map Data warnings inside a secondary drawer tab where the user might miss them before contacting or visiting a store.
- Wiping unsaved pitch edits or form inputs when switching tabs inside the Lead Drawer or Settings.
- Breaking any existing REST API endpoint signatures or existing SQLite database rows.

---

## 4. Constraints

- **Runtime:** Node.js 24 built-in ESM (`node:sqlite`, `node:http`, `node:test`), zero `node_modules`.
- **Offline Assets:** All icons must be inline SVGs; fonts must use a modern local system stack (`"Segoe UI Variable", "Inter", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif`).
- **Database Compatibility:** Any schema change (`campaigns.rated_only`) must run via an idempotent migration in `openDatabase()` (`PRAGMA table_info(campaigns)` check + `ALTER TABLE`) so existing live `data/ph-client-finder.db` files upgrade cleanly with zero data loss.
- **Test Contract Preservation:** Existing tests in `tests/server-api.test.js`, `tests/v2-api-and-cli.test.js`, and `tests/maps-filter-and-geo-accuracy.test.js` check specific DOM IDs and API fields (`btnRunFollowups`, `upcomingConsultationsList`, `btnTestMail`, `smtp_user`, `booking_url`, `package_starter_price`, `btnAnalyzeSite`, `btnSendDirectEmail`, `btnMarkOptOut`, `drawerBookCallForm`, `btnGenerateProposal`, `consultation.ics`, `txtFu1`, `txtFu2`, `drawerContactsForm`, `drawerFollowupDate`, `edit-campaign`, `btnRegenerateMockup`, `btn.textContent = 'Generate Pitch'`, `summary.errors`, `r.error_message`, `/api/leads?maps=...&geo=...&status=...`). All of these must remain intact (with `tests/v2-api-and-cli.test.js` updated to verify `health.appVersion === APP_VERSION`).

---

## 5. Approaches Considered

### Approach 1 — Pure Zero-Dependency CSS Design Token System + Modular Vanilla ESM (Chosen)
Build the Minimal Bento Light/Dark token system, inline SVG icon helpers, score rings, top pill nav, quick filter chips, 4-tab Lead Drawer, and tabbed Settings directly in `public/styles.css`, `public/index.html`, `public/app.js` (plus a small optional `public/ui-icons.js` helper module), alongside small targeted backend refinements in `database.js`, `campaigns-repo.js`, `campaign-runner.js`, and `leads-repo.js`.
- **Pros:** Zero external packages, instant startup, 100% offline in the Windows Desktop App, straightforward TDD verification with `node --test`.
- **Trade-offs:** UI rendering stays in modular vanilla JS templates rather than a component framework, which fits 5 screens cleanly.

### Approach 2 — Introduce Vite + Tailwind CSS / Preact (Rejected)
Adds `node_modules`, a build step, and asset bundling to a local tool that currently runs directly from source with zero dependencies. Disproportionate overhead for 5 views and complicates the Desktop App wrapper and test runner.

---

## 6. Detailed Design

### 6.1 Maps Rating & Reviews Filter Polish (Backend + DB)

1. **Campaign `rated_only` column (`src/db/database.js`, `src/db/campaigns-repo.js`):**
   - Add `rated_only INTEGER NOT NULL DEFAULT 0` to `CREATE TABLE IF NOT EXISTS campaigns` and to an idempotent `applyCampaignMigrations(db)` check on `PRAGMA table_info(campaigns)`.
   - Hydrate `rated_only: Boolean(row.rated_only)` in `campaigns-repo.js`, accept `rated_only` in `createCampaign()` and `updateCampaign()`.

2. **Strict Google Maps rating filtering (`src/services/campaign-runner.js`):**
   - Helper `hasPositiveRating(candidate)`: returns `(candidate.rating != null && Number(candidate.rating) > 0) || (candidate.review_count != null && Number(candidate.review_count) > 0)`.
   - **Pre-run guard for OpenStreetMap + `rated_only`:** If `campaign.rated_only && provider === 'openstreetmap'`, record a clear error run (`status: 'error'`, `error_message: 'Rated stores only requires Serper.dev or Google Places API — OpenStreetMap listings do not include ratings or reviews.'`, `api_calls_used: 0`) **without** advancing `location_index`/`page_offset` or marking the campaign exhausted, and return immediately so the user sees an actionable toast and error in Recent Runs.
   - **`passesCampaignFilters(candidate, campaign, provider)`:**
     - When `provider === 'openstreetmap'` (and `rated_only` is false): preserve Day-1 behavior — unrated OSM listings (`rating == null && review_count == null`) pass `min_rating` and `min_reviews`.
     - When `provider !== 'openstreetmap'` (e.g. `serper`, `google_places`):
       - If `campaign.rated_only && !hasPositiveRating(candidate)` → `false`.
       - If `campaign.min_rating > 0 && (candidate.rating == null || Number(candidate.rating) < campaign.min_rating)` → `false`.
       - If `campaign.min_reviews > 0 && (candidate.review_count == null || Number(candidate.review_count) < campaign.min_reviews)` → `false`.
     - Otherwise → `true`.

3. **Positive-only Maps SQL filter, aligned Status/Stage filters & Queue Bento metrics (`src/db/leads-repo.js`):**
   - Update `listLeads()` Maps filter clauses:
     - `maps === 'rated'` → `(COALESCE(rating, 0) > 0 OR COALESCE(review_count, 0) > 0)`
     - `maps === 'rated_no_site'` → `(COALESCE(rating, 0) > 0 OR COALESCE(review_count, 0) > 0)` AND `(website_url IS NULL OR TRIM(website_url) = '')`
     - `maps === 'no_site'` → `(website_url IS NULL OR TRIM(website_url) = '')` (unchanged)
   - Extend `listLeads()` `status` filter (preserving existing `'open'`, `'closed'`, `'temporarily_closed'`, `'permanently_closed'` unchanged):
     - Add `status === 'not_closed'` → `COALESCE(business_state, 'unknown') NOT IN ('temporarily_closed', 'permanently_closed')` (includes both `'operational'` and `'unknown'` so active Serper/manual rated leads without a `businessStatus` string are never hidden, while permanently/temporarily closed stores are excluded).
   - Extend `listLeads()` `stage` filter (preserving all single `VALID_STAGES` values unchanged):
     - Add `stage === 'engaged'` → `stage IN ('Replied', 'Call Booked', 'Won')`.
   - Add `ratedNoSite` to `getTodayQueue().metrics` using the **exact same filter** as clicking the `★ Rated · No Site` Bento card (`maps=rated_no_site` + `status=not_closed`), ensuring 1-to-1 count parity:
     ```sql
     SELECT COUNT(*) AS c FROM leads
     WHERE (COALESCE(rating, 0) > 0 OR COALESCE(review_count, 0) > 0)
       AND (website_url IS NULL OR TRIM(website_url) = '')
       AND COALESCE(business_state, 'unknown') NOT IN ('temporarily_closed', 'permanently_closed')
     ```
   - Keep `metrics.repliesAndCalls` (`stage IN ('Replied', 'Call Booked', 'Won')`) intact for CLI/API compatibility so Card 4 and `stage=engaged` stay 1-to-1 aligned.

### 6.2 Visual Design System & Light/Dark Theme (`public/styles.css`, `public/index.html`)

- **Theme Activation (Zero FOUC):**
  - Inline bootstrap script in `<head>` reads `localStorage.getItem('phcf-theme')` (`'light'` or `'dark'`, default `'light'`) and sets `document.documentElement.dataset.theme = theme`.
  - Top bar includes `#btnThemeToggle` switching between Light and Dark, saving to `localStorage`, updating button icon/label + `<meta name="theme-color">`.
- **Color Palette Tokens:**
  - **Light (`[data-theme="light"]`, default):**
    - `--bg`: `#f7f8fa`, `--surface`: `#ffffff`, `--surface-subtle`: `#f1f3f6`, `--border`: `#e5e7ee`, `--border-strong`: `#d4d8e2`
    - `--text`: `#09090b`, `--text-secondary`: `#3f3f46`, `--muted`: `#64748b`
    - `--accent`: `#0d9488`, `--accent-hover`: `#0f766e`, `--accent-soft`: `#ecfdf5`
    - `--hero-bg`: `linear-gradient(135deg, #09090b 0%, #18181b 100%)`, `--hero-fg`: `#ffffff`
    - `--ring-track`: `#e4e4e7`
    - Semantic soft pills for Hot (rose), Warm (amber), Skip (slate), Operating/Active (emerald), Seq (sky), Geo Rough (amber), Geo Bad / Closed (rose/crimson), Manual Check (indigo).
  - **Dark (`[data-theme="dark"]`):**
    - `--bg`: `#090a0f`, `--surface`: `#12141c`, `--surface-subtle`: `#1a1d27`, `--border`: `#242836`, `--border-strong`: `#32384b`
    - `--text`: `#f4f4f6`, `--text-secondary`: `#cbd5e1`, `--muted`: `#94a3b8`
    - `--accent`: `#14b8a6`, `--accent-hover`: `#2dd4bf`, `--accent-soft`: `rgba(20, 184, 166, 0.16)`
    - `--hero-bg`: `linear-gradient(135deg, #0f766e 0%, #115e59 100%)`, `--hero-fg`: `#ffffff`
    - `--ring-track`: `#262a38`
    - High-contrast translucent dark pills for all status/tier/geo/closed badges (`rgba(...)` fills with light readable foreground text).
- **Circular Score Rings (`.score-ring`):**
  - `38px × 38px` (table/cards) and `44px × 44px` (drawer header) rings rendered with CSS `conic-gradient(var(--ring-color) calc(var(--score) * 1%), var(--ring-track) 0)` and inner disc displaying the integer score in `tabular-nums`.
  - Color mapping: `Hot` → `#e11d48` / `#fb7185` (or `#0d9488`/`#2dd4bf` for high score), `Warm` → `#d97706` / `#fbbf24`, `Skip` → `#64748b`.

### 6.3 Top Floating Pill Navigation Shell

- Replace `.shell` 2-column sidebar layout with a vertical app shell:
  - Sticky `.topbar` (`backdrop-filter: blur(14px)`, translucent surface + hairline bottom border):
    - **Brand:** Rounded emerald-teal `PH` badge + `PH Client Finder`.
    - **Center Pill Nav (`#mainNav`):** Segmented pill container holding `.nav-item` buttons with crisp inline SVG icons and live numeric pills:
      - `Queue` (badge shows `hotReady + followupsDue` when > 0)
      - `Leads` (badge shows `totalLeads`)
      - `Campaigns`
      - `Import`
      - `Settings`
    - **Right Utilities:**
      - Compact clickable status pill `#topbarQuotaPill` (`Emails 0/15 · Serper 0/2000`) — clicking navigates to Settings → Discovery & AI Keys / Gmail.
      - Quick search button `#btnQuickSearch` (`Ctrl+K` badge) — jumps to All Leads and focuses `#filterSearch`.
      - Theme toggle button `#btnThemeToggle` (sun/moon SVG icon + Light/Dark label).
  - Centered `.main` container (`max-width: 1280px; margin: 0 auto; padding: 24px 28px 48px`).
  - Responsive behavior at `<= 900px`: nav pills wrap cleanly onto a second compact row inside the topbar with horizontal scroll if needed.

### 6.4 Views & Interaction Upgrades

1. **Today's Queue (`#view-queue`):**
   - **Bento Metrics Row (`#queueMetrics`):**
     - Card 1 (Hero, spans wider on desktop): **Today's Focus** — `Hot Ready` + `Follow-Ups Due` + inline daily email progress bar (`emailsSentToday / dailyEmailCap`).
     - Card 2 (Clickable): **★ Rated · No Site** (`metrics.ratedNoSite`) — clicking resets other filters, sets `filterMaps = 'rated_no_site'` and `filterStatus = 'not_closed'`, and switches to All Leads (1-to-1 match with card count).
     - Card 3 (Clickable): **Upcoming Calls** (`metrics.upcomingConsultations`) — clicking scrolls to Upcoming Consultations if visible, or filters All Leads to `stage = 'Call Booked'`.
     - Card 4 (Clickable): **Replied / Calls / Won** (`metrics.repliesAndCalls`) — clicking resets other filters, sets `filterStage = 'engaged'`, and switches to All Leads (1-to-1 match with card count).
   - **Lead Action Cards:** Display circular score ring, business name + stage/manual-check/closed/geo pills, concise single-line metadata, top outreach-safe finding, and inline quick buttons (`WhatsApp` when `wa_me_url` exists, `Maps` when `google_maps_url` exists, plus `Log Follow-up` / `Snooze` / `Open`).

2. **All Leads (`#view-leads`):**
   - **Primary Filter Bar:**
     - Search box (`#filterSearch`) with search icon and `Ctrl+K` hint.
     - **Quick Preset Chips (`.chip-group`):**
       - `All` (resets maps/geo/status/tier/stage/manual)
       - `★ Rated · No Site` (`maps=rated_no_site`, `status=not_closed`)
       - `★ Rated Only` (`maps=rated`)
       - `Not Closed` (toggles `status=not_closed`)
       - `Exact Pin` (toggles `geo=ok`)
       - `Hot Tier` (toggles `tier=Hot`)
       - `Manual Check` (toggles `#filterManualCheck`)
     - **More Filters** button (`#btnToggleMoreFilters`) with active count badge, expanding a clean collapsible tray (`.advanced-filters`) containing all existing `<select>` inputs (`#filterStage` including `engaged`, `#filterTier`, `#filterNiche`, `#filterMaps`, `#filterGeo`, `#filterStatus` including `not_closed`, `#filterManualCheck`) so power users can mix any combination, plus a **Clear Filters** button (`#btnClearFilters`) shown whenever any filter is active.
     - Live result summary line (`Showing X leads`).
   - **Table Polish:**
     - Columns: `Score` (circular ring + tier label), `Business & Maps` (name, niche · city, single-location `★ rating (reviews)` + geo/closed badge — no duplicate rating in Audit column), `Website Audit` (status pill + clean host/URL), `Contacts` (compact clickable WhatsApp / Email / Maps icon pills + contact text), `Stage` (styled stage pill + sequence/opt-out pill), `Action` (`Inspect →`).
     - **Click-anywhere row:** Clicking anywhere on a `<tr>` opens the Lead Drawer unless the click target is inside an `<a>`, `<button>`, `<input>`, or `<select>`.

3. **4-Tab Floating Lead Drawer (`#leadDrawer`):**
   - Floating sheet look on desktop (`margin: 12px`, `height: calc(100vh - 24px)`, `border-radius: 16px`, smooth slide-in transform, backdrop blur).
   - **Sticky Header:**
     - Score ring + business name + niche/city/rating subtitle + close button (`Esc` also closes).
     - Compact action strip: `#drawerStageSelect`, status pills (`Auto Follow-Up Active`, `Opted Out`), `Re-Audit`, `Visit Site`, `Google Maps`, `WhatsApp`, `Mark Opt-Out`.
     - Safety banners (WAF manual check, rough/bad pin, permanently/temporarily closed) render directly above the tabs so they are always visible regardless of active tab.
   - **Segmented Drawer Tabs (`.drawer-tabs`):**
     - `1. Audit & AI` (default): Audit findings breakdown + AI Site Critique (`#btnAnalyzeSite`) + Contact & Website Editor (`#drawerContactsForm`).
     - `2. Outreach & Mockup`: Direct Email Send (`#btnSendDirectEmail`) + Quick Contact launch buttons + Tailored Outreach Pitch (`#pitchLangSelect`, `#btnGeneratePitch`, DM / WhatsApp / Email Step 1 / Day-3 `#txtFu1` / Day-7 `#txtFu2` / `#btnSaveDrafts`) + 1-Page Preview Mockup card (`#btnLaunchMockup`).
     - `3. Book & ₱ Proposal`: Step 6 Appointment Booking (`#drawerBookCallForm` + `.ics` download) + Step 7 Call-Prep & ₱ Proposal Brief (`#btnGenerateProposal`, talking points, discovery questions, copyable proposal box).
     - `4. Notes & Timeline`: Follow-up date scheduler (`#btnDrawerLogFollowup`, `#btnDrawerSnooze`, `#drawerFollowupDate`, `#btnSaveFollowupDate`), Add Note box (`#txtNewNote`, `#btnAddNote`), and Activity Timeline.
   - **Tab Persistence Rule:** All 4 tab panels stay mounted inside `#drawerBody` (switching tabs toggles `.active` visibility only), preserving any unsaved form edits across tabs. Re-rendering the drawer after an API action preserves the currently active drawer tab for that same lead (resetting to `audit` only when opening a different lead).

4. **Campaigns (`#view-campaigns`):**
   - Add `<input type="checkbox" name="rated_only" />` labeled `"Only stores with Google Maps ratings/reviews (Serper / Google Places)"` with muted helper text noting OpenStreetMap listings are unrated.
   - Populate `rated_only` in `startEditCampaign()` and submit it in `#campaignForm`.
   - Saved campaign cards show a visual horizontal area progress bar (`location_index / locations.length`), `Rated Only` / `Min ★` / `Min Reviews` badges when active, and clean action buttons.

5. **Settings & Quotas (`#view-settings`):**
   - Keep a single `#settingsForm` wrapping 3 clean segmented tabs (`Profile & ₱ Rates`, `Gmail Automation`, `Discovery & AI Keys`) so all fields stay mounted and submit together cleanly.
   - Render a **sticky Save Settings footer bar** at the bottom of the Settings card so `Save Settings` is always 1 click away regardless of which Settings tab is active.
   - Keep `#btnTestMail` + inline status readout prominently inside the `Gmail Automation` tab.

6. **Keyboard Shortcuts & Micro-Interactions:**
   - `Escape`: closes Mockup Modal if open; otherwise closes Lead Drawer if open.
   - `Ctrl+K` / `Cmd+K`: prevents browser default, switches to `leads` view if needed, focuses and selects `#filterSearch`.
   - Semantic toasts (`toast(msg, durationMs, variant)` supporting `'default'`, `'success'`, `'error'`) with clean styling in both Light and Dark mode.

---

## 7. What Is Left to the Builder

- Exact inline SVG path markup and whether SVG icon builders live in a small `public/ui-icons.js` ESM module or inside `public/app.js`.
- Exact pixel spacing, shadow depths, and animation timing curves within the defined Light/Dark palette.
- Visual styling refinements for the Mockup Modal toolbar (keeping `mockup-exporter.js` behavior identical).
- Organization of new unit tests covering `rated_only`, strict Google Maps `min_rating`/`min_reviews`, positive-only `maps=rated` SQL filtering, `metrics.ratedNoSite`, and v2.1 UI/theme hooks.
