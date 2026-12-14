import { getNichePreset } from '../config/niches.js';
import {
  normalizeWebsiteUrl,
  classifySocialUrl,
  isFreeSubdomain,
  isNonWebsiteFileUrl,
} from '../utils/url-normalize.js';
import { inspectHtml } from './html-inspector.js';

const MAX_REDIRECTS = 5;
const MAX_BODY_BYTES = 1_048_576; // 1MB cap
const DEFAULT_USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

const TLS_ERROR_CODES = new Set([
  'CERT_HAS_EXPIRED',
  'ERR_TLS_CERT_ALTNAME_INVALID',
  'UNABLE_TO_VERIFY_LEAF_SIGNATURE',
  'DEPTH_ZERO_SELF_SIGNED_CERT',
  'SELF_SIGNED_CERT_IN_CHAIN',
  'ERR_TLS_HANDSHAKE_TIMEOUT',
  'CERT_NOT_YET_VALID',
]);

const WAF_BODY_PATTERNS = [
  /just a moment/i,
  /attention required/i,
  /cf-browser-verification/i,
  /checking your browser/i,
  /access denied/i,
  /sucuri website firewall/i,
  /akamai/i,
  /enable javascript and cookies/i,
  /bot protection/i,
  /ddos-guard/i,
];

function isTlsError(err) {
  const code = err?.cause?.code || err?.code || '';
  if (TLS_ERROR_CODES.has(code)) return true;
  const msg = `${err?.message || ''} ${err?.cause?.message || ''}`;
  return /certificate|tls|ssl|self[- ]signed/i.test(msg);
}

function isWafBlocked(status, headers, bodySample) {
  if (status === 401 || status === 403 || status === 429) return true;
  if (headers?.get?.('cf-mitigated')) return true;
  if (status === 503 && WAF_BODY_PATTERNS.some((re) => re.test(bodySample))) return true;
  return false;
}

const NON_HTML_CONTENT_TYPES = [
  'application/pdf',
  'application/octet-stream',
  'application/zip',
  'application/msword',
  'application/vnd.',
  'application/rtf',
  'image/',
  'video/',
  'audio/',
];

function isNonHtmlContentType(contentType) {
  const ct = String(contentType || '').toLowerCase();
  if (!ct) return false;
  return NON_HTML_CONTENT_TYPES.some((prefix) => ct.includes(prefix));
}

async function readBodyCapped(response, maxBytes = MAX_BODY_BYTES, timeoutMs = 8000) {
  if (!response.body || typeof response.body.getReader !== 'function') {
    const txt = await response.text();
    return txt.slice(0, maxBytes);
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder('utf-8', { fatal: false });
  let total = 0;
  let result = '';
  let timedOut = false;

  const timer = setTimeout(() => {
    timedOut = true;
    reader.cancel().catch(() => {});
  }, timeoutMs);

  try {
    while (total < maxBytes) {
      const { done, value } = await reader.read();
      if (timedOut) throw new Error('Body read timed out');
      if (done) break;
      const remaining = maxBytes - total;
      const slice = value.byteLength > remaining ? value.subarray(0, remaining) : value;
      result += decoder.decode(slice, { stream: true });
      total += slice.byteLength;
      if (total >= maxBytes) {
        await reader.cancel().catch(() => {});
        break;
      }
    }
    if (timedOut) throw new Error('Body read timed out');
    result += decoder.decode();
  } finally {
    clearTimeout(timer);
    try {
      reader.releaseLock();
    } catch {
      // ignore
    }
  }
  return result;
}

async function fetchWithRedirects(startUrl, fetchImpl, timeoutMs) {
  let currentUrl = startUrl;
  const startedAt = Date.now();

  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    let response;
    try {
      response = await fetchImpl(currentUrl, {
        method: 'GET',
        redirect: 'manual',
        signal: controller.signal,
        headers: {
          'User-Agent': DEFAULT_USER_AGENT,
          Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
          'Accept-Language': 'en-PH,en;q=0.9',
        },
      });
    } finally {
      clearTimeout(timer);
    }

    if (response.status >= 300 && response.status < 400) {
      const loc = response.headers?.get?.('location');
      await response.body?.cancel?.().catch?.(() => {});
      if (!loc) {
        const finalUrl = response.url && response.url.trim() ? response.url : currentUrl;
        return { response, finalUrl, loadTimeMs: Date.now() - startedAt };
      }
      const nextUrl = new URL(loc, currentUrl).toString();
      if (classifySocialUrl(nextUrl).isSocial || isNonWebsiteFileUrl(nextUrl)) {
        return { response, finalUrl: nextUrl, loadTimeMs: Date.now() - startedAt };
      }
      if (hop >= MAX_REDIRECTS) {
        throw new Error('Too many redirects');
      }
      currentUrl = nextUrl;
      continue;
    }

    const finalUrl = response.url && response.url.trim() ? response.url : currentUrl;
    return { response, finalUrl, loadTimeMs: Date.now() - startedAt };
  }

  throw new Error('Too many redirects');
}

