import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdtemp, mkdir, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { gunzipSync } from 'node:zlib';
import { DEFAULT_RATE_LIMIT, HTTP_CSP, MAX_PACKED_ENTRIES, createPacker, createRateLimiter, createStaticServer, parsePort } from '../tools/serve.mjs';
import { CSP } from '../tools/stamp.mjs';

function request(port, reqPath, method = 'GET', headers = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, path: reqPath, method, headers }, res => {
      const chunks = [];
      res.on('data', c => chunks.push(c));
      res.on('end', () => resolve({
        status: res.statusCode,
        headers: res.headers,
        body: Buffer.concat(chunks),
      }));
    });
    req.on('error', reject);
    req.end();
  });
}

test('máy chủ tĩnh phục vụ đúng tệp web/ và chặn truy cập trái phép', async () => {
  const server = createStaticServer();
  await new Promise(ok => server.listen(0, '127.0.0.1', ok));
  const { port } = server.address();

  try {
    const home = await request(port, '/');
    assert.equal(home.status, 200);
    assert.match(home.headers['content-type'], /^text\/html/);
    const html = home.body.toString('utf8');
    assert.match(html, /<title>minhno1<\/title>/);
    assert.match(html, /<link rel="apple-touch-icon"[^>]*href="icons\/icon-180\.png"/);
    assert.match(html, /<link rel="manifest" href="manifest\.webmanifest">/);

    const head = await request(port, '/', 'HEAD');
    assert.equal(head.status, 200);
    assert.equal(head.body.length, 0);
    assert.equal(Number(head.headers['content-length']), home.body.length);

    const js = await request(port, '/js/main.js');
    assert.equal(js.status, 200);
    assert.match(js.headers['content-type'], /^text\/javascript/);

    const manifest = await request(port, '/data/manifest.json?v=1');
    assert.equal(manifest.status, 200);
    assert.match(manifest.headers['content-type'], /^application\/json/);

    const webManifest = await request(port, '/manifest.webmanifest');
    assert.equal(webManifest.status, 200);
    assert.match(webManifest.headers['content-type'], /^application\/manifest\+json/);
    assert.equal(webManifest.headers['cache-control'], 'no-cache');
    const appMan = JSON.parse(webManifest.body.toString('utf8'));
    assert.ok(Array.isArray(appMan.icons) && appMan.icons.length >= 2);
    for (const src of new Set(['icons/icon-180.png', ...appMan.icons.map(i => i.src)])) {
      const icon = await request(port, `/${src}`);
      assert.equal(icon.status, 200, `${src} phải phục vụ 200`);
      assert.equal(icon.headers['content-type'], 'image/png', `${src} phải trả đúng image/png`);
      assert.equal(icon.body.subarray(0, 8).toString('hex'), '89504e470d0a1a0a', `${src} phải là PNG hợp lệ`);
    }
    assert.match(CSP, /\bmanifest-src 'self'/, 'CSP khi đăng GitHub Pages phải cho phép manifest-src self');

    const missing = await request(port, '/khong-ton-tai.txt');
    assert.equal(missing.status, 404);

    const traversal = await request(port, '/%2e%2e/package.json');
    assert.equal(traversal.status, 403);

    const badUri = await request(port, '/%E0%A4%A');
    assert.equal(badUri.status, 400);

    const post = await request(port, '/', 'POST');
    assert.equal(post.status, 405);
  } finally {
    await new Promise(ok => server.close(ok));
  }
});

