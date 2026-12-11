import { discoverOpenStreetMap } from './openstreetmap.js';
import { discoverSerper } from './serper.js';
import { discoverSerperWeb } from './serper-web.js';
import { discoverGooglePlaces } from './google-places.js';

export function resolveProvider(requested = 'auto', settings = {}) {
  const req = String(requested || 'auto').toLowerCase();
  if (req === 'serper') return 'serper';
  if (req === 'serper_web') return 'serper_web';
  if (req === 'google_places') return 'google_places';
  if (req === 'openstreetmap') return 'openstreetmap';

  if (settings.serper_api_key) return 'serper';
  if (settings.google_places_api_key) return 'google_places';
  return 'openstreetmap';
}

export function getProviderAdapter(providerName) {
  if (providerName === 'serper') return discoverSerper;
  if (providerName === 'serper_web') return discoverSerperWeb;
  if (providerName === 'google_places') return discoverGooglePlaces;
  return discoverOpenStreetMap;
}
