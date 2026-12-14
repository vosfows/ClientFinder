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
import { runPageSpeedAudit } from '../src/audit/pagespeed.js';
import { auditWebsite } from '../src/audit/site-auditor.js';
import { scoreLead, mergePageSpeedFindings } from '../src/audit/scorer.js';
import { analyzeWebsiteWithAi } from '../src/audit/ai-analyzer.js';
import { generateOutreachPitches } from '../src/outreach/pitch-generator.js';
import { createAppServer } from '../src/server/server.js';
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

test('runPageSpeedAudit extracts clamped mobile/SEO scores with optional API key and handles HTTP 429 cleanly', async () => {
  const seenUrls = [];
  const okFetch = async (url) => {
    seenUrls.push(String(url));
    return new Response(
      JSON.stringify({
        lighthouseResult: {
          categories: {
            performance: { score: 0.324 },
            seo: { score: 0.58 },
          },
        },
      }),
      { status: 200, headers: { 'content-type': 'application/json' } }
    );
  };

  const withKey = await runPageSpeedAudit({
    url: 'https://glowsalon.ph',
    apiKey: 'ps-key-123',
    fetchImpl: okFetch,
    nowIso: '2026-12-12T04:15:00Z',
  });
  assert.equal(withKey.ok, true);
  assert.equal(withKey.mobileScore, 32);
  assert.equal(withKey.seoScore, 58);
  assert.equal(withKey.auditedAt, '2026-12-12T04:15:00Z');
  assert.match(seenUrls[0], /strategy=mobile/);
  assert.match(seenUrls[0], /key=ps-key-123/);

  const noKey = await runPageSpeedAudit({ url: 'https://glowsalon.ph', fetchImpl: okFetch });
  assert.equal(noKey.ok, true);
  assert.doesNotMatch(seenUrls[1], /[?&]key=/);

  const rateLimited = await runPageSpeedAudit({
    url: 'https://glowsalon.ph',
    fetchImpl: async () => new Response('Quota exceeded', { status: 429 }),
  });
  assert.equal(rateLimited.ok, false);
  assert.equal(rateLimited.status, 429);
  assert.match(rateLimited.error, /PageSpeed API key/i);
});

test('auditWebsite detects missing pricing and flags contactLinkBroken ONLY on verified 404/410, never on WAF 403, 405, or timeout (Review Focus #2)', async () => {
  // 1) Broken /contact (404) + no pricing cues
  const brokenFetch = async (url) => {
    if (String(url).endsWith('/contact')) {
      return new Response('Not Found', { status: 404, headers: { 'content-type': 'text/html' } });
    }
    return new Response(
      '<html><head><meta name="viewport" content="width=device-width"></head><body><h1>Glow Salon</h1><a href="/contact">Contact Us</a><p>Book now!</p></body></html>',
      { status: 200, headers: { 'content-type': 'text/html' } }
    );
  };
  const brokenAudit = await auditWebsite({ websiteUrl: 'https://glowsalon.ph', niche: 'salon', fetchImpl: brokenFetch });
  assert.equal(brokenAudit.inspection.hasPricing, false);
  assert.equal(brokenAudit.contactLinkBroken, true);
  assert.equal(brokenAudit.contactHttpStatus, 404);

  // 2) Homepage already has email + ₱ pricing; HEAD /contact returns 405 or 403 -> NEVER flagged broken
  for (const status of [403, 405, 429]) {
    const safeFetch = async (url) => {
      if (String(url).endsWith('/contact')) {
        return new Response('Blocked/Method Not Allowed', { status });
      }
      return new Response(
        '<html><head><meta name="viewport" content="width=device-width"></head><body><p>Haircut ₱450 — hello@glowsalon.ph</p><a href="/contact">Contact</a></body></html>',
        { status: 200, headers: { 'content-type': 'text/html' } }
      );
    };
    const safeAudit = await auditWebsite({ websiteUrl: 'https://glowsalon.ph', niche: 'salon', fetchImpl: safeFetch });
    assert.equal(safeAudit.inspection.hasPricing, true);
    assert.equal(safeAudit.contactLinkBroken, false, `HTTP ${status} must not be flagged as broken contact link`);
  }
});

