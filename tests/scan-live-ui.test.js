// Khung chat AI trên nến thật: hỏi thì chờ nến rồi trả lời một thẻ, nến mới đóng thì viết lại ngay trên thẻ đó, và chỉ hỏi sàn khi còn người xem.
import test, { mock } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import path from 'node:path';
import { FakeBinance } from './fake-binance.js';
import './fake-browser.js';
import { miniDom } from './helpers/mini-dom.js';
import { createScanAdvisor } from '../web/js/core/scan-ai.js';

const dir = path.resolve(import.meta.dirname, '../web/data') + '/', man = JSON.parse(await readFile(dir + 'manifest.json'));
const M = 60000, END = Math.max(...Object.values(man.assets).map(a => a.tf['1m'].end));
mock.timers.enable({ apis: ['setTimeout', 'Date'], now: END });
performance.now = () => Date.now() - END;
const site = new FakeBinance(man, () => Date.now());
let down = false;
globalThis.fetch = async u => {
  u = String(u);
  if (u.startsWith('file:')) return new Response(await readFile(new URL(u.split('?')[0])));
  if (down) throw new TypeError('Failed to fetch');
  const { status, body } = site.reply(new URL(u));
  return Response.json(body, { status });
};
globalThis.scheduler = { yield: async () => {} };
globalThis.addEventListener = () => {};
globalThis.document = miniDom().doc;

const { Store } = await import('../web/js/service/store.js');
const { ScanChat } = await import('../web/js/ui/scan-chat.js');
const { ScanLive } = await import('../web/js/ui/scan-live.js');
const stores = await Store.open(pathToFileURL(dir));
const asks = () => site.calls.filter(u => u.includes('/klines'));
const close = (step = 5 * M) => mock.timers.tick(step - Date.now() % step + 3000);

/** Mở khung chat; photo: đã có ảnh đọc được chưa. */
function open({ photo = false, all = stores, asset = 'BTC', ...rest } = {}) {
  const { doc, $ } = miniDom('scan-ai', 'scan-ai-status', 'scan-ai-reset');
  globalThis.document = doc;
  const saw = { follows: 0, photos: 0 };
  /** @type {any} */ let live = null;
  const chat = new ScanChat({ onAsk: text => live.ask(text) });
  live = new ScanLive({ ...rest, chat, stores: () => all, asset: () => asset, hasPhoto: () => photo, onFollow: () => { saw.follows++; }, onPhoto: () => { saw.photos++; chat.updateSnapshot({ candles: [{ x: 0, o: 1, h: 3, l: 1, c: 2, guess: false }], span: [0, 0] }); } });
  site.calls.length = 0;
  const log = $('scan-ai-log'), cards = () => log.querySelectorAll('.ai-answer').map(a => a.parentElement);
  const loaded = async () => { while (live.on && !live.feed) await new Promise(setImmediate); };
  /** Một nhịp như Live: hỏi sàn, rồi báo được hay không. */
  const beat = async () => { await loaded(); return live.beat(await live.feed.poll().then(() => true, () => false)); };
  return { chat, live, saw, $, doc, log, cards, loaded, beat, last: () => cards().at(-1), chips: () => $('scan-ai').querySelectorAll('.ai-chip').map(b => b.textContent) };
}

test('màn chào có nút hỏi nến thật; bấm vào thì báo đang lấy nến, có nến thì trả lời đúng một thẻ 0/1', async () => {
  const p = open(), start = p.log.querySelectorAll('.ai-starter').find(b => b.textContent === 'BTC 5 phút');
  start.click(); assert.match(p.log.textContent, /Đang lấy nến BTC 5 phút từ Binance/); assert.equal(p.cards().length, 0);
  await p.loaded(); assert.equal(p.saw.follows, 1, 'phải báo để trang bắt đầu hỏi sàn'); await p.beat();
  assert.equal(p.cards().length, 1); assert.doesNotMatch(p.log.textContent, /Đang lấy nến/); assert.equal(asks().length, 1);
  const text = p.last().textContent;
  assert.match(text, /Chọn [01] \(nến (?:tăng|giảm)\) cho nến BTC 5 phút mở lúc \d\d:\d\d/); assert.match(text, /\d+\/100 bài/); assert.match(text, /đúng \d\d,\d% trong \d\.\d{3} lần/); assert.match(text, /Chấm theo 11 nhóm/);
  assert.equal(p.last().querySelectorAll('tbody')[0].children.length, 13); assert.deepEqual(p.chips().slice(0, 2), ['BTC 15 phút', 'ETH 5 phút']);
  assert.deepEqual(p.last().querySelectorAll('[data-ai-act]').map(b => b.getAttribute('data-ai-act')), ['copy'], 'nến thật thì không có nút của ảnh');
  assert.equal(p.$('scan-ai-status').textContent, 'BTC 5 phút · trực tiếp'); p.live.destroy();
});

