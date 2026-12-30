// Chính sách TLS 1.3, trao đổi khóa lai hậu lượng tử (X25519MLKEM768) và kiểm định chuỗi CA (P-384 / RSA-3072+).
import crypto from 'node:crypto';
import tls from 'node:tls';
import { appendFile, readFile } from 'node:fs/promises';
import net from 'node:net';

export const PQC_ONLY_GROUP = 'X25519MLKEM768';
export const PQC_GROUPS = 'X25519MLKEM768:X25519:P-384';
export const CLASSICAL_FALLBACK_GROUPS = 'X25519:P-384:prime256v1';
export const TLS_MIN_VERSION = 'TLSv1.3';
export const CA_DEADLINE = '2027-03-15';
export const MIN_RSA_BITS = 3072;
export const WARN_EXPIRY_DAYS = 30;
export const ALLOWED_EC_CURVES = new Set(['secp384r1', 'secp521r1']);

const MS_PER_DAY = 86_400_000;
const PEM_CERT_RE = /-----BEGIN CERTIFICATE-----[\s\S]+?-----END CERTIFICATE-----/g;
const HOST_SAFE_RE = /^[a-z0-9.-]+$/i;
/** @type {Record<string, string>} */
const EC_LABELS = {
  prime256v1: 'ECDSA P-256',
  secp256r1: 'ECDSA P-256',
  secp384r1: 'ECDSA P-384',
  secp521r1: 'ECDSA P-521',
};

export function supportsHybridPqc() {
  try {
    tls.createSecureContext({ minVersion: TLS_MIN_VERSION, ecdhCurve: PQC_ONLY_GROUP });
    return true;
  } catch {
    return false;
  }
}

/** @param {unknown} raw */
export function parseTarget(raw) {
  const input = String(raw ?? '').trim();
  if (!input) {
    throw new Error('Tên miền hoặc URL mục tiêu không được để trống.');
  }
  if (/[\s"'`;$|&<>\\]/.test(input)) {
    throw new Error(`Đích kiểm tra TLS chứa ký tự không hợp lệ: ${input}`);
  }

  if (input.includes('://')) {
    /** @type {URL} */
    let parsed;
    try {
      parsed = new URL(input);
    } catch {
      throw new Error(`URL mục tiêu không hợp lệ: ${input}`);
    }
    if (parsed.protocol !== 'https:' || parsed.username || parsed.password) {
      throw new Error(`Chỉ hỗ trợ kiểm tra TLS trên giao thức https:// (nhận được ${parsed.protocol}).`);
    }
    const host = parsed.hostname.replaceAll(/^\[|\]$/g, '');
    const port = parsed.port ? Number(parsed.port) : 443;
    return validateHostPort(host, port);
  }

  // Hỗ trợ IPv6 dạng [::1]:8443 hoặc host[:port]
  if (input.startsWith('[')) {
    const close = input.indexOf(']');
    if (close === -1) throw new Error(`Địa chỉ IPv6 không hợp lệ: ${input}`);
    const host = input.slice(1, close);
    const rest = input.slice(close + 1);
    const port = rest === '' ? 443 : Number(/^:(\d+)$/.exec(rest)?.[1] ?? Number.NaN);
    return validateHostPort(host, port);
  }

  const colon = input.lastIndexOf(':');
  if (colon !== -1 && input.indexOf(':') === colon) {
    const host = input.slice(0, colon);
    const port = /^\d+$/.test(input.slice(colon + 1)) ? Number(input.slice(colon + 1)) : Number.NaN;
    return validateHostPort(host, port);
  }
  return validateHostPort(input, 443);
}

/** @param {string} host @param {number} port */
function validateHostPort(host, port) {
  if (!host || (!net.isIP(host) && !HOST_SAFE_RE.test(host))) {
    throw new Error(`Tên miền hoặc địa chỉ máy chủ không hợp lệ: ${host}`);
  }
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error(`Cổng TLS không hợp lệ: ${port}`);
  }
  return { host, port };
}

