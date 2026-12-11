import { createSettingsRepo, currentYearMonth } from '../db/settings-repo.js';
import { createCampaignsRepo } from '../db/campaigns-repo.js';
import { createLeadsRepo } from '../db/leads-repo.js';
import { auditWebsite } from '../audit/site-auditor.js';
import { scoreLead } from '../audit/scorer.js';
import { resolveProvider, getProviderAdapter } from '../providers/index.js';

function hasPositiveRating(candidate) {
  return (
    (candidate.rating != null && Number.isFinite(Number(candidate.rating)) && Number(candidate.rating) > 0) ||
    (candidate.review_count != null && Number.isFinite(Number(candidate.review_count)) && Number(candidate.review_count) > 0)
  );
}

function passesCampaignFilters(candidate, campaign, provider) {
  if (provider === 'serper_web' && !campaign.rated_only) {
    return true;
  }
  if (provider === 'openstreetmap' && !campaign.rated_only) {
    if (candidate.rating == null && candidate.review_count == null) {
      // Unrated OpenStreetMap listings pass rating filters so Day-1 zero-card mode works
      return true;
    }
  }
  if (campaign.rated_only && !hasPositiveRating(candidate)) {
    return false;
  }
  if (campaign.min_rating > 0) {
    const ratingNum = candidate.rating == null ? NaN : Number(candidate.rating);
    if (!Number.isFinite(ratingNum) || ratingNum < campaign.min_rating) {
      return false;
    }
  }
  if (campaign.min_reviews > 0) {
    const reviewNum = candidate.review_count == null ? NaN : Number(candidate.review_count);
    if (!Number.isFinite(reviewNum) || reviewNum < campaign.min_reviews) {
      return false;
    }
  }
  return true;
}

