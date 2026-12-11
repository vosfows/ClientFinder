# PH Client Finder — Modern Minimal Bento UI/UX & Maps Rating Filter Polish Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Upgrade PH Client Finder to a modern Minimal Bento Light/Dark dashboard (Attio / Stripe style with top pill navigation, score rings, quick filter chips, 4-tab floating lead drawer, and tabbed Settings) while tightening Google Maps rating/reviews filtering end-to-end.

**Architecture:** Preserve 100% of the existing zero-dependency Node.js 24 ESM + `node:sqlite` backend and uncommitted Maps/Geo/Status baseline, add an idempotent `campaigns.rated_only` column with strict Google Maps rating checks and aligned `not_closed`/`engaged` SQL filters, and build the Light/Dark Bento UI cleanly in `public/styles.css`, `public/index.html`, `public/ui-icons.js`, and `public/app.js`.

**Tech Stack:** Node.js 24 ESM (`node:sqlite`, `node:http`, `node:test`), Vanilla HTML/CSS/ESM, CSS Custom Properties (`[data-theme="light"|"dark"]`), Offline Inline SVGs.

**Spec:** [2026-12-12-modern-bento-ui-and-maps-polish-design.md](../specs/2026-12-12-modern-bento-ui-and-maps-polish-design.md)

## Global Constraints

- Zero external npm dependencies, bundlers, CSS frameworks, or remote CDN fonts/icons (must work 100% offline in the Windows Desktop App).
- Local system font stack: `"Segoe UI Variable", "Inter", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif`.
- All SQLite schema changes must run idempotently in `openDatabase()` with zero data loss for existing `data/ph-client-finder.db` databases.
- Preserve all uncommitted Maps/Geo/Status baseline files and all 86 existing tests (commit baseline first on the feature branch before new edits).
- Preserve all DOM/API test contracts checked by `tests/server-api.test.js`, `tests/v2-api-and-cli.test.js`, and `tests/maps-filter-and-geo-accuracy.test.js` (`btnRunFollowups`, `upcomingConsultationsList`, `btnTestMail`, `smtp_user`, `booking_url`, `package_starter_price`, `btnAnalyzeSite`, `btnSendDirectEmail`, `btnMarkOptOut`, `drawerBookCallForm`, `btnGenerateProposal`, `consultation.ics`, `txtFu1`, `txtFu2`, `drawerContactsForm`, `drawerFollowupDate`, `edit-campaign`, `btnRegenerateMockup`, `btn.textContent = 'Generate Pitch'`, `summary.errors`, `r.error_message`).
- Bump `APP_VERSION` in `src/config/version.js` from `'2.0.0'` to `'2.1.0'` so the Windows Desktop App auto-restarts older running servers.
- Always use `node` (never `npm.ps1` on Windows PowerShell).

## Review Focus

1. **Unrated Google Maps listing (`rating: null, review_count: null`) with `min_rating > 0`, `min_reviews > 0`, or `rated_only: true`:** Must be skipped on `serper`/`google_places`, while `rated_only: true` on `openstreetmap` must fail fast with an actionable error message and **not** advance `location_index`/`page_offset` (tested in Task 1).
2. **Zero-star / zero-review placeholder (`rating: 0, review_count: 0`):** Must NOT match `maps=rated`, `maps=rated_no_site`, or `getTodayQueue().metrics.ratedNoSite` (tested in Task 2).
3. **Active Serper/manual rated lead with `business_state = 'unknown'`:** Must count in `metrics.ratedNoSite` and match `status=not_closed`, while permanently/temporarily closed stores are excluded and existing `status=open` still matches `'operational'` only (tested in Task 2).
4. **`engaged` multi-stage parity:** `listLeads({ stage: 'engaged' })` and `GET /api/leads?stage=engaged` must match `metrics.repliesAndCalls` (`Replied`, `Call Booked`, `Won`) 1-to-1 without breaking single-stage filtering (tested in Task 2).
5. **Score-ring clamping, offline SVG safety, row click isolation, and drawer tab persistence:** `scoreRingHtml(NaN / -5 / 140)` must clamp cleanly to `0..100`, clicking a link/button inside a lead row must not hijack into opening the drawer, safety banners must render above drawer tabs, and re-rendering the same lead preserves the active tab while switching tabs keeps all 4 panes mounted (tested in Task 3 & Task 4).

