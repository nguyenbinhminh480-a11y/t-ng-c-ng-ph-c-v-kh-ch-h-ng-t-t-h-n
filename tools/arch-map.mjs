// Tự sinh bản đồ kiến trúc, đồ thị phụ thuộc, bán kính ảnh hưởng (Blast Radius) và ánh xạ test 1-1 từ mã nguồn thật.
// Chạy < 100 ms, không phụ thuộc ngoài: node tools/arch-map.mjs [--json | --summary | --impact <file> [--json]]
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { capForRel, countLines, loadArchBaseline } from './arch-guard.mjs';
import { listSharedUtils, parsePolyglotNode } from './arch-map-polyglot.mjs';

export const ROOT = path.resolve(import.meta.dirname, '..');

const SKIP_DIRS = new Set([
  'node_modules', 'vendor', 'bench', 'fixtures', 'data', 'dist', 'target', '__pycache__',
]);

const COMMENT_RE = /\/\*[^]*?\*\/|(?<![:'"])\/\/.*$/gm;
const IMPORT_RE = /(?:^|\n)\s*(?:import|export)\s+(?:type\s+)?(?:[\w*,\s{}]+?)\s+from\s+['"](\.[^'"]+)['"]|(?:^|\n)\s*import\s+['"](\.[^'"]+)['"]|\bimport\s*\(\s*['"](\.[^'"]+)['"]\s*\)/g;
const EXPORT_DECL_RE = /(?:^|\n)\s*export\s+(?:async\s+)?(?:function|class|const|let|var)\s+([A-Za-z_$]\w*)/g;
const EXPORT_BRACE_RE = /(?:^|\n)\s*export\s*\{([^}]+)\}/g;

/** Duyệt đệ quy tệp tương đối trong một thư mục con của kho.
 * @param {string} rootDir @param {string} sub @returns {string[]} */
function walkRel(rootDir, sub) {
  const abs = path.join(rootDir, sub);
  if (!existsSync(abs)) return [];
  /** @type {string[]} */
  const out = [];
  for (const e of readdirSync(abs, { withFileTypes: true })) {
    if (SKIP_DIRS.has(e.name)) continue;
    const rel = `${sub}/${e.name}`;
    if (e.isDirectory()) out.push(...walkRel(rootDir, rel));
    else if (e.isFile()) out.push(rel);
  }
  return out;
}

/** Trích danh sách đường dẫn tương đối mà một tệp JS/MJS nhập vào.
 * @param {string} rel @param {string} text @returns {string[]} */
function parseImports(rel, text) {
  const clean = text.replaceAll(COMMENT_RE, '');
  const base = path.posix.dirname(rel);
  /** @type {Set<string>} */
  const found = new Set();
  for (const m of clean.matchAll(IMPORT_RE)) {
    const raw = m[1] ?? m[2] ?? m[3];
    if (!raw) continue;
    const cleanSpec = raw.split('?')[0]?.split('#')[0] ?? '';
    if (!cleanSpec) continue;
    found.add(path.posix.normalize(path.posix.join(base, cleanSpec)));
  }
  return [...found].sort();
}

/** Trích danh sách Named Exports của một tệp JS/MJS.
 * @param {string} text @returns {string[]} */
function parseExports(text) {
  const clean = text.replaceAll(COMMENT_RE, '');
  /** @type {Set<string>} */
  const names = new Set();
  for (const m of clean.matchAll(EXPORT_DECL_RE)) {
    if (m[1]) names.add(m[1]);
  }
  for (const m of clean.matchAll(EXPORT_BRACE_RE)) {
    const body = m[1] ?? '';
    for (const part of body.split(',')) {
      const token = part.trim();
      if (!token) continue;
      const asMatch = token.match(/\bas\s+([A-Za-z_$]\w*)$/);
      const name = asMatch?.[1] ?? token.split(/\s+/)[0] ?? '';
      if (/^[A-Za-z_$]\w*$/.test(name)) names.add(name);
    }
  }
  return [...names].sort();
}

/** Trích mã thẻ sẹo @scar ở đầu tệp.
 * @param {string} text @returns {string[]} */
function parseScars(text) {
  const head = text.split('\n').slice(0, 25);
  /** @type {string[]} */
  const scars = [];
  for (const line of head) {
    const m = line.match(/^\/\/\s*@scar\s+(SCAR-[A-Z0-9-]+)\b/);
    if (m?.[1]) scars.push(m[1]);
  }
  return scars;
}

/** Xác định tầng kiến trúc của một tệp.
 * @param {string} rel @returns {string} */
function layerOf(rel) {
  const m = rel.match(/^web\/js\/(core|io|service|ui)\//);
  if (m?.[1]) return m[1];
  if (rel.startsWith('web/')) return 'entry';
  if (rel.startsWith('tools/kernel/')) return 'kernel';
  if (rel.startsWith('tools/')) return 'tools';
  if (rel.startsWith('types/')) return 'types';
  if (rel.startsWith('tests/')) return 'tests';
  return 'other';
}

/** Xây dựng toàn bộ bản đồ kiến trúc từ mã nguồn hiện tại (thuần tĩnh, < 150 ms).
 * @param {string} [rootDir] */
export function buildArchMap(rootDir = ROOT) {
  const baseline = loadArchBaseline(rootDir);
  const codeFiles = [
    ...walkRel(rootDir, 'web/js').filter(f => f.endsWith('.js')),
    ...(existsSync(path.join(rootDir, 'web/sw.js')) ? ['web/sw.js'] : []),
    ...walkRel(rootDir, 'tools').filter(f => /\.(?:mjs|js|py|c|h|rs)$/.test(f)),
    ...walkRel(rootDir, 'types').filter(f => f.endsWith('.d.ts')),
    ...walkRel(rootDir, 'tests').filter(f => /\.(?:js|mjs|cjs|py)$/.test(f)),
  ].sort();
  const fileSet = new Set(codeFiles);

  const adrFiles = walkRel(rootDir, 'docs/adr').filter(f => f.endsWith('.md') && !f.endsWith('/README.md')).sort();
  /** @type {Record<string, string>} */
  const adrTexts = {};
  for (const a of adrFiles) adrTexts[a] = readFileSync(path.join(rootDir, a), 'utf8');

  /** @type {Record<string, {
   *   layer: string,
   *   lines: number,
   *   cap: number | null,
   *   baseline: number | null,
   *   exports: string[],
   *   imports: string[],
   *   importedBy: string[],
   *   scars: string[],
   *   relatedTests: string[],
   * }>} */
  const nodes = {};

  for (const rel of codeFiles) {
    const text = readFileSync(path.join(rootDir, rel), 'utf8');
    const isJs = /\.(?:[cm]?js)$/.test(rel);
    const poly = isJs ? null : parsePolyglotNode(rel, text, fileSet);
    const capInfo = capForRel(rel);
    const baseVal = baseline && Object.hasOwn(baseline.files, rel) ? (baseline.files[rel] ?? null) : null;
    nodes[rel] = {
      layer: layerOf(rel),
      lines: countLines(text),
      cap: capInfo ? capInfo.cap : null,
      baseline: baseVal,
      exports: isJs ? parseExports(text) : (poly?.exports ?? []),
      imports: isJs ? parseImports(rel, text) : (poly?.imports ?? []),
      importedBy: [],
      scars: isJs ? parseScars(text) : (poly?.scars ?? []),
      relatedTests: [],
    };
  }

  // Nối cạnh ngược importedBy
  for (const [rel, node] of Object.entries(nodes)) {
    for (const target of node.imports) {
      const dst = nodes[target];
      if (dst) dst.importedBy.push(rel);
    }
  }
  for (const node of Object.values(nodes)) node.importedBy.sort();

  // Ánh xạ test 1-1 / bắc cầu cho từng tệp sản xuất, công cụ và Python/C/Rust
  const testSet = new Set(codeFiles.filter(f => /^tests\/.*\.test\.js$/.test(f) || f === 'tests/test_build.py'));
  for (const [rel, node] of Object.entries(nodes)) {
    if (rel.startsWith('tests/')) continue;
    /** @type {Set<string>} */
    const visited = new Set([rel]);
    const queue = [rel];
    /** @type {Set<string>} */
    const hits = new Set();
    while (queue.length) {
      const cur = queue.shift();
      if (!cur) continue;
      for (const parent of nodes[cur]?.importedBy ?? []) {
        if (testSet.has(parent)) {
          hits.add(parent);
        } else if (!visited.has(parent)) {
          visited.add(parent);
          queue.push(parent);
        }
      }
    }
    if (rel.endsWith('.py') && fileSet.has('tests/test_build.py')) hits.add('tests/test_build.py');
    if ((rel === 'tools/kernel/scan.c' || rel.startsWith('tools/kernel/rust/src/')) && fileSet.has('tests/kernel.test.js')) {
      hits.add('tests/kernel.test.js');
    }
    if (rel.startsWith('tools/kernel/rust/src/') && fileSet.has('tests/kernel-rust.test.js')) {
      hits.add('tests/kernel-rust.test.js');
    }
    node.relatedTests = [...hits].sort();
  }

  /** @type {Record<string, number>} */
  const countsByLayer = {};
  for (const node of Object.values(nodes)) {
    countsByLayer[node.layer] = (countsByLayer[node.layer] ?? 0) + 1;
  }

  return {
    version: 2,
    totalFiles: codeFiles.length,
    countsByLayer,
    baselineCount: baseline ? Object.keys(baseline.files).length : 0,
    adrs: adrFiles,
    adrTexts,
    nodes,
  };
}

/** Tính bán kính ảnh hưởng (Blast Radius) cho một tệp trước khi sửa.
 * @param {string} targetRel @param {string} [rootDir] */
export function analyzeImpact(targetRel, rootDir = ROOT) {
  const norm = targetRel.split(path.sep).join('/').replace(/^\.\//, '');
  const map = buildArchMap(rootDir);
  const node = map.nodes[norm];
  if (!node) {
    return { ok: /** @type {const} */ (false), file: norm, error: `Không tìm thấy "${norm}" trong bản đồ kiến trúc.` };
  }

  /** @type {Set<string>} */
  const visited = new Set([norm]);
  const queue = [norm];
  /** @type {string[]} */
  const transitive = [];
  while (queue.length) {
    const cur = queue.shift();
    if (!cur) continue;
    for (const parent of map.nodes[cur]?.importedBy ?? []) {
      if (visited.has(parent)) continue;
      visited.add(parent);
      if (!parent.startsWith('tests/')) transitive.push(parent);
      queue.push(parent);
    }
  }
  transitive.sort();

  const directDependents = node.importedBy.filter(f => !f.startsWith('tests/'));
  const directTests = node.importedBy.filter(f => /^tests\/.*\.test\.js$/.test(f) || f === 'tests/test_build.py');
  const relatedTests = norm.startsWith('tests/') ? [norm] : node.relatedTests;

  const baseName = path.posix.basename(norm, path.posix.extname(norm));
  const relatedTypes = Object.keys(map.nodes)
    .filter(f => f.startsWith('types/') && (f.includes(`/${baseName}.d.ts`) || (norm.startsWith('web/js/io/') && f.startsWith('types/io/'))))
    .sort();

  const relatedAdrs = map.adrs.filter(a => (map.adrTexts[a] ?? '').includes(norm));
  const scars = new Set(node.scars);
  for (const dep of directDependents) {
    for (const s of map.nodes[dep]?.scars ?? []) scars.add(s);
  }

  const jsOnly = relatedTests.filter(t => t.endsWith('.test.js'));
  const hasPy = relatedTests.includes('tests/test_build.py');
  const suggestedCommand = jsOnly.length
    ? `node --test ${jsOnly.join(' ')}${hasPy ? ' && python3 -m unittest tests/test_build.py' : ''}`
    : (hasPy ? 'python3 -m unittest tests/test_build.py' : 'npm run fast');

  return {
    ok: /** @type {const} */ (true),
    file: norm,
    layer: node.layer,
    lines: node.lines,
    cap: node.cap,
    baseline: node.baseline,
    exports: node.exports,
    directDependents,
    transitiveDependents: transitive,
    directTests,
    relatedTests,
    relatedTypes,
    relatedAdrs,
    scars: [...scars].sort(),
    suggestedCommand,
  };
}

if (import.meta.filename === process.argv[1]) {
  const args = process.argv.slice(2);
  const asJson = args.includes('--json') || args.includes('--format=json');
  if (args.includes('--shared-utils')) {
    const utils = listSharedUtils(buildArchMap(ROOT));
    if (asJson) {
      console.log(JSON.stringify(utils, null, 2));
    } else {
      console.log(`Tiện ích dùng chung cốt lõi (${utils.length} mô-đun):`);
      for (const u of utils) console.log(`  - ${u.file} (${u.layer}, ${u.importedByCount} gọi): ${u.exports.slice(0, 8).join(', ')}`);
    }
    process.exit(0);
  }
  const impactIdx = args.indexOf('--impact');
  if (impactIdx !== -1) {
    const target = args[impactIdx + 1] ?? '';
    const info = analyzeImpact(target, ROOT);
    if (asJson) {
      console.log(JSON.stringify(info, null, 2));
    } else if (!info.ok) {
      console.error(info.error);
      process.exit(1);
    } else {
      console.log(`Tác động của ${info.file} (${info.layer}, ${info.lines} dòng, trần ${info.cap ?? 'n/a'}):`);
      console.log(`- Exports (${info.exports.length}): ${info.exports.join(', ') || '(không có)'}`);
      console.log(`- Phụ thuộc trực tiếp (${info.directDependents.length}): ${info.directDependents.join(', ') || '(không có)'}`);
      console.log(`- Phụ thuộc bắc cầu (${info.transitiveDependents.length}): ${info.transitiveDependents.join(', ') || '(không có)'}`);
      console.log(`- Thẻ @scar liên quan: ${info.scars.join(', ') || '(không có)'}`);
      console.log(`- ADR liên quan: ${info.relatedAdrs.join(', ') || '(không có)'}`);
      console.log(`- Tệp kiểu liên quan: ${info.relatedTypes.join(', ') || '(không có)'}`);
      console.log(`- Lệnh test khuyến nghị: ${info.suggestedCommand}`);
    }
    process.exit(info.ok ? 0 : 1);
  }

  const map = buildArchMap(ROOT);
  const { adrTexts: _omit, ...pub } = map;
  if (asJson) {
    console.log(JSON.stringify(pub, null, 2));
  } else {
    console.log(`Bản đồ kiến trúc minhno1: ${pub.totalFiles} tệp (baseline cũ: ${pub.baselineCount}, ADR: ${pub.adrs.length})`);
    for (const [layer, count] of Object.entries(pub.countsByLayer).sort()) {
      console.log(`  - ${layer}: ${count} tệp`);
    }
    console.log('Dùng: node tools/arch-map.mjs --impact <đường-dẫn> [--json] | --shared-utils [--json] | --json');
  }
}
