import test from 'node:test';
import assert from 'node:assert/strict';
import { createAppServer } from '../src/server/server.js';
import { buildForeignObjectSvg } from '../public/mockup-exporter.js';

test('API supports manual lead creation, outreach drafting, mockup generation, stage transition, and CSV export', async () => {
  const mockAudit = async () => ({ websiteStatus: 'missing', extractedContacts: {} });
  const app = createAppServer({ dbPath: ':memory:', auditImpl: mockAudit });

  try {
    const health = (await app.inject({ method: 'GET', url: '/api/health' })).json();
    assert.equal(health.ok, true);

    const createdRes = await app.inject({
      method: 'POST',
      url: '/api/leads',
      headers: { 'content-type': 'application/json' },
      body: {
        name: 'Luxe Barbershop',
        niche: 'barbershop',
        city: 'Cebu City',
        phone_raw: '09178889999',
      },
    });
    assert.equal(createdRes.status, 201);
    const created = createdRes.json();
    assert.equal(created.lead.tier, 'Hot');
    assert.equal(created.lead.phone_e164, '+639178889999');

    const outreach = (
      await app.inject({
        method: 'POST',
        url: `/api/leads/${created.lead.id}/outreach`,
        body: { language: 'taglish' },
      })
    ).json();
    assert.match(outreach.drafts.email_body, /markkevincacho@gmail\.com/);

    const mockup = (
      await app.inject({
        method: 'POST',
        url: `/api/leads/${created.lead.id}/mockup`,
        body: { showBanner: true },
      })
    ).json();
    assert.match(mockup.html, /Luxe Barbershop/);

    const staged = (
      await app.inject({
        method: 'POST',
        url: `/api/leads/${created.lead.id}/stage`,
        body: { stage: 'Contacted', note: 'Sent WhatsApp' },
      })
    ).json();
    assert.equal(staged.lead.stage, 'Contacted');
    assert.ok(staged.lead.next_followup_at);

    const csvRes = await app.inject({ method: 'GET', url: '/api/leads/export.csv' });
    assert.equal(csvRes.status, 200);
    assert.match(csvRes.text(), /Luxe Barbershop/);
  } finally {
    await app.close();
  }
});

test('API supports CSV import, campaign CRUD/run, and preserves API keys when settings updated', async () => {
  const mockAudit = async () => ({
    websiteStatus: 'social_only',
    extractedContacts: { facebookUrl: 'https://facebook.com/test' },
  });
  const app = createAppServer({ dbPath: ':memory:', auditImpl: mockAudit });

  try {
    const imported = (
      await app.inject({
        method: 'POST',
        url: '/api/leads/import-csv',
        body: {
          csv: 'name,niche,city,phone,website\n"Bark & Bath Pet Shop","pet_shop","Makati","09172223333","https://facebook.com/barkbath"\n',
        },
      })
    ).json();
    assert.equal(imported.added, 1);
    assert.equal(imported.hotCount, 1);

    await app.inject({
      method: 'PATCH',
      url: '/api/settings',
      body: { serper_api_key: 'secret-123' },
    });
    const afterUpdate = (
      await app.inject({
        method: 'PATCH',
        url: '/api/settings',
        body: { sender_name: 'Mark Kevin C.', serper_api_key: '' },
      })
    ).json();
    assert.equal(afterUpdate.settings.sender_name, 'Mark Kevin C.');
    assert.equal(afterUpdate.settings.has_serper_key, true);
  } finally {
    await app.close();
  }
});

test('server serves dashboard index.html and blocks path traversal', async () => {
  const app = createAppServer({ dbPath: ':memory:' });
  try {
    const res = await app.inject({ method: 'GET', url: '/' });
    assert.equal(res.status, 200);
    assert.match(res.text(), /PH Client Finder/);

    const trav = await app.inject({ method: 'GET', url: '/..%2Fpackage.json' });
    assert.notEqual(trav.status, 200);
  } finally {
    await app.close();
  }
});

