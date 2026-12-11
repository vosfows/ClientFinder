import { getNichePreset } from '../config/niches.js';
import { generateJsonWithAi } from './ai-client.js';

const GROWTH_NICHES = new Set(['salon', 'dental', 'vet', 'spa', 'pet_shop']);
const CUSTOM_NICHES = new Set(['ecommerce', 'local_service']);

function selectPackageTier(preset, settings = {}) {
  if (CUSTOM_NICHES.has(preset.id)) {
    return {
      name: preset.id === 'ecommerce' ? 'E-Commerce Storefront & Payments' : 'Custom Business Website & Client CRM',
      price_range_php: settings.package_custom_price || '₱40,000 – ₱65,000',
      timeline: '2–4 weeks',
      deliverables: [
        'Mobile-first custom web app & admin dashboard',
        'GCash / Maya / Card checkout or automated CRM inquiry pipeline',
        'Google Maps SEO, analytics, and staff onboarding walkthrough',
      ],
    };
  }
  if (GROWTH_NICHES.has(preset.id)) {
    return {
      name: `${preset.label} Booking & Growth Website`,
      price_range_php: settings.package_growth_price || '₱22,000 – ₱35,000',
      timeline: '10–14 days',
      deliverables: [
        'Custom mobile-responsive website with transparent ₱ service menu',
        `Online ${preset.ctaLabel.toLowerCase()} with instant WhatsApp/Messenger/Email alerts`,
        'Google Reviews showcase, SSL/HTTPS setup, and local PH SEO',
      ],
    };
  }
  return {
    name: 'Starter Local Business Website',
    price_range_php: settings.package_starter_price || '₱12,000 – ₱18,000',
    timeline: '5–7 days',
    deliverables: [
      'Clean, fast mobile-first landing page & interactive menu/service list',
      '1-click WhatsApp, Facebook Messenger, phone, and Google Maps directions',
      'SSL/HTTPS security, custom domain setup, and basic Google search indexing',
    ],
  };
}

function buildTemplateBrief(lead, sender, settings, nowIso) {
  const preset = getNichePreset(lead.niche);
  const pkg = selectPackageTier(preset, settings);
  const safeFindings = (lead.audit_findings || []).filter((f) => f.safe_for_outreach && f.code !== 'high_vitality');
  const aiAnalysis = lead.ai_analysis || null;

  const talkingPoints = [];
  if (lead.rating && lead.review_count) {
    talkingPoints.push(`Open by praising their ${Number(lead.rating).toFixed(1)}★ reputation (${lead.review_count} reviews) — they already have demand worth capturing online.`);
  }
  for (const f of safeFindings.slice(0, 2)) {
    talkingPoints.push(`Highlight verified gap: ${f.label}.`);
  }
  if (aiAnalysis?.sales_opportunity) {
    talkingPoints.push(`Positioning angle: ${aiAnalysis.sales_opportunity}`);
  }
  while (talkingPoints.length < 3) {
    talkingPoints.push(`Walk through the 1-page preview mockup showing how easy mobile ${preset.ctaLabel.toLowerCase()} looks on a phone.`);
  }

  const discoveryQuestions = [
    `How do most of your customers in ${lead.city || 'your area'} book or inquire right now — Facebook Messenger, walk-ins, or phone?`,
    'What are the top 2–3 high-margin services you want more bookings for every week?',
    'If we launch a clean mobile site in under two weeks, who on your team handles incoming inquiries or booking confirmations?',
  ];

  const senderName = sender.sender_name || 'Mark Kevin';
  const contactLine = [sender.sender_phone, sender.sender_email].filter(Boolean).join(' · ');

  const proposalMessage = [
    `Hi ${lead.name} team — thanks for taking the time to chat!`,
    '',
    `Based on our quick review, here is the recommended package to help convert more local ${lead.city || 'PH'} customers:`,
    `• Package: ${pkg.name}`,
    `• Investment: ${pkg.price_range_php} (50% down to start, 50% upon launch)`,
    `• Timeline: ${pkg.timeline}`,
    `• Included: ${pkg.deliverables.join('; ')}.`,
    '',
    `Let me know if you'd like to move forward and I'll lock in your kickoff slot this week!`,
    `— ${senderName}${contactLine ? ` (${contactLine})` : ''}`,
  ].join('\n');

  return {
    source: 'template',
    talking_points: talkingPoints.slice(0, 3),
    recommended_package: pkg,
    discovery_questions: discoveryQuestions,
    proposal_message: proposalMessage,
    generated_at: nowIso,
  };
}

export async function generateProposalBrief({
  lead,
  sender = {},
  settings = {},
  fetchImpl = globalThis.fetch,
  nowIso = new Date().toISOString(),
}) {
  const fallback = buildTemplateBrief(lead, sender, settings, nowIso);
  if (!(settings.gemini_api_key || settings.openai_api_key)) {
    return fallback;
  }

  const preset = getNichePreset(lead.niche);
  const pkg = fallback.recommended_package;
  const safeFindings = (lead.audit_findings || []).filter((f) => f.safe_for_outreach);

  const prompt = [
    `Prepare a crisp sales consultation & proposal brief for a freelance Philippine web developer (${sender.sender_name || 'Mark Kevin'}) meeting with "${lead.name}" (${preset.label} in ${lead.city || 'Philippines'}).`,
    `Verified website gaps:\n${safeFindings.map((f) => `- ${f.label}`).join('\n') || '- Opportunity for modern mobile conversion upgrade'}`,
    lead.ai_analysis ? `AI Website Critique: ${lead.ai_analysis.design_assessment} | Angle: ${lead.ai_analysis.sales_opportunity}` : '',
    `Recommended Package (MUST keep exact price range): ${pkg.name} | Price: ${pkg.price_range_php} | Timeline: ${pkg.timeline}.`,
    'Return strict JSON with keys:',
    '- "talking_points": array of 3 crisp call-opening bullet strings',
    '- "discovery_questions": array of 3 practical owner questions',
    '- "deliverables": array of 3-4 concrete deliverables for this niche',
    '- "proposal_message": concise friendly post-call summary (under 140 words) mentioning the business name, package, exact price range, and timeline.',
  ]
    .filter(Boolean)
    .join('\n\n');

  const aiRes = await generateJsonWithAi({ prompt, settings, fetchImpl });
  if (!aiRes.ok || !aiRes.data) return fallback;

  const tp = Array.isArray(aiRes.data.talking_points) ? aiRes.data.talking_points.map(String).filter(Boolean).slice(0, 3) : [];
  const dq = Array.isArray(aiRes.data.discovery_questions) ? aiRes.data.discovery_questions.map(String).filter(Boolean).slice(0, 3) : [];
  const del = Array.isArray(aiRes.data.deliverables) ? aiRes.data.deliverables.map(String).filter(Boolean).slice(0, 4) : [];
  const msg = String(aiRes.data.proposal_message || '').trim();

  if (tp.length < 2 || dq.length < 2 || !msg) return fallback;

  return {
    source: 'ai',
    talking_points: tp,
    recommended_package: {
      ...pkg,
      deliverables: del.length >= 2 ? del : pkg.deliverables,
    },
    discovery_questions: dq,
    proposal_message: msg,
    generated_at: nowIso,
  };
}
