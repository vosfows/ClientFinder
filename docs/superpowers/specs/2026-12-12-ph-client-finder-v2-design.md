# PH Client Finder v2 — Full 7-Step Client Acquisition Design (Option A)

**Date:** 2026-12-12
**Project Directory:** `C:\Users\Kevin\.gemini\antigravity\scratch\ph-client-finder`
**Builds On:** Approved v1 app + Windows Desktop App wrapper (`main` at `8a274ff`)

---

## 1. Intent & Why

Kevin's target workflow spans 7 end-to-end steps:
1. **Business Discovery** *(v1 done)*
2. **AI Website Analysis** *(v1 technical audit done → v2 adds AI UX/design/feature critique)*
3. **Lead Qualification** *(v1 done)*
4. **Personalized Outreach** *(v1 drafts & mockup PNG done → v2 adds direct SMTP email sending + 3-step sequence + opt-out line)*
5. **Follow-up Automation** *(v1 manual reminders done → v2 adds automated Day-3 & Day-7 email follow-ups + IMAP reply/opt-out auto-stop)*
6. **Appointment Booking** *(v2 adds booking link injection, consultation scheduler, `.ics` invite download, and Upcoming Consultations queue)*
7. **Client Acquisition** *(v1 CRM stages done → v2 adds 1-click Call-Prep & ₱ Proposal Brief generator)*

Kevin chose **Option A**: build everything directly inside his standalone **Windows Desktop App** (using a free **Google App Password** for SMTP sending and IMAP reply detection) so the entire 7-step pipeline works standalone with zero paid SaaS tools and zero reliance on Antigravity being open.

---

## 2. Goals, Non-Goals, and Anti-Goals

### Goals
- **AI Website Analysis (Step 2):** For `live` audited sites, run a structured Gemini/OpenAI website critique (design freshness, mobile/messaging gaps, niche-specific missing features, sales angle) saved onto the lead and fed into outreach & proposal copy, with clean local fallback when no AI key is configured.
- **Direct Email Sending & 3-Step Sequence (Step 4):** Send personalized initial, Day-3 follow-up, and Day-7 follow-up emails directly over implicit TLS SMTP (`smtp.gmail.com:465` default, configurable for any SMTP host) using RFC 5322 threading (`Message-ID`, `In-Reply-To`, `References`) and an explicit polite opt-out line in every cold email.
- **Automated Follow-Ups with Auto-Stop on Reply or Opt-Out (Step 5):** Before sending any automated follow-up, perform a strictly read-only IMAP scan (`EXAMINE INBOX` + `BODY.PEEK`) over TLS (`imap.gmail.com:993`) to detect replies or opt-out keywords from contacted leads. Any reply immediately stops follow-ups and transitions the lead to `Replied`; any opt-out immediately sets permanent `do_not_contact = 1`, clears follow-ups, and blocks all future automated sends.
- **Deliverability Protection:** Enforce a strict configurable daily send cap (`daily_email_cap`, default `15/day`), automated role-address filtering + DNS MX domain check before sending, minimum pacing delay (`email_send_delay_sec`, default `20s`), and default **"Approve first email → automated Day-3 & Day-7 follow-ups"** mode (with an optional off-by-default toggle to auto-send initial emails to Hot leads with a deliverable email).
- **Appointment Booking (Step 6):** Add a `booking_url` setting (Google Calendar Appointment Schedule / Cal.com / Calendly) woven into emails & 1-page preview mockups; track `consultation_at` and `meeting_link` on booked leads; surface **Upcoming Consultations** in Today's Queue; and export a `.ics` calendar invite file per consultation.
- **Client Acquisition Prep (Step 7):** Add a 1-click **Call-Prep & ₱ Proposal Brief** generator per lead using editable PH package pricing tiers in Settings, summarizing verified website gaps, recommended package, timeline, discovery questions, and a copy-ready proposal message.
- **Zero External Dependencies:** Keep the zero-dependency Node.js 24 architecture (pure `node:tls` SMTP/IMAP clients + `node:dns` MX check + `node:sqlite`) so the Windows Desktop App stays instant and self-contained.