test('scoreLead and mergePageSpeedFindings calibrate intent suppression, broken contact, missing pricing, recently opened, and idempotent PageSpeed round-trip on live & audit_blocked sites (Review Focus #1 & #3)', () => {
  // 1) Third-party actively_looking lead with website_url=null must NOT claim missing_website (+65)
  const intentWithContact = scoreLead({
    lead: { lead_intent: 'actively_looking', source_provider: 'serper_web', phone_raw: '09171234567' },
    auditResult: { websiteStatus: 'missing', extractedContacts: {} },
  });
  assert.equal(intentWithContact.audit_findings.some((f) => f.code === 'missing_website'), false);
  assert.equal(intentWithContact.audit_findings.some((f) => f.code === 'actively_looking' && f.points === 30), true);
  assert.equal(intentWithContact.score, 65);
  assert.equal(intentWithContact.tier, 'Hot');

  const intentNoContact = scoreLead({
    lead: { lead_intent: 'actively_looking', source_provider: 'serper_web' },
    auditResult: { websiteStatus: 'missing', extractedContacts: {} },
  });
  assert.equal(intentNoContact.score, 55);
  assert.equal(intentNoContact.tier, 'Warm');

  // 2) Newly opened PH business (1..4 reviews, rating >= 4.2) gets recently_opened (+10)
  const newlyOpened = scoreLead({
    lead: { source_provider: 'serper', rating: 4.9, review_count: 3, phone_raw: '09171234567' },
    auditResult: { websiteStatus: 'missing', extractedContacts: {} },
  });
  assert.equal(newlyOpened.audit_findings.some((f) => f.code === 'recently_opened' && f.points === 10), true);
  assert.equal(newlyOpened.score, 75);

  // 3) Live site with broken contact link (+15) and missing pricing (+8)
  const liveAudit = {
    websiteStatus: 'live',
    isHttps: true,
    isFreeSubdomain: false,
    isPdfOrFileOnly: false,
    contactLinkBroken: true,
    contactHttpStatus: 404,
    inspection: { hasViewport: true, isStaleCopyright: false, hasNicheCta: true, hasPricing: false },
    extractedContacts: { email: 'owner@salon.ph' },
  };
  const liveScored = scoreLead({ lead: { rating: 4.5, review_count: 25 }, auditResult: liveAudit });
  assert.equal(liveScored.audit_findings.some((f) => f.code === 'broken_contact_link' && f.points === 15), true);
  assert.equal(liveScored.audit_findings.some((f) => f.code === 'missing_pricing' && f.points === 8), true);
  assert.equal(liveScored.score, 38); // 15 + 8 + 15 vitality

  // 4) Idempotent PageSpeed merge + Re-Audit round-trip parity (live & audit_blocked)
  const merged1 = mergePageSpeedFindings({
    lead: { score: liveScored.score, tier: liveScored.tier, audit_findings: liveScored.audit_findings },
    mobileScore: 32,
    seoScore: 58,
  });
  assert.equal(merged1.score, 61); // 38 + 15 + 8
  const merged2 = mergePageSpeedFindings({
    lead: { score: merged1.score, tier: merged1.tier, audit_findings: merged1.audit_findings },
    mobileScore: 32,
    seoScore: 58,
  });
  assert.equal(merged2.score, 61, 'repeated PageSpeed run must not double-count points');

  const reauditedLive = scoreLead({
    lead: { rating: 4.5, review_count: 25, pagespeed_mobile: 32, pagespeed_seo: 58 },
    auditResult: liveAudit,
  });
  assert.equal(reauditedLive.score, merged1.score);

  const blockedBefore = scoreLead({
    lead: { rating: 4.8, review_count: 60, phone_raw: '09171234567' },
    auditResult: { websiteStatus: 'audit_blocked', extractedContacts: {} },
  });
  const blockedMerged = mergePageSpeedFindings({
    lead: { score: blockedBefore.score, tier: blockedBefore.tier, audit_findings: blockedBefore.audit_findings },
    mobileScore: 32,
    seoScore: 58,
  });
  const blockedReaudit = scoreLead({
    lead: { rating: 4.8, review_count: 60, phone_raw: '09171234567', pagespeed_mobile: 32, pagespeed_seo: 58 },
    auditResult: { websiteStatus: 'audit_blocked', extractedContacts: {} },
  });
  assert.equal(blockedReaudit.score, blockedMerged.score);
  assert.equal(blockedReaudit.tier, blockedMerged.tier);
});