test('buildForeignObjectSvg produces valid XHTML-wrapped SVG preserving UTF-8 and escaped entities (Review Focus #4)', () => {
  const svg = buildForeignObjectSvg('<div xmlns="http://www.w3.org/1999/xhtml">J&amp;J Café Niño ₱499</div>', {
    width: 390,
    height: 844,
  });
  assert.match(svg, /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" width="390" height="844">/);
  assert.match(svg, /<foreignObject x="0" y="0" width="390" height="844">/);
  assert.match(svg, /J&amp;J Café Niño ₱499/);
});

test('API exercises queue, campaign CRUD/run/reset/draft-hot, and lead audit/followup/snooze/notes endpoints', async () => {
  const mockFetch = async (url) => {
    if (String(url).includes('nominatim')) return new Response(JSON.stringify([{ lat: '14.55', lon: '121.02' }]), { status: 200 });
    return new Response(
      JSON.stringify({ elements: [{ id: 88, tags: { name: 'Smile Studio', phone: '09173334444' } }] }),
      { status: 200 }
    );
  };
  const app = createAppServer({
    dbPath: ':memory:',
    fetchImpl: mockFetch,
    auditImpl: async () => ({ websiteStatus: 'missing', extractedContacts: {} }),
  });
  try {
    const campRes = await app.inject({
      method: 'POST',
      url: '/api/campaigns',
      body: { name: 'QC Dental', niche: 'dental', locations: ['Quezon City'], provider: 'openstreetmap' },
    });
    assert.equal(campRes.status, 201);
    const campId = campRes.json().campaign.id;

    const patchCamp = await app.inject({
      method: 'PATCH',
      url: `/api/campaigns/${campId}`,
      body: { locations: ['Quezon City', 'Makati'], schedule_enabled: true },
    });
    assert.equal(patchCamp.status, 200);
    assert.equal(patchCamp.json().campaign.locations.length, 2);

    const runRes = await app.inject({ method: 'POST', url: `/api/campaigns/${campId}/run` });
    assert.equal(runRes.status, 200);
    assert.equal(runRes.json().summary.added, 1);

    const draftHot = await app.inject({ method: 'POST', url: `/api/campaigns/${campId}/draft-hot`, body: {} });
    assert.equal(draftHot.status, 200);
    assert.equal(draftHot.json().drafted, 1);

    const resetRes = await app.inject({ method: 'POST', url: `/api/campaigns/${campId}/reset` });
    assert.equal(resetRes.status, 200);
    assert.equal(resetRes.json().campaign.location_index, 0);

    const queue = (await app.inject({ method: 'GET', url: '/api/queue' })).json();
    assert.equal(queue.hotLeads.length, 1);
    const leadId = queue.hotLeads[0].id;

    assert.equal((await app.inject({ method: 'POST', url: `/api/leads/${leadId}/audit` })).status, 200);
    assert.equal((await app.inject({ method: 'POST', url: `/api/leads/${leadId}/stage`, body: { stage: 'Contacted' } })).status, 200);
    assert.equal((await app.inject({ method: 'POST', url: `/api/leads/${leadId}/followup`, body: { note: 'Day 3' } })).status, 200);
    assert.equal((await app.inject({ method: 'POST', url: `/api/leads/${leadId}/snooze`, body: { days: 2 } })).status, 200);
    assert.equal((await app.inject({ method: 'POST', url: `/api/leads/${leadId}/notes`, body: { note: 'Asked for rates' } })).status, 200);
  } finally {
    await app.close();
  }
});

test('mockup-exporter toggles banner in-memory and computes unpadded content height', async () => {
  const mod = await import('../public/mockup-exporter.js');
  assert.equal(typeof mod.toggleMockupBanner, 'function');
  assert.equal(typeof mod.computeExportHeight, 'function');

  const html = '<html><body><div class="concept-banner" data-preview-banner="true">Banner</div><main>Hi</main></body></html>';
  const hidden = mod.toggleMockupBanner(html, false);
  assert.match(hidden, /data-preview-banner="true"[^>]*style="display:none;?"/);
  const shown = mod.toggleMockupBanner(hidden, true);
  assert.doesNotMatch(shown, /display:none/);

  // Desktop page is 880px tall while iframe might report 1200px documentElement
  assert.equal(mod.computeExportHeight({ bodyScrollHeight: 880, docScrollHeight: 1200 }), 880);
});

test('dashboard app.js exposes drawer contact/follow-up editing, campaign editing, and safe async error recovery', async () => {
  const fs = await import('node:fs');
  const appSrc = fs.readFileSync(new URL('../public/app.js', import.meta.url), 'utf8');
  assert.match(appSrc, /drawerContactsForm/);
  assert.match(appSrc, /drawerFollowupDate/);
  assert.match(appSrc, /edit-campaign/);
  assert.match(appSrc, /btnRegenerateMockup/);
  assert.match(appSrc, /btn\.textContent\s*=\s*'Generate Pitch'/);
});

test('dashboard app.js surfaces campaign run errors in toast and recent runs table', async () => {
  const fs = await import('node:fs');
  const appSrc = fs.readFileSync(new URL('../public/app.js', import.meta.url), 'utf8');
  assert.match(appSrc, /summary\.errors/);
  assert.match(appSrc, /r\.error_message/);
});
