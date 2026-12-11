import test from 'node:test';
import assert from 'node:assert/strict';
import { Duplex } from 'node:stream';
import { verifyDeliverableEmail } from '../src/email/email-verifier.js';
import { encodeRfc2047Subject, verifySmtpConnection, sendEmail } from '../src/email/smtp-client.js';
import { generateOutreachPitches } from '../src/outreach/pitch-generator.js';
import { generatePreviewMockup } from '../src/outreach/mockup-generator.js';

function createMockSmtpSocket(transcript) {
  let received = '';
  let inData = false;
  let dataPayload = '';
  const sock = new Duplex({
    read() {},
    write(chunk, _enc, cb) {
      const text = chunk.toString('utf8');
      received += text;
      if (inData) {
        dataPayload += text;
        if (dataPayload.includes('\r\n.\r\n')) {
          inData = false;
          transcript.data = dataPayload;
          this.push('250 2.0.0 OK queued\r\n');
        }
        cb();
        return;
      }
      const lines = text.split('\r\n').filter(Boolean);
      for (const line of lines) {
        transcript.commands.push(line);
        if (line.startsWith('EHLO')) {
          this.push('250-smtp.gmail.com at your service\r\n250-SIZE 35882577\r\n250 AUTH LOGIN PLAIN\r\n');
        } else if (line.startsWith('AUTH PLAIN')) {
          this.push('235 2.7.0 Accepted\r\n');
        } else if (line.startsWith('MAIL FROM:')) {
          this.push('250 2.1.0 OK\r\n');
        } else if (line.startsWith('RCPT TO:')) {
          this.push('250 2.1.5 OK\r\n');
        } else if (line === 'DATA') {
          inData = true;
          this.push('354 Go ahead\r\n');
        } else if (line === 'QUIT') {
          this.push('221 2.0.0 closing connection\r\n');
          this.push(null);
        }
      }
      cb();
    },
  });
  sock.setTimeout = () => {};
  setImmediate(() => sock.push('220 smtp.gmail.com ESMTP ready\r\n'));
  return sock;
}

test('verifyDeliverableEmail blocks noreply traps and no-MX domains while accepting valid MX domains', async () => {
  const noreply = await verifyDeliverableEmail('noreply@salon.ph', {
    resolveMxImpl: async () => [{ exchange: 'mx.salon.ph', priority: 10 }],
  });
  assert.equal(noreply.ok, false);

  const deadDomain = await verifyDeliverableEmail('owner@dead-domain.invalid', {
    resolveMxImpl: async () => {
      const err = new Error('ENOTFOUND');
      err.code = 'ENOTFOUND';
      throw err;
    },
  });
  assert.equal(deadDomain.ok, false);

  const good = await verifyDeliverableEmail('owner@glowsalon.ph', {
    resolveMxImpl: async () => [{ exchange: 'aspmx.l.google.com', priority: 1 }],
  });
  assert.equal(good.ok, true);
});