test('ai-analyzer and pitch-generator output recommended_service and reference active web requests instead of missing Google Maps websites for actively_looking leads (Review Focus #1)', async () => {
  const lead = {
    name: 'Manila Digital Agency',
    niche: 'local_service',
    city: 'Makati',
    website_status: 'missing',
    lead_intent: 'actively_looking',
    source_url: 'https://www.reddit.com/r/phclassifieds/comments/xyz',
    source_snippet: 'Looking for a PH developer to build a custom CRM and WordPress revamp.',
    audit_findings: [
      { code: 'actively_looking', label: 'Actively looking for a web/CRM developer', points: 30, safe_for_outreach: true },
    ],
  };

  const analysis = await analyzeWebsiteWithAi({ lead, settings: {} });
  assert.ok(analysis.recommended_service && analysis.recommended_service.length > 10);
  assert.doesNotMatch(analysis.design_assessment, /no dedicated business website linked/i);

  const enPitch = await generateOutreachPitches({
    lead,
    sender: { sender_name: 'Mark Kevin', sender_email: 'markkevincacho@gmail.com', sender_phone: '09454675801' },
    language: 'english',
    settings: {},
  });
  assert.doesNotMatch(enPitch.email_body, /Google listing/i);
  assert.match(enPitch.email_body, /looking for|request|developer/i);

  const tlPitch = await generateOutreachPitches({
    lead,
    sender: { sender_name: 'Mark Kevin', sender_email: 'markkevincacho@gmail.com', sender_phone: '09454675801' },
    language: 'taglish',
    settings: {},
  });
  assert.doesNotMatch(tlPitch.email_body, /wala pa kayong sariling website/i);
  assert.match(tlPitch.email_body, /post|developer|project/i);
});

