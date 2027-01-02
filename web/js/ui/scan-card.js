// Thẻ trả lời của con AI: suy luận, câu trả lời, số đo, bảng nhóm và các nút. Viết lại nội dung tại chỗ được, nên nến mới đóng thì thẻ
// đổi theo mà phần đang mở, nút đang chọn và chỗ đang cuộn vẫn nguyên.
import { h, hide, put } from './dom.js';

/** @param {ScanReply} reply */
const plainReply = reply => [reply.answer, ...(reply.bullets ?? []).map(b => `- ${b}`), reply.disclaimer].filter(Boolean).join('\n');

/** @param {ScanReply} first @param {{ open: boolean, acts: Node[] }} opts */
export function scanCard(first, { open, acts }) {
  const count = h('summary'), steps = h('ol.ai-steps'), answer = h('p.ai-answer'), bullets = h('ul.ai-bullets'), metrics = h('div.ai-metrics'), note = h('p.ai-note');
  const line = h('p.ai-live', { 'aria-live': 'off', hidden: '' }); // giá và giờ đếm ngược đổi mỗi giây: máy đọc màn hình không được đọc theo
  const title = h('summary'), head = h('tr'), body = h('tbody');
  const groups = h('details.ai-groups', null, title, h('table.ai-table', null, h('thead', null, head), body));
  let now = first;
  /** @param {ScanReply} reply */
  const fill = reply => {
    now = reply;
    put(count, `Suy luận · ${reply.steps.length} bước`);
    steps.replaceChildren(...reply.steps.map(s => h('li', null, h('b', null, s.title), ' — ', s.detail)));
    put(answer, reply.answer);
    bullets.replaceChildren(...(reply.bullets ?? []).map(b => h('li', null, b)));
    hide(bullets, !reply.bullets?.length);
    metrics.replaceChildren(...reply.metrics.map(m => h('span.ai-metric', null, `${m.label} `, h('b.ai-v', null, m.value))));
    put(note, reply.disclaimer);
    const { table } = reply;
    hide(groups, !table);
    put(title, table?.title ?? '');
    head.replaceChildren(...(table?.head ?? []).map(text => h('th', { scope: 'col' }, text)));
    body.replaceChildren(...(table?.rows ?? []).map(([name = '', ...cells]) => h('tr', null, h('th', { scope: 'row' }, name), ...cells.map(text => h('td', null, text)))));
  };
  fill(first);
  return {
    nodes: [h('details.ai-think', open ? { open: '' } : null, count, steps), answer, line, bullets, metrics, groups, h('div.ai-acts', null, ...acts), note],
    fill, line, text: () => plainReply(now),
  };
}