export async function runCampaign({
  campaignId,
  db,
  fetchImpl = globalThis.fetch,
  auditImpl = auditWebsite,
  nowIso = new Date().toISOString(),
}) {
  const settingsRepo = createSettingsRepo(db);
  const campaignsRepo = createCampaignsRepo(db);
  const leadsRepo = createLeadsRepo(db);

  const campaign = campaignsRepo.getCampaign(campaignId);
  if (!campaign) {
    throw new Error(`Campaign ${campaignId} not found`);
  }

  const startedAt = nowIso;
  const yearMonth = currentYearMonth(nowIso);
  const settings = settingsRepo.getSettings();
  const provider = resolveProvider(campaign.provider, settings);
  const adapter = getProviderAdapter(provider);

  if (campaign.status === 'exhausted' || campaign.location_index >= campaign.locations.length) {
    return {
      campaignId: campaign.id,
      campaignName: campaign.name,
      provider,
      status: 'exhausted',
      added: 0,
      enriched: 0,
      skipped: 0,
      hotCount: 0,
      apiCallsUsed: 0,
      errors: [],
    };
  }

  if (campaign.rated_only && (provider === 'openstreetmap' || provider === 'serper_web')) {
    const errorMsg =
      provider === 'serper_web'
        ? 'Rated stores only applies to Google Maps campaigns (Serper Maps or Google Places), not Web Intent search.'
        : 'Rated stores only requires Serper.dev or Google Places API — OpenStreetMap listings do not include ratings or reviews.';
    campaignsRepo.recordRun({
      campaign_id: campaign.id,
      provider,
      status: 'error',
      added_count: 0,
      enriched_count: 0,
      skipped_count: 0,
      hot_count: 0,
      api_calls_used: 0,
      error_message: errorMsg,
      started_at: startedAt,
      finished_at: new Date().toISOString(),
    });
    return {
      campaignId: campaign.id,
      campaignName: campaign.name,
      provider,
      status: 'error',
      added: 0,
      enriched: 0,
      skipped: 0,
      hotCount: 0,
      apiCallsUsed: 0,
      errors: [errorMsg],
    };
  }

  let locIdx = campaign.location_index;
  let pageOffset = campaign.page_offset;
  let added = 0;
  let enriched = 0;
  let skipped = 0;
  let hotCount = 0;
  let apiCallsUsed = 0;
  let status = 'completed';
  const errors = [];

  const maxResultsPerRun = Math.max(1, campaign.max_results_per_run || 20);
  const maxApiCallsPerRun = Math.max(1, campaign.max_api_calls_per_run || 3);
  const quotaProvider = provider === 'serper_web' ? 'serper' : provider;
  const apiKey =
    provider === 'serper' || provider === 'serper_web'
      ? settings.serper_api_key
      : provider === 'google_places'
        ? settings.google_places_api_key
        : null;

  let iterations = 0;
  const maxIterations = Math.max(maxApiCallsPerRun * 2, campaign.locations.length + 2);

  while (added + enriched < maxResultsPerRun && locIdx < campaign.locations.length && iterations < maxIterations) {
    iterations++;

    if (provider !== 'openstreetmap') {
      if (apiCallsUsed >= maxApiCallsPerRun) break;
      if (!settingsRepo.isQuotaAvailable(quotaProvider, 1, yearMonth)) {
        status = 'quota_reached';
        break;
      }
    }

    const location = campaign.locations[locIdx];
    const remainingCap =
      provider === 'google_places'
        ? Math.max(
            1,
            Math.min(
              3,
              maxApiCallsPerRun - apiCallsUsed,
              settingsRepo.getQuotaCap('google_places', settings) - settingsRepo.getMonthlyUsage('google_places', yearMonth)
            )
          )
        : 1;

    let result;
    try {
      result = await adapter({
        niche: campaign.niche,
        location,
        intentQuery: campaign.intent_query || '',
        pageOffset,
        maxResults: maxResultsPerRun - (added + enriched),
        maxPages: remainingCap,
        apiKey,
        campaignsRepo,
        fetchImpl,
        nowIso,
      });
    } catch (err) {
      errors.push(`${location}: ${err.message}`);
      status = added + enriched > 0 ? 'completed' : 'error';
      break;
    }

    if (result.apiCallsUsed > 0) {
      apiCallsUsed += result.apiCallsUsed;
      settingsRepo.incrementUsage(quotaProvider, result.apiCallsUsed, yearMonth);
    }
    if (result.partialError) {
      errors.push(`${location}: ${result.partialError}`);
    }

    // Process every lead returned on an already-fetched page so paid results are never discarded
    for (const candidate of result.leads || []) {
      if (!passesCampaignFilters(candidate, campaign, provider)) {
        skipped++;
        continue;
      }

      const upsert = leadsRepo.upsertOrEnrichLead({ ...candidate, campaign_id: campaign.id }, nowIso);
      if (upsert.action === 'skipped') {
        skipped++;
        continue;
      }
      if (upsert.action === 'added') added++;
      if (upsert.action === 'enriched') enriched++;

      if (upsert.needsReaudit) {
        const auditResult = await auditImpl({
          websiteUrl: upsert.lead.website_url,
          niche: upsert.lead.niche,
          fetchImpl,
        });
        const scored = scoreLead({ lead: upsert.lead, auditResult });
        const updatedLead = leadsRepo.saveAuditResult(
          upsert.lead.id,
          {
            website_status: auditResult.websiteStatus,
            final_url: auditResult.finalUrl,
            http_status: auditResult.httpStatus,
            load_time_ms: auditResult.loadTimeMs,
            score: scored.score,
            tier: scored.tier,
            needs_manual_check: scored.needs_manual_check,
            audit_findings: scored.audit_findings,
            extracted_contacts: auditResult.extractedContacts,
          },
          nowIso
        );
        if (updatedLead?.tier === 'Hot') hotCount++;
      }
    }

    if (result.hasMoreInLocation) {
      pageOffset = result.nextPageOffset;
    } else {
      locIdx++;
      pageOffset = 0;
    }

    if (provider !== 'openstreetmap' && apiCallsUsed >= maxApiCallsPerRun) {
      break;
    }
  }

  let nextCampaignStatus = 'active';
  if (locIdx >= campaign.locations.length) {
    nextCampaignStatus = 'exhausted';
    if (status === 'completed') status = 'exhausted';
  }

  campaignsRepo.advanceCursor(campaign.id, {
    locationIndex: locIdx,
    pageOffset,
    status: nextCampaignStatus,
    lastRunAt: nowIso,
  });

  const finishedAt = new Date().toISOString();
  campaignsRepo.recordRun({
    campaign_id: campaign.id,
    provider,
    status,
    added_count: added,
    enriched_count: enriched,
    skipped_count: skipped,
    hot_count: hotCount,
    api_calls_used: apiCallsUsed,
    error_message: errors.length ? errors.join('; ') : null,
    started_at: startedAt,
    finished_at: finishedAt,
  });

  return {
    campaignId: campaign.id,
    campaignName: campaign.name,
    provider,
    status,
    added,
    enriched,
    skipped,
    hotCount,
    apiCallsUsed,
    errors,
  };
}

export async function runAllScheduledCampaigns({
  db,
  fetchImpl = globalThis.fetch,
  auditImpl = auditWebsite,
  nowIso = new Date().toISOString(),
}) {
  const campaignsRepo = createCampaignsRepo(db);
  const scheduled = campaignsRepo
    .listCampaigns()
    .filter((c) => c.schedule_enabled && c.status !== 'exhausted');

  const runs = [];
  const totals = { added: 0, enriched: 0, skipped: 0, hotCount: 0, apiCallsUsed: 0 };

  for (const campaign of scheduled) {
    const res = await runCampaign({ campaignId: campaign.id, db, fetchImpl, auditImpl, nowIso });
    runs.push(res);
    totals.added += res.added;
    totals.enriched += res.enriched;
    totals.skipped += res.skipped;
    totals.hotCount += res.hotCount;
    totals.apiCallsUsed += res.apiCallsUsed;
  }

  return { runs, totals };
}
