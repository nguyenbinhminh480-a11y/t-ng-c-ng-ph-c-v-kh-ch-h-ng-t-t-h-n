// Sinh đồng bộ quy tắc 1 nguồn từ 7 tệp AGENTS.md cho Claude Code, Cursor và Antigravity.
// Dùng: node tools/sync-agents.mjs [--check]
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');
const NOTICE = '> Tệp sinh tự động từ AGENTS.md qua tools/sync-agents.mjs — cấm sửa tay.';

/** @type {readonly { id: string, source: string, globs: readonly string[], title: string }[]} */
export const SCOPED_LAYERS = [
  { id: 'core', source: 'web/js/core/AGENTS.md', globs: ['web/js/core/**/*.js'], title: 'Tầng core' },
  { id: 'io', source: 'web/js/io/AGENTS.md', globs: ['web/js/io/**/*.js'], title: 'Tầng io' },
  { id: 'service', source: 'web/js/service/AGENTS.md', globs: ['web/js/service/**/*.js'], title: 'Tầng service' },
  { id: 'ui', source: 'web/js/ui/AGENTS.md', globs: ['web/js/ui/**/*.js', 'web/js/main.js', 'web/index.html', 'web/style.css'], title: 'Tầng ui' },
  { id: 'tools', source: 'tools/AGENTS.md', globs: ['tools/**/*'], title: 'Công cụ tools/' },
  { id: 'tests', source: 'tests/AGENTS.md', globs: ['tests/**/*'], title: 'Kiểm thử tests/' },
];

/** @param {string} rel */
async function readText(rel) {
  return (await readFile(path.join(ROOT, rel), 'utf8')).replaceAll('\r\n', '\n').trimEnd();
}

/** @param {readonly string[]} items */
const yamlList = items => items.map(v => `  - "${v}"`).join('\n');

