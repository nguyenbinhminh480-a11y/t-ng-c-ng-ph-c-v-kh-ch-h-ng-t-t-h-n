// Logic Git pre-commit dùng chung (được .githooks/pre-commit gọi):
// Quét các tệp staged qua 12 cổng bất biến (gates.mjs), magic bytes ảnh (image-guard.mjs), file-check.mjs và sync-agents.mjs --check.
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { syncAgents } from '../sync-agents.mjs';
import { checkEditedFile } from './file-check.mjs';
import { ROOT, checkFileEdit, isGeneratedRuleFile } from './gates.mjs';
import { ALLOWED_TRACKED_IMAGES, checkImageBlobPolicy, normalizeRel } from './image-guard.mjs';

/** Lấy danh sách tệp staged trong Git.
 * @param {string} rootDir @returns {string[]} */
function getStagedFiles(rootDir) {
  const out = execFileSync('git', ['-c', 'core.quotepath=false', 'diff', '--cached', '--name-only', '--diff-filter=ACMR'], {
    cwd: rootDir,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  return out.split('\n').map(s => s.trim()).filter(Boolean);
}

/** Đọc nội dung nhị phân của tệp từ Git index (khi commit thật) hoặc từ đĩa (khi chạy kiểm thử đơn vị).
 * @param {string} rootDir @param {string} rel @param {boolean} fromGitIndex @returns {Buffer | null} */
function readStagedBuffer(rootDir, rel, fromGitIndex) {
  if (fromGitIndex) {
    try {
      return execFileSync('git', ['show', `:${rel}`], {
        cwd: rootDir,
        maxBuffer: 64 * 1024 * 1024,
        stdio: ['ignore', 'pipe', 'pipe'],
      });
    } catch {
      // Lùi về đọc trên đĩa nếu không đọc được blob từ index
    }
  }
  const abs = path.join(rootDir, rel);
  return existsSync(abs) ? readFileSync(abs) : null;
}

/** @param {{ rootDir?: string, stagedFiles?: readonly string[], skipSyncCheck?: boolean }} [opts] */
export async function runPreCommit(opts = {}) {
  const rootDir = opts.rootDir ?? ROOT;
  const fromGitIndex = !opts.stagedFiles;
  const staged = opts.stagedFiles ? [...opts.stagedFiles] : getStagedFiles(rootDir);
  /** @type {string[]} */
  const errors = [];

  if (!staged.length) return { ok: true, errors };

  const touchingAgents = staged.some(f => f === 'AGENTS.md' || f.endsWith('/AGENTS.md'));
  /** @param {string} rel @returns {string | null} */
  const readHead = rel => { try { return execFileSync('git', ['show', `HEAD:${rel}`], { cwd: rootDir, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] }); } catch { return null; } };

  for (const rel of staged) {
    const norm = normalizeRel(rel);
    const rawBuf = readStagedBuffer(rootDir, norm, fromGitIndex);
    if (rawBuf === null) continue;

    // Cổng 8 (Tầng 3): chặn cả git add -f và ảnh đổi đuôi bằng cách đọc trực tiếp magic bytes của blob staged
    const imgCheck = checkImageBlobPolicy(norm, rawBuf);
    if (!imgCheck.ok) {
      errors.push(...imgCheck.violations);
      continue;
    }
    if (ALLOWED_TRACKED_IMAGES.has(norm)) {
      continue;
    }

    const content = rawBuf.toString('utf8');
    // Cho phép commit các tệp sinh tự động khi đi kèm AGENTS.md (và sẽ được sync-agents --check xác minh)
    const allowGeneratedSync = touchingAgents && isGeneratedRuleFile(norm);
    const gate = checkFileEdit({
      filePath: norm,
      content,
      rootDir,
      stagedFiles: staged,
      allowGeneratedSync,
      ...(fromGitIndex ? { diskContent: readHead(norm) } : {}),
    });
    if (!gate.ok) {
      for (const v of gate.violations) {
        errors.push(v.includes('Cổng 10') ? `${v} (Nếu đã xong tác vụ cũ, chạy: node tools/hooks/task-spec.mjs --clear)` : v);
      }
    }

    const lint = checkEditedFile(norm, { rootDir, autofix: false });
    if (!lint.ok) errors.push(...lint.errors);
  }

  if (!opts.skipSyncCheck && rootDir === ROOT) {
    const syncRes = await syncAgents({ check: true });
    if (syncRes.drifted.length) {
      errors.push(`Lệch đồng bộ AGENTS.md (${syncRes.drifted.join(', ')}); hãy chạy node tools/sync-agents.mjs.`);
    }
  }

  return { ok: errors.length === 0, errors };
}

/** Kiểm tra thông điệp commit tiếng Việt cho .githooks/commit-msg.
 * @param {string} rawMessage @returns {{ ok: boolean, reason?: string }} */
export function validateCommitMessage(rawMessage) {
  const firstLine = rawMessage
    .replaceAll('\r\n', '\n')
    .split('\n')
    .map(l => l.trim())
    .find(l => l.length > 0 && !l.startsWith('#')) ?? '';

  if (!firstLine) {
    return { ok: false, reason: 'Thông điệp commit không được để trống.' };
  }
  if (firstLine.length < 8) {
    return { ok: false, reason: `Tiêu đề commit quá ngắn (${firstLine.length} ký tự); hãy mô tả rõ bằng tiếng Việt.` };
  }
  if (firstLine.length > 120) {
    return { ok: false, reason: `Tiêu đề commit quá dài (${firstLine.length} > 120 ký tự).` };
  }
  if (/^(?:Merge |Revert )/.test(firstLine)) {
    return { ok: true };
  }
  const hasVietnameseDiacritic = /[àáảãạăằắẳẵặâầấẩẫậèéẻẽẹêềếểễệìíỉĩịòóỏõọôồốổỗộơờớởỡợùúủũụưừứửữựỳýỷỹỵđ]/i.test(firstLine);
  if (!hasVietnameseDiacritic) {
    return {
      ok: false,
      reason: `Tiêu đề commit bắt buộc viết bằng tiếng Việt có dấu (nhận: "${firstLine}").`,
    };
  }
  return { ok: true };
}

if (import.meta.filename === process.argv[1]) {
  const mode = process.argv[2];
  if (mode === '--commit-msg') {
    const msgFile = process.argv[3];
    if (!msgFile || !existsSync(msgFile)) {
      console.error('Thiếu đường dẫn tệp thông điệp commit.');
      process.exit(1);
    }
    const check = validateCommitMessage(readFileSync(msgFile, 'utf8'));
    if (!check.ok) {
      console.error(`TỪ CHỐI COMMIT: ${check.reason}`);
      process.exit(1);
    }
    process.exit(0);
  }

  const res = await runPreCommit();
  if (!res.ok) {
    console.error('TỪ CHỐI PRE-COMMIT:');
    for (const err of res.errors) console.error(`- ${err}`);
    process.exit(1);
  }
}
