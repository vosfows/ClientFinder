import test from 'node:test';
import assert from 'node:assert/strict';
import { Duplex } from 'node:stream';
import { openDatabase } from '../src/db/database.js';
import { createSettingsRepo } from '../src/db/settings-repo.js';
import { createLeadsRepo } from '../src/db/leads-repo.js';
import { classifyIncomingMessage, checkLeadReplies } from '../src/email/imap-client.js';
import { sendDirectLeadEmail, runFollowupCycle } from '../src/services/followup-engine.js';

function createMockImapSocket(fixtures, commandsSeen) {
  const sock = new Duplex({
    read() {},
    write(chunk, _enc, cb) {
      const lines = chunk.toString('utf8').split('\r\n').filter(Boolean);
      for (const line of lines) {
        commandsSeen.push(line);
        const spaceIdx = line.indexOf(' ');
        const tag = line.slice(0, spaceIdx);
        const rest = line.slice(spaceIdx + 1);

        if (rest.startsWith('LOGIN ')) {
          this.push(`${tag} OK LOGIN completed\r\n`);
        } else if (rest.startsWith('EXAMINE INBOX')) {
          this.push('* 5 EXISTS\r\n');
          this.push(`${tag} OK [READ-ONLY] EXAMINE completed\r\n`);
        } else if (rest.startsWith('UID SEARCH ')) {
          const matchedUids = [];
          for (const [uid, msg] of Object.entries(fixtures)) {
            if (rest.toLowerCase().includes(msg.matchEmail.toLowerCase())) {
              matchedUids.push(uid);
            }
          }
          this.push(`* SEARCH${matchedUids.length ? ` ${matchedUids.join(' ')}` : ''}\r\n`);
          this.push(`${tag} OK SEARCH completed\r\n`);
        } else if (rest.startsWith('UID FETCH ')) {
          const uid = rest.split(' ')[2];
          const msg = fixtures[uid];
          if (msg) {
            const hdr = msg.headers;
            const body = msg.body;
            this.push(
              `* 1 FETCH (UID ${uid} BODY[HEADER.FIELDS (FROM SUBJECT DATE AUTO-SUBMITTED)] {${Buffer.byteLength(hdr)}}\r\n${hdr} BODY[TEXT]<0> {${Buffer.byteLength(body)}}\r\n${body})\r\n`
            );
          }
          this.push(`${tag} OK FETCH completed\r\n`);
        } else if (rest === 'LOGOUT') {
          this.push('* BYE logging out\r\n');
          this.push(`${tag} OK LOGOUT completed\r\n`);
          this.push(null);
        }
      }
      cb();
    },
  });
  sock.setTimeout = () => {};
  setImmediate(() => sock.push('* OK Gimap ready\r\n'));
  return sock;
}

test('imap-client uses strictly read-only EXAMINE + BODY.PEEK, ignores auto-responders, and detects Taglish opt-outs vs replies (Review Focus #2)', async () => {
  assert.equal(
    classifyIncomingMessage({
      from: 'owner@clinic.ph',
      subject: 'Out of office',
      headers: 'Auto-Submitted: auto-replied\r\n',
      bodyText: 'I am away on vacation',
    }),
    'ignore'
  );
  assert.equal(
    classifyIncomingMessage({
      from: 'owner@salon.ph',
      subject: 'Re: Quick website concept',
      headers: '',
      bodyText: 'Hi Mark, pass muna po kami, wag na mag follow up.',
    }),
    'opt_out'
  );
  assert.equal(
    classifyIncomingMessage({
      from: 'owner@dental.ph',
      subject: 'Re: Quick website concept',
      headers: '',
      bodyText: 'Yes please send the preview screenshot!',
    }),
    'reply'
  );

  const commandsSeen = [];
  const fixtures = {
    101: {
      matchEmail: 'optout@salon.ph',
      headers: 'From: optout@salon.ph\r\nSubject: Re: Website\r\nDate: Fri, 12 Dec 2026 01:00:00 +0800\r\n\r\n',
      body: 'No thanks, please remove me from follow-ups.',
    },
    102: {
      matchEmail: 'interested@dental.ph',
      headers: 'From: interested@dental.ph\r\nSubject: Re: Website\r\nDate: Fri, 12 Dec 2026 02:00:00 +0800\r\n\r\n',
      body: 'Looks great! How much for a booking site?',
    },
  };

  const results = await checkLeadReplies({
    config: { imapHost: 'imap.gmail.com', imapPort: 993, imapUser: 'work@gmail.com', imapPass: 'pw' },
    leadsToCheck: [
      { id: 1, email: 'optout@salon.ph' },
      { id: 2, email: 'interested@dental.ph' },
    ],
    sinceDate: new Date('2026-12-01T00:00:00Z'),
    connectImpl: () => createMockImapSocket(fixtures, commandsSeen),
  });

  assert.equal(results.get(1)?.type, 'opt_out');
  assert.equal(results.get(2)?.type, 'reply');
  assert.ok(commandsSeen.some((c) => c.includes('EXAMINE INBOX')));
  assert.equal(commandsSeen.some((c) => c.includes('SELECT INBOX')), false);
  assert.ok(commandsSeen.some((c) => c.includes('BODY.PEEK')));
});

