import {
  exportPreviewToPng,
  downloadStandaloneHtml,
  openPreviewInNewTab,
  toggleMockupBanner,
} from './mockup-exporter.js';
import { icon, scoreRingHtml } from './ui-icons.js';

const state = {
  view: 'queue',
  settingsTab: 'profile',
  drawerLeadId: null,
  drawerTab: 'audit',
  niches: [],
  campaigns: [],
  settings: null,
  quotas: null,
  mail: null,
  metrics: null,
  currentLead: null,
  mockup: { leadId: null, baseHtml: '', html: '', fileName: 'preview.html', width: 390 },
};

function esc(val) {
  return String(val ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function safeHref(url) {
  if (!url) return null;
  const s = String(url).trim();
  if (/^(https?:\/\/|mailto:)/i.test(s)) return s;
  return null;
}

function shortHost(url) {
  if (!url) return '';
  try {
    const parsed = new URL(url);
    return parsed.hostname.replace(/^www\./i, '') + (parsed.pathname && parsed.pathname !== '/' ? parsed.pathname.slice(0, 24) : '');
  } catch {
    return String(url).slice(0, 36);
  }
}

function hasPositiveRating(lead) {
  return Number(lead?.rating || 0) > 0 || Number(lead?.review_count || 0) > 0;
}

function formatRatingSummary(lead) {
  if (!hasPositiveRating(lead)) return 'Unrated';
  const stars = Number(lead.rating || 0).toFixed(1);
  const reviews = Number(lead.review_count || 0);
  return `★ ${stars} (${reviews})`;
}

function isClosedLead(lead) {
  return lead.business_state === 'temporarily_closed' || lead.business_state === 'permanently_closed';
}

function statusBadge(lead) {
  if (!isClosedLead(lead)) return '';
  const permanent = lead.business_state === 'permanently_closed';
  const label = permanent ? 'Permanently Closed' : 'Temporarily Closed';
  const raw = esc(lead.business_status || '');
  return `<span class="badge ${permanent ? 'badge-closed' : 'badge-temp'}" title="${raw}">${label}</span>`;
}

function geoBadge(lead) {
  if (isClosedLead(lead)) return statusBadge(lead);
  if (lead.source_provider === 'serper_web' && !lead.google_maps_url) return '';
  const level = lead.geo_accuracy;
  if (!level || level === 'ok') return '';
  const label = level === 'bad' ? 'Bad Map Data' : 'Rough Map Data';
  const reason = esc(lead.geo_accuracy_reason || '');
  return `<span class="badge badge-geo-${esc(level)}" title="${reason}">${label}</span>`;
}

let toastTimer = null;
function toast(message, durationMs = 3200, variant = 'default') {
  const el = document.getElementById('toast');
  el.textContent = message;
  el.className = `toast show${variant === 'success' ? ' toast-success' : variant === 'error' ? ' toast-error' : ''}`;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), durationMs);
}

async function api(path, opts = {}) {
  const res = await fetch(path, {
    headers: { 'Content-Type': 'application/json', ...(opts.headers || {}) },
    ...opts,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
  return data;
}

async function copyText(text, label = 'Copied to clipboard') {
  try {
    await navigator.clipboard.writeText(text);
    toast(label, 2600, 'success');
  } catch {
    toast('Copy failed — please select text manually', 3500, 'error');
  }
}

function runSafe(fn) {
  return async (...args) => {
    try {
      await fn(...args);
    } catch (err) {
      toast(err.message || 'Something went wrong', 4500, 'error');
    }
  };
}

// ==================== THEME (LIGHT / DARK) ====================
function applyTheme(theme) {
  const next = theme === 'dark' ? 'dark' : 'light';
  document.documentElement.dataset.theme = next;
  try {
    localStorage.setItem('phcf-theme', next);
  } catch {
    // Ignore storage quota / privacy mode restrictions
  }
  const meta = document.getElementById('metaThemeColor');
  if (meta) meta.setAttribute('content', next === 'dark' ? '#090a0f' : '#f6f7f9');
  const iconEl = document.getElementById('themeToggleIcon');
  const labelEl = document.getElementById('themeToggleLabel');
  if (iconEl) iconEl.innerHTML = icon(next === 'dark' ? 'sun' : 'moon');
  if (labelEl) labelEl.textContent = next === 'dark' ? 'Light' : 'Dark';
}

function toggleTheme() {
  const current = document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light';
  applyTheme(current === 'dark' ? 'light' : 'dark');
}

// ==================== NAVIGATION & TOPBAR STATUS ====================
function switchView(viewName) {
  state.view = viewName;
  document.querySelectorAll('.nav-item').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.view === viewName);
  });
  document.querySelectorAll('.view').forEach((sec) => {
    sec.classList.toggle('active', sec.id === `view-${viewName}`);
  });
  if (viewName === 'queue') loadQueue().catch((e) => toast(e.message, 4000, 'error'));
  if (viewName === 'leads') loadLeads().catch((e) => toast(e.message, 4000, 'error'));
  if (viewName === 'campaigns') loadCampaigns().catch((e) => toast(e.message, 4000, 'error'));
  if (viewName === 'settings') loadSettings().catch((e) => toast(e.message, 4000, 'error'));
}

function switchSettingsTab(tabName) {
  state.settingsTab = tabName;
  document.querySelectorAll('[data-settings-tab]').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.settingsTab === tabName);
  });
  document.querySelectorAll('[data-settings-pane]').forEach((pane) => {
    pane.classList.toggle('active', pane.dataset.settingsPane === tabName);
  });
}

function renderTopbarStatus(quotas = state.quotas, mail = state.mail, metrics = state.metrics) {
  if (metrics) {
    const queueCount = Number(metrics.hotReady || 0) + Number(metrics.followupsDue || 0);
    const qBadge = document.getElementById('navBadgeQueue');
    if (qBadge) {
      qBadge.textContent = String(queueCount);
      qBadge.style.display = queueCount > 0 ? 'inline-flex' : 'none';
    }
    const lBadge = document.getElementById('navBadgeLeads');
    if (lBadge) lBadge.textContent = String(metrics.totalLeads ?? 0);
  }
  const pill = document.getElementById('topbarQuotaPill');
  if (!pill) return;
  const parts = [];
  if (mail) {
    parts.push(`Mail ${mail.emailsSentToday ?? 0}/${mail.dailyEmailCap ?? 15}`);
  }
  if (quotas?.serper) {
    parts.push(`Serper ${quotas.serper.used}/${quotas.serper.cap}`);
  }
  pill.innerHTML = `${icon('sparkles')}<span>${esc(parts.join(' · ') || 'Quotas')}</span>`;
}

// ==================== VIEW 1: BENTO QUEUE ====================
function formatLeadCard(lead, { isFollowup = false } = {}) {
  const topFinding = (lead.audit_findings || []).find((f) => f.safe_for_outreach)?.label || lead.website_status;
  const waHref = safeHref(lead.wa_me_url);
  const mapsHref = safeHref(lead.google_maps_url);
  return `
    <div class="lead-card">
      <div class="lead-card-left">
        ${scoreRingHtml(lead.score, lead.tier, 'md')}
        <div style="min-width:0;flex:1;">
          <div class="lead-title">
            <span>${esc(lead.name)}</span>
            <span class="badge badge-${esc(lead.tier)}">${esc(lead.tier)}</span>
            <span class="badge badge-stage">${esc(lead.stage)}</span>
            ${lead.needs_manual_check ? '<span class="badge badge-check">Manual Check</span>' : ''}
            ${geoBadge(lead)}
          </div>
          <div class="lead-meta">${esc(lead.niche)} · ${esc(lead.city || 'PH')} · ${esc(formatRatingSummary(lead))} · ${esc(lead.phone_display || lead.email || 'Check contacts')}</div>
          <div class="lead-finding">${esc(topFinding)}</div>
        </div>
      </div>
      <div class="lead-actions">
        ${waHref ? `<a class="btn btn-wa btn-xs" href="${esc(waHref)}" target="_blank" rel="noopener" title="Open WhatsApp">${icon('whatsapp')}<span>WA</span></a>` : ''}
        ${mapsHref ? `<a class="btn btn-secondary btn-xs" href="${esc(mapsHref)}" target="_blank" rel="noopener" title="Open Google Maps">${icon('mapPin')}<span>Maps</span></a>` : ''}
        ${
          isFollowup
            ? `<button class="btn btn-accent btn-sm" data-action="log-followup" data-id="${lead.id}">Log Follow-up</button>
               <button class="btn btn-secondary btn-sm" data-action="snooze" data-id="${lead.id}">Snooze +3d</button>`
            : ''
        }
        <button class="btn btn-primary btn-sm" data-action="open-lead" data-id="${lead.id}">Open</button>
      </div>
    </div>
  `;
}