/** @param {string | Buffer} pem */
export function parsePemChain(pem) {
  const text = Buffer.isBuffer(pem) ? pem.toString('utf8') : String(pem ?? '');
  const blocks = text.match(PEM_CERT_RE);
  if (!blocks || blocks.length === 0) {
    throw new Error('Không tìm thấy chứng chỉ X.509 định dạng PEM hợp lệ.');
  }
  return blocks.map(block => new crypto.X509Certificate(block));
}

/** @typedef {{ ok: boolean, subject: string, issuer: string, validFrom: string, validTo: string, daysLeft: number | null, keyType: string, keyDetail: string, isSelfSigned: boolean, issues: string[], warnings: string[] }} CertAudit */
/** @typedef {{ ok: boolean, deadline: string, daysToDeadline: number, minDaysLeft: number | null, certs: CertAudit[], issues: string[], warnings: string[] }} ChainAudit */
/** @typedef {{ host: string, port: number, ok: boolean, protocol: string, cipher: string, pqc: boolean, keyExchange: string, chain: ChainAudit }} EndpointReport */

/** @param {crypto.X509Certificate | string | Buffer} certInput @param {Date} [now] @param {{ warnDays?: number }} [opts] @returns {CertAudit} */
export function auditCert(certInput, now = new Date(), { warnDays = WARN_EXPIRY_DAYS } = {}) {
  const cert = certInput instanceof crypto.X509Certificate
    ? certInput
    : new crypto.X509Certificate(certInput);
  const { publicKey } = cert;
  const keyType = publicKey.asymmetricKeyType || 'unknown';
  const details = publicKey.asymmetricKeyDetails || {};
  /** @type {string[]} */ const issues = [];
  /** @type {string[]} */ const warnings = [];
  let keyDetail = keyType;

  if (keyType === 'ec') {
    const curve = details.namedCurve || 'unknown';
    keyDetail = EC_LABELS[curve] || `ECDSA ${curve}`;
    if (!ALLOWED_EC_CURVES.has(curve)) {
      issues.push(`Khóa ${keyDetail} không đạt chuẩn trước ${CA_DEADLINE} (cần bỏ P-256, nâng lên P-384 hoặc RSA-${MIN_RSA_BITS}+).`);
    }
  } else if (keyType === 'rsa' || keyType === 'rsa-pss') {
    const bits = Number(details.modulusLength) || 0;
    keyDetail = `RSA-${bits}`;
    if (bits < MIN_RSA_BITS) {
      issues.push(`Khóa ${keyDetail} dưới mức tối thiểu RSA-${MIN_RSA_BITS}+ trước ${CA_DEADLINE}.`);
    }
  } else if (keyType === 'ed25519' || keyType === 'ed448') {
    keyDetail = keyType.toUpperCase();
  } else {
    issues.push(`Thuật toán khóa công khai không được chấp nhận: ${keyType}.`);
  }

  const validFrom = new Date(cert.validFrom);
  const validTo = new Date(cert.validTo);
  const fromIso = Number.isNaN(validFrom.getTime()) ? '' : validFrom.toISOString();
  const toIso = Number.isNaN(validTo.getTime()) ? '' : validTo.toISOString();
  /** @type {number | null} */
  let daysLeft = null;
  if (!fromIso || !toIso) {
    issues.push('Thời hạn hiệu lực chứng chỉ không hợp lệ.');
  } else {
    daysLeft = Math.floor((validTo.getTime() - now.getTime()) / MS_PER_DAY);
    if (now < validFrom) {
      issues.push(`Chứng chỉ chưa có hiệu lực (bắt đầu ${fromIso}).`);
    } else if (now > validTo) {
      issues.push(`Chứng chỉ đã hết hạn (${toIso}).`);
    } else if (warnDays > 0 && daysLeft <= warnDays) {
      warnings.push(`Chứng chỉ sắp hết hạn sau ${daysLeft} ngày (${toIso.slice(0, 10)}, ngưỡng cảnh báo ${warnDays} ngày).`);
    }
  }

  return {
    ok: issues.length === 0,
    subject: cert.subject.replaceAll('\n', ', '),
    issuer: cert.issuer.replaceAll('\n', ', '),
    validFrom: fromIso,
    validTo: toIso,
    daysLeft,
    keyType,
    keyDetail,
    isSelfSigned: cert.subject === cert.issuer,
    issues,
    warnings,
  };
}

