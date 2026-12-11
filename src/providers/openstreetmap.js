import { getNichePreset } from '../config/niches.js';

const OSM_USER_AGENT = 'PH-Client-Finder/1.0 (local-smb-lead-tool)';
const OVERPASS_MIRRORS = [
  'https://overpass-api.de/api/interpreter',
  'https://overpass.private.coffee/api/interpreter',
  'https://maps.mail.ru/osm/tools/overpass/api/interpreter',
];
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

function buildOverpassQuery(osmQueries, lat, lng, radiusMeters = 3500) {
  const filters = [];
  for (const [k, v] of osmQueries) {
    filters.push(`node["${k}"="${v}"]["name"](around:${radiusMeters},${lat},${lng});`);
    filters.push(`way["${k}"="${v}"]["name"](around:${radiusMeters},${lat},${lng});`);
  }
  return `[out:json][timeout:15];(${filters.join('')});out center tags;`;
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

async function queryOverpassMirrors(ql, fetchImpl) {
  const failures = [];
  for (const mirrorUrl of OVERPASS_MIRRORS) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 15_000);
    try {
      const res = await fetchImpl(mirrorUrl, {
        method: 'POST',
        headers: {
          'User-Agent': OSM_USER_AGENT,
          'Content-Type': 'application/x-www-form-urlencoded',
          Accept: 'application/json',
        },
        body: `data=${encodeURIComponent(ql)}`,
        signal: controller.signal,
      });
      if (!res.ok) {
        failures.push(`${new URL(mirrorUrl).hostname} HTTP ${res.status}`);
        continue;
      }
      const data = await res.json();
      return Array.isArray(data.elements) ? data.elements : [];
    } catch (err) {
      failures.push(`${new URL(mirrorUrl).hostname} (${err.name === 'AbortError' ? 'timeout' : err.message})`);
    } finally {
      clearTimeout(timer);
    }
  }
  throw new Error(`All Overpass mirrors unavailable: ${failures.join('; ')}`);
}

async function searchNominatimPois(preset, niche, location, fetchImpl) {
  const searchTerm = preset.id === 'local_service' && niche && niche !== 'local_service' ? niche : preset.searchTerm;
  const q = `${searchTerm} ${location}, Philippines`;
  const url = `${NOMINATIM_URL}?format=jsonv2&addressdetails=1&extratags=1&limit=40&countrycodes=ph&q=${encodeURIComponent(q)}`;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12_000);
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
    throw new Error(`Nominatim POI fallback failed (HTTP ${res.status})`);
  }
  const items = await res.json();
  if (!Array.isArray(items)) return [];

  return items
    .map((item) => {
      const name = String(item.name || '').trim();
      if (!name) return null;
      const extra = item.extratags || {};
      const addr = item.address || {};
      const lat = item.lat;
      const lon = item.lon;
      const mapsUrl = lat != null && lon != null ? `https://www.google.com/maps/search/?api=1&query=${lat},${lon}` : null;

      return {
        name,
        niche,
        city: String(addr.city || addr.town || addr.municipality || location || '').trim(),
        address: String(item.display_name || '').trim(),
        source_provider: 'openstreetmap',
        external_id: `osm:${item.osm_type || 'node'}:${item.osm_id || name}`,
        google_maps_url: mapsUrl,
        phone_raw: [extra.phone, extra['contact:phone'], extra['contact:mobile']].filter(Boolean).join(' / ') || null,
        email: extra.email || extra['contact:email'] || null,
        facebook_url: extra['contact:facebook'] || extra.facebook || null,
        instagram_url: extra['contact:instagram'] || extra.instagram || null,
        website_url: extra.website || extra['contact:website'] || extra.url || null,
        rating: null,
        review_count: null,
      };
    })
    .filter(Boolean);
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

    try {
      const elements = await queryOverpassMirrors(ql, fetchImpl);
      apiCallsUsed = 1;
      allNormalized = elements.map((el) => normalizeOsmElement(el, niche, location)).filter(Boolean);
    } catch (overpassErr) {
      // Fall back to Nominatim free-text POI search when Overpass mirrors are overloaded
      try {
        allNormalized = await searchNominatimPois(preset, niche, location, fetchImpl);
        apiCallsUsed = 1;
      } catch {
        throw overpassErr;
      }
    }

    if (allNormalized.length > 0) {
      campaignsRepo?.setOverpassCache?.(cacheKey, allNormalized, nowIso);
    }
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
