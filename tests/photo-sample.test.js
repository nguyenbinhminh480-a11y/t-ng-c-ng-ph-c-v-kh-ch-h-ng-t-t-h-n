// Kiểm thử PhotoSample: cô lập ghi chú #read-note, dọn DOM/worker khi clear() và đồng bộ trạng thái ScanChat khi ảnh lỗi.
import test from 'node:test';
import assert from 'node:assert/strict';
import { PhotoSample } from '../web/js/ui/photo-sample.js';
import { fakeBitmap } from './helpers/photo-harness.js';

test('PhotoSample.open() cô lập ghi chú #read-note khi mở ảnh lỗi hoặc ảnh mới cắt ngang ảnh đang đọc', async () => {
  const els = new Map();
  const makeEl = id => ({
    id, hidden: false, disabled: false, checked: true, textContent: '', value: '1', max: 1, drawn: '',
    style: {}, dataset: {}, clientWidth: 600, clientHeight: 300, width: 600, height: 300,
    parentElement: { clientWidth: 600 },
    classList: { toggle() {}, add() {}, remove() {} },
    attrs: new Map(),
    getAttribute(k) { return this.attrs.get(k) ?? null; },
    setAttribute(k, v) { this.attrs.set(k, String(v)); },
    addEventListener() {}, scrollIntoView() {}, focus() {}, matches() { return false; },
    contains() { return false; },
    replaceChildren() {},
    querySelectorAll() { return []; },
    append() {},
    remove() {},
    getBoundingClientRect() { return { left: 0, top: 0, right: 600, bottom: 300, width: 600, height: 300 }; },
    getContext() {
      return {
        setTransform() {}, fillRect() {}, drawImage() {}, clearRect() {},
        beginPath() {}, rect() {}, fill() {}, strokeRect() {}, moveTo() {},
        lineTo() {}, stroke() {}, setLineDash() {}, measureText() { return { width: 20 }; },
        fillText() {},
      };
    },
  });
  const prev = {
    document: globalThis.document,
    ResizeObserver: globalThis.ResizeObserver,
    createImageBitmap: globalThis.createImageBitmap,
    devicePixelRatio: globalThis.devicePixelRatio,
    addEventListener: globalThis.addEventListener,
  };
  globalThis.devicePixelRatio = 1;
  globalThis.addEventListener = () => {};
  globalThis.ResizeObserver = class { observe() {} disconnect() {} };
  globalThis.document = {
    addEventListener() {},
    getElementById(id) {
      if (!els.has(id)) els.set(id, makeEl(id));
      return els.get(id);
    },
    createElement(tag) {
      if (tag !== 'canvas') return makeEl(tag);
      return {
        width: 0, height: 0,
        getContext() {
          return {
            imageSmoothingQuality: 'low', fillStyle: '', fillRect() {}, drawImage() {},
            getImageData(_x, _y, w, h) { return { data: new Uint8ClampedArray(w * h * 4) }; },
          };
        },
      };
    },
  };

  try {
    const queue = [];
    const pool = {
      run(fn, args) { return new Promise((resolve, reject) => queue.push({ fn, args, resolve, reject })); },
      stop() {},
    };
    const makeCandles = baseX => Array.from({ length: 10 }, (_, i) => ({ x: baseX + i * 10, o: -10, h: -20, l: -5, c: -15 }));
    const sample = new PhotoSample(pool, { onChange() {}, onSpan() {}, onWait() {} });

    // 1) Ảnh A mở xong không có ghi chú; sau đó mở ảnh B lỗi có ghi chú -> ghi chú B không được rò sang lần sửa kế tiếp của ảnh A.
    globalThis.createImageBitmap = async blob => (blob.bad ? null : fakeBitmap(200, 120));
    const openA = sample.open({ name: 'a.png' });
    while (queue.length < 1) await new Promise(setImmediate);
    queue[0].resolve({ candles: makeCandles(10), pitch: 10, width: 6, colors: { up: [0, 192, 135], down: [246, 70, 93] }, warnings: [] });
    await openA;
    assert.equal(els.get('read-note').textContent, 'Chạm vào nến để sửa');

    await assert.rejects(() => sample.open({ name: 'bad.png', bad: true }, 'Ghi chú ảnh lỗi'), /Không mở được tệp này/);
    // Sửa một nến trên ảnh A hiện có (editor báo onChange(null, false))
    sample.photo.onChange(null, false);
    assert.equal(els.get('read-note').textContent, 'Chạm vào nến để sửa', 'ghi chú của ảnh B mở lỗi không được rò sang lần sửa của ảnh A');

    // 2) Ảnh C có 'Ghi chú C' đang đọc trong worker; ảnh D có 'Ghi chú D' giải mã chậm cắt ngang -> ảnh C xong muộn không được cướp 'Ghi chú D'.
    let releaseDecodeD = null;
    globalThis.createImageBitmap = blob => {
      if (blob.slow) return new Promise(r => { releaseDecodeD = () => r(fakeBitmap(200, 120)); });
      return Promise.resolve(fakeBitmap(200, 120));
    };
    const openC = sample.open({ name: 'c.png' }, 'Ghi chú C');
    while (queue.length < 2) await new Promise(setImmediate);

    const openD = sample.open({ name: 'd.png', slow: true }, 'Ghi chú D');
    while (!releaseDecodeD) await new Promise(setImmediate);

    // Ảnh C trả kết quả muộn lúc ảnh D đang giải mã
    queue[1].resolve({ candles: makeCandles(100), pitch: 10, width: 6, colors: { up: [0, 192, 135], down: [246, 70, 93] }, warnings: [] });
    await openC;
    assert.notEqual(els.get('read-note').textContent, 'Ghi chú D', 'ảnh C bị cắt ngang không được cướp ghi chú của ảnh D');

    // Ảnh D giải mã xong và đọc xong -> phải hiện đúng 'Ghi chú D'
    releaseDecodeD();
    while (queue.length < 3) await new Promise(setImmediate);
    queue[2].resolve({ candles: makeCandles(200), pitch: 10, width: 6, colors: { up: [0, 192, 135], down: [246, 70, 93] }, warnings: [] });
    await openD;
    assert.equal(els.get('read-note').textContent, 'Ghi chú D', 'ảnh D hoàn tất phải giữ nguyên và hiển thị đúng Ghi chú D');
    assert.equal(sample.photo.candles[0].x, 200);
  } finally {
    for (const [k, v] of Object.entries(prev)) {
      if (v === undefined) delete globalThis[k];
      else globalThis[k] = v;
    }
  }
});

