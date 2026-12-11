import dns from 'node:dns';
import { getNichePreset } from '../config/niches.js';
import { sanitizeCityName, stripBoundarySegments } from '../audit/geo-accuracy.js';
import { buildMapsSearchUrl } from '../utils/maps-link.js';

try {
  dns.setDefaultResultOrder('ipv4first');
} catch {
  // ignore in restricted runtimes
}

const OSM_USER_AGENT = 'PH-Client-Finder/1.2 (local-smb-lead-tool)';
const OVERPASS_MIRRORS = [
  'https://overpass-api.de/api/interpreter',
  'https://overpass.private.coffee/api/interpreter',
];
const NOMINATIM_URL = 'https://nominatim.openstreetmap.org/search';
const PHOTON_URL = 'https://photon.komoot.io/api/';
const OSM_NODES_API_URL = 'https://api.openstreetmap.org/api/0.6/nodes.json';

const GENERIC_PLACEHOLDER_NAMES = new Set([
  'salon',
  'hair salon',
  'beauty salon',
  'barbershop',
  'barber shop',
  'barber',
  'dental',
  'dental clinic',
  'dentist',
  'vet',
  'vet clinic',
  'veterinary',
  'cafe',
  'café',
  'coffee',
  'coffee shop',
  'restaurant',
  'pet shop',
  'spa',
  'shop',
  'store',
]);

function isGenericName(name) {
  const clean = String(name || '').trim().toLowerCase();
  return !clean || clean.length < 3 || GENERIC_PLACEHOLDER_NAMES.has(clean);
}

function buildBbox(lat, lng, deltaDeg = 0.036) {
  // ~4km half-width around target PH city center
  return {
    south: Number((lat - deltaDeg).toFixed(5)),
    west: Number((lng - deltaDeg).toFixed(5)),
    north: Number((lat + deltaDeg).toFixed(5)),
    east: Number((lng + deltaDeg).toFixed(5)),
  };
}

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

function buildOverpassQuery(osmQueries, bbox) {
  const box = `${bbox.south},${bbox.west},${bbox.north},${bbox.east}`;
  const filters = [];
  for (const [k, v] of osmQueries) {
    filters.push(`node["${k}"="${v}"]["name"](${box});`);
    filters.push(`way["${k}"="${v}"]["name"](${box});`);
  }
  return `[out:json][timeout:10];(${filters.join('')});out center tags;`;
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
  if (isGenericName(name)) return null;

  const lat = el.lat ?? el.center?.lat;
  const lon = el.lon ?? el.center?.lon;
  const city = sanitizeCityName(tags['addr:city'], location);
  const address = stripBoundarySegments(formatOsmAddress({ ...tags, 'addr:city': city }, city));
  const mapsUrl = buildMapsSearchUrl({ name, address, city, lat, lng: lon });

  return {
    name,
    niche,
    city,
    address,
    source_provider: 'openstreetmap',
    external_id: `osm:${el.type || 'node'}:${el.id}`,
    google_maps_url: mapsUrl,
    geo_lat: lat != null && Number.isFinite(Number(lat)) ? Number(lat) : null,
    geo_lng: lon != null && Number.isFinite(Number(lon)) ? Number(lon) : null,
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
    const timer = setTimeout(() => controller.abort(), 10_000);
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
      if (!data || !Array.isArray(data.elements)) {
        failures.push(`${new URL(mirrorUrl).hostname} non-JSON response`);
        continue;
      }
      return data.elements;
    } catch (err) {
      failures.push(`${new URL(mirrorUrl).hostname} (${err.name === 'AbortError' ? 'timeout' : err.message})`);
    } finally {
      clearTimeout(timer);
    }
  }
  throw new Error(`All Overpass mirrors unavailable: ${failures.join('; ')}`);
}

async function fetchOsmNodesById(nodeIds, fetchImpl) {
  const byId = new Map();
  if (!nodeIds.length) return byId;

  const unique = [...new Set(nodeIds)].slice(0, 35);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8_000);
  try {
    const res = await fetchImpl(`${OSM_NODES_API_URL}?nodes=${unique.join(',')}`, {
      headers: { 'User-Agent': OSM_USER_AGENT, Accept: 'application/json' },
      signal: controller.signal,
    });
    if (!res.ok) return byId;
    const data = await res.json();
    for (const el of data.elements || []) {
      if (el?.id != null) byId.set(String(el.id), el);
    }
  } catch {
    // Enrichment is best-effort; Photon base data still works
  } finally {
    clearTimeout(timer);
  }
  return byId;
}