test('nến mới đóng thì viết lại ngay trên thẻ đó: không thêm câu nào, phần đang mở và nút đang chọn giữ nguyên', async () => {
  const p = open(); p.chat.ask('ETH 5 phút'); close(); await p.beat();
  const card = p.last(), groups = card.querySelector('.ai-groups'), copy = card.querySelector('[data-ai-act=copy]'), was = card.querySelector('.ai-answer').textContent, bubbles = p.log.children.length;
  groups.setAttribute('open', ''); copy.focus();
  mock.timers.tick(2000); await p.beat(); assert.equal(card.querySelector('.ai-answer').textContent, was, 'nến chưa đóng thì câu trả lời đứng yên');
  close(); await p.beat();
  assert.notEqual(card.querySelector('.ai-answer').textContent, was, 'nến kế tiếp mở ở giờ khác'); assert.equal(p.log.children.length, bubbles);
  assert.ok(card.querySelector('.ai-groups') === groups && groups.hasAttribute('open')); assert.equal(p.doc.activeElement, copy); assert.ok(card.contains(copy));
  assert.match(card.textContent, /Từ lúc bạn mở ETH 5 phút: đúng [01]\/1 lần chọn/); p.live.destroy();
});

test('dòng giá chạy mỗi giây nằm ngoài vùng đọc to; dòng trạng thái và câu trả lời không đổi theo', async () => {
  const p = open(); p.chat.ask('SOL 5 phút'); close(); await p.beat(); p.live.tick();
  const line = p.last().querySelector('.ai-live'), first = line.textContent, rest = p.last().textContent.replace(first, ''), status = p.$('scan-ai-status').textContent;
  assert.equal(line.getAttribute('aria-live'), 'off'); assert.match(first, /^\d+,\d+ USDT · nến này [+−]?\d+,\d+% · đóng sau \d\d:\d\d$/);
  mock.timers.tick(1000); p.live.tick(); assert.notEqual(line.textContent, first);
  assert.equal(p.last().textContent.replace(line.textContent, ''), rest); assert.equal(p.$('scan-ai-status').textContent, status); p.live.destroy();
});

test('đang xem nến thật: hỏi râu nến thì trả lời ngay không hỏi lại sàn, gõ khung hay đồng khác thì đổi dãy', async () => {
  const p = open(); p.chat.ask('BTC 5 phút'); await p.beat(); const { length } = asks(), old = p.last();
  p.chat.ask('Râu nến'); assert.equal(p.cards().length, 2); assert.match(p.last().textContent, /100 nến BTC 5 phút vừa đóng: râu trên/); assert.match(p.last().textContent, /Đúng đã đo \d\d,\d%/); assert.equal(asks().length, length);
  assert.ok(old.querySelector('.ai-live').hidden, 'chỉ thẻ mới nhất còn chạy giá');
  p.chat.ask('15 phút'); await new Promise(setImmediate); assert.equal(p.live.feed.tf, '15m'); assert.match(p.log.textContent, /Đang lấy nến BTC 15 phút/); await p.beat(); assert.match(p.last().textContent, /nến BTC 15 phút mở lúc/);
  p.chat.ask('còn LINK'); await p.beat(); assert.match(p.last().textContent, /nến LINK 15 phút mở lúc/); assert.equal(p.cards().length, 4); p.live.destroy();
});

test('đổi đồng đúng lúc đồng cũ đang chấm dở: nến của đồng cũ không được trả lời câu hỏi về đồng mới', async () => {
  const p = open(); p.chat.ask('BTC 5 phút'); await p.beat(); const before = p.cards().length; close(); await p.live.feed.poll();
  const old = p.live.beat(true); p.chat.ask('ETH 15 phút'); await old; assert.equal(p.cards().length, before); assert.match(p.log.children.at(-1).textContent, /^Đang lấy nến ETH 15 phút/);
  await p.beat(); assert.match(p.last().querySelector('.ai-answer').textContent, /nến ETH 15 phút mở lúc/); p.live.destroy();
});

