import { getNichePreset } from '../config/niches.js';
import { geocodeLocation } from './openstreetmap.js';

const SERPER_MAPS_URL = 'https://google.serper.dev/maps';
const MAX_SERPER_PAGES_PER_LOCATION = 5;

export async function discoverSerper({
  niche,
  location,
  pageOffset = 0,
  apiKey,
  campaignsRepo,
  fetchImpl = globalThis.fetch,
}) {
  if (!apiKey) {
    throw new Error('Serper API key is not configured');
  }

  const preset = getNichePreset(niche);
  const searchTerm = preset.id === 'local_service' && niche && niche !== 'local_service' ? niche : preset.searchTerm;
  const page = Math.max(1, Number(pageOffset || 0) + 1);

  let ll;
  try {
    const coords = await geocodeLocation(location, campaignsRepo, fetchImpl);
    ll = `@${coords.lat.toFixed(5)},${coords.lng.toFixed(5)},13z`;
  } catch {
    ll = undefined;
  }

  const payload = {
    q: `${searchTerm} in ${location}, Philippines`,
    gl: 'ph',
    hl: 'en',
    page,
  };
  if (ll) payload.ll = ll;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15_000);
  let res;
  try {
    res = await fetchImpl(SERPER_MAPS_URL, {
      method: 'POST',
      headers: {
        'X-API-KEY': apiKey,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(payload),
      signal: controller.signal,
    });
  } finally {
    clearTimeout(timer);
  }

  if (!res.ok) {
    throw new Error(`Serper API failed (HTTP ${res.status})`);
  }

  const data = await res.json();
  const places = Array.isArray(data.places) ? data.places : [];

  const leads = places
    .filter((p) => p && p.title)
    .map((p) => ({
      name: String(p.title).trim(),
      niche,
      city: String(location || '').trim(),
      address: String(p.address || '').trim(),
      source_provider: 'serper',
      external_id: String(p.cid || p.placeId || `${p.title}:${p.address || location}`),
      google_maps_url: p.cid ? `https://maps.google.com/?cid=${p.cid}` : null,
      geo_lat: p.latitude != null && Number.isFinite(Number(p.latitude)) ? Number(p.latitude) : null,
      geo_lng: p.longitude != null && Number.isFinite(Number(p.longitude)) ? Number(p.longitude) : null,
      phone_raw: p.phoneNumber || null,
      website_url: p.website || null,
      rating: p.rating != null ? Number(p.rating) : null,
      review_count: p.ratingCount != null ? Number(p.ratingCount) : null,
      business_status: p.businessStatus || null,
    }));

  const hasMoreInLocation = places.length >= 10 && page < MAX_SERPER_PAGES_PER_LOCATION && Boolean(ll);
  return {
    leads,
    apiCallsUsed: 1,
    hasMoreInLocation,
    nextPageOffset: hasMoreInLocation ? page : 0,
  };
}
