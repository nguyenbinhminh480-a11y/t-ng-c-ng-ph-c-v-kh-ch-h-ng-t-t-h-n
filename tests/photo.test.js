// Kiểm thử vòng đời ImageBitmap và canvas nền của Photo.open(): chống rò rỉ bộ nhớ GPU, giữ sạch trạng thái khi lỗi hoặc đổi ảnh liên tiếp.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Photo } from '../web/js/ui/photo.js';
import { PhotoSample } from '../web/js/ui/photo-sample.js';
import { ours } from '../web/js/ui/notice.js';

function makeHarness({ contextFail = false, drawFail = false } = {}) {
  const els = new Map();
  const makeEl = id => {
    const el = {
      id, hidden: false, disabled: false, checked: true, textContent: '',
      style: {}, dataset: {}, clientWidth: 600, clientHeight: 300,
      width: 600, height: 300,
      classList: { toggle() {}, add() {}, remove() {} },
      attrs: new Map(),
      setAttribute(k, v) { this.attrs.set(k, v); },
      addEventListener() {},
      scrollIntoView() {},
      focus() {},
      matches() { return false; },
      getBoundingClientRect() { return { left: 0, top: 0, width: 600, height: 300 }; },
      getContext() {
        return {
          setTransform() {}, fillRect() {}, drawImage() {}, clearRect() {},
          beginPath() {}, rect() {}, fill() {}, strokeRect() {}, moveTo() {},
          lineTo() {}, stroke() {}, setLineDash() {}, measureText() { return { width: 20 }; },
          fillText() {},
        };
      },
    };
    el.parentElement = { clientWidth: 600 };
    return el;
  };

  const canvases = [];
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
    createElement(tag) {
      assert.equal(tag, 'canvas');
      const cv = {
        width: 0,
        height: 0,
        drawnWith: null,
        getContext() {
          if (contextFail) return null;
          return {
            imageSmoothingQuality: 'low',
            fillStyle: '',
            fillRect() {},
            drawImage(src, x, y, w, h) {
              if (drawFail) throw new Error('GPU drawImage failed');
              cv.drawnWith = { src, x, y, w, h };
            },
            getImageData(_x, _y, w, h) {
              if (w <= 0 || h <= 0) throw new RangeError(`Invalid getImageData size ${w}x${h}`);
              return { data: new Uint8ClampedArray(w * h * 4) };
            },
          };
        },
      };
      canvases.push(cv);
      return cv;
    },
  };

  const reads = [];
  const pool = {
    async run(fn, args) {
      reads.push({ fn, args: typeof args === 'function' ? args() : args });
      return { candles: [{ x: 10, o: -10, h: -20, l: -5, c: -15 }], pitch: 10, width: 6, colors: { up: [0, 192, 135], down: [246, 70, 93] }, warnings: [] };
    },
  };
  const waits = [];
  const photo = new Photo(pool, () => {}, () => waits.push(photo.reading), () => {});

  const restore = () => {
    for (const [k, v] of Object.entries(prev)) {
      if (v === undefined) delete globalThis[k];
      else globalThis[k] = v;
    }
  };
  return { photo, els, canvases, reads, waits, restore };
}

function fakeBitmap(width, height) {
  return {
    width,
    height,
    closed: 0,
    close() { this.closed++; },
  };
}

test('open() đóng ImageBitmap ngay sau khi vẽ và giải phóng canvas ảnh cũ khi mở ảnh mới', async () => {
  const h = makeHarness();
  try {
    const bmp1 = fakeBitmap(800, 400);
    const bmp2 = fakeBitmap(4800, 2400);
    const queue = [bmp1, bmp2];
    globalThis.createImageBitmap = async () => queue.shift();

    await h.photo.open({ name: 'first.png' });
    assert.equal(bmp1.closed, 1, 'phải gọi bmp.close() ngay sau khi vẽ ảnh đầu tiên lên canvas');
    const firstCanvas = h.photo.image;
    assert.equal(firstCanvas.width, 800);
    assert.equal(firstCanvas.height, 400);
    assert.equal(h.photo.reading, false);

    await h.photo.open({ name: 'second.png' });
    assert.equal(bmp2.closed, 1, 'phải gọi bmp.close() cho ảnh thứ hai');
    assert.equal(firstCanvas.width, 0, 'phải giải phóng chiều rộng canvas ảnh cũ');
    assert.equal(firstCanvas.height, 0, 'phải giải phóng chiều cao canvas ảnh cũ');
    assert.equal(h.photo.image.width, 2400);
    assert.equal(h.photo.image.height, 1200);
  } finally {
    h.restore();
  }
});

