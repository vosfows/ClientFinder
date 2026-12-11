import test from 'node:test';
import assert from 'node:assert/strict';
import { openDatabase } from '../src/db/database.js';
import { createSettingsRepo } from '../src/db/settings-repo.js';
import { createCampaignsRepo } from '../src/db/campaigns-repo.js';
import { createLeadsRepo } from '../src/db/leads-repo.js';

test('openDatabase seeds default Mark Kevin PH sender profile and quota caps', () => {
  const db = openDatabase(':memory:');
  const settings = createSettingsRepo(db).getSettings();
  assert.equal(settings.sender_name, 'Mark Kevin');
  assert.equal(settings.sender_email, 'markkevincacho@gmail.com');
  assert.equal(settings.sender_phone, '09454675801');
  assert.equal(settings.sender_facebook, 'facebook.com/Mkevindesu');
  assert.equal(settings.quota_google_places, 800);
  assert.equal(settings.quota_serper, 2000);
});

test('upsertOrEnrichLead deduplicates exact matches and enriches OSM leads without clobbering CRM progress (Review Focus #5)', () => {
  const db = openDatabase(':memory:');
  const leads = createLeadsRepo(db);

  const first = leads.upsertOrEnrichLead({
    name: 'Glow Hair Studio',
    niche: 'salon',
    city: 'Makati',
    source_provider: 'openstreetmap',
    external_id: 'osm:101',
    phone_raw: '09171112222',
  });
  assert.equal(first.action, 'added');

  leads.updateLead(first.lead.id, { notes: 'Owner interested next week' });
  leads.transitionStage(first.lead.id, 'Contacted', 'Sent WhatsApp');
  leads.saveOutreachDrafts(first.lead.id, {
    language: 'english',
    dm: 'Custom DM',
    whatsapp: 'WA',
    email_subject: 'Sub',
    email_body: 'Body',
  });

  const enriched = leads.upsertOrEnrichLead({
    name: 'Glow Hair Studio',
    niche: 'salon',
    city: 'Makati',
    source_provider: 'serper',
    external_id: 'serper:abc',
    rating: 4.8,
    review_count: 95,
    website_url: 'https://glowhair.ph',
    google_maps_url: 'https://maps.google.com/?cid=123',
  });
  assert.equal(enriched.action, 'enriched');
  assert.equal(enriched.needsReaudit, true);
  assert.equal(enriched.lead.rating, 4.8);
  assert.equal(enriched.lead.review_count, 95);
  assert.equal(enriched.lead.website_url, 'https://glowhair.ph');
  assert.equal(enriched.lead.stage, 'Contacted');
  assert.equal(enriched.lead.notes, 'Owner interested next week');
  assert.equal(enriched.lead.outreach_drafts.dm, 'Custom DM');

  const duplicate = leads.upsertOrEnrichLead({
    name: 'Glow Hair Studio',
    niche: 'salon',
    city: 'Makati',
    source_provider: 'serper',
    external_id: 'serper:abc',
  });
  assert.equal(duplicate.action, 'skipped');
});

test('CRM stage transition schedules Day-3 then Day-7 follow-ups and surfaces Today Queue', () => {
  const db = openDatabase(':memory:');
  const leads = createLeadsRepo(db);
  const { lead } = leads.upsertOrEnrichLead({
    name: 'Smile Dental Makati',
    niche: 'dental',
    city: 'Makati',
    source_provider: 'serper',
    external_id: 's1',
  });
  leads.saveAuditResult(lead.id, {
    website_status: 'missing',
    score: 80,
    tier: 'Hot',
    audit_findings: [{ code: 'missing_website', label: 'No website', points: 65, safe_for_outreach: true }],
  });

  const qBefore = leads.getTodayQueue('2026-12-11T09:00:00Z');
  assert.equal(qBefore.hotLeads.length, 1);

  const contacted = leads.transitionStage(lead.id, 'Contacted', 'Sent DM', '2026-12-11T09:00:00Z');
  assert.equal(contacted.followup_count, 0);
  assert.equal(contacted.next_followup_at.slice(0, 10), '2026-12-14');

  const qDue = leads.getTodayQueue('2026-12-14T10:00:00Z');
  assert.equal(qDue.followupsDue.length, 1);

  const afterFirst = leads.logFollowup(lead.id, 'Sent Day-3 bump', '2026-12-14T10:00:00Z');
  assert.equal(afterFirst.followup_count, 1);
  assert.equal(afterFirst.next_followup_at.slice(0, 10), '2026-12-18');
});