/** @param {string} rootBody @param {Map<string, string>} layerBodies @returns {Map<string, string>} */
export function buildGeneratedMap(rootBody, layerBodies) {
  /** @type {Map<string, string>} */
  const out = new Map();

  // 1. Claude Code: CLAUDE.md + .claude/rules/*.md
  out.set(
    'CLAUDE.md',
    [
      '---',
      'generated_from: AGENTS.md',
      '---',
      '',
      NOTICE,
      '',
      '@AGENTS.md',
      '',
    ].join('\n'),
  );

  for (const layer of SCOPED_LAYERS) {
    const body = layerBodies.get(layer.id) ?? '';
    out.set(
      `.claude/rules/${layer.id}.md`,
      [
        '---',
        `generated_from: ${layer.source}`,
        'paths:',
        yamlList(layer.globs),
        '---',
        '',
        NOTICE,
        '',
        body,
        '',
      ].join('\n'),
    );
  }

  // 2. Cursor: .cursor/rules/*.mdc
  out.set(
    '.cursor/rules/00-root.mdc',
    [
      '---',
      'description: Quy tắc gốc minhno1 (sinh đồng bộ từ AGENTS.md)',
      'generated_from: AGENTS.md',
      'alwaysApply: true',
      '---',
      '',
      NOTICE,
      '',
      rootBody,
      '',
    ].join('\n'),
  );

  for (const layer of SCOPED_LAYERS) {
    const body = layerBodies.get(layer.id) ?? '';
    out.set(
      `.cursor/rules/${layer.id}.mdc`,
      [
        '---',
        `description: Quy tắc ${layer.title} minhno1 (sinh đồng bộ từ ${layer.source})`,
        `generated_from: ${layer.source}`,
        'globs:',
        yamlList(layer.globs),
        'alwaysApply: false',
        '---',
        '',
        NOTICE,
        '',
        body,
        '',
      ].join('\n'),
    );
  }

  // 3. Antigravity: GEMINI.md + .agent/rules/*.md + .agent/workflows/kiem-dinh.md
  out.set(
    'GEMINI.md',
    [
      '---',
      'generated_from: AGENTS.md',
      '---',
      '',
      NOTICE,
      '',
      'Nguồn chân lý duy nhất: `AGENTS.md` và các tệp `AGENTS.md` lồng nhau ở từng tầng (`web/js/{core,io,service,ui}/AGENTS.md`, `tools/AGENTS.md`, `tests/AGENTS.md`).',
      '',
      rootBody,
      '',
    ].join('\n'),
  );

  for (const layer of SCOPED_LAYERS) {
    const body = layerBodies.get(layer.id) ?? '';
    out.set(
      `.agent/rules/${layer.id}.md`,
      [
        '---',
        `generated_from: ${layer.source}`,
        'trigger: glob',
        'globs:',
        yamlList(layer.globs),
        '---',
        '',
        NOTICE,
        '',
        body,
        '',
      ].join('\n'),
    );
  }

  out.set(
    '.agent/workflows/kiem-dinh.md',
    [
      '---',
      'description: Quy trình kiểm định bắt buộc trước khi kết thúc phiên làm việc trên minhno1',
      'generated_from: AGENTS.md',
      '---',
      '',
      NOTICE,
      '',
      '# Quy trình kiểm định bắt buộc (`minhno1`)',
      '',
      '1. Kiểm tra đồng bộ quy tắc 1 nguồn: `node tools/sync-agents.mjs --check`',
      '2. Kiểm tra kiểu 6 môi trường TS 7: `node tools/typecheck.mjs`',
      '3. Kiểm tra phân tích tĩnh và đóng gói sản xuất: `node tools/check.mjs oxlint tsc bundle`',
      '4. Chạy bộ kiểm thử đơn vị và bất biến: `npm test`',
      '5. Khi có đủ Playwright + Python, chạy kiểm định toàn phần: `npm run check`',
      '6. Cấm tuyên bố hoàn thành nếu còn bất kỳ lỗi biên dịch, lỗi kiểm thử hoặc cảnh báo đường tắt nào.',
      '',
    ].join('\n'),
  );

  return out;
}

/** @param {{ check?: boolean }} [opts] */
export async function syncAgents(opts = {}) {
  const checkOnly = Boolean(opts.check);
  const rootBody = await readText('AGENTS.md');
  /** @type {Map<string, string>} */
  const layerBodies = new Map();
  for (const layer of SCOPED_LAYERS) {
    layerBodies.set(layer.id, await readText(layer.source));
  }

  const generated = buildGeneratedMap(rootBody, layerBodies);
  /** @type {string[]} */
  const drifted = [];
  /** @type {string[]} */
  const written = [];

  for (const [rel, expected] of generated) {
    const full = path.join(ROOT, rel);
    /** @type {string | null} */
    let current;
    try {
      current = (await readFile(full, 'utf8')).replaceAll('\r\n', '\n');
    } catch {
      current = null;
    }
    if (current !== expected) {
      drifted.push(rel);
      if (!checkOnly) {
        await mkdir(path.dirname(full), { recursive: true });
        await writeFile(full, expected, 'utf8');
        written.push(rel);
      }
    }
  }

  return { drifted, written, total: generated.size };
}

if (import.meta.filename === process.argv[1]) {
  const check = process.argv.includes('--check');
  const res = await syncAgents({ check });
  if (check) {
    if (res.drifted.length) {
      console.error(`Lệch đồng bộ AGENTS.md (${res.drifted.length} tệp):`);
      for (const f of res.drifted) console.error(`  - ${f}`);
      console.error('Chạy: node tools/sync-agents.mjs');
      process.exit(1);
    }
    console.log(`Đồng bộ AGENTS.md hợp lệ (${res.total} tệp).`);
  } else {
    console.log(`Đã đồng bộ ${res.total} tệp từ AGENTS.md (cập nhật ${res.written.length} tệp).`);
  }
}