### Non-Goals
- Automated sending of WhatsApp, SMS, or Facebook/Instagram DMs (those remain 1-click manual actions to avoid account bans).
- Sending attachments/images automatically in cold emails (keeps cold-email deliverability clean; Kevin can share PNG mockups after a reply or on Messenger/WhatsApp).
- Hosting a public web booking server on Kevin's home PC (Step 6 uses Kevin's free external booking link like Google Calendar Appointment Schedule / Cal.com / Calendly, paired with local consultation tracking + `.ics` export).
- Bulk cold-email blasting (>50/day), multi-mailbox rotation, or domain warmup networks.

### Anti-Goals
- **Emailing someone who already replied or opted out:** Inbox sync via IMAP is strictly mandatory before every automated follow-up batch; if IMAP is unconfigured or fails, automated follow-ups MUST pause (`imap_required` / `imap_error`) rather than sending blindly.
- **Reply-routing mismatch:** Replies must always land in the exact inbox IMAP polls (`smtp_user` when it is an email address).
- **Burning Gmail deliverability:** Never send without respecting `daily_email_cap`, never send to `noreply@`/no-MX dead domains, never tell `audit_blocked` leads their site is down, and never send without an opt-out line.
- **Marking Kevin's inbox messages as read:** IMAP checks MUST use read-only `EXAMINE INBOX` and `BODY.PEEK[...]` so Kevin's unread flags stay untouched.
- **Exposing App Passwords in API responses or logs:** SMTP/IMAP passwords must be masked like existing API keys (`has_smtp_pass`, `has_imap_pass`) and never logged to `data/server.log`.

---

## 3. Approaches Considered

| Approach | Description | Trade-offs | Outcome |
|---|---|---|---|
| **Option A — Built into Windows Desktop App (SMTP + IMAP)** | Pure Node.js 24 TLS SMTP/IMAP clients + in-app follow-up engine + booking link/consultation tracker + AI site critique & proposal brief. | Requires creating a free 16-char Google App Password in Gmail once (2 min). Runs standalone inside the Desktop App + CLI even when Antigravity is closed; supports true automated Day-3/Day-7 follow-ups with strict daily caps. | **Selected by user** |
| **Option B — Antigravity Plugins (Gmail + Google Calendar)** | Uses OAuth plugins inside Antigravity scheduled automations. | No App Password, but unattended background runs are hard-blocked from sending emails (drafts only) and require Antigravity to run. | Not chosen |

---

## 4. Constraints & Environment

- **Runtime:** Node.js `v24.18.0`, zero external npm dependencies, `node:sqlite`, `node:tls`, `node:dns`, `node:test`, IPv4-first DNS (`dns.setDefaultResultOrder('ipv4first')`).
- **Windows Desktop App Compatibility:** Existing SQLite DB (`data/ph-client-finder.db`) already holds Kevin's campaigns/leads — all new v2 columns/tables MUST be added via **idempotent schema migrations** (`ALTER TABLE ... ADD COLUMN` guarded by `PRAGMA table_info`) without losing existing data.
- **Gmail Defaults:**
  - `smtp_host`: `smtp.gmail.com`, `smtp_port`: `465` (implicit TLS)
  - `imap_host`: `imap.gmail.com`, `imap_port`: `993` (implicit TLS)
  - `smtp_user`: configurable (Kevin can enter `work.markkevincacho@gmail.com` or `markkevincacho@gmail.com` + 16-char Google App Password)
  - `daily_email_cap`: `15` (hard-enforced via `email_send_log` table)
  - `email_send_delay_sec`: `20` (overridable to `0` in tests)

---

## 5. Detailed v2 Design

### 5.1 Schema Migrations (Backward-Compatible on Existing SQLite DB)
- **New columns on `leads` (added idempotently via `PRAGMA table_info`):**
  - `ai_analysis_json TEXT` — structured Step 2 AI website critique (`{ source, design_assessment, missing_features, sales_opportunity, analyzed_at }`)
  - `do_not_contact INTEGER NOT NULL DEFAULT 0` — permanent opt-out lock
  - `opt_out_reason TEXT` — e.g., `'Email reply opt-out'` or `'Manual opt-out'`
  - `replied_at TEXT` — timestamp when IMAP or user detected a reply
  - `email_sequence_enabled INTEGER NOT NULL DEFAULT 0` — `1` once initial email is sent/enrolled
  - `email_message_id TEXT` — RFC 5322 `Message-ID` of initial/latest sent email (for threading)
  - `email_thread_subject TEXT` — original email subject (for `Re: ...` follow-up threading)
  - `last_emailed_at TEXT` — timestamp of most recent automated/direct sent email
  - `consultation_at TEXT` — scheduled consultation ISO datetime
  - `meeting_link TEXT` — Google Meet / Zoom / booking URL for the booked call
  - `proposal_brief_json TEXT` — Step 7 Call-Prep & ₱ Proposal Brief