test('hai lượt open() chồng nhau: lượt bị thay thế vẫn phải đóng ImageBitmap và không ghi đè ảnh mới', async () => {
  const h = makeHarness();
  try {
    const bmpSlow = fakeBitmap(1200, 600);
    const bmpFast = fakeBitmap(640, 320);
    let resolveSlow;
    let calls = 0;
    globalThis.createImageBitmap = () => {
      calls++;
      if (calls === 1) return new Promise(r => { resolveSlow = r; });
      return Promise.resolve(bmpFast);
    };

    const p1 = h.photo.open({ name: 'slow.png' });
    const p2 = h.photo.open({ name: 'fast.png' });
    await p2;
    assert.equal(bmpFast.closed, 1, 'ảnh thắng cuộc phải đóng ImageBitmap');
    assert.equal(h.photo.image.width, 640);
    assert.equal(h.reads.length, 1);

    resolveSlow(bmpSlow);
    await p1;
    assert.equal(bmpSlow.closed, 1, 'ImageBitmap của lượt đã bị thay thế bắt buộc phải được close()');
    assert.equal(h.photo.image.width, 640, 'ảnh mới không bị lượt cũ ghi đè');
    assert.equal(h.reads.length, 1, 'lượt cũ không được kích hoạt read()');
    assert.equal(h.photo.reading, false);
  } finally {
    h.restore();
  }
});

test('open() gặp lỗi ngữ cảnh 2D, drawImage thất bại hoặc bitmap 0x0: luôn đóng bitmap, tắt chờ và giữ nguyên ảnh cũ', async () => {
  // 1) Ảnh hợp lệ ban đầu, sau đó gặp bitmap 0x0
  {
    const h = makeHarness();
    try {
      const ok = fakeBitmap(400, 200);
      const zero = fakeBitmap(0, 200);
      const queue = [ok, zero];
      globalThis.createImageBitmap = async () => queue.shift();

      await h.photo.open({ name: 'ok.png' });
      const prevImg = h.photo.image;
      await assert.rejects(() => h.photo.open({ name: 'zero.png' }), /Không mở được tệp này/);
      assert.equal(zero.closed, 1, 'bitmap 0x0 vẫn phải được close()');
      assert.equal(h.photo.reading, false, 'phải tắt trạng thái chờ sau lỗi');
      assert.equal(h.els.get('shot-wait').hidden, true);
      assert.equal(h.photo.image, prevImg, 'ảnh trước đó không bị xoá khi ảnh mới lỗi');
    } finally {
      h.restore();
    }
  }

  // 2) getContext('2d') trả về null
  {
    const h = makeHarness({ contextFail: true });
    try {
      const bmp = fakeBitmap(500, 300);
      globalThis.createImageBitmap = async () => bmp;
      await assert.rejects(() => h.photo.open({ name: 'oom.png' }), /bộ nhớ/);
      assert.equal(bmp.closed, 1, 'phải đóng ImageBitmap khi getContext trả về null');
      assert.equal(h.photo.reading, false, 'không được treo trạng thái đang đọc khi getContext null');
      assert.equal(h.els.get('shot-wait').hidden, true);
      assert.equal(h.canvases[0].width, 0);
      assert.equal(h.canvases[0].height, 0);
    } finally {
      h.restore();
    }
  }

  // 3) drawImage() ném ngoại lệ
  {
    const h = makeHarness({ drawFail: true });
    try {
      const bmp = fakeBitmap(500, 300);
      globalThis.createImageBitmap = async () => bmp;
      await assert.rejects(() => h.photo.open({ name: 'bad-draw.png' }), /GPU drawImage failed/);
      assert.equal(bmp.closed, 1, 'phải đóng ImageBitmap khi drawImage ném lỗi');
      assert.equal(h.photo.reading, false, 'phải tắt trạng thái đang đọc khi drawImage lỗi');
      assert.equal(h.els.get('shot-wait').hidden, true);
      assert.equal(h.canvases[0].width, 0);
      assert.equal(h.canvases[0].height, 0);
    } finally {
      h.restore();
    }
  }
});

