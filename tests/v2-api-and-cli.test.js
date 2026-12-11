import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import { createAppServer } from '../src/server/server.js';
import { openDatabase } from '../src/db/database.js';
import { createSettingsRepo } from '../src/db/settings-repo.js';
import { createLeadsRepo } from '../src/db/leads-repo.js';
import { runCli } from '../src/cli.js';
import { APP_VERSION } from '../src/config/version.js';

test('v2 API supports AI site analysis, direct send-email, opt-out blocking, consultation booking + .ics, proposal brief, followups, and masked SMTP/IMAP settings', async () => {
  const sentEmails = [];
  const app = createAppServer({
    dbPath: ':memory:',
    auditImpl: async () => ({
      websiteStatus: 'live',
      isHttps: false,
      visibleTextExcerpt: 'Glow Dental Clinic Makati services',
      inspection: { hasViewport: false, hasNicheCta: false, emails: ['owner@glowdental.ph'], phones: [] },
      extractedContacts: { email: 'owner@glowdental.ph' },
    }),
    mailDeps: {
      smtpSendImpl: async (args) => {
        sentEmails.push(args);
        return { messageId: `<sent-${sentEmails.length}@gmail.com>` };
      },
      imapCheckImpl: async () => new Map(),
      verifySmtpImpl: async () => ({ ok: true }),
      verifyImapImpl: async () => ({ ok: true }),
      resolveMxImpl: async () => [{ exchange: 'mx.glowdental.ph', priority: 10 }],
    },
  });

  try {
    const health = (await app.inject({ method: 'GET', url: '/api/health' })).json();
    assert.equal(APP_VERSION, '2.1.0');
    assert.equal(health.appVersion, APP_VERSION);

    // Configure mail + booking settings and confirm smtp_pass/imap_pass stay masked
    const saved = (
      await app.inject({
        method: 'PATCH',
        url: '/api/settings',
        body: {
          smtp_user: 'work.markkevincacho@gmail.com',
          smtp_pass: 'super-secret-app-pw',
          booking_url: 'https://cal.com/markkevin/15min',
          daily_email_cap: 15,
        },
      })
    ).json();
    assert.equal(saved.settings.smtp_pass, '');
    assert.equal(saved.settings.has_smtp_pass, true);

    const testMail = (await app.inject({ method: 'POST', url: '/api/settings/test-mail', body: {} })).json();
    assert.equal(testMail.smtp.ok, true);
    assert.equal(testMail.imap.ok, true);

    const lead = (
      await app.inject({
        method: 'POST',
        url: '/api/leads',
        body: { name: 'Glow Dental Makati', niche: 'dental', city: 'Makati', website_url: 'http://glowdental.ph', email: 'owner@glowdental.ph' },
      })
    ).json().lead;

    const analysis = (await app.inject({ method: 'POST', url: `/api/leads/${lead.id}/analyze`, body: {} })).json();
    assert.ok(analysis.analysis.missing_features.length >= 2);

    const sentRes = (await app.inject({ method: 'POST', url: `/api/leads/${lead.id}/send-email`, body: {} })).json();
    assert.equal(sentRes.ok, true);
    assert.equal(sentRes.lead.stage, 'Contacted');
    assert.equal(sentRes.lead.email_sequence_enabled, true);
    assert.equal(sentEmails.length, 1);

    const fuRun = (await app.inject({ method: 'POST', url: '/api/followups/run', body: {} })).json();
    assert.equal(fuRun.summary.status, 'completed');

    const proposal = (await app.inject({ method: 'POST', url: `/api/leads/${lead.id}/proposal`, body: {} })).json();
    assert.match(proposal.brief.proposal_message, /Glow Dental Makati/);

    const booked = (
      await app.inject({
        method: 'POST',
        url: `/api/leads/${lead.id}/book-call`,
        body: { consultationAt: '2026-12-16T06:00:00Z', meetingLink: 'https://meet.google.com/xyz-1234-abc' },
      })
    ).json();
    assert.equal(booked.lead.stage, 'Call Booked');

    const icsRes = await app.inject({ method: 'GET', url: `/api/leads/${lead.id}/consultation.ics` });
    assert.equal(icsRes.status, 200);
    assert.match(icsRes.text(), /BEGIN:VCALENDAR/);
    assert.match(icsRes.text(), /Glow Dental Makati/);

    const optRes = (await app.inject({ method: 'POST', url: `/api/leads/${lead.id}/opt-out`, body: { reason: 'Asked on phone' } })).json();
    assert.equal(optRes.lead.do_not_contact, true);

    const blockedSend = await app.inject({ method: 'POST', url: `/api/leads/${lead.id}/send-email`, body: {} });
    assert.equal(blockedSend.status, 400);
  } finally {
    await app.close();
  }
});

test('CLI run-followups and status report v2 follow-up and daily email metrics', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'phcf-v2cli-'));
  const dbPath = path.join(tmpDir, 'v2.db');
  const db = openDatabase(dbPath);
  createSettingsRepo(db).updateSettings({ smtp_user: 'work.markkevincacho@gmail.com', smtp_pass: 'app-pass', email_send_delay_sec: 0 });
  const leadsRepo = createLeadsRepo(db);
  const lead = leadsRepo.upsertOrEnrichLead({ name: 'BGC Vet', niche: 'vet', city: 'Taguig', email: 'care@bgcvet.ph' }).lead;
  leadsRepo.saveAuditResult(lead.id, { website_status: 'missing', score: 80, tier: 'Hot', audit_findings: [] });
  leadsRepo.recordEmailSent({
    leadId: lead.id,
    sequenceStep: 0,
    toEmail: 'care@bgcvet.ph',
    subject: 'Website idea',
    messageId: '<init@gmail.com>',
    nowIso: '2026-12-01T01:00:00Z',
  });
  db.close();

  let out = '';
  const code = await runCli(['run-followups'], {
    dbPath,
    mailDeps: {
      smtpSendImpl: async () => ({ messageId: '<fu-1@gmail.com>' }),
      imapCheckImpl: async () => new Map(),
      resolveMxImpl: async () => [{ exchange: 'mx.bgcvet.ph', priority: 10 }],
      skipDelay: true,
    },
    stdout: (s) => (out += s),
    stderr: () => {},
  });
  assert.equal(code, 0);
  assert.match(out, /Follow-ups sent:\s*1/i);

  let statusOut = '';
  const code2 = await runCli(['status'], { dbPath, stdout: (s) => (statusOut += s), stderr: () => {} });
  assert.equal(code2, 0);
  assert.match(statusOut, /Emails sent today:/i);
  assert.match(statusOut, /Upcoming consultations:/i);

  fs.rmSync(tmpDir, { recursive: true, force: true });
});

test('v2 dashboard UI wires follow-up runner, consultations, AI critique, direct email send, opt-out, booking, proposal brief, and mail settings', () => {
  const html = fs.readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');
  const js = fs.readFileSync(new URL('../public/app.js', import.meta.url), 'utf8');
  for (const token of [
    'btnRunFollowups',
    'upcomingConsultationsList',
    'btnTestMail',
    'smtp_user',
    'booking_url',
    'package_starter_price',
  ]) {
    assert.ok(html.includes(token), `index.html missing ${token}`);
  }
  for (const token of [
    'btnAnalyzeSite',
    'btnSendDirectEmail',
    'btnMarkOptOut',
    'drawerBookCallForm',
    'btnGenerateProposal',
    'consultation.ics',
    'txtFu1',
    'txtFu2',
  ]) {
    assert.ok(js.includes(token), `app.js missing ${token}`);
  }
});
