// Đọc nến từ ảnh chart. Đầu vào là ImageData, đầu ra là nến theo đơn vị điểm ảnh (giá = -y).
// @scar SCAR-READ-01 | Đau: ảnh nhiễu gây tràn stack và treo 38s | Bẫy: Math.min(...arr)
// @reflex Dùng vòng lặp/reduce và từ chối sớm ảnh không nền phẳng | Canh: tests/reader-none.test.js
// @scar SCAR-READ-02 | Đau: bảng giá/cột khối lượng thành nến giả | Bẫy: nhận dãy không râu
// @reflex Loại cột chung đáy và dãy >80% không râu | Canh: tests/reader-none.test.js
// @scar SCAR-READ-03 | Đau: chữ/nhãn trục giá thành nến thừa đầu cuối | Bẫy: tin màu giống nến
// @reflex San nền + cắt trục theo lưới + bỏ đầu cuối thiếu bằng chứng | Canh: tests/reader.test.js
// San nền chuyển sắc (reader/flat.js) -> cắt bỏ trục giá (reader/mask.js) -> đoán các cặp màu nến (reader/color.js) -> tô nhãn điểm ảnh, bỏ vạch giá và cột khối lượng
// (reader/mask.js) -> tìm nhịp đều và nhận sơ từng nến (reader/grid.js) -> giữ vài cách đọc hợp lý nhất -> học cách ảnh này vẽ nến (reader/paint.js)
// -> đo lại từng nến theo bằng chứng của cả cột điểm ảnh rồi nối cả dãy (reader/evidence.js, reader/fit.js).
// Có vùng tô, nhãn hay vạch đứng người dùng kẻ đè lên: biết nến nằm đâu rồi thì gỡ mảng tô (reader/tint.js), che nhãn và vạch (reader/cover.js), đọc lại từ đầu.
// Tiền điện tử giao dịch 24/7 nên giá mở luôn sát giá đóng trước đó; nhờ vậy mà biết màu nào là tăng và nến nào đọc sai.
import { UserError } from './candles.js';
import { checkColorPair, chroma, colorPairs, hue, median, palette } from './reader/color.js';
import { blot } from './reader/cover.js';
import { fit, further } from './reader/fit.js';
import { flat } from './reader/flat.js';
import { extract, grids } from './reader/grid.js';
import { axis, candleBand, dropPriceLine, dropVolume, gather, label, spots } from './reader/mask.js';
import { guess, rising } from './reader/stick.js';
import { untint } from './reader/tint.js';

export class ReadError extends UserError {
  /** @param {string} message */
  constructor(message) {
    super(message);
    this.name = 'ReadError';
  }
}
const SHREDS = 20000; // nhiều mảnh hơn thế thì không phải nến: ảnh chart nhiều hạt nhất từng đo có 6.729 mảnh, ảnh nhiễu có cả trăm nghìn và mất cả chục giây
const WORTH = 0.6; // cách đọc có điểm hợp lý thấp hơn chừng này phần của cách tốt nhất thì khỏi đo hẳn
const PITCHES = 5; // hỏi nhiều nhất chừng này nhịp
// Đáng tin: bao nhiêu phần nến đọc rõ, cộng với các nến nối liền nhau tới đâu. Nến thật thì gần 2, chữ số và hoa văn thì vừa mờ vừa rời nhau. Từ SURE thì khỏi hỏi nhịp khác, dưới LEAST thì thà báo lỗi.
// Hạng từ HIGH thì chỉ cần 1: chart đi ngang, chart ít người mua bán có nến mờ, nến hở mà vẫn là nến, còn chữ số cao nhất mới tới hạng 26. Nến mọc thêm ở phần bị cắt phải được FURTHER, nhãn giá và chữ
// trên trục không tới mức đó lần nào. Đo trên 7.658 ảnh và vùng khoanh, trong đó 1.619 vùng không có nến nào.
const SURE = 1.5, LEAST = 1.4, HIGH = 40, FURTHER = 1.6;
const BARE = 'Giá mở, đóng là đoán: phóng to chart rồi chụp lại'; // nến chỉ còn là vạch
/** @type {Record<'bad' | 'bg' | 'same', string>} */
const COLOR_ERR = {
  bad: 'Cặp màu nến không hợp lệ. Hãy tự chỉ lại màu thân nến tăng và nến giảm.',
  bg: 'Màu bạn chỉ quá giống màu nền ảnh. Hãy chạm đúng vào thân nến tăng và thân nến giảm.',
  same: 'Hai màu nến tăng và giảm đang giống nhau. Hãy chạm một nến tăng và một nến giảm khác màu.',
};

