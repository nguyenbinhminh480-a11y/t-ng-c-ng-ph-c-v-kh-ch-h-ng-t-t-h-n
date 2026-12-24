// Máy chủ tệp tĩnh cho thư mục web/, không dùng thư viện ngoài.
// Chạy mặc định trên 0.0.0.0:3000 (hoặc biến môi trường PORT).
import { createServer as createHttpServer } from 'node:http';
import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import path from 'node:path';

const DEFAULT_ROOT = path.resolve(import.meta.dirname, '../web');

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

function sendError(res, code, message, headOnly) {
  const body = `${message}\n`;
  res.writeHead(code, {
    'content-type': 'text/plain; charset=utf-8',
    'content-length': Buffer.byteLength(body),
    'x-content-type-options': 'nosniff',
  });
  res.end(headOnly ? undefined : body);
}

export function createStaticServer(rootDir = DEFAULT_ROOT) {
  const root = path.resolve(rootDir);
  const rootPrefix = root.endsWith(path.sep) ? root : `${root}${path.sep}`;

  return createHttpServer(async (req, res) => {
    const method = req.method || 'GET';
    const headOnly = method === 'HEAD';
    if (method !== 'GET' && !headOnly) {
      res.setHeader('allow', 'GET, HEAD');
      return sendError(res, 405, 'Method Not Allowed', false);
    }

    let pathname;
    try {
      const raw = (req.url || '/').split('?')[0];
      pathname = decodeURIComponent(raw);
    } catch {
      return sendError(res, 400, 'Bad Request', headOnly);
    }

    // Chặn tuyệt đối đường dẫn thoát khỏi thư mục gốc (traversal) hoặc chứa byte rỗng.
    if (pathname.includes('\0')) {
      return sendError(res, 400, 'Bad Request', headOnly);
    }

    const relative = pathname.replace(/^\/+/, '');
    let filePath = path.resolve(root, relative || 'index.html');
    if (filePath !== root && !filePath.startsWith(rootPrefix)) {
      return sendError(res, 403, 'Forbidden', headOnly);
    }

    let info;
    try {
      info = await stat(filePath);
      if (info.isDirectory()) {
        filePath = path.join(filePath, 'index.html');
        info = await stat(filePath);
      }
      if (!info.isFile()) {
        return sendError(res, 404, 'Not Found', headOnly);
      }
    } catch {
      return sendError(res, 404, 'Not Found', headOnly);
    }

    const ext = path.extname(filePath).toLowerCase();
    const headers = {
      'content-type': MIME[ext] || 'application/octet-stream',
      'content-length': info.size,
      'x-content-type-options': 'nosniff',
    };
    if (ext === '.html' || ext === '.json') {
      headers['cache-control'] = 'no-cache';
    }

    res.writeHead(200, headers);
    if (headOnly) {
      res.end();
      return;
    }

    const stream = createReadStream(filePath);
    stream.on('error', () => {
      if (!res.headersSent) {
        sendError(res, 500, 'Internal Server Error', false);
      } else {
        res.destroy();
      }
    });
    stream.pipe(res);
  });
}

if (import.meta.filename === process.argv[1]) {
  const port = Number(process.env.PORT) || 3000;
  const host = process.env.HOST || '0.0.0.0';
  const server = createStaticServer();
  server.listen(port, host, () => {
    console.log(`Soi nến đang chạy tại http://${host}:${port}`);
  });
}
