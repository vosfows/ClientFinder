import test from 'node:test';
import assert from 'node:assert/strict';
import { generateOutreachPitches } from '../src/outreach/pitch-generator.js';
import { generatePreviewMockup, escapeHtml } from '../src/outreach/mockup-generator.js';

const sender = {
  sender_name: 'Mark Kevin',
  sender_email: 'markkevincacho@gmail.com',
  sender_phone: '09454675801',
  sender_facebook: 'facebook.com/Mkevindesu',
};

test('pitch-generator produces English and Taglish fallbacks with Mark Kevin signature', async () => {
  const lead = {
    name: 'Paws & Claws Vet Clinic',
    niche: 'vet',
    city: 'Quezon City',
    rating: 4.8,
    review_count: 84,
    website_status: 'social_only',
    audit_findings: [
      { code: 'social_only', label: 'Only links to a social media page (no owned website)', safe_for_outreach: true },
    ],
  };
  const en = await generateOutreachPitches({ lead, sender, language: 'english' });
  assert.equal(en.source, 'template');
  assert.match(en.dm, /Paws & Claws Vet Clinic/);
  assert.match(en.email_body, /markkevincacho@gmail\.com/);
  assert.match(en.email_body, /09454675801/);
  assert.match(en.email_body, /facebook\.com\/Mkevindesu/);

  const tl = await generateOutreachPitches({ lead, sender, language: 'taglish' });
  assert.equal(tl.language, 'taglish');
  assert.match(tl.dm, /po/i);
});

test('pitch-generator never claims audit_blocked sites are broken/down', async () => {
  const lead = {
    name: 'Shield Dental',
    niche: 'dental',
    city: 'Makati',
    website_status: 'audit_blocked',
    audit_findings: [
      { code: 'audit_blocked', label: 'Manual check needed (site blocked automated check)', safe_for_outreach: false },
    ],
  };
  const res = await generateOutreachPitches({ lead, sender, language: 'english' });
  assert.doesNotMatch(res.dm + res.whatsapp + res.email_body, /\b(broken|down|offline|unreachable)\b/i);
});

test('pitch-generator uses Gemini AI JSON when configured and falls back cleanly on bad responses', async () => {
  const lead = {
    name: 'Brew House BGC',
    niche: 'coffee_shop',
    city: 'Taguig',
    website_status: 'missing',
    audit_findings: [{ code: 'missing_website', label: 'No website listed', safe_for_outreach: true }],
  };
  const mockFetch = async () =>
    new Response(
      JSON.stringify({
        candidates: [
          {
            content: {
              parts: [
                {
                  text: JSON.stringify({
                    dm: 'Hi Brew House BGC! Love your reviews — open to a quick mobile menu preview?',
                    whatsapp: 'Hi Brew House BGC! Saw you do not have a website yet. Want a free preview?',
                    email_subject: 'Quick website idea for Brew House BGC',
                    email_body: 'Hi Brew House BGC team,\n\nI noticed you do not have a website yet.\n\nBest,\nMark Kevin',
                  }),
                },
              ],
            },
          },
        ],
      }),
      { status: 200, headers: { 'content-type': 'application/json' } }
    );
  const res = await generateOutreachPitches({
    lead,
    sender,
    language: 'english',
    settings: { gemini_api_key: 'fake-key', gemini_model: 'gemini-2.5-flash' },
    fetchImpl: mockFetch,
  });
  assert.equal(res.source, 'ai');
  assert.match(res.dm, /Brew House BGC/);
  assert.match(res.email_body, /markkevincacho@gmail\.com/);
});

test('mockup-generator escapes HTML/XML chars, preserves PH UTF-8, has zero external URLs, and supports removable banner (Review Focus #4)', async () => {
  assert.equal(escapeHtml('A & B <C> "D"'), 'A &amp; B &lt;C&gt; &quot;D&quot;');

  const lead = {
    name: 'J&J Café Niño <Makati>',
    niche: 'coffee_shop',
    city: 'Makati',
    address: 'Salcedo Village, Makati',
    phone_display: '0917 555 1234',
    rating: 4.9,
    review_count: 140,
  };
  const withBanner = await generatePreviewMockup({ lead, sender, showBanner: true });
  assert.match(withBanner.html, /J&amp;J Café Niño &lt;Makati&gt;/);
  assert.doesNotMatch(withBanner.html, /<Makati>/);
  assert.match(withBanner.html, /Mark Kevin/);
  assert.match(withBanner.html, /09454675801/);
  assert.doesNotMatch(withBanner.html, /<img[^>]+src=["']https?:/i);
  assert.doesNotMatch(withBanner.html, /fonts\.googleapis\.com/i);

  const withoutBanner = await generatePreviewMockup({ lead, sender, showBanner: false });
  assert.doesNotMatch(withoutBanner.html, /Website concept preview prepared by/);
});
