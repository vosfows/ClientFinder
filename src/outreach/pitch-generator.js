import { getNichePreset } from '../config/niches.js';
import { generateJsonWithAi } from './ai-client.js';

const BANNED_BLOCKED_SITE_RE = /\b(broken|down|offline|unreachable|not working|404|500)\b/i;

function resolveEffectiveSender(sender = {}, settings = {}) {
  const smtpUser = String(settings.smtp_user || '').trim();
  const effectiveEmail = smtpUser.includes('@') ? smtpUser : sender.sender_email || '';
  return {
    ...sender,
    sender_email: effectiveEmail,
    booking_url: String(settings.booking_url || sender.booking_url || '').trim(),
  };
}

function buildSignature(effectiveSender) {
  const name = effectiveSender.sender_name || 'Mark Kevin';
  const lines = [effectiveSender.sender_brand ? `${name} — ${effectiveSender.sender_brand}` : name];
  if (effectiveSender.sender_phone) lines.push(`Phone / WhatsApp: ${effectiveSender.sender_phone}`);
  if (effectiveSender.sender_email) lines.push(`Email: ${effectiveSender.sender_email}`);
  if (effectiveSender.sender_facebook) lines.push(`Facebook: ${effectiveSender.sender_facebook}`);
  if (effectiveSender.sender_portfolio) lines.push(`Portfolio: ${effectiveSender.sender_portfolio}`);
  return lines.join('\n');
}

function optOutLine(language) {
  return language === 'taglish'
    ? 'P.S. Kung hindi pa po ito priority ngayon, reply lang po ng "no thanks" at hindi na po ako mag-fofollow up.'
    : 'P.S. If a website upgrade isn\'t a priority right now, just reply "no thanks" and I won\'t follow up again.';
}

function ensureSignatureAndOptOut(body, effectiveSender, language) {
  let text = String(body || '').trim();
  if (effectiveSender.booking_url && !text.includes(effectiveSender.booking_url)) {
    const bookPrompt =
      language === 'taglish'
        ? `Pwede rin po kayong pumili ng mabilis na 15-min call slot dito: ${effectiveSender.booking_url}`
        : `You can also grab a quick 15-minute slot here if easier: ${effectiveSender.booking_url}`;
    text = `${text}\n\n${bookPrompt}`;
  }
  const hasEmail = !effectiveSender.sender_email || text.includes(effectiveSender.sender_email);
  const hasPhone = !effectiveSender.sender_phone || text.includes(effectiveSender.sender_phone);
  if (!hasEmail || !hasPhone) {
    text = `${text}\n\n${buildSignature(effectiveSender)}`;
  }
  if (!/no thanks|unsubscribe|wag na|opt[- ]?out/i.test(text)) {
    text = `${text}\n\n${optOutLine(language)}`;
  }
  return text;
}

const NON_DEFECT_FINDING_CODES = new Set(['high_vitality', 'actively_looking', 'recently_opened']);

