const PAGESPEED_FINDING_CODES = new Set([
  'poor_mobile_pagespeed',
  'moderate_mobile_pagespeed',
  'poor_seo_pagespeed',
]);

const LIVE_DEFECT_FINDING_CODES = new Set([
  'non_https',
  'no_mobile_viewport',
  'free_subdomain',
  'stale_copyright',
  'missing_niche_cta',
  'broken_contact_link',
  'missing_pricing',
  'slow_load',
]);

const DISQUALIFIER_FINDING_CODES = new Set(['closed_permanently', 'low_rating_disqualified']);

export function buildPageSpeedFindings(mobileScore, seoScore) {
  const findings = [];
  let points = 0;

  const mob = mobileScore != null && Number.isFinite(Number(mobileScore)) ? Math.round(Number(mobileScore)) : null;
  const seo = seoScore != null && Number.isFinite(Number(seoScore)) ? Math.round(Number(seoScore)) : null;

  if (mob !== null) {
    if (mob < 50) {
      points += 15;
      findings.push({
        code: 'poor_mobile_pagespeed',
        label: `Poor mobile speed (${mob}/100 on Google PageSpeed)`,
        points: 15,
        safe_for_outreach: true,
      });
    } else if (mob < 70) {
      points += 8;
      findings.push({
        code: 'moderate_mobile_pagespeed',
        label: `Below-average mobile speed (${mob}/100 on Google PageSpeed)`,
        points: 8,
        safe_for_outreach: true,
      });
    }
  }

  if (seo !== null && seo < 70) {
    points += 8;
    findings.push({
      code: 'poor_seo_pagespeed',
      label: `SEO needs improvement (${seo}/100 on Google PageSpeed)`,
      points: 8,
      safe_for_outreach: true,
    });
  }

  return { findings, points };
}

export function mergePageSpeedFindings({ lead = {}, mobileScore = null, seoScore = null }) {
  const existing = Array.isArray(lead.audit_findings) ? lead.audit_findings : [];
  const kept = existing.filter((f) => !PAGESPEED_FINDING_CODES.has(f.code));

  const businessStatus = String(lead.business_status || '').toUpperCase();
  const rating = lead.rating != null ? Number(lead.rating) : null;
  const reviews = lead.review_count != null ? Number(lead.review_count) : null;
  const isDisqualified =
    businessStatus === 'CLOSED_PERMANENTLY' ||
    (rating !== null && reviews !== null && rating < 3.2 && reviews >= 10) ||
    kept.some((f) => DISQUALIFIER_FINDING_CODES.has(f.code));

  if (isDisqualified) {
    return {
      score: 0,
      tier: 'Skip',
      audit_findings: kept,
    };
  }

  let liveDefectPts = 0;
  let otherPts = 0;
  let hasNoContactFinding = false;
  let hasVitalityFinding = false;
  for (const f of kept) {
    const pts = Number(f.points || 0);
    if (f.code === 'no_contact_channel') hasNoContactFinding = true;
    if (f.code === 'high_vitality' || f.code === 'recently_opened') hasVitalityFinding = true;
    if (LIVE_DEFECT_FINDING_CODES.has(f.code)) {
      liveDefectPts += pts;
    } else {
      otherPts += pts;
    }
  }

  // Mirror scoreLead()'s neutral +5 vitality for unrated reachable non-intent leads
  const isActivelyLooking = lead.lead_intent === 'actively_looking';
  const unratedNeutralVitality =
    !hasVitalityFinding && (rating === null || reviews === null) && !hasNoContactFinding && !isActivelyLooking ? 5 : 0;
  const uncappedBaseScore = Math.min(80, liveDefectPts) + otherPts + unratedNeutralVitality;

  const ps = buildPageSpeedFindings(mobileScore, seoScore);
  const nextScore = Math.max(0, Math.min(100, Math.round(uncappedBaseScore + ps.points)));
  const nextTier = nextScore >= 65 ? 'Hot' : nextScore >= 35 ? 'Warm' : 'Skip';

  return {
    score: nextScore,
    tier: nextTier,
    audit_findings: [...kept, ...ps.findings],
  };
}

