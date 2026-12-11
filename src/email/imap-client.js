import tls from 'node:tls';

const MONTHS_EN = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

const AUTO_RESPONDER_HEADER_RE =
  /^(?:auto-submitted:\s*(?!no\b).+|x-autoreply:\s*.+|x-autorespond:\s*.+|precedence:\s*(?:bulk|auto_reply|junk))/im;
const BOUNCE_FROM_RE = /\b(mailer-daemon|postmaster|mail delivery|noreply|no-reply)\b/i;
const BOUNCE_SUBJECT_RE = /\b(delivery status notification|undeliverable|mail delivery failed|returned mail|automatic reply|out of office)\b/i;

const OPT_OUT_PATTERNS = [
  /\bunsubscribe\b/i,
  /\bstop\s+(?:emailing|messaging|contacting|sending)\b/i,
  /\bremove\s+me\b/i,
  /\bdo\s+not\s+contact\b/i,
  /\bdon'?t\s+(?:contact|email|message)\b/i,
  /\bnot\s+interested\b/i,
  /\bno\s+thanks?\b/i,
  /\bno\s+thank\s+you\b/i,
  /\btake\s+me\s+off\b/i,
  /\bwag\s+na\b/i,
  /\bhuwag\s+na\b/i,
  /\bhindi\s+(?:po\s+)?interested\b/i,
  /\bpass\s+muna\b/i,
];

function formatImapDate(date) {
  const dt = date instanceof Date ? date : new Date(date);
  return `${dt.getUTCDate()}-${MONTHS_EN[dt.getUTCMonth()]}-${dt.getUTCFullYear()}`;
}

function quoteImapString(val) {
  return `"${String(val ?? '').replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/[\r\n]+/g, ' ')}"`;
}

function decodeQuotedPrintable(str) {
  const unfolded = String(str || '').replace(/=\r?\n/g, '');
  const bytes = [];
  for (let i = 0; i < unfolded.length; i++) {
    if (unfolded[i] === '=' && /^[0-9A-Fa-f]{2}$/.test(unfolded.slice(i + 1, i + 3))) {
      bytes.push(parseInt(unfolded.slice(i + 1, i + 3), 16));
      i += 2;
    } else {
      const encoded = Buffer.from(unfolded[i], 'utf8');
      for (const b of encoded) bytes.push(b);
    }
  }
  return Buffer.from(bytes).toString('utf8');
}

function extractPlainTextFromMime(rawBody, topHeaders = '') {
  const raw = String(rawBody || '');
  // Check for multipart boundary inside raw body (common in Gmail/Outlook BODY[TEXT])
  const boundaryMatch = raw.match(/^--([^\r\n]+)\r?\n/);
  if (boundaryMatch) {
    const boundary = `--${boundaryMatch[1]}`;
    const parts = raw.split(boundary);
    for (const part of parts) {
      const trimmed = part.trim();
      if (!trimmed || trimmed === '--') continue;
      const splitIdx = trimmed.search(/\r?\n\r?\n/);
      if (splitIdx === -1) continue;
      const partHeaders = trimmed.slice(0, splitIdx);
      const partBody = trimmed.slice(splitIdx).replace(/^\r?\n\r?\n/, '').replace(/\r?\n--[\s\S]*$/, '');
      if (/content-type:\s*text\/plain/i.test(partHeaders)) {
        if (/content-transfer-encoding:\s*base64/i.test(partHeaders)) {
          return Buffer.from(partBody.replace(/\s+/g, ''), 'base64').toString('utf8');
        }
        if (/content-transfer-encoding:\s*quoted-printable/i.test(partHeaders)) {
          return decodeQuotedPrintable(partBody);
        }
        return partBody;
      }
    }
  }
  if (/content-transfer-encoding:\s*base64/i.test(topHeaders)) {
    return Buffer.from(raw.replace(/\s+/g, ''), 'base64').toString('utf8');
  }
  if (/content-transfer-encoding:\s*quoted-printable/i.test(topHeaders)) {
    return decodeQuotedPrintable(raw);
  }
  return raw;
}

