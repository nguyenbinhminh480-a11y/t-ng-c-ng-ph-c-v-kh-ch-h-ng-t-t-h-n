import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createStaticServer } from '../tools/serve.mjs';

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
    assert.match(home.body.toString('utf8'), /<title>Soi nến<\/title>/);

    const head = await request(port, '/', 'HEAD');
    assert.equal(head.status, 200);
    assert.equal(head.body.length, 0);
    assert.equal(Number(head.headers['content-length']), home.body.length);

    const js = await request(port, '/js/main.js');
    assert.equal(js.status, 200);
    assert.match(js.headers['content-type'], /^text\/javascript/);

    const app = await request(port, '/manifest.webmanifest');
    assert.equal(app.status, 200);
    assert.match(app.headers['content-type'], /^application\/manifest\+json/);

    const manifest = await request(port, '/data/manifest.json?v=1');
    assert.equal(manifest.status, 200);
    assert.match(manifest.headers['content-type'], /^application\/json/);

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
