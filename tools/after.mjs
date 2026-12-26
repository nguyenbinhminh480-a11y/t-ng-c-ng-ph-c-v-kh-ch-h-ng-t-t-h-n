// Kiểm trang vừa đăng bằng cách xem nó từ ngoài, như trình duyệt của người dùng: đúng bản vừa dựng, còn chính sách kết nối, đủ mọi tệp đúng
// mã băm (thiếu một tệp là không ai nhận được bản mới, xem web/sw.js), và kho nến giải nén được.
//     node tools/after.mjs https://ten.github.io/repo/ [số hiệu bản vừa đóng dấu]
import { createHash } from 'node:crypto';
import { decode } from '../web/js/core/codec.js';
import { CSP } from './stamp.mjs';

const hash = data => createHash('sha256').update(data).digest('hex').slice(0, 16), pause = ms => new Promise(ok => { setTimeout(ok, ms); });
async function get(home, f) {
  const res = await fetch(new URL(f, home), { cache: 'no-store', signal: AbortSignal.timeout(30000) });
  if (!res.ok) throw new Error(`${f}: máy chủ trả lời ${res.status}`);
  return Buffer.from(await res.arrayBuffer());
}
export const version = async home => String(await get(home, './')).match(/<html lang="vi" data-version="(\w+)">/)?.[1] ?? null;

// -> danh sách những chỗ sai, rỗng là trang lành
export async function inspect(home) {
  const wrong = [], look = async (f, see) => { try { const why = await see(await get(home, f)); if (why) wrong.push(`${f}: ${why}`); } catch (e) { wrong.push(e.message.startsWith(f) ? e.message : `${f}: ${e.message}`); } };
  await look('index.html', b => String(b).includes(`content="${CSP}"`) ? '' : 'không có chính sách kết nối của bản này');
  let files = {}, man = { assets: {} };
  await look('sw.js', b => { files = JSON.parse(String(b).match(/const FILES = (\{.*?\}), CSP/)?.[1] ?? '{}'); return Object.keys(files).length > 40 ? '' : 'chưa được đóng dấu'; });
  await Promise.all(Object.entries(files).map(([f, sum]) => look(f, b => hash(b) === sum ? '' : 'không đúng mã băm')));
  await look('data/manifest.json', b => { man = JSON.parse(String(b)); return Object.keys(man.assets).length ? '' : 'danh mục rỗng'; });
  for (const { tf: { '1h': { blocks, count } } } of Object.values(man.assets)) { // mỗi đồng một tệp: đủ biết kho đi cùng bản này
    const k = blocks.length - 1; await look(`data/${blocks[k].file}`, file => decode(file, blocks[k].hash).n === count - k * man.block ? '' : 'thiếu nến');
  }
  return wrong;
}

if (import.meta.filename === process.argv[1]) {
  const [, , home, want] = process.argv, end = Date.now() + 15 * 60000; // máy chủ trung gian của GitHub nhớ tạm tới 10 phút, nên bản mới có thể tới trễ
  let seen = await version(home).catch(e => e.message);
  while (want && seen !== want && Date.now() < end) { await pause(15000); seen = await version(home).catch(e => e.message); }
  const wrong = [...want && seen !== want ? [`đang là bản ${seen}, phải là bản ${want}`] : [], ...await inspect(home)];
  console.log(wrong.length ? `HỎNG\n${wrong.join('\n')}` : `ĐẠT: ${home} đang chạy bản ${seen}, đủ mọi tệp`); process.exitCode = wrong.length ? 1 : 0;
}