test('máy chủ tĩnh chặn symlink trỏ ra ngoài thư mục gốc nhưng vẫn cho phép symlink nội bộ', async () => {
  const tmp = await mkdtemp(path.join(os.tmpdir(), 'soi-nen-serve-'));
  const root = path.join(tmp, 'web');
  const sibling = path.join(tmp, 'web-secret');
  await mkdir(path.join(root, 'sub'), { recursive: true });
  await mkdir(sibling, { recursive: true });
  const secretFile = path.join(sibling, 'secret.txt');
  const insideFile = path.join(root, 'ok.html');
  await writeFile(secretFile, 'TOP_SECRET');
  await writeFile(insideFile, '<h1>ok</h1>');
  await symlink(secretFile, path.join(root, 'leak-file.txt'));
  await symlink(sibling, path.join(root, 'leak-dir'));
  await symlink(secretFile, path.join(root, 'sub', 'index.html'));
  await symlink(insideFile, path.join(root, 'alias.html'));
  await symlink(path.join(sibling, 'missing.txt'), path.join(root, 'dangling.txt'));
  await symlink(path.join(root, 'loop-b.txt'), path.join(root, 'loop-a.txt'));
  await symlink(path.join(root, 'loop-a.txt'), path.join(root, 'loop-b.txt'));

  const server = createStaticServer(root);
  await new Promise(ok => server.listen(0, '127.0.0.1', ok));
  const { port } = server.address();

  try {
    const fileEscape = await request(port, '/leak-file.txt');
    assert.equal(fileEscape.status, 403, 'symlink tệp ra thư mục anh em phải bị chặn 403');
    assert.equal(fileEscape.body.toString('utf8').includes('TOP_SECRET'), false);

    const dirEscape = await request(port, '/leak-dir/secret.txt');
    assert.equal(dirEscape.status, 403, 'symlink thư mục ra ngoài phải bị chặn 403');
    assert.equal(dirEscape.body.toString('utf8').includes('TOP_SECRET'), false);

    const indexEscape = await request(port, '/sub/');
    assert.equal(indexEscape.status, 403, 'symlink index.html ra ngoài phải bị chặn 403');
    assert.equal(indexEscape.body.toString('utf8').includes('TOP_SECRET'), false);

    const loop = await request(port, '/loop-a.txt');
    assert.equal(loop.status, 403, 'vòng lặp symlink phải bị chặn 403');

    const dangling = await request(port, '/dangling.txt');
    assert.equal(dangling.status, 404, 'symlink hỏng phải trả 404');

    const internal = await request(port, '/alias.html');
    assert.equal(internal.status, 200, 'symlink nội bộ nằm trong thư mục gốc vẫn phải hoạt động');
    assert.equal(internal.body.toString('utf8'), '<h1>ok</h1>');
  } finally {
    server.closeAllConnections?.();
    await new Promise(ok => server.close(ok));
    await rm(tmp, { recursive: true, force: true });
  }
});

test('máy chủ tĩnh đặt timeout, cache-control bất biến và tùy chọn CSP nhất quán với stamp.mjs', async () => {
  const tmp = await mkdtemp(path.join(os.tmpdir(), 'soi-nen-hdr-'));
  await writeFile(path.join(tmp, 'index.html'), '<!doctype html><title>ok</title>');
  await writeFile(path.join(tmp, 'font.woff2'), Buffer.from('wOF2'));
  await writeFile(path.join(tmp, 'block.bin'), Buffer.from([1, 2, 3, 4]));

  const plain = createStaticServer(tmp);
  const hardened = createStaticServer(tmp, { csp: true });
  assert.equal(plain.headersTimeout, 15_000);
  assert.equal(plain.requestTimeout, 30_000);
  assert.equal(plain.keepAliveTimeout, 5_000);

  await new Promise(ok => plain.listen(0, '127.0.0.1', ok));
  await new Promise(ok => hardened.listen(0, '127.0.0.1', ok));

  try {
    const pPort = plain.address().port;
    const hPort = hardened.address().port;

    const html = await request(pPort, '/');
    assert.equal(html.status, 200);
    assert.equal(html.headers['cache-control'], 'no-cache');
    assert.equal(html.headers['x-content-type-options'], 'nosniff');
    assert.equal(html.headers['referrer-policy'], 'no-referrer');
    assert.equal(html.headers['content-security-policy'], undefined, 'HTTP dev mặc định không ép CSP để tránh chặn môi trường xem trước');

    const font = await request(pPort, '/font.woff2');
    assert.equal(font.status, 200);
    assert.equal(font.headers['cache-control'], 'public, max-age=31536000, immutable');

    const hashedBin = await request(pPort, '/block.bin?h=abcdef01');
    assert.equal(hashedBin.status, 200);
    assert.equal(hashedBin.headers['cache-control'], 'public, max-age=31536000, immutable');

    const plainBin = await request(pPort, '/block.bin');
    assert.equal(plainBin.status, 200);
    assert.equal(plainBin.headers['cache-control'], undefined, 'tệp .bin không có mã băm không được gắn immutable');

    const withCsp = await request(hPort, '/');
    assert.equal(withCsp.status, 200);
    assert.equal(withCsp.headers['content-security-policy'], HTTP_CSP);
    assert.match(HTTP_CSP, /frame-ancestors 'none'/, 'HTTP CSP của serve.mjs phải có frame-ancestors none');
    assert.doesNotMatch(CSP, /frame-ancestors/, 'thẻ <meta> CSP trong stamp.mjs không được chứa frame-ancestors');
    assert.equal(withCsp.headers['x-frame-options'], 'DENY');
    assert.equal(html.headers['x-frame-options'], 'DENY');
    assert.ok(DEFAULT_RATE_LIMIT.max < 2_000 && DEFAULT_RATE_LIMIT.max >= 500, `ngưỡng mặc định phải hạ xuống khỏi 2000 nhưng vẫn đủ tải trọn kho (${DEFAULT_RATE_LIMIT.max})`);
  } finally {
    plain.closeAllConnections?.();
    hardened.closeAllConnections?.();
    await Promise.all([
      new Promise(ok => plain.close(ok)),
      new Promise(ok => hardened.close(ok)),
    ]);
    await rm(tmp, { recursive: true, force: true });
  }
});

