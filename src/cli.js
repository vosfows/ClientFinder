import dns from 'node:dns';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { openDatabase } from './db/database.js';
import { createSettingsRepo } from './db/settings-repo.js';
import { createLeadsRepo } from './db/leads-repo.js';
import { auditWebsite } from './audit/site-auditor.js';
import { runCampaign, runAllScheduledCampaigns } from './services/campaign-runner.js';
import { runFollowupCycle } from './services/followup-engine.js';

try {
  dns.setDefaultResultOrder('ipv4first');
} catch {
  // ignore
}

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const DEFAULT_DB_PATH = path.resolve(__dirname, '..', 'data', 'ph-client-finder.db');

export async function runCli(
  argv,
  {
    dbPath = DEFAULT_DB_PATH,
    fetchImpl = globalThis.fetch,
    auditImpl = auditWebsite,
    mailDeps = {},
    stdout = (s) => process.stdout.write(s),
    stderr = (s) => process.stderr.write(s),
  } = {}
) {
  const args = Array.isArray(argv) ? argv : [];
  const cmd = args[0] || 'status';

  const db = openDatabase(dbPath);
  try {
    if (cmd === 'status') {
      const queue = createLeadsRepo(db).getTodayQueue();
      const settingsRepo = createSettingsRepo(db);
      const quotas = settingsRepo.getQuotaSummary();
      const mail = settingsRepo.getResolvedMailConfig();
      stdout(
        [
          'PH Client Finder — Status',
          `Hot leads ready: ${queue.metrics.hotReady}`,
          `Follow-ups due today: ${queue.metrics.followupsDue}`,
          `Upcoming consultations: ${queue.metrics.upcomingConsultations}`,
          `Emails sent today: ${queue.metrics.emailsSentToday}/${mail.dailyEmailCap}`,
          `Needs manual check: ${queue.metrics.manualCheckCount}`,
          `Contacted this week: ${queue.metrics.contactedThisWeek}`,
          `Replies / Calls / Won: ${queue.metrics.repliesAndCalls}`,
          `Total leads: ${queue.metrics.totalLeads}`,
          `Monthly API usage (${quotas.year_month}): Serper ${quotas.serper.used}/${quotas.serper.cap} | Google Places ${quotas.google_places.used}/${quotas.google_places.cap}`,
        ].join('\n') + '\n'
      );
      return 0;
    }

    if (cmd === 'run-followups') {
      const res = await runFollowupCycle({
        db,
        smtpSendImpl: mailDeps.smtpSendImpl,
        imapCheckImpl: mailDeps.imapCheckImpl,
        resolveMxImpl: mailDeps.resolveMxImpl,
        fetchImpl,
        skipDelay: Boolean(mailDeps.skipDelay),
      });
      stdout(
        [
          `Follow-up cycle status: ${res.status}`,
          `Replies detected: ${res.repliesDetected} | Opt-outs locked: ${res.optOutsDetected}`,
          `Follow-ups sent: ${res.followupsSent} | Initial emails sent: ${res.initialsSent} | Skipped: ${res.skipped}`,
          `Daily email usage: ${res.dailyUsed}/${res.dailyCap}`,
        ].join('\n') + '\n'
      );
      if (res.errors.length) {
        stderr(`Errors: ${res.errors.join('; ')}\n`);
      }
      return res.status === 'imap_error' ? 1 : 0;
    }

    if (cmd === 'run') {
      const idx = args.indexOf('--campaign');
      const campaignId = idx !== -1 ? Number(args[idx + 1]) : NaN;
      if (!Number.isFinite(campaignId)) {
        stderr('Usage: node src/cli.js run --campaign <id>\n');
        return 1;
      }
      const res = await runCampaign({ campaignId, db, fetchImpl, auditImpl });
      stdout(
        `Campaign #${res.campaignId} (${res.campaignName}) [${res.provider}] -> ${res.status}\n` +
          `Added: ${res.added} | Enriched: ${res.enriched} | Skipped: ${res.skipped} | Hot: ${res.hotCount} | API calls: ${res.apiCallsUsed}\n`
      );
      if (res.errors.length) {
        stderr(`Errors: ${res.errors.join('; ')}\n`);
      }
      return 0;
    }

    if (cmd === 'run-all-scheduled') {
      const { runs, totals } = await runAllScheduledCampaigns({ db, fetchImpl, auditImpl });
      const queue = createLeadsRepo(db).getTodayQueue();
      stdout(`Scheduled campaigns run: ${runs.length}\n`);
      for (const r of runs) {
        stdout(`- #${r.campaignId} ${r.campaignName} [${r.provider}] -> ${r.status} (+${r.added}, enriched ${r.enriched}, Hot ${r.hotCount})\n`);
      }
      stdout(
        `Totals -> Added: ${totals.added} | Enriched: ${totals.enriched} | Skipped: ${totals.skipped} | Hot: ${totals.hotCount} | API calls: ${totals.apiCallsUsed}\n` +
          `Follow-ups due today: ${queue.metrics.followupsDue}\n`
      );
      return 0;
    }

    stderr(`Unknown command "${cmd}". Available: status, run --campaign <id>, run-all-scheduled, run-followups\n`);
    return 1;
  } finally {
    db.close();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  runCli(process.argv.slice(2)).then((code) => {
    process.exitCode = code;
  });
}
