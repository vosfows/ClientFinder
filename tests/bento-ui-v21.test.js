import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createAppServer } from '../src/server/server.js';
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

test('app.js wires Bento theme toggle, queue click-throughs, preset chips, row-click isolation, 4-tab drawer, rated_only, settings tabs, and shortcuts (Review Focus #5)', () => {
  const js = fs.readFileSync(new URL('../public/app.js', import.meta.url), 'utf8');

  for (const token of [
    "./ui-icons.js",
    'scoreRingHtml',
    'phcf-theme',
    'btnThemeToggle',
    'dataset.theme',
    'navBadgeQueue',
    'navBadgeLeads',
    'topbarQuotaPill',
    'ratedNoSite',
    'not_closed',
    'engaged',
    'syncFilterChips',
    'btnToggleMoreFilters',
    'btnClearFilters',
    'leadsResultCount',
    "closest('a, button, input, select, label')",
    'drawerTab',
    'data-drawer-tab',
    'drawer-alerts',
    'drawer-tabs',
    'drawer-tab-panel',
    'rated_only',
    'campaign-progress',
    'data-settings-tab',
    'data-settings-pane',
    "e.key === 'Escape'",
    "e.key.toLowerCase() === 'k'",
  ]) {
    assert.ok(js.includes(token), `app.js missing ${token}`);
  }

  // Verify safety banners render before .drawer-tabs so they are never hidden behind a tab
  const alertsIdx = js.indexOf('drawer-alerts');
  const tabsIdx = js.indexOf('drawer-tabs');
  assert.ok(alertsIdx > 0 && tabsIdx > alertsIdx, 'drawer-alerts must render above drawer-tabs');

  // Verify no duplicate rating string inside the Website Audit column of the leads table
  assert.doesNotMatch(js, /No Maps rating/);
});

test('server serves Minimal Bento static assets (/ui-icons.js, /styles.css, /app.js, /) with HTTP 200', async () => {
  const app = createAppServer({ dbPath: ':memory:' });
  try {
    for (const url of ['/', '/styles.css', '/ui-icons.js', '/app.js']) {
      const res = await app.inject({ method: 'GET', url });
      assert.equal(res.status, 200, `${url} should return 200`);
    }
  } finally {
    await app.close();
  }
});

test('hidden Settings tab validation switches to invalid pane and drawer action buttons restore original HTML on failure (Review Important #1 & Minor #1)', () => {
  const html = fs.readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');
  const js = fs.readFileSync(new URL('../public/app.js', import.meta.url), 'utf8');

  assert.match(html, /<form[^>]*id="settingsForm"[^>]*novalidate/i, '#settingsForm must use novalidate so hidden tabs never silently block submit');
  assert.match(js, /checkValidity\(\)/, 'settingsForm submit handler must validate fields across hidden tabs');
  assert.match(js, /reportValidity\(\)/, 'settingsForm submit handler must report validity after switching to invalid tab');
  assert.match(js, /closest\('\[data-settings-pane\]'\)/, 'settingsForm submit handler must locate owning settings pane');

  // Drawer action buttons must restore original HTML/icon in finally on failure
  const sendBlock = js.slice(js.indexOf("getElementById('btnSendDirectEmail')"), js.indexOf("getElementById('drawerBookCallForm')"));
  assert.match(sendBlock, /origHtml/, 'btnSendDirectEmail must snapshot origHtml');
  assert.match(sendBlock, /btn\.innerHTML\s*=\s*origHtml/, 'btnSendDirectEmail must restore origHtml in finally');

  const analyzeBlock = js.slice(js.indexOf("getElementById('btnAnalyzeSite')"), js.indexOf("getElementById('btnMarkOptOut')"));
  assert.match(analyzeBlock, /origHtml/, 'btnAnalyzeSite must snapshot origHtml');
  assert.match(analyzeBlock, /btn\.innerHTML\s*=\s*origHtml/, 'btnAnalyzeSite must restore origHtml in finally');

  const proposalBlock = js.slice(js.indexOf("getElementById('btnGenerateProposal')"), js.indexOf("getElementById('btnCopyProposal')"));
  assert.match(proposalBlock, /origHtml/, 'btnGenerateProposal must snapshot origHtml');
  assert.match(proposalBlock, /btn\.innerHTML\s*=\s*origHtml/, 'btnGenerateProposal must restore origHtml in finally');
});

test('drawer-tabs sets flex-shrink: 0 so scrolling drawer content (e.g. AI Site Critique) never collapses the 4 tab buttons', () => {
  const css = fs.readFileSync(new URL('../public/styles.css', import.meta.url), 'utf8');
  const match = css.match(/\.drawer-tabs\s*\{([^}]*)\}/);
  assert.ok(match, '.drawer-tabs CSS rule must exist');
  assert.match(match[1], /flex-shrink\s*:\s*0/, '.drawer-tabs has overflow-x: auto inside flex-column .drawer-body and must set flex-shrink: 0');
});

test('styles.css disables accidental double-click text selection on UI chrome while keeping inputs and textareas selectable', () => {
  const css = fs.readFileSync(new URL('../public/styles.css', import.meta.url), 'utf8');
  const bodyMatch = css.match(/\nbody\s*\{([^}]*)\}/);
  assert.ok(bodyMatch, 'body CSS rule must exist');
  assert.match(bodyMatch[1], /user-select\s*:\s*none/, 'body must set user-select: none');
  assert.match(css, /input,\s*textarea[\s\S]{0,60}\{[^}]*user-select\s*:\s*text/, 'inputs and textareas must remain selectable');
});

test('topbar exposes Sync/Refresh button wired to POST /api/restart, /api/health bootId polling, and reload', () => {
  const html = fs.readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');
  const js = fs.readFileSync(new URL('../public/app.js', import.meta.url), 'utf8');

  assert.ok(html.includes('id="btnSyncApp"'), 'index.html must include #btnSyncApp');
  const syncIdx = js.indexOf("getElementById('btnSyncApp')");
  const nextIdx = js.indexOf("getElementById('topbarQuotaPill')", syncIdx);
  assert.ok(syncIdx > 0 && nextIdx > syncIdx, 'app.js must bind #btnSyncApp');
  const syncBlock = js.slice(syncIdx, nextIdx);
  assert.match(syncBlock, /\/api\/restart/, '#btnSyncApp must trigger /api/restart');
  assert.match(syncBlock, /\/api\/health/, '#btnSyncApp must poll /api/health');
  assert.match(syncBlock, /bootId/, '#btnSyncApp must wait for a fresh server bootId');
  assert.match(syncBlock, /location\.reload/, '#btnSyncApp must reload the UI');
});

test('app uses the Modern Lead Radar / Compass Pin SVG logo in favicon.svg and topbar brand-mark (no PH letters)', () => {
  const favicon = fs.readFileSync(new URL('../public/favicon.svg', import.meta.url), 'utf8');
  const html = fs.readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');

  assert.doesNotMatch(favicon, /<text\b/i, 'favicon.svg should be a clean geometric symbol without text letters');
  assert.match(favicon, /<circle\b/i, 'favicon.svg should include radar rings / ping');
  assert.match(favicon, /<path\b/i, 'favicon.svg should include the compass/map pin path');

  const brandBlock = html.slice(html.indexOf('class="brand-mark"'), html.indexOf('class="brand-title"'));
  assert.match(brandBlock, /<svg\b/i, 'topbar .brand-mark should render the inline SVG logo');
  assert.doesNotMatch(brandBlock, />PH</, 'topbar .brand-mark should no longer render plain PH letters');
});
