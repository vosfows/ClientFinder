function parseLocations(input) {
  if (Array.isArray(input)) {
    return input.map((s) => String(s).trim()).filter(Boolean);
  }
  return String(input || '')
    .split(/[\r\n,]+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

function hydrateCampaign(row) {
  if (!row) return null;
  let locations = [];
  try {
    locations = JSON.parse(row.locations_json || '[]');
  } catch {
    locations = [];
  }
  return {
    ...row,
    locations,
    rated_only: Boolean(row.rated_only),
    intent_query: String(row.intent_query || ''),
    schedule_enabled: Boolean(row.schedule_enabled),
  };
}

export function createCampaignsRepo(db) {
  const selectAll = db.prepare('SELECT * FROM campaigns ORDER BY id DESC');
  const selectById = db.prepare('SELECT * FROM campaigns WHERE id = ?');
  const insertCampaign = db.prepare(`
    INSERT INTO campaigns (
      name, niche, locations_json, provider, min_rating, min_reviews, rated_only, intent_query,
      max_results_per_run, max_api_calls_per_run, schedule_enabled,
      location_index, page_offset, status, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, 'active', ?, ?)
  `);
  const deleteStmt = db.prepare('DELETE FROM campaigns WHERE id = ?');

  const insertRun = db.prepare(`
    INSERT INTO campaign_runs (
      campaign_id, provider, status, added_count, enriched_count, skipped_count,
      hot_count, api_calls_used, error_message, started_at, finished_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  const selectGeocode = db.prepare('SELECT lat, lng FROM geocode_cache WHERE query_key = ?');
  const upsertGeocode = db.prepare(`
    INSERT INTO geocode_cache (query_key, lat, lng, cached_at)
    VALUES (?, ?, ?, ?)
    ON CONFLICT(query_key) DO UPDATE SET lat = excluded.lat, lng = excluded.lng, cached_at = excluded.cached_at
  `);

  const selectOverpass = db.prepare('SELECT payload_json, cached_at FROM overpass_cache WHERE cache_key = ?');
  const upsertOverpass = db.prepare(`
    INSERT INTO overpass_cache (cache_key, payload_json, cached_at)
    VALUES (?, ?, ?)
    ON CONFLICT(cache_key) DO UPDATE SET payload_json = excluded.payload_json, cached_at = excluded.cached_at
  `);

  function listCampaigns() {
    return selectAll.all().map(hydrateCampaign);
  }

  function getCampaign(id) {
    return hydrateCampaign(selectById.get(Number(id)));
  }

  function createCampaign(input) {
    const locations = parseLocations(input.locations);
    if (!input.name || !String(input.name).trim()) {
      throw new Error('Campaign name is required');
    }
    if (!input.niche || !String(input.niche).trim()) {
      throw new Error('Campaign niche is required');
    }
    if (locations.length === 0) {
      throw new Error('At least one PH location is required');
    }

    const now = new Date().toISOString();
    const res = insertCampaign.run(
      String(input.name).trim(),
      String(input.niche).trim(),
      JSON.stringify(locations),
      input.provider || 'auto',
      Number(input.min_rating ?? 0),
      Math.max(0, Math.floor(Number(input.min_reviews ?? 0))),
      input.rated_only ? 1 : 0,
      String(input.intent_query || '').trim(),
      Math.max(1, Math.min(100, Math.floor(Number(input.max_results_per_run ?? 20)))),
      Math.max(1, Math.min(10, Math.floor(Number(input.max_api_calls_per_run ?? 3)))),
      input.schedule_enabled ? 1 : 0,
      now,
      now
    );
    return getCampaign(res.lastInsertRowid);
  }

  function updateCampaign(id, patch = {}) {
    const existing = getCampaign(id);
    if (!existing) return null;

    const locations = patch.locations !== undefined ? parseLocations(patch.locations) : existing.locations;
    if (locations.length === 0) {
      throw new Error('At least one PH location is required');
    }

    const nextStatus =
      patch.status !== undefined
        ? patch.status
        : existing.status === 'exhausted' && locations.length > existing.locations.length
          ? 'active'
          : existing.status;

    const now = new Date().toISOString();
    db.prepare(`
      UPDATE campaigns SET
        name = ?, niche = ?, locations_json = ?, provider = ?,
        min_rating = ?, min_reviews = ?, rated_only = ?, intent_query = ?, max_results_per_run = ?,
        max_api_calls_per_run = ?, schedule_enabled = ?, status = ?, updated_at = ?
      WHERE id = ?
    `).run(
      patch.name !== undefined ? String(patch.name).trim() : existing.name,
      patch.niche !== undefined ? String(patch.niche).trim() : existing.niche,
      JSON.stringify(locations),
      patch.provider !== undefined ? patch.provider : existing.provider,
      patch.min_rating !== undefined ? Number(patch.min_rating) : existing.min_rating,
      patch.min_reviews !== undefined ? Math.max(0, Math.floor(Number(patch.min_reviews))) : existing.min_reviews,
      patch.rated_only !== undefined ? (patch.rated_only ? 1 : 0) : existing.rated_only ? 1 : 0,
      patch.intent_query !== undefined ? String(patch.intent_query || '').trim() : existing.intent_query,
      patch.max_results_per_run !== undefined
        ? Math.max(1, Math.min(100, Math.floor(Number(patch.max_results_per_run))))
        : existing.max_results_per_run,
      patch.max_api_calls_per_run !== undefined
        ? Math.max(1, Math.min(10, Math.floor(Number(patch.max_api_calls_per_run))))
        : existing.max_api_calls_per_run,
      patch.schedule_enabled !== undefined ? (patch.schedule_enabled ? 1 : 0) : existing.schedule_enabled ? 1 : 0,
      nextStatus,
      now,
      existing.id
    );
    return getCampaign(existing.id);
  }

  function deleteCampaign(id) {
    return deleteStmt.run(Number(id)).changes > 0;
  }

  function resetCursor(id) {
    const now = new Date().toISOString();
    db.prepare(
      "UPDATE campaigns SET location_index = 0, page_offset = 0, status = 'active', updated_at = ? WHERE id = ?"
    ).run(now, Number(id));
    return getCampaign(id);
  }

  function advanceCursor(id, { locationIndex, pageOffset, status, lastRunAt }) {
    const now = lastRunAt || new Date().toISOString();
    db.prepare(
      'UPDATE campaigns SET location_index = ?, page_offset = ?, status = ?, last_run_at = ?, updated_at = ? WHERE id = ?'
    ).run(locationIndex, pageOffset, status, now, now, Number(id));
    return getCampaign(id);
  }

  function recordRun(run) {
    const res = insertRun.run(
      run.campaign_id,
      run.provider,
      run.status,
      run.added_count ?? 0,
      run.enriched_count ?? 0,
      run.skipped_count ?? 0,
      run.hot_count ?? 0,
      run.api_calls_used ?? 0,
      run.error_message ?? null,
      run.started_at,
      run.finished_at
    );
    return db.prepare('SELECT * FROM campaign_runs WHERE id = ?').get(res.lastInsertRowid);
  }

  function listRuns(campaignId = null, limit = 20) {
    if (campaignId != null) {
      return db
        .prepare('SELECT * FROM campaign_runs WHERE campaign_id = ? ORDER BY id DESC LIMIT ?')
        .all(Number(campaignId), limit);
    }
    return db
      .prepare(`
        SELECT r.*, c.name AS campaign_name
        FROM campaign_runs r
        LEFT JOIN campaigns c ON c.id = r.campaign_id
        ORDER BY r.id DESC LIMIT ?
      `)
      .all(limit);
  }

  function getGeocodeCache(query) {
    const key = String(query || '').trim().toLowerCase();
    const row = selectGeocode.get(key);
    return row ? { lat: Number(row.lat), lng: Number(row.lng) } : null;
  }

  function setGeocodeCache(query, lat, lng) {
    const key = String(query || '').trim().toLowerCase();
    upsertGeocode.run(key, Number(lat), Number(lng), new Date().toISOString());
  }

  function getOverpassCache(cacheKey, maxAgeDays = 7, nowIso = new Date().toISOString()) {
    const row = selectOverpass.get(cacheKey);
    if (!row) return null;
    const ageMs = Date.parse(nowIso) - Date.parse(row.cached_at);
    if (ageMs > maxAgeDays * 86_400_000) return null;
    try {
      return JSON.parse(row.payload_json);
    } catch {
      return null;
    }
  }

  function setOverpassCache(cacheKey, payload, nowIso = new Date().toISOString()) {
    upsertOverpass.run(cacheKey, JSON.stringify(payload), nowIso);
  }

  return {
    listCampaigns,
    getCampaign,
    createCampaign,
    updateCampaign,
    deleteCampaign,
    resetCursor,
    advanceCursor,
    recordRun,
    listRuns,
    getGeocodeCache,
    setGeocodeCache,
    getOverpassCache,
    setOverpassCache,
  };
}
