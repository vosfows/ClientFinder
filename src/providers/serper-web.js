import { getNichePreset } from '../config/niches.js';
import { classifySocialUrl } from '../utils/url-normalize.js';

const SERPER_WEB_URL = 'https://google.serper.dev/search';
const MAX_WEB_PAGES_PER_LOCATION = 3;

const THIRD_PARTY_LISTING_HOSTS = new Set([
  'facebook.com',
  'fb.com',
  'm.facebook.com',
  'instagram.com',
  'tiktok.com',
  'linkedin.com',
  'reddit.com',
  'old.reddit.com',
  'x.com',
  'twitter.com',
  'youtube.com',
  'youtu.be',
  'indeed.com',
  'ph.indeed.com',
  'jobstreet.com',
  'jobstreet.com.ph',
  'ph.jobstreet.com',
  'onlinejobs.ph',
  'upwork.com',
  'freelancer.com',
  'kalibrr.com',
  'bossjob.ph',
  'glassdoor.com',
  'mynimo.com',
  'wordpress.org',
  'github.com',
  'clutch.co',
  'goodfirms.co',
  'sortlist.com',
  'bark.com',
  'yelp.com',
]);

function isThirdPartyHost(hostname) {
  const host = String(hostname || '')
    .toLowerCase()
    .replace(/^www\./, '');
  if (!host) return true;
  if (THIRD_PARTY_LISTING_HOSTS.has(host)) return true;
  for (const domain of THIRD_PARTY_LISTING_HOSTS) {
    if (host.endsWith(`.${domain}`)) return true;
  }
  return false;
}

function cleanResultTitle(rawTitle) {
  const title = String(rawTitle || '').replace(/\s+/g, ' ').trim();
  if (!title) return '';
  const stripped = title.replace(/\s*[|–—-]\s*(?:Reddit|Facebook|LinkedIn|JobStreet|Indeed|OnlineJobs\.ph|Upwork|Kalibrr|YouTube)\b.*$/i, '').trim();
  return (stripped || title).slice(0, 120);
}

function buildIntentSearchQuery({ niche, location, intentQuery }) {
  const cleanLoc = String(location || '').trim();
  const custom = String(intentQuery || '').trim();
  const preset = getNichePreset(niche);

  let baseQuery = custom;
  if (baseQuery && /\bOR\b/.test(baseQuery) && !(baseQuery.startsWith('(') && baseQuery.endsWith(')'))) {
    baseQuery = `(${baseQuery})`;
  }
  if (!baseQuery) {
    if (preset.id === 'local_service') {
      baseQuery = '("looking for web developer" OR "need custom CRM" OR "WordPress developer")';
    } else if (preset.id === 'ecommerce') {
      baseQuery = '("looking for ecommerce developer" OR "need online store developer" OR "Shopify developer")';
    } else {
      baseQuery = `"${preset.searchTerm}" ("looking for web developer" OR "need website" OR "website redesign")`;
    }
  }

  const parts = [baseQuery];
  if (cleanLoc && !baseQuery.toLowerCase().includes(cleanLoc.toLowerCase())) {
    parts.push(`"${cleanLoc}"`);
  }
  const combined = parts.join(' ');
  if (!/\bphilippines\b/i.test(combined)) {
    parts.push('Philippines');
  }
  return parts.join(' ');
}

export async function discoverSerperWeb({
  niche,
  location,
  intentQuery = '',
  pageOffset = 0,
  apiKey,
  fetchImpl = globalThis.fetch,
}) {
  if (!apiKey) {
    throw new Error('Serper API key is not configured');
  }

  const page = Math.max(1, Number(pageOffset || 0) + 1);
  const q = buildIntentSearchQuery({ niche, location, intentQuery });

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15_000);
  let res;
  try {
    res = await fetchImpl(SERPER_WEB_URL, {
      method: 'POST',
      headers: {
        'X-API-KEY': apiKey,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        q,
        gl: 'ph',
        hl: 'en',
        num: 10,
        page,
      }),
      signal: controller.signal,
    });
  } finally {
    clearTimeout(timer);
  }

  if (!res.ok) {
    throw new Error(`Serper Web Search API failed (HTTP ${res.status})`);
  }

  const data = await res.json();
  const organic = Array.isArray(data.organic) ? data.organic : [];

  const leads = [];
  for (const item of organic) {
    if (!item || !item.title || !item.link) continue;
    let parsedUrl;
    try {
      parsedUrl = new URL(String(item.link).trim());
    } catch {
      continue;
    }
    if (!/^https?:$/i.test(parsedUrl.protocol)) continue;

    const fullLink = parsedUrl.toString();
    const social = classifySocialUrl(fullLink);
    const thirdParty = social.isSocial || isThirdPartyHost(parsedUrl.hostname);
    const name = cleanResultTitle(item.title);
    if (!name) continue;

    leads.push({
      name,
      niche,
      city: String(location || '').trim(),
      address: '',
      source_provider: 'serper_web',
      external_id: fullLink,
      website_url: thirdParty ? null : parsedUrl.origin,
      facebook_url: social.platform === 'facebook' ? fullLink : null,
      instagram_url: social.platform === 'instagram' ? fullLink : null,
      tiktok_url: social.platform === 'tiktok' ? fullLink : null,
      lead_intent: 'actively_looking',
      source_url: fullLink,
      source_snippet: String(item.snippet || '').trim().slice(0, 600) || null,
      rating: null,
      review_count: null,
      business_status: null,
    });
  }

  const hasMoreInLocation = organic.length >= 8 && page < MAX_WEB_PAGES_PER_LOCATION;
  return {
    leads,
    apiCallsUsed: 1,
    hasMoreInLocation,
    nextPageOffset: hasMoreInLocation ? page : 0,
  };
}