async function loadQueue() {
  const data = await api('/api/queue');
  state.quotas = data.quotas;
  state.mail = data.mail;
  state.metrics = data.metrics;
  renderTopbarStatus(data.quotas, data.mail, data.metrics);

  const m = data.metrics;
  const cap = data.mail?.dailyEmailCap || 15;
  const sentToday = m.emailsSentToday || 0;
  const mailPct = Math.min(100, Math.round((sentToday / Math.max(1, cap)) * 100));

  document.getElementById('queueMetrics').innerHTML = `
    <div class="metric-card metric-card-hero">
      <div class="metric-top">
        <span class="metric-label">Today's Focus</span>
        ${icon('bolt')}
      </div>
      <div class="metric-value">${esc(m.hotReady)} Hot · ${esc(m.followupsDue)} Due</div>
      <div>
        <div class="metric-sub"><span>${esc(sentToday)} / ${esc(cap)} emails sent today</span><span>${mailPct}%</span></div>
        <div class="progress-track"><div class="progress-fill" style="width:${mailPct}%"></div></div>
      </div>
    </div>
    <button type="button" class="metric-card metric-card-clickable" data-queue-jump="rated_no_site">
      <div class="metric-top">
        <span class="metric-label">★ Rated · No Site</span>
        ${icon('star')}
      </div>
      <div class="metric-value">${esc(m.ratedNoSite ?? 0)}</div>
      <div class="metric-sub"><span>Not closed · filter list</span>${icon('arrowRight')}</div>
    </button>
    <button type="button" class="metric-card metric-card-clickable" data-queue-jump="calls">
      <div class="metric-top">
        <span class="metric-label">Upcoming Calls</span>
        ${icon('calendar')}
      </div>
      <div class="metric-value">${esc(m.upcomingConsultations || 0)}</div>
      <div class="metric-sub"><span>Booked consultations</span>${icon('arrowRight')}</div>
    </button>
    <button type="button" class="metric-card metric-card-clickable" data-queue-jump="engaged">
      <div class="metric-top">
        <span class="metric-label">Replied / Calls / Won</span>
        ${icon('check')}
      </div>
      <div class="metric-value">${esc(m.repliesAndCalls || 0)}</div>
      <div class="metric-sub"><span>Active closing pipeline</span>${icon('arrowRight')}</div>
    </button>
  `;

  const consultPanel = document.getElementById('consultationsPanel');
  const consultList = document.getElementById('upcomingConsultationsList');
  if (data.upcomingConsultations && data.upcomingConsultations.length > 0) {
    consultPanel.style.display = 'block';
    consultList.innerHTML = data.upcomingConsultations
      .map((l) => {
        const dt = l.consultation_at ? new Date(l.consultation_at).toLocaleString() : 'Scheduled';
        const link = safeHref(l.meeting_link);
        return `
          <div class="lead-card">
            <div class="lead-card-left">
              ${scoreRingHtml(l.score, l.tier, 'sm')}
              <div>
                <div class="lead-title">
                  <span>${esc(l.name)}</span>
                  <span class="badge badge-active">Call Booked</span>
                </div>
                <div class="lead-meta">${esc(dt)} · ${esc(l.city || 'PH')} · ${esc(l.phone_display || l.email || '')}</div>
              </div>
            </div>
            <div class="lead-actions">
              ${link ? `<a class="btn btn-accent btn-sm" href="${esc(link)}" target="_blank" rel="noopener">Join Call</a>` : ''}
              <a class="btn btn-secondary btn-sm" href="/api/leads/${l.id}/consultation.ics">${icon('download')}<span>.ics</span></a>
              <button class="btn btn-primary btn-sm" data-action="open-lead" data-id="${l.id}">Call Prep</button>
            </div>
          </div>`;
      })
      .join('');
  } else {
    consultPanel.style.display = 'none';
  }

  const manualBtn = document.getElementById('btnQuickManualCheck');
  if (m.manualCheckCount > 0) {
    manualBtn.style.display = 'inline-flex';
    manualBtn.textContent = `Needs Manual Check (${m.manualCheckCount})`;
  } else {
    manualBtn.style.display = 'none';
  }

  document.getElementById('followupsDueList').innerHTML = data.followupsDue.length
    ? data.followupsDue.map((l) => formatLeadCard(l, { isFollowup: true })).join('')
    : '<div class="empty-state">No follow-ups due today. Send an initial email or mark leads as Contacted to auto-schedule Day-3 and Day-7 reminders.</div>';

  document.getElementById('freshHotList').innerHTML = data.hotLeads.length
    ? data.hotLeads.map((l) => formatLeadCard(l)).join('')
    : '<div class="empty-state">No fresh Hot leads yet. Create &amp; run a Campaign or add a business manually.</div>';
}

// ==================== VIEW 2: ALL LEADS & PRESET CHIPS ====================
function resetLeadFilters() {
  document.getElementById('filterSearch').value = '';
  document.getElementById('filterStage').value = 'all';
  document.getElementById('filterTier').value = 'all';
  document.getElementById('filterNiche').value = 'all';
  document.getElementById('filterMaps').value = 'all';
  document.getElementById('filterGeo').value = 'all';
  document.getElementById('filterStatus').value = 'all';
  document.getElementById('filterIntent').value = 'all';
  document.getElementById('filterManualCheck').checked = false;
  syncFilterChips();
}

function getLeadFilterState() {
  return {
    q: document.getElementById('filterSearch').value.trim(),
    stage: document.getElementById('filterStage').value,
    tier: document.getElementById('filterTier').value,
    niche: document.getElementById('filterNiche').value,
    maps: document.getElementById('filterMaps').value,
    geo: document.getElementById('filterGeo').value,
    status: document.getElementById('filterStatus').value,
    intent: document.getElementById('filterIntent').value,
    manual: document.getElementById('filterManualCheck').checked,
  };
}

function syncFilterChips() {
  const f = getLeadFilterState();
  const activeCount = [
    f.stage !== 'all',
    f.tier !== 'all',
    f.niche !== 'all',
    f.maps !== 'all',
    f.geo !== 'all',
    f.status !== 'all',
    f.intent !== 'all',
    f.manual,
  ].filter(Boolean).length;
  const hasAny = activeCount > 0 || Boolean(f.q);

  const badge = document.getElementById('activeFilterCount');
  if (badge) {
    badge.textContent = String(activeCount);
    badge.style.display = activeCount > 0 ? 'inline-flex' : 'none';
  }
  const clearBtn = document.getElementById('btnClearFilters');
  if (clearBtn) clearBtn.style.display = hasAny ? 'inline-flex' : 'none';

  document.querySelectorAll('#quickFilterChips .chip[data-preset]').forEach((chip) => {
    const p = chip.dataset.preset;
    let on = false;
    if (p === 'all') on = !hasAny;
    else if (p === 'rated_no_site') on = f.maps === 'rated_no_site' && f.status === 'not_closed';
    else if (p === 'rated') on = f.maps === 'rated';
    else if (p === 'actively_looking') on = f.intent === 'actively_looking';
    else if (p === 'not_closed') on = f.status === 'not_closed';
    else if (p === 'exact_pin') on = f.geo === 'ok';
    else if (p === 'hot') on = f.tier === 'Hot';
    else if (p === 'manual_check') on = f.manual;
    chip.classList.toggle('active', on);
  });
}

function applyFilterPreset(preset) {
  const f = getLeadFilterState();
  if (preset === 'all') {
    resetLeadFilters();
  } else if (preset === 'rated_no_site') {
    const already = f.maps === 'rated_no_site' && f.status === 'not_closed';
    document.getElementById('filterMaps').value = already ? 'all' : 'rated_no_site';
    document.getElementById('filterStatus').value = already ? 'all' : 'not_closed';
  } else if (preset === 'rated') {
    document.getElementById('filterMaps').value = f.maps === 'rated' ? 'all' : 'rated';
  } else if (preset === 'actively_looking') {
    document.getElementById('filterIntent').value = f.intent === 'actively_looking' ? 'all' : 'actively_looking';
  } else if (preset === 'not_closed') {
    document.getElementById('filterStatus').value = f.status === 'not_closed' ? 'all' : 'not_closed';
  } else if (preset === 'exact_pin') {
    document.getElementById('filterGeo').value = f.geo === 'ok' ? 'all' : 'ok';
  } else if (preset === 'hot') {
    document.getElementById('filterTier').value = f.tier === 'Hot' ? 'all' : 'Hot';
  } else if (preset === 'manual_check') {
    document.getElementById('filterManualCheck').checked = !f.manual;
  }
  syncFilterChips();
  loadLeads().catch((e) => toast(e.message, 4000, 'error'));
}

async function loadLeads() {
  syncFilterChips();
  const f = getLeadFilterState();
  const params = new URLSearchParams();
  if (f.q) params.set('q', f.q);
  if (f.stage !== 'all') params.set('stage', f.stage);
  if (f.tier !== 'all') params.set('tier', f.tier);
  if (f.niche !== 'all') params.set('niche', f.niche);
  if (f.manual) params.set('manual_check', '1');
  if (f.maps !== 'all') params.set('maps', f.maps);
  if (f.geo !== 'all') params.set('geo', f.geo);
  if (f.status !== 'all') params.set('status', f.status);
  if (f.intent !== 'all') params.set('intent', f.intent);

  document.getElementById('btnExportCsv').href = `/api/leads/export.csv?${params.toString()}`;
  const { leads } = await api(`/api/leads?${params.toString()}`);

  const countEl = document.getElementById('leadsResultCount');
  if (countEl) {
    countEl.textContent = `Showing ${leads.length} lead${leads.length === 1 ? '' : 's'}`;
  }

  const tbody = document.getElementById('leadsTableBody');
  if (!leads.length) {
    tbody.innerHTML = '<tr><td colspan="6" class="empty-state">No leads match your current filters.</td></tr>';
    return;
  }

  tbody.innerHTML = leads
    .map((l) => {
      const waHref = safeHref(l.wa_me_url);
      const emailHref = l.email ? `mailto:${encodeURIComponent(l.email)}` : null;
      const mapsHref = safeHref(l.google_maps_url);
      const fbHref = safeHref(l.facebook_url);
      const webHref = safeHref(l.website_url);
      const contactPills = [
        waHref ? `<a class="btn btn-wa btn-xs" href="${esc(waHref)}" target="_blank" rel="noopener" title="${esc(l.phone_display || 'WhatsApp')}">${icon('whatsapp')}<span>WA</span></a>` : '',
        !waHref && l.phone_display ? `<span class="badge badge-stage" title="Phone">${icon('phone')}${esc(l.phone_display)}</span>` : '',
        emailHref ? `<a class="btn btn-secondary btn-xs" href="${esc(emailHref)}" title="${esc(l.email)}">${icon('mail')}<span>Email</span></a>` : '',
        mapsHref ? `<a class="btn btn-secondary btn-xs" href="${esc(mapsHref)}" target="_blank" rel="noopener" title="Google Maps">${icon('mapPin')}<span>Maps</span></a>` : '',
        fbHref ? `<a class="btn btn-fb btn-xs" href="${esc(fbHref)}" target="_blank" rel="noopener" title="Facebook">FB</a>` : '',
      ]
        .filter(Boolean)
        .join('');

      const seqActive = Boolean(
        l.stage === 'Contacted' && l.email_sequence_enabled && !l.do_not_contact && Number(l.followup_count || 0) < 2
      );

      return `
        <tr data-lead-id="${l.id}">
          <td>
            <div class="score-cell">
              ${scoreRingHtml(l.score, l.tier, 'sm')}
              <div>
                <span class="badge badge-${esc(l.tier)}">${esc(l.tier)}</span>
                ${l.needs_manual_check ? '<div style="margin-top:4px;"><span class="badge badge-check">Manual</span></div>' : ''}
              </div>
            </div>
          </td>
          <td>
            <div style="font-weight:700;display:flex;gap:6px;align-items:center;flex-wrap:wrap;">
              <span>${esc(l.name)}</span>
              ${l.lead_intent === 'actively_looking' ? '<span class="badge badge-active">⚡ Actively Looking</span>' : ''}
            </div>
            <div class="muted xs" style="display:flex;gap:6px;flex-wrap:wrap;align-items:center;margin-top:3px;">
              <span>${esc(l.niche)} · ${esc(l.city || 'PH')} · ${esc(formatRatingSummary(l))}</span>
              ${geoBadge(l)}
            </div>
          </td>
          <td>
            <div style="display:flex;gap:5px;flex-wrap:wrap;align-items:center;">
              <span class="badge ${l.website_status === 'missing' || l.website_status === 'social_only' ? 'badge-Hot' : 'badge-stage'}">${esc(l.website_status)}</span>
              ${l.pagespeed_mobile != null ? `<span class="badge ${l.pagespeed_mobile < 50 ? 'badge-Hot' : l.pagespeed_mobile < 90 ? 'badge-Warm' : 'badge-active'}" title="Google PageSpeed Mobile">Mob ${esc(l.pagespeed_mobile)}</span>` : ''}
            </div>
            <div class="muted xs" style="margin-top:4px;">
              ${webHref ? `<a href="${esc(webHref)}" target="_blank" rel="noopener" style="color:inherit;text-decoration:underline;">${esc(shortHost(webHref))}</a>` : 'No website listed'}
            </div>
          </td>
          <td>
            <div class="contact-pills">${contactPills || '<span class="muted xs">None yet</span>'}</div>
          </td>
          <td>
            <div style="display:flex;flex-direction:column;gap:4px;align-items:flex-start;">
              <span class="badge badge-stage">${esc(l.stage)}</span>
              ${seqActive ? '<span class="badge badge-seq">Auto Seq</span>' : ''}
              ${l.do_not_contact ? '<span class="badge badge-optout">Opted Out</span>' : ''}
            </div>
          </td>
          <td>
            <button class="btn btn-secondary btn-sm" data-action="open-lead" data-id="${l.id}">Inspect</button>
          </td>
        </tr>
      `;
    })
    .join('');
}

