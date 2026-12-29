// Lõi suy luận AI thuần hàm cho mục Scan: 100% tại máy (Luật 1), xác định, chỉ thống kê cấu trúc (Luật 4).
import { DEFAULT_ENGINE_ID, FEATURE_VECTOR_DIMS, MIN_LEN, extractFeatures } from './score.js';

export const SCAN_AI_DISCLAIMER = 'Thống kê tại máy · không tín hiệu mua/bán.';
const fr = Object.freeze;
/** @type {ScanEngineLike} */
const ENGINE = fr({ id: DEFAULT_ENGINE_ID, capabilities: fr({ featureDims: FEATURE_VECTOR_DIMS }), extractFeatures });
/** @typedef {'advice' | 'matches' | 'trust' | 'wick' | 'volatility' | 'trend' | 'method' | 'overview'} ScanIntent */
/** @type {readonly (readonly [ScanIntent, RegExp])[]} */
const RULES = [
  ['advice', /mua|ban|long|short|lenh|du doan|tin hieu/],
  ['matches', /20|lich su|giong|thong ke|doi chieu/],
  ['trust', /tin cay|nen cam|canh bao|sua/],
  ['wick', /rau|than|doji|tu choi/],
  ['volatility', /bien dong|bien do|nen chat|mo rong/],
  ['trend', /xu huong|chuoi|hieu suat|tang|giam/],
  ['method', /cach|huong dan|6d|suy luan/],
];
/** @param {number} v */
const f2 = v => (Number.isFinite(v) ? v.toFixed(2) : '0.00');
/** @param {number} v */
const pc = v => `${Math.round(v * 100)}%`;
/** @param {readonly number[]} list */
const med = list => {
  const s = [...list].sort((a, b) => a - b), m = s.length >> 1, hi = s[m] ?? 0;
  return s.length % 2 ? hi : ((s[m - 1] ?? hi) + hi) / 2;
};

/** @param {string} question @param {boolean} hasCandles @returns {ScanIntent} */
export function detectScanIntent(question, hasCandles) {
  const q = question.normalize('NFD').replaceAll(/[\u0300-\u036f]/g, '').replaceAll(/[đĐ]/g, 'd').toLowerCase().trim();
  if (!q) return 'overview';
  for (const [k, re] of RULES) if (re.test(q)) return k;
  return hasCandles ? 'overview' : 'method';
}

/** @param {{ hits: readonly { score: number, tf: string, store: { asset: string }, ahead: number, then: OutcomeSummary | null }[] } | null | undefined} found
 * @param {number} [totalScanned] @returns {ScanMatchSummary | null} */
export function summarizeFoundForScan(found, totalScanned = 0) {
  const hits = found?.hits;
  if (!hits?.length) return null;
  /** @type {number[]} */ const scores = [], changes = [];
  let upCount = 0, downCount = 0, flatCount = 0, aheadBars = 0;
  for (const h of hits) {
    scores.push(h.score);
    if (!aheadBars && h.ahead > 0) aheadBars = h.ahead;
    const ch = h.then?.change;
    if (ch !== undefined) {
      changes.push(ch * 100);
      if (ch > 0.0005) upCount++; else if (ch < -0.0005) downCount++; else flatCount++;
    }
  }
  const top = hits[0];
  return fr({
    totalScanned: Math.max(0, Math.round(totalScanned)), hitCount: hits.length,
    bestScore: top?.score ?? 0, medianScore: med(scores), aheadBars,
    upCount, downCount, flatCount, medianChangePct: changes.length ? med(changes) : null,
    topPair: top ? `${top.store.asset}/${top.tf}` : '',
  });
}