/** @param {crypto.X509Certificate[] | string | Buffer} chainInput @param {Date} [now] @param {{ warnDays?: number }} [opts] @returns {ChainAudit} */
export function auditChain(chainInput, now = new Date(), { warnDays = WARN_EXPIRY_DAYS } = {}) {
  const certs = Array.isArray(chainInput) ? chainInput : parsePemChain(chainInput);
  if (certs.length === 0) {
    throw new Error('Chuỗi chứng chỉ trống.');
  }

  const results = certs.map(c => auditCert(c, now, { warnDays }));
  /** @type {string[]} */ const issues = [];
  /** @type {string[]} */ const warnings = [];

  for (let i = 0; i < results.length; i++) {
    const label = i === 0 ? 'Chứng chỉ máy chủ (leaf)' : `CA cấp ${i}`;
    const res = /** @type {CertAudit} */ (results[i]);
    for (const msg of res.issues) {
      issues.push(`[${label}] ${msg}`);
    }
    for (const msg of res.warnings) {
      warnings.push(`[${label}] ${msg}`);
    }
    if (i + 1 < certs.length) {
      const child = /** @type {crypto.X509Certificate} */ (certs[i]);
      const parent = /** @type {crypto.X509Certificate} */ (certs[i + 1]);
      if (!parent.ca) {
        issues.push(`[CA cấp ${i + 1}] Chứng chỉ không có quyền CA (thiếu Basic Constraints CA:TRUE).`);
      }
      if (!child.checkIssued(parent)) {
        issues.push(`[${label}] Không khớp trường issuer với CA kế tiếp trong chuỗi.`);
      } else if (!child.verify(parent.publicKey)) {
        issues.push(`[${label}] Chữ ký số không khớp khóa công khai của CA kế tiếp.`);
      }
    }
  }

  const validDays = results.map(c => c.daysLeft).filter(d => typeof d === 'number');
  const minDaysLeft = validDays.length ? Math.min(...validDays) : null;
  const daysToDeadline = Math.ceil((Date.parse(`${CA_DEADLINE}T00:00:00Z`) - now.getTime()) / MS_PER_DAY);

  return {
    ok: issues.length === 0,
    deadline: CA_DEADLINE,
    daysToDeadline,
    minDaysLeft,
    certs: results,
    issues,
    warnings,
  };
}

/** @param {{ cert?: string | Buffer, key?: string | Buffer, ca?: string | Buffer | undefined, strictChain?: boolean, groups?: string, now?: Date, warnDays?: number }} [opts] @returns {tls.TlsOptions} */
export function buildTlsOptions({
  cert,
  key,
  ca,
  strictChain = true,
  groups = PQC_GROUPS,
  now = new Date(),
  warnDays = WARN_EXPIRY_DAYS,
} = {}) {
  if (!cert || !key) {
    throw new Error('Thiếu chứng chỉ (cert) hoặc khóa bí mật (key) để bật HTTPS.');
  }

  const leafChain = parsePemChain(cert);
  const leaf = leafChain[0];
  if (!leaf) throw new Error('Không tìm thấy chứng chỉ leaf hợp lệ.');
  const fullChain = ca ? [...leafChain, ...parsePemChain(ca)] : leafChain;

  // Khóa bí mật phải khớp đúng chứng chỉ leaf trước khi mở cổng TLS.
  const keyPubDer = crypto.createPublicKey(key).export({ type: 'spki', format: 'der' });
  const leafPubDer = leaf.publicKey.export({ type: 'spki', format: 'der' });
  if (!keyPubDer.equals(leafPubDer)) {
    throw new Error('Khóa bí mật (TLS_KEY) không khớp với chứng chỉ máy chủ (TLS_CERT).');
  }

  const audit = auditChain(fullChain, now, { warnDays });
  if (strictChain && !audit.ok) {
    throw new Error(`Chuỗi CA/chứng chỉ không đạt chuẩn TLS 2026:\n- ${audit.issues.join('\n- ')}`);
  }

  return {
    cert,
    key,
    ...(ca ? { ca } : {}),
    minVersion: TLS_MIN_VERSION,
    ecdhCurve: groups,
    honorCipherOrder: true,
  };
}