test('máy chủ xem thử gửi tệp chữ đã nén, tải lại thì chỉ báo tệp nào chưa đổi, tệp vừa sửa thì gửi ngay bản mới', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'serve-nen-'));
  const file = path.join(dir, 'app.js');
  const old = `export const x = '${'nến đang chạy '.repeat(200)}';\n`;
  await writeFile(file, old);
  await writeFile(path.join(dir, 'a.bin'), Buffer.alloc(4096, 7));
  const server = createStaticServer(dir);
  await new Promise(ok => server.listen(0, '127.0.0.1', ok));
  const { port } = server.address();
  const zip = { 'accept-encoding': 'gzip, deflate, br' };

  try {
    const first = await request(port, '/app.js', 'GET', zip);
    assert.equal(first.status, 200);
    assert.equal(first.headers['content-encoding'], 'gzip');
    assert.equal(first.headers.vary, 'accept-encoding');
    assert.equal(Number(first.headers['content-length']), first.body.length);
    assert.equal(gunzipSync(first.body).toString('utf8'), old);
    assert.ok(first.body.length < 0.2 * Buffer.byteLength(old), 'chữ lặp thì phải nhỏ đi hẳn');

    const head = await request(port, '/app.js', 'HEAD', zip);
    assert.equal(head.body.length, 0);
    assert.equal(head.headers['content-length'], first.headers['content-length']);

    for (const no of [{}, { 'accept-encoding': 'br' }, { 'accept-encoding': 'gzip;q=0' }]) {
      const plain = await request(port, '/app.js', 'GET', no);
      assert.equal(plain.headers['content-encoding'], undefined, 'trình duyệt không nhận bản nén thì gửi bản thường');
      assert.equal(plain.body.toString('utf8'), old);
    }
    const bin = await request(port, '/a.bin', 'GET', zip);
    assert.equal(bin.headers['content-encoding'], undefined, 'tệp nến đã nén sẵn, nén nữa chỉ tốn công');
    assert.equal(bin.body.length, 4096);

    for (const [name, { etag }] of [['/app.js', first.headers], ['/a.bin', bin.headers]]) {
      assert.match(etag, /^W\/"[^"]+"$/);
      for (const tag of [etag, `"khac", ${etag}`]) {
        const again = await request(port, name, 'GET', { ...zip, 'if-none-match': tag });
        assert.equal(again.status, 304, name);
        assert.equal(again.body.length, 0);
        assert.equal(again.headers.etag, etag);
        assert.equal(again.headers['cache-control'], name === '/app.js' ? 'no-cache' : undefined);
      }
    }

    const fresh = old.replace('nến', 'NẾN');
    assert.equal(Buffer.byteLength(fresh), Buffer.byteLength(old), 'cùng số byte: chỉ giờ sửa là khác');
    await writeFile(file, fresh);
    const now = await request(port, '/app.js', 'GET', { ...zip, 'if-none-match': first.headers.etag });
    assert.equal(now.status, 200);
    assert.equal(gunzipSync(now.body).toString('utf8'), fresh, 'không được gửi bản nén cũ còn giữ trong bộ nhớ');
  } finally {
    await new Promise(ok => server.close(ok));
    await rm(dir, { recursive: true, force: true });
  }
});