- **New table `email_send_log`:**
  - `id`, `lead_id`, `sequence_step` (`0=initial`, `1=day3`, `2=day7`), `to_email`, `subject`, `message_id`, `status` (`sent` | `failed`), `error_message`, `sent_date` (`YYYY-MM-DD`), `created_at`.
  - Indexed on `(sent_date, status)` for exact daily cap enforcement and `(lead_id, sequence_step)` to prevent duplicate sends of the same step.
- **New default `settings` keys (seeded via `INSERT OR IGNORE`):**
  - `smtp_host = 'smtp.gmail.com'`, `smtp_port = '465'`, `smtp_user = ''`, `smtp_pass = ''`
  - `imap_host = 'imap.gmail.com'`, `imap_port = '993'`, `imap_user = ''`, `imap_pass = ''` (when `imap_host` is non-empty and `imap_user`/`imap_pass` are blank, automatically reuses `smtp_user`/`smtp_pass` so Gmail users enter credentials only once)
  - `daily_email_cap = '15'`, `email_send_delay_sec = '20'`
  - `auto_send_initial = '0'`, `auto_followup_interval_min = '0'` (optional background poller while Desktop App is open; `0` = manual/CLI only)
  - `booking_url = ''`
  - Editable PH package rate cards for Step 7 Call-Prep & Proposal Briefs:
    - `package_starter_price = '₱12,000 – ₱18,000'` (5–7 days: clean brochure/menu site)
    - `package_growth_price = '₱22,000 – ₱35,000'` (10–14 days: salon/clinic booking or online ordering)
    - `package_custom_price = '₱40,000 – ₱65,000'` (2–4 weeks: e-commerce store or custom CRM)

### 5.2 Step 2 — AI Website Analysis (`src/audit/ai-analyzer.js`)
- `site-auditor.js` includes a bounded `visibleTextExcerpt` (~2,500 chars of script/style-stripped text + `<title>` + heading summary) in its audit return object for `live` sites (not persisted in full, used to run analysis).
- `analyzeWebsiteWithAi({ lead, auditResult?, settings, fetchImpl? })`:
  - Uses Gemini/OpenAI JSON client when configured to assess:
    - `design_assessment` (concise plain-English critique of layout/messaging/clarity)
    - `missing_features` (array of 2–3 concrete niche-specific missing features, never inventing technical failures contradicting the audit)
    - `sales_opportunity` (single sharpest pitch angle for Mark Kevin)
  - When no AI key is configured (or for `missing` / `social_only` / `unreachable` / `audit_blocked` sites), produces a clean deterministic analysis grounded in the niche preset and verified audit findings (never claiming `audit_blocked` sites are broken).
- Triggered on demand via `POST /api/leads/:id/analyze` (button in Lead Drawer; re-fetches excerpt if `live`) and automatically on `live` sites during single-lead audit when an AI key is configured.

### 5.3 Step 4 — Pure-Node TLS SMTP Client, Email Deliverability Verifier & 3-Step Sequence
- **Deliverability Verifier (`src/email/email-verifier.js`):**
  - `verifyDeliverableEmail(email, { resolveMxImpl? }) -> Promise<{ ok: boolean, reason?: string }>`:
    1. Checks strict email syntax and blocks non-replyable/trap prefixes (`noreply`, `no-reply`, `donotreply`, `postmaster`, `mailer-daemon`, `bounce`, `abuse`, `webmaster`) and disposable/placeholder domains.
    2. Performs an async DNS MX lookup (`dns.promises.resolveMx(domain)`, cached per domain for the run, `5s` timeout, injectable for offline tests) so dead/typo domains never waste sends or hurt Gmail reputation.
- **Sender / Reply-To Resolution Rule:**
  - When `smtp_user` is a valid email address (`smtp_user.includes('@')`, e.g., `work.markkevincacho@gmail.com`), use `smtp_user` as the SMTP `From:` email, `Reply-To:`, and email signature email so prospect replies and opt-outs ALWAYS land in the exact inbox IMAP polls.
  - When `smtp_user` is a non-email relay username, fall back to `sender_email` as `From:` and `Reply-To:`.