test('v2.2 API supports POST /api/leads/:id/pagespeed, rejects ineligible statuses, filters intent=actively_looking, exports v2.2 CSV columns, and masks pagespeed_api_key (Review Focus #3 & #5)', async () => {
  let psCalls = 0;
  const app = createAppServer({
    dbPath: ':memory:',
    auditImpl: async ({ websiteUrl }) => {
      if (!websiteUrl) return { websiteStatus: 'missing', extractedContacts: {} };
      if (websiteUrl.includes('blocked.ph')) return { websiteStatus: 'audit_blocked', extractedContacts: {} };
      if (websiteUrl.includes('pdf.ph')) return { websiteStatus: 'live', isPdfOrFileOnly: true, extractedContacts: {} };
      return {
        websiteStatus: 'live',
        finalUrl: websiteUrl,
        isHttps: true,
        isPdfOrFileOnly: false,
        inspection: { hasViewport: true, isStaleCopyright: false, hasNicheCta: true, hasPricing: true },
        extractedContacts: { email: 'owner@livebiz.ph' },
      };
    },
    pagespeedImpl: async ({ apiKey }) => {
      psCalls++;
      return { ok: true, mobileScore: 32, seoScore: 58, auditedAt: '2026-12-12T04:30:00Z', usedKey: Boolean(apiKey) };
    },
  });

  try {
    // 1) Masked pagespeed_api_key
    const saved = (
      await app.inject({
        method: 'PATCH',
        url: '/api/settings',
        body: { pagespeed_api_key: 'ps-secret-xyz' },
      })
    ).json();
    assert.equal(saved.settings.pagespeed_api_key, '');
    assert.equal(saved.settings.has_pagespeed_key, true);

    const cleared = (
      await app.inject({
        method: 'PATCH',
        url: '/api/settings',
        body: { clear_pagespeed_api_key: true },
      })
    ).json();
    assert.equal(cleared.settings.has_pagespeed_key, false);

    // 2) Missing and PDF-only leads rejected with 400
    const missingLead = (
      await app.inject({ method: 'POST', url: '/api/leads', body: { name: 'No Site Shop', niche: 'salon', city: 'Makati' } })
    ).json().lead;
    const missingPs = await app.inject({ method: 'POST', url: `/api/leads/${missingLead.id}/pagespeed`, body: {} });
    assert.equal(missingPs.status, 400);

    const pdfLead = (
      await app.inject({
        method: 'POST',
        url: '/api/leads',
        body: { name: 'PDF Menu Cafe', niche: 'coffee_shop', city: 'Makati', website_url: 'https://pdf.ph' },
      })
    ).json().lead;
    const pdfPs = await app.inject({ method: 'POST', url: `/api/leads/${pdfLead.id}/pagespeed`, body: {} });
    assert.equal(pdfPs.status, 400);

    // 3) Live site PageSpeed succeeds, updates score, and survives subsequent Re-Audit
    const liveLead = (
      await app.inject({
        method: 'POST',
        url: '/api/leads',
        body: { name: 'Live Salon PH', niche: 'salon', city: 'Makati', website_url: 'https://livebiz.ph' },
      })
    ).json().lead;
    const baseScore = liveLead.score;

    const psRes = await app.inject({ method: 'POST', url: `/api/leads/${liveLead.id}/pagespeed`, body: {} });
    assert.equal(psRes.status, 200);
    const psBody = psRes.json();
    assert.equal(psBody.lead.pagespeed_mobile, 32);
    assert.equal(psBody.lead.pagespeed_seo, 58);
    assert.equal(psBody.lead.score, baseScore + 23);

    const reaudited = (await app.inject({ method: 'POST', url: `/api/leads/${liveLead.id}/audit`, body: {} })).json().lead;
    assert.equal(reaudited.score, psBody.lead.score);
    assert.equal(reaudited.pagespeed_mobile, 32);

    // 4) audit_blocked site PageSpeed also survives Re-Audit
    const blockedLead = (
      await app.inject({
        method: 'POST',
        url: '/api/leads',
        body: { name: 'Blocked Clinic PH', niche: 'dental', city: 'Makati', website_url: 'https://blocked.ph', rating: 4.8, review_count: 60, phone_raw: '09171234567' },
      })
    ).json().lead;
    const blockedPs = (await app.inject({ method: 'POST', url: `/api/leads/${blockedLead.id}/pagespeed`, body: {} })).json().lead;
    assert.equal(blockedPs.pagespeed_mobile, 32);
    assert.equal(blockedPs.score, 43);
    const blockedReaudit = (await app.inject({ method: 'POST', url: `/api/leads/${blockedLead.id}/audit`, body: {} })).json().lead;
    assert.equal(blockedReaudit.score, 43);
    assert.equal(psCalls, 2);

    // 5) Intent filter + v2.2 CSV export columns
    const leadsRepo = createLeadsRepo(app.db);
    leadsRepo.upsertOrEnrichLead({
      name: 'Seeking CRM Corp',
      niche: 'local_service',
      city: 'BGC',
      source_provider: 'serper_web',
      external_id: 'https://seekingcrm.ph/rfp',
      lead_intent: 'actively_looking',
      source_url: 'https://seekingcrm.ph/rfp',
      source_snippet: 'Need custom CRM developer in PH.',
    });
    const intentFiltered = (await app.inject({ method: 'GET', url: '/api/leads?intent=actively_looking' })).json();
    assert.equal(intentFiltered.leads.length, 1);
    assert.equal(intentFiltered.leads[0].name, 'Seeking CRM Corp');

    const csv = (await app.inject({ method: 'GET', url: '/api/leads/export.csv' })).text();
    assert.match(csv, /lead_intent/);
    assert.match(csv, /source_url/);
    assert.match(csv, /pagespeed_mobile/);
    assert.match(csv, /pagespeed_seo/);
    assert.match(csv, /Seeking CRM Corp/);
  } finally {
    await app.close();
  }
});

