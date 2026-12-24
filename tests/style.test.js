// Bảng giá trị chung của giao diện: phần còn lại của style.css chỉ được gọi tên, và mọi cặp màu trong bảng phải đủ tương phản ở cả nền sáng lẫn nền tối.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { MARKS } from '../web/js/ui/draw.js';

const file = f => readFileSync(new URL(`../web/${f}`, import.meta.url), 'utf8'), CSS = file('style.css').replace(/\/\*[^]*?\*\/|@font-face\{[^}]*\}/g, '');
const UI = readdirSync(new URL('../web/js/ui/', import.meta.url)).map(f => [f, file(`js/ui/${f}`).replace(/^\s*\/\/.*$/gm, '')]);
const rules = [...CSS.matchAll(/([^{}]*)\{([^{}]*)\}/g)].map(([, who, body]) => ({ who: who.trim(), all: body.split(/;(?![^(]*\))/).map(d => d.match(/^\s*([\w-]+)\s*:\s*([^]*?)\s*$/)).filter(Boolean).map(m => [m[1], m[2]]) }));
const table = who => Object.fromEntries(rules.find(r => r.who === who).all.filter(([k]) => k.startsWith('--')).map(([k, v]) => [k.slice(2), v])), BASE = table(':root'), EASY = { ...BASE, ...table(':root[data-easy]') };