test('open() với ảnh tỷ lệ cực dài (10000x1): giữ chiều cao >= 1, không làm getImageData lỗi kích thước 0', async () => {
  const h = makeHarness();
  try {
    const strip = fakeBitmap(10000, 1);
    globalThis.createImageBitmap = async () => strip;
    await h.photo.open({ name: 'strip.png' });
    assert.equal(strip.closed, 1);
    assert.equal(h.photo.image.width, 2400);
    assert.equal(h.photo.image.height, 1);
    assert.equal(h.reads.length, 1);
  } finally {
    h.restore();
  }
});

test('tự chỉ màu (pick) ở sát mép ảnh: không đọc tràn khỏi biên canvas và luôn ưu tiên đúng điểm chạm', async () => {
  const W = 10, H = 10;
  const pixels = new Uint8ClampedArray(W * H * 4);
  const paint = (x, y, [r, g, b, a = 255]) => {
    const i = (y * W + x) * 4;
    pixels[i] = r; pixels[i + 1] = g; pixels[i + 2] = b; pixels[i + 3] = a;
  };
  // Nền trắng toàn ảnh; góc trái-trên (0..2, 0..2) có màu đỏ nến giảm, góc phải-dưới (7..9, 7..9) có màu xanh nến tăng.
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) paint(x, y, [255, 255, 255]);
  for (let y = 0; y < 3; y++) for (let x = 0; x < 3; x++) paint(x, y, [240, 40, 60]);
  for (let y = 7; y < 10; y++) for (let x = 7; x < 10; x++) paint(x, y, [0, 192, 135]);

  const els = new Map();
  const listeners = new Map();
  const calls = [];
  const makeEl = id => {
    const el = {
      id, hidden: false, disabled: false, checked: true, textContent: '',
      style: {}, dataset: {}, clientWidth: W, clientHeight: H, width: W, height: H,
      classList: { toggle() {}, add() {}, remove() {} },
      setAttribute() {}, scrollIntoView() {}, focus() {}, matches() { return false; },
      getBoundingClientRect() { return { left: 0, top: 0, width: W, height: H }; },
      addEventListener(type, fn) {
        const key = `${id}:${type}`;
        if (!listeners.has(key)) listeners.set(key, []);
        listeners.get(key).push(fn);
      },
      getContext() {
        return {
          setTransform() {}, fillRect() {}, drawImage() {}, clearRect() {},
          beginPath() {}, rect() {}, fill() {}, strokeRect() {}, moveTo() {},
          lineTo() {}, stroke() {}, setLineDash() {}, measureText() { return { width: 10 }; },
          fillText() {},
        };
      },
    };
    el.parentElement = { clientWidth: W };
    return el;
  };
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
        width: 0,
        height: 0,
        getContext() {
          return {
            imageSmoothingQuality: 'low',
            fillStyle: '',
            fillRect() {},
            drawImage() {},
            getImageData(x, y, w, h) {
              calls.push({ x, y, w, h });
              const data = new Uint8ClampedArray(w * h * 4);
              for (let py = 0; py < h; py++) {
                for (let px = 0; px < w; px++) {
                  const sx = x + px, sy = y + py;
                  if (sx < 0 || sx >= W || sy < 0 || sy >= H) continue; // ngoài biên: [0,0,0,0] như canvas thật
                  const si = (sy * W + sx) * 4, di = (py * w + px) * 4;
                  data.set(pixels.subarray(si, si + 4), di);
                }
              }
              return { data };
            },
          };
        },
      };
    },
  };

  const pickedReads = [];
  const pool = {
    async run(_fn, args) {
      pickedReads.push((typeof args === 'function' ? args() : args)[2]);
      return { candles: [{ x: 5, o: -5, h: -8, l: -2, c: -6 }], pitch: 4, width: 2, colors: { up: [0, 192, 135], down: [240, 40, 60] }, warnings: [] };
    },
  };

  try {
    globalThis.createImageBitmap = async () => fakeBitmap(W, H);
    const photo = new Photo(pool, () => {}, () => {}, () => {});
    await photo.open({ name: 'edge.png' });
    calls.length = 0;

    // Bật chế độ tự chỉ màu (click nút #pick)
    els.get('pick').onclick({ detail: 1 });

    // Chạm 1: sát góc phải-dưới (9, 9) — màu xanh tăng [0, 192, 135]
    emit('shot', 'pointerdown', { isPrimary: true, button: 0, pointerId: 1, pointerType: 'mouse', clientX: 9, clientY: 9 });
    emit('shot', 'pointerup', { pointerId: 1 });
    // Chạm 2: sát góc trái-trên (0, 0) — màu đỏ giảm [240, 40, 60]
    emit('shot', 'pointerdown', { isPrimary: true, button: 0, pointerId: 2, pointerType: 'mouse', clientX: 0, clientY: 0 });
    emit('shot', 'pointerup', { pointerId: 2 });
    await new Promise(setImmediate);

    assert.equal(calls.length >= 2, true);
    for (const c of calls.slice(0, 2)) {
      assert.ok(c.x >= 0 && c.y >= 0, `getImageData không được âm: ${JSON.stringify(c)}`);
      assert.ok(c.x + c.w <= W && c.y + c.h <= H, `getImageData không được tràn khỏi biên ảnh ${W}x${H}: ${JSON.stringify(c)}`);
    }
    const chosen = pickedReads.at(-1);
    assert.deepEqual(chosen[0], [0, 192, 135], 'chạm mép phải-dưới phải lấy đúng màu xanh, không lấy [0,0,0] ngoài biên');
    assert.deepEqual(chosen[1], [240, 40, 60], 'chạm mép trái-trên phải ưu tiên đúng điểm (0,0) màu đỏ, không bị lệch tâm sang nền trắng');
  } finally {
    for (const [k, v] of Object.entries(prev)) {
      if (v === undefined) delete globalThis[k];
      else globalThis[k] = v;
    }
  }
});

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

