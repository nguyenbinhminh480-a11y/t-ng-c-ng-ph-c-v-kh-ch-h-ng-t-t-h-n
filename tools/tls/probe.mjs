// Bắt tay TLS trực tiếp tới điểm cuối để kiểm định TLS 1.3, Hybrid PQC (X25519MLKEM768) và chuỗi CA.
import crypto from 'node:crypto';
import net from 'node:net';
import tls from 'node:tls';
import {
  CA_DEADLINE,
  CLASSICAL_FALLBACK_GROUPS,
  PQC_ONLY_GROUP,
  TLS_MIN_VERSION,
  WARN_EXPIRY_DAYS,
  auditChain,
  validateHostPort,
} from './cert.mjs';

/** @typedef {import('./cert.mjs').EndpointReport} EndpointReport */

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
