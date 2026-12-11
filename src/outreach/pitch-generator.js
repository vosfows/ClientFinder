import { getNichePreset } from '../config/niches.js';
import { generateJsonWithAi } from './ai-client.js';

const BANNED_BLOCKED_SITE_RE = /\b(broken|down|offline|unreachable|not working|404|500)\b/i;

function buildSignature(sender) {
  const name = sender.sender_name || 'Mark Kevin';
  const lines = [sender.sender_brand ? `${name} — ${sender.sender_brand}` : name];
  if (sender.sender_phone) lines.push(`Phone / WhatsApp: ${sender.sender_phone}`);
  if (sender.sender_email) lines.push(`Email: ${sender.sender_email}`);
  if (sender.sender_facebook) lines.push(`Facebook: ${sender.sender_facebook}`);
  if (sender.sender_portfolio) lines.push(`Portfolio: ${sender.sender_portfolio}`);
  return lines.join('\n');
}

function ensureSignature(body, sender) {
  const text = String(body || '').trim();
  const hasEmail = sender.sender_email && text.includes(sender.sender_email);
  const hasPhone = sender.sender_phone && text.includes(sender.sender_phone);
  if (hasEmail && hasPhone) return text;
  return `${text}\n\n${buildSignature(sender)}`;
}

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
  if (codes.has('missing_website') || status === 'missing') {
    return isTaglish
      ? `napansin ko po na wala pa kayong sariling website sa Google listing ninyo`
      : `noticed you don't have a website linked on your Google listing yet`;
  }
  if (codes.has('social_only') || status === 'social_only') {
    return isTaglish
      ? `napansin ko po na Facebook/social page lang yung nakalink ngayon — maganda na po yung presence ninyo, pero malaking dagdag kung may sariling mobile-ready website din for Google search at booking`
      : `noticed your listing currently links only to social media rather than an owned website that shows up on Google with services and direct booking`;
  }
  if (codes.has('pdf_only_site')) {
    return isTaglish
      ? `napansin ko po na PDF/file link lang yung nakalagay sa website link ninyo — mas madali sana sa mobile customers kung interactive page agad ang bumubukas`
      : `noticed your website link opens a PDF/file instead of a fast mobile-friendly page where customers can browse and inquire immediately`;
  }
  if (codes.has('unreachable_website') || status === 'unreachable') {
    return isTaglish
      ? `sinubukan ko po buksan yung website link ninyo pero hindi siya nag-lo-load ngayon`
      : `tried opening the website link on your listing and it wasn't loading properly`;
  }

  const issues = safeFindings.filter((f) => f.code !== 'high_vitality').slice(0, 2);
  if (issues.length > 0) {
    const joined = issues.map((i) => i.label.toLowerCase()).join(' and ');
    return isTaglish
      ? `napansin ko po sa website ninyo na ${joined}`
      : `noticed on your current site that ${joined}`;
  }

  return isTaglish
    ? `may naisip po akong malinis na modern layout idea para mas mabilis mag-inquire ang customers ninyo sa phone`
    : `put together a quick idea for a cleaner mobile layout that makes it easier for customers to book or inquire`;
}

