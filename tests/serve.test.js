import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdtemp, mkdir, rm, symlink, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createStaticServer, parsePort } from '../tools/serve.mjs';
import { CSP } from '../tools/stamp.mjs';

function request(port, reqPath, method = 'GET') {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, path: reqPath, method }, res => {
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
    assert.equal(withCsp.headers['content-security-policy'], CSP);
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
    assert.equal(okHome.headers['x-frame-options'], undefined);
    assert.equal(okHome.headers['cross-origin-opener-policy'], 'same-origin');
    assert.equal(okHome.headers['cross-origin-resource-policy'], 'same-origin');
    assert.equal(okHome.headers['x-permitted-cross-domain-policies'], 'none');

    const devHome = await send(devPort, '/');
    assert.equal(devHome.status, 200);
    assert.equal(devHome.headers['x-frame-options'], undefined, 'không ép X-Frame-Options để giữ đúng hợp đồng nhúng của dự án');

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
    // Một phiên thực tế: tải giao diện + toàn bộ mã JS + 222 khối .bin của 15 khung + tải lại trang ngay sau đó.
    const fonts = [
      '/vendor/fonts/inter-latin.woff2',
      '/vendor/fonts/inter-vietnamese.woff2',
      '/vendor/fonts/inter-tight-digits.woff2',
    ];
    const reloadShell = ['/', '/style.css', '/js/guard.js', '/js/main.js', '/data/manifest.json'];
    const burst = ['/', '/style.css', '/manifest.webmanifest', '/data/manifest.json', '/sample.webp', ...fonts, ...jsPaths, ...binPaths, ...reloadShell, ...reloadShell];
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



