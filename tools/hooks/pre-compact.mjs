// Adapter Claude Code PreCompact hook: ghim lại 6 luật bất biến, 4 tầng và lệnh kiểm định khi nén ngữ cảnh.
import { readFileSync } from 'node:fs';

const COMPACT_CONTEXT = [
  'NGỮ CẢNH BẤT BIẾN MINHNO1 (cần giữ sau khi nén hội thoại):',
  '- Luồng 4 tầng 1 chiều: ui -> service -> io -> core (0 thư viện runtime, 100% tĩnh).',
  '- 6 luật bất biến: (1) ảnh không rời máy, chỉ nối Binance; (2) báo lỗi tường minh; (3) 20 đoạn khớp tests/oracle.js; (4) thống kê không phải tín hiệu; (5) 0 thư viện runtime thừa; (6) tests/moc.json chỉ tốt lên.',
  '- Ngữ cảnh 1 nguồn: chỉ sửa 7 tệp AGENTS.md rồi chạy node tools/sync-agents.mjs; cấm sửa tay .claude/rules/, .cursor/rules/, .agent/rules/.',
  '- Tra sổ bài học theo chuyên đề tại docs/bai-hoc/INDEX.md và đọc thẻ @scar ở 15 dòng đầu các tệp trọng yếu.',
  '- Cấm tuyệt đối đường tắt né kiểm tra, cấm /tmp, cấm sửa web/vendor/fonts/LICENSE, cấm .includes() trên ciphertext AES-GCM.',
  '- Cấm sinh/lưu ảnh kiểm định vào kho (chỉ giữ danh sách trắng 4 ảnh web/ + 9 ảnh tests/fixtures/): ảnh tạm ghi ở $HOME/.cache/minhno1-scratch/ rồi xoá; ưu tiên Playwright ARIA Snapshot.',
  '- Trước khi chốt: chạy node tools/sync-agents.mjs --check, node tools/typecheck.mjs (6/6), node tools/check.mjs oxlint tsc bundle và npm test.',
].join('\n');

export function evaluatePreCompact() {
  return {
    hookSpecificOutput: {
      hookEventName: 'PreCompact',
      additionalContext: COMPACT_CONTEXT,
    },
  };
}

if (import.meta.filename === process.argv[1]) {
  readFileSync(0, 'utf8');
  process.stdout.write(`${JSON.stringify(evaluatePreCompact())}\n`);
}
