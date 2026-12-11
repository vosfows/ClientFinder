import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { openDatabase } from '../src/db/database.js';
import { createLeadsRepo } from '../src/db/leads-repo.js';
import { createCampaignsRepo } from '../src/db/campaigns-repo.js';
import { createSettingsRepo } from '../src/db/settings-repo.js';
import { runCampaign } from '../src/services/campaign-runner.js';
import { DatabaseSync } from 'node:sqlite';
import { createAppServer } from '../src/server/server.js';
import { buildMapsSearchUrl, isCoordinateOnlyMapsUrl } from '../src/utils/maps-link.js';
import { discoverOpenStreetMap } from '../src/providers/openstreetmap.js';
import {
  classifyGeoAccuracy,
  extractPlaceFromBoundary,
  isBoundaryNoise,
  isValidPhCoordinate,
  parseLatLngFromMapsUrl,
  sanitizeCityName,
  stripBoundarySegments,
} from '../src/audit/geo-accuracy.js';
import { classifyBusinessState, isClosedState, businessStateLabel } from '../src/audit/business-status.js';

test('classifyGeoAccuracy rejects closed, pinless, and out-of-country Maps records', () => {
  const closed = classifyGeoAccuracy({
    lat: 14.5,
    lng: 121.0,
    city: 'Makati',
    address: '123 Ayala Ave',
    businessStatus: 'CLOSED_PERMANENTLY',
  });
  assert.equal(closed.level, 'bad');
  assert.match(closed.reasons[0], /CLOSED_PERMANENTLY/);

  const pinless = classifyGeoAccuracy({ city: 'Makati', address: '123 Ayala Ave' });
  assert.equal(pinless.level, 'bad');
  assert.match(pinless.reasons[0], /No usable Philippine coordinates/);

  const abroad = classifyGeoAccuracy({ lat: 51.5, lng: -0.12, city: 'London', address: '10 Downing St' });
  assert.equal(abroad.level, 'bad');

  // A Google Maps URL is enough to recover the pin when the provider omitted it
  const fromUrl = classifyGeoAccuracy({
    city: 'Makati',
    address: '123 Ayala Ave',
    mapsUrl: 'https://www.google.com/maps/search/?api=1&query=14.5547,121.0244',
  });
  assert.equal(fromUrl.level, 'ok');
});

test('classifyGeoAccuracy flags OSM boundary labels and city-only addresses as rough', () => {
  const boundary = classifyGeoAccuracy({
    lat: 14.5299,
    lng: 121.0716,
    city: "Delineation of Pateros' Boundary Claim",
    address: 'J. P. Rizal Extension, Delineation of Pateros\' Boundary Claim',
  });
  assert.equal(boundary.level, 'rough');
  assert.match(boundary.reasons.join(' '), /boundary description/);

  const cityOnly = classifyGeoAccuracy({ lat: 14.5176, lng: 121.0509, city: 'Taguig', address: 'Taguig' });
  assert.equal(cityOnly.level, 'rough');
  assert.match(cityOnly.reasons.join(' '), /repeats the city name/);

  const noStreet = classifyGeoAccuracy({ lat: 14.5176, lng: 121.0509, city: 'Taguig', address: '' });
  assert.equal(noStreet.level, 'rough');

  const clean = classifyGeoAccuracy({
    lat: 14.5176,
    lng: 121.0509,
    city: 'Taguig',
    address: '32 M. L. Quezon St, Poblacion',
  });
  assert.equal(clean.level, 'ok');
  assert.deepEqual(clean.reasons, []);
});

test('sanitizeCityName and stripBoundarySegments remove OSM boundary noise', () => {
  assert.equal(isBoundaryNoise("Delineation of Pateros' Boundary Claim"), true);
  assert.equal(isBoundaryNoise('Taguig'), false);
  assert.equal(extractPlaceFromBoundary("Delineation of Pateros' Boundary Claim"), 'Pateros');
  assert.equal(extractPlaceFromBoundary('Taguig'), '');
  assert.equal(sanitizeCityName("Delineation of Pateros' Boundary Claim", 'Pateros'), 'Pateros');
  assert.equal(sanitizeCityName("Delineation of Pateros' Boundary Claim", ''), 'Pateros');
  assert.equal(sanitizeCityName('Taguig', 'Pateros'), 'Taguig');
  assert.equal(sanitizeCityName('', 'Taguig'), 'Taguig');
  assert.equal(
    stripBoundarySegments("J. P. Rizal Extension, Delineation of Pateros' Boundary Claim, Pateros"),
    'J. P. Rizal Extension, Pateros'
  );
});

