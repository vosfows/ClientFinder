import { normalizePhPhone } from '../utils/ph-phone.js';
import { normalizeWebsiteUrl, extractRootDomain, classifySocialUrl } from '../utils/url-normalize.js';

export const VALID_STAGES = ['New', 'Contacted', 'Replied', 'Call Booked', 'Won', 'Lost', 'Skip'];
const TERMINAL_STAGES = new Set(['Won', 'Lost', 'Skip']);

const PROVIDER_PRIORITY = {
  google_places: 3,
  serper: 3,
  manual: 1,
  csv: 1,
  openstreetmap: 1,
};

function normalizeTextKey(str) {
  return String(str || '')
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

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
    audit_findings: safeJsonParse(row.audit_findings_json, []),
    outreach_drafts: safeJsonParse(row.outreach_drafts_json, null),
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

    return {
      name: String(candidate.name || '').trim(),
      name_normalized: normalizeTextKey(candidate.name),
      niche: String(candidate.niche || 'local_service').trim(),
      city: String(candidate.city || '').trim(),
      city_normalized: normalizeTextKey(candidate.city),
      address: String(candidate.address || '').trim(),
      source_provider: candidate.source_provider || 'manual',
      provider_priority: PROVIDER_PRIORITY[candidate.source_provider] || 1,
      external_id: candidate.external_id ? String(candidate.external_id) : null,
      google_maps_url: normalizeWebsiteUrl(candidate.google_maps_url),
      business_status: candidate.business_status || null,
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
            website_url, root_domain, created_at, updated_at
          ) VALUES (
            ?, ?, ?, ?, ?, ?, ?,
            ?, ?, ?, ?, ?,
            ?, ?, ?, ?, ?, ?,
            ?, ?, ?, ?, ?, ?,
            ?, ?, ?, ?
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
    if (norm.business_status && !existing.business_status) updates.business_status = norm.business_status;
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
      websiteAddedOrChanged = true;
    }

    const keys = Object.keys(updates);
    if (keys.length === 0) {
      return { action: 'skipped', needsReaudit: false, lead: getLead(existing.id) };
    }

    updates.updated_at = nowIso;
    const setSql = Object.keys(updates)
      .map((k) => `${k} = ?`)
      .join(', ');
    db.prepare(`UPDATE leads SET ${setSql} WHERE id = ?`).run(...Object.values(updates), existing.id);
    addActivity(existing.id, 'enriched', `Enriched metadata from ${norm.source_provider}`, nowIso);

    const needsReaudit =
      !TERMINAL_STAGES.has(existing.stage) && (websiteAddedOrChanged || (ratingAdded && existing.stage === 'New'));
    return { action: 'enriched', needsReaudit, lead: getLead(existing.id) };
  }

  function listLeads(filters = {}) {
    const where = [];
    const params = [];

    if (filters.stage && filters.stage !== 'all') {
      where.push('stage = ?');
      params.push(filters.stage);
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

    if (stage === 'Contacted') {
      if (!contactedAt) contactedAt = nowIso;
      if (!nextFollowupAt) nextFollowupAt = addDaysIso(nowIso, 3);
    } else if (stage !== 'New') {
      nextFollowupAt = null;
    }

    db.prepare(
      'UPDATE leads SET stage = ?, contacted_at = ?, next_followup_at = ?, updated_at = ? WHERE id = ?'
    ).run(stage, contactedAt, nextFollowupAt, nowIso, existing.id);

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
    const updates = {
      website_status: result.website_status || 'missing',
      final_url: result.final_url ?? existing.final_url,
      http_status: result.http_status ?? null,
      load_time_ms: result.load_time_ms ?? null,
      score: Math.max(0, Math.min(100, Math.round(Number(result.score ?? 0)))),
      tier: result.tier || 'Warm',
      needs_manual_check: result.needs_manual_check ? 1 : 0,
      audit_findings_json: JSON.stringify(result.audit_findings || []),
      audited_at: nowIso,
      updated_at: nowIso,
    };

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

  function getTodayQueue(nowIso = new Date().toISOString()) {
    const endOfDay = `${String(nowIso).slice(0, 10)}T23:59:59.999Z`;
    const weekAgo = addDaysIso(nowIso, -7);

    const followupsDue = db
      .prepare(`
        SELECT * FROM leads
        WHERE stage = 'Contacted' AND next_followup_at IS NOT NULL AND next_followup_at <= ?
        ORDER BY next_followup_at ASC, score DESC
        LIMIT 50
      `)
      .all(endOfDay)
      .map(hydrateLead);

    const hotLeads = db
      .prepare(`
        SELECT * FROM leads
        WHERE stage = 'New' AND tier = 'Hot'
        ORDER BY score DESC, COALESCE(review_count, 0) DESC, id DESC
        LIMIT 30
      `)
      .all()
      .map(hydrateLead);

    const metrics = {
      hotReady: db.prepare("SELECT COUNT(*) AS c FROM leads WHERE stage = 'New' AND tier = 'Hot'").get().c,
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
      totalLeads: db.prepare('SELECT COUNT(*) AS c FROM leads').get().c,
    };

    return { followupsDue, hotLeads, metrics };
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
    getTodayQueue,
  };
}