// ==================== 4-TAB FLOATING LEAD DRAWER ====================
function setDrawerTab(tabName) {
  state.drawerTab = tabName;
  document.querySelectorAll('#drawerBody [data-drawer-tab]').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.drawerTab === tabName);
  });
  document.querySelectorAll('#drawerBody [data-drawer-panel]').forEach((panel) => {
    panel.classList.toggle('active', panel.dataset.drawerPanel === tabName);
  });
}

async function openLeadDrawer(id) {
  const { lead } = await api(`/api/leads/${id}`);
  if (String(state.drawerLeadId) !== String(lead.id)) {
    state.drawerLeadId = lead.id;
    state.drawerTab = 'audit';
  }
  state.currentLead = lead;
  renderLeadDrawer(lead);
  document.getElementById('leadDrawerBackdrop').classList.add('open');
}

function renderPsGauge(label, score) {
  const num = score != null && Number.isFinite(Number(score)) ? Math.max(0, Math.min(100, Math.round(Number(score)))) : null;
  const cls = num == null ? '' : num >= 90 ? 'ps-good' : num >= 50 ? 'ps-mid' : 'ps-poor';
  const statusText = num == null ? 'Not run yet' : num >= 90 ? 'Fast' : num >= 50 ? 'Needs work' : 'Poor';
  return `
    <div class="ps-gauge">
      <div class="ps-ring ${cls}" style="--ps:${num ?? 0}"><span class="ps-ring-inner">${num ?? '—'}</span></div>
      <div>
        <div style="font-weight:700;font-size:12.5px;">${esc(label)}</div>
        <div class="xs muted">${esc(statusText)}${num != null ? ' · /100' : ''}</div>
      </div>
    </div>
  `;
}

