import test from 'node:test';
import assert from 'node:assert/strict';
import { inspectHtml } from '../src/audit/html-inspector.js';
import { auditWebsite } from '../src/audit/site-auditor.js';
import { scoreLead } from '../src/audit/scorer.js';
import { getNichePreset } from '../src/config/niches.js';

test('inspectHtml extracts contacts, viewport, stale copyright, and niche CTA while ignoring scripts', () => {
  const html = `
    <html><head><title>Belo-ish Salon</title></head>
    <body>
      <script>const fake = "fake@script.com";</script>
      <a href="mailto:hello@salonph.com">Email</a>
      <a href="https://facebook.com/salonph">FB</a>
      <a href="/contact">Contact Us</a>
      <p>Call 0917-555-8899 © 2019 Salon PH</p>
    </body></html>`;
  const res = inspectHtml(html, 'https://salonph.com', getNichePreset('salon'), 2026);
  assert.equal(res.hasViewport, false);
  assert.equal(res.isStaleCopyright, true);
  assert.equal(res.hasNicheCta, false);
  assert.deepEqual(res.emails, ['hello@salonph.com']);
  assert.equal(res.facebookUrl, 'https://facebook.com/salonph');
  assert.equal(res.contactPageUrl, 'https://salonph.com/contact');
});

test('auditWebsite classifies Cloudflare 403 as audit_blocked with safe_for_outreach=false', async () => {
  const mockFetch = async () =>
    new Response('<html><title>Just a moment...</title></html>', {
      status: 403,
      headers: { 'content-type': 'text/html', 'cf-mitigated': 'challenge' },
    });
  const audit = await auditWebsite({ websiteUrl: 'https://clinic.ph', niche: 'dental', fetchImpl: mockFetch });
  assert.equal(audit.websiteStatus, 'audit_blocked');

  const scored = scoreLead({
    lead: { rating: 4.8, review_count: 60, phone_raw: '09171234567' },
    auditResult: audit,
  });
  assert.equal(scored.needs_manual_check, true);
  assert.equal(scored.score, 20);
  assert.equal(scored.tier, 'Skip');
  assert.equal(scored.audit_findings.every((f) => f.safe_for_outreach === false || f.code === 'high_vitality'), true);
});

test('auditWebsite falls back to HTTP on TLS error without double-stacking unreachable', async () => {
  let calls = 0;
  const mockFetch = async (url) => {
    calls++;
    if (url.startsWith('https://')) {
      const err = new Error('certificate has expired');
      err.cause = { code: 'CERT_HAS_EXPIRED' };
      throw err;
    }
    return new Response(
      '<html><head><meta name="viewport" content="width=device-width"></head><body>Book appointment</body></html>',
      { status: 200, headers: { 'content-type': 'text/html' } }
    );
  };
  const audit = await auditWebsite({ websiteUrl: 'https://dental.ph', niche: 'dental', fetchImpl: mockFetch });
  assert.equal(calls, 2);
  assert.equal(audit.websiteStatus, 'live');
  assert.equal(audit.sslErrorFallback, true);
  assert.equal(audit.isHttps, false);
});

test('auditWebsite catches shortlinks redirecting to Facebook as social_only (Review Focus #2)', async () => {
  const mockFetch = async () => {
    const res = new Response('<html>FB</html>', { status: 200, headers: { 'content-type': 'text/html' } });
    Object.defineProperty(res, 'url', { value: 'https://www.facebook.com/glamsalonph' });
    return res;
  };
  const audit = await auditWebsite({ websiteUrl: 'https://bit.ly/glamsalonph', niche: 'salon', fetchImpl: mockFetch });
  assert.equal(audit.websiteStatus, 'social_only');
  assert.equal(audit.extractedContacts.facebookUrl, 'https://www.facebook.com/glamsalonph');
});

test('auditWebsite handles PDF-only menus and caps streaming body at 1MB (Review Focus #3)', async () => {
  const pdfFetch = async () =>
    new Response('%PDF-1.7', { status: 200, headers: { 'content-type': 'application/pdf' } });
  const pdfAudit = await auditWebsite({ websiteUrl: 'https://cafe.ph/menu', niche: 'coffee_shop', fetchImpl: pdfFetch });
  assert.equal(pdfAudit.isPdfOrFileOnly, true);
  assert.equal(pdfAudit.websiteStatus, 'live');

  const scoredPdf = scoreLead({
    lead: { rating: 4.6, review_count: 30, phone_raw: '09171234567' },
    auditResult: pdfAudit,
  });
  assert.equal(scoredPdf.audit_findings.some((f) => f.code === 'pdf_only_site' && f.safe_for_outreach), true);
  assert.ok(scoredPdf.score >= 65);

  const bigChunk = 'a'.repeat(400_000);
  const bigHtml = `<html><head><meta name="viewport" content="width=device-width"></head><body>${bigChunk}${bigChunk}${bigChunk}${bigChunk}</body></html>`;
  const bigFetch = async () => new Response(bigHtml, { status: 200, headers: { 'content-type': 'text/html' } });
  const bigAudit = await auditWebsite({ websiteUrl: 'https://bigsite.ph', niche: 'salon', fetchImpl: bigFetch });
  assert.equal(bigAudit.websiteStatus, 'live');
  assert.equal(bigAudit.inspection.hasViewport, true);
});

test('scoreLead calibrates FB-only, Day-1 unrated OSM, zero-contact downgrade, and low-rating Skip', () => {
  const fbHot = scoreLead({
    lead: { rating: 4.5, review_count: 25, phone_raw: '09171234567' },
    auditResult: { websiteStatus: 'social_only', extractedContacts: { facebookUrl: 'https://facebook.com/x' } },
  });
  assert.equal(fbHot.score, 75);
  assert.equal(fbHot.tier, 'Hot');

  const osmDay1 = scoreLead({
    lead: { source_provider: 'openstreetmap', phone_raw: '09171234567' },
    auditResult: { websiteStatus: 'social_only', extractedContacts: {} },
  });
  assert.equal(osmDay1.score, 65);
  assert.equal(osmDay1.tier, 'Hot');

  const noContact = scoreLead({
    lead: { source_provider: 'openstreetmap' },
    auditResult: { websiteStatus: 'missing', extractedContacts: {} },
  });
  assert.equal(noContact.score, 55);
  assert.equal(noContact.tier, 'Warm');

  const poorRating = scoreLead({
    lead: { rating: 2.8, review_count: 15, phone_raw: '09171234567' },
    auditResult: { websiteStatus: 'missing', extractedContacts: {} },
  });
  assert.equal(poorRating.score, 0);
  assert.equal(poorRating.tier, 'Skip');
});
