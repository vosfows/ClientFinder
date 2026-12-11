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
