import tls from 'node:tls';
import crypto from 'node:crypto';

export function encodeRfc2047Subject(text) {
  const str = String(text ?? '').replace(/[\r\n]+/g, ' ').trim();
  if (/^[\x20-\x7e]*$/.test(str)) return str;
  const b64 = Buffer.from(str, 'utf8').toString('base64');
  return `=?UTF-8?B?${b64}?=`;
}

function wrapBase64(b64, lineLen = 76) {
  const lines = [];
  for (let i = 0; i < b64.length; i += lineLen) {
    lines.push(b64.slice(i, i + lineLen));
  }
  return lines.join('\r\n');
}

function sanitizeHeaderValue(val) {
  return String(val ?? '').replace(/[\r\n]+/g, ' ').trim();
}

function createResponseReader(socket, timeoutMs = 15_000) {
  let buffer = '';
  const pending = [];
  let closed = false;
  let closeError = null;

  function flushWaiters() {
    while (pending.length > 0) {
      // Find a complete SMTP reply (last line matches /^\d{3} /)
      const lines = buffer.split('\r\n');
      let completeIdx = -1;
      for (let i = 0; i < lines.length - 1; i++) {
        if (/^\d{3} /.test(lines[i])) {
          completeIdx = i;
          break;
        }
      }
      if (completeIdx !== -1) {
        const replyLines = lines.slice(0, completeIdx + 1);
        buffer = lines.slice(completeIdx + 1).join('\r\n');
        const code = Number(replyLines[replyLines.length - 1].slice(0, 3));
        const waiter = pending.shift();
        clearTimeout(waiter.timer);
        waiter.resolve({ code, text: replyLines.join('\n') });
        continue;
      }
      if (closed) {
        const waiter = pending.shift();
        clearTimeout(waiter.timer);
        waiter.reject(closeError || new Error('SMTP connection closed unexpectedly'));
        continue;
      }
      break;
    }
  }

  socket.on('data', (chunk) => {
    buffer += chunk.toString('utf8');
    flushWaiters();
  });
  socket.on('error', (err) => {
    closed = true;
    closeError = err;
    flushWaiters();
  });
  socket.on('end', () => {
    closed = true;
    flushWaiters();
  });
  socket.on('close', () => {
    closed = true;
    flushWaiters();
  });

  function readReply() {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        const idx = pending.findIndex((p) => p.resolve === resolve);
        if (idx !== -1) pending.splice(idx, 1);
        reject(new Error('SMTP response timed out'));
      }, timeoutMs);
      pending.push({ resolve, reject, timer });
      flushWaiters();
    });
  }

  async function command(cmd, expectedCodes) {
    socket.write(`${cmd}\r\n`);
    const reply = await readReply();
    if (!expectedCodes.includes(reply.code)) {
      throw new Error(`SMTP error (${reply.code}): ${reply.text.slice(0, 200)}`);
    }
    return reply;
  }

  return { readReply, command };
}

function defaultConnect(config, timeoutMs) {
  return tls.connect({
    host: config.smtpHost,
    port: Number(config.smtpPort || 465),
    servername: config.smtpHost,
    timeout: timeoutMs,
  });
}

async function authenticate(reader, config) {
  const plainToken = Buffer.from(`\u0000${config.smtpUser}\u0000${config.smtpPass}`, 'utf8').toString('base64');
  try {
    await reader.command(`AUTH PLAIN ${plainToken}`, [235]);
  } catch (plainErr) {
    // Fallback to AUTH LOGIN for servers that disable AUTH PLAIN
    try {
      await reader.command('AUTH LOGIN', [334]);
      await reader.command(Buffer.from(config.smtpUser, 'utf8').toString('base64'), [334]);
      await reader.command(Buffer.from(config.smtpPass, 'utf8').toString('base64'), [235]);
    } catch {
      throw plainErr;
    }
  }
}

