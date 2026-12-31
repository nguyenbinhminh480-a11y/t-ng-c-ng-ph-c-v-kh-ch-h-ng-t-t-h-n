// Máy chủ tệp tĩnh cho thư mục web/ (hoặc SERVE_DIR), không dùng thư viện ngoài.
// Mặc định chạy HTTP tại 0.0.0.0:3000; khi cấu hình TLS_CERT + TLS_KEY sẽ tự bật HTTPS TLS 1.3 + X25519MLKEM768.
import { createServer as createHttpServer } from 'node:http';
import { createServer as createHttpsServer } from 'node:https';
import { createReadStream, realpathSync } from 'node:fs';
import { readFile, realpath, stat } from 'node:fs/promises';
import path from 'node:path';
import { buildTlsOptions, PQC_ONLY_GROUP, TLS_MIN_VERSION } from './tls.mjs';
import { CSP } from './stamp.mjs';
import {
  AI_BOT_RE,
  DEFAULT_RATE_LIMIT,
  GZIP_RE,
  HTTP_CSP,
  MIME,
  NO_CACHE_EXT,
  PROBE_PATH_RE,
  ROBOTS_TXT,
  SERVER_TIMEOUTS,
  TEXT_EXT,
  createPacker,
  createRateLimiter,
  isInsideRoot,
  isKnown,
  parsePort,
  securityHeaders,
  sendError,
  tagOf,
} from './serve-http.mjs';

export {
  DEFAULT_RATE_LIMIT,
  HTTP_CSP,
  MAX_PACKED_ENTRIES,
  SERVER_TIMEOUTS,
  createPacker,
  createRateLimiter,
  parsePort,
} from './serve-http.mjs';

const DEFAULT_ROOT = path.resolve(import.meta.dirname, '../web');

