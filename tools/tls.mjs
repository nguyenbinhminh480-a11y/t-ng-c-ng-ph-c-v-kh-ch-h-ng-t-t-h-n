// Điều phối mỏng và CLI kiểm định TLS 1.3 + Hybrid PQC (X25519MLKEM768) + chuỗi CA (P-384 / RSA-3072+).
import { readFile } from 'node:fs/promises';
import {
  ALLOWED_EC_CURVES,
  CA_DEADLINE,
  CLASSICAL_FALLBACK_GROUPS,
  MIN_RSA_BITS,
  PQC_GROUPS,
  PQC_ONLY_GROUP,
  TLS_MIN_VERSION,
  WARN_EXPIRY_DAYS,
  auditCert,
  auditChain,
  buildTlsOptions,
  parsePemChain,
  parseTarget,
  supportsHybridPqc,
} from './tls/cert.mjs';
import { extractPeerChain, probeEndpoint } from './tls/probe.mjs';
import { formatMarkdownSummary, printChainReport, renderEdgeConfig, writeStepSummary } from './tls/report.mjs';

export {
  ALLOWED_EC_CURVES,
  CA_DEADLINE,
  CLASSICAL_FALLBACK_GROUPS,
  MIN_RSA_BITS,
  PQC_GROUPS,
  PQC_ONLY_GROUP,
  TLS_MIN_VERSION,
  WARN_EXPIRY_DAYS,
  auditCert,
  auditChain,
  buildTlsOptions,
  extractPeerChain,
  formatMarkdownSummary,
  parsePemChain,
  parseTarget,
  probeEndpoint,
  renderEdgeConfig,
  supportsHybridPqc,
};

/** @param {string[]} argv */
function parseCliFlags(argv) {
  /** @type {string[]} */
  const positionals = [];
  let json = false;
  let warnDays = WARN_EXPIRY_DAYS;
  for (const token of argv) {
    if (token === '--json' || token === '--format=json') {
      json = true;
    } else if (token.startsWith('--warn-days=')) {
      const val = Number(token.slice('--warn-days='.length));
      if (!/^\d+$/.test(token.slice('--warn-days='.length)) || !Number.isSafeInteger(val) || val < 0) {
        throw new Error(`Giá trị --warn-days không hợp lệ: ${token}`);
      }
      warnDays = val;
    } else {
      positionals.push(token);
    }
  }
  return { positionals, json, warnDays };
}

/** @param {string[]} argv */
async function runCli(argv) {
  const { positionals, json, warnDays } = parseCliFlags(argv);
  const [cmd, arg] = positionals;
  if (cmd === 'pem' && arg) {
    const pem = await readFile(arg, 'utf8');
    const chain = auditChain(pem, new Date(), { warnDays });
    await writeStepSummary(formatMarkdownSummary(`Kiểm định chuỗi CA (${arg})`, chain));
    if (json) console.log(JSON.stringify(chain, null, 2));
    else {
      console.log(`Kiểm tra chuỗi CA (${arg}) — hạn chuyển đổi ${chain.deadline}: ${chain.ok ? 'ĐẠT' : 'KHÔNG ĐẠT'}`);
      printChainReport(chain);
    }
    process.exitCode = chain.ok ? 0 : 1;
    return;
  }
  if (cmd === 'host' && arg) {
    const { host, port } = parseTarget(arg);
    const report = await probeEndpoint(host, port, { warnDays });
    await writeStepSummary(formatMarkdownSummary(`Kiểm định TLS ${report.host}:${report.port}`, report.chain, report));
    if (json) console.log(JSON.stringify(report, null, 2));
    else {
      console.log(`Kiểm tra TLS ${report.host}:${report.port} — ${report.ok ? 'ĐẠT TOÀN DIỆN' : 'CẦN NÂNG CẤP'}`);
      console.log(`  Giao thức: ${report.protocol} · Mã hóa: ${report.cipher}`);
      console.log(`  Hybrid PQC (${PQC_ONLY_GROUP}): ${report.pqc ? 'ĐÃ BẬT' : `CHƯA BẬT (đang dùng ${report.keyExchange})`}`);
      printChainReport(report.chain);
    }
    process.exitCode = report.ok ? 0 : 1;
    return;
  }
  if (cmd === 'config' && arg) {
    console.log(renderEdgeConfig(arg));
    return;
  }
  console.log('Cách dùng:');
  console.log('  node tools/tls.mjs pem <duong-dan-fullchain.pem> [--json] [--warn-days=30]');
  console.log('  node tools/tls.mjs host <https://ten-mien|ten-mien[:cong]> [--json] [--warn-days=30]');
  console.log('  node tools/tls.mjs config <nginx|envoy|cloudflare>');
  process.exitCode = 1;
}

if (import.meta.filename === process.argv[1]) {
  runCli(process.argv.slice(2)).catch((/** @type {unknown} */ err) => {
    console.error(`Lỗi: ${err instanceof Error ? err.message : String(err)}`);
    process.exitCode = 1;
  });
}
