import test from 'node:test';
import assert from 'node:assert/strict';
import https from 'node:https';
import tls from 'node:tls';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createStaticServer } from '../tools/serve.mjs';
import {
  auditCert,
  auditChain,
  buildTlsOptions,
  formatMarkdownSummary,
  parseTarget,
  PQC_ONLY_GROUP,
  probeEndpoint,
  renderEdgeConfig,
  supportsHybridPqc,
} from '../tools/tls.mjs';

const KEY_SPECS = {
  p384: ['-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:secp384r1'],
  p256: ['-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:prime256v1'],
  rsa3072: ['-newkey', 'rsa:3072'],
  rsa2048: ['-newkey', 'rsa:2048'],
};

function generateChain(dir, tag, caType, leafType) {
  const caKey = path.join(dir, `${tag}-ca.key`);
  const caCert = path.join(dir, `${tag}-ca.crt`);
  const leafKey = path.join(dir, `${tag}-leaf.key`);
  const leafCsr = path.join(dir, `${tag}-leaf.csr`);
  const leafCert = path.join(dir, `${tag}-leaf.crt`);

  execFileSync('openssl', [
    'req', '-x509', ...KEY_SPECS[caType], '-nodes',
    '-keyout', caKey, '-out', caCert, '-days', '2',
    '-subj', `/CN=${tag}-root-ca`,
    '-addext', 'basicConstraints=critical,CA:TRUE',
  ], { stdio: 'ignore' });

  execFileSync('openssl', [
    'req', '-new', ...KEY_SPECS[leafType], '-nodes',
    '-keyout', leafKey, '-out', leafCsr,
    '-subj', '/CN=localhost',
  ], { stdio: 'ignore' });

  execFileSync('openssl', [
    'x509', '-req', '-in', leafCsr,
    '-CA', caCert, '-CAkey', caKey, '-CAcreateserial',
    '-out', leafCert, '-days', '2',
  ], { stdio: 'ignore' });

  const leafPem = readFileSync(leafCert, 'utf8');
  const caPem = readFileSync(caCert, 'utf8');
  return {
    key: readFileSync(leafKey, 'utf8'),
    leaf: leafPem,
    ca: caPem,
    fullchain: `${leafPem}\n${caPem}`,
  };
}

function httpsGet(port, reqPath) {
  return new Promise((resolve, reject) => {
    const req = https.request({
      host: '127.0.0.1',
      port,
      path: reqPath,
      rejectUnauthorized: false,
      minVersion: 'TLSv1.3',
      ecdhCurve: PQC_ONLY_GROUP,
    }, res => {
      const chunks = [];
      res.on('data', c => chunks.push(c));
      res.on('end', () => resolve({
        status: res.statusCode,
        headers: res.headers,
        body: Buffer.concat(chunks).toString('utf8'),
      }));
    });
    req.on('error', reject);
    req.end();
  });
}