test('parseLatLngFromMapsUrl handles search, @, and !3d!4d URL shapes', () => {
  assert.deepEqual(parseLatLngFromMapsUrl('https://www.google.com/maps/search/?api=1&query=14.5547,121.0244'), {
    lat: 14.5547,
    lng: 121.0244,
  });
  assert.deepEqual(parseLatLngFromMapsUrl('https://www.google.com/maps/@14.5547,121.0244,17z'), {
    lat: 14.5547,
    lng: 121.0244,
  });
  assert.deepEqual(parseLatLngFromMapsUrl('https://www.google.com/maps/place/X/data=!3d14.5547!4d121.0244'), {
    lat: 14.5547,
    lng: 121.0244,
  });
  assert.equal(parseLatLngFromMapsUrl('https://maps.google.com/?cid=123'), null);
  assert.equal(isValidPhCoordinate(14.5547, 121.0244), true);
  assert.equal(isValidPhCoordinate(0, 0), false);
});

test('Maps and geo filters separate rated/no-website leads from accurate pins', () => {
  const db = openDatabase(':memory:');
  const leads = createLeadsRepo(db);

  const ratedNoSite = leads.upsertOrEnrichLead({
    name: 'Taguig Fade Studio',
    niche: 'barbershop',
    city: 'Taguig',
    address: 'Taguig',
    source_provider: 'serper',
    external_id: 'serper:100',
    rating: 4.6,
    review_count: 40,
    website_url: null,
    geo_lat: 14.5176,
    geo_lng: 121.0509,
    google_maps_url: 'https://maps.google.com/?cid=100',
  }).lead;
  assert.equal(ratedNoSite.geo_accuracy, 'rough');

  const ratedWithSite = leads.upsertOrEnrichLead({
    name: 'BGC Barbers',
    niche: 'barbershop',
    city: 'Taguig',
    address: '32 M. L. Quezon St, Poblacion',
    source_provider: 'serper',
    external_id: 'serper:101',
    rating: 4.9,
    review_count: 210,
    website_url: 'https://bgcbarbers.ph',
    geo_lat: 14.5512,
    geo_lng: 121.0488,
    google_maps_url: 'https://maps.google.com/?cid=101',
  }).lead;
  assert.equal(ratedWithSite.geo_accuracy, 'ok');

  const closed = leads.upsertOrEnrichLead({
    name: 'Closed Cuts',
    niche: 'barbershop',
    city: 'Pateros',
    address: '7 A. Luna St',
    source_provider: 'serper',
    external_id: 'serper:102',
    rating: 4.1,
    review_count: 12,
    business_status: 'CLOSED_PERMANENTLY',
    geo_lat: 14.5299,
    geo_lng: 121.0716,
    google_maps_url: 'https://maps.google.com/?cid=102',
  }).lead;
  assert.equal(closed.geo_accuracy, 'bad');

  const unrated = leads.upsertOrEnrichLead({
    name: 'OSM Corner Salon',
    niche: 'salon',
    city: 'Taguig',
    address: '5 Mabini St',
    source_provider: 'openstreetmap',
    external_id: 'osm:node:9',
    geo_lat: 14.53,
    geo_lng: 121.06,
    google_maps_url: 'https://www.google.com/maps/search/?api=1&query=14.53,121.06',
  }).lead;
  assert.equal(unrated.rating, null);

  const ratedNoSiteIds = leads.listLeads({ maps: 'rated_no_site' }).map((l) => l.id).sort((a, b) => a - b);
  assert.deepEqual(ratedNoSiteIds, [ratedNoSite.id, closed.id].sort((a, b) => a - b));

  const ratedIds = leads.listLeads({ maps: 'rated' }).map((l) => l.id);
  assert.equal(ratedIds.length, 3);
  assert.ok(!ratedIds.includes(unrated.id));

  const roughIds = leads.listLeads({ geo: 'rough' }).map((l) => l.id);
  assert.deepEqual(roughIds, [ratedNoSite.id]);

  const badIds = leads.listLeads({ geo: 'bad' }).map((l) => l.id);
  assert.deepEqual(badIds, [closed.id]);

  const combined = leads.listLeads({ maps: 'rated_no_site', geo: 'bad' }).map((l) => l.id);
  assert.deepEqual(combined, [closed.id]);

  db.close();
});

