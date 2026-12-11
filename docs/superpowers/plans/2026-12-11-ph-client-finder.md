# PH Client Finder Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build a single-user local Node.js 24 + SQLite web app and CLI runner that discovers Philippine SMB leads, audits and scores their web presence, drafts tailored English/Taglish outreach, generates screenshot-ready 1-page website mockups, and tracks CRM follow-ups.

**Architecture:** Zero-dependency Node.js 24 ESM application using built-in `node:sqlite` (`DatabaseSync`), `node:http`, native `fetch`, and `node:test`. Core domain logic (utilities, repositories, 5-state site auditor, calibrated scorer, pluggable discovery providers, AI/template outreach & mockup generators, and campaign runner) is shared cleanly between a local `127.0.0.1:3456` REST/static dashboard server and a headless CLI runner (`src/cli.js`) suitable for weekday scheduled automation.

**Tech Stack:** Node.js `v24.18.0` (ESM, `node:sqlite`, `node:http`, `node:test`, native `fetch`), Vanilla HTML/CSS/JS frontend, Browser `XMLSerializer` + SVG `foreignObject` → `<canvas>` 2x PNG exporter, zero external npm dependencies.

**Spec:** `docs/superpowers/specs/2026-12-11-ph-client-finder-design.md`

---

## Global Constraints

- **Target Project Directory:** `C:\Users\Kevin\.gemini\antigravity\scratch\ph-client-finder`.
- **OS & Runtime:** Windows; Node.js `v24.18.0` (`>=24.0.0`), `node:sqlite` (`DatabaseSync`), `npm.cmd` (never `npm.ps1` in PowerShell scripts/docs), zero Python dependency, zero native C++ (`node-gyp`) addons.
- **Local Binding & Privacy:** HTTP server binds to `127.0.0.1` by default on port `3456` (overridable via `PORT`); SQLite database and `.env` live in gitignored local storage.
- **Default Sender Profile (seeded in Settings, editable in UI):** Display name `Mark Kevin`, email `markkevincacho@gmail.com`, phone/WhatsApp `09454675801` (normalized `+639454675801` / `wa.me/639454675801`), Facebook `facebook.com/Mkevindesu`, optional `brand_name` and `portfolio_url`.
- **Day-1 Zero-Card Operability:** Must run end-to-end with zero API keys configured (OpenStreetMap discovery + local PH outreach templates + deterministic niche mockup layouts), and produce actionable **Hot** leads on Day 1.
- **Website Audit 5 States:** `missing`, `social_only`, `audit_blocked`, `unreachable`, `live`; HTTP timeout `8000ms`, max `5` redirects, body cap `1MB`; `audit_blocked` scores `0` technical points and outreach guardrails strictly forbid claiming `audit_blocked` sites are broken/down.
- **Scoring & Bands:** Clamped `0–100`; `Hot >= 65`, `Warm = 35–64`, `Skip < 35`; `missing = +65`, `social_only = +60`, `unreachable = +60`, `audit_blocked = +0`, `live` cumulative cap `80` (`+25` non-HTTPS/SSL fallback, `+25` missing viewport, `+20` free subdomain or copyright `<= currentYear - 3`, `+15` missing niche CTA, `+10` slow `> 3.5s`); vitality (`+20` rating `>= 4.0` & reviews `>= 50`; `+15` rating `>= 4.0` & reviews `>= 20`; `+10` rating `>= 3.8` & reviews `>= 5`; unrated with contact channel `+5`; zero contact channels `-10`; permanently closed or `rating < 3.2` with `reviews >= 10` → forced `Skip` score `0`).
- **Quota & Mockup Guardrails:** Default monthly hard caps `800` (Google Places) and `2000` (Serper); `max_api_calls_per_run` default `3`; `max_results_per_run` default `20`; preview mockups are strictly on-demand per lead (never bulk auto-generated) and contain zero external cross-origin image/font assets.
- **No Unsolicited Auto-Send:** App prepares drafts and one-click links (`wa.me`, `mailto:`, Facebook URL + clipboard copy); never auto-sends messages.

---

## Review Focus

1. **Combined/messy PH phone strings** (e.g., `"(02) 8123-4567 / 0917-123-4567"`, `"+63 (917) 123 4567 loc 101"`) — must extract the valid PH mobile number for WhatsApp rather than misclassifying the whole field as a landline or emitting a broken `wa.me` link. *(Pinned in Task 1)*
2. **Shortlinks redirecting to Facebook/Instagram/Linktree** (e.g., `https://bit.ly/glamsalon` → `301` → `https://www.facebook.com/glamsalon`) — must classify on the final redirected URL as `social_only` (`+60` Hot) and capture `facebook_url`, rather than hitting Facebook's login wall as `audit_blocked`/`live`. *(Pinned in Task 3)*
3. **Non-HTML or oversized website targets** (e.g., PH cafés/restaurants linking directly to a `.pdf` menu or >1MB file stream) — must stop reading at `1MB` without crashing and classify PDF/file-only links as a non-website gap rather than failing or mis-scoring as a modern live site. *(Pinned in Task 3)*
4. **Special XML/HTML characters & PH UTF-8 glyphs in mockup export** (e.g., `"J&J Salon & Spa"`, `"Dr. Cruz's <Makati>"`, `"Café Niño"`, `"₱499"`) — must strictly HTML/XML-escape user/business data while preserving UTF-8 characters so neither standalone HTML nor SVG `foreignObject` PNG serialization breaks or allows XSS. *(Pinned in Task 5 & Task 7)*
5. **Cross-provider enrichment preserving CRM progress & mid-run monthly quota stops** — upgrading an OpenStreetMap lead with Serper/Google Places data must never overwrite `Contacted`+ stage, notes, follow-up dates, or existing drafts; hitting a provider's monthly cap mid-run must stop external calls immediately with `quota_reached` while saving leads already collected. *(Pinned in Task 2 & Task 4)*

---

## File Structure

- `package.json`, `.gitignore`, `README.md` — ESM package config (`node --test`, `node src/server.js`, `node src/cli.js`), git ignores (`data/`, `.env`, `*.db*`), Windows setup & API key guide.
- `src/config/niches.js` — 10 PH niche presets (search terms, Overpass OSM tag filters, CTA regex cues, mockup default services & palettes).
- `src/utils/ph-phone.js` — PH phone extractor/normalizer (`09XX`/`+639XX`/landlines, `isMobile`, `waMeUrl`).
- `src/utils/url-normalize.js` — URL sanitizer, root domain extractor, social-only domain & free-subdomain classifiers.
- `src/utils/csv.js` — RFC-4180 CSV parser (quoted fields, CRLF/LF) and spreadsheet-safe CSV serializer.
- `src/db/database.js` — `node:sqlite` (`DatabaseSync`) bootstrap, WAL pragma, idempotent schema creation, default sender/quota seed.
- `src/db/settings-repo.js` — Sender profile, API keys, model ID, monthly provider caps, and `YYYY-MM` usage counters.
- `src/db/campaigns-repo.js` — Campaign CRUD, multi-location cursor & `exhausted` state, Overpass/Nominatim cache table helpers, run history logs.
- `src/db/leads-repo.js` — Lead CRUD, 4-key dedupe lookup, cross-provider enrichment merge, stage transitions (`Contacted` → Day-3/Day-7 follow-ups), notes/activity log, Today's Action Queue query.
- `src/audit/html-inspector.js` — Script/style stripper and DOM-free metadata/contact/CTA/copyright extractor.
- `src/audit/site-auditor.js` — Polite HTTP fetcher (`8s`, `5` redirects, `1MB` cap), WAF detector, TLS→HTTP fallback, redirect-aware social classifier, optional `/contact` fetch.
- `src/audit/scorer.js` — Calibrated 0–100 scorer producing `score`, `tier` (`Hot`/`Warm`/`Skip`), and `audit_findings` with `safe_for_outreach`.
- `src/providers/openstreetmap.js` — Nominatim geocoding + Overpass QL adapter with 7-day SQLite POI cache.
- `src/providers/serper.js` — Serper.dev `/maps` adapter using cached Nominatim `ll` for pagination.
- `src/providers/google-places.js` — Google Places API (New) Text Search adapter with strict `X-Goog-FieldMask` and 3-page max per location.
- `src/providers/index.js` — Provider resolver (`auto` priority: `serper` → `google_places` → `openstreetmap`) and monthly quota checker.
- `src/services/campaign-runner.js` — End-to-end runner: discover → quota track → dedupe/enrich → audit → score → cursor/exhaustion update → run summary.
- `src/outreach/ai-client.js` — Gemini API (`gemini-2.5-flash` default) + OpenAI-compatible HTTP client with timeout & clean fallback errors.
- `src/outreach/pitch-generator.js` — English & Taglish DM / WhatsApp / Email pitch generator (AI + deterministic PH template fallback, enforcing `safe_for_outreach`).
- `src/outreach/mockup-generator.js` — On-demand self-contained 1-page HTML mockup builder (AI copy slots + polished niche fallback, inline SVGs, zero external assets, toggleable Mark Kevin banner).
- `src/server/router.js` — Lightweight URL-pattern router, JSON body parser (`2MB` limit), static file server with traversal guard.
- `src/server/api-routes.js` — REST endpoints for queue, leads, audit, outreach, mockup, campaigns, run, manual/CSV import, CSV export, settings & quotas.
- `src/server/server.js` — `127.0.0.1:3456` server factory (`createServer({ dbPath, port, ... })`) and CLI entrypoint.
- `src/cli.js` — Headless CLI (`run --campaign <id>`, `run-all-scheduled`, `status`) with injectable `stdout`/`stderr` for testing.
- `public/index.html`, `public/styles.css`, `public/app.js`, `public/mockup-exporter.js` — Local dashboard SPA and Desktop/Mobile 2x PNG + standalone HTML mockup exporter.
- `tests/*.test.js` — `node:test` suites covering every module and Review Focus case.