test('mở trang qua máy chủ xem thử: phần chữ của trang nén còn dưới một nửa', async () => {
  const server = createStaticServer();
  await new Promise(ok => server.listen(0, '127.0.0.1', ok));
  const { port } = server.address();
  try {
    let raw = 0, sent = 0;
    for (const name of ['index.html', 'style.css', 'js/main.js', 'js/core/match.js', 'js/service/live.js', 'data/manifest.json']) {
      const got = await request(port, `/${name}`, 'GET', { 'accept-encoding': 'gzip' });
      const body = await readFile(path.resolve(import.meta.dirname, '../web', name));
      assert.deepEqual(gunzipSync(got.body), body, name);
      raw += body.length;
      sent += got.body.length;
    }
    assert.ok(sent < raw / 2, `${sent} trên ${raw} byte`);
  } finally {
    await new Promise(ok => server.close(ok));
  }
});

test('parsePort kiểm chặt cổng TCP [0, 65535] và máy chủ dọn luồng gọn khi máy khách ngắt giữa chừng', async () => {
  assert.equal(parsePort(undefined), 3000);
  assert.equal(parsePort(''), 3000);
  assert.equal(parsePort('0'), 0);
  assert.equal(parsePort('8080'), 8080);
  assert.equal(parsePort('65535'), 65535);
  for (const bad of ['abc', '-1', '65536', '3000.5', ' 80 ']) {
    assert.throws(() => parsePort(bad), RangeError, `phải từ chối PORT=${bad}`);
  }

  const tmp = await mkdtemp(path.join(os.tmpdir(), 'soi-nen-abort-'));
  await writeFile(path.join(tmp, 'big.bin'), Buffer.alloc(512 * 1024, 0x41));
  const server = createStaticServer(tmp);
  await new Promise(ok => server.listen(0, '127.0.0.1', ok));
  try {
    const { port } = server.address();
    await new Promise(resolve => {
      const req = http.request({ host: '127.0.0.1', port, path: '/big.bin' }, res => {
        res.once('data', () => {
          req.destroy();
          resolve();
        });
      });
      req.on('error', () => resolve());
      req.end();
    });
    const okRes = await request(port, '/big.bin');
    assert.equal(okRes.status, 200);
    assert.equal(okRes.body.length, 512 * 1024);
  } finally {
    server.closeAllConnections?.();
    await new Promise(ok => server.close(ok));
    await rm(tmp, { recursive: true, force: true });
  }
});

test('máy chủ tĩnh chặn AI crawler trái phép, đường dẫn dò, trả robots.txt và giới hạn tần suất theo IP', async () => {
  const send = (port, reqPath, headers = {}) => new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, path: reqPath, method: 'GET', headers }, res => {
      const chunks = [];
      res.on('data', c => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks).toString('utf8') }));
    });
    req.on('error', reject);
    req.end();
  });

  const tmp = await mkdtemp(path.join(os.tmpdir(), 'soi-nen-guard-'));
  await writeFile(path.join(tmp, 'index.html'), '<!doctype html><title>ok</title>');
  const server = createStaticServer(tmp, { csp: true, rateLimit: { max: 12, windowMs: 10_000 } });
  const devServer = createStaticServer(tmp, { rateLimit: { max: 3, windowMs: 10_000 } });
  await Promise.all([
    new Promise(ok => server.listen(0, '127.0.0.1', ok)),
    new Promise(ok => devServer.listen(0, '127.0.0.1', ok)),
  ]);

  try {
    const port = server.address().port;
    const devPort = devServer.address().port;

    const okHome = await send(port, '/', { 'user-agent': 'Mozilla/5.0' });
    assert.equal(okHome.status, 200);
    assert.equal(okHome.headers['x-robots-tag'], 'noindex, nofollow, noarchive, noai, noimageai');
    assert.equal(okHome.headers['x-frame-options'], 'DENY');
    assert.equal(okHome.headers['content-security-policy'], HTTP_CSP);
    assert.equal(okHome.headers['cross-origin-opener-policy'], 'same-origin');
    assert.equal(okHome.headers['cross-origin-resource-policy'], 'same-origin');
    assert.equal(okHome.headers['x-permitted-cross-domain-policies'], 'none');

    const devHome = await send(devPort, '/');
    assert.equal(devHome.status, 200);
    assert.equal(devHome.headers['x-frame-options'], 'DENY');

    const robots = await send(port, '/robots.txt');
    assert.equal(robots.status, 200);
    assert.match(robots.body, /Disallow: \//);

    for (const bot of ['GPTBot/1.0', 'ClaudeBot/1.0', 'CCBot/2.0', 'Bytespider', 'sqlmap/1.7']) {
      const blocked = await send(port, '/', { 'user-agent': bot });
      assert.equal(blocked.status, 403, `phải chặn bot/scanner ${bot}`);
    }

    for (const probe of ['/.env', '/.git/config', '/wp-login.php', '/phpinfo.php']) {
      const blocked = await send(port, probe);
      assert.equal(blocked.status, 403, `phải chặn đường dẫn dò ${probe}`);
    }

    // Kiểm chứng giới hạn tần suất theo IP (devServer cho tối đa 3 lượt/10s; đã dùng 1 lượt ở trên)
    assert.equal((await send(devPort, '/')).status, 200);
    assert.equal((await send(devPort, '/')).status, 200);
    const limited = await send(devPort, '/');
    assert.equal(limited.status, 429, 'vượt quá ngưỡng tần suất phải trả HTTP 429');
    assert.ok(Number(limited.headers['retry-after']) >= 1);
  } finally {
    server.closeAllConnections?.();
    devServer.closeAllConnections?.();
    await Promise.all([
      new Promise(ok => server.close(ok)),
      new Promise(ok => devServer.close(ok)),
    ]);
    await rm(tmp, { recursive: true, force: true });
  }
});