---

## File Map

| Action | Path | Responsibility |
| --- | --- | --- |
| Modify | `src/config/version.js` | Bump `APP_VERSION` to `'2.1.0'`. |
| Modify | `src/db/database.js` | Add `rated_only INTEGER NOT NULL DEFAULT 0` to `campaigns` schema + idempotent `applyCampaignMigrations(db)`. |
| Modify | `src/db/campaigns-repo.js` | Persist & hydrate `rated_only` boolean in `createCampaign`, `updateCampaign`, `hydrateCampaign`. |
| Modify | `src/services/campaign-runner.js` | Enforce strict Google Maps `rated_only`, `min_rating`, `min_reviews` filtering and fast-fail guard for OSM + `rated_only`. |
| Modify | `src/db/leads-repo.js` | Require positive ratings/reviews (`> 0`) for `maps=rated` & `maps=rated_no_site`; add `status=not_closed`, `stage=engaged`, and `metrics.ratedNoSite`. |
| Create | `public/ui-icons.js` | Pure offline inline SVG icon helper (`icon(name, cls)`) and safe circular score ring markup builder (`scoreRingHtml(score, tier, size)`). |
| Rewrite | `public/styles.css` | Minimal Bento Light/Dark design tokens (`[data-theme="light"]`, `[data-theme="dark"]`), sticky topbar, pill nav, Bento cards, score rings, preset chips, collapsible filter tray, floating 4-tab drawer, tabbed Settings with sticky Save footer, campaign progress bar, semantic toasts. |
| Rewrite | `public/index.html` | Zero-FOUC theme bootstrap script, Top Floating Pill Nav shell, Quick Filter Chips + collapsible More Filters (`not_closed`, `engaged`), Campaigns `rated_only` checkbox, 3-tab Settings form + sticky Save bar, preserving all existing IDs. |
| Rewrite | `public/app.js` | Theme switcher, live nav badges, Bento Queue cards with 1-to-1 click-through filters, bi-directional chip/dropdown sync, click-anywhere rows, 4-tab persistent Lead Drawer, Campaigns progress + `rated_only`, 3-tab Settings, `Esc` & `Ctrl+K` shortcuts, semantic toasts. |
| Modify | `tests/maps-filter-and-geo-accuracy.test.js` | Add TDD tests for Task 1 (`rated_only`, strict Google Maps filtering, OSM guard) and Task 2 (`0`-star exclusion, `not_closed`, `engaged`, `metrics.ratedNoSite`). |
| Modify | `tests/v2-api-and-cli.test.js` | Assert `health.appVersion` matches `APP_VERSION` (`'2.1.0'`). |
| Create | `tests/bento-ui-v21.test.js` | Unit tests for `public/ui-icons.js` clamping/escaping and v2.1 Minimal Bento HTML/CSS/JS contracts (Light/Dark tokens, FOUC bootstrap, 4-tab drawer, safety banners above tabs, row-click isolation, Settings tabs + sticky save, shortcuts). |

---

### Task 1: Baseline Branch Commit + Campaign `rated_only` & Strict Google Maps Rating Filter (`APP_VERSION` 2.1.0)

**Files:**
- Modify: `src/db/database.js:71-88,351-367`
- Modify: `src/db/campaigns-repo.js:11-138`
- Modify: `src/services/campaign-runner.js:8-58,132-138`
- Modify: `src/config/version.js:1`
- Test: `tests/maps-filter-and-geo-accuracy.test.js`
- Test: `tests/v2-api-and-cli.test.js:36-38`

**Interfaces:**
- Consumes: `openDatabase(dbPath)`, `createCampaignsRepo(db)`, `runCampaign({ campaignId, db, fetchImpl, auditImpl, nowIso })`
- Produces:
  - `campaigns` table column `rated_only INTEGER NOT NULL DEFAULT 0` (idempotently migrated in `openDatabase`)
  - `campaign.rated_only: boolean` on `createCampaign`, `updateCampaign`, `getCampaign`, `listCampaigns`
  - Strict `passesCampaignFilters(candidate, campaign, provider)` behavior and OSM + `rated_only` pre-run error guard
  - `APP_VERSION = '2.1.0'`

