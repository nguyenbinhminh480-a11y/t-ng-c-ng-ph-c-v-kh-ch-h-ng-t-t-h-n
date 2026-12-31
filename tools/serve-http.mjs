// Header bảo mật HTTP, bộ giới hạn tần suất (rate limiter), bộ đệm nén gzip và tiện ích cổng/ETag cho tools/serve.mjs.
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { promisify } from 'node:util';
import { gzip } from 'node:zlib';
import { CSP } from './stamp.mjs';

export const NO_CACHE_EXT = new Set(['.html', '.json', '.webmanifest', '.js', '.css']);
export const TEXT_EXT = new Set([...NO_CACHE_EXT, '.mjs', '.map', '.svg']);
export const GZIP_RE = /(?:^|,)\s*gzip\s*(?:,|$|;(?!\s*q=0(?:\.0*)?\s*(?:[,;]|$)))/i;
export const ROBOTS_TXT = 'User-agent: *\nDisallow: /\n';
export const AI_BOT_RE = /\b(?:GPTBot|ChatGPT-User|OAI-SearchBot|CCBot|ClaudeBot|Claude-Web|anthropic-ai|Bytespider|Amazonbot|Google-Extended|PerplexityBot|Meta-ExternalAgent|Meta-ExternalFetcher|Applebot-Extended|Diffbot|Omgilibot|Scrapy|sqlmap|nikto|nmap|masscan|zgrab|dirbuster|gobuster)\b/i;
export const PROBE_PATH_RE = /(?:^|\/)(?:\.env(?:[./]|$)|\.git(?:\/|$)|\.htaccess|\.htpasswd|\.svn(?:\/|$)|\.DS_Store|AGENTS\.md$|wp-login\.php|wp-admin(?:\/|$)|xmlrpc\.php|phpinfo\.php|cgi-bin(?:\/|$)|actuator(?:\/|$))/i;
export const HTTP_CSP = `${CSP}; frame-ancestors 'none'`;
// Ngưỡng mặc định 600 lượt/10s đủ cho tải trọn 125 khối .bin + 67 mô-đun JS + tải lại nhanh cùng IP proxy mà vẫn chặn bão yêu cầu.
export const DEFAULT_RATE_LIMIT = Object.freeze({ max: 600, windowMs: 10_000 });
const MAX_RATE_BUCKETS = 2048;
export const MAX_PACKED_ENTRIES = 256;
export const SERVER_TIMEOUTS = Object.freeze({ headersTimeout: 15_000, requestTimeout: 30_000, keepAliveTimeout: 5_000 });

/** @type {Record<string, string>} */
export const MIME = {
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
export function isInsideRoot(target, base) {
  const prefix = base.endsWith(path.sep) ? base : `${base}${path.sep}`;
  return target === base || target.startsWith(prefix);
}

/** @param {import('node:http').IncomingMessage} req @param {string} cspValue @param {boolean} [allowFrame] @returns {Record<string, string>} */
export function securityHeaders(req, cspValue, allowFrame = false) {
  /** @type {Record<string, string>} */
  const headers = {
    'x-content-type-options': 'nosniff',
    'referrer-policy': 'no-referrer',
    'permissions-policy': 'camera=(), microphone=(), geolocation=(), payment=(), usb=(), bluetooth=(), hid=(), serial=(), display-capture=(), browsing-topics=()',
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
export function sendError(req, res, code, message, headOnly, cspValue, extra = {}, allowFrame = false) {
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
export const tagOf = info => `"${info.size.toString(36)}-${Math.round(info.mtimeMs * 1000).toString(36)}"`;

/** Trình duyệt đang giữ đúng bản này rồi. @param {string | undefined} header @param {string} tag */
export const isKnown = (header, tag) => (header ?? '').split(',').some(x => x.trim().replace(/^W\//, '') === tag);

/** Kiểm định cổng TCP từ biến môi trường PORT: chỉ nhận số nguyên [0, 65535].
 * @param {string | undefined} raw @returns {number} */
export function parsePort(raw) {
  if (raw === undefined || raw === '') return 3000;
  if (!/^\d+$/.test(raw)) throw new RangeError(`Cổng PORT không hợp lệ: ${raw}`);
  const port = Number(raw);
  if (!Number.isSafeInteger(port) || port > 65535) throw new RangeError(`Cổng PORT phải nằm trong [0, 65535]: ${raw}`);
  return port;
}
