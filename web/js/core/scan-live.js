// Phần nến thật của con AI: hiểu câu hỏi nhắc đồng và khung nào, và dựng câu trả lời chọn 0/1 từ bộ 100 bài kiểm định.
// Chọn 0/1 là thống kê theo bộ bài chứ không phải lời khuyên (Luật 4): có lựa chọn thì ngay cạnh phải có số bài đạt và tỉ lệ đúng đã đo.
import { BIT_RECORD } from './bits/record.js';
import { BIT_FRAMES, BIT_SPAN } from './bits/span.js';

/** Bỏ dấu tiếng Việt, giữ chữ hoa. @param {string} s */
export const plain = s => s.normalize('NFD').replaceAll(/[\u0300-\u036f]/g, '').replaceAll('đ', 'd').replaceAll('Đ', 'D').trim();

/** Hỏi về 0/1 hay bộ bài kiểm định, trên câu đã bỏ dấu và viết thường. */
export const ASKS_BITS = /\b[01]\s*(?:\/|-|hay|hoac|va)\s*[01]\b|chon [01]\b|kiem dinh|ngau nhien|dong xu|\bxor\b|nhi phan|bai dat|\b(?:72|100) bai|t[iy] le dung|cham (?:theo )?nhom|dong bo|(?:nen|cay) (?:ke )?(?:tiep|toi\b|sap toi|sau\b(?! (?:khi|do)))/;
const ASKS_LIVE = /nen that|truc tiep|thoi gian thuc|real[ -]?time|\blive\b/;
const ASKS_PRICE = /\bgia (?:hien tai|hien gio|bay gio|luc nay|bao nhieu|dang)/;
const ASKS_PHOTO = /ảnh|(?:chart|biểu đồ|hình)\s+(?:này|trên|vừa|đã)/iu;
const FILLER = /\b(?:khung|nen|xem|chay|cham|sang|chuyen|thu|cho)\b/g;

/** @type {Readonly<Record<string, string>>} */
const ALIAS = { BTC: 'bit ?coin', ETH: 'ether(?:eum)?', BNB: 'binance ?coin', SOL: 'solana', LINK: 'chain ?link' };
const PAIRED = /\b([a-z]{2,8})\/?usdt?\b/i;
const WELL_KNOWN = /\b(doge|xrp|ada|trx|avax|shib|ltc|bch|pepe|aave)\b/i;

const UNIT = 'phut|ph|p|min|m|gio|tieng|h|ngay|d|tuan|w|thang';
/** @type {Readonly<Record<string, string>>} */
const UNIT_OF = { phut: 'm', ph: 'm', p: 'm', min: 'm', m: 'm', gio: 'h', tieng: 'h', h: 'h', ngay: 'd', d: 'd', tuan: 'w', w: 'w', thang: 'M' };
const FRAME = new RegExp(`\\b(\\d{1,2})\\s*(${UNIT})\\b|\\b([mhdw])(\\d{1,2})\\b|\\bkhung\\s+(\\d{1,2})\\b(?!\\s*(?:${UNIT})\\b)`, 'gi');
const TICKER = new RegExp(`\\b(?!XOR\\b|KHUNG\\b|NEN\\b)([A-Z]{3,5})\\s+(?:\\d{1,2}\\s*(?:${UNIT})|[mhdwMHDW]\\d{1,2})\\b`);
/** @type {Readonly<Record<string, string>>} */
const SPOKEN = { 'một': '1', 'hai': '2', 'ba': '3', 'bốn': '4', 'năm': '5', 'sáu': '6', 'tám': '8', 'mười hai': '12', 'mười lăm': '15', 'ba mươi': '30' };
const SPOKEN_COUNT = /(?:mười lăm|mười hai|ba mươi|một|hai|ba|bốn|năm|sáu|tám)(?=\s+(?:phút|giờ|tiếng|ngày|tuần|tháng))/giu;

/** @param {string} text @param {readonly string[]} frames */
function frameIn(text, frames) {
  for (const [, n, unit = '', letter = '', k, bare] of text.matchAll(FRAME)) {
    const tf = `${n ?? k ?? bare ?? ''}${unit === 'M' && n === '1' ? 'M' : UNIT_OF[(unit || letter || 'm').toLowerCase()] ?? ''}`;
    if (frames.includes(tf)) return tf;
  }
  return null;
}
/** Đồng được nhắc trước nhất. "link" viết thường thường là đường dẫn, nên chỉ tính khi câu còn dấu hiệu khác. @param {string} text @param {readonly string[]} assets @param {boolean} sure */
function assetIn(text, assets, sure) {
  /** @type {string | null} */ let found = null;
  let first = Infinity;
  for (const asset of assets) {
    const hit = new RegExp(`\\b(?:${asset}${ALIAS[asset] ? `|${ALIAS[asset]}` : ''})(?:\\s*/?\\s*usdt?)?\\b`, 'i').exec(text);
    if (!hit || hit.index >= first || (!sure && /^link$/i.test(hit[0]) && hit[0] !== asset)) continue;
    found = asset; first = hit.index;
  }
  return found;
}