- [ ] **Step 1: Create feature branch and commit uncommitted Maps/Geo/Status baseline + design/plan docs**

Create branch `feat/modern-bento-ui-and-maps-polish` from `main`, stage the existing uncommitted Maps/Geo/Status files plus `docs/superpowers/specs/2026-12-12-modern-bento-ui-and-maps-polish-design.md` and `docs/superpowers/plans/2026-12-12-modern-bento-ui-and-maps-polish.md`, run `node --test tests/*.test.js` (expect 86/86 pass), and commit as `"feat: preserve Maps rating, geo accuracy, and business status baseline + v2.1 spec"`.

- [ ] **Step 2: Write failing tests for `rated_only` migration, strict Google Maps `min_rating`/`min_reviews`, OSM guard, and `APP_VERSION` 2.1.0**

Add tests in `tests/maps-filter-and-geo-accuracy.test.js`:
1. `openDatabase migrates campaigns.rated_only idempotently and campaignsRepo persists rated_only`: creates an older SQLite DB lacking `rated_only` on `campaigns`, reopens via `openDatabase`, confirms existing campaign defaults `rated_only === false`, creates & updates a campaign with `rated_only: true`, confirms `rated_only === true`.
2. `runCampaign filters out unrated Google Maps listings on rated_only, min_rating, or min_reviews and fails fast on OSM + rated_only (Review Focus #1)`:
   - With `provider: 'serper'` and mock fetch returning 3 places (`rated` 4.6 / 25 reviews, `unrated` null / null, `zeroRated` 0 / 0):
     - Campaign with `rated_only: true` adds only `rated` (1 added, 2 skipped).
     - Campaign with `min_rating: 4.0, rated_only: false` also skips `unrated` and `zeroRated` (1 added, 2 skipped).
     - Campaign with `min_reviews: 10, rated_only: false` also skips `unrated` and `zeroRated` (1 added, 2 skipped).
   - With `provider: 'openstreetmap'` and `rated_only: true`: returns `status: 'error'`, `added: 0`, `apiCallsUsed: 0`, `errors[0]` matching `/OpenStreetMap/i`, and `campaign.location_index === 0` & `campaign.status === 'active'` (cursor NOT advanced).
   - With `provider: 'openstreetmap'`, `rated_only: false`, `min_rating: 4.0`: unrated OSM listing still passes (Day-1 mode preserved).

Update `tests/v2-api-and-cli.test.js` to import `APP_VERSION` from `../src/config/version.js` and assert `assert.equal(health.appVersion, APP_VERSION)` and `assert.equal(APP_VERSION, '2.1.0')`.

- [ ] **Step 3: Run tests to verify they fail**

Run: `node --test tests/maps-filter-and-geo-accuracy.test.js tests/v2-api-and-cli.test.js`
Expected: FAIL (missing `rated_only`, unrated Serper listings bypassing `min_rating`, `APP_VERSION` still `'2.0.0'`).

- [ ] **Step 4: Implement Task 1 changes**

1. `src/db/database.js`: add `rated_only INTEGER NOT NULL DEFAULT 0` to `campaigns` schema and add `applyCampaignMigrations(db)` checking `PRAGMA table_info(campaigns)` and adding `rated_only INTEGER NOT NULL DEFAULT 0` if absent; call it from `openDatabase()`.
2. `src/db/campaigns-repo.js`: include `rated_only` in `hydrateCampaign` (`Boolean(row.rated_only)`), `insertCampaign` / `createCampaign` (`input.rated_only ? 1 : 0`), and `updateCampaign` (`patch.rated_only !== undefined ? (patch.rated_only ? 1 : 0) : existing.rated_only ? 1 : 0`).
3. `src/services/campaign-runner.js`:
   - Add `hasPositiveRating(candidate)` checking `(candidate.rating != null && Number(candidate.rating) > 0) || (candidate.review_count != null && Number(candidate.review_count) > 0)`.
   - Update `passesCampaignFilters(candidate, campaign, provider)` per Spec §6.1.2 (OSM passes unrated when `!campaign.rated_only`; non-OSM enforces `rated_only`, `min_rating`, and `min_reviews` even when `rating == null && review_count == null`).
   - Add pre-run guard before the discovery loop: if `campaign.rated_only && provider === 'openstreetmap'`, record a run with `status: 'error'`, `error_message: 'Rated stores only requires Serper.dev or Google Places API — OpenStreetMap listings do not include ratings or reviews.'`, `api_calls_used: 0`, and return immediately without calling `advanceCursor`.
