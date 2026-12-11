import { createSettingsRepo } from '../db/settings-repo.js';
import { createLeadsRepo } from '../db/leads-repo.js';
import { verifyDeliverableEmail } from '../email/email-verifier.js';
import { sendEmail } from '../email/smtp-client.js';
import { checkLeadReplies } from '../email/imap-client.js';
import { generateOutreachPitches } from '../outreach/pitch-generator.js';

const activeCycles = new WeakSet();
const BLOCKED_SEND_STAGES = new Set(['Replied', 'Call Booked', 'Won', 'Lost', 'Skip']);

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function buildThreadSubject(rawSubject) {
  const clean = String(rawSubject || 'Quick website idea').trim();
  return /^re:/i.test(clean) ? clean : `Re: ${clean}`;
}

async function ensureDraftsForLead({ lead, settings, leadsRepo, fetchImpl, nowIso }) {
  const existing = lead.outreach_drafts || null;
  if (existing && existing.email_subject && existing.email_body && existing.followup_1_body && existing.followup_2_body) {
    return existing;
  }
  const drafts = await generateOutreachPitches({
    lead,
    sender: settings,
    language: existing?.language || settings.default_language || 'english',
    settings,
    fetchImpl,
  });
  // Preserve any custom user-edited initial email if already present
  const merged = existing
    ? {
        ...drafts,
        dm: existing.dm || drafts.dm,
        whatsapp: existing.whatsapp || drafts.whatsapp,
        email_subject: existing.email_subject || drafts.email_subject,
        email_body: existing.email_body || drafts.email_body,
        followup_1_body: existing.followup_1_body || drafts.followup_1_body,
        followup_2_body: existing.followup_2_body || drafts.followup_2_body,
      }
    : drafts;
  leadsRepo.saveOutreachDrafts(lead.id, merged, nowIso);
  return merged;
}

export async function sendDirectLeadEmail({
  leadId,
  db,
  sequenceStep = 0,
  smtpSendImpl = sendEmail,
  resolveMxImpl,
  fetchImpl = globalThis.fetch,
  nowIso = new Date().toISOString(),
}) {
  const settingsRepo = createSettingsRepo(db);
  const leadsRepo = createLeadsRepo(db);
  const settings = settingsRepo.getSettings();
  const mailConfig = settingsRepo.getResolvedMailConfig(settings);

  if (!mailConfig.smtpConfigured) {
    throw new Error('SMTP email credentials are not configured in Settings');
  }

  const lead = leadsRepo.getLead(leadId);
  if (!lead) throw new Error('Lead not found');
  if (lead.do_not_contact) {
    throw new Error('Lead has opted out (Do Not Contact) — email sending is blocked');
  }
  if (BLOCKED_SEND_STAGES.has(lead.stage)) {
    throw new Error(`Lead is already in ${lead.stage} stage — automated/sequence email sending is stopped`);
  }
  if (!lead.email) {
    throw new Error('Lead has no email address');
  }
  const stepNum = Number(sequenceStep || 0);
  if (![0, 1, 2].includes(stepNum)) {
    throw new Error('Sequence step must be 0, 1, or 2');
  }
  if (leadsRepo.hasSentSequenceStep(lead.id, stepNum)) {
    throw new Error(`Email step #${stepNum} was already sent to this lead`);
  }

  const today = String(nowIso).slice(0, 10);
  const dailyUsed = leadsRepo.getDailySentCount(today);
  if (dailyUsed >= mailConfig.dailyEmailCap) {
    throw new Error(`Daily email safety cap reached (${dailyUsed}/${mailConfig.dailyEmailCap})`);
  }

  const mxCheck = await verifyDeliverableEmail(lead.email, resolveMxImpl ? { resolveMxImpl } : {});
  if (!mxCheck.ok) {
    throw new Error(`Email blocked by deliverability check: ${mxCheck.reason}`);
  }

  const drafts = await ensureDraftsForLead({ lead, settings, leadsRepo, fetchImpl, nowIso });
  const isFollowup = Number(sequenceStep) > 0;
  const subject = isFollowup
    ? buildThreadSubject(lead.email_thread_subject || drafts.email_subject)
    : drafts.email_subject;
  const body =
    sequenceStep === 1
      ? drafts.followup_1_body
      : sequenceStep === 2
        ? drafts.followup_2_body
        : drafts.email_body;

  try {
    const { messageId } = await smtpSendImpl({
      config: mailConfig,
      to: lead.email,
      fromName: mailConfig.fromName,
      fromEmail: mailConfig.fromEmail,
      replyTo: mailConfig.fromEmail,
      subject,
      body,
      inReplyTo: isFollowup ? lead.email_message_id : null,
      references: isFollowup ? lead.email_message_id : null,
    });

    const updated = leadsRepo.recordEmailSent({
      leadId: lead.id,
      sequenceStep,
      toEmail: lead.email,
      subject,
      messageId,
      status: 'sent',
      nowIso,
    });
    return { ok: true, lead: updated, messageId };
  } catch (err) {
    leadsRepo.recordEmailSent({
      leadId: lead.id,
      sequenceStep,
      toEmail: lead.email,
      subject,
      status: 'failed',
      errorMessage: err.message,
      nowIso,
    });
    throw err;
  }
}

