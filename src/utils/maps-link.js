// Google Maps links: a coordinate query drops the user on a pin, not a listing.
// Everything Google knows about the store — hours, phone, reviews — lives on the
// place card, so search by name + address and let Maps resolve the entity.

const COORD_QUERY_RE = /[?&]query=(-?\d{1,3}\.\d+),(-?\d{1,3}\.\d+)(?:$|&)/;
const PLACE_ID_RE = /(?:[?&]cid=\d+|\/maps\/place\/|!3d-?\d)/;

export function isCoordinateOnlyMapsUrl(url) {
  const s = String(url || '').trim();
  if (!s) return false;
  if (PLACE_ID_RE.test(s)) return false;
  return COORD_QUERY_RE.test(s);
}

export function buildMapsSearchUrl({ name = '', address = '', city = '', lat = null, lng = null } = {}) {
  const cleanName = String(name || '').trim();
  const cleanAddress = String(address || '').trim();
  const cleanCity = String(city || '').trim();

  if (!cleanName) {
    const la = Number(lat);
    const lo = Number(lng);
    if (Number.isFinite(la) && Number.isFinite(lo)) {
      return `https://www.google.com/maps/search/?api=1&query=${la},${lo}`;
    }
    return null;
  }

  const locality = cleanAddress || cleanCity;
  const parts = [cleanName];
  if (locality) parts.push(locality);
  if (!/philippines/i.test(locality)) parts.push('Philippines');

  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(parts.join(', '))}`;
}
