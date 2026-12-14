const assert = require('node:assert/strict');
const fs = require('node:fs');
const test = require('node:test');

const { crearHuellaEquipo } = require('./licenseManager');
const {
  normalizarUuidLinux,
  obtenerHwidDesdeHardwareLinux,
  getWindowIconPath
} = require('./platform');

test('regression: known Windows system UUID produces the current GL1 hash', () => {
  const hwid = crearHuellaEquipo({ uuidSistema: '20241B00-FE93-11D5-98AA-F079595BBA2B' });
  assert.equal(hwid, 'GL1-DEC65B4DF93A0A2743C50374D6D4839CBAF016D5B56BFC4FC6173BC87E846ED3');
});

test('normalizes Linux UUID with dashes to canonical 8-4-4-4-12 uppercase', () => {
  assert.equal(
    normalizarUuidLinux('  a1b2c3d4-e5f6-4789-abcd-0123456789ab  '),
    'A1B2C3D4-E5F6-4789-ABCD-0123456789AB'
  );
});

test('normalizes Linux machine-id (32 hex chars, no dashes) to canonical 8-4-4-4-12', () => {
  assert.equal(
    normalizarUuidLinux('a1b2c3d4e5f64789abcd0123456789ab'),
    'A1B2C3D4-E5F6-4789-ABCD-0123456789AB'
  );
});

test('rejects empty, placeholder-like invalid, or malformed Linux identifiers', () => {
  assert.equal(normalizarUuidLinux(''), null);
  assert.equal(normalizarUuidLinux('   '), null);
  assert.equal(normalizarUuidLinux('not-a-uuid'), null);
  assert.equal(normalizarUuidLinux('00000000-0000-0000-0000-000000000000'), null);
  assert.equal(normalizarUuidLinux('ffffffff-ffff-ffff-ffff-ffffffffffff'), null);
  assert.equal(normalizarUuidLinux('zzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzz'), null);
});

test('Linux HWID uses /sys/class/dmi/id/product_uuid when readable and valid', () => {
  const original = fs.readFileSync;
  fs.readFileSync = (p, enc) => {
    if (p === '/sys/class/dmi/id/product_uuid') return 'a1b2c3d4-e5f6-4789-abcd-0123456789ab\n';
    if (p === '/etc/machine-id') return 'ffffffffffffffffffffffffffffffff\n';
    return original(p, enc);
  };
  try {
    const hwid = obtenerHwidDesdeHardwareLinux();
    assert.equal(hwid, crearHuellaEquipo({ uuidSistema: 'A1B2C3D4-E5F6-4789-ABCD-0123456789AB' }));
  } finally {
    fs.readFileSync = original;
  }
});

test('Linux HWID falls back to /etc/machine-id when product_uuid is unavailable', () => {
  const original = fs.readFileSync;
  fs.readFileSync = (p, enc) => {
    if (p === '/sys/class/dmi/id/product_uuid') throw Object.assign(new Error('EACCES'), { code: 'EACCES' });
    if (p === '/etc/machine-id') return 'a1b2c3d4e5f64789abcd0123456789ab\n';
    return original(p, enc);
  };
  try {
    const hwid = obtenerHwidDesdeHardwareLinux();
    assert.equal(hwid, crearHuellaEquipo({ uuidSistema: 'A1B2C3D4-E5F6-4789-ABCD-0123456789AB' }));
  } finally {
    fs.readFileSync = original;
  }
});

test('Linux HWID falls back to /etc/machine-id when product_uuid is invalid', () => {
  const original = fs.readFileSync;
  fs.readFileSync = (p, enc) => {
    if (p === '/sys/class/dmi/id/product_uuid') return 'FFFFFFFF-FFFF-FFFF-FFFF-FFFFFFFFFFFF\n';
    if (p === '/etc/machine-id') return 'a1b2c3d4-e5f6-4789-abcd-0123456789ab\n';
    return original(p, enc);
  };
  try {
    const hwid = obtenerHwidDesdeHardwareLinux();
    assert.equal(hwid, crearHuellaEquipo({ uuidSistema: 'A1B2C3D4-E5F6-4789-ABCD-0123456789AB' }));
  } finally {
    fs.readFileSync = original;
  }
});

test('Linux HWID throws controlled descriptive error when no source is usable', () => {
  const original = fs.readFileSync;
  fs.readFileSync = (p, enc) => {
    if (p === '/sys/class/dmi/id/product_uuid') throw Object.assign(new Error('EACCES'), { code: 'EACCES' });
    if (p === '/etc/machine-id') throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' });
    return original(p, enc);
  };
  try {
    assert.throws(
      () => obtenerHwidDesdeHardwareLinux(),
      /No se pudo obtener un identificador de hardware válido en Linux/
    );
  } finally {
    fs.readFileSync = original;
  }
});

test('window icon path uses .ico on win32 and .png on linux', () => {
  const original = process.platform;
  try {
    Object.defineProperty(process, 'platform', { value: 'win32' });
    assert.match(getWindowIconPath('C:/app').replace(/\\/g, '/'), /src\/assets\/gestogo_favicon\.ico$/);

    Object.defineProperty(process, 'platform', { value: 'linux' });
    assert.match(getWindowIconPath('/opt/app').replace(/\\/g, '/'), /src\/assets\/gestor_bodegas_icon_512\.png$/);
  } finally {
    Object.defineProperty(process, 'platform', { value: original });
  }
});
