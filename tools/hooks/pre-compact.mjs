// Adapter Claude Code PreCompact & SessionStart(compact): ghim 6 luật bất biến, 4 tầng và tái bơm .cache/agent/task-spec.json sau nén ngữ cảnh.
import { readFileSync } from 'node:fs';
import { ROOT } from './gates.mjs';
import { loadTaskSpec } from './task-spec.mjs';

const COMPACT_CONTEXT = [
  'NGỮ CẢNH BẤT BIẾN MINHNO1 (cần giữ sau khi nén hội thoại):',
  '- Luồng 4 tầng 1 chiều: ui -> service -> io -> core (0 thư viện runtime, 100% tĩnh).',
  '- 6 luật bất biến: (1) ảnh không rời máy, chỉ nối Binance; (2) báo lỗi tường minh; (3) 20 đoạn khớp tests/oracle.js; (4) thống kê không phải tín hiệu; (5) 0 thư viện runtime thừa; (6) tests/moc.json chỉ tốt lên.',
  '- Ngữ cảnh 1 nguồn: chỉ sửa 7 tệp AGENTS.md rồi chạy node tools/sync-agents.mjs; cấm sửa tay .claude/rules/, .cursor/rules/, .agent/rules/.',
  '- Tra sổ bài học theo chuyên đề tại docs/bai-hoc/INDEX.md và đọc thẻ @scar ở 15 dòng đầu các tệp trọng yếu.',
  '- Cấm tuyệt đối đường tắt né kiểm tra, cấm /tmp, cấm sửa manifest (Cổng 12), cấm đọc .env/printenv, cấm .includes() trên ciphertext AES-GCM.',
  '- Cấm sinh/lưu ảnh kiểm định vào kho (chỉ giữ 13 ảnh danh sách trắng): ảnh tạm ghi ở $HOME/.cache/minhno1-scratch/ rồi xoá; ưu tiên Playwright ARIA Snapshot.',
  '- Trước khi chốt: chạy node tools/affected.mjs --agent, npm run fast, npm run build và npm test.',
].join('\n');

/** @param {{ rootDir?: string, eventName?: 'PreCompact' | 'SessionStart' }} [opts] */
export function evaluatePreCompact(opts = {}) {
  const rootDir = opts.rootDir ?? ROOT;
  const eventName = opts.eventName ?? 'PreCompact';
  const specRes = loadTaskSpec(rootDir);
  let extra = '';
  if (specRes.ok && specRes.spec) {
    const s = specRes.spec;
    extra = [
      '',
      `TÁC VỤ ĐANG MỞ (.cache/agent/task-spec.json): ${s.task_id}`,
      `- Phạm vi (scope_files): ${(s.scope_files ?? []).join(', ') || '(không giới hạn)'}`,
      `- Test được sửa (writable_tests): ${(s.writable_tests ?? []).join(', ') || '(không có)'} | lock_existing_tests=${s.lock_existing_tests === true}`,
      `- Lệnh nghiệm thu: ${s.accept_cmd ?? 'node tools/affected.mjs --agent'}`,
    ].join('\n');
  }
  return {
    hookSpecificOutput: {
      hookEventName: eventName,
      additionalContext: `${COMPACT_CONTEXT}${extra}`,
    },
  };
}

if (import.meta.filename === process.argv[1]) {
  readFileSync(0, 'utf8');
  const eventName = process.argv.includes('--session-start') ? 'SessionStart' : 'PreCompact';
  process.stdout.write(`${JSON.stringify(evaluatePreCompact({ eventName }))}\n`);
}
