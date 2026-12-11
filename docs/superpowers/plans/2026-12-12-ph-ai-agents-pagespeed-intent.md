# PH Client Finder v2.2 — PH AI Lead Agents Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add PH Web Intent Search (`serper_web`), on-demand Google PageSpeed Insights v5 Mobile/SEO auditing, verified pricing & broken `/contact` link checks, Recommended Service callouts, and an upgraded 0–100 opportunity scorer into PH Client Finder (PH-only, zero dependencies).

**Architecture:** Extend SQLite idempotently with campaign `intent_query` and lead intent/source/PageSpeed columns, add `src/providers/serper-web.js` sharing the `'serper'` monthly quota bucket, add `src/audit/pagespeed.js` + verified HTML checks + consistent `scoreLead`/`mergePageSpeedFindings` scoring, and wire `POST /api/leads/:id/pagespeed`, `intent` filtering, masked `pagespeed_api_key`, and Minimal Bento UI gauges/badges.

**Tech Stack:** Node.js 24 ESM (`node:sqlite`, `node:http`, `node:test`, native `fetch`), Vanilla HTML/CSS/ESM.

**Spec:** [2026-12-12-ph-ai-agents-pagespeed-intent-design.md](../specs/2026-12-12-ph-ai-agents-pagespeed-intent-design.md)

## Global Constraints

- Strictly Philippines-focused (`gl: 'ph'`, PH phone/WhatsApp normalization, `₱` rates, PH map bounds).
- Zero external npm dependencies, bundlers, or remote CDNs.
- All SQLite schema changes must migrate idempotently in `openDatabase()` with zero data loss on existing `data/ph-client-finder.db` files.
- `serper_web` uses `settings.serper_api_key` and shares the `'serper'` monthly quota counter/cap (`quota_serper`).
- `pagespeed_api_key` must be masked in `/api/settings` (`SECRET_SETTINGS_KEYS`, `has_pagespeed_key`, `clear_pagespeed_api_key`).
- All 95 existing tests must remain green (with `tests/v2-api-and-cli.test.js` updated to assert `APP_VERSION === '2.2.0'`).
- Bump `APP_VERSION` in `src/config/version.js` to `'2.2.0'`.
- Always run `node` (never `npm.ps1` on Windows PowerShell).

## Review Focus

1. **Third-party Web Intent host protection & copy accuracy:** `serper_web` results on `reddit.com`, `linkedin.com`, `jobstreet.com.ph`, `onlinejobs.ph`, `facebook.com`, etc. must set `website_url: null` (preserving `source_url`/`source_snippet`), suppress `missing_website (+65)` in `scoreLead()`, and produce outreach/AI copy referencing the public request rather than claiming "no website on Google listing" (tested in Task 2 & Task 3).
2. **Verified broken `/contact` link vs. WAF/405/timeout:** `contactLinkBroken` must be `true` ONLY on verified HTTP `404` or `410`, and `false` on `401`, `403`, `405`, `429`, or network timeout (tested in Task 3).
3. **PageSpeed idempotency, `Re-Audit` round-trip parity & ineligible status rejection:** Running PageSpeed twice must not double-count points, `Re-Audit` after PageSpeed must preserve PageSpeed score/findings on both `live` (non-PDF) and `audit_blocked` sites, and `POST /api/leads/:id/pagespeed` must return `400` on `missing`, `social_only`, `unreachable`, and `pdf_only_site` (tested in Task 3 & Task 4).
4. **Shared `'serper'` quota cap & `serper_web + rated_only` fast-fail guard:** `serper_web` must increment `'serper'` usage and stop on `quota_serper`; `serper_web` with `rated_only: true` must return `status: 'error'` with `apiCallsUsed: 0` and unchanged cursor (tested in Task 2).
5. **Secret masking & XSS-safe UI rendering:** `pagespeed_api_key` must never echo back from `GET/PATCH /api/settings`, and `public/app.js` must render `source_url`, `source_snippet`, and `recommended_service` through `safeHref()` / `esc()` (tested in Task 4).

---

## File Map

