import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { openDatabase } from '../src/db/database.js';
import { createSettingsRepo } from '../src/db/settings-repo.js';
import { createCampaignsRepo } from '../src/db/campaigns-repo.js';
import { createLeadsRepo } from '../src/db/leads-repo.js';
import { APP_VERSION } from '../src/config/version.js';

test('openDatabase migrates v2.2 campaign intent_query and lead intent/pagespeed columns idempotently, persists savePageSpeedResult, and filters intent=actively_looking', () => {
  assert.equal(APP_VERSION, '2.2.0');

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'phcf-v22-mig-'));
  const dbPath = path.join(dir, 'v21.db');

  // Seed a v2.1-like database missing intent_query and v2.2 lead columns
  const legacy = new DatabaseSync(dbPath);
  legacy.exec(`
    CREATE TABLE campaigns (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      niche TEXT NOT NULL,
      locations_json TEXT NOT NULL,
      provider TEXT NOT NULL DEFAULT 'auto',
      min_rating REAL NOT NULL DEFAULT 0,
      min_reviews INTEGER NOT NULL DEFAULT 0,
      rated_only INTEGER NOT NULL DEFAULT 0,
      max_results_per_run INTEGER NOT NULL DEFAULT 20,
      max_api_calls_per_run INTEGER NOT NULL DEFAULT 3,
      schedule_enabled INTEGER NOT NULL DEFAULT 0,
      location_index INTEGER NOT NULL DEFAULT 0,
      page_offset INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'active',
      last_run_at TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
  `);
  legacy
    .prepare(
      `INSERT INTO campaigns (name, niche, locations_json, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?)`
    )
    .run('Existing Maps Campaign', 'salon', '["Makati"]', '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z');
  legacy.close();

  const db = openDatabase(dbPath);
  const settings = createSettingsRepo(db).getSettings();
  assert.equal(settings.pagespeed_api_key, '');

  const campaignsRepo = createCampaignsRepo(db);
  const migrated = campaignsRepo.listCampaigns()[0];
  assert.equal(migrated.intent_query, '');

  const intentCamp = campaignsRepo.createCampaign({
    name: 'PH CRM Intent',
    niche: 'local_service',
    locations: ['Makati'],
    provider: 'serper_web',
    intent_query: '  "custom CRM" developer  ',
  });
  assert.equal(intentCamp.intent_query, '"custom CRM" developer');

  const updatedCamp = campaignsRepo.updateCampaign(intentCamp.id, { intent_query: 'WordPress agency' });
  assert.equal(updatedCamp.intent_query, 'WordPress agency');

  const leadsRepo = createLeadsRepo(db);
  const intentLead = leadsRepo.upsertOrEnrichLead({
    name: 'Manila Growth Agency',
    niche: 'local_service',
    city: 'Makati',
    source_provider: 'serper_web',
    external_id: 'https://manilagrowth.ph/rfp',
    website_url: 'https://manilagrowth.ph',
    lead_intent: 'actively_looking',
    source_url: 'https://manilagrowth.ph/rfp',
    source_snippet: 'Looking for a PH developer to build a custom client portal.',
  }).lead;
  assert.equal(intentLead.lead_intent, 'actively_looking');
  assert.equal(intentLead.source_url, 'https://manilagrowth.ph/rfp');
  assert.match(intentLead.source_snippet, /custom client portal/);

  leadsRepo.upsertOrEnrichLead({
    name: 'Regular Makati Salon',
    niche: 'salon',
    city: 'Makati',
    source_provider: 'serper',
    external_id: 'serper:99',
    rating: 4.8,
    review_count: 50,
  });

  const onlyIntent = leadsRepo.listLeads({ intent: 'actively_looking' });
  assert.equal(onlyIntent.length, 1);
  assert.equal(onlyIntent[0].id, intentLead.id);

  const afterPs = leadsRepo.savePageSpeedResult(
    intentLead.id,
    {
      pagespeed_mobile: 32,
      pagespeed_seo: 58,
      score: 88,
      tier: 'Hot',
      audit_findings: [{ code: 'poor_mobile_pagespeed', label: 'Poor mobile speed (32/100)', points: 15, safe_for_outreach: true }],
    },
    '2026-12-12T04:00:00.000Z'
  );
  assert.equal(afterPs.pagespeed_mobile, 32);
  assert.equal(afterPs.pagespeed_seo, 58);
  assert.equal(afterPs.pagespeed_audited_at, '2026-12-12T04:00:00.000Z');
  assert.equal(afterPs.score, 88);
  assert.ok(afterPs.activities.some((a) => a.type === 'pagespeed_audit'));

  db.close();
  // Second open stays idempotent
  const db2 = openDatabase(dbPath);
  assert.equal(createLeadsRepo(db2).getLead(intentLead.id).pagespeed_mobile, 32);
  db2.close();
  fs.rmSync(dir, { recursive: true, force: true });
});