function describeVerifiedHook(lead, safeFindings, language) {
  const status = lead.website_status || 'missing';
  const preset = getNichePreset(lead.niche);
  const isTaglish = language === 'taglish';
  const codes = new Set(safeFindings.map((f) => f.code));

  if (status === 'audit_blocked') {
    return isTaglish
      ? `nakita ko po yung ${lead.name} online at mukhang maganda yung reputation ninyo — may quick idea lang po ako para mas madali mag-book o mag-inquire ang clients online`
      : `came across ${lead.name} and thought a clean, mobile-first website upgrade with easy online ${preset.ctaLabel.toLowerCase()} could help convert even more local searches`;
  }
  if (lead.lead_intent === 'actively_looking') {
    const liveDefects =
      status === 'live'
        ? safeFindings.filter((f) => !NON_DEFECT_FINDING_CODES.has(f.code)).slice(0, 1)
        : [];
    if (liveDefects.length > 0) {
      const defect = liveDefects[0].label.toLowerCase();
      return isTaglish
        ? `nakita ko po yung recent post ninyo na naghahanap ng web/CRM developer — PH-based developer po ako, at napansin ko rin sa current site ninyo na ${defect}`
        : `saw your recent public post looking for a web/CRM developer — I am a PH-based developer, and while reviewing your current site I also noticed ${defect}`;
    }
    return isTaglish
      ? 'nakita ko po yung recent post ninyo na naghahanap ng web/CRM developer — PH-based developer po ako at willing mag-share ng mabilis na scope at timeline para sa project ninyo'
      : 'saw your recent public post looking for a web/CRM developer — I am a PH-based developer and would be happy to share a clear scope, timeline, and sample work for your project';
  }
  if (codes.has('missing_website') || status === 'missing') {
    return isTaglish
      ? 'napansin ko po na wala pa kayong sariling website sa Google listing ninyo'
      : "noticed you don't have a website linked on your Google listing yet";
  }
  if (codes.has('social_only') || status === 'social_only') {
    return isTaglish
      ? 'napansin ko po na Facebook/social page lang yung nakalink ngayon — maganda na po yung presence ninyo, pero malaking dagdag kung may sariling mobile-ready website din for Google search at booking'
      : 'noticed your listing currently links only to social media rather than an owned website that shows up on Google with services and direct booking';
  }
  if (codes.has('pdf_only_site')) {
    return isTaglish
      ? 'napansin ko po na PDF/file link lang yung nakalagay sa website link ninyo — mas madali sana sa mobile customers kung interactive page agad ang bumubukas'
      : 'noticed your website link opens a PDF/file instead of a fast mobile-friendly page where customers can browse and inquire immediately';
  }
  if (codes.has('unreachable_website') || status === 'unreachable') {
    return isTaglish
      ? 'sinubukan ko po buksan yung website link ninyo pero hindi siya nag-lo-load ngayon'
      : "tried opening the website link on your listing and it wasn't loading properly";
  }

  const issues = safeFindings.filter((f) => !NON_DEFECT_FINDING_CODES.has(f.code)).slice(0, 2);
  if (issues.length > 0) {
    const joined = issues.map((i) => i.label.toLowerCase()).join(' and ');
    return isTaglish
      ? `napansin ko po sa website ninyo na ${joined}`
      : `noticed on your current site that ${joined}`;
  }

  return isTaglish
    ? 'may naisip po akong malinis na modern layout idea para mas mabilis mag-inquire ang customers ninyo sa phone'
    : 'put together a quick idea for a cleaner mobile layout that makes it easier for customers to book or inquire';
}

function buildFollowupTemplates(lead, effectiveSender, language) {
  const name = lead.name || 'your business';
  const preset = getNichePreset(lead.niche);
  const senderName = effectiveSender.sender_name || 'Mark Kevin';
  const bookBit = effectiveSender.booking_url
    ? language === 'taglish'
      ? `\n\nKung gusto ninyo ng mabilis na 10–15 min walkthrough, pwede po kayong pumili ng oras dito: ${effectiveSender.booking_url}`
      : `\n\nIf you'd like a quick 10–15 minute walkthrough, you can pick a time here: ${effectiveSender.booking_url}`
    : '';
  const sig = buildSignature(effectiveSender);
  const opt = optOutLine(language);

  if (language === 'taglish') {
    const followup_1_body = `Hi ${name} team,\n\nQuick follow-up lang po sa email ko a few days ago — ready na po yung libreng 1-page mobile website preview concept para sa ${name} (${preset.ctaLabel}). Okay lang po ba if i-send ko rito yung screenshot?${bookBit}\n\nSalamat po,\n${sig}\n\n${opt}`;
    const followup_2_body = `Hi ${name} team,\n\nLast check-in lang po ito para hindi makaabala. Kung sakaling magplano po kayong magpa-upgrade o magpagawa ng website sa future, nandito lang po yung contact ko anytime.${bookBit}\n\nMaraming salamat at good luck po sa business!\n${sig}\n\n${opt}`;
    return { followup_1_body, followup_2_body };
  }

  const followup_1_body = `Hi ${name} team,\n\nJust floating this back to the top of your inbox — I have a quick free 1-page mobile website preview ready for ${name} focused on ${preset.ctaLabel.toLowerCase()}. Would you like me to send the screenshot over?${bookBit}\n\nBest,\n${sig}\n\n${opt}`;
  const followup_2_body = `Hi ${name} team,\n\nLast quick note from me so I don't crowd your inbox! If upgrading your website or adding online ${preset.ctaLabel.toLowerCase()} comes up later this year, feel free to keep my details handy.${bookBit}\n\nWishing you a great week ahead,\n${sig}\n\n${opt}`;
  return { followup_1_body, followup_2_body };
}

