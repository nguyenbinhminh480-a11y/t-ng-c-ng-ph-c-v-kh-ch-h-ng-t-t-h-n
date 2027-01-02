// Đo bộ 100 bài kiểm định 0/1 trên nến thật 5 và 15 phút của năm đồng. Cần khối lượng mà kho của trang không giữ, nên tải từ Binance rồi đệm ngoài kho mã.
//     node tests/bench/bits.mjs muc [số chuỗi, mặc định 40000]       sinh lại web/js/core/bits/levels.js: mức mà đồng xu công bằng rớt 5%
//     node tests/bench/bits.mjs nham [số chuỗi mỗi dãy, 2000]         bảng mức đang dùng báo nhầm bao nhiêu phần trăm ở từng đồng, từng khung
//     node tests/bench/bits.mjs lech [số chuỗi mỗi kiểu, 400]         từng kiểu lệch gieo sẵn: bài mới và bài giỏi nhất trong 72 bài cũ bắt được bao nhiêu
//     node tests/bench/bits.mjs trung [số lần chọn mỗi dãy, 5000]     chọn 0/1 trên nến thật 2025–2026 đúng bao nhiêu phần trăm, ghi vào web/js/core/bits/record.js
// Đồng xu công bằng ở đây là nến thật 2021–2024 giữ nguyên giờ, thân, râu, khối lượng, chỉ tung lại chiều; quãng chấm 2025–2026 không dùng để chỉnh gì.
import { Worker, isMainThread, parentPort } from 'node:worker_threads';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { dice } from './kho.mjs';
import { BIASES, chain } from '../helpers/bit-chains.js';
import { stamps } from '../helpers/bits-golden.js';
import { BIT_GROUPS, BIT_SPAN, bitSeries, choose, gradeBits, measureBits, withNext } from '../../web/js/core/bits.js';

const STEP = 3e5, PAGE = 1000, CACHE = path.join(os.homedir(), '.cache', 'minhno1-bench'), ASSETS = { BTC: 2, ETH: 2, BNB: 4, SOL: 4, LINK: 4 }, FRAMES = [5, 15];
const LINES = Object.keys(ASSETS).flatMap(asset => FRAMES.map(tf => ({ asset, tf })));
const fileOf = what => new URL(`../../web/js/core/bits/${what}.js`, import.meta.url);
const name = id => BIT_GROUPS.flatMap(g => g.tests).find(t => t.id === id).name, percent = v => (100 * v).toFixed(1).replace('.', ',');

/** Nến 5 phút của một đồng trong một năm: mỗi nến sáu số t, mở, cao, thấp, đóng, khối lượng. */
async function year(asset, y) {
  const file = path.join(CACHE, `${asset}-5m-${y}.f64`);
  if (!existsSync(file)) {
    const from = Date.UTC(y, 0, 1), to = Date.UTC(y + 1, 0, 1), starts = Array.from({ length: Math.ceil((to - from) / STEP / PAGE) }, (_, k) => from + k * PAGE * STEP), pages = [];
    if (to > Date.now()) throw new Error(`Năm ${y} chưa hết, chưa đo được`);
    await Promise.all(Array.from({ length: 6 }, async () => {
      for (let start = starts.shift(); start !== undefined; start = starts.shift()) {
        const res = await fetch(`https://data-api.binance.vision/api/v3/klines?symbol=${asset}USDT&interval=5m&startTime=${start}&endTime=${to - 1}&limit=${PAGE}`);
        if (!res.ok) throw new Error(`Binance trả ${res.status}`);
        pages.push(...await res.json());
      }
    }));
    const rows = [...new Map(pages.map(r => [r[0], r])).values()].sort((a, b) => a[0] - b[0]);
    mkdirSync(CACHE, { recursive: true });
    writeFileSync(file, Buffer.from(Float64Array.from(rows.flatMap(r => r.slice(0, 6).map(Number))).buffer));
  }
  const raw = readFileSync(file);
  return new Float64Array(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength));
}
/** Dãy nến của một đồng ở khung 5 hoặc 15 phút, giá là số nguyên như trong trang. */
async function candles({ asset, tf }, years) {
  const rows = [], scale = 10 ** ASSETS[asset], step = tf * 6e4;
  for (const y of years) {
    const raw = await year(asset, y);
    for (let i = 0; i < raw.length; i += 6) {
      const [t, o, h, l, c, v] = raw.subarray(i, i + 6), at = t - t % step, px = [o, h, l, c].map(p => Math.round(p * scale)), last = rows.at(-1);
      if (last?.t !== at) { rows.push({ t: at, closed: true, px, vol: v }); continue; }
      last.px = [last.px[0], Math.max(last.px[1], px[1]), Math.min(last.px[2], px[2]), px[3]]; last.vol += v;
    }
  }
  return rows;
}
const coloured = rows => rows.filter(r => r.px[0] !== r.px[3]);
/** Giữ giờ, thân, râu, khối lượng của nến thật, chỉ tung lại chiều từng nến rồi nối thành một đường giá mới. */
function toss(rows, roll) {
  let price = rows[0].px[0];
  return bitSeries(rows.map(r => {
    const [o, h, l, c] = r.px, next = price + (roll() < 0.5 ? 1 : -1) * Math.abs(c - o), px = [price, Math.max(price, next) + h - Math.max(o, c), Math.min(price, next) - Math.min(o, c) + l, next];
    price = next;
    return { ...r, px };
  }));
}
const some = (rows, roll) => { const end = BIT_SPAN + Math.floor(roll() * (rows.length - BIT_SPAN)); return rows.slice(end - BIT_SPAN, end); };