test('openDatabase backfills geo_accuracy for leads written before the geo columns existed', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'phcf-geo-'));
  const dbPath = path.join(dir, 'leads.db');

  const first = openDatabase(dbPath);
  first
    .prepare(
      `INSERT INTO leads (name, name_normalized, niche, city, city_normalized, address, source_provider,
        created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      "Pateros Glow",
      'pateros glow',
      'salon',
      "Delineation of Pateros' Boundary Claim",
      'pateros glow',
      "Delineation of Pateros' Boundary Claim",
      'openstreetmap',
      '2026-01-01T00:00:00.000Z',
      '2026-01-01T00:00:00.000Z'
    );
  first.close();

  const reopened = openDatabase(dbPath);
  const row = reopened.prepare('SELECT geo_accuracy, geo_accuracy_reason FROM leads').get();
  assert.equal(row.geo_accuracy, 'bad');
  assert.match(row.geo_accuracy_reason, /coordinates/);
  reopened.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

test('buildMapsSearchUrl targets the store card, not a bare pin', () => {
  const url = buildMapsSearchUrl({
    name: "David's Salon",
    address: '32 M. L. Quezon St, Poblacion',
    city: 'Taguig',
    lat: 14.5176,
    lng: 121.0509,
  });
  assert.match(url, /^https:\/\/www\.google\.com\/maps\/search\/\?api=1&query=/);
  assert.match(decodeURIComponent(url), /David's Salon, 32 M\. L\. Quezon St, Poblacion, Philippines/);
  assert.equal(isCoordinateOnlyMapsUrl(url), false);

  const cityOnly = buildMapsSearchUrl({ name: 'Cre8 Salon', city: 'Taguig', lat: 1, lng: 2 });
  assert.match(decodeURIComponent(cityOnly), /Cre8 Salon, Taguig, Philippines/);

  const noName = buildMapsSearchUrl({ city: 'Taguig', lat: 14.5176, lng: 121.0509 });
  assert.equal(noName, 'https://www.google.com/maps/search/?api=1&query=14.5176,121.0509');
  assert.equal(isCoordinateOnlyMapsUrl(noName), true);
  assert.equal(isCoordinateOnlyMapsUrl('https://maps.google.com/?cid=123'), false);
});

test('discoverOpenStreetMap emits a store-name Maps link instead of a coordinate search', async () => {
  const mockFetch = async (url) => {
    if (String(url).includes('nominatim')) return new Response(JSON.stringify([{ lat: '14.55', lon: '121.02' }]), { status: 200 });
    return new Response(
      JSON.stringify({
        elements: [
          {
            id: 91,
            lat: 14.5547,
            lon: 121.0244,
            tags: { name: 'Studio Luxe', 'addr:city': 'Makati', 'addr:street': 'Ayala Ave', 'addr:housenumber': '12' },
          },
        ],
      }),
      { status: 200 }
    );
  };

  const res = await discoverOpenStreetMap({ niche: 'salon', location: 'Makati', fetchImpl: mockFetch });
  const lead = res.leads[0];
  assert.equal(isCoordinateOnlyMapsUrl(lead.google_maps_url), false);
  const decoded = decodeURIComponent(lead.google_maps_url);
  assert.match(decoded, /Studio Luxe/);
  assert.match(decoded, /Makati/);
  assert.equal(lead.geo_lat, 14.5547);
  assert.equal(lead.geo_lng, 121.0244);
});

test('openDatabase rewrites legacy coordinate-only Maps links to store-name search and keeps the pin', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'phcf-maps-'));
  const dbPath = path.join(dir, 'leads.db');

  const first = openDatabase(dbPath);
  first
    .prepare(
      `INSERT INTO leads (name, name_normalized, niche, city, city_normalized, address, source_provider,
        google_maps_url, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      'Glow Studio Salon',
      'glow studio salon',
      'salon',
      'Taguig',
      'taguig',
      'Taguig',
      'openstreetmap',
      'https://www.google.com/maps/search/?api=1&query=14.5299,121.0716',
      '2026-01-01T00:00:00.000Z',
      '2026-01-01T00:00:00.000Z'
    );
  first.close();

  const reopened = openDatabase(dbPath);
  const row = reopened.prepare('SELECT google_maps_url, geo_lat, geo_lng FROM leads').get();
  assert.equal(isCoordinateOnlyMapsUrl(row.google_maps_url), false);
  assert.match(decodeURIComponent(row.google_maps_url), /Glow Studio Salon, Taguig, Philippines/);
  assert.equal(row.geo_lat, 14.5299);
  assert.equal(row.geo_lng, 121.0716);
  reopened.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

test('openDatabase rewrites name-based Maps links that still embed a boundary description', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'phcf-mapsjunk-'));
  const dbPath = path.join(dir, 'leads.db');

  const first = openDatabase(dbPath);
  first
    .prepare(
      `INSERT INTO leads (name, name_normalized, niche, city, city_normalized, address, source_provider,
        google_maps_url, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      'Bellegente Salone de Natalie',
      'bellegente salone de natalie',
      'salon',
      'Taguig',
      'taguig',
      '5 Mabini St',
      'openstreetmap',
      `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(
        "Bellegente Salone de Natalie, Delineation of Pateros' Boundary Claim, Philippines"
      )}`,
      '2026-01-01T00:00:00.000Z',
      '2026-01-01T00:00:00.000Z'
    );
  first.close();

  const reopened = openDatabase(dbPath);
  const row = reopened.prepare('SELECT google_maps_url FROM leads').get();
  const decoded = decodeURIComponent(row.google_maps_url);
  assert.doesNotMatch(decoded, /boundary|delineation/i);
  assert.match(decoded, /Bellegente Salone de Natalie, 5 Mabini St, Philippines/);
  reopened.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

test('classifyBusinessState normalizes Google enums and Serper status labels', () => {
  assert.equal(classifyBusinessState('CLOSED_PERMANENTLY'), 'permanently_closed');
  assert.equal(classifyBusinessState('CLOSED_TEMPORARILY'), 'temporarily_closed');
  assert.equal(classifyBusinessState('OPERATIONAL'), 'operational');
  assert.equal(classifyBusinessState('Permanently closed'), 'permanently_closed');
  assert.equal(classifyBusinessState('Temporarily closed'), 'temporarily_closed');
  assert.equal(classifyBusinessState('Open'), 'operational');
  assert.equal(classifyBusinessState(''), 'unknown');
  assert.equal(classifyBusinessState(null), 'unknown');
  assert.equal(isClosedState('temporarily_closed'), true);
  assert.equal(isClosedState('operational'), false);
  assert.equal(businessStateLabel('permanently_closed'), 'Permanently Closed');
});

test('status filter splits operating stores from temporarily and permanently closed', () => {
  const db = openDatabase(':memory:');
  const leads = createLeadsRepo(db);

  const base = {
    niche: 'salon',
    city: 'Cebu City',
    address: '12 Osmena Blvd',
    source_provider: 'serper',
    geo_lat: 10.3157,
    geo_lng: 123.8854,
    google_maps_url: 'https://maps.google.com/?cid=900',
  };

  const open = leads.upsertOrEnrichLead({ ...base, name: 'Open Salon', external_id: 's:1', business_status: 'OPERATIONAL', rating: 4.5, review_count: 12, email: 'open@example.ph' }).lead;
  const temp = leads.upsertOrEnrichLead({ ...base, name: 'Paused Salon', external_id: 's:2', business_status: 'CLOSED_TEMPORARILY' }).lead;
  const perm = leads.upsertOrEnrichLead({ ...base, name: 'Gone Salon', external_id: 's:3', business_status: 'CLOSED_PERMANENTLY' }).lead;
  const unknown = leads.upsertOrEnrichLead({ ...base, name: 'Unknown Salon', external_id: 's:4' }).lead;

  assert.equal(open.business_state, 'operational');
  assert.equal(temp.business_state, 'temporarily_closed');
  assert.equal(perm.business_state, 'permanently_closed');
  assert.equal(unknown.business_state, 'unknown');

  assert.deepEqual(leads.listLeads({ status: 'open' }).map((l) => l.id), [open.id]);
  assert.deepEqual(leads.listLeads({ status: 'temporarily_closed' }).map((l) => l.id), [temp.id]);
  assert.deepEqual(leads.listLeads({ status: 'permanently_closed' }).map((l) => l.id), [perm.id]);

  const closedIds = leads.listLeads({ status: 'closed' }).map((l) => l.id).sort((a, b) => a - b);
  assert.deepEqual(closedIds, [temp.id, perm.id].sort((a, b) => a - b));

  // Auto-send never mails a store the listing says is closed
  const autoIds = leads.listAutoInitialCandidates(20).map((l) => l.id);
  assert.ok(!autoIds.includes(temp.id));
  assert.ok(!autoIds.includes(perm.id));

  // A later enrichment that reports the shop operational clears the closed flag
  const reopened = leads.upsertOrEnrichLead({ ...base, name: 'Paused Salon', external_id: 's:2', business_status: 'OPERATIONAL' }).lead;
  assert.equal(reopened.business_state, 'operational');

  db.close();
});

test('openDatabase backfills business_state for leads stored before the column existed', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'phcf-status-'));
  const dbPath = path.join(dir, 'leads.db');

  const first = openDatabase(dbPath);
  first
    .prepare(
      `INSERT INTO leads (name, name_normalized, niche, city, city_normalized, address, source_provider,
        business_status, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      'Shuttered Salon',
      'shuttered salon',
      'salon',
      'Cebu City',
      'cebu city',
      '12 Osmena Blvd',
      'serper',
      'CLOSED_PERMANENTLY',
      '2026-01-01T00:00:00.000Z',
      '2026-01-01T00:00:00.000Z'
    );
  first.close();

  const reopened = openDatabase(dbPath);
  const row = reopened.prepare('SELECT business_state FROM leads').get();
  assert.equal(row.business_state, 'permanently_closed');
  reopened.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

