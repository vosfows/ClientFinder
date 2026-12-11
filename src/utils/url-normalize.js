const TWO_PART_TLDS = new Set([
  'com.ph',
  'org.ph',
  'net.ph',
  'gov.ph',
  'edu.ph',
  'co.uk',
  'com.au',
  'com.sg',
  'co.jp',
  'com.my',
]);

const SOCIAL_DOMAINS = [
  { match: (h) => h === 'facebook.com' || h.endsWith('.facebook.com') || h === 'fb.me' || h === 'fb.com', platform: 'facebook' },
  { match: (h) => h === 'instagram.com' || h.endsWith('.instagram.com') || h === 'instagr.am', platform: 'instagram' },
  { match: (h) => h === 'tiktok.com' || h.endsWith('.tiktok.com'), platform: 'tiktok' },
  { match: (h) => h === 'linktr.ee' || h.endsWith('.linktr.ee') || h === 'beacons.ai' || h === 'bio.site', platform: 'linktree' },
  { match: (h) => h === 'twitter.com' || h === 'x.com' || h === 'youtube.com' || h === 'youtu.be', platform: 'other_social' },
];

const FREE_SUBDOMAIN_BASES = [
  'wixsite.com',
  'wordpress.com',
  'blogspot.com',
  'weebly.com',
  'sites.google.com',
  'carrd.co',
  'canva.site',
  'business.site',
  'strikingly.com',
  'jimdofree.com',
  'webnode.page',
];

export function normalizeWebsiteUrl(raw) {
  if (!raw) return null;
  let value = String(raw).trim();
  if (!value) return null;
  if (/^(mailto:|tel:|javascript:)/i.test(value)) return null;
  if (!/^https?:\/\//i.test(value)) {
    value = `https://${value.replace(/^\/+/, '')}`;
  }
  try {
    const parsed = new URL(value);
    if (!parsed.hostname || !parsed.hostname.includes('.')) return null;
    parsed.hash = '';
    return parsed.toString().replace(/\/$/, '');
  } catch {
    return null;
  }
}

export function extractRootDomain(rawUrl) {
  const normalized = normalizeWebsiteUrl(rawUrl);
  if (!normalized) return null;
  try {
    const host = new URL(normalized).hostname.toLowerCase().replace(/^www\./, '');
    const parts = host.split('.').filter(Boolean);
    if (parts.length <= 2) return host;
    const lastTwo = parts.slice(-2).join('.');
    if (TWO_PART_TLDS.has(lastTwo) && parts.length >= 3) {
      return parts.slice(-3).join('.');
    }
    return lastTwo;
  } catch {
    return null;
  }
}

export function classifySocialUrl(rawUrl) {
  const normalized = normalizeWebsiteUrl(rawUrl);
  if (!normalized) return { isSocial: false, platform: null };
  try {
    const host = new URL(normalized).hostname.toLowerCase().replace(/^www\./, '');
    for (const rule of SOCIAL_DOMAINS) {
      if (rule.match(host)) {
        return { isSocial: true, platform: rule.platform };
      }
    }
    return { isSocial: false, platform: null };
  } catch {
    return { isSocial: false, platform: null };
  }
}

export function isFreeSubdomain(rawUrl) {
  const normalized = normalizeWebsiteUrl(rawUrl);
  if (!normalized) return false;
  try {
    const host = new URL(normalized).hostname.toLowerCase();
    return FREE_SUBDOMAIN_BASES.some((base) => host === base || host.endsWith(`.${base}`));
  } catch {
    return false;
  }
}

export function isNonWebsiteFileUrl(rawUrl) {
  const normalized = normalizeWebsiteUrl(rawUrl);
  if (!normalized) return false;
  try {
    const parsed = new URL(normalized);
    const host = parsed.hostname.toLowerCase();
    const pathname = parsed.pathname.toLowerCase();
    if (/\.(pdf|jpg|jpeg|png|webp|doc|docx|xls|xlsx|ppt|pptx)$/i.test(pathname)) return true;
    if (host === 'drive.google.com' || host === 'docs.google.com') return true;
    if (host === 'dropbox.com' || host === 'www.dropbox.com') return true;
    return false;
  } catch {
    return false;
  }
}