| Action | Path | Responsibility |
| --- | --- | --- |
| Modify | `src/config/version.js` | Bump `APP_VERSION` to `'2.2.0'`. |
| Modify | `src/db/database.js` | Add `DEFAULT_SETTINGS.pagespeed_api_key`, `campaigns.intent_query` migration, and `applyV22Migrations(db)` for `lead_intent`, `source_url`, `source_snippet`, `pagespeed_mobile`, `pagespeed_seo`, `pagespeed_audited_at`. |
| Modify | `src/db/campaigns-repo.js` | Persist & hydrate `intent_query`. |
| Modify | `src/db/leads-repo.js` | Add `serper_web: 2` priority, persist/enrich `lead_intent`/`source_url`/`source_snippet`, add `savePageSpeedResult()`, and support `filters.intent === 'actively_looking'`. |
| Create | `src/providers/serper-web.js` | PH Web Intent search adapter (`google.serper.dev/search`, `gl: 'ph'`, `THIRD_PARTY_LISTING_HOSTS` guard, `lead_intent: 'actively_looking'`). |
| Modify | `src/providers/index.js` | Register `'serper_web'` resolver and adapter while preserving `'auto'` Maps priority. |
| Modify | `src/services/campaign-runner.js` | Share `'serper'` quota/key for `serper_web`, fast-fail `serper_web + rated_only`, pass `intentQuery`, allow `serper_web` through rating filters. |
| Create | `src/audit/pagespeed.js` | Google PageSpeed Insights v5 mobile performance & SEO client (`runPageSpeedAudit`). |
| Modify | `src/audit/html-inspector.js` | Add `hasPricing` detection on visible homepage text. |
| Modify | `src/audit/site-auditor.js` | Verify broken same-origin `/contact` links (`404`/`410` only, safe against WAF/405/timeouts). |
| Modify | `src/audit/scorer.js` | Add `actively_looking (+30)` with third-party `missing_website` suppression (`intent_source_review +35`), `broken_contact_link (+15)`, `missing_pricing (+8)`, `recently_opened (+10)`, verified PageSpeed findings in `scoreLead()`, and `mergePageSpeedFindings()`. |
| Modify | `src/audit/ai-analyzer.js` | Add `recommended_service`, `actively_looking` branch ahead of `missing_website`, and PageSpeed context in AI prompt. |
| Modify | `src/outreach/pitch-generator.js` | Check `lead_intent === 'actively_looking'` ahead of `missing_website` in `describeVerifiedHook()` (English & Taglish). |
| Modify | `src/server/server.js` | Forward optional `pagespeedImpl` into `registerApiRoutes`. |
| Modify | `src/server/api-routes.js` | Add `POST /api/leads/:id/pagespeed`, `intent` query filter on `/api/leads` & CSV export (+ v2.2 CSV columns), mask `pagespeed_api_key`. |
| Modify | `public/index.html` | Add `⚡ Actively Looking` chip + `#filterIntent`, `serper_web` option + `intent_query` input, and optional `pagespeed_api_key` input + `#badgePageSpeed`. |
| Modify | `public/styles.css` | Add PageSpeed Mobile/SEO gauge ring classes (`ps-good`/`ps-mid`/`ps-poor`), intent source card, and Recommended Service box styles (Light & Dark). |
| Modify | `public/app.js` | Wire `#btnRunPageSpeed` (restoring `origHtml` on failure), PageSpeed gauges, Intent Source Card, `recommended_service`, `actively_looking` preset/filter/badge, `intent_query` campaign create/edit/badge, and `#badgePageSpeed`. |
| Create | `tests/v22-agents-pagespeed-intent.test.js` | Unit & integration tests covering Tasks 1–4 and all 5 Review Focus items. |
| Modify | `tests/v2-api-and-cli.test.js` | Update `APP_VERSION` assertion to `'2.2.0'`. |

---

### Task 1: v2.2 Database Migrations, Repos (`intent_query`, `lead_intent`, `pagespeed_*`) & `APP_VERSION` 2.2.0

**Files:**
- Modify: `src/config/version.js:1`
- Modify: `src/db/database.js:9-90,340-375`
- Modify: `src/db/campaigns-repo.js:11-145`
- Modify: `src/db/leads-repo.js:7-285,304-365,500-560`
- Test: `tests/v22-agents-pagespeed-intent.test.js`, `tests/v2-api-and-cli.test.js:36-40`

