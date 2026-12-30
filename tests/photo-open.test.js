// Kiểm thử vòng đời ImageBitmap/canvas của Photo.open(), tỷ lệ ảnh cực dài, chọn màu sát mép và cắt ngang lượt đọc cũ.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Photo } from '../web/js/ui/photo.js';
import { makeHarness, fakeBitmap } from './helpers/photo-harness.js';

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