test('runFollowupCycle aborts on IMAP error, stops replies/opt-outs, enforces daily cap, and prevents duplicate sends (Review Focus #3)', async () => {
  const db = openDatabase(':memory:');
  const settingsRepo = createSettingsRepo(db);
  const leadsRepo = createLeadsRepo(db);
  settingsRepo.updateSettings({
    smtp_user: 'work.markkevincacho@gmail.com',
    smtp_pass: 'app-pass',
    daily_email_cap: 1,
    email_send_delay_sec: 0,
  });

  const lReplied = leadsRepo.upsertOrEnrichLead({ name: 'Dental A', niche: 'dental', city: 'Makati', email: 'a@dental.ph' }).lead;
  const lOptOut = leadsRepo.upsertOrEnrichLead({ name: 'Salon B', niche: 'salon', city: 'Makati', email: 'b@salon.ph' }).lead;
  const lDue1 = leadsRepo.upsertOrEnrichLead({ name: 'Cafe C', niche: 'coffee_shop', city: 'Makati', email: 'c@cafe.ph' }).lead;
  const lDue2 = leadsRepo.upsertOrEnrichLead({ name: 'Vet D', niche: 'vet', city: 'Makati', email: 'd@vet.ph' }).lead;

  for (const l of [lReplied, lOptOut, lDue1, lDue2]) {
    leadsRepo.saveAuditResult(l.id, { website_status: 'missing', score: 80, tier: 'Hot', audit_findings: [] });
    leadsRepo.recordEmailSent({
      leadId: l.id,
      sequenceStep: 0,
      toEmail: l.email,
      subject: `Quick idea for ${l.name}`,
      messageId: `<init-${l.id}@gmail.com>`,
      nowIso: '2026-12-08T01:00:00Z',
    });
  }

  let sentCount = 0;
  const mockSend = async () => {
    sentCount++;
    return { messageId: `<fu-${sentCount}@gmail.com>` };
  };
  const mxOk = async () => [{ exchange: 'mx.example.ph', priority: 10 }];

  // 1. Failing IMAP must abort without sending any follow-up
  const imapFail = await runFollowupCycle({
    db,
    smtpSendImpl: mockSend,
    imapCheckImpl: async () => {
      throw new Error('IMAP auth failed');
    },
    resolveMxImpl: mxOk,
    nowIso: '2026-12-12T08:00:00Z',
    skipDelay: true,
  });
  assert.equal(imapFail.status, 'imap_error');
  assert.equal(sentCount, 0);

  // 2. Working IMAP stops replied + opted-out leads and enforces daily_email_cap = 1
  const cycle = await runFollowupCycle({
    db,
    smtpSendImpl: mockSend,
    imapCheckImpl: async () =>
      new Map([
        [lReplied.id, { type: 'reply', subject: 'Re: Quick idea', snippet: 'Interested!' }],
        [lOptOut.id, { type: 'opt_out', subject: 'Re: Quick idea', snippet: 'No thanks' }],
      ]),
    resolveMxImpl: mxOk,
    nowIso: '2026-12-12T08:00:00Z',
    skipDelay: true,
  });
  assert.equal(cycle.repliesDetected, 1);
  assert.equal(cycle.optOutsDetected, 1);
  assert.equal(cycle.followupsSent, 1);
  assert.equal(cycle.status, 'cap_reached');
  assert.equal(leadsRepo.getLead(lReplied.id).stage, 'Replied');
  assert.equal(leadsRepo.getLead(lOptOut.id).do_not_contact, true);

  // 3. Re-running on same day with higher cap must not double-send lDue1's step 1
  settingsRepo.updateSettings({ daily_email_cap: 5 });
  const cycle2 = await runFollowupCycle({
    db,
    smtpSendImpl: mockSend,
    imapCheckImpl: async () => new Map(),
    resolveMxImpl: mxOk,
    nowIso: '2026-12-12T09:00:00Z',
    skipDelay: true,
  });
  assert.equal(cycle2.followupsSent, 1); // Only lDue2 sent; lDue1 already logged step 1
});