test('smtp-client handles multiline 250- EHLO, AUTH PLAIN, UTF-8 ₱/ñ subjects & Base64 bodies with leading dots (Review Focus #1)', async () => {
  const encoded = encodeRfc2047Subject('Café Niño — ₱12,000 Preview');
  assert.match(encoded, /^=\?UTF-8\?B\?.*\?=$/);

  const verifyTranscript = { commands: [], data: '' };
  const verified = await verifySmtpConnection(
    { smtpHost: 'smtp.gmail.com', smtpPort: 465, smtpUser: 'work.markkevincacho@gmail.com', smtpPass: 'app-pass' },
    { connectImpl: () => createMockSmtpSocket(verifyTranscript) }
  );
  assert.equal(verified.ok, true);

  const sendTranscript = { commands: [], data: '' };
  const sent = await sendEmail({
    config: { smtpHost: 'smtp.gmail.com', smtpPort: 465, smtpUser: 'work.markkevincacho@gmail.com', smtpPass: 'app-pass' },
    to: 'owner@cafeph.com',
    fromName: 'Mark Kevin',
    fromEmail: 'work.markkevincacho@gmail.com',
    replyTo: 'work.markkevincacho@gmail.com',
    subject: 'Café Niño — ₱12,000 Website Idea',
    body: 'Hi Café Niño!\n.\nStarting at ₱12,000.',
    inReplyTo: '<prev-msg@gmail.com>',
    references: '<prev-msg@gmail.com>',
    connectImpl: () => createMockSmtpSocket(sendTranscript),
  });
  assert.match(sent.messageId, /^<.+@.+>$/);
  assert.match(sendTranscript.data, /In-Reply-To: <prev-msg@gmail\.com>/);
  assert.match(sendTranscript.data, /Content-Transfer-Encoding: base64/);
  const b64Part = sendTranscript.data.split('\r\n\r\n')[1].replace(/\r\n\.\r\n$/, '').replace(/\r\n/g, '');
  assert.equal(Buffer.from(b64Part, 'base64').toString('utf8'), 'Hi Café Niño!\n.\nStarting at ₱12,000.');
});

test('pitch-generator produces 3-step sequence with opt-out line, booking_url, and routes signature to smtp_user (Review Focus #5)', async () => {
  const lead = {
    name: 'Glow Dental Makati',
    niche: 'dental',
    city: 'Makati',
    website_status: 'social_only',
    audit_findings: [{ code: 'social_only', label: 'Only links to Facebook', safe_for_outreach: true }],
    ai_analysis: { sales_opportunity: 'Add instant mobile appointment booking' },
  };
  const sender = {
    sender_name: 'Mark Kevin',
    sender_email: 'markkevincacho@gmail.com',
    sender_phone: '09454675801',
    sender_facebook: 'facebook.com/Mkevindesu',
  };
  const settings = {
    smtp_user: 'work.markkevincacho@gmail.com',
    booking_url: 'https://cal.com/markkevin/15min',
  };
  const res = await generateOutreachPitches({ lead, sender, settings, language: 'english' });
  assert.match(res.email_body, /work\.markkevincacho@gmail\.com/);
  assert.match(res.email_body, /https:\/\/cal\.com\/markkevin\/15min/);
  assert.match(res.email_body, /no thanks/i);
  assert.ok(res.followup_1_body && res.followup_1_body.length > 40);
  assert.match(res.followup_1_body, /no thanks/i);
  assert.ok(res.followup_2_body && res.followup_2_body.length > 40);
  assert.match(res.followup_2_body, /no thanks/i);
});

test('mockup-generator wires valid booking_url into CTA links without external images', async () => {
  const mockup = await generatePreviewMockup({
    lead: { name: 'Brew PH', niche: 'coffee_shop', city: 'Makati' },
    sender: { sender_name: 'Mark Kevin' },
    bookingUrl: 'https://cal.com/markkevin/15min',
  });
  assert.match(mockup.html, /href="https:\/\/cal\.com\/markkevin\/15min"/);
  assert.doesNotMatch(mockup.html, /<img[^>]+src=["']https?:/i);
});

test('pitch-generator template does not leak internal coaching directives from ai_analysis.sales_opportunity into email_body (Important #1)', async () => {
  const lead = {
    name: 'Luxe Dental',
    niche: 'dental',
    city: 'Makati',
    website_status: 'social_only',
    audit_findings: [{ code: 'social_only', label: 'Only links to Facebook', safe_for_outreach: true }],
    ai_analysis: {
      sales_opportunity: 'Pitch a fast 1-page dental clinic launch site to capture Google searches.',
      missing_features: ['Online appointment booking'],
    },
  };
  const res = await generateOutreachPitches({
    lead,
    sender: { sender_name: 'Mark Kevin', sender_email: 'work.markkevincacho@gmail.com', sender_phone: '09454675801' },
    language: 'english',
  });
  assert.doesNotMatch(res.email_body, /Pitch a fast 1-page/i);
});