test('v2.2 Minimal Bento UI wires PageSpeed gauges, Intent Source Card, Recommended Service, Actively Looking chip/filter, serper_web + intent_query, and masked pagespeed_api_key (Review Focus #5)', () => {
  const html = fs.readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');
  const css = fs.readFileSync(new URL('../public/styles.css', import.meta.url), 'utf8');
  const js = fs.readFileSync(new URL('../public/app.js', import.meta.url), 'utf8');

  for (const token of [
    'data-preset="actively_looking"',
    'filterIntent',
    'value="serper_web"',
    'name="intent_query"',
    'name="pagespeed_api_key"',
    'clear_pagespeed_api_key',
    'badgePageSpeed',
  ]) {
    assert.ok(html.includes(token), `index.html missing ${token}`);
  }

  for (const token of ['.pagespeed-gauges', '.ps-ring', '.ps-good', '.ps-mid', '.ps-poor', '.rec-service-box', '.intent-card']) {
    assert.ok(css.includes(token), `styles.css missing ${token}`);
  }

  for (const token of [
    'btnRunPageSpeed',
    'pagespeed-gauges',
    'recommended_service',
    'safeHref(lead.source_url)',
    'lead.source_snippet',
    'actively_looking',
    'filterIntent',
    'intent_query',
    'badgePageSpeed',
    '/pagespeed',
  ]) {
    assert.ok(js.includes(token), `app.js missing ${token}`);
  }

  const psBlock = js.slice(js.indexOf("getElementById('btnRunPageSpeed')"), js.indexOf("getElementById('btnRunPageSpeed')") + 900);
  assert.match(psBlock, /origHtml/, 'btnRunPageSpeed must snapshot origHtml');
  assert.match(psBlock, /btn\.innerHTML\s*=\s*origHtml/, 'btnRunPageSpeed must restore origHtml in finally');
});

test('Review Fix #1 (Critical): runPageSpeedAudit treats null Lighthouse scores as missing (ok:false), never 0/100', async () => {
  const nullScoreFetch = async () =>
    new Response(
      JSON.stringify({
        lighthouseResult: {
          runtimeError: { code: 'NO_FCP', message: 'The page did not paint any content.' },
          categories: {
            performance: { score: null },
            seo: { score: null },
          },
        },
      }),
      { status: 200, headers: { 'content-type': 'application/json' } }
    );

  const res = await runPageSpeedAudit({ url: 'https://blocked-waf.ph', fetchImpl: nullScoreFetch });
  assert.equal(res.ok, false);
  assert.equal(res.status, 502);
  assert.match(res.error, /did not paint|no Lighthouse/i);

  // Partial null (performance null, seo valid) must NOT coerce mobileScore to 0
  const partialNullFetch = async () =>
    new Response(
      JSON.stringify({
        lighthouseResult: {
          categories: {
            performance: { score: null },
            seo: { score: 0.85 },
          },
        },
      }),
      { status: 200, headers: { 'content-type': 'application/json' } }
    );
  const partial = await runPageSpeedAudit({ url: 'https://partial.ph', fetchImpl: partialNullFetch });
  assert.equal(partial.ok, true);
  assert.equal(partial.mobileScore, null);
  assert.equal(partial.seoScore, 85);
});