/** Vùng cần đọc, thành một mảng điểm ảnh liền: các bước sau khỏi phải lo vùng cắt. @param {ImagePixels} img @param {CropRect | null | undefined} crop @returns {ReaderView} */
function view(img, crop) {
  const x = Math.max(0, Math.round(crop?.x ?? 0)), y = Math.max(0, Math.round(crop?.y ?? 0));
  const w = Math.min(img.width - x, Math.round(crop?.w ?? img.width)), h = Math.min(img.height - y, Math.round(crop?.h ?? img.height));
  if (!(w >= 20 && h >= 20)) throw new ReadError('Vùng chọn quá nhỏ.');
  return { x, y, w, h, d: w === img.width && h === img.height ? img.data : cut(img.data, img.width, x, y, w, h) };
}
/** @param {Uint8ClampedArray} d @param {number} width @param {number} x @param {number} y @param {number} w @param {number} h @returns {Uint8ClampedArray} */
function cut(d, width, x, y, w, h) {
  const out = new Uint8ClampedArray(w * h * 4);
  for (let r = 0; r < h; r++) { const from = ((y + r) * width + x) * 4; out.set(d.subarray(from, from + w * 4), r * w * 4); }
  return out;
}

/** [y mở, y đóng] @param {{ k: 1 | 2, top: number, bottom: number }} c @param {1 | 2} up @returns {[number, number]} */
const edges = (c, up) => c.k === up ? [c.bottom, c.top] : [c.top, c.bottom];
/** Giá mở mỗi nến cách giá đóng nến trước bao xa, tính trung bình. @param {readonly Pick<GridCandle, 'k' | 'slot' | 'top' | 'bottom'>[]} cs @param {1 | 2} up @returns {number} */
function continuity(cs, up) {
  /** @type {number[]} */
  const e = [];
  for (let i = 1; i < cs.length; i++) {
    const cur = /** @type {typeof cs[number]} */ (cs[i]), prev = /** @type {typeof cs[number]} */ (cs[i - 1]);
    if (cur.slot === prev.slot + 1) e.push(Math.abs(edges(cur, up)[0] - edges(prev, up)[1]));
  }
  return e.length ? e.reduce((a, b) => a + Math.min(b, 60), 0) / e.length : 60;
}

/** Mọi cách đọc ảnh theo một cách hiểu màu nến, kèm điểm hợp lý. Cách nào chắc chắn không tới điểm least thì bỏ ngay khi biết.
 * @param {MaskState} m @param {ReaderView} v @param {RgbTuple} bg @param {PairGuess} guess @param {readonly RgbTuple[]} vivid @param {number} least
 * @yields {ReadingCandidate}
 * @returns {Generator<ReadingCandidate>} */