4. `src/config/version.js`: change `APP_VERSION` to `'2.1.0'`.

- [ ] **Step 5: Run full test suite to verify pass and commit**

Run: `node --test tests/*.test.js`
Expected: PASS (0 failures).
Commit: `feat(maps): enforce strict Google Maps rating filters, campaign rated_only option, and bump version to 2.1.0`.

---

### Task 2: Positive-Only Maps SQL Filters, `not_closed` / `engaged` Filters & `metrics.ratedNoSite`

**Files:**
- Modify: `src/db/leads-repo.js:304-365,751-806`
- Test: `tests/maps-filter-and-geo-accuracy.test.js`

**Interfaces:**
- Consumes: `createLeadsRepo(db)`, `createAppServer(...)`
- Produces:
  - `leadsRepo.listLeads({ maps: 'rated' | 'rated_no_site' | 'no_site', status: 'open' | 'not_closed' | 'closed' | 'temporarily_closed' | 'permanently_closed', stage: VALID_STAGE | 'engaged' })`
  - `leadsRepo.getTodayQueue().metrics.ratedNoSite` (exact 1-to-1 parity with `listLeads({ maps: 'rated_no_site', status: 'not_closed' })`)
  - `GET /api/leads?maps=rated_no_site&status=not_closed` and `GET /api/leads?stage=engaged` (existing `api-routes.js` already forwards `maps`, `status`, `stage` query params directly to `listLeads`!)

- [ ] **Step 1: Write failing tests in `tests/maps-filter-and-geo-accuracy.test.js`**

Add test `positive-only maps filter excludes zero ratings, not_closed matches metrics.ratedNoSite 1-to-1, and stage=engaged matches metrics.repliesAndCalls (Review Focus #2, #3, #4)`:
- Seed 5 leads:
  1. `Zero Rated Shop`: `rating: 0, review_count: 0`, `website_url: null`, `business_status: 'OPERATIONAL'`
  2. `Active Unknown Status Shop`: `rating: 4.7, review_count: 35`, `website_url: null`, `business_status: null` (`business_state: 'unknown'`)
  3. `Active Operational Shop`: `rating: 4.8, review_count: 80`, `website_url: null`, `business_status: 'OPERATIONAL'`
  4. `Closed Rated Shop`: `rating: 4.5, review_count: 20`, `website_url: null`, `business_status: 'CLOSED_PERMANENTLY'`
  5. `Won Rated With Site`: `rating: 4.9, review_count: 90`, `website_url: 'https://won.ph'`, `business_status: 'OPERATIONAL'`, transitioned to `'Won'`; plus transition `Active Operational Shop` to `'Replied'`
- Assertions:
  - `listLeads({ maps: 'rated' })` excludes `Zero Rated Shop` (contains 4 leads).
  - `listLeads({ maps: 'rated_no_site', status: 'not_closed' })` returns `[Active Unknown Status Shop, Active Operational Shop]` (2 leads — excludes `Zero Rated Shop` and `Closed Rated Shop`).
  - `getTodayQueue().metrics.ratedNoSite === 2` (exact 1-to-1 parity with `listLeads({ maps: 'rated_no_site', status: 'not_closed' }).length`).
  - `listLeads({ status: 'open' })` still excludes `Active Unknown Status Shop`.
  - `listLeads({ stage: 'engaged' })` returns `[Active Operational Shop (Replied), Won Rated With Site (Won)]` (2 leads), matching `getTodayQueue().metrics.repliesAndCalls === 2`.