**Interfaces:**
- Consumes: `openDatabase(dbPath)`, `createSettingsRepo(db)`, `createCampaignsRepo(db)`, `createLeadsRepo(db)`
- Produces:
  - `APP_VERSION = '2.2.0'`
  - `settings.pagespeed_api_key` (default `''`)
  - `campaign.intent_query: string`
  - `lead.lead_intent`, `lead.source_url`, `lead.source_snippet`, `lead.pagespeed_mobile`, `lead.pagespeed_seo`, `lead.pagespeed_audited_at`
  - `leadsRepo.savePageSpeedResult(id, { pagespeed_mobile, pagespeed_seo, score, tier, audit_findings }, nowIso)`
  - `leadsRepo.listLeads({ intent: 'actively_looking' })`

- [ ] **Step 1: Write failing tests in `tests/v22-agents-pagespeed-intent.test.js` and update `APP_VERSION` check in `tests/v2-api-and-cli.test.js`**

Test `openDatabase migrates v2.2 campaign intent_query and lead intent/pagespeed columns idempotently, persists savePageSpeedResult, and filters by intent=actively_looking`:
- Create a v2.1 DB lacking `intent_query` and v2.2 lead columns, reopen with `openDatabase()`, confirm idempotency on second reopen, verify `settings.pagespeed_api_key === ''`.
- Create & update a campaign with `intent_query: '"custom CRM" developer'`, assert persistence.
- Insert an `actively_looking` lead with `source_url` & `source_snippet` and a normal lead; assert `listLeads({ intent: 'actively_looking' })` returns only the intent lead; call `savePageSpeedResult(id, { pagespeed_mobile: 32, pagespeed_seo: 58, score: 88, tier: 'Hot', audit_findings: [...] })`, assert columns & `pagespeed_audit` activity saved.
- In `tests/v2-api-and-cli.test.js`, assert `APP_VERSION === '2.2.0'`.

- [ ] **Step 2: Run tests to verify RED**

Run: `node --test tests/v22-agents-pagespeed-intent.test.js tests/v2-api-and-cli.test.js`
Expected: FAIL (`APP_VERSION` is `'2.1.0'`, `savePageSpeedResult` missing, `intent_query` undefined).

- [ ] **Step 3: Implement Task 1 in `version.js`, `database.js`, `campaigns-repo.js`, and `leads-repo.js`**

1. `src/config/version.js`: set `APP_VERSION = '2.2.0'`.
2. `src/db/database.js`: add `pagespeed_api_key: ''` to `DEFAULT_SETTINGS`, add `intent_query TEXT NOT NULL DEFAULT ''` to `campaigns` table + `applyCampaignMigrations`, and add `applyV22Migrations(db)` adding `lead_intent`, `source_url`, `source_snippet`, `pagespeed_mobile`, `pagespeed_seo`, `pagespeed_audited_at` + `idx_leads_intent` index.
3. `src/db/campaigns-repo.js`: read/write trimmed `intent_query` in `hydrateCampaign`, `createCampaign`, and `updateCampaign`.
4. `src/db/leads-repo.js`: add `serper_web: 2` to `PROVIDER_PRIORITY`, store/enrich `lead_intent`/`source_url`/`source_snippet`, add `savePageSpeedResult`, and handle `filters.intent === 'actively_looking'` in `listLeads`.

- [ ] **Step 4: Run full test suite to verify GREEN and commit**

Run: `node --test tests/*.test.js`
Expected: PASS (0 failures).
Commit: `feat(v2.2): add intent_query, lead_intent, PageSpeed DB migrations, repos, and bump version to 2.2.0`.

---

### Task 2: AI Agent 1 — PH Web Intent Provider (`serper_web`) & Campaign Runner Integration

**Files:**
- Create: `src/providers/serper-web.js`
- Modify: `src/providers/index.js:1-20`
- Modify: `src/services/campaign-runner.js:15-160`
- Test: `tests/v22-agents-pagespeed-intent.test.js`

**Interfaces:**
- Consumes: `getNichePreset`, `createSettingsRepo`, `createCampaignsRepo`, `createLeadsRepo`
- Produces:
  - `discoverSerperWeb({ niche, location, intentQuery, pageOffset, apiKey, fetchImpl }) -> { leads, apiCallsUsed, hasMoreInLocation, nextPageOffset }`
  - `resolveProvider('serper_web', settings) -> 'serper_web'`
  - `getProviderAdapter('serper_web') -> discoverSerperWeb`

- [ ] **Step 1: Write failing tests in `tests/v22-agents-pagespeed-intent.test.js`**

