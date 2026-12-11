import { getNichePreset } from '../config/niches.js';

const OSM_USER_AGENT = 'PH-Client-Finder/1.0 (local-smb-lead-tool)';
const OVERPASS_URL = 'https://overpass-api.de/api/interpreter';
const NOMINATIM_URL = 'https://nominatim.openstreetmap.org/search';

export async function geocodeLocation(location, campaignsRepo, fetchImpl = globalThis.fetch) {
  const query = `${String(location || '').trim()}, Philippines`;
  const cached = campaignsRepo?.getGeocodeCache?.(query);
  if (cached) return cached;

  const url = `${NOMINATIM_URL}?format=jsonv2&limit=1&countrycodes=ph&q=${encodeURIComponent(query)}`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10_000);
  let res;
  try {
    res = await fetchImpl(url, {
      headers: { 'User-Agent': OSM_USER_AGENT, Accept: 'application/json' },
      signal: controller.signal,
    });
  } finally {
    clearTimeout(timer);
  }

  if (!res.ok) {
    throw new Error(`Nominatim geocode failed (HTTP ${res.status}) for "${location}"`);
  }
  const items = await res.json();
  if (!Array.isArray(items) || items.length === 0) {
    throw new Error(`Could not geocode Philippine location "${location}"`);
  }

  const coords = { lat: Number(items[0].lat), lng: Number(items[0].lon) };
  campaignsRepo?.setGeocodeCache?.(query, coords.lat, coords.lng);
  return coords;
}

function buildOverpassQuery(osmQueries, lat, lng, radiusMeters = 6000) {
  const filters = [];
  for (const [k, v] of osmQueries) {
    filters.push(`node["${k}"="${v}"]["name"](around:${radiusMeters},${lat},${lng});`);
    filters.push(`way["${k}"="${v}"]["name"](around:${radiusMeters},${lat},${lng});`);
  }
  return `[out:json][timeout:25];(${filters.join('')});out center tags;`;
}

function formatOsmAddress(tags, fallbackCity) {
  const parts = [
    tags['addr:housenumber'],
    tags['addr:street'],
    tags['addr:suburb'] || tags['addr:barangay'],
    tags['addr:city'] || fallbackCity,
  ].filter(Boolean);
  return parts.join(', ');
}

function normalizeOsmElement(el, niche, location) {
  const tags = el.tags || {};
  const name = (tags.name || '').trim();
  if (!name) return null;

  const lat = el.lat ?? el.center?.lat;
  const lon = el.lon ?? el.center?.lon;
  const mapsUrl = lat != null && lon != null ? `https://www.google.com/maps/search/?api=1&query=${lat},${lon}` : null;

  return {
    name,
    niche,
    city: (tags['addr:city'] || location || '').trim(),
    address: formatOsmAddress(tags, location),
    source_provider: 'openstreetmap',
    external_id: `osm:${el.type || 'node'}:${el.id}`,
    google_maps_url: mapsUrl,
    phone_raw: [tags.phone, tags['contact:phone'], tags['contact:mobile']].filter(Boolean).join(' / ') || null,
    email: tags.email || tags['contact:email'] || null,
    facebook_url: tags['contact:facebook'] || tags.facebook || null,
    instagram_url: tags['contact:instagram'] || tags.instagram || null,
    website_url: tags.website || tags['contact:website'] || tags.url || null,
    rating: null,
    review_count: null,
  };
}

export async function discoverOpenStreetMap({
  niche,
  location,
  pageOffset = 0,
  maxResults = 20,
  campaignsRepo,
  fetchImpl = globalThis.fetch,
  nowIso = new Date().toISOString(),
}) {
  const preset = getNichePreset(niche);
  const cacheKey = `${preset.id}:${String(location || '').trim().toLowerCase()}`;
  let allNormalized = campaignsRepo?.getOverpassCache?.(cacheKey, 7, nowIso) || null;
  let apiCallsUsed = 0;

  if (!allNormalized) {
    const coords = await geocodeLocation(location, campaignsRepo, fetchImpl);
    const ql = buildOverpassQuery(preset.osmQueries, coords.lat, coords.lng);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 25_000);
    let res;
    try {
      res = await fetchImpl(OVERPASS_URL, {
        method: 'POST',
        headers: {
          'User-Agent': OSM_USER_AGENT,
          'Content-Type': 'application/x-www-form-urlencoded',
          Accept: 'application/json',
        },
        body: `data=${encodeURIComponent(ql)}`,
        signal: controller.signal,
      });
    } finally {
      clearTimeout(timer);
    }

    if (!res.ok) {
      throw new Error(`Overpass API failed (HTTP ${res.status})`);
    }
    apiCallsUsed = 1;
    const data = await res.json();
    const elements = Array.isArray(data.elements) ? data.elements : [];
    allNormalized = elements.map((el) => normalizeOsmElement(el, niche, location)).filter(Boolean);
    campaignsRepo?.setOverpassCache?.(cacheKey, allNormalized, nowIso);
  }

  const start = Math.max(0, Number(pageOffset || 0));
  const end = start + Math.max(1, Number(maxResults || 20));
  const slice = allNormalized.slice(start, end);
  const hasMoreInLocation = end < allNormalized.length;

  return {
    leads: slice,
    apiCallsUsed,
    hasMoreInLocation,
    nextPageOffset: hasMoreInLocation ? end : 0,
  };
}
