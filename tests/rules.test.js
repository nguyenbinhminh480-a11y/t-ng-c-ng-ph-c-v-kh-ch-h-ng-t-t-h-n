// Những luật của dự án do máy canh: cách ghép mã, lời hứa với người dùng, và các con số, lệnh, đường dẫn viết trong tài liệu.
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..'), at = f => path.join(ROOT, f), text = f => readFileSync(at(f), 'utf8');
const files = (dir, skip) => readdirSync(at(dir), { withFileTypes: true }).flatMap(e => e.name === skip ? [] : e.isDirectory() ? files(`${dir}/${e.name}`, skip) : [`${dir}/${e.name}`]);
const WEB = files('web', 'data'), CODE = WEB.filter(f => /\.(html|css|js)$/.test(f)), MOC = JSON.parse(text('tests/moc.json'));
const DOCS = ['README.md', 'CLAUDE.md', 'docs', '.claude'].filter(f => existsSync(at(f))).flatMap(f => statSync(at(f)).isDirectory() ? files(f, 'superpowers') : [f]).filter(f => f.endsWith('.md'));
const vi = (x, digits) => x.toLocaleString('vi-VN', { minimumFractionDigits: digits, maximumFractionDigits: digits });

const needs = f => [...text(f).matchAll(/^import[^'"]*['"](\.[^'"]+)['"]/gm)].map(m => path.posix.join(path.posix.dirname(f), m[1]));
test('mã không nạp vòng tròn, và phần chạy trong worker không đụng tới trang', () => {
  const visit = (f, trail) => {
    assert.ok(!trail.includes(f), `nạp vòng tròn: ${[...trail, f].join(' -> ')}`);
    return f.includes('/vendor/') ? [] : [f, ...needs(f).flatMap(g => visit(g, [...trail, f]))];
  };
  for (const f of WEB.filter(f => f.startsWith('web/js/'))) visit(f, []);
  const inWorker = new Set(visit('web/js/worker.js', []));
  assert.ok(inWorker.size > 4);
  for (const f of inWorker) assert.doesNotMatch(text(f), /\b(document|window|localStorage)\b/, `${f} chạy trong worker, ở đó không có trang`);
});

test('trang chỉ biết một địa chỉ bên ngoài: Binance', () => {
  const hosts = new Set(CODE.flatMap(f => [...text(f).matchAll(/https?:\/\/([\w.-]+)/g)].map(m => m[1])));
  assert.deepEqual([...hosts].sort(), ['data-api.binance.vision', 'www.w3.org']); // w3.org là tên không gian của SVG, không phải lời gọi
});

test('không tệp nào của trang bị bỏ quên, tổng dung lượng dưới trần', () => {
  for (const f of WEB.filter(f => !/LICENSE$|index\.html$/.test(f))) assert.ok(CODE.some(g => g !== f && text(g).includes(path.basename(f))), `${f} không được dùng ở đâu`);
  const kb = WEB.reduce((s, f) => s + statSync(at(f)).size, 0) / 1000, max = MOC['trang']['trần dung lượng, không kể kho nến (KB)'];
  assert.ok(kb <= max, `trang nặng ${kb.toFixed(0)} KB, trần là ${max} KB`);
});

test('bảng dữ liệu và dung lượng tải trong README khớp với kho nến', () => {
  const { assets } = JSON.parse(text('web/data/manifest.json')), all = Object.values(assets), readme = text('README.md'), order = Object.keys(all[0].tf);
  const count = list => list.reduce((s, m) => s + m.count, 0) / 1e6, size = list => list.flatMap(m => m.blocks).reduce((s, b) => s + b.bytes, 0) / 1e6;
  for (const [a, { tf }] of Object.entries(assets)) {
    const t = new Date(tf['1m'].start).toISOString(), row = readme.split('\n').find(l => l.startsWith(`| ${a} |`))?.split('|').map(s => s.trim());
    assert.deepEqual([row?.[2], row?.[4], row?.[5]], [`${t.slice(8, 10)}/${t.slice(5, 7)}/${t.slice(0, 4)} ${t.slice(11, 16)}`, `${vi(count(Object.values(tf)), 2)} triệu`, `${vi(size(Object.values(tf)), 1)} MB`], `dòng ${a}`);
  }
  const every = all.flatMap(v => Object.values(v.tf)), from = tf => vi(size(all.flatMap(v => order.slice(order.indexOf(tf)).map(k => v.tf[k]))), 1);
  says(readme, `| **Cả ${all.length}** | | | **${vi(count(every), 2)} triệu** | **${vi(size(every), 0)} MB** |`);
  says(readme, `tìm trên cả ${all.length} đồng từ khung 1 giờ cần ${from('1h')} MB, từ 15 phút ${from('15m')} MB, từ 5 phút ${from('5m')} MB`);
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
    const doc = text(f);
    for (const [, name] of doc.matchAll(/\bnpm (?:run )?(\w+)/g)) if (!['i', 'ci', 'install', ...Object.keys(scripts)].includes(name)) missing.push(`${f}: npm ${name}`);
    for (const [p] of doc.matchAll(/(?<![\w./-])(?:web|tools|tests|docs|\.github|\.claude)\/[\w./-]*[\w/]/g)) if (!existsSync(at(p))) missing.push(`${f}: ${p}`);
  }
  assert.deepEqual(missing, []);
});

function says(doc, line) { assert.ok(doc.includes(line), `tài liệu phải có đúng câu này:\n${line}`); }