- **SMTP Client (`src/email/smtp-client.js`):**
  - Connects via `tls.connect({ host, port, servername: host })` (injectable socket factory for deterministic unit testing, `15s` timeout).
  - Supports `EHLO`, `AUTH PLAIN` (with `AUTH LOGIN` fallback), `MAIL FROM`, `RCPT TO`, `DATA`, `QUIT`.
  - Encodes non-ASCII `Subject` as RFC 2047 UTF-8 Base64, generates RFC 5322 `Message-ID`, attaches `In-Reply-To` and `References` on follow-ups, and encodes the body as `Content-Type: text/plain; charset=utf-8` + `Content-Transfer-Encoding: base64` (zero dot-stuffing bugs, crisp `₱` and `ñ` support).
  - Exports `verifySmtpConnection(config)` and `sendEmail({ config, to, fromName, fromEmail, replyTo?, subject, body, inReplyTo?, references? })`.
- **3-Step Pitch Sequence (`src/outreach/pitch-generator.js`):**
  - Extends outreach drafts with `followup_1_body` (Day-3 gentle bump) and `followup_2_body` (Day-7 polite breakup/final check-in), fed by both verified `audit_findings` AND any saved `ai_analysis`.
  - Appends a clear polite opt-out line to every cold email (`"P.S. If a website upgrade isn't a priority right now, just reply 'no thanks' and I won't follow up again."` / Taglish equivalent) and naturally includes `settings.booking_url` when set.

### 5.4 Step 5 — Pure-Node TLS IMAP Reply/Opt-Out Detector & Follow-Up Engine
- **IMAP Client (`src/email/imap-client.js`):**
  - Strictly read-only: connects via `tls.connect({ host, port, servername: host })` (injectable socket factory for unit tests), authenticates via `LOGIN`, opens inbox with `EXAMINE INBOX` (never marks messages read!).
  - Searches recent messages (`UID SEARCH SINCE <dd-Mon-yyyy> FROM "<email>"` per contacted lead) and fetches headers + first 1,500 bytes via `UID FETCH <uids> (BODY.PEEK[HEADER.FIELDS (FROM SUBJECT DATE AUTO-SUBMITTED)] BODY.PEEK[TEXT]<0.1500>)`.
  - Ignores bounces/auto-responders (`Auto-Submitted: auto-replied`, `Mailer-Daemon`, `postmaster@`).
  - Classifies real messages:
    - **Opt-Out:** matches opt-out phrases (`unsubscribe`, `stop emailing`, `remove me`, `do not contact`, `don't contact`, `not interested`, `no thanks`, `no thank you`, `wag na`, `hindi interested`, `pass muna`) → `{ type: 'opt_out', subject, snippet, date }`.
    - **Reply:** any other genuine reply → `{ type: 'reply', subject, snippet, date }`.
  - Exports `verifyImapConnection(config)` and `checkLeadReplies({ config, leadsToCheck, sinceDate })`.
- **Follow-Up Automation Engine (`src/services/followup-engine.js`):**
  - `runFollowupCycle({ db, smtpClient?, imapClient?, fetchImpl?, resolveMxImpl?, nowIso?, skipDelay? })`:
    1. **Mandatory IMAP Gate:** Automated follow-ups require `imap_host` + credentials. If IMAP is unconfigured → returns `{ status: 'imap_required', ... }` without sending automated follow-ups. If IMAP connection/auth fails → returns `{ status: 'imap_error', error, ... }` and aborts sending rather than emailing someone who may have replied.
    2. **Sync Replies & Opt-Outs First:** For every `Contacted` lead with `email IS NOT NULL`, `do_not_contact = 0`, `email_sequence_enabled = 1`:
       - On `opt_out`: sets `do_not_contact = 1`, `opt_out_reason = 'Email reply opt-out'`, transitions stage to `Lost`, clears `next_followup_at`, logs activity.
       - On `reply`: sets `replied_at`, transitions stage to `Replied`, clears `next_followup_at`, logs activity with reply subject/snippet.
    3. **Send Eligible Due Follow-Ups:** Queries `Contacted` leads with `do_not_contact = 0`, `email_sequence_enabled = 1`, `followup_count < 2`, `email IS NOT NULL`, `next_followup_at <= now`.
       - Checks `daily_email_cap` before each send; stops with `cap_reached` when hit.
       - Checks `email_send_log` for `(lead_id, sequence_step)` idempotency (never double-sends Step 1 or Step 2).
       - Verifies email via `verifyDeliverableEmail`, reads/generates follow-up copy via `pitch-generator.js` (using `fetchImpl` if AI key is set, else local templates — never re-fetching business websites during follow-up cycles), sends threaded reply, logs to `email_send_log`, increments `followup_count`, schedules Day 7 (`+4 days`) or clears `next_followup_at` after Step 2.
    4. **Optional Auto-Send Initial Outreach:** Only when `settings.auto_send_initial === '1'` and daily cap remains, picks `New` + `Hot` leads with `email IS NOT NULL`, `do_not_contact = 0`, `needs_manual_check = 0`, verifies email via `verifyDeliverableEmail`, generates drafts if missing (using saved findings/analysis), sends initial email, logs step `0`, moves stage to `Contacted`, sets `email_sequence_enabled = 1`, and schedules Day-3 follow-up.
