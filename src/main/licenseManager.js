const crypto = require('crypto');
const { TRIAL_DURATION_MS } = require('./trialManager');

const LICENSE_TOKEN_PREFIX = 'GL1';
// Identificador interno histórico de la licencia. Cambiarlo invalidaría los
// tokens ya emitidos; la marca visible de la aplicación es independiente.
const LICENSE_PRODUCT = 'gestorlocal';
const MAX_LICENSE_TOKEN_LENGTH = 4096;
const MAX_FUTURE_ISSUANCE_SKEW_MS = 5 * 60 * 1000;
const LICENSE_PUBLIC_KEY = `-----BEGIN PUBLIC KEY-----
MCowBQYDK2VwAyEABSVob5j14aNyxya+dgl5U+h5p6IXhEKt37uGKBorODk=
-----END PUBLIC KEY-----`;
const PLACEHOLDER_IDENTIFIERS = new Set([
  'TOBEFILLEDBYO.E.M.',
  'DEFAULTSTRING',
  'DEFAULT',
  'NONE',
  'UNKNOWN',
  'NOTSPECIFIED',
  'NOTAPPLICABLE',
  'SYSTEMSERIALNUMBER',
  'SERIALNUMBER',
  'NA',
  'N/A'
]);

function normalizarIdentificador(valor) {
  if (typeof valor !== 'string') return null;
  const identificador = valor.trim().replace(/\s+/g, '').toUpperCase();
  if (!identificador || PLACEHOLDER_IDENTIFIERS.has(identificador)) return null;
  return identificador;
}

function normalizarUuidSistema(valor) {
  const uuid = normalizarIdentificador(valor);
  if (!uuid || !/^[0-9A-F]{8}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{12}$/.test(uuid)) {
    return null;
  }
  if (/^0{8}-0{4}-0{4}-0{4}-0{12}$/.test(uuid)
      || /^F{8}-F{4}-F{4}-F{4}-F{12}$/.test(uuid)) {
    return null;
  }
  return uuid;
}

function crearHuellaEquipo({ uuidSistema } = {}) {
  const uuid = normalizarUuidSistema(uuidSistema);
  if (!uuid) return null;

  // Esta cadena forma parte de la huella HWID y debe permanecer estable para
  // que las licencias ya emitidas sigan siendo válidas.
  const datosCanonicos = `GESTORLOCAL-HWID-UUID-V2\nUUID=${uuid}`;
  const hash = crypto.createHash('sha256').update(datosCanonicos, 'utf8').digest('hex').toUpperCase();
  return `GL1-${hash}`;
}

function decodificarBase64Url(valor) {
  if (typeof valor !== 'string' || !/^[A-Za-z0-9_-]+$/.test(valor)) return null;
  const bytes = Buffer.from(valor, 'base64url');
  return bytes.toString('base64url') === valor ? bytes : null;
}

function resultadoInvalido(razon, payload = null) {
  return { valid: false, reason: razon, payload };
}

function verificarLicenciaFirmada(token, huellaEsperada, ahora = Date.now(), clavePublica = LICENSE_PUBLIC_KEY) {
  if (typeof token !== 'string' || token.length === 0 || token.length > MAX_LICENSE_TOKEN_LENGTH) {
    return resultadoInvalido('invalid_token');
  }

  const partes = token.split('.');
  if (partes.length !== 3 || partes[0] !== LICENSE_TOKEN_PREFIX) {
    return resultadoInvalido('invalid_token');
  }

  const payloadBytes = decodificarBase64Url(partes[1]);
  const firma = decodificarBase64Url(partes[2]);
  if (!payloadBytes || !firma || firma.length !== 64) {
    return resultadoInvalido('invalid_token');
  }

  let payload;
  try {
    const mensajeFirmado = Buffer.from(`${partes[0]}.${partes[1]}`, 'utf8');
    if (!crypto.verify(null, mensajeFirmado, clavePublica, firma)) {
      return resultadoInvalido('invalid_signature');
    }
    payload = JSON.parse(payloadBytes.toString('utf8'));
  } catch (error) {
    return resultadoInvalido('invalid_signature');
  }

  if (!payload || typeof payload !== 'object' || Array.isArray(payload)
      || payload.version !== 1
      || payload.product !== LICENSE_PRODUCT
      || !['trial', 'full'].includes(payload.type)
      || typeof payload.hwid !== 'string'
      || !/^GL1-[0-9A-F]{64}$/.test(payload.hwid)
      || !Number.isSafeInteger(payload.issuedAt)
      || payload.issuedAt <= 0) {
    return resultadoInvalido('invalid_payload', payload);
  }

  if (payload.hwid !== huellaEsperada) {
    return resultadoInvalido('wrong_hwid', payload);
  }

  if (!Number.isFinite(ahora) || payload.issuedAt > ahora + MAX_FUTURE_ISSUANCE_SKEW_MS) {
    return resultadoInvalido('invalid_issued_at', payload);
  }

  if (payload.type === 'trial') {
    const vencimientoEsperado = payload.issuedAt + TRIAL_DURATION_MS;
    if (!Number.isSafeInteger(vencimientoEsperado)
        || payload.expiresAt !== vencimientoEsperado) {
      return resultadoInvalido('invalid_expiration', payload);
    }
    if (ahora >= payload.expiresAt) {
      return resultadoInvalido('expired', payload);
    }
  } else if (payload.expiresAt !== null) {
    return resultadoInvalido('invalid_expiration', payload);
  }

  return { valid: true, reason: null, payload };
}

module.exports = {
  LICENSE_PUBLIC_KEY,
  LICENSE_TOKEN_PREFIX,
  LICENSE_PRODUCT,
  TRIAL_DURATION_MS,
  crearHuellaEquipo,
  verificarLicenciaFirmada
};
