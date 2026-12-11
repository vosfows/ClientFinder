// Google Places returns OPERATIONAL / CLOSED_TEMPORARILY / CLOSED_PERMANENTLY.
// Serper passes the Maps label through as free text. Normalize both into one
// stored state so the dashboard can filter on it without string matching.

export const BUSINESS_STATES = ['operational', 'temporarily_closed', 'permanently_closed', 'unknown'];

const PERMANENT_RE = /\b(?:permanent(?:ly)?|closed[_ ]permanent(?:ly)?|shut\s+down)\b/i;
const TEMPORARY_RE = /\b(?:temporar(?:y|ily)|closed[_ ]temporar(?:y|ily)|suspended)\b/i;
const OPERATIONAL_RE = /\b(?:operational|open(?:ed)?|active)\b/i;

export function classifyBusinessState(rawStatus) {
  const raw = String(rawStatus || '').trim();
  if (!raw) return 'unknown';
  if (PERMANENT_RE.test(raw)) return 'permanently_closed';
  if (TEMPORARY_RE.test(raw)) return 'temporarily_closed';
  if (OPERATIONAL_RE.test(raw)) return 'operational';
  return 'unknown';
}

export function businessStateLabel(state) {
  if (state === 'permanently_closed') return 'Permanently Closed';
  if (state === 'temporarily_closed') return 'Temporarily Closed';
  if (state === 'operational') return 'Operating';
  return 'Status Unknown';
}

export function isClosedState(state) {
  return state === 'permanently_closed' || state === 'temporarily_closed';
}
