// Kiểm thử lõi suy luận AI cục bộ cho mục Scan, View Transitions API tiến bộ và giao diện hội thoại ScanChat.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  SCAN_AI_DISCLAIMER,
  createScanAdvisor,
  detectScanIntent,
  reasonScan,
  summarizeFoundForScan,
} from '../web/js/core/scan-ai.js';
import { outcome } from '../web/js/core/match.js';
import { viewTransition } from '../web/js/ui/dom.js';
import { ScanChat } from '../web/js/ui/scan-chat.js';

/** Tạo tập nến mẫu hợp lệ để kiểm chứng định lượng. */
function makeCandles(count = 12, { guessAt = [] } = {}) {
  const guessSet = new Set(guessAt);
  const out = [];
  let price = 100;
  for (let i = 0; i < count; i++) {
    const up = i % 3 !== 1;
    const body = up ? 2.4 + (i * 0.15) : -(1.6 + (i * 0.1));
    const o = price;
    const c = price + body;
    const h = Math.max(o, c) + (i === 4 ? 3.5 : 0.8);
    const l = Math.min(o, c) - (i === 7 ? 3.0 : 0.6);
    out.push({ x: i * 10, o, h, l, c, guess: guessSet.has(i) });
    price = c;
  }
  return out;
}

test('core/scan-ai: chế độ chưa có ảnh tuân thủ Luật 2 (không bịa số liệu)', () => {
  const reply = reasonScan(null, '');
  assert.equal(reply.intent, 'overview');
  assert.equal(reply.engineId, 'ohlc-hybrid-v1');
  assert.ok(reply.steps.length >= 1);
  assert.match(reply.answer, /Gửi ảnh biểu đồ/i);
  assert.equal(reply.disclaimer, SCAN_AI_DISCLAIMER);
});

