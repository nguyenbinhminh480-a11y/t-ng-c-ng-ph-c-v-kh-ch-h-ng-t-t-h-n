// Máy chủ tệp tĩnh cho thư mục web/ (hoặc SERVE_DIR), không dùng thư viện ngoài.
// Mặc định chạy HTTP tại 0.0.0.0:3000; khi cấu hình TLS_CERT + TLS_KEY sẽ tự bật HTTPS TLS 1.3 + X25519MLKEM768.
import { createServer as createHttpServer } from 'node:http';
import { createServer as createHttpsServer } from 'node:https';
import { createReadStream, realpathSync } from 'node:fs';
import { readFile, realpath, stat } from 'node:fs/promises';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { promisify } from 'node:util';
import { gzip } from 'node:zlib';
import { buildTlsOptions, PQC_ONLY_GROUP, TLS_MIN_VERSION } from './tls.mjs';
import { CSP } from './stamp.mjs';

const DEFAULT_ROOT = path.resolve(import.meta.dirname, '../web');
const NO_CACHE_EXT = new Set(['.html', '.json', '.webmanifest', '.js', '.css']);
const TEXT_EXT = new Set([...NO_CACHE_EXT, '.mjs', '.map', '.svg']);
const GZIP_RE = /(?:^|,)\s*gzip\s*(?:,|$|;(?!\s*q=0(?:\.0*)?\s*(?:[,;]|$)))/i;
const ROBOTS_TXT = 'User-agent: *\nDisallow: /\n';
const AI_BOT_RE = /\b(?:GPTBot|ChatGPT-User|OAI-SearchBot|CCBot|ClaudeBot|Claude-Web|anthropic-ai|Bytespider|Amazonbot|Google-Extended|PerplexityBot|Meta-ExternalAgent|Meta-ExternalFetcher|Applebot-Extended|Diffbot|Omgilibot|Scrapy|sqlmap|nikto|nmap|masscan|zgrab|dirbuster|gobuster)\b/i;
const PROBE_PATH_RE = /(?:^|\/)(?:\.env(?:[./]|$)|\.git(?:\/|$)|\.htaccess|\.htpasswd|\.svn(?:\/|$)|\.DS_Store|wp-login\.php|wp-admin(?:\/|$)|xmlrpc\.php|phpinfo\.php|cgi-bin(?:\/|$)|actuator(?:\/|$))/i;
export const HTTP_CSP = `${CSP}; frame-ancestors 'none'`;
// Ngưỡng mặc định 600 lượt/10s đủ cho tải trọn 125 khối .bin + 67 mô-đun JS + tải lại nhanh cùng IP proxy mà vẫn chặn bão yêu cầu.
export const DEFAULT_RATE_LIMIT = Object.freeze({ max: 600, windowMs: 10_000 });
const MAX_RATE_BUCKETS = 2048;
export const MAX_PACKED_ENTRIES = 256;
export const SERVER_TIMEOUTS = Object.freeze({ headersTimeout: 15_000, requestTimeout: 30_000, keepAliveTimeout: 5_000 });

/** @type {Record<string, string>} */
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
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

/** @param {string} target @param {string} base */
function isInsideRoot(target, base) {
  const prefix = base.endsWith(path.sep) ? base : `${base}${path.sep}`;
  return target === base || target.startsWith(prefix);
}

/** @param {import('node:http').IncomingMessage} req @param {string} cspValue @param {boolean} [allowFrame] @returns {Record<string, string>} */
function securityHeaders(req, cspValue, allowFrame = false) {
  /** @type {Record<string, string>} */
  const headers = {
    'x-content-type-options': 'nosniff',
    'referrer-policy': 'no-referrer',
    'permissions-policy': 'camera=(), microphone=(), geolocation=()',
    'x-robots-tag': 'noindex, nofollow, noarchive, noai, noimageai',
    'cross-origin-opener-policy': 'same-origin',
    'cross-origin-resource-policy': 'same-origin',
    'origin-agent-cluster': '?1',
    'x-permitted-cross-domain-policies': 'none',
  };
  if (!allowFrame) headers['x-frame-options'] = 'DENY';
  if (!allowFrame) headers['cross-origin-embedder-policy'] = 'require-corp';
  if (cspValue) headers['content-security-policy'] = cspValue;
  if (req.socket && 'encrypted' in req.socket && req.socket.encrypted) {
    headers['strict-transport-security'] = 'max-age=31536000; includeSubDomains';
  }
  return headers;
}

/** @param {import('node:http').IncomingMessage} req @param {import('node:http').ServerResponse} res @param {number} code @param {string} message @param {boolean} headOnly @param {string} cspValue @param {Record<string, string | number>} [extra] @param {boolean} [allowFrame] */
function sendError(req, res, code, message, headOnly, cspValue, extra = {}, allowFrame = false) {
  const body = `${message}\n`;
  res.writeHead(code, {
    ...securityHeaders(req, cspValue, allowFrame),
    ...extra,
    'content-type': 'text/plain; charset=utf-8',
    'content-length': Buffer.byteLength(body),
  });
  res.end(headOnly ? undefined : body);
}

