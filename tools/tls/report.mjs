// Sinh mẫu cấu hình TLS Edge (Nginx/Envoy/Cloudflare) và định dạng báo cáo kiểm định chuỗi CA/TLS.
import { appendFile } from 'node:fs/promises';
import { PQC_ONLY_GROUP } from './cert.mjs';

/** @typedef {import('./cert.mjs').CertAudit} CertAudit */
/** @typedef {import('./cert.mjs').ChainAudit} ChainAudit */
/** @typedef {import('./cert.mjs').EndpointReport} EndpointReport */

/** @param {string} target */
export function renderEdgeConfig(target) {
  if (target === 'nginx') {
    return [
      '# Nginx (OpenSSL 3.5+): TLS 1.3 + Hybrid PQC X25519MLKEM768 + CA P-384/RSA-3072+',
      'ssl_protocols TLSv1.3;',
      'ssl_ecdh_curve X25519MLKEM768:X25519:secp384r1;',
      'ssl_prefer_server_ciphers on;',
      'add_header Strict-Transport-Security "max-age=31536000; includeSubDomains" always;',
    ].join('\n');
  }
  if (target === 'envoy') {
    return [
      '# Envoy: TLS 1.3 + Hybrid PQC X25519MLKEM768 + CA P-384/RSA-3072+',
      'common_tls_context:',
      '  tls_params:',
      '    tls_minimum_protocol_version: TLSv1_3',
      '    ecdh_curves:',
      '      - X25519MLKEM768',
      '      - X25519',
      '      - P-384',
    ].join('\n');
  }
  if (target === 'cloudflare') {
    return [
      '# Cloudflare Edge: TLS 1.3 + Hybrid PQC X25519MLKEM768 + CA P-384/RSA-3072+',
      '# 1. SSL/TLS -> Edge Certificates -> Minimum TLS Version: TLS 1.3',
      '# 2. SSL/TLS -> Edge Certificates -> Enable HSTS (max-age=31536000; includeSubDomains)',
      '# 3. SSL/TLS -> Edge Certificates -> Post-Quantum Key Agreement (X25519MLKEM768): ON',
      '# 4. Thay Universal SSL (ECDSA P-256) bằng Advanced/Custom Certificate dùng ECDSA P-384 hoặc RSA-3072+ trước 15/03/2027',
      '# 5. Sau khi áp dụng, kiểm chứng trực tiếp bằng: node tools/tls.mjs host https://<ten-mien>',
    ].join('\n');
  }
  throw new Error('Chỉ hỗ trợ mẫu cấu hình: nginx, envoy hoặc cloudflare.');
}

/** @param {string} title @param {ChainAudit} chain @param {EndpointReport | null} [meta] */
export function formatMarkdownSummary(title, chain, meta = null) {
  const lines = [`### ${title}`, ''];
  if (meta) {
    lines.push(
      `- **Kết quả tổng**: ${meta.ok ? 'ĐẠT TOÀN DIỆN' : 'CẦN NÂNG CẤP'}`,
      `- **Giao thức / Mã hóa**: \`${meta.protocol}\` · \`${meta.cipher}\``,
      `- **Hybrid PQC (${PQC_ONLY_GROUP})**: ${meta.pqc ? 'ĐÃ BẬT' : `CHƯA BẬT (đang dùng \`${meta.keyExchange}\`)`}`,
    );
  } else {
    lines.push(`- **Kết quả chuỗi CA**: ${chain.ok ? 'ĐẠT' : 'KHÔNG ĐẠT'}`);
  }
  lines.push(`- **Hạn chuyển đổi CA (${chain.deadline})**: còn ${chain.daysToDeadline} ngày`);
  if (chain.minDaysLeft !== null) {
    lines.push(`- **Thời hạn ngắn nhất trong chuỗi**: ${chain.minDaysLeft} ngày`);
  }
  lines.push('', '| Cấp | Trạng thái | Khóa | Hết hạn | Chủ thể |', '|---|---|---|---|---|');
  for (let i = 0; i < chain.certs.length; i++) {
    const c = /** @type {CertAudit} */ (chain.certs[i]);
    const role = i === 0 ? 'Leaf' : `CA#${i}`;
    lines.push(`| ${role} | ${c.ok ? 'ĐẠT' : 'LỖI'} | ${c.keyDetail} | ${c.validTo.slice(0, 10)} (${c.daysLeft}d) | ${c.subject.replaceAll('|', '/')} |`);
  }
  if (chain.warnings.length) {
    lines.push('', '**Cảnh báo hạn chứng chỉ:**', ...chain.warnings.map(w => `- ${w}`));
  }
  if (chain.issues.length) {
    lines.push('', '**Vấn đề cần xử lý:**', ...chain.issues.map(e => `- ${e}`));
  }
  lines.push('');
  return lines.join('\n');
}

/** @param {ChainAudit} chain */
export function printChainReport(chain) {
  for (let i = 0; i < chain.certs.length; i++) {
    const c = /** @type {CertAudit} */ (chain.certs[i]);
    const tag = c.ok ? 'ĐẠT' : 'LỖI';
    const role = i === 0 ? 'Leaf' : `CA#${i}`;
    console.log(`  [${tag}] ${role}: ${c.keyDetail} · hết hạn ${c.validTo.slice(0, 10)} (còn ${c.daysLeft} ngày) · ${c.subject}`);
  }
  for (const warn of chain.warnings) console.log(`  ~ ${warn}`);
  for (const issue of chain.issues) console.log(`  ! ${issue}`);
}

/** @param {string} md */
export async function writeStepSummary(md) {
  const summaryPath = process.env['GITHUB_STEP_SUMMARY'];
  if (summaryPath) {
    await appendFile(summaryPath, `${md}\n`, 'utf8');
  }
}
