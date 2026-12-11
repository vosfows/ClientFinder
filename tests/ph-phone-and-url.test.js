import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizePhPhone, buildWaMeUrl } from '../src/utils/ph-phone.js';
import {
  normalizeWebsiteUrl,
  extractRootDomain,
  classifySocialUrl,
  isFreeSubdomain,
  isNonWebsiteFileUrl,
} from '../src/utils/url-normalize.js';
import { parseCsv, toCsv } from '../src/utils/csv.js';
import { NICHES, getNichePreset } from '../src/config/niches.js';

test('normalizePhPhone handles PH mobile variants and builds wa.me link', () => {
  const res = normalizePhPhone('09454675801');
  assert.equal(res.e164, '+639454675801');
  assert.equal(res.display, '0945 467 5801');
  assert.equal(res.isMobile, true);
  assert.equal(res.waMeUrl, 'https://wa.me/639454675801');
  assert.equal(buildWaMeUrl(res.e164, 'Hi po!'), 'https://wa.me/639454675801?text=Hi%20po!');
});

test('normalizePhPhone extracts PH mobile from combined landline+mobile strings (Review Focus #1)', () => {
  const combined = normalizePhPhone('(02) 8123-4567 / 0917-123-4567 loc 101');
  assert.equal(combined.isMobile, true);
  assert.equal(combined.e164, '+639171234567');
  const intl = normalizePhPhone('+63 (917) 123 4567 ext 2');
  assert.equal(intl.isMobile, true);
  assert.equal(intl.e164, '+639171234567');
});

test('normalizePhPhone classifies PH landlines with isMobile=false and null waMeUrl', () => {
  const landline = normalizePhPhone('(02) 8812-3456');
  assert.equal(landline.isMobile, false);
  assert.equal(landline.waMeUrl, null);
  assert.equal(landline.normalized, '0288123456');
});

test('url-normalize classifies social-only, free subdomains, and file links', () => {
  assert.equal(normalizeWebsiteUrl('glamsalon.ph'), 'https://glamsalon.ph');
  assert.equal(extractRootDomain('https://www.sub.glamsalon.ph/book'), 'glamsalon.ph');
  assert.equal(extractRootDomain('https://www.clinic.com.ph/about'), 'clinic.com.ph');
  assert.deepEqual(classifySocialUrl('https://m.facebook.com/Mkevindesu'), { isSocial: true, platform: 'facebook' });
  assert.deepEqual(classifySocialUrl('https://linktr.ee/cafeph'), { isSocial: true, platform: 'linktree' });
  assert.equal(isFreeSubdomain('https://glowsalon.wixsite.com/home'), true);
  assert.equal(isFreeSubdomain('https://glowsalon.ph'), false);
  assert.equal(isNonWebsiteFileUrl('https://drive.google.com/file/d/123/view'), true);
  assert.equal(isNonWebsiteFileUrl('https://example.ph/menu.pdf'), true);
});

test('csv parses quoted commas/newlines and neutralizes formula injection on export', () => {
  const rows = parseCsv('name,city,phone\n"J&J Salon, Makati","Makati","09171234567"\n');
  assert.equal(rows.length, 1);
  assert.equal(rows[0].name, 'J&J Salon, Makati');
  const out = toCsv([{ name: '=SUM(A1)', city: 'Cebu' }], ['name', 'city']);
  assert.match(out, /'=SUM\(A1\)/);
});

test('niches exports 10 PH presets and resolves fuzzy names to presets', () => {
  assert.equal(NICHES.length, 10);
  assert.equal(getNichePreset('dental clinic').id, 'dental');
  assert.equal(getNichePreset('coffee shop').id, 'coffee_shop');
  assert.equal(getNichePreset('unknown custom').id, 'local_service');
});
