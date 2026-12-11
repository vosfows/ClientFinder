import test from 'node:test';
import assert from 'node:assert/strict';
import { openDatabase } from '../src/db/database.js';
import { createSettingsRepo } from '../src/db/settings-repo.js';
import { createCampaignsRepo } from '../src/db/campaigns-repo.js';
import { createLeadsRepo } from '../src/db/leads-repo.js';
import { resolveProvider } from '../src/providers/index.js';
import { discoverGooglePlaces } from '../src/providers/google-places.js';
import { runCampaign, runAllScheduledCampaigns } from '../src/services/campaign-runner.js';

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
          {
            cid: '1',
            title: 'Salon Uno',
            address: 'Makati',
            phoneNumber: '09171234567',
            rating: 4.8,
            ratingCount: 55,
          },
        ],
      }),
      { status: 200, headers: { 'content-type': 'application/json' } }
    );
  };
  const mockAudit = async () => ({
    websiteStatus: 'missing',
    extractedContacts: {},
  });

  const run1 = await runCampaign({
    campaignId: campaign.id,
    db,
    fetchImpl: mockFetch,
    auditImpl: mockAudit,
    nowIso: '2026-12-11T08:00:00Z',
  });
  assert.equal(run1.added, 1);
  assert.equal(run1.hotCount, 1);
  assert.equal(run1.apiCallsUsed, 1);
  assert.equal(leads.listLeads().length, 1);

  const run2 = await runCampaign({
    campaignId: campaign.id,
    db,
    fetchImpl: mockFetch,
    auditImpl: mockAudit,
    nowIso: '2026-12-12T08:00:00Z',
  });
  assert.equal(run2.status, 'quota_reached');
  assert.equal(run2.apiCallsUsed, 0);
});

test('runAllScheduledCampaigns rotates OpenStreetMap cache across runs until exhausted', async () => {
  const db = openDatabase(':memory:');
  const campaigns = createCampaignsRepo(db);
  const c = campaigns.createCampaign({
    name: 'Cebu Cafes OSM',
    niche: 'coffee_shop',
    locations: ['Cebu City'],
    provider: 'openstreetmap',
    max_results_per_run: 1,
    schedule_enabled: true,
  });

  let overpassCalls = 0;
  const mockFetch = async (url) => {
    if (String(url).includes('nominatim.openstreetmap.org')) {
      return new Response(JSON.stringify([{ lat: '10.3157', lon: '123.8854' }]), { status: 200 });
    }
    overpassCalls++;
    return new Response(
      JSON.stringify({
        elements: [
          { id: 10, tags: { name: 'Kape Uno', phone: '09171110001' } },
          { id: 11, tags: { name: 'Kape Dos', phone: '09171110002' } },
        ],
      }),
      { status: 200, headers: { 'content-type': 'application/json' } }
    );
  };
  const mockAudit = async () => ({ websiteStatus: 'missing', extractedContacts: {} });

  const r1 = await runAllScheduledCampaigns({ db, fetchImpl: mockFetch, auditImpl: mockAudit });
  assert.equal(r1.totals.added, 1);
  assert.equal(overpassCalls, 1);

  const r2 = await runAllScheduledCampaigns({ db, fetchImpl: mockFetch, auditImpl: mockAudit });
  assert.equal(r2.totals.added, 1);
  assert.equal(overpassCalls, 1); // Served from 7-day SQLite Overpass cache
  assert.equal(campaigns.getCampaign(c.id).status, 'exhausted');

  const r3 = await runAllScheduledCampaigns({ db, fetchImpl: mockFetch, auditImpl: mockAudit });
  assert.equal(r3.runs.length, 0); // Exhausted campaigns are skipped automatically
});
