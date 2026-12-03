const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const test = require('node:test');
const {
  LICENSE_PRODUCT,
  LICENSE_TOKEN_PREFIX,
  TRIAL_DURATION_MS,
  crearHuellaEquipo,
  verificarLicenciaFirmada
} = require('./licenseManager');

const equipo = {
  serialPlaca: ' MB-1234567890 ',
  uuidSistema: 'A1B2C3D4-E5F6-4789-ABCD-0123456789AB'
};
const huella = crearHuellaEquipo(equipo);

function crearToken(payload, privateKey) {
  const segmentoPayload = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const mensaje = Buffer.from(`${LICENSE_TOKEN_PREFIX}.${segmentoPayload}`, 'utf8');
  const firma = crypto.sign(null, mensaje, privateKey).toString('base64url');
  return `${LICENSE_TOKEN_PREFIX}.${segmentoPayload}.${firma}`;
}

function crearParDeClaves() {
  return crypto.generateKeyPairSync('ed25519');
}

test('creates a stable fingerprint from the normalized system UUID only', () => {
  const fingerprint = crearHuellaEquipo(equipo);
  const normalizedFingerprint = crearHuellaEquipo({
    uuidSistema: 'a1b2c3d4-e5f6-4789-abcd-0123456789ab'
  });
  const differentBoardSerial = crearHuellaEquipo({
    serialPlaca: 'A DIFFERENT BOARD SERIAL',
    uuidSistema: equipo.uuidSistema
  });

  assert.match(fingerprint, /^GL1-[0-9A-F]{64}$/);
  assert.equal(fingerprint, normalizedFingerprint);
  assert.equal(fingerprint, differentBoardSerial);
});

test('rejects missing, invalid, and placeholder system UUIDs without using the board serial', () => {
  assert.equal(crearHuellaEquipo({ serialPlaca: equipo.serialPlaca }), null);
  assert.equal(crearHuellaEquipo({ uuidSistema: '00000000-0000-0000-0000-000000000000' }), null);
  assert.equal(crearHuellaEquipo({ uuidSistema: 'FFFFFFFF-FFFF-FFFF-FFFF-FFFFFFFFFFFF' }), null);
  assert.equal(crearHuellaEquipo({ uuidSistema: 'To Be Filled By O.E.M.' }), null);
  assert.equal(crearHuellaEquipo({ uuidSistema: 'invalid' }), null);
});

test('verifies a signed permanent license only for its intended fingerprint', () => {
  const { publicKey, privateKey } = crearParDeClaves();
  const issuedAt = Date.UTC(2026, 0, 1);
  const payload = {
    version: 1,
    product: LICENSE_PRODUCT,
    type: 'full',
    hwid: huella,
    issuedAt,
    expiresAt: null
  };
  const token = crearToken(payload, privateKey);

  assert.equal(verificarLicenciaFirmada(token, huella, issuedAt, publicKey).valid, true);
  assert.equal(verificarLicenciaFirmada(token, 'GL1-OTHER', issuedAt, publicKey).reason, 'wrong_hwid');
  assert.equal(verificarLicenciaFirmada(token, huella, issuedAt).reason, 'invalid_signature');
});

test('accepts a trial only when its signed expiry is exactly 14 days after issuance', () => {
  const { publicKey, privateKey } = crearParDeClaves();
  const issuedAt = Date.UTC(2026, 0, 1);
  const payload = {
    version: 1,
    product: LICENSE_PRODUCT,
    type: 'trial',
    hwid: huella,
    issuedAt,
    expiresAt: issuedAt + TRIAL_DURATION_MS
  };
  const token = crearToken(payload, privateKey);

  assert.equal(verificarLicenciaFirmada(token, huella, issuedAt, publicKey).valid, true);
  assert.equal(
    verificarLicenciaFirmada(token, huella, payload.expiresAt, publicKey).reason,
    'expired'
  );
  assert.equal(
    verificarLicenciaFirmada(
      crearToken({ ...payload, expiresAt: payload.expiresAt + 1 }, privateKey),
      huella,
      issuedAt,
      publicKey
    ).reason,
    'invalid_expiration'
  );
});

test('rejects altered and malformed license tokens', () => {
  const { publicKey, privateKey } = crearParDeClaves();
  const issuedAt = Date.UTC(2026, 0, 1);
  const token = crearToken({
    version: 1,
    product: LICENSE_PRODUCT,
    type: 'full',
    hwid: huella,
    issuedAt,
    expiresAt: null
  }, privateKey);

  assert.equal(verificarLicenciaFirmada(`${token}x`, huella, issuedAt, publicKey).valid, false);
  assert.equal(verificarLicenciaFirmada('not-a-license', huella, issuedAt, publicKey).valid, false);
});