const JOBS = {
  /** Số đo của chuỗi công bằng. */
  async fair({ line, count, seed }) {
    const rows = coloured(await candles(line, [2021, 2022, 2023, 2024])), roll = dice(seed), out = new Float64Array(100 * count);
    for (let k = 0; k < count; k++) out.set(measureBits(toss(some(rows, roll), roll)), 100 * k);
    return out;
  },
  /** Số lần từng bài bắt được một kiểu lệch gieo sẵn. */
  bias({ id, count }) {
    const hits = new Float64Array(100);
    for (let k = 0; k < count; k++) for (const f of gradeBits(measureBits(chain(1e6 + 1e4 * id + k, { rule: BIASES[id], tf: k % 2 ? 5 : 15 }))).fails) hits[f - 1]++;
    return hits;
  },
  /** Chọn 0/1 cho nến có màu kế tiếp: [chọn đúng, chọn nhờ điểm, nến tăng, số bài đạt] của từng lần. */
  async picks({ line, count, seed }) {
    const rows = coloured(await candles(line, [2025, 2026])), roll = dice(seed), out = [];
    for (let k = 0; k < count; k++) {
      const end = BIT_SPAN + Math.floor(roll() * (rows.length - BIT_SPAN)), series = bitSeries(rows.slice(end - BIT_SPAN, end)), { t, px } = rows[end], up = px[3] > px[0] ? 1 : 0;
      const pick = choose(measureBits(withNext(series, t, 1)), measureBits(withNext(series, t, 0)));
      out.push([pick ? Number(pick.bit === up) : -1, Number(pick?.by === 'score'), up, gradeBits(measureBits(series)).pass]);
    }
    return out;
  },
};

/** Chia việc cho mọi lõi, trả kết quả đúng thứ tự đã giao. */
async function share(job, list) {
  const todo = [...list.entries()], out = [];
  await Promise.all(Array.from({ length: Math.min(list.length, os.availableParallelism()) }, () => new Promise((ok, no) => {
    const w = new Worker(new URL(import.meta.url)), next = () => { const task = todo.shift(); if (task) w.postMessage({ job, k: task[0], args: task[1] }); else w.terminate().then(ok, no); };
    w.on('message', ({ k, got }) => { out[k] = got; next(); }); w.on('error', no); next();
  })));
  return out;
}
/** Khoảng tin cậy 95% theo Wilson. */
function wilson(hits, n) {
  const p = hits / n, z = 1.96, d = 1 + z * z / n, mid = (p + z * z / (2 * n)) / d, half = z * Math.sqrt(p * (1 - p) / n + z * z / (4 * n * n)) / d;
  return `${percent(p)}% [${percent(mid - half)}–${percent(mid + half)}] (${hits}/${n})`;
}
/** Mức giữa hai giá trị kề nhau mà tỉ lệ nằm dưới gần 5% nhất: bài đếm số nguyên không đạt đúng 5% được. */
function levelOf(sorted) {
  const n = sorted.length, mid = sorted[Math.floor(n / 20)], same = Math.max(1e-9, Math.abs(mid) * 1e-9), first = sorted.findIndex(v => v >= mid - same), after = sorted.findLastIndex(v => v <= mid + same) + 1;
  const [a, b] = Math.abs(first / n - 0.05) < Math.abs(after / n - 0.05) ? [sorted[first - 1], sorted[first]] : [sorted[after - 1], sorted[after]];
  for (let d = 4; d < 17; d++) { const v = Number(((a + b) / 2).toPrecision(d)); if (v > a && v < b) return v; } // viết ngắn nhất mà vẫn nằm giữa
  return (a + b) / 2;
}

