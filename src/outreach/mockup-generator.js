import { getNichePreset } from '../config/niches.js';
import { generateJsonWithAi } from './ai-client.js';

export function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function slugifyFileName(name) {
  const base = String(name || 'preview')
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
  return `${base || 'business'}-preview.html`;
}

function buildDefaultCopy(lead, preset) {
  const city = lead.city || 'Metro Manila';
  return {
    tagline: `Trusted ${preset.label} in ${city}`,
    heroHeadline: `Modern Care & Effortless Booking at ${lead.name}`,
    heroSubheadline: `Fast mobile experience built for busy customers in ${city} — browse services, check transparent rates, and reserve your slot in seconds.`,
    services: preset.defaultServices,
    testimonialQuote: `"Super friendly team, spotless space, and always worth the visit. Easy online booking would make coming back even smoother!"`,
    ctaTitle: `Ready to visit ${lead.name}?`,
    ctaSubtext: `Message us or book online in under 30 seconds — walk-ins and advance bookings welcome.`,
  };
}

function sanitizeServices(services, fallback) {
  if (!Array.isArray(services) || services.length < 2) return fallback;
  return services.slice(0, 3).map((s, idx) => ({
    name: String(s?.name || fallback[idx]?.name || 'Featured Service').slice(0, 60),
    pricePhp: String(s?.pricePhp || fallback[idx]?.pricePhp || 'Inquire').slice(0, 24),
    description: String(s?.description || fallback[idx]?.description || '').slice(0, 140),
  }));
}