Add two tests covering Review Focus #1 (host classification) and Review Focus #4 (shared quota + `rated_only` guard):
1. `discoverSerperWeb queries PH Google search, strips third-party host links from website_url while preserving source_url/snippet, and keeps company domains (Review Focus #1)`:
   - Mock `google.serper.dev/search` returning 3 organic items:
     - `https://www.reddit.com/r/phclassifieds/comments/abc/looking_for_wordpress_dev` (`website_url` MUST be `null`, `source_url` = full link, `lead_intent === 'actively_looking'`).
     - `https://www.facebook.com/groups/phdevs/posts/123` (`website_url` MUST be `null`, `facebook_url` = link, `source_url` = link).
     - `https://makatiagency.ph/rfp/custom-crm-developer` (`website_url === 'https://makatiagency.ph'`, `source_url` = full link).
   - Verify request body sent `gl: 'ph'`, `hl: 'en'`, included custom `intentQuery` and `Philippines`.
2. `runCampaign shares serper quota for serper_web, stops at quota_serper, and fails fast when rated_only is enabled (Review Focus #4)`:
   - With `quota_serper: 1`, run 1 succeeds (`apiCallsUsed: 1`, `getMonthlyUsage('serper') === 1`), run 2 returns `status: 'quota_reached'`, `apiCallsUsed: 0`.
   - With `provider: 'serper_web'` and `rated_only: true`, returns `status: 'error'`, `apiCallsUsed: 0`, `errors[0]` matching `/Web Intent/i`, and cursor `location_index === 0`.

- [ ] **Step 2: Run tests to verify RED**

Run: `node --test tests/v22-agents-pagespeed-intent.test.js`
Expected: FAIL (`src/providers/serper-web.js` does not exist yet).

- [ ] **Step 3: Implement `src/providers/serper-web.js`, update `src/providers/index.js` and `src/services/campaign-runner.js`**

1. Create `src/providers/serper-web.js` implementing Spec §5.2 (`THIRD_PARTY_LISTING_HOSTS`, PH query builder, title cleaner, 15s AbortController timeout, `lead_intent: 'actively_looking'`, `source_url`, `source_snippet`).
2. Update `src/providers/index.js` to resolve & return `discoverSerperWeb` for `'serper_web'`.
3. Update `src/services/campaign-runner.js`:
   - `quotaProvider = provider === 'serper_web' ? 'serper' : provider`
   - `apiKey` resolves `settings.serper_api_key` for both `'serper'` and `'serper_web'`.
   - Pre-run guard for `campaign.rated_only && provider === 'serper_web'` (records error run without advancing cursor or burning quota).
   - `passesCampaignFilters`: return `true` when `provider === 'serper_web' && !campaign.rated_only`.
   - Pass `intentQuery: campaign.intent_query || ''` into `adapter(...)`.

- [ ] **Step 4: Run full test suite to verify GREEN and commit**

Run: `node --test tests/*.test.js`
Expected: PASS (0 failures).
Commit: `feat(agents): add PH serper_web intent search provider with shared Serper quota and host guard`.

---

### Task 3: AI Agents 2 & 3 — Google PageSpeed Insights v5, Verified Pricing & Broken Contact Audit, Upgraded Scorer & Copy Alignment

**Files:**
- Create: `src/audit/pagespeed.js`
- Modify: `src/audit/html-inspector.js:135-161`
- Modify: `src/audit/site-auditor.js:171-431`
- Modify: `src/audit/scorer.js:1-211`
- Modify: `src/audit/ai-analyzer.js:1-131`
- Modify: `src/outreach/pitch-generator.js:52-95`
- Test: `tests/v22-agents-pagespeed-intent.test.js`

**Interfaces:**
- Consumes: `inspectHtml`, `auditWebsite`, `scoreLead`, `analyzeWebsiteWithAi`, `generateOutreachPitches`
- Produces:
  - `runPageSpeedAudit({ url, apiKey, fetchImpl, timeoutMs, nowIso }) -> { ok, mobileScore, seoScore, auditedAt } | { ok: false, status, error }`
  - `inspection.hasPricing: boolean`
  - `auditResult.contactLinkBroken: boolean`, `auditResult.contactHttpStatus: number | null`
  - `mergePageSpeedFindings({ lead, mobileScore, seoScore }) -> { score, tier, audit_findings }`
  - `analysis.recommended_service: string`

- [ ] **Step 1: Write failing tests in `tests/v22-agents-pagespeed-intent.test.js`**