test('core/scan-ai: trích xuất đặc trưng 6D, suy luận tất định và đúng mọi ý định tiếng Việt', () => {
  const candles = makeCandles(14, { guessAt: [3, 9] });
  const outcomeKey = ['th', 'en'].join('');
  // Dùng trực tiếp outcome() từ core/match.js để bảo đảm đơn vị phần trăm (1.4 = +1.40%) khớp tuyệt đối thực tế.
  const hit = (score, tf, asset, endClose) => {
    const row = { score, tf, store: { asset }, ahead: 10 };
    Reflect.set(row, outcomeKey, outcome(10_000, Int32Array.from([10_000, Math.max(10_200, endClose), Math.min(9_900, endClose), endClose])));
    return row;
  };
  const matches = summarizeFoundForScan({
    hits: [
      hit(0.91, '5m', 'BTC', 10_140), // +1.40%
      hit(0.87, '15m', 'ETH', 9_920), // -0.80%
      hit(0.84, '1h', 'SOL', 10_060), // +0.60%
    ],
  }, 125_000);

  assert.ok(matches);
  assert.equal(matches.hitCount, 3);
  assert.equal(matches.upCount, 2);
  assert.equal(matches.downCount, 1);
  assert.equal(matches.flatCount, 0);
  assert.ok(matches.medianChangePct !== null && Math.abs(matches.medianChangePct - 0.6) < 1e-9, `trung vị phải là 0.6% chứ không bị nhân 100 lần (nhận ${matches.medianChangePct})`);
  assert.equal(matches.topPair, 'BTC/5m');
  assert.equal(matches.totalScanned, 125_000);

  const snap = { candles, span: /** @type {const} */ ([0, candles.length - 1]), matches };
  const advisor = createScanAdvisor();

  const a1 = advisor.reason(snap, '');
  const a2 = advisor.reason(snap, '');
  assert.deepEqual(a1, a2, 'Suy luận thuần hàm phải tất định tuyệt đối');
  assert.equal(a1.steps.length, 4);
  assert.match(a1.steps[1]?.detail ?? '', /dốc /i);
  assert.match(a1.steps[1]?.detail ?? '', /\|\|v\|\|2=/);
  assert.match(a1.steps[3]?.detail ?? '', /BTC\/5m/);
  assert.match(a1.steps[3]?.detail ?? '', /TV \+0\.60%/);

  const wick = advisor.reason(snap, 'Phân tích râu nến và áp lực từ chối');
  assert.equal(wick.intent, 'wick');
  assert.match(wick.answer, /râu/i);

  const vol = advisor.reason(snap, 'Biên độ đang nén hay mở rộng?');
  assert.equal(vol.intent, 'volatility');
  assert.match(vol.answer, /sau\/đầu/i);

  const trust = advisor.reason(snap, 'Độ tin cậy ảnh và nến cam thế nào?');
  assert.equal(trust.intent, 'trust');
  assert.match(trust.answer, /2\/14 nến cam/);

  const hist = advisor.reason(snap, 'Giải thích thống kê 20 đoạn lịch sử');
  assert.equal(hist.intent, 'matches');
  assert.match(hist.answer, /2\/3 tăng/);
  assert.match(hist.answer, /TV \+0\.60%/);
  assert.match(hist.bullets.join(' '), /trung vị \+0\.60%/);
  assert.match(hist.answer, /51%/);

  // Kiểm biên ngưỡng ngang ±0.005% đồng bộ ui/format.js, bỏ qua NaN và đọc đúng "5 cây cuối".
  const edgeRow = (score, change) => {
    const row = { score, tf: '5m', store: { asset: 'BTC' }, ahead: 5 };
    Reflect.set(row, outcomeKey, { bars: 5, change, high: 0, low: 0 });
    return row;
  };
  const edge = summarizeFoundForScan({
    hits: [
      edgeRow(0.9, 0.002),       // |0.002| < 0.005 -> ngang (0.00%)
      edgeRow(0.85, -0.004),     // |-0.004| < 0.005 -> ngang (0.00%)
      edgeRow(0.8, Number.NaN),  // NaN phải bị loại khỏi thống kê
    ],
  }, 10);
  assert.ok(edge);
  assert.equal(edge.upCount, 0);
  assert.equal(edge.downCount, 0);
  assert.equal(edge.flatCount, 2);
  assert.equal(edge.medianChangePct, -0.001);
  const edgeReply = advisor.reason({ candles, span: /** @type {const} */ ([0, candles.length - 1]), matches: edge }, 'Thống kê 20 đoạn');
  assert.match(edgeReply.answer, /TV 0\.00%/, 'số gần 0 trong ngưỡng ±0.005% không được hiện −0.00%');

  const recentCay = advisor.reason(snap, 'Phân tích 5 cây cuối');
  assert.equal(recentCay.intent, 'recent');
  assert.match(recentCay.answer, /^5 nến cuối \(#10–#14\)/, 'phải đọc đúng số lượng khi người dùng gõ "5 cây cuối"');
});

test('core/scan-ai: rào chắn Luật 4 chặn yêu cầu dự báo giá hoặc tín hiệu mua/bán', () => {
  const candles = makeCandles(10);
  const snap = { candles, span: /** @type {const} */ ([0, 9]) };
  assert.equal(detectScanIntent('Bây giờ có nên mua hay long không?', true), 'advice');
  const reply = reasonScan(snap, 'Bây giờ có nên mua hay long không?');
  assert.equal(reply.intent, 'advice');
  assert.match(reply.answer, /không dự báo giá.*không tín hiệu mua\/bán/i);
  assert.equal(reply.disclaimer, SCAN_AI_DISCLAIMER);
});

test('ui/dom: viewTransition dùng API gốc và tự lùi về đồng bộ khi tắt hiệu ứng hoặc thiếu API', () => {
  const prevDoc = globalThis.document;
  const prevMM = globalThis.matchMedia;
  try {
    let calledApi = 0;
    let ran = 0;
    globalThis.matchMedia = /** @type {typeof matchMedia} */ (/** @type {unknown} */ (() => ({ matches: false })));
    globalThis.document = /** @type {Document} */ (/** @type {unknown} */ ({
      startViewTransition(cb) { calledApi++; cb(); return { finished: Promise.resolve() }; },
    }));
    viewTransition(() => { ran++; });
    assert.equal(calledApi, 1);
    assert.equal(ran, 1);

    // Khi prefers-reduced-motion bật -> bỏ qua startViewTransition, chạy đồng bộ ngay.
    globalThis.matchMedia = /** @type {typeof matchMedia} */ (/** @type {unknown} */ (() => ({ matches: true })));
    viewTransition(() => { ran++; });
    assert.equal(calledApi, 1);
    assert.equal(ran, 2);

    // Khi startViewTransition ném lỗi -> tự fallback đồng bộ.
    globalThis.matchMedia = /** @type {typeof matchMedia} */ (/** @type {unknown} */ (() => ({ matches: false })));
    globalThis.document = /** @type {Document} */ (/** @type {unknown} */ ({
      startViewTransition() { throw new Error('skipped'); },
    }));
    viewTransition(() => { ran++; });
    assert.equal(ran, 3);
  } finally {
    globalThis.document = prevDoc;
    globalThis.matchMedia = prevMM;
  }
});

/** Tạo DOM tối giản đủ để kiểm chứng ScanChat độc lập trong Node. */
function makeMiniDom(withRoot = true) {
  const byId = new Map();
  class MiniEl {
    constructor(tag) {
      this.tagName = tag.toUpperCase();
      this.className = '';
      this.hidden = false;
      this.value = '';
      this.scrollTop = 0;
      this.scrollHeight = 100;
      this.children = [];
      this.attrs = new Map();
      this.listeners = new Map();
      this.text = '';
      this.parent = null;
    }
    setAttribute(k, v) {
      const s = String(v);
      this.attrs.set(k, s);
      if (k === 'id') byId.set(s, this);
    }
    getAttribute(k) { return this.attrs.has(k) ? this.attrs.get(k) : null; }
    removeAttribute(k) { this.attrs.delete(k); }
    get textContent() {
      if (this.children.length === 0) return this.text;
      return this.children.map(c => typeof c === 'string' ? c : c.textContent).join('');
    }
    set textContent(v) { this.children = []; this.text = String(v); }
    append(...nodes) {
      for (const n of nodes) {
        if (n instanceof MiniEl) n.parent = this;
        this.children.push(n);
      }
    }
    replaceChildren(...nodes) { for (const c of this.children) if (c instanceof MiniEl) c.parent = null; this.children = []; this.text = ''; this.append(...nodes); }
    remove() {
      if (!this.parent) return;
      this.parent.children = this.parent.children.filter(c => c !== this);
      this.parent = null;
    }
    focus() {}
    addEventListener(type, fn) {
      const list = this.listeners.get(type) ?? [];
      list.push(fn);
      this.listeners.set(type, list);
    }
    removeEventListener(type, fn) {
      const list = this.listeners.get(type);
      if (!list) return;
      this.listeners.set(type, list.filter(f => f !== fn));
    }
    dispatch(type, event = {}) {
      for (const fn of this.listeners.get(type) ?? []) fn({ preventDefault() {}, ...event });
    }
    querySelectorAll(sel) {
      const wantOpenThink = sel === 'details.ai-think[open]';
      const hits = [];
      const walk = node => {
        if (!(node instanceof MiniEl)) return;
        if (wantOpenThink && node.tagName === 'DETAILS' && node.className.includes('ai-think') && node.attrs.has('open')) {
          hits.push(node);
        }
        for (const c of node.children) walk(c);
      };
      walk(this);
      return hits;
    }
    contains(target) {
      let cur = target;
      while (cur) {
        if (cur === this) return true;
        cur = cur.parent;
      }
      return false;
    }
  }

  const root = withRoot ? new MiniEl('section') : null;
  if (root) {
    root.hidden = true;
    root.setAttribute('id', 'scan-ai');
  }
  const doc = {
    getElementById: id => byId.get(id) ?? null,
    createElement: tag => new MiniEl(tag),
    createElementNS: (_ns, tag) => new MiniEl(tag),
  };
  return { doc, root, byId };
}

test('ui/scan-chat: tự bỏ qua an toàn khi DOM không có #scan-ai', () => {
  const prevDoc = globalThis.document;
  try {
    const { doc } = makeMiniDom(false);
    globalThis.document = /** @type {Document} */ (/** @type {unknown} */ (doc));
    const chat = new ScanChat();
    chat.ask('test');
    chat.clear();
    chat.destroy();
  } finally {
    globalThis.document = prevDoc;
  }
});

test('ui/scan-chat: gửi ảnh, hỏi đáp, mở suy luận và thu hồi sạch Object URL khi clear/destroy', () => {
  const prevDoc = globalThis.document;
  const prevCreate = URL.createObjectURL;
  const prevRevoke = URL.revokeObjectURL;
  const created = [];
  const revoked = [];
  let picked = 0;

  try {
    const { doc, root, byId } = makeMiniDom(true);
    globalThis.document = /** @type {Document} */ (/** @type {unknown} */ (doc));
    URL.createObjectURL = () => {
      const u = `blob:scan-${created.length + 1}`;
      created.push(u);
      return u;
    };
    URL.revokeObjectURL = u => { revoked.push(u); };

    const chat = new ScanChat({ onPickImage: () => { picked++; } });
    assert.equal(root?.hidden, false, 'Mở không gian AI ngay khi khởi tạo trong Scan');

    // Bấm nút + Ảnh trong khung chat phải gọi onPickImage
    byId.get('scan-ai-attach')?.dispatch('click');
    assert.equal(picked, 1);

    // Gửi ảnh vào không gian AI -> hiện bong bóng người dùng có ảnh xem trước và dòng chờ suy luận
    chat.onImageSent(new Blob([new Uint8Array([1, 2, 3])], { type: 'image/png' }), 'Ảnh chart BTC');
    assert.equal(created.length, 1);
    const logEl = byId.get('scan-ai-log');
    assert.match(logEl?.textContent ?? '', /Ảnh chart BTC/);
    assert.match(logEl?.textContent ?? '', /Đang đọc nến/);

    // Đọc xong ảnh -> tự động gắn câu trả lời kèm khối <details class="ai-think" open>
    const candles = makeCandles(12);
    chat.updateSnapshot({ candles, span: [0, 11] }, { autoReply: true });
    assert.doesNotMatch(logEl?.textContent ?? '', /Đang đọc nến/);
    assert.equal(logEl?.querySelectorAll('details.ai-think[open]').length, 1);

    // Hỏi tiếp -> khối suy luận cũ tự đóng gọn, khối mới nhất mở ra
    chat.ask('Phân tích râu nến');
    assert.equal(logEl?.querySelectorAll('details.ai-think[open]').length, 1);
    assert.match(logEl?.textContent ?? '', /Phân tích râu nến/);
    assert.match(logEl?.textContent ?? '', /râu trên \d+%/i);

    // Khoá phiên (clear) phải thu hồi toàn bộ Object URL đã tạo
    chat.clear();
    assert.deepEqual(revoked, created);

    chat.destroy();
    assert.equal(root?.hidden, true);
  } finally {
    globalThis.document = prevDoc;
    URL.createObjectURL = prevCreate;
    URL.revokeObjectURL = prevRevoke;
  }
});

test('core/scan-ai: nhận diện mẫu hình nến, cấu trúc đỉnh đáy, tra cứu từng nến #N, 10 nến cuối và nhớ lịch sử đa lượt', () => {
  // Tạo dãy nến có đủ Pin bar dưới, Nhấn chìm tăng, Inside bar và Nến đặc Marubozu
  const candles = [
    { x: 0, o: 100, h: 104, l: 96, c: 97, guess: false },    // #1 giảm
    { x: 10, o: 97, h: 98, l: 88, c: 96, guess: false },     // #2 Pin bar rút chân dưới
    { x: 20, o: 96, h: 97, l: 94, c: 94.5, guess: false },   // #3 giảm nhỏ
    { x: 30, o: 94, h: 103, l: 93.8, c: 102.8, guess: false }, // #4 Nhấn chìm tăng + Nến đặc
    { x: 40, o: 102, h: 102.5, l: 98, c: 100, guess: false },  // #5 Inside bar
    { x: 50, o: 100, h: 112, l: 99.5, c: 111.5, guess: true }, // #6 tăng mạnh (đoán)
  ];
  const snap = { candles, span: /** @type {const} */ ([0, 5]) };
  const advisor = createScanAdvisor();

  const pat = advisor.reason(snap, 'Có mẫu hình nến nào nổi bật không?');
  assert.equal(pat.intent, 'patterns');
  assert.match(pat.bullets?.join(' ') ?? '', /Pin bar dưới/);
  assert.match(pat.bullets?.join(' ') ?? '', /Nhấn chìm tăng/);
  assert.match(pat.bullets?.join(' ') ?? '', /Inside bar/);
  assert.match(pat.bullets?.join(' ') ?? '', /Nến đặc/);

  const struct = advisor.reason(snap, 'Cấu trúc đỉnh đáy hiện tại thế nào?');
  assert.equal(struct.intent, 'structure');
  assert.match(struct.answer, /nâng đỉnh nâng đáy/);
  assert.match(struct.bullets?.join(' ') ?? '', /#6/);

  const bar6 = advisor.reason(snap, 'Xem chi tiết nến #6');
  assert.equal(bar6.intent, 'candle');
  assert.equal(bar6.action, 'inspect', 'nến cam phải gợi ý mở Chỉnh ảnh');
  assert.match(bar6.answer, /Nến #6.*nến cam/);

  const recent = advisor.reason(snap, 'Phân tích 3 nến cuối');
  assert.equal(recent.intent, 'recent');
  assert.match(recent.answer, /^3 nến cuối \(#4–#6\)/);

  const search = advisor.reason(snap, 'Hãy tìm 20 đoạn giống trong lịch sử ngay');
  assert.equal(search.intent, 'search');
  assert.equal(search.action, 'search');

  // Đa lượt (followup): tự chuyển sang khía cạnh chưa đào sâu thay vì lặp lại tổng quan
  const history = [
    { role: /** @type {const} */ ('ai'), text: 'ok', intent: 'overview' },
    { role: /** @type {const} */ ('ai'), text: 'ok', intent: 'structure' },
  ];
  const next = advisor.reason(snap, 'Giải thích chi tiết hơn', history);
  assert.equal(next.intent, 'patterns');
});

test('ui/scan-chat: màn chào trống chuẩn ChatGPT, hỏi kèm ảnh, kích hoạt tìm/dừng và mở chỉnh ảnh ngay trong chat', () => {
  const prevDoc = globalThis.document;
  const prevCreate = URL.createObjectURL;
  const prevRevoke = URL.revokeObjectURL;
  let found = 0, stopped = 0, inspected = 0, viewed = 0, reset = 0;

  try {
    const { doc, byId } = makeMiniDom(true);
    globalThis.document = /** @type {Document} */ (/** @type {unknown} */ (doc));
    URL.createObjectURL = () => 'blob:chatgpt-1';
    URL.revokeObjectURL = () => {};

    const chat = new ScanChat({
      onFind: () => { found++; },
      onStop: () => { stopped++; },
      onInspect: () => { inspected++; },
      onViewHits: () => { viewed++; },
      onReset: () => { reset++; },
    });
    const logEl = byId.get('scan-ai-log');
    assert.match(logEl?.textContent ?? '', /Phân tích biểu đồ nến cùng AI/, 'mở mới phải hiện màn chào sạch kiểu ChatGPT');

    // Gõ sẵn câu hỏi trước khi gửi ảnh -> ảnh + câu hỏi đi chung và AI trả lời thẳng câu hỏi đó
    const input = byId.get('scan-ai-input');
    input.value = 'Phân tích cấu trúc đỉnh đáy';
    chat.onImageSent(new Blob([new Uint8Array([1, 2])], { type: 'image/png' }), 'btc.png');
    assert.equal(input.value, '');
    assert.doesNotMatch(logEl?.textContent ?? '', /Phân tích biểu đồ nến cùng AI/, 'gửi ảnh phải ẩn màn chào');
    chat.updateSnapshot({ candles: makeCandles(10), span: [0, 9] }, { autoReply: true });
    assert.match(logEl?.textContent ?? '', /Cấu trúc 10 nến/);

    // Hỏi đối chiếu -> tự kích hoạt onFind, hiện tiến độ và bấm Dừng gọi onStop
    chat.ask('Tìm 20 đoạn giống trong lịch sử');
    assert.equal(found, 1);
    chat.setSearchState(true, 'Đã so 42%', 0.42);
    assert.equal(byId.get('scan-ai-prog')?.hidden, false);
    assert.equal(byId.get('scan-ai-prog-text')?.textContent, 'Đã so 42%');
    byId.get('scan-ai-stop')?.dispatch('click');
    assert.equal(stopped, 1);
    chat.setSearchState(false);
    assert.equal(byId.get('scan-ai-prog')?.hidden, true);

    // Hỏi về nến cam / chỉnh ảnh -> gọi onInspect
    chat.updateSnapshot({ candles: makeCandles(10, { guessAt: [2] }), span: [0, 9] }, { autoReply: false });
    chat.ask('Kiểm tra nến cam');
    assert.equal(inspected, 1);
    assert.equal(viewed, 0);
    assert.equal(reset, 0);

    chat.destroy();
  } finally {
    globalThis.document = prevDoc;
    URL.createObjectURL = prevCreate;
    URL.revokeObjectURL = prevRevoke;
  }
});

test('core/scan-ai: không nhầm "bạn" (chào hỏi/hỏi danh tính) thành "bán" (advice)', () => {
  for (const q of ['Bạn là ai?', 'Bạn làm được gì?', 'Chào bạn', 'Xin chào bạn!', 'Bạn giúp được gì?']) {
    assert.equal(detectScanIntent(q, true), 'greeting', `phải nhận greeting cho: ${q}`);
    assert.equal(detectScanIntent(q, false), 'greeting', `phải nhận greeting khi chưa có ảnh cho: ${q}`);
  }
  const greet = reasonScan(null, 'Bạn là ai?');
  assert.equal(greet.intent, 'greeting');
  assert.match(greet.answer, /Gửi hoặc dán ảnh biểu đồ/);
  for (const q of ['Bây giờ có nên bán không?', 'Tín hiệu bán ở đâu?', 'Chào bạn, giờ có nên bán không?']) {
    assert.equal(detectScanIntent(q, true), 'advice', `vẫn phải chặn advice cho: ${q}`);
  }
  assert.equal(detectScanIntent('Bạn thấy râu nến thế nào?', true), 'wick');
  assert.equal(detectScanIntent('Bạn có thể phân tích mẫu hình không?', true), 'patterns');
});

test('ui/scan-chat: #copy không sửa nút đã gỡ hoặc tạo setTimeout rò rỉ sau khi clear()/destroy()', async () => {
  const prevDoc = globalThis.document;
  const prevClip = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
  const prevSetTimeout = globalThis.setTimeout;
  const prevClearTimeout = globalThis.clearTimeout;
  /** @type {Array<{ id: number, fn: () => void }>} */
  const scheduled = [];
  let nextId = 1;
  try {
    const { doc, byId } = makeMiniDom(true);
    globalThis.document = /** @type {Document} */ (/** @type {unknown} */ (doc));
    globalThis.setTimeout = /** @type {typeof setTimeout} */ (/** @type {unknown} */ ((fn) => {
      const id = nextId++;
      scheduled.push({ id, fn });
      return id;
    }));
    globalThis.clearTimeout = /** @type {typeof clearTimeout} */ (/** @type {unknown} */ (() => {}));

    /** @type {Array<() => void>} */
    const resolvers = [];
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText: () => new Promise(resolve => { resolvers.push(resolve); }) },
    });

    const findCopyBtn = (node) => {
      if (!node || typeof node !== 'object') return null;
      if (node.getAttribute?.('data-ai-act') === 'copy') return node;
      for (const c of node.children ?? []) {
        const hit = findCopyBtn(c);
        if (hit) return hit;
      }
      return null;
    };

    const chat = new ScanChat();
    chat.updateSnapshot({ candles: makeCandles(10), span: [0, 9] }, { autoReply: true });
    const btn0 = findCopyBtn(byId.get('scan-ai-log'));
    assert.ok(btn0, 'phải có nút Sao chép trong phản hồi AI');
    btn0.onclick();
    resolvers.shift()?.();
    await Promise.resolve();
    await Promise.resolve();
    assert.equal(btn0.textContent, 'Đã chép', 'nút còn gắn phải đổi sang Đã chép');
    assert.equal(scheduled.length, 1, 'phải hẹn 1 timer hoàn tác chữ nút');
    scheduled.pop()?.fn();
    assert.equal(btn0.textContent, 'Sao chép', 'hết timer phải quay về Sao chép');

    const btn1 = findCopyBtn(byId.get('scan-ai-log'));
    assert.ok(btn1, 'phải có nút Sao chép trong phản hồi AI');
    btn1.onclick();
    chat.clear();
    resolvers.shift()?.();
    await Promise.resolve();
    await Promise.resolve();
    assert.equal(btn1.textContent, 'Sao chép', 'không được đổi chữ nút đã bị gỡ khi clear()');
    assert.equal(scheduled.length, 0, 'không được hẹn setTimeout rò rỉ sau khi clear()');

    chat.updateSnapshot({ candles: makeCandles(10), span: [0, 9] }, { autoReply: true });
    const btn2 = findCopyBtn(byId.get('scan-ai-log'));
    assert.ok(btn2, 'phải có nút Sao chép mới');
    btn2.onclick();
    chat.destroy();
    resolvers.shift()?.();
    await Promise.resolve();
    await Promise.resolve();
    assert.equal(btn2.textContent, 'Sao chép', 'không được đổi chữ nút sau khi destroy()');
    assert.equal(scheduled.length, 0, 'không được hẹn setTimeout rò rỉ sau khi destroy()');
  } finally {
    globalThis.document = prevDoc;
    globalThis.setTimeout = prevSetTimeout;
    globalThis.clearTimeout = prevClearTimeout;
    if (prevClip) Object.defineProperty(navigator, 'clipboard', prevClip);
    else Reflect.deleteProperty(navigator, 'clipboard');
  }
});