test('API exposes maps/geo filters on /api/leads and geo columns in CSV export', async () => {
  const app = createAppServer({ dbPath: ':memory:', auditImpl: async () => ({ websiteStatus: 'missing', extractedContacts: {} }) });

  try {
    const created = (
      await app.inject({
        method: 'POST',
        url: '/api/leads',
        headers: { 'content-type': 'application/json' },
        body: { name: 'Rated No Site Barbers', niche: 'barbershop', city: 'Cebu City' },
      })
    ).json();

    // Manual creates carry no Maps record, so seed the rating and pin directly
    app.db
      .prepare('UPDATE leads SET rating = ?, review_count = ?, geo_lat = ?, geo_lng = ?, geo_accuracy = ?, geo_accuracy_reason = ? WHERE id = ?')
      .run(4.4, 25, 10.3157, 123.8854, 'rough', 'Address repeats the city name, no street or barangay', created.lead.id);

    const filtered = (await app.inject({ method: 'GET', url: '/api/leads?maps=rated_no_site&geo=rough' })).json();
    assert.equal(filtered.leads.length, 1);
    assert.equal(filtered.leads[0].name, 'Rated No Site Barbers');
    assert.equal(filtered.leads[0].geo_accuracy, 'rough');

    const none = (await app.inject({ method: 'GET', url: '/api/leads?maps=rated&geo=ok' })).json();
    assert.equal(none.leads.length, 0);

    const csv = (await app.inject({ method: 'GET', url: '/api/leads/export.csv?maps=rated_no_site' })).text();
    assert.match(csv, /geo_accuracy/);
    assert.match(csv, /business_state/);
    assert.match(csv, /Rated No Site Barbers/);
  } finally {
    await app.close();
  }
});

