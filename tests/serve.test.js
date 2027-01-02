import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdtemp, mkdir, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { gunzipSync } from 'node:zlib';
import { DEFAULT_RATE_LIMIT, HTTP_CSP, createStaticServer, parsePort } from '../tools/serve.mjs';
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