test('monthly API quota tracking enforces hard cap per provider', () => {
  const db = openDatabase(':memory:');
  const settings = createSettingsRepo(db);
  settings.updateSettings({ quota_google_places: 2 });
  assert.equal(settings.isQuotaAvailable('google_places', 1, '2026-12'), true);
  settings.incrementUsage('google_places', 2, '2026-12');
  assert.equal(settings.getMonthlyUsage('google_places', '2026-12'), 2);
  assert.equal(settings.isQuotaAvailable('google_places', 1, '2026-12'), false);
});

test('campaigns repo manages multi-location cursors, resets, and geocode/overpass caches', () => {
  const db = openDatabase(':memory:');
  const campaigns = createCampaignsRepo(db);
  const c = campaigns.createCampaign({
    name: 'MM Salons',
    niche: 'salon',
    locations: ['Makati', 'BGC'],
    provider: 'auto',
    schedule_enabled: true,
  });
  assert.deepEqual(c.locations, ['Makati', 'BGC']);
  assert.equal(c.location_index, 0);
  assert.equal(c.status, 'active');

  const adv = campaigns.advanceCursor(c.id, { locationIndex: 1, pageOffset: 0, status: 'active' });
  assert.equal(adv.location_index, 1);
  const reset = campaigns.resetCursor(c.id);
  assert.equal(reset.location_index, 0);
  assert.equal(reset.status, 'active');

  campaigns.setGeocodeCache('Makati', 14.5547, 121.0244);
  assert.deepEqual(campaigns.getGeocodeCache('Makati'), { lat: 14.5547, lng: 121.0244 });
  campaigns.setOverpassCache('salon:Makati', [{ id: 1 }]);
  assert.deepEqual(campaigns.getOverpassCache('salon:Makati', 7), [{ id: 1 }]);
});

test('openDatabase configures PRAGMA busy_timeout >= 5000 for file-backed SQLite databases', async () => {
  const os = await import('node:os');
  const path = await import('node:path');
  const fs = await import('node:fs');
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'phcf-busy-'));
  const db = openDatabase(path.join(tmpDir, 'busy.db'));
  try {
    const row = db.prepare('PRAGMA busy_timeout').get();
    const timeoutVal = row.timeout ?? row.busy_timeout ?? Object.values(row)[0];
    assert.ok(Number(timeoutVal) >= 5000, `Expected busy_timeout >= 5000, got ${timeoutVal}`);
  } finally {
    db.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('upsertOrEnrichLead upgrades social-only website_url when higher-fidelity provider supplies owned domain', () => {
  const db = openDatabase(':memory:');
  const leads = createLeadsRepo(db);
  const first = leads.upsertOrEnrichLead({
    name: 'Brew Craft Cafe',
    niche: 'coffee_shop',
    city: 'Makati',
    source_provider: 'openstreetmap',
    external_id: 'osm:999',
    website_url: 'https://facebook.com/brewcraftph',
  });
  assert.equal(first.lead.root_domain, null);
  assert.equal(first.lead.facebook_url, 'https://facebook.com/brewcraftph');

  const upgraded = leads.upsertOrEnrichLead({
    name: 'Brew Craft Cafe',
    niche: 'coffee_shop',
    city: 'Makati',
    source_provider: 'serper',
    external_id: 'serper:999',
    website_url: 'https://brewcraft.ph',
    rating: 4.7,
    review_count: 60,
  });
  assert.equal(upgraded.action, 'enriched');
  assert.equal(upgraded.needsReaudit, true);
  assert.equal(upgraded.lead.website_url, 'https://brewcraft.ph');
  assert.equal(upgraded.lead.root_domain, 'brewcraft.ph');
  assert.equal(upgraded.lead.facebook_url, 'https://facebook.com/brewcraftph');
});
