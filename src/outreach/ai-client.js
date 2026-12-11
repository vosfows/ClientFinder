function parseJsonResponse(rawText) {
  const cleaned = String(rawText || '')
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();
  return JSON.parse(cleaned);
}

export async function generateJsonWithAi({
  prompt,
  settings = {},
  fetchImpl = globalThis.fetch,
  timeoutMs = 15_000,
}) {
  const geminiKey = String(settings.gemini_api_key || '').trim();
  const openaiKey = String(settings.openai_api_key || '').trim();

  if (!geminiKey && !openaiKey) {
    return { ok: false, error: 'No AI API key configured' };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    if (geminiKey) {
      const model = String(settings.gemini_model || 'gemini-2.5-flash').trim();
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(geminiKey)}`;
      const res = await fetchImpl(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [{ role: 'user', parts: [{ text: prompt }] }],
          generationConfig: {
            temperature: 0.7,
            responseMimeType: 'application/json',
          },
        }),
        signal: controller.signal,
      });

      if (!res.ok) {
        return { ok: false, provider: 'gemini', error: `Gemini API HTTP ${res.status}` };
      }
      const payload = await res.json();
      const text = payload?.candidates?.[0]?.content?.parts?.[0]?.text;
      if (!text) {
        return { ok: false, provider: 'gemini', error: 'Empty Gemini response' };
      }
      return { ok: true, provider: 'gemini', data: parseJsonResponse(text) };
    }

    const baseUrl = String(settings.openai_base_url || 'https://api.openai.com/v1').replace(/\/$/, '');
    const model = String(settings.openai_model || 'gpt-4o-mini').trim();
    const res = await fetchImpl(`${baseUrl}/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${openaiKey}`,
      },
      body: JSON.stringify({
        model,
        temperature: 0.7,
        response_format: { type: 'json_object' },
        messages: [
          { role: 'system', content: 'Return strictly valid JSON with no extra commentary.' },
          { role: 'user', content: prompt },
        ],
      }),
      signal: controller.signal,
    });

    if (!res.ok) {
      return { ok: false, provider: 'openai', error: `OpenAI-compatible API HTTP ${res.status}` };
    }
    const payload = await res.json();
    const text = payload?.choices?.[0]?.message?.content;
    if (!text) {
      return { ok: false, provider: 'openai', error: 'Empty OpenAI-compatible response' };
    }
    return { ok: true, provider: 'openai', data: parseJsonResponse(text) };
  } catch (err) {
    return { ok: false, error: err.message || 'AI request failed' };
  } finally {
    clearTimeout(timer);
  }
}