test('PhotoSample.clear() huỷ sạch lượt open() đang giải mã và dừng worker khi đang đọc', async () => {
  const els = new Map();
  const makeEl = id => ({
    id, hidden: false, disabled: false, checked: true, textContent: '', value: '1', max: 1,
    style: {}, dataset: {}, clientWidth: 600, clientHeight: 300, width: 600, height: 300,
    parentElement: { clientWidth: 600 },
    classList: { toggle() {}, add() {}, remove() {} },
    attrs: new Map(),
    getAttribute(k) { return this.attrs.get(k) ?? null; },
    setAttribute(k, v) { this.attrs.set(k, String(v)); },
    addEventListener() {}, removeEventListener() {}, scrollIntoView() {}, focus() {}, matches() { return false; },
    contains() { return false; }, replaceChildren() {}, querySelectorAll() { return []; }, append() {}, remove() {},
    getBoundingClientRect() { return { left: 0, top: 0, right: 600, bottom: 300, width: 600, height: 300 }; },
    getContext() {
      return {
        setTransform() {}, fillRect() {}, drawImage() {}, clearRect() {},
        beginPath() {}, rect() {}, fill() {}, strokeRect() {}, moveTo() {},
        lineTo() {}, stroke() {}, setLineDash() {}, measureText() { return { width: 20 }; },
        fillText() {},
      };
    },
  });
  const prev = {
    document: globalThis.document,
    ResizeObserver: globalThis.ResizeObserver,
    createImageBitmap: globalThis.createImageBitmap,
    devicePixelRatio: globalThis.devicePixelRatio,
    addEventListener: globalThis.addEventListener,
  };
  globalThis.devicePixelRatio = 1;
  globalThis.addEventListener = () => {};
  globalThis.ResizeObserver = class { observe() {} disconnect() {} };
  globalThis.document = {
    addEventListener() {},
    getElementById(id) { if (!els.has(id)) els.set(id, makeEl(id)); return els.get(id); },
    createElement(tag) {
      if (tag !== 'canvas') return makeEl(tag);
      return {
        width: 0, height: 0,
        getContext() {
          return {
            imageSmoothingQuality: 'low', fillStyle: '', fillRect() {}, drawImage() {},
            getImageData(_x, _y, w, h) { return { data: new Uint8ClampedArray(w * h * 4) }; },
          };
        },
      };
    },
  };

  try {
    const queue = [];
    const stopped = [];
    const changes = [];
    const pool = {
      run(fn, args) { return new Promise((resolve, reject) => queue.push({ fn, args, resolve, reject })); },
      stop(op) { stopped.push(op); },
    };
    const sample = new PhotoSample(pool, { onChange: (e, f) => changes.push({ e, f }), onSpan() {}, onWait() {} });

    // 1. clear() khi đang chờ createImageBitmap: đóng bitmap khi xong, không gọi worker, tắt vòng chờ.
    const bmpSlow = fakeBitmap(300, 150);
    let releaseBmp = () => {};
    globalThis.createImageBitmap = () => new Promise(ok => { releaseBmp = () => ok(bmpSlow); });
    const p1 = sample.open({ name: 'slow.png' }, 'Ghi chú');
    await new Promise(setImmediate);
    sample.clear();
    assert.equal(sample.photo.reading, false);
    assert.equal(els.get('shot-wait').hidden, true);
    releaseBmp();
    await p1;
    assert.equal(bmpSlow.closed, 1, 'bitmap của lượt bị clear() phải được đóng');
    assert.equal(sample.photo.image, null, 'lượt cũ bị clear() không được gán ảnh lên canvas');
    assert.equal(queue.length, 0, 'lượt bị clear() không được gửi sang worker');
    assert.equal(changes.length, 0);

    // 2. clear() khi worker đang đọc: dừng worker('read'), bỏ qua kết quả đến muộn.
    globalThis.createImageBitmap = async () => fakeBitmap(200, 120);
    const p2 = sample.open({ name: 'worker.png' });
    while (queue.length < 1) await new Promise(setImmediate);
    sample.clear();
    assert.deepEqual(stopped, ['read'], 'clear() lúc worker đang đọc phải dừng tác vụ read');
    assert.equal(sample.photo.reading, false);
    queue[0].resolve({ candles: [{ x: 10, o: -10, h: -20, l: -5, c: -15 }], pitch: 10, width: 6, colors: { up: [0, 192, 135], down: [246, 70, 93] }, warnings: [] });
    await p2;
    assert.equal(sample.photo.candles.length, 0, 'kết quả worker đến sau clear() phải bị bỏ qua');
    assert.equal(changes.length, 0);
  } finally {
    for (const [k, v] of Object.entries(prev)) {
      if (v === undefined) delete globalThis[k];
      else globalThis[k] = v;
    }
  }
});

