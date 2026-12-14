import { normalizePhPhone } from '../utils/ph-phone.js';
import { normalizeWebsiteUrl, extractRootDomain, classifySocialUrl } from '../utils/url-normalize.js';
import { normalizeTextKey } from '../utils/text-normalize.js';
import { classifyGeoAccuracy } from '../audit/geo-accuracy.js';
import { classifyBusinessState } from '../audit/business-status.js';

export const VALID_STAGES = ['New', 'Contacted', 'Replied', 'Call Booked', 'Won', 'Lost', 'Skip'];
const TERMINAL_STAGES = new Set(['Won', 'Lost', 'Skip']);

const PROVIDER_PRIORITY = {
  google_places: 3,
  serper: 3,
  serper_web: 2,
  manual: 1,
  csv: 1,
  openstreetmap: 1,
};

function addDaysIso(nowIso, days) {
  const dt = new Date(nowIso);
  dt.setUTCDate(dt.getUTCDate() + days);
  return dt.toISOString();
}

function safeJsonParse(str, fallback) {
  if (!str) return fallback;
  try {
    return JSON.parse(str);
  } catch {
    return fallback;
  }
}

function hydrateLead(row) {
  if (!row) return null;
  return {
    ...row,
    phone_is_mobile: Boolean(row.phone_is_mobile),
    needs_manual_check: Boolean(row.needs_manual_check),
    do_not_contact: Boolean(row.do_not_contact),
    email_sequence_enabled: Boolean(row.email_sequence_enabled),
    audit_findings: safeJsonParse(row.audit_findings_json, []),
    outreach_drafts: safeJsonParse(row.outreach_drafts_json, null),
    ai_analysis: safeJsonParse(row.ai_analysis_json, null),
    proposal_brief: safeJsonParse(row.proposal_brief_json, null),
  };
}

