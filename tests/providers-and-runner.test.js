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

test('discoverOpenStreetMap combines landline phone and contact:mobile so PH mobile is preserved', async () => {
  const { discoverOpenStreetMap } = await import('../src/providers/openstreetmap.js');
  const { normalizePhPhone } = await import('../src/utils/ph-phone.js');
  const mockFetch = async (url) => {
    if (String(url).includes('nominatim')) return new Response(JSON.stringify([{ lat: '14.55', lon: '121.02' }]), { status: 200 });
    return new Response(
      JSON.stringify({
        elements: [
          {
            id: 77,
            tags: { name: 'Studio Luxe', phone: '(02) 8123-4567', 'contact:mobile': '0917-999-8877' },
          },
        ],
      }),
      { status: 200 }
    );
  };
  const res = await discoverOpenStreetMap({ niche: 'salon', location: 'Makati', fetchImpl: mockFetch });
  const parsed = normalizePhPhone(res.leads[0].phone_raw);
  assert.equal(parsed.isMobile, true);
  assert.equal(parsed.e164, '+639179998877');
});

test('discoverGooglePlaces preserves page-1 leads and apiCallsUsed if page 2 fails', async () => {
  let page = 0;
  const mockFetch = async () => {
    page++;
    if (page === 1) {
      return new Response(
        JSON.stringify({
          places: [{ id: 'gp1', displayName: { text: 'Clinic One' }, rating: 4.9, userRatingCount: 70 }],
          nextPageToken: 'tok-2',
        }),
        { status: 200 }
      );
    }
    return new Response('rate limited', { status: 429 });
  };
  const res = await discoverGooglePlaces({
    niche: 'dental',
    location: 'Makati',
    maxResults: 20,
    maxPages: 3,
    apiKey: 'gk',
    fetchImpl: mockFetch,
  });
  assert.equal(res.apiCallsUsed, 1);
  assert.equal(res.leads.length, 1);
  assert.equal(res.leads[0].name, 'Clinic One');
  assert.match(res.partialError || '', /429/);
});

test('runCampaign saves all leads from an already-paid API page instead of discarding tail leads', async () => {
  const db = openDatabase(':memory:');
  const settings = createSettingsRepo(db);
  const campaigns = createCampaignsRepo(db);
  const leads = createLeadsRepo(db);
  settings.updateSettings({ serper_api_key: 'sk' });

  const c = campaigns.createCampaign({
    name: 'Small Target Run',
    niche: 'salon',
    locations: ['Makati'],
    provider: 'serper',
    max_results_per_run: 2,
    max_api_calls_per_run: 1,
  });

  const mockFetch = async (url) => {
    if (String(url).includes('nominatim')) return new Response(JSON.stringify([{ lat: '14.55', lon: '121.02' }]), { status: 200 });
    return new Response(
      JSON.stringify({
        places: [
          { cid: '1', title: 'Salon 1', phoneNumber: '09170000001' },
          { cid: '2', title: 'Salon 2', phoneNumber: '09170000002' },
          { cid: '3', title: 'Salon 3', phoneNumber: '09170000003' },
        ],
      }),
      { status: 200 }
    );
  };
  const run = await runCampaign({
    campaignId: c.id,
    db,
    fetchImpl: mockFetch,
    auditImpl: async () => ({ websiteStatus: 'missing', extractedContacts: {} }),
  });
  assert.equal(run.added, 3);
  assert.equal(leads.listLeads().length, 3);
});