test('máy chủ tĩnh bắt lỗi bất đồng bộ ngoài dự kiến và trả 500 thay vì phát unhandledRejection', async () => {
  const server = createStaticServer();
  let unhandled = null;
  const onUnhandled = err => { unhandled = err; };
  process.on('unhandledRejection', onUnhandled);
  try {
    let status = 0;
    let headers = {};
    let body = '';
    const done = new Promise(resolve => {
      const fakeReq = {
        method: 'GET',
        url: '/',
        socket: { remoteAddress: '127.0.0.1' },
        get headers() { throw new Error('header lỗi'); },
      };
      const fakeRes = {
        destroyed: false,
        headersSent: false,
        writeHead(code, hdrs) { status = code; headers = hdrs; this.headersSent = true; },
        end(chunk = '') { body = String(chunk); resolve(); },
        destroy() { this.destroyed = true; resolve(); },
      };
      server.emit('request', fakeReq, fakeRes);
    });
    await done;
    await new Promise(r => setImmediate(r));
    assert.equal(unhandled, null, 'không được để lọt unhandledRejection');
    assert.equal(status, 500);
    assert.equal(headers['x-content-type-options'], 'nosniff');
    assert.equal(body, 'Internal Server Error\n');
  } finally {
    process.off('unhandledRejection', onUnhandled);
  }
});

test('máy chủ tĩnh mặc định phục vụ trọn tải lần đầu + toàn bộ khối .bin + tải lại nhanh mà không bị 429 trang trắng', async () => {
  const { readdir, readFile } = await import('node:fs/promises');
  const webRoot = path.resolve(import.meta.dirname, '../web');
  const manifest = JSON.parse(await readFile(path.join(webRoot, 'data/manifest.json'), 'utf8'));
  const binPaths = [];
  for (const asset of Object.values(manifest.assets)) {
    for (const tf of Object.values(asset.tf)) {
      for (const blk of tf.blocks) binPaths.push(`/data/${blk.file}?h=${blk.hash}`);
    }
  }
  const jsEntries = await readdir(path.join(webRoot, 'js'), { recursive: true, withFileTypes: true });
  const jsPaths = jsEntries
    .filter(e => e.isFile() && e.name.endsWith('.js'))
    .map(e => `/js/${path.relative(path.join(webRoot, 'js'), path.join(e.parentPath, e.name)).split(path.sep).join('/')}`);

  const server = createStaticServer();
  await new Promise(ok => server.listen(0, '127.0.0.1', ok));
  const { port } = server.address();

  try {
    // Một phiên thực tế + tải lại toàn kho khối nền (125 khối .bin FORMAT 2 × 2 + JS + vỏ trang > 300 yêu cầu).
    const fonts = [
      '/vendor/fonts/inter-latin.woff2',
      '/vendor/fonts/inter-vietnamese.woff2',
      '/vendor/fonts/inter-tight-digits.woff2',
    ];
    const reloadShell = ['/', '/style.css', '/js/guard.js', '/js/main.js', '/data/manifest.json'];
    const burst = ['/', '/style.css', '/manifest.webmanifest', '/data/manifest.json', '/sample.webp', ...fonts, ...jsPaths, ...binPaths, ...binPaths, ...reloadShell, ...reloadShell];
    assert.ok(burst.length > 300, `tải thực tế phải vượt mốc cũ 300 yêu cầu (đo được ${burst.length})`);
    for (const p of burst) {
      const res = await request(port, p);
      assert.equal(res.status, 200, `${p} bị từ chối với HTTP ${res.status} thay vì 200`);
    }
  } finally {
    server.closeAllConnections?.();
    await new Promise(ok => server.close(ok));
  }
});

