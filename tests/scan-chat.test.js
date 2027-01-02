// Kiểm thử View Transitions API tiến bộ (ui/dom) và giao diện hội thoại ScanChat (ui/scan-chat).
import assert from 'node:assert/strict';
import { test } from 'node:test';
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