async function searchPhotonPois(preset, niche, location, bbox, fetchImpl) {
  const baseTerm = preset.id === 'local_service' && niche && niche !== 'local_service' ? niche : preset.aliases?.[0] || preset.searchTerm;
  const bboxParam = `${bbox.west},${bbox.south},${bbox.east},${bbox.north}`;
  const url = `${PHOTON_URL}?q=${encodeURIComponent(baseTerm)}&bbox=${bboxParam}&limit=30`;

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
    throw new Error(`Photon OSM search failed (HTTP ${res.status})`);
  }
  const data = await res.json();
  const features = Array.isArray(data.features) ? data.features : [];

  const filtered = features.filter((f) => !isGenericName(f?.properties?.name));
  const nodeIds = filtered
    .filter((f) => f.properties?.osm_type === 'N' && f.properties?.osm_id)
    .map((f) => String(f.properties.osm_id));

  const enrichedMap = await fetchOsmNodesById(nodeIds, fetchImpl);
  const seen = new Set();
  const out = [];

  for (const f of filtered) {
    const props = f.properties || {};
    const name = String(props.name || '').trim();
    const osmId = props.osm_id ? String(props.osm_id) : name.toLowerCase();
    if (seen.has(osmId)) continue;
    seen.add(osmId);

    const enriched = enrichedMap.get(osmId);
    const tags = enriched?.tags || {};
    const coords = Array.isArray(f.geometry?.coordinates) ? f.geometry.coordinates : [];
    const lon = enriched?.lon ?? coords[0];
    const lat = enriched?.lat ?? coords[1];

    const city = sanitizeCityName(tags['addr:city'] || props.city || props.district, location);
    const address = stripBoundarySegments(
      formatOsmAddress({ ...tags, 'addr:city': city }, city) ||
        [props.housenumber, props.street, props.district, city].filter(Boolean).join(', ')
    );
    const mapsUrl = buildMapsSearchUrl({ name, address, city, lat, lng: lon });

    out.push({
      name,
      niche,
      city,
      address,
      source_provider: 'openstreetmap',
      external_id: `osm:${props.osm_type || 'node'}:${osmId}`,
      google_maps_url: mapsUrl,
      geo_lat: lat != null && Number.isFinite(Number(lat)) ? Number(lat) : null,
      geo_lng: lon != null && Number.isFinite(Number(lon)) ? Number(lon) : null,
      phone_raw: [tags.phone, tags['contact:phone'], tags['contact:mobile']].filter(Boolean).join(' / ') || null,
      email: tags.email || tags['contact:email'] || null,
      facebook_url: tags['contact:facebook'] || tags.facebook || null,
      instagram_url: tags['contact:instagram'] || tags.instagram || null,
      website_url: tags.website || tags['contact:website'] || tags.url || null,
      rating: null,
      review_count: null,
    });
  }

  return out;
}

async function searchNominatimPois(preset, niche, location, fetchImpl) {
  const searchTerm = preset.id === 'local_service' && niche && niche !== 'local_service' ? niche : preset.searchTerm;
  const q = `${searchTerm} ${location}, Philippines`;
  const url = `${NOMINATIM_URL}?format=jsonv2&addressdetails=1&extratags=1&limit=40&countrycodes=ph&q=${encodeURIComponent(q)}`;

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
    throw new Error(`Nominatim POI fallback failed (HTTP ${res.status})`);
  }
  const items = await res.json();
  if (!Array.isArray(items)) return [];

  return items
    .map((item) => {
      const name = String(item.name || '').trim();
      if (isGenericName(name)) return null;
      const extra = item.extratags || {};
      const addr = item.address || {};
      const lat = item.lat;
      const lon = item.lon;
      const city = sanitizeCityName(addr.city || addr.town || addr.municipality, location);
      const address = stripBoundarySegments(item.display_name || '');
      const mapsUrl = buildMapsSearchUrl({ name, address, city, lat, lng: lon });

      return {
        name,
        niche,
        city,
        address,
        source_provider: 'openstreetmap',
        external_id: `osm:${item.osm_type || 'node'}:${item.osm_id || name}`,
        google_maps_url: mapsUrl,
        geo_lat: lat != null && Number.isFinite(Number(lat)) ? Number(lat) : null,
        geo_lng: lon != null && Number.isFinite(Number(lon)) ? Number(lon) : null,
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
    const bbox = buildBbox(coords.lat, coords.lng);
    const ql = buildOverpassQuery(preset.osmQueries, bbox);

    let overpassErr = null;
    try {
      const elements = await queryOverpassMirrors(ql, fetchImpl);
      apiCallsUsed = 1;
      allNormalized = elements.map((el) => normalizeOsmElement(el, niche, location)).filter(Boolean);
    } catch (err) {
      overpassErr = err;
      allNormalized = [];
    }

    // Tier-2 fallback: Photon OSM search + official OSM v0.6 bulk tag lookup
    if (allNormalized.length === 0) {
      try {
        const photonLeads = await searchPhotonPois(preset, niche, location, bbox, fetchImpl);
        if (photonLeads.length > 0) {
          allNormalized = photonLeads;
          apiCallsUsed = Math.max(1, apiCallsUsed);
        }
      } catch {
        // Proceed to Tier-3 Nominatim fallback
      }
    }

    // Tier-3 fallback: Nominatim POI search
    if (allNormalized.length === 0) {
      try {
        const nominatimLeads = await searchNominatimPois(preset, niche, location, fetchImpl);
        if (nominatimLeads.length > 0) {
          allNormalized = nominatimLeads;
          apiCallsUsed = Math.max(1, apiCallsUsed);
        } else if (overpassErr) {
          throw overpassErr;
        }
      } catch {
        if (overpassErr) throw overpassErr;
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