- **Direct Single-Lead Send (`POST /api/leads/:id/send-email`):** Sends initial email immediately when Kevin approves a lead in the drawer (works with SMTP configured, respects `do_not_contact`, `verifyDeliverableEmail`, and `daily_email_cap`), enrolling the lead into Day-3/Day-7 follow-ups.
- **1-Click Opt-Out (`POST /api/leads/:id/opt-out`):** Manually locks `do_not_contact = 1` for opt-outs received via WhatsApp/FB/phone.
- **CLI & Background Timer:**
  - `node src/cli.js run-followups` runs `runFollowupCycle` and prints a concise summary.
  - Optional background interval in `server.js` when `auto_followup_interval_min > 0` (protected by a single-flight lock so overlapping runs never happen).

### 5.5 Step 6 — Appointment Booking & `.ics` Export
- `booking_url` in Settings is woven into outreach emails and into the 1-page preview mockup CTA link when configured.
- Lead Drawer **Consultation Booking** panel:
  - `datetime-local` picker (`consultation_at`), Meeting Link (`meeting_link`, defaulting to `booking_url`), and **"Book Consultation"** (`POST /api/leads/:id/book-call`) which transitions stage to `Call Booked`, clears `next_followup_at`, disables `email_sequence_enabled`, and logs an activity entry.
  - **`GET /api/leads/:id/consultation.ics`**: generates a valid RFC 5545 `.ics` invite (30-minute consultation with business name, audit highlights, meeting link, and organizer contact).
- **Today's Queue** adds an **"Upcoming Consultations"** section whenever `consultation_at` is today or in the future!

### 5.6 Step 7 — Call-Prep & ₱ Proposal Brief (`src/outreach/proposal-generator.js`)
- `POST /api/leads/:id/proposal` generates and saves `proposal_brief_json`:
  - Picks the appropriate editable tier from Settings (`package_starter_price`, `package_growth_price`, or `package_custom_price`) based on niche & needs (e.g., Brochure/Menu vs. Booking/Ordering vs. E-Commerce/CRM).
  - Uses Gemini/OpenAI (with deterministic PH fallback templates) grounded in verified `audit_findings` + Step 2 `ai_analysis`:
    - `talking_points` (3 sharp observations to open the call)
    - `recommended_package` (`name`, `price_range_php`, `timeline`, `deliverables[]`)
    - `discovery_questions` (3 practical owner questions)
    - `proposal_message` (short copy-ready summary to send right after the call)
- Displayed in the Lead Drawer with a 1-click **Copy Proposal Summary** button.

---

## 6. What's Left to the Builder

- Low-level TLS framing & multiline response parser details for pure-Node SMTP (`250-` continuation lines) and IMAP (tagged completion, literal `{N}` framing) in `src/email/`.
- Exact UI polish for the new Lead Drawer panels (AI Website Critique, Send Email & Opt-Out controls, Consultation Booking + `.ics`, Call-Prep & ₱ Proposal Brief), Today's Queue ("Run Follow-Up Check Now", "Upcoming Consultations", daily email counter), and Settings ("Email Automation SMTP/IMAP + Test Connection + Daily Cap + Booking Link + PH Package Price Ranges").
- Comprehensive `node:test` coverage using injectable mock TLS/duplex streams for SMTP & IMAP (`EXAMINE` / `BODY.PEEK`, reply vs. opt-out vs. bounce detection, IMAP fail-safe gate, MX rejection of dead/noreply addresses, idempotent `email_send_log`, daily cap enforcement, `.ics` RFC 5545 output, AI site critique fallback, and proposal brief generation).
