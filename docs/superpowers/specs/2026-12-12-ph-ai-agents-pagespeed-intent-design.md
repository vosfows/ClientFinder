# PH Client Finder v2.2 — PH AI Lead Agents Upgrade (PageSpeed Insights, Web Intent Search & Opportunity Scorer)

**Date:** 2026-12-12  
**Status:** Ready for Approval (builder-checked)  
**Target Repo:** `C:\Users\Kevin\.gemini\antigravity\scratch\ph-client-finder`

---

## 1. Intent & Why

PH Client Finder v2.1 already automates Philippines-focused Google Maps / OSM discovery, 5-state HTML website auditing, AI critique, 0–100 scoring, outreach + 1-page mockups, Gmail follow-ups, booking, and ₱ proposals inside a modern Minimal Bento Light/Dark desktop app.

This v2.2 upgrade strengthens the first three agents in the pipeline while staying **strictly Philippines-focused**:
1. **AI Agent 1 — Lead Finder (Web Intent):** Beyond Maps directories, discover public PH company pages, agency listings, and public requests where businesses are **actively looking for a developer** (e.g., custom CRM, WordPress, web redesign) using the user's existing free **Serper.dev** API key (`google.serper.dev/search`).
2. **AI Agent 2 — Website Auditor (PageSpeed + Verified Checks):** Add real **Google PageSpeed Insights API v5** (**Mobile Performance /100** & **SEO /100** gauges) on demand in the Lead Drawer, expand fast HTML checks with **missing service pricing** and **verified broken contact links**, and surface an explicit **Recommended Service** callout.
3. **AI Agent 3 — Lead Qualification (Upgraded 0–100 Scorer):** Fold verified intent (`+30 Actively Looking`), PageSpeed performance/SEO penalties, broken contact links, missing pricing, and newly opened PH businesses (`1–4` high-rated reviews) into the normalized `0–100` score and tier breakdown without breaking existing calibration or outreach safety guards.

---

## 2. Goals, Non-Goals, and Anti-Goals

### Goals
1. **PH Web Intent Provider (`serper_web`):** New campaign discovery provider (`"Serper Web Intent — Actively Looking (PH)"`) calling `https://google.serper.dev/search` with `gl: 'ph'`, `hl: 'en'`, optional campaign `intent_query`, shared `'serper'` monthly quota cap, `lead_intent = 'actively_looking'`, `source_url`, and `source_snippet`.
2. **Google PageSpeed Insights API (`src/audit/pagespeed.js`):** Free v5 Lighthouse mobile audit returning `mobileScore` (0–100) and `seoScore` (0–100), triggered on demand via `POST /api/leads/:id/pagespeed` (with optional `pagespeed_api_key` in Settings for higher daily quota).
3. **Deeper Verified Fast HTML Audit (`html-inspector.js` + `site-auditor.js`):** Detect missing pricing cues (`hasPricing`) on live HTML pages and verify broken same-origin `/contact` links (`contactLinkBroken` strictly on HTTP `404` or `410`, never on `401`/`403`/`429` WAF responses or timeouts).
4. **Recommended Service + Upgraded Scorer (`ai-analyzer.js` + `scorer.js`):** Output a concrete `recommended_service` headline in AI/local website analysis (incorporating PageSpeed scores when present), and fold `actively_looking (+30)`, `poor_mobile_pagespeed (+15 / +8)`, `poor_seo_pagespeed (+8)`, `broken_contact_link (+15)`, `missing_pricing (+8)`, and `recently_opened (+10)` into normalized `0–100` scoring.
5. **Minimal Bento UI Integration:**
   - Lead Drawer `1. Audit & AI` tab: visual **Mobile /100** & **SEO /100** PageSpeed score gauges + **Run PageSpeed Audit** button (`#btnRunPageSpeed`), **Recommended Service** callout box, and **Actively Looking** source URL + snippet verification card.
   - All Leads: **`⚡ Actively Looking`** quick filter chip (`intent=actively_looking`) + `#filterIntent` dropdown in More Filters + badge on intent leads.
   - Campaigns: `serper_web` provider option + optional `intent_query` text field.
   - Settings (`Discovery & AI Keys` tab): optional masked `Google PageSpeed Insights API Key` (`pagespeed_api_key`).
