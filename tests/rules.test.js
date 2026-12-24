// Những luật của dự án do máy canh: cách ghép mã, lời hứa với người dùng, và các con số, lệnh, đường dẫn viết trong tài liệu.
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { gzipSync } from 'node:zlib';
import { createHash } from 'node:crypto';
import { Store } from '../web/js/service/store.js';

const ROOT = path.resolve(import.meta.dirname, '..'), at = f => path.join(ROOT, f), text = f => readFileSync(at(f), 'utf8');
const files = (dir, skip) => readdirSync(at(dir), { withFileTypes: true }).flatMap(e => e.name === skip ? [] : e.isDirectory() ? files(`${dir}/${e.name}`, skip) : [`${dir}/${e.name}`]);
const WEB = files('web', 'data'), CODE = WEB.filter(f => /\.(html|css|js|webmanifest)$/.test(f)), MOC = JSON.parse(text('tests/moc.json'));
const DOCS = ['README.md', 'CLAUDE.md', 'docs', '.claude'].filter(f => existsSync(at(f))).flatMap(f => statSync(at(f)).isDirectory() ? files(f, 'superpowers') : [f]).filter(f => f.endsWith('.md'));
const vi = (x, digits) => x.toLocaleString('vi-VN', { minimumFractionDigits: digits, maximumFractionDigits: digits });