function buildTemplatePitches(lead, effectiveSender, language) {
  const preset = getNichePreset(lead.niche);
  const safeFindings = (lead.audit_findings || []).filter((f) => f.safe_for_outreach);
  const hook = describeVerifiedHook(lead, safeFindings, language);
  const name = lead.name || 'your business';
  const cityBit = lead.city ? ` in ${lead.city}` : '';
  const ratingBit =
    lead.rating && lead.review_count
      ? language === 'taglish'
        ? `Ang ganda po ng ${Number(lead.rating).toFixed(1)}★ rating ninyo (${lead.review_count} reviews)! `
        : `Love your ${Number(lead.rating).toFixed(1)}★ rating (${lead.review_count} reviews) — `
      : '';
  const senderName = effectiveSender.sender_name || 'Mark Kevin';
  const topMissingFeature = lead.ai_analysis?.missing_features?.[0];
  const featureAngle = topMissingFeature
    ? language === 'taglish'
      ? ` Malaking tulong din po ang pagdaragdag ng ${topMissingFeature.toLowerCase()}.`
      : ` Adding ${topMissingFeature.toLowerCase()} could also make a big difference.`
    : '';
  const { followup_1_body, followup_2_body } = buildFollowupTemplates(lead, effectiveSender, language);

  if (language === 'taglish') {
    const dm = `Hi ${name} team! ${ratingBit}Ako po si ${senderName}, local web developer. ${hook.charAt(0).toUpperCase() + hook.slice(1)}. Pwede po ba akong mag-send ng free 1-page sample mockup kung paano siya magmumukha sa phone? No pressure po!`;
    const whatsapp = `Hi ${name} team! Ako po si ${senderName}, web developer dito sa PH.\n\n${ratingBit}${hook.charAt(0).toUpperCase() + hook.slice(1)}.\n\nNag-sketch po ako ng mabilis na modern website concept para sa ${name} (${preset.ctaLabel}). Okay lang po ba if i-send ko rito yung preview screenshot?`;
    const email_subject = `Quick website preview idea for ${name}`;
    const rawBody = `Hi ${name} team,\n\nI hope your week is going well${cityBit}! ${ratingBit}Ako po si ${senderName}, at gumagawa ako ng mobile-friendly websites para sa mga ${preset.label.toLowerCase()} dito sa Pilipinas.\n\nHabang nagche-check ako online, ${hook}.${featureAngle} Malaking tulong po ang malinis na website para mas madaling makahanap sa Google ang mga bagong customers at makapag-${preset.ctaLabel.toLowerCase()} agad.\n\nPwede po ba akong mag-send ng libreng 1-page preview concept para sa ${name}? Reply lang po kayo rito o sa WhatsApp/FB if okay lang i-share.\n\nSalamat po,`;
    return {
      language: 'taglish',
      source: 'template',
      dm,
      whatsapp,
      email_subject,
      email_body: ensureSignatureAndOptOut(rawBody, effectiveSender, 'taglish'),
      followup_1_body,
      followup_2_body,
    };
  }

  const dm = `Hi ${name} team! ${ratingBit}I'm ${senderName}, a local web developer — I ${hook}. Would it be okay if I send over a quick free 1-page preview screenshot of how a modern site could look for you?`;
  const whatsapp = `Hi ${name} team! I'm ${senderName}, a web developer here in the Philippines.\n\n${ratingBit}I ${hook}.\n\nI'd love to send you a quick free 1-page website concept tailored for ${name} (${preset.ctaLabel}) — no strings attached. Mind if I share the screenshot here?`;
  const email_subject = `Quick website concept for ${name}`;
  const rawBody = `Hi ${name} team,\n\n${ratingBit}I'm ${senderName}, a web developer building modern, mobile-ready websites for ${preset.label.toLowerCase()} businesses${cityBit}.\n\nWhile looking up ${name}, I ${hook}.${featureAngle} A fast, clean site tailored for mobile visitors makes it much easier for local customers searching on Google to check your services and ${preset.ctaLabel.toLowerCase()}.\n\nWould you mind if I send over a free 1-page visual concept mockup tailored to ${name}? No obligation at all — just reply here or message me directly on WhatsApp or Facebook.\n\nBest regards,`;

  return {
    language: 'english',
    source: 'template',
    dm,
    whatsapp,
    email_subject,
    email_body: ensureSignatureAndOptOut(rawBody, effectiveSender, 'english'),
    followup_1_body,
    followup_2_body,
  };
}

