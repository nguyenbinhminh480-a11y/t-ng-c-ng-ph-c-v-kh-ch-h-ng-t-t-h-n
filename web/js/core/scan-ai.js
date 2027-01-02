// Lõi suy luận AI thuần hàm cho mục Quét ảnh: 100% tại máy (Luật 1), xác định, chỉ thống kê cấu trúc (Luật 4).
import { BIT_FRAMES, BIT_SPAN } from './bits/span.js';
import { ASKS_BITS, liveLine, liveMetrics, measuredLine, plain, weighReply } from './scan-live.js';
import { DEFAULT_ENGINE_ID, FEATURE_VECTOR_DIMS, MIN_LEN, extractFeatures } from './score.js';

export const SCAN_AI_DISCLAIMER = 'Thống kê tại máy · không tín hiệu mua/bán.';
const fr = Object.freeze;
/** @type {ScanEngineLike} */
const ENGINE = fr({ id: DEFAULT_ENGINE_ID, capabilities: fr({ featureDims: FEATURE_VECTOR_DIMS }), extractFeatures });
const NO_ADVICE = 'Không dự báo giá, không tín hiệu mua/bán.';
const BASELINE = 'Đi theo số đông 20 đoạn chỉ đạt 51% trên 5.941 mẫu thử.';
const TRY_LIVE = 'Gõ "BTC 5 phút" hoặc "ETH 15 phút": AI lấy nến thật từ Binance, chấm bộ 100 bài kiểm định rồi chọn 0/1.';