/** @param {tls.DetailedPeerCertificate | null | undefined} peerCert @returns {crypto.X509Certificate[]} */
export function extractPeerChain(peerCert) {
  /** @type {crypto.X509Certificate[]} */
  const certs = [];
  /** @type {Set<string>} */
  const seen = new Set();
  /** @type {tls.DetailedPeerCertificate | null | undefined} */
  let cur = peerCert;
  while (cur && cur.raw && !seen.has(cur.fingerprint256)) {
    seen.add(cur.fingerprint256);
    certs.push(new crypto.X509Certificate(cur.raw));
    cur = cur.issuerCertificate && cur.issuerCertificate !== cur ? cur.issuerCertificate : null;
  }
  return certs;
}

/** @param {{ host: string, port: number, servername: string, timeoutMs: number, rejectUnauthorized: boolean, minVersion?: tls.SecureVersion, ecdhCurve: string }} cfg
 * @returns {Promise<{ protocol: string, cipher: string, ephemeralKey: string | null, peerCerts: crypto.X509Certificate[] }>} */
function connectOnce({ host, port, servername, timeoutMs, rejectUnauthorized, minVersion, ecdhCurve }) {
  return new Promise((resolve, reject) => {
    /** @type {tls.ConnectionOptions} */
    const opts = {
      host,
      port,
      rejectUnauthorized,
      ecdhCurve,
      ...(minVersion ? { minVersion } : {}),
      ...(servername && !net.isIP(servername) ? { servername } : {}),
    };
    const socket = tls.connect(opts);
    let settled = false;

    /** @param {unknown} err @param {{ protocol: string, cipher: string, ephemeralKey: string | null, peerCerts: crypto.X509Certificate[] }} [data] */
    const finish = (err, data) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      if (err) reject(err);
      else if (data) resolve(data);
    };

    socket.setTimeout(timeoutMs, () => finish(new Error(`Quá thời gian kết nối TLS (${timeoutMs}ms).`)));
    socket.once('error', err => finish(err));
    socket.once('secureConnect', () => {
      const peer = socket.getPeerCertificate(true);
      const cipher = socket.getCipher();
      const ephem = socket.getEphemeralKeyInfo();
      const ephemeralKey = ephem && 'name' in ephem && typeof ephem.name === 'string' ? ephem.name : null;
      finish(null, {
        protocol: socket.getProtocol() || 'unknown',
        cipher: cipher?.standardName || cipher?.name || 'unknown',
        ephemeralKey,
        peerCerts: extractPeerChain(peer),
      });
    });
  });
}

/** @param {unknown} err */
function isNetworkError(err) {
  const code = typeof err === 'object' && err !== null && 'code' in err ? /** @type {{ code?: unknown }} */ (err).code : undefined;
  return typeof code === 'string' && ['ENOTFOUND', 'ECONNREFUSED', 'EHOSTUNREACH', 'ENETUNREACH', 'ETIMEDOUT'].includes(code);
}