---

### Task 1: Project Scaffolding, PH Niche Presets, Phone, URL & CSV Utilities

**Files:**
- Create: `package.json`
- Create: `.gitignore`
- Create: `src/config/niches.js`
- Create: `src/utils/ph-phone.js`
- Create: `src/utils/url-normalize.js`
- Create: `src/utils/csv.js`
- Test: `tests/ph-phone-and-url.test.js`

**Interfaces:**
- Consumes: Node.js 24 built-ins only.
- Produces:
  - `src/config/niches.js`: `NICHES` (array of 10 presets: `salon`, `barbershop`, `dental`, `vet`, `coffee_shop`, `restaurant`, `pet_shop`, `spa`, `ecommerce`, `local_service`), `getNichePreset(nicheKeyOrText) -> { id, label, searchTerm, osmQueries, ctaKeywords, bookingLinks, palette, defaultServices, ctaLabel }`.
  - `src/utils/ph-phone.js`: `normalizePhPhone(raw) -> { raw, normalized, display, e164, isMobile, waMeUrl } | null`, `buildWaMeUrl(e164, message?) -> string | null`.
  - `src/utils/url-normalize.js`: `normalizeWebsiteUrl(raw) -> string | null`, `extractRootDomain(url) -> string | null`, `classifySocialUrl(url) -> { isSocial: boolean, platform: 'facebook' | 'instagram' | 'tiktok' | 'linktree' | 'other_social' | null }`, `isFreeSubdomain(url) -> boolean`, `isNonWebsiteFileUrl(url) -> boolean`.
  - `src/utils/csv.js`: `parseCsv(text) -> Array<Record<string, string>>`, `toCsv(rows, columns) -> string`.

- [ ] **Step 1: Initialize repository scaffolding (`package.json`, `.gitignore`, `git init`)**

Create `package.json` (`"type": "module"`, `"engines": { "node": ">=24.0.0" }`, scripts: `"start": "node src/server/server.js"`, `"cli": "node src/cli.js"`, `"test": "node --test tests/*.test.js"`) and `.gitignore` (`data/`, `.env`, `*.db`, `*.db-wal`, `*.db-shm`, `node_modules/`). Run `git init` inside `C:\Users\Kevin\.gemini\antigravity\scratch\ph-client-finder`.

- [ ] **Step 2: Write the failing unit tests in `tests/ph-phone-and-url.test.js`**

```js
import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizePhPhone, buildWaMeUrl } from '../src/utils/ph-phone.js';
import {
  normalizeWebsiteUrl,
  extractRootDomain,
  classifySocialUrl,
  isFreeSubdomain,
  isNonWebsiteFileUrl,
} from '../src/utils/url-normalize.js';
import { parseCsv, toCsv } from '../src/utils/csv.js';
import { NICHES, getNichePreset } from '../src/config/niches.js';

test('normalizePhPhone handles PH mobile variants and builds wa.me link', () => {
  const res = normalizePhPhone('09454675801');
  assert.equal(res.e164, '+639454675801');
  assert.equal(res.display, '0945 467 5801');
  assert.equal(res.isMobile, true);
  assert.equal(res.waMeUrl, 'https://wa.me/639454675801');
  assert.equal(buildWaMeUrl(res.e164, 'Hi po!'), 'https://wa.me/639454675801?text=Hi%20po!');
});

test('normalizePhPhone extracts PH mobile from combined landline+mobile strings (Review Focus #1)', () => {
  const combined = normalizePhPhone('(02) 8123-4567 / 0917-123-4567 loc 101');
  assert.equal(combined.isMobile, true);
  assert.equal(combined.e164, '+639171234567');
  const intl = normalizePhPhone('+63 (917) 123 4567 ext 2');
  assert.equal(intl.isMobile, true);
  assert.equal(intl.e164, '+639171234567');
});

test('normalizePhPhone classifies PH landlines with isMobile=false and null waMeUrl', () => {
  const landline = normalizePhPhone('(02) 8812-3456');
  assert.equal(landline.isMobile, false);
  assert.equal(landline.waMeUrl, null);
  assert.equal(landline.normalized, '0288123456');
});

test('url-normalize classifies social-only, free subdomains, and file links', () => {
  assert.equal(normalizeWebsiteUrl('glamsalon.ph'), 'https://glamsalon.ph');
  assert.equal(extractRootDomain('https://www.sub.glamsalon.ph/book'), 'glamsalon.ph');
  assert.deepEqual(classifySocialUrl('https://m.facebook.com/Mkevindesu'), { isSocial: true, platform: 'facebook' });
  assert.deepEqual(classifySocialUrl('https://linktr.ee/cafeph'), { isSocial: true, platform: 'linktree' });
  assert.equal(isFreeSubdomain('https://glowsalon.wixsite.com/home'), true);
  assert.equal(isFreeSubdomain('https://glowsalon.ph'), false);
  assert.equal(isNonWebsiteFileUrl('https://drive.google.com/file/d/123/view'), true);
  assert.equal(isNonWebsiteFileUrl('https://example.ph/menu.pdf'), true);
});

test('csv parses quoted commas/newlines and neutralizes formula injection on export', () => {
  const rows = parseCsv('name,city,phone\n"J&J Salon, Makati","Makati","09171234567"\n');
  assert.equal(rows.length, 1);
  assert.equal(rows[0].name, 'J&J Salon, Makati');
  const out = toCsv([{ name: '=SUM(A1)', city: 'Cebu' }], ['name', 'city']);
  assert.match(out, /'=SUM\(A1\)/);
});

test('niches exports 10 PH presets and resolves fuzzy names to presets', () => {
  assert.equal(NICHES.length, 10);
  assert.equal(getNichePreset('dental clinic').id, 'dental');
  assert.equal(getNichePreset('coffee shop').id, 'coffee_shop');
  assert.equal(getNichePreset('unknown custom').id, 'local_service');
});
```

- [ ] **Step 3: Run test to verify it fails**

Run: `node --test tests/ph-phone-and-url.test.js`
Expected: FAIL (`ERR_MODULE_NOT_FOUND` for `ph-phone.js`).

- [ ] **Step 4: Implement `src/config/niches.js`, `src/utils/ph-phone.js`, `src/utils/url-normalize.js`, and `src/utils/csv.js`**

- `src/config/niches.js`: Define the 10 PH presets (`salon`, `barbershop`, `dental`, `vet`, `coffee_shop`, `restaurant`, `pet_shop`, `spa`, `ecommerce`, `local_service`) with Overpass OSM tag pairs (e.g., `shop=hairdresser`, `amenity=dentist`, `amenity=veterinary`, `amenity=cafe`, `amenity=restaurant`, `shop=pet`), niche CTA keywords (`book`, `appointment`, `schedule`, `menu`, `order`, `cart`, `checkout`), curated hex color palettes, and realistic PH default services for mockups.
- `src/utils/ph-phone.js`: Strip extension tokens (`loc`, `ext`, `x\d+`), scan candidate segments separated by `/`, `,`, `;`, `|` and regex-match PH mobile (`(?:\+?63|0)?9\d{9}` with optional spaces/dashes/parens) before falling back to PH landlines (`(?:\+?63|0)?(?:2\d{7,8}|[3-8]\d\d{7})`). Normalize mobile to `e164: '+639XXXXXXXXX'`, `display: '09XX XXX XXXX'`, `waMeUrl: 'https://wa.me/639XXXXXXXXX'`.
- `src/utils/url-normalize.js`: Prepend `https://` when scheme missing; extract root domain (handling common two-part PH TLDs like `.com.ph`, `.org.ph`, `.net.ph`, `.co.uk`); detect `facebook.com`, `fb.me`, `m.facebook.com`, `instagram.com`, `linktr.ee`, `tiktok.com`; detect free subdomains (`wixsite.com`, `wordpress.com`, `blogspot.com`, `weebly.com`, `sites.google.com`, `carrd.co`, `canva.site`); detect direct `.pdf` / `drive.google.com` / `docs.google.com` file links.
- `src/utils/csv.js`: Standard state-machine CSV parser handling quotes, escaped `""`, commas inside quotes, and `\r\n`/`\n`; serializer prefixing values starting with `=`, `+`, `-`, `@` with `'` before RFC-4180 quoting.