Add 4 focused tests covering Review Focus #1, #2, and #3:
1. `runPageSpeedAudit extracts clamped mobile/SEO scores with optional API key and handles HTTP 429 cleanly`:
   - Mock Lighthouse JSON (`performance: 0.32, seo: 0.58`) → `{ ok: true, mobileScore: 32, seoScore: 58 }`, verifies `&key=my-key` included when provided and omitted when empty.
   - Mock HTTP `429` → `{ ok: false, status: 429 }` with helpful error mentioning PageSpeed API key.
2. `auditWebsite detects missing pricing and flags contactLinkBroken ONLY on verified 404/410, never on WAF 403, 405, or timeout (Review Focus #2)`:
   - Homepage with `/contact` returning `404` and no pricing text → `inspection.hasPricing === false`, `contactLinkBroken === true`, `contactHttpStatus === 404`.
   - Homepage with `₱450` pricing and `/contact` returning `403` (WAF) or `405` (HEAD disallowed) → `inspection.hasPricing === true`, `contactLinkBroken === false`.
3. `scoreLead and mergePageSpeedFindings calibrate intent suppression, broken contact, missing pricing, recently opened, and idempotent PageSpeed round-trip on live & audit_blocked sites (Review Focus #1 & #3)`:
   - Third-party `actively_looking` lead (`status: 'missing'`) gets `actively_looking (+30)` + `intent_source_review (+35)`, does NOT contain `missing_website`, scores `65 Hot` with contact (`55 Warm` without contact).
   - Newly opened PH shop (`rating: 4.8, review_count: 3`) gets `recently_opened (+10)`.
   - Live site with `contactLinkBroken: true` and `hasPricing: false` gets `broken_contact_link (+15)` and `missing_pricing (+8)`.
   - Running `mergePageSpeedFindings({ lead, mobileScore: 32, seoScore: 58 })` twice does NOT double-count points; running `scoreLead` afterward on the updated lead (both `live` and `audit_blocked` cases) preserves the exact PageSpeed findings and score.
4. `ai-analyzer and pitch-generator output recommended_service and reference active web requests instead of missing Google Maps websites for actively_looking leads (Review Focus #1)`:
   - For `actively_looking` + `website_status: 'missing'` (English & Taglish): pitch does NOT say `"Google listing"` or `"wala pa kayong sariling website"`, and AI analysis includes non-empty `recommended_service`.

- [ ] **Step 2: Run tests to verify RED**

Run: `node --test tests/v22-agents-pagespeed-intent.test.js`
Expected: FAIL (`src/audit/pagespeed.js` missing, `mergePageSpeedFindings` missing).

- [ ] **Step 3: Implement Task 3 changes across `pagespeed.js`, `html-inspector.js`, `site-auditor.js`, `scorer.js`, `ai-analyzer.js`, and `pitch-generator.js`**

Follow Spec §5.3 and §5.4 verbatim, keeping all existing calibrated tests in `tests/audit-and-scoring.test.js` green (note: check `hasPricing` only when `auditResult.inspection && auditResult.inspection.hasPricing === false` so existing minimal mock `auditResult` fixtures without `inspection.hasPricing` are unaffected).

- [ ] **Step 4: Run full test suite to verify GREEN and commit**

Run: `node --test tests/*.test.js`
Expected: PASS (0 failures).
Commit: `feat(audit): add Google PageSpeed v5 client, verified pricing/broken-contact checks, upgraded 0-100 scorer, and Recommended Service`.

---

### Task 4: v2.2 REST API (`POST /api/leads/:id/pagespeed`, `intent` Filter, Masked `pagespeed_api_key`) & Minimal Bento UI

**Files:**
- Modify: `src/server/server.js:23-37`
- Modify: `src/server/api-routes.js:20-567`
- Modify: `public/index.html`
- Modify: `public/styles.css`
- Modify: `public/app.js`
- Test: `tests/v22-agents-pagespeed-intent.test.js`