export async function verifySmtpConnection(config, { connectImpl = defaultConnect, timeoutMs = 15_000 } = {}) {
  if (!config?.smtpHost || !config?.smtpUser || !config?.smtpPass) {
    return { ok: false, error: 'SMTP host, email, and app password are required' };
  }
  const socket = connectImpl(config, timeoutMs);
  const reader = createResponseReader(socket, timeoutMs);
  try {
    const greet = await reader.readReply();
    if (greet.code !== 220) throw new Error(`Unexpected SMTP greeting (${greet.code})`);
    await reader.command('EHLO localhost', [250]);
    await authenticate(reader, config);
    await reader.command('QUIT', [221]).catch(() => {});
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err.message };
  } finally {
    try {
      socket.destroy();
    } catch {
      // ignore
    }
  }
}

export async function sendEmail({
  config,
  to,
  fromName,
  fromEmail,
  replyTo = null,
  subject,
  body,
  inReplyTo = null,
  references = null,
  connectImpl = defaultConnect,
  timeoutMs = 15_000,
}) {
  if (!config?.smtpHost || !config?.smtpUser || !config?.smtpPass) {
    throw new Error('SMTP credentials are not configured');
  }
  const cleanTo = sanitizeHeaderValue(to);
  const cleanFromEmail = sanitizeHeaderValue(fromEmail || config.fromEmail || config.smtpUser);
  const cleanFromName = sanitizeHeaderValue(fromName || config.fromName || 'Mark Kevin');
  const cleanReplyTo = sanitizeHeaderValue(replyTo || cleanFromEmail);

  if (!cleanTo || !cleanTo.includes('@')) throw new Error('Valid recipient email is required');
  if (!cleanFromEmail || !cleanFromEmail.includes('@')) throw new Error('Valid sender email is required');

  const senderDomain = cleanFromEmail.split('@')[1] || 'localhost';
  const messageId = `<phcf-${Date.now()}-${crypto.randomBytes(6).toString('hex')}@${senderDomain}>`;

  const headers = [
    `From: ${encodeRfc2047Subject(cleanFromName)} <${cleanFromEmail}>`,
    `To: <${cleanTo}>`,
    `Reply-To: <${cleanReplyTo}>`,
    `Subject: ${encodeRfc2047Subject(subject || 'Quick website idea')}`,
    `Date: ${new Date().toUTCString()}`,
    `Message-ID: ${messageId}`,
  ];
  if (inReplyTo) headers.push(`In-Reply-To: ${sanitizeHeaderValue(inReplyTo)}`);
  if (references) headers.push(`References: ${sanitizeHeaderValue(references)}`);
  headers.push(
    'MIME-Version: 1.0',
    'Content-Type: text/plain; charset=utf-8',
    'Content-Transfer-Encoding: base64'
  );

  // Base64 encoding guarantees crisp UTF-8 (₱, ñ) and eliminates raw leading-dot corruption
  const encodedBody = wrapBase64(Buffer.from(String(body || ''), 'utf8').toString('base64'));
  const rawMessage = `${headers.join('\r\n')}\r\n\r\n${encodedBody}\r\n.\r\n`;

  const socket = connectImpl(config, timeoutMs);
  const reader = createResponseReader(socket, timeoutMs);
  try {
    const greet = await reader.readReply();
    if (greet.code !== 220) throw new Error(`Unexpected SMTP greeting (${greet.code})`);
    await reader.command('EHLO localhost', [250]);
    await authenticate(reader, config);
    await reader.command(`MAIL FROM:<${cleanFromEmail}>`, [250]);
    await reader.command(`RCPT TO:<${cleanTo}>`, [250, 251]);
    await reader.command('DATA', [354]);
    socket.write(rawMessage);
    const dataReply = await reader.readReply();
    if (dataReply.code !== 250) {
      throw new Error(`SMTP DATA rejected (${dataReply.code}): ${dataReply.text}`);
    }
    await reader.command('QUIT', [221]).catch(() => {});
    return { messageId };
  } finally {
    try {
      socket.destroy();
    } catch {
      // ignore
    }
  }
}