- [ ] **Step 5: Run tests to verify they pass**

Run: `node --test tests/ph-phone-and-url.test.js`
Expected: PASS (all 6 tests green).

- [ ] **Step 6: Commit**

```powershell
git add package.json .gitignore src/config/niches.js src/utils/ph-phone.js src/utils/url-normalize.js src/utils/csv.js tests/ph-phone-and-url.test.js
git commit -m "feat: scaffold project and add PH phone, URL, CSV, and niche utilities"
```

---

### Task 2: SQLite Database Layer, Repositories, Deduplication & Follow-up CRM

**Files:**
- Create: `src/db/database.js`
- Create: `src/db/settings-repo.js`
- Create: `src/db/campaigns-repo.js`
- Create: `src/db/leads-repo.js`
- Test: `tests/database-and-leads.test.js`

**Interfaces:**
- Consumes: `node:sqlite` (`DatabaseSync`), `normalizePhPhone` (`src/utils/ph-phone.js`), `extractRootDomain` & `classifySocialUrl` (`src/utils/url-normalize.js`).
- Produces:
  - `src/db/database.js`: `openDatabase(dbPath) -> DatabaseSync` (supports `':memory:'` for tests, enables `WAL` and `foreign_keys = ON`, creates tables: `settings`, `api_usage`, `geocode_cache`, `overpass_cache`, `campaigns`, `campaign_runs`, `leads`, `lead_activities`, seeds default sender & quota settings).
  - `src/db/settings-repo.js`: `createSettingsRepo(db)` returning `{ getSettings(), updateSettings(patch), getMonthlyUsage(provider, yearMonth?), incrementUsage(provider, count?, yearMonth?), isQuotaAvailable(provider, needed?, yearMonth?) }` (`getSettings()` returns numeric `quota_google_places` and `quota_serper`).
  - `src/db/campaigns-repo.js`: `createCampaignsRepo(db)` returning `{ listCampaigns(), getCampaign(id), createCampaign(input), updateCampaign(id, patch), deleteCampaign(id), resetCursor(id), advanceCursor(id, { locationIndex, pageOffset, status }), recordRun(run), listRuns(campaignId?, limit?), getGeocodeCache(query), setGeocodeCache(query, lat, lng), getOverpassCache(key, maxAgeDays?), setOverpassCache(key, payload) }`.
  - `src/db/leads-repo.js`: `createLeadsRepo(db)` returning `{ upsertOrEnrichLead(candidate), getLead(id), listLeads(filters?), updateLead(id, patch), transitionStage(id, stage, note?, nowIso?), logFollowup(id, note?, nowIso?), snoozeFollowup(id, days, nowIso?), addActivity(leadId, type, summary), saveAuditResult(id, { website_status, final_url?, http_status?, load_time_ms?, score, tier, audit_findings, needs_manual_check?, extracted_contacts? }), saveOutreachDrafts(id, drafts), saveMockup(id, mockup), getTodayQueue(nowIso?) }`. Leads expose normalized phone columns (`phone_raw`, `phone_normalized`, `phone_display`, `phone_e164`, `phone_is_mobile`, `wa_me_url`) populated via `normalizePhPhone`.

- [ ] **Step 1: Write the failing database & repository tests in `tests/database-and-leads.test.js`**

```js
import test from 'node:test';
import assert from 'node:assert/strict';
import { openDatabase } from '../src/db/database.js';
import { createSettingsRepo } from '../src/db/settings-repo.js';
import { createCampaignsRepo } from '../src/db/campaigns-repo.js';
import { createLeadsRepo } from '../src/db/leads-repo.js';

test('openDatabase seeds default Mark Kevin PH sender profile and quota caps', () => {
  const db = openDatabase(':memory:');
  const settings = createSettingsRepo(db).getSettings();
  assert.equal(settings.sender_name, 'Mark Kevin');
  assert.equal(settings.sender_email, 'markkevincacho@gmail.com');
  assert.equal(settings.sender_phone, '09454675801');
  assert.equal(settings.sender_facebook, 'facebook.com/Mkevindesu');
  assert.equal(settings.quota_google_places, 800);
  assert.equal(settings.quota_serper, 2000);
});

test('upsertOrEnrichLead deduplicates exact matches and enriches OSM leads without clobbering CRM progress (Review Focus #5)', () => {
  const db = openDatabase(':memory:');
  const leads = createLeadsRepo(db);

  const first = leads.upsertOrEnrichLead({
    name: 'Glow Hair Studio',
    niche: 'salon',
    city: 'Makati',
    source_provider: 'openstreetmap',
    external_id: 'osm:101',
    phone_raw: '09171112222',
  });
  assert.equal(first.action, 'added');

  leads.updateLead(first.lead.id, { notes: 'Owner interested next week' });
  leads.transitionStage(first.lead.id, 'Contacted', 'Sent WhatsApp');
  leads.saveOutreachDrafts(first.lead.id, { language: 'english', dm: 'Custom DM', whatsapp: 'WA', email_subject: 'Sub', email_body: 'Body' });

  const enriched = leads.upsertOrEnrichLead({
    name: 'Glow Hair Studio',
    niche: 'salon',
    city: 'Makati',
    source_provider: 'serper',
    external_id: 'serper:abc',
    rating: 4.8,
    review_count: 95,
    website_url: 'https://glowhair.ph',
    google_maps_url: 'https://maps.google.com/?cid=123',
  });
  assert.equal(enriched.action, 'enriched');
  assert.equal(enriched.needsReaudit, true);
  assert.equal(enriched.lead.rating, 4.8);
  assert.equal(enriched.lead.review_count, 95);
  assert.equal(enriched.lead.website_url, 'https://glowhair.ph');
  assert.equal(enriched.lead.stage, 'Contacted');
  assert.equal(enriched.lead.notes, 'Owner interested next week');
  assert.equal(enriched.lead.outreach_drafts.dm, 'Custom DM');

  const duplicate = leads.upsertOrEnrichLead({
    name: 'Glow Hair Studio',
    niche: 'salon',
    city: 'Makati',
    source_provider: 'serper',
    external_id: 'serper:abc',
  });
  assert.equal(duplicate.action, 'skipped');
});

test('CRM stage transition schedules Day-3 then Day-7 follow-ups and surfaces Today Queue', () => {
  const db = openDatabase(':memory:');
  const leads = createLeadsRepo(db);
  const { lead } = leads.upsertOrEnrichLead({
    name: 'Smile Dental Makati',
    niche: 'dental',
    city: 'Makati',
    source_provider: 'serper',
    external_id: 's1',
  });
  leads.saveAuditResult(lead.id, {
    website_status: 'missing',
    score: 80,
    tier: 'Hot',
    audit_findings: [{ code: 'missing_website', message: 'No website', safe_for_outreach: true }],
  });

  const qBefore = leads.getTodayQueue('2026-12-11T09:00:00Z');
  assert.equal(qBefore.hotLeads.length, 1);

  const contacted = leads.transitionStage(lead.id, 'Contacted', 'Sent DM', '2026-12-11T09:00:00Z');
  assert.equal(contacted.followup_count, 0);
  assert.equal(contacted.next_followup_at.slice(0, 10), '2026-12-14');

  const qDue = leads.getTodayQueue('2026-12-14T10:00:00Z');
  assert.equal(qDue.followupsDue.length, 1);

  const afterFirst = leads.logFollowup(lead.id, 'Sent Day-3 bump', '2026-12-14T10:00:00Z');
  assert.equal(afterFirst.followup_count, 1);
  assert.equal(afterFirst.next_followup_at.slice(0, 10), '2026-12-18');
});

test('monthly API quota tracking enforces hard cap per provider', () => {
  const db = openDatabase(':memory:');
  const settings = createSettingsRepo(db);
  settings.updateSettings({ quota_google_places: 2 });
  assert.equal(settings.isQuotaAvailable('google_places', 1, '2026-12'), true);
  settings.incrementUsage('google_places', 2, '2026-12');
  assert.equal(settings.getMonthlyUsage('google_places', '2026-12'), 2);
  assert.equal(settings.isQuotaAvailable('google_places', 1, '2026-12'), false);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test tests/database-and-leads.test.js`