test('Review Fix #2 & #3: auditWebsite checks /contact even when /about appears first, never flags broken /about as broken contact, and follows up to 2 HEAD redirects', async () => {
  // Case A: /about is first in navbar and returns 200, /contact returns 301 -> /contact/ -> 404 (with homepage email so HEAD path runs)
  const navRedirectFetch = async (url, opts = {}) => {
    const u = String(url);
    if (u === 'https://salon-nav.ph' || u === 'https://salon-nav.ph/') {
      return new Response(
        '<html><head><meta name="viewport" content="width=device-width"></head><body><nav><a href="/about">About</a><a href="/contact">Contact</a></nav><p>Email: hello@salon-nav.ph · Rates ₱500</p></body></html>',
        { status: 200, headers: { 'content-type': 'text/html' } }
      );
    }
    if (u.endsWith('/about')) {
      return new Response('<html><body>About us</body></html>', { status: 200, headers: { 'content-type': 'text/html' } });
    }
    if (u.endsWith('/contact') && opts.method === 'HEAD') {
      return new Response('', { status: 301, headers: { location: '/contact/' } });
    }
    if (u.endsWith('/contact/') && opts.method === 'HEAD') {
      return new Response('', { status: 404 });
    }
    return new Response('Not found', { status: 404 });
  };
  const navAudit = await auditWebsite({ websiteUrl: 'https://salon-nav.ph', niche: 'salon', fetchImpl: navRedirectFetch });
  assert.equal(navAudit.websiteStatus, 'live');
  assert.equal(navAudit.contactLinkBroken, true);
  assert.equal(navAudit.contactHttpStatus, 404);

  // Case B: only /about link exists and returns 404 — must NOT flag contactLinkBroken
  const brokenAboutFetch = async (url) => {
    const u = String(url);
    if (u === 'https://about-only.ph' || u === 'https://about-only.ph/') {
      return new Response(
        '<html><head><meta name="viewport" content="width=device-width"></head><body><a href="/about">About Us</a><p>Prices ₱400</p></body></html>',
        { status: 200, headers: { 'content-type': 'text/html' } }
      );
    }
    return new Response('Not found', { status: 404 });
  };
  const aboutAudit = await auditWebsite({ websiteUrl: 'https://about-only.ph', niche: 'salon', fetchImpl: brokenAboutFetch });
  assert.equal(aboutAudit.websiteStatus, 'live');
  assert.equal(aboutAudit.contactLinkBroken, false);
});

test('Review Fix #4: pitch-generator and ai-analyzer never leak actively_looking or recently_opened into live-site defect copy', async () => {
  const activeLiveLead = {
    name: 'Makati Agency PH',
    niche: 'local_service',
    city: 'Makati',
    website_status: 'live',
    lead_intent: 'actively_looking',
    source_url: 'https://makatiagency.ph/rfp',
    source_snippet: 'Looking for a custom CRM developer.',
    audit_findings: [
      { code: 'actively_looking', label: 'Actively looking for a web/CRM developer', points: 30, safe_for_outreach: true },
      { code: 'missing_pricing', label: 'No visible service pricing or rates listed on homepage', points: 8, safe_for_outreach: true },
    ],
  };

  const activeAi = await analyzeWebsiteWithAi({ lead: activeLiveLead, settings: {} });
  assert.doesNotMatch(activeAi.design_assessment, /opportunities:.*actively looking/i);

  const activePitch = await generateOutreachPitches({
    lead: activeLiveLead,
    sender: { sender_name: 'Mark Kevin', sender_email: 'markkevincacho@gmail.com', sender_phone: '09454675801' },
    language: 'english',
    settings: {},
  });
  assert.doesNotMatch(activePitch.email_body, /noticed on your current site that actively looking/i);
  assert.match(activePitch.email_body, /public post|looking for a web\/CRM developer/i);

  const newShopLiveLead = {
    name: 'Fresh Cut Barbershop',
    niche: 'barbershop',
    city: 'BGC',
    website_status: 'live',
    rating: 4.9,
    review_count: 3,
    audit_findings: [
      { code: 'recently_opened', label: 'Recently opened / emerging business (4.9★ from 3 reviews)', points: 10, safe_for_outreach: true },
    ],
  };

  const newShopAi = await analyzeWebsiteWithAi({ lead: newShopLiveLead, settings: {} });
  assert.doesNotMatch(newShopAi.design_assessment, /recently opened/i);

  const newShopPitch = await generateOutreachPitches({
    lead: newShopLiveLead,
    sender: { sender_name: 'Mark Kevin', sender_email: 'markkevincacho@gmail.com', sender_phone: '09454675801' },
    language: 'english',
    settings: {},
  });
  assert.doesNotMatch(newShopPitch.email_body, /noticed on your current site that recently opened/i);
});