test('PhotoSample.clear() dọn sạch DOM màn ảnh khi khoá/xoá phiên: ẩn #editor/#aim, tắt #crop/#pick/#tune-btn, xoá văn bản/ô màu cũ và không kẹt bộ đệm #lasts', async () => {
  const els = new Map();
  const clearCalls = [];
  const makeEl = id => {
    const classes = new Set();
    const attrs = new Map();
    const el = {
      id, hidden: false, disabled: false, checked: true, textContent: '', value: '1', max: '1',
      style: {}, dataset: {}, clientWidth: 600, clientHeight: 300, width: 600, height: 300,
      parentElement: { clientWidth: 600 },
      children: [],
      classes, attrs,
      classList: {
        toggle(c, on) {
          if (on === undefined) { if (classes.has(c)) classes.delete(c); else classes.add(c); }
          else if (on) classes.add(c);
          else classes.delete(c);
        },
        add(c) { classes.add(c); },
        remove(c) { classes.delete(c); },
        contains(c) { return classes.has(c); },
      },
      getAttribute(k) { return attrs.get(k) ?? null; },
      setAttribute(k, v) { attrs.set(k, String(v)); },
      addEventListener() {}, removeEventListener() {}, scrollIntoView() {}, focus() {}, matches() { return false; },
      contains() { return false; },
      replaceChildren(...nodes) { this.children = nodes; },
      querySelectorAll() { return []; },
      append(...nodes) { this.children.push(...nodes); },
      remove() {},
      getBoundingClientRect() { return { left: 0, top: 0, right: 600, bottom: 300, width: 600, height: 300 }; },
      getContext() {
        return {
          setTransform() {}, fillRect() {}, drawImage() {},
          clearRect(...args) { clearCalls.push({ id, args }); },
          beginPath() {}, rect() {}, fill() {}, strokeRect() {}, moveTo() {},
          lineTo() {}, stroke() {}, setLineDash() {}, measureText() { return { width: 20 }; },
          fillText() {},
        };
      },
    };
    return el;
  };
  const prev = {
    document: globalThis.document,
    ResizeObserver: globalThis.ResizeObserver,
    createImageBitmap: globalThis.createImageBitmap,
    devicePixelRatio: globalThis.devicePixelRatio,
    addEventListener: globalThis.addEventListener,
  };
  globalThis.devicePixelRatio = 1;
  globalThis.addEventListener = () => {};
  globalThis.ResizeObserver = class { observe() {} disconnect() {} };
  globalThis.createImageBitmap = async () => fakeBitmap(400, 200);
  globalThis.document = {
    addEventListener() {},
    getElementById(id) { if (!els.has(id)) els.set(id, makeEl(id)); return els.get(id); },
    createElement(tag) {
      if (tag !== 'canvas') return makeEl(tag);
      return {
        width: 0, height: 0,
        getContext() {
          return {
            imageSmoothingQuality: 'low', fillStyle: '', fillRect() {}, drawImage() {},
            getImageData(_x, _y, w, h) { return { data: new Uint8ClampedArray(w * h * 4) }; },
          };
        },
      };
    },
  };

  try {
    const pool = {
      async run() {
        return {
          candles: Array.from({ length: 6 }, (_, i) => ({ x: 20 + i * 10, o: -20, h: -10, l: -30, c: -15, guess: i === 0 })),
          pitch: 10, width: 6,
          colors: { up: [0, 192, 135], down: [246, 70, 93] },
          warnings: [],
        };
      },
      stop() {},
    };
    const sample = new PhotoSample(pool, { onChange() {}, onSpan() {}, onWait() {} });

    // 1) Mở ảnh, chọn nến để điền #editor/#ed-name/#say, rồi bật chế độ #pick bằng bàn phím (hiện dấu cộng #aim).
    await sample.open({ name: 'session-1.png' });
    assert.deepEqual(clearCalls, [], 'mở ảnh thì không được xoá trắng #shot hay #loupe: Safari trên máy Mac đứng 15 giây ở bước lấy điểm ảnh ngay sau đó');
    sample.photo.editor.select(0);
    assert.equal(els.get('editor').hidden, false);
    assert.equal(els.get('ed-name').textContent, 'Nến 1/6 · đoán');
    assert.ok(els.get('lasts').children.length > 0);

    els.get('pick').onclick({ detail: 0 });
    assert.equal(els.get('pick').getAttribute('aria-pressed'), 'true');
    assert.equal(els.get('tune-btn').dataset.active, 'true');
    assert.equal(els.get('hint').classes.has('active'), true);
    assert.equal(els.get('aim').hidden, false);
    assert.equal(els.get('shot').style.cursor, 'crosshair');

    // Khoá/xoá phiên gọi sample.clear(): mọi trạng thái và văn bản màn ảnh phải sạch hoàn toàn.
    clearCalls.length = 0;
    sample.clear();
    assert.equal(els.get('editor').hidden, true, 'clear() phải ẩn #editor');
    assert.equal(els.get('ed-name').textContent, '', 'clear() phải xoá nhãn #ed-name');
    assert.equal(els.get('say').textContent, '', 'clear() phải xoá hướng dẫn #say');
    assert.equal(els.get('aim').hidden, true, 'clear() phải ẩn dấu cộng #aim');
    assert.equal(els.get('crop').getAttribute('aria-pressed'), 'false');
    assert.equal(els.get('pick').getAttribute('aria-pressed'), 'false');
    assert.equal(els.get('tune-btn').dataset.active, 'false', 'clear() phải tắt trạng thái sáng của #tune-btn');
    assert.equal(els.get('hint').classes.has('active'), false, 'clear() phải gỡ class active trên #hint');
    assert.equal(els.get('shot').style.cursor, 'pointer');
    assert.equal(els.get('shot').style.touchAction, 'manipulation');
    assert.equal(els.get('shot').style.height, '', 'clear() phải đặt lại chiều cao nội tuyến của #shot');
    assert.equal(els.get('read-count').textContent, '');
    assert.equal(els.get('read-note').textContent, '');
    assert.equal(els.get('span-text').textContent, '');
    assert.equal(els.get('lasts').children.length, 0, 'clear() phải làm trống các chip #lasts');
    assert.equal(els.get('from').max, '1');
    assert.equal(els.get('from').value, '1');
    assert.equal(els.get('to').max, '1');
    assert.equal(els.get('to').value, '1');
    for (const id of ['sw-up', 'sw-down', 'sw-up-pop', 'sw-down-pop']) {
      assert.equal(els.get(id).style.background, '', `clear() phải xoá màu cũ của #${id}`);
    }
    assert.equal(sample.photo.span, null);
    assert.equal(sample.photo.warnings, undefined);
    assert.equal(sample.photo.pitch, 0);
    assert.equal(sample.photo.width, 0);
    assert.ok(clearCalls.some(c => c.id === 'shot'), 'clear() phải xoá khung vẽ #shot');
    assert.ok(clearCalls.some(c => c.id === 'loupe'), 'clear() phải xoá khung vẽ #loupe');

    // 2) Mở lại ảnh mới cùng đúng 6 nến: #lasts phải vẽ lại được (không bị kẹt bộ đệm chips()) và clear() lúc #editor đang mở phải ẩn #editor.
    await sample.open({ name: 'session-2.png' });
    assert.ok(els.get('lasts').children.length > 0, 'mở lại ảnh cùng số nến sau clear() phải dựng lại được các chip #lasts');
    sample.photo.editor.select(2);
    assert.equal(els.get('editor').hidden, false);
    sample.clear();
    assert.equal(els.get('editor').hidden, true, 'clear() lúc #editor đang mở bắt buộc phải ẩn #editor');
    assert.equal(els.get('ed-name').textContent, '');
    assert.equal(els.get('say').textContent, '');
  } finally {
    for (const [k, v] of Object.entries(prev)) {
      if (v === undefined) delete globalThis[k];
      else globalThis[k] = v;
    }
  }
});