Expected: FAIL (`ERR_MODULE_NOT_FOUND` for `database.js`).

- [ ] **Step 3: Implement `src/db/database.js`, `src/db/settings-repo.js`, `src/db/campaigns-repo.js`, and `src/db/leads-repo.js`**

- `src/db/database.js`: Ensure parent directory exists for file paths; open `new DatabaseSync(dbPath)`; run `PRAGMA journal_mode = WAL;` (for file DBs) and `PRAGMA foreign_keys = ON;`; create tables with clean indexes (`leads`: normalized name/city, normalized phone, root domain, `(source_provider, external_id)`, stage, tier, `next_followup_at`). Seed default `settings` rows (`INSERT OR IGNORE`) with `sender_name = 'Mark Kevin'`, `sender_email = 'markkevincacho@gmail.com'`, `sender_phone = '09454675801'`, `sender_facebook = 'facebook.com/Mkevindesu'`, `gemini_model = 'gemini-2.5-flash'`, `quota_google_places = '800'`, `quota_serper = '2000'`.
- `src/db/leads-repo.js`: Assign provider fidelity priority (`google_places: 3`, `serper: 3`, `manual: 1`, `csv: 1`, `openstreetmap: 1`). Check duplicate keys in exact spec order (`(source_provider, external_id)` → non-social root domain → normalized phone → normalized `name + city`). When an incoming candidate has strictly higher provider priority than the matched row (or supplies previously null `rating`/`review_count`/`website_url`/`phone_e164`/`google_maps_url`/`address`), fill only missing/lower-fidelity discovery columns without touching `stage`, `notes`, `contacted_at`, `next_followup_at`, `followup_count`, `outreach_drafts_json`, or `mockup_html`; return `needsReaudit: true` when `website_url` changed/added or rating newly arrived on a non-terminal stage (`stage` not in `['Won', 'Lost', 'Skip']`).
- `transitionStage`: When entering `Contacted`, set `contacted_at` (if unset) and `next_followup_at = +3 days`. `logFollowup`: increments `followup_count`, sets `next_followup_at = +4 days` (Day 7) after follow-up #1, or clears `next_followup_at` after follow-up #2 (or leaves snoozeable), and appends a row to `lead_activities`.

- [ ] **Step 4: Run tests to verify they pass**

Run: `node --test tests/database-and-leads.test.js`
Expected: PASS (all 4 tests green).

- [ ] **Step 5: Commit**

```powershell
git add src/db/database.js src/db/settings-repo.js src/db/campaigns-repo.js src/db/leads-repo.js tests/database-and-leads.test.js
git commit -m "feat: add SQLite storage layer, repositories, enrichment dedupe, and CRM follow-ups"
```

---

### Task 3: Website Auditor, HTML Contact Inspector & Calibrated Lead Scorer

**Files:**
- Create: `src/audit/html-inspector.js`
- Create: `src/audit/site-auditor.js`
- Create: `src/audit/scorer.js`
- Test: `tests/audit-and-scoring.test.js`

**Interfaces:**
- Consumes: `getNichePreset` (`src/config/niches.js`), `normalizePhPhone` (`src/utils/ph-phone.js`), `normalizeWebsiteUrl`, `classifySocialUrl`, `isFreeSubdomain`, `isNonWebsiteFileUrl` (`src/utils/url-normalize.js`).
- Produces:
  - `src/audit/html-inspector.js`: `inspectHtml(html, baseUrl, nichePreset, currentYear?) -> { title, hasViewport, isStaleCopyright, copyrightYear, hasNicheCta, emails, phones, facebookUrl, instagramUrl, tiktokUrl, contactPageUrl }`.
  - `src/audit/site-auditor.js`: `auditWebsite({ websiteUrl, niche, fetchImpl?, timeoutMs?, currentYear? }) -> Promise<{ websiteStatus: 'missing'|'social_only'|'audit_blocked'|'unreachable'|'live', finalUrl, httpStatus, loadTimeMs, isHttps, sslErrorFallback, isFreeSubdomain, isPdfOrFileOnly, inspection, extractedContacts: { email, phoneRaw, facebookUrl, instagramUrl, tiktokUrl }, notes }>`.
  - `src/audit/scorer.js`: `scoreLead({ lead, auditResult, currentYear? }) -> { score, tier: 'Hot'|'Warm'|'Skip', audit_findings: Array<{ code, label, points, safe_for_outreach }>, needs_manual_check: boolean }`.

- [ ] **Step 1: Write the failing audit & scoring tests in `tests/audit-and-scoring.test.js`**

```js
import test from 'node:test';
import assert from 'node:assert/strict';
import { inspectHtml } from '../src/audit/html-inspector.js';
import { auditWebsite } from '../src/audit/site-auditor.js';
import { scoreLead } from '../src/audit/scorer.js';
import { getNichePreset } from '../src/config/niches.js';

test('inspectHtml extracts contacts, viewport, stale copyright, and niche CTA while ignoring scripts', () => {
  const html = `
    <html><head><title>Belo-ish Salon</title></head>
    <body>
      <script>const fake = "fake@script.com";</script>
      <a href="mailto:hello@salonph.com">Email</a>
      <a href="https://facebook.com/salonph">FB</a>
      <a href="/contact">Contact Us</a>
      <p>Call 0917-555-8899 © 2019 Salon PH</p>
    </body></html>`;
  const res = inspectHtml(html, 'https://salonph.com', getNichePreset('salon'), 2026);
  assert.equal(res.hasViewport, false);
  assert.equal(res.isStaleCopyright, true);
  assert.equal(res.hasNicheCta, false);
  assert.deepEqual(res.emails, ['hello@salonph.com']);
  assert.equal(res.facebookUrl, 'https://facebook.com/salonph');
  assert.equal(res.contactPageUrl, 'https://salonph.com/contact');
});

test('auditWebsite classifies Cloudflare 403 as audit_blocked with safe_for_outreach=false', async () => {
  const mockFetch = async () =>
    new Response('<html><title>Just a moment...</title></html>', {
      status: 403,
      headers: { 'content-type': 'text/html', 'cf-mitigated': 'challenge' },
    });
  const audit = await auditWebsite({ websiteUrl: 'https://clinic.ph', niche: 'dental', fetchImpl: mockFetch });
  assert.equal(audit.websiteStatus, 'audit_blocked');

  const scored = scoreLead({
    lead: { rating: 4.8, review_count: 60, phone_raw: '09171234567' },
    auditResult: audit,
  });
  assert.equal(scored.needs_manual_check, true);
  assert.equal(scored.score, 20);
  assert.equal(scored.tier, 'Skip');
  assert.equal(scored.audit_findings.every((f) => f.safe_for_outreach === false || f.code === 'high_vitality'), true);
});

test('auditWebsite falls back to HTTP on TLS error without double-stacking unreachable', async () => {
  let calls = 0;
  const mockFetch = async (url) => {
    calls++;
    if (url.startsWith('https://')) {
      const err = new Error('certificate has expired');
      err.cause = { code: 'CERT_HAS_EXPIRED' };
      throw err;
    }
    return new Response('<html><head><meta name="viewport" content="width=device-width"></head><body>Book appointment</body></html>', {
      status: 200,
      headers: { 'content-type': 'text/html' },
    });
  };
  const audit = await auditWebsite({ websiteUrl: 'https://dental.ph', niche: 'dental', fetchImpl: mockFetch });
  assert.equal(calls, 2);
  assert.equal(audit.websiteStatus, 'live');
  assert.equal(audit.sslErrorFallback, true);
  assert.equal(audit.isHttps, false);
});

test('auditWebsite catches shortlinks redirecting to Facebook as social_only (Review Focus #2)', async () => {
  const mockFetch = async () => {
    const res = new Response('<html>FB</html>', { status: 200, headers: { 'content-type': 'text/html' } });
    Object.defineProperty(res, 'url', { value: 'https://www.facebook.com/glamsalonph' });
    return res;
  };
  const audit = await auditWebsite({ websiteUrl: 'https://bit.ly/glamsalonph', niche: 'salon', fetchImpl: mockFetch });
  assert.equal(audit.websiteStatus, 'social_only');
  assert.equal(audit.extractedContacts.facebookUrl, 'https://www.facebook.com/glamsalonph');
});

test('auditWebsite handles PDF-only menus and caps streaming body at 1MB (Review Focus #3)', async () => {
  const pdfFetch = async () =>
    new Response('%PDF-1.7', { status: 200, headers: { 'content-type': 'application/pdf' } });
  const pdfAudit = await auditWebsite({ websiteUrl: 'https://cafe.ph/menu', niche: 'coffee_shop', fetchImpl: pdfFetch });
  assert.equal(pdfAudit.isPdfOrFileOnly, true);
  assert.equal(pdfAudit.websiteStatus, 'live');

  const scoredPdf = scoreLead({
    lead: { rating: 4.6, review_count: 30, phone_raw: '09171234567' },
    auditResult: pdfAudit,
  });
  assert.equal(scoredPdf.audit_findings.some((f) => f.code === 'pdf_only_site' && f.safe_for_outreach), true);
  assert.ok(scoredPdf.score >= 65);
});

test('scoreLead calibrates FB-only, Day-1 unrated OSM, zero-contact downgrade, and low-rating Skip', () => {
  const fbHot = scoreLead({
    lead: { rating: 4.5, review_count: 25, phone_raw: '09171234567' },
    auditResult: { websiteStatus: 'social_only', extractedContacts: { facebookUrl: 'https://facebook.com/x' } },
  });
  assert.equal(fbHot.score, 75);
  assert.equal(fbHot.tier, 'Hot');

  const osmDay1 = scoreLead({
    lead: { source_provider: 'openstreetmap', phone_raw: '09171234567' },
    auditResult: { websiteStatus: 'social_only', extractedContacts: {} },
  });
  assert.equal(osmDay1.score, 65);
  assert.equal(osmDay1.tier, 'Hot');

  const noContact = scoreLead({
    lead: { source_provider: 'openstreetmap' },
    auditResult: { websiteStatus: 'missing', extractedContacts: {} },
  });
  assert.equal(noContact.score, 55);
  assert.equal(noContact.tier, 'Warm');

  const poorRating = scoreLead({
    lead: { rating: 2.8, review_count: 15, phone_raw: '09171234567' },
    auditResult: { websiteStatus: 'missing', extractedContacts: {} },
  });
  assert.equal(poorRating.score, 0);
  assert.equal(poorRating.tier, 'Skip');
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test tests/audit-and-scoring.test.js`
Expected: FAIL (`ERR_MODULE_NOT_FOUND`).