export async function generateOutreachPitches({
  lead,
  sender,
  language = 'english',
  settings = {},
  fetchImpl = globalThis.fetch,
}) {
  const lang = language === 'taglish' ? 'taglish' : 'english';
  const effectiveSender = resolveEffectiveSender(sender, settings);
  const safeFindings = (lead.audit_findings || []).filter((f) => f.safe_for_outreach);
  const preset = getNichePreset(lead.niche);
  const isAuditBlocked = lead.website_status === 'audit_blocked';
  const fallbackFollowups = buildFollowupTemplates(lead, effectiveSender, lang);

  if (settings.gemini_api_key || settings.openai_api_key) {
    const findingsText = safeFindings.length
      ? safeFindings.map((f) => `- ${f.label}`).join('\n')
      : '- Offer a modern mobile-first redesign and easier online booking/inquiries';

    const prompt = [
      'You are writing warm, concise, non-spammy cold outreach for a freelance Philippine web developer reaching out to a local PH business owner.',
      `Language & Tone: ${lang === 'taglish' ? 'Polite, natural Philippine Taglish (use "po" naturally, conversational, zero corporate fluff)' : 'Warm, direct, natural Philippine business English (friendly, zero pushy US sales hype)'}.`,
      `Business: ${lead.name} (${preset.label})${lead.city ? ` in ${lead.city}` : ''}.`,
      lead.rating && lead.review_count ? `Google Rating: ${lead.rating} stars (${lead.review_count} reviews).` : '',
      `Verified Observations (ONLY cite these facts):\n${findingsText}`,
      lead.ai_analysis?.sales_opportunity ? `AI Website Analysis Angle: ${lead.ai_analysis.sales_opportunity}` : '',
      isAuditBlocked
        ? 'CRITICAL RULE: Automated site inspection was blocked by a firewall. Do NOT claim the website is broken, down, offline, or not working.'
        : '',
      `Sender: ${effectiveSender.sender_name || 'Mark Kevin'}, Email: ${effectiveSender.sender_email || ''}, Phone/WhatsApp: ${effectiveSender.sender_phone || ''}, Facebook: ${effectiveSender.sender_facebook || ''}${effectiveSender.booking_url ? `, Booking Link: ${effectiveSender.booking_url}` : ''}.`,
      'Offer to share a free 1-page custom website preview screenshot with no pressure. Include a polite opt-out line ("reply no thanks") in every email.',
      'Return JSON with exact string keys: "dm" (2-3 short sentences), "whatsapp" (3-4 short lines), "email_subject" (under 60 chars), "email_body" (4-5 concise sentences), "followup_1_body" (short Day-3 bump), "followup_2_body" (short Day-7 polite final check-in).',
    ]
      .filter(Boolean)
      .join('\n\n');

    const aiRes = await generateJsonWithAi({ prompt, settings, fetchImpl });
    if (aiRes.ok && aiRes.data) {
      const { dm, whatsapp, email_subject, email_body, followup_1_body, followup_2_body } = aiRes.data;
      if (
        typeof dm === 'string' &&
        typeof whatsapp === 'string' &&
        typeof email_subject === 'string' &&
        typeof email_body === 'string' &&
        dm.trim() &&
        whatsapp.trim() &&
        email_body.trim()
      ) {
        const combined = `${dm} ${whatsapp} ${email_subject} ${email_body} ${followup_1_body || ''} ${followup_2_body || ''}`;
        if (!isAuditBlocked || !BANNED_BLOCKED_SITE_RE.test(combined)) {
          return {
            language: lang,
            source: 'ai',
            dm: dm.trim(),
            whatsapp: whatsapp.trim(),
            email_subject: email_subject.trim(),
            email_body: ensureSignatureAndOptOut(email_body, effectiveSender, lang),
            followup_1_body:
              typeof followup_1_body === 'string' && followup_1_body.trim()
                ? ensureSignatureAndOptOut(followup_1_body, effectiveSender, lang)
                : fallbackFollowups.followup_1_body,
            followup_2_body:
              typeof followup_2_body === 'string' && followup_2_body.trim()
                ? ensureSignatureAndOptOut(followup_2_body, effectiveSender, lang)
                : fallbackFollowups.followup_2_body,
          };
        }
      }
    }
  }

  return buildTemplatePitches(lead, effectiveSender, lang);
}
