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

async function readBodyCapped(response, maxBytes = MAX_BODY_BYTES) {
  if (!response.body || typeof response.body.getReader !== 'function') {
    const txt = await response.text();
    return txt.slice(0, maxBytes);
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder('utf-8', { fatal: false });
  let total = 0;
  let result = '';
  try {
    while (total < maxBytes) {
      const { done, value } = await reader.read();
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
    result += decoder.decode();
  } finally {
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
      if (loc && hop < MAX_REDIRECTS) {
        currentUrl = new URL(loc, currentUrl).toString();
        continue;
      }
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
  if (
    isNonWebsiteFileUrl(finalUrl) ||
    contentType.includes('application/pdf') ||
    contentType.startsWith('image/')
  ) {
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

  const body = await readBodyCapped(response, MAX_BODY_BYTES);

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

  // Polite secondary /contact page fetch if homepage had no email
  let contactEmail = inspection.emails[0] || null;
  let facebookUrl = inspection.facebookUrl;
  let instagramUrl = inspection.instagramUrl;
  let tiktokUrl = inspection.tiktokUrl;
  let phoneRaw = inspection.phones[0]?.raw || null;

  if (!contactEmail && inspection.contactPageUrl && inspection.contactPageUrl !== finalUrl) {
    try {
      const contactRes = await fetchWithRedirects(inspection.contactPageUrl, fetchImpl, Math.min(4000, timeoutMs));
      if (contactRes.response.status >= 200 && contactRes.response.status < 300) {
        const contactHtml = await readBodyCapped(contactRes.response, 524_288);
        const contactInsp = inspectHtml(contactHtml, contactRes.finalUrl, nichePreset, currentYear);
        if (!contactEmail && contactInsp.emails[0]) contactEmail = contactInsp.emails[0];
        if (!facebookUrl && contactInsp.facebookUrl) facebookUrl = contactInsp.facebookUrl;
        if (!instagramUrl && contactInsp.instagramUrl) instagramUrl = contactInsp.instagramUrl;
        if (!tiktokUrl && contactInsp.tiktokUrl) tiktokUrl = contactInsp.tiktokUrl;
        if (!phoneRaw && contactInsp.phones[0]) phoneRaw = contactInsp.phones[0].raw;
      }
    } catch {
      // Secondary contact fetch is best-effort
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
    inspection,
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