function* readings(m, v, bg, { pair, edges: rims, shared }, vivid, least) {
  /** điểm cao nhất có thể có với chừng này nến và chừng này điểm mang màu nến; nhích lên một chút để sai số làm tròn không bỏ nhầm @param {number} n @param {number} mass */
  const most = (n, mass) => m.purity ** 2 * Math.min(1, n / 12) * Math.sqrt(n * (mass + 1)) * (1 + 1e-9);
  m.shared = shared; if (!label(m, v.d, bg, pair, vivid, rims, all => most(v.w / 2.4 + 2, all) >= least)) return; // hai nến cách nhau ít nhất 2,5 cột
  dropPriceLine(m); gather(m, SHREDS);
  if (!m.blobs || m.blobs.length > SHREDS) return;
  let band = candleBand(m);
  if (band && dropVolume(m, band)) { gather(m); band = candleBand(m); }
  if (!band || !m.blobs) return;
  const activeBand = band;
  const parts = m.blobs.filter(b => b.y0 >= activeBand.y0 && b.y1 <= activeBand.y1 && b.n >= 3), mass = parts.reduce((a, b) => a + b.n, 0);
  for (const grid of grids(m, parts)) {
    if (most((v.w - grid.bw) / grid.p + 2, mass) < least) continue;
    const cs = extract(m, activeBand, grid); if (!cs || !cs.length) continue;
    const firstC = /** @type {GridCandle} */ (cs[0]), lastC = /** @type {GridCandle} */ (cs[cs.length - 1]);
    const fill = cs.length / (lastC.slot - firstC.slot + 1), e1 = continuity(cs, 1), e2 = continuity(cs, 2);
    const range = cs.reduce((a, c) => a + c.low - c.high, 0) / cs.length, smooth = Math.exp(-3 * Math.max(0, Math.min(e1, e2) - 0.5) / Math.max(3, range));
    const both = Math.min(cs.filter(c => c.k === 1).length, cs.filter(c => c.k === 2).length) / cs.length;
    const area = cs.reduce((a, c) => a + (c.R - c.L + 1) * (c.bottom - c.top) + (c.low - c.high), 0), cover = Math.min(1, 1.6 * area / (mass + 1));
    const quality = cover * m.purity ** 2 * fill * smooth * Math.min(1, 0.4 + both * 3) * Math.min(1, cs.length / 12) * Math.sqrt(cs.length * (mass + 1));
    yield { quality, rank: quality * smooth ** 2, cover, fill, smooth, cs, grid, band: activeBand, pair, edges: rims, shared, up: e1 <= e2 ? 1 : 2, sureUp: Math.abs(e1 - e2) > 1, drop: m.drop };
  }
}

/** Giá mở, giá đóng không cho biết màu nào là tăng (nến gần như phẳng): theo thói quen xanh tăng, đỏ giảm.
 * @param {Pick<ReadingCandidate, 'pair' | 'up'>} reading @returns {1 | 2} */
function habit({ pair, up }) {
  const red = pair.map(c => { const h = hue(c); return chroma(c) > 45 && (h < 45 || h > 315); });
  return red[0] === red[1] ? up : red[0] ? 2 : 1;
}

/** Những cây là cột của ô khối lượng: gần hết nến, hay gần hết nến của một màu, cùng đứng trên một hàng mà cây nào cao một kiểu. Chart đi ngang cũng chung một hàng, nhưng nến thấp như nhau.
 * @param {readonly FittedCandle[]} cs */
function columns(cs) {
  return [cs, cs.filter(c => c.k === 1), cs.filter(c => c.k === 2)].find(some => {
    const n = some.length, foot = median(some.map(c => c.low)), tall = some.map(c => c.low - c.high).sort((a, b) => a - b);
    return n >= 4 && some.filter(c => Math.abs(c.low - foot) < 2).length > n * 0.8 && /** @type {number} */ (tall[(3 * n) >> 2]) - /** @type {number} */ (tall[n >> 2]) > 6;
  });
}
/** Những "nến" này là lát cắt của vài nến rất rộng: quá nửa giống hệt nến đứng ngay trước, cả màu lẫn hai mép thân. @param {readonly FittedCandle[]} cs @param {number} bw */
const slices = (cs, bw) => cs.filter((c, i) => { const p = cs[i - 1]; return p && p.k === c.k && c.bottom - c.top > bw && Math.abs(c.top - p.top) < 2 && Math.abs(c.bottom - p.bottom) < 2; }).length > (cs.length - 1) / 2;