test('sendDirectLeadEmail enrolls approved lead and refuses do_not_contact leads; auto_send_initial skips audit_blocked', async () => {
  const db = openDatabase(':memory:');
  const settingsRepo = createSettingsRepo(db);
  const leadsRepo = createLeadsRepo(db);
  settingsRepo.updateSettings({
    smtp_user: 'work.markkevincacho@gmail.com',
    smtp_pass: 'app-pass',
    auto_send_initial: '1',
    daily_email_cap: 10,
    email_send_delay_sec: 0,
  });

  const blocked = leadsRepo.upsertOrEnrichLead({ name: 'WAF Clinic', niche: 'dental', city: 'Makati', email: 'hi@waf.ph' }).lead;
  leadsRepo.saveAuditResult(blocked.id, { website_status: 'audit_blocked', score: 70, tier: 'Hot', needs_manual_check: true, audit_findings: [] });

  const hot = leadsRepo.upsertOrEnrichLead({ name: 'Fresh Salon', niche: 'salon', city: 'Makati', email: 'hi@fresh.ph' }).lead;
  leadsRepo.saveAuditResult(hot.id, { website_status: 'missing', score: 85, tier: 'Hot', needs_manual_check: false, audit_findings: [] });

  const sentTo = [];
  const res = await runFollowupCycle({
    db,
    smtpSendImpl: async ({ to }) => {
      sentTo.push(to);
      return { messageId: `<init-${to}@gmail.com>` };
    },
    imapCheckImpl: async () => new Map(),
    resolveMxImpl: async () => [{ exchange: 'mx.ph', priority: 10 }],
    nowIso: '2026-12-12T08:00:00Z',
    skipDelay: true,
  });
  assert.equal(res.initialsSent, 1);
  assert.deepEqual(sentTo, ['hi@fresh.ph']);

  // Opt-out blocks direct manual send too
  leadsRepo.markOptOut(hot.id, 'Manual opt-out');
  await assert.rejects(
    () =>
      sendDirectLeadEmail({
        leadId: hot.id,
        db,
        smtpSendImpl: async () => ({ messageId: '<x@y>' }),
        resolveMxImpl: async () => [{ exchange: 'mx.ph', priority: 10 }],
      }),
    /opted out|do not contact/i
  );
});

test('imap-client strips quoted email history and decodes quoted-printable/base64 MIME so positive replies quoting "no thanks" are classified as reply, not opt_out (Critical #1)', async () => {
  const quotedPositive = [
    'Yes please! Send over the preview screenshot and rates.',
    '',
    'On Fri, Dec 12, 2026 at 9:00 AM Mark Kevin <work.markkevincacho@gmail.com> wrote:',
    '> Hi Glow Salon team,',
    '> Would you mind if I send a free 1-page preview?',
    '> P.S. If a website upgrade isn\'t a priority right now, just reply "no thanks" and I won\'t follow up again.',
  ].join('\r\n');

  assert.equal(
    classifyIncomingMessage({
      from: 'owner@glowsalon.ph',
      subject: 'Re: Quick website concept for Glow Salon',
      headers: '',
      bodyText: quotedPositive,
    }),
    'reply'
  );

  // Multipart/alternative with Base64 text/plain body containing positive reply + quoted P.S.
  const plainPart = Buffer.from(quotedPositive, 'utf8').toString('base64');
  const multipartBody = [
    '--000000000000abc',
    'Content-Type: text/plain; charset="UTF-8"',
    'Content-Transfer-Encoding: base64',
    '',
    plainPart,
    '--000000000000abc--',
  ].join('\r\n');

  const commandsSeen = [];
  const fixtures = {
    201: {
      matchEmail: 'owner@glowsalon.ph',
      headers: 'From: owner@glowsalon.ph\r\nSubject: Re: Website\r\nDate: Fri, 12 Dec 2026 09:30:00 +0800\r\n\r\n',
      body: multipartBody,
    },
    202: {
      matchEmail: 'ooo@clinic.ph',
      headers: 'From: ooo@clinic.ph\r\nSubject: Away\r\nX-Autoreply: yes\r\nPrecedence: auto_reply\r\n\r\n',
      body: 'I am on leave until Monday.',
    },
  };

  const results = await checkLeadReplies({
    config: { imapHost: 'imap.gmail.com', imapPort: 993, imapUser: 'work@gmail.com', imapPass: 'pw' },
    leadsToCheck: [
      { id: 10, email: 'owner@glowsalon.ph' },
      { id: 11, email: 'ooo@clinic.ph' },
    ],
    sinceDate: new Date('2026-12-01T00:00:00Z'),
    connectImpl: () => createMockImapSocket(fixtures, commandsSeen),
  });

  assert.equal(results.get(10)?.type, 'reply');
  assert.equal(results.has(11), false); // X-Autoreply / Precedence ignored
  // Verify IMAP FETCH requests X-AUTOREPLY, X-AUTORESPOND, PRECEDENCE headers too (Important #2)
  assert.ok(commandsSeen.some((c) => c.includes('X-AUTOREPLY') && c.includes('PRECEDENCE')));
});