test('Review Fix #5 & #7: leads-repo clears stale final_url/pagespeed on website_url change or ineligible audit, and triggers needsReaudit on intent enrichment', () => {
  const db = openDatabase(':memory:');
  try {
    const leadsRepo = createLeadsRepo(db);
    const created = leadsRepo.upsertOrEnrichLead({
      name: 'Glow Studio PH',
      niche: 'salon',
      city: 'Makati',
      source_provider: 'serper',
      external_id: 'maps-glow-1',
      website_url: 'https://old-glow.ph',
      phone_raw: '09171234567',
      rating: 4.5,
      review_count: 25,
    });
    leadsRepo.saveAuditResult(created.lead.id, {
      website_status: 'live',
      final_url: 'https://old-glow.ph/home',
      score: 40,
      tier: 'Warm',
      audit_findings: [{ code: 'non_https', label: 'Not HTTPS', points: 25, safe_for_outreach: true }],
    });
    leadsRepo.savePageSpeedResult(created.lead.id, {
      pagespeed_mobile: 32,
      pagespeed_seo: 58,
      score: 63,
      tier: 'Warm',
      audit_findings: [
        { code: 'non_https', label: 'Not HTTPS', points: 25, safe_for_outreach: true },
        { code: 'poor_mobile_pagespeed', label: 'Poor mobile speed (32/100 on Google PageSpeed)', points: 15, safe_for_outreach: true },
      ],
    });

    // Updating website_url must clear stale final_url and pagespeed_*
    const urlChanged = leadsRepo.updateLead(created.lead.id, { website_url: 'https://new-glow.ph' });
    assert.equal(urlChanged.final_url, null);
    assert.equal(urlChanged.pagespeed_mobile, null);
    assert.equal(urlChanged.pagespeed_seo, null);
    assert.equal(urlChanged.pagespeed_audited_at, null);

    // Save PageSpeed again, then re-audit as unreachable -> must clear pagespeed_*
    leadsRepo.savePageSpeedResult(created.lead.id, {
      pagespeed_mobile: 40,
      pagespeed_seo: 60,
      score: 65,
      tier: 'Hot',
      audit_findings: [],
    });
    const nowDown = leadsRepo.saveAuditResult(created.lead.id, {
      website_status: 'unreachable',
      final_url: 'https://new-glow.ph',
      score: 75,
      tier: 'Hot',
      audit_findings: [{ code: 'unreachable_website', label: 'Down', points: 60, safe_for_outreach: true }],
    });
    assert.equal(nowDown.pagespeed_mobile, null);
    assert.equal(nowDown.pagespeed_seo, null);
    assert.equal(nowDown.pagespeed_audited_at, null);

    // Cross-provider serper_web enrichment on existing Maps lead must trigger needsReaudit
    const enriched = leadsRepo.upsertOrEnrichLead({
      name: 'Glow Studio PH',
      niche: 'salon',
      city: 'Makati',
      source_provider: 'serper_web',
      external_id: 'https://reddit.com/r/phclassifieds/glow',
      lead_intent: 'actively_looking',
      source_url: 'https://reddit.com/r/phclassifieds/glow',
      source_snippet: 'Need a website redesign for Glow Studio PH',
    });
    assert.equal(enriched.action, 'enriched');
    assert.equal(enriched.needsReaudit, true);
    assert.equal(enriched.lead.lead_intent, 'actively_looking');
  } finally {
    db.close();
  }
});