/** Những "nến" này là một dòng chữ số hay một hàng gạch: gần hết chung một đỉnh, một đáy. Hay là ô màu, như lịch lãi lỗ, bản đồ nhiệt: hầu như không cây nào có râu.
 * Chart đi ngang thì nến chỉ cao vài điểm, cây nào cũng như cây nào mà vẫn là nến. @param {readonly FittedCandle[]} cs @param {boolean} bare nến chỉ còn là vạch thì không biết đâu là râu */
function boxes(cs, bare) {
  const top = median(cs.map(c => c.high)), foot = median(cs.map(c => c.low)), level = cs.filter(c => Math.abs(c.high - top) <= 1 && Math.abs(c.low - foot) <= 1).length;
  return level === cs.length || (height(cs) >= 5 && ((cs.length >= 8 && level >= cs.length * 0.6) || (!bare && cs.filter(c => c.top - c.high <= 1 && c.low - c.bottom <= 1).length >= cs.length * 0.8)));
}

/** Dãy này phần lớn là chính những hình đã bị kết luận là cột, là ô: đổi sang cặp màu khác thì chúng vẫn không phải nến. @param {readonly FittedCandle[]} cs @param {readonly FittedCandle[]} bars */
function again(cs, bars) {
  let same = 0, all = 0;
  for (const c of cs) { all += Math.max(0, c.score); if (bars.some(b => Math.abs(b.x - c.x) <= 3 && Math.abs(b.high - c.high) <= 3 && Math.abs(b.low - c.low) <= 3)) same += Math.max(0, c.score); }
  return same > all / 2;
}

/** Các nến nối liền nhau tới đâu: 1 là cây nào cũng mở đúng giá đóng của cây trước, 0 là cây nào cũng hở xa. tall: một nến thường cao bao nhiêu.
 * @param {readonly FittedCandle[]} cs @param {1 | 2} up @param {number} tall */
function joined(cs, up, tall) {
  const far = Math.max(4, tall * 0.3);
  return cs.slice(1).reduce((s, c, i) => s + Math.max(0, 1 - Math.abs(edges(c, up)[0] - edges(/** @type {FittedCandle} */ (cs[i]), up)[1]) / far), 0) / Math.max(1, cs.length - 1);
}
/** Một nến thường cao bao nhiêu. @param {readonly FittedCandle[]} cs */
const height = cs => median(cs.map(c => c.low - c.high));
/** Bao nhiêu cây đứng sau chỗ cắt trục giá chắc chắn là nến, không phải số và nhãn của trục. Nhãn giá không có râu và nằm vắt ngang giá đóng của cây cuối cùng, còn nến thì bắt đầu từ đó.
 * @param {readonly FittedCandle[]} cs cây đầu tiên là cây cuối cùng trước chỗ cắt @param {1 | 2} up @param {number} tall */
function proven(cs, up, tall) {
  const tag = cs.findIndex((c, i) => {
    const p = cs[i - 1], at = p ? edges(p, up)[1] : 0, body = c.bottom - c.top;
    return p && c.low - c.high - body < 3 && Math.min(at - c.top, c.bottom - at) > Math.max(2, body * 0.2);
  });
  return Math.max(0, (tag === -1 ? cs : cs.slice(0, tag)).findLastIndex((c, i) => i && c.sure && cs.slice(1, i + 1).filter(q => q.sure).length / i + joined(cs.slice(0, i + 1), up, tall) >= FURTHER));
}
/** Bao nhiêu cây đứng trước nhãn giá hiện tại, khi nhãn dính liền dãy nến. Nhãn không có râu, nằm cân đối quanh đúng giá đóng của cây cuối cùng, và sau nó chỉ còn chữ trong nhãn;
 * nến thì mở ở giá đóng đó nên không bao giờ như vậy. Vạch giá đứt đoạn chạy tới nhãn cũng không phải nến. @param {readonly FittedCandle[]} cs @param {1 | 2} up @param {number} thick nét râu dày mấy cột */