test('openDatabase migrates campaigns.rated_only idempotently and campaignsRepo persists rated_only', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'phcf-rated-only-'));
  const dbPath = path.join(dir, 'legacy.db');

  // Seed a legacy campaigns table without the rated_only column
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
    .run('Legacy Campaign', 'salon', '["Makati"]', '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z');
  legacy.close();

  const db = openDatabase(dbPath);
  const campaignsRepo = createCampaignsRepo(db);
  const migrated = campaignsRepo.listCampaigns()[0];
  assert.equal(migrated.rated_only, false);

  const created = campaignsRepo.createCampaign({
    name: 'Rated Salons',
    niche: 'salon',
    locations: ['Makati'],
    provider: 'serper',
    rated_only: true,
  });
  assert.equal(created.rated_only, true);

  const updated = campaignsRepo.updateCampaign(created.id, { rated_only: false });
  assert.equal(updated.rated_only, false);

  const reenabled = campaignsRepo.updateCampaign(created.id, { rated_only: true });
  assert.equal(reenabled.rated_only, true);

  db.close();
  // Second open must stay idempotent
  const db2 = openDatabase(dbPath);
  assert.equal(createCampaignsRepo(db2).getCampaign(created.id).rated_only, true);
  db2.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

test('runCampaign filters out unrated Google Maps listings on rated_only, min_rating, or min_reviews and fails fast on OSM + rated_only (Review Focus #1)', async () => {
  const serperPlaces = [
    { title: 'Rated Glow Salon', address: '12 Ayala Ave, Makati', cid: '1001', rating: 4.6, ratingCount: 25, latitude: 14.554, longitude: 121.024 },
    { title: 'Unrated Mystery Salon', address: '14 Ayala Ave, Makati', cid: '1002', latitude: 14.555, longitude: 121.025 },
    { title: 'Zero Star Salon', address: '16 Ayala Ave, Makati', cid: '1003', rating: 0, ratingCount: 0, latitude: 14.556, longitude: 121.026 },
  ];
  const mockSerperFetch = async (url) => {
    if (String(url).includes('nominatim')) return new Response(JSON.stringify([{ lat: '14.554', lon: '121.024' }]), { status: 200 });
    return new Response(JSON.stringify({ places: serperPlaces }), { status: 200 });
  };
  const mockAudit = async () => ({ websiteStatus: 'missing', extractedContacts: {} });

  // 1) rated_only on Serper skips both null-rated and 0-rated places
  {
    const db = openDatabase(':memory:');
    createSettingsRepo(db).updateSettings({ serper_api_key: 'test-key' });
    const camp = createCampaignsRepo(db).createCampaign({
      name: 'Serper Rated Only',
      niche: 'salon',
      locations: ['Makati'],
      provider: 'serper',
      rated_only: true,
    });
    const res = await runCampaign({ campaignId: camp.id, db, fetchImpl: mockSerperFetch, auditImpl: mockAudit });
    assert.equal(res.added, 1);
    assert.equal(res.skipped, 2);
    db.close();
  }

  // 2) min_rating > 0 on Serper rejects null-rated and 0-rated places too
  {
    const db = openDatabase(':memory:');
    createSettingsRepo(db).updateSettings({ serper_api_key: 'test-key' });
    const camp = createCampaignsRepo(db).createCampaign({
      name: 'Serper Min Rating',
      niche: 'salon',
      locations: ['Makati'],
      provider: 'serper',
      min_rating: 4.0,
    });
    const res = await runCampaign({ campaignId: camp.id, db, fetchImpl: mockSerperFetch, auditImpl: mockAudit });
    assert.equal(res.added, 1);
    assert.equal(res.skipped, 2);
    db.close();
  }

  // 3) min_reviews > 0 on Serper rejects null-rated and 0-review places too
  {
    const db = openDatabase(':memory:');
    createSettingsRepo(db).updateSettings({ serper_api_key: 'test-key' });
    const camp = createCampaignsRepo(db).createCampaign({
      name: 'Serper Min Reviews',
      niche: 'salon',
      locations: ['Makati'],
      provider: 'serper',
      min_reviews: 10,
    });
    const res = await runCampaign({ campaignId: camp.id, db, fetchImpl: mockSerperFetch, auditImpl: mockAudit });
    assert.equal(res.added, 1);
    assert.equal(res.skipped, 2);
    db.close();
  }

  // 4) OSM + rated_only fails fast without advancing cursor or calling network
  {
    const db = openDatabase(':memory:');
    const campaignsRepo = createCampaignsRepo(db);
    const camp = campaignsRepo.createCampaign({
      name: 'OSM Rated Guard',
      niche: 'salon',
      locations: ['Makati', 'BGC'],
      provider: 'openstreetmap',
      rated_only: true,
    });
    let fetchCalled = false;
    const res = await runCampaign({
      campaignId: camp.id,
      db,
      fetchImpl: async () => {
        fetchCalled = true;
        throw new Error('should not fetch');
      },
      auditImpl: mockAudit,
    });
    assert.equal(fetchCalled, false);
    assert.equal(res.status, 'error');
    assert.equal(res.added, 0);
    assert.equal(res.apiCallsUsed, 0);
    assert.match(res.errors[0] || '', /OpenStreetMap/i);
    const after = campaignsRepo.getCampaign(camp.id);
    assert.equal(after.location_index, 0);
    assert.equal(after.status, 'active');
    db.close();
  }

  // 5) OSM with rated_only=false still allows unrated leads even if min_rating > 0 (Day-1 mode)
  {
    const db = openDatabase(':memory:');
    const camp = createCampaignsRepo(db).createCampaign({
      name: 'OSM Day-1 Mode',
      niche: 'salon',
      locations: ['Makati'],
      provider: 'openstreetmap',
      min_rating: 4.0,
      rated_only: false,
    });
    const mockOsmFetch = async (url) => {
      if (String(url).includes('nominatim')) return new Response(JSON.stringify([{ lat: '14.55', lon: '121.02' }]), { status: 200 });
      return new Response(
        JSON.stringify({
          elements: [{ id: 55, lat: 14.554, lon: 121.024, tags: { name: 'OSM Hair Bar', 'addr:street': 'Ayala Ave' } }],
        }),
        { status: 200 }
      );
    };
    const res = await runCampaign({ campaignId: camp.id, db, fetchImpl: mockOsmFetch, auditImpl: mockAudit });
    assert.equal(res.added, 1);
    db.close();
  }
});

