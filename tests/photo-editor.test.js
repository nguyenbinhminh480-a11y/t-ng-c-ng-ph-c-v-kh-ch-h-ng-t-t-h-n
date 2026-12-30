// Kiểm thử tương tác khung phóng to (#grab/#tune), nút công cụ ảnh khi chưa có ảnh và phục hồi khi Photo.read() mất ngữ cảnh 2D.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Photo } from '../web/js/ui/photo.js';
import { ours } from '../web/js/ui/notice.js';
import { makeHarness, fakeBitmap } from './helpers/photo-harness.js';

test('kéo vạch trên khung phóng to (#grab): không bắn onChange sau reset/Escape, hoàn tác sạch khi pointercancel và chặn khung 0x0', async () => {
  const els = new Map();
  const listeners = new Map();
  const makeEl = id => ({
    id, hidden: false, disabled: false, checked: true, textContent: '',
    style: {}, dataset: {}, clientWidth: 200, clientHeight: 200, width: 200, height: 200,
    parentElement: { clientWidth: 200 },
    classList: { toggle() {}, add() {}, remove() {} },
    setAttribute() {}, setPointerCapture() {}, scrollIntoView() {}, focus() {}, matches() { return false; },
    getBoundingClientRect() { return { left: 0, top: 0, width: 200, height: 200 }; },
    addEventListener(type, fn) {
      const k = `${id}:${type}`;
      listeners.set(k, [...(listeners.get(k) ?? []), fn]);
    },
    getContext() {
      return {
        setTransform() {}, fillRect() {}, drawImage() {}, clearRect() {},
        beginPath() {}, rect() {}, fill() {}, strokeRect() {}, moveTo() {},
        lineTo() {}, stroke() {}, setLineDash() {}, measureText() { return { width: 10 }; },
        fillText() {},
      };
    },
  });
  const emit = (id, type, evt) => {
    for (const fn of listeners.get(`${id}:${type}`) ?? []) fn(evt);
  };
  const prev = {
    document: globalThis.document,
    ResizeObserver: globalThis.ResizeObserver,
    createImageBitmap: globalThis.createImageBitmap,
    devicePixelRatio: globalThis.devicePixelRatio,
  };
  globalThis.devicePixelRatio = 1;
  globalThis.ResizeObserver = class { observe() {} disconnect() {} };
  globalThis.document = {
    getElementById(id) {
      if (!els.has(id)) els.set(id, makeEl(id));
      return els.get(id);
    },
    createElement() {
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
    globalThis.createImageBitmap = async () => fakeBitmap(100, 100);
    let changes = 0;
    const pool = {
      async run() {
        return {
          candles: [{ x: 10, o: -20, h: -10, l: -30, c: -15, guess: true }],
          pitch: 10, width: 6, colors: { up: [0, 200, 0], down: [200, 0, 0] }, warnings: [],
        };
      },
    };
    const photo = new Photo(pool, () => { changes++; }, () => {}, () => {});

    // 1) reset() giữa lúc đang kéo vạch: move/up sau đó không được gọi onChange hay giữ lens cũ.
    await photo.open({ name: 'a.png' });
    photo.editor.select(0);
    changes = 0;
    emit('loupe', 'pointerdown', { isPrimary: true, button: 0, pointerId: 1, pointerType: 'mouse', clientX: 150, clientY: 50, preventDefault() {} });
    photo.reset();
    assert.equal(photo.editor.lens, null, 'reset() phải xoá lens cũ');
    emit('loupe', 'pointermove', { pointerId: 1, clientX: 150, clientY: 10 });
    emit('loupe', 'pointerup', { pointerId: 1 });
    assert.equal(changes, 0, 'không được bắn onChange sau khi đã reset() giữa lúc kéo');

    // 2) pointercancel sau khi đã di chuyển vạch: khôi phục nguyên trạng nến, bỏ snapshot hoàn tác và không bắn onChange.
    await photo.open({ name: 'b.png' });
    photo.editor.select(0);
    changes = 0;
    const before = { ...photo.candles[0] };
    emit('loupe', 'pointerdown', { isPrimary: true, button: 0, pointerId: 2, pointerType: 'mouse', clientX: 150, clientY: 50, preventDefault() {} });
    emit('loupe', 'pointermove', { pointerId: 2, clientX: 150, clientY: 10 });
    emit('loupe', 'pointercancel', { pointerId: 2 });
    assert.deepEqual(photo.candles[0], before, 'pointercancel phải khôi phục lại giá trị nến trước khi kéo');
    assert.equal(photo.editor.undo.length, 0, 'pointercancel không được để lại mục hoàn tác rác');
    assert.equal(changes, 0, 'pointercancel không được bắn onChange');

    // 3) khung phóng to kích thước 0x0 (k = 0): bỏ qua pointerdown, tránh ghi NaN vào nến.
    els.get('loupe').clientWidth = 0;
    els.get('loupe').clientHeight = 0;
    emit('loupe', 'pointerdown', { isPrimary: true, button: 0, pointerId: 3, pointerType: 'mouse', clientX: 0, clientY: 0, preventDefault() {} });
    assert.equal(photo.editor.undo.length, 0, 'không được lưu hoàn tác khi loupe có kích thước 0');
    assert.equal(photo.editor.lens, null, 'không được tạo lens khi k <= 0');
    assert.deepEqual(photo.candles[0], before, 'nến không bị ghi NaN');
  } finally {
    for (const [k, v] of Object.entries(prev)) {
      if (v === undefined) delete globalThis[k];
      else globalThis[k] = v;
    }
  }
});

test('nút công cụ ảnh (#swap, #whole, #crop, #pick) khi chưa có ảnh hoặc đang đọc ảnh mới không ném lỗi và không bật chế độ giữa chừng', async () => {
  const h = makeHarness();
  try {
    // 1) Chưa mở ảnh nào: bấm #whole và #swap không được ném TypeError.
    assert.doesNotThrow(() => h.els.get('whole').onclick(), 'chưa có ảnh: #whole không được ném lỗi');
    assert.doesNotThrow(() => h.els.get('swap').onclick(), 'chưa có ảnh: #swap không được ném lỗi');
    assert.equal(h.reads.length, 0);

    // 2) Mở xong ảnh 1, rồi mở ảnh 2 nhưng giữ worker đang đọc dở (photo.reading = true, photo.colors = null).
    const queue = [fakeBitmap(400, 200), fakeBitmap(500, 250)];
    globalThis.createImageBitmap = async () => queue.shift();
    await h.photo.open({ name: 'first.png' });
    h.photo.crop = { x: 10, y: 10, w: 100, h: 100 };

    let releaseSecondRead;
    const origRun = h.photo.pool.run.bind(h.photo.pool);
    h.photo.pool = {
      run(fn, args) {
        if (h.reads.length === 1) {
          h.reads.push({ fn, args });
          return new Promise(resolve => {
            releaseSecondRead = () => resolve({
              candles: [{ x: 10, o: -10, h: -20, l: -5, c: -15 }],
              pitch: 10, width: 6,
              colors: { up: [10, 180, 90], down: [220, 50, 70] },
              warnings: [],
            });
          });
        }
        return origRun(fn, args);
      },
    };

    const opening = h.photo.open({ name: 'second.png' });
    // Đợi open() chạy tới await this.pool.run('read', ...)
    while (!releaseSecondRead) await new Promise(setImmediate);

    assert.equal(h.photo.reading, true);
    assert.equal(h.photo.colors, null);
    assert.equal(h.reads.length, 2);

    // Giữa lúc ảnh 2 đang đọc: mọi nút công cụ đều phải bỏ qua an toàn.
    assert.doesNotThrow(() => h.els.get('swap').onclick(), 'bấm #swap lúc đang đọc ảnh mới (colors = null) không được ném TypeError');
    assert.doesNotThrow(() => h.els.get('whole').onclick(), 'bấm #whole lúc đang đọc ảnh mới không được chạy chồng read()');
    h.els.get('crop').onclick({ detail: 1 });
    assert.equal(h.photo.mode, null, 'không được bật chế độ khoanh vùng trong lúc đang đọc ảnh');
    h.els.get('pick').onclick({ detail: 1 });
    assert.equal(h.photo.mode, null, 'không được bật chế độ chỉ màu trong lúc đang đọc ảnh');
    assert.equal(h.reads.length, 2, 'không được tạo thêm lượt đọc chồng lên lượt đang chạy');

    // Cho lượt đọc ảnh 2 hoàn tất và xác nhận các nút hoạt động bình thường trở lại.
    releaseSecondRead();
    await opening;
    assert.equal(h.photo.reading, false);
    assert.equal(h.photo.mode, null);
    assert.deepEqual(h.photo.colors, [[10, 180, 90], [220, 50, 70]]);

    h.els.get('swap').onclick();
    await new Promise(setImmediate);
    assert.equal(h.photo.fixed, true);
    assert.equal(h.reads.length, 3);
    assert.deepEqual(h.reads[2].args[2], [[220, 50, 70], [10, 180, 90]], 'sau khi đọc xong, #swap phải đảo đúng màu tăng/giảm');

    h.els.get('crop').onclick({ detail: 1 });
    assert.equal(h.photo.mode, 'crop', 'sau khi đọc xong, #crop phải bật bình thường');
    h.photo.crop = { x: 0, y: 0, w: 80, h: 80 };
    h.els.get('whole').onclick();
    await new Promise(setImmediate);
    assert.equal(h.photo.crop, null);
    assert.equal(h.reads.length, 4, 'sau khi đọc xong, #whole phải xoá vùng khoanh và đọc lại');
  } finally {
    h.restore();
  }
});

test('chỉnh vạch bằng phím trên khung phóng to (#tune) khi #loupe 0x0: không ghi Infinity vào nến và không vẽ NaN', async () => {
  const els = new Map();
  const listeners = new Map();
  const drawCalls = [];
  const makeEl = id => ({
    id, hidden: false, disabled: false, checked: true, textContent: '',
    style: {}, dataset: {}, clientWidth: 200, clientHeight: 200, width: 200, height: 200,
    parentElement: { clientWidth: 200 },
    classList: { toggle() {}, add() {}, remove() {} },
    setAttribute() {}, setPointerCapture() {}, scrollIntoView() {}, focus() {}, matches() { return false; },
    getBoundingClientRect() { return { left: 0, top: 0, width: 200, height: 200 }; },
    addEventListener(type, fn) {
      const k = `${id}:${type}`;
      listeners.set(k, [...(listeners.get(k) ?? []), fn]);
    },
    getContext() {
      return {
        setTransform() {}, fillRect() {}, clearRect() {},
        drawImage(_img, x, y, w, h) { if (id === 'loupe') drawCalls.push([x, y, w, h]); },
        beginPath() {}, rect() {}, fill() {}, strokeRect() {}, moveTo() {},
        lineTo() {}, stroke() {}, setLineDash() {}, measureText() { return { width: 10 }; },
        fillText() {},
      };
    },
  });
  const emit = (id, type, evt) => {
    for (const fn of listeners.get(`${id}:${type}`) ?? []) fn(evt);
  };
  const prev = {
    document: globalThis.document,
    ResizeObserver: globalThis.ResizeObserver,
    createImageBitmap: globalThis.createImageBitmap,
    devicePixelRatio: globalThis.devicePixelRatio,
  };
  globalThis.devicePixelRatio = 1;
  globalThis.ResizeObserver = class { observe() {} disconnect() {} };
  globalThis.document = {
    getElementById(id) {
      if (!els.has(id)) els.set(id, makeEl(id));
      return els.get(id);
    },
    createElement() {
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
    globalThis.createImageBitmap = async () => fakeBitmap(100, 100);
    let changes = 0;
    const pool = {
      async run() {
        return {
          candles: [{ x: 10, o: -20, h: -10, l: -30, c: -15, guess: true }],
          pitch: 10, width: 6, colors: { up: [0, 200, 0], down: [200, 0, 0] }, warnings: [],
        };
      },
    };
    const photo = new Photo(pool, () => { changes++; }, () => {}, () => {});
    await photo.open({ name: 'k.png' });
    photo.editor.select(0);
    changes = 0;
    drawCalls.length = 0;
    const before = { ...photo.candles[0] };

    // 1) Khung phóng to 0x0: bấm ArrowUp / ArrowDown / Shift+ArrowUp không được ghi Infinity vào nến.
    els.get('loupe').clientWidth = 0;
    els.get('loupe').clientHeight = 0;
    for (const key of ['ArrowUp', 'ArrowDown']) {
      emit('loupe', 'keydown', { key, shiftKey: false, ctrlKey: false, metaKey: false, altKey: false, preventDefault() {} });
    }
    emit('loupe', 'keydown', { key: 'ArrowUp', shiftKey: true, ctrlKey: false, metaKey: false, altKey: false, preventDefault() {} });
    assert.deepEqual(photo.candles[0], before, 'phím mũi tên khi #loupe 0x0 không được ghi Infinity vào nến');
    assert.equal(photo.editor.undo.length, 0, 'không được tạo mục hoàn tác khi #loupe 0x0');
    assert.equal(photo.editor.nudge, null, 'không được khởi tạo trạng thái nudge khi #loupe 0x0');
    assert.equal(changes, 0, 'không được bắn onChange khi #loupe 0x0');

    // 2) Vẽ khi #loupe 0x0: không gọi drawImage với toạ độ NaN.
    photo.editor.draw();
    assert.equal(drawCalls.length, 0, 'không được gọi drawImage với toạ độ NaN khi #loupe 0x0');

    // 3) Khôi phục kích thước thật: chỉnh bằng phím mũi tên vẫn hoạt động chính xác.
    els.get('loupe').clientWidth = 200;
    els.get('loupe').clientHeight = 200;
    emit('loupe', 'keydown', { key: 'ArrowUp', shiftKey: false, ctrlKey: false, metaKey: false, altKey: false, preventDefault() {} });
    assert.ok(Number.isFinite(photo.candles[0].h) && photo.candles[0].h > before.h, 'khi #loupe có kích thước thật, ArrowUp phải tăng vạch Cao hữu hạn');
    assert.equal(photo.editor.undo.length, 1);
    assert.equal(changes, 1);
  } finally {
    for (const [k, v] of Object.entries(prev)) {
      if (v === undefined) delete globalThis[k];
      else globalThis[k] = v;
    }
  }
});

test('Photo.read() khi mất ngữ cảnh 2D của ảnh/canvas hoặc thiếu ảnh: không treo spinner, xoá nến cũ và báo lỗi tiếng Việt', async () => {
  const h = makeHarness();
  try {
    const changes = [];
    const waits = [];
    let runs = 0;
    const pool = {
      async run() {
        runs++;
        return {
          candles: [{ x: 10, o: -10, h: -20, l: -5, c: -15 }],
          pitch: 10, width: 6,
          colors: { up: [0, 192, 135], down: [246, 70, 93] },
          warnings: [],
        };
      },
      stop() {},
    };
    const photo = new Photo(
      pool,
      (err, fresh) => changes.push({ err, fresh, candles: photo.candles.slice() }),
      () => waits.push(photo.reading),
      () => {},
    );

    // 1) open() vẽ được lên canvas tạm nhưng sang read(id) thì image.getContext('2d') trả về null (thu hồi bộ nhớ GPU).
    const origCreate = globalThis.document.createElement.bind(globalThis.document);
    globalThis.document.createElement = tag => {
      const cv = origCreate(tag);
      const origCtx = cv.getContext.bind(cv);
      let calls = 0;
      cv.getContext = (...args) => (++calls === 1 ? origCtx(...args) : null);
      return cv;
    };
    globalThis.createImageBitmap = async () => fakeBitmap(320, 180);

    await photo.open({ name: 'evicted-after-draw.png' });
    assert.equal(photo.reading, false, 'mất ngữ cảnh 2D khi read(id) sau open() không được treo reading = true');
    assert.equal(h.els.get('shot-wait').hidden, true, 'vòng chờ #shot-wait bắt buộc phải ẩn sau lỗi');
    assert.equal(runs, 0, 'không được gọi worker khi không lấy được ngữ cảnh 2D');
    assert.equal(photo.candles.length, 0);
    assert.equal(changes.length, 1, 'phải gọi onChange để thông báo lỗi ra giao diện');
    assert.equal(changes[0].fresh, true);
    assert.ok(changes[0].err instanceof Error && ours(changes[0].err), 'lỗi phải là câu tiếng Việt của trang');
    assert.match(changes[0].err.message, /bộ nhớ/);

    // 2) Ảnh đã đọc xong có nến; về sau khoanh vùng/đổi màu gọi read() đúng lúc mất ngữ cảnh 2D -> xoá nến cũ và báo lỗi.
    globalThis.document.createElement = origCreate;
    await photo.open({ name: 'healthy.png' });
    assert.equal(photo.candles.length, 1);
    assert.equal(runs, 1);

    photo.image.getContext = () => null;
    await photo.read();
    assert.equal(photo.reading, false);
    assert.equal(h.els.get('shot-wait').hidden, true);
    assert.equal(photo.candles.length, 0, 'phải xoá danh sách nến cũ thay vì giữ lại âm thầm');
    assert.equal(changes.at(-1).fresh, true);
    assert.ok(changes.at(-1).err instanceof Error && ours(changes.at(-1).err));
    assert.match(changes.at(-1).err.message, /bộ nhớ/);

    // 3) Ngữ cảnh 2D của canvas hiển thị #shot trả về null khiến draw() -> fit() ném lỗi -> không reject unhandled, không treo spinner.
    await photo.open({ name: 'shot-ctx-loss.png' });
    assert.equal(photo.candles.length, 1);
    const shotEl = h.els.get('shot');
    const origShotCtx = shotEl.getContext;
    shotEl.getContext = () => null;
    await assert.doesNotReject(() => photo.read(), 'lỗi fit() trong draw() khi read() phải được bắt gọn');
    assert.equal(photo.reading, false, 'lỗi draw() không được làm treo photo.reading');
    assert.equal(h.els.get('shot-wait').hidden, true);
    assert.equal(photo.candles.length, 0);
    assert.ok(changes.at(-1).err instanceof Error && ours(changes.at(-1).err));
    shotEl.getContext = origShotCtx;

    // 4) Phòng thủ khi !this.image: chỉ tắt chờ nếu đang kẹt reading = true, không bắn onWait thừa khi đã nghỉ.
    photo.image = null;
    photo.reading = true;
    h.els.get('shot-wait').hidden = false;
    waits.length = 0;
    await photo.read();
    assert.equal(photo.reading, false);
    assert.equal(h.els.get('shot-wait').hidden, true);
    assert.deepEqual(waits, [false]);

    waits.length = 0;
    await photo.read();
    assert.deepEqual(waits, [], 'không bắn onWait thừa khi không có ảnh và không ở trạng thái chờ');
  } finally {
    h.restore();
  }
});