/** @param {string} [rootDir] @param {{ tls?: Parameters<typeof buildTlsOptions>[0], csp?: boolean | string, rateLimit?: false | Parameters<typeof createRateLimiter>[0], allowFrame?: boolean }} [opts] */
export function createStaticServer(rootDir = DEFAULT_ROOT, { tls, csp = Boolean(tls), rateLimit = DEFAULT_RATE_LIMIT, allowFrame = false } = {}) {
  const root = path.resolve(rootDir);
  const cspValue = typeof csp === 'string' ? csp : csp ? (allowFrame ? CSP : HTTP_CSP) : '';
  const checkRate = rateLimit ? createRateLimiter(rateLimit) : null;
  const pack = createPacker();
  /** @type {Promise<string> | null} */
  let realRootPromise = null;
  const getRealRoot = () => (realRootPromise ??= realpath(root).catch(err => { realRootPromise = null; throw err; }));

  /** @param {import('node:http').IncomingMessage} req @param {import('node:http').ServerResponse} res */
  const handler = async (req, res) => {
    const method = req.method || 'GET';
    const headOnly = method === 'HEAD';
    if (method !== 'GET' && !headOnly) {
      res.setHeader('allow', 'GET, HEAD');
      sendError(req, res, 405, 'Method Not Allowed', false, cspValue, {}, allowFrame);
      return;
    }

    if (checkRate) {
      const ip = req.socket?.remoteAddress || 'unknown';
      const retrySec = checkRate(ip);
      if (retrySec > 0) {
        sendError(req, res, 429, 'Too Many Requests', headOnly, cspValue, { 'retry-after': String(retrySec) }, allowFrame);
        return;
      }
    }

    const ua = req.headers['user-agent'];
    if (typeof ua === 'string' && AI_BOT_RE.test(ua)) {
      sendError(req, res, 403, 'Forbidden', headOnly, cspValue, {}, allowFrame);
      return;
    }
    if (req.headers['sec-fetch-site'] === 'cross-site' && req.headers['sec-fetch-mode'] !== 'navigate') {
      sendError(req, res, 403, 'Forbidden', headOnly, cspValue, {}, allowFrame);
      return;
    }

    const [rawPath = '/', rawQuery = ''] = (req.url || '/').split('?');
    let pathname;
    try {
      pathname = decodeURIComponent(rawPath);
    } catch {
      sendError(req, res, 400, 'Bad Request', headOnly, cspValue, {}, allowFrame);
      return;
    }

    // Chặn tuyệt đối đường dẫn thoát khỏi thư mục gốc (traversal), byte rỗng hoặc thăm dò tệp nhạy cảm.
    if (pathname.includes('\0')) {
      sendError(req, res, 400, 'Bad Request', headOnly, cspValue, {}, allowFrame);
      return;
    }
    if (PROBE_PATH_RE.test(pathname)) {
      sendError(req, res, 403, 'Forbidden', headOnly, cspValue, {}, allowFrame);
      return;
    }
    if (pathname === '/robots.txt') {
      res.writeHead(200, {
        ...securityHeaders(req, cspValue, allowFrame),
        'content-type': 'text/plain; charset=utf-8',
        'content-length': Buffer.byteLength(ROBOTS_TXT),
        'cache-control': 'no-cache',
      });
      res.end(headOnly ? undefined : ROBOTS_TXT);
      return;
    }

    const relative = pathname.replace(/^\/+/, '');
    const lexicalPath = path.resolve(root, relative || 'index.html');
    if (!isInsideRoot(lexicalPath, root)) {
      sendError(req, res, 403, 'Forbidden', headOnly, cspValue, {}, allowFrame);
      return;
    }

    let filePath;
    let info;
    try {
      const realRoot = await getRealRoot();
      filePath = await realpath(lexicalPath);
      if (!isInsideRoot(filePath, realRoot)) {
        sendError(req, res, 403, 'Forbidden', headOnly, cspValue, {}, allowFrame);
        return;
      }
      info = await stat(filePath);
      if (info.isDirectory()) {
        filePath = await realpath(path.join(filePath, 'index.html'));
        if (!isInsideRoot(filePath, realRoot)) {
          sendError(req, res, 403, 'Forbidden', headOnly, cspValue, {}, allowFrame);
          return;
        }
        info = await stat(filePath);
      }
      if (!info.isFile()) {
        sendError(req, res, 404, 'Not Found', headOnly, cspValue, {}, allowFrame);
        return;
      }
    } catch (err) {
      const code = typeof err === 'object' && err !== null && 'code' in err ? /** @type {{ code?: unknown }} */ (err).code : undefined;
      sendError(req, res, code === 'ELOOP' ? 403 : 404, code === 'ELOOP' ? 'Forbidden' : 'Not Found', headOnly, cspValue, {}, allowFrame);
      return;
    }

    const ext = path.extname(filePath).toLowerCase();
    const tag = tagOf(info);
    /** @type {Record<string, string | number>} */
    const headers = { ...securityHeaders(req, cspValue, allowFrame), etag: `W/${tag}` };
    if (NO_CACHE_EXT.has(ext) && !(ext === '.js' && /\/chunks\/[^/]+-[A-Z0-9]{8}\.js$/i.test(pathname))) {
      headers['cache-control'] = 'no-cache';
    } else if (ext === '.woff2' || ext === '.js' || (ext === '.bin' && new URLSearchParams(rawQuery).has('h'))) {
      headers['cache-control'] = 'public, max-age=31536000, immutable';
    }

    if (TEXT_EXT.has(ext)) headers['vary'] = 'accept-encoding';
    if (isKnown(req.headers['if-none-match'], tag)) {
      res.writeHead(304, headers);
      res.end();
      return;
    }

    headers['content-type'] = MIME[ext] || 'application/octet-stream';
    const small = TEXT_EXT.has(ext) && GZIP_RE.test(String(req.headers['accept-encoding'] ?? '')) ? await pack(filePath, tag) : null;
    if (small) headers['content-encoding'] = 'gzip';
    headers['content-length'] = small?.length ?? info.size;

    if (res.destroyed) return;
    res.writeHead(200, headers);
    if (headOnly || small) {
      res.end(headOnly ? undefined : small);
      return;
    }

    const stream = createReadStream(filePath);
    res.on('close', () => {
      if (!res.writableEnded) stream.destroy();
    });
    stream.on('error', () => {
      if (!res.headersSent) {
        sendError(req, res, 500, 'Internal Server Error', false, cspValue, {}, allowFrame);
      } else {
        res.destroy();
      }
    });
    stream.pipe(res);
  };

  /** @param {import('node:http').IncomingMessage} req @param {import('node:http').ServerResponse} res */
  const safeHandler = (req, res) => {
    void handler(req, res).catch(() => {
      if (res.destroyed) return;
      if (!res.headersSent) {
        sendError(req, res, 500, 'Internal Server Error', req.method === 'HEAD', cspValue, {}, allowFrame);
      } else {
        res.destroy();
      }
    });
  };

  const server = tls ? createHttpsServer(buildTlsOptions(tls), safeHandler) : createHttpServer(safeHandler);
  Object.assign(server, SERVER_TIMEOUTS);
  return server;
}