test('PhotoSample.open() khi giải mã ảnh lỗi: gỡ dòng chờ Đang đọc trong ScanChat, cập nhật #scan-ai-status và không làm hỏng ảnh cũ', async () => {
  const els = new Map();
  const makeNode = tag => {
    const el = {
      tagName: tag.toUpperCase(),
      id: '', hidden: false, disabled: false, checked: true, value: '1', max: '1',
      className: '', style: {}, dataset: {}, scrollTop: 0, scrollHeight: 100,
      clientWidth: 600, clientHeight: 300, width: 600, height: 300,
      parentElement: { clientWidth: 600 },
      parent: null, children: [], text: '', attrs: new Map(),
      classList: { toggle() {}, add() {}, remove() {} },
      get textContent() {
        return this.children.length ? this.children.map(c => (typeof c === 'string' ? c : c.textContent)).join('') : this.text;
      },
      set textContent(v) { this.children = []; this.text = String(v); },
      getAttribute(k) { return this.attrs.get(k) ?? null; },
      setAttribute(k, v) {
        const s = String(v);
        this.attrs.set(k, s);
        if (k === 'id') { this.id = s; els.set(s, this); }
      },
      removeAttribute(k) { this.attrs.delete(k); },
      append(...nodes) {
        for (const n of nodes) {
          if (n && typeof n === 'object') n.parent = this;
          this.children.push(n);
        }
      },
      replaceChildren(...nodes) { this.children = []; this.text = ''; this.append(...nodes); },
      remove() {
        if (!this.parent) return;
        this.parent.children = this.parent.children.filter(c => c !== this);
        this.parent = null;
      },
      addEventListener() {}, removeEventListener() {}, scrollIntoView() {}, focus() {}, matches() { return false; },
      contains() { return false; }, querySelectorAll() { return []; },
      getBoundingClientRect() { return { left: 0, top: 0, right: 600, bottom: 300, width: 600, height: 300 }; },
      getContext() {
        return {
          setTransform() {}, fillRect() {}, drawImage() {}, clearRect() {},
          beginPath() {}, rect() {}, fill() {}, strokeRect() {}, moveTo() {},
          lineTo() {}, stroke() {}, setLineDash() {}, measureText() { return { width: 20 }; },
          fillText() {},
        };
      },
    };
    return el;
  };
  const getEl = id => {
    if (!els.has(id)) { const el = makeNode('div'); el.setAttribute('id', id); }
    return els.get(id);
  };
  const prev = {
    document: globalThis.document,
    ResizeObserver: globalThis.ResizeObserver,
    createImageBitmap: globalThis.createImageBitmap,
    devicePixelRatio: globalThis.devicePixelRatio,
    addEventListener: globalThis.addEventListener,
  };
  globalThis.devicePixelRatio = 1;
  globalThis.addEventListener = () => {};
  globalThis.ResizeObserver = class { observe() {} disconnect() {} };
  globalThis.document = {
    addEventListener() {},
    getElementById: getEl,
    createElement(tag) {
      if (tag !== 'canvas') return makeNode(tag);
      return {
        width: 0, height: 0,
        getContext() {
          return {
            imageSmoothingQuality: 'low', fillStyle: '', fillRect() {}, drawImage() {},
            getImageData(_x, _y, w, h) { return { data: new Uint8ClampedArray(w * h * 4) }; },
          };
        },
      };
    },
  };

  try {
    const pool = {
      async run() {
        return {
          candles: Array.from({ length: 10 }, (_, i) => ({ x: 10 + i * 10, o: -10, h: -20, l: -5, c: -15 })),
          pitch: 10, width: 6,
          colors: { up: [0, 192, 135], down: [246, 70, 93] },
          warnings: [],
        };
      },
      stop() {},
    };
    const sample = new PhotoSample(pool, { onChange() {}, onSpan() {}, onWait() {} });
    const log = () => getEl('scan-ai-log').textContent;
    const status = () => getEl('scan-ai-status').textContent;

    // Ca 1: Tệp đầu tiên hỏng/không hỗ trợ -> phải gỡ dòng chờ, chuyển trạng thái sang 'Cần ảnh rõ' và trả lời lý do lỗi trong chat.
    globalThis.createImageBitmap = async blob => (blob.bad ? null : fakeBitmap(200, 120));
    await assert.rejects(() => sample.open({ name: 'corrupt.heic', bad: true }), /Không mở được tệp này/);
    assert.doesNotMatch(log(), /Đang đọc nến từ ảnh/, 'không được treo dòng chờ Đang đọc nến từ ảnh khi giải mã lỗi');
    assert.equal(status(), 'Cần ảnh rõ', 'trạng thái #scan-ai-status không được kẹt ở Đang đọc…');
    assert.match(log(), /Chưa đọc được nến: Không mở được tệp này/, 'chat phải phản hồi rõ lỗi giải mã cho người dùng');

    // Ca 2: Đã có ảnh 10 nến hợp lệ, thả thêm tệp lỗi -> gỡ dòng chờ và khôi phục trạng thái '10 nến' mà không bịa phản hồi mới.
    await sample.open({ name: 'ok.png' });
    assert.equal(status(), '10 nến');
    const logBeforeBad = log();
    await assert.rejects(() => sample.open({ name: 'broken.png', bad: true }), /Không mở được tệp này/);
    assert.doesNotMatch(log(), /Đang đọc nến từ ảnh/, 'ca đã có ảnh cũ vẫn phải gỡ dòng chờ sau khi tệp mới lỗi');
    assert.equal(status(), '10 nến', 'phải khôi phục đúng trạng thái ảnh cũ đang mở');
    assert.equal(log().slice(logBeforeBad.length).includes('Suy luận'), false, 'không được in nhầm câu trả lời của ảnh cũ cho tệp vừa lỗi');
  } finally {
    for (const [k, v] of Object.entries(prev)) {
      if (v === undefined) delete globalThis[k];
      else globalThis[k] = v;
    }
  }
});
