// Dùng chung cho các phép đo trên nến thật: cả kho nằm sẵn trong bộ nhớ mà luồng nào cũng đọc được, mỗi đồng mỗi khung một dãy liền.
import { readFile } from 'node:fs/promises';
import { decode } from '../../web/js/core/codec.js';
import { place } from '../../web/js/core/context.js';
import { fold, slot, timeOf, weave } from '../../web/js/core/frame.js';

const DATA = new URL('../../web/data/', import.meta.url);

/** Đọc một khối logic (kể cả khung dẫn xuất) của kho thật theo tên khối dạng `1h-00`, `4h-00`, `15m-01`, `1mo-00`. */
export async function readBlock(blockName, asset = 'BTC') {
  const man = JSON.parse(await readFile(new URL('manifest.json', DATA), 'utf8'));
  const [rawTf, rawIdx] = blockName.split('-');
  const tf = rawTf === '1mo' ? '1M' : rawTf;
  const idx = Number.parseInt(rawIdx, 10);
  const a = man.assets[asset];
  const m = a.tf[tf];
  if (m.blocks.length > 0) {
    const b = m.blocks[idx];
    return decode(await readFile(new URL(b.file, DATA)), b.hash);
  }
  const base = a.tf[m.derivedFrom];
  const from = idx * man.block;
  const n = Math.min(man.block + man.overlap, m.count - from);
  const startFine = Math.max(0, slot(base, timeOf(m, from)));
  const endFine = Math.min(base.count, slot(base, timeOf(m, from + n) - 1) + 1);
  const b0 = Math.floor(startFine / man.block);
  const b1 = Math.floor((endFine - 1) / man.block);
  const parts = [];
  for (let b = b0; b <= b1; b++) {
    const blk = base.blocks[b];
    const dec = decode(await readFile(new URL(blk.file, DATA)), blk.hash);
    const baseFirst = b * man.block;
    const take = Math.min(dec.n, Math.max(0, endFine - baseFirst));
    const aOff = Math.max(0, startFine - baseFirst);
    parts.push(fold(
      { first: baseFirst + aOff, px: dec.px.subarray(4 * aOff, 4 * take), idle: dec.idle.subarray(aOff, take) },
      base,
      m,
    ));
  }
  const seam = m.seam ? { at: m.binanceFrom - 1, px: m.seam } : null;
  return weave(parts, from, n, seam);
}

// skip: những khung không cần. -> [{ asset, tf, start, step, n, px, idle }], dãy ngắn trước để sớm có ngưỡng điểm
export async function load(skip = []) {
  const { assets, block } = JSON.parse(await readFile(new URL('manifest.json', DATA), 'utf8')), all = [];
  for (const [asset, { tf: list }] of Object.entries(assets)) {
    const neededBases = new Set(
      Object.entries(list)
        .filter(([tf]) => !skip.includes(tf))
        .map(([tf, meta]) => meta.derivedFrom ?? tf),
    );
    const baseLoaded = new Map();
    for (const baseTf of neededBases) {
      const { start, step, count: n, blocks } = list[baseTf];
      const px = new Int32Array(new SharedArrayBuffer(16 * n)), idle = new Uint8Array(new SharedArrayBuffer(n));
      await Promise.all(blocks.map(async (b, k) => {
        const part = decode(await readFile(new URL(b.file, DATA)), b.hash), m = Math.min(part.n, block);
        px.set(part.px.subarray(0, 4 * m), 4 * k * block);
        idle.set(part.idle.subarray(0, m), k * block);
      }));
      baseLoaded.set(baseTf, { asset, tf: baseTf, start, step, n, px, idle });
    }
    for (const [tf, meta] of Object.entries(list)) if (!skip.includes(tf)) {
      if (!meta.derivedFrom) {
        all.push(baseLoaded.get(tf));
        continue;
      }
      const src = baseLoaded.get(meta.derivedFrom);
      const folded = fold({ first: 0, px: src.px, idle: src.idle }, list[meta.derivedFrom], meta);
      const seam = meta.seam ? { at: meta.binanceFrom - 1, px: meta.seam } : null;
      const done = weave([folded], 0, meta.count, seam);
      const px = new Int32Array(new SharedArrayBuffer(16 * meta.count)), idle = new Uint8Array(new SharedArrayBuffer(meta.count));
      px.set(done.px);
      idle.set(done.idle);
      all.push({ asset, tf, start: meta.start, step: meta.step, n: meta.count, px, idle });
    }
  }
  return all.sort((a, b) => a.n - b.n);
}
// Chỗ đứng của từng dãy, để đọc tín hiệu bối cảnh của mọi đoạn trong đó.
export const stands = all => new Map(all.map(s => { const { start, px } = all.find(x => x.asset === s.asset && x.tf === '8h'); return [s, place({ ...s, eight: { start, px } })]; }));
export const cut = ({ px }, from, to) => Array.from(px.subarray(4 * Math.max(0, from), 4 * to));
// Mỗi lượt một hạt giống riêng, nên đổi số luồng vẫn ra cùng kết quả.
export const dice = seed => () => { seed |= 0; seed = seed + 0x6D2B79F5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
export const pick = (r, a) => a[Math.floor(r() * a.length)];
