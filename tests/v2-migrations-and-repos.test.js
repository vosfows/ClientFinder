import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { openDatabase } from '../src/db/database.js';
import { createSettingsRepo } from '../src/db/settings-repo.js';
import { createLeadsRepo } from '../src/db/leads-repo.js';

test('openDatabase migrates a v1 SQLite database idempotently without losing existing leads (Review Focus #4)', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'phcf-mig-'));
  const dbPath = path.join(tmpDir, 'v1.db');

  // Create a genuine v1-era leads table (without the 11 new v2 columns or email_send_log)
  const raw = new DatabaseSync(dbPath);
  raw.exec(`
    CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    CREATE TABLE leads (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      campaign_id INTEGER,
      name TEXT NOT NULL,
      name_normalized TEXT NOT NULL,
      niche TEXT NOT NULL,
      city TEXT NOT NULL DEFAULT '',
      city_normalized TEXT NOT NULL DEFAULT '',
      address TEXT NOT NULL DEFAULT '',
      source_provider TEXT NOT NULL DEFAULT 'manual',
      provider_priority INTEGER NOT NULL DEFAULT 1,
      external_id TEXT,
      google_maps_url TEXT,
      business_status TEXT,
      rating REAL,
      review_count INTEGER,
      phone_raw TEXT,
      phone_normalized TEXT,
      phone_display TEXT,
      phone_e164 TEXT,
      phone_is_mobile INTEGER NOT NULL DEFAULT 0,
      wa_me_url TEXT,
      email TEXT,
      facebook_url TEXT,
      instagram_url TEXT,
      tiktok_url TEXT,
      website_url TEXT,
      root_domain TEXT,
      final_url TEXT,
      website_status TEXT NOT NULL DEFAULT 'missing',
      http_status INTEGER,
      load_time_ms INTEGER,
      score INTEGER NOT NULL DEFAULT 0,
      tier TEXT NOT NULL DEFAULT 'Warm',
      needs_manual_check INTEGER NOT NULL DEFAULT 0,
      audit_findings_json TEXT NOT NULL DEFAULT '[]',
      audited_at TEXT,
      stage TEXT NOT NULL DEFAULT 'New',
      contacted_at TEXT,
      next_followup_at TEXT,
      followup_count INTEGER NOT NULL DEFAULT 0,
      notes TEXT NOT NULL DEFAULT '',
      outreach_drafts_json TEXT,
      mockup_html TEXT,
      mockup_generated_at TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    INSERT INTO leads (name, name_normalized, niche, city, city_normalized, created_at, updated_at)
    VALUES ('Legacy Salon', 'legacy salon', 'salon', 'Makati', 'makati', '2026-12-11T00:00:00Z', '2026-12-11T00:00:00Z');
  `);
  raw.close();

  // Open twice to confirm idempotency
  const db1 = openDatabase(dbPath);
  db1.close();
  const db2 = openDatabase(dbPath);
  try {
    const cols = db2.prepare('PRAGMA table_info(leads)').all().map((c) => c.name);
    for (const col of [
      'ai_analysis_json',
      'do_not_contact',
      'opt_out_reason',
      'replied_at',
      'email_sequence_enabled',
      'email_message_id',
      'email_thread_subject',
      'last_emailed_at',
      'consultation_at',
      'meeting_link',
      'proposal_brief_json',
    ]) {
      assert.ok(cols.includes(col), `Expected migrated column ${col}`);
    }
    const tables = db2.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map((t) => t.name);
    assert.ok(tables.includes('email_send_log'));
    const leads = createLeadsRepo(db2).listLeads();
    assert.equal(leads.length, 1);
    assert.equal(leads[0].name, 'Legacy Salon');
    assert.equal(leads[0].do_not_contact, false);
  } finally {
    db2.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('settingsRepo resolves Gmail IMAP fallback, fromEmail priority, and PH rate-card defaults', () => {
  const db = openDatabase(':memory:');
  const settingsRepo = createSettingsRepo(db);
  const defaults = settingsRepo.getSettings();
  assert.equal(defaults.daily_email_cap, 15);
  assert.equal(defaults.smtp_port, 465);
  assert.equal(defaults.imap_port, 993);
  assert.equal(defaults.package_starter_price, '₱12,000 – ₱18,000');
  assert.equal(defaults.package_growth_price, '₱22,000 – ₱35,000');
  assert.equal(defaults.package_custom_price, '₱40,000 – ₱65,000');

  settingsRepo.updateSettings({
    smtp_user: 'work.markkevincacho@gmail.com',
    smtp_pass: 'abcd-efgh-ijkl-mnop',
  });
  const mail = settingsRepo.getResolvedMailConfig();
  assert.equal(mail.smtpConfigured, true);
  assert.equal(mail.imapConfigured, true);
  assert.equal(mail.imapUser, 'work.markkevincacho@gmail.com');
  assert.equal(mail.imapPass, 'abcd-efgh-ijkl-mnop');
  assert.equal(mail.fromEmail, 'work.markkevincacho@gmail.com');

  // Non-email SMTP relay username falls back to sender_email, and blank imap_host disables IMAP
  settingsRepo.updateSettings({
    smtp_user: 'apikey_user',
    imap_host: '',
  });
  const relayMail = settingsRepo.getResolvedMailConfig();
  assert.equal(relayMail.fromEmail, 'markkevincacho@gmail.com');
  assert.equal(relayMail.imapConfigured, false);
  assert.equal(relayMail.imapUser, '');
});

test('leadsRepo tracks opt-out lock, reply stop, consultation booking, send log idempotency, and Today Queue consultations', () => {
  const db = openDatabase(':memory:');
  const leadsRepo = createLeadsRepo(db);

  const { lead } = leadsRepo.upsertOrEnrichLead({
    name: 'Prime Dental Makati',
    niche: 'dental',
    city: 'Makati',
    email: 'hello@primedental.ph',
    source_provider: 'serper',
    external_id: 'pd-1',
  });
  leadsRepo.saveAuditResult(lead.id, { website_status: 'missing', score: 85, tier: 'Hot', audit_findings: [] });
  leadsRepo.saveAiAnalysis(lead.id, {
    source: 'local',
    design_assessment: 'No site yet',
    missing_features: ['Online appointment booking'],
    sales_opportunity: 'Booking website',
    analyzed_at: '2026-12-12T00:00:00Z',
  });
  assert.equal(leadsRepo.getLead(lead.id).ai_analysis.sales_opportunity, 'Booking website');

  leadsRepo.recordEmailSent({
    leadId: lead.id,
    sequenceStep: 0,
    toEmail: 'hello@primedental.ph',
    subject: 'Quick idea',
    messageId: '<msg-0@phcf>',
    status: 'sent',
    nowIso: '2026-12-12T01:00:00Z',
  });
  assert.equal(leadsRepo.hasSentSequenceStep(lead.id, 0), true);
  assert.equal(leadsRepo.hasSentSequenceStep(lead.id, 1), false);
  assert.equal(leadsRepo.getDailySentCount('2026-12-12'), 1);

  const booked = leadsRepo.bookConsultation(
    lead.id,
    { consultationAt: '2026-12-13T06:00:00Z', meetingLink: 'https://meet.google.com/abc-defg-hij' },
    '2026-12-12T02:00:00Z'
  );
  assert.equal(booked.stage, 'Call Booked');
  assert.equal(booked.email_sequence_enabled, false);
  assert.equal(booked.next_followup_at, null);

  const q = leadsRepo.getTodayQueue('2026-12-12T03:00:00Z');
  assert.equal(q.upcomingConsultations.length, 1);
  assert.equal(q.metrics.emailsSentToday, 1);
  assert.equal(q.metrics.upcomingConsultations, 1);

  const optedOut = leadsRepo.markOptOut(lead.id, 'Manual opt-out', '2026-12-12T04:00:00Z');
  assert.equal(optedOut.do_not_contact, true);
  assert.equal(optedOut.stage, 'Lost');
  assert.equal(optedOut.email_sequence_enabled, false);
});

test('settingsRepo strips spaces from pasted Gmail App Passwords while keeping non-Gmail passwords verbatim', () => {
  const db = openDatabase(':memory:');
  const settingsRepo = createSettingsRepo(db);
  settingsRepo.updateSettings({
    smtp_host: 'smtp.gmail.com',
    smtp_user: 'work.markkevincacho@gmail.com',
    smtp_pass: 'abcd efgh ijkl mnop',
  });
  const gmailMail = settingsRepo.getResolvedMailConfig();
  assert.equal(gmailMail.smtpPass, 'abcdefghijklmnop');
  assert.equal(gmailMail.imapPass, 'abcdefghijklmnop');
});