6. **Desktop App Auto-Upgrade:** Bump `APP_VERSION` from `'2.1.0'` to `'2.2.0'` so the Windows Desktop shortcut auto-restarts any running `2.1.0` server.

### Non-Goals
- **No global / non-PH expansion:** Keep `gl: 'ph'`, Philippines coordinate bounds, PH phone/WhatsApp normalization, and Philippine Peso (`₱`) rate cards.
- **No auto-running PageSpeed inside bulk `runCampaign` loops:** PageSpeed takes 10–25s per URL and hits anonymous HTTP 429 rate limits; it runs on demand per lead (Approach A).
- **No scraping behind logins, paywalls, or anti-bot gates:** Web Intent search queries only publicly indexed Google results via the sanctioned Serper.dev API.
- **No external npm dependencies** (pure Node.js 24 ESM + native `fetch` + `node:sqlite`).

### Anti-Goals
- Treating third-party listing/forum/job-board URLs (e.g., `facebook.com`, `reddit.com`, `linkedin.com`, `onlinejobs.ph`, `jobstreet.com`, `upwork.com`) returned by Web Intent search as the prospect's own company website (`website_url`) and auditing Reddit or JobStreet as if it were the client's site.
- Flagging `contactLinkBroken` on WAF `403`/`429` responses or transient network timeouts (all detected issues must be verified before being marked `safe_for_outreach: true`).
- Double-counting PageSpeed points on repeated PageSpeed runs, or losing previously saved PageSpeed scores when running `Re-Audit`.
- Breaking any of the 95 existing tests or losing existing `data/ph-client-finder.db` data.

---

## 3. Constraints

- **Runtime:** Node.js 24 built-in ESM, zero `node_modules`.
- **Idempotent Migrations:** All new columns (`campaigns.intent_query`, `leads.lead_intent`, `leads.source_url`, `leads.source_snippet`, `leads.pagespeed_mobile`, `leads.pagespeed_seo`, `leads.pagespeed_audited_at`) and default setting (`pagespeed_api_key: ''`) must migrate idempotently in `openDatabase()`.
- **Quota Sharing:** `serper_web` uses `settings.serper_api_key` and shares the `'serper'` monthly usage bucket (`api_usage` provider `'serper'`) so `quota_serper` enforces one unified safety cap across both Serper Maps and Serper Web Intent.
- **Secret Masking:** `pagespeed_api_key` must be included in `SECRET_SETTINGS_KEYS` in `src/server/api-routes.js` (returning `has_pagespeed_key` boolean and `pagespeed_api_key: ''`, supporting `clear_pagespeed_api_key`).
- **Existing Test Preservation:** Existing calibrated score assertions in `tests/audit-and-scoring.test.js` (`audit_blocked` = 20, `fbHot` = 75, `osmDay1` = 65, `noContact` = 55, `poorRating` = 0) and all existing v2/v2.1 UI/API tests must remain green.

---

## 4. Approaches Considered

### Approach A — Fast Discovery + On-Demand PageSpeed + PH Serper Web Intent (Chosen)
Keep bulk campaign discovery fast (HTML audit + pricing + verified broken contact link probe), run Google PageSpeed Insights v5 on demand from the Lead Drawer (`POST /api/leads/:id/pagespeed`), and add `serper_web` as a dedicated PH Web Intent campaign provider sharing the Serper key and monthly cap.
- **Pros:** Bulk campaigns stay fast (< 2s/site), zero risk of stalling a 20-lead run on PageSpeed HTTP 429 rate limits, deterministic offline tests via injectable `pagespeedImpl`.
- **Trade-offs:** Mobile/SEO Lighthouse gauges require clicking `Run PageSpeed Audit` on a live website (1 click inside the Lead Drawer).

### Approach B — Auto-Run PageSpeed During Bulk Campaign Discovery (Rejected)
Would run Lighthouse on every live website during `Run Now`, stretching a 20-lead campaign to 5–8 minutes and frequently hitting anonymous Google HTTP 429 limits.

---

## 5. Detailed Design

### 5.1 Database & Settings Schema (`src/db/database.js`, `src/db/settings-repo.js`, `src/db/campaigns-repo.js`, `src/db/leads-repo.js`)

