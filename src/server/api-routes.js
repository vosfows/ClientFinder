import { NICHES } from '../config/niches.js';
import { APP_VERSION } from '../config/version.js';
import { createSettingsRepo } from '../db/settings-repo.js';
import { createCampaignsRepo } from '../db/campaigns-repo.js';
import { createLeadsRepo, VALID_STAGES } from '../db/leads-repo.js';
import { auditWebsite } from '../audit/site-auditor.js';
import { scoreLead, mergePageSpeedFindings } from '../audit/scorer.js';
import { runPageSpeedAudit } from '../audit/pagespeed.js';
import { analyzeWebsiteWithAi } from '../audit/ai-analyzer.js';
import { runCampaign } from '../services/campaign-runner.js';
import { generateOutreachPitches } from '../outreach/pitch-generator.js';
import { generatePreviewMockup } from '../outreach/mockup-generator.js';
import { generateProposalBrief } from '../outreach/proposal-generator.js';
import { verifySmtpConnection } from '../email/smtp-client.js';
import { verifyImapConnection } from '../email/imap-client.js';
import { sendDirectLeadEmail, runFollowupCycle } from '../services/followup-engine.js';
import { buildConsultationIcs } from '../utils/ics.js';
import { parseCsv, toCsv } from '../utils/csv.js';
import { readJsonBody, sendJson, sendText } from './router.js';

const SECRET_SETTINGS_KEYS = [
  'serper_api_key',
  'google_places_api_key',
  'pagespeed_api_key',
  'gemini_api_key',
  'openai_api_key',
  'smtp_pass',
  'imap_pass',
];

function sanitizeSettingsForClient(settings) {
  const safe = { ...settings };
  safe.has_serper_key = Boolean(settings.serper_api_key);
  safe.has_google_places_key = Boolean(settings.google_places_api_key);
  safe.has_pagespeed_key = Boolean(settings.pagespeed_api_key);
  safe.has_gemini_key = Boolean(settings.gemini_api_key);
  safe.has_openai_key = Boolean(settings.openai_api_key);
  safe.has_smtp_pass = Boolean(settings.smtp_pass);
  safe.has_imap_pass = Boolean(settings.imap_pass);
  for (const k of SECRET_SETTINGS_KEYS) {
    safe[k] = '';
  }
  return safe;
}

function isLocalHostHeader(hostHeader) {
  if (!hostHeader) return true;
  const host = String(hostHeader).trim().toLowerCase();
  return /^127\.0\.0\.1(:\d+)?$/.test(host) || /^localhost(:\d+)?$/.test(host) || /^\[::1\](:\d+)?$/.test(host);
}

