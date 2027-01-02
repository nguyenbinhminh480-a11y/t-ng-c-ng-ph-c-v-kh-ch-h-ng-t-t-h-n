// Kiểm thử vòng đời và chống tranh chấp của Results và Finder.
import test from 'node:test';
import assert from 'node:assert/strict';
import { DISPOSE } from '../web/js/core/scope.js';
import { Finder } from '../web/js/ui/finder.js';
import { Results } from '../web/js/ui/results.js';

test('Results.paint(true) không gọi getBoundingClientRect() trong vòng vẽ nóng', () => {
  const prevDoc = globalThis.document;
  const prevIO = globalThis.IntersectionObserver;
  const prevRO = globalThis.ResizeObserver;
  let rectCalls = 0;
  const canvas = {
    clientWidth: 320,
    clientHeight: 132,
    addEventListener() {},
    removeEventListener() {},
    getBoundingClientRect() { rectCalls++; return { top: 0, bottom: 132, height: 132 }; },
    getContext: () => ({ setTransform() {}, beginPath() {}, moveTo() {}, lineTo() {}, stroke() {}, setLineDash() {}, fillRect() {}, fillText() {} }),
  };
  const list = {
    clientWidth: 360,
    clientHeight: 500,
    classList: { toggle() {} },
    addEventListener() {},
    removeEventListener() {},
    replaceChildren() {},
    querySelectorAll: () => [canvas],
  };
  globalThis.ResizeObserver = class { observe() {} disconnect() {} };
  globalThis.IntersectionObserver = class { observe() {} unobserve() {} disconnect() {} };
  globalThis.document = {
    getElementById: id => (id === 'hits' ? list : { hidden: true, textContent: '', replaceChildren() {} }),
    documentElement: { dataset: {} },
  };
  try {
    const res = new Results();
    res.found = { hits: [], n: 5, sample: [1, 2, 1, 2], facts: null, around: null };
    res.paint(true);
    assert.equal(rectCalls, 0, 'Results.paint(true) tuyệt đối không được gọi getBoundingClientRect()');
    res[DISPOSE]();
  } finally {
    globalThis.document = prevDoc;
    globalThis.IntersectionObserver = prevIO;
    globalThis.ResizeObserver = prevRO;
  }
});

test('Results.show() khi gặp lỗi không phải huỷ vẫn giữ #latest mới để again() thử lại đúng lượt', async () => {
  const prevDoc = globalThis.document;
  const prevIO = globalThis.IntersectionObserver;
  const prevRO = globalThis.ResizeObserver;
  const makeEl = (tag = 'div') => ({
    tagName: tag.toUpperCase(),
    className: '',
    hidden: true,
    textContent: '',
    clientWidth: 0,
    clientHeight: 0,
    classList: { toggle() {} },
    setAttribute() {},
    getAttribute: () => null,
    append() {},
    replaceChildren() {},
    addEventListener() {},
    removeEventListener() {},
    querySelectorAll: () => [],
  });
  const byId = new Map([
    ['hits', makeEl('ul')],
    ['empty-hits', makeEl('p')],
    ['signs', makeEl('div')],
    ['signs-name', makeEl('p')],
    ['signs-list', makeEl('ul')],
  ]);
  globalThis.ResizeObserver = class { observe() {} disconnect() {} };
  globalThis.IntersectionObserver = class { observe() {} unobserve() {} disconnect() {} };
  globalThis.document = {
    getElementById: id => byId.get(id) ?? makeEl(),
    createElement: tag => makeEl(tag),
    documentElement: { dataset: {} },
  };
  let calls2 = 0;
  const found1 = {
    n: 1,
    sample: [10, 12, 9, 11],
    realPrice: true,
    facts: null,
    around: null,
    hits: [{
      score: 0.9,
      tf: '5m',
      i: 0,
      near: null,
      store: {
        asset: 'BTC',
        count: () => 2,
        timeOf: () => 1_700_000_000_000,
        range: async () => ({ px: Int32Array.from([10, 12, 9, 11, 11, 13, 10, 12]) }),
      },
    }],
  };
  const found2 = {
    n: 1,
    sample: [20, 22, 19, 21],
    realPrice: true,
    facts: null,
    around: null,
    hits: [{
      score: 0.92,
      tf: '15m',
      i: 0,
      near: null,
      store: {
        asset: 'ETH',
        count: () => 2,
        timeOf: () => 1_700_000_000_000,
        range: async () => {
          calls2++;
          if (calls2 === 1) throw new Error('mạng đứt');
          return { px: Int32Array.from([20, 22, 19, 21, 21, 23, 20, 22]) };
        },
      },
    }],
  };
  try {
    const res = new Results();
    assert.equal(await res.show(found1, 0), true);
    assert.equal(res.found?.sample, found1.sample);
    await assert.rejects(() => res.show(found2, 0), /mạng đứt/);
    await res.again(0);
    assert.equal(calls2, 2, 'again() phải thử lại đúng found2 thay vì quay về found1 cũ');
    assert.equal(res.found?.sample, found2.sample, 'kết quả sau khi thử lại phải là ETH (found2)');
    res[DISPOSE]();
  } finally {
    globalThis.document = prevDoc;
    globalThis.IntersectionObserver = prevIO;
    globalThis.ResizeObserver = prevRO;
  }
});

test('Finder.stop() trong lúc đang chờ from.load() huỷ lượt tìm, không gọi take() hay báo lỗi muộn', async () => {
  const prevDoc = globalThis.document;
  const makeEl = () => ({
    hidden: false,
    checked: true,
    value: 0,
    textContent: '',
    clientWidth: 320,
    onclick: null,
    onchange: null,
    matches: () => false,
    focus() {},
    setAttribute() {},
    replaceChildren() {},
  });
  const byId = new Map([
    ['find', makeEl()],
    ['stop', makeEl()],
    ['lv-auto', makeEl()],
    ['bar', makeEl()],
    ['bar-text', makeEl()],
    ['progress', makeEl()],
    ['error', makeEl()],
  ]);
  globalThis.document = {
    getElementById: id => byId.get(id) ?? makeEl(),
    documentElement: { dataset: {} },
  };
  try {
    /** @type {() => void} */
    let resolveLoad = () => {};
    let took = 0;
    const source = {
      key: 'BTC/5m/1',
      load: () => new Promise(ok => { resolveLoad = () => ok(true); }),
      take: () => {
        took++;
        return { px: [10, 12, 9, 11], meta: null, realPrice: true };
      },
    };
    const finder = new Finder({
      pool: { run: async () => ({ hits: [], rise: [], spent: [0, 0, 0, 0], cuts: [], folds: {} }), stop() {} },
      scope: { list: [{ store: { asset: 'BTC', built: 1, count: () => 0, size: () => 0, block: 10, overlap: 0, tf: {}, jobs: () => [], catchUp: async () => false, timeOf: () => 0, slot: () => 0, renew: async () => false }, tf: '5m' }], bytes: 0 },
      results: { show: async () => true, clear() {} },
      prefs: { get: (_k, _ok, fallback) => fallback, set() {} },
      source: () => source,
      ahead: () => 0,
      free: () => Infinity,
      onIdle() {},
    });
    const pending = finder.start();
    finder.stop();
    resolveLoad();
    await pending;
    assert.equal(took, 0, 'stop() trong lúc from.load() đang chờ không được gọi take() hay mở lượt tìm mới');
    assert.equal(finder.running, false);
  } finally {
    globalThis.document = prevDoc;
  }
});
