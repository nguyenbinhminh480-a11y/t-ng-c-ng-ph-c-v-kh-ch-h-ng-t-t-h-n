// Môi trường giả lập Canvas 2D và ImageBitmap cô lập cho bộ kiểm thử màn ảnh (tests/photo-*.test.js).
import assert from 'node:assert/strict';
import { Photo } from '../../web/js/ui/photo.js';

export function makeHarness({ contextFail = false, drawFail = false } = {}) {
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

export function fakeBitmap(width, height) {
  return {
    width,
    height,
    closed: 0,
    close() { this.closed++; },
  };
}
