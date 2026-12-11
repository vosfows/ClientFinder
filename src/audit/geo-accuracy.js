// Geographic sanity for Maps records. OSM and Nominatim both return boundary
// relation names as `addr:city` (e.g. "Delineation of Pateros' Boundary Claim"),
// and a pin without a street address is not a usable visit target. The level
// answers one question: can this lead be walked to?

const BOUNDARY_NOISE_RE =
  /\b(boundar(?:y|ies)|delineation|disputed?|dispute|territorial|overlap|adjoining|shared\s+boundary|boundary\s+claim)\b/i;

const CLOSED_STATUS_RE = /(closed|permanently_closed|temporarily_closed)/i;

// PH envelope, generous: Batanes to Tawi-Tawi, Spratly claims excluded on purpose.
const PH_BOUNDS = { minLat: 4.4, maxLat: 21.2, minLng: 116.0, maxLng: 127.0 };

export const GEO_ACCURACY_LEVELS = ['ok', 'rough', 'bad'];

export function isBoundaryNoise(value) {
  const clean = String(value || '').trim();
  if (!clean) return false;
  return BOUNDARY_NOISE_RE.test(clean);
}

// OSM boundary relations carry the real place inside the description:
// "Delineation of Pateros' Boundary Claim" -> "Pateros"
export function extractPlaceFromBoundary(value) {
  const clean = String(value || '').trim();
  if (!clean) return '';
  const match = clean.match(
    /\b(?:delineation|boundary|disputed?|territorial|overlap)\s+of\s+([^,]+?)(?:['\u2019]s?)?\s+(?:boundary|claim|line|territor)/i
  );
  if (!match) return '';
  const place = match[1].trim();
  return isBoundaryNoise(place) ? '' : place;
}

export function sanitizeCityName(value, fallback = '') {
  const raw = String(value || '').trim();
  const fb = String(fallback || '').trim();
  if (!raw) return isBoundaryNoise(fb) ? '' : fb;
  if (isBoundaryNoise(raw) || raw.length > 64) {
    const recovered = extractPlaceFromBoundary(raw);
    if (recovered) return recovered;
    return isBoundaryNoise(fb) ? '' : fb;
  }
  return raw;
}

// Drops comma-separated fragments that are boundary descriptions, e.g.
// "J. P. Rizal Extension, Delineation of Pateros' Boundary Claim, Pateros"
export function stripBoundarySegments(value) {
  return String(value || '')
    .split(',')
    .map((part) => part.trim())
    .filter((part) => part && !isBoundaryNoise(part))
    .join(', ');
}

export function isValidPhCoordinate(lat, lng) {
  const la = Number(lat);
  const lo = Number(lng);
  if (!Number.isFinite(la) || !Number.isFinite(lo)) return false;
  if (la === 0 && lo === 0) return false;
  return la >= PH_BOUNDS.minLat && la <= PH_BOUNDS.maxLat && lo >= PH_BOUNDS.minLng && lo <= PH_BOUNDS.maxLng;
}

export function parseLatLngFromMapsUrl(url) {
  const s = String(url || '').trim();
  if (!s) return null;

  // https://www.google.com/maps/search/?api=1&query=14.5547,121.0244
  const query = s.match(/[?&]query=(-?\d{1,3}\.\d+),(-?\d{1,3}\.\d+)/);
  if (query) return { lat: Number(query[1]), lng: Number(query[2]) };

  // https://www.google.com/maps/@14.5547,121.0244,17z
  const at = s.match(/\/@(-?\d{1,3}\.\d+),(-?\d{1,3}\.\d+)/);
  if (at) return { lat: Number(at[1]), lng: Number(at[2]) };

  // https://www.google.com/maps/place/...!3d14.5547!4d121.0244
  const data = s.match(/[!&]3d(-?\d{1,3}\.\d+)!4d(-?\d{1,3}\.\d+)/);
  if (data) return { lat: Number(data[1]), lng: Number(data[2]) };

  return null;
}

// level 'bad'  -> do not trust the record; pin is missing, outside PH, or the place is closed
// level 'rough' -> pin resolves, but the address or city label is not usable for a visit
// level 'ok'    -> coordinates and a street-level address are both present
export function classifyGeoAccuracy({
  lat = null,
  lng = null,
  city = '',
  address = '',
  businessStatus = null,
  mapsUrl = null,
} = {}) {
  const status = String(businessStatus || '').trim();
  if (CLOSED_STATUS_RE.test(status)) {
    return { level: 'bad', reasons: [`Maps reports business status ${status}`] };
  }

  const hasStoredCoords = isValidPhCoordinate(lat, lng);
  const effective = hasStoredCoords
    ? { lat: Number(lat), lng: Number(lng) }
    : parseLatLngFromMapsUrl(mapsUrl);
  if (!effective || !isValidPhCoordinate(effective.lat, effective.lng)) {
    return { level: 'bad', reasons: ['No usable Philippine coordinates on the Maps record'] };
  }

  const reasons = [];
  if (isBoundaryNoise(city)) {
    reasons.push('City label is an OSM boundary description, not a place');
  }

  const addr = String(address || '').trim();
  const cityClean = String(city || '').trim();
  if (!addr) {
    reasons.push('No street address on the Maps record');
  } else if (cityClean && addr.toLowerCase() === cityClean.toLowerCase()) {
    reasons.push('Address repeats the city name, no street or barangay');
  }

  if (reasons.length) return { level: 'rough', reasons };
  return { level: 'ok', reasons: [] };
}
