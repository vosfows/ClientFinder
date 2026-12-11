import {
  exportPreviewToPng,
  downloadStandaloneHtml,
  openPreviewInNewTab,
  toggleMockupBanner,
} from './mockup-exporter.js';

const state = {
  view: 'queue',
  niches: [],
  campaigns: [],
  settings: null,
  quotas: null,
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

// Maps accuracy flag from the API: 'ok' stays quiet, 'rough' and 'bad' are
// visible on the row so a bad pin never gets walked to.
function geoBadge(lead) {
  if (isClosedLead(lead)) return statusBadge(lead);
  const level = lead.geo_accuracy;
  if (!level || level === 'ok') return '';
  const label = level === 'bad' ? 'Bad Map Data' : 'Rough Map Data';
  const reason = esc(lead.geo_accuracy_reason || '');
  return ` · <span class="badge badge-geo-${esc(level)}" title="${reason}">${label}</span>`;
}

function isClosedLead(lead) {
  return lead.business_state === 'temporarily_closed' || lead.business_state === 'permanently_closed';
}

// A closed store is not a map-accuracy problem, it is a do-not-visit problem.
function statusBadge(lead) {
  if (!isClosedLead(lead)) return '';
  const permanent = lead.business_state === 'permanently_closed';
  const label = permanent ? 'Permanently Closed' : 'Temporarily Closed';
  const raw = esc(lead.business_status || '');
  return ` · <span class="badge ${permanent ? 'badge-closed' : 'badge-temp'}" title="${raw}">${label}</span>`;
}

let toastTimer = null;
function toast(message, durationMs = 3000) {
  const el = document.getElementById('toast');
  el.textContent = message;
  el.classList.add('show');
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
    toast(label);
  } catch {
    toast('Copy failed — please select text manually');
  }
}

function runSafe(fn) {
  return async (...args) => {
    try {
      await fn(...args);
    } catch (err) {
      toast(err.message || 'Something went wrong');
    }
  };
}

function switchView(viewName) {
  state.view = viewName;
  document.querySelectorAll('.nav-item').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.view === viewName);
  });
  document.querySelectorAll('.view').forEach((sec) => {
    sec.classList.toggle('active', sec.id === `view-${viewName}`);
  });
  if (viewName === 'queue') loadQueue().catch((e) => toast(e.message));
  if (viewName === 'leads') loadLeads().catch((e) => toast(e.message));
  if (viewName === 'campaigns') loadCampaigns().catch((e) => toast(e.message));
  if (viewName === 'settings') loadSettings().catch((e) => toast(e.message));
}

function renderSidebarQuota(quotas, mail = null) {
  if (!quotas) return;
  document.getElementById('sidebarQuota').innerHTML = `
    <div><strong>API Usage (${esc(quotas.year_month)})</strong></div>
    <div>Serper: ${esc(quotas.serper.used)} / ${esc(quotas.serper.cap)}</div>
    <div>Places: ${esc(quotas.google_places.used)} / ${esc(quotas.google_places.cap)}</div>
    <div>OSM: Free (no cap)</div>
    ${mail ? `<div style="margin-top:6px;"><strong>Emails Today:</strong> ${esc(mail.emailsSentToday)} / ${esc(mail.dailyEmailCap)}</div>` : ''}
  `;
}

function formatLeadCard(lead, { isFollowup = false } = {}) {
  const topFinding = (lead.audit_findings || []).find((f) => f.safe_for_outreach)?.label || lead.website_status;
  const ratingText = lead.rating ? `★ ${Number(lead.rating).toFixed(1)} (${lead.review_count || 0})` : 'Unrated (OSM/Manual)';
  return `
    <div class="lead-card">
      <div>
        <div class="lead-title">
          <span>${esc(lead.name)}</span>
          <span class="badge badge-${esc(lead.tier)}">${esc(lead.tier)} · ${esc(lead.score)}</span>
          <span class="badge badge-stage">${esc(lead.stage)}</span>
          ${lead.needs_manual_check ? '<span class="badge badge-check">Manual Check</span>' : ''}
        </div>
        <div class="lead-meta">${esc(lead.niche)} · ${esc(lead.city || 'PH')} · ${esc(ratingText)} · ${esc(lead.phone_display || lead.email || 'Check contacts')}</div>
        <div class="lead-finding">${esc(topFinding)}</div>
      </div>
      <div class="lead-actions">
        ${
          isFollowup
            ? `<button class="btn btn-primary btn-sm" data-action="log-followup" data-id="${lead.id}">Log Follow-up</button>
               <button class="btn btn-secondary btn-sm" data-action="snooze" data-id="${lead.id}">Snooze +3d</button>`
            : ''
        }
        <button class="btn btn-secondary btn-sm" data-action="open-lead" data-id="${lead.id}">Open</button>
      </div>
    </div>
  `;
}

