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
  const hit = (score, tf, asset, change) => {
    const row = { score, tf, store: { asset }, ahead: 10 };
    Reflect.set(row, outcomeKey, { bars: 10, change, high: 0.02, low: -0.005 });
    return row;
  };
  const matches = summarizeFoundForScan({
    hits: [
      hit(0.91, '5m', 'BTC', 0.014),
      hit(0.87, '15m', 'ETH', -0.008),
      hit(0.84, '1h', 'SOL', 0.006),
    ],
  }, 125_000);

  assert.ok(matches);
  assert.equal(matches.hitCount, 3);
  assert.equal(matches.upCount, 2);
  assert.equal(matches.downCount, 1);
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
  assert.match(hist.answer, /51%/);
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
    replaceChildren(...nodes) { this.children = []; this.text = ''; this.append(...nodes); }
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
    assert.match(logEl?.textContent ?? '', /râu \d+%/i);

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
