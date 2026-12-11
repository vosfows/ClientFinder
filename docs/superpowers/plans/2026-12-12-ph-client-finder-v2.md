# PH Client Finder v2 Implementation Plan (Option A — Full 7-Step Automation)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans (Native, previously chosen by user) or superpowers:subagent-driven-development to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Upgrade PH Client Finder into a standalone 7-step Windows Desktop client-acquisition system adding Step 2 AI website critique, Step 4 pure-Node TLS SMTP email sending + MX deliverability check + 3-step sequence, Step 5 read-only TLS IMAP reply/opt-out auto-stop + follow-up engine, Step 6 booking link + consultation scheduler + `.ics` invite export, and Step 7 Call-Prep & ₱ Proposal Briefs.

**Architecture:** Extends the zero-dependency Node.js 24 ESM + `node:sqlite` codebase with idempotent `ALTER TABLE` schema migrations, `node:tls` SMTP/IMAP clients, `node:dns` MX verification, a mandatory IMAP-first follow-up engine, new REST/CLI endpoints, and updated SPA drawer/queue/settings panels. All external network/TLS/DNS/AI calls accept injectable adapters for fast deterministic offline `node:test` suites.

**Tech Stack:** Node.js `v24.18.0` (`node:sqlite`, `node:tls`, `node:dns`, `node:http`, `node:test`, native `fetch`), Vanilla HTML/CSS/JS frontend, zero external npm dependencies.

**Spec:** `docs/superpowers/specs/2026-12-12-ph-client-finder-v2-design.md`

---

## Global Constraints

- **Project Directory:** `C:\Users\Kevin\.gemini\antigravity\scratch\ph-client-finder`.
- **Zero External Dependencies:** Node.js 24 built-ins only (`node:sqlite`, `node:tls`, `node:dns`, `node:http`, `node:test`); no `npm install`, no Python, no native addons.
- **Backward-Compatible Migrations:** Must migrate existing v1 SQLite databases (`data/ph-client-finder.db`) idempotently without losing existing leads, campaigns, or settings.
- **Strict Reply/Opt-Out Safety:** Automated follow-ups require IMAP configured (`imap_host` non-empty + credentials); IMAP MUST use strictly read-only `EXAMINE INBOX` + `BODY.PEEK[...]`; IMAP errors abort automated sending (`status: 'imap_error'`). Replies/opt-outs stop follow-ups immediately; opt-outs set permanent `do_not_contact = 1`.
- **Deliverability & Routing:** Default `daily_email_cap = 15`, `email_send_delay_sec = 20`, `auto_send_initial = 0`, `auto_followup_interval_min = 0`; block `noreply@`/trap addresses + check DNS MX before sending; when `smtp_user` contains `@`, use `smtp_user` for `From:`, `Reply-To:`, and email signature so replies land in the polled inbox; every cold email includes an explicit opt-out line.
- **Secrets Masking:** `smtp_pass` and `imap_pass` must be masked on `GET /api/settings` (`has_smtp_pass`, `has_imap_pass`), preserved on blank `PATCH` unless `clear_smtp_pass`/`clear_imap_pass` is true, and never logged.
- **Editable PH Package Defaults:** `package_starter_price = '₱12,000 – ₱18,000'`, `package_growth_price = '₱22,000 – ₱35,000'`, `package_custom_price = '₱40,000 – ₱65,000'`.
- **Bump `APP_VERSION`:** Update `src/config/version.js` to `'2.0.0'` so the Windows Desktop App launcher automatically restarts any running v1.2 server.

---

## Review Focus