function untagged(cs, up, thick) {
  /** cây cuối cùng trước cây thứ i mà không phải là vạch @param {number} i */
  const before = i => Math.max(0, cs.slice(0, i).findLastIndex(c => c.low - c.high > 3));
  const tag = cs.findIndex((c, i) => {
    const body = c.bottom - c.top, p = cs[before(i)]; if (!i || !p || body < 10 * thick || c.low - c.high - body >= 3) return false;
    return Math.abs((c.top + c.bottom) / 2 - edges(p, up)[1]) <= Math.max(1.5, body * 0.08) && cs.slice(i).every(t => t.high >= c.high - body / 2 && t.low <= c.low + body / 2);
  });
  return tag === -1 ? cs.length : before(tag) + 1;
}

/** colors (tuỳ chọn): [[r,g,b],[r,g,b]] do người dùng chỉ, màu tăng trước.
 * @param {ImagePixels} img @param {CropRect | null} [crop] @param {ColorPair | null} [colors] @returns {ReadChartResult} */
export function readChart(img, crop, colors) {
  const all = flat(view(img, crop)), seen = search(all, colors), free = untint(all, seen), clean = blot(free ?? all, seen) ?? free; if (!clean) return seen;
  // Trên chart có thứ người dùng kẻ thêm: gỡ mảng tô, che nhãn và vạch đứng đi rồi đọc lại. Đọc lại mà không ra, hay ít nến hơn hẳn, thì lấy bản đọc lần một.
  try { const redo = search(clean, colors); return redo.candles.length < seen.candles.length * 0.8 ? seen : redo; } catch (e) { if (!(e instanceof ReadError)) throw e; return seen; }
}
/** Tìm chỗ trục giá bắt đầu rồi đọc phần bên trái nó. @param {ReaderView} all @param {ColorPair | null | undefined} colors @returns {ReadChartResult} */
function search(all, colors) {
  const ground = (/** @type {PaletteEntry} */ (palette(all)[0])).c;
  // Vùng khoanh hẹp thì một vạch lưới dọc, hay quãng nến che hết lưới, trông y như chỗ trục giá bắt đầu; ảnh chụp cả màn hình điện thoại thì nút Bán trông y như nhãn giá.
  // Nên đọc xong thì ngó sang phần bị cắt: dãy nến còn chạy tiếp ở đó thì đã cắt nhầm, tìm lại trục giá ở phía sau cây cuối cùng vừa thấy rồi đọc lại.
  let at = axis(all, ground), cuts = [...new Set([at, all.w])]; // những chỗ cắt sẽ lần lượt thử: ở trục giá, rồi không cắt gì
  /** @type {ReadChartResult | null} */ let known = null;
  /** @type {ReadError | null} */ let why = null;
  for (let left = 8; left && cuts.length; left--) { // ảnh nguyên gần như luôn xong ngay lần đầu, vùng khoanh nhiều nhất từng thấy 4 lần; quá 8 thì thôi, kẻo ảnh lạ mỗi lần thêm một cây thì đọc mãi
    const right = /** @type {number} */ (cuts.shift());
    try {
      if (right < 20) throw new ReadError('Vùng chọn quá nhỏ.');
      const { seen, to } = right < all.w ? read({ ...all, w: right, d: cut(all.d, all.w, 0, 0, right, all.h) }, colors, at, all) : read(all, colors, at);
      if (known && seen.candles.length <= known.candles.length) continue; // dời chỗ cắt mà không thêm được nến nào
      if (!to) return seen;
      known = seen; at = to; cuts = [...new Set([axis(all, ground, to), to])]; // không thấy trục giá nào nữa mà đọc cả vùng cũng không thêm gì, như khi mép vùng cắt ngang một cây, thì cắt ngay sau cây vừa thấy
    } catch (e) {
      if (!(e instanceof ReadError)) throw e;
      why ??= e;
    }
  }
  if (known) return known;
  throw why ?? new ReadError('Vùng chọn quá nhỏ.');
}