/** Câu hỏi này cần dãy nến thật nào; null là cứ trả lời trên thứ đang xem. @param {string} question @param {ScanMarket} market @returns {ScanTarget} */
export function readMarket(question, { assets, frames, asset, tf, live, photo }) {
  const said = question.normalize('NFC');
  const text = plain(said.replaceAll(/nửa\s+(?:giờ|tiếng)/giu, '30 phút').replaceAll(SPOKEN_COUNT, m => SPOKEN[m.toLowerCase()] ?? m)), low = text.toLowerCase();
  if (photo && ASKS_PHOTO.test(said)) return live ? { photo: true } : null;
  const frame = frameIn(text, frames), bits = ASKS_BITS.test(low);
  const named = assetIn(text, assets, frame !== null || bits || low === 'link');
  if (named) return { asset: named, tf: frame ?? tf };
  const missing = (PAIRED.exec(text) ?? WELL_KNOWN.exec(text) ?? TICKER.exec(text))?.[1];
  if (missing) return { missing: missing.toUpperCase() };
  if (ASKS_LIVE.test(low)) return { asset, tf: frame ?? tf };
  if (live) return frame && frame !== tf ? { asset, tf: frame } : null;
  const only = frame !== null && !low.replaceAll(FRAME, '').replaceAll(FILLER, '').trim();
  return only || (!photo && (frame !== null || bits || ASKS_PRICE.test(low))) ? { asset, tf: frame ?? tf } : null;
}

/** @param {number} v @param {number} [places] */
const dec = (v, places = 1) => v.toFixed(places).replace('.', ',');
/** @param {number} n */
const int = n => String(n).replaceAll(/\B(?=(?:\d{3})+$)/g, '.');
/** Hai số khác nhau thì phải nhìn ra là khác nhau. @param {number} a @param {number} b */
function apart(a, b) {
  const places = [1, 2].find(k => dec(a, k) !== dec(b, k)) ?? 3;
  return [dec(a, places), dec(b, places)];
}

const Z95 = 1.959964;
/** Tỉ lệ đúng của cách chọn này trên nến thật, kèm khoảng Wilson 95%. @param {ScanLive} live */
function measured({ asset, tf, name }) {
  const got = BIT_RECORD[`${asset}/${tf}`];
  if (!got) return null;
  const { right, total } = got, p = right / total, k = Z95 * Z95 / total;
  const mid = (p + k / 2) / (1 + k), half = Z95 * Math.sqrt(p * (1 - p) / total + k / (4 * total)) / (1 + k);
  const against = mid - half > 0.5 ? 'hơn' : mid + half < 0.5 ? 'kém' : 'ngang';
  return {
    rate: `${dec(100 * p)}%`,
    line: `Cách chọn này đã đo trên nến thật ${name} năm 2025–2026: đúng ${dec(100 * p)}% trong ${int(total)} lần (khoảng ${dec(100 * (mid - half))}–${dec(100 * (mid + half))}%), ${against} tung đồng xu.`,
  };
}
/** Câu về tỉ lệ đúng đã đo; khung chưa đo thì nói là chưa đo. @param {ScanLive} live */
export const measuredLine = live => measured(live)?.line ?? 'Chọn 0/1 chỉ chạy ở khung 5 và 15 phút, hai khung đã đo mức đạt của bộ 100 bài.';
/** Số bài đạt và tỉ lệ đúng đã đo, đi kèm mọi câu trả lời trên nến thật. @param {ScanLive} live @returns {ScanMetric[]} */
export function liveMetrics(live) {
  const rate = measured(live)?.rate;
  return [...(live.bits ? [{ label: 'Đạt', value: `${live.bits.now.pass}/100` }] : []), ...(rate ? [{ label: 'Đúng đã đo', value: rate }] : [])];
}
/** @param {ScanLive} live */
export const liveLine = ({ bits }) => (bits ? `đạt ${bits.now.pass}/100 bài${bits.choice ? `, chọn ${bits.choice.bit}` : ''}` : 'chưa chấm');