1. **Multiline SMTP `250-` responses & UTF-8 `₱`/`ñ` + leading-dot safety** — SMTP client must consume multiline `250-` responses cleanly, RFC 2047 Base64-encode non-ASCII subjects, and Base64-encode UTF-8 bodies so `₱`, `ñ`, and lines beginning with `.` never break or corrupt. *(Pinned in Task 3)*
2. **IMAP bounce/auto-responder exclusion, Taglish opt-outs & read-only enforcement** — `Auto-Submitted: auto-replied` and `Mailer-Daemon` bounces must NOT trigger `Replied`; English and Taglish opt-outs (`no thanks`, `unsubscribe`, `wag na`, `pass muna`) must lock `do_not_contact = 1`; client must strictly send `EXAMINE INBOX` and `BODY.PEEK` (never `SELECT` or `BODY[`). *(Pinned in Task 4)*
3. **IMAP fail-safe gate & idempotent `email_send_log`** — Failing IMAP login/connection must abort automated follow-ups with `status: 'imap_error'` without sending a single email; re-running a cycle must never double-send `(lead_id, sequence_step)` already logged as `sent`. *(Pinned in Task 4)*
4. **Idempotent v1 → v2 SQLite migration on existing database** — Opening an already-populated v1 DB twice must add all 11 new `leads` columns and `email_send_log` without errors or data loss. *(Pinned in Task 1)*
5. **RFC 5545 `.ics` escaping & `smtp_user` reply-routing alignment** — Business names with `,`, `;`, `\` or newlines must escape cleanly in `.ics` exports; when `smtp_user` is an email (e.g. `work.markkevincacho@gmail.com`) different from `sender_email`, `From:`, `Reply-To:`, and email signature must resolve to `smtp_user`. *(Pinned in Task 2 & Task 3)*

---

## File Structure

- **Modify:** `src/db/database.js` — Idempotent `leads` column migrations, `email_send_log` table + indexes, v2 default settings keys.
- **Modify:** `src/db/settings-repo.js` — Numeric coercion for `smtp_port`, `imap_port`, `daily_email_cap`, `email_send_delay_sec`, `auto_followup_interval_min`, plus `getResolvedMailConfig()` helper (inheriting `smtp_user`/`smtp_pass` for IMAP only when `imap_host` is non-empty, resolving `fromEmail`).
- **Modify:** `src/db/leads-repo.js` — Hydrate `ai_analysis`, `proposal_brief`, `do_not_contact`, `email_sequence_enabled`; add `saveAiAnalysis`, `saveProposalBrief`, `markOptOut`, `markReplied`, `bookConsultation`, `recordEmailSent`, `hasSentSequenceStep`, `getDailySentCount`, `listSequenceLeads`, `listDueSequenceLeads`, `listAutoInitialCandidates`; extend `getTodayQueue` with `upcomingConsultations` and `emailsSentToday`.
- **Modify:** `src/audit/site-auditor.js` — Include bounded `visibleTextExcerpt` (up to 2,500 chars) on `live` audits.
- **Create:** `src/audit/ai-analyzer.js` — Step 2 Gemini/OpenAI + deterministic PH fallback website UX/feature critique.
- **Create:** `src/outreach/proposal-generator.js` — Step 7 Call-Prep & ₱ Proposal Brief generator using editable Settings rate cards.
- **Create:** `src/utils/ics.js` — RFC 5545 `.ics` calendar invite builder for booked consultations.
- **Create:** `src/email/email-verifier.js` — Syntax, trap/role-address filter, and cached `dns.promises.resolveMx` check.
- **Create:** `src/email/smtp-client.js` — Zero-dependency `node:tls` SMTP client (`verifySmtpConnection`, `sendEmail`) with injectable socket factory.
- **Modify:** `src/outreach/pitch-generator.js` — Add `followup_1_body`, `followup_2_body`, `booking_url` injection, `ai_analysis` context, `smtp_user` reply-email alignment, and mandatory polite opt-out line.
- **Modify:** `src/outreach/mockup-generator.js` — Wire optional `booking_url` into CTA links when valid `https://`.
- **Create:** `src/email/imap-client.js` — Zero-dependency strictly read-only `node:tls` IMAP client (`EXAMINE INBOX`, `BODY.PEEK`, reply/opt-out/bounce classification).
- **Create:** `src/services/followup-engine.js` — Mandatory IMAP sync → stop on reply/opt-out → daily-capped threaded Day-3/Day-7 follow-ups → optional `auto_send_initial` + single-lead `sendDirectEmail`.
- **Modify:** `src/server/api-routes.js`, `src/server/server.js`, `src/cli.js`, `src/config/version.js` — New v2 REST endpoints, optional background poller with single-flight lock, CLI `run-followups`, bump `APP_VERSION = '2.0.0'`.
- **Modify:** `public/index.html`, `public/styles.css`, `public/app.js`, `README.md` — Full v2 UI panels & setup docs.
- **Create Tests:** `tests/v2-migrations-and-repos.test.js`, `tests/v2-ai-and-proposal.test.js`, `tests/v2-smtp-and-sequence.test.js`, `tests/v2-imap-and-followup-engine.test.js`, `tests/v2-api-and-cli.test.js`.