1. **`DEFAULT_SETTINGS`:** Add `pagespeed_api_key: ''`.
2. **`campaigns` table:** Add `intent_query TEXT NOT NULL DEFAULT ''` (both in `CREATE TABLE IF NOT EXISTS campaigns` and idempotent `applyCampaignMigrations(db)`). Persist and hydrate `intent_query` in `campaigns-repo.js` (`createCampaign`, `updateCampaign`, `hydrateCampaign`).
3. **`leads` table (`applyV22Migrations(db)`):**
   - `lead_intent TEXT`
   - `source_url TEXT`
   - `source_snippet TEXT`
   - `pagespeed_mobile INTEGER`
   - `pagespeed_seo INTEGER`
   - `pagespeed_audited_at TEXT`
   - Index: `CREATE INDEX IF NOT EXISTS idx_leads_intent ON leads(lead_intent);`
4. **`leads-repo.js`:**
   - Add `serper_web: 2` to `PROVIDER_PRIORITY`.
   - Accept & store `lead_intent`, `source_url`, `source_snippet` in `prepareNormalizedFields` / `upsertOrEnrichLead` (preserve existing non-null `lead_intent` / `source_url` / `source_snippet`, and enrich them when newly supplied).
   - Add `savePageSpeedResult(id, { pagespeed_mobile, pagespeed_seo, score, tier, audit_findings }, nowIso)` updating `pagespeed_mobile`, `pagespeed_seo`, `pagespeed_audited_at`, `score`, `tier`, `audit_findings_json`, `updated_at`, and logging a `pagespeed_audit` activity.
   - Add `filters.intent === 'actively_looking'` (`where.push("lead_intent = 'actively_looking'")`) in `listLeads()`, wired through `GET /api/leads` and `GET /api/leads/export.csv` (adding `lead_intent`, `source_url`, `pagespeed_mobile`, `pagespeed_seo` columns to CSV export).

### 5.2 AI Agent 1 — PH Web Intent Provider (`src/providers/serper-web.js`, `src/providers/index.js`, `src/services/campaign-runner.js`)

1. **Provider Registration (`src/providers/index.js`):**
   - `resolveProvider('serper_web', settings)` returns `'serper_web'` (note: `'auto'` continues resolving `serper` > `google_places` > `openstreetmap` for Maps campaigns so existing `auto` behavior is unchanged).
   - `getProviderAdapter('serper_web')` returns `discoverSerperWeb`.
2. **Search Execution (`src/providers/serper-web.js`):**
   - Calls `POST https://google.serper.dev/search` with header `X-API-KEY: apiKey`, body `{ q, gl: 'ph', hl: 'en', num: 10, page }`, 15s AbortController timeout.
   - Query builder:
     - If `intentQuery` is non-empty: `${intentQuery} "${location}" Philippines` (avoiding duplicating `Philippines` if already present in `intentQuery` or `location`).
     - Otherwise default by niche:
       - `local_service`: `("looking for web developer" OR "need custom CRM" OR "WordPress developer") "${location}" Philippines`
       - `ecommerce`: `("looking for ecommerce developer" OR "need online store developer" OR "Shopify developer") "${location}" Philippines`
       - Other niches: `"${preset.searchTerm}" ("looking for web developer" OR "need website" OR "website redesign") "${location}" Philippines`
   - **Host Classification (Anti-Goal Guard):** Maintain a `THIRD_PARTY_LISTING_HOSTS` set (`facebook.com`, `instagram.com`, `tiktok.com`, `linkedin.com`, `reddit.com`, `x.com`, `twitter.com`, `youtube.com`, `indeed.com`, `jobstreet.com`, `jobstreet.com.ph`, `onlinejobs.ph`, `upwork.com`, `freelancer.com`, `kalibrr.com`, `bossjob.ph`, `glassdoor.com`, `mynimo.com`, `ph.indeed.com`, `wordpress.org`, `github.com`).
     - If `result.link` is on a third-party/listing host: set `website_url: null` (or `facebook_url: link` if Facebook) so the site auditor does NOT audit Reddit/LinkedIn/JobStreet as the prospect's business website, while storing `source_url: result.link` and `source_snippet: result.snippet`.
     - If `result.link` is on a company's own domain: set `website_url: new URL(result.link).origin`, `source_url: result.link`, and `source_snippet: result.snippet`.
   - Set `lead_intent: 'actively_looking'`, `source_provider: 'serper_web'`, `external_id: link`, `city: location`, `name: cleanTitle(result.title)` (stripping trailing ` | ...` / ` - ...` site-name suffixes cleanly when reasonable, preserving non-empty name).
   - Pagination: `hasMoreInLocation = organic.length >= 8 && page < 3`, `apiCallsUsed: 1`.
