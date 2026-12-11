import test from 'node:test';
import assert from 'node:assert/strict';
import { auditWebsite } from '../src/audit/site-auditor.js';
import { analyzeWebsiteWithAi } from '../src/audit/ai-analyzer.js';
import { generateProposalBrief } from '../src/outreach/proposal-generator.js';
import { buildConsultationIcs } from '../src/utils/ics.js';

test('auditWebsite captures bounded visibleTextExcerpt on live HTML pages', async () => {
  const html = `<html><head><title>Glow Dental</title><meta name="viewport" content="width=device-width"></head><body><h1>Welcome to Glow Dental</h1><p>${'Clean teeth in Makati. '.repeat(200)}</p></body></html>`;
  const audit = await auditWebsite({
    websiteUrl: 'https://glowdental.ph',
    niche: 'dental',
    fetchImpl: async () => new Response(html, { status: 200, headers: { 'content-type': 'text/html' } }),
  });
  assert.equal(audit.websiteStatus, 'live');
  assert.equal(typeof audit.visibleTextExcerpt, 'string');
  assert.match(audit.visibleTextExcerpt, /Welcome to Glow Dental/);
  assert.ok(audit.visibleTextExcerpt.length <= 2600);
});

test('analyzeWebsiteWithAi uses Gemini JSON when keyed and never claims audit_blocked sites are down', async () => {
  const lead = {
    name: 'Shield Clinic',
    niche: 'dental',
    city: 'Makati',
    website_status: 'audit_blocked',
    audit_findings: [{ code: 'audit_blocked', label: 'Manual check needed', safe_for_outreach: false }],
  };
  const blockedLocal = await analyzeWebsiteWithAi({ lead });
  assert.equal(blockedLocal.source, 'local');
  assert.doesNotMatch(blockedLocal.design_assessment, /\b(broken|down|offline)\b/i);
  assert.ok(blockedLocal.missing_features.length >= 2);

  const mockFetch = async () =>
    new Response(
      JSON.stringify({
        candidates: [
          {
            content: {
              parts: [
                {
                  text: JSON.stringify({
                    design_assessment: 'Clean clinic branding, but lacks clear pricing and mobile booking flow.',
                    missing_features: ['Online dental appointment scheduler', 'Transparent ₱ treatment price guide'],
                    sales_opportunity: 'Pitch a mobile booking upgrade to capture after-hours patient inquiries.',
                  }),
                },
              ],
            },
          },
        ],
      }),
      { status: 200, headers: { 'content-type': 'application/json' } }
    );

  const aiRes = await analyzeWebsiteWithAi({
    lead: { ...lead, website_status: 'live', audit_findings: [{ code: 'missing_niche_cta', label: 'No booking', safe_for_outreach: true }] },
    auditResult: { visibleTextExcerpt: 'Shield Clinic Makati dental services' },
    settings: { gemini_api_key: 'test-key' },
    fetchImpl: mockFetch,
  });
  assert.equal(aiRes.source, 'ai');
  assert.match(aiRes.sales_opportunity, /mobile booking/i);
});

test('generateProposalBrief picks editable PH package price tier by niche and builds copy-ready brief', async () => {
  const brief = await generateProposalBrief({
    lead: {
      name: 'Urban Luxe Salon',
      niche: 'salon',
      city: 'BGC Taguig',
      website_status: 'social_only',
      audit_findings: [{ code: 'social_only', label: 'Facebook-only (no owned website)', safe_for_outreach: true }],
    },
    sender: { sender_name: 'Mark Kevin', sender_phone: '09454675801', sender_email: 'work.markkevincacho@gmail.com' },
    settings: { package_growth_price: '₱25,000 – ₱38,000' },
  });
  assert.equal(brief.recommended_package.price_range_php, '₱25,000 – ₱38,000');
  assert.ok(brief.talking_points.length >= 2);
  assert.ok(brief.discovery_questions.length >= 2);
  assert.match(brief.proposal_message, /Urban Luxe Salon/);
  assert.match(brief.proposal_message, /₱25,000 – ₱38,000/);
});

test('buildConsultationIcs generates valid RFC 5545 calendar invite escaping commas, semicolons, and newlines (Review Focus #5)', () => {
  const ics = buildConsultationIcs({
    lead: {
      id: 42,
      name: 'J&J Salon, Makati; Branch 1',
      city: 'Makati',
      consultation_at: '2026-12-15T06:00:00.000Z',
      meeting_link: 'https://meet.google.com/abc-defg-hij',
      audit_findings: [{ code: 'missing_website', label: 'No website, Facebook only; mobile gap', safe_for_outreach: true }],
    },
    sender: { sender_name: 'Mark Kevin', sender_email: 'work.markkevincacho@gmail.com', sender_phone: '09454675801' },
  });
  assert.match(ics, /^BEGIN:VCALENDAR\r\n/);
  assert.match(ics, /BEGIN:VEVENT\r\n/);
  assert.match(ics, /DTSTART:20261215T060000Z\r\n/);
  assert.match(ics, /DTEND:20261215T063000Z\r\n/);
  assert.match(ics, /SUMMARY:Website Consultation — J&J Salon\\, Makati\\; Branch 1\r\n/);
  assert.match(ics, /LOCATION:https:\/\/meet\.google\.com\/abc-defg-hij\r\n/);
  assert.match(ics, /END:VCALENDAR\r\n$/);
});