test('discoverOpenStreetMap fails over to secondary Overpass mirror when primary returns HTTP 502', async () => {
  const { discoverOpenStreetMap } = await import('../src/providers/openstreetmap.js');
  const seenOverpassUrls = [];
  const mockFetch = async (url) => {
    const s = String(url);
    if (s.includes('nominatim.openstreetmap.org')) {
      return new Response(JSON.stringify([{ lat: '14.55', lon: '121.02' }]), { status: 200 });
    }
    seenOverpassUrls.push(s);
    if (seenOverpassUrls.length === 1) {
      return new Response('Bad Gateway', { status: 502 });
    }
    return new Response(
      JSON.stringify({ elements: [{ id: 201, tags: { name: 'Mirror Salon Makati', phone: '09171112233' } }] }),
      { status: 200, headers: { 'content-type': 'application/json' } }
    );
  };
  const res = await discoverOpenStreetMap({ niche: 'salon', location: 'Makati', fetchImpl: mockFetch });
  assert.equal(seenOverpassUrls.length, 2);
  assert.equal(res.leads.length, 1);
  assert.equal(res.leads[0].name, 'Mirror Salon Makati');
});

test('discoverOpenStreetMap falls back to Nominatim POI search when all Overpass mirrors fail', async () => {
  const { discoverOpenStreetMap } = await import('../src/providers/openstreetmap.js');
  const mockFetch = async (url) => {
    const s = String(url);
    if (s.includes('nominatim.openstreetmap.org') && s.includes('extratags=1')) {
      return new Response(
        JSON.stringify([
          {
            osm_id: 9001,
            osm_type: 'node',
            name: 'Fallback Hair Studio',
            display_name: 'Fallback Hair Studio, Legazpi Village, Makati, Metro Manila',
            lat: '14.553',
            lon: '121.018',
            address: { city: 'Makati', road: 'Rada St' },
            extratags: { phone: '09178887766', 'contact:facebook': 'https://facebook.com/fallbackhair' },
          },
        ]),
        { status: 200, headers: { 'content-type': 'application/json' } }
      );
    }
    if (s.includes('nominatim.openstreetmap.org')) {
      return new Response(JSON.stringify([{ lat: '14.55', lon: '121.02' }]), { status: 200 });
    }
    return new Response('Bad Gateway', { status: 502 });
  };
  const res = await discoverOpenStreetMap({ niche: 'salon', location: 'Makati', fetchImpl: mockFetch });
  assert.equal(res.leads.length, 1);
  assert.equal(res.leads[0].name, 'Fallback Hair Studio');
  assert.equal(res.leads[0].phone_raw, '09178887766');
  assert.equal(res.leads[0].facebook_url, 'https://facebook.com/fallbackhair');
});

test('discoverOpenStreetMap falls back to Photon + OSM v0.6 node enrichment on Overpass 502 and filters generic names', async () => {
  const { discoverOpenStreetMap } = await import('../src/providers/openstreetmap.js');
  const mockFetch = async (url) => {
    const s = String(url);
    if (s.includes('nominatim.openstreetmap.org')) {
      return new Response(JSON.stringify([{ lat: '14.5568', lon: '121.0211' }]), { status: 200 });
    }
    if (s.includes('photon.komoot.io')) {
      return new Response(
        JSON.stringify({
          features: [
            {
              geometry: { coordinates: [121.02, 14.55] },
              properties: { osm_type: 'N', osm_id: 1001, name: 'SALON', city: 'Makati' },
            },
            {
              geometry: { coordinates: [121.021, 14.556] },
              properties: { osm_type: 'N', osm_id: 1002, name: 'Myxcutz Salon', street: 'Ayala Ave', city: 'Makati' },
            },
          ],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      );
    }
    if (s.includes('api.openstreetmap.org/api/0.6/nodes.json')) {
      return new Response(
        JSON.stringify({
          elements: [
            {
              id: 1002,
              lat: 14.556,
              lon: 121.021,
              tags: { name: 'Myxcutz Salon', shop: 'hairdresser', phone: '09175551234', 'contact:facebook': 'https://facebook.com/myxcutz' },
            },
          ],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      );
    }
    return new Response('Bad Gateway', { status: 502 });
  };

  const res = await discoverOpenStreetMap({ niche: 'salon', location: 'Makati', fetchImpl: mockFetch });
  assert.equal(res.leads.length, 1);
  assert.equal(res.leads[0].name, 'Myxcutz Salon');
  assert.equal(res.leads[0].phone_raw, '09175551234');
  assert.equal(res.leads[0].facebook_url, 'https://facebook.com/myxcutz');
});
