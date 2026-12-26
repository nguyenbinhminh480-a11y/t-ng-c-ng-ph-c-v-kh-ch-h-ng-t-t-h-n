// Máy chủ tệp tĩnh cho thư mục web/, không dùng thư viện ngoài.
// Mặc định chạy HTTP tại 0.0.0.0:3000; khi cấu hình TLS_CERT + TLS_KEY sẽ tự bật HTTPS TLS 1.3 + X25519MLKEM768.
import { createServer as createHttpServer } from 'node:http';
import { createServer as createHttpsServer } from 'node:https';
import { createReadStream } from 'node:fs';
import { readFile, realpath, stat } from 'node:fs/promises';
import path from 'node:path';
import { buildTlsOptions, PQC_ONLY_GROUP, TLS_MIN_VERSION } from './tls.mjs';
import { CSP } from './stamp.mjs';

const DEFAULT_ROOT = path.resolve(import.meta.dirname, '../web');
const NO_CACHE_EXT = new Set(['.html', '.json', '.webmanifest', '.js', '.css']);
export const SERVER_TIMEOUTS = Object.freeze({ headersTimeout: 15_000, requestTimeout: 30_000, keepAliveTimeout: 5_000 });

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.bin': 'application/octet-stream',
};

function isInsideRoot(target, base) {
  const prefix = base.endsWith(path.sep) ? base : `${base}${path.sep}`;
  return target === base || target.startsWith(prefix);
}

function securityHeaders(req, cspValue) {
  const headers = {
    'x-content-type-options': 'nosniff',
    'referrer-policy': 'no-referrer',
    'permissions-policy': 'camera=(), microphone=(), geolocation=()',
  };
  if (cspValue) headers['content-security-policy'] = cspValue;
  if (req.socket && req.socket.encrypted) {
    headers['strict-transport-security'] = 'max-age=31536000; includeSubDomains';
  }
  return headers;
}

function sendError(req, res, code, message, headOnly, cspValue) {
  const body = `${message}\n`;
  res.writeHead(code, {
    ...securityHeaders(req, cspValue),
    'content-type': 'text/plain; charset=utf-8',
    'content-length': Buffer.byteLength(body),
  });
  res.end(headOnly ? undefined : body);
}

export function createStaticServer(rootDir = DEFAULT_ROOT, { tls, csp = Boolean(tls) } = {}) {
  const root = path.resolve(rootDir);
  const cspValue = typeof csp === 'string' ? csp : csp ? CSP : '';
  let realRootPromise = null;
  const getRealRoot = () => (realRootPromise ??= realpath(root).catch(err => { realRootPromise = null; throw err; }));

  const handler = async (req, res) => {
    const method = req.method || 'GET';
    const headOnly = method === 'HEAD';
    if (method !== 'GET' && !headOnly) {
      res.setHeader('allow', 'GET, HEAD');
      return sendError(req, res, 405, 'Method Not Allowed', false, cspValue);
    }

    const [rawPath, rawQuery = ''] = (req.url || '/').split('?');
    let pathname;
    try {
      pathname = decodeURIComponent(rawPath);
    } catch {
      return sendError(req, res, 400, 'Bad Request', headOnly, cspValue);
    }

    // Chặn tuyệt đối đường dẫn thoát khỏi thư mục gốc (traversal) hoặc chứa byte rỗng.
    if (pathname.includes('\0')) {
      return sendError(req, res, 400, 'Bad Request', headOnly, cspValue);
    }

    const relative = pathname.replace(/^\/+/, '');
    const lexicalPath = path.resolve(root, relative || 'index.html');
    if (!isInsideRoot(lexicalPath, root)) {
      return sendError(req, res, 403, 'Forbidden', headOnly, cspValue);
    }

    let filePath;
    let info;
    try {
      const realRoot = await getRealRoot();
      filePath = await realpath(lexicalPath);
      if (!isInsideRoot(filePath, realRoot)) {
        return sendError(req, res, 403, 'Forbidden', headOnly, cspValue);
      }
      info = await stat(filePath);
      if (info.isDirectory()) {
        filePath = await realpath(path.join(filePath, 'index.html'));
        if (!isInsideRoot(filePath, realRoot)) {
          return sendError(req, res, 403, 'Forbidden', headOnly, cspValue);
        }
        info = await stat(filePath);
      }
      if (!info.isFile()) {
        return sendError(req, res, 404, 'Not Found', headOnly, cspValue);
      }
    } catch (err) {
      return sendError(req, res, err?.code === 'ELOOP' ? 403 : 404, err?.code === 'ELOOP' ? 'Forbidden' : 'Not Found', headOnly, cspValue);
    }

    const ext = path.extname(filePath).toLowerCase();
    const headers = {
      ...securityHeaders(req, cspValue),
      'content-type': MIME[ext] || 'application/octet-stream',
      'content-length': info.size,
    };
    if (NO_CACHE_EXT.has(ext)) {
      headers['cache-control'] = 'no-cache';
    } else if (ext === '.woff2' || (ext === '.bin' && new URLSearchParams(rawQuery).has('h'))) {
      headers['cache-control'] = 'public, max-age=31536000, immutable';
    }

    res.writeHead(200, headers);
    if (headOnly) {
      res.end();
      return;
    }

    const stream = createReadStream(filePath);
    stream.on('error', () => {
      if (!res.headersSent) {
        sendError(req, res, 500, 'Internal Server Error', false, cspValue);
      } else {
        res.destroy();
      }
    });
    stream.pipe(res);
  };

  const server = tls ? createHttpsServer(buildTlsOptions(tls), handler) : createHttpServer(handler);
  Object.assign(server, SERVER_TIMEOUTS);
  return server;
}

async function startFromEnv() {
  const port = Number(process.env.PORT) || 3000;
  const host = process.env.HOST || '0.0.0.0';
  const certPath = process.env.TLS_CERT;
  const keyPath = process.env.TLS_KEY;

  if (Boolean(certPath) !== Boolean(keyPath)) {
    throw new Error('Cần cấu hình đồng thời cả TLS_CERT và TLS_KEY để bật HTTPS.');
  }

  let tls;
  if (certPath && keyPath) {
    const [cert, key, ca] = await Promise.all([
      readFile(certPath),
      readFile(keyPath),
      process.env.TLS_CA ? readFile(process.env.TLS_CA) : Promise.resolve(undefined),
    ]);
    tls = {
      cert,
      key,
      ca,
      strictChain: process.env.TLS_STRICT_CHAIN !== 'false',
    };
  }

  const csp = process.env.SERVE_CSP ? process.env.SERVE_CSP !== 'false' : Boolean(tls);
  const server = createStaticServer(DEFAULT_ROOT, { tls, csp });
  server.listen(port, host, () => {
    const proto = tls ? 'https' : 'http';
    const note = tls ? ` (${TLS_MIN_VERSION} · ${PQC_ONLY_GROUP})` : '';
    console.log(`Soi nến đang chạy tại ${proto}://${host}:${port}${note}`);
  });

  let stopping = false;
  const stop = () => {
    if (stopping) return;
    stopping = true;
    const force = setTimeout(() => server.closeAllConnections?.(), 5_000);
    force.unref();
    server.closeIdleConnections?.();
    server.close(() => clearTimeout(force));
  };
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
}

if (import.meta.filename === process.argv[1]) {
  startFromEnv().catch(err => {
    console.error(`Không thể khởi động máy chủ: ${err.message}`);
    process.exitCode = 1;
  });
}
