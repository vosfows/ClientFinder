export function scoreLead({ lead = {}, auditResult = {} }) {
  const findings = [];
  const status = auditResult.websiteStatus || 'missing';
  const extracted = auditResult.extractedContacts || {};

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

  // 1. Base Opportunity Score (Web Presence Gap)
  let baseScore = 0;
  let needsManualCheck = false;

  if (status === 'missing') {
    baseScore = 65;
    findings.push({
      code: 'missing_website',
      label: 'No website listed (missing web presence)',
      points: 65,
      safe_for_outreach: true,
    });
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

  // 3. Vitality & Contactability Modifier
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
    }
  } else if (hasContact) {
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

  const finalScore = Math.max(0, Math.min(100, baseScore + vitality + contactPenalty));
  const tier = finalScore >= 65 ? 'Hot' : finalScore >= 35 ? 'Warm' : 'Skip';

  return {
    score: finalScore,
    tier,
    needs_manual_check: needsManualCheck,
    audit_findings: findings,
  };
}
