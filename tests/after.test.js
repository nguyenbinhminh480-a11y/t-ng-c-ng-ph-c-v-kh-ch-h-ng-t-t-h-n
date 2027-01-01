// Trang vừa đăng có lành không, xem từ ngoài: tools/after.mjs, thử với một máy chủ cư xử như GitHub Pages.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import site from './site.cjs';
import { buildWeb } from '../tools/build-web.mjs';
import { inspect, version } from '../tools/after.mjs';

test('kiểm trang sau khi đăng: trang lành thì đạt; thiếu tệp, lẫn tệp cũ, mất chính sách hay kho lệch thì nói đúng chỗ', async () => {
  const good = await site.publish(), bad = await site.publish(dir => writeFileSync(`${dir}/js/worker.js`, `${readFileSync(`${dir}/js/worker.js`)}\n`)), host = await new site.Host(good).open();
  try {
    const one = await version(host.url); assert.match(one, /^\w{8}$/); assert.deepEqual(await inspect(host.url), []);
    host.dir = bad; assert.notEqual(await version(host.url), one, 'tệp nào đổi thì số hiệu cũng đổi'); assert.deepEqual(await inspect(host.url), []);
    writeFileSync(`${bad}/js/worker.js`, readFileSync(`${good}/js/worker.js`)); rmSync(`${bad}/js/core/fft.js`); // máy chủ mới nhận được nửa chừng
    writeFileSync(`${bad}/index.html`, String(readFileSync(`${bad}/index.html`)).replace(/<meta http-equiv="Content-Security-Policy"[^>]*>/, ''));
    const man = JSON.parse(readFileSync(`${bad}/data/manifest.json`)); man.assets.ETH.tf['1h'].blocks.at(-1).hash = '0'.repeat(man.assets.ETH.tf['1h'].blocks.at(-1).hash.length); rmSync(`${bad}/data/manifest.json`); writeFileSync(`${bad}/data/manifest.json`, JSON.stringify(man));
    const wrong = (await inspect(host.url)).sort(); assert.equal(wrong.length, 5, wrong.join('\n'));
    assert.match(wrong[0], /^data\/.*\.bin: /); assert.deepEqual(wrong.slice(1), ['index.html: không có chính sách kết nối của bản này', 'index.html: không đúng mã băm', 'js/core/fft.js: máy chủ trả lời 404', 'js/worker.js: không đúng mã băm']);
  } finally { site.close(); }
});

test('kiểm trang sau khi đăng hỗ trợ bản đóng gói esbuild (dist/) đã đóng dấu và phát hiện sw.js lệch CSP hoặc chưa đóng dấu', async () => {
  const tmp = mkdtempSync(path.join(os.tmpdir(), 'soi-nen-after-dist-'));
  const report = await buildWeb({ outDir: tmp, stampOutput: true, includeData: true });
  const host = await new site.Host(tmp).open();
  try {
    assert.equal(await version(host.url), report.version);
    assert.deepEqual(await inspect(host.url), [], 'bản dist/ đã đóng dấu hợp lệ phải đạt kiểm định sau đăng');

    // Lệch CSP trong sw.js (bảo vệ worker): inspect() phải bắt được ngay.
    const swPath = path.join(tmp, 'sw.js');
    const cleanSw = readFileSync(swPath, 'utf8');
    writeFileSync(swPath, cleanSw.replace("default-src 'none'", "default-src 'self'"));
    const badCsp = await inspect(host.url);
    assert.ok(badCsp.includes('sw.js: không có chính sách kết nối của bản này'), `phải phát hiện sw.js lệch CSP, thực tế: ${badCsp.join('; ')}`);

    // sw.js chưa đóng dấu: phải báo chưa được đóng dấu.
    writeFileSync(swPath, "const FILES = {}, CSP = '';\n");
    const unstamped = await inspect(host.url);
    assert.ok(unstamped.includes('sw.js: chưa được đóng dấu'), `phải phát hiện sw.js chưa đóng dấu, thực tế: ${unstamped.join('; ')}`);

    // data/manifest.json sai cấu trúc (null, mảng, assets=null, thiếu block): phải trả danh sách lỗi thay vì ném TypeError.
    writeFileSync(swPath, cleanSw);
    const manPath = path.join(tmp, 'data', 'manifest.json');
    rmSync(manPath, { force: true }); // tách khỏi hardlink tới web/data/manifest.json trước khi ghi thử
    for (const [label, body] of [
      ['null', 'null'],
      ['mảng', '[]'],
      ['assets null', '{"block":262144,"assets":null}'],
      ['thiếu block', '{"assets":{"BTC":{"tf":{}}}}'],
      ['tf là mảng', '{"block":262144,"assets":{"BTC":{"tf":[]}}}'],
      ['thiếu khung 1h', '{"block":262144,"assets":{"BTC":{"tf":{}}}}'],
      ['1h rỗng blocks', '{"block":262144,"assets":{"BTC":{"tf":{"1h":{"count":10,"blocks":[]}}}}}'],
    ]) {
      writeFileSync(manPath, body);
      const errs = await inspect(host.url);
      assert.ok(errs.some(e => e.startsWith('data/manifest.json: ')), `${label}: phải báo lỗi manifest có cấu trúc, thực tế: ${errs.join('; ')}`);
    }
  } finally {
    site.close();
    rmSync(tmp, { recursive: true, force: true });
  }
});
test('kiểm trang sau khi đăng từ chối 302 trước khi nối sang đích ngoài (chống SSRF & khớp sw.js)', async () => {
  let hits = 0; const sink = await new site.Host('.').open(), hop = await new site.Host('.').open();
  sink.srv.on('request', () => { hits++; }); hop.srv.removeAllListeners('request').on('request', (q, r) => { r.writeHead(302, { location: new URL(q.url, sink.url).href }).end(); });
  try { await assert.rejects(version(hop.url)); assert.equal(hits, 0, 'không được gửi yêu cầu nào sang đích 302'); } finally { site.close(); }
});
