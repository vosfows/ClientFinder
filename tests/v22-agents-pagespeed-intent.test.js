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
import { runCampaign } from '../src/services/campaign-runner.js';
import { resolveProvider } from '../src/providers/index.js';
import { discoverSerperWeb } from '../src/providers/serper-web.js';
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

test('discoverSerperWeb queries PH Google search, strips third-party host links from website_url while preserving source_url/snippet, and keeps company domains (Review Focus #1)', async () => {
  assert.equal(resolveProvider('serper_web', {}), 'serper_web');
  assert.equal(resolveProvider('auto', { serper_api_key: 'sk' }), 'serper');

  let capturedBody = null;
  const mockFetch = async (_url, opts) => {
    capturedBody = JSON.parse(opts.body);
    return new Response(
      JSON.stringify({
        organic: [
          {
            title: 'Looking for WordPress developer for agency — Reddit',
            link: 'https://www.reddit.com/r/phclassifieds/comments/abc/looking_for_wordpress_dev',
            snippet: 'Makati digital agency looking for a reliable WordPress dev this week.',
          },
          {
            title: 'Need custom CRM developer in BGC | Facebook',
            link: 'https://www.facebook.com/groups/phdevs/posts/12345',
            snippet: 'Clinic chain in BGC looking for custom CRM web developer.',
          },
          {
            title: 'RFP: Custom CRM Web Portal — Makati Agency PH',
            link: 'https://makatiagency.ph/rfp/custom-crm-developer',
            snippet: 'Makati Agency PH is seeking a freelance developer for a client portal.',
          },
        ],
      }),
      { status: 200, headers: { 'content-type': 'application/json' } }
    );
  };

  const res = await discoverSerperWeb({
    niche: 'local_service',
    location: 'Makati',
    intentQuery: '"custom CRM" OR "WordPress developer"',
    apiKey: 'sk-test',
    fetchImpl: mockFetch,
  });

  assert.equal(res.apiCallsUsed, 1);
  assert.equal(capturedBody.gl, 'ph');
  assert.equal(capturedBody.hl, 'en');
  assert.match(capturedBody.q, /"custom CRM" OR "WordPress developer"/);
  assert.match(capturedBody.q, /Makati/);
  assert.match(capturedBody.q, /Philippines/i);

  assert.equal(res.leads.length, 3);
  const [redditLead, fbLead, agencyLead] = res.leads;

  assert.equal(redditLead.lead_intent, 'actively_looking');
  assert.equal(redditLead.source_provider, 'serper_web');
  assert.equal(redditLead.website_url, null);
  assert.equal(redditLead.source_url, 'https://www.reddit.com/r/phclassifieds/comments/abc/looking_for_wordpress_dev');
  assert.match(redditLead.source_snippet, /WordPress dev/);

  assert.equal(fbLead.website_url, null);
  assert.equal(fbLead.facebook_url, 'https://www.facebook.com/groups/phdevs/posts/12345');
  assert.equal(fbLead.source_url, 'https://www.facebook.com/groups/phdevs/posts/12345');

  assert.equal(agencyLead.website_url, 'https://makatiagency.ph');
  assert.equal(agencyLead.source_url, 'https://makatiagency.ph/rfp/custom-crm-developer');
});

test('runCampaign shares serper quota for serper_web, stops at quota_serper, and fails fast when rated_only is enabled (Review Focus #4)', async () => {
  const db = openDatabase(':memory:');
  const settingsRepo = createSettingsRepo(db);
  const campaignsRepo = createCampaignsRepo(db);
  settingsRepo.updateSettings({ serper_api_key: 'sk-test', quota_serper: 1 });

  const intentCamp = campaignsRepo.createCampaign({
    name: 'PH Custom CRM Leads',
    niche: 'local_service',
    locations: ['Makati', 'BGC'],
    provider: 'serper_web',
    intent_query: '"looking for custom CRM developer"',
  });

  const mockFetch = async () =>
    new Response(
      JSON.stringify({
        organic: [
          {
            title: 'BGC Clinic Seeking CRM Dev',
            link: 'https://www.linkedin.com/posts/bgc-clinic-crm-123',
            snippet: 'We need a custom CRM web app for our PH clinic.',
          },
        ],
      }),
      { status: 200, headers: { 'content-type': 'application/json' } }
    );
  const mockAudit = async () => ({ websiteStatus: 'missing', extractedContacts: {} });

  const r1 = await runCampaign({
    campaignId: intentCamp.id,
    db,
    fetchImpl: mockFetch,
    auditImpl: mockAudit,
    nowIso: '2026-12-12T04:00:00Z',
  });
  assert.equal(r1.added, 1);
  assert.equal(r1.apiCallsUsed, 1);
  assert.equal(settingsRepo.getMonthlyUsage('serper', '2026-12'), 1);

  const r2 = await runCampaign({
    campaignId: intentCamp.id,
    db,
    fetchImpl: mockFetch,
    auditImpl: mockAudit,
    nowIso: '2026-12-12T05:00:00Z',
  });
  assert.equal(r2.status, 'quota_reached');
  assert.equal(r2.apiCallsUsed, 0);

  // rated_only + serper_web fails fast with 0 API calls and unchanged cursor
  const badCamp = campaignsRepo.createCampaign({
    name: 'Invalid Rated Intent',
    niche: 'local_service',
    locations: ['Makati', 'Cebu'],
    provider: 'serper_web',
    rated_only: true,
  });
  const r3 = await runCampaign({
    campaignId: badCamp.id,
    db,
    fetchImpl: async () => {
      throw new Error('should not call network');
    },
    auditImpl: mockAudit,
    nowIso: '2026-12-12T06:00:00Z',
  });
  assert.equal(r3.status, 'error');
  assert.equal(r3.apiCallsUsed, 0);
  assert.match(r3.errors[0] || '', /Web Intent/i);
  assert.equal(campaignsRepo.getCampaign(badCamp.id).location_index, 0);

  db.close();
});