test('kiểm định chuỗi CA (P-384 / RSA-3072+ đạt; P-256 / RSA-2048 / chuỗi gãy bị chặn) và bắt tay thực tế X25519MLKEM768', async () => {
  assert.equal(supportsHybridPqc(), true, 'Môi trường Node/OpenSSL phải hỗ trợ gốc X25519MLKEM768');

  const dir = mkdtempSync(path.join(os.tmpdir(), 'soinen-tls-'));
  try {
    const p384 = generateChain(dir, 'p384', 'p384', 'p384');
    const rsa3072 = generateChain(dir, 'rsa3072', 'rsa3072', 'rsa3072');
    const p256 = generateChain(dir, 'p256', 'p256', 'p256');
    const mixed = generateChain(dir, 'mixed', 'p256', 'p384');
    const rsa2048 = generateChain(dir, 'rsa2048', 'rsa2048', 'rsa2048');

    // 1. Chuỗi đạt chuẩn: P-384 và RSA-3072.
    const okP384 = auditChain(p384.fullchain);
    assert.equal(okP384.ok, true);
    assert.deepEqual(okP384.certs.map(c => c.keyDetail), ['ECDSA P-384', 'ECDSA P-384']);

    const okRsa = auditChain(rsa3072.fullchain);
    assert.equal(okRsa.ok, true);
    assert.deepEqual(okRsa.certs.map(c => c.keyDetail), ['RSA-3072', 'RSA-3072']);

    // 2. Chuỗi yếu bị từ chối: ECDSA P-256, RSA-2048, và leaf P-384 nhưng CA cấp trên còn P-256.
    const badP256 = auditChain(p256.fullchain);
    assert.equal(badP256.ok, false);
    assert.match(badP256.issues.join('\n'), /ECDSA P-256/);
    assert.throws(() => buildTlsOptions({ cert: p256.fullchain, key: p256.key }), /ECDSA P-256/);

    const badMixed = auditChain(mixed.fullchain);
    assert.equal(badMixed.ok, false);
    assert.match(badMixed.issues.join('\n'), /\[CA cấp 1\].*ECDSA P-256/);
    assert.throws(() => buildTlsOptions({ cert: mixed.fullchain, key: mixed.key }), /CA cấp 1/);

    const badRsa = auditChain(rsa2048.fullchain);
    assert.equal(badRsa.ok, false);
    assert.match(badRsa.issues.join('\n'), /RSA-2048/);
    assert.throws(() => buildTlsOptions({ cert: rsa2048.fullchain, key: rsa2048.key }), /RSA-2048/);

    // 3. Khóa sai cặp, chuỗi đứt gãy, chứng chỉ hết hạn đều bị chặn.
    assert.throws(() => buildTlsOptions({ cert: p384.fullchain, key: rsa3072.key }), /không khớp/);
    const broken = auditChain(`${p384.leaf}\n${rsa3072.ca}`);
    assert.equal(broken.ok, false);
    assert.match(broken.issues.join('\n'), /issuer/);
    const expired = auditChain(p384.fullchain, new Date('2035-01-01T00:00:00Z'));
    assert.equal(expired.ok, false);
    assert.match(expired.issues.join('\n'), /hết hạn/);
    for (const [args, ok] of [[['-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:secp384r1', '-sha1'], false], [['-newkey', 'rsa:3072', '-md5'], false], [['-newkey', 'rsa:3072', '-sha1', '-sigopt', 'rsa_padding_mode:pss'], false], [['-newkey', 'rsa:3072', '-sha256', '-sigopt', 'rsa_padding_mode:pss'], true]]) assert.equal(auditCert(execFileSync('openssl', ['req', '-x509', '-nodes', '-keyout', path.join(dir, 'sig.key'), '-days', '2', '-subj', '/CN=t', ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })).ok, ok);

    // 4. Máy chủ HTTPS P-384 thực tế: TLS 1.3 + X25519MLKEM768 + HSTS + chặn hạ cấp TLS 1.2.
    const srvP384 = createStaticServer(undefined, { tls: { cert: p384.fullchain, key: p384.key } });
    await new Promise(ok => srvP384.listen(0, '127.0.0.1', ok));
    try {
      const { port } = srvP384.address();
      const res = await httpsGet(port, '/');
      assert.equal(res.status, 200);
      assert.match(res.body, /<title>minhno1<\/title>/);
      assert.equal(res.headers['strict-transport-security'], 'max-age=31536000; includeSubDomains');
      assert.equal(res.headers['referrer-policy'], 'no-referrer');
      assert.equal(res.headers['x-frame-options'], 'DENY');

      const probe = await probeEndpoint('127.0.0.1', port, { rejectUnauthorized: false });
      assert.equal(probe.ok, true);
      assert.equal(probe.protocol, 'TLSv1.3');
      assert.equal(probe.pqc, true);
      assert.equal(probe.keyExchange, PQC_ONLY_GROUP);
      assert.equal(probe.chain.ok, true);

      // Chặn bắt tay TLS 1.2.
      await assert.rejects(
        new Promise((resolve, reject) => {
          const sock = tls.connect({
            host: '127.0.0.1',
            port,
            rejectUnauthorized: false,
            minVersion: 'TLSv1.2',
            maxVersion: 'TLSv1.2',
          });
          sock.once('secureConnect', () => { sock.destroy(); resolve(); });
          sock.once('error', err => { sock.destroy(); reject(err); });
        }),
      );
    } finally {
      await new Promise(ok => srvP384.close(ok));
    }

    // 5. Máy chủ HTTPS RSA-3072 thực tế cũng bắt tay X25519MLKEM768 thành công.
    const srvRsa = createStaticServer(undefined, { tls: { cert: rsa3072.fullchain, key: rsa3072.key } });
    await new Promise(ok => srvRsa.listen(0, '127.0.0.1', ok));
    try {
      const probe = await probeEndpoint('127.0.0.1', srvRsa.address().port, { rejectUnauthorized: false });
      assert.equal(probe.ok, true);
      assert.equal(probe.pqc, true);
      assert.equal(probe.keyExchange, PQC_ONLY_GROUP);
    } finally {
      await new Promise(ok => srvRsa.close(ok));
    }

    // 6. Máy chủ chỉ bật X25519 cổ điển phải bị probeEndpoint phát hiện là CHƯA bật PQC.
    const srvClassic = createStaticServer(undefined, {
      tls: { cert: p384.fullchain, key: p384.key, groups: 'X25519' },
    });
    await new Promise(ok => srvClassic.listen(0, '127.0.0.1', ok));
    try {
      const probe = await probeEndpoint('127.0.0.1', srvClassic.address().port, { rejectUnauthorized: false });
      assert.equal(probe.pqc, false);
      assert.equal(probe.ok, false);
      assert.equal(probe.keyExchange, 'X25519');
      assert.equal(probe.chain.ok, true);
    } finally {
      await new Promise(ok => srvClassic.close(ok));
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('mẫu cấu hình biên Nginx, Envoy và Cloudflare bật đúng X25519MLKEM768 và TLS 1.3', () => {
  assert.match(renderEdgeConfig('nginx'), /X25519MLKEM768/);
  assert.match(renderEdgeConfig('nginx'), /TLSv1\.3/);
  assert.match(renderEdgeConfig('envoy'), /X25519MLKEM768/);
  assert.match(renderEdgeConfig('envoy'), /TLSv1_3/);
  assert.match(renderEdgeConfig('cloudflare'), /X25519MLKEM768/);
  assert.match(renderEdgeConfig('cloudflare'), /P-384/);
  assert.throws(() => renderEdgeConfig('unknown'), /cloudflare/);
});

test('parseTarget() chuẩn hóa URL HTTPS, host:port, IPv6 và chặn mọi đầu vào sai hoặc nguy hiểm', () => {
  assert.deepEqual(parseTarget('soinen.example.com'), { host: 'soinen.example.com', port: 443 });
  assert.deepEqual(parseTarget('soinen.example.com:8443'), { host: 'soinen.example.com', port: 8443 });
  assert.deepEqual(parseTarget('https://soinen.example.com/app?x=1'), { host: 'soinen.example.com', port: 443 });
  assert.deepEqual(parseTarget('https://soinen.example.com:9443/'), { host: 'soinen.example.com', port: 9443 });
  assert.deepEqual(parseTarget('[::1]:8443'), { host: '::1', port: 8443 });
  assert.throws(() => parseTarget('http://soinen.example.com'), /https:\/\//);
  assert.throws(() => parseTarget(''), /không được để trống/);
  assert.throws(() => parseTarget('example.com; rm -rf /'), /ký tự không hợp lệ/);
  assert.throws(() => parseTarget('example.com:70000'), /Cổng TLS không hợp lệ/);
});

test('cảnh báo hạn chứng chỉ trước 30 ngày, xuất --json và ghi GITHUB_STEP_SUMMARY qua CLI thật', () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'soinen-cli-'));
  try {
    const p384 = generateChain(dir, 'cli-p384', 'p384', 'p384');
    const p256 = generateChain(dir, 'cli-p256', 'p256', 'p256');
    const p384File = path.join(dir, 'p384-fullchain.pem');
    const p256File = path.join(dir, 'p256-fullchain.pem');
    const summaryFile = path.join(dir, 'step-summary.md');
    writeFileSync(p384File, p384.fullchain, 'utf8');
    writeFileSync(p256File, p256.fullchain, 'utf8');

    // Chứng chỉ 2 ngày phải bật cảnh báo ở ngưỡng 30 ngày nhưng không cảnh báo khi warnDays=0.
    const warned = auditChain(p384.fullchain, new Date(), { warnDays: 30 });
    assert.equal(warned.ok, true);
    assert.ok(warned.warnings.length >= 1);
    assert.ok(warned.minDaysLeft <= 2);
    assert.equal(auditChain(p384.fullchain, new Date(), { warnDays: 0 }).warnings.length, 0);

    // Chạy CLI thật với --json và GITHUB_STEP_SUMMARY.
    const cli = path.resolve(import.meta.dirname, '../tools/tls.mjs');
    const out = execFileSync(process.execPath, [cli, 'pem', p384File, '--json', '--warn-days=30'], {
      encoding: 'utf8',
      env: { ...process.env, GITHUB_STEP_SUMMARY: summaryFile },
    });
    const parsed = JSON.parse(out);
    assert.equal(parsed.ok, true);
    assert.ok(parsed.warnings.length >= 1);
    const md = readFileSync(summaryFile, 'utf8');
    assert.match(md, /Kiểm định chuỗi CA/);
    assert.match(md, /ECDSA P-384/);
    assert.match(md, /Cảnh báo hạn chứng chỉ/);

    // Chuỗi P-256 phải trả mã thoát 1 và JSON ok: false.
    assert.throws(() => {
      execFileSync(process.execPath, [cli, 'pem', p256File, '--json'], { encoding: 'utf8' });
    }, err => {
      assert.equal(err.status, 1);
      const bad = JSON.parse(err.stdout);
      assert.equal(bad.ok, false);
      assert.match(bad.issues.join('\n'), /ECDSA P-256/);
      return true;
    });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('workflow GitHub Pages cập nhật kho hằng ngày và kiểm định TLS an toàn qua biến môi trường', () => {
  const yml = readFileSync(path.resolve(import.meta.dirname, '../.github/workflows/pages.yml'), 'utf8');
  assert.match(yml, /cron:\s*'23 3 \* \* \*'/, 'lịch cập nhật kho phải chạy hằng ngày');
  assert.match(yml, /TLS_TARGET:\s*\$\{\{\s*inputs\.tls_target \|\| vars\.PRODUCTION_URL\s*\}\}/); // chỉ kiểm định chuỗi CA fail-closed trên tên miền riêng; *.github.io dùng chứng chỉ RSA-2048 do GitHub quản lý
  assert.match(yml, /outputs: \{ url: '\$\{\{ steps\.d\.outputs\.page_url \}\}' \}/);
  assert.match(yml, /node tools\/tls\.mjs host "\$TLS_TARGET" --warn-days=30/);
  assert.doesNotMatch(yml, /node tools\/tls\.mjs host \$\{\{/, 'không được nội suy biểu thức GitHub trực tiếp vào lệnh shell');
});

test('auditCert() trả về issues thay vì ném RangeError khi validFrom/validTo không hợp lệ', async () => {
  const { X509Certificate } = await import('node:crypto');
  const dir = mkdtempSync(path.join(os.tmpdir(), 'soinen-audit-'));
  try {
    const p384 = generateChain(dir, 'date-bad', 'p384', 'p384');
    const real = new X509Certificate(p384.leaf);
    const badCert = new Proxy(real, {
      get(target, prop) {
        if (prop === 'validFrom') return 'invalid-date';
        if (prop === 'validTo') return 'invalid-date';
        return Reflect.get(target, prop, target);
      },
    });
    const res = auditCert(badCert);
    assert.equal(res.ok, false);
    assert.equal(res.validFrom, '');
    assert.equal(res.validTo, '');
    assert.equal(res.daysLeft, null);
    assert.match(res.issues.join('\n'), /Thời hạn hiệu lực chứng chỉ không hợp lệ/);
    const md = formatMarkdownSummary('Test', {
      ok: false, deadline: '2027-03-15', daysToDeadline: 80, minDaysLeft: null,
      certs: [res], issues: res.issues, warnings: [],
    });
    assert.match(md, /Test/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('auditChain() chặn chứng chỉ cấp phát thiếu Basic Constraints CA:TRUE', () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'soinen-nonca-'));
  try {
    const fakeCaKey = path.join(dir, 'nonca.key');
    const fakeCaCert = path.join(dir, 'nonca.crt');
    const leafKey = path.join(dir, 'leaf.key');
    const leafCsr = path.join(dir, 'leaf.csr');
    const leafCert = path.join(dir, 'leaf.crt');

    execFileSync('openssl', [
      'req', '-x509', ...KEY_SPECS.p384, '-nodes',
      '-keyout', fakeCaKey, '-out', fakeCaCert, '-days', '2',
      '-subj', '/CN=non-ca-issuer',
      '-addext', 'basicConstraints=critical,CA:FALSE',
    ], { stdio: 'ignore' });
    execFileSync('openssl', [
      'req', '-new', ...KEY_SPECS.p384, '-nodes',
      '-keyout', leafKey, '-out', leafCsr, '-subj', '/CN=localhost',
    ], { stdio: 'ignore' });
    execFileSync('openssl', [
      'x509', '-req', '-in', leafCsr,
      '-CA', fakeCaCert, '-CAkey', fakeCaKey, '-CAcreateserial',
      '-out', leafCert, '-days', '2',
    ], { stdio: 'ignore' });

    const chain = `${readFileSync(leafCert, 'utf8')}\n${readFileSync(fakeCaCert, 'utf8')}`;
    const res = auditChain(chain);
    assert.equal(res.ok, false);
    assert.match(res.issues.join('\n'), /CA:TRUE/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

