import { getNichePreset } from '../config/niches.js';

const GOOGLE_PLACES_TEXT_SEARCH_URL = 'https://places.googleapis.com/v1/places:searchText';
const FIELD_MASK = [
  'places.id',
  'places.displayName',
  'places.formattedAddress',
  'places.nationalPhoneNumber',
  'places.internationalPhoneNumber',
  'places.websiteUri',
  'places.rating',
  'places.userRatingCount',
  'places.googleMapsUri',
  'places.businessStatus',
  'places.location',
  'nextPageToken',
].join(',');

export async function discoverGooglePlaces({
  niche,
  location,
  maxResults = 20,
  maxPages = 3,
  apiKey,
  fetchImpl = globalThis.fetch,
}) {
  if (!apiKey) {
    throw new Error('Google Places API key is not configured');
  }

  const preset = getNichePreset(niche);
  const searchTerm = preset.id === 'local_service' && niche && niche !== 'local_service' ? niche : preset.searchTerm;
  const pageCap = Math.max(1, Math.min(3, Number(maxPages || 3)));

  const collected = [];
  let apiCallsUsed = 0;
  let pageToken = null;
  let partialError = null;

  for (let p = 0; p < pageCap; p++) {
    const body = {
      textQuery: `${searchTerm} in ${location}, Philippines`,
      languageCode: 'en',
      regionCode: 'PH',
      pageSize: Math.min(20, Math.max(5, Number(maxResults || 20))),
    };
    if (pageToken) body.pageToken = pageToken;

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 15_000);
    let res;
    try {
      res = await fetchImpl(GOOGLE_PLACES_TEXT_SEARCH_URL, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Goog-Api-Key': apiKey,
          'X-Goog-FieldMask': FIELD_MASK,
        },
        body: JSON.stringify(body),
        signal: controller.signal,
      });
    } catch (err) {
      if (apiCallsUsed > 0) {
        partialError = `Google Places page ${p + 1} failed: ${err.message}`;
        break;
      }
      throw err;
    } finally {
      clearTimeout(timer);
    }

    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      const msg = `Google Places API failed (HTTP ${res.status}): ${errText.slice(0, 200)}`;
      if (apiCallsUsed > 0) {
        partialError = msg;
        break;
      }
      throw new Error(msg);
    }

    apiCallsUsed++;
    const data = await res.json();
    const places = Array.isArray(data.places) ? data.places : [];

    for (const place of places) {
      const name = place.displayName?.text?.trim();
      if (!name) continue;
      collected.push({
        name,
        niche,
        city: String(location || '').trim(),
        address: String(place.formattedAddress || '').trim(),
        source_provider: 'google_places',
        external_id: String(place.id || `${name}:${location}`),
        google_maps_url: place.googleMapsUri || null,
        geo_lat:
          place.location?.latitude != null && Number.isFinite(Number(place.location.latitude))
            ? Number(place.location.latitude)
            : null,
        geo_lng:
          place.location?.longitude != null && Number.isFinite(Number(place.location.longitude))
            ? Number(place.location.longitude)
            : null,
        phone_raw: place.nationalPhoneNumber || place.internationalPhoneNumber || null,
        website_url: place.websiteUri || null,
        rating: place.rating != null ? Number(place.rating) : null,
        review_count: place.userRatingCount != null ? Number(place.userRatingCount) : null,
        business_status: place.businessStatus || null,
      });
    }

    pageToken = data.nextPageToken || null;
    if (!pageToken || collected.length >= maxResults) break;
  }

  // Google Places nextPageToken expires quickly; advance to next location on subsequent runs
  return {
    leads: collected,
    apiCallsUsed,
    hasMoreInLocation: false,
    nextPageOffset: 0,
    partialError,
  };
}
