// Kiểm định an toàn giải nén tài sản (tools/assets.mjs) và sàn SAST nội bộ (tools/sast.mjs).
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ensureAssets, extractTarSafe, readAssetManifest, releaseAssetUrl } from '../tools/assets.mjs';
import { parseCssAssets, parseHtmlAssets, scanJsSecurity } from '../tools/sast.mjs';

test('tools/assets.mjs: kiểm định tools/assets.json, giải nén tar an toàn (chặn path traversal, symlink, hỏng checksum) và kiểm mã SHA-256 fail-closed', async () => {
  const manifest = await readAssetManifest();
  assert.ok(manifest.packs.candles && manifest.packs.bench, 'tools/assets.json phải khai báo đủ gói candles và bench');
  assert.match(releaseAssetUrl(manifest.repo, manifest.tag, manifest.packs.candles.file), /^https:\/\/github\.com\/[^/]+\/[^/]+\/releases\/download\/[^/]+\/candles-base-v2\.tar$/);

  /** Dựng một khối ustar 512B + dữ liệu cho kiểm thử giải nén. */
  const makeTar = entries => {
    const chunks = [];
    for (const { name, body = Buffer.alloc(0), type = '0', badSum = false } of entries) {
      const hdr = Buffer.alloc(512, 0);
      hdr.write(name, 0, 100, 'utf8');
      hdr.write('0000644\0', 100, 8, 'ascii');
      hdr.write('0000000\0', 108, 8, 'ascii');
      hdr.write('0000000\0', 116, 8, 'ascii');
      hdr.write(`${body.byteLength.toString(8).padStart(11, '0')}\0`, 124, 12, 'ascii');
      hdr.write('00000000000\0', 136, 12, 'ascii');
      hdr.fill(32, 148, 156);
      hdr[156] = type.charCodeAt(0);
      hdr.write('ustar\0', 257, 6, 'ascii');
      hdr.write('00', 263, 2, 'ascii');
      let sum = 0;
      for (let i = 0; i < 512; i++) sum += hdr[i];
      if (badSum) sum += 1;
      hdr.write(`${sum.toString(8).padStart(6, '0')}\0 `, 148, 8, 'ascii');
      chunks.push(hdr);
      if (body.byteLength > 0) {
        const pad = (512 - (body.byteLength % 512)) % 512;
        chunks.push(body, Buffer.alloc(pad, 0));
      }
    }
    chunks.push(Buffer.alloc(1024, 0));
    return Buffer.concat(chunks);
  };

  const tmpBase = mkdtempSync(path.join(os.tmpdir(), 'soi-nen-assets-'));
  try {
    // 1. Giải nén tar hợp lệ và chặn path traversal / symlink / sai checksum.
    const okTar = makeTar([{ name: 'sub/ok.bin', body: Buffer.from('hello-minhno1') }]);
    const outOk = path.join(tmpBase, 'ok');
    assert.equal(await extractTarSafe(okTar, outOk), 1);
    assert.equal(readFileSync(path.join(outOk, 'sub/ok.bin'), 'utf8'), 'hello-minhno1');

    for (const [label, badTar, pat] of [
      ['path traversal', makeTar([{ name: '../escape.bin', body: Buffer.from('x') }]), /vượt ranh giới/],
      ['đường dẫn tuyệt đối', makeTar([{ name: '/etc/evil', body: Buffer.from('x') }]), /không an toàn/],
      ['symlink', makeTar([{ name: 'link', type: '2' }]), /Từ chối mục tar/],
      ['hỏng checksum', makeTar([{ name: 'a.bin', body: Buffer.from('x'), badSum: true }]), /hỏng checksum/],
    ]) {
      await assert.rejects(extractTarSafe(badTar, path.join(tmpBase, 'bad')), pat, label);
    }

    // 2. ensureAssets() kiểm SHA-256, dùng lại dấu stamp ở lần 2 và chặn gói bị sửa 1 byte.
    const rootDir = path.join(tmpBase, 'repo');
    const localDir = path.join(tmpBase, 'local');
    mkdirSync(path.join(rootDir, 'tools'), { recursive: true });
    mkdirSync(localDir, { recursive: true });
    const packTar = makeTar([{ name: 'btc/5m-00.bin', body: Buffer.from('payload-v2') }]);
    const sha = createHash('sha256').update(packTar).digest('hex');
    writeFileSync(path.join(localDir, 'sample.tar'), packTar);
    writeFileSync(path.join(rootDir, 'tools/assets.json'), JSON.stringify({
      repo: 'owner/repo',
      tag: 'assets-v2',
      packs: {
        sample: { file: 'sample.tar', sha256: sha, bytes: packTar.byteLength, dest: 'web/data', marker: 'btc/5m-00.bin', files: 1 },
      },
    }));

    const first = await ensureAssets(['sample'], { rootDir, localDir });
    assert.deepEqual(first, [{ name: 'sample', files: 1, cached: false }]);
    assert.equal(readFileSync(path.join(rootDir, 'web/data/btc/5m-00.bin'), 'utf8'), 'payload-v2');
    const second = await ensureAssets(['sample'], { rootDir, localDir });
    assert.deepEqual(second, [{ name: 'sample', files: 1, cached: true }]);

    // Sửa 1 byte trong gói cục bộ + xoá cache -> ensureAssets phải chặn bằng lỗi SHA-256.
    const tampered = Buffer.from(packTar);
    tampered[tampered.byteLength - 1] ^= 1;
    writeFileSync(path.join(localDir, 'sample.tar'), tampered);
    rmSync(path.join(rootDir, '.cache'), { recursive: true, force: true });
    await assert.rejects(ensureAssets(['sample'], { rootDir, localDir, force: true }), /sai mã băm SHA-256/);
  } finally {
    rmSync(tmpBase, { recursive: true, force: true });
  }
});

