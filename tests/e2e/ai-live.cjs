// Kịch bản con AI trên nến thật: hỏi, chọn 0/1, nến mới đóng, đổi đồng, mất mạng, khổ điện thoại.
const { assert, devices, M, market, open, openScan, upload, covered, noSideScroll, fair, says, text } = require('./harness.cjs');

const CARD = '.ai-msg-ai:last-child', ANSWER = `${CARD} .ai-answer`, SHORT = `${CARD} .ai-text`, TICK = `${CARD} .ai-live`, STATUS = '#scan-ai-status';
/** Thẻ trả lời chỉ có mặt khi đã có nến: chờ nó hiện ra rồi mới đọc chữ. */
const answers = async (p, re, sel = ANSWER) => { await p.waitForSelector(sel, { state: 'visible' }); await says(p, sel, re); };
const ask = async (p, q) => { await p.fill('#scan-ai-input', q); await p.press('#scan-ai-input', 'Enter'); };
/** Những dãy nến đã hỏi sàn kể từ lần trước. */
const lines = site => [...new Set(site.calls.splice(0).filter(u => u.includes('/klines')).map(u => { const q = new URL(u).searchParams; return `${q.get('symbol')}/${q.get('interval')}`; }))].sort();
/** Chờ thêm ba nhịp hỏi sàn rồi xem đã hỏi những dãy nào. Giờ trong trang là giờ giả, yêu cầu mạng thì đi thật nên mỗi nhịp phải chờ nó tới nơi. */
const nowAsking = async (p, site) => { await p.waitForTimeout(200); lines(site); for (let k = 0; k < 3; k++) { await p.clock.runFor(2100); await p.waitForTimeout(100); } return lines(site); };
/** Cây tiếp cận của màn hình, bỏ số và mũi tên tăng giảm: giá và giờ đổi liên tục. */
const shape = async p => (await p.locator('#view-match').ariaSnapshot()).replaceAll(/[+−]?\d[\d.,:]*|[▲▼]/g, '#');