// Kiến trúc: xem docs/kien-truc.md. Mỗi tệp thuộc đúng một tầng, chỉ được gọi những tầng dưới nó, và không đụng tới thứ thuộc về tầng khác.
const PAGE = 'document|window|localStorage|matchMedia', NET = 'fetch|XMLHttpRequest|WebSocket|EventSource|sendBeacon', KEEP = 'caches|indexedDB|localStorage|sessionStorage|BroadcastChannel';
const LAYERS = {
  core: { may: ['core'], bans: `${PAGE}|${NET}|${KEEP}|navigator|performance|setTimeout|setInterval|Date\\.now|Math\\.random|console` }, // chỉ tính trên dữ liệu đưa vào, nên chạy đâu cũng ra cùng kết quả
  io: { may: ['core', 'io'], bans: 'window|matchMedia|getElementById|querySelector|createElement' }, // mỗi tệp giữ một thứ bên ngoài
  service: { may: ['core', 'io', 'service'], bans: `${PAGE}|${NET}|${KEEP}` },
  ui: { may: ['core', 'service', 'ui'], bans: `${NET}|${KEEP}` },
};
const ENTRIES = ['web/js/main.js', 'web/js/worker.js', 'web/js/guard.js', 'web/sw.js'], OURS = WEB.filter(f => f.endsWith('.js')), layer = f => f.match(/^web\/js\/(\w+)\//)?.[1];
const needs = (f, lazy = true) => [...text(f).matchAll(/^(?:import|export)[^'"]*?from ['"](\.[^'"]+)['"]|^import ['"](\.[^'"]+)['"]|\bimport\(['"](\.[^'"]+)['"]\)/gm)].filter(m => lazy || !m[3]).map(m => path.posix.join(path.posix.dirname(f), m[1] ?? m[2] ?? m[3])); // lazy: kể cả mã chỉ tải khi cần
const plain = f => text(f).replace(/\/\*[^]*?\*\/|(?<![:'"])\/\/.*$/gm, ''); // bỏ lời chú

test('mỗi tệp mã thuộc một tầng, và tầng chỉ gọi những tầng bên dưới', () => {
  const wrong = [];
  for (const f of OURS) {
    for (const [word] of plain(f).matchAll(/\b(?:innerHTML|outerHTML|insertAdjacentHTML|document\.write|eval)\b/g)) wrong.push(`${f} đụng tới ${word}`); // không ghép chuỗi HTML, xem h() trong ui/dom.js
    if (ENTRIES.includes(f)) continue; // điểm vào ghép các tầng lại nên gọi được mọi tầng
    const { may, bans } = LAYERS[layer(f)] ?? assert.fail(`${f} không thuộc tầng nào`);
    for (const g of needs(f)) if (!g.includes('/vendor/') && !may.includes(layer(g))) wrong.push(`${f} gọi ${g}`);
    for (const [word] of plain(f).matchAll(new RegExp(`(?<![\\w$.#-])(?:${bans})\\b(?!:)`, 'g'))) wrong.push(`${f} đụng tới ${word}`);
  }
  assert.deepEqual(wrong, []);
});

test('mã không nạp vòng tròn, và phần chạy trong worker không đụng tới trang', () => {
  const visit = (f, trail) => {
    assert.ok(!trail.includes(f), `nạp vòng tròn: ${[...trail, f].join(' -> ')}`);
    return f.includes('/vendor/') ? [] : [f, ...needs(f).flatMap(g => visit(g, [...trail, f]))];
  };
  for (const f of OURS) visit(f, []);
  const inWorker = new Set(visit('web/js/worker.js', []));
  assert.ok(inWorker.size > 4);
  for (const f of inWorker) assert.doesNotMatch(plain(f), /\b(document|window|localStorage)\b/, `${f} chạy trong worker, ở đó không có trang`);
});

test('trang chỉ biết một địa chỉ bên ngoài: Binance, và chỉ ra mạng bằng fetch ở năm chỗ', () => {
  const link = '<a href="https://www.tradingview.com/" target="_blank" rel="noopener noreferrer">'; // giấy phép của thư viện biểu đồ bắt phải ghi. Người xem bấm mới mở, trang không tự gọi
  const hosts = new Set(CODE.flatMap(f => [...text(f).replace(link, '').matchAll(/https?:\/\/([\w.-]+)/g)].map(m => m[1])));
  assert.deepEqual([...hosts].sort(), ['data-api.binance.vision', 'www.w3.org']); // w3.org là tên không gian của SVG, không phải lời gọi
  assert.deepEqual(OURS.filter(f => /\bfetch\(/.test(plain(f))).sort(), ['web/js/guard.js', 'web/js/io/binance.js', 'web/js/io/net.js', 'web/js/main.js', 'web/sw.js']);
  for (const f of OURS) assert.doesNotMatch(plain(f), /\b(?:XMLHttpRequest|WebSocket|EventSource|sendBeacon|WebTransport|RTCPeerConnection|importScripts)\b/, f);
});

test('tệp nào trang, kiểu chữ hay bản khai báo cài đặt nhắc tới cũng có thật', () => {
  const app = JSON.parse(text('web/manifest.webmanifest')), named = [...app.icons.map(i => i.src), app.start_url, ...app.shortcuts.map(s => s.url), ...[...text('web/index.html').matchAll(/(?:src|href)="(?!data:|#|https:)([^"]+)"/g), ...text('web/style.css').matchAll(/url\(([^)]+)\)/g)].map(m => m[1])];
  assert.ok(named.length > 10);
  for (const f of named) assert.ok(!f.startsWith('/') && existsSync(at(`web/${f.split('#')[0]}`)), `${f} không có, hoặc không tính từ thư mục của trang`);
});

test('trang xin sớm đúng những tệp mà lần mở đầu cần, và gói tải lần đầu dưới trần', () => {
  const reach = (...from) => { for (const f of from) for (const g of needs(f, false)) if (!from.includes(g)) from.push(g); return from; };
  const page = text('web/index.html'), early = page.match(/<template id="next">([^]*?)<\/template>/)?.[1] ?? assert.fail('không còn danh sách xin sớm');
  const main = reach('web/js/main.js').slice(1).map(f => f.slice(4)).sort(), want = main.map(f => `<link rel="modulepreload" href="${f}">`).join('\n');
  assert.equal(early.trim(), want, `danh sách đúng là:\n${want}`);
  assert.ok(page.indexOf('</template>') < page.indexOf('js/guard.js')); assert.match(text('web/js/guard.js'), /document\.head\.append\(document\.getElementById\('next'\)\.content\)/);
  // Từ lúc mở tới lúc đọc xong ảnh mẫu, máy chủ nén gzip. Hai màn kia và thư viện biểu đồ không được lẫn vào đây.
  const all = new Set(['web/index.html', 'web/style.css', 'web/js/guard.js', 'web/data/manifest.json', 'web/sample.webp', ...reach('web/js/main.js'), ...reach('web/js/worker.js'), ...WEB.filter(f => f.endsWith('.woff2'))]);
  for (const f of all) assert.doesNotMatch(f, /lightweight|ui\/(?:archive|device)\.js/);
  const kb = [...all].reduce((s, f) => s + (/woff2|webp/.test(f) ? statSync(at(f)).size : gzipSync(readFileSync(at(f)), { level: 6 }).length), 0) / 1000, max = MOC['trang']['trần tải lần mở đầu, đã nén (KB)'];
  assert.ok(kb <= max, `lần mở đầu phải tải ${kb.toFixed(1)} KB, trần là ${max} KB`);
});

test('không tệp nào của trang bị bỏ quên, tổng dung lượng dưới trần', () => {
  for (const f of WEB.filter(f => !/LICENSE$|index\.html$/.test(f))) assert.ok(CODE.some(g => g !== f && text(g).includes(path.basename(f))), `${f} không được dùng ở đâu`);
  const kb = WEB.reduce((s, f) => s + statSync(at(f)).size, 0) / 1000, max = MOC['trang']['trần dung lượng, không kể kho nến (KB)'];
  assert.ok(kb <= max, `trang nặng ${kb.toFixed(0)} KB, trần là ${max} KB`);
});

test('tệp lấy từ ngoài đúng từng byte với bản đã ghi nguồn gốc, và không tệp nào thiếu nguồn', () => {
  const book = JSON.parse(text('tools/vendor.json'));
  assert.deepEqual(book.map(x => x['tệp']).sort(), WEB.filter(f => f.startsWith('web/vendor/') && !f.endsWith('LICENSE')).sort());
  for (const x of book) assert.equal(createHash('sha256').update(readFileSync(at(x['tệp']))).digest('hex'), x.sha256, `${x['tệp']} khác với bản dựng từ ${x['gói']}`);
});

test('quy trình trên GitHub: mã ngoài ghim đúng bản, quyền ghi chỉ có ở bước đăng, và bước đó không chạy lệnh nào', () => {
  const flows = files('.github/workflows'), jobs = f => text(f).split(/^jobs:\n/m)[1].split(/^(?= {2}\w+:)/m);
  assert.ok(flows.length >= 2);
  for (const f of flows) {
    const doc = text(f);
    assert.match(doc, /^permissions: \{ contents: read \}$/m, `${f}: mặc định chỉ được đọc`);
    assert.doesNotMatch(doc, /pull_request_target|workflow_run|secrets\.|\$\{\{[^}]*(?:head_ref|\.title|\.body|\.message)/, `${f}: người ngoài mở PR là chen được lệnh vào`);
    for (const [, u] of doc.matchAll(/\buses: (.+)/g)) assert.match(u, /^(?:\.\/\.github\/workflows\/\w+\.yml|actions\/[\w-]+@[0-9a-f]{40} # v\d+)$/, `${f}: tên bản có thể bị trỏ sang mã khác, mã băm thì không`);
    for (const [cmd] of doc.matchAll(/\b(?:npm (?:ci|i|install)|pip install)\b.*/g)) assert.match(cmd, /^npm ci --ignore-scripts$|^pip install -r tools\/requirements\.txt$|^pip install(?: [\w-]+==[\d.]+)+$/, f);
    for (const job of jobs(f).filter(j => /: write\b/.test(j))) { assert.doesNotMatch(job, /\brun:/); assert.deepEqual([...job.matchAll(/uses: (.+?)@/g)].map(m => m[1]), ['actions/deploy-pages']); }
  }
  for (const [, spec] of text('tools/requirements.txt').matchAll(/^(\w[^\\]*)/gm)) assert.match(spec, /^[\w-]+==[\d.]+ $/); // và gói nào cũng kèm mã băm, nên pip tự từ chối tệp lạ
  assert.equal((text('tools/requirements.txt').match(/^\w/gm)).length, (text('tools/requirements.txt').match(/^\w.*\\\n +--hash=sha256:/gm)).length);
});

test('số hiệu cách ghi tệp nến ở trang và ở công cụ dựng kho là một', () => {
  const at = (f, re) => text(f).match(re)?.[1] ?? assert.fail(f);
  assert.equal(at('web/js/core/catalog.js', /const FORMAT = (\d+);/), at('tools/build.py', /^FORMAT = (\d+) /m));
});

test('bảng dữ liệu và dung lượng tải trong README khớp với kho nến', () => {
  const man = JSON.parse(text('web/data/manifest.json')), { assets } = man, all = Object.values(assets), readme = text('README.md'), order = Object.keys(all[0].tf);
  const count = list => list.reduce((s, m) => s + m.count, 0) / 1e6, size = list => list.flatMap(m => m.blocks).reduce((s, b) => s + b.bytes, 0) / 1e6;
  const cells = readme.split('\n').filter(l => /^\| [A-Z0-9]+ \|/.test(l)).map(l => l.split('|').map(s => s.trim())), source = a => cells.find(c => c[1] === a)?.[3] ?? `Binance ${a}/USDT`;
  const rows = Object.entries(assets).map(([a, { tf }]) => {
    const t = new Date(tf['1m'].start).toISOString();
    return `| ${a} | ${t.slice(8, 10)}/${t.slice(5, 7)}/${t.slice(0, 4)} ${t.slice(11, 16)} | ${source(a)} | ${vi(count(Object.values(tf)), 2)} triệu | ${vi(size(Object.values(tf)), 1)} MB |`;
  });
  says(readme, rows.join('\n'));
  const every = all.flatMap(v => Object.values(v.tf)), from = tf => vi(Object.keys(assets).reduce((s, a) => s + new Store('https://x.test/', man, a).left(order.slice(order.indexOf(tf))), 0) / 1e6, 1);
  says(readme, `| **Cả ${all.length}** | | | **${vi(count(every), 2)} triệu** | **${vi(size(every), 0)} MB** |`);
  says(readme, `tìm trên cả ${all.length} đồng từ khung 1 giờ cần ${from('1h')} MB, từ 15 phút ${from('15m')} MB, từ 5 phút ${from('5m')} MB, cả 15 khung ${from('1m')} MB`);
  const bits = 8 * size(every) / count(every), max = MOC['kho nến']['trần dung lượng (bit mỗi nến)'];
  assert.ok(bits <= max, `kho tốn ${vi(bits, 2)} bit mỗi nến, trần là ${vi(max, 2)}`);
});

test('README nói đúng những con số đã đo', () => {
  const { 'số ảnh': n, 'tìm lại đúng ở hạng 1': first, 'đọc đúng từ 95% số nến': good } = MOC['đọc ảnh'], readme = text('README.md');
  says(readme, `${first}/${n} ảnh tìm lại đúng đoạn gốc ở hạng 1`); says(readme, `${good}/${n} ảnh có ít nhất 95% số nến được đọc đúng`);
  const [measured] = text('web/index.html').match(/Thử ở [\d.]+ thời điểm[^.]*số lần/) ?? assert.fail('trang phải nói rõ đã đo khả năng dự báo');
  says(readme, measured);
});

test('lệnh và đường dẫn trong tài liệu đều có thật', () => {
  const { scripts } = JSON.parse(text('package.json')), missing = [];
  for (const f of DOCS) {
    const doc = text(f), code = doc.match(/```[^]*?```|`[^`\n]+`/g)?.join('\n') ?? ''; // lệnh nằm trong dấu mã; chữ "npm" giữa câu văn không phải lệnh
    for (const [, name] of code.matchAll(/\bnpm (?:run )?(\w+)/g)) if (!['i', 'ci', 'install', ...Object.keys(scripts)].includes(name)) missing.push(`${f}: npm ${name}`);
    for (const [p] of doc.matchAll(/(?<![\w./-])(?:web|tools|tests|docs|\.github|\.claude)\/[\w./-]*[\w/]/g)) if (!existsSync(at(p))) missing.push(`${f}: ${p}`);
  }
  assert.deepEqual(missing, []);
});

const TESTS = () => [...files('tests', 'fixtures').filter(f => /\.(js|cjs|py)$/.test(f) && !f.endsWith('rules.test.js')).map(text), text('tests/rules.test.js').match(/^test\('.*'/gm).join('\n'), ...files('tests/fixtures').map(f => `ảnh ${path.parse(f).name}`)].join('\n');

test('mô hình đe doạ: chỗ chặn nào cũng có bài kiểm canh, và bài đó còn sống', () => {
  const rows = text('docs/bao-mat.md').split('\n').filter(l => /^\| .* \| [GSCLNV](?:, [GSCLNV])* \| /.test(l)), tests = TESTS();
  assert.ok(rows.length >= 18); assert.deepEqual([...new Set(rows.flatMap(l => l.split(' | ')[1].split(', ')))].sort().join(''), 'CGLNSV'); // đủ sáu loại của STRIDE
  for (const l of rows) { const names = [...l.split(' | ')[3].matchAll(/`([^`]+)`/g)].map(m => m[1]); assert.ok(names.length, l); for (const n of names) assert.ok(tests.includes(n), `không còn bài "${n}"`); }
});

test('sổ bài học: bài kiểm được nhắc tên vẫn còn đó, hướng đã thử phải kèm số đo', () => {
  const items = part => text('docs/bai-hoc.md').split(/^## /m).find(s => s.startsWith(part))?.split('\n').filter(l => l.startsWith('- ')) ?? [], tests = TESTS();
  const guarded = items('Đã sai'), tried = items('Đã thử');
  assert.ok(guarded.length && tried.length);
  for (const l of guarded) { const names = [...(l.split('Canh:')[1] ?? '').matchAll(/`([^`]+)`/g)].map(m => m[1]); assert.ok(names.length, `thiếu "Canh: \`tên bài kiểm\`": ${l}`); for (const n of names) assert.ok(tests.includes(n), `không còn bài kiểm "${n}" mà sổ nói đang canh: ${l}`); }
  for (const l of tried) assert.match(l, /\d/, `chưa có số đo thì chưa phải là đã thử: ${l}`);
});

test('hướng dẫn cho AI ngắn gọn (CLAUDE.md nạp vào mọi phiên) và công thức nào cũng nạp được', () => {
  assert.ok(text('CLAUDE.md').length <= 6000, `CLAUDE.md dài ${text('CLAUDE.md').length} ký tự, trần là 6000: bớt điều mã đã tự nói ra`);
  const skills = files('.claude/skills').filter(f => f.endsWith('/SKILL.md'));
  assert.ok(skills.length);
  for (const f of skills) { const [, name, about] = text(f).match(/^---\nname: ([a-z0-9-]+)\ndescription: (.+)\n---\n/) ?? assert.fail(`${f}: thiếu name hoặc description`); assert.equal(name, f.split('/').at(-2)); assert.ok(about.length <= 1024); }
});

function says(doc, line) { assert.ok(doc.includes(line), `tài liệu phải có đúng câu này:\n${line}`); }
