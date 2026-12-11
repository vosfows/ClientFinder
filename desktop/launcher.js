import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { APP_VERSION } from '../src/config/version.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const DEFAULT_PROJECT_ROOT = path.resolve(__dirname, '..');

export function getDefaultBrowserCandidates(env = process.env) {
  const pf = env.ProgramFiles || 'C:\\Program Files';
  const pf86 = env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)';
  const local = env.LocalAppData || '';
  return [
    path.join(pf86, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
    path.join(pf, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
    path.join(pf, 'Google', 'Chrome', 'Application', 'chrome.exe'),
    path.join(pf86, 'Google', 'Chrome', 'Application', 'chrome.exe'),
    local ? path.join(local, 'Google', 'Chrome', 'Application', 'chrome.exe') : null,
    path.join(pf, 'BraveSoftware', 'Brave-Browser', 'Application', 'brave.exe'),
    local ? path.join(local, 'BraveSoftware', 'Brave-Browser', 'Application', 'brave.exe') : null,
  ].filter(Boolean);
}

export function findBrowserExecutable({ candidates = getDefaultBrowserCandidates(), existsSync = fs.existsSync } = {}) {
  for (const candidate of candidates) {
    if (existsSync(candidate)) return candidate;
  }
  return null;
}

export function buildBrowserArgs({ url, userDataDir, width = 1360, height = 860 }) {
  return [
    `--app=${url}`,
    `--user-data-dir=${userDataDir}`,
    `--window-size=${width},${height}`,
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-background-mode',
  ];
}

async function getServerHealth(baseUrl, fetchImpl) {
  try {
    const res = await fetchImpl(`${baseUrl}/api/health`);
    if (!res.ok) return null;
    const data = await res.json().catch(() => null);
    return data?.ok ? data : null;
  } catch {
    return null;
  }
}

export async function waitForHealth(
  baseUrl,
  { fetchImpl = globalThis.fetch, timeoutMs = 8000, intervalMs = 150, expectedAppVersion = null } = {}
) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() <= deadline) {
    const health = await getServerHealth(baseUrl, fetchImpl);
    if (health && (!expectedAppVersion || health.appVersion === expectedAppVersion)) {
      return true;
    }
    await new Promise((r) => setTimeout(r, intervalMs));
  }
  return false;
}

export async function launchDesktopApp({
  port = Number(process.env.PORT || 3456),
  expectedAppVersion = null,
  projectRoot = DEFAULT_PROJECT_ROOT,
  fetchImpl = globalThis.fetch,
  spawnImpl = spawn,
  existsSync = fs.existsSync,
  healthTimeoutMs = 8000,
  healthPollMs = 150,
} = {}) {
  const baseUrl = `http://127.0.0.1:${port}`;
  let startedServer = false;
  let serverChild = null;
  let logFd = null;

  let health = await getServerHealth(baseUrl, fetchImpl);
  if (health && expectedAppVersion && health.appVersion !== expectedAppVersion) {
    try {
      await fetchImpl(`${baseUrl}/api/shutdown`, { method: 'POST' });
    } catch {
      // ignore if older server lacked /api/shutdown
    }
    await new Promise((r) => setTimeout(r, 150));
    health = await getServerHealth(baseUrl, fetchImpl);
    if (health && health.appVersion !== expectedAppVersion) {
      health = null;
    }
  }

  if (!health) {
    const dataDir = path.join(projectRoot, 'data');
    let stdio = 'ignore';
    try {
      if (spawnImpl === spawn) {
        fs.mkdirSync(dataDir, { recursive: true });
        logFd = fs.openSync(path.join(dataDir, 'server.log'), 'a');
        stdio = ['ignore', logFd, logFd];
      }
    } catch {
      stdio = 'ignore';
    }

    const serverScript = path.join(projectRoot, 'src', 'server', 'server.js');
    serverChild = spawnImpl(process.execPath, [serverScript], {
      cwd: projectRoot,
      env: { ...process.env, PORT: String(port) },
      windowsHide: true,
      stdio,
    });
    startedServer = true;

    const healthy = await waitForHealth(baseUrl, {
      fetchImpl,
      timeoutMs: healthTimeoutMs,
      intervalMs: healthPollMs,
      expectedAppVersion,
    });
    if (!healthy) {
      try {
        serverChild?.kill?.();
      } catch {
        // ignore
      }
      if (logFd != null) {
        try {
          fs.closeSync(logFd);
        } catch {
          // ignore
        }
      }
      throw new Error(`PH Client Finder server failed to start on ${baseUrl}`);
    }
  }

  const browserExe = findBrowserExecutable({ existsSync });
  const profileDir = path.join(projectRoot, 'data', 'app-profile');
  if (spawnImpl === spawn) {
    try {
      fs.mkdirSync(profileDir, { recursive: true });
    } catch {
      // ignore
    }
  }

  let browserChild;
  if (browserExe) {
    browserChild = spawnImpl(browserExe, buildBrowserArgs({ url: baseUrl, userDataDir: profileDir }), {
      cwd: projectRoot,
      windowsHide: false,
      stdio: 'ignore',
    });
  } else {
    // Fallback to Windows default browser if no Chromium browser is found
    browserChild = spawnImpl('cmd.exe', ['/c', 'start', '""', baseUrl], {
      cwd: projectRoot,
      windowsHide: true,
      stdio: 'ignore',
    });
  }

  await new Promise((resolve) => {
    browserChild.once('exit', resolve);
    browserChild.once('error', resolve);
  });

  let shutDownServer = false;
  if (startedServer) {
    try {
      await fetchImpl(`${baseUrl}/api/shutdown`, { method: 'POST' });
      shutDownServer = true;
    } catch {
      // Fall back to killing spawned child
    }
    if (serverChild && !serverChild.killed) {
      setTimeout(() => {
        try {
          if (!serverChild.killed) serverChild.kill();
        } catch {
          // ignore
        }
      }, 800).unref?.();
    }
    if (logFd != null) {
      try {
        fs.closeSync(logFd);
      } catch {
        // ignore
      }
    }
  }

  return { baseUrl, browserExe, startedServer, shutDownServer };
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  launchDesktopApp({ expectedAppVersion: APP_VERSION }).catch((err) => {
    const logPath = path.join(DEFAULT_PROJECT_ROOT, 'data', 'launcher-error.log');
    try {
      fs.mkdirSync(path.dirname(logPath), { recursive: true });
      fs.appendFileSync(logPath, `[${new Date().toISOString()}] ${err.stack || err.message}\n`);
    } catch {
      // ignore
    }
    process.exitCode = 1;
  });
}