3. **Campaign Runner Integration (`src/services/campaign-runner.js`):**
   - Map `quotaProvider = provider === 'serper_web' ? 'serper' : provider` for quota availability checks, `incrementUsage`, and `apiKey = settings.serper_api_key`.
   - Pre-run guard: if `provider === 'serper_web' && campaign.rated_only`, fail fast (without consuming quota or advancing cursor) with `'Rated stores only applies to Google Maps campaigns (Serper Maps or Google Places), not Web Intent search.'`.
   - In `passesCampaignFilters(candidate, campaign, provider)`: when `provider === 'serper_web'` (and `!campaign.rated_only`), return `true` (intent leads have no Maps ratings).
   - Pass `intentQuery: campaign.intent_query || ''` into `adapter(...)`.

### 5.3 AI Agent 2 — Google PageSpeed Insights & Verified Audit (`src/audit/pagespeed.js`, `src/audit/html-inspector.js`, `src/audit/site-auditor.js`, `src/audit/ai-analyzer.js`)

1. **HTML Inspector (`src/audit/html-inspector.js`):**
   - Add `hasPricing`: boolean matching visible text against `/\b(pricing|price list|prices|rates|packages?|starting at|per session|menu)\b|₱\s*\d|\bphp\s*\d/i`.
2. **Site Auditor (`src/audit/site-auditor.js`):**
   - Return `contactLinkBroken: false`, `contactHttpStatus: null` by default.
   - On live HTML pages where `inspection.contactPageUrl && inspection.contactPageUrl !== finalUrl`:
     - If `!contactEmail`, continue performing the existing capped `GET` to extract contacts AND check `contactRes.response.status`: if `status === 404 || status === 410`, set `contactLinkBroken = true`, `contactHttpStatus = status`.
     - If `contactEmail` is already present, perform a lightweight 4s `HEAD` request to `inspection.contactPageUrl` (no body read, redirect manual up to 2 hops): if `status === 404 || status === 410`, set `contactLinkBroken = true`, `contactHttpStatus = status`; ignore `401`/`403`/`405`/`429`/network errors so WAFs and `HEAD`-disallowing servers never create false positives.
3. **Google PageSpeed Insights Client (`src/audit/pagespeed.js`):**
   - Export `runPageSpeedAudit({ url, apiKey = '', fetchImpl = globalThis.fetch, timeoutMs = 25000, nowIso = new Date().toISOString() })`:
     - Validates `url` starts with `http://` or `https://`.
     - Builds `https://www.googleapis.com/pagespeedonline/v5/runPagespeed?url=${encodeURIComponent(url)}&strategy=mobile&category=performance&category=seo` (+ `&key=${encodeURIComponent(apiKey)}` when `apiKey` is non-empty).
     - Handles non-OK HTTP responses gracefully (`HTTP 429` → helpful message suggesting adding a free PageSpeed API key in Settings; `HTTP 4xx/5xx` → returns `{ ok: false, status, error }`).
     - Extracts `lighthouseResult.categories.performance.score` (`mobileScore = clamp(0..100, Math.round(score * 100))`) and `lighthouseResult.categories.seo.score` (`seoScore = clamp(0..100, Math.round(score * 100))`).
     - Returns `{ ok: true, mobileScore, seoScore, auditedAt: nowIso }`.
4. **API Route (`POST /api/leads/:id/pagespeed` in `src/server/api-routes.js`):**
   - Accept optional `pagespeedImpl` in `createAppServer` / `registerApiRoutes` options (defaulting to `runPageSpeedAudit`).
   - Allow PageSpeed ONLY on owned web pages where `lead.website_url` is set and `lead.website_status === 'live'` (not `pdf_only_site`) or `lead.website_status === 'audit_blocked'` (Google Lighthouse can often measure WAF-protected sites our direct fetch cannot). Reject `missing`, `social_only`, `unreachable`, or `pdf_only_site` with `400` and a clear explanation.
   - Call `pagespeedImpl({ url: lead.final_url || lead.website_url, apiKey: settings.pagespeed_api_key, fetchImpl })`.
   - If `!ps.ok`, return `502` (or `429` if `ps.status === 429`) with `{ error: ps.error }`.
   - Merge PageSpeed findings via `mergePageSpeedFindings({ lead, mobileScore: ps.mobileScore, seoScore: ps.seoScore })`, persist via `leadsRepo.savePageSpeedResult(...)`, and return `200` `{ pagespeed: ps, lead: updated }`.