test('bộ giới hạn tần suất trên máy chủ tĩnh không bị vượt 429 khi bị bão IP giả lấp đầy bảng bộ nhớ', async () => {
  const server = createStaticServer(undefined, { rateLimit: { max: 2, windowMs: 60_000 } });
  const hit = ip => new Promise(resolve => {
    let status = 0;
    let headers = {};
    const fakeReq = {
      method: 'GET',
      url: '/robots.txt',
      headers: {},
      socket: { remoteAddress: ip },
    };
    const fakeRes = {
      destroyed: false,
      headersSent: false,
      writeHead(code, hdrs) { status = code; headers = hdrs; this.headersSent = true; },
      end() { resolve({ status, headers }); },
      destroy() { this.destroyed = true; resolve({ status, headers }); },
    };
    server.emit('request', fakeReq, fakeRes);
  });

  // IP tấn công chạm ngưỡng 2 lượt và bị chặn 429 ở lượt thứ 3.
  assert.equal((await hit('198.51.100.1')).status, 200);
  assert.equal((await hit('198.51.100.1')).status, 200);
  const blocked = await hit('198.51.100.1');
  assert.equal(blocked.status, 429);

  // Kẻ tấn công xả 2048 IP giả (mỗi IP 1 lượt) nhằm tràn bảng MAX_RATE_BUCKETS để xóa trạng thái chặn của chính mình.
  for (let i = 0; i < 2048; i++) {
    const res = await hit(`203.0.${i >> 8}.${i & 255}`);
    assert.equal(res.status, 200);
  }

  // IP đang bị chặn phải tiếp tục nhận 429 trong suốt cửa sổ còn lại.
  const retry = await hit('198.51.100.1');
  assert.equal(retry.status, 429, 'bão IP giả không được đẩy IP đang bị chặn 429 ra khỏi bảng giới hạn tần suất');
  assert.ok(Number(retry.headers['retry-after']) >= 1);
});