async function loadQueue() {
  const data = await api('/api/queue');
  state.quotas = data.quotas;
  renderSidebarQuota(data.quotas, data.mail);

  const m = data.metrics;
  const cap = data.mail?.dailyEmailCap || 15;
  document.getElementById('queueMetrics').innerHTML = `
    <div class="metric-card"><div class="metric-label">Hot Leads Ready</div><div class="metric-value">${m.hotReady}</div></div>
    <div class="metric-card"><div class="metric-label">Follow-ups Due</div><div class="metric-value">${m.followupsDue}</div></div>
    <div class="metric-card"><div class="metric-label">Upcoming Calls</div><div class="metric-value">${m.upcomingConsultations || 0}</div></div>
    <div class="metric-card"><div class="metric-label">Emails Today</div><div class="metric-value">${m.emailsSentToday || 0}/${cap}</div></div>
    <div class="metric-card"><div class="metric-label">Replies / Calls / Won</div><div class="metric-value">${m.repliesAndCalls}</div></div>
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
            <div>
              <div class="lead-title">
                <span>${esc(l.name)}</span>
                <span class="badge badge-active">Call Booked</span>
              </div>
              <div class="lead-meta">${esc(dt)} · ${esc(l.city || 'PH')} · ${esc(l.phone_display || l.email || '')}</div>
            </div>
            <div class="lead-actions">
              ${link ? `<a class="btn btn-primary btn-sm" href="${esc(link)}" target="_blank" rel="noopener">Join Call</a>` : ''}
              <a class="btn btn-secondary btn-sm" href="/api/leads/${l.id}/consultation.ics">Download .ics</a>
              <button class="btn btn-secondary btn-sm" data-action="open-lead" data-id="${l.id}">Call Prep</button>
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
    : '<div class="empty-state">No follow-ups due today. Mark leads as Contacted to auto-schedule Day-3 and Day-7 reminders.</div>';

  document.getElementById('freshHotList').innerHTML = data.hotLeads.length
    ? data.hotLeads.map((l) => formatLeadCard(l)).join('')
    : '<div class="empty-state">No fresh Hot leads yet. Create &amp; run a Campaign (works immediately on OpenStreetMap!) or add a lead manually.</div>';
}

async function loadLeads() {
  const params = new URLSearchParams();
  const q = document.getElementById('filterSearch').value.trim();
  const stage = document.getElementById('filterStage').value;
  const tier = document.getElementById('filterTier').value;
  const niche = document.getElementById('filterNiche').value;
  const manual = document.getElementById('filterManualCheck').checked;
  const maps = document.getElementById('filterMaps').value;
  const geo = document.getElementById('filterGeo').value;
  const status = document.getElementById('filterStatus').value;
  if (q) params.set('q', q);
  if (stage !== 'all') params.set('stage', stage);
  if (tier !== 'all') params.set('tier', tier);
  if (niche !== 'all') params.set('niche', niche);
  if (manual) params.set('manual_check', '1');
  if (maps !== 'all') params.set('maps', maps);
  if (geo !== 'all') params.set('geo', geo);
  if (status !== 'all') params.set('status', status);

  document.getElementById('btnExportCsv').href = `/api/leads/export.csv?${params.toString()}`;
  const { leads } = await api(`/api/leads?${params.toString()}`);

  const tbody = document.getElementById('leadsTableBody');
  if (!leads.length) {
    tbody.innerHTML = '<tr><td colspan="6" class="empty-state">No leads match your filters.</td></tr>';
    return;
  }

  tbody.innerHTML = leads
    .map((l) => {
      const contacts = [
        l.phone_display ? `${l.phone_display}${l.phone_is_mobile ? ' (WA)' : ''}` : null,
        l.email,
        l.facebook_url ? 'Facebook' : null,
      ]
        .filter(Boolean)
        .join(' · ');
      return `
        <tr>
          <td>
            <strong>${esc(l.name)}</strong>
            <div class="muted small">${esc(l.niche)} · ${esc(l.city || 'PH')}${l.rating ? ` · ★${Number(l.rating).toFixed(1)} (${l.review_count || 0})` : ''}</div>
          </td>
          <td>
            <span class="badge badge-${esc(l.tier)}">${esc(l.tier)} ${esc(l.score)}</span>
            ${l.needs_manual_check ? '<div><span class="badge badge-check">Manual Check</span></div>' : ''}
          </td>
          <td>
            <div>${esc(l.website_status)}</div>
            <div class="muted small">${esc(l.website_url || 'No website')}</div>
            <div class="muted small">${
              l.rating != null || l.review_count != null
                ? `★${Number(l.rating || 0).toFixed(1)} · ${Number(l.review_count || 0)} reviews`
                : 'No Maps rating'
            }${geoBadge(l)}</div>
          </td>
          <td class="small">${esc(contacts || 'None yet')}</td>
          <td><span class="badge badge-stage">${esc(l.stage)}</span></td>
          <td><button class="btn btn-secondary btn-sm" data-action="open-lead" data-id="${l.id}">Inspect</button></td>
        </tr>
      `;
    })
    .join('');
}

async function openLeadDrawer(id) {
  const { lead } = await api(`/api/leads/${id}`);
  state.currentLead = lead;
  renderLeadDrawer(lead);
  document.getElementById('leadDrawerBackdrop').classList.add('open');
}

function renderLeadDrawer(lead) {
  document.getElementById('drawerTitle').textContent = lead.name;
  document.getElementById('drawerSub').textContent = `${lead.niche} · ${lead.city || 'PH'} · ${lead.address || ''}`;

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

  const stages = ['New', 'Contacted', 'Replied', 'Call Booked', 'Won', 'Lost', 'Skip'];
  const findingsHtml = (lead.audit_findings || []).length
    ? lead.audit_findings
        .map(
          (f) => `<li><span>${esc(f.label)}</span><strong>${f.points >= 0 ? '+' : ''}${esc(f.points)}</strong></li>`
        )
        .join('')
    : '<li class="muted">No audit gaps flagged.</li>';

  const activitiesHtml = (lead.activities || []).length
    ? lead.activities
        .map((a) => `<li><strong>${esc(a.type)}</strong> — ${esc(a.summary)} <span class="muted">(${esc(a.created_at.slice(0, 16).replace('T', ' '))})</span></li>`)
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

  document.getElementById('drawerBody').innerHTML = `
    <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;">
      <span class="badge badge-${esc(lead.tier)}">${esc(lead.tier)} · Score ${esc(lead.score)}/100</span>
      <select id="drawerStageSelect">
        ${stages.map((s) => `<option value="${s}" ${lead.stage === s ? 'selected' : ''}>${s}</option>`).join('')}
      </select>
      ${seqActive ? '<span class="badge badge-seq">Auto Follow-Up Active</span>' : ''}
      ${lead.do_not_contact ? '<span class="badge badge-optout">Opted Out / Do Not Contact</span>' : ''}
      <button class="btn btn-secondary btn-sm" id="btnReauditLead">Re-Audit Site</button>
      ${webHref ? `<a class="btn btn-secondary btn-sm" href="${esc(webHref)}" target="_blank" rel="noopener">Visit Site</a>` : ''}
      ${mapsHref ? `<a class="btn btn-secondary btn-sm" href="${esc(mapsHref)}" target="_blank" rel="noopener">Google Maps</a>` : ''}
      ${!lead.do_not_contact ? '<button class="btn btn-danger btn-sm" id="btnMarkOptOut">Mark Opt-Out</button>' : ''}
    </div>

    ${
      lead.needs_manual_check
        ? '<div class="alert-banner">Manual check needed: this site blocked automated inspection (WAF/403). Glance at their live site before messaging — pitches will not claim it is down.</div>'
        : ''
    }

    ${
      lead.geo_accuracy === 'bad' || lead.geo_accuracy === 'rough'
        ? `<div class="alert-banner">Map data is ${esc(lead.geo_accuracy)} — ${esc(lead.geo_accuracy_reason || 'pin or address is incomplete')}. Verify the pin in Google Maps before a visit or a mailer.</div>`
        : ''
    }

    ${
      isClosedLead(lead)
        ? `<div class="alert-banner">${lead.business_state === 'permanently_closed' ? 'Google Maps marks this store permanently closed.' : 'Google Maps marks this store temporarily closed.'} Do not send outreach until the listing shows it operating again.</div>`
        : ''
    }

    <div class="drawer-section">
      <div class="outreach-head">
        <h3>Website Audit &amp; AI Analysis (${esc(lead.website_status)})</h3>
        <button class="btn btn-secondary btn-sm" id="btnAnalyzeSite">${ai ? 'Re-Run AI Critique' : 'Run AI Site Critique'}</button>
      </div>
      <ul class="finding-list">${findingsHtml}</ul>
      ${
        ai
          ? `<div style="margin-top:10px;padding-top:10px;border-top:1px solid var(--border);font-size:13px;">
               <div><strong>AI Critique (${esc(ai.source)}):</strong> ${esc(ai.design_assessment)}</div>
               <div style="margin-top:6px;"><strong>Missing Features:</strong></div>
               <ul class="bullet-list">${(ai.missing_features || []).map((f) => `<li>${esc(f)}</li>`).join('')}</ul>
               <div style="margin-top:6px;"><strong>Sales Angle:</strong> ${esc(ai.sales_opportunity)}</div>
             </div>`
          : ''
      }
    </div>

    <div class="drawer-section">
      <h3>One-Click Outreach &amp; Direct Email Send</h3>
      <div class="lead-actions" style="margin-bottom:12px;">
        ${
          canDirectEmail
            ? `<button class="btn btn-primary btn-sm" id="btnSendDirectEmail">${lead.email_sequence_enabled ? 'Send Next Follow-Up Now' : 'Send Email &amp; Start Follow-Ups'}</button>`
            : ''
        }
        ${waHref ? `<a class="btn btn-wa btn-sm" href="${esc(waHref)}" target="_blank" rel="noopener">Open WhatsApp (${esc(lead.phone_display)})</a>` : ''}
        ${lead.phone_display && !waHref ? `<button class="btn btn-secondary btn-sm" id="btnCopyPhone">Copy Landline (${esc(lead.phone_display)})</button>` : ''}
        ${emailHref ? `<a class="btn btn-secondary btn-sm" href="${esc(emailHref)}">Open Mail App (${esc(lead.email)})</a>` : ''}
        ${fbHref ? `<button class="btn btn-fb btn-sm" id="btnOpenFbCopy">Open Facebook + Copy DM</button>` : ''}
        ${!waHref && !emailHref && !fbHref && !lead.phone_display ? '<span class="muted small">No contact links extracted yet — add phone, email, or FB link below.</span>' : ''}
      </div>
      <details>
        <summary class="small" style="cursor:pointer;font-weight:600;color:var(--primary);">Edit Contact Info &amp; Website</summary>
        <form id="drawerContactsForm" class="stack-form" style="margin-top:10px;">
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
          <div style="display:flex;gap:8px;align-items:center;">
            <button type="submit" class="btn btn-secondary btn-sm">Save Contacts</button>
            <label class="checkbox-inline small"><input type="checkbox" name="reaudit_after" checked /><span>Re-audit &amp; re-score after saving</span></label>
          </div>
        </form>
      </details>
    </div>

    <div class="drawer-section">
      <div class="outreach-head">
        <h3>Tailored Outreach Pitch ${drafts.source ? `<span class="badge badge-stage">${esc(drafts.source)} · ${esc(drafts.language)}</span>` : ''}</h3>
        <div style="display:flex;gap:6px;">
          <select id="pitchLangSelect">
            <option value="english" ${(drafts.language || state.settings?.default_language) === 'english' ? 'selected' : ''}>English</option>
            <option value="taglish" ${(drafts.language || state.settings?.default_language) === 'taglish' ? 'selected' : ''}>Taglish</option>
          </select>
          <button class="btn btn-primary btn-sm" id="btnGeneratePitch">Generate Pitch</button>
        </div>
      </div>

      <div class="outreach-block">
        <div class="outreach-head"><strong class="small">Facebook / IG DM</strong><button class="btn btn-secondary btn-sm" id="btnCopyDm">Copy DM</button></div>
        <textarea id="txtDm" rows="3" placeholder="Click Generate Pitch to draft...">${esc(drafts.dm || '')}</textarea>

        <div class="outreach-head"><strong class="small">WhatsApp / SMS</strong><button class="btn btn-secondary btn-sm" id="btnCopyWa">Copy WhatsApp</button></div>
        <textarea id="txtWa" rows="4" placeholder="Click Generate Pitch to draft...">${esc(drafts.whatsapp || '')}</textarea>

        <div class="outreach-head"><strong class="small">Email Subject &amp; Body (Step 1)</strong><button class="btn btn-secondary btn-sm" id="btnCopyEmail">Copy Email</button></div>
        <input id="txtEmailSub" value="${esc(drafts.email_subject || '')}" placeholder="Email subject" />
        <textarea id="txtEmailBody" rows="6" placeholder="Click Generate Pitch to draft...">${esc(drafts.email_body || '')}</textarea>

        <details>
          <summary class="small" style="cursor:pointer;font-weight:600;color:var(--primary);">Automated Day-3 &amp; Day-7 Follow-Up Emails</summary>
          <div class="outreach-block">
            <strong class="small">Day-3 Follow-Up</strong>
            <textarea id="txtFu1" rows="4" placeholder="Generated automatically...">${esc(drafts.followup_1_body || '')}</textarea>
            <strong class="small">Day-7 Final Check-In</strong>
            <textarea id="txtFu2" rows="4" placeholder="Generated automatically...">${esc(drafts.followup_2_body || '')}</textarea>
          </div>
        </details>

        <div><button class="btn btn-secondary btn-sm" id="btnSaveDrafts">Save Pitch Edits</button></div>
      </div>
    </div>

    <div class="drawer-section">
      <h3>1-Page Website Concept Mockup</h3>
      <p class="muted small" style="margin-bottom:10px;">Generate a tailored 1-page preview with PNG screenshot export ready for Messenger or WhatsApp.</p>
      <div class="lead-actions">
        <button class="btn btn-primary btn-sm" id="btnLaunchMockup">${lead.mockup_html ? 'Open Saved Preview Mockup' : 'Generate 1-Page Preview Mockup'}</button>
      </div>
    </div>

    <div class="drawer-section">
      <h3>Step 6 — Appointment Booking</h3>
      <form id="drawerBookCallForm" class="stack-form">
        <div class="form-row">
          <label><span>Consultation Date &amp; Time</span><input type="datetime-local" name="consultationAt" value="${esc(consultLocalVal)}" required /></label>
          <label><span>Meeting / Booking Link</span><input name="meetingLink" value="${esc(lead.meeting_link || state.settings?.booking_url || '')}" placeholder="https://meet.google.com/..." /></label>
        </div>
        <div class="lead-actions">
          <button type="submit" class="btn btn-primary btn-sm">Save &amp; Book Call</button>
          ${lead.consultation_at ? `<a class="btn btn-secondary btn-sm" href="/api/leads/${lead.id}/consultation.ics">Download .ics Invite</a>` : ''}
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
          ? `<div style="margin-top:8px;font-size:13px;">
               <div><strong>Recommended Package:</strong> ${esc(brief.recommended_package?.name)} · <strong>${esc(brief.recommended_package?.price_range_php)}</strong> (${esc(brief.recommended_package?.timeline)})</div>
               <div style="margin-top:6px;"><strong>Call Talking Points:</strong></div>
               <ul class="bullet-list">${(brief.talking_points || []).map((t) => `<li>${esc(t)}</li>`).join('')}</ul>
               <div style="margin-top:6px;"><strong>Discovery Questions:</strong></div>
               <ul class="bullet-list">${(brief.discovery_questions || []).map((q) => `<li>${esc(q)}</li>`).join('')}</ul>
               <div class="outreach-head" style="margin-top:8px;"><strong class="small">Post-Call Proposal Summary</strong><button class="btn btn-secondary btn-sm" id="btnCopyProposal">Copy Proposal</button></div>
               <div class="proposal-box">${esc(brief.proposal_message || '')}</div>
             </div>`
          : '<p class="muted small">Generate a tailored consultation cheat sheet, PH package quote (₱), and post-call proposal message.</p>'
      }
    </div>

    <div class="drawer-section">
      <h3>Follow-Up &amp; Notes</h3>
      <div class="small muted" style="margin-bottom:8px;">
        Next follow-up: <strong>${esc(lead.next_followup_at ? lead.next_followup_at.slice(0, 10) : 'None scheduled')}</strong> · Follow-ups logged: <strong>${esc(lead.followup_count || 0)}</strong>
      </div>
      <div class="lead-actions" style="margin-bottom:10px;">
        <button class="btn btn-primary btn-sm" id="btnDrawerLogFollowup">Log Follow-up</button>
        <button class="btn btn-secondary btn-sm" id="btnDrawerSnooze">Snooze +3 Days</button>
        <input type="date" id="drawerFollowupDate" value="${esc(lead.next_followup_at ? lead.next_followup_at.slice(0, 10) : '')}" aria-label="Next follow-up date" />
        <button class="btn btn-secondary btn-sm" id="btnSaveFollowupDate">Set Date</button>
      </div>
      <div style="display:flex;gap:8px;margin-bottom:10px;">
        <input id="txtNewNote" style="flex:1;" placeholder="Add a note (e.g., Owner replied, wants ₱15k quote)..." />
        <button class="btn btn-secondary btn-sm" id="btnAddNote">Add Note</button>
      </div>
      <ul class="activity-list">${activitiesHtml}</ul>
    </div>
  `;

  document.getElementById('drawerStageSelect').onchange = runSafe(async (e) => {
    const res = await api(`/api/leads/${lead.id}/stage`, {
      method: 'POST',
      body: JSON.stringify({ stage: e.target.value }),
    });
    state.currentLead = res.lead;
    renderLeadDrawer(res.lead);
    toast(`Moved to ${e.target.value}`);
    refreshActiveView();
  });

  document.getElementById('btnReauditLead').onclick = runSafe(async () => {
    toast('Re-auditing website...');
    const res = await api(`/api/leads/${lead.id}/audit`, { method: 'POST' });
    state.currentLead = res.lead;
    renderLeadDrawer(res.lead);
    toast(`Updated score: ${res.lead.tier} (${res.lead.score})`);
    refreshActiveView();
  });

  document.getElementById('btnAnalyzeSite').onclick = runSafe(async (e) => {
    const btn = e.currentTarget;
    btn.disabled = true;
    btn.textContent = 'Analyzing...';
    try {
      const res = await api(`/api/leads/${lead.id}/analyze`, { method: 'POST', body: JSON.stringify({}) });
      state.currentLead = res.lead;
      renderLeadDrawer(res.lead);
      toast(`Website analysis ready (${res.analysis.source})`);
    } finally {
      btn.disabled = false;
      btn.textContent = 'Re-Run AI Critique';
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
        toast(`Sent ${label} to ${lead.email}`);
        refreshActiveView();
      } finally {
        btn.disabled = false;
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
    toast('Consultation booked! Automated follow-ups stopped.');
    refreshActiveView();
  });

  document.getElementById('btnGenerateProposal').onclick = runSafe(async (e) => {
    const btn = e.currentTarget;
    btn.disabled = true;
    btn.textContent = 'Building...';
    try {
      const res = await api(`/api/leads/${lead.id}/proposal`, { method: 'POST', body: JSON.stringify({}) });
      state.currentLead = res.lead;
      renderLeadDrawer(res.lead);
      toast(`Call-Prep & Proposal Brief ready (${res.brief.source})`);
    } finally {
      btn.disabled = false;
      btn.textContent = 'Regenerate Brief';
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
    toast(reaudit ? `Contacts saved & re-scored (${res.lead.tier} ${res.lead.score})` : 'Contacts saved');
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
      toast(`Outreach drafted (${res.drafts.source})`);
    } catch (err) {
      toast(err.message);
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
    toast('Pitch edits saved');
  });

  document.getElementById('btnLaunchMockup').onclick = runSafe(() => openMockupModal(lead, { forceRegenerate: false }));

  document.getElementById('btnDrawerLogFollowup').onclick = runSafe(async () => {
    const res = await api(`/api/leads/${lead.id}/followup`, { method: 'POST', body: JSON.stringify({}) });
    state.currentLead = res.lead;
    renderLeadDrawer(res.lead);
    toast('Follow-up logged');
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
    toast(dateStr ? `Follow-up date set to ${dateStr}` : 'Follow-up date cleared');
    refreshActiveView();
  });

  document.getElementById('btnAddNote').onclick = runSafe(async () => {
    const note = document.getElementById('txtNewNote').value.trim();
    if (!note) return;
    const res = await api(`/api/leads/${lead.id}/notes`, { method: 'POST', body: JSON.stringify({ note }) });
    state.currentLead = res.lead;
    renderLeadDrawer(res.lead);
    toast('Note saved');
  });
}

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
        .map(
          (c) => `
      <div class="lead-card">
        <div>
          <div class="lead-title">
            <span>${esc(c.name)}</span>
            <span class="badge badge-${esc(c.status)}">${esc(c.status)}</span>
            <span class="badge badge-stage">${esc(c.provider)}</span>
          </div>
          <div class="lead-meta">
            Niche: ${esc(c.niche)} · Areas (${c.locations.length}): ${esc(c.locations.join(', '))}
          </div>
          <div class="lead-meta">
            Progress: area ${Math.min(c.location_index + 1, c.locations.length)}/${c.locations.length} · Scheduled: ${c.schedule_enabled ? 'Yes' : 'No'}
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
      </div>`
        )
        .join('')
    : '<div class="empty-state">No campaigns yet. Create one on the left — e.g. Dental Clinics in Makati, BGC, Quezon City.</div>';

  document.getElementById('runsTableBody').innerHTML = runs.length
    ? runs
        .map(
          (r) => `
      <tr>
        <td>${esc(r.campaign_name || `#${r.campaign_id}`)}</td>
        <td>${esc(r.provider)}</td>
        <td>
          <span class="badge badge-stage">${esc(r.status)}</span>
          ${r.error_message ? `<div class="small" style="color:#b91c1c;margin-top:4px;max-width:260px;">${esc(r.error_message)}</div>` : ''}
        </td>
        <td>${esc(r.added_count)}</td>
        <td>${esc(r.enriched_count)}</td>
        <td>${esc(r.skipped_count)}</td>
        <td><strong>${esc(r.hot_count)}</strong></td>
        <td>${esc(r.api_calls_used)}</td>
        <td class="small muted">${esc((r.finished_at || '').slice(0, 16).replace('T', ' '))}</td>
      </tr>`
        )
        .join('')
    : '<tr><td colspan="9" class="empty-state">No campaign runs recorded yet.</td></tr>';
}

async function loadSettings() {
  const { settings, quotas } = await api('/api/settings');
  state.settings = settings;
  state.quotas = quotas;
  renderSidebarQuota(quotas);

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
  setBadge('badgeGemini', settings.has_gemini_key);
  setBadge('badgeOpenai', settings.has_openai_key);
  setBadge('badgeSmtpPass', settings.has_smtp_pass);
  setBadge('badgeImapPass', settings.has_imap_pass);

  const barHtml = (label, used, cap) => {
    const pct = cap > 0 ? Math.min(100, Math.round((used / cap) * 100)) : 0;
    return `
      <div class="quota-bar-item">
        <div class="label-row"><strong>${esc(label)}</strong><span>${used} / ${cap} calls (${pct}%)</span></div>
        <div class="quota-track"><div class="quota-fill ${pct >= 80 ? 'warn' : ''}" style="width:${pct}%"></div></div>
      </div>`;
  };
  document.getElementById('quotaBars').innerHTML =
    barHtml('Serper.dev Monthly Quota', quotas.serper.used, quotas.serper.cap) +
    barHtml('Google Places Monthly Quota', quotas.google_places.used, quotas.google_places.cap);
}

function refreshActiveView() {
  if (state.view === 'queue') loadQueue();
  if (state.view === 'leads') loadLeads();
  if (state.view === 'campaigns') loadCampaigns();
}

function bindEvents() {
  document.getElementById('mainNav').addEventListener('click', (e) => {
    const btn = e.target.closest('.nav-item');
    if (btn) switchView(btn.dataset.view);
  });

  document.getElementById('btnGoCampaigns').onclick = () => switchView('campaigns');
  document.getElementById('btnRunFollowups').onclick = runSafe(async (e) => {
    const btn = e.currentTarget;
    btn.disabled = true;
    btn.textContent = 'Checking Inbox & Follow-Ups...';
    try {
      const { summary } = await api('/api/followups/run', { method: 'POST', body: JSON.stringify({}) });
      if (summary.errors && summary.errors.length) {
        toast(`Follow-up run (${summary.status}): ${summary.errors[0]}`, 6000);
      } else {
        toast(
          `Follow-ups (${summary.status}): ${summary.repliesDetected} replies, ${summary.optOutsDetected} opt-outs, ${summary.followupsSent + summary.initialsSent} sent (${summary.dailyUsed}/${summary.dailyCap})`,
          5000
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
      toast(`${smtpMsg} · ${imapMsg}`, 5000);
    } finally {
      btn.disabled = false;
    }
  });
  document.getElementById('btnQuickManualCheck').onclick = () => {
    document.getElementById('filterManualCheck').checked = true;
    document.getElementById('filterStage').value = 'New';
    switchView('leads');
  };

  ['filterSearch', 'filterStage', 'filterTier', 'filterNiche', 'filterMaps', 'filterGeo', 'filterStatus', 'filterManualCheck'].forEach((id) => {
    document.getElementById(id).addEventListener(id === 'filterSearch' ? 'input' : 'change', loadLeads);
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
        toast('Follow-up logged');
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
          toast(`Run issue (${summary.status}): ${summary.errors[0]}`, 6000);
        } else {
          toast(`Done (${summary.status}): +${summary.added} added, ${summary.enriched} enriched, ${summary.hotCount} Hot`);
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
        toast(`Drafted outreach for ${res.drafted} Hot lead(s)`);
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
      toast(err.message);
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
      max_results_per_run: Number(fd.get('max_results_per_run') || 20),
      max_api_calls_per_run: Number(fd.get('max_api_calls_per_run') || 3),
      schedule_enabled: fd.get('schedule_enabled') === 'on',
    };
    try {
      if (editId) {
        await api(`/api/campaigns/${editId}`, { method: 'PATCH', body: JSON.stringify(payload) });
        toast('Campaign updated');
      } else {
        await api('/api/campaigns', { method: 'POST', body: JSON.stringify(payload) });
        toast('Campaign created — click Run Now to discover leads!');
      }
      resetCampaignForm();
      loadCampaigns();
    } catch (err) {
      toast(err.message);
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
      toast(`Lead ${res.action}: ${res.lead.tier} (${res.lead.score})`);
      await openLeadDrawer(res.lead.id);
    } catch (err) {
      toast(err.message);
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
      toast(`Imported ${res.added} new lead(s)`);
    } catch (err) {
      document.getElementById('csvImportResult').textContent = err.message;
      toast(err.message);
    }
  };

  document.getElementById('settingsForm').onsubmit = async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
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
      toast('Settings saved');
      loadSettings();
    } catch (err) {
      toast(err.message);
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
      toast('Preview mockup regenerated');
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
      toast(`Saved ${pngName}`);
    } catch (err) {
      toast(`PNG export failed: ${err.message}`);
    } finally {
      btn.disabled = false;
      btn.textContent = 'Export PNG Screenshot';
    }
  };
  document.getElementById('btnDownloadHtml').onclick = () => {
    downloadStandaloneHtml(state.mockup.html, state.mockup.fileName);
    toast(`Downloaded ${state.mockup.fileName}`);
  };
  document.getElementById('btnOpenTab').onclick = () => openPreviewInNewTab(state.mockup.html);
}

async function init() {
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

init().catch((err) => toast(err.message));