function renderLeadDrawer(lead) {
  document.getElementById('drawerScoreRing').innerHTML = scoreRingHtml(lead.score, lead.tier, 'lg');
  document.getElementById('drawerTitle').textContent = lead.name;
  document.getElementById('drawerSub').textContent = [
    lead.niche,
    lead.city || 'PH',
    formatRatingSummary(lead),
    lead.address || '',
  ]
    .filter(Boolean)
    .join(' · ');

  const drafts = lead.outreach_drafts || {};
  const waHref = lead.wa_me_url
    ? `${lead.wa_me_url}${drafts.whatsapp ? `?text=${encodeURIComponent(drafts.whatsapp)}` : ''}`
    : null;
  const emailHref = lead.email
    ? `mailto:${encodeURIComponent(lead.email)}?subject=${encodeURIComponent(drafts.email_subject || `Website idea for ${lead.name}`)}&body=${encodeURIComponent(drafts.email_body || '')}`
    : null;
  const fbHref = safeHref(lead.facebook_url);
  const webHref = safeHref(lead.website_url);
  const mapsHref = safeHref(lead.google_maps_url);
  const sourceHref = safeHref(lead.source_url);
  const isPdfOnly = (lead.audit_findings || []).some((f) => f.code === 'pdf_only_site');
  const canPageSpeed = Boolean(lead.website_url && ((lead.website_status === 'live' && !isPdfOnly) || lead.website_status === 'audit_blocked'));

  const stages = ['New', 'Contacted', 'Replied', 'Call Booked', 'Won', 'Lost', 'Skip'];
  const findingsHtml = (lead.audit_findings || []).length
    ? lead.audit_findings
        .map((f) => `<li><span>${esc(f.label)}</span><strong>${f.points >= 0 ? '+' : ''}${esc(f.points)}</strong></li>`)
        .join('')
    : '<li class="muted">No audit gaps flagged.</li>';

  const activitiesHtml = (lead.activities || []).length
    ? lead.activities
        .map(
          (a) =>
            `<li><strong>${esc(a.type)}</strong> — ${esc(a.summary)} <span class="muted">(${esc(a.created_at.slice(0, 16).replace('T', ' '))})</span></li>`
        )
        .join('')
    : '<li class="muted">No activity yet.</li>';

  const ai = lead.ai_analysis || null;
  const brief = lead.proposal_brief || null;
  const consultLocalVal = lead.consultation_at
    ? new Date(new Date(lead.consultation_at).getTime() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 16)
    : '';

  const canDirectEmail = Boolean(
    lead.email &&
      !lead.do_not_contact &&
      (lead.stage === 'New' || (lead.stage === 'Contacted' && Number(lead.followup_count || 0) < 2))
  );
  const seqActive = Boolean(
    lead.stage === 'Contacted' && lead.email_sequence_enabled && !lead.do_not_contact && Number(lead.followup_count || 0) < 2
  );

  const activeTab = state.drawerTab || 'audit';

  const alertItems = [];
  if (lead.needs_manual_check) {
    alertItems.push(
      `<div class="alert-banner">${icon('alertTriangle')}<span>Manual check needed: this site blocked automated inspection (WAF/403). Glance at their live site before messaging — pitches will not claim it is down.</span></div>`
    );
  }
  const isWebIntentWithoutMap = lead.source_provider === 'serper_web' && !lead.google_maps_url;
  if (!isWebIntentWithoutMap && (lead.geo_accuracy === 'bad' || lead.geo_accuracy === 'rough')) {
    alertItems.push(
      `<div class="alert-banner ${lead.geo_accuracy === 'bad' ? 'alert-banner-danger' : 'alert-banner-warn'}">${icon('mapPin')}<span>Map data is ${esc(lead.geo_accuracy)} — ${esc(lead.geo_accuracy_reason || 'pin or address is incomplete')}. Verify the pin in Google Maps before a visit or mailer.</span></div>`
    );
  }
  if (isClosedLead(lead)) {
    alertItems.push(
      `<div class="alert-banner alert-banner-danger">${icon('ban')}<span>${lead.business_state === 'permanently_closed' ? 'Google Maps marks this store permanently closed.' : 'Google Maps marks this store temporarily closed.'} Do not send outreach until the listing shows it operating again.</span></div>`
    );
  }

  document.getElementById('drawerBody').innerHTML = `
    <div class="drawer-quickbar">
      <select id="drawerStageSelect" aria-label="Lead stage">
        ${stages.map((s) => `<option value="${s}" ${lead.stage === s ? 'selected' : ''}>${s}</option>`).join('')}
      </select>
      ${seqActive ? '<span class="badge badge-seq">Auto Follow-Up Active</span>' : ''}
      ${lead.do_not_contact ? '<span class="badge badge-optout">Opted Out / Do Not Contact</span>' : ''}
      <button class="btn btn-secondary btn-sm" id="btnReauditLead">${icon('refresh')}<span>Re-Audit</span></button>
      ${webHref ? `<a class="btn btn-secondary btn-sm" href="${esc(webHref)}" target="_blank" rel="noopener">${icon('globe')}<span>Site</span></a>` : ''}
      ${mapsHref ? `<a class="btn btn-secondary btn-sm" href="${esc(mapsHref)}" target="_blank" rel="noopener">${icon('mapPin')}<span>Maps</span></a>` : ''}
      ${waHref ? `<a class="btn btn-wa btn-sm" href="${esc(waHref)}" target="_blank" rel="noopener">${icon('whatsapp')}<span>WhatsApp</span></a>` : ''}
      ${!lead.do_not_contact ? `<button class="btn btn-danger btn-sm" id="btnMarkOptOut">${icon('ban')}<span>Opt-Out</span></button>` : ''}
    </div>

    ${alertItems.length ? `<div class="drawer-alerts">${alertItems.join('')}</div>` : ''}

    <div class="drawer-tabs" role="tablist">
      <button type="button" class="drawer-tab ${activeTab === 'audit' ? 'active' : ''}" data-drawer-tab="audit">${icon('sparkles')}<span>1. Audit &amp; AI</span></button>
      <button type="button" class="drawer-tab ${activeTab === 'outreach' ? 'active' : ''}" data-drawer-tab="outreach">${icon('send')}<span>2. Outreach &amp; Mockup</span></button>
      <button type="button" class="drawer-tab ${activeTab === 'closing' ? 'active' : ''}" data-drawer-tab="closing">${icon('calendar')}<span>3. Book &amp; ₱ Quote</span></button>
      <button type="button" class="drawer-tab ${activeTab === 'history' ? 'active' : ''}" data-drawer-tab="history">${icon('fileText')}<span>4. Notes &amp; History</span></button>
    </div>

    <!-- TAB 1: AUDIT & AI -->
    <div class="drawer-tab-panel ${activeTab === 'audit' ? 'active' : ''}" data-drawer-panel="audit">
      ${
        lead.lead_intent === 'actively_looking'
          ? `<div class="intent-card">
               <div class="outreach-head">
                 <strong>⚡ Actively Looking for a Developer (+30)</strong>
                 ${sourceHref ? `<a class="btn btn-secondary btn-xs" href="${esc(sourceHref)}" target="_blank" rel="noopener">${icon('external')}<span>Verify Source Post</span></a>` : ''}
               </div>
               ${lead.source_snippet ? `<div class="intent-snippet">${esc(lead.source_snippet)}</div>` : '<div class="xs">Verify the public request on the source link before reaching out.</div>'}
             </div>`
          : ''
      }

      ${
        canPageSpeed
          ? `<div class="drawer-section">
               <div class="outreach-head">
                 <div>
                   <h3 style="margin-bottom:2px;">Google PageSpeed Insights (Mobile)</h3>
                   <div class="xs muted">${lead.pagespeed_audited_at ? `Last checked ${esc(lead.pagespeed_audited_at.slice(0, 16).replace('T', ' '))}` : 'Run Google Lighthouse to measure real Mobile speed & SEO scores'}</div>
                 </div>
                 <button class="btn btn-secondary btn-sm" id="btnRunPageSpeed">${icon('bolt')}<span>${lead.pagespeed_mobile != null ? 'Re-Run PageSpeed' : 'Run PageSpeed Audit'}</span></button>
               </div>
               <div class="pagespeed-gauges">
                 ${renderPsGauge('Mobile Performance', lead.pagespeed_mobile)}
                 ${renderPsGauge('SEO Performance', lead.pagespeed_seo)}
               </div>
             </div>`
          : ''
      }

      <div class="drawer-section">
        <div class="outreach-head">
          <h3>Website Audit &amp; AI Critique (${esc(lead.website_status)})</h3>
          <button class="btn btn-secondary btn-sm" id="btnAnalyzeSite">${icon('sparkles')}<span>${ai ? 'Re-Run AI Critique' : 'Run AI Site Critique'}</span></button>
        </div>
        <ul class="finding-list">${findingsHtml}</ul>
        ${
          ai
            ? `<div style="margin-top:12px;padding-top:12px;border-top:1px solid var(--border);font-size:13px;">
                 ${ai.recommended_service ? `<div class="rec-service-box"><strong>Recommended Service:</strong> ${esc(ai.recommended_service)}</div>` : ''}
                 <div style="margin-top:10px;"><strong>AI Critique (${esc(ai.source)}):</strong> ${esc(ai.design_assessment)}</div>
                 <div style="margin-top:8px;"><strong>Missing Features:</strong></div>
                 <ul class="bullet-list">${(ai.missing_features || []).map((f) => `<li>${esc(f)}</li>`).join('')}</ul>
                 <div style="margin-top:8px;"><strong>Sales Angle:</strong> ${esc(ai.sales_opportunity)}</div>
               </div>`
            : ''
        }
      </div>

      <div class="drawer-section">
        <h3>Edit Contact Info &amp; Website</h3>
        <form id="drawerContactsForm" class="stack-form">
          <div class="form-row">
            <label><span>Phone / Mobile</span><input name="phone_raw" value="${esc(lead.phone_raw || '')}" placeholder="0917 123 4567" /></label>
            <label><span>Email</span><input name="email" type="email" value="${esc(lead.email || '')}" placeholder="hello@biz.ph" /></label>
          </div>
          <div class="form-row">
            <label><span>Website URL</span><input name="website_url" value="${esc(lead.website_url || '')}" placeholder="https://..." /></label>
            <label><span>Facebook URL</span><input name="facebook_url" value="${esc(lead.facebook_url || '')}" placeholder="https://facebook.com/..." /></label>
          </div>
          <div class="form-row">
            <label><span>Instagram URL</span><input name="instagram_url" value="${esc(lead.instagram_url || '')}" placeholder="https://instagram.com/..." /></label>
          </div>
          <div style="display:flex;gap:10px;align-items:center;flex-wrap:wrap;">
            <button type="submit" class="btn btn-primary btn-sm">Save Contacts</button>
            <label class="checkbox-inline small"><input type="checkbox" name="reaudit_after" checked /><span>Re-audit &amp; re-score after saving</span></label>
          </div>
        </form>
      </div>
    </div>

    <!-- TAB 2: OUTREACH & MOCKUP -->
    <div class="drawer-tab-panel ${activeTab === 'outreach' ? 'active' : ''}" data-drawer-panel="outreach">
      <div class="drawer-section">
        <h3>Direct Send &amp; Quick Channels</h3>
        <div class="lead-actions">
          ${
            canDirectEmail
              ? `<button class="btn btn-accent btn-sm" id="btnSendDirectEmail">${icon('send')}<span>${lead.email_sequence_enabled ? 'Send Next Follow-Up Now' : 'Send Email &amp; Start Follow-Ups'}</span></button>`
              : ''
          }
          ${waHref ? `<a class="btn btn-wa btn-sm" href="${esc(waHref)}" target="_blank" rel="noopener">${icon('whatsapp')}<span>WhatsApp (${esc(lead.phone_display)})</span></a>` : ''}
          ${lead.phone_display && !waHref ? `<button class="btn btn-secondary btn-sm" id="btnCopyPhone">${icon('copy')}<span>Copy Landline (${esc(lead.phone_display)})</span></button>` : ''}
          ${emailHref ? `<a class="btn btn-secondary btn-sm" href="${esc(emailHref)}">${icon('mail')}<span>Open Mail App</span></a>` : ''}
          ${fbHref ? `<button class="btn btn-fb btn-sm" id="btnOpenFbCopy">Open Facebook + Copy DM</button>` : ''}
          ${!waHref && !emailHref && !fbHref && !lead.phone_display ? '<span class="muted small">No contact links yet — add phone, email, or Facebook on Tab 1.</span>' : ''}
        </div>
      </div>

      <div class="drawer-section">
        <div class="outreach-head">
          <h3>Tailored Outreach Pitch ${drafts.source ? `<span class="badge badge-stage">${esc(drafts.source)} · ${esc(drafts.language)}</span>` : ''}</h3>
          <div style="display:flex;gap:6px;align-items:center;">
            <select id="pitchLangSelect">
              <option value="english" ${(drafts.language || state.settings?.default_language) === 'english' ? 'selected' : ''}>English</option>
              <option value="taglish" ${(drafts.language || state.settings?.default_language) === 'taglish' ? 'selected' : ''}>Taglish</option>
            </select>
            <button class="btn btn-primary btn-sm" id="btnGeneratePitch">Generate Pitch</button>
          </div>
        </div>

        <div class="outreach-block">
          <div class="outreach-head"><strong class="xs">Facebook / IG DM</strong><button class="btn btn-secondary btn-xs" id="btnCopyDm">${icon('copy')}<span>Copy</span></button></div>
          <textarea id="txtDm" rows="3" placeholder="Click Generate Pitch to draft...">${esc(drafts.dm || '')}</textarea>

          <div class="outreach-head"><strong class="xs">WhatsApp / SMS</strong><button class="btn btn-secondary btn-xs" id="btnCopyWa">${icon('copy')}<span>Copy</span></button></div>
          <textarea id="txtWa" rows="4" placeholder="Click Generate Pitch to draft...">${esc(drafts.whatsapp || '')}</textarea>

          <div class="outreach-head"><strong class="xs">Email Subject &amp; Body (Step 1)</strong><button class="btn btn-secondary btn-xs" id="btnCopyEmail">${icon('copy')}<span>Copy</span></button></div>
          <input id="txtEmailSub" value="${esc(drafts.email_subject || '')}" placeholder="Email subject" />
          <textarea id="txtEmailBody" rows="6" placeholder="Click Generate Pitch to draft...">${esc(drafts.email_body || '')}</textarea>

          <details>
            <summary class="small" style="cursor:pointer;font-weight:600;color:var(--accent);">Automated Day-3 &amp; Day-7 Follow-Up Emails</summary>
            <div class="outreach-block">
              <strong class="xs">Day-3 Follow-Up</strong>
              <textarea id="txtFu1" rows="4" placeholder="Generated automatically...">${esc(drafts.followup_1_body || '')}</textarea>
              <strong class="xs">Day-7 Final Check-In</strong>
              <textarea id="txtFu2" rows="4" placeholder="Generated automatically...">${esc(drafts.followup_2_body || '')}</textarea>
            </div>
          </details>

          <div><button class="btn btn-secondary btn-sm" id="btnSaveDrafts">Save Pitch Edits</button></div>
        </div>
      </div>

      <div class="drawer-section">
        <div class="outreach-head">
          <div>
            <h3 style="margin-bottom:2px;">1-Page Website Concept Mockup</h3>
            <p class="muted xs">Export a crisp 2x PNG screenshot or standalone HTML preview to attach in Messenger/WhatsApp.</p>
          </div>
          <button class="btn btn-accent btn-sm" id="btnLaunchMockup">${lead.mockup_html ? 'Open Saved Preview' : 'Generate 1-Page Preview'}</button>
        </div>
      </div>
    </div>

    <!-- TAB 3: BOOKING & PROPOSAL -->
    <div class="drawer-tab-panel ${activeTab === 'closing' ? 'active' : ''}" data-drawer-panel="closing">
      <div class="drawer-section">
        <h3>Step 6 — Appointment Booking</h3>
        <form id="drawerBookCallForm" class="stack-form">
          <div class="form-row">
            <label><span>Consultation Date &amp; Time</span><input type="datetime-local" name="consultationAt" value="${esc(consultLocalVal)}" required /></label>
            <label><span>Meeting / Booking Link</span><input name="meetingLink" value="${esc(lead.meeting_link || state.settings?.booking_url || '')}" placeholder="https://meet.google.com/..." /></label>
          </div>
          <div class="lead-actions">
            <button type="submit" class="btn btn-primary btn-sm">${icon('calendar')}<span>Save &amp; Book Call</span></button>
            ${lead.consultation_at ? `<a class="btn btn-secondary btn-sm" href="/api/leads/${lead.id}/consultation.ics">${icon('download')}<span>Download .ics Invite</span></a>` : ''}
          </div>
        </form>
      </div>

      <div class="drawer-section">
        <div class="outreach-head">
          <h3>Step 7 — Call-Prep &amp; ₱ Proposal Brief</h3>
          <button class="btn btn-primary btn-sm" id="btnGenerateProposal">${brief ? 'Regenerate Brief' : 'Generate Call-Prep &amp; Proposal'}</button>
        </div>
        ${
          brief
            ? `<div style="margin-top:10px;font-size:13px;">
                 <div><strong>Recommended Package:</strong> ${esc(brief.recommended_package?.name)} · <strong>${esc(brief.recommended_package?.price_range_php)}</strong> (${esc(brief.recommended_package?.timeline)})</div>
                 <div style="margin-top:8px;"><strong>Call Talking Points:</strong></div>
                 <ul class="bullet-list">${(brief.talking_points || []).map((t) => `<li>${esc(t)}</li>`).join('')}</ul>
                 <div style="margin-top:8px;"><strong>Discovery Questions:</strong></div>
                 <ul class="bullet-list">${(brief.discovery_questions || []).map((q) => `<li>${esc(q)}</li>`).join('')}</ul>
                 <div class="outreach-head" style="margin-top:10px;"><strong class="xs">Post-Call Proposal Summary</strong><button class="btn btn-secondary btn-xs" id="btnCopyProposal">${icon('copy')}<span>Copy Proposal</span></button></div>
                 <div class="proposal-box">${esc(brief.proposal_message || '')}</div>
               </div>`
            : '<p class="muted small" style="margin-top:6px;">Generate a tailored consultation cheat sheet, PH package quote (₱), and post-call proposal message.</p>'
        }
      </div>
    </div>

    <!-- TAB 4: NOTES & TIMELINE -->
    <div class="drawer-tab-panel ${activeTab === 'history' ? 'active' : ''}" data-drawer-panel="history">
      <div class="drawer-section">
        <h3>Follow-Up Schedule</h3>
        <div class="small muted" style="margin-bottom:10px;">
          Next follow-up: <strong>${esc(lead.next_followup_at ? lead.next_followup_at.slice(0, 10) : 'None scheduled')}</strong> · Follow-ups logged: <strong>${esc(lead.followup_count || 0)}</strong>
        </div>
        <div class="lead-actions">
          <button class="btn btn-accent btn-sm" id="btnDrawerLogFollowup">Log Follow-up</button>
          <button class="btn btn-secondary btn-sm" id="btnDrawerSnooze">Snooze +3 Days</button>
          <input type="date" id="drawerFollowupDate" value="${esc(lead.next_followup_at ? lead.next_followup_at.slice(0, 10) : '')}" aria-label="Next follow-up date" />
          <button class="btn btn-secondary btn-sm" id="btnSaveFollowupDate">Set Date</button>
        </div>
      </div>

      <div class="drawer-section">
        <h3>Notes &amp; Activity Log</h3>
        <div style="display:flex;gap:8px;margin-bottom:12px;">
          <input id="txtNewNote" style="flex:1;" placeholder="Add a note (e.g., Owner replied, wants ₱15k quote)..." />
          <button class="btn btn-primary btn-sm" id="btnAddNote">Add Note</button>
        </div>
        <ul class="activity-list">${activitiesHtml}</ul>
      </div>
    </div>
  `;

  document.querySelectorAll('#drawerBody [data-drawer-tab]').forEach((btn) => {
    btn.onclick = () => setDrawerTab(btn.dataset.drawerTab);
  });

  document.getElementById('drawerStageSelect').onchange = runSafe(async (e) => {
    const res = await api(`/api/leads/${lead.id}/stage`, {
      method: 'POST',
      body: JSON.stringify({ stage: e.target.value }),
    });
    state.currentLead = res.lead;
    renderLeadDrawer(res.lead);
    toast(`Moved to ${e.target.value}`, 2800, 'success');
    refreshActiveView();
  });

  document.getElementById('btnReauditLead').onclick = runSafe(async () => {
    toast('Re-auditing website...');
    const res = await api(`/api/leads/${lead.id}/audit`, { method: 'POST' });
    state.currentLead = res.lead;
    renderLeadDrawer(res.lead);
    toast(`Updated score: ${res.lead.tier} (${res.lead.score})`, 3000, 'success');
    refreshActiveView();
  });

  document.getElementById('btnRunPageSpeed')?.addEventListener(
    'click',
    runSafe(async (e) => {
      const btn = e.currentTarget;
      const origHtml = btn.innerHTML;
      btn.disabled = true;
      btn.textContent = 'Running PageSpeed...';
      try {
        const res = await api(`/api/leads/${lead.id}/pagespeed`, { method: 'POST', body: JSON.stringify({}) });
        state.currentLead = res.lead;
        renderLeadDrawer(res.lead);
        toast(
          `PageSpeed ready: Mobile ${res.pagespeed.mobileScore ?? '—'}/100 · SEO ${res.pagespeed.seoScore ?? '—'}/100`,
          3800,
          'success'
        );
        refreshActiveView();
      } finally {
        btn.disabled = false;
        btn.innerHTML = origHtml;
      }
    })
  );

  document.getElementById('btnAnalyzeSite').onclick = runSafe(async (e) => {
    const btn = e.currentTarget;
    const origHtml = btn.innerHTML;
    btn.disabled = true;
    btn.textContent = 'Analyzing...';
    try {
      const res = await api(`/api/leads/${lead.id}/analyze`, { method: 'POST', body: JSON.stringify({}) });
      state.currentLead = res.lead;
      renderLeadDrawer(res.lead);
      toast(`Website analysis ready (${res.analysis.source})`, 3000, 'success');
    } finally {
      btn.disabled = false;
      btn.innerHTML = origHtml;
    }
  });

  document.getElementById('btnMarkOptOut')?.addEventListener(
    'click',
    runSafe(async () => {
      if (!confirm('Lock this lead as Do Not Contact? All future automated follow-ups will be permanently blocked.')) return;
      const res = await api(`/api/leads/${lead.id}/opt-out`, { method: 'POST', body: JSON.stringify({ reason: 'Manual opt-out' }) });
      state.currentLead = res.lead;
      renderLeadDrawer(res.lead);
      toast('Lead locked as Do Not Contact');
      refreshActiveView();
    })
  );

  document.getElementById('btnSendDirectEmail')?.addEventListener(
    'click',
    runSafe(async (e) => {
      const btn = e.currentTarget;
      const origHtml = btn.innerHTML;
      const step = lead.email_sequence_enabled ? Math.min(2, Number(lead.followup_count || 0) + 1) : 0;
      const label = step === 0 ? 'initial outreach email' : `follow-up #${step} email`;
      if (!confirm(`Send ${label} to ${lead.email} now via Gmail SMTP?`)) return;
      btn.disabled = true;
      btn.textContent = 'Sending...';
      try {
        const res = await api(`/api/leads/${lead.id}/send-email`, {
          method: 'POST',
          body: JSON.stringify({ sequenceStep: step }),
        });
        state.currentLead = res.lead;
        renderLeadDrawer(res.lead);
        toast(`Sent ${label} to ${lead.email}`, 3500, 'success');
        refreshActiveView();
      } finally {
        btn.disabled = false;
        btn.innerHTML = origHtml;
      }
    })
  );

  document.getElementById('drawerBookCallForm').onsubmit = runSafe(async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    const localDt = String(fd.get('consultationAt') || '').trim();
    if (!localDt) return;
    const iso = new Date(localDt).toISOString();
    const res = await api(`/api/leads/${lead.id}/book-call`, {
      method: 'POST',
      body: JSON.stringify({ consultationAt: iso, meetingLink: fd.get('meetingLink') }),
    });
    state.currentLead = res.lead;
    renderLeadDrawer(res.lead);
    toast('Consultation booked! Automated follow-ups stopped.', 3500, 'success');
    refreshActiveView();
  });

  document.getElementById('btnGenerateProposal').onclick = runSafe(async (e) => {
    const btn = e.currentTarget;
    const origHtml = btn.innerHTML;
    btn.disabled = true;
    btn.textContent = 'Building...';
    try {
      const res = await api(`/api/leads/${lead.id}/proposal`, { method: 'POST', body: JSON.stringify({}) });
      state.currentLead = res.lead;
      renderLeadDrawer(res.lead);
      toast(`Call-Prep & Proposal Brief ready (${res.brief.source})`, 3000, 'success');
    } finally {
      btn.disabled = false;
      btn.innerHTML = origHtml;
    }
  });

  document.getElementById('btnCopyProposal')?.addEventListener('click', () => {
    copyText(state.currentLead?.proposal_brief?.proposal_message || '', 'Proposal summary copied');
  });

  document.getElementById('drawerContactsForm').onsubmit = runSafe(async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    const reaudit = fd.get('reaudit_after') === 'on';
    let res = await api(`/api/leads/${lead.id}`, {
      method: 'PATCH',
      body: JSON.stringify({
        phone_raw: fd.get('phone_raw'),
        email: fd.get('email'),
        website_url: fd.get('website_url'),
        facebook_url: fd.get('facebook_url'),
        instagram_url: fd.get('instagram_url'),
      }),
    });
    if (reaudit) {
      res = await api(`/api/leads/${lead.id}/audit`, { method: 'POST' });
    }
    state.currentLead = res.lead;
    renderLeadDrawer(res.lead);
    toast(reaudit ? `Contacts saved & re-scored (${res.lead.tier} ${res.lead.score})` : 'Contacts saved', 3000, 'success');
    refreshActiveView();
  });

  document.getElementById('btnCopyPhone')?.addEventListener('click', () => copyText(lead.phone_display, 'Phone copied'));
  document.getElementById('btnOpenFbCopy')?.addEventListener('click', () => {
    const dm = document.getElementById('txtDm').value.trim();
    window.open(fbHref, '_blank', 'noopener');
    if (dm) copyText(dm, 'DM copied — opened Facebook page');
  });

  document.getElementById('btnGeneratePitch').onclick = async (e) => {
    const btn = e.currentTarget;
    btn.disabled = true;
    btn.textContent = 'Drafting...';
    try {
      const language = document.getElementById('pitchLangSelect').value;
      const res = await api(`/api/leads/${lead.id}/outreach`, {
        method: 'POST',
        body: JSON.stringify({ language }),
      });
      state.currentLead = res.lead;
      renderLeadDrawer(res.lead);
      toast(`Outreach drafted (${res.drafts.source})`, 3000, 'success');
    } catch (err) {
      toast(err.message, 4000, 'error');
    } finally {
      btn.disabled = false;
      btn.textContent = 'Generate Pitch';
    }
  };

  document.getElementById('btnCopyDm').onclick = () => copyText(document.getElementById('txtDm').value, 'DM copied');
  document.getElementById('btnCopyWa').onclick = () => copyText(document.getElementById('txtWa').value, 'WhatsApp pitch copied');
  document.getElementById('btnCopyEmail').onclick = () => {
    const sub = document.getElementById('txtEmailSub').value;
    const body = document.getElementById('txtEmailBody').value;
    copyText(`Subject: ${sub}\n\n${body}`, 'Email copied');
  };

  document.getElementById('btnSaveDrafts').onclick = runSafe(async () => {
    const nextDrafts = {
      ...(lead.outreach_drafts || {}),
      language: document.getElementById('pitchLangSelect').value,
      dm: document.getElementById('txtDm').value,
      whatsapp: document.getElementById('txtWa').value,
      email_subject: document.getElementById('txtEmailSub').value,
      email_body: document.getElementById('txtEmailBody').value,
      followup_1_body: document.getElementById('txtFu1')?.value || lead.outreach_drafts?.followup_1_body || '',
      followup_2_body: document.getElementById('txtFu2')?.value || lead.outreach_drafts?.followup_2_body || '',
    };
    const res = await api(`/api/leads/${lead.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ outreach_drafts: nextDrafts }),
    });
    state.currentLead = res.lead;
    renderLeadDrawer(res.lead);
    toast('Pitch edits saved', 2600, 'success');
  });

  document.getElementById('btnLaunchMockup').onclick = runSafe(() => openMockupModal(lead, { forceRegenerate: false }));

  document.getElementById('btnDrawerLogFollowup').onclick = runSafe(async () => {
    const res = await api(`/api/leads/${lead.id}/followup`, { method: 'POST', body: JSON.stringify({}) });
    state.currentLead = res.lead;
    renderLeadDrawer(res.lead);
    toast('Follow-up logged', 2600, 'success');
    refreshActiveView();
  });

  document.getElementById('btnDrawerSnooze').onclick = runSafe(async () => {
    const res = await api(`/api/leads/${lead.id}/snooze`, { method: 'POST', body: JSON.stringify({ days: 3 }) });
    state.currentLead = res.lead;
    renderLeadDrawer(res.lead);
    toast('Follow-up snoozed +3 days');
    refreshActiveView();
  });

  document.getElementById('btnSaveFollowupDate').onclick = runSafe(async () => {
    const dateStr = document.getElementById('drawerFollowupDate').value;
    const nextIso = dateStr ? `${dateStr}T09:00:00.000Z` : null;
    const res = await api(`/api/leads/${lead.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ next_followup_at: nextIso }),
    });
    state.currentLead = res.lead;
    renderLeadDrawer(res.lead);
    toast(dateStr ? `Follow-up date set to ${dateStr}` : 'Follow-up date cleared', 2800, 'success');
    refreshActiveView();
  });

  document.getElementById('btnAddNote').onclick = runSafe(async () => {
    const note = document.getElementById('txtNewNote').value.trim();
    if (!note) return;
    const res = await api(`/api/leads/${lead.id}/notes`, { method: 'POST', body: JSON.stringify({ note }) });
    state.currentLead = res.lead;
    renderLeadDrawer(res.lead);
    toast('Note saved', 2400, 'success');
  });
}