// Tương phản theo WCAG 2.2, và khoảng cách hai màu trong OKLab (nhân 100) như người mù màu nhìn thấy, theo mô phỏng của Machado 2009.
const rgb = s => [1, 3, 5].map(i => parseInt(s.slice(i, i + 2), 16) / 255).map(v => v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4), dot = (a, b) => a.reduce((s, v, i) => s + v * b[i], 0);
const light = c => dot(rgb(c), [0.2126, 0.7152, 0.0722]), contrast = (a, b) => { const [x, y] = [light(a), light(b)]; return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
const EYES = { 'mắt thường': [[1, 0, 0], [0, 1, 0], [0, 0, 1]], 'mù đỏ': [[0.152286, 1.052583, -0.204868], [0.114503, 0.786281, 0.099216], [-0.003882, -0.048116, 1.051998]], 'mù lục': [[0.367322, 0.860646, -0.227968], [0.280085, 0.672501, 0.047413], [-0.01182, 0.04294, 0.968881]], 'mù lam': [[1.255528, -0.076749, -0.178779], [-0.078411, 0.930809, 0.147602], [0.004733, 0.691367, 0.3039]] };
const LMS = [[0.4122214708, 0.5363325363, 0.0514459929], [0.2119034982, 0.6806995451, 0.1073969566], [0.0883024619, 0.2817188376, 0.6299787005]], LAB = [[0.2104542553, 0.793617785, -0.0040720468], [1.9779984951, -2.428592205, 0.4505937099], [0.0259040371, 0.7827717662, -0.808675766]];
const lab = (c, eye) => { const seen = eye.map(r => Math.min(1, Math.max(0, dot(r, rgb(c))))), lms = LMS.map(r => Math.cbrt(dot(r, seen))); return LAB.map(r => dot(r, lms)); }, apart = (a, b, eye) => 100 * Math.hypot(...lab(a, eye).map((v, i) => v - lab(b, eye)[i]));
// Màu của một tên trong bảng, ở nền sáng (0) hay nền tối (1).
const look = (t, dark) => name => { const v = t[name], m = v.match(/^light-dark\((#\w{6}),(#\w{6})\)$/); return m ? m[1 + dark] : v; };
const both = f => { for (const [mode, t] of [['kiểu thường', BASE], ['nến dễ phân biệt', EASY]]) for (const dark of [0, 1]) f(look(t, dark), `${mode}, nền ${dark ? 'tối' : 'sáng'}`, dark); };

test('màu, cỡ chữ, góc bo chỉ khai trong bảng giá trị chung, khoảng cách theo một thang', () => {
  const GAPS = [0, 2, 4, 8, 12, 16, 24, 32, 48];
  for (const { who, all } of rules) for (const [k, v] of all) {
    const at = `${who} { ${k}: ${v} }`;
    if (!who.startsWith(':root')) assert.doesNotMatch(v, /#[\da-f]{3,8}\b|\b(?:rgb|hsl|oklch|light-dark)a?\(/i, `${at}: màu phải gọi tên trong bảng`);
    if (k === 'font-size') assert.match(v, /^var\(--t[1-5]\)$/, at);
    if (k === 'font') assert.match(v, /^inherit$|^var\(--t2\)\//, at);
    if (k === 'border-radius') assert.match(v, /^(?:(?:0|50%|var\(--r[123]\))(?: |$))+$/, at);
    if (/^(?:(?:row-|column-)?gap|(?:padding|margin)(?:-\w+)*)$/.test(k)) for (const [n] of v.matchAll(/[\d.]+(?=px)/g)) assert.ok(GAPS.includes(+n), at);
  }
  for (const [f, code] of UI) if (f !== 'draw.js') assert.doesNotMatch(code, /'#[\da-f]{3,8}'|rgba?\(\d|\d+px Inter/, `${f}: màu và phông chữ của hình vẽ khai trong draw.js`);
});

test('bảng giá trị chung không thiếu tên nào, cũng không tên nào bị bỏ không', () => {
  const used = new Set([...CSS.matchAll(/var\(--([\w-]+)/g), ...UI.flatMap(([, code]) => [...code.matchAll(/'--([\w-]+)'/g)])].map(m => m[1])), own = new Set(rules.flatMap(r => r.all.map(([k]) => k).filter(k => k.startsWith('--')).map(k => k.slice(2))));
  assert.deepEqual([...used].filter(k => !own.has(k)), ['act'], 'act do match-screen.js đo'); assert.deepEqual([...own].filter(k => !used.has(k)), []);
});

test('mọi cặp màu trong bảng đủ tương phản, ở nền sáng, nền tối và cả hai kiểu vẽ nến', () => {
  both((c, where, dark) => {
    const need = (least, a, b) => { const r = contrast(c(a), c(b)); assert.ok(r >= least, `${where}: ${a} trên ${b} mới được ${r.toFixed(2)}, cần ${least}`); };
    for (const b of ['bg', 'panel', 'veil']) { need(4.5, 'ink', b); need(4.5, 'soft', b); need(3, 'ring', b); }
    need(4.5, 'on-main', 'main'); need(4.5, 'ink', 'line'); if (dark) { need(4.5, 'ink', 'bar'); need(4.5, 'soft', 'bar'); need(3, 'ring', 'bar'); }
    for (const a of ['up', 'down', 'good', 'bad']) { need(4.5, 'on-tone', a); need(3, a, 'panel'); need(3, a, 'veil'); }
  });
  for (const back of [MARKS.read, MARKS.chosen]) assert.ok(contrast(MARKS.text, back) >= 4.5, `chữ trên nhãn ${back}`);
});

test('nến tăng và nến giảm phân biệt được với người mù màu; ở kiểu dễ phân biệt thì chỉ nhìn sáng tối cũng ra', () => {
  assert.ok(Math.abs(contrast('#ffffff', '#000000') - 21) < 1e-9 && Math.abs(contrast('#777777', '#ffffff') - 4.478) < 0.001); // hai số mẫu của WCAG
  both((c, where) => { for (const [who, eye] of Object.entries(EYES)) { const d = apart(c('up'), c('down'), eye); assert.ok(d >= 8, `${where}, ${who}: hai màu chỉ cách nhau ${d.toFixed(1)}`); } });
  for (const dark of [0, 1]) { const c = look(EASY, dark), r = contrast(c('up'), c('down')); assert.ok(r >= 3, `sáng tối chỉ chênh ${r.toFixed(2)}`); }
  assert.equal(BASE.hollow, '0'); assert.equal(EASY.hollow, '1');
});