test('chưa nối được sàn thì nói đang thử lại, nối được thì trả lời câu đã hỏi', async () => {
  const p = open(); down = true; p.chat.ask('BNB 15 phút'); await p.beat();
  assert.match(p.log.textContent, /Chưa nối được với Binance, đang thử lại/); assert.equal(p.cards().length, 0); await p.beat(); assert.equal(p.log.children.length, 2, 'chờ lâu cũng chỉ một dòng chờ');
  down = false; await p.beat(); assert.equal(p.cards().length, 1); assert.doesNotMatch(p.log.textContent, /thử lại/); assert.match(p.last().textContent, /nến BNB 15 phút/); p.live.destroy();
});

test('hỏi dồn khi đang chờ nến thì trả lời đủ từng câu; đổi sang đồng khác thì thôi chờ đồng cũ; chờ lâu thì nói vẫn đang chờ nến', async () => {
  const p = open(); p.chat.ask('BTC 5 phút'); p.chat.ask('Râu nến'); await p.beat();
  assert.equal(p.cards().length, 2); assert.match(p.cards()[0].textContent, /Chọn [01] /); assert.match(p.cards()[1].textContent, /râu trên/); assert.equal(p.log.textContent.match(/Đang lấy nến/g), null);
  p.chat.ask('ETH 5 phút'); p.chat.ask('SOL 15 phút'); for (let k = 0; k < 9; k++) p.live.tick(); assert.match(p.log.textContent, /Đang lấy nến SOL 15 phút/); assert.doesNotMatch(p.log.textContent, /Đang lấy nến ETH/);
  p.live.tick(); assert.match(p.log.textContent, /Lâu hơn thường lệ, vẫn đang chờ nến từ Binance/); await p.beat(); assert.equal(p.cards().length, 3); assert.match(p.last().textContent, /nến SOL 15 phút/); p.live.destroy();
});