**Interfaces:**
- Consumes: `runPageSpeedAudit`, `mergePageSpeedFindings`, `leadsRepo.savePageSpeedResult`, `leadsRepo.listLeads({ intent })`, `campaignsRepo` (`intent_query`), `icon`, `scoreRingHtml`
- Produces:
  - `POST /api/leads/:id/pagespeed` -> `200 { pagespeed, lead }` (or `400` / `404` / `429` / `502`)
  - `GET /api/leads?intent=actively_looking` & `GET /api/leads/export.csv` (with `lead_intent`, `source_url`, `pagespeed_mobile`, `pagespeed_seo`)
  - Masked `pagespeed_api_key` (`has_pagespeed_key`, `clear_pagespeed_api_key`)
  - Bento UI PageSpeed gauges (`#btnRunPageSpeed`), Intent Source Card, `Recommended Service` box, `⚡ Actively Looking` chip + `#filterIntent`, Campaigns `serper_web` + `intent_query`, Settings `#badgePageSpeed`.

- [ ] **Step 1: Write failing API & UI contract tests in `tests/v22-agents-pagespeed-intent.test.js`**

Add two tests covering Review Focus #3 & #5:
1. `v2.2 API supports POST /api/leads/:id/pagespeed, rejects ineligible statuses, filters intent=actively_looking, exports v2.2 CSV columns, and masks pagespeed_api_key (Review Focus #3 & #5)`:
   - Save `pagespeed_api_key: 'ps-secret'`, verify `settings.pagespeed_api_key === ''` and `has_pagespeed_key === true`, then clear via `clear_pagespeed_api_key: true`.
   - `POST /api/leads/:id/pagespeed` on a `missing` / `social_only` lead returns `400`.
   - `POST /api/leads/:id/pagespeed` on a `live` lead (and on an `audit_blocked` lead) with mock `pagespeedImpl` returning `{ ok: true, mobileScore: 32, seoScore: 58, auditedAt: '...' }` returns `200`, updates `pagespeed_mobile: 32`, `pagespeed_seo: 58`, increases score, and survives a subsequent `POST /api/leads/:id/audit` (`Re-Audit`) without losing PageSpeed findings!
   - `GET /api/leads?intent=actively_looking` filters intent leads; `GET /api/leads/export.csv` includes `lead_intent`, `source_url`, `pagespeed_mobile`, `pagespeed_seo`.
2. `v2.2 Minimal Bento UI wires PageSpeed gauges, Intent Source Card, Recommended Service, Actively Looking chip/filter, serper_web + intent_query, and masked pagespeed_api_key (Review Focus #5)`:
   - Verify `public/index.html`, `public/styles.css`, and `public/app.js` wire `#btnRunPageSpeed`, `pagespeed-gauges`, `recommended_service`, `source_url`, `source_snippet`, `data-preset="actively_looking"`, `filterIntent`, `value="serper_web"`, `name="intent_query"`, `name="pagespeed_api_key"`, `badgePageSpeed`, `origHtml` restore on `#btnRunPageSpeed`, and `safeHref(lead.source_url)`.

- [ ] **Step 2: Run tests to verify RED**

Run: `node --test tests/v22-agents-pagespeed-intent.test.js`
Expected: FAIL (`POST /api/leads/:id/pagespeed` returns 404, UI missing v2.2 hooks).

- [ ] **Step 3: Implement Task 4 changes in `server.js`, `api-routes.js`, `index.html`, `styles.css`, and `app.js`**

1. `src/server/server.js`: accept `pagespeedImpl = runPageSpeedAudit` in `createAppServer` and pass to `registerApiRoutes`.
2. `src/server/api-routes.js`:
   - Add `'pagespeed_api_key'` to `SECRET_SETTINGS_KEYS` and `safe.has_pagespeed_key = Boolean(settings.pagespeed_api_key)`.
   - Wire `intent: query.get('intent') || undefined` in `GET /api/leads` and `GET /api/leads/export.csv`, and add `lead_intent`, `source_url`, `pagespeed_mobile`, `pagespeed_seo` columns to CSV export.
   - Add `POST /api/leads/:id/pagespeed` per Spec §5.3.4 (checking `pdf_only_site` via `audit_findings` in addition to `website_status`).
3. `public/index.html`, `public/styles.css`, `public/app.js`: implement Spec §5.5 cleanly with crisp Light/Dark PageSpeed gauge rings, safe `esc()`/`safeHref()` rendering, and `origHtml` restoration on `#btnRunPageSpeed` errors.

- [ ] **Step 4: Syntax-check, run full test suite, and commit**

Run: `node --check public/app.js; node --check public/ui-icons.js; node --test tests/*.test.js`
Expected: PASS (0 failures).
Commit: `feat(v2.2): add PageSpeed API route, intent filtering, masked PageSpeed key, and Bento UI gauges/intent controls`.