export function scoreLead({ lead = {}, auditResult = {} }) {
  const findings = [];
  const status = auditResult.websiteStatus || 'missing';
  const extracted = auditResult.extractedContacts || {};
  const isActivelyLooking = lead.lead_intent === 'actively_looking';

  // Check disqualifiers first (permanently closed or poor rating with >= 10 reviews)
  const businessStatus = String(lead.business_status || '').toUpperCase();
  const rating = lead.rating != null ? Number(lead.rating) : null;
  const reviews = lead.review_count != null ? Number(lead.review_count) : null;

  if (businessStatus === 'CLOSED_PERMANENTLY') {
    return {
      score: 0,
      tier: 'Skip',
      needs_manual_check: false,
      audit_findings: [
        { code: 'closed_permanently', label: 'Business marked permanently closed', points: 0, safe_for_outreach: false },
      ],
    };
  }

  if (rating !== null && reviews !== null && rating < 3.2 && reviews >= 10) {
    return {
      score: 0,
      tier: 'Skip',
      needs_manual_check: false,
      audit_findings: [
        {
          code: 'low_rating_disqualified',
          label: `Low rating (${rating.toFixed(1)}★ from ${reviews} reviews)`,
          points: 0,
          safe_for_outreach: false,
        },
      ],
    };
  }

  // 1. Base Opportunity Score (Web Presence Gap or Active Web Intent)
  let baseScore = 0;
  let intentPts = 0;
  let needsManualCheck = false;

  if (isActivelyLooking) {
    intentPts = 30;
    findings.push({
      code: 'actively_looking',
      label: 'Actively looking for a web/CRM developer',
      points: 30,
      safe_for_outreach: true,
    });
  }

  if (status === 'missing') {
    if (isActivelyLooking) {
      // Third-party listing host (e.g., Reddit/LinkedIn/JobStreet/FB) intentionally has website_url=null;
      // do not falsely claim the prospect lacks a company website
      baseScore = 35;
      findings.push({
        code: 'intent_source_review',
        label: 'Public web request found — verify scope via source link before pitching',
        points: 35,
        safe_for_outreach: false,
      });
    } else {
      baseScore = 65;
      findings.push({
        code: 'missing_website',
        label: 'No website listed (missing web presence)',
        points: 65,
        safe_for_outreach: true,
      });
    }
  } else if (status === 'social_only') {
    baseScore = 60;
    findings.push({
      code: 'social_only',
      label: 'Only links to a social media page (no owned website)',
      points: 60,
      safe_for_outreach: true,
    });
  } else if (status === 'unreachable') {
    baseScore = 60;
    const detail = auditResult.httpStatus
      ? `Website returned HTTP ${auditResult.httpStatus}`
      : auditResult.sslErrorFallback
        ? 'Website has an SSL error and could not be reached'
        : 'Website is unreachable or timed out';
    findings.push({
      code: 'unreachable_website',
      label: detail,
      points: 60,
      safe_for_outreach: true,
    });
  } else if (status === 'audit_blocked') {
    baseScore = 0;
    needsManualCheck = true;
    findings.push({
      code: 'audit_blocked',
      label: 'Manual check needed (site blocked automated check)',
      points: 0,
      safe_for_outreach: false,
    });
  } else if (status === 'live') {
    if (auditResult.isPdfOrFileOnly) {
      baseScore = 60;
      findings.push({
        code: 'pdf_only_site',
        label: 'Website links directly to a PDF/file instead of a mobile-friendly site',
        points: 60,
        safe_for_outreach: true,
      });
    } else {
      let livePts = 0;
      if (!auditResult.isHttps || auditResult.sslErrorFallback) {
        livePts += 25;
        findings.push({
          code: 'non_https',
          label: auditResult.sslErrorFallback
            ? 'SSL certificate invalid (only loads over insecure HTTP)'
            : 'Website is not secured with HTTPS',
          points: 25,
          safe_for_outreach: true,
        });
      }
      if (auditResult.inspection && !auditResult.inspection.hasViewport) {
        livePts += 25;
        findings.push({
          code: 'no_mobile_viewport',
          label: 'Site is not optimized for mobile screens (missing viewport)',
          points: 25,
          safe_for_outreach: true,
        });
      }
      if (auditResult.isFreeSubdomain || auditResult.inspection?.isStaleCopyright) {
        livePts += 20;
        const msg = auditResult.isFreeSubdomain
          ? 'Uses a free starter subdomain instead of a custom business domain'
          : `Website appears outdated (copyright ${auditResult.inspection.copyrightYear})`;
        findings.push({
          code: auditResult.isFreeSubdomain ? 'free_subdomain' : 'stale_copyright',
          label: msg,
          points: 20,
          safe_for_outreach: true,
        });
      }
      if (auditResult.inspection && !auditResult.inspection.hasNicheCta) {
        livePts += 15;
        findings.push({
          code: 'missing_niche_cta',
          label: 'No clear online booking, ordering, or inquiry call-to-action found',
          points: 15,
          safe_for_outreach: true,
        });
      }
      if (auditResult.contactLinkBroken) {
        livePts += 15;
        findings.push({
          code: 'broken_contact_link',
          label: `Broken contact page link (HTTP ${auditResult.contactHttpStatus || 404})`,
          points: 15,
          safe_for_outreach: true,
        });
      }
      if (auditResult.inspection && auditResult.inspection.hasPricing === false) {
        livePts += 8;
        findings.push({
          code: 'missing_pricing',
          label: 'No visible service pricing or rates listed on homepage',
          points: 8,
          safe_for_outreach: true,
        });
      }
      if (auditResult.loadTimeMs != null && auditResult.loadTimeMs > 3500) {
        livePts += 10;
        findings.push({
          code: 'slow_load',
          label: `Slow server response (${(auditResult.loadTimeMs / 1000).toFixed(1)}s)`,
          points: 10,
          safe_for_outreach: true,
        });
      }
      baseScore = Math.min(80, livePts);
    }
  }

  // Verified Google PageSpeed findings (applied consistently on live non-PDF and audit_blocked sites)
  let pagespeedPts = 0;
  const pagespeedEligible = (status === 'live' && !auditResult.isPdfOrFileOnly) || status === 'audit_blocked';
  if (pagespeedEligible && (lead.pagespeed_mobile != null || lead.pagespeed_seo != null)) {
    const ps = buildPageSpeedFindings(lead.pagespeed_mobile, lead.pagespeed_seo);
    pagespeedPts = ps.points;
    findings.push(...ps.findings);
  }

  // 2. Contactability check
  const hasContact = Boolean(
    lead.phone_raw ||
      lead.phone_normalized ||
      lead.email ||
      lead.facebook_url ||
      lead.instagram_url ||
      extracted.email ||
      extracted.phoneRaw ||
      extracted.facebookUrl ||
      extracted.instagramUrl
  );

  // 3. Vitality & Newly Opened Modifier
  let vitality = 0;
  if (rating !== null && reviews !== null) {
    if (rating >= 4.0 && reviews >= 50) {
      vitality = 20;
      findings.push({
        code: 'high_vitality',
        label: `Strong reputation (${rating.toFixed(1)}★ from ${reviews} reviews)`,
        points: 20,
        safe_for_outreach: true,
      });
    } else if (rating >= 4.0 && reviews >= 20) {
      vitality = 15;
      findings.push({
        code: 'high_vitality',
        label: `Active business (${rating.toFixed(1)}★ from ${reviews} reviews)`,
        points: 15,
        safe_for_outreach: true,
      });
    } else if (rating >= 3.8 && reviews >= 5) {
      vitality = 10;
      findings.push({
        code: 'high_vitality',
        label: `Established rating (${rating.toFixed(1)}★ from ${reviews} reviews)`,
        points: 10,
        safe_for_outreach: true,
      });
    } else if (rating >= 4.2 && reviews >= 1 && reviews <= 4) {
      vitality = 10;
      findings.push({
        code: 'recently_opened',
        label: `Recently opened / emerging business (${rating.toFixed(1)}★ from ${reviews} reviews)`,
        points: 10,
        safe_for_outreach: true,
      });
    }
  } else if (hasContact && !isActivelyLooking) {
    // Unrated providers (OpenStreetMap / manual without rating) get neutral +5 when reachable
    vitality = 5;
  }

  let contactPenalty = 0;
  if (!hasContact) {
    contactPenalty = -10;
    findings.push({
      code: 'no_contact_channel',
      label: 'No phone, email, or social link found yet (needs quick manual lookup)',
      points: -10,
      safe_for_outreach: false,
    });
  }

  const finalScore = Math.max(0, Math.min(100, baseScore + intentPts + pagespeedPts + vitality + contactPenalty));
  const tier = finalScore >= 65 ? 'Hot' : finalScore >= 35 ? 'Warm' : 'Skip';

  return {
    score: finalScore,
    tier,
    needs_manual_check: needsManualCheck,
    audit_findings: findings,
  };
}
