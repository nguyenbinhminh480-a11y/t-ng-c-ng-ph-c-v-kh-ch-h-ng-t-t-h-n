// Trang vừa đăng có lành không, xem từ ngoài: tools/after.mjs, thử với một máy chủ cư xử như GitHub Pages.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import site from './site.cjs';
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