function buildTemplatePitches(lead, sender, language) {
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
  const senderName = sender.sender_name || 'Mark Kevin';
  const signature = buildSignature(sender);

  if (language === 'taglish') {
    const dm = `Hi ${name} team! ${ratingBit}Ako po si ${senderName}, local web developer. ${hook.charAt(0).toUpperCase() + hook.slice(1)}. Pwede po ba akong mag-send ng free 1-page sample mockup kung paano siya magmumukha sa phone? No pressure po!`;
    const whatsapp = `Hi ${name} team! Ako po si ${senderName}, web developer dito sa PH.\n\n${ratingBit}${hook.charAt(0).toUpperCase() + hook.slice(1)}.\n\nNag-sketch po ako ng mabilis na modern website concept para sa ${name} (${preset.ctaLabel}). Okay lang po ba if i-send ko rito yung preview screenshot?`;
    const email_subject = `Quick website preview idea for ${name}`;
    const email_body = `Hi ${name} team,\n\nI hope your week is going well${cityBit}! ${ratingBit}Ako po si ${senderName}, at gumagawa ako ng mobile-friendly websites para sa mga ${preset.label.toLowerCase()} dito sa Pilipinas.\n\nHabang nagche-check ako online, ${hook}. Malaking tulong po ang malinis na website para mas madaling makahanap sa Google ang mga bagong customers at makapag-${preset.ctaLabel.toLowerCase()} agad.\n\nPwede po ba akong mag-send ng libreng 1-page preview concept para sa ${name}? Reply lang po kayo rito o sa WhatsApp/FB if okay lang i-share.\n\nSalamat po,\n${signature}`;
    return { language: 'taglish', source: 'template', dm, whatsapp, email_subject, email_body };
  }

  const dm = `Hi ${name} team! ${ratingBit}I'm ${senderName}, a local web developer — I ${hook}. Would it be okay if I send over a quick free 1-page preview screenshot of how a modern site could look for you?`;
  const whatsapp = `Hi ${name} team! I'm ${senderName}, a web developer here in the Philippines.\n\n${ratingBit}I ${hook}.\n\nI'd love to send you a quick free 1-page website concept tailored for ${name} (${preset.ctaLabel}) — no strings attached. Mind if I share the screenshot here?`;
  const email_subject = `Quick website concept for ${name}`;
  const email_body = `Hi ${name} team,\n\n${ratingBit}I'm ${senderName}, a web developer building modern, mobile-ready websites for ${preset.label.toLowerCase()} businesses${cityBit}.\n\nWhile looking up ${name}, I ${hook}. A fast, clean site tailored for mobile visitors makes it much easier for local customers searching on Google to check your services and ${preset.ctaLabel.toLowerCase()}.\n\nWould you mind if I send over a free 1-page visual concept mockup tailored to ${name}? No obligation at all — just reply here or message me directly on WhatsApp or Facebook.\n\nBest regards,\n${signature}`;

  return { language: 'english', source: 'template', dm, whatsapp, email_subject, email_body };
}

export async function generateOutreachPitches({
  lead,
  sender,
  language = 'english',
  settings = {},
  fetchImpl = globalThis.fetch,
}) {
  const lang = language === 'taglish' ? 'taglish' : 'english';
  const safeFindings = (lead.audit_findings || []).filter((f) => f.safe_for_outreach);
  const preset = getNichePreset(lead.niche);
  const isAuditBlocked = lead.website_status === 'audit_blocked';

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
      isAuditBlocked
        ? 'CRITICAL RULE: Automated site inspection was blocked by a firewall. Do NOT claim the website is broken, down, offline, or not working.'
        : '',
      `Sender: ${sender.sender_name || 'Mark Kevin'}, Email: ${sender.sender_email || ''}, Phone/WhatsApp: ${sender.sender_phone || ''}, Facebook: ${sender.sender_facebook || ''}${sender.sender_portfolio ? `, Portfolio: ${sender.sender_portfolio}` : ''}.`,
      'Offer to share a free 1-page custom website preview screenshot with no pressure.',
      'Return JSON with exact string keys: "dm" (2-3 short sentences for FB/IG DM), "whatsapp" (3-4 short lines), "email_subject" (under 60 chars), "email_body" (4-5 concise sentences plus signature).',
    ]
      .filter(Boolean)
      .join('\n\n');

    const aiRes = await generateJsonWithAi({ prompt, settings, fetchImpl });
    if (aiRes.ok && aiRes.data) {
      const { dm, whatsapp, email_subject, email_body } = aiRes.data;
      if (
        typeof dm === 'string' &&
        typeof whatsapp === 'string' &&
        typeof email_subject === 'string' &&
        typeof email_body === 'string' &&
        dm.trim() &&
        whatsapp.trim() &&
        email_body.trim()
      ) {
        const combined = `${dm} ${whatsapp} ${email_subject} ${email_body}`;
        if (!isAuditBlocked || !BANNED_BLOCKED_SITE_RE.test(combined)) {
          return {
            language: lang,
            source: 'ai',
            dm: dm.trim(),
            whatsapp: whatsapp.trim(),
            email_subject: email_subject.trim(),
            email_body: ensureSignature(email_body, sender),
          };
        }
      }
    }
  }

  return buildTemplatePitches(lead, sender, lang);
}