- [ ] **Step 3: Implement `src/audit/html-inspector.js`, `src/audit/site-auditor.js`, and `src/audit/scorer.js`**

- `src/audit/html-inspector.js`: Remove `<script>`, `<style>`, `<noscript>`, and HTML comments before scanning visible text; check `<meta[^>]+name=["']viewport["']`; match copyright years `(?:\u00a9|&copy;|copyright)\s*(?:20\d{2}\s*[-–]\s*)?(20\d{2})` and mark `isStaleCopyright` if max year `<= currentYear - 3`; extract `mailto:` and visible email addresses (filtering image/sentry/example false positives); extract `facebook.com`/`fb.me`, `instagram.com`, `tiktok.com` links; find first same-origin `/contact` link; check `nichePreset.ctaKeywords` and `bookingLinks`.
- `src/audit/site-auditor.js`: Short-circuit `missing`, initial `social_only`, and `isNonWebsiteFileUrl` (for Google Drive/PDF URLs, flag `isPdfOrFileOnly: true`). Fetch with `AbortController` (`8000ms`), browser `User-Agent`, redirect tracking (max 5 via manual/response URL check), and streaming reader capping body at `1_048_576` bytes. Check final redirected URL with `classifySocialUrl` (converting shortlinks to `social_only` and extracting FB/IG URL). Detect WAF (`401`, `403`, `429`, or `503` + `cf-mitigated` / `Just a moment` / `Attention Required` / `Access Denied` / `Sucuri` / `Akamai`). On TLS error codes (`CERT_HAS_EXPIRED`, `ERR_TLS_CERT_ALTNAME_INVALID`, `UNABLE_TO_VERIFY_LEAF_SIGNATURE`, `DEPTH_ZERO_SELF_SIGNED_CERT`, `ERR_TLS_HANDSHAKE_TIMEOUT`), retry `http://` once (`sslErrorFallback: true`). If `live` HTML yielded no email and `contactPageUrl` exists, do one polite secondary fetch to `/contact` (`4000ms` timeout) to merge contact info.
- `src/audit/scorer.js`: Implement exact spec weights (including `isPdfOrFileOnly` → `+60` with `code: 'pdf_only_site'`, `safe_for_outreach: true` so PDF-menu restaurants score Hot like social-only/missing websites) and clamp `0–100`. Emit `audit_findings` with `safe_for_outreach: true` for verified issues and `safe_for_outreach: false` for `audit_blocked` / internal metadata notes.

- [ ] **Step 4: Run tests to verify they pass**

Run: `node --test tests/audit-and-scoring.test.js`
Expected: PASS (all 6 tests green).

- [ ] **Step 5: Commit**

```powershell
git add src/audit/html-inspector.js src/audit/site-auditor.js src/audit/scorer.js tests/audit-and-scoring.test.js
git commit -m "feat: add 5-state website auditor, HTML contact inspector, and calibrated lead scorer"
```

---

### Task 4: Discovery Providers (Serper, Google Places, OpenStreetMap) & Campaign Runner

**Files:**
- Create: `src/providers/openstreetmap.js`
- Create: `src/providers/serper.js`
- Create: `src/providers/google-places.js`
- Create: `src/providers/index.js`
- Create: `src/services/campaign-runner.js`
- Test: `tests/providers-and-runner.test.js`

**Interfaces:**
- Consumes: `getNichePreset` (`src/config/niches.js`), `settingsRepo`, `campaignsRepo`, `leadsRepo`, `auditWebsite`, `scoreLead`.
- Produces:
  - `src/providers/openstreetmap.js`: `geocodeLocation(location, campaignsRepo, fetchImpl?)`, `discoverOpenStreetMap({ niche, location, pageOffset, maxResults, campaignsRepo, fetchImpl }) -> Promise<{ leads, apiCallsUsed, hasMoreInLocation, nextPageOffset }>`.
  - `src/providers/serper.js`: `discoverSerper({ niche, location, pageOffset, maxResults, apiKey, campaignsRepo, fetchImpl }) -> Promise<{ leads, apiCallsUsed, hasMoreInLocation, nextPageOffset }>`.
  - `src/providers/google-places.js`: `discoverGooglePlaces({ niche, location, maxResults, maxPages, apiKey, fetchImpl }) -> Promise<{ leads, apiCallsUsed, hasMoreInLocation, nextPageOffset }>`.
  - `src/providers/index.js`: `resolveProvider(requested, settings) -> 'serper' | 'google_places' | 'openstreetmap'`, `getProviderAdapter(providerName) -> discoverFn`.
  - `src/services/campaign-runner.js`: `runCampaign({ campaignId, db, fetchImpl?, auditImpl?, nowIso? }) -> Promise<{ campaignId, provider, status: 'completed'|'exhausted'|'quota_reached', added, enriched, skipped, hotCount, apiCallsUsed, errors }>`, `runAllScheduledCampaigns({ db, fetchImpl?, auditImpl?, nowIso? }) -> Promise<{ runs, totals }>`.

- [ ] **Step 1: Write the failing provider & campaign runner tests in `tests/providers-and-runner.test.js`**

