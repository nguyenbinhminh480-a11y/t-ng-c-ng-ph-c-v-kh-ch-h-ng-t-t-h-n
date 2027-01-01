// Kiểm định chứng chỉ X.509, chuỗi CA (P-384 / RSA-3072+), mục tiêu kết nối và dựng tùy chọn TLS 1.3 + Hybrid PQC.
import crypto from 'node:crypto';
import net from 'node:net';
import tls from 'node:tls';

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
const WEAK_SIG_OIDS = new Map([['2a864886f70d010102', 'MD2-RSA'], ['2a864886f70d010104', 'MD5-RSA'], ['2a864886f70d010105', 'SHA-1-RSA'], ['2b0e03021d', 'SHA-1-RSA'], ['2a8648ce380403', 'SHA-1-DSA'], ['2a8648ce3d0401', 'SHA-1-ECDSA']]);
/** @param {Buffer} b @param {number} o @param {number[]} tags */
const derIn = (b, o, ...tags) => tags.reduce((/** @type {{ s: number, e: number } | null} */ c, tag) => {
  const lb = c ? (b[c.s + 1] ?? 0) : 0, n = lb < 0x80 ? 0 : lb & 0x7f, ns = (c?.s ?? 0) + 2 + n;
  if (!c || ns > c.e || b[c.s] !== tag || (lb >= 0x80 && (!n || n > 4))) return null;
  const ne = ns + (lb < 0x80 ? lb : b.readUIntBE(c.s + 2, n)); return ne <= c.e ? { s: ns, e: ne } : null;
}, { s: o, e: b.length });

/** @typedef {{ ok: boolean, subject: string, issuer: string, validFrom: string, validTo: string, daysLeft: number | null, keyType: string, keyDetail: string, isSelfSigned: boolean, issues: string[], warnings: string[] }} CertAudit */
/** @typedef {{ ok: boolean, deadline: string, daysToDeadline: number, minDaysLeft: number | null, certs: CertAudit[], issues: string[], warnings: string[] }} ChainAudit */
/** @typedef {{ host: string, port: number, ok: boolean, protocol: string, cipher: string, pqc: boolean, keyExchange: string, chain: ChainAudit }} EndpointReport */

export function supportsHybridPqc() {
  try {
    tls.createSecureContext({ minVersion: TLS_MIN_VERSION, ecdhCurve: PQC_ONLY_GROUP });
    return true;
  } catch {
    return false;
  }
}

/** @param {string} host @param {number} port */
export function validateHostPort(host, port) {
  if (!host || (!net.isIP(host) && !HOST_SAFE_RE.test(host))) {
    throw new Error(`Tên miền hoặc địa chỉ máy chủ không hợp lệ: ${host}`);
  }
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error(`Cổng TLS không hợp lệ: ${port}`);
  }
  return { host, port };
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

/** @param {string | Buffer} pem */
export function parsePemChain(pem) {
  const text = Buffer.isBuffer(pem) ? pem.toString('utf8') : String(pem ?? '');
  const blocks = text.match(PEM_CERT_RE);
  if (!blocks || blocks.length === 0) {
    throw new Error('Không tìm thấy chứng chỉ X.509 định dạng PEM hợp lệ.');
  }
  return blocks.map(block => new crypto.X509Certificate(block));
}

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
  const tbs = derIn(cert.raw, 0, 0x30, 0x30), oid = tbs && derIn(cert.raw, tbs.e, 0x30, 0x06), sigHex = oid ? cert.raw.subarray(oid.s, oid.e).toString('hex') : '', pssHo = sigHex === '2a864886f70d01010a' && oid ? derIn(cert.raw, oid.e, 0x30, 0xa0, 0x30, 0x06) : null;
  const weakSig = WEAK_SIG_OIDS.get(sigHex) ?? (sigHex === '2a864886f70d01010a' && (!pssHo || /^(?:2b0e03021a|2a864886f70d020[25])$/.test(cert.raw.subarray(pssHo.s, pssHo.e).toString('hex'))) ? 'RSASSA-PSS (SHA-1/MD5)' : ''); if (weakSig) issues.push(`Thuật toán chữ ký chứng chỉ ${weakSig} đã bị loại bỏ theo TLS 1.3 (cấm MD2/MD5/SHA-1).`);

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
    for (const msg of res.issues) issues.push(`[${label}] ${msg}`);
    for (const msg of res.warnings) warnings.push(`[${label}] ${msg}`);
    if (i === 0 && certs[0]?.ca) issues.push(`[${label}] Chứng chỉ máy chủ không được mang quyền CA (Basic Constraints CA:TRUE).`);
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
