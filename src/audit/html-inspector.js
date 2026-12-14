import { normalizePhPhone } from '../utils/ph-phone.js';
import { classifySocialUrl } from '../utils/url-normalize.js';

const IGNORED_EMAIL_DOMAINS = new Set([
  'example.com',
  'example.org',
  'domain.com',
  'sentry.io',
  'wixpress.com',
  'wordpress.org',
  'w3.org',
  'schema.org',
]);

const EMAIL_FILE_EXT_RE = /\.(png|jpe?g|gif|svg|webp|css|js|ico|woff2?)$/i;

function resolveHref(href, baseUrl) {
  if (!href) return null;
  try {
    return new URL(href.trim(), baseUrl).toString();
  } catch {
    return null;
  }
}

function isValidPublicEmail(email) {
  const clean = String(email || '').trim().toLowerCase();
  if (!clean || clean.length > 100 || !clean.includes('@')) return false;
  if (EMAIL_FILE_EXT_RE.test(clean)) return false;
  const domain = clean.split('@')[1];
  if (!domain || !domain.includes('.') || IGNORED_EMAIL_DOMAINS.has(domain)) return false;
  return true;
}

export function inspectHtml(rawHtml, baseUrl, nichePreset, currentYear = new Date().getUTCFullYear()) {
  const html = String(rawHtml || '');

  const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const title = titleMatch ? titleMatch[1].replace(/\s+/g, ' ').trim() : '';

  const hasViewport =
    /<meta\b[^>]*\bname\s*=\s*["']?viewport["']?[^>]*>/i.test(html) ||
    /<meta\b[^>]*\bcontent\s*=\s*["'][^"']*width\s*=\s*device-width[^"']*["'][^>]*>/i.test(html);

  // Strip comments, scripts, styles, noscript, svg before scanning visible text
  const stripped = html
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, ' ')
    .replace(/<noscript\b[^>]*>[\s\S]*?<\/noscript>/gi, ' ');

  const visibleText = stripped.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
  const visibleLower = visibleText.toLowerCase();

  // Stale copyright detection
  const copyrightYears = [];
  const copyrightRe = /(?:©|&copy;|copyright)\s*(?:(?:19|20)\d{2}\s*[-–—]\s*)?((?:19|20)\d{2})/gi;
  let cm;
  while ((cm = copyrightRe.exec(visibleText)) !== null) {
    const yr = Number(cm[1]);
    if (yr >= 1995 && yr <= currentYear + 1) copyrightYears.push(yr);
  }
  const copyrightYear = copyrightYears.length ? Math.max(...copyrightYears) : null;
  const isStaleCopyright = copyrightYear !== null && copyrightYear <= currentYear - 3;

  // Extract links from <a href="...">
  const emails = new Set();
  let facebookUrl = null;
  let instagramUrl = null;
  let tiktokUrl = null;
  let contactPageUrl = null;
  let aboutPageUrl = null;
  let hasBookingLink = false;

  let baseOrigin = null;
  try {
    baseOrigin = new URL(baseUrl).origin;
  } catch {
    baseOrigin = null;
  }

  const bookingLinks = nichePreset?.bookingLinks || [];
  const hrefRe = /<a\b[^>]*\bhref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/gi;
  let hm;
  while ((hm = hrefRe.exec(stripped)) !== null) {
    const rawHref = (hm[1] ?? hm[2] ?? hm[3] ?? '').trim();
    if (!rawHref) continue;

    if (/^mailto:/i.test(rawHref)) {
      const addr = rawHref.replace(/^mailto:/i, '').split('?')[0].trim().toLowerCase();
      if (isValidPublicEmail(addr)) emails.add(addr);
      continue;
    }

    const full = resolveHref(rawHref, baseUrl);
    if (!full) continue;
    const fullLower = full.toLowerCase();

    const social = classifySocialUrl(full);
    if (social.platform === 'facebook' && !facebookUrl && !fullLower.includes('/sharer')) {
      facebookUrl = full;
    } else if (social.platform === 'instagram' && !instagramUrl) {
      instagramUrl = full;
    } else if (social.platform === 'tiktok' && !tiktokUrl) {
      tiktokUrl = full;
    }

    if (bookingLinks.some((b) => fullLower.includes(b))) {
      hasBookingLink = true;
    }

    if ((!contactPageUrl || !aboutPageUrl) && baseOrigin) {
      try {
        const u = new URL(full);
        if (u.origin === baseOrigin) {
          if (!contactPageUrl && /\/(contact|contact-us|reach-us|inquire)\b/i.test(u.pathname)) {
            contactPageUrl = full;
          } else if (!aboutPageUrl && /\/about(-us)?\b/i.test(u.pathname)) {
            aboutPageUrl = full;
          }
        }
      } catch {
        // ignore invalid href
      }
    }
  }

  // Visible text emails
  const textEmailRe = /\b[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,10}\b/gi;
  let em;
  while ((em = textEmailRe.exec(visibleText)) !== null) {
    const candidate = em[0].toLowerCase();
    if (isValidPublicEmail(candidate)) emails.add(candidate);
  }

  // Visible PH phone numbers
  const phones = [];
  const phoneCandidateRe = /(?:\+?63|0)\s*\(?\s*(?:9\d{2}|2|\d{2})\s*\)?[\s.-]*\d{3,4}[\s.-]*\d{4}/g;
  const phoneMatches = visibleText.match(phoneCandidateRe) || [];
  const seenPhones = new Set();
  for (const m of phoneMatches) {
    const parsed = normalizePhPhone(m);
    if (parsed && !seenPhones.has(parsed.normalized)) {
      seenPhones.add(parsed.normalized);
      phones.push(parsed);
    }
  }

  const ctaKeywords = nichePreset?.ctaKeywords || [];
  const hasKeywordCta = ctaKeywords.some((kw) => visibleLower.includes(kw.toLowerCase()));
  const hasNicheCta = hasBookingLink || hasKeywordCta;
  const hasPricing =
    /\b(pricing|price list|prices|rates|packages?|starting at|per session|menu)\b|₱\s*\d|\bphp\s*\d/i.test(
      visibleText
    );

  return {
    title,
    hasViewport,
    isStaleCopyright,
    copyrightYear,
    hasNicheCta,
    hasPricing,
    emails: Array.from(emails),
    phones,
    facebookUrl,
    instagramUrl,
    tiktokUrl,
    contactPageUrl,
    aboutPageUrl,
  };
}