// ==================== MOCKUP MODAL ====================
function slugMockupFileName(name) {
  const base = String(name || 'preview')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
  return `${base || 'business'}-preview.html`;
}

function applyMockupBannerState() {
  const showBanner = document.getElementById('chkShowBanner').checked;
  state.mockup.html = toggleMockupBanner(state.mockup.baseHtml, showBanner);
  document.getElementById('mockupIframe').srcdoc = state.mockup.html;
}

async function openMockupModal(leadOrId, { forceRegenerate = false } = {}) {
  const lead = typeof leadOrId === 'object' ? leadOrId : state.currentLead;
  const leadId = typeof leadOrId === 'object' ? leadOrId.id : leadOrId;

  let baseHtml = !forceRegenerate && lead?.mockup_html ? lead.mockup_html : null;
  let fileName = slugMockupFileName(lead?.name);
  let titleName = lead?.name || `Lead #${leadId}`;

  if (!baseHtml) {
    toast('Generating 1-page preview mockup...');
    const res = await api(`/api/leads/${leadId}/mockup`, {
      method: 'POST',
      body: JSON.stringify({ showBanner: true }),
    });
    baseHtml = res.html;
    fileName = res.fileName || fileName;
    titleName = res.lead?.name || titleName;
    if (state.currentLead && state.currentLead.id === leadId) {
      state.currentLead = res.lead;
      renderLeadDrawer(res.lead);
    }
  }

  state.mockup = {
    leadId,
    baseHtml,
    html: baseHtml,
    fileName,
    width: state.mockup.width || 390,
  };
  document.getElementById('mockupModalTitle').textContent = `Preview Mockup — ${titleName}`;
  applyMockupBannerState();
  document.getElementById('mockupModalBackdrop').classList.add('open');
}