test('sàn SAST nội bộ (tools/sast.mjs) bắt vượt rào gấp hằng chuỗi JS và trích tài nguyên HTML/CSS bỏ qua chú thích', () => {
  const bypasses = [
    "window['ev' + 'al']('1')",
    ['globalThis[`ev$', "{'al'}`]('1')"].join(''),
    "const k = 'inner' + 'HTML'; el[k] = 'x';",
    "const g = 'local' + 'Storage'; window[g];",
    "new Function('return 1')()",
    "Function('return 1')()",
    "Reflect.get(globalThis, 'ev' + 'al')('1')",
    "setTimeout('alert(1)', 0)",
    "const u = './x.js'; import(u);", 'let x=1; x++/2; eval("1"); // /', 'let x=1; x--\n/a\\/*/\neval("1"); /* */', 'if(x==="(")/a\\/*/\neval("1"); /* */', 'if(1)/"/.test("x"); eval("1"); // "', 'if(0){}else/a\\/*/\neval("1"); /* */', 'do/a\\/*/\nwhile(0); eval("1"); /* */', 'export default /a\\/*/\neval("1"); /* */', '{}/a\\/*/\neval("1"); /* */', 'const x=({}/2); eval("1"); // /', ['const x=`$', '{/a\\/*/}`; eval("1"); /* */'].join(''), 'o.return/2; eval("1"); // /',
  ];
  for (const snippet of bypasses) {
    const v = scanJsSecurity(snippet, { worker: snippet.includes('local') });
    assert.ok(v.length > 0, `SAST phải bắt mẫu vượt rào: ${snippet}`);
  }
  assert.deepEqual(scanJsSecurity("const x = 'https://data-api.binance.vision/api/v3/time'; const fn = () => 1; setTimeout(fn, 10);"), []);

  const html = parseHtmlAssets(`
    <!-- <script src="evil.js"></script><a href="javascript:alert(1)"></a> -->
    <link rel='stylesheet' href='style.css'>
    <script type=module src=js/main.js></script>
    <img src="https://evil.example/a.png">
  `);
  assert.deepEqual(html.refs, ['style.css', 'js/main.js', 'https://evil.example/a.png']);
  assert.equal(html.inlineScript, false);
  assert.equal(html.inlineHandler, null);
  assert.equal(html.hasJavascriptUrl, false);
  const badHtml = parseHtmlAssets('<div onclick="evil()"><a href="javascript:void(0)">x</a></div>');
  assert.equal(badHtml.inlineHandler, 'onclick');
  assert.equal(badHtml.hasJavascriptUrl, true); assert.deepEqual(parseHtmlAssets('<link rel="preload" as="image" imagesrcset="https://evil.example/x.png 1x">').refs, ['https://evil.example/x.png 1x']); for (const h of ['<!x <!-- ><script>alert(1)</script> -->', '<?x <!-- ><script>alert(1)</script> -->', '</ <!-- ><script>alert(1)</script> -->', '<noscript><!--</noscript><script>alert(1)</script> -->', '<a href="data:application/ecmascript,alert(1)">x</a>']) { const r = parseHtmlAssets(h); assert.ok(r.inlineScript || r.inlineHandler || r.refs.length > 0, `phải chặn HTML ${h}`); }

  const css = parseCssAssets(`
    /* background: url(fake.png); width: expression(1); */
    @font-face { src: url('vendor/fonts/inter-400.woff2'), url("vendor/fonts/inter-500.woff2"), url(vendor/fonts/inter-600.woff2); }
  `);
  assert.deepEqual(css.urls, ['vendor/fonts/inter-400.woff2', 'vendor/fonts/inter-500.woff2', 'vendor/fonts/inter-600.woff2']);
  assert.deepEqual(css.violations, []);
  assert.ok(parseCssAssets('body { width: expression(alert(1)); }').violations.length > 0);
});