test('sendDirectLeadEmail blocks duplicate sequence steps and terminal stages; runFollowupCycle enforces single-flight lock (Important #3 & #4)', async () => {
  const db = openDatabase(':memory:');
  const settingsRepo = createSettingsRepo(db);
  const leadsRepo = createLeadsRepo(db);
  settingsRepo.updateSettings({
    smtp_user: 'work.markkevincacho@gmail.com',
    smtp_pass: 'app-pass',
    daily_email_cap: 10,
    email_send_delay_sec: 0,
  });

  const lead = leadsRepo.upsertOrEnrichLead({ name: 'Dental Pro', niche: 'dental', city: 'Makati', email: 'hi@dentalpro.ph' }).lead;
  leadsRepo.saveAuditResult(lead.id, { website_status: 'missing', score: 85, tier: 'Hot', audit_findings: [] });

  const mxOk = async () => [{ exchange: 'mx.ph', priority: 10 }];
  await sendDirectLeadEmail({ leadId: lead.id, db, sequenceStep: 0, smtpSendImpl: async () => ({ messageId: '<m0@g>' }), resolveMxImpl: mxOk });
  // Duplicate step 0 must be rejected
  await assert.rejects(
    () => sendDirectLeadEmail({ leadId: lead.id, db, sequenceStep: 0, smtpSendImpl: async () => ({ messageId: '<m0b@g>' }), resolveMxImpl: mxOk }),
    /already sent/i
  );

  // Completing step 2 disables email_sequence_enabled automatically
  await sendDirectLeadEmail({ leadId: lead.id, db, sequenceStep: 1, smtpSendImpl: async () => ({ messageId: '<m1@g>' }), resolveMxImpl: mxOk });
  await sendDirectLeadEmail({ leadId: lead.id, db, sequenceStep: 2, smtpSendImpl: async () => ({ messageId: '<m2@g>' }), resolveMxImpl: mxOk });
  assert.equal(leadsRepo.getLead(lead.id).email_sequence_enabled, false);

  // Moving a lead to Won disables email_sequence_enabled and blocks sendDirectLeadEmail
  const lead2 = leadsRepo.upsertOrEnrichLead({ name: 'Salon Won', niche: 'salon', city: 'Makati', email: 'hi@salonwon.ph' }).lead;
  leadsRepo.recordEmailSent({ leadId: lead2.id, sequenceStep: 0, toEmail: 'hi@salonwon.ph', subject: 'Hi', messageId: '<w0@g>' });
  const won = leadsRepo.transitionStage(lead2.id, 'Won', 'Signed!');
  assert.equal(won.email_sequence_enabled, false);
  await assert.rejects(
    () => sendDirectLeadEmail({ leadId: lead2.id, db, sequenceStep: 1, smtpSendImpl: async () => ({ messageId: '<w1@g>' }), resolveMxImpl: mxOk }),
    /stage|closed|already/i
  );

  // Concurrent runFollowupCycle calls on same DB serialize via single-flight lock (second returns busy)
  const lead3 = leadsRepo.upsertOrEnrichLead({ name: 'Slow Lock Test', niche: 'salon', city: 'Makati', email: 'lock@test.ph' }).lead;
  leadsRepo.recordEmailSent({ leadId: lead3.id, sequenceStep: 0, toEmail: 'lock@test.ph', subject: 'Hi', messageId: '<l0@g>', nowIso: '2026-12-01T00:00:00Z' });
  let releaseImap;
  const firstPromise = runFollowupCycle({
    db,
    smtpSendImpl: async () => ({ messageId: '<l1@g>' }),
    imapCheckImpl: () => new Promise((resolve) => { releaseImap = () => resolve(new Map()); }),
    resolveMxImpl: mxOk,
    skipDelay: true,
  });
  // Wait a tick for first cycle to enter IMAP check
  await new Promise((r) => setTimeout(r, 10));
  const secondResult = await runFollowupCycle({
    db,
    smtpSendImpl: async () => ({ messageId: '<l2@g>' }),
    imapCheckImpl: async () => new Map(),
    resolveMxImpl: mxOk,
    skipDelay: true,
  });
  releaseImap();
  await firstPromise;
  assert.equal(secondResult.status, 'busy');
});
