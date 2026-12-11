import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';

export const DEFAULT_SETTINGS = {
  sender_name: 'Mark Kevin',
  sender_brand: '',
  sender_email: 'markkevincacho@gmail.com',
  sender_phone: '09454675801',
  sender_facebook: 'facebook.com/Mkevindesu',
  sender_portfolio: '',
  default_language: 'english',
  serper_api_key: '',
  google_places_api_key: '',
  gemini_api_key: '',
  gemini_model: 'gemini-2.5-flash',
  openai_api_key: '',
  openai_base_url: 'https://api.openai.com/v1',
  openai_model: 'gpt-4o-mini',
  quota_google_places: '800',
  quota_serper: '2000',
};

const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS api_usage (
  provider TEXT NOT NULL,
  year_month TEXT NOT NULL,
  call_count INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (provider, year_month)
);

CREATE TABLE IF NOT EXISTS geocode_cache (
  query_key TEXT PRIMARY KEY,
  lat REAL NOT NULL,
  lng REAL NOT NULL,
  cached_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS overpass_cache (
  cache_key TEXT PRIMARY KEY,
  payload_json TEXT NOT NULL,
  cached_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS campaigns (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  niche TEXT NOT NULL,
  locations_json TEXT NOT NULL,
  provider TEXT NOT NULL DEFAULT 'auto',
  min_rating REAL NOT NULL DEFAULT 0,
  min_reviews INTEGER NOT NULL DEFAULT 0,
  max_results_per_run INTEGER NOT NULL DEFAULT 20,
  max_api_calls_per_run INTEGER NOT NULL DEFAULT 3,
  schedule_enabled INTEGER NOT NULL DEFAULT 0,
  location_index INTEGER NOT NULL DEFAULT 0,
  page_offset INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'active',
  last_run_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS campaign_runs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  campaign_id INTEGER NOT NULL REFERENCES campaigns(id) ON DELETE CASCADE,
  provider TEXT NOT NULL,
  status TEXT NOT NULL,
  added_count INTEGER NOT NULL DEFAULT 0,
  enriched_count INTEGER NOT NULL DEFAULT 0,
  skipped_count INTEGER NOT NULL DEFAULT 0,
  hot_count INTEGER NOT NULL DEFAULT 0,
  api_calls_used INTEGER NOT NULL DEFAULT 0,
  error_message TEXT,
  started_at TEXT NOT NULL,
  finished_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS leads (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  campaign_id INTEGER REFERENCES campaigns(id) ON DELETE SET NULL,
  name TEXT NOT NULL,
  name_normalized TEXT NOT NULL,
  niche TEXT NOT NULL,
  city TEXT NOT NULL DEFAULT '',
  city_normalized TEXT NOT NULL DEFAULT '',
  address TEXT NOT NULL DEFAULT '',
  source_provider TEXT NOT NULL DEFAULT 'manual',
  provider_priority INTEGER NOT NULL DEFAULT 1,
  external_id TEXT,
  google_maps_url TEXT,
  business_status TEXT,
  rating REAL,
  review_count INTEGER,
  phone_raw TEXT,
  phone_normalized TEXT,
  phone_display TEXT,
  phone_e164 TEXT,
  phone_is_mobile INTEGER NOT NULL DEFAULT 0,
  wa_me_url TEXT,
  email TEXT,
  facebook_url TEXT,
  instagram_url TEXT,
  tiktok_url TEXT,
  website_url TEXT,
  root_domain TEXT,
  final_url TEXT,
  website_status TEXT NOT NULL DEFAULT 'missing',
  http_status INTEGER,
  load_time_ms INTEGER,
  score INTEGER NOT NULL DEFAULT 0,
  tier TEXT NOT NULL DEFAULT 'Warm',
  needs_manual_check INTEGER NOT NULL DEFAULT 0,
  audit_findings_json TEXT NOT NULL DEFAULT '[]',
  audited_at TEXT,
  stage TEXT NOT NULL DEFAULT 'New',
  contacted_at TEXT,
  next_followup_at TEXT,
  followup_count INTEGER NOT NULL DEFAULT 0,
  notes TEXT NOT NULL DEFAULT '',
  outreach_drafts_json TEXT,
  mockup_html TEXT,
  mockup_generated_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_leads_provider_ext ON leads(source_provider, external_id);
CREATE INDEX IF NOT EXISTS idx_leads_name_city ON leads(name_normalized, city_normalized);
CREATE INDEX IF NOT EXISTS idx_leads_phone ON leads(phone_normalized);
CREATE INDEX IF NOT EXISTS idx_leads_domain ON leads(root_domain);
CREATE INDEX IF NOT EXISTS idx_leads_stage_tier ON leads(stage, tier);
CREATE INDEX IF NOT EXISTS idx_leads_followup ON leads(next_followup_at);

CREATE TABLE IF NOT EXISTS lead_activities (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  lead_id INTEGER NOT NULL REFERENCES leads(id) ON DELETE CASCADE,
  type TEXT NOT NULL,
  summary TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_lead_activities_lead ON lead_activities(lead_id, created_at);
`;

export function openDatabase(dbPath = 'data/ph-client-finder.db') {
  if (dbPath !== ':memory:') {
    const resolved = path.resolve(dbPath);
    fs.mkdirSync(path.dirname(resolved), { recursive: true });
    dbPath = resolved;
  }

  const db = new DatabaseSync(dbPath);
  if (dbPath !== ':memory:') {
    db.exec('PRAGMA journal_mode = WAL;');
    db.exec('PRAGMA busy_timeout = 5000;');
  }
  db.exec('PRAGMA foreign_keys = ON;');
  db.exec(SCHEMA_SQL);

  const insertSetting = db.prepare('INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)');
  for (const [key, value] of Object.entries(DEFAULT_SETTINGS)) {
    insertSetting.run(key, String(value));
  }

  return db;
}