function socialContactsFromUrl(url, platform) {
  return {
    email: null,
    phoneRaw: null,
    facebookUrl: platform === 'facebook' ? url : null,
    instagramUrl: platform === 'instagram' ? url : null,
    tiktokUrl: platform === 'tiktok' ? url : null,
  };
}

export async function auditWebsite({
  websiteUrl,
  niche = 'local_service',
  fetchImpl = globalThis.fetch,
  timeoutMs = 8000,
  currentYear = new Date().getUTCFullYear(),
}) {
  const normalized = normalizeWebsiteUrl(websiteUrl);
  if (!normalized) {
    return {
      websiteStatus: 'missing',
      finalUrl: null,
      httpStatus: null,
      loadTimeMs: null,
      isHttps: false,
      sslErrorFallback: false,
      isFreeSubdomain: false,
      isPdfOrFileOnly: false,
      inspection: null,
      extractedContacts: { email: null, phoneRaw: null, facebookUrl: null, instagramUrl: null, tiktokUrl: null },
      notes: 'No website URL listed',
    };
  }

  const initialSocial = classifySocialUrl(normalized);
  if (initialSocial.isSocial) {
    return {
      websiteStatus: 'social_only',
      finalUrl: normalized,
      httpStatus: null,
      loadTimeMs: null,
      isHttps: normalized.startsWith('https://'),
      sslErrorFallback: false,
      isFreeSubdomain: false,
      isPdfOrFileOnly: false,
      inspection: null,
      extractedContacts: socialContactsFromUrl(normalized, initialSocial.platform),
      notes: `Listed URL is ${initialSocial.platform} only`,
    };
  }

  if (isNonWebsiteFileUrl(normalized)) {
    return {
      websiteStatus: 'live',
      finalUrl: normalized,
      httpStatus: null,
      loadTimeMs: null,
      isHttps: normalized.startsWith('https://'),
      sslErrorFallback: false,
      isFreeSubdomain: false,
      isPdfOrFileOnly: true,
      inspection: null,
      extractedContacts: { email: null, phoneRaw: null, facebookUrl: null, instagramUrl: null, tiktokUrl: null },
      notes: 'Website links directly to a PDF or cloud file instead of a real website',
    };
  }

  let fetchResult = null;
  let sslErrorFallback = false;

  try {
    fetchResult = await fetchWithRedirects(normalized, fetchImpl, timeoutMs);
  } catch (err) {
    if (normalized.startsWith('https://') && isTlsError(err)) {
      const httpFallbackUrl = normalized.replace(/^https:\/\//i, 'http://');
      try {
        fetchResult = await fetchWithRedirects(httpFallbackUrl, fetchImpl, timeoutMs);
        sslErrorFallback = true;
      } catch (httpErr) {
        return {
          websiteStatus: 'unreachable',
          finalUrl: normalized,
          httpStatus: null,
          loadTimeMs: null,
          isHttps: false,
          sslErrorFallback: true,
          isFreeSubdomain: isFreeSubdomain(normalized),
          isPdfOrFileOnly: false,
          inspection: null,
          extractedContacts: { email: null, phoneRaw: null, facebookUrl: null, instagramUrl: null, tiktokUrl: null },
          notes: `SSL error and HTTP fallback failed: ${httpErr.message}`,
        };
      }
    } else {
      return {
        websiteStatus: 'unreachable',
        finalUrl: normalized,
        httpStatus: null,
        loadTimeMs: null,
        isHttps: normalized.startsWith('https://'),
        sslErrorFallback: false,
        isFreeSubdomain: isFreeSubdomain(normalized),
        isPdfOrFileOnly: false,
        inspection: null,
        extractedContacts: { email: null, phoneRaw: null, facebookUrl: null, instagramUrl: null, tiktokUrl: null },
        notes: `Connection failed: ${err.message}`,
      };
    }
  }

  const { response, finalUrl, loadTimeMs } = fetchResult;
  const status = response.status;
  const contentType = (response.headers?.get?.('content-type') || '').toLowerCase();

  // Check if final redirected URL resolved to a social page (Review Focus #2)
  const finalSocial = classifySocialUrl(finalUrl);
  if (finalSocial.isSocial) {
    return {
      websiteStatus: 'social_only',
      finalUrl,
      httpStatus: status,
      loadTimeMs,
      isHttps: finalUrl.startsWith('https://'),
      sslErrorFallback,
      isFreeSubdomain: false,
      isPdfOrFileOnly: false,
      inspection: null,
      extractedContacts: socialContactsFromUrl(finalUrl, finalSocial.platform),
      notes: `Redirected to ${finalSocial.platform} page`,
    };
  }

  // Check PDF or direct non-HTML document response (Review Focus #3)
  if (isNonWebsiteFileUrl(finalUrl) || isNonHtmlContentType(contentType)) {
    try {
      await response.body?.cancel?.();
    } catch {
      // ignore
    }
    return {
      websiteStatus: 'live',
      finalUrl,
      httpStatus: status,
      loadTimeMs,
      isHttps: finalUrl.startsWith('https://') && !sslErrorFallback,
      sslErrorFallback,
      isFreeSubdomain: isFreeSubdomain(finalUrl),
      isPdfOrFileOnly: true,
      inspection: null,
      extractedContacts: { email: null, phoneRaw: null, facebookUrl: null, instagramUrl: null, tiktokUrl: null },
      notes: `Website serves a non-HTML file (${contentType || 'file'})`,
    };
  }

  let body;
  try {
    body = await readBodyCapped(response, MAX_BODY_BYTES, timeoutMs);
  } catch (readErr) {
    return {
      websiteStatus: 'unreachable',
      finalUrl,
      httpStatus: status,
      loadTimeMs: Date.now() - (Date.now() - loadTimeMs),
      isHttps: finalUrl.startsWith('https://') && !sslErrorFallback,
      sslErrorFallback,
      isFreeSubdomain: isFreeSubdomain(finalUrl),
      isPdfOrFileOnly: false,
      inspection: null,
      extractedContacts: { email: null, phoneRaw: null, facebookUrl: null, instagramUrl: null, tiktokUrl: null },
      notes: `Body read failed: ${readErr.message}`,
    };
  }

  if (isWafBlocked(status, response.headers, body.slice(0, 8192))) {
    return {
      websiteStatus: 'audit_blocked',
      finalUrl,
      httpStatus: status,
      loadTimeMs,
      isHttps: finalUrl.startsWith('https://') && !sslErrorFallback,
      sslErrorFallback,
      isFreeSubdomain: isFreeSubdomain(finalUrl),
      isPdfOrFileOnly: false,
      inspection: null,
      extractedContacts: { email: null, phoneRaw: null, facebookUrl: null, instagramUrl: null, tiktokUrl: null },
      notes: `Automated check blocked (HTTP ${status})`,
    };
  }

  if (status >= 400) {
    return {
      websiteStatus: 'unreachable',
      finalUrl,
      httpStatus: status,
      loadTimeMs,
      isHttps: finalUrl.startsWith('https://') && !sslErrorFallback,
      sslErrorFallback,
      isFreeSubdomain: isFreeSubdomain(finalUrl),
      isPdfOrFileOnly: false,
      inspection: null,
      extractedContacts: { email: null, phoneRaw: null, facebookUrl: null, instagramUrl: null, tiktokUrl: null },
      notes: `Website returned HTTP ${status}`,
    };
  }

  const nichePreset = getNichePreset(niche);
  const inspection = inspectHtml(body, finalUrl, nichePreset, currentYear);
  const visibleTextExcerpt = body
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, ' ')
    .replace(/<noscript\b[^>]*>[\s\S]*?<\/noscript>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 2500);

  // Polite secondary /contact page fetch (extracts contacts if missing, and verifies broken 404/410 contact links)
  let contactEmail = inspection.emails[0] || null;
  let facebookUrl = inspection.facebookUrl;
  let instagramUrl = inspection.instagramUrl;
  let tiktokUrl = inspection.tiktokUrl;
  const pickPreferredPhone = (phones) => (phones.find((p) => p.isMobile) || phones[0])?.raw || null;
  let phoneRaw = pickPreferredPhone(inspection.phones);
  let phoneIsMobile = Boolean(inspection.phones.some((p) => p.isMobile));
  let contactLinkBroken = false;
  let contactHttpStatus = null;

  const explicitContactUrl =
    inspection.contactPageUrl && inspection.contactPageUrl !== finalUrl ? inspection.contactPageUrl : null;
  const secondaryScrapeUrl =
    explicitContactUrl ||
    (!contactEmail && inspection.aboutPageUrl && inspection.aboutPageUrl !== finalUrl ? inspection.aboutPageUrl : null);

  if (secondaryScrapeUrl) {
    const contactTimeout = Math.min(4000, timeoutMs);
    if (!contactEmail) {
      try {
        const contactRes = await fetchWithRedirects(secondaryScrapeUrl, fetchImpl, contactTimeout);
        const secStatus = contactRes.response.status;
        if (explicitContactUrl) {
          contactHttpStatus = secStatus;
          if (secStatus === 404 || secStatus === 410) {
            contactLinkBroken = true;
          }
        }
        if (secStatus >= 200 && secStatus < 300) {
          const contactHtml = await readBodyCapped(contactRes.response, 524_288, contactTimeout);
          const contactInsp = inspectHtml(contactHtml, contactRes.finalUrl, nichePreset, currentYear);
          if (!contactEmail && contactInsp.emails[0]) contactEmail = contactInsp.emails[0];
          if (!facebookUrl && contactInsp.facebookUrl) facebookUrl = contactInsp.facebookUrl;
          if (!instagramUrl && contactInsp.instagramUrl) instagramUrl = contactInsp.instagramUrl;
          if (!tiktokUrl && contactInsp.tiktokUrl) tiktokUrl = contactInsp.tiktokUrl;
          const contactMobile = contactInsp.phones.find((p) => p.isMobile);
          if (contactMobile && !phoneIsMobile) {
            phoneRaw = contactMobile.raw;
            phoneIsMobile = true;
          } else if (!phoneRaw) {
            phoneRaw = pickPreferredPhone(contactInsp.phones);
          }
        } else {
          await contactRes.response.body?.cancel?.().catch?.(() => {});
        }
      } catch {
        // Secondary contact/about fetch is best-effort; never flag broken on transient errors
      }
    } else if (explicitContactUrl) {
      // Lightweight HEAD probe following up to 2 redirect hops strictly for verified 404/410
      // (never flags WAF 403, 405, 429, or timeouts)
      const controller = new AbortController();
      const headTimer = setTimeout(() => controller.abort(), contactTimeout);
      try {
        let currentUrl = explicitContactUrl;
        for (let hop = 0; hop <= 2; hop++) {
          const headRes = await fetchImpl(currentUrl, {
            method: 'HEAD',
            redirect: 'manual',
            signal: controller.signal,
            headers: { 'User-Agent': DEFAULT_USER_AGENT },
          });
          await headRes.body?.cancel?.().catch?.(() => {});
          contactHttpStatus = headRes.status;

          if (headRes.status >= 300 && headRes.status < 400 && headRes.headers?.get('location')) {
            if (hop === 2) break;
            let nextUrl;
            try {
              nextUrl = new URL(headRes.headers.get('location'), currentUrl).toString();
            } catch {
              break;
            }
            if (!/^https?:\/\//i.test(nextUrl) || classifySocialUrl(nextUrl).isSocial || isNonWebsiteFileUrl(nextUrl)) {
              break;
            }
            currentUrl = nextUrl;
            continue;
          }

          if (headRes.status === 404 || headRes.status === 410) {
            contactLinkBroken = true;
          }
          break;
        }
      } catch {
        // Ignore network/timeout errors on optional HEAD check
      } finally {
        clearTimeout(headTimer);
      }
    }
  }

  return {
    websiteStatus: 'live',
    finalUrl,
    httpStatus: status,
    loadTimeMs,
    isHttps: finalUrl.startsWith('https://') && !sslErrorFallback,
    sslErrorFallback,
    isFreeSubdomain: isFreeSubdomain(finalUrl),
    isPdfOrFileOnly: false,
    contactLinkBroken,
    contactHttpStatus,
    inspection,
    visibleTextExcerpt,
    extractedContacts: {
      email: contactEmail,
      phoneRaw,
      facebookUrl,
      instagramUrl,
      tiktokUrl,
    },
    notes: 'Live website audited',
  };
}