export async function runFollowupCycle({
  db,
  smtpSendImpl = sendEmail,
  imapCheckImpl = checkLeadReplies,
  resolveMxImpl,
  fetchImpl = globalThis.fetch,
  nowIso = new Date().toISOString(),
  skipDelay = false,
}) {
  const settingsRepo = createSettingsRepo(db);
  const leadsRepo = createLeadsRepo(db);
  const settings = settingsRepo.getSettings();
  const mailConfig = settingsRepo.getResolvedMailConfig(settings);
  const today = String(nowIso).slice(0, 10);

  const summary = {
    status: 'completed',
    repliesDetected: 0,
    optOutsDetected: 0,
    followupsSent: 0,
    initialsSent: 0,
    skipped: 0,
    dailyUsed: leadsRepo.getDailySentCount(today),
    dailyCap: mailConfig.dailyEmailCap,
    errors: [],
  };

  if (activeCycles.has(db)) {
    summary.status = 'busy';
    summary.errors.push('A follow-up & inbox check cycle is already running.');
    return summary;
  }
  activeCycles.add(db);
  try {
    return await executeFollowupCycle({
      db,
      settingsRepo,
      leadsRepo,
      settings,
      mailConfig,
      summary,
      smtpSendImpl,
      imapCheckImpl,
      resolveMxImpl,
      fetchImpl,
      nowIso,
      skipDelay,
    });
  } finally {
    activeCycles.delete(db);
  }
}

