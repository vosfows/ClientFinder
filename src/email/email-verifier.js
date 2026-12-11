import dns from 'node:dns';

const EMAIL_SYNTAX_RE = /^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,15}$/i;

const BLOCKED_LOCAL_PREFIXES = new Set([
  'noreply',
  'no-reply',
  'no_reply',
  'donotreply',
  'do-not-reply',
  'do_not_reply',
  'mailer-daemon',
  'postmaster',
  'bounce',
  'bounces',
  'abuse',
  'webmaster',
  'root',
  'daemon',
  'unsubscribe',
]);

const BLOCKED_DOMAINS = new Set([
  'example.com',
  'example.org',
  'example.net',
  'test.com',
  'invalid',
  'localhost',
  'wixpress.com',
  'sentry.io',
  'mailinator.com',
  'guerrillamail.com',
  '10minutemail.com',
]);

export async function verifyDeliverableEmail(
  rawEmail,
  { resolveMxImpl = (domain) => dns.promises.resolveMx(domain), cache = null, timeoutMs = 5000 } = {}
) {
  const email = String(rawEmail || '').trim().toLowerCase();
  if (!email || !EMAIL_SYNTAX_RE.test(email)) {
    return { ok: false, reason: 'Invalid email syntax' };
  }

  const [localPart, domain] = email.split('@');
  if (BLOCKED_LOCAL_PREFIXES.has(localPart) || /^(no[-_]?reply|do[-_]?not[-_]?reply)/i.test(localPart)) {
    return { ok: false, reason: `Non-replyable address (${localPart}@)` };
  }
  if (BLOCKED_DOMAINS.has(domain) || domain.endsWith('.invalid') || domain.endsWith('.local')) {
    return { ok: false, reason: `Blocked or invalid email domain (${domain})` };
  }

  if (cache && cache.has(domain)) {
    return cache.get(domain);
  }

  let timer;
  try {
    const mxRecords = await Promise.race([
      resolveMxImpl(domain),
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error('DNS MX lookup timed out')), timeoutMs);
      }),
    ]);
    const valid = Array.isArray(mxRecords) && mxRecords.length > 0;
    const outcome = valid ? { ok: true } : { ok: false, reason: `No MX records for domain ${domain}` };
    cache?.set(domain, outcome);
    return outcome;
  } catch (err) {
    const outcome = { ok: false, reason: `Email domain ${domain} failed MX lookup (${err.code || err.message})` };
    cache?.set(domain, outcome);
    return outcome;
  } finally {
    if (timer) clearTimeout(timer);
  }
}
