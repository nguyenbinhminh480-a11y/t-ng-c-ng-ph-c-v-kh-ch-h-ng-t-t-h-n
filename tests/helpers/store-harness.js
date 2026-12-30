// Môi trường giả lập máy chủ kho nến, sàn Binance và kệ lưu trữ cục bộ cho bộ kiểm thử tests/store-*.test.js.
import { FakeBinance } from '../fake-binance.js';
import { candles, edition, pack, START, HOUR } from '../fake-store.js';
import { allScores, best } from '../oracle.js';
import { shelf, boxes, disk, other } from '../fake-browser.js';

export { FakeBinance, candles, edition, pack, START, HOUR, allScores, best, shelf, boxes, disk, other };

/** Trạng thái máy chủ có thể đổi từng phần trong từng bài kiểm của tiến trình test hiện tại. */
export const env = {
  menu: null,
  files: null,
  sea: null,
  asked: [],
  how: body => new Response(body),
  visits: 0,
  name: 0,
};

export const tick = performance.now.bind(performance);
performance.now = () => tick() + env.visits * 36e5;
globalThis.fetch = async (u, init = {}) => {
  const url = new URL(u);
  env.asked.push(url.pathname);
  if (url.hostname === 'data-api.binance.vision') {
    const { status, body } = env.sea.reply(url);
    return Response.json(body, { status });
  }
  if (url.pathname.endsWith('manifest.json')) return env.how(JSON.stringify(env.menu), init);
  const f = env.files[url.pathname.replace('/data/', '')];
  return f ? env.how(f, init) : new Response('', { status: 404 });
};

export const { Store } = await import('../../web/js/service/store.js');
export const { decode } = await import('../../web/js/core/codec.js');
export const { contextMeta } = await import('../../web/js/core/score.js');
export const { Pool } = await import('../../web/js/service/pool.js');
export const { search } = await import('../../web/js/service/search.js');
export const { run } = await import('../../web/js/service/jobs.js');
export const { pull } = await import('../../web/js/io/net.js');
export const { now: exchangeNow } = await import('../../web/js/io/binance.js');
export const { stopwatch, notes } = await import('../../web/js/service/journal.js');

export const pool = { run: async (op, args) => run({ op, args: args() }), stop() {} };

export const serve = (menuOf, filesOf = menuOf) => {
  env.menu = menuOf.manifest;
  env.files = filesOf.files;
};

export const flat = (rows, a, b) => rows.slice(a, b).flat();

/** Trang vừa mở khi máy chủ đang có bản dài opened; sàn đang ở nến thứ rows.length. */
export async function visit(rows, opened) {
  const e = edition(rows.slice(0, opened));
  serve(e);
  shelf.clear();
  boxes.tail?.clear();
  disk.quota = Infinity;
  env.asked = [];
  env.visits++;
  env.how = body => new Response(body);
  env.sea = new FakeBinance(e.manifest, () => START + rows.length * HOUR + 5000);
  env.sea.paint['BTC/1h'] = { from: 0, px: rows.flat().map(v => v / 100) };
  return (await Store.open(new URL(`http://kho${env.name++}.test/data/`))).BTC;
}