test('createRateLimiter dọn mục hết hạn trước, làm mới tại chỗ không đẩy IP đang hoạt động và kiểm chặt cấu hình', () => {
  // 1. Kiểm định đầu vào (fail-closed)
  assert.throws(() => createRateLimiter({ max: 0, windowMs: 1000 }), RangeError);
  assert.throws(() => createRateLimiter({ max: 1.5, windowMs: 1000 }), RangeError);
  assert.throws(() => createRateLimiter({ max: 2, windowMs: 0 }), RangeError);
  assert.throws(() => createRateLimiter({ max: 2, windowMs: Number.NaN }), RangeError);
  assert.throws(() => createRateLimiter({ max: 2, windowMs: 1000, maxBuckets: 0 }), RangeError);

  // 2. Làm mới IP đã hết hạn khi bảng đầy không được đẩy IP đang hoạt động ra ngoài, đồng thời dọn mục hết hạn trước khi đẩy mục sống.
  let clock = 0;
  const check = createRateLimiter({ max: 2, windowMs: 10_000, maxBuckets: 4, now: () => clock });
  assert.equal(check('A'), 0); // t=0, resetAt=10_000 (vị trí đầu)
  clock = 1_000;
  assert.equal(check('E1'), 0); // resetAt=11_000
  assert.equal(check('E2'), 0); // resetAt=11_000

  // A hết hạn ở t=10_500 và làm mới khi bảng chưa đầy (3/4); A được đưa về cuối Map và đạt ngưỡng chặn.
  clock = 10_500;
  assert.equal(check('A'), 0); // count=1, resetAt=20_500
  assert.equal(check('A'), 0); // count=2
  assert.equal(check('A'), 10); // count=3 -> bị chặn (10s)
  assert.equal(check('B'), 0); // t=10_500, bảng đầy 4/4: [E1(11k), E2(11k), A(20.5k), B(20.5k)]
  assert.equal(check('B'), 0); // B có count=2, còn hiệu lực tới 20_500

  // Tại t=12_000: E1 và E2 đã hết hạn; A và B còn hiệu lực.
  // Làm mới tại chỗ E1 không được đẩy A hay B.
  clock = 12_000;
  assert.equal(check('E1'), 0);
  assert.equal(check('A'), 9, 'làm mới IP hết hạn tại chỗ không được xóa trạng thái chặn của A');
  assert.equal(check('B'), 9, 'làm mới IP hết hạn tại chỗ không được xóa bộ đếm đang hoạt động của B');

  // IP mới C đến lúc bảng đầy phải thu hồi E2 (đã hết hạn) thay vì đẩy A/B/E1 đang sống.
  assert.equal(check('C'), 0);
  assert.equal(check('A'), 9);
  assert.equal(check('B'), 9);

  // 3. Khi 100% bảng đều đang bị chặn 429, IP mới vẫn được chấp nhận và bộ nhớ vẫn giữ trần bằng cách loại mục bị chặn cũ nhất.
  let t2 = 0;
  const fullBlocked = createRateLimiter({ max: 1, windowMs: 10_000, maxBuckets: 2, now: () => t2 });
  assert.equal(fullBlocked('X1'), 0);
  assert.equal(fullBlocked('X1'), 10); // X1 bị chặn, resetAt=10_000
  t2 = 2_000;
  assert.equal(fullBlocked('X2'), 0);
  assert.equal(fullBlocked('X2'), 10); // X2 bị chặn, resetAt=12_000
  t2 = 3_000;
  assert.equal(fullBlocked('X3'), 0); // bảng đầy 2/2 đều bị chặn -> loại X1 (sắp hết hạn nhất), giữ X2
  assert.equal(fullBlocked('X2'), 9, 'X2 mới hơn phải còn bị chặn khi bảng bị tràn bởi toàn IP bị chặn');
  assert.equal(fullBlocked('X1'), 0, 'X1 cũ nhất đã bị loại để giữ trần bộ nhớ maxBuckets=2');
});

test('createPacker giới hạn trần số mục bộ nhớ đệm nén (LRU) và chặn maxEntries không hợp lệ', async () => {
  assert.ok(Number.isSafeInteger(MAX_PACKED_ENTRIES) && MAX_PACKED_ENTRIES > 0);
  assert.throws(() => createPacker(0), RangeError);
  assert.throws(() => createPacker(-1), RangeError);
  assert.throws(() => createPacker(1.5), RangeError);

  const dir = await mkdtemp(path.join(os.tmpdir(), 'soi-nen-pack-'));
  try {
    const f1 = path.join(dir, 'a.js'), f2 = path.join(dir, 'b.js'), f3 = path.join(dir, 'c.js');
    await writeFile(f1, 'const a = 1;');
    await writeFile(f2, 'const b = 2;');
    await writeFile(f3, 'const c = 3;');
    const pack = createPacker(2);
    const b1 = await pack(f1, 't1');
    const b2 = await pack(f2, 't2');
    // Chạm lại f1 để f2 trở thành mục cũ nhất, sau đó chèn f3 sẽ đẩy f2 ra khỏi đệm.
    assert.equal(await pack(f1, 't1'), b1);
    await pack(f3, 't3');
    // Sửa nội dung f2 trên đĩa với cùng tag giả lập: nếu f2 đã bị đẩy khỏi đệm thì pack(f2, 't2') phải đọc lại nội dung mới.
    await writeFile(f2, 'const b = 999;');
    const b2Fresh = await pack(f2, 't2');
    assert.notEqual(b2Fresh, b2);
    assert.equal(gunzipSync(b2Fresh).toString('utf8'), 'const b = 999;');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});