test('Review Fix #6: mergePageSpeedFindings does not drift after 100-score clamp and preserves 0-score disqualifiers', () => {
  // Clamped at 100 round-trip: live base (80 cap) + vitality (15) = 95 -> +23 PS = 100 -> +0 PS must return 95 (not 77)
  const highBaseLead = {
    website_status: 'live',
    rating: 4.5,
    review_count: 25,
    phone_raw: '09171234567',
    score: 95,
    audit_findings: [
      { code: 'non_https', label: 'No HTTPS', points: 25, safe_for_outreach: true },
      { code: 'no_mobile_viewport', label: 'No viewport', points: 25, safe_for_outreach: true },
      { code: 'free_subdomain', label: 'Free subdomain', points: 20, safe_for_outreach: true },
      { code: 'missing_niche_cta', label: 'No CTA', points: 15, safe_for_outreach: true },
      { code: 'high_vitality', label: 'Active business (4.5★ from 25 reviews)', points: 15, safe_for_outreach: true },
    ],
  };
  const poorRun = mergePageSpeedFindings({ lead: highBaseLead, mobileScore: 30, seoScore: 55 });
  assert.equal(poorRun.score, 100);
  const improvedRun = mergePageSpeedFindings({
    lead: { ...highBaseLead, score: poorRun.score, audit_findings: poorRun.audit_findings },
    mobileScore: 95,
    seoScore: 96,
  });
  assert.equal(improvedRun.score, 95);

  // Disqualified lead (score 0) must stay 0 / Skip even after PageSpeed
  const closedLead = {
    website_status: 'live',
    business_status: 'CLOSED_PERMANENTLY',
    score: 0,
    audit_findings: [
      { code: 'closed_permanently', label: 'Business marked permanently closed', points: 0, safe_for_outreach: false },
    ],
  };
  const closedMerged = mergePageSpeedFindings({ lead: closedLead, mobileScore: 25, seoScore: 40 });
  assert.equal(closedMerged.score, 0);
  assert.equal(closedMerged.tier, 'Skip');
});

test('Review Fix #8 & #9: serper-web parenthesizes custom OR queries for PH scope, and UI suppresses Bad Map Data warnings on Web Intent leads', async () => {
  let sentQ = '';
  await discoverSerperWeb({
    niche: 'local_service',
    location: 'Makati',
    intentQuery: '"looking for custom CRM developer" OR "WordPress developer"',
    apiKey: 'test-key',
    fetchImpl: async (_url, opts) => {
      sentQ = JSON.parse(opts.body).q;
      return new Response(JSON.stringify({ organic: [] }), { status: 200 });
    },
  });
  assert.match(sentQ, /^\("looking for custom CRM developer" OR "WordPress developer"\)\s+"Makati"\s+Philippines$/);

  const js = fs.readFileSync(new URL('../public/app.js', import.meta.url), 'utf8');
  const geoBadgeBlock = js.slice(js.indexOf('function geoBadge('), js.indexOf('function geoBadge(') + 450);
  assert.match(geoBadgeBlock, /serper_web/, 'geoBadge must suppress Maps warnings for serper_web leads without Maps URL');
  const drawerAlertBlock = js.slice(js.indexOf("lead.geo_accuracy === 'bad'") - 160, js.indexOf("lead.geo_accuracy === 'bad'") + 260);
  assert.match(drawerAlertBlock, /serper_web/, 'Lead drawer alert banner must suppress Maps-pin danger alert for serper_web leads without Maps URL');
});
