// Kiểm thử vòng đời ImageBitmap và canvas nền của Photo.open(): chống rò rỉ bộ nhớ GPU, giữ sạch trạng thái khi lỗi hoặc đổi ảnh liên tiếp.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Photo } from '../web/js/ui/photo.js';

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
    addEventListener() {},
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
      reads.push({ fn, args });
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