const tests = {
  async 'máy tính: AI lấy nến thật rồi chọn 0/1; nến mới đóng thì viết lại tại chỗ; chỉ hỏi sàn dãy nến đang xem'(br) {
    const site = await market(), p = await open(br, 'ainen', { viewport: { width: 1200, height: 800 } }, site);
    await says(p, '#lv-state', /^Trực tiếp$/); const home = await shape(p);
    await openScan(p, { sample: false }); assert.deepEqual(await nowAsking(p, site), [], 'chưa hỏi nến thật thì mục AI không hỏi sàn');
    await p.click('.ai-starter:text-is("BTC 5 phút")');
    await answers(p, /^Chọn [01] \(nến (?:tăng|giảm)\) cho nến BTC 5 phút mở lúc \d\d:\d\d: thêm 1 chuỗi đạt \d+\/100 bài, thêm 0 đạt \d+\/100/);
    assert.deepEqual(lines(site), ['BTCUSDT/5m']); await says(p, STATUS, /^BTC 5 phút · trực tiếp$/);
    const body = await text(p, CARD); assert.match(body, /đúng \d\d,\d% trong \d\.\d{3} lần/); assert.match(body, /Đúng đã đo \d\d,\d%/);
    await answers(p, /USDT · nến này [+−]?\d+,\d\d% · đóng sau \d\d:\d\d$/, TICK);
    const was = await text(p, ANSWER), price = await text(p, TICK), bubbles = await p.locator('.ai-msg').count();
    await p.click('.ai-groups summary'); assert.equal(await p.locator('.ai-table tbody tr').count(), 13); await p.focus(`${CARD} [data-ai-act=copy]`);
    await p.clock.runFor(2000); assert.notEqual(await text(p, TICK), price, 'giờ đếm ngược phải chạy'); assert.equal(await text(p, ANSWER), was);
    await site.forward(p, 2 * M); await p.waitForFunction(([sel, old]) => document.querySelector(sel).textContent !== old, [ANSWER, was]);
    assert.equal(await p.locator('.ai-msg').count(), bubbles, 'nến mới đóng thì không được thêm câu nào'); assert.ok(await p.isVisible('.ai-table'), 'bảng nhóm đang mở phải còn mở');
    assert.equal(await p.evaluate(() => document.activeElement?.getAttribute('data-ai-act')), 'copy', 'nút đang chọn phải còn được chọn');
    await ask(p, 'còn ETH khung 15 thì sao'); await answers(p, /^Chọn [01] .*nến ETH 15 phút mở lúc/); assert.deepEqual(await nowAsking(p, site), ['ETHUSDT/15m'], 'đổi dãy thì thôi hỏi dãy cũ');
    await ask(p, 'có nên mua không'); await answers(p, /^Không dự báo giá, không tín hiệu mua\/bán/);
    await ask(p, 'DOGE 5 phút'); await answers(p, /^Kho chỉ có nến BTC, ETH, BNB, SOL, LINK, chưa có DOGE/, SHORT);
    await p.click('#src-live'); await says(p, '#lv-state', /^Trực tiếp$/); assert.deepEqual(await nowAsking(p, site), ['BTCUSDT/5m'], 'về màn chính thì chỉ hỏi dãy của màn chính');
    assert.equal(await shape(p), home, 'màn hình chính phải y như trước khi dùng AI'); await noSideScroll(p); await p.done();
  },
  async 'máy tính: AI mất mạng thì thôi chọn 0/1, có mạng lại thì chọn tiếp; gửi ảnh thì quay về ảnh'(br) {
    const site = await market(), p = await open(br, 'aimatmang', { viewport: { width: 1200, height: 800 } }, site); await openScan(p, { sample: false });
    site.down = true; await ask(p, 'SOL 15 phút'); await answers(p, /^Chưa nối được với Binance, đang thử lại/, SHORT);
    site.down = false; await p.clock.runFor(11_000); await answers(p, /^Chọn [01] .*nến SOL 15 phút/);
    site.down = true; await site.forward(p, 70_000); await answers(p, /^Giá SOL 15 phút dừng từ \d\d:\d\d, nên chưa chọn 0\/1/);
    assert.doesNotMatch(await text(p, CARD), /\d+\/100/, 'giá cũ thì không còn số bài đạt'); await says(p, STATUS, /^SOL 15 phút · mất kết nối$/);
    site.down = false; await p.clock.runFor(11_000); await answers(p, /^Chọn [01] /); await says(p, STATUS, /^SOL 15 phút · trực tiếp$/);
    await upload(p, '59.png'); await says(p, STATUS, /^\d+ nến$/); assert.deepEqual(await nowAsking(p, site), [], 'đã chuyển sang ảnh thì thôi hỏi sàn'); assert.ok(await p.isHidden('#error')); await p.done();
  },
  async 'máy tính: AI tải hỏng phần chấm nến thì nói rõ, có mạng lại chỉ cần hỏi lại'(br) {
    const site = await market(), p = await open(br, 'aitaihong', { viewport: { width: 1200, height: 800 } }, site); await openScan(p, { sample: false });
    await p.route(/ai-live/, r => r.abort()); await ask(p, 'BTC 5 phút'); await answers(p, /^Chưa tải được phần chấm nến/, SHORT);
    await p.unroute(/ai-live/); await ask(p, 'BTC 5 phút'); await answers(p, /^Chọn [01] .*nến BTC 5 phút/); await p.done();
  },
};
for (const [look, colorScheme] of [['sáng', 'light'], ['tối', 'dark']])
  tests[`điện thoại: AI trên nến thật đạt chuẩn tiếp cận và vừa màn hình hẹp, giao diện ${look}`] = async br => {
    const { defaultBrowserType, ...phone } = devices['iPhone 13'], p = await open(br, `aidt-${colorScheme}`, { ...phone, viewport: { width: 320, height: 640 }, colorScheme }, await market()); await openScan(p, { sample: false });
    await p.tap('.ai-starter:text-is("BTC 15 phút")'); await answers(p, /^Chọn [01] .*nến BTC 15 phút/); await p.tap('.ai-groups summary'); await p.waitForSelector('.ai-table', { state: 'visible' });
    await noSideScroll(p); assert.ok(await p.$eval('.ai-log', e => e.scrollWidth <= e.clientWidth), 'bảng nhóm làm khung chat tràn ngang');
    const low = await p.$$eval('#by-photo button, #by-photo summary', all => all.filter(b => b.checkVisibility() && b.getBoundingClientRect().height < 43.5).map(b => `${b.textContent.trim() || b.getAttribute('aria-label')}: ${b.getBoundingClientRect().height}`));
    assert.deepEqual(low, [], 'đích chạm phải cao ít nhất 44px'); await fair(p, 'AI trên nến thật'); assert.deepEqual(await covered(p), [], 'cái đang chọn bị che'); await p.snap('the'); await p.done();
  };

module.exports = tests;
