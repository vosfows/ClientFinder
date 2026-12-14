import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { createAppServer } from '../src/server/server.js';
import { generateBrandPng, generateBrandIco } from '../src/utils/ico-generator.js';
import {
  findBrowserExecutable,
  buildBrowserArgs,
  launchDesktopApp,
} from '../desktop/launcher.js';

test('ico-generator produces a valid PNG and Windows ICO containing embedded PNG bytes', () => {
  const png = generateBrandPng(64);
  assert.deepEqual([...png.subarray(0, 8)], [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  assert.equal(png.readUInt32BE(16), 64);
  assert.equal(png.readUInt32BE(20), 64);

  const ico = generateBrandIco([32, 64, 256]);
  // ICO header: reserved=0, type=1 (icon), count=3
  assert.equal(ico.readUInt16LE(0), 0);
  assert.equal(ico.readUInt16LE(2), 1);
  assert.equal(ico.readUInt16LE(4), 3);
  // First image payload offset (6 + 3*16 = 54) starts with PNG signature
  const offset0 = ico.readUInt32LE(6 + 12);
  assert.equal(offset0, 54);
  assert.deepEqual([...ico.subarray(offset0, offset0 + 4)], [0x89, 0x50, 0x4e, 0x47]);
});

test('POST /api/shutdown invokes callback on localhost and rejects non-localhost Host header (Review Focus #3)', async () => {
  let shutdownCalled = false;
  const app = createAppServer({
    dbPath: ':memory:',
    onShutdown: () => {
      shutdownCalled = true;
    },
  });
  try {
    const blocked = await app.inject({
      method: 'POST',
      url: '/api/shutdown',
      headers: { host: 'evil.example.com' },
    });
    assert.equal(blocked.status, 403);
    assert.equal(shutdownCalled, false);

    const ok = await app.inject({
      method: 'POST',
      url: '/api/shutdown',
      headers: { host: '127.0.0.1:3456' },
    });
    assert.equal(ok.status, 200);
    assert.equal(shutdownCalled, true);
  } finally {
    await app.close();
  }
});

test('POST /api/restart invokes callback on localhost, rejects non-localhost Host header, and /api/health returns bootId', async () => {
  let restartCalled = false;
  const app = createAppServer({
    dbPath: ':memory:',
    onRestart: () => {
      restartCalled = true;
    },
  });
  try {
    const health = (await app.inject({ method: 'GET', url: '/api/health' })).json();
    assert.equal(health.ok, true);
    assert.ok(typeof health.bootId === 'string' && health.bootId.length > 0, 'health should return bootId');

    const staticRes = await app.inject({ method: 'GET', url: '/styles.css' });
    assert.equal(staticRes.status, 200);
    assert.equal(staticRes.headers['Cache-Control'], 'no-store');

    const blocked = await app.inject({
      method: 'POST',
      url: '/api/restart',
      headers: { host: 'evil.example.com' },
    });
    assert.equal(blocked.status, 403);
    assert.equal(restartCalled, false);

    const ok = await app.inject({
      method: 'POST',
      url: '/api/restart',
      headers: { host: '127.0.0.1:3456' },
    });
    assert.equal(ok.status, 200);
    const body = ok.json();
    assert.equal(body.ok, true);
    assert.equal(body.restarting, true);
    assert.equal(body.bootId, health.bootId);
    assert.equal(restartCalled, true);
  } finally {
    await app.close();
  }
});

test('findBrowserExecutable prioritizes Edge > Chrome > Brave and buildBrowserArgs sets isolated app mode', () => {
  const fakeExists = (p) => p.endsWith('brave.exe');
  assert.match(findBrowserExecutable({ existsSync: fakeExists }), /brave\.exe$/i);

  const args = buildBrowserArgs({
    url: 'http://127.0.0.1:3456',
    userDataDir: 'C:\\app\\data\\app-profile',
  });
  assert.ok(args.includes('--app=http://127.0.0.1:3456'));
  assert.ok(args.includes('--user-data-dir=C:\\app\\data\\app-profile'));
  assert.ok(args.includes('--disable-background-mode'));
});

test('launchDesktopApp starts server, waits for health, launches app window, and shuts down server on close', async () => {
  let serverHealthy = false;
  let shutdownHit = false;
  const spawned = [];

  const mockFetch = async (url, opts) => {
    if (String(url).endsWith('/api/health')) {
      if (!serverHealthy) throw new Error('ECONNREFUSED');
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    }
    if (String(url).endsWith('/api/shutdown') && opts?.method === 'POST') {
      shutdownHit = true;
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    }
    return new Response('Not Found', { status: 404 });
  };

  const mockSpawn = (cmd, args) => {
    spawned.push({ cmd, args });
    const child = new EventEmitter();
    child.killed = false;
    child.kill = () => {
      child.killed = true;
    };
    if (args.some((a) => String(a).includes('server.js'))) {
      setTimeout(() => {
        serverHealthy = true;
      }, 10);
    } else {
      // Simulate user closing the app window after 25ms
      setTimeout(() => child.emit('exit', 0), 25);
    }
    return child;
  };

  const result = await launchDesktopApp({
    port: 3456,
    projectRoot: 'C:\\fake\\ph-client-finder',
    fetchImpl: mockFetch,
    spawnImpl: mockSpawn,
    existsSync: (p) => p.endsWith('msedge.exe'),
    healthPollMs: 5,
    healthTimeoutMs: 500,
  });

  assert.equal(result.startedServer, true);
  assert.equal(result.shutDownServer, true);
  assert.equal(shutdownHit, true);
  assert.equal(spawned.length, 2);
});

test('launchDesktopApp reuses already-running server and does not shut it down on exit (Review Focus #1)', async () => {
  let shutdownHit = false;
  const spawned = [];

  const mockFetch = async (url, opts) => {
    if (String(url).endsWith('/api/health')) {
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    }
    if (String(url).endsWith('/api/shutdown') && opts?.method === 'POST') {
      shutdownHit = true;
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    }
    return new Response('Not Found', { status: 404 });
  };

  const mockSpawn = (cmd, args) => {
    spawned.push({ cmd, args });
    const child = new EventEmitter();
    setTimeout(() => child.emit('exit', 0), 15);
    return child;
  };

  const result = await launchDesktopApp({
    port: 3456,
    projectRoot: 'C:\\fake\\ph-client-finder',
    fetchImpl: mockFetch,
    spawnImpl: mockSpawn,
    existsSync: (p) => p.endsWith('msedge.exe'),
  });

  assert.equal(result.startedServer, false);
  assert.equal(result.shutDownServer, false);
  assert.equal(shutdownHit, false);
  assert.equal(spawned.length, 1);
});

test('launchDesktopApp restarts a stale server when /api/health reports an older appVersion', async () => {
  let version = '1.0.0';
  let shutdownCalled = false;
  let serverSpawned = false;

  const mockFetch = async (url, opts) => {
    if (String(url).endsWith('/api/health')) {
      return new Response(JSON.stringify({ ok: true, appVersion: version }), { status: 200 });
    }
    if (String(url).endsWith('/api/shutdown') && opts?.method === 'POST') {
      shutdownCalled = true;
      version = null;
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    }
    return new Response('Not Found', { status: 404 });
  };

  const mockSpawn = (_cmd, args) => {
    const child = new EventEmitter();
    child.killed = false;
    child.kill = () => {
      child.killed = true;
    };
    if (args.some((a) => String(a).includes('server.js'))) {
      serverSpawned = true;
      setTimeout(() => {
        version = '1.2.0';
      }, 10);
    } else {
      setTimeout(() => child.emit('exit', 0), 25);
    }
    return child;
  };

  const res = await launchDesktopApp({
    port: 3456,
    expectedAppVersion: '1.2.0',
    projectRoot: 'C:\\fake\\ph-client-finder',
    fetchImpl: mockFetch,
    spawnImpl: mockSpawn,
    existsSync: (p) => p.endsWith('msedge.exe'),
    healthPollMs: 5,
    healthTimeoutMs: 500,
  });

  assert.equal(shutdownCalled, true);
  assert.equal(serverSpawned, true);
  assert.equal(res.startedServer, true);
});