export function stripQuotedReply(rawText) {
  const lines = String(rawText || '').split(/\r?\n/);
  const kept = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const trimmed = line.trim();
    // Standard quote block boundaries across Gmail, Outlook, Apple Mail, Yahoo
    if (/^On\s+.+wrote:\s*$/i.test(trimmed)) break;
    if (/^-{2,}\s*Original Message\s*-{2,}/i.test(trimmed)) break;
    if (/^_{5,}\s*$/.test(trimmed)) break;
    if (/^From:\s+.+@.+$/i.test(trimmed) && i > 0) break;
    if (/^P\.S\.\s+(?:If a website upgrade isn't a priority|Kung hindi pa po ito priority)/i.test(trimmed)) break;
    if (trimmed.startsWith('>')) continue;
    kept.push(line);
  }
  return kept.join('\n').trim();
}

export function classifyIncomingMessage({ from = '', subject = '', headers = '', bodyText = '' }) {
  if (
    BOUNCE_FROM_RE.test(String(from)) ||
    BOUNCE_SUBJECT_RE.test(String(subject)) ||
    AUTO_RESPONDER_HEADER_RE.test(String(headers))
  ) {
    return 'ignore';
  }
  const decoded = extractPlainTextFromMime(bodyText, headers);
  const unquoted = stripQuotedReply(decoded);
  const combined = `${subject}\n${unquoted}`;
  if (OPT_OUT_PATTERNS.some((re) => re.test(combined))) {
    return 'opt_out';
  }
  return 'reply';
}

function createImapSession(socket, timeoutMs = 15_000) {
  let rawBuf = Buffer.alloc(0);
  let tagCounter = 0;
  let closed = false;
  let closeError = null;
  let activeWaiter = null;

  function findCompleteTaggedEnd(buf, tag) {
    // Walk buffer respecting IMAP literals {N}\r\n<N bytes> so tags inside email bodies never falsely match
    let offset = 0;
    const tagPrefix = Buffer.from(`${tag} `);
    while (offset < buf.length) {
      const crlf = buf.indexOf('\r\n', offset);
      if (crlf === -1) return -1;
      const lineBuf = buf.subarray(offset, crlf);
      const lineStr = lineBuf.toString('utf8');

      // Check for trailing literal {N}
      const litMatch = lineStr.match(/\{(\d+)\}$/);
      if (litMatch) {
        const litBytes = Number(litMatch[1]);
        const afterLiteral = crlf + 2 + litBytes;
        if (afterLiteral > buf.length) return -1; // Wait for full literal bytes
        offset = afterLiteral;
        continue;
      }

      if (tag === '*' && lineBuf.length > 0) {
        return crlf + 2;
      }
      if (tag !== '*' && lineBuf.subarray(0, tagPrefix.length).equals(tagPrefix)) {
        return crlf + 2;
      }
      offset = crlf + 2;
    }
    return -1;
  }

  function tryResolve() {
    if (!activeWaiter) return;
    const endIdx = findCompleteTaggedEnd(rawBuf, activeWaiter.tag);
    if (endIdx !== -1) {
      const chunk = rawBuf.subarray(0, endIdx).toString('utf8');
      rawBuf = rawBuf.subarray(endIdx);
      const w = activeWaiter;
      activeWaiter = null;
      clearTimeout(w.timer);
      w.resolve(chunk);
      return;
    }
    if (closed) {
      const w = activeWaiter;
      activeWaiter = null;
      clearTimeout(w.timer);
      w.reject(closeError || new Error('IMAP connection closed unexpectedly'));
    }
  }

  socket.on('data', (chunk) => {
    rawBuf = Buffer.concat([rawBuf, Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)]);
    tryResolve();
  });
  socket.on('error', (err) => {
    closed = true;
    closeError = err;
    tryResolve();
  });
  socket.on('end', () => {
    closed = true;
    tryResolve();
  });
  socket.on('close', () => {
    closed = true;
    tryResolve();
  });

  function waitForTag(tag) {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        if (activeWaiter?.resolve === resolve) activeWaiter = null;
        reject(new Error('IMAP response timed out'));
      }, timeoutMs);
      activeWaiter = { tag, resolve, reject, timer };
      tryResolve();
    });
  }

  async function readGreeting() {
    const line = await waitForTag('*');
    if (!/^\*\s+OK/i.test(line)) {
      throw new Error(`Unexpected IMAP greeting: ${line.slice(0, 120)}`);
    }
    return line;
  }

  async function command(cmd) {
    tagCounter++;
    const tag = `A${String(tagCounter).padStart(3, '0')}`;
    socket.write(`${tag} ${cmd}\r\n`);
    const response = await waitForTag(tag);
    const lines = response.trim().split('\r\n');
    const finalLine = lines[lines.length - 1] || '';
    if (!finalLine.startsWith(`${tag} OK`)) {
      throw new Error(`IMAP command failed (${cmd.split(' ')[0]}): ${finalLine.slice(0, 200)}`);
    }
    return response;
  }

  return { readGreeting, command };
}

function defaultConnect(config, timeoutMs) {
  return tls.connect({
    host: config.imapHost,
    port: Number(config.imapPort || 993),
    servername: config.imapHost,
    timeout: timeoutMs,
  });
}