export function registerApiRoutes(
  router,
  {
    db,
    fetchImpl = globalThis.fetch,
    auditImpl = auditWebsite,
    pagespeedImpl = runPageSpeedAudit,
    onShutdown = null,
    onRestart = null,
    bootId = `${process.pid}-${Date.now()}`,
    mailDeps = {},
  }
) {
  const settingsRepo = createSettingsRepo(db);
  const campaignsRepo = createCampaignsRepo(db);
  const leadsRepo = createLeadsRepo(db);

  async function auditAndSaveLead(lead, { runAiIfKeyed = false } = {}) {
    const auditResult = await auditImpl({
      websiteUrl: lead.website_url,
      niche: lead.niche,
      fetchImpl,
    });
    const scored = scoreLead({ lead, auditResult });
    let saved = leadsRepo.saveAuditResult(lead.id, {
      website_status: auditResult.websiteStatus,
      final_url: auditResult.finalUrl,
      http_status: auditResult.httpStatus,
      load_time_ms: auditResult.loadTimeMs,
      score: scored.score,
      tier: scored.tier,
      needs_manual_check: scored.needs_manual_check,
      audit_findings: scored.audit_findings,
      extracted_contacts: auditResult.extractedContacts,
    });
    if (runAiIfKeyed && auditResult.websiteStatus === 'live') {
      const settings = settingsRepo.getSettings();
      if (settings.gemini_api_key || settings.openai_api_key) {
        const analysis = await analyzeWebsiteWithAi({ lead: saved, auditResult, settings, fetchImpl });
        saved = leadsRepo.saveAiAnalysis(saved.id, analysis);
      }
    }
    return saved;
  }

  router.get('/api/health', ({ res }) => {
    sendJson(res, 200, { ok: true, app: 'ph-client-finder', appVersion: APP_VERSION, bootId, stages: VALID_STAGES });
  });

  router.post('/api/shutdown', ({ req, res }) => {
    if (!isLocalHostHeader(req.headers?.host)) {
      return sendJson(res, 403, { error: 'Forbidden host' });
    }
    sendJson(res, 200, { ok: true, shuttingDown: Boolean(onShutdown) });
    if (typeof onShutdown === 'function') {
      onShutdown();
    }
  });

  router.post('/api/restart', ({ req, res }) => {
    if (!isLocalHostHeader(req.headers?.host)) {
      return sendJson(res, 403, { error: 'Forbidden host' });
    }
    sendJson(res, 200, { ok: true, restarting: Boolean(onRestart), bootId });
    if (typeof onRestart === 'function') {
      onRestart();
    }
  });

  router.get('/api/niches', ({ res }) => {
    sendJson(res, 200, {
      niches: NICHES.map((n) => ({ id: n.id, label: n.label, searchTerm: n.searchTerm })),
    });
  });

  router.get('/api/queue', ({ res }) => {
    const queue = leadsRepo.getTodayQueue();
    const quotas = settingsRepo.getQuotaSummary();
    const mailConfig = settingsRepo.getResolvedMailConfig();
    sendJson(res, 200, {
      ...queue,
      quotas,
      mail: {
        smtpConfigured: mailConfig.smtpConfigured,
        imapConfigured: mailConfig.imapConfigured,
        dailyEmailCap: mailConfig.dailyEmailCap,
        emailsSentToday: queue.metrics.emailsSentToday,
        fromEmail: mailConfig.fromEmail,
        bookingUrl: mailConfig.bookingUrl,
      },
    });
  });

  router.get('/api/leads', ({ res, query }) => {
    const leads = leadsRepo.listLeads({
      stage: query.get('stage') || undefined,
      tier: query.get('tier') || undefined,
      niche: query.get('niche') || undefined,
      campaign_id: query.get('campaign_id') || undefined,
      manual_check: query.get('manual_check') || undefined,
      maps: query.get('maps') || undefined,
      geo: query.get('geo') || undefined,
      status: query.get('status') || undefined,
      intent: query.get('intent') || undefined,
      q: query.get('q') || undefined,
      limit: query.get('limit') ? Number(query.get('limit')) : undefined,
    });
    sendJson(res, 200, { leads });
  });

  router.get('/api/leads/export.csv', ({ res, query }) => {
    const leads = leadsRepo.listLeads({
      stage: query.get('stage') || undefined,
      tier: query.get('tier') || undefined,
      niche: query.get('niche') || undefined,
      manual_check: query.get('manual_check') || undefined,
      maps: query.get('maps') || undefined,
      geo: query.get('geo') || undefined,
      status: query.get('status') || undefined,
      intent: query.get('intent') || undefined,
      q: query.get('q') || undefined,
      limit: 500,
    });
    const rows = leads.map((l) => ({
      id: l.id,
      name: l.name,
      niche: l.niche,
      city: l.city,
      address: l.address,
      stage: l.stage,
      tier: l.tier,
      score: l.score,
      lead_intent: l.lead_intent || '',
      source_url: l.source_url || '',
      website_status: l.website_status,
      website_url: l.website_url || '',
      pagespeed_mobile: l.pagespeed_mobile ?? '',
      pagespeed_seo: l.pagespeed_seo ?? '',
      phone: l.phone_display || l.phone_raw || '',
      whatsapp_url: l.wa_me_url || '',
      email: l.email || '',
      facebook_url: l.facebook_url || '',
      rating: l.rating ?? '',
      review_count: l.review_count ?? '',
      geo_accuracy: l.geo_accuracy || '',
      geo_accuracy_reason: l.geo_accuracy_reason || '',
      business_state: l.business_state || '',
      next_followup_at: l.next_followup_at ? l.next_followup_at.slice(0, 10) : '',
      notes: l.notes || '',
    }));
    const csv = toCsv(rows, [
      'id',
      'name',
      'niche',
      'city',
      'address',
      'stage',
      'tier',
      'score',
      'lead_intent',
      'source_url',
      'website_status',
      'website_url',
      'pagespeed_mobile',
      'pagespeed_seo',
      'phone',
      'whatsapp_url',
      'email',
      'facebook_url',
      'rating',
      'review_count',
      'geo_accuracy',
      'geo_accuracy_reason',
      'business_state',
      'next_followup_at',
      'notes',
    ]);
    sendText(res, 200, csv, 'text/csv; charset=utf-8', {
      'Content-Disposition': 'attachment; filename="ph-client-finder-leads.csv"',
    });
  });

  router.post('/api/leads', async ({ req, res }) => {
    const body = await readJsonBody(req);
    if (!body.name || !String(body.name).trim()) {
      return sendJson(res, 400, { error: 'Business name is required' });
    }
    const upsert = leadsRepo.upsertOrEnrichLead({
      name: body.name,
      niche: body.niche || 'local_service',
      city: body.city || '',
      address: body.address || '',
      phone_raw: body.phone_raw || body.phone || null,
      email: body.email || null,
      website_url: body.website_url || body.website || null,
      facebook_url: body.facebook_url || body.facebook || null,
      instagram_url: body.instagram_url || body.instagram || null,
      rating: body.rating != null && body.rating !== '' ? Number(body.rating) : null,
      review_count: body.review_count != null && body.review_count !== '' ? Number(body.review_count) : null,
      source_provider: 'manual',
    });

    let lead = upsert.lead;
    if (upsert.needsReaudit) {
      lead = await auditAndSaveLead(lead, { runAiIfKeyed: true });
    }
    sendJson(res, upsert.action === 'added' ? 201 : 200, { action: upsert.action, lead });
  });

  router.post('/api/leads/import-csv', async ({ req, res }) => {
    const body = await readJsonBody(req);
    const rows = parseCsv(body.csv || '');
    if (rows.length === 0) {
      return sendJson(res, 400, { error: 'No valid CSV rows found. Include a header row (e.g., name,niche,city,phone,website).' });
    }

    let added = 0;
    let enriched = 0;
    let skipped = 0;
    let hotCount = 0;

    for (const row of rows.slice(0, 100)) {
      const name = row.name || row.business || row.business_name || row.title;
      if (!name) {
        skipped++;
        continue;
      }
      const upsert = leadsRepo.upsertOrEnrichLead({
        name,
        niche: row.niche || body.default_niche || 'local_service',
        city: row.city || body.default_city || '',
        address: row.address || '',
        phone_raw: row.phone || row.phone_raw || row.mobile || null,
        email: row.email || null,
        website_url: row.website || row.website_url || row.url || null,
        facebook_url: row.facebook || row.facebook_url || null,
        instagram_url: row.instagram || row.instagram_url || null,
        rating: row.rating ? Number(row.rating) : null,
        review_count: row.reviews || row.review_count ? Number(row.reviews || row.review_count) : null,
        source_provider: 'csv',
      });
      if (upsert.action === 'skipped') {
        skipped++;
        continue;
      }
      if (upsert.action === 'added') added++;
      if (upsert.action === 'enriched') enriched++;

      if (upsert.needsReaudit) {
        const updated = await auditAndSaveLead(upsert.lead);
        if (updated?.tier === 'Hot') hotCount++;
      }
    }

    sendJson(res, 200, { added, enriched, skipped, hotCount });
  });

  router.get('/api/leads/:id', ({ res, params }) => {
    const lead = leadsRepo.getLead(params.id);
    if (!lead) return sendJson(res, 404, { error: 'Lead not found' });
    sendJson(res, 200, { lead });
  });

  router.patch('/api/leads/:id', async ({ req, res, params }) => {
    const body = await readJsonBody(req);
    const updated = leadsRepo.updateLead(params.id, body);
    if (!updated) return sendJson(res, 404, { error: 'Lead not found' });
    sendJson(res, 200, { lead: updated });
  });

  router.post('/api/leads/:id/stage', async ({ req, res, params }) => {
    const body = await readJsonBody(req);
    if (!body.stage || !VALID_STAGES.includes(body.stage)) {
      return sendJson(res, 400, { error: `Stage must be one of: ${VALID_STAGES.join(', ')}` });
    }
    const lead = leadsRepo.transitionStage(params.id, body.stage, body.note || '');
    if (!lead) return sendJson(res, 404, { error: 'Lead not found' });
    sendJson(res, 200, { lead });
  });

  router.post('/api/leads/:id/followup', async ({ req, res, params }) => {
    const body = await readJsonBody(req);
    const lead = leadsRepo.logFollowup(params.id, body.note || '');
    if (!lead) return sendJson(res, 404, { error: 'Lead not found' });
    sendJson(res, 200, { lead });
  });

  router.post('/api/leads/:id/snooze', async ({ req, res, params }) => {
    const body = await readJsonBody(req);
    const lead = leadsRepo.snoozeFollowup(params.id, Number(body.days || 3));
    if (!lead) return sendJson(res, 404, { error: 'Lead not found' });
    sendJson(res, 200, { lead });
  });

  router.post('/api/leads/:id/notes', async ({ req, res, params }) => {
    const body = await readJsonBody(req);
    const lead = leadsRepo.getLead(params.id);
    if (!lead) return sendJson(res, 404, { error: 'Lead not found' });
    const noteText = String(body.note || '').trim();
    if (!noteText) return sendJson(res, 400, { error: 'Note text is required' });
    leadsRepo.addActivity(lead.id, 'note', noteText);
    const nextNotes = lead.notes ? `${lead.notes}\n${noteText}` : noteText;
    const updated = leadsRepo.updateLead(lead.id, { notes: nextNotes });
    sendJson(res, 200, { lead: updated });
  });

  router.post('/api/leads/:id/audit', async ({ res, params }) => {
    const lead = leadsRepo.getLead(params.id);
    if (!lead) return sendJson(res, 404, { error: 'Lead not found' });
    const updated = await auditAndSaveLead(lead, { runAiIfKeyed: true });
    sendJson(res, 200, { lead: updated });
  });

  router.post('/api/leads/:id/pagespeed', async ({ res, params }) => {
    const lead = leadsRepo.getLead(params.id);
    if (!lead) return sendJson(res, 404, { error: 'Lead not found' });
    const isPdfOnly = (lead.audit_findings || []).some((f) => f.code === 'pdf_only_site');
    const eligibleStatus = (lead.website_status === 'live' && !isPdfOnly) || lead.website_status === 'audit_blocked';
    if (!lead.website_url || !eligibleStatus) {
      return sendJson(res, 400, {
        error: 'PageSpeed Insights requires a live or WAF-protected owned website URL (not missing, social-only, unreachable, or PDF-only).',
      });
    }
    const settings = settingsRepo.getSettings();
    const ps = await pagespeedImpl({
      url: lead.final_url || lead.website_url,
      apiKey: settings.pagespeed_api_key || '',
      fetchImpl,
    });
    if (!ps.ok) {
      return sendJson(res, ps.status === 429 ? 429 : 502, { error: ps.error || 'PageSpeed Insights audit failed' });
    }
    const rescored = mergePageSpeedFindings({
      lead,
      mobileScore: ps.mobileScore,
      seoScore: ps.seoScore,
    });
    const updated = leadsRepo.savePageSpeedResult(
      lead.id,
      {
        pagespeed_mobile: ps.mobileScore,
        pagespeed_seo: ps.seoScore,
        score: rescored.score,
        tier: rescored.tier,
        audit_findings: rescored.audit_findings,
      },
      ps.auditedAt
    );
    sendJson(res, 200, { pagespeed: ps, lead: updated });
  });

  router.post('/api/leads/:id/analyze', async ({ res, params }) => {
    const lead = leadsRepo.getLead(params.id);
    if (!lead) return sendJson(res, 404, { error: 'Lead not found' });
    const settings = settingsRepo.getSettings();
    let auditResult = null;
    if (lead.website_url && lead.website_status === 'live') {
      try {
        auditResult = await auditImpl({ websiteUrl: lead.website_url, niche: lead.niche, fetchImpl });
      } catch {
        auditResult = null;
      }
    }
    const analysis = await analyzeWebsiteWithAi({ lead, auditResult, settings, fetchImpl });
    const updated = leadsRepo.saveAiAnalysis(lead.id, analysis);
    sendJson(res, 200, { analysis, lead: updated });
  });

  router.post('/api/leads/:id/send-email', async ({ req, res, params }) => {
    const body = await readJsonBody(req);
    try {
      const result = await sendDirectLeadEmail({
        leadId: params.id,
        db,
        sequenceStep: Number(body.sequenceStep || 0),
        smtpSendImpl: mailDeps.smtpSendImpl,
        resolveMxImpl: mailDeps.resolveMxImpl,
        fetchImpl,
      });
      sendJson(res, 200, result);
    } catch (err) {
      const status = err.message === 'Lead not found' ? 404 : 400;
      sendJson(res, status, { error: err.message });
    }
  });

  router.post('/api/leads/:id/opt-out', async ({ req, res, params }) => {
    const body = await readJsonBody(req);
    const lead = leadsRepo.markOptOut(params.id, body.reason || 'Manual opt-out');
    if (!lead) return sendJson(res, 404, { error: 'Lead not found' });
    sendJson(res, 200, { lead });
  });

  router.post('/api/leads/:id/book-call', async ({ req, res, params }) => {
    const body = await readJsonBody(req);
    try {
      const settings = settingsRepo.getSettings();
      const lead = leadsRepo.bookConsultation(params.id, {
        consultationAt: body.consultationAt || body.consultation_at,
        meetingLink: body.meetingLink || body.meeting_link || settings.booking_url || '',
        note: body.note || '',
      });
      if (!lead) return sendJson(res, 404, { error: 'Lead not found' });
      sendJson(res, 200, { lead });
    } catch (err) {
      sendJson(res, 400, { error: err.message });
    }
  });

  router.get('/api/leads/:id/consultation.ics', ({ res, params }) => {
    const lead = leadsRepo.getLead(params.id);
    if (!lead) return sendJson(res, 404, { error: 'Lead not found' });
    if (!lead.consultation_at) return sendJson(res, 400, { error: 'No consultation booked for this lead yet' });
    const settings = settingsRepo.getSettings();
    const ics = buildConsultationIcs({ lead, sender: settings });
    const safeName = String(lead.name || 'consultation')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 40);
    sendText(res, 200, ics, 'text/calendar; charset=utf-8', {
      'Content-Disposition': `attachment; filename="${safeName || 'consultation'}.ics"`,
    });
  });

  router.post('/api/leads/:id/proposal', async ({ res, params }) => {
    const lead = leadsRepo.getLead(params.id);
    if (!lead) return sendJson(res, 404, { error: 'Lead not found' });
    const settings = settingsRepo.getSettings();
    const brief = await generateProposalBrief({ lead, sender: settings, settings, fetchImpl });
    const updated = leadsRepo.saveProposalBrief(lead.id, brief);
    sendJson(res, 200, { brief, lead: updated });
  });

  router.post('/api/followups/run', async ({ res }) => {
    const summary = await runFollowupCycle({
      db,
      smtpSendImpl: mailDeps.smtpSendImpl,
      imapCheckImpl: mailDeps.imapCheckImpl,
      resolveMxImpl: mailDeps.resolveMxImpl,
      fetchImpl,
      skipDelay: Boolean(mailDeps.skipDelay),
    });
    sendJson(res, 200, { summary });
  });

  router.post('/api/settings/test-mail', async ({ res }) => {
    const mailConfig = settingsRepo.getResolvedMailConfig();
    const smtpCheck = mailDeps.verifySmtpImpl || verifySmtpConnection;
    const imapCheck = mailDeps.verifyImapImpl || verifyImapConnection;
    const smtp = await smtpCheck(mailConfig);
    const imap = mailConfig.imapHost
      ? await imapCheck(mailConfig)
      : { ok: false, error: 'IMAP host is blank (required for automated reply-checked follow-ups)' };
    sendJson(res, 200, { smtp, imap, fromEmail: mailConfig.fromEmail });
  });

  router.post('/api/leads/:id/outreach', async ({ req, res, params }) => {
    const body = await readJsonBody(req);
    const lead = leadsRepo.getLead(params.id);
    if (!lead) return sendJson(res, 404, { error: 'Lead not found' });
    const settings = settingsRepo.getSettings();
    const language = body.language || settings.default_language || 'english';
    const drafts = await generateOutreachPitches({
      lead,
      sender: settings,
      language,
      settings,
      fetchImpl,
    });
    const updated = leadsRepo.saveOutreachDrafts(lead.id, drafts);
    sendJson(res, 200, { drafts, lead: updated });
  });

  router.post('/api/leads/:id/mockup', async ({ req, res, params }) => {
    const body = await readJsonBody(req);
    const lead = leadsRepo.getLead(params.id);
    if (!lead) return sendJson(res, 404, { error: 'Lead not found' });
    const settings = settingsRepo.getSettings();
    const showBanner = body.showBanner !== false;
    const mockup = await generatePreviewMockup({
      lead,
      sender: settings,
      showBanner,
      bookingUrl: settings.booking_url || '',
      settings,
      fetchImpl,
    });
    const updated = leadsRepo.saveMockup(lead.id, mockup);
    sendJson(res, 200, { ...mockup, lead: updated });
  });

  // Campaigns
  router.get('/api/campaigns', ({ res }) => {
    const campaigns = campaignsRepo.listCampaigns();
    const runs = campaignsRepo.listRuns(null, 20);
    sendJson(res, 200, { campaigns, runs });
  });

  router.post('/api/campaigns', async ({ req, res }) => {
    const body = await readJsonBody(req);
    try {
      const campaign = campaignsRepo.createCampaign(body);
      sendJson(res, 201, { campaign });
    } catch (err) {
      sendJson(res, 400, { error: err.message });
    }
  });

  router.patch('/api/campaigns/:id', async ({ req, res, params }) => {
    const body = await readJsonBody(req);
    try {
      const campaign = campaignsRepo.updateCampaign(params.id, body);
      if (!campaign) return sendJson(res, 404, { error: 'Campaign not found' });
      sendJson(res, 200, { campaign });
    } catch (err) {
      sendJson(res, 400, { error: err.message });
    }
  });

  router.delete('/api/campaigns/:id', ({ res, params }) => {
    const ok = campaignsRepo.deleteCampaign(params.id);
    if (!ok) return sendJson(res, 404, { error: 'Campaign not found' });
    sendJson(res, 200, { ok: true });
  });

  router.post('/api/campaigns/:id/reset', ({ res, params }) => {
    const campaign = campaignsRepo.resetCursor(params.id);
    if (!campaign) return sendJson(res, 404, { error: 'Campaign not found' });
    sendJson(res, 200, { campaign });
  });

  router.post('/api/campaigns/:id/run', async ({ res, params }) => {
    const campaign = campaignsRepo.getCampaign(params.id);
    if (!campaign) return sendJson(res, 404, { error: 'Campaign not found' });
    const summary = await runCampaign({
      campaignId: campaign.id,
      db,
      fetchImpl,
      auditImpl,
    });
    sendJson(res, 200, { summary, campaign: campaignsRepo.getCampaign(campaign.id) });
  });

  router.post('/api/campaigns/:id/draft-hot', async ({ req, res, params }) => {
    const body = await readJsonBody(req);
    const campaign = campaignsRepo.getCampaign(params.id);
    if (!campaign) return sendJson(res, 404, { error: 'Campaign not found' });
    const settings = settingsRepo.getSettings();
    const language = body.language || settings.default_language || 'english';
    const hotLeads = leadsRepo
      .listLeads({ campaign_id: campaign.id, tier: 'Hot', stage: 'New', limit: 20 })
      .filter((l) => !l.outreach_drafts);

    let drafted = 0;
    for (const lead of hotLeads) {
      const drafts = await generateOutreachPitches({ lead, sender: settings, language, settings, fetchImpl });
      leadsRepo.saveOutreachDrafts(lead.id, drafts);
      drafted++;
    }
    sendJson(res, 200, { drafted });
  });

  // Settings & Quotas
  router.get('/api/settings', ({ res }) => {
    const settings = settingsRepo.getSettings();
    const quotas = settingsRepo.getQuotaSummary();
    sendJson(res, 200, { settings: sanitizeSettingsForClient(settings), quotas });
  });

  router.patch('/api/settings', async ({ req, res }) => {
    const body = await readJsonBody(req);
    const patch = { ...body };
    for (const key of SECRET_SETTINGS_KEYS) {
      if (patch[`clear_${key}`]) {
        patch[key] = '';
      } else if (patch[key] === undefined || String(patch[key]).trim() === '') {
        delete patch[key];
      }
      delete patch[`clear_${key}`];
    }
    const updated = settingsRepo.updateSettings(patch);
    const quotas = settingsRepo.getQuotaSummary();
    sendJson(res, 200, { settings: sanitizeSettingsForClient(updated), quotas });
  });
}