async function startFromEnv() {
  const devMode = process.argv.includes('--dev');
  const port = devMode ? 3000 : parsePort(process.env['PORT']);
  const host = devMode ? '0.0.0.0' : (process.env['HOST'] || '0.0.0.0');
  const rootDir = process.env['SERVE_DIR'] ? path.resolve(process.env['SERVE_DIR']) : DEFAULT_ROOT;
  const certPath = process.env['TLS_CERT'];
  const keyPath = process.env['TLS_KEY'];

  if (Boolean(certPath) !== Boolean(keyPath)) {
    throw new Error('Cần cấu hình đồng thời cả TLS_CERT và TLS_KEY để bật HTTPS.');
  }

  /** @type {Parameters<typeof buildTlsOptions>[0]} */
  let tls;
  if (certPath && keyPath) {
    const [cert, key, ca] = await Promise.all([
      readFile(certPath),
      readFile(keyPath),
      process.env['TLS_CA'] ? readFile(process.env['TLS_CA']) : Promise.resolve(undefined),
    ]);
    tls = {
      cert,
      key,
      ca,
      strictChain: process.env['TLS_STRICT_CHAIN'] !== 'false',
    };
  }

  const csp = process.env['SERVE_CSP'] ? process.env['SERVE_CSP'] !== 'false' : !devMode || Boolean(tls);
  const server = createStaticServer(rootDir, { ...(tls ? { tls } : {}), csp, ...(devMode ? { rateLimit: false, allowFrame: true } : {}) });
  /** @param {number} targetPort */
  const listenOn = targetPort => new Promise((resolve, reject) => {
    /** @param {Error} err */
    const onError = err => {
      server.off('listening', onListening);
      reject(err);
    };
    const onListening = () => {
      server.off('error', onError);
      resolve(undefined);
    };
    server.once('error', onError);
    server.once('listening', onListening);
    server.listen(targetPort, host);
  });

  let activePort = port;
  try {
    await listenOn(port);
  } catch (err) {
    const code = typeof err === 'object' && err !== null && 'code' in err ? /** @type {{ code?: unknown }} */ (err).code : undefined;
    if (code !== 'EADDRINUSE' || port === 3000) throw err;
    activePort = 3000;
    console.warn(`Cổng ${port} đang bận, chuyển sang cổng ${activePort}.`);
    await listenOn(activePort);
  }
  const proto = tls ? 'https' : 'http';
  const note = tls ? ` (${TLS_MIN_VERSION} · ${PQC_ONLY_GROUP})` : '';
  const a = server.address();
  console.log(`minhno1 đang chạy tại ${proto}://${host}:${a && typeof a === 'object' ? a.port : activePort}${note}`);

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

function isDirectRun() {
  const entry = process.argv[1];
  if (!entry) return false;
  try {
    return realpathSync(entry) === realpathSync(import.meta.filename);
  } catch {
    return path.resolve(entry) === import.meta.filename;
  }
}

if (isDirectRun()) {
  startFromEnv().catch((/** @type {unknown} */ err) => {
    console.error(`Không thể khởi động máy chủ: ${err instanceof Error ? err.message : String(err)}`);
    process.exitCode = 1;
  });
}
