// Điều phối chạy bộ kịch bản E2E trình duyệt thật (tách 4 nhóm tại tests/e2e/).
// Cách dùng: node tests/e2e.cjs [thư mục ảnh chụp] [lọc theo tên] [chromium | firefox | webkit]
const {
  engines, os, path, Host, publish, publishDist, close,
  ENGINE, TRACE_DIR, TRACE_FORCE, TRACE_OFF, activeTraces, traceSlug, state,
} = require('./e2e/harness.cjs');
const photoEditorTests = require('./e2e/photo-editor.cjs');
const authLiveSwTests = require('./e2e/auth-live-sw.cjs');
const tabsDistA11yTests = require('./e2e/tabs-dist-a11y.cjs');
const aiLiveTests = require('./e2e/ai-live.cjs');

const posArgs = process.argv.slice(2).filter(a => !a.startsWith('--'));
const shardFlag = process.argv.slice(2).find(a => a.startsWith('--shard='))?.slice(8) ?? process.env.E2E_SHARD ?? '';
const parseShard = raw => {
  if (!raw) return null;
  const m = /^(\d+)\/(\d+)$/.exec(raw.trim());
  if (!m) throw new RangeError(`Tham số --shard không hợp lệ: ${raw}`);
  const index = Number(m[1]), total = Number(m[2]);
  if (!Number.isSafeInteger(index) || !Number.isSafeInteger(total) || total < 1 || index < 1 || index > total) {
    throw new RangeError(`Tham số --shard ngoài biên: ${raw}`);
  }
  return { index, total };
};
const shard = parseShard(shardFlag);
const only = posArgs[1];
// Hợp đồng kiểm chứng bản đóng gói dist/ qua publishDist() nằm trong tests/e2e/tabs-dist-a11y.cjs.
const tests = {
  ...photoEditorTests,
  ...authLiveSwTests,
  ...tabsDistA11yTests,
  ...aiLiveTests,
};

// Mỗi nhân một kịch bản một lúc: mở hết cùng lúc thì trang nào cũng chậm và bài thử hỏng oan.
(async () => {
  state.home = await new Host(await publish()).open();
  const br = await engines[ENGINE].launch();
  const matched = Object.entries(tests).filter(([n]) => !only || n.includes(only));
  const queue = shard ? matched.filter((_, idx) => idx % shard.total === shard.index - 1) : matched;
  const total = queue.length;
  let bad = 0;
  const runCase = async (name, f, trace) => {
    const store = { bag: new Set(), trace };
    try {
      await activeTraces.run(store, () => f(br));
      for (const rec of store.bag) {
        await rec.stop().catch(err => console.error(`cảnh báo dừng trace ${rec.name}: ${err.message}`));
        await rec.ctx.close().catch(err => console.error(`cảnh báo đóng context ${rec.name}: ${err.message}`));
      }
      return { ok: true, saved: [] };
    } catch (err) {
      const saved = [];
      let idx = 0;
      for (const rec of store.bag) {
        const outFile = trace ? path.join(TRACE_DIR, `trace-${traceSlug(name)}-${rec.name}-${++idx}.zip`) : null;
        if (outFile) {
          await rec.stop(outFile).then(
            () => saved.push(path.relative(path.resolve(__dirname, '..'), outFile)),
            e => console.error(`cảnh báo ghi trace ${rec.name}: ${e.message}`),
          );
        }
        await rec.ctx.close().catch(e => console.error(`cảnh báo đóng context ${rec.name}: ${e.message}`));
      }
      return { ok: false, err, saved };
    }
  };
  await Promise.all(Array.from({ length: Math.max(2, os.availableParallelism()) }, async () => {
    for (let next; (next = queue.shift());) {
      const [name, f] = next, t = Date.now(), took = () => `${((Date.now() - t) / 1000).toFixed(1)} s`;
      let res = await runCase(name, f, TRACE_FORCE);
      // Cơ chế Playwright on-first-retry: lần 1 chạy 0 overhead; nếu hỏng thì thử lại đúng 1 lần kèm full trace (screenshots + snapshots)
      if (!res.ok && !TRACE_OFF && !TRACE_FORCE) {
        res = await runCase(name, f, true);
      }
      if (res.ok) {
        console.log(`ok ${took()} ${name}`);
      } else {
        bad++;
        const traceHint = res.saved.length ? `\n   trace (mở bằng npx playwright show-trace): ${res.saved.join(', ')}` : '';
        console.log(`HỎNG ${took()} ${name}${traceHint}\n${res.err.stack.split('\n').filter(l => !/^\s+at .*(?:node_modules|node:)/.test(l)).slice(0, 24).join('\n')}`);
      }
    }
  }));
  await br.close();
  close();
  process.exitCode = bad || !total ? 1 : 0;
  console.log(total ? `${total - bad} kịch bản đạt, ${bad} hỏng` : `không có kịch bản nào tên có "${only}"`);
})().catch(err => {
  console.error(err);
  process.exitCode = 1;
});
void publishDist;