test('positive-only maps filter excludes zero ratings, not_closed matches metrics.ratedNoSite 1-to-1, and stage=engaged matches metrics.repliesAndCalls (Review Focus #2, #3, #4)', async () => {
  const app = createAppServer({ dbPath: ':memory:', auditImpl: async () => ({ websiteStatus: 'missing', extractedContacts: {} }) });
  try {
    const leads = createLeadsRepo(app.db);
    const base = {
      niche: 'salon',
      city: 'Makati',
      address: '10 Ayala Ave',
      source_provider: 'serper',
      geo_lat: 14.554,
      geo_lng: 121.024,
      google_maps_url: 'https://maps.google.com/?cid=555',
    };

    const zeroRated = leads.upsertOrEnrichLead({
      ...base,
      name: 'Zero Rated Shop',
      external_id: 'zr:1',
      rating: 0,
      review_count: 0,
      website_url: null,
      business_status: 'OPERATIONAL',
    }).lead;

    const activeUnknown = leads.upsertOrEnrichLead({
      ...base,
      name: 'Active Unknown Status Shop',
      external_id: 'zr:2',
      rating: 4.7,
      review_count: 35,
      website_url: null,
      business_status: null,
    }).lead;

    const activeOp = leads.upsertOrEnrichLead({
      ...base,
      name: 'Active Operational Shop',
      external_id: 'zr:3',
      rating: 4.8,
      review_count: 80,
      website_url: null,
      business_status: 'OPERATIONAL',
    }).lead;

    const closedRated = leads.upsertOrEnrichLead({
      ...base,
      name: 'Closed Rated Shop',
      external_id: 'zr:4',
      rating: 4.5,
      review_count: 20,
      website_url: null,
      business_status: 'CLOSED_PERMANENTLY',
    }).lead;

    const wonWithSite = leads.upsertOrEnrichLead({
      ...base,
      name: 'Won Rated With Site',
      external_id: 'zr:5',
      rating: 4.9,
      review_count: 90,
      website_url: 'https://won.ph',
      business_status: 'OPERATIONAL',
    }).lead;

    leads.transitionStage(activeOp.id, 'Replied');
    leads.transitionStage(wonWithSite.id, 'Won');

    const ratedIds = leads.listLeads({ maps: 'rated' }).map((l) => l.id);
    assert.ok(!ratedIds.includes(zeroRated.id), '0-star/0-review placeholder must not match maps=rated');
    assert.equal(ratedIds.length, 4);

    const ratedNoSiteNotClosed = leads
      .listLeads({ maps: 'rated_no_site', status: 'not_closed' })
      .map((l) => l.id)
      .sort((a, b) => a - b);
    assert.deepEqual(ratedNoSiteNotClosed, [activeUnknown.id, activeOp.id].sort((a, b) => a - b));
    assert.ok(!ratedNoSiteNotClosed.includes(closedRated.id));

    const queue = (await app.inject({ method: 'GET', url: '/api/queue' })).json();
    assert.equal(queue.metrics.ratedNoSite, ratedNoSiteNotClosed.length);
    assert.equal(queue.metrics.repliesAndCalls, 2);

    // status=open must still require operational only
    const openOnly = leads.listLeads({ status: 'open' }).map((l) => l.id);
    assert.ok(!openOnly.includes(activeUnknown.id));

    // API parity for not_closed and engaged
    const apiRated = (await app.inject({ method: 'GET', url: '/api/leads?maps=rated_no_site&status=not_closed' })).json();
    assert.equal(apiRated.leads.length, queue.metrics.ratedNoSite);

    const apiEngaged = (await app.inject({ method: 'GET', url: '/api/leads?stage=engaged' })).json();
    assert.equal(apiEngaged.leads.length, queue.metrics.repliesAndCalls);
    assert.deepEqual(
      apiEngaged.leads.map((l) => l.id).sort((a, b) => a - b),
      [activeOp.id, wonWithSite.id].sort((a, b) => a - b)
    );
  } finally {
    await app.close();
  }
});

