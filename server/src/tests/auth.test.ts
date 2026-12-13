import assert from 'node:assert/strict';
import test from 'node:test';
import { describeUserAgent, FailureLimiter } from '../auth/rateLimit.js';
import {
  base32Decode,
  base32Encode,
  buildOtpauthUri,
  decryptSecret,
  encryptSecret,
  generateRecoveryCodes,
  generateTotpSecret,
  hashRecoveryCode,
  hotp,
  looksLikeRecoveryCode,
  totpAt,
  verifyTotp,
} from '../auth/totp.js';

// Segreto dei vettori di test della RFC 6238 (SHA1)
const RFC_SECRET = base32Encode(Buffer.from('12345678901234567890', 'ascii'));

test('base32 round-trip', () => {
  const buf = Buffer.from([0, 1, 2, 250, 255, 17, 99]);
  assert.deepEqual(base32Decode(base32Encode(buf)), buf);
  assert.equal(base32Encode(Buffer.from('foobar')), 'MZXW6YTBOI');
});

test('HOTP matches RFC 4226 test vectors', () => {
  const key = Buffer.from('12345678901234567890', 'ascii');
  assert.equal(hotp(key, 0), '755224');
  assert.equal(hotp(key, 9), '520489');
});

test('TOTP matches RFC 6238 test vectors (last 6 digits)', () => {
  assert.equal(totpAt(RFC_SECRET, 59_000), '287082');
  assert.equal(totpAt(RFC_SECRET, 1_111_111_109_000), '081804');
  assert.equal(totpAt(RFC_SECRET, 2_000_000_000_000), '279037');
});

test('verifyTotp accepts ±1 step and rejects others', () => {
  const now = 1_111_111_109_000;
  const step = Math.floor(now / 30_000);
  const prev = totpAt(RFC_SECRET, now - 30_000);
  const next = totpAt(RFC_SECRET, now + 30_000);
  const far = totpAt(RFC_SECRET, now + 90_000);
  assert.equal(verifyTotp(RFC_SECRET, totpAt(RFC_SECRET, now), now), step);
  assert.equal(verifyTotp(RFC_SECRET, prev, now), step - 1);
  assert.equal(verifyTotp(RFC_SECRET, next, now), step + 1);
  assert.equal(verifyTotp(RFC_SECRET, far, now), null);
  assert.equal(verifyTotp(RFC_SECRET, '12345', now), null);
  assert.equal(verifyTotp(RFC_SECRET, 'abcdef', now), null);
  assert.equal(verifyTotp(RFC_SECRET, '081 804', now), step);
});

test('generated secrets are 160-bit base32', () => {
  const s = generateTotpSecret();
  assert.equal(base32Decode(s).length, 20);
  assert.match(s, /^[A-Z2-7]{32}$/);
});

test('otpauth URI carries issuer and secret', () => {
  const uri = buildOtpauthUri('JBSWY3DPEHPK3PXP', 'admin@example.com');
  assert.ok(uri.startsWith('otpauth://totp/EWM%20Orchestrator%3Aadmin%40example.com?'));
  assert.match(uri, /secret=JBSWY3DPEHPK3PXP/);
  assert.match(uri, /issuer=EWM\+Orchestrator/);
});

test('secret encryption round-trips and fails with another key', () => {
  const enc = encryptSecret('JBSWY3DPEHPK3PXP', 'master-secret-aaaaaaaa');
  assert.notEqual(enc, encryptSecret('JBSWY3DPEHPK3PXP', 'master-secret-aaaaaaaa'));
  assert.equal(decryptSecret(enc, 'master-secret-aaaaaaaa'), 'JBSWY3DPEHPK3PXP');
  assert.equal(decryptSecret(enc, 'another-secret-bbbbbbb'), null);
  assert.equal(decryptSecret('garbage', 'master-secret-aaaaaaaa'), null);
});

test('recovery codes are unique, well formed and hash case-insensitively', () => {
  const codes = generateRecoveryCodes();
  assert.equal(codes.length, 10);
  assert.equal(new Set(codes).size, 10);
  for (const c of codes) assert.match(c, /^[A-Z2-9]{5}-[A-Z2-9]{5}$/);
  assert.equal(hashRecoveryCode(codes[0]), hashRecoveryCode(codes[0].toLowerCase().replace('-', ' ')));
  assert.ok(looksLikeRecoveryCode(codes[0]));
  assert.ok(!looksLikeRecoveryCode('123456'));
});

test('FailureLimiter blocks after max failures and resets', () => {
  const l = new FailureLimiter(3, 60_000);
  const t = 1_000_000;
  l.fail('k', t);
  l.fail('k', t);
  assert.equal(l.blockedFor('k', t), 0);
  l.fail('k', t);
  assert.equal(l.blockedFor('k', t), 60);
  assert.equal(l.blockedFor('k', t + 60_001), 0);
  l.fail('k', t + 70_000);
  l.reset('k');
  assert.equal(l.blockedFor('k', t + 70_000), 0);
});

test('describeUserAgent names common devices', () => {
  assert.equal(
    describeUserAgent('Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1'),
    'iPhone · Safari'
  );
  assert.equal(
    describeUserAgent('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'),
    'Mac · Chrome'
  );
  assert.equal(describeUserAgent(''), 'Dispositivo');
});
