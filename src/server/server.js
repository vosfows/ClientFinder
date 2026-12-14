import dns from 'node:dns';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { Readable } from 'node:stream';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { openDatabase } from '../db/database.js';
import { createSettingsRepo } from '../db/settings-repo.js';
import { auditWebsite } from '../audit/site-auditor.js';
import { runPageSpeedAudit } from '../audit/pagespeed.js';
import { runFollowupCycle } from '../services/followup-engine.js';
import { createRouter, sendJson, sendText, serveStatic } from './router.js';
import { registerApiRoutes } from './api-routes.js';

try {
  dns.setDefaultResultOrder('ipv4first');
} catch {
  // ignore
}

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PROJECT_ROOT = path.resolve(__dirname, '..', '..');

export function createAppServer({
  dbPath = path.join(PROJECT_ROOT, 'data', 'ph-client-finder.db'),
  host = '127.0.0.1',
  port = Number(process.env.PORT || 3456),
  publicDir = path.join(PROJECT_ROOT, 'public'),
  fetchImpl = globalThis.fetch,
  auditImpl = auditWebsite,
  pagespeedImpl = runPageSpeedAudit,
  onShutdown = null,
  onRestart = null,
  mailDeps = {},
  enableBackgroundFollowups = false,
} = {}) {
  const db = openDatabase(dbPath);
  const router = createRouter();
  const bootId = `${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  registerApiRoutes(router, { db, fetchImpl, auditImpl, pagespeedImpl, onShutdown, onRestart, bootId, mailDeps });

  let bgTimer = null;
  let bgRunning = false;
  let lastBgRunMs = 0;

  if (enableBackgroundFollowups) {
    bgTimer = setInterval(async () => {
      if (bgRunning) return;
      const mailConfig = createSettingsRepo(db).getResolvedMailConfig();
      const intervalMin = mailConfig.autoFollowupIntervalMin;
      if (!intervalMin || intervalMin <= 0 || !mailConfig.smtpConfigured || !mailConfig.imapConfigured) return;
      if (Date.now() - lastBgRunMs < intervalMin * 60_000) return;

      bgRunning = true;
      lastBgRunMs = Date.now();
      try {
        await runFollowupCycle({
          db,
          smtpSendImpl: mailDeps.smtpSendImpl,
          imapCheckImpl: mailDeps.imapCheckImpl,
          resolveMxImpl: mailDeps.resolveMxImpl,
          fetchImpl,
        });
      } catch (err) {
        console.error(`[followups] background check error: ${err.message}`);
      } finally {
        bgRunning = false;
      }
    }, 60_000);
    bgTimer.unref?.();
  }

  async function requestListener(req, res) {
    try {
      const handledApi = await router.handle(req, res);
      if (handledApi) return;

      const handledStatic = serveStatic(req, res, publicDir);
      if (handledStatic) return;

      if ((req.url || '').startsWith('/api/')) {
        sendJson(res, 404, { error: 'API endpoint not found' });
      } else {
        sendText(res, 404, 'Not Found');
      }
    } catch (err) {
      const status = err.statusCode || 500;
      sendJson(res, status, { error: status >= 500 ? 'Internal server error' : err.message });
    }
  }

  const server = http.createServer(requestListener);

  function inject({ method = 'GET', url = '/', headers = {}, body = null } = {}) {
    return new Promise((resolve, reject) => {
      const payload =
        body == null
          ? null
          : typeof body === 'string' || Buffer.isBuffer(body)
            ? body
            : JSON.stringify(body);
      const req = Readable.from(payload ? [Buffer.from(payload)] : []);
      req.method = method.toUpperCase();
      req.url = url;
      req.headers = { ...headers };

      const chunks = [];
      let statusCode = 200;
      let resHeaders = {};
      const res = {
        writeHead(code, hdrs = {}) {
          statusCode = code;
          resHeaders = { ...resHeaders, ...hdrs };
        },
        setHeader(k, v) {
          resHeaders[k] = v;
        },
        end(data) {
          if (data) chunks.push(Buffer.isBuffer(data) ? data : Buffer.from(String(data)));
          const buf = Buffer.concat(chunks);
          const text = buf.toString('utf8');
          resolve({
            status: statusCode,
            headers: resHeaders,
            body: buf,
            text: () => text,
            json: () => JSON.parse(text),
          });
        },
      };

      Promise.resolve(requestListener(req, res)).catch(reject);
    });
  }

  function start() {
    return new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(port, host, () => {
        const addr = server.address();
        resolve({ host, port: addr.port });
      });
    });
  }

  function close() {
    return new Promise((resolve) => {
      if (bgTimer) {
        clearInterval(bgTimer);
        bgTimer = null;
      }
      const finish = () => {
        try {
          db.close();
        } catch {
          // ignore already closed
        }
        resolve();
      };
      if (server.listening) {
        server.close(finish);
      } else {
        finish();
      }
    });
  }

  return { server, db, requestListener, inject, start, close };
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  let appRef = null;
  let isRestarting = false;
  appRef = createAppServer({
    enableBackgroundFollowups: true,
    onShutdown: () => {
      setTimeout(() => {
        appRef.close().then(() => process.exit(0));
      }, 60);
    },
    onRestart: () => {
      if (isRestarting) return;
      isRestarting = true;
      setTimeout(() => {
        appRef.close().then(() => {
          let stdio = 'ignore';
          let logFd = null;
          try {
            const dataDir = path.join(PROJECT_ROOT, 'data');
            fs.mkdirSync(dataDir, { recursive: true });
            logFd = fs.openSync(path.join(dataDir, 'server.log'), 'a');
            stdio = ['ignore', logFd, logFd];
          } catch {
            stdio = 'ignore';
          }
          const child = spawn(process.execPath, [__filename], {
            cwd: PROJECT_ROOT,
            env: { ...process.env },
            detached: true,
            windowsHide: true,
            stdio,
          });
          child.unref();
          if (logFd != null) {
            try {
              fs.closeSync(logFd);
            } catch {
              // ignore
            }
          }
          process.exit(0);
        });
      }, 60);
    },
  });
  appRef
    .start()
    .then(({ host, port }) => {
      console.log(`PH Client Finder running at http://${host}:${port}`);
    })
    .catch((err) => {
      if (err.code === 'EADDRINUSE') {
        console.error(`Port ${process.env.PORT || 3456} is already in use. PH Client Finder may already be running.`);
      } else {
        console.error(`Failed to start PH Client Finder: ${err.message}`);
      }
      process.exitCode = 1;
    });
}