test('runCampaign rejects non-numeric NaN rating/review strings when min_rating or min_reviews is set (Review Minor #3)', async () => {
  const db = openDatabase(':memory:');
  createSettingsRepo(db).updateSettings({ serper_api_key: 'test-key' });
  const camp = createCampaignsRepo(db).createCampaign({
    name: 'NaN Guard Test',
    niche: 'salon',
    locations: ['Makati'],
    provider: 'serper',
    min_rating: 4.0,
    min_reviews: 5,
  });
  const mockFetch = async (url) => {
    if (String(url).includes('nominatim')) return new Response(JSON.stringify([{ lat: '14.554', lon: '121.024' }]), { status: 200 });
    return new Response(
      JSON.stringify({
        places: [
          { title: 'Bad Rating String Salon', address: '1 Ayala Ave', cid: '2001', rating: 'N/A', ratingCount: 'many', latitude: 14.554, longitude: 121.024 },
          { title: 'Valid Rated Salon', address: '2 Ayala Ave', cid: '2002', rating: 4.7, ratingCount: 30, latitude: 14.555, longitude: 121.025 },
        ],
      }),
      { status: 200 }
    );
  };
  const res = await runCampaign({
    campaignId: camp.id,
    db,
    fetchImpl: mockFetch,
    auditImpl: async () => ({ websiteStatus: 'missing', extractedContacts: {} }),
  });
  assert.equal(res.added, 1);
  assert.equal(res.skipped, 1);
  db.close();
});