5. **AI Website Analyzer & Outreach Pitch Alignment (`src/audit/ai-analyzer.js`, `src/outreach/pitch-generator.js`):**
   - Add `recommended_service` string to both `buildLocalAnalysis()` and the Gemini/OpenAI JSON prompt/response (defaulting to local fallback if AI omits it):
     - `actively_looking`: e.g. `'Custom web / CRM development proposal tailored to their active request'`
     - `missing` / `social_only`: e.g. `1-page mobile ${preset.label.toLowerCase()} site + ${preset.ctaLabel.toLowerCase()} integration`
     - `live` with poor mobile/outdated/missing CTA: e.g. `Complete website redesign + ${preset.ctaLabel.toLowerCase()} & mobile speed optimization`
   - **Actively Looking Copy Guard (Builder Call):** Both `buildLocalAnalysis()` in `ai-analyzer.js` and `describeVerifiedHook()` in `pitch-generator.js` MUST check `lead.lead_intent === 'actively_looking'` **ahead** of `status === 'missing'` when `website_status === 'missing'`, referencing their public web request / `source_snippet` instead of falsely claiming *"you don't have a website linked on Google Maps."*
   - Include `pagespeed_mobile` and `pagespeed_seo` in the AI prompt context when present.

### 5.4 AI Agent 3 — Upgraded 0–100 Opportunity Scorer (`src/audit/scorer.js`)

1. **New Verified Signals in `scoreLead({ lead, auditResult })`:**
   - **Actively Looking (`lead.lead_intent === 'actively_looking'`):**
     - Adds `+30` (`code: 'actively_looking'`, `label: 'Actively looking for a web/CRM developer'`, `safe_for_outreach: true`).
     - **Third-Party Host Guard (Builder Call):** When `lead.lead_intent === 'actively_looking'` AND `status === 'missing'` (because `serper_web` intentionally left `website_url: null` on Reddit/LinkedIn/JobStreet/Facebook listings), suppress `missing_website (+65)` so we never falsely claim they lack a company website! Instead set `baseScore = 35` (`code: 'intent_source_review'`, `label: 'Public web request found — verify scope via source link before pitching'`, `points: 35`, `safe_for_outreach: false`) so reachable intent leads score `65+ (Hot)` and leads needing a quick source-link contact lookup score `55 (Warm)`. When an `actively_looking` lead DOES have an owned website, normal live-site gap scoring + `+30 actively_looking` both apply.
   - **Live-Site Verified Findings (folded into live `livePts`, capped at `80` so base + vitality stays calibrated):**
     - `auditResult.contactLinkBroken === true`: `+15` (`code: 'broken_contact_link'`, `label: 'Broken contact page link (HTTP ${status})'`, `safe_for_outreach: true`)
     - `auditResult.inspection && auditResult.inspection.hasPricing === false`: `+8` (`code: 'missing_pricing'`, `label: 'No visible service pricing or rates listed on homepage'`, `safe_for_outreach: true`)
   - **Verified PageSpeed Findings (Builder Call — consistent across PageSpeed runs and `Re-Audit`):**
     - Applies whenever `((status === 'live' && !auditResult.isPdfOrFileOnly) || status === 'audit_blocked')` AND (`lead.pagespeed_mobile != null` or `lead.pagespeed_seo != null`):
       - `pagespeed_mobile < 50`: `+15` (`code: 'poor_mobile_pagespeed'`, `label: 'Poor mobile speed (${pagespeed_mobile}/100 on Google PageSpeed)'`, `safe_for_outreach: true`)
       - `50 <= pagespeed_mobile < 70`: `+8` (`code: 'moderate_mobile_pagespeed'`, `label: 'Below-average mobile speed (${pagespeed_mobile}/100 on Google PageSpeed)'`, `safe_for_outreach: true`)
       - `pagespeed_seo < 70`: `+8` (`code: 'poor_seo_pagespeed'`, `label: 'SEO needs improvement (${pagespeed_seo}/100 on Google PageSpeed)'`, `safe_for_outreach: true`)
     - When `pagespeed_mobile` and `pagespeed_seo` are `null`, `audit_blocked` keeps its exact `score = 20 / Skip` calibration.
   - **Recently Opened PH Business (`vitality` tier extension):**
     - Existing `50+` (`+20`), `20..49` (`+15`), `5..19` (`+10`) stay identical.
     - Add **`1..4` reviews with `rating >= 4.2`** (`rating !== null && reviews !== null && reviews >= 1 && reviews <= 4 && rating >= 4.2`): `+10` (`code: 'recently_opened'`, `label: 'Recently opened / emerging business (${rating.toFixed(1)}★ from ${reviews} reviews)'`, `safe_for_outreach: true`).
   - Note: Keep `score` normalized `0..100` (`Math.max(0, Math.min(100, ...))`) and tiers (`Hot >= 65`, `Warm >= 35`, `Skip < 35`).