/** Bài chỉ nhánh này đạt. @param {number} bit @param {BitGrade} mine @param {BitGrade} other @param {readonly BitTest[]} tests */
function onlyHere(bit, mine, other, tests) {
  const own = tests.filter(({ id }) => other.fails.includes(id) && !mine.fails.includes(id)).sort((a, b) => a.id - b.id), rest = own.length - 3;
  return own.length ? [`Bài chỉ đạt khi thêm ${bit}: ${own.slice(0, 3).map(({ id, name }) => `#${id} ${name}`).join('; ')}${rest > 0 ? ` và ${rest} bài nữa` : ''}.`] : [];
}

/** @param {ScanLive} live */
function decision({ tf, name, at: opens, old, have, bits }) {
  if (!BIT_FRAMES.includes(tf)) return `Bộ 100 bài mới đo mức đạt ở khung 5 và 15 phút, nên nến ${name} không chấm và không chọn 0/1.`;
  if (old) return `Giá ${name} dừng từ ${old}, nên chưa chọn 0/1 cho tới khi có giá mới.`;
  if (!bits) return `Mới có ${int(have)} nến có màu, bộ 100 bài cần đủ ${BIT_SPAN}, nên chưa chọn 0/1.`;
  const { up, down, choice } = bits, both = `thêm 1 chuỗi đạt ${up.pass}/100 bài, thêm 0 đạt ${down.pass}/100`;
  if (!choice) return `Hai nhánh cho kết quả y hệt nhau (${both}), nên chưa chọn 0/1 cho nến ${name} mở lúc ${opens}.`;
  const { bit, by } = choice, [one, zero] = apart(up.score, down.score);
  const why = by === 'score' ? `Điểm theo nhóm: thêm 1 được ${one}, thêm 0 được ${zero}.` : `Hai nhánh bằng điểm theo nhóm (${one}), các bài nghiêng về ${bit} nhiều hơn.`;
  return `Chọn ${bit} (nến ${bit ? 'tăng' : 'giảm'}) cho nến ${name} mở lúc ${opens}: ${both}. ${why}`;
}

/** Thẻ 0/1. @param {ScanLive} live @returns {Pick<ScanReply, 'answer' | 'bullets' | 'steps' | 'metrics' | 'suggestions' | 'table'>} */
export function weighReply(live) {
  const { name, bits, tally, more } = live, source = `nến ${name} đã đóng, lấy thẳng từ Binance kèm khối lượng`;
  const suggestions = [...more, 'Mẫu hình nến', 'Cấu trúc đỉnh đáy'];
  const mine = tally.total ? [`Từ lúc bạn mở ${name}: đúng ${tally.right}/${tally.total} lần chọn.`] : [];
  if (!bits) return { answer: decision(live), bullets: [...(measured(live) ? [measuredLine(live)] : []), ...mine], steps: [{ title: '1. Nến', detail: source }], metrics: liveMetrics(live), suggestions, table: null };
  const { groups, now, up, down } = bits, all = [now, up, down], tests = groups.flatMap(g => g.tests), [pass, ...rest] = liveMetrics(live);
  const split = [...onlyHere(1, up, down, tests), ...onlyHere(0, down, up, tests)];
  return {
    answer: decision(live),
    bullets: [measuredLine(live), ...(split.length ? split : ['Hai nhánh đạt đúng những bài như nhau.']), ...mine],
    steps: [
      { title: '1. Nến', detail: `${BIT_SPAN} nến có màu gần nhất trong các ${source}` },
      { title: '2. Hai nhánh', detail: 'nối vào cùng chuỗi đó một nến tăng (1), rồi một nến giảm (0), cỡ bằng trung bình 14 nến cuối' },
      { title: '3. Chấm', detail: `100 bài, mỗi bài đồng xu công bằng chỉ rớt khoảng 5%; lúc này rớt ${now.fails.length ? now.fails.map(id => `#${id}`).join(', ') : 'không bài nào'}` },
      { title: '4. Chọn', detail: 'nhánh có trung bình tỉ lệ đạt của các nhóm cao hơn; bằng điểm thì theo phía được nhiều bài nghiêng về' },
    ],
    metrics: [...(pass ? [pass] : []), { label: 'Thêm 1', value: `${up.pass}/100` }, { label: 'Thêm 0', value: `${down.pass}/100` }, ...rest],
    suggestions,
    table: {
      title: `Chấm theo ${groups.length} nhóm`,
      head: ['Nhóm', 'Lúc này', 'Thêm 1', 'Thêm 0'],
      rows: [
        ...groups.map((g, i) => [g.name].concat(all.map(x => `${x.groups[i] ?? 0}/${g.tests.length}`))),
        ['Số bài đạt', ...all.map(x => `${x.pass}/100`)],
        ['Điểm theo nhóm', ...all.map(x => dec(x.score))],
      ],
    },
  };
}