---

### Task 1: Backward-Compatible SQLite v2 Migrations, Settings & Lead/Email Log Repositories

**Files:**
- Modify: `src/db/database.js`
- Modify: `src/db/settings-repo.js`
- Modify: `src/db/leads-repo.js`
- Test: `tests/v2-migrations-and-repos.test.js`

**Interfaces:**
- Consumes: `node:sqlite`, existing `database.js`, `settings-repo.js`, `leads-repo.js`.
- Produces:
  - `src/db/settings-repo.js`: `getResolvedMailConfig()` returning `{ smtpHost, smtpPort, smtpUser, smtpPass, imapHost, imapPort, imapUser, imapPass, fromEmail, fromName, dailyEmailCap, sendDelaySec, autoSendInitial, autoFollowupIntervalMin, smtpConfigured, imapConfigured }`.
  - `src/db/leads-repo.js`: `saveAiAnalysis(id, analysis)`, `saveProposalBrief(id, brief)`, `markOptOut(id, reason?, nowIso?)`, `markReplied(id, summary?, nowIso?)`, `bookConsultation(id, { consultationAt, meetingLink, note? }, nowIso?)`, `recordEmailSent({ leadId, sequenceStep, toEmail, subject, messageId, status, errorMessage?, nowIso? })`, `hasSentSequenceStep(leadId, sequenceStep) -> boolean`, `getDailySentCount(dateStr?) -> number`, `listActiveEmailLeads() -> Lead[]`, `listDueEmailFollowups(nowIso?) -> Lead[]`, `listAutoInitialCandidates(limit?) -> Lead[]`; `getTodayQueue(nowIso?)` adds `upcomingConsultations` and `metrics.emailsSentToday`, `metrics.upcomingConsultations`.

- [ ] **Step 1: Write failing migration & repository tests in `tests/v2-migrations-and-repos.test.js`**