2. **Idempotent PageSpeed Merge Helper (`mergePageSpeedFindings({ lead, mobileScore, seoScore })` in `src/audit/scorer.js`):**
   - Uses the exact same PageSpeed finding calculation as `scoreLead()`, stripping any existing `poor_mobile_pagespeed`, `moderate_mobile_pagespeed`, `poor_seo_pagespeed` entries, adjusting `lead.score` by `addedPts - removedPts` (clamped `0..100`), and recomputing `tier` (`Hot >= 65`, `Warm >= 35`, `Skip < 35`) so repeated PageSpeed runs and subsequent `Re-Audit` calls stay 100% consistent.

### 5.5 Minimal Bento UI Updates (`public/index.html`, `public/styles.css`, `public/app.js`)

1. **Lead Drawer (`1. Audit & AI` tab):**
   - **Intent Source Card** (shown when `lead.lead_intent === 'actively_looking'`): emerald pill `⚡ Actively Looking (+30)`, clickable verified `Source Link` (`lead.source_url`), and `lead.source_snippet` quote.
   - **Google PageSpeed Card** (shown for leads with owned `website_url` where `website_status === 'live'` (not `pdf_only_site`) or `website_status === 'audit_blocked'`):
     - Displays side-by-side **Mobile Performance** (`/100`) and **SEO Performance** (`/100`) circular score gauges (`>=90` emerald, `50–89` amber, `<50` rose) + `Last checked` date, or an empty prompt if not run yet.
     - Button `#btnRunPageSpeed` (`Run PageSpeed Audit` / `Re-Run PageSpeed`), restoring `origHtml` on failure.
   - **Recommended Service Callout:** Inside the AI Critique card, prominently displays `Recommended Service: ${ai.recommended_service}`.
2. **All Leads:**
   - Add quick preset chip **`⚡ Actively Looking`** (`data-preset="actively_looking"`).
   - Add `#filterIntent` select (`All Intents`, `Actively Looking`) inside `#advancedFilters`, synced cleanly with `syncFilterChips()` and `resetLeadFilters()`.
   - Render `⚡ Actively Looking` emerald badge in the Business column for intent leads, and compact `Mob XX` PageSpeed pill in Website Audit when `pagespeed_mobile != null`.
3. **Campaigns:**
   - Add `<option value="serper_web">Serper Web Intent — Actively Looking (PH)</option>` to provider `<select>`.
   - Add optional input `name="intent_query"` (`Intent Search Query (for Web Intent campaigns)`) with PH placeholder `"looking for custom CRM developer" OR "WordPress developer"`, hydrated in `startEditCampaign()` and displayed as a badge on saved campaign cards when set.
4. **Settings (`Discovery & AI Keys` tab):**
   - Add `Google PageSpeed Insights API Key (optional)` (`name="pagespeed_api_key"`, `#badgePageSpeed`, `clear_pagespeed_api_key`).

---

## 6. What Is Left to the Builder

- Exact CSS color classes for PageSpeed score rings (`ps-good`, `ps-mid`, `ps-poor`).
- Exact helper function decomposition inside `src/providers/serper-web.js` for title cleanup and PH query deduplication.
- Unit & integration test file layout (`tests/v22-agents-pagespeed-intent.test.js` + existing test updates).