export async function generatePreviewMockup({
  lead,
  sender = {},
  showBanner = true,
  bookingUrl = '',
  settings = {},
  fetchImpl = globalThis.fetch,
}) {
  const preset = getNichePreset(lead.niche);
  let copy = buildDefaultCopy(lead, preset);
  let source = 'template';

  if (settings.gemini_api_key || settings.openai_api_key) {
    const prompt = [
      `Create localized website landing-page copy for a Philippine ${preset.label} named "${lead.name}"${lead.city ? ` in ${lead.city}` : ''}.`,
      'Keep copy crisp, authentic for the Philippines (use Philippine Peso ₱ formatting for sample rates), warm, and concise.',
      'Return strict JSON with keys: "tagline" (max 50 chars), "heroHeadline" (max 65 chars), "heroSubheadline" (max 140 chars), "services" (array of 3 objects with "name", "pricePhp", "description"), "testimonialQuote" (1 short sentence), "ctaTitle" (max 55 chars), "ctaSubtext" (max 110 chars).',
    ].join('\n');

    const aiRes = await generateJsonWithAi({ prompt, settings, fetchImpl });
    if (aiRes.ok && aiRes.data && typeof aiRes.data.heroHeadline === 'string') {
      copy = {
        tagline: String(aiRes.data.tagline || copy.tagline).slice(0, 70),
        heroHeadline: String(aiRes.data.heroHeadline || copy.heroHeadline).slice(0, 90),
        heroSubheadline: String(aiRes.data.heroSubheadline || copy.heroSubheadline).slice(0, 180),
        services: sanitizeServices(aiRes.data.services, copy.services),
        testimonialQuote: String(aiRes.data.testimonialQuote || copy.testimonialQuote).slice(0, 180),
        ctaTitle: String(aiRes.data.ctaTitle || copy.ctaTitle).slice(0, 70),
        ctaSubtext: String(aiRes.data.ctaSubtext || copy.ctaSubtext).slice(0, 140),
      };
      source = 'ai';
    }
  }

  const p = preset.palette;
  const bizName = escapeHtml(lead.name || 'Your Business');
  const cityText = escapeHtml(lead.city || 'Philippines');
  const addressText = escapeHtml(lead.address || `${lead.city || 'Philippines'}`);
  const phoneText = escapeHtml(lead.phone_display || lead.phone_raw || '0917 000 0000');
  const rawBook = String(bookingUrl || settings.booking_url || '').trim();
  const safeBookHref = /^https?:\/\//i.test(rawBook) ? escapeHtml(rawBook) : '#book';
  const ratingBadge =
    lead.rating && lead.review_count
      ? `<span class="pill">&#9733; ${escapeHtml(Number(lead.rating).toFixed(1))} Rated (${escapeHtml(lead.review_count)}+ Google Reviews)</span>`
      : `<span class="pill">&#9733; Top-Rated Local ${escapeHtml(preset.label)}</span>`;

  const bannerHtml = showBanner
    ? `<div class="concept-banner" data-preview-banner="true">
        <span>Website concept preview prepared by <strong>${escapeHtml(sender.sender_name || 'Mark Kevin')}</strong></span>
        <span class="banner-contacts">${escapeHtml(sender.sender_phone || '09454675801')} &middot; ${escapeHtml(sender.sender_email || 'markkevincacho@gmail.com')}</span>
      </div>`
    : '';

  const serviceCardsHtml = copy.services
    .map(
      (svc, idx) => `<article class="card">
        <div class="card-top">
          <span class="card-num">0${idx + 1}</span>
          <span class="price">${escapeHtml(svc.pricePhp)}</span>
        </div>
        <h3>${escapeHtml(svc.name)}</h3>
        <p>${escapeHtml(svc.description)}</p>
      </article>`
    )
    .join('\n');

  const html = `<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" lang="en">
<head>
  <meta charset="utf-8"/>
  <meta name="viewport" content="width=device-width, initial-scale=1"/>
  <title>${bizName} — Website Concept Preview</title>
  <style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body {
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif;
      background: ${p.bg};
      color: ${p.text};
      line-height: 1.55;
      -webkit-font-smoothing: antialiased;
    }
    .concept-banner {
      background: #0F172A;
      color: #F8FAFC;
      font-size: 12px;
      padding: 10px 20px;
      display: flex;
      flex-wrap: wrap;
      justify-content: space-between;
      align-items: center;
      gap: 8px;
    }
    .banner-contacts { color: #94A3B8; }
    .wrap { max-width: 1080px; margin: 0 auto; padding: 0 24px; }
    header.nav {
      background: ${p.surface};
      border-bottom: 1px solid rgba(15, 23, 42, 0.08);
      padding: 16px 0;
    }
    .nav-inner {
      display: flex;
      justify-content: space-between;
      align-items: center;
      gap: 16px;
      flex-wrap: wrap;
    }
    .brand {
      font-size: 20px;
      font-weight: 800;
      letter-spacing: -0.02em;
      color: ${p.primary};
      display: flex;
      align-items: center;
      gap: 10px;
    }
    .brand-dot {
      width: 12px;
      height: 12px;
      border-radius: 999px;
      background: ${p.accent};
      display: inline-block;
    }
    .nav-cta {
      background: ${p.primary};
      color: #FFFFFF;
      padding: 10px 18px;
      border-radius: 999px;
      font-size: 13px;
      font-weight: 700;
      text-decoration: none;
    }
    .hero {
      padding: 52px 0 40px;
      background: linear-gradient(135deg, ${p.surface} 0%, ${p.bg} 100%);
    }
    .hero-grid {
      display: grid;
      grid-template-columns: 1.25fr 0.75fr;
      gap: 32px;
      align-items: center;
    }
    .pill {
      display: inline-block;
      background: rgba(15, 23, 42, 0.06);
      color: ${p.primary};
      font-size: 12px;
      font-weight: 700;
      padding: 6px 14px;
      border-radius: 999px;
      margin-bottom: 16px;
    }
    h1 {
      font-size: 36px;
      line-height: 1.15;
      letter-spacing: -0.03em;
      margin-bottom: 16px;
      color: ${p.text};
    }
    .sub {
      font-size: 16px;
      color: #475569;
      margin-bottom: 24px;
      max-width: 560px;
    }
    .btn-row { display: flex; flex-wrap: wrap; gap: 12px; }
    .btn-primary {
      background: ${p.primary};
      color: #FFFFFF;
      padding: 13px 24px;
      border-radius: 12px;
      font-weight: 700;
      font-size: 14px;
      text-decoration: none;
      display: inline-block;
    }
    .btn-ghost {
      background: ${p.surface};
      color: ${p.primary};
      border: 1.5px solid ${p.primary};
      padding: 12px 20px;
      border-radius: 12px;
      font-weight: 700;
      font-size: 14px;
      text-decoration: none;
      display: inline-block;
    }
    .hero-card {
      background: ${p.primary};
      color: #FFFFFF;
      border-radius: 20px;
      padding: 26px;
      box-shadow: 0 20px 40px rgba(15, 23, 42, 0.14);
    }
    .hero-card-tag {
      font-size: 11px;
      text-transform: uppercase;
      letter-spacing: 0.08em;
      opacity: 0.8;
      margin-bottom: 10px;
    }
    .hero-card h2 { font-size: 20px; margin-bottom: 14px; }
    .slot-list { display: grid; gap: 10px; margin-top: 14px; }
    .slot {
      background: rgba(255, 255, 255, 0.14);
      border-radius: 10px;
      padding: 10px 12px;
      font-size: 13px;
      display: flex;
      justify-content: space-between;
    }
    .section { padding: 38px 0; }
    .section-head { margin-bottom: 22px; }
    .section-head small {
      color: ${p.primary};
      font-weight: 700;
      text-transform: uppercase;
      letter-spacing: 0.08em;
      font-size: 11px;
    }
    .section-head h2 { font-size: 26px; margin-top: 4px; letter-spacing: -0.02em; }
    .cards {
      display: grid;
      grid-template-columns: repeat(3, 1fr);
      gap: 18px;
    }
    .card {
      background: ${p.surface};
      border: 1px solid rgba(15, 23, 42, 0.08);
      border-radius: 16px;
      padding: 22px;
      box-shadow: 0 4px 14px rgba(15, 23, 42, 0.04);
    }
    .card-top {
      display: flex;
      justify-content: space-between;
      align-items: center;
      margin-bottom: 12px;
    }
    .card-num { font-size: 12px; font-weight: 800; color: ${p.accent}; }
    .price {
      background: ${p.bg};
      color: ${p.primary};
      font-weight: 800;
      font-size: 13px;
      padding: 4px 10px;
      border-radius: 999px;
    }
    .card h3 { font-size: 17px; margin-bottom: 8px; }
    .card p { font-size: 14px; color: #475569; }
    .quote-box {
      background: ${p.surface};
      border-left: 4px solid ${p.accent};
      border-radius: 14px;
      padding: 22px 24px;
      font-size: 15px;
      color: #334155;
      margin-top: 12px;
    }
    .cta-panel {
      background: ${p.primary};
      color: #FFFFFF;
      border-radius: 20px;
      padding: 32px 28px;
      display: flex;
      justify-content: space-between;
      align-items: center;
      gap: 20px;
      flex-wrap: wrap;
    }
    .cta-panel h2 { font-size: 24px; margin-bottom: 6px; }
    .cta-panel p { opacity: 0.9; font-size: 14px; max-width: 520px; }
    .cta-white {
      background: #FFFFFF;
      color: ${p.primary};
      padding: 13px 22px;
      border-radius: 12px;
      font-weight: 800;
      font-size: 14px;
      text-decoration: none;
    }
    footer {
      padding: 26px 0 36px;
      font-size: 13px;
      color: #64748B;
      display: flex;
      justify-content: space-between;
      flex-wrap: wrap;
      gap: 12px;
    }
    @media (max-width: 760px) {
      .hero-grid, .cards { grid-template-columns: 1fr; }
      h1 { font-size: 28px; }
      .hero { padding: 30px 0 24px; }
    }
  </style>
</head>
<body>
  ${bannerHtml}
  <header class="nav">
    <div class="wrap nav-inner">
      <div class="brand"><span class="brand-dot"></span><span>${bizName}</span></div>
      <a class="nav-cta" href="${safeBookHref}">${escapeHtml(preset.ctaLabel)}</a>
    </div>
  </header>

  <section class="hero">
    <div class="wrap hero-grid">
      <div>
        ${ratingBadge}
        <h1>${escapeHtml(copy.heroHeadline)}</h1>
        <p class="sub">${escapeHtml(copy.heroSubheadline)}</p>
        <div class="btn-row">
          <a class="btn-primary" href="${safeBookHref}">${escapeHtml(preset.ctaLabel)}</a>
          <a class="btn-ghost" href="#services">View Services &amp; Rates</a>
        </div>
      </div>
      <div class="hero-card">
        <div class="hero-card-tag">${escapeHtml(copy.tagline)}</div>
        <h2>Quick Online Booking</h2>
        <p style="font-size:13px;opacity:0.9;">Instant confirmation via SMS, WhatsApp, or Messenger.</p>
        <div class="slot-list">
          <div class="slot"><span>Location</span><strong>${cityText}</strong></div>
          <div class="slot"><span>Open Hours</span><strong>Mon–Sun &middot; 9AM–8PM</strong></div>
          <div class="slot"><span>Direct Hotline</span><strong>${phoneText}</strong></div>
        </div>
      </div>
    </div>
  </section>

  <section class="section" id="services">
    <div class="wrap">
      <div class="section-head">
        <small>Popular Offerings</small>
        <h2>Clear Services &amp; Transparent Pricing</h2>
      </div>
      <div class="cards">
        ${serviceCardsHtml}
      </div>
      <div class="quote-box">
        ${escapeHtml(copy.testimonialQuote)} — <strong>Local Customer, ${cityText}</strong>
      </div>
    </div>
  </section>

  <section class="section" id="book">
    <div class="wrap">
      <div class="cta-panel">
        <div>
          <h2>${escapeHtml(copy.ctaTitle)}</h2>
          <p>${escapeHtml(copy.ctaSubtext)}</p>
        </div>
        <a class="cta-white" href="${safeBookHref}">${escapeHtml(preset.ctaLabel)} &rarr;</a>
      </div>
    </div>
  </section>

  <footer class="wrap">
    <div><strong>${bizName}</strong> &middot; ${addressText}</div>
    <div>Contact: ${phoneText}</div>
  </footer>
</body>
</html>`;

  return {
    source,
    html,
    fileName: slugifyFileName(lead.name),
  };
}