function extractHeaderField(headers, name) {
  const re = new RegExp(`^${name}:\\s*(.+)$`, 'im');
  const m = headers.match(re);
  return m ? m[1].trim() : '';
}

function parseFetchResponse(raw) {
  // Extract literal blocks {N}\r\n<N bytes> from FETCH response (first = headers, second = body snippet)
  const literals = [];
  const buf = Buffer.from(raw, 'utf8');
  let offset = 0;
  while (offset < buf.length) {
    const crlf = buf.indexOf('\r\n', offset);
    if (crlf === -1) break;
    const line = buf.subarray(offset, crlf).toString('utf8');
    const litMatch = line.match(/\{(\d+)\}$/);
    if (litMatch) {
      const len = Number(litMatch[1]);
      const start = crlf + 2;
      const end = Math.min(buf.length, start + len);
      literals.push(buf.subarray(start, end).toString('utf8'));
      offset = end;
      continue;
    }
    offset = crlf + 2;
  }
  const headers = literals[0] || '';
  const rawBody = literals[1] || '';
  const decodedBody = extractPlainTextFromMime(rawBody, headers);
  const unquotedBody = stripQuotedReply(decodedBody);
  return {
    headers,
    from: extractHeaderField(headers, 'From'),
    subject: extractHeaderField(headers, 'Subject'),
    date: extractHeaderField(headers, 'Date'),
    bodyText: rawBody,
    snippet: unquotedBody.replace(/\s+/g, ' ').trim(),
  };
}

export async function verifyImapConnection(config, { connectImpl = defaultConnect, timeoutMs = 15_000 } = {}) {
  if (!config?.imapHost || !config?.imapUser || !config?.imapPass) {
    return { ok: false, error: 'IMAP host, email, and app password are required' };
  }
  const socket = connectImpl(config, timeoutMs);
  const session = createImapSession(socket, timeoutMs);
  try {
    await session.readGreeting();
    await session.command(`LOGIN ${quoteImapString(config.imapUser)} ${quoteImapString(config.imapPass)}`);
    await session.command('EXAMINE INBOX');
    await session.command('LOGOUT').catch(() => {});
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

export async function checkLeadReplies({
  config,
  leadsToCheck = [],
  sinceDate = new Date(Date.now() - 30 * 86_400_000),
  connectImpl = defaultConnect,
  timeoutMs = 15_000,
}) {
  const results = new Map();
  if (!leadsToCheck.length) return results;
  if (!config?.imapHost || !config?.imapUser || !config?.imapPass) {
    throw new Error('IMAP credentials are not configured');
  }

  const socket = connectImpl(config, timeoutMs);
  const session = createImapSession(socket, timeoutMs);
  const imapSince = formatImapDate(sinceDate);

  try {
    await session.readGreeting();
    await session.command(`LOGIN ${quoteImapString(config.imapUser)} ${quoteImapString(config.imapPass)}`);
    // Strictly read-only EXAMINE so unread flags in Kevin's inbox are never altered
    await session.command('EXAMINE INBOX');

    for (const lead of leadsToCheck) {
      const email = String(lead.email || '').trim().toLowerCase();
      if (!email || !email.includes('@')) continue;

      const searchRaw = await session.command(`UID SEARCH SINCE ${imapSince} FROM ${quoteImapString(email)}`);
      const searchMatch = searchRaw.match(/^\*\s+SEARCH([^\r\n]*)/im);
      const uids = searchMatch
        ? searchMatch[1]
            .trim()
            .split(/\s+/)
            .filter((u) => /^\d+$/.test(u))
        : [];
      if (uids.length === 0) continue;

      // Inspect latest matching messages from this lead (up to 3 most recent)
      for (const uid of uids.slice(-3).reverse()) {
        const fetchRaw = await session.command(
          `UID FETCH ${uid} (BODY.PEEK[HEADER.FIELDS (FROM SUBJECT DATE AUTO-SUBMITTED X-AUTOREPLY X-AUTORESPOND PRECEDENCE CONTENT-TRANSFER-ENCODING)] BODY.PEEK[TEXT]<0.4096>)`
        );
        const parsed = parseFetchResponse(fetchRaw);
        const classification = classifyIncomingMessage({
          from: parsed.from || email,
          subject: parsed.subject,
          headers: parsed.headers,
          bodyText: parsed.bodyText,
        });
        if (classification === 'ignore') continue;
        results.set(lead.id, {
          type: classification,
          subject: parsed.subject || '(no subject)',
          snippet: (parsed.snippet || parsed.bodyText).slice(0, 180),
          date: parsed.date || '',
        });
        break;
      }
    }

    await session.command('LOGOUT').catch(() => {});
    return results;
  } finally {
    try {
      socket.destroy();
    } catch {
      // ignore
    }
  }
}