- Also verify via `app.inject`: `GET /api/leads?maps=rated_no_site&status=not_closed`, `GET /api/leads?stage=engaged`, and `GET /api/queue` (`metrics.ratedNoSite`).

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test tests/maps-filter-and-geo-accuracy.test.js`
Expected: FAIL (`Zero Rated Shop` matched as rated, `not_closed` ignored, `engaged` returns 0, `metrics.ratedNoSite` undefined).

- [ ] **Step 3: Implement Task 2 changes in `src/db/leads-repo.js`**

1. In `listLeads(filters)`:
   - Handle `filters.stage === 'engaged'` → `where.push("stage IN ('Replied', 'Call Booked', 'Won')")`; otherwise keep existing `stage = ?`.
   - Update `filters.maps === 'rated'` → `where.push('(COALESCE(rating, 0) > 0 OR COALESCE(review_count, 0) > 0)')`.
   - Update `filters.maps === 'rated_no_site'` → `where.push('(COALESCE(rating, 0) > 0 OR COALESCE(review_count, 0) > 0)')` and `where.push("(website_url IS NULL OR TRIM(website_url) = '')")`.
   - Add `filters.status === 'not_closed'` → `where.push("COALESCE(business_state, 'unknown') NOT IN ('temporarily_closed', 'permanently_closed')")`.
2. In `getTodayQueue(nowIso)`:
   - Add `ratedNoSite` metric with the exact SQL from Spec §6.1.3.

- [ ] **Step 4: Run full test suite to verify pass and commit**

Run: `node --test tests/*.test.js`
Expected: PASS (0 failures).
Commit: `feat(leads): require positive Maps ratings, add not_closed/engaged filters and ratedNoSite queue metric`.

---

### Task 3: Minimal Bento Design System, Light/Dark Theme Tokens, Offline SVG Icons & HTML Shell

**Files:**
- Create: `public/ui-icons.js`
- Rewrite: `public/styles.css`
- Rewrite: `public/index.html`
- Test: `tests/bento-ui-v21.test.js`

**Interfaces:**
- Consumes: existing `/api/*` endpoints, `public/mockup-exporter.js`
- Produces:
  - `public/ui-icons.js` exporting `icon(name, className = '') -> string` (inline `<svg aria-hidden="true">`) and `scoreRingHtml(score, tier, size = 'md') -> string` (clamps numeric score to `0..100`, safe against `NaN`/XSS)
  - `public/index.html` with zero-FOUC theme bootstrap script, sticky `.topbar` (`#mainNav`, `#navBadgeQueue`, `#navBadgeLeads`, `#topbarQuotaPill`, `#btnQuickSearch`, `#btnThemeToggle`), Bento Queue (`#view-queue`), All Leads quick filter preset chips (`.chip-group`, `#btnToggleMoreFilters`, `#advancedFilters`, `#btnClearFilters`, `#leadsResultCount`, updated `#filterStage` with `engaged` and `#filterStatus` with `not_closed`), Campaigns `rated_only` checkbox (`name="rated_only"`), 3-tab Settings (`#settingsTabs`, `.settings-pane[data-settings-tab="profile|mail|keys"]`, sticky Save bar), floating Lead Drawer (`#leadDrawerBackdrop`, `#leadDrawer`), and Mockup Modal (`#mockupModalBackdrop`), preserving every existing test-checked ID.
  - `public/styles.css` defining `[data-theme="light"]` and `[data-theme="dark"]` design tokens and complete Minimal Bento styling.

- [ ] **Step 1: Write failing unit tests in `tests/bento-ui-v21.test.js` for `public/ui-icons.js`, `public/index.html`, and `public/styles.css`**

Assert:
- Importing `../public/ui-icons.js` provides `icon` and `scoreRingHtml`.
- `icon('sun')`, `icon('moon')`, `icon('search')`, `icon('whatsapp')`, `icon('mapPin')`, `icon('sparkles')` return inline `<svg` strings with `aria-hidden="true"` and zero `http://`/`https://` external URLs.
- `scoreRingHtml(92, 'Hot')` renders `--score:92` and `>92<`; `scoreRingHtml(-10, 'Skip')` clamps to `0`; `scoreRingHtml(150, 'Hot')` clamps to `100`; `scoreRingHtml('bad<script>', 'Warm')` clamps to `0` and escapes any tier text.
- `public/index.html` includes: zero-FOUC `phcf-theme` bootstrap script in `<head>`, `#btnThemeToggle`, `#btnQuickSearch`, `#topbarQuotaPill`, `#mainNav`, `.chip-group`, `#btnToggleMoreFilters`, `#advancedFilters`, `#btnClearFilters`, `value="not_closed"`, `value="engaged"`, `name="rated_only"`, `#settingsTabs`, and all v2 IDs (`btnRunFollowups`, `upcomingConsultationsList`, `btnTestMail`, `smtp_user`, `booking_url`, `package_starter_price`).
- `public/styles.css` defines `[data-theme="dark"]`, `--hero-bg`, `.topbar`, `.nav-pills`, `.score-ring`, `.chip-group`, `.drawer-tabs`, `.settings-sticky-bar`, `.campaign-progress`, and `.toast-error` / `.toast-success`.

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test tests/bento-ui-v21.test.js`
Expected: FAIL (`public/ui-icons.js` does not exist yet).

- [ ] **Step 3: Implement `public/ui-icons.js`, `public/styles.css`, and `public/index.html`**

1. Create `public/ui-icons.js` with crisp 16px/18px stroke SVG icons (`bolt`, `users`, `compass`, `plus`, `settings`, `sun`, `moon`, `search`, `sliders`, `x`, `whatsapp`, `mail`, `mapPin`, `globe`, `sparkles`, `calendar`, `fileText`, `copy`, `check`, `download`, `refresh`, `arrowRight`) and `scoreRingHtml(score, tier, size = 'md')` clamping score to `0..100` and escaping tier class names against allowlist (`Hot`, `Warm`, `Skip`).
2. Rewrite `public/styles.css` implementing the full Minimal Bento Light + Dark token system per Spec §6.2–§6.4 (ensuring readable contrast in both Light and Dark mode for all surfaces, inputs, selects, options, badges, alert banners, drawer tabs, mockup modal, and toasts, plus smooth transitions and responsive layout below 900px).
3. Rewrite `public/index.html` implementing the sticky Top Pill Nav shell, Bento Queue layout, All Leads preset chip bar + collapsible `#advancedFilters` (with `not_closed` and `engaged` options), Campaigns `rated_only` checkbox, Add/Import Bento cards, and 3-tab Settings inside `#settingsForm` with sticky bottom Save bar (keeping all legacy IDs intact).

- [ ] **Step 4: Run tests to verify pass and commit**

Run: `node --test tests/bento-ui-v21.test.js tests/server-api.test.js tests/v2-api-and-cli.test.js`
Expected: PASS (0 failures).
Commit: `feat(ui): add Minimal Bento Light/Dark design system, offline SVG icons, and top-nav HTML shell`.

---

### Task 4: Interactive Bento Dashboard Controller (`public/app.js`) + Full Verification

**Files:**
- Rewrite: `public/app.js`
- Test: `tests/bento-ui-v21.test.js`

**Interfaces:**
- Consumes: `public/ui-icons.js` (`icon`, `scoreRingHtml`), `public/mockup-exporter.js`, all `/api/*` endpoints
- Produces: Complete client controller supporting Light/Dark persistence, Bento Queue click-through cards, bi-directional filter chip sync, click-anywhere table rows, 4-tab persistent Lead Drawer with sticky header + always-visible safety banners, Campaigns `rated_only` + area progress bar, 3-tab Settings, keyboard shortcuts (`Escape`, `Ctrl+K`/`Cmd+K`), and semantic toasts.

- [ ] **Step 1: Add failing tests in `tests/bento-ui-v21.test.js` for `public/app.js` v2.1 contracts**

Assert `public/app.js` contains and wires:
- Imports `icon` and `scoreRingHtml` from `./ui-icons.js`.
- Theme toggling persisted under `phcf-theme` (`btnThemeToggle`, `dataset.theme`).
- Bento Queue click-through handlers for `rated_no_site` + `not_closed`, `Call Booked`, and `engaged`.
- Quick preset chips sync (`syncFilterChips`, `btnToggleMoreFilters`, `btnClearFilters`, `leadsResultCount`).
- Click-anywhere row handling that ignores interactive child controls (`closest('a, button, input, select, label')`) (Review Focus #5).
- 4-tab Lead Drawer (`drawerTab`, `data-drawer-tab`, `audit`, `outreach`, `closing`, `history`) keeping safety banners outside `.drawer-tab-panel` and preserving active tab on same-lead re-render (Review Focus #5).
- Campaign `rated_only` submission & edit hydration + progress bar rendering.
- Settings tab switcher (`data-settings-tab`).
- Keyboard shortcuts for `Escape` and `(e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k'`.
- Preserves all existing v1/v2 tokens checked by `tests/server-api.test.js` and `tests/v2-api-and-cli.test.js`.

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test tests/bento-ui-v21.test.js`
Expected: FAIL (existing `public/app.js` lacks the v2.1 handlers and imports).

- [ ] **Step 3: Implement upgraded `public/app.js`**

Implement all interactive flows cleanly while preserving every existing API flow and error recovery path:
1. **Theme manager:** `applyTheme(theme)` updates `document.documentElement.dataset.theme`, `localStorage.setItem('phcf-theme', theme)`, `<meta name="theme-color">`, and `#btnThemeToggle` SVG icon + label.
2. **Topbar live status:** Update `#navBadgeQueue`, `#navBadgeLeads`, and `#topbarQuotaPill` (clicking `#topbarQuotaPill` switches to Settings → `keys` tab).
3. **Bento Queue (`loadQueue`):** Render Hero Focus card (with daily email progress bar) + clickable `★ Rated · No Site`, `Upcoming Calls`, and `Replied / Calls / Won` cards; render queue lead cards with `scoreRingHtml`, single-line metadata, geo/closed badges, and inline WhatsApp / Maps / Open actions.
4. **All Leads (`loadLeads` + Filter Chips):** Bi-directional sync between preset chips (`.chip[data-preset]`) and `#filterStage`/`#filterTier`/`#filterNiche`/`#filterMaps`/`#filterGeo`/`#filterStatus`/`#filterManualCheck`, toggleable `#advancedFilters` with active count badge, `#btnClearFilters`, live `#leadsResultCount`, clean table rows without duplicate ratings, inline contact pills, and row-click listener ignoring `a, button, input, select, label`.
5. **4-Tab Floating Lead Drawer (`openLeadDrawer`, `renderLeadDrawer`):** Track `state.drawerLeadId` and `state.drawerTab` (default `'audit'`, reset to `'audit'` only when opening a different lead). Render sticky header + safety banners above `.drawer-tabs`, mount all 4 `.drawer-tab-panel` sections (`audit`, `outreach`, `closing`, `history`), toggle `.active` on tab clicks without re-rendering DOM, and preserve every form/button listener (`drawerContactsForm`, `btnAnalyzeSite`, `btnSendDirectEmail`, `btnGeneratePitch`, `btnSaveDrafts`, `btnLaunchMockup`, `drawerBookCallForm`, `btnGenerateProposal`, `btnMarkOptOut`, `drawerFollowupDate`, `btnAddNote`, etc.).
6. **Campaigns (`loadCampaigns`, `startEditCampaign`, `#campaignForm`):** Read/write `rated_only` checkbox, render area progress bar (`Math.min(100, Math.round((c.location_index / Math.max(1, c.locations.length)) * 100))` or `100%` when `exhausted`) and `Rated Only` / `Min ★` / `Min Reviews` badges.
7. **Settings (`switchSettingsTab`, `loadSettings`, `#settingsForm`):** Clean 3-tab switching (`profile`, `mail`, `keys`) while keeping all inputs inside `#settingsForm` so saving persists all tabs together.
8. **Global keyboard shortcuts & semantic toasts:** `Escape` closes Mockup Modal then Lead Drawer; `Ctrl+K`/`Cmd+K` switches to `leads` and focuses `#filterSearch`; `toast(msg, durationMs, variant)` applies `.toast-success` / `.toast-error` styles.

- [ ] **Step 4: Run full test suite and verify live HTTP static serving**

Run: `node --test tests/*.test.js`
Expected: PASS (all tests passing, 0 failures).
Also verify `public/index.html`, `public/styles.css`, `public/ui-icons.js`, and `public/app.js` serve HTTP 200 with valid JS syntax (`node --check public/app.js` and `node --check public/ui-icons.js`).

- [ ] **Step 5: Commit**

Commit: `feat(ui): wire Minimal Bento Light/Dark dashboard, preset filter chips, 4-tab drawer, and keyboard shortcuts`.