export function createLeadsRepo(db) {
  const selectById = db.prepare('SELECT * FROM leads WHERE id = ?');
  const selectByProviderExt = db.prepare(
    'SELECT * FROM leads WHERE source_provider = ? AND external_id = ? LIMIT 1'
  );
  const selectByDomain = db.prepare('SELECT * FROM leads WHERE root_domain = ? LIMIT 1');
  const selectByPhone = db.prepare('SELECT * FROM leads WHERE phone_normalized = ? LIMIT 1');
  const selectByNameCity = db.prepare(
    'SELECT * FROM leads WHERE name_normalized = ? AND city_normalized = ? LIMIT 1'
  );
  const insertActivityStmt = db.prepare(
    'INSERT INTO lead_activities (lead_id, type, summary, created_at) VALUES (?, ?, ?, ?)'
  );
  const selectActivitiesStmt = db.prepare(
    'SELECT * FROM lead_activities WHERE lead_id = ? ORDER BY id DESC LIMIT 50'
  );

  function addActivity(leadId, type, summary, nowIso = new Date().toISOString()) {
    insertActivityStmt.run(Number(leadId), type, String(summary), nowIso);
  }

  function getLead(id) {
    const lead = hydrateLead(selectById.get(Number(id)));
    if (!lead) return null;
    lead.activities = selectActivitiesStmt.all(lead.id);
    return lead;
  }

  function prepareNormalizedFields(candidate) {
    const phone = normalizePhPhone(candidate.phone_raw);
    const websiteUrl = normalizeWebsiteUrl(candidate.website_url);
    const social = websiteUrl ? classifySocialUrl(websiteUrl) : { isSocial: false, platform: null };
    const rootDomain = websiteUrl && !social.isSocial ? extractRootDomain(websiteUrl) : null;

    let facebookUrl = normalizeWebsiteUrl(candidate.facebook_url);
    let instagramUrl = normalizeWebsiteUrl(candidate.instagram_url);
    let tiktokUrl = normalizeWebsiteUrl(candidate.tiktok_url);
    if (social.platform === 'facebook' && !facebookUrl) facebookUrl = websiteUrl;
    if (social.platform === 'instagram' && !instagramUrl) instagramUrl = websiteUrl;
    if (social.platform === 'tiktok' && !tiktokUrl) tiktokUrl = websiteUrl;

    const geoLat = Number(candidate.geo_lat);
    const geoLng = Number(candidate.geo_lng);
    const hasCoords = Number.isFinite(geoLat) && Number.isFinite(geoLng);
    const city = String(candidate.city || '').trim();
    const address = String(candidate.address || '').trim();
    const geo = classifyGeoAccuracy({
      lat: hasCoords ? geoLat : null,
      lng: hasCoords ? geoLng : null,
      city,
      address,
      businessStatus: candidate.business_status || null,
      mapsUrl: normalizeWebsiteUrl(candidate.google_maps_url),
    });

    return {
      name: String(candidate.name || '').trim(),
      name_normalized: normalizeTextKey(candidate.name),
      niche: String(candidate.niche || 'local_service').trim(),
      city,
      city_normalized: normalizeTextKey(candidate.city),
      address,
      source_provider: candidate.source_provider || 'manual',
      provider_priority: PROVIDER_PRIORITY[candidate.source_provider] || 1,
      external_id: candidate.external_id ? String(candidate.external_id) : null,
      google_maps_url: normalizeWebsiteUrl(candidate.google_maps_url),
      business_status: candidate.business_status || null,
      business_state: classifyBusinessState(candidate.business_status),
      rating: candidate.rating != null && Number.isFinite(Number(candidate.rating)) ? Number(candidate.rating) : null,
      review_count:
        candidate.review_count != null && Number.isFinite(Number(candidate.review_count))
          ? Math.max(0, Math.floor(Number(candidate.review_count)))
          : null,
      phone_raw: candidate.phone_raw ? String(candidate.phone_raw).trim() : null,
      phone_normalized: phone?.normalized || null,
      phone_display: phone?.display || (candidate.phone_raw ? String(candidate.phone_raw).trim() : null),
      phone_e164: phone?.e164 || null,
      phone_is_mobile: phone?.isMobile ? 1 : 0,
      wa_me_url: phone?.waMeUrl || null,
      email: candidate.email ? String(candidate.email).trim().toLowerCase() : null,
      facebook_url: facebookUrl,
      instagram_url: instagramUrl,
      tiktok_url: tiktokUrl,
      website_url: websiteUrl,
      root_domain: rootDomain,
      geo_lat: hasCoords ? geoLat : null,
      geo_lng: hasCoords ? geoLng : null,
      geo_accuracy: geo.level,
      geo_accuracy_reason: geo.reasons.join('; '),
      lead_intent: candidate.lead_intent ? String(candidate.lead_intent).trim() : null,
      source_url: normalizeWebsiteUrl(candidate.source_url),
      source_snippet: candidate.source_snippet ? String(candidate.source_snippet).trim().slice(0, 600) : null,
    };
  }

  function findExistingMatch(norm) {
    if (norm.external_id) {
      const m = selectByProviderExt.get(norm.source_provider, norm.external_id);
      if (m) return m;
    }
    if (norm.root_domain) {
      const m = selectByDomain.get(norm.root_domain);
      if (m) return m;
    }
    if (norm.phone_normalized) {
      const m = selectByPhone.get(norm.phone_normalized);
      if (m) return m;
    }
    if (norm.name_normalized && norm.city_normalized) {
      const m = selectByNameCity.get(norm.name_normalized, norm.city_normalized);
      if (m) return m;
    }
    return null;
  }

  function upsertOrEnrichLead(candidate, nowIso = new Date().toISOString()) {
    const norm = prepareNormalizedFields(candidate);
    if (!norm.name) throw new Error('Lead business name is required');

    const existing = findExistingMatch(norm);
    if (!existing) {
      const res = db
        .prepare(`
          INSERT INTO leads (
            campaign_id, name, name_normalized, niche, city, city_normalized, address,
            source_provider, provider_priority, external_id, google_maps_url, business_status,
            rating, review_count, phone_raw, phone_normalized, phone_display, phone_e164,
            phone_is_mobile, wa_me_url, email, facebook_url, instagram_url, tiktok_url,
            website_url, root_domain, geo_lat, geo_lng, geo_accuracy, geo_accuracy_reason,
            business_state, lead_intent, source_url, source_snippet, created_at, updated_at
          ) VALUES (
            ?, ?, ?, ?, ?, ?, ?,
            ?, ?, ?, ?, ?,
            ?, ?, ?, ?, ?, ?,
            ?, ?, ?, ?, ?, ?,
            ?, ?, ?, ?, ?, ?,
            ?, ?, ?, ?, ?, ?
          )
        `)
        .run(
          candidate.campaign_id ?? null,
          norm.name,
          norm.name_normalized,
          norm.niche,
          norm.city,
          norm.city_normalized,
          norm.address,
          norm.source_provider,
          norm.provider_priority,
          norm.external_id,
          norm.google_maps_url,
          norm.business_status,
          norm.rating,
          norm.review_count,
          norm.phone_raw,
          norm.phone_normalized,
          norm.phone_display,
          norm.phone_e164,
          norm.phone_is_mobile,
          norm.wa_me_url,
          norm.email,
          norm.facebook_url,
          norm.instagram_url,
          norm.tiktok_url,
          norm.website_url,
          norm.root_domain,
          norm.geo_lat,
          norm.geo_lng,
          norm.geo_accuracy,
          norm.geo_accuracy_reason,
          norm.business_state,
          norm.lead_intent,
          norm.source_url,
          norm.source_snippet,
          nowIso,
          nowIso
        );
      const created = getLead(res.lastInsertRowid);
      addActivity(created.id, 'discovered', `Added via ${norm.source_provider}`, nowIso);
      return { action: 'added', needsReaudit: true, lead: created };
    }

    // Check if incoming candidate is higher fidelity or fills missing discovery metadata
    const isHigherFidelity = norm.provider_priority > (existing.provider_priority || 1);
    const updates = {};
    let websiteAddedOrChanged = false;
    let ratingAdded = false;

    if (isHigherFidelity) {
      updates.source_provider = norm.source_provider;
      updates.provider_priority = norm.provider_priority;
      if (norm.external_id) updates.external_id = norm.external_id;
    }
    if (norm.rating != null && (existing.rating == null || isHigherFidelity)) {
      if (existing.rating == null) ratingAdded = true;
      updates.rating = norm.rating;
    }
    if (norm.review_count != null && (existing.review_count == null || isHigherFidelity)) {
      updates.review_count = norm.review_count;
    }
    if (norm.google_maps_url && !existing.google_maps_url) updates.google_maps_url = norm.google_maps_url;
    if (norm.business_status && norm.business_status !== existing.business_status) {
      updates.business_status = norm.business_status;
      updates.business_state = norm.business_state;
    }
    if (norm.address && !existing.address) updates.address = norm.address;
    if (norm.city && !existing.city) {
      updates.city = norm.city;
      updates.city_normalized = norm.city_normalized;
    }
    if (norm.phone_normalized && !existing.phone_normalized) {
      updates.phone_raw = norm.phone_raw;
      updates.phone_normalized = norm.phone_normalized;
      updates.phone_display = norm.phone_display;
      updates.phone_e164 = norm.phone_e164;
      updates.phone_is_mobile = norm.phone_is_mobile;
      updates.wa_me_url = norm.wa_me_url;
    }
    if (norm.email && !existing.email) updates.email = norm.email;
    if (norm.facebook_url && !existing.facebook_url) updates.facebook_url = norm.facebook_url;
    if (norm.instagram_url && !existing.instagram_url) updates.instagram_url = norm.instagram_url;
    if (norm.tiktok_url && !existing.tiktok_url) updates.tiktok_url = norm.tiktok_url;
    if (norm.website_url && (!existing.website_url || (isHigherFidelity && !existing.root_domain && norm.root_domain))) {
      updates.website_url = norm.website_url;
      updates.root_domain = norm.root_domain;
      updates.final_url = null;
      updates.pagespeed_mobile = null;
      updates.pagespeed_seo = null;
      updates.pagespeed_audited_at = null;
      websiteAddedOrChanged = true;
    }
    if (norm.geo_lat != null && norm.geo_lng != null && (existing.geo_lat == null || isHigherFidelity)) {
      updates.geo_lat = norm.geo_lat;
      updates.geo_lng = norm.geo_lng;
    }
    let intentAdded = false;
    if (norm.lead_intent && !existing.lead_intent) {
      updates.lead_intent = norm.lead_intent;
      intentAdded = true;
    }
    if (norm.source_url && !existing.source_url) updates.source_url = norm.source_url;
    if (norm.source_snippet && !existing.source_snippet) updates.source_snippet = norm.source_snippet;

    const keys = Object.keys(updates);
    if (keys.length === 0) {
      return { action: 'skipped', needsReaudit: false, lead: getLead(existing.id) };
    }

    // Re-run the accuracy check against the merged record so the Maps filter
    // never trusts a flag that an enrichment just invalidated
    const mergedGeo = classifyGeoAccuracy({
      lat: updates.geo_lat ?? existing.geo_lat,
      lng: updates.geo_lng ?? existing.geo_lng,
      city: updates.city ?? existing.city,
      address: updates.address ?? existing.address,
      businessStatus: updates.business_status ?? existing.business_status,
      mapsUrl: updates.google_maps_url ?? existing.google_maps_url,
    });
    updates.geo_accuracy = mergedGeo.level;
    updates.geo_accuracy_reason = mergedGeo.reasons.join('; ');

    updates.updated_at = nowIso;
    const setSql = Object.keys(updates)
      .map((k) => `${k} = ?`)
      .join(', ');
    db.prepare(`UPDATE leads SET ${setSql} WHERE id = ?`).run(...Object.values(updates), existing.id);
    addActivity(existing.id, 'enriched', `Enriched metadata from ${norm.source_provider}`, nowIso);

    const needsReaudit =
      !TERMINAL_STAGES.has(existing.stage) &&
      (websiteAddedOrChanged || intentAdded || (ratingAdded && existing.stage === 'New'));
    return { action: 'enriched', needsReaudit, lead: getLead(existing.id) };
  }

  function listLeads(filters = {}) {
    const where = [];
    const params = [];

    if (filters.stage && filters.stage !== 'all') {
      if (filters.stage === 'engaged') {
        where.push("stage IN ('Replied', 'Call Booked', 'Won')");
      } else {
        where.push('stage = ?');
        params.push(filters.stage);
      }
    }
    if (filters.tier && filters.tier !== 'all') {
      where.push('tier = ?');
      params.push(filters.tier);
    }
    if (filters.niche && filters.niche !== 'all') {
      where.push('niche = ?');
      params.push(filters.niche);
    }
    if (filters.campaign_id) {
      where.push('campaign_id = ?');
      params.push(Number(filters.campaign_id));
    }
    if (filters.manual_check === true || filters.manual_check === '1' || filters.manual_check === 'true') {
      where.push('needs_manual_check = 1');
    }
    // Maps presence: 'rated' means a Google listing carries positive stars/reviews,
    // 'rated_no_site' is the walk-in set — listed and rated, no website yet
    if (filters.maps === 'rated') {
      where.push('(COALESCE(rating, 0) > 0 OR COALESCE(review_count, 0) > 0)');
    } else if (filters.maps === 'rated_no_site') {
      where.push('(COALESCE(rating, 0) > 0 OR COALESCE(review_count, 0) > 0)');
      where.push("(website_url IS NULL OR TRIM(website_url) = '')");
    } else if (filters.maps === 'no_site') {
      where.push("(website_url IS NULL OR TRIM(website_url) = '')");
    }
    if (filters.geo && ['ok', 'rough', 'bad'].includes(filters.geo)) {
      where.push('geo_accuracy = ?');
      params.push(filters.geo);
    }
    // Store status from the Maps listing: open shops only, not-closed (open + unknown),
    // or closed ones worth skipping outright
    if (filters.status === 'open') {
      where.push("business_state = 'operational'");
    } else if (filters.status === 'not_closed') {
      where.push("COALESCE(business_state, 'unknown') NOT IN ('temporarily_closed', 'permanently_closed')");
    } else if (filters.status === 'closed') {
      where.push("business_state IN ('temporarily_closed', 'permanently_closed')");
    } else if (filters.status === 'temporarily_closed' || filters.status === 'permanently_closed') {
      where.push('business_state = ?');
      params.push(filters.status);
    }
    if (filters.intent === 'actively_looking') {
      where.push("lead_intent = 'actively_looking'");
    }
    if (filters.q && String(filters.q).trim()) {
      const like = `%${String(filters.q).trim().toLowerCase()}%`;
      where.push('(LOWER(name) LIKE ? OR LOWER(city) LIKE ? OR LOWER(address) LIKE ? OR LOWER(COALESCE(website_url, \'\')) LIKE ?)');
      params.push(like, like, like, like);
    }

    const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
    const limit = Math.min(500, Math.max(1, Number(filters.limit || 200)));
    const sql = `SELECT * FROM leads ${whereSql} ORDER BY score DESC, id DESC LIMIT ?`;
    return db
      .prepare(sql)
      .all(...params, limit)
      .map(hydrateLead);
  }

  function updateLead(id, patch = {}, nowIso = new Date().toISOString()) {
    const existing = selectById.get(Number(id));
    if (!existing) return null;

    const updates = {};
    if (patch.name !== undefined) {
      updates.name = String(patch.name).trim();
      updates.name_normalized = normalizeTextKey(updates.name);
    }
    if (patch.niche !== undefined) updates.niche = String(patch.niche).trim();
    if (patch.city !== undefined) {
      updates.city = String(patch.city).trim();
      updates.city_normalized = normalizeTextKey(updates.city);
    }
    if (patch.address !== undefined) updates.address = String(patch.address).trim();
    if (patch.notes !== undefined) updates.notes = String(patch.notes);
    if (patch.email !== undefined) updates.email = patch.email ? String(patch.email).trim().toLowerCase() : null;
    if (patch.facebook_url !== undefined) updates.facebook_url = normalizeWebsiteUrl(patch.facebook_url);
    if (patch.instagram_url !== undefined) updates.instagram_url = normalizeWebsiteUrl(patch.instagram_url);
    if (patch.tiktok_url !== undefined) updates.tiktok_url = normalizeWebsiteUrl(patch.tiktok_url);
    if (patch.website_url !== undefined) {
      const websiteUrl = normalizeWebsiteUrl(patch.website_url);
      const social = websiteUrl ? classifySocialUrl(websiteUrl) : { isSocial: false };
      updates.website_url = websiteUrl;
      updates.root_domain = websiteUrl && !social.isSocial ? extractRootDomain(websiteUrl) : null;
      if (websiteUrl !== (existing.website_url || null)) {
        updates.final_url = null;
        updates.pagespeed_mobile = null;
        updates.pagespeed_seo = null;
        updates.pagespeed_audited_at = null;
      }
    }
    if (patch.phone_raw !== undefined) {
      const phone = normalizePhPhone(patch.phone_raw);
      updates.phone_raw = patch.phone_raw ? String(patch.phone_raw).trim() : null;
      updates.phone_normalized = phone?.normalized || null;
      updates.phone_display = phone?.display || updates.phone_raw;
      updates.phone_e164 = phone?.e164 || null;
      updates.phone_is_mobile = phone?.isMobile ? 1 : 0;
      updates.wa_me_url = phone?.waMeUrl || null;
    }
    if (patch.next_followup_at !== undefined) {
      updates.next_followup_at = patch.next_followup_at || null;
    }
    if (patch.outreach_drafts !== undefined) {
      updates.outreach_drafts_json = patch.outreach_drafts ? JSON.stringify(patch.outreach_drafts) : null;
    }

    if (Object.keys(updates).length === 0) return getLead(existing.id);

    updates.updated_at = nowIso;
    const setSql = Object.keys(updates)
      .map((k) => `${k} = ?`)
      .join(', ');
    db.prepare(`UPDATE leads SET ${setSql} WHERE id = ?`).run(...Object.values(updates), existing.id);
    return getLead(existing.id);
  }

  function transitionStage(id, stage, note = '', nowIso = new Date().toISOString()) {
    if (!VALID_STAGES.includes(stage)) {
      throw new Error(`Invalid stage: ${stage}`);
    }
    const existing = selectById.get(Number(id));
    if (!existing) return null;

    let contactedAt = existing.contacted_at;
    let nextFollowupAt = existing.next_followup_at;
    let emailSeqEnabled = existing.email_sequence_enabled ? 1 : 0;

    if (stage === 'Contacted') {
      if (!contactedAt) contactedAt = nowIso;
      if (!nextFollowupAt) nextFollowupAt = addDaysIso(nowIso, 3);
    } else {
      emailSeqEnabled = 0;
      if (stage !== 'New') {
        nextFollowupAt = null;
      }
    }

    db.prepare(
      'UPDATE leads SET stage = ?, contacted_at = ?, next_followup_at = ?, email_sequence_enabled = ?, updated_at = ? WHERE id = ?'
    ).run(stage, contactedAt, nextFollowupAt, emailSeqEnabled, nowIso, existing.id);

    const summary = note ? `Stage -> ${stage}: ${note}` : `Stage -> ${stage}`;
    addActivity(existing.id, 'stage_change', summary, nowIso);
    return getLead(existing.id);
  }

  function logFollowup(id, note = '', nowIso = new Date().toISOString()) {
    const existing = selectById.get(Number(id));
    if (!existing) return null;

    const nextCount = Number(existing.followup_count || 0) + 1;
    // Day 3 -> next follow-up in +4 days (Day 7); after follow-up #2, clear automatic schedule
    const nextFollowupAt = nextCount === 1 ? addDaysIso(nowIso, 4) : null;

    db.prepare(
      'UPDATE leads SET followup_count = ?, next_followup_at = ?, updated_at = ? WHERE id = ?'
    ).run(nextCount, nextFollowupAt, nowIso, existing.id);

    addActivity(
      existing.id,
      'followup',
      note ? `Follow-up #${nextCount}: ${note}` : `Logged follow-up #${nextCount}`,
      nowIso
    );
    return getLead(existing.id);
  }

  function snoozeFollowup(id, days = 3, nowIso = new Date().toISOString()) {
    const existing = selectById.get(Number(id));
    if (!existing) return null;
    const target = addDaysIso(nowIso, Math.max(1, Math.floor(Number(days) || 3)));
    db.prepare('UPDATE leads SET next_followup_at = ?, updated_at = ? WHERE id = ?').run(
      target,
      nowIso,
      existing.id
    );
    addActivity(existing.id, 'snooze', `Snoozed follow-up by ${days} days`, nowIso);
    return getLead(existing.id);
  }

  function saveAuditResult(id, result, nowIso = new Date().toISOString()) {
    const existing = selectById.get(Number(id));
    if (!existing) return null;

    const extracted = result.extracted_contacts || {};
    const findingsList = Array.isArray(result.audit_findings) ? result.audit_findings : [];
    const nextStatus = result.website_status || 'missing';
    const isPdfOnly = findingsList.some((f) => f.code === 'pdf_only_site');
    const pagespeedEligible = (nextStatus === 'live' && !isPdfOnly) || nextStatus === 'audit_blocked';

    const updates = {
      website_status: nextStatus,
      final_url: result.final_url ?? existing.final_url,
      http_status: result.http_status ?? null,
      load_time_ms: result.load_time_ms ?? null,
      score: Math.max(0, Math.min(100, Math.round(Number(result.score ?? 0)))),
      tier: result.tier || 'Warm',
      needs_manual_check: result.needs_manual_check ? 1 : 0,
      audit_findings_json: JSON.stringify(findingsList),
      audited_at: nowIso,
      updated_at: nowIso,
    };
    if (!pagespeedEligible) {
      updates.pagespeed_mobile = null;
      updates.pagespeed_seo = null;
      updates.pagespeed_audited_at = null;
    }

    if (extracted.email && !existing.email) updates.email = String(extracted.email).trim().toLowerCase();
    if (extracted.facebookUrl && !existing.facebook_url) {
      updates.facebook_url = normalizeWebsiteUrl(extracted.facebookUrl);
    }
    if (extracted.instagramUrl && !existing.instagram_url) {
      updates.instagram_url = normalizeWebsiteUrl(extracted.instagramUrl);
    }
    if (extracted.tiktokUrl && !existing.tiktok_url) {
      updates.tiktok_url = normalizeWebsiteUrl(extracted.tiktokUrl);
    }
    if (extracted.phoneRaw && !existing.phone_normalized) {
      const phone = normalizePhPhone(extracted.phoneRaw);
      if (phone) {
        updates.phone_raw = phone.raw;
        updates.phone_normalized = phone.normalized;
        updates.phone_display = phone.display;
        updates.phone_e164 = phone.e164;
        updates.phone_is_mobile = phone.isMobile ? 1 : 0;
        updates.wa_me_url = phone.waMeUrl;
      }
    }

    const setSql = Object.keys(updates)
      .map((k) => `${k} = ?`)
      .join(', ');
    db.prepare(`UPDATE leads SET ${setSql} WHERE id = ?`).run(...Object.values(updates), existing.id);
    return getLead(existing.id);
  }

  function saveOutreachDrafts(id, drafts, nowIso = new Date().toISOString()) {
    const existing = selectById.get(Number(id));
    if (!existing) return null;
    db.prepare('UPDATE leads SET outreach_drafts_json = ?, updated_at = ? WHERE id = ?').run(
      JSON.stringify(drafts),
      nowIso,
      existing.id
    );
    addActivity(existing.id, 'outreach_drafted', `Drafted ${drafts.language || 'english'} outreach (${drafts.source || 'template'})`, nowIso);
    return getLead(existing.id);
  }

  function saveMockup(id, mockup, nowIso = new Date().toISOString()) {
    const existing = selectById.get(Number(id));
    if (!existing) return null;
    db.prepare('UPDATE leads SET mockup_html = ?, mockup_generated_at = ?, updated_at = ? WHERE id = ?').run(
      mockup.html,
      nowIso,
      nowIso,
      existing.id
    );
    addActivity(existing.id, 'mockup_generated', `Generated 1-page preview mockup (${mockup.source || 'template'})`, nowIso);
    return getLead(existing.id);
  }

  function saveAiAnalysis(id, analysis, nowIso = new Date().toISOString()) {
    const existing = selectById.get(Number(id));
    if (!existing) return null;
    db.prepare('UPDATE leads SET ai_analysis_json = ?, updated_at = ? WHERE id = ?').run(
      JSON.stringify(analysis),
      nowIso,
      existing.id
    );
    addActivity(existing.id, 'ai_analysis', `Completed website analysis (${analysis.source || 'local'})`, nowIso);
    return getLead(existing.id);
  }

  function savePageSpeedResult(
    id,
    { pagespeed_mobile = null, pagespeed_seo = null, score, tier, audit_findings },
    nowIso = new Date().toISOString()
  ) {
    const existing = selectById.get(Number(id));
    if (!existing) return null;
    const mob = pagespeed_mobile != null && Number.isFinite(Number(pagespeed_mobile))
      ? Math.max(0, Math.min(100, Math.round(Number(pagespeed_mobile))))
      : null;
    const seo = pagespeed_seo != null && Number.isFinite(Number(pagespeed_seo))
      ? Math.max(0, Math.min(100, Math.round(Number(pagespeed_seo))))
      : null;
    const nextScore = score != null ? Math.max(0, Math.min(100, Math.round(Number(score)))) : existing.score;
    const nextTier = tier || existing.tier;
    const nextFindingsJson = audit_findings ? JSON.stringify(audit_findings) : existing.audit_findings_json;

    db.prepare(`
      UPDATE leads
      SET pagespeed_mobile = ?, pagespeed_seo = ?, pagespeed_audited_at = ?,
          score = ?, tier = ?, audit_findings_json = ?, updated_at = ?
      WHERE id = ?
    `).run(mob, seo, nowIso, nextScore, nextTier, nextFindingsJson, nowIso, existing.id);
    addActivity(
      existing.id,
      'pagespeed_audit',
      `Google PageSpeed audited: Mobile ${mob ?? '—'}/100, SEO ${seo ?? '—'}/100`,
      nowIso
    );
    return getLead(existing.id);
  }

  function saveProposalBrief(id, brief, nowIso = new Date().toISOString()) {
    const existing = selectById.get(Number(id));
    if (!existing) return null;
    db.prepare('UPDATE leads SET proposal_brief_json = ?, updated_at = ? WHERE id = ?').run(
      JSON.stringify(brief),
      nowIso,
      existing.id
    );
    addActivity(existing.id, 'proposal_brief', `Generated Call-Prep & Proposal Brief (${brief.recommended_package?.name || 'Custom'})`, nowIso);
    return getLead(existing.id);
  }

  function markOptOut(id, reason = 'Manual opt-out', nowIso = new Date().toISOString()) {
    const existing = selectById.get(Number(id));
    if (!existing) return null;
    db.prepare(`
      UPDATE leads
      SET do_not_contact = 1, opt_out_reason = ?, email_sequence_enabled = 0,
          next_followup_at = NULL, stage = 'Lost', updated_at = ?
      WHERE id = ?
    `).run(String(reason || 'Opted out'), nowIso, existing.id);
    addActivity(existing.id, 'opt_out', `Do Not Contact locked: ${reason}`, nowIso);
    return getLead(existing.id);
  }

  function markReplied(id, summary = 'Reply received', nowIso = new Date().toISOString()) {
    const existing = selectById.get(Number(id));
    if (!existing) return null;
    db.prepare(`
      UPDATE leads
      SET replied_at = COALESCE(replied_at, ?), email_sequence_enabled = 0,
          next_followup_at = NULL, stage = 'Replied', updated_at = ?
      WHERE id = ?
    `).run(nowIso, nowIso, existing.id);
    addActivity(existing.id, 'replied', summary, nowIso);
    return getLead(existing.id);
  }

  function bookConsultation(id, { consultationAt, meetingLink = '', note = '' }, nowIso = new Date().toISOString()) {
    const existing = selectById.get(Number(id));
    if (!existing) return null;
    if (!consultationAt || Number.isNaN(Date.parse(consultationAt))) {
      throw new Error('Valid consultation date/time is required');
    }
    const iso = new Date(consultationAt).toISOString();
    const cleanLink = meetingLink ? normalizeWebsiteUrl(meetingLink) || String(meetingLink).trim() : null;
    db.prepare(`
      UPDATE leads
      SET consultation_at = ?, meeting_link = ?, stage = 'Call Booked',
          email_sequence_enabled = 0, next_followup_at = NULL, updated_at = ?
      WHERE id = ?
    `).run(iso, cleanLink, nowIso, existing.id);
    const summary = note ? `Booked consultation for ${iso.slice(0, 16)}: ${note}` : `Booked consultation for ${iso.slice(0, 16)}`;
    addActivity(existing.id, 'consultation_booked', summary, nowIso);
    return getLead(existing.id);
  }

  function recordEmailSent({
    leadId,
    sequenceStep = 0,
    toEmail,
    subject,
    messageId = null,
    status = 'sent',
    errorMessage = null,
    nowIso = new Date().toISOString(),
  }) {
    const sentDate = String(nowIso).slice(0, 10);
    db.prepare(`
      INSERT INTO email_send_log (
        lead_id, sequence_step, to_email, subject, message_id, status, error_message, sent_date, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      Number(leadId),
      Number(sequenceStep),
      String(toEmail),
      String(subject || ''),
      messageId,
      status,
      errorMessage,
      sentDate,
      nowIso
    );

    if (status === 'sent') {
      const existing = selectById.get(Number(leadId));
      if (existing) {
        if (sequenceStep === 0) {
          db.prepare(`
            UPDATE leads
            SET stage = 'Contacted',
                contacted_at = COALESCE(contacted_at, ?),
                last_emailed_at = ?,
                email_sequence_enabled = 1,
                email_message_id = ?,
                email_thread_subject = ?,
                next_followup_at = ?,
                updated_at = ?
            WHERE id = ?
          `).run(nowIso, nowIso, messageId, subject, addDaysIso(nowIso, 3), nowIso, existing.id);
          addActivity(existing.id, 'email_sent', `Sent initial email to ${toEmail} (auto follow-ups enabled)`, nowIso);
        } else {
          const nextCount = Math.max(Number(existing.followup_count || 0) + 1, Number(sequenceStep));
          const nextFollowup = nextCount === 1 ? addDaysIso(nowIso, 4) : null;
          const seqStillActive = nextCount < 2 ? 1 : 0;
          db.prepare(`
            UPDATE leads
            SET followup_count = ?,
                last_emailed_at = ?,
                email_message_id = COALESCE(?, email_message_id),
                email_sequence_enabled = ?,
                next_followup_at = ?,
                updated_at = ?
            WHERE id = ?
          `).run(nextCount, nowIso, messageId, seqStillActive, nextFollowup, nowIso, existing.id);
          addActivity(existing.id, 'email_followup_sent', `Sent automated follow-up #${sequenceStep} to ${toEmail}`, nowIso);
        }
      }
    }
    return getLead(leadId);
  }

  function hasSentSequenceStep(leadId, sequenceStep) {
    const row = db
      .prepare("SELECT 1 AS hit FROM email_send_log WHERE lead_id = ? AND sequence_step = ? AND status = 'sent' LIMIT 1")
      .get(Number(leadId), Number(sequenceStep));
    return Boolean(row);
  }

  function getDailySentCount(dateStr = new Date().toISOString().slice(0, 10)) {
    const row = db
      .prepare("SELECT COUNT(*) AS c FROM email_send_log WHERE sent_date = ? AND status = 'sent'")
      .get(String(dateStr).slice(0, 10));
    return Number(row?.c || 0);
  }

  function listActiveEmailLeads() {
    return db
      .prepare(`
        SELECT * FROM leads
        WHERE stage = 'Contacted'
          AND do_not_contact = 0
          AND email_sequence_enabled = 1
          AND email IS NOT NULL AND TRIM(email) != ''
        ORDER BY last_emailed_at ASC, id ASC
      `)
      .all()
      .map(hydrateLead);
  }

  function listDueEmailFollowups(nowIso = new Date().toISOString()) {
    return db
      .prepare(`
        SELECT * FROM leads
        WHERE stage = 'Contacted'
          AND do_not_contact = 0
          AND email_sequence_enabled = 1
          AND followup_count < 2
          AND email IS NOT NULL AND TRIM(email) != ''
          AND next_followup_at IS NOT NULL
          AND next_followup_at <= ?
        ORDER BY next_followup_at ASC, score DESC
        LIMIT 50
      `)
      .all(nowIso)
      .map(hydrateLead);
  }

  function listAutoInitialCandidates(limit = 20) {
    return db
      .prepare(`
        SELECT * FROM leads
        WHERE stage = 'New'
          AND tier = 'Hot'
          AND do_not_contact = 0
          AND needs_manual_check = 0
          AND COALESCE(business_state, 'unknown') NOT IN ('temporarily_closed', 'permanently_closed')
          AND email IS NOT NULL AND TRIM(email) != ''
        ORDER BY score DESC, COALESCE(review_count, 0) DESC, id ASC
        LIMIT ?
      `)
      .all(limit)
      .map(hydrateLead);
  }

  function getTodayQueue(nowIso = new Date().toISOString()) {
    const todayPrefix = String(nowIso).slice(0, 10);
    const startOfDay = `${todayPrefix}T00:00:00.000Z`;
    const endOfDay = `${todayPrefix}T23:59:59.999Z`;
    const weekAgo = addDaysIso(nowIso, -7);

    const upcomingConsultations = db
      .prepare(`
        SELECT * FROM leads
        WHERE stage = 'Call Booked' AND consultation_at IS NOT NULL AND consultation_at >= ?
        ORDER BY consultation_at ASC
        LIMIT 20
      `)
      .all(startOfDay)
      .map(hydrateLead);

    const followupsDue = db
      .prepare(`
        SELECT * FROM leads
        WHERE stage = 'Contacted' AND do_not_contact = 0 AND next_followup_at IS NOT NULL AND next_followup_at <= ?
        ORDER BY next_followup_at ASC, score DESC
        LIMIT 50
      `)
      .all(endOfDay)
      .map(hydrateLead);

    const hotLeads = db
      .prepare(`
        SELECT * FROM leads
        WHERE stage = 'New' AND tier = 'Hot' AND do_not_contact = 0
        ORDER BY score DESC, COALESCE(review_count, 0) DESC, id DESC
        LIMIT 30
      `)
      .all()
      .map(hydrateLead);

    const metrics = {
      hotReady: db.prepare("SELECT COUNT(*) AS c FROM leads WHERE stage = 'New' AND tier = 'Hot' AND do_not_contact = 0").get().c,
      followupsDue: followupsDue.length,
      contactedThisWeek: db
        .prepare("SELECT COUNT(*) AS c FROM leads WHERE contacted_at IS NOT NULL AND contacted_at >= ?")
        .get(weekAgo).c,
      repliesAndCalls: db
        .prepare("SELECT COUNT(*) AS c FROM leads WHERE stage IN ('Replied', 'Call Booked', 'Won')")
        .get().c,
      manualCheckCount: db
        .prepare("SELECT COUNT(*) AS c FROM leads WHERE needs_manual_check = 1 AND stage = 'New'")
        .get().c,
      upcomingConsultations: upcomingConsultations.length,
      emailsSentToday: getDailySentCount(todayPrefix),
      ratedNoSite: db
        .prepare(`
          SELECT COUNT(*) AS c FROM leads
          WHERE (COALESCE(rating, 0) > 0 OR COALESCE(review_count, 0) > 0)
            AND (website_url IS NULL OR TRIM(website_url) = '')
            AND COALESCE(business_state, 'unknown') NOT IN ('temporarily_closed', 'permanently_closed')
        `)
        .get().c,
      totalLeads: db.prepare('SELECT COUNT(*) AS c FROM leads').get().c,
    };

    return { upcomingConsultations, followupsDue, hotLeads, metrics };
  }

  return {
    upsertOrEnrichLead,
    getLead,
    listLeads,
    updateLead,
    transitionStage,
    logFollowup,
    snoozeFollowup,
    addActivity,
    saveAuditResult,
    saveOutreachDrafts,
    saveMockup,
    saveAiAnalysis,
    savePageSpeedResult,
    saveProposalBrief,
    markOptOut,
    markReplied,
    bookConsultation,
    recordEmailSent,
    hasSentSequenceStep,
    getDailySentCount,
    listActiveEmailLeads,
    listDueEmailFollowups,
    listAutoInitialCandidates,
    getTodayQueue,
  };
}