/** @param {string} host @param {number} [port] @param {{ servername?: string, timeoutMs?: number, rejectUnauthorized?: boolean, now?: Date, warnDays?: number }} [opts] @returns {Promise<EndpointReport>} */
export async function probeEndpoint(
  host,
  port = 443,
  { servername = host, timeoutMs = 8000, rejectUnauthorized = true, now = new Date(), warnDays = WARN_EXPIRY_DAYS } = {},
) {
  const target = validateHostPort(String(host ?? '').trim(), Number(port));
  const sni = String(servername ?? target.host).trim();

  let pqc = false;
  /** @type {{ protocol: string, cipher: string, ephemeralKey: string | null, peerCerts: crypto.X509Certificate[] }} */
  let handshake;
  // Thử bắt tay chỉ với X25519MLKEM768 để xác minh thực chất (tránh dương tính giả từ nhóm cổ điển).
  try {
    handshake = await connectOnce({
      host: target.host,
      port: target.port,
      servername: sni,
      timeoutMs,
      rejectUnauthorized,
      minVersion: TLS_MIN_VERSION,
      ecdhCurve: PQC_ONLY_GROUP,
    });
    pqc = true;
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (isNetworkError(err) || /Quá thời gian/.test(msg)) {
      throw err;
    }
    handshake = await connectOnce({
      host: target.host,
      port: target.port,
      servername: sni,
      timeoutMs,
      rejectUnauthorized,
      ecdhCurve: CLASSICAL_FALLBACK_GROUPS,
    });
  }

  const keyExchange = pqc ? PQC_ONLY_GROUP : (handshake.ephemeralKey || 'unknown');
  const chain = handshake.peerCerts.length > 0
    ? auditChain(handshake.peerCerts, now, { warnDays })
    : { ok: false, deadline: CA_DEADLINE, daysToDeadline: 0, minDaysLeft: null, certs: [], issues: ['Máy chủ không trả về chuỗi chứng chỉ.'], warnings: [] };

  return {
    host: target.host,
    port: target.port,
    ok: handshake.protocol === TLS_MIN_VERSION && pqc && chain.ok,
    protocol: handshake.protocol,
    cipher: handshake.cipher,
    pqc,
    keyExchange,
    chain,
  };
}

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

/** @param {string[]} argv */
function parseCliFlags(argv) {
  /** @type {string[]} */
  const positionals = [];
  let json = false;
  let warnDays = WARN_EXPIRY_DAYS;
  for (const token of argv) {
    if (token === '--json') {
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

/** @param {ChainAudit} chain */
function printChainReport(chain) {
  for (let i = 0; i < chain.certs.length; i++) {
    const c = /** @type {CertAudit} */ (chain.certs[i]);
    const tag = c.ok ? 'ĐẠT' : 'LỖI';
    const role = i === 0 ? 'Leaf' : `CA#${i}`;
    console.log(`  [${tag}] ${role}: ${c.keyDetail} · hết hạn ${c.validTo.slice(0, 10)} (còn ${c.daysLeft} ngày) · ${c.subject}`);
  }
  for (const warn of chain.warnings) {
    console.log(`  ~ ${warn}`);
  }
  for (const issue of chain.issues) {
    console.log(`  ! ${issue}`);
  }
}

/** @param {string} md */
async function writeStepSummary(md) {
  const summaryPath = process.env['GITHUB_STEP_SUMMARY'];
  if (summaryPath) {
    await appendFile(summaryPath, `${md}\n`, 'utf8');
  }
}

/** @param {string[]} argv */
async function runCli(argv) {
  const { positionals, json, warnDays } = parseCliFlags(argv);
  const [cmd, arg] = positionals;
  if (cmd === 'pem' && arg) {
    const pem = await readFile(arg, 'utf8');
    const chain = auditChain(pem, new Date(), { warnDays });
    await writeStepSummary(formatMarkdownSummary(`Kiểm định chuỗi CA (${arg})`, chain));
    if (json) {
      console.log(JSON.stringify(chain, null, 2));
    } else {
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
    if (json) {
      console.log(JSON.stringify(report, null, 2));
    } else {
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