Tests to include:
- `openDatabase migrates a v1 SQLite database idempotently without losing existing leads (Review Focus #4)`: creates a temporary DB with only v1 `leads` columns and 1 existing lead, runs `openDatabase` twice, verifies all 11 v2 columns + `email_send_log` exist and existing lead row is preserved.
- `settingsRepo resolves Gmail IMAP fallback, fromEmail priority, and PH rate-card defaults`: verifies `package_starter_price` / `package_growth_price` / `package_custom_price`, `daily_email_cap = 15`, `imapUser` inherits `smtpUser` only when `imapHost` is non-empty, and `fromEmail` uses `smtpUser` when it contains `@` else `sender_email`.
- `leadsRepo tracks opt-out lock, reply stop, consultation booking, email_send_log idempotency, and Upcoming Consultations in Today Queue`.

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test tests/v2-migrations-and-repos.test.js`
Expected: FAIL (missing `getResolvedMailConfig` / v2 repo methods).

- [ ] **Step 3: Implement v2 migrations in `database.js`, mail config helper in `settings-repo.js`, and v2 methods in `leads-repo.js`**

Guard each `ALTER TABLE leads ADD COLUMN ...` by reading `PRAGMA table_info(leads)`. Ensure `markOptOut` sets `do_not_contact = 1`, `email_sequence_enabled = 0`, `next_followup_at = NULL`, `stage = 'Lost'`; `markReplied` sets `replied_at`, `email_sequence_enabled = 0`, `next_followup_at = NULL`, `stage = 'Replied'`; `bookConsultation` sets `consultation_at`, `meeting_link`, `email_sequence_enabled = 0`, `next_followup_at = NULL`, `stage = 'Call Booked'`.

- [ ] **Step 4: Run full test suite to verify GREEN**

Run: `node --test tests/*.test.js`
Expected: PASS (0 failures).

- [ ] **Step 5: Commit**

```powershell
git add src/db/database.js src/db/settings-repo.js src/db/leads-repo.js tests/v2-migrations-and-repos.test.js
git commit -m "feat(v2): add idempotent SQLite migrations, mail config, opt-out, consultation, and send-log repos"
```

---

### Task 2: Step 2 AI Website Analyzer, Step 7 Call-Prep & ₱ Proposal Brief, and `.ics` Builder

**Files:**
- Modify: `src/audit/site-auditor.js`
- Create: `src/audit/ai-analyzer.js`
- Create: `src/outreach/proposal-generator.js`
- Create: `src/utils/ics.js`
- Test: `tests/v2-ai-and-proposal.test.js`

**Interfaces:**
- Consumes: `generateJsonWithAi` (`src/outreach/ai-client.js`), `getNichePreset` (`src/config/niches.js`).
- Produces:
  - `src/audit/site-auditor.js`: `auditWebsite` adds `visibleTextExcerpt` (string up to 2,500 chars) on `live` HTML audits.
  - `src/audit/ai-analyzer.js`: `analyzeWebsiteWithAi({ lead, auditResult?, settings?, fetchImpl? }) -> Promise<{ source: 'ai'|'local', design_assessment: string, missing_features: string[], sales_opportunity: string, analyzed_at: string }>`.
  - `src/outreach/proposal-generator.js`: `generateProposalBrief({ lead, sender, settings?, fetchImpl? }) -> Promise<{ source: 'ai'|'template', talking_points: string[], recommended_package: { name, price_range_php, timeline, deliverables }, discovery_questions: string[], proposal_message: string, generated_at: string }>`.
  - `src/utils/ics.js`: `buildConsultationIcs({ lead, sender }) -> string` (valid RFC 5545 `VCALENDAR` with 30-min `VEVENT`, proper escaping of `,`, `;`, `\`, `\n`).

- [ ] **Step 1: Write failing tests in `tests/v2-ai-and-proposal.test.js`**

Tests to include:
- `auditWebsite captures bounded visibleTextExcerpt on live HTML pages`
- `analyzeWebsiteWithAi returns Gemini critique when keyed and safe local critique without claiming audit_blocked sites are down`
- `generateProposalBrief selects editable Settings PH package price tier by niche and renders copy-ready proposal message`
- `buildConsultationIcs generates valid RFC 5545 calendar invite escaping commas, semicolons, and newlines (Review Focus #5)`

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test tests/v2-ai-and-proposal.test.js`
Expected: FAIL (`ERR_MODULE_NOT_FOUND`).

- [ ] **Step 3: Implement `visibleTextExcerpt` in `site-auditor.js`, plus `ai-analyzer.js`, `proposal-generator.js`, and `ics.js`**

- `ai-analyzer.js`: Sends `visibleTextExcerpt` + verified `safe_for_outreach` audit findings to Gemini/OpenAI; enforces `audit_blocked` never-claim-down guardrail; falls back to crisp niche-grounded assessment when no AI key is configured.
- `proposal-generator.js`: Maps `ecommerce` / `local_service` (CRM) → `package_custom_price`, `salon` / `dental` / `vet` / `spa` / `pet_shop` → `package_growth_price`, `barbershop` / `coffee_shop` / `restaurant` → `package_starter_price` (always reading from `settings` with default fallbacks).
- `ics.js`: Escapes `\`, `;`, `,`, `\n`, formats UTC timestamps `YYYYMMDDTHHMMSSZ`, sets 30-minute `DTEND`, includes `LOCATION` (`meeting_link`), `SUMMARY`, and audit-summary `DESCRIPTION`.

- [ ] **Step 4: Run full test suite to verify GREEN**

Run: `node --test tests/*.test.js`
Expected: PASS (0 failures).

- [ ] **Step 5: Commit**

```powershell
git add src/audit/site-auditor.js src/audit/ai-analyzer.js src/outreach/proposal-generator.js src/utils/ics.js tests/v2-ai-and-proposal.test.js
git commit -m "feat(v2): add AI website analyzer, PH proposal brief generator, and .ics consultation export"
```

---

### Task 3: Email Deliverability Verifier, Pure-Node TLS SMTP Client & 3-Step Pitch Sequence

**Files:**
- Create: `src/email/email-verifier.js`
- Create: `src/email/smtp-client.js`
- Modify: `src/outreach/pitch-generator.js`
- Modify: `src/outreach/mockup-generator.js`
- Test: `tests/v2-smtp-and-sequence.test.js`

**Interfaces:**
- Consumes: `node:tls`, `node:dns`, `getNichePreset`, `generateJsonWithAi`.
- Produces:
  - `src/email/email-verifier.js`: `verifyDeliverableEmail(email, { resolveMxImpl?, cache? }) -> Promise<{ ok: boolean, reason?: string }>`.
  - `src/email/smtp-client.js`: `encodeRfc2047Subject(subject) -> string`, `verifySmtpConnection(config, { connectImpl? }) -> Promise<{ ok: boolean, error?: string }>`, `sendEmail({ config, to, fromName, fromEmail, replyTo?, subject, body, inReplyTo?, references?, connectImpl? }) -> Promise<{ messageId: string }>`.
  - `src/outreach/pitch-generator.js`: `generateOutreachPitches` now returns `{ language, source, dm, whatsapp, email_subject, email_body, followup_1_body, followup_2_body }` (including opt-out line, `booking_url`, `ai_analysis`, and `smtp_user` reply email alignment).
  - `src/outreach/mockup-generator.js`: accepts optional `bookingUrl` to wire CTA buttons when valid `https://`.

- [ ] **Step 1: Write failing tests in `tests/v2-smtp-and-sequence.test.js`**

Tests to include:
- `verifyDeliverableEmail blocks noreply traps and domains with no MX records while accepting valid MX domains`
- `smtp-client handles multiline 250- EHLO, AUTH PLAIN, RFC 2047 UTF-8 subject, Base64 ₱/ñ body with leading dots, and threading headers (Review Focus #1)`
- `pitch-generator produces 3-step sequence with opt-out line, booking_url, and routes signature to smtp_user when different from sender_email (Review Focus #5)`
- `mockup-generator links CTA buttons to valid booking_url without introducing external images`

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test tests/v2-smtp-and-sequence.test.js`
Expected: FAIL (`ERR_MODULE_NOT_FOUND`).

- [ ] **Step 3: Implement `email-verifier.js`, `smtp-client.js`, and updates to `pitch-generator.js` & `mockup-generator.js`**

- `smtp-client.js`: Line-buffered state reader over `tls.connect` (or injected duplex socket) waiting for final non-hyphen response line (`^\d{3} `). Supports `AUTH PLAIN` and `AUTH LOGIN` fallback; Base64-encodes UTF-8 body wrapped at 76 chars per RFC 2045; sets `Message-ID`, `Date`, `From`, `To`, `Reply-To`, `In-Reply-To`, `References`, `MIME-Version: 1.0`, `Content-Type: text/plain; charset=utf-8`, `Content-Transfer-Encoding: base64`.
- `pitch-generator.js`: Resolves effective reply email (`settings.smtp_user?.includes('@') ? settings.smtp_user : sender.sender_email`); includes `booking_url` when configured; appends concise opt-out line (`P.S. If a website upgrade isn't a priority right now, just reply "no thanks" and I won't follow up again.` / Taglish equivalent) to `email_body`, `followup_1_body`, and `followup_2_body`.

- [ ] **Step 4: Run full test suite to verify GREEN**

Run: `node --test tests/*.test.js`
Expected: PASS (0 failures).

- [ ] **Step 5: Commit**

```powershell
git add src/email/email-verifier.js src/email/smtp-client.js src/outreach/pitch-generator.js src/outreach/mockup-generator.js tests/v2-smtp-and-sequence.test.js
git commit -m "feat(v2): add MX verifier, zero-dep TLS SMTP client, and 3-step outreach sequence with opt-out"
```

---

### Task 4: Pure-Node Read-Only TLS IMAP Client & Automated Follow-Up Engine

**Files:**
- Create: `src/email/imap-client.js`
- Create: `src/services/followup-engine.js`
- Test: `tests/v2-imap-and-followup-engine.test.js`

**Interfaces:**
- Consumes: `node:tls`, `settingsRepo`, `leadsRepo`, `verifyDeliverableEmail`, `sendEmail`, `generateOutreachPitches`.
- Produces:
  - `src/email/imap-client.js`: `classifyIncomingMessage({ from, subject, headers, bodyText }) -> 'ignore' | 'opt_out' | 'reply'`, `verifyImapConnection(config, { connectImpl? }) -> Promise<{ ok: boolean, error?: string }>`, `checkLeadReplies({ config, leadsToCheck, sinceDate, connectImpl? }) -> Promise<Map<number, { type: 'reply'|'opt_out', subject, snippet, date }>>`.
  - `src/services/followup-engine.js`: `sendDirectLeadEmail({ leadId, db, sequenceStep?, smtpSendImpl?, resolveMxImpl?, fetchImpl?, nowIso? }) -> Promise<{ ok, lead, messageId }>`, `runFollowupCycle({ db, smtpSendImpl?, imapCheckImpl?, resolveMxImpl?, fetchImpl?, nowIso?, skipDelay? }) -> Promise<{ status: 'completed'|'cap_reached'|'imap_required'|'imap_error'|'smtp_required', repliesDetected, optOutsDetected, followupsSent, initialsSent, skipped, dailyUsed, dailyCap, errors }>`.

- [ ] **Step 1: Write failing tests in `tests/v2-imap-and-followup-engine.test.js`**

Tests to include:
- `imap-client uses strictly read-only EXAMINE INBOX and BODY.PEEK, ignores auto-responders/bounces, and classifies EN + Taglish opt-outs vs replies (Review Focus #2)`
- `runFollowupCycle aborts without sending when IMAP fails, stops replied & opted-out leads, enforces daily_email_cap, and never double-sends logged steps (Review Focus #3)`
- `runFollowupCycle supports optional auto_send_initial for Hot leads with MX-valid email while skipping audit_blocked and do_not_contact leads`

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test tests/v2-imap-and-followup-engine.test.js`
Expected: FAIL (`ERR_MODULE_NOT_FOUND`).

- [ ] **Step 3: Implement `imap-client.js` and `followup-engine.js`**

- `imap-client.js`: Tagged command runner (`A001 LOGIN ...`, `A002 EXAMINE INBOX`, `A003 UID SEARCH SINCE <dd-Mon-yyyy> FROM "<addr>"`, `A004 UID FETCH <uid> (BODY.PEEK[HEADER.FIELDS (FROM SUBJECT DATE AUTO-SUBMITTED)] BODY.PEEK[TEXT]<0.1500>)`, `A099 LOGOUT`). Handles IMAP `{N}` literal octets cleanly so untagged data never splits mid-literal. Strictly ignores `Auto-Submitted: auto-replied`, `X-Autoreply`, `Mailer-Daemon`, `postmaster@`.
- `followup-engine.js`: Mandatory IMAP gate first → updates replies/opt-outs in SQLite → sends due Day-3 (`step 1`) and Day-7 (`step 2`) threaded follow-ups respecting `daily_email_cap` and `hasSentSequenceStep` → optionally runs `auto_send_initial` (`step 0`) when enabled.

- [ ] **Step 4: Run full test suite to verify GREEN**

Run: `node --test tests/*.test.js`
Expected: PASS (0 failures).

- [ ] **Step 5: Commit**

```powershell
git add src/email/imap-client.js src/services/followup-engine.js tests/v2-imap-and-followup-engine.test.js
git commit -m "feat(v2): add read-only TLS IMAP reply/opt-out detector and automated follow-up engine"
```

---

### Task 5: v2 HTTP API Endpoints, Background Poller, CLI `run-followups` & Version Bump

**Files:**
- Modify: `src/config/version.js` (bump to `'2.0.0'`)
- Modify: `src/server/api-routes.js`
- Modify: `src/server/server.js`
- Modify: `src/cli.js`
- Test: `tests/v2-api-and-cli.test.js`

**Interfaces:**
- Consumes: `analyzeWebsiteWithAi`, `generateProposalBrief`, `buildConsultationIcs`, `verifySmtpConnection`, `verifyImapConnection`, `sendDirectLeadEmail`, `runFollowupCycle`.
- Produces:
  - New REST endpoints:
    - `POST /api/leads/:id/analyze` (Step 2 AI website analysis)
    - `POST /api/leads/:id/send-email` (Step 4 direct send + sequence enroll)
    - `POST /api/leads/:id/opt-out` (Step 5 manual `do_not_contact` lock)
    - `POST /api/leads/:id/book-call` (Step 6 schedule consultation)
    - `GET /api/leads/:id/consultation.ics` (Step 6 `.ics` download)
    - `POST /api/leads/:id/proposal` (Step 7 Call-Prep & ₱ Proposal Brief)
    - `POST /api/followups/run` (Step 5 run inbox sync + follow-up cycle now)
    - `POST /api/settings/test-mail` (verify SMTP + IMAP credentials)
  - `PATCH /api/settings` masks `smtp_pass` and `imap_pass` (`has_smtp_pass`, `has_imap_pass`, preserves on blank, clears on `clear_smtp_pass`/`clear_imap_pass`).
  - `src/cli.js`: adds `run-followups` command and shows daily emails sent + upcoming consultations in `status`.
  - `src/server/server.js`: starts single-flight background follow-up interval when `auto_followup_interval_min > 0` (cleaned up on `close()`).

- [ ] **Step 1: Write failing API & CLI tests in `tests/v2-api-and-cli.test.js`**

Tests to include:
- `v2 API supports AI site analysis, direct send-email, opt-out blocking, consultation booking + .ics export, proposal brief, followup cycle, and masked SMTP/IMAP settings`
- `CLI run-followups and status report v2 follow-up and daily email metrics`

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test tests/v2-api-and-cli.test.js`
Expected: FAIL (`404` on v2 routes / unknown CLI command).

- [ ] **Step 3: Implement v2 routes in `api-routes.js`, background timer in `server.js`, `run-followups` in `cli.js`, and bump `version.js` to `'2.0.0'`**

Allow injectable `mailDeps` (`smtpSendImpl`, `imapCheckImpl`, `verifySmtpImpl`, `verifyImapImpl`, `resolveMxImpl`) on `createAppServer` and `runCli` so all v2 endpoints and CLI commands are tested hermetically inside the sandbox.

- [ ] **Step 4: Run full test suite to verify GREEN**

Run: `node --test tests/*.test.js`
Expected: PASS (0 failures).

- [ ] **Step 5: Commit**

```powershell
git add src/config/version.js src/server/api-routes.js src/server/server.js src/cli.js tests/v2-api-and-cli.test.js
git commit -m "feat(v2): add v2 REST API endpoints, background follow-up poller, and CLI run-followups"
```

---

### Task 6: v2 Dashboard UI (All 7 Steps End-to-End) & README

**Files:**
- Modify: `public/index.html`
- Modify: `public/styles.css`
- Modify: `public/app.js`
- Modify: `README.md`
- Modify: `tests/v2-api-and-cli.test.js` (assert v2 UI hooks & JS syntax cleanly)

**Interfaces:**
- Consumes: All v1 + v2 `/api/*` routes.
- Produces:
  - **Today's Queue:** "Run Follow-Up & Reply Check Now" button, daily email counter metric (`Sent Today / Cap`), **Upcoming Consultations** panel (with meeting link & `.ics` download), Due Follow-ups, Fresh Hot Leads.
  - **Lead Detail Drawer:**
    - Step 2 **AI Website Critique** card + `Run AI Site Analysis` button
    - Step 4/5 **Send Email & Start Follow-Ups** button, Day-3 & Day-7 follow-up textareas, `Opted Out / Do Not Contact` badge + 1-click **Mark Opt-Out** button
    - Step 6 **Consultation Booking** form (`datetime-local`, Meeting Link, `Book Call`, `Download .ics Invite`)
    - Step 7 **Call-Prep & ₱ Proposal Brief** panel (`Generate Call-Prep & Proposal`, talking points, package tier/price, discovery questions, 1-click `Copy Proposal Summary`)
  - **Settings:** Gmail SMTP/IMAP section (with 2-minute Google App Password instructions & **Test SMTP + IMAP Connection** button), Daily Email Cap, Auto-Send Initial toggle, Auto Follow-Up Interval, Booking Link (`booking_url`), and Editable PH ₱ Package Price Ranges.

- [ ] **Step 1: Add failing UI capability test to `tests/v2-api-and-cli.test.js`**

Assert `public/app.js` and `public/index.html` wire `btnRunFollowups`, `upcomingConsultationsList`, `btnAnalyzeSite`, `btnSendDirectEmail`, `btnMarkOptOut`, `drawerBookCallForm`, `btnGenerateProposal`, and `btnTestMail`.

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test tests/v2-api-and-cli.test.js`
Expected: FAIL (missing v2 UI bindings).

- [ ] **Step 3: Implement v2 UI in `public/index.html`, `public/styles.css`, `public/app.js`, and update `README.md` with Google App Password + Booking setup guide**

- [ ] **Step 4: Run full test suite & JS syntax verification**

Run: `node --check public/app.js; node --check public/mockup-exporter.js; node --test tests/*.test.js`
Expected: PASS (100% tests green, 0 failures).

- [ ] **Step 5: Commit**

```powershell
git add public/index.html public/styles.css public/app.js README.md tests/v2-api-and-cli.test.js
git commit -m "feat(v2): add AI site critique, email automation, booking, proposal brief, and mail settings UI"
```