async function executeFollowupCycle({
  db,
  settingsRepo,
  leadsRepo,
  settings,
  mailConfig,
  summary,
  smtpSendImpl,
  imapCheckImpl,
  resolveMxImpl,
  fetchImpl,
  nowIso,
  skipDelay,
}) {

  if (!mailConfig.smtpConfigured) {
    summary.status = 'smtp_required';
    summary.errors.push('Configure Gmail SMTP credentials in Settings before running automated follow-ups.');
    return summary;
  }

  // Mandatory IMAP fail-safe gate: never send automated follow-ups without reply/opt-out check
  if (!mailConfig.imapConfigured) {
    summary.status = 'imap_required';
    summary.errors.push('Configure IMAP host/credentials in Settings so replies and opt-outs can be checked before follow-ups.');
    return summary;
  }

  const activeLeads = leadsRepo.listActiveEmailLeads();
  if (activeLeads.length > 0) {
    try {
      const oldestTs = activeLeads
        .map((l) => Date.parse(l.contacted_at || l.last_emailed_at || nowIso))
        .filter((t) => Number.isFinite(t));
      const sinceMs = oldestTs.length ? Math.min(...oldestTs) - 86_400_000 : Date.parse(nowIso) - 30 * 86_400_000;
      const detected = await imapCheckImpl({
        config: mailConfig,
        leadsToCheck: activeLeads,
        sinceDate: new Date(sinceMs),
      });

      for (const [leadId, hit] of detected.entries()) {
        if (hit.type === 'opt_out') {
          leadsRepo.markOptOut(leadId, `Email reply opt-out (${hit.subject})`, nowIso);
          summary.optOutsDetected++;
        } else if (hit.type === 'reply') {
          leadsRepo.markReplied(leadId, `Email reply: ${hit.subject}${hit.snippet ? ` — "${hit.snippet.slice(0, 80)}"` : ''}`, nowIso);
          summary.repliesDetected++;
        }
      }
    } catch (err) {
      summary.status = 'imap_error';
      summary.errors.push(`IMAP inbox check failed (automated follow-ups paused for safety): ${err.message}`);
      return summary;
    }
  }

  const mxCache = new Map();
  let sentInCycle = 0;

  // Step 2: Send eligible Day-3 (step 1) & Day-7 (step 2) follow-ups
  const dueLeads = leadsRepo.listDueEmailFollowups(nowIso);
  for (const lead of dueLeads) {
    if (summary.dailyUsed >= mailConfig.dailyEmailCap) {
      summary.status = 'cap_reached';
      break;
    }
    const step = Number(lead.followup_count || 0) + 1;
    if (step > 2 || leadsRepo.hasSentSequenceStep(lead.id, step)) {
      summary.skipped++;
      continue;
    }

    const mxCheck = await verifyDeliverableEmail(lead.email, {
      ...(resolveMxImpl ? { resolveMxImpl } : {}),
      cache: mxCache,
    });
    if (!mxCheck.ok) {
      leadsRepo.addActivity(lead.id, 'email_skipped', `Skipped follow-up #${step}: ${mxCheck.reason}`, nowIso);
      summary.skipped++;
      continue;
    }

    if (!skipDelay && sentInCycle > 0 && mailConfig.sendDelaySec > 0) {
      await sleep(mailConfig.sendDelaySec * 1000);
    }

    const drafts = await ensureDraftsForLead({ lead, settings, leadsRepo, fetchImpl, nowIso });
    const subject = buildThreadSubject(lead.email_thread_subject || drafts.email_subject);
    const body = step === 1 ? drafts.followup_1_body : drafts.followup_2_body;

    try {
      const { messageId } = await smtpSendImpl({
        config: mailConfig,
        to: lead.email,
        fromName: mailConfig.fromName,
        fromEmail: mailConfig.fromEmail,
        replyTo: mailConfig.fromEmail,
        subject,
        body,
        inReplyTo: lead.email_message_id,
        references: lead.email_message_id,
      });
      leadsRepo.recordEmailSent({
        leadId: lead.id,
        sequenceStep: step,
        toEmail: lead.email,
        subject,
        messageId,
        status: 'sent',
        nowIso,
      });
      summary.followupsSent++;
      summary.dailyUsed++;
      sentInCycle++;
    } catch (err) {
      leadsRepo.recordEmailSent({
        leadId: lead.id,
        sequenceStep: step,
        toEmail: lead.email,
        subject,
        status: 'failed',
        errorMessage: err.message,
        nowIso,
      });
      summary.errors.push(`${lead.name}: ${err.message}`);
    }
  }

  // Step 3: Optional auto-send initial outreach to New + Hot leads with valid MX email
  if (mailConfig.autoSendInitial && summary.dailyUsed < mailConfig.dailyEmailCap) {
    const candidates = leadsRepo.listAutoInitialCandidates(mailConfig.dailyEmailCap - summary.dailyUsed + 5);
    for (const lead of candidates) {
      if (summary.dailyUsed >= mailConfig.dailyEmailCap) {
        summary.status = 'cap_reached';
        break;
      }
      if (leadsRepo.hasSentSequenceStep(lead.id, 0)) {
        summary.skipped++;
        continue;
      }

      const mxCheck = await verifyDeliverableEmail(lead.email, {
        ...(resolveMxImpl ? { resolveMxImpl } : {}),
        cache: mxCache,
      });
      if (!mxCheck.ok) {
        leadsRepo.addActivity(lead.id, 'email_skipped', `Skipped auto-initial: ${mxCheck.reason}`, nowIso);
        summary.skipped++;
        continue;
      }

      if (!skipDelay && sentInCycle > 0 && mailConfig.sendDelaySec > 0) {
        await sleep(mailConfig.sendDelaySec * 1000);
      }

      const drafts = await ensureDraftsForLead({ lead, settings, leadsRepo, fetchImpl, nowIso });
      try {
        const { messageId } = await smtpSendImpl({
          config: mailConfig,
          to: lead.email,
          fromName: mailConfig.fromName,
          fromEmail: mailConfig.fromEmail,
          replyTo: mailConfig.fromEmail,
          subject: drafts.email_subject,
          body: drafts.email_body,
        });
        leadsRepo.recordEmailSent({
          leadId: lead.id,
          sequenceStep: 0,
          toEmail: lead.email,
          subject: drafts.email_subject,
          messageId,
          status: 'sent',
          nowIso,
        });
        summary.initialsSent++;
        summary.dailyUsed++;
        sentInCycle++;
      } catch (err) {
        leadsRepo.recordEmailSent({
          leadId: lead.id,
          sequenceStep: 0,
          toEmail: lead.email,
          subject: drafts.email_subject,
          status: 'failed',
          errorMessage: err.message,
          nowIso,
        });
        summary.errors.push(`${lead.name}: ${err.message}`);
      }
    }
  }

  return summary;
}