/** @param {ScanSnapshot} snap @param {string} [question] @param {readonly ScanHistoryItem[]} [_history] @param {ScanEngineLike} [engine] @returns {ScanReply} */
export function reasonScan(snap, question = '', _history = [], engine = ENGINE) {
  const all = snap?.candles ?? [], total = all.length;
  const intent = detectScanIntent(question, total > 0);
  if (!total) {
    const err = snap?.error;
    return fr({
      intent, engineId: engine.id,
      steps: fr([{ title: '1. Ảnh', detail: err || 'Chưa có ảnh.' }]),
      answer: intent === 'advice' ? 'Không dự báo giá, không tín hiệu mua/bán.' : err || 'Gửi ảnh biểu đồ (+ Ảnh / Ctrl+V).',
      metrics: fr([{ label: 'Lõi', value: `${engine.capabilities.featureDims}D` }]),
      suggestions: fr(['Cách chụp ảnh?', 'AI suy luận?']),
      disclaimer: SCAN_AI_DISCLAIMER,
    });
  }

  const { max, min, abs, round } = Math;
  const a = max(0, min(total - 1, snap.span[0]));
  const b = max(a, min(total - 1, snap.span[1] >= a ? snap.span[1] : total - 1));
  const slice = all.slice(a, b + 1), n = slice.length, half = max(1, n >> 1);
  let bull = 0, bear = 0, doji = 0, cB = 0, cS = 0, maxB = 0, maxS = 0, gSpan = 0;
  let hi = -Infinity, lo = Infinity, fS = 0, fC = 0, sS = 0, sC = 0, mB = -1, bP = 1;
  /** @type {number[]} */ const px = [];
  for (let i = 0; i < n; i++) {
    const c = slice[i];
    if (!c) continue;
    const { o, h, l, c: cl } = c, r = max(0, h - l), body = abs(cl - o);
    px.push(o, h, l, cl);
    if (c.guess) gSpan++;
    if (h > hi) hi = h;
    if (l < lo) lo = l;
    if (i < half) { fS += r; fC++; } else { sS += r; sC++; }
    if (body > mB) { mB = body; bP = i + 1; }
    if ((r > 1e-12 && body / r <= 0.1) || cl === o) { doji++; cB = cS = 0; }
    else if (cl > o) { bull++; if (++cB > maxB) maxB = cB; cS = 0; }
    else { bear++; if (++cS > maxS) maxS = cS; cB = 0; }
  }
  const last = slice[n - 1], m1 = fC ? fS / fC : 0;
  const closePct = last && hi - lo > 1e-12 ? max(0, min(100, round(((last.c - lo) / (hi - lo)) * 100))) : 50;
  const ratio = m1 > 1e-12 ? (sC ? sS / sC : m1) / m1 : 1;
  /** @type {FeatureVector | null} */ let feat = null;
  if (n >= MIN_LEN) { try { feat = engine.extractFeatures(px, null); } catch { feat = null; } }
  const v = feat?.values, drift = v?.[0] ?? 0, bodyBias = v?.[1] ?? 0, upW = v?.[2] ?? 0, loW = v?.[3] ?? 0, eff = v?.[4] ?? 0, lastRel = v?.[5] ?? 1;
  const warnings = snap.warnings ?? [], rawConf = round(((n - gSpan) / n) * (warnings.length ? 70 : 100));
  const conf = warnings.length ? max(20, rawConf) : rawConf;
  const m = snap.matches ?? null, ev = m ? m.upCount + m.downCount + m.flatCount : 0;
  const dir = drift > 0.08 ? 'lên' : drift < -0.08 ? 'xuống' : 'ngang';
  const vol = `${ratio > 1.2 ? 'mở' : ratio < 0.82 ? 'nén' : 'đều'} ${f2(ratio)}×`;
  const tag = `${n} nến (#${a + 1}–#${b + 1})`, core = `${dir} ${bull}T/${bear}G/${doji}D, đóng ${closePct}%, ${vol}`;
  const warn = warnings.length ? ` (${warnings.join('; ')})` : gSpan ? ` (${gSpan}/${n} nến cam)` : '';
  const hist = m ? `${m.hitCount}/${m.totalScanned} (${pc(m.bestScore)} ${m.topPair}): ${ev ? `${m.upCount}/${ev} tăng` : 'thiếu sau'} · 51%` : 'Chưa Tìm';
  const ans = {
    advice: `Không dự báo giá, không tín hiệu mua/bán. ${tag}: ${core}.`,
    wick: `${tag}: râu ${pc(upW)}/${pc(loW)}, thân ${f2(bodyBias)} (#${bP}).`,
    volatility: `Biên sau/đầu ${f2(ratio)}× (${vol}), cuối ${f2(lastRel)}×.`,
    trend: `${tag}: ${core} (dốc ${f2(drift)}, ${pc(eff)}, ${maxB}T/${maxS}G).`,
    trust: `Tin cậy ${conf}%${warn}.`,
    matches: hist,
    method: '6D tại máy.',
    overview: `${tag}: ${core}.${m ? ` ${hist}.` : ''}${warn}`,
  };
  return fr({
    intent, engineId: engine.id,
    steps: fr([
      { title: '1. Ảnh', detail: `${n}/${total} · ${conf}%${warn}` },
      { title: '2. 6D', detail: feat ? `dốc ${f2(drift)} · thân ${f2(bodyBias)} · râu ${pc(upW)}/${pc(loW)} · HS ${pc(eff)} · ||v||2=${f2(feat.normL2)}` : `≥${MIN_LEN} nến` },
      { title: '3. Hình thái', detail: `${core} · #${bP}` },
      { title: '4. Lịch sử', detail: hist },
    ]),
    answer: ans[intent],
    metrics: fr([
      { label: 'T/G', value: `${bull}/${bear}${doji ? `/${doji}D` : ''}` },
      { label: 'Râu', value: `${pc(upW)}/${pc(loW)}` },
      { label: 'Biên', value: `${f2(ratio)}×` },
      { label: 'Tin', value: `${conf}%` },
      ...(m ? [{ label: 'Khớp', value: `${pc(m.bestScore)} ${m.topPair}` }] : []),
    ]),
    suggestions: fr([gSpan || warnings.length ? 'Nến cam' : 'Râu nến', 'Xu hướng', m ? '20 đoạn' : 'Đối chiếu']),
    disclaimer: SCAN_AI_DISCLAIMER,
  });
}

/** @param {ScanEngineLike} [engine] @returns {ScanAdvisor} */
export function createScanAdvisor(engine = ENGINE) {
  /** @type {ScanAdvisor} */
  const advisor = { engine, reason: (snapshot, question = '', history = []) => reasonScan(snapshot ?? { candles: [], span: [0, -1] }, question, history, engine) };
  return fr(advisor);
}