/** Tạo bộ giới hạn tần suất theo IP có giới hạn bộ nhớ cố định (tránh rò rỉ RAM khi bị giả mạo nhiều IP).
 * Dùng đồng hồ đơn điệu performance.now() để không bị lệch khi giờ hệ thống nhảy lùi;
 * khi bảng đầy ưu tiên thu hồi mục đã hết hạn trước, sau đó mới loại mục cũ nhất chưa bị chặn 429.
 * @param {{ max: number, windowMs: number, maxBuckets?: number, now?: () => number }} cfg */
export function createRateLimiter({ max, windowMs, maxBuckets = MAX_RATE_BUCKETS, now = () => performance.now() }) {
  if (!Number.isSafeInteger(max) || max < 1) {
    throw new RangeError(`Ngưỡng rateLimit.max không hợp lệ: ${max}`);
  }
  if (!Number.isFinite(windowMs) || windowMs <= 0) {
    throw new RangeError(`Cửa sổ rateLimit.windowMs không hợp lệ: ${windowMs}`);
  }
  if (!Number.isSafeInteger(maxBuckets) || maxBuckets < 1) {
    throw new RangeError(`Giới hạn bộ nhớ rateLimit.maxBuckets không hợp lệ: ${maxBuckets}`);
  }
  if (typeof now !== 'function') {
    throw new TypeError('Đồng hồ rateLimit.now phải là hàm trả về mili giây đơn điệu.');
  }
  /** @type {Map<string, { count: number, resetAt: number }>} */
  const buckets = new Map();
  return (/** @type {string} */ ip) => {
    const t = now();
    const cur = buckets.get(ip);
    if (cur && t < cur.resetAt) {
      cur.count += 1;
      return cur.count > max ? Math.max(1, Math.ceil((cur.resetAt - t) / 1000)) : 0;
    }
    if (cur) {
      // Xoá trước khi ghi lại để đẩy IP về cuối Map (giữ thứ tự resetAt tăng dần) và không đẩy nhầm IP khác lúc bảng đầy.
      buckets.delete(ip);
    } else if (buckets.size >= maxBuckets) {
      for (const [k, v] of buckets) {
        if (t >= v.resetAt) buckets.delete(k);
      }
      if (buckets.size >= maxBuckets) {
        /** @type {string | undefined} */
        let victim;
        for (const [k, v] of buckets) {
          if (v.count <= max) {
            victim = k;
            break;
          }
        }
        const dropKey = victim ?? buckets.keys().next().value;
        if (dropKey !== undefined) buckets.delete(dropKey);
      }
    }
    buckets.set(ip, { count: 1, resetAt: t + windowMs });
    return 0;
  };
}

/** Bản nén của các tệp chữ, giữ trong bộ nhớ có trần số mục cố định để tránh phình RAM.
 * @param {number} [maxEntries]
 * @returns {(file: string, tag: string) => Promise<Buffer>} */
export function createPacker(maxEntries = MAX_PACKED_ENTRIES) {
  if (!Number.isSafeInteger(maxEntries) || maxEntries < 1) {
    throw new RangeError(`Trần bộ đệm nén maxEntries không hợp lệ: ${maxEntries}`);
  }
  const squeeze = promisify(gzip);
  /** @type {Map<string, { tag: string, body: Promise<Buffer> }>} */
  const packed = new Map();
  return (file, tag) => {
    const old = packed.get(file);
    if (old?.tag === tag) {
      packed.delete(file);
      packed.set(file, old);
      return old.body;
    }
    if (old) {
      packed.delete(file);
    } else if (packed.size >= maxEntries) {
      const oldest = packed.keys().next().value;
      if (oldest !== undefined) packed.delete(oldest);
    }
    const body = readFile(file).then(raw => squeeze(raw));
    packed.set(file, { tag, body });
    body.catch(() => {
      if (packed.get(file)?.body === body) packed.delete(file);
    });
    return body;
  };
}

/** Nhãn của một tệp: sửa tệp là nhãn đổi. @param {import('node:fs').Stats} info */
const tagOf = info => `"${info.size.toString(36)}-${Math.round(info.mtimeMs * 1000).toString(36)}"`;

/** Trình duyệt đang giữ đúng bản này rồi. @param {string | undefined} header @param {string} tag */
const isKnown = (header, tag) => (header ?? '').split(',').some(x => x.trim().replace(/^W\//, '') === tag);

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
    if (NO_CACHE_EXT.has(ext)) {
      headers['cache-control'] = 'no-cache';
    } else if (ext === '.woff2' || (ext === '.bin' && new URLSearchParams(rawQuery).has('h'))) {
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

/** Kiểm định cổng TCP từ biến môi trường PORT: chỉ nhận số nguyên [0, 65535].
 * @param {string | undefined} raw @returns {number} */
export function parsePort(raw) {
  if (raw === undefined || raw === '') return 3000;
  if (!/^\d+$/.test(raw)) throw new RangeError(`Cổng PORT không hợp lệ: ${raw}`);
  const port = Number(raw);
  if (!Number.isSafeInteger(port) || port > 65535) throw new RangeError(`Cổng PORT phải nằm trong [0, 65535]: ${raw}`);
  return port;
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
  const a = server.address(); console.log(`minhno1 đang chạy tại ${proto}://${host}:${a && typeof a === 'object' ? a.port : activePort}${note}`);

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