/** @typedef {'advice' | 'bits' | 'search' | 'matches' | 'candle' | 'patterns' | 'structure' | 'recent' | 'trust' | 'wick' | 'volatility' | 'trend' | 'greeting' | 'method' | 'followup' | 'overview'} ScanIntent */
/** @type {readonly (readonly [ScanIntent, RegExp])[]} */
const RULES = [
  ['advice', /\b(?:mua|long|short|tp|sl|entry)\b|(?<!chao\s)\bban\b(?!\s+(?:la ai|lam duoc|giup duoc|co the|oi|thay|doc|xem|phan tich))|vao lenh|chot loi|cat lo|nen lam gi/],
  ['bits', ASKS_BITS],
  ['advice', /du doan|du bao|tin hieu/],
  ['search', /(?:chay |tim|quet|doi chieu|so sanh).*(?:20|lich su|kho|ngay|giong)/],
  ['matches', /\b20\b|lich su|giong|thong ke|doi chieu|ket qua|sau do/],
  ['recent', /\d+\s*(?:nen|cay)\s*cuoi|gan day|nua sau|dong luong|xung luc/],
  ['candle', /(?:nen|cay)\s*(?:so\s*|thu\s*)?#?\d+|#\d+|(?:nen|cay)\s*(?:cuoi|dau|moi nhat|gan nhat)/],
  ['patterns', /mau hinh|mo hinh|bua|hammer|pin ?bar|doji|nhan chim|engulf|marubozu|inside ?bar|sao bang/],
  ['structure', /cau truc|dinh|day|ho tro|khang cu|vung gia|pha vo|swing|\b(?:hh|hl|lh|ll)\b/],
  ['trust', /tin cay|nen cam|canh bao|sua|khoanh|doc sai|chinh anh/],
  ['wick', /rau|than|tu choi|bong nen|rut chan/],
  ['volatility', /bien dong|bien do|nen chat|mo rong|co hep|atr/],
  ['trend', /xu huong|chuoi|hieu suat|tang|giam|doc/],
  ['greeting', /^(?:xin\s+)?(?:chao|hello|hi)\b|ban la ai|lam duoc gi|giup duoc gi/],
  ['method', /cach|huong dan|6d|suy luan|hoat dong|chup anh|bao mat/],
  ['followup', /chi tiet|ro hon|cu the|them|tiep|giai thich/],
];
/** @type {readonly ScanIntent[]} */
const EXPLORE = ['overview', 'structure', 'patterns', 'wick', 'volatility', 'matches', 'trust'];

/** @param {string} s */
const norm = s => plain(s).toLowerCase();
/** @param {number} v */
const f2 = v => (Number.isFinite(v) ? v.toFixed(2) : '0.00');
/** @param {number} v */
const pc = v => `${Math.round(v * 100)}%`;
const FLAT_PCT = 0.005;
/** @param {number} v */
const sPct = v => (!Number.isFinite(v) || Math.abs(v) < FLAT_PCT ? '0.00%' : `${v > 0 ? '+' : '−'}${Math.abs(v).toFixed(2)}%`);
/** @param {readonly number[]} list */
const med = list => {
  const s = [...list].sort((a, b) => a - b), m = s.length >> 1, hi = s[m] ?? 0;
  return s.length % 2 ? hi : ((s[m - 1] ?? hi) + hi) / 2;
};

/** @param {string} question @param {boolean} hasCandles @returns {ScanIntent} */
export function detectScanIntent(question, hasCandles) {
  const q = norm(question);
  if (!q) return 'overview';
  for (const [k, re] of RULES) if (re.test(q)) return k;
  return hasCandles ? 'overview' : 'method';
}

/** @param {string} q @param {number} n @param {number} a */
function parseBar(q, n, a) {
  if (/(?:nen|cay)\s*(?:cuoi|moi nhat|gan nhat)/.test(q)) return n - 1;
  if (/(?:nen|cay)\s*dau/.test(q)) return 0;
  const raw = Number(q.match(/(?:(?:nen|cay)\s*(?:so\s*|thu\s*)?#?|#)(\d+)/)?.[1] ?? 0);
  if (!Number.isSafeInteger(raw) || raw < 1) return -1;
  const rel = raw - 1 - a;
  return rel >= 0 && rel < n ? rel : raw <= n ? raw - 1 : -1;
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
    if (typeof ch === 'number' && Number.isFinite(ch)) {
      changes.push(ch);
      if (ch >= FLAT_PCT) upCount++; else if (ch <= -FLAT_PCT) downCount++; else flatCount++;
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

/** @param {readonly ReadChartCandle[]} slice @param {number} a */
function inspectSlice(slice, a) {
  const { max, min, abs, round } = Math;
  const n = slice.length, half = max(1, n >> 1);
  let bull = 0, bear = 0, doji = 0, cB = 0, cS = 0, maxB = 0, maxS = 0;
  let hi = -Infinity, lo = Infinity, hiP = a + 1, loP = a + 1;
  let hi1 = -Infinity, lo1 = Infinity, hi2 = -Infinity, lo2 = Infinity;
  let fS = 0, fC = 0, sS = 0, sC = 0, sumR = 0;
  let mBody = -1, bP = a + 1, mUp = -1, uP = a + 1, mLo = -1, lP = a + 1, mRng = -1, maxRP = a + 1, minRng = Infinity, minRP = a + 1;
  /** @type {number[]} */ const px = [], guessIdx = [];
  /** @type {Record<'pinUp' | 'pinDn' | 'engUp' | 'engDn' | 'maru' | 'ins', number[]>} */
  const pat = { pinUp: [], pinDn: [], engUp: [], engDn: [], maru: [], ins: [] };

  for (let i = 0; i < n; i++) {
    const c = slice[i];
    if (!c) continue;
    const pos = a + i + 1, { o, h, l, c: cl } = c, r = max(0, h - l), body = abs(cl - o);
    const top = max(o, cl), bot = min(o, cl), up = max(0, h - top), dn = max(0, bot - l);
    px.push(o, h, l, cl);
    sumR += r;
    if (c.guess) guessIdx.push(pos);
    if (h > hi) { hi = h; hiP = pos; }
    if (l < lo) { lo = l; loP = pos; }
    if (i < half) { fS += r; fC++; if (h > hi1) hi1 = h; if (l < lo1) lo1 = l; }
    else { sS += r; sC++; if (h > hi2) hi2 = h; if (l < lo2) lo2 = l; }
    if (body > mBody) { mBody = body; bP = pos; }
    if (r > mRng) { mRng = r; maxRP = pos; }
    if (r < minRng) { minRng = r; minRP = pos; }
    if (r > 1e-12) {
      const upR = up / r, dnR = dn / r, bdR = body / r;
      if (upR > mUp) { mUp = upR; uP = pos; }
      if (dnR > mLo) { mLo = dnR; lP = pos; }
      if (bdR <= 0.28 && dnR >= 0.58 && upR <= 0.22) pat.pinUp.push(pos);
      if (bdR <= 0.28 && upR >= 0.58 && dnR <= 0.22) pat.pinDn.push(pos);
      if (bdR >= 0.8) pat.maru.push(pos);
    }
    const p = i > 0 ? slice[i - 1] : null;
    if (p) {
      if (h <= p.h && l >= p.l) pat.ins.push(pos);
      const pTop = max(p.o, p.c), pBot = min(p.o, p.c), big = top >= pTop && bot <= pBot && body > abs(p.c - p.o);
      if (big && p.c < p.o && cl > o) pat.engUp.push(pos);
      if (big && p.c > p.o && cl < o) pat.engDn.push(pos);
    }
    if ((r > 1e-12 && body / r <= 0.1) || cl === o) { doji++; cB = cS = 0; }
    else if (cl > o) { bull++; if (++cB > maxB) maxB = cB; cS = 0; }
    else { bear++; if (++cS > maxS) maxS = cS; cB = 0; }
  }
  const last = slice[n - 1], m1 = fC ? fS / fC : 0;
  const closePct = last && hi - lo > 1e-12 ? max(0, min(100, round(((last.c - lo) / (hi - lo)) * 100))) : 50;
  const ratio = m1 > 1e-12 ? (sC ? sS / sC : m1) / m1 : 1;
  const struct = hi2 > hi1 && lo2 > lo1 ? 'nâng đỉnh nâng đáy'
    : hi2 < hi1 && lo2 < lo1 ? 'hạ đỉnh hạ đáy'
      : hi2 > hi1 && lo2 < lo1 ? 'mở rộng hai biên'
        : hi2 < hi1 && lo2 > lo1 ? 'thu hẹp dần (nén)' : 'đi ngang trong biên';
  return {
    n, px, bull, bear, doji, maxB, maxS, hi, lo, hiP, loP, closePct, ratio, avgR: n ? sumR / n : 0,
    bP, uP, lP, mUp, mLo, maxRP, minRP, guessIdx, pat, struct,
  };
}

/** @param {ScanSnapshot} snap @param {string} [question] @param {readonly ScanHistoryItem[]} [history] @param {ScanEngineLike} [engine] @returns {ScanReply} */
export function reasonScan(snap, question = '', history = [], engine = ENGINE) {
  const all = snap?.candles ?? [], total = all.length, qNorm = norm(question), live = snap?.live ?? null;
  let intent = detectScanIntent(question, total > 0);
  if (intent === 'followup' && total > 0) {
    const seen = new Set(history.filter(x => x.role === 'ai' && x.intent).map(x => x.intent));
    intent = EXPLORE.find(k => !seen.has(k) && !(live && (k === 'matches' || k === 'trust'))) ?? 'structure';
  }
  if (!total) {
    const err = snap?.error;
    const answer = intent === 'advice' ? `${NO_ADVICE} Gửi ảnh biểu đồ để xem thống kê cấu trúc.`
      : err ? `Chưa đọc được nến: ${err}`
        : intent === 'greeting' ? 'Chào bạn! Gửi hoặc dán ảnh biểu đồ để phân tích nến và đối chiếu lịch sử tại máy.'
          : intent === 'method' ? `Phân tích 100% tại máy bằng đặc trưng ${engine.capabilities.featureDims}D và đối chiếu 20 đoạn giống nhất trong 42+ triệu nến.`
            : intent === 'bits' ? TRY_LIVE
              : 'Gửi ảnh biểu đồ bằng nút +, kéo thả hoặc dán (Ctrl+V) để phân tích ngay tại máy.';
    const bullets = err
      ? ['Chụp rõ thân/râu nến, tránh chữ hoặc lưới che kín.', 'Có thể gửi ảnh khác hoặc mở Chỉnh ảnh để khoanh vùng.']
      : ['Ảnh không rời máy · đọc nến, phân tích mẫu hình, cấu trúc và đối chiếu 20 đoạn lịch sử.', ...(intent === 'bits' ? [] : [TRY_LIVE])];
    return fr({
      intent, engineId: engine.id,
      steps: fr([{ title: '1. Ảnh', detail: err || 'Sẵn sàng nhận ảnh biểu đồ.' }]),
      answer, bullets: fr(bullets),
      metrics: fr([{ label: 'Lõi', value: `${engine.capabilities.featureDims}D` }]),
      suggestions: fr(['AI phân tích được gì?', 'Mẹo chụp ảnh rõ']),
      disclaimer: SCAN_AI_DISCLAIMER,
    });
  }

  if (live && (intent === 'bits' || (intent === 'overview' && BIT_FRAMES.includes(live.tf)))) return fr({ intent, engineId: engine.id, ...weighReply(live), disclaimer: SCAN_AI_DISCLAIMER });

  const a = Math.max(0, Math.min(total - 1, snap.span[0]));
  const b = Math.max(a, Math.min(total - 1, snap.span[1] >= a ? snap.span[1] : total - 1));
  const slice = all.slice(a, b + 1), st = inspectSlice(slice, a), { n } = st;
  /** @type {FeatureVector | null} */ let feat = null;
  if (n >= MIN_LEN) { try { feat = engine.extractFeatures(st.px, null); } catch { feat = null; } }
  const v = feat?.values, drift = v?.[0] ?? 0, bodyBias = v?.[1] ?? 0, upW = v?.[2] ?? 0, loW = v?.[3] ?? 0, eff = v?.[4] ?? 0, lastRel = v?.[5] ?? 1;
  const warnings = snap.warnings ?? [], gSpan = st.guessIdx.length;
  const rawConf = Math.round(((n - gSpan) / n) * (warnings.length ? 70 : 100));
  const conf = warnings.length ? Math.max(20, rawConf) : rawConf;
  const m = snap.matches ?? null, ev = m ? m.upCount + m.downCount + m.flatCount : 0;
  const dir = drift > 0.08 ? 'tăng' : drift < -0.08 ? 'giảm' : 'ngang';
  const vol = st.ratio > 1.2 ? 'mở rộng' : st.ratio < 0.82 ? 'nén' : 'ổn định';
  const tag = live ? `${n} nến ${live.name} vừa đóng` : `${n} nến (#${a + 1}–#${b + 1})`;
  const warn = warnings.length ? ` (${warnings.join('; ')})` : gSpan ? ` (${gSpan}/${n} nến cam)` : '';
  const hist = m
    ? `${m.hitCount}/${m.totalScanned} đoạn (${pc(m.bestScore)} ${m.topPair}): ${ev ? `${m.upCount}/${ev} tăng, ${m.downCount}/${ev} giảm` : 'thiếu nến sau'}${m.medianChangePct !== null ? `, TV ${sPct(m.medianChangePct)}` : ''} · 51%`
    : 'Chưa đối chiếu lịch sử';
  /** @type {Array<[string, number[]]>} */
  const pats = [['Pin bar dưới', st.pat.pinUp], ['Pin bar trên', st.pat.pinDn], ['Nhấn chìm tăng', st.pat.engUp], ['Nhấn chìm giảm', st.pat.engDn], ['Nến đặc', st.pat.maru], ['Inside bar', st.pat.ins]];
  const patList = pats.filter(([, arr]) => arr.length).map(([name, arr]) => `${name}: ${arr.length} lần (#${arr[arr.length - 1]})`);

  /** @type {string} */ let answer;
  /** @type {string[]} */ let bullets = [];
  /** @type {'search' | 'inspect' | null} */ let action = null;

  if (intent === 'advice') {
    answer = `${NO_ADVICE} ${tag}: xu hướng ${dir} (${st.bull}T/${st.bear}G/${st.doji}D), đóng ${st.closePct}% vùng giá.`;
    bullets = [`Cấu trúc: ${st.struct}, biên độ ${vol} ${f2(st.ratio)}×.`, live ? measuredLine(live) : BASELINE];
  } else if (intent === 'bits') {
    answer = `Bộ 100 bài cần ${BIT_SPAN} nến đã đóng kèm khối lượng, ảnh này chỉ có ${n} nến nên không chọn 0/1 được.`;
    bullets = [TRY_LIVE];
  } else if (live && (intent === 'search' || intent === 'matches')) {
    answer = `Mở mục Trực tiếp rồi chọn ${live.name} để xem 20 đoạn giống nhất với nến đang chạy.`;
    bullets = ['Ở đây AI chấm bộ 100 bài, chọn 0/1 và đọc cấu trúc nến.'];
  } else if (intent === 'search' || (intent === 'matches' && !m)) {
    action = 'search';
    answer = `Đang đối chiếu ${tag} với kho lịch sử để tìm 20 đoạn giống nhất tại máy.`;
    bullets = ['Sẽ hiển thị 20 đoạn khớp nhất kèm thống kê diễn biến sau đó.'];
  } else if (intent === 'matches' && m) {
    answer = `Đối chiếu ${hist}.`;
    bullets = [
      `Độ giống cao nhất ${pc(m.bestScore)} (${m.topPair}), trung vị ${pc(m.medianScore)}.`,
      ev ? `Sau ${m.aheadBars || n} nến: ${m.upCount} tăng, ${m.downCount} giảm${m.flatCount ? `, ${m.flatCount} ngang` : ''}${m.medianChangePct !== null ? ` (trung vị ${sPct(m.medianChangePct)})` : ''}.` : 'Đoạn khớp ở cuối kho, chưa có nến sau.',
      BASELINE,
    ];
  } else if (intent === 'candle') {
    const idx = parseBar(qNorm, n, a), t = idx >= 0 ? slice[idx] : null;
    if (!t) {
      answer = `Đoạn có ${tag} (từ #${a + 1} đến #${b + 1}). Nhập số nến cụ thể, ví dụ #${b + 1}.`;
    } else {
      const pos = a + idx + 1, r = Math.max(0, t.h - t.l), bd = Math.abs(t.c - t.o);
      const kind = (r > 1e-12 && bd / r <= 0.1) || t.c === t.o ? 'doji' : t.c > t.o ? 'tăng' : 'giảm';
      const rel = st.avgR > 1e-12 ? r / st.avgR : 1;
      const inRng = st.hi - st.lo > 1e-12 ? Math.round(((t.c - st.lo) / (st.hi - st.lo)) * 100) : 50;
      answer = `Nến #${pos} (${kind}${t.guess ? ', nến cam' : ''}): biên ${f2(rel)}× TB, đóng ở ${inRng}% vùng giá.`;
      bullets = [r > 1e-12 ? `Thân ${pc(bd / r)}, râu trên ${pc((t.h - Math.max(t.o, t.c)) / r)}, râu dưới ${pc((Math.min(t.o, t.c) - t.l) / r)}.` : 'Nến phẳng (biên độ 0).'];
      if (t.guess) { bullets.push('Mở Chỉnh ảnh để tinh chỉnh cây nến đoán này.'); action = 'inspect'; }
    }
  } else if (intent === 'patterns') {
    answer = patList.length ? `Nhận diện ${patList.length} nhóm mẫu hình trong ${tag} (${st.doji} doji):` : `Chưa thấy mẫu hình đảo chiều nổi bật trong ${tag} (${st.bull}T/${st.bear}G/${st.doji}D).`;
    bullets = patList.length ? patList : [`Thân lớn nhất #${st.bP}, râu trên dài nhất #${st.uP}, râu dưới dài nhất #${st.lP}.`];
  } else if (intent === 'structure') {
    answer = `Cấu trúc ${tag}: ${st.struct}, giá đóng tại ${st.closePct}% biên độ ${live ? 'cả đoạn' : 'ảnh'}.`;
    bullets = [`Đỉnh cao nhất #${st.hiP}, đáy thấp nhất #${st.loP}.`, `Dốc ${f2(drift)}, hiệu suất đi thẳng ${pc(eff)}.`];
  } else if (intent === 'recent') {
    const req = Number(qNorm.match(/(\d+)\s*(?:nen|cay)\s*cuoi/)?.[1] ?? 0);
    const k = Math.max(1, Math.min(n, req > 0 ? req : Math.min(10, Math.max(3, n >> 2))));
    const tail = inspectSlice(slice.slice(n - k), b - k + 1);
    answer = `${k} nến cuối (#${b - k + 2}–#${b + 1}): ${tail.bull}T/${tail.bear}G/${tail.doji}D, biên TB ${f2(st.avgR > 1e-12 ? tail.avgR / st.avgR : 1)}× toàn đoạn.`;
    bullets = [`Cấu trúc đoạn cuối: ${tail.struct}, đóng ${tail.closePct}%.`, `Nến cuối #${b + 1} rộng ${f2(lastRel)}× trung bình.`];
  } else if (intent === 'wick') {
    const side = upW > loW + 0.06 ? 'Râu trên trội hơn.' : loW > upW + 0.06 ? 'Râu dưới trội hơn.' : 'Hai râu cân bằng.';
    answer = `${tag}: râu trên ${pc(upW)}, râu dưới ${pc(loW)}, thân ${f2(bodyBias)}. ${side}`;
    bullets = [`Râu trên dài nhất #${st.uP} (${pc(Math.max(0, st.mUp))}), râu dưới dài nhất #${st.lP} (${pc(Math.max(0, st.mLo))}), thân lớn nhất #${st.bP}.`];
  } else if (intent === 'volatility') {
    answer = `Biên độ sau/đầu ${f2(st.ratio)}× (${vol}), nến cuối #${b + 1} rộng ${f2(lastRel)}× TB.`;
    bullets = [`Rộng nhất #${st.maxRP}, hẹp nhất #${st.minRP}${st.pat.ins.length ? `, ${st.pat.ins.length} inside bar` : ''}.`];
  } else if (intent === 'trend') {
    answer = `Xu hướng ${tag}: ${dir} (${st.bull}T/${st.bear}G/${st.doji}D), đóng ${st.closePct}%, dốc ${f2(drift)}, hiệu suất ${pc(eff)}.`;
    bullets = [`Chuỗi dài nhất: ${st.maxB} tăng / ${st.maxS} giảm · cấu trúc ${st.struct}.`];
  } else if (live && intent === 'trust') {
    answer = `Nến ${live.name} lấy thẳng từ Binance, không có nến đoán.`;
    bullets = [measuredLine(live)];
  } else if (intent === 'trust') {
    answer = `Độ tin cậy ${conf}%${warn}.`;
    bullets = gSpan
      ? [`Nến cam: ${st.guessIdx.slice(0, 8).map(p => `#${p}`).join(', ')}${gSpan > 8 ? ` (+${gSpan - 8})` : ''}.`, 'Bấm Chỉnh ảnh để khoanh sát hoặc sửa từng nến.']
      : [warnings.length ? 'Nên phóng to chart hoặc mở Chỉnh ảnh để khoanh vùng rõ hơn.' : 'Đọc rõ toàn bộ thân và râu nến, không có nến đoán.'];
    if (gSpan || warnings.length) action = 'inspect';
  } else if (intent === 'greeting' || intent === 'method') {
    answer = `Đang phân tích ${tag} tại máy bằng đặc trưng ${engine.capabilities.featureDims}D.`;
    bullets = live
      ? ['Hỏi được: chọn 0/1, mẫu hình, cấu trúc, râu nến, biến động, nến #N, 10 nến cuối, hoặc gõ đồng và khung khác.']
      : ['Hỏi được: mẫu hình, cấu trúc, râu nến, biến động, nến #N, 10 nến cuối hoặc đối chiếu 20 đoạn.', TRY_LIVE];
  } else {
    answer = `${tag}: xu hướng ${dir} (${st.bull}T/${st.bear}G/${st.doji}D), đóng ${st.closePct}% vùng giá.${warn}`;
    bullets = [
      `Cấu trúc ${st.struct} · biên độ ${vol} ${f2(st.ratio)}× · râu ${pc(upW)}/${pc(loW)}.`,
      patList.length ? `Mẫu hình: ${patList.slice(0, 2).join(' · ')}.` : `Thân lớn nhất #${st.bP}, chuỗi ${st.maxB}T/${st.maxS}G.`,
      live ? measuredLine(live) : m ? `Lịch sử: ${hist}.` : 'Bấm "Đối chiếu 20 đoạn" hoặc nhắn "tìm 20 đoạn" để quét lịch sử.',
    ];
  }

  return fr({
    intent, engineId: engine.id,
    steps: fr([
      live ? { title: '1. Nến', detail: `${tag}, lấy thẳng từ Binance` } : { title: '1. Ảnh', detail: `${n}/${total} nến · tin cậy ${conf}%${warn}` },
      { title: '2. 6D', detail: feat ? `dốc ${f2(drift)} · thân ${f2(bodyBias)} · râu ${pc(upW)}/${pc(loW)} · HS ${pc(eff)} · ||v||2=${f2(feat.normL2)}` : `≥${MIN_LEN} nến` },
      { title: '3. Hình thái', detail: `${st.struct} · #${st.bP} · ${f2(st.ratio)}×` },
      live ? { title: '4. Bộ 100 bài', detail: liveLine(live) } : { title: '4. Lịch sử', detail: hist },
    ]),
    answer,
    bullets: fr(bullets),
    metrics: fr([
      { label: 'T/G', value: `${st.bull}/${st.bear}${st.doji ? `/${st.doji}D` : ''}` },
      { label: 'Râu', value: `${pc(upW)}/${pc(loW)}` },
      { label: 'Biên', value: `${f2(st.ratio)}×` },
      ...(live ? liveMetrics(live) : [{ label: 'Tin cậy', value: `${conf}%` }]),
      ...(m ? [{ label: 'Khớp', value: `${pc(m.bestScore)} ${m.topPair}` }] : []),
    ]),
    suggestions: fr([
      ...(live ? ['Chọn 0/1', ...live.more] : intent === 'bits' ? ['BTC 5 phút', 'BTC 15 phút'] : [!m ? 'Đối chiếu 20 đoạn' : 'Thống kê 20 đoạn']),
      intent !== 'patterns' ? 'Mẫu hình nến' : 'Cấu trúc đỉnh đáy',
      intent !== 'wick' ? 'Râu nến' : 'Biến động',
      gSpan || warnings.length ? 'Kiểm tra nến cam' : (intent !== 'recent' ? '10 nến cuối' : 'Xu hướng'),
    ]),
    action,
    disclaimer: SCAN_AI_DISCLAIMER,
  });
}

/** @param {ScanEngineLike} [engine] @returns {ScanAdvisor} */
export function createScanAdvisor(engine = ENGINE) {
  /** @type {ScanAdvisor} */
  const advisor = {
    engine,
    reason: (snapshot, question = '', history = []) => reasonScan(snapshot ?? { candles: [], span: [0, -1] }, question, history, engine),
  };
  return fr(advisor);
}
