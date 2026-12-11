import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import { openDatabase } from '../src/db/database.js';
import { createCampaignsRepo } from '../src/db/campaigns-repo.js';
import { runCli } from '../src/cli.js';

test('CLI status and run-all-scheduled work cleanly against a local SQLite DB', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'phcf-cli-'));
  const dbPath = path.join(tmpDir, 'test.db');
  const db = openDatabase(dbPath);
  const campaign = createCampaignsRepo(db).createCampaign({
    name: 'Makati Cafes',
    niche: 'coffee_shop',
    locations: ['Makati'],
    provider: 'openstreetmap',
    schedule_enabled: true,
  });
  db.close();

  let out = '';
  const mockFetch = async (url) => {
    if (String(url).includes('nominatim')) {
      return new Response(JSON.stringify([{ lat: '14.55', lon: '121.02' }]), { status: 200 });
    }
    return new Response(
      JSON.stringify({ elements: [{ id: 501, tags: { name: 'Kape Makati', phone: '09170001111' } }] }),
      { status: 200 }
    );
  };
  const code = await runCli(['run-all-scheduled'], {
    dbPath,
    fetchImpl: mockFetch,
    auditImpl: async () => ({ websiteStatus: 'missing', extractedContacts: {} }),
    stdout: (s) => (out += s),
    stderr: () => {},
  });
  assert.equal(code, 0);
  assert.match(out, /Added:\s*1/i);

  let statusOut = '';
  const code2 = await runCli(['status'], { dbPath, stdout: (s) => (statusOut += s), stderr: () => {} });
  assert.equal(code2, 0);
  assert.match(statusOut, /Hot leads ready:\s*1/i);

  let runOneOut = '';
  const code3 = await runCli(['run', '--campaign', String(campaign.id)], {
    dbPath,
    fetchImpl: mockFetch,
    auditImpl: async () => ({ websiteStatus: 'missing', extractedContacts: {} }),
    stdout: (s) => (runOneOut += s),
    stderr: () => {},
  });
  assert.equal(code3, 0);
  assert.match(runOneOut, /exhausted/i);

  fs.rmSync(tmpDir, { recursive: true, force: true });
});
