function stripExtensions(text) {
  return String(text || '').replace(/\b(?:loc(?:al)?|ext(?:ension)?|x)\s*\.?\s*\d+\b/gi, ' ');
}

function formatMobileDisplay(tenDigits) {
  // tenDigits starts with '9', length 10 -> "09XX XXX XXXX"
  return `0${tenDigits.slice(0, 3)} ${tenDigits.slice(3, 6)} ${tenDigits.slice(6, 10)}`;
}

function tryParseMobileSegment(segment) {
  const digits = segment.replace(/\D/g, '');
  if (!digits) return null;

  let tenDigits = null;
  if (digits.length === 11 && digits.startsWith('09')) {
    tenDigits = digits.slice(1);
  } else if (digits.length === 12 && digits.startsWith('639')) {
    tenDigits = digits.slice(2);
  } else if (digits.length === 13 && digits.startsWith('0639')) {
    tenDigits = digits.slice(3);
  } else if (digits.length === 10 && digits.startsWith('9')) {
    tenDigits = digits;
  }

  if (!tenDigits) return null;

  const e164 = `+63${tenDigits}`;
  return {
    normalized: `0${tenDigits}`,
    display: formatMobileDisplay(tenDigits),
    e164,
    isMobile: true,
    waMeUrl: `https://wa.me/63${tenDigits}`,
  };
}

function tryParseLandlineSegment(segment) {
  const digits = segment.replace(/\D/g, '');
  if (!digits) return null;

  let local = null;
  if (digits.startsWith('63') && digits.length >= 10 && digits.length <= 12 && digits[2] !== '9') {
    local = `0${digits.slice(2)}`;
  } else if (digits.startsWith('02') && (digits.length === 9 || digits.length === 10)) {
    local = digits;
  } else if (/^0[3-8]\d{8,9}$/.test(digits)) {
    local = digits;
  } else if (/^[2-8]\d{7}$/.test(digits)) {
    // Metro Manila 8-digit landline without area code
    local = `02${digits}`;
  }

  if (!local) return null;

  let display = local;
  if (local.startsWith('02') && local.length === 10) {
    display = `(02) ${local.slice(2, 6)}-${local.slice(6)}`;
  } else if (local.startsWith('02') && local.length === 9) {
    display = `(02) ${local.slice(2, 5)}-${local.slice(5)}`;
  } else if (local.length === 10) {
    display = `(${local.slice(0, 3)}) ${local.slice(3, 6)}-${local.slice(6)}`;
  }

  return {
    normalized: local,
    display,
    e164: `+63${local.slice(1)}`,
    isMobile: false,
    waMeUrl: null,
  };
}

export function normalizePhPhone(raw) {
  if (raw == null) return null;
  const cleaned = stripExtensions(String(raw)).trim();
  if (!cleaned) return null;

  const segments = cleaned
    .split(/[\/,;|]+|\band\b|\bor\b/i)
    .map((s) => s.trim())
    .filter(Boolean);

  const mobileRegex = /(?:\+?63|0)?\s*\(?\s*9\d{2}\s*\)?[\s.-]*\d{3}[\s.-]*\d{4}/g;

  // Priority 1: Find any valid PH mobile number across segments or embedded regex matches
  for (const seg of segments) {
    const parsed = tryParseMobileSegment(seg);
    if (parsed) return { raw: String(raw).trim(), ...parsed };

    const embedded = seg.match(mobileRegex);
    if (embedded) {
      for (const candidate of embedded) {
        const hit = tryParseMobileSegment(candidate);
        if (hit) return { raw: String(raw).trim(), ...hit };
      }
    }
  }

  // Priority 2: Fall back to first valid PH landline
  for (const seg of segments) {
    const landline = tryParseLandlineSegment(seg);
    if (landline) return { raw: String(raw).trim(), ...landline };
  }

  return null;
}

export function buildWaMeUrl(e164, message) {
  if (!e164) return null;
  const digits = String(e164).replace(/\D/g, '');
  if (!/^639\d{9}$/.test(digits)) return null;
  const base = `https://wa.me/${digits}`;
  if (message && String(message).trim()) {
    return `${base}?text=${encodeURIComponent(String(message))}`;
  }
  return base;
}