```js
import test from 'node:test';
import assert from 'node:assert/strict';
import { openDatabase } from '../src/db/database.js';
import { createSettingsRepo } from '../src/db/settings-repo.js';
import { createCampaignsRepo } from '../src/db/campaigns-repo.js';
import { createLeadsRepo } from '../src/db/leads-repo.js';
import { resolveProvider } from '../src/providers/index.js';
import { discoverGooglePlaces } from '../src/providers/google-places.js';
import { runCampaign } from '../src/services/campaign-runner.js';

test('resolveProvider prioritizes serper > google_places > openstreetmap in auto mode', () => {
  assert.equal(resolveProvider('auto', {}), 'openstreetmap');
  assert.equal(resolveProvider('auto', { google_places_api_key: 'gk' }), 'google_places');
  assert.equal(resolveProvider('auto', { serper_api_key: 'sk', google_places_api_key: 'gk' }), 'serper');
});

test('google-places adapter sends strict X-Goog-FieldMask and caps at 3 pages', async () => {
  const seenHeaders = [];
  const mockFetch = async (_url, opts) => {
    seenHeaders.push(opts.headers['X-Goog-FieldMask']);
    return new Response(
      JSON.stringify({
        places: [{ id: 'p1', displayName: { text: 'Bright Dental' }, rating: 4.7, userRatingCount: 40 }],
      }),
      { status: 200, headers: { 'content-type': 'application/json' } }
    );
  };
  const res = await discoverGooglePlaces({
    niche: 'dental',
    location: 'Makati',
    maxResults: 20,
    maxPages: 3,
    apiKey: 'test-key',
    fetchImpl: mockFetch,
  });
  assert.equal(res.apiCallsUsed, 1);
  assert.equal(res.hasMoreInLocation, false);
  assert.match(seenHeaders[0], /places\.id/);
  assert.match(seenHeaders[0], /places\.websiteUri/);
  assert.equal(res.leads[0].name, 'Bright Dental');
});

test('runCampaign rotates locations, tracks exhaustion, and stops cleanly on monthly quota cap (Review Focus #5)', async () => {
  const db = openDatabase(':memory:');
  const settings = createSettingsRepo(db);
  const campaigns = createCampaignsRepo(db);
  const leads = createLeadsRepo(db);
  settings.updateSettings({ serper_api_key: 'test-serper', quota_serper: 1 });

  const campaign = campaigns.createCampaign({
    name: 'Metro Manila Salons',
    niche: 'salon',
    locations: ['Makati', 'BGC Taguig'],
    provider: 'serper',
    max_results_per_run: 5,
    max_api_calls_per_run: 3,
    schedule_enabled: true,
  });

  const mockFetch = async (url) => {
    if (String(url).includes('nominatim.openstreetmap.org')) {
      return new Response(JSON.stringify([{ lat: '14.5547', lon: '121.0244' }]), { status: 200 });
    }
    return new Response(
      JSON.stringify({
        places: [
          { cid: '1', title: 'Salon Uno', address: 'Makati', phoneNumber: '09171234567', rating: 4.8, ratingCount: 55 },
        ],
      }),
      { status: 200, headers: { 'content-type': 'application/json' } }
    );
  };
  const mockAudit = async () => ({
    websiteStatus: 'missing',
    extractedContacts: {},
  });

  const run1 = await runCampaign({ campaignId: campaign.id, db, fetchImpl: mockFetch, auditImpl: mockAudit, nowIso: '2026-12-11T08:00:00Z' });
  assert.equal(run1.added, 1);
  assert.equal(run1.hotCount, 1);
  assert.equal(run1.apiCallsUsed, 1);
  assert.equal(leads.listLeads().length, 1);

  const run2 = await runCampaign({ campaignId: campaign.id, db, fetchImpl: mockFetch, auditImpl: mockAudit, nowIso: '2026-12-12T08:00:00Z' });
  assert.equal(run2.status, 'quota_reached');
  assert.equal(run2.apiCallsUsed, 0);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test tests/providers-and-runner.test.js`
Expected: FAIL (`ERR_MODULE_NOT_FOUND`).

- [ ] **Step 3: Implement `openstreetmap.js`, `serper.js`, `google-places.js`, `index.js`, and `campaign-runner.js`**

- `src/providers/openstreetmap.js`: Helper `geocodeLocation(location, campaignsRepo, fetchImpl)` queries Nominatim (`PH` bias, polite `User-Agent: PH-Client-Finder/1.0`, cached in `geocode_cache`). Overpass QL queries `node`/`way` around `(lat, lng)` (`radius: 6000m`) matching `nichePreset.osmQueries`, caches raw parsed elements for `7` days in `overpass_cache`, slices candidates starting after `pageOffset` (returning `hasMoreInLocation` when unvisited elements remain). Maps `tags.website`, `tags['contact:website']`, `tags.phone`, `tags['contact:phone']`, `tags['contact:facebook']`, `tags['contact:instagram']`, `tags['contact:email']`, and address.
- `src/providers/serper.js`: Uses `geocodeLocation` to format `ll: "@${lat},${lng},13z"`, POSTs `https://google.serper.dev/maps` with `X-API-KEY`, `{ q: "${searchTerm} in ${location}, Philippines", ll, page: pageOffset + 1 }`. Stops advancing page when fewer than 10 results returned or `pageOffset + 1 >= 5`.
- `src/providers/google-places.js`: POSTs `https://places.googleapis.com/v1/places:searchText` with `X-Goog-Api-Key` and strict `X-Goog-FieldMask: places.id,places.displayName,places.formattedAddress,places.nationalPhoneNumber,places.internationalPhoneNumber,places.websiteUri,places.rating,places.userRatingCount,places.googleMapsUri,places.businessStatus,nextPageToken`. Loops up to `min(3, maxPages)` pages in one run and marks `hasMoreInLocation: false` so the campaign moves to the next location on the next run.
- `src/services/campaign-runner.js`: Checks campaign status (`exhausted` returns early) and `settingsRepo.isQuotaAvailable(provider, 1)`. Loops while `processedNew < max_results_per_run` and `apiCallsUsed < max_api_calls_per_run` and quota remains: calls provider adapter, increments monthly usage counter (`serper` / `google_places`), filters against `min_rating` / `min_reviews` (only when provider supplies ratings), calls `leadsRepo.upsertOrEnrichLead`, audits & scores added/needsReaudit leads, updates campaign cursor (`location_index`, `page_offset`, or flips to `exhausted` when last location finishes), and writes a `campaign_runs` log row.

- [ ] **Step 4: Run tests to verify they pass**

Run: `node --test tests/providers-and-runner.test.js`
Expected: PASS (all 3 tests green).

- [ ] **Step 5: Commit**

```powershell
git add src/providers/openstreetmap.js src/providers/serper.js src/providers/google-places.js src/providers/index.js src/services/campaign-runner.js tests/providers-and-runner.test.js
git commit -m "feat: add Serper, Google Places, and OpenStreetMap providers and campaign runner"
```

---

### Task 5: AI Client, PH Outreach Pitch Generator & 1-Page Preview Mockup Builder

**Files:**
- Create: `src/outreach/ai-client.js`
- Create: `src/outreach/pitch-generator.js`
- Create: `src/outreach/mockup-generator.js`
- Test: `tests/outreach-and-mockup.test.js`

**Interfaces:**
- Consumes: `getNichePreset` (`src/config/niches.js`), `normalizePhPhone` (`src/utils/ph-phone.js`).
- Produces:
  - `src/outreach/ai-client.js`: `generateJsonWithAi({ prompt, settings, fetchImpl?, timeoutMs? }) -> Promise<{ ok: boolean, data?: object, provider?: string, error?: string }>`.
  - `src/outreach/pitch-generator.js`: `generateOutreachPitches({ lead, sender, language?: 'english'|'taglish', settings?, fetchImpl? }) -> Promise<{ language, source: 'ai'|'template', dm, whatsapp, email_subject, email_body }>`.
  - `src/outreach/mockup-generator.js`: `escapeHtml(str) -> string`, `generatePreviewMockup({ lead, sender, showBanner?: boolean, settings?, fetchImpl? }) -> Promise<{ source: 'ai'|'template', html: string, fileName: string }>`.

- [ ] **Step 1: Write the failing outreach & mockup tests in `tests/outreach-and-mockup.test.js`**

```js
import test from 'node:test';
import assert from 'node:assert/strict';
import { generateOutreachPitches } from '../src/outreach/pitch-generator.js';
import { generatePreviewMockup } from '../src/outreach/mockup-generator.js';

const sender = {
  sender_name: 'Mark Kevin',
  sender_email: 'markkevincacho@gmail.com',
  sender_phone: '09454675801',
  sender_facebook: 'facebook.com/Mkevindesu',
};

test('pitch-generator produces English and Taglish fallbacks with Mark Kevin signature', async () => {
  const lead = {
    name: 'Paws & Claws Vet Clinic',
    niche: 'vet',
    city: 'Quezon City',
    rating: 4.8,
    review_count: 84,
    website_status: 'social_only',
    audit_findings: [{ code: 'social_only', label: 'Only links to a Facebook page (no owned website)', safe_for_outreach: true }],
  };
  const en = await generateOutreachPitches({ lead, sender, language: 'english' });
  assert.equal(en.source, 'template');
  assert.match(en.dm, /Paws & Claws Vet Clinic/);
  assert.match(en.email_body, /markkevincacho@gmail\.com/);
  assert.match(en.email_body, /09454675801/);
  assert.match(en.email_body, /facebook\.com\/Mkevindesu/);

  const tl = await generateOutreachPitches({ lead, sender, language: 'taglish' });
  assert.equal(tl.language, 'taglish');
  assert.match(tl.dm, /po/i);
});

test('pitch-generator never claims audit_blocked sites are broken/down', async () => {
  const lead = {
    name: 'Shield Dental',
    niche: 'dental',
    city: 'Makati',
    website_status: 'audit_blocked',
    audit_findings: [{ code: 'audit_blocked', label: 'Manual check needed (blocked automated check)', safe_for_outreach: false }],
  };
  const res = await generateOutreachPitches({ lead, sender, language: 'english' });
  assert.doesNotMatch(res.dm + res.whatsapp + res.email_body, /\b(broken|down|offline|unreachable)\b/i);
});

test('mockup-generator escapes HTML/XML chars, preserves PH UTF-8, has zero external URLs, and supports removable banner (Review Focus #4)', async () => {
  const lead = {
    name: 'J&J Café Niño <Makati>',
    niche: 'coffee_shop',
    city: 'Makati',
    address: 'Salcedo Village, Makati',
    phone_display: '0917 555 1234',
    rating: 4.9,
    review_count: 140,
  };
  const withBanner = await generatePreviewMockup({ lead, sender, showBanner: true });
  assert.match(withBanner.html, /J&amp;J Café Niño &lt;Makati&gt;/);
  assert.doesNotMatch(withBanner.html, /<Makati>/);
  assert.match(withBanner.html, /Mark Kevin/);
  assert.match(withBanner.html, /09454675801/);
  assert.doesNotMatch(withBanner.html, /<img[^>]+src=["']https?:/i);
  assert.doesNotMatch(withBanner.html, /fonts\.googleapis\.com/i);

  const withoutBanner = await generatePreviewMockup({ lead, sender, showBanner: false });
  assert.doesNotMatch(withoutBanner.html, /Website concept preview prepared by/);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test tests/outreach-and-mockup.test.js`