/** Đọc một vùng đã bỏ trục giá. at: chỗ trục giá bắt đầu; cây nào đứng sau chỗ đó thì phải chắc chắn là nến mới giữ. uncut: vùng ấy khi chưa cắt.
 * to: dãy nến còn chạy tới cột nào của uncut, 0 là không còn cây nào ở phần bị cắt. @param {ReaderView} v @param {ColorPair | null | undefined} colors @param {number} at @param {ReaderView} [uncut]
 * @returns {{ seen: ReadChartResult, to: number }} */
function read(v, colors, at, uncut) {
  const pal = palette(v), mainBg = pal[0];
  if (!mainBg || mainBg.n < 0.25 * v.w * v.h) throw new ReadError('Ảnh này không giống ảnh chụp màn hình chart: không có nền một màu. Hãy khoanh sát phần nến, hoặc chọn ảnh khác.'); // ảnh chart thật: nền chiếm ít nhất 77%
  const m = spots(v, mainBg.c), found = colorPairs(pal, v.d, m), { bg, vivid } = found;
  if (colors) {
    const why = checkColorPair(colors, bg);
    if (why) throw new ReadError(COLOR_ERR[why]);
  }
  /** @type {PairGuess[]} */
  const tries = colors ? [{ pair: colors, edges: [null, null], shared: false }] : found.pairs;
  if (!tries.length) throw new ReadError('Không thấy hai màu nến trong ảnh. Hãy khoanh sát phần nến, hoặc tự chỉ màu nến.');
  /** @type {ReadingCandidate[]} */ const all = []; let top = 0;
  for (const cand of tries) for (const r of readings(m, v, bg, cand, vivid, top * WORTH)) { all.push(r); top = Math.max(top, r.rank); }
  all.sort((a, b) => b.rank - a.rank);
  /** @param {ReadingCandidate} r */
  const sound = r => r.cs.length >= 3 && r.fill >= 0.6 && r.smooth >= 0.15 && r.cover >= 0.3;
  // Cùng một nhịp mà khác cặp màu (đường MA hay cột khối lượng cũng có màu): đo hẳn từng cách, cách nào giải thích được nhiều mực nhất là đúng.
  // Thêm một màu thì lúc nào cũng giải thích thêm được chút ít, nên mỗi màu phải trả giá.
  /** @param {ReadingCandidate} lead cách đọc tốt nhất ở nhịp này @returns {Measured | null} */
  const measure = lead => {
    const same = all.filter(r => r.quality >= lead.quality * WORTH && Math.abs(r.grid.p / lead.grid.p - 1) < 0.01 && sound(r));
    /** @type {Measured[]} */ const seen = [];
    /** @type {(readonly FittedCandle[])[]} */ const bars = []; // những cây đo xong thì hoá ra là cột, là ô màu
    for (const r of same) {
      if (same.find(x => x.pair === r.pair) !== r) continue;
      if (colors) r.up = 1; else if (!r.sureUp) r.up = habit(r);
      let got = fit(v, found, r); const other = r.up === 1 ? 2 : 1;
      // Bản đọc thô còn sai vài nến nên có khi hiểu ngược màu tăng, màu giảm. Đo kỹ rồi thì hỏi lại: hiểu theo chiều nào thì nến nối liền nhau hơn.
      if (!colors && !got.bare && continuity(got.cs, other) < continuity(got.cs, r.up) - 1) { r.up = other; got = fit(v, found, r); }
      const { cs, bare, ev } = got, [head] = cs; if (!head || cs.length < 3 || head.x > at || slices(cs, r.grid.bw)) continue; // cây đầu đã đứng sau chỗ trục giá bắt đầu thì cả dãy là số trên trục
      const no = colors ? null : boxes(cs, bare) ? cs : columns(cs); if (no) { bars.push(no); continue; } // người dùng đã tự chỉ màu thì chắc chắn là nến
      const tints = new Set([...r.pair, ...r.edges ?? []].map(String)).size, sum = cs.reduce((s, c) => s + c.score, 0) * (1 - 0.025 * tints);
      seen.push({ r, cs, bare, ev, sum, clear: cs.filter(c => c.sure).length / cs.length, joined: joined(cs, r.up, height(cs)) });
    }
    /** Các cặp màu thường sát nút nhau. Dãy nến rời rạc thì bị trừ điểm, vì đã lấy nhầm màu nhạt của cột khối lượng hay một nút bấm; nối tới 0,9 là liền rồi. @param {Measured} one */
    const points = one => one.sum * (0.6 + Math.min(0.9, one.joined));
    return seen.filter(one => !bars.some(no => again(one.cs, no))).reduce((/** @type {Measured | null} */ a, b) => !a || points(b) > points(a) ? b : a, null);
  };
  // Hầu hết ảnh dừng ngay ở nhịp đầu tiên. Nhịp đó không đáng tin thì có thể đã lấy nhầm chữ, hay lát cắt của một nến rất rộng: hỏi thêm vài nhịp nữa rồi chọn cách đọc giải thích được nhiều mực nhất
  // mà nến vẫn rõ và nối nhau. Nến mảnh như vạch thì không biết giá mở, giá đóng, nên chỉ dùng khi không còn cách nào khác.
  /** @type {Measured | null} */ let best = null;
  /** @type {Measured | null} */ let thin = null;
  /** @type {number[]} */ const tried = [];
  /** @param {Measured} one */
  const worth = one => one.sum * one.clear * (one.joined + 0.2);
  for (const r of all) {
    if (r.rank < 1 || tried.length >= PITCHES) break;
    if (!sound(r) || tried.some(p => Math.abs(r.grid.p / p - 1) < 0.01)) continue;
    tried.push(r.grid.p);
    const one = measure(r); if (!one) continue;
    const first = tried.length === 1, trust = one.clear + one.joined;
    if (one.bare) { if (first && one.clear >= 0.4 && (r.rank >= 3 || r.cs.length >= 15)) thin = one; continue; }
    if (first && r.cs.length >= 5 && trust >= SURE) { best = one; break; }
    if (one.cs.length >= 3 && trust >= (r.rank < HIGH ? LEAST : 1) && (!best || worth(one) > worth(best))) best = one;
  }
  best ??= thin;
  if (!best) throw new ReadError('Không đọc được dãy nến đều nhau. Hãy khoanh sát phần nến, dùng ảnh rõ hơn, hoặc tự chỉ màu nến.');
  const { r: picked, bare } = best, { pair, grid } = picked, tall = height(best.cs); let { cs } = best, to = 0;
  if (bare) { if (!colors) picked.up = rising(cs); cs = guess(cs, picked.up); } else {
    const more = uncut ? further(uncut, found, best) : [], end = proven(more, picked.up, tall), last = cs.findLastIndex(c => c.x < at);
    if (end) to = Math.ceil(/** @type {FittedCandle} */ (more[end]).x + grid.p / 2) + 1;
    if (last >= 2) cs = cs.slice(0, last + 1 + proven(cs.slice(last), picked.up, tall));
    cs = cs.slice(0, untagged(cs, picked.up, best.ev.paint.thick));
  }
  const candles = cs.map(c => { const [open, close] = edges(c, picked.up); return { x: c.x + v.x, o: -open - v.y, h: -c.high - v.y, l: -c.low - v.y, c: -close - v.y, guess: !c.sure, score: c.score }; });
  return { seen: { candles, pitch: grid.p, width: grid.bw, colors: { bg, up: /** @type {RgbTuple} */ (pair[picked.up - 1]), down: /** @type {RgbTuple} */ (pair[2 - picked.up]) }, warnings: bare ? [BARE] : [] }, to };
}
