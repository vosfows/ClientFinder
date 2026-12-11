import { DEFAULT_SETTINGS } from './database.js';

const NUMERIC_KEYS = new Set(['quota_google_places', 'quota_serper']);
const ALLOWED_KEYS = new Set(Object.keys(DEFAULT_SETTINGS));

export function currentYearMonth(nowIso = new Date().toISOString()) {
  return String(nowIso).slice(0, 7);
}

export function createSettingsRepo(db) {
  const selectAll = db.prepare('SELECT key, value FROM settings');
  const upsertSetting = db.prepare(
    'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value'
  );
  const selectUsage = db.prepare('SELECT call_count FROM api_usage WHERE provider = ? AND year_month = ?');
  const upsertUsage = db.prepare(`
    INSERT INTO api_usage (provider, year_month, call_count, updated_at)
    VALUES (?, ?, ?, ?)
    ON CONFLICT(provider, year_month)
    DO UPDATE SET call_count = call_count + excluded.call_count, updated_at = excluded.updated_at
  `);

  function getSettings() {
    const out = { ...DEFAULT_SETTINGS };
    for (const row of selectAll.all()) {
      out[row.key] = row.value;
    }
    for (const key of NUMERIC_KEYS) {
      const parsed = Number(out[key]);
      out[key] = Number.isFinite(parsed) && parsed >= 0 ? parsed : Number(DEFAULT_SETTINGS[key]);
    }
    return out;
  }

  function updateSettings(patch = {}) {
    for (const [key, value] of Object.entries(patch)) {
      if (!ALLOWED_KEYS.has(key) || value === undefined) continue;
      if (NUMERIC_KEYS.has(key)) {
        const num = Math.max(0, Math.floor(Number(value) || 0));
        upsertSetting.run(key, String(num));
      } else {
        upsertSetting.run(key, String(value ?? '').trim());
      }
    }
    return getSettings();
  }

  function getMonthlyUsage(provider, yearMonth = currentYearMonth()) {
    const row = selectUsage.get(provider, yearMonth);
    return row ? Number(row.call_count) : 0;
  }

  function incrementUsage(provider, count = 1, yearMonth = currentYearMonth()) {
    if (!count || count <= 0) return getMonthlyUsage(provider, yearMonth);
    upsertUsage.run(provider, yearMonth, count, new Date().toISOString());
    return getMonthlyUsage(provider, yearMonth);
  }

  function getQuotaCap(provider, settings = getSettings()) {
    if (provider === 'google_places') return settings.quota_google_places;
    if (provider === 'serper') return settings.quota_serper;
    return Infinity;
  }

  function isQuotaAvailable(provider, needed = 1, yearMonth = currentYearMonth()) {
    const cap = getQuotaCap(provider);
    if (!Number.isFinite(cap)) return true;
    return getMonthlyUsage(provider, yearMonth) + needed <= cap;
  }

  function getQuotaSummary(yearMonth = currentYearMonth()) {
    const settings = getSettings();
    return {
      year_month: yearMonth,
      serper: { used: getMonthlyUsage('serper', yearMonth), cap: settings.quota_serper },
      google_places: { used: getMonthlyUsage('google_places', yearMonth), cap: settings.quota_google_places },
      openstreetmap: { used: getMonthlyUsage('openstreetmap', yearMonth), cap: null },
    };
  }

  return {
    getSettings,
    updateSettings,
    getMonthlyUsage,
    incrementUsage,
    getQuotaCap,
    isQuotaAvailable,
    getQuotaSummary,
  };
}
