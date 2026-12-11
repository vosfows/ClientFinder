import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { icon, scoreRingHtml } from '../public/ui-icons.js';

test('ui-icons provides offline inline SVGs and clamps/escapes score rings safely (Review Focus #5)', () => {
  for (const name of ['sun', 'moon', 'search', 'whatsapp', 'mapPin', 'sparkles', 'sliders', 'calendar', 'bolt', 'users']) {
    const svg = icon(name);
    assert.match(svg, /^<svg\b[^>]*aria-hidden="true"/, `icon(${name}) must render inline aria-hidden svg`);
    assert.doesNotMatch(svg, /https?:\/\//i, `icon(${name}) must stay 100% offline`);
  }

  const hotRing = scoreRingHtml(92, 'Hot');
  assert.match(hotRing, /--score:92/);
  assert.match(hotRing, /score-ring-Hot/);
  assert.match(hotRing, />92</);

  const clampedLow = scoreRingHtml(-15, 'Skip');
  assert.match(clampedLow, /--score:0/);
  assert.match(clampedLow, />0</);

  const clampedHigh = scoreRingHtml(140, 'Hot', 'lg');
  assert.match(clampedHigh, /--score:100/);
  assert.match(clampedHigh, /score-ring-lg/);

  const malicious = scoreRingHtml('bad<script>', 'Hot"><script>alert(1)</script>');
  assert.match(malicious, /--score:0/);
  assert.doesNotMatch(malicious, /<script>/i);
  assert.match(malicious, /score-ring-Warm/);
});

test('Minimal Bento index.html and styles.css define zero-FOUC Light/Dark theme, top pill nav, preset chips, rated_only, and tabbed Settings', () => {
  const html = fs.readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');
  const css = fs.readFileSync(new URL('../public/styles.css', import.meta.url), 'utf8');

  // Zero-FOUC theme bootstrap in <head> before stylesheet paint
  const headMatch = html.match(/<head>([\s\S]*?)<\/head>/i);
  assert.ok(headMatch, 'index.html must contain <head>');
  assert.match(headMatch[1], /phcf-theme/);
  assert.match(headMatch[1], /dataset\.theme/);

  for (const token of [
    'btnThemeToggle',
    'btnQuickSearch',
    'topbarQuotaPill',
    'mainNav',
    'navBadgeQueue',
    'navBadgeLeads',
    'chip-group',
    'btnToggleMoreFilters',
    'advancedFilters',
    'btnClearFilters',
    'leadsResultCount',
    'value="not_closed"',
    'value="engaged"',
    'name="rated_only"',
    'settingsTabs',
    'settings-sticky-bar',
    // Preserve v2 required IDs
    'btnRunFollowups',
    'upcomingConsultationsList',
    'btnTestMail',
    'smtp_user',
    'booking_url',
    'package_starter_price',
  ]) {
    assert.ok(html.includes(token), `index.html missing ${token}`);
  }

  // Offline constraint: no external CDN font/CSS URLs
  assert.doesNotMatch(html, /https?:\/\/fonts\.googleapis|cdn\.jsdelivr|unpkg\.com/i);

  for (const token of [
    '[data-theme="dark"]',
    '--hero-bg',
    '.topbar',
    '.nav-pills',
    '.score-ring',
    '.chip-group',
    '.drawer-tabs',
    '.settings-sticky-bar',
    '.campaign-progress',
    '.toast-success',
    '.toast-error',
  ]) {
    assert.ok(css.includes(token), `styles.css missing ${token}`);
  }
});