// ==================== VIEW 3: CAMPAIGNS ====================
function startEditCampaign(campaign) {
  const form = document.getElementById('campaignForm');
  document.getElementById('campaignEditId').value = String(campaign.id);
  document.getElementById('campaignFormTitle').textContent = `Edit Campaign — ${campaign.name}`;
  document.getElementById('btnCampaignSubmit').textContent = 'Save Campaign';
  document.getElementById('btnCancelCampaignEdit').style.display = 'inline-flex';
  form.elements.namedItem('name').value = campaign.name;
  form.elements.namedItem('niche').value = campaign.niche;
  form.elements.namedItem('locations').value = campaign.locations.join('\n');
  form.elements.namedItem('provider').value = campaign.provider;
  form.elements.namedItem('min_rating').value = campaign.min_rating;
  form.elements.namedItem('min_reviews').value = campaign.min_reviews;
  form.elements.namedItem('intent_query').value = campaign.intent_query || '';
  form.elements.namedItem('rated_only').checked = Boolean(campaign.rated_only);
  form.elements.namedItem('max_results_per_run').value = campaign.max_results_per_run;
  form.elements.namedItem('max_api_calls_per_run').value = campaign.max_api_calls_per_run;
  form.elements.namedItem('schedule_enabled').checked = Boolean(campaign.schedule_enabled);
  form.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

function resetCampaignForm() {
  const form = document.getElementById('campaignForm');
  form.reset();
  document.getElementById('campaignEditId').value = '';
  document.getElementById('campaignFormTitle').textContent = 'Create Campaign';
  document.getElementById('btnCampaignSubmit').textContent = 'Create Campaign';
  document.getElementById('btnCancelCampaignEdit').style.display = 'none';
}

async function loadCampaigns() {
  const { campaigns, runs } = await api('/api/campaigns');
  state.campaigns = campaigns;
  const listEl = document.getElementById('campaignsList');

  listEl.innerHTML = campaigns.length
    ? campaigns
        .map((c) => {
          const totalLocs = Math.max(1, c.locations.length);
          const doneLocs = c.status === 'exhausted' ? totalLocs : Math.min(c.location_index, totalLocs);
          const pct = Math.min(100, Math.round((doneLocs / totalLocs) * 100));
          return `
      <div class="lead-card">
        <div style="flex:1;min-width:220px;">
          <div class="lead-title">
            <span>${esc(c.name)}</span>
            <span class="badge badge-${esc(c.status)}">${esc(c.status)}</span>
            <span class="badge badge-stage">${esc(c.provider)}</span>
            ${c.provider === 'serper_web' ? '<span class="badge badge-active">⚡ Web Intent</span>' : ''}
            ${c.rated_only ? '<span class="badge badge-accent">★ Rated Only</span>' : ''}
            ${c.min_rating > 0 ? `<span class="badge badge-stage">★ ${esc(c.min_rating)}+</span>` : ''}
            ${c.min_reviews > 0 ? `<span class="badge badge-stage">${esc(c.min_reviews)}+ rev</span>` : ''}
          </div>
          <div class="lead-meta">
            Niche: ${esc(c.niche)} · Areas (${c.locations.length}): ${esc(c.locations.join(', '))}${c.intent_query ? ` · Query: "${esc(c.intent_query)}"` : ''}
          </div>
          <div class="campaign-progress">
            <div class="xs muted" style="display:flex;justify-content:space-between;">
              <span>Areas covered: ${doneLocs}/${totalLocs}</span>
              <span>Scheduled: ${c.schedule_enabled ? 'Yes' : 'No'}</span>
            </div>
            <div class="campaign-progress-track"><div class="campaign-progress-fill" style="width:${pct}%"></div></div>
          </div>
          ${c.status === 'exhausted' ? '<div class="lead-finding">All areas covered — click Edit to add more cities or Reset to re-scan.</div>' : ''}
        </div>
        <div class="lead-actions">
          <button class="btn btn-primary btn-sm" data-action="run-campaign" data-id="${c.id}">Run Now</button>
          <button class="btn btn-secondary btn-sm" data-action="edit-campaign" data-id="${c.id}">Edit</button>
          <button class="btn btn-secondary btn-sm" data-action="draft-hot" data-id="${c.id}">Draft Hot Leads</button>
          <button class="btn btn-secondary btn-sm" data-action="reset-campaign" data-id="${c.id}">Reset</button>
          <button class="btn btn-danger btn-sm" data-action="delete-campaign" data-id="${c.id}">Delete</button>
        </div>
      </div>`;
        })
        .join('')
    : '<div class="empty-state">No campaigns yet. Create one on the left — e.g. Dental Clinics in Makati, BGC, Quezon City.</div>';

  document.getElementById('runsTableBody').innerHTML = runs.length
    ? runs
        .map(
          (r) => `
      <tr>
        <td><strong>${esc(r.campaign_name || `#${r.campaign_id}`)}</strong></td>
        <td>${esc(r.provider)}</td>
        <td>
          <span class="badge ${r.status === 'error' ? 'badge-optout' : 'badge-stage'}">${esc(r.status)}</span>
          ${r.error_message ? `<div class="xs" style="color:var(--danger-fg);margin-top:4px;max-width:280px;">${esc(r.error_message)}</div>` : ''}
        </td>
        <td>${esc(r.added_count)}</td>
        <td>${esc(r.enriched_count)}</td>
        <td>${esc(r.skipped_count)}</td>
        <td><strong>${esc(r.hot_count)}</strong></td>
        <td>${esc(r.api_calls_used)}</td>
        <td class="xs muted">${esc((r.finished_at || '').slice(0, 16).replace('T', ' '))}</td>
      </tr>`
        )
        .join('')
    : '<tr><td colspan="9" class="empty-state">No campaign runs recorded yet.</td></tr>';
}

// ==================== VIEW 5: SETTINGS ====================
async function loadSettings() {
  const { settings, quotas } = await api('/api/settings');
  state.settings = settings;
  state.quotas = quotas;
  renderTopbarStatus(quotas, state.mail, state.metrics);

  const form = document.getElementById('settingsForm');
  for (const [key, value] of Object.entries(settings)) {
    const el = form.elements.namedItem(key);
    if (el && el.type !== 'password' && el.type !== 'checkbox') {
      el.value = value ?? '';
    }
  }
  form.querySelectorAll('input[type="password"]').forEach((i) => (i.value = ''));
  form.querySelectorAll('input[type="checkbox"]').forEach((c) => (c.checked = false));
  const autoInitChk = document.getElementById('chkAutoSendInitial');
  if (autoInitChk) autoInitChk.checked = String(settings.auto_send_initial || '0') === '1';

  const setBadge = (id, saved) => {
    const el = document.getElementById(id);
    if (!el) return;
    el.textContent = saved ? 'Saved' : 'Not set';
    el.className = `key-badge ${saved ? 'saved' : 'empty'}`;
  };
  setBadge('badgeSerper', settings.has_serper_key);
  setBadge('badgePlaces', settings.has_google_places_key);
  setBadge('badgePageSpeed', settings.has_pagespeed_key);
  setBadge('badgeGemini', settings.has_gemini_key);
  setBadge('badgeOpenai', settings.has_openai_key);
  setBadge('badgeSmtpPass', settings.has_smtp_pass);
  setBadge('badgeImapPass', settings.has_imap_pass);

  const barHtml = (label, used, cap) => {
    const pct = cap > 0 ? Math.min(100, Math.round((used / cap) * 100)) : 0;
    return `
      <div class="quota-bar-item">
        <div class="label-row"><strong>${esc(label)}</strong><span class="muted">${used} / ${cap} calls (${pct}%)</span></div>
        <div class="quota-track"><div class="quota-fill ${pct >= 80 ? 'warn' : ''}" style="width:${pct}%"></div></div>
      </div>`;
  };
  document.getElementById('quotaBars').innerHTML =
    barHtml('Serper.dev Monthly Quota', quotas.serper.used, quotas.serper.cap) +
    barHtml('Google Places Monthly Quota', quotas.google_places.used, quotas.google_places.cap);
}

function refreshActiveView() {
  if (state.view === 'queue') loadQueue().catch(() => {});
  if (state.view === 'leads') loadLeads().catch(() => {});
  if (state.view === 'campaigns') loadCampaigns().catch(() => {});
}

// ==================== EVENT BINDINGS ====================
function bindEvents() {
  document.getElementById('mainNav').addEventListener('click', (e) => {
    const btn = e.target.closest('.nav-item');
    if (btn) switchView(btn.dataset.view);
  });

  document.getElementById('btnThemeToggle').onclick = () => toggleTheme();

  document.getElementById('btnSyncApp')?.addEventListener(
    'click',
    runSafe(async (e) => {
      const btn = e.currentTarget;
      const origHtml = btn.innerHTML;
      btn.disabled = true;
      btn.classList.add('syncing');
      btn.innerHTML = `${icon('refresh')}<span>Syncing...</span>`;
      toast('Syncing latest app updates...', 5000);
      try {
        let oldBootId = null;
        let restarting = false;
        try {
          const res = await fetch('/api/restart', { method: 'POST' });
          if (res.ok) {
            const data = await res.json().catch(() => ({}));
            restarting = Boolean(data.restarting);
            oldBootId = data.bootId || null;
          }
        } catch {
          // Server may have closed quickly or be an older instance; fall through to health check/reload
          restarting = true;
        }

        if (restarting) {
          await new Promise((r) => setTimeout(r, 250));
          const deadline = Date.now() + 8000;
          while (Date.now() < deadline) {
            try {
              const hRes = await fetch(`/api/health?_t=${Date.now()}`, { cache: 'no-store' });
              if (hRes.ok) {
                const h = await hRes.json().catch(() => null);
                if (h?.ok && (!oldBootId || h.bootId !== oldBootId)) {
                  break;
                }
              }
            } catch {
              // Still restarting
            }
            await new Promise((r) => setTimeout(r, 200));
          }
        }
        window.location.reload();
      } catch (err) {
        btn.disabled = false;
        btn.classList.remove('syncing');
        btn.innerHTML = origHtml;
        throw err;
      }
    })
  );

  document.getElementById('topbarQuotaPill').onclick = () => {
    switchSettingsTab('keys');
    switchView('settings');
  };

  document.getElementById('btnQuickSearch').onclick = () => {
    if (state.view !== 'leads') switchView('leads');
    const input = document.getElementById('filterSearch');
    input.focus();
    input.select();
  };

  document.getElementById('settingsTabs').addEventListener('click', (e) => {
    const tab = e.target.closest('[data-settings-tab]');
    if (tab) switchSettingsTab(tab.dataset.settingsTab);
  });

  document.getElementById('btnGoCampaigns').onclick = () => switchView('campaigns');

  document.getElementById('btnRunFollowups').onclick = runSafe(async (e) => {
    const btn = e.currentTarget;
    btn.disabled = true;
    btn.textContent = 'Checking Inbox & Follow-Ups...';
    try {
      const { summary } = await api('/api/followups/run', { method: 'POST', body: JSON.stringify({}) });
      if (summary.errors && summary.errors.length) {
        toast(`Follow-up run (${summary.status}): ${summary.errors[0]}`, 6000, 'error');
      } else {
        toast(
          `Follow-ups (${summary.status}): ${summary.repliesDetected} replies, ${summary.optOutsDetected} opt-outs, ${summary.followupsSent + summary.initialsSent} sent (${summary.dailyUsed}/${summary.dailyCap})`,
          5000,
          'success'
        );
      }
      await loadQueue();
    } finally {
      btn.disabled = false;
      btn.textContent = 'Run Reply Check & Follow-Ups';
    }
  });

  document.getElementById('btnTestMail').onclick = runSafe(async (e) => {
    const btn = e.currentTarget;
    const outEl = document.getElementById('testMailResult');
    btn.disabled = true;
    outEl.textContent = 'Testing SMTP & IMAP...';
    try {
      const res = await api('/api/settings/test-mail', { method: 'POST', body: JSON.stringify({}) });
      const smtpMsg = res.smtp.ok ? 'SMTP OK' : `SMTP FAIL (${res.smtp.error})`;
      const imapMsg = res.imap.ok ? 'IMAP OK' : `IMAP FAIL (${res.imap.error})`;
      outEl.textContent = `${smtpMsg} · ${imapMsg}`;
      toast(`${smtpMsg} · ${imapMsg}`, 5000, res.smtp.ok && res.imap.ok ? 'success' : 'error');
    } finally {
      btn.disabled = false;
    }
  });

  document.getElementById('btnQuickManualCheck').onclick = () => {
    resetLeadFilters();
    document.getElementById('filterManualCheck').checked = true;
    document.getElementById('filterStage').value = 'New';
    syncFilterChips();
    switchView('leads');
  };

  // Clickable Bento Queue cards
  document.getElementById('queueMetrics').addEventListener('click', (e) => {
    const card = e.target.closest('[data-queue-jump]');
    if (!card) return;
    const target = card.dataset.queueJump;
    if (target === 'rated_no_site') {
      resetLeadFilters();
      document.getElementById('filterMaps').value = 'rated_no_site';
      document.getElementById('filterStatus').value = 'not_closed';
      syncFilterChips();
      switchView('leads');
    } else if (target === 'calls') {
      const panel = document.getElementById('consultationsPanel');
      if (panel && panel.style.display !== 'none') {
        panel.scrollIntoView({ behavior: 'smooth', block: 'start' });
      } else {
        resetLeadFilters();
        document.getElementById('filterStage').value = 'Call Booked';
        syncFilterChips();
        switchView('leads');
      }
    } else if (target === 'engaged') {
      resetLeadFilters();
      document.getElementById('filterStage').value = 'engaged';
      syncFilterChips();
      switchView('leads');
    }
  });

  // Quick Filter Preset Chips & Advanced Filter Drawer
  document.getElementById('quickFilterChips').addEventListener('click', (e) => {
    const chip = e.target.closest('.chip[data-preset]');
    if (chip) applyFilterPreset(chip.dataset.preset);
  });

  document.getElementById('btnToggleMoreFilters').onclick = () => {
    document.getElementById('advancedFilters').classList.toggle('open');
  };

  document.getElementById('btnClearFilters').onclick = () => {
    resetLeadFilters();
    loadLeads().catch((e) => toast(e.message, 4000, 'error'));
  };

  ['filterSearch', 'filterStage', 'filterTier', 'filterNiche', 'filterMaps', 'filterGeo', 'filterStatus', 'filterIntent', 'filterManualCheck'].forEach((id) => {
    document.getElementById(id).addEventListener(id === 'filterSearch' ? 'input' : 'change', () => {
      loadLeads().catch((e) => toast(e.message, 4000, 'error'));
    });
  });

  // Click-anywhere table row to inspect lead (ignoring direct link/button/input clicks)
  document.getElementById('leadsTableBody').addEventListener('click', (e) => {
    if (e.target.closest('a, button, input, select, label')) return;
    const row = e.target.closest('tr[data-lead-id]');
    if (!row) return;
    openLeadDrawer(row.dataset.leadId).catch((err) => toast(err.message, 4000, 'error'));
  });

  // Global delegated click actions for cards/tables
  document.body.addEventListener('click', async (e) => {
    const btn = e.target.closest('[data-action]');
    if (!btn) return;
    const { action, id } = btn.dataset;
    try {
      if (action === 'open-lead') {
        await openLeadDrawer(id);
      } else if (action === 'log-followup') {
        await api(`/api/leads/${id}/followup`, { method: 'POST', body: JSON.stringify({}) });
        toast('Follow-up logged', 2600, 'success');
        loadQueue();
      } else if (action === 'snooze') {
        await api(`/api/leads/${id}/snooze`, { method: 'POST', body: JSON.stringify({ days: 3 }) });
        toast('Snoozed +3 days');
        loadQueue();
      } else if (action === 'run-campaign') {
        btn.disabled = true;
        btn.textContent = 'Running...';
        const { summary } = await api(`/api/campaigns/${id}/run`, { method: 'POST' });
        if (summary.errors && summary.errors.length) {
          toast(`Run issue (${summary.status}): ${summary.errors[0]}`, 6000, 'error');
        } else {
          toast(`Done (${summary.status}): +${summary.added} added, ${summary.enriched} enriched, ${summary.hotCount} Hot`, 4000, 'success');
        }
        loadCampaigns();
        loadSettings();
      } else if (action === 'edit-campaign') {
        const camp = state.campaigns.find((c) => String(c.id) === String(id));
        if (camp) startEditCampaign(camp);
      } else if (action === 'draft-hot') {
        btn.disabled = true;
        btn.textContent = 'Drafting...';
        const res = await api(`/api/campaigns/${id}/draft-hot`, { method: 'POST', body: JSON.stringify({}) });
        toast(`Drafted outreach for ${res.drafted} Hot lead(s)`, 3500, 'success');
        loadCampaigns();
      } else if (action === 'reset-campaign') {
        await api(`/api/campaigns/${id}/reset`, { method: 'POST' });
        toast('Campaign cursor reset');
        loadCampaigns();
      } else if (action === 'delete-campaign') {
        if (!confirm('Delete this campaign? Discovered leads will be kept.')) return;
        await api(`/api/campaigns/${id}`, { method: 'DELETE' });
        toast('Campaign deleted');
        loadCampaigns();
      }
    } catch (err) {
      toast(err.message, 4500, 'error');
      if (action === 'run-campaign' || action === 'draft-hot') loadCampaigns();
    }
  });

  document.getElementById('btnCancelCampaignEdit').onclick = () => resetCampaignForm();

  document.getElementById('campaignForm').onsubmit = async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    const editId = String(fd.get('edit_id') || '').trim();
    const payload = {
      name: fd.get('name'),
      niche: fd.get('niche'),
      locations: fd.get('locations'),
      provider: fd.get('provider'),
      min_rating: Number(fd.get('min_rating') || 0),
      min_reviews: Number(fd.get('min_reviews') || 0),
      intent_query: String(fd.get('intent_query') || '').trim(),
      rated_only: fd.get('rated_only') === 'on',
      max_results_per_run: Number(fd.get('max_results_per_run') || 20),
      max_api_calls_per_run: Number(fd.get('max_api_calls_per_run') || 3),
      schedule_enabled: fd.get('schedule_enabled') === 'on',
    };
    try {
      if (editId) {
        await api(`/api/campaigns/${editId}`, { method: 'PATCH', body: JSON.stringify(payload) });
        toast('Campaign updated', 2800, 'success');
      } else {
        await api('/api/campaigns', { method: 'POST', body: JSON.stringify(payload) });
        toast('Campaign created — click Run Now to discover leads!', 3500, 'success');
      }
      resetCampaignForm();
      loadCampaigns();
    } catch (err) {
      toast(err.message, 4500, 'error');
    }
  };

  document.getElementById('manualLeadForm').onsubmit = async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    const payload = Object.fromEntries(fd.entries());
    try {
      toast('Auditing website...');
      const res = await api('/api/leads', { method: 'POST', body: JSON.stringify(payload) });
      e.target.reset();
      toast(`Lead ${res.action}: ${res.lead.tier} (${res.lead.score})`, 3200, 'success');
      await openLeadDrawer(res.lead.id);
    } catch (err) {
      toast(err.message, 4500, 'error');
    }
  };

  document.getElementById('csvFileInput').onchange = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    document.getElementById('csvTextInput').value = await file.text();
  };

  document.getElementById('csvImportForm').onsubmit = async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    try {
      document.getElementById('csvImportResult').textContent = 'Importing & auditing websites...';
      const res = await api('/api/leads/import-csv', {
        method: 'POST',
        body: JSON.stringify({
          csv: fd.get('csv'),
          default_niche: fd.get('default_niche'),
          default_city: fd.get('default_city'),
        }),
      });
      document.getElementById('csvImportResult').textContent = `Done: ${res.added} added, ${res.enriched} enriched, ${res.skipped} skipped, ${res.hotCount} Hot.`;
      toast(`Imported ${res.added} new lead(s)`, 3500, 'success');
    } catch (err) {
      document.getElementById('csvImportResult').textContent = err.message;
      toast(err.message, 4500, 'error');
    }
  };

  document.getElementById('settingsForm').onsubmit = async (e) => {
    e.preventDefault();
    const form = e.target;
    const invalidField = Array.from(form.elements).find(
      (el) => typeof el.checkValidity === 'function' && el.willValidate && !el.checkValidity()
    );
    if (invalidField) {
      const pane = invalidField.closest('[data-settings-pane]');
      if (pane?.dataset?.settingsPane) {
        switchSettingsTab(pane.dataset.settingsPane);
      }
      invalidField.focus();
      if (typeof invalidField.reportValidity === 'function') {
        invalidField.reportValidity();
      }
      toast(invalidField.validationMessage || 'Please fix the highlighted setting before saving.', 4500, 'error');
      return;
    }
    const fd = new FormData(form);
    const payload = {
      auto_send_initial: document.getElementById('chkAutoSendInitial')?.checked ? '1' : '0',
    };
    for (const [k, v] of fd.entries()) {
      if (k === 'auto_send_initial') continue;
      if (k.startsWith('clear_')) {
        payload[k] = true;
      } else {
        payload[k] = v;
      }
    }
    try {
      await api('/api/settings', { method: 'PATCH', body: JSON.stringify(payload) });
      toast('Settings saved', 2800, 'success');
      loadSettings();
    } catch (err) {
      toast(err.message, 4500, 'error');
    }
  };

  // Drawer & modal close
  document.getElementById('btnCloseDrawer').onclick = () =>
    document.getElementById('leadDrawerBackdrop').classList.remove('open');
  document.getElementById('leadDrawerBackdrop').onclick = (e) => {
    if (e.target.id === 'leadDrawerBackdrop') e.target.classList.remove('open');
  };

  document.getElementById('btnCloseMockup').onclick = () =>
    document.getElementById('mockupModalBackdrop').classList.remove('open');
  document.getElementById('mockupModalBackdrop').onclick = (e) => {
    if (e.target.id === 'mockupModalBackdrop') e.target.classList.remove('open');
  };

  // Global keyboard shortcuts (Escape closes overlays; Ctrl+K / Cmd+K jumps to search)
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      const modal = document.getElementById('mockupModalBackdrop');
      const drawer = document.getElementById('leadDrawerBackdrop');
      if (modal.classList.contains('open')) {
        modal.classList.remove('open');
      } else if (drawer.classList.contains('open')) {
        drawer.classList.remove('open');
      }
      return;
    }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
      e.preventDefault();
      if (state.view !== 'leads') switchView('leads');
      const input = document.getElementById('filterSearch');
      if (input) {
        input.focus();
        input.select();
      }
    }
  });

  // Mockup viewport & export buttons
  const setViewport = (width) => {
    state.mockup.width = width;
    const shell = document.getElementById('previewFrameShell');
    shell.className = `preview-frame-shell ${width <= 500 ? 'mobile' : 'desktop'}`;
    document.getElementById('btnViewportMobile').classList.toggle('active', width <= 500);
    document.getElementById('btnViewportDesktop').classList.toggle('active', width > 500);
  };
  document.getElementById('btnViewportMobile').onclick = () => setViewport(390);
  document.getElementById('btnViewportDesktop').onclick = () => setViewport(1200);
  document.getElementById('chkShowBanner').onchange = () => {
    if (state.mockup.baseHtml) applyMockupBannerState();
  };
  document.getElementById('btnRegenerateMockup').onclick = runSafe(async (e) => {
    if (!state.mockup.leadId) return;
    const btn = e.currentTarget;
    btn.disabled = true;
    btn.textContent = 'Regenerating...';
    try {
      await openMockupModal(state.mockup.leadId, { forceRegenerate: true });
      toast('Preview mockup regenerated', 2800, 'success');
    } finally {
      btn.disabled = false;
      btn.textContent = 'Regenerate Copy';
    }
  });
  document.getElementById('btnExportPng').onclick = async (e) => {
    const btn = e.currentTarget;
    btn.disabled = true;
    btn.textContent = 'Exporting PNG...';
    try {
      const pngName = state.mockup.fileName.replace(/\.html$/i, '') + `-${state.mockup.width <= 500 ? 'mobile' : 'desktop'}.png`;
      await exportPreviewToPng(state.mockup.html, {
        width: state.mockup.width,
        scale: 2,
        fileName: pngName,
      });
      toast(`Saved ${pngName}`, 3200, 'success');
    } catch (err) {
      toast(`PNG export failed: ${err.message}`, 4500, 'error');
    } finally {
      btn.disabled = false;
      btn.textContent = 'Export PNG Screenshot';
    }
  };
  document.getElementById('btnDownloadHtml').onclick = () => {
    downloadStandaloneHtml(state.mockup.html, state.mockup.fileName);
    toast(`Downloaded ${state.mockup.fileName}`, 2800, 'success');
  };
  document.getElementById('btnOpenTab').onclick = () => openPreviewInNewTab(state.mockup.html);
}

async function init() {
  applyTheme(document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light');
  bindEvents();
  const [{ niches }, { settings, quotas }] = await Promise.all([api('/api/niches'), api('/api/settings')]);
  state.niches = niches;
  state.settings = settings;
  state.quotas = quotas;

  const populateNiche = (selectId, includeAll = false) => {
    const el = document.getElementById(selectId);
    el.innerHTML =
      (includeAll ? '<option value="all">All Niches</option>' : '') +
      niches.map((n) => `<option value="${esc(n.id)}">${esc(n.label)}</option>`).join('');
  };
  populateNiche('filterNiche', true);
  populateNiche('campaignNicheSelect', false);
  populateNiche('manualNicheSelect', false);
  populateNiche('csvNicheSelect', false);

  await loadQueue();
}

init().catch((err) => toast(err.message, 4500, 'error'));