const PHOTO = { candles: Array.from({ length: 30 }, (_, i) => ({ x: i, o: 100 + i, h: 103 + i, l: 99 + i, c: 102 + i, guess: false })), span: [0, 29] };
test('gửi ảnh kèm câu hỏi rồi hỏi luôn nến thật: bên nào xong trước thì trả lời trước, không bên nào nuốt câu của bên kia', async () => {
  const p = open(); p.$('scan-ai-input').value = 'Râu nến'; p.chat.onImageSent(new Blob(['x'])); p.chat.ask('BTC 5 phút');
  await p.beat(); assert.match(p.last().textContent, /Chọn [01] /); p.chat.updateSnapshot(PHOTO, { autoReply: true }); p.live.again(); assert.match(p.last().textContent, /30 nến \(#1–#30\): râu trên/, 'câu gõ kèm ảnh vẫn được trả lời'); assert.equal(p.$('scan-ai-status').textContent, 'BTC 5 phút · trực tiếp');
  const q = open(); q.chat.ask('ETH 5 phút'); q.chat.updateSnapshot(PHOTO, { autoReply: true }); q.live.again();
  assert.match(q.log.children.at(-1).textContent, /^Đang lấy nến ETH 5 phút/, 'ảnh xong trước thì dòng chờ nến vẫn còn'); await q.beat(); assert.equal(q.cards().length, 2); assert.match(q.last().textContent, /nến ETH 5 phút/); assert.doesNotMatch(q.log.textContent, /Đang lấy/); p.live.destroy(); q.live.destroy();
});

test('giá dừng quá một phút thì thẻ thôi chọn 0/1 và nói giá dừng từ lúc nào; có giá lại thì chọn lại', async () => {
  const p = open(); p.chat.ask('BTC 15 phút'); close(15 * M); await p.beat(); assert.match(p.last().textContent, /Chọn [01] /);
  down = true; mock.timers.tick(62_000); await p.beat(); p.live.tick();
  assert.match(p.last().querySelector('.ai-answer').textContent, /^Giá BTC 15 phút dừng từ \d\d:\d\d, nên chưa chọn/); assert.doesNotMatch(p.last().textContent, /\d+\/100/); assert.match(p.last().querySelector('.ai-live').textContent, /^Giá lúc \d\d:\d\d/); assert.equal(p.$('scan-ai-status').textContent, 'BTC 15 phút · mất kết nối');
  down = false; await p.beat(); assert.match(p.last().querySelector('.ai-answer').textContent, /^Chọn [01] /); assert.equal(p.$('scan-ai-status').textContent, 'BTC 15 phút · trực tiếp'); assert.equal(p.cards().length, 1); p.live.destroy();
});

test('dừng theo dõi thì thôi hỏi sàn và thẻ cũ đứng yên; nhắc tới ảnh thì quay về ảnh đã gửi', async () => {
  const p = open({ photo: true }); p.chat.ask('BTC 5 phút'); await p.beat(); const card = p.last(), { follows } = p.saw;
  p.chat.ask('xem lại ảnh'); assert.equal(p.live.feed, null); assert.equal(p.saw.follows, follows + 1); assert.equal(p.saw.photos, 1);
  assert.equal(p.cards().length, 2); assert.match(p.last().textContent, /1 nến \(#1–#1\)/); assert.ok(card.querySelector('.ai-live').hidden); assert.match(p.$('scan-ai-status').textContent, /^1 nến/);
  const text = card.textContent; close(); await p.live.beat(true); p.live.tick(); assert.equal(card.textContent, text);
  p.chat.ask('Râu nến'); assert.doesNotMatch(p.last().textContent, /BTC 5 phút vừa đóng/); p.live.destroy();
});

test('phần chấm 100 bài chỉ tải khi có người hỏi nến thật; tải hỏng thì nói rõ rồi thôi chờ, hỏi lại thì tải lại; đổi ý lúc đang tải thì không theo nữa', async () => {
  let loads = 0, broken = true; const real = () => import('../web/js/service/ai-live.js');
  const p = open({ photo: true, load: async () => { loads++; if (broken) throw new TypeError('Failed to fetch dynamically imported module'); return real(); } });
  p.chat.ask('Mẹo chụp ảnh rõ'); assert.equal(loads, 0); p.chat.ask('BTC 5 phút'); await p.loaded();
  assert.equal(loads, 1); assert.match(p.log.textContent, /Chưa tải được phần chấm nến/); assert.doesNotMatch(p.log.textContent, /Đang lấy nến/); assert.equal(p.live.on, false); assert.equal(p.live.feed, null);
  broken = false; p.chat.ask('BTC 5 phút'); await p.beat(); assert.match(p.last().textContent, /Chọn [01] /); p.live.destroy();
  let give = () => {}; const q = open({ photo: true, load: () => new Promise(ok => { give = () => ok(real()); }) }); q.chat.ask('ETH 5 phút'); q.chat.ask('xem lại ảnh'); give(); await new Promise(setImmediate); await new Promise(setImmediate);
  assert.equal(q.live.feed, null, 'đã về ảnh thì tải xong cũng không hỏi sàn'); q.live.destroy();
});

test('đồng lạ hay kho chưa mở thì nói thẳng, không đưa nến của đồng khác và không hỏi sàn', () => {
  const p = open(); p.chat.ask('DOGE 5 phút'); assert.match(p.log.textContent, /Kho chỉ có nến BTC, ETH, BNB, SOL, LINK, chưa có DOGE/); assert.equal(p.live.feed, null); assert.equal(p.saw.follows, 0);
  const q = open({ all: null, asset: null }); q.chat.ask('ETH 15 phút'); assert.match(q.log.textContent, /Kho nến chưa mở xong/); assert.equal(q.live.feed, null);
  q.chat.ask('Mẹo chụp ảnh rõ'); assert.match(q.last().textContent, /Phân tích 100% tại máy/, 'câu không cần nến thật thì vẫn trả lời như cũ');
});

test('câu trả lời chép ra là bản mới nhất, và khung chat gỡ bỏ thì không còn gì chạy tiếp', async () => {
  const p = open(), copied = []; Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async s => { copied.push(s); } } });
  p.chat.ask('ETH 15 phút'); close(15 * M); await p.beat(); close(15 * M); await p.beat(); const answer = p.last().querySelector('.ai-answer').textContent;
  p.last().querySelector('[data-ai-act=copy]').click(); await new Promise(setImmediate); assert.ok(copied[0].startsWith(answer)); assert.match(copied[0], /đúng \d\d,\d%/);
  p.chat.destroy(); p.live.destroy(); await p.live.beat(true); p.live.tick(); assert.equal(p.live.feed, null); Reflect.deleteProperty(navigator, 'clipboard');
});

test('trả lời về ảnh vẫn đúng từng chữ như trước khi có nến thật', () => {
  const p = open(); p.chat.updateSnapshot(PHOTO, { autoReply: true });
  const { answer, bullets } = createScanAdvisor().reason(PHOTO, ''); assert.ok(p.last().textContent.includes(answer)); for (const b of bullets) assert.ok(p.last().textContent.includes(b));
  assert.deepEqual(p.last().querySelectorAll('[data-ai-act]').map(b => b.textContent), ['Đối chiếu 20 đoạn', 'Chỉnh ảnh', 'Sao chép']); assert.ok(p.last().querySelector('.ai-live').hidden && p.last().querySelector('.ai-groups').hidden); assert.equal(p.$('scan-ai-status').textContent, '30 nến');
});