const MODES = {
  async muc(total = 40000) {
    const PARTS = 2, count = Math.ceil(total / LINES.length / PARTS), lots = await share('fair', LINES.flatMap((line, i) => Array.from({ length: PARTS }, (_, p) => ({ line, count, seed: 7919 * i + 104729 * p + 1 }))));
    const levels = Array.from({ length: 100 }, (_, i) => levelOf(Float64Array.from(lots.flatMap(a => Array.from({ length: count }, (__, k) => a[100 * k + i]))).sort()));
    const lines = Array.from({ length: 10 }, (_, r) => `  ${levels.slice(10 * r, 10 * r + 10).join(', ')},`).join('\n');
    writeFileSync(fileOf('levels'), `// Sinh bằng \`node tests/bench/bits.mjs muc ${total}\`: mức đạt của bài số 1 tới 100, đo trên nến thật 2021–2024 của năm đồng ở khung 5 và 15 phút\n// với chiều từng nến tung lại bằng đồng xu. Đồng xu công bằng rớt mỗi bài khoảng 5%. Đổi công thức bài nào thì phải sinh lại. Dấu: ${stamps().formulas}\n/** @type {readonly number[]} */\nexport const LEVELS = [\n${lines}\n];\n`);
    console.log(`Đã ghi 100 mức từ ${LINES.length * PARTS * count} chuỗi.`);
  },
  async nham(count = 2000) {
    const lots = await share('fair', LINES.map((line, i) => ({ line, count, seed: 15485863 + 7919 * i }))), bad = LINES.map(() => new Float64Array(100));
    let passed = 0;
    lots.forEach((a, l) => { for (let k = 0; k < count; k++) { const { pass, fails } = gradeBits(a.subarray(100 * k, 100 * k + 100)); passed += pass; for (const id of fails) bad[l][id - 1]++; } });
    console.log(`Chuỗi công bằng đạt trung bình ${(passed / count / LINES.length).toFixed(2)} bài. Báo nhầm (%) của từng bài: chung, rồi ${LINES.map(l => `${l.asset} ${l.tf}`).join(', ')}`);
    for (let i = 0; i < 100; i++) { const each = bad.map(b => b[i] / count); console.log(String(i + 1).padStart(3), percent(each.reduce((a, b) => a + b) / each.length).padStart(5), ' ', each.map(v => percent(v).padStart(5)).join(' '), Math.max(...each) > 0.08 || Math.min(...each) < 0.03 ? ` <- ${name(i + 1)}` : ''); }
  },
  async lech(count = 400) {
    const ids = Object.keys(BIASES).map(Number), lots = await share('bias', ids.map(id => ({ id, count })));
    console.log(`Kiểu lệch gieo sẵn, ${count} chuỗi mỗi kiểu. Cột: bài mới bắt (%), rồi ba bài giỏi nhất trong 72 bài cũ, rồi ba bài mới khác bắt nhiều nhất`);
    ids.forEach((id, k) => {
      const top = (from, to) => Array.from(lots[k]).map((h, i) => [i + 1, h / count]).slice(from, to).filter(([i]) => i !== id).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([i, v]) => `#${i} ${percent(v)}`).join('  ');
      console.log(String(id).padStart(3), percent(lots[k][id - 1] / count).padStart(5), ' | cũ:', top(0, 72), ' | mới:', top(72, 100), ` | ${name(id)}`);
    });
  },
  async trung(count = 5000) {
    const PARTS = 4, lots = await share('picks', LINES.flatMap((line, i) => Array.from({ length: PARTS }, (_, p) => ({ line, count: Math.ceil(count / PARTS), seed: 32452843 + 7919 * i + 104729 * p }))));
    const of = l => lots.slice(PARTS * l, PARTS * l + PARTS).flat();
    const say = (what, list) => {
      const own = list.filter(p => p[0] >= 0), by = own.filter(p => p[1]), rest = own.filter(p => !p[1]), right = some => wilson(some.filter(p => p[0]).length, some.length), passes = list.map(p => p[3]).sort((a, b) => a - b);
      console.log(what.padEnd(9), right(own), ` hơn điểm ${right(by)}  bằng điểm ${right(rest)}  nến tăng ${percent(list.filter(p => p[2]).length / list.length)}%  đạt giữa ${passes[passes.length >> 1]}/100`);
    };
    LINES.forEach((l, i) => say(`${l.asset} ${l.tf}`, of(i)));
    for (const tf of FRAMES) say(`khung ${tf}`, LINES.flatMap((l, i) => (l.tf === tf ? of(i) : [])));
    say('tất cả', lots.flat());
    const record = LINES.map((l, i) => { const own = of(i).filter(p => p[0] >= 0); return `  '${l.asset}/${l.tf}m': { right: ${own.filter(p => p[0]).length}, total: ${own.length} },`; }).join('\n');
    writeFileSync(fileOf('record'), `// Sinh bằng \`node tests/bench/bits.mjs trung ${count}\`: trên nến thật 2025–2026, quãng không dùng để chỉnh gì, chọn 0/1 cho nến có màu kế tiếp đúng bao nhiêu lần.\n// Đổi công thức, mức đạt hay cách chọn thì phải đo lại. Dấu: ${stamps().picks}\n/** @type {Readonly<Record<string, BitTally>>} */\nexport const BIT_RECORD = {\n${record}\n};\n`);
  },
};

if (isMainThread) {
  const [mode, count] = process.argv.slice(2);
  if (!Object.hasOwn(MODES, mode ?? '')) { console.error('Chọn một việc: muc, nham, lech, trung'); process.exit(2); }
  if (mode !== 'lech') for (const asset of Object.keys(ASSETS)) for (const y of mode === 'trung' ? [2025, 2026] : [2021, 2022, 2023, 2024]) await year(asset, y); // tải một lần ở luồng chính
  await MODES[mode](count ? Number(count) : undefined);
} else parentPort.on('message', async ({ job, k, args }) => { parentPort.postMessage({ k, got: await JOBS[job](args) }); });
