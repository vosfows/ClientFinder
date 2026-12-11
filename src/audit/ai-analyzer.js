import { getNichePreset } from '../config/niches.js';
import { generateJsonWithAi } from '../outreach/ai-client.js';

const BANNED_BLOCKED_RE = /\b(broken|down|offline|unreachable|not working|404|500)\b/i;

function buildLocalAnalysis(lead, preset, nowIso) {
  const status = lead.website_status || 'missing';
  const safeFindings = (lead.audit_findings || []).filter((f) => f.safe_for_outreach && f.code !== 'high_vitality');
  const codes = new Set(safeFindings.map((f) => f.code));

  let designAssessment = '';
  const missingFeatures = [];
  let salesOpportunity = '';

  if (status === 'missing') {
    designAssessment = `${lead.name} has no dedicated business website linked yet, leaving local Google searchers with no service menu or instant way to book.`;
    missingFeatures.push(
      `Mobile-first ${preset.label.toLowerCase()} landing page with transparent ₱ rates`,
      `Direct "${preset.ctaLabel}" flow connected to WhatsApp/Messenger`,
      'Local SEO profile highlighting real Google reviews and map directions'
    );
    salesOpportunity = `Pitch a fast 1-page ${preset.label.toLowerCase()} launch site that captures local Google searches and funnels straight to bookings.`;
  } else if (status === 'social_only') {
    designAssessment = `${lead.name} currently relies purely on social media instead of an owned website, making services, rates, and booking harder to find on Google.`;
    missingFeatures.push(
      'Owned custom-domain website indexed on Google Search',
      `Structured service menu & ${preset.ctaLabel.toLowerCase()} button`,
      'Centralized reviews, FAQs, and WhatsApp/Messenger lead capture'
    );
    salesOpportunity = `Position a lightweight companion website that converts Google searchers who don't want to dig through social feeds.`;
  } else if (status === 'audit_blocked') {
    designAssessment = `Automated page inspection was blocked by site security, so focus on a quick visual check for mobile usability and clear booking/inquiry paths.`;
    missingFeatures.push(
      `Frictionless mobile "${preset.ctaLabel}" funnel`,
      'Clear Philippine Peso (₱) service packages above the fold',
      'Fast WhatsApp / Messenger quick-inquiry buttons for PH mobile users'
    );
    salesOpportunity = `Offer a modern mobile UX refresh and smoother online ${preset.ctaLabel.toLowerCase()} experience tailored for PH mobile traffic.`;
  } else if (status === 'unreachable') {
    designAssessment = `The listed website URL failed to load properly during checks, which creates immediate drop-off for high-intent local visitors.`;
    missingFeatures.push(
      'Reliable HTTPS hosting with fast mobile loading',
      `Clear service list and "${preset.ctaLabel}" call-to-action`,
      'Direct phone, WhatsApp, and Google Map integration'
    );
    salesOpportunity = `Lead with fixing their broken online storefront via a fast, modern replacement site launched within 7–10 days.`;
  } else {
    const gapText = safeFindings.length
      ? safeFindings.map((f) => f.label.toLowerCase()).join('; ')
      : 'generic layout with room to sharpen mobile conversion and booking clarity';
    designAssessment = `Live website detected with clear optimization opportunities: ${gapText}.`;
    if (codes.has('no_mobile_viewport')) missingFeatures.push('Responsive mobile-first layout for smartphone visitors');
    if (codes.has('non_https')) missingFeatures.push('Valid SSL/HTTPS security to remove browser warning flags');
    if (codes.has('missing_niche_cta')) missingFeatures.push(`Prominent "${preset.ctaLabel}" booking/ordering flow`);
    if (codes.has('free_subdomain') || codes.has('stale_copyright')) {
      missingFeatures.push('Refreshed visual design on a dedicated custom domain');
    }
    if (missingFeatures.length < 2) {
      missingFeatures.push(
        `Faster mobile "${preset.ctaLabel}" conversion path`,
        'WhatsApp / Messenger quick-chat integration and transparent ₱ pricing'
      );
    }
    salesOpportunity = `Offer a focused conversion redesign fixing the top ${Math.min(2, Math.max(1, safeFindings.length))} observed gaps to turn existing traffic into booked clients.`;
  }

  return {
    source: 'local',
    design_assessment: designAssessment,
    missing_features: missingFeatures.slice(0, 3),
    sales_opportunity: salesOpportunity,
    analyzed_at: nowIso,
  };
}

export async function analyzeWebsiteWithAi({
  lead,
  auditResult = null,
  settings = {},
  fetchImpl = globalThis.fetch,
  nowIso = new Date().toISOString(),
}) {
  const preset = getNichePreset(lead.niche);
  const localFallback = buildLocalAnalysis(lead, preset, nowIso);
  const isAuditBlocked = lead.website_status === 'audit_blocked';

  if (!(settings.gemini_api_key || settings.openai_api_key)) {
    return localFallback;
  }

  const safeFindings = (lead.audit_findings || []).filter((f) => f.safe_for_outreach);
  const excerpt = String(auditResult?.visibleTextExcerpt || '').slice(0, 2200);

  const prompt = [
    `You are a Philippine web design & conversion specialist evaluating a ${preset.label} named "${lead.name}"${lead.city ? ` in ${lead.city}` : ''}.`,
    `Website status: ${lead.website_status || 'missing'}.`,
    `Verified technical findings:\n${safeFindings.length ? safeFindings.map((f) => `- ${f.label}`).join('\n') : '- None flagged'}`,
    excerpt ? `Homepage visible text excerpt:\n"""${excerpt}"""` : '',
    isAuditBlocked
      ? 'CRITICAL RULE: Site blocked automated fetching. Do NOT claim the website is broken, down, offline, or returning errors.'
      : '',
    'Return strict JSON with keys:',
    '- "design_assessment": 1-2 concise plain-English sentences assessing their web presence, freshness, and mobile conversion.',
    '- "missing_features": array of 2-3 specific, realistic features missing for this PH niche.',
    '- "sales_opportunity": 1 sharp sentence explaining the strongest angle for a web developer to pitch them.',
  ]
    .filter(Boolean)
    .join('\n\n');

  const aiRes = await generateJsonWithAi({ prompt, settings, fetchImpl });
  if (!aiRes.ok || !aiRes.data) return localFallback;

  const design = String(aiRes.data.design_assessment || '').trim();
  const opp = String(aiRes.data.sales_opportunity || '').trim();
  const features = Array.isArray(aiRes.data.missing_features)
    ? aiRes.data.missing_features.map((f) => String(f || '').trim()).filter(Boolean).slice(0, 4)
    : [];

  if (!design || !opp || features.length === 0) return localFallback;
  if (isAuditBlocked && BANNED_BLOCKED_RE.test(`${design} ${opp} ${features.join(' ')}`)) {
    return localFallback;
  }

  return {
    source: 'ai',
    design_assessment: design.slice(0, 320),
    missing_features: features,
    sales_opportunity: opp.slice(0, 240),
    analyzed_at: nowIso,
  };
}
