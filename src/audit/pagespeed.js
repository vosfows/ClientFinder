const PAGESPEED_API_URL = 'https://www.googleapis.com/pagespeedonline/v5/runPagespeed';

function clampScore(rawFraction) {
  if (rawFraction == null || rawFraction === '') return null;
  const num = Number(rawFraction);
  if (!Number.isFinite(num)) return null;
  return Math.max(0, Math.min(100, Math.round(num * 100)));
}

export async function runPageSpeedAudit({
  url,
  apiKey = '',
  fetchImpl = globalThis.fetch,
  timeoutMs = 25_000,
  nowIso = new Date().toISOString(),
}) {
  const targetUrl = String(url || '').trim();
  if (!/^https?:\/\//i.test(targetUrl)) {
    return { ok: false, status: 400, error: 'A valid http(s) website URL is required for Google PageSpeed Insights.' };
  }

  const params = new URLSearchParams();
  params.set('url', targetUrl);
  params.set('strategy', 'mobile');
  params.append('category', 'performance');
  params.append('category', 'seo');
  const trimmedKey = String(apiKey || '').trim();
  if (trimmedKey) params.set('key', trimmedKey);

  const endpoint = `${PAGESPEED_API_URL}?${params.toString()}`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  let res;
  try {
    res = await fetchImpl(endpoint, {
      method: 'GET',
      headers: { Accept: 'application/json' },
      signal: controller.signal,
    });
  } catch (err) {
    return {
      ok: false,
      status: 504,
      error: `Google PageSpeed Insights timed out or failed: ${err.message}`,
    };
  } finally {
    clearTimeout(timer);
  }

  if (!res.ok) {
    if (res.status === 429) {
      return {
        ok: false,
        status: 429,
        error:
          'Google PageSpeed rate limit reached (HTTP 429). Add a free Google PageSpeed API key in Settings → Discovery & AI Keys for higher daily limits.',
      };
    }
    const errBody = await res.text().catch(() => '');
    return {
      ok: false,
      status: res.status,
      error: `Google PageSpeed Insights failed (HTTP ${res.status})${errBody ? `: ${errBody.slice(0, 140)}` : ''}`,
    };
  }

  let data;
  try {
    data = await res.json();
  } catch {
    return { ok: false, status: 502, error: 'Google PageSpeed Insights returned invalid JSON.' };
  }

  const categories = data?.lighthouseResult?.categories || {};
  const mobileScore = clampScore(categories.performance?.score);
  const seoScore = clampScore(categories.seo?.score);

  if (mobileScore == null && seoScore == null) {
    const runtimeMsg = String(data?.lighthouseResult?.runtimeError?.message || '').trim();
    return {
      ok: false,
      status: 502,
      error: runtimeMsg
        ? `Google PageSpeed Insights could not score this URL: ${runtimeMsg}`
        : 'Google PageSpeed Insights returned no Lighthouse Mobile or SEO scores for this URL.',
    };
  }

  return {
    ok: true,
    mobileScore,
    seoScore,
    auditedAt: nowIso,
  };
}