Expected: FAIL (`ERR_MODULE_NOT_FOUND`).

- [ ] **Step 3: Implement `src/outreach/ai-client.js`, `src/outreach/pitch-generator.js`, and `src/outreach/mockup-generator.js`**

- `src/outreach/ai-client.js`: If `settings.gemini_api_key` is set, POST to `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent` with `responseMimeType: 'application/json'`. Else if `settings.openai_api_key` is set, POST to `${openai_base_url || 'https://api.openai.com/v1'}/chat/completions` with `response_format: { type: 'json_object' }`. Enforce `15000ms` timeout, strip markdown code fences if present, parse JSON safely, and return `{ ok: false, error }` on any failure so callers seamlessly fall back to templates.
- `src/outreach/pitch-generator.js`: Filter `lead.audit_findings` strictly to `f.safe_for_outreach === true`. When AI succeeds, validate all 4 string keys (`dm`, `whatsapp`, `email_subject`, `email_body`) and ensure no banned broken-site phrasing appears for `audit_blocked` leads; otherwise use deterministic natural PH English & polite Taglish templates tuned to `missing`, `social_only`, `unreachable`, `pdf_only_site`, `live` gaps, and `audit_blocked` (neutral modernization pitch). Always sign email with sender name, email, phone/WhatsApp, Facebook, and optional portfolio URL.
- `src/outreach/mockup-generator.js`: Request only structured JSON copy slots (`tagline`, `heroHeadline`, `heroSubheadline`, `services: [{ name, pricePhp, description }]`, `testimonialQuote`, `ctaTitle`, `ctaSubtext`) from AI (falling back to curated PH niche defaults with `₱` pricing). Inject escaped values via `escapeHtml` into a sleek, responsive, XHTML-compatible self-contained HTML5 document (`xmlns="http://www.w3.org/1999/xhtml"` compatible inner container + inline `<style>` + inline `<svg>` hero art & star icons + zero external `<link>`/`<img>`/`@import`). Include toggleable top concept banner (`data-preview-banner`) with Mark Kevin's contact bar.

- [ ] **Step 4: Run tests to verify they pass**

Run: `node --test tests/outreach-and-mockup.test.js`
Expected: PASS (all 3 tests green).

- [ ] **Step 5: Commit**

```powershell
git add src/outreach/ai-client.js src/outreach/pitch-generator.js src/outreach/mockup-generator.js tests/outreach-and-mockup.test.js
git commit -m "feat: add AI client, English/Taglish PH outreach generator, and self-contained mockup builder"
```

---

### Task 6: Local HTTP API Server & CLI Runner

**Files:**
- Create: `src/server/router.js`
- Create: `src/server/api-routes.js`
- Create: `src/server/server.js`
- Create: `src/cli.js`
- Test: `tests/server-api.test.js`
- Test: `tests/cli.test.js`

**Interfaces:**
- Consumes: `openDatabase`, `settingsRepo`, `campaignsRepo`, `leadsRepo`, `auditWebsite`, `scoreLead`, `runCampaign`, `runAllScheduledCampaigns`, `generateOutreachPitches`, `generatePreviewMockup`, `parseCsv`, `toCsv`, `NICHES`.
- Produces:
  - `src/server/server.js`: `createAppServer({ dbPath?, host?, port?, publicDir?, fetchImpl?, auditImpl? }) -> { server, db, start(), close() }`.
  - REST API routes under `/api/*`:
    - `GET /api/health`, `GET /api/niches`
    - `GET /api/queue` (Today's Action Queue + metrics + manual-check count)
    - `GET /api/leads`, `POST /api/leads` (manual add + auto-audit), `POST /api/leads/import-csv`, `GET /api/leads/export.csv`
    - `GET /api/leads/:id`, `PATCH /api/leads/:id`, `POST /api/leads/:id/stage`, `POST /api/leads/:id/followup`, `POST /api/leads/:id/snooze`, `POST /api/leads/:id/notes`
    - `POST /api/leads/:id/audit`, `POST /api/leads/:id/outreach`, `POST /api/leads/:id/mockup`
    - `GET /api/campaigns`, `POST /api/campaigns`, `PATCH /api/campaigns/:id`, `DELETE /api/campaigns/:id`, `POST /api/campaigns/:id/run`, `POST /api/campaigns/:id/reset`, `POST /api/campaigns/:id/draft-hot`
    - `GET /api/settings`, `PATCH /api/settings` (masks secret API keys only if requested; returns `has_serper_key`, `has_google_places_key`, `has_gemini_key`, `has_openai_key` plus monthly usage stats)
  - `src/cli.js`: `runCli(argv, { dbPath?, fetchImpl?, auditImpl?, stdout?, stderr? }) -> Promise<number>` supporting `run --campaign <id>`, `run-all-scheduled`, and `status`.

- [ ] **Step 1: Write the failing server API and CLI tests in `tests/server-api.test.js` and `tests/cli.test.js`**

```js
// tests/server-api.test.js
import test from 'node:test';
import assert from 'node:assert/strict';
import { createAppServer } from '../src/server/server.js';

test('API supports manual lead creation, outreach drafting, mockup generation, stage transition, and CSV export', async () => {
  const mockAudit = async () => ({ websiteStatus: 'missing', extractedContacts: {} });
  const app = createAppServer({ dbPath: ':memory:', port: 0, auditImpl: mockAudit });
  const { port } = await app.start();
  const base = `http://127.0.0.1:${port}`;

  try {
    const created = await fetch(`${base}/api/leads`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name: 'Luxe Barbershop', niche: 'barbershop', city: 'Cebu City', phone_raw: '09178889999' }),
    }).then((r) => r.json());
    assert.equal(created.lead.tier, 'Hot');
    assert.equal(created.lead.phone_e164, '+639178889999');

    const outreach = await fetch(`${base}/api/leads/${created.lead.id}/outreach`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ language: 'taglish' }),
    }).then((r) => r.json());
    assert.match(outreach.drafts.email_body, /markkevincacho@gmail\.com/);

    const mockup = await fetch(`${base}/api/leads/${created.lead.id}/mockup`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ showBanner: true }),
    }).then((r) => r.json());
    assert.match(mockup.html, /Luxe Barbershop/);

    const csvText = await fetch(`${base}/api/leads/export.csv`).then((r) => r.text());
    assert.match(csvText, /Luxe Barbershop/);
  } finally {
    await app.close();
  }
});
```

```js
// tests/cli.test.js
import test from 'node:test';
import assert from 'node:assert/strict';
import { openDatabase } from '../src/db/database.js';
import { createCampaignsRepo } from '../src/db/campaigns-repo.js';
import { runCli } from '../src/cli.js';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';

test('CLI status and run-all-scheduled work cleanly against a local SQLite DB', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'phcf-cli-'));
  const dbPath = path.join(tmpDir, 'test.db');
  const db = openDatabase(dbPath);
  createCampaignsRepo(db).createCampaign({
    name: 'Makati Cafes',
    niche: 'coffee_shop',
    locations: ['Makati'],
    provider: 'openstreetmap',
    schedule_enabled: true,
  });
  db.close();

  let out = '';
  const mockFetch = async (url) => {
    if (String(url).includes('nominatim')) return new Response(JSON.stringify([{ lat: '14.55', lon: '121.02' }]), { status: 200 });
    return new Response(JSON.stringify({ elements: [{ id: 501, tags: { name: 'Kape Makati', phone: '09170001111' } }] }), { status: 200 });
  };
  const code = await runCli(['run-all-scheduled'], {
    dbPath,
    fetchImpl: mockFetch,
    auditImpl: async () => ({ websiteStatus: 'missing', extractedContacts: {} }),
    stdout: (s) => (out += s),
    stderr: () => {},
  });
  assert.equal(code, 0);
  assert.match(out, /Added:\s*1/i);

  let statusOut = '';
  const code2 = await runCli(['status'], { dbPath, stdout: (s) => (statusOut += s), stderr: () => {} });
  assert.equal(code2, 0);
  assert.match(statusOut, /Hot leads ready:\s*1/i);
  fs.rmSync(tmpDir, { recursive: true, force: true });
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `node --test tests/server-api.test.js tests/cli.test.js`
Expected: FAIL (`ERR_MODULE_NOT_FOUND`).