test('Photo.open() cắt ngang lượt đọc cũ: huỷ worker đang chạy, chặn ảnh cũ ghi đè lỗi/trạng thái ảnh mới và không kẹt spinner khi getImageData lỗi', async () => {
  const h = makeHarness();
  try {
    const changes = [];
    const stopped = [];
    let getImageDataFail = false;

    // Tạo lại Photo để theo dõi đầy đủ onChange và pool.stop('read')
    const queue = [];
    const pool = {
      run(fn, args) {
        return new Promise((resolve, reject) => queue.push({ fn, args, resolve, reject }));
      },
      stop(fn) {
        stopped.push(fn);
      },
    };
    const photo = new Photo(pool, (err, fresh) => changes.push({ err, fresh, candles: photo.candles.slice() }), () => {}, () => {});

    // 1) Ảnh A đang đọc trong worker; mở ảnh B lỗi -> phải huỷ worker 'read', báo lỗi, hạ spinner; ảnh A trả về muộn không được ghi đè.
    globalThis.createImageBitmap = async blob => (blob.bad ? null : fakeBitmap(200, 120));
    const openA = photo.open({ name: 'a.png' });
    while (queue.length < 1) await new Promise(setImmediate);
    assert.equal(photo.reading, true);

    await assert.rejects(() => photo.open({ name: 'bad.png', bad: true }), /Không mở được tệp này/);
    assert.deepEqual(stopped, ['read'], 'khi mở ảnh mới lúc worker đang đọc ảnh cũ, phải gọi pool.stop("read") đúng 1 lần');
    assert.equal(photo.reading, false, 'mở ảnh B lỗi phải hạ trạng thái đang đọc');
    assert.equal(h.els.get('shot-wait').hidden, true);

    queue[0].resolve({
      candles: [{ x: 111, o: -10, h: -20, l: -5, c: -15 }],
      pitch: 10, width: 6, colors: { up: [0, 192, 135], down: [246, 70, 93] }, warnings: [],
    });
    await openA;
    assert.equal(changes.length, 0, 'lượt đọc cũ của ảnh A trả về muộn không được bắn onChange làm xoá thông báo lỗi ảnh B');
    assert.equal(photo.candles.length, 0, 'lượt đọc cũ của ảnh A không được ghi đè danh sách nến');

    // 2) Ảnh C đang đọc trong worker; mở ảnh D hợp lệ nhưng giải mã chậm -> ảnh C xong giữa lúc D giải mã không được hạ spinner sớm.
    let releaseDecodeD = null;
    globalThis.createImageBitmap = blob => {
      if (blob.slow) return new Promise(r => { releaseDecodeD = () => r(fakeBitmap(220, 140)); });
      return Promise.resolve(fakeBitmap(200, 120));
    };
    const openC = photo.open({ name: 'c.png' });
    while (queue.length < 2) await new Promise(setImmediate);

    const openD = photo.open({ name: 'd.png', slow: true });
    while (!releaseDecodeD) await new Promise(setImmediate);
    assert.deepEqual(stopped, ['read', 'read'], 'mở ảnh D trong lúc ảnh C đang chạy worker phải huỷ worker của ảnh C');

    // Ảnh C trả kết quả muộn đúng lúc ảnh D vẫn đang chờ createImageBitmap
    queue[1].resolve({
      candles: [{ x: 222, o: -10, h: -20, l: -5, c: -15 }],
      pitch: 10, width: 6, colors: { up: [0, 192, 135], down: [246, 70, 93] }, warnings: [],
    });
    await openC;
    assert.equal(photo.reading, true, 'lượt đọc cũ của ảnh C hoàn tất trong lúc ảnh D đang giải mã không được tắt spinner sớm');
    assert.equal(h.els.get('shot-wait').hidden, false);
    assert.equal(changes.length, 0, 'ảnh C bị cắt ngang không được bắn onChange');

    // Cho ảnh D giải mã xong và đọc xong
    releaseDecodeD();
    while (queue.length < 3) await new Promise(setImmediate);
    queue[2].resolve({
      candles: [{ x: 444, o: -10, h: -20, l: -5, c: -15 }],
      pitch: 10, width: 6, colors: { up: [10, 180, 90], down: [220, 50, 70] }, warnings: [],
    });
    await openD;
    assert.equal(photo.reading, false);
    assert.equal(h.els.get('shot-wait').hidden, true);
    assert.equal(changes.length, 1);
    assert.equal(photo.candles[0].x, 444, 'kết quả cuối cùng phải là của ảnh D');

    // 3) Mở nối tiếp bình thường khi không có worker chạy: không được gọi pool.stop('read') để giữ worker ấm.
    const stopsBefore = stopped.length;
    const openE = photo.open({ name: 'e.png' });
    while (queue.length < 4) await new Promise(setImmediate);
    assert.equal(stopped.length, stopsBefore, 'mở ảnh mới khi không có lượt đọc nào đang chạy không được dừng worker đang ấm');
    queue[3].resolve({
      candles: [{ x: 555, o: -10, h: -20, l: -5, c: -15 }],
      pitch: 10, width: 6, colors: { up: [10, 180, 90], down: [220, 50, 70] }, warnings: [],
    });
    await openE;

    // 4) getImageData ném lỗi trong read(): phải đi qua catch/finally, hạ spinner và báo lỗi qua onChange thay vì kẹt reading = true.
    const origGetContext = photo.image.getContext.bind(photo.image);
    photo.image.getContext = (...args) => {
      const ctx = origGetContext(...args);
      return {
        ...ctx,
        getImageData(...gArgs) {
          if (getImageDataFail) throw new RangeError('Out of memory in getImageData');
          return ctx.getImageData(...gArgs);
        },
      };
    };
    getImageDataFail = true;
    await photo.read();
    assert.equal(photo.reading, false, 'khi getImageData ném lỗi, photo.reading không được kẹt ở true');
    assert.equal(h.els.get('shot-wait').hidden, true);
    assert.ok(changes.at(-1).err instanceof RangeError, 'lỗi getImageData phải được chuyển tới onChange để hiện thông báo');
  } finally {
    h.restore();
  }
});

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


