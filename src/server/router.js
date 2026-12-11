import fs from 'node:fs';
import path from 'node:path';

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml; charset=utf-8',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
};

export function sendJson(res, status, data) {
  const payload = JSON.stringify(data);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(payload),
    'Cache-Control': 'no-store',
  });
  res.end(payload);
}

export function sendText(res, status, text, contentType = 'text/plain; charset=utf-8', extraHeaders = {}) {
  res.writeHead(status, {
    'Content-Type': contentType,
    'Content-Length': Buffer.byteLength(text),
    ...extraHeaders,
  });
  res.end(text);
}

export async function readJsonBody(req, maxBytes = 2_097_152) {
  const chunks = [];
  let total = 0;
  for await (const chunk of req) {
    total += chunk.length;
    if (total > maxBytes) {
      const err = new Error('Request body too large');
      err.statusCode = 413;
      throw err;
    }
    chunks.push(chunk);
  }
  if (chunks.length === 0) return {};
  const raw = Buffer.concat(chunks).toString('utf8').trim();
  if (!raw) return {};
  try {
    return JSON.parse(raw);
  } catch {
    const err = new Error('Invalid JSON request body');
    err.statusCode = 400;
    throw err;
  }
}

export function createRouter() {
  const routes = [];

  function add(method, pattern, handler) {
    const paramNames = [];
    const regexStr = pattern
      .replace(/\/+$/, '')
      .replace(/:([A-Za-z0-9_]+)/g, (_m, name) => {
        paramNames.push(name);
        return '([^/]+)';
      });
    routes.push({
      method: method.toUpperCase(),
      regex: new RegExp(`^${regexStr || '/'}$`),
      paramNames,
      handler,
    });
  }

  async function handle(req, res) {
    const url = new URL(req.url || '/', 'http://127.0.0.1');
    const pathname = url.pathname.length > 1 ? url.pathname.replace(/\/+$/, '') : '/';
    const method = (req.method || 'GET').toUpperCase();

    for (const route of routes) {
      if (route.method !== method) continue;
      const match = route.regex.exec(pathname);
      if (!match) continue;
      const params = {};
      route.paramNames.forEach((name, idx) => {
        params[name] = decodeURIComponent(match[idx + 1]);
      });
      await route.handler({ req, res, url, params, query: url.searchParams });
      return true;
    }
    return false;
  }

  return {
    get: (p, h) => add('GET', p, h),
    post: (p, h) => add('POST', p, h),
    patch: (p, h) => add('PATCH', p, h),
    delete: (p, h) => add('DELETE', p, h),
    handle,
  };
}

export function serveStatic(req, res, publicDir) {
  if (!publicDir) return false;
  const method = (req.method || 'GET').toUpperCase();
  if (method !== 'GET' && method !== 'HEAD') return false;

  const url = new URL(req.url || '/', 'http://127.0.0.1');
  let decodedPath;
  try {
    decodedPath = decodeURIComponent(url.pathname);
  } catch {
    sendText(res, 400, 'Bad Request');
    return true;
  }

  if (decodedPath.includes('\0') || decodedPath.includes('..') || decodedPath.includes('\\')) {
    sendText(res, 403, 'Forbidden');
    return true;
  }

  const rootResolved = path.resolve(publicDir);
  const relPath = decodedPath === '/' ? 'index.html' : decodedPath.replace(/^\/+/, '');
  const fullPath = path.resolve(rootResolved, relPath);

  if (fullPath !== rootResolved && !fullPath.startsWith(rootResolved + path.sep)) {
    sendText(res, 403, 'Forbidden');
    return true;
  }

  if (!fs.existsSync(fullPath) || !fs.statSync(fullPath).isFile()) {
    return false;
  }

  const ext = path.extname(fullPath).toLowerCase();
  const mime = MIME_TYPES[ext] || 'application/octet-stream';
  const buf = fs.readFileSync(fullPath);
  res.writeHead(200, {
    'Content-Type': mime,
    'Content-Length': buf.length,
    'Cache-Control': 'no-cache',
  });
  if (method === 'HEAD') {
    res.end();
  } else {
    res.end(buf);
  }
  return true;
}