- [ ] **Step 3: Implement `src/server/router.js`, `src/server/api-routes.js`, `src/server/server.js`, and `src/cli.js`**

- `src/server/router.js`: Route matcher supporting `:id` params, `readJsonBody(req, maxBytes = 2_097_152)`, `sendJson(res, status, data)`, and safe static asset serving from `public/` (blocking `..` path traversal and setting proper MIME types for `.html`, `.css`, `.js`, `.svg`, `.png`).
- `src/server/api-routes.js`: Wire all `/api/*` endpoints cleanly, validating required fields with `400` responses, returning `404` on unknown IDs, never returning raw unhandled stack traces. `POST /api/leads/import-csv` parses CSV (`name`, `niche`, `city`, `address`, `phone`, `website`, `email`, `facebook`, `rating`, `reviews`), runs `upsertOrEnrichLead` + audit + score, and returns `{ added, enriched, skipped, hotCount }`. `PATCH /api/settings` preserves existing API keys when blank/sentinel values are submitted so users don't accidentally wipe keys when editing their sender profile.
- `src/server/server.js`: Bind strictly to `host = '127.0.0.1'` and `port = Number(process.env.PORT || 3456)` when launched directly (`import.meta.url === pathToFileURL(process.argv[1]).href`). Store DB at `data/ph-client-finder.db` by default.
- `src/cli.js`: Support `run --campaign <id>`, `run-all-scheduled`, and `status`; print concise human-readable summaries (usable directly by an Antigravity weekday scheduled automation).

- [ ] **Step 4: Run tests to verify they pass**

Run: `node --test tests/server-api.test.js tests/cli.test.js`
Expected: PASS (all tests green).

- [ ] **Step 5: Commit**

```powershell
git add src/server/router.js src/server/api-routes.js src/server/server.js src/cli.js tests/server-api.test.js tests/cli.test.js
git commit -m "feat: add local HTTP REST API server and CLI automation runner"
```

---

### Task 7: Web Dashboard UI, Desktop/Mobile PNG Mockup Exporter & README

**Files:**
- Create: `public/index.html`
- Create: `public/styles.css`
- Create: `public/mockup-exporter.js`
- Create: `public/app.js`
- Create: `README.md`
- Modify: `tests/server-api.test.js` (add static-asset serving and SVG `foreignObject` builder verification)

**Interfaces:**
- Consumes: All `/api/*` endpoints from Task 6.
- Produces:
  - `public/mockup-exporter.js`: Pure helper `buildForeignObjectSvg(xhtmlBody, { width, height }) -> string` (exportable for Node tests + usable in browser ES module) and browser functions `exportPreviewToPng(iframeOrDoc, { width, scale, fileName })`, `downloadStandaloneHtml(html, fileName)`, `openPreviewInNewTab(html)`.
  - `public/index.html`, `public/styles.css`, `public/app.js`: Single-page local dashboard with 5 clean navigation views:
    1. **Today's Queue** (metrics bar, Follow-ups Due with `Log Follow-up` / `Snooze +3d`, Fresh Hot Leads, `Needs Manual Check` quick pill)
    2. **All Leads** (search, stage/tier/niche/manual-check filters, CSV Export button, Lead Detail Drawer with audit breakdown, one-click `WhatsApp`, `Email`, `Open Facebook + Copy DM`, English/Taglish pitch drafter & editable boxes, Preview Mockup launcher, stage switcher, follow-up date & notes timeline)
    3. **Campaigns** (create/edit multi-location PH campaigns, niche preset picker, provider selector, `Run Now`, `Draft All Hot Leads`, `Reset Cursor`, schedule toggle, `exhausted` badge, recent runs log)
    4. **Add / Import** (single manual business form + CSV paste/file upload)
    5. **Settings** (pre-filled Mark Kevin sender profile, optional brand/portfolio URL, API keys for Serper.dev / Google Places / Gemini / OpenAI-compatible, monthly quota progress bars & caps)
  - `README.md`: Clear Windows quickstart (`node src/server/server.js` / `npm.cmd start`), free no-card setup guide (Day-1 OpenStreetMap → free Serper.dev 2,500 Google Maps searches → free Gemini API), and CLI / Antigravity weekday schedule instructions.

- [ ] **Step 1: Add failing static asset & `foreignObject` SVG wrapper tests to `tests/server-api.test.js`**

```js
import { buildForeignObjectSvg } from '../public/mockup-exporter.js';

test('server serves dashboard index.html and blocks path traversal', async () => {
  const app = createAppServer({ dbPath: ':memory:', port: 0 });
  const { port } = await app.start();
  try {
    const res = await fetch(`http://127.0.0.1:${port}/`);
    assert.equal(res.status, 200);
    const html = await res.text();
    assert.match(html, /PH Client Finder/);

    const trav = await fetch(`http://127.0.0.1:${port}/..%2Fpackage.json`);
    assert.notEqual(trav.status, 200);
  } finally {
    await app.close();
  }
});

test('buildForeignObjectSvg produces valid XHTML-wrapped SVG preserving UTF-8 and escaped entities (Review Focus #4)', () => {
  const svg = buildForeignObjectSvg('<div xmlns="http://www.w3.org/1999/xhtml">J&amp;J Café Niño ₱499</div>', {
    width: 390,
    height: 844,
  });
  assert.match(svg, /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" width="390" height="844">/);
  assert.match(svg, /<foreignObject x="0" y="0" width="390" height="844">/);
  assert.match(svg, /J&amp;J Café Niño ₱499/);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test tests/server-api.test.js`
Expected: FAIL (`ERR_MODULE_NOT_FOUND` for `public/mockup-exporter.js`).

- [ ] **Step 3: Implement `public/mockup-exporter.js`, `public/index.html`, `public/styles.css`, `public/app.js`, and `README.md`**

- `public/mockup-exporter.js`: Export `buildForeignObjectSvg(xhtmlBody, { width, height })` and browser helpers. In `exportPreviewToPng`, render the self-contained mockup HTML inside a hidden same-origin `<iframe>` sized to `1200px` (Desktop) or `390px` (Mobile), wait one frame to measure full content height (capped at `2600px`), serialize `iframe.contentDocument.documentElement` with `new XMLSerializer().serializeToString(...)`, wrap via `buildForeignObjectSvg`, load into an `Image` using `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}` (never blob URL, preventing canvas tainting), draw onto a `2x` `<canvas>` with white background, and trigger `.png` download.
- `public/index.html`, `public/styles.css`, `public/app.js`: Craft a clean, modern, high-contrast light dashboard UI with crisp typography, color-coded badges (`Hot` coral/emerald, `Warm` amber, `Skip` slate, `Manual Check` indigo), zero-friction one-click outreach buttons (`Open WhatsApp` hidden for landlines, `Open Facebook` copies DM + opens FB tab + shows toast confirmation, `Open Email` uses `mailto:`), and Preview Mockup Modal with Desktop/Mobile switcher, Show/Hide Mark Kevin Banner toggle, `Export PNG Screenshot`, `Download HTML`, and `Open Full Tab`.
- `README.md`: Concise guide covering Windows startup (`node src/server/server.js` or `npm.cmd start`), Day-1 keyless usage, getting free no-card keys (Serper.dev & Google AI Studio Gemini), CLI usage (`node src/cli.js run-all-scheduled`), and running tests (`node --test tests/*.test.js`).

- [ ] **Step 4: Run full automated test suite**

Run: `node --test tests/*.test.js`
Expected: PASS (100% of test suites green with 0 failures).

- [ ] **Step 5: Smoke-test live server & verify end-to-end flow**

Start `node src/server/server.js` against a temp DB in a single command, probe `/api/health`, `/`, `/api/settings`, create a sample lead, generate outreach + mockup, verify HTTP `200` responses, and cleanly stop the process.

- [ ] **Step 6: Commit**

```powershell
git add public/index.html public/styles.css public/mockup-exporter.js public/app.js README.md tests/server-api.test.js docs/
git commit -m "feat: add web dashboard UI, Desktop/Mobile PNG mockup exporter, and README"
```
