import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const directorio = path.dirname(fileURLToPath(import.meta.url));
const fuente = fs.readFileSync(path.join(directorio, '..', 'js', 'currency.js'), 'utf8');
const modulo = await import(`data:text/javascript;base64,${Buffer.from(fuente).toString('base64')}`);
const {
  MONEDAS_LOCALES,
  validarMonedaLocal,
  formatoMoneda,
  formatoUSD,
  redondearMonedaLocal,
  convertirUsdALocal,
  convertirLocalAUsd,
  monedaDeProducto,
  calcularPrecioLocal
} = modulo;

test('solo VES y ARS son monedas locales válidas', () => {
  assert.deepEqual(MONEDAS_LOCALES, ['VES', 'ARS']);
  assert.equal(validarMonedaLocal('VES'), 'VES');
  assert.equal(validarMonedaLocal('ARS'), 'ARS');
  assert.equal(validarMonedaLocal('USD'), null);
  assert.equal(validarMonedaLocal(undefined), null);
});

test('las etiquetas de moneda son explícitas y nunca usan un símbolo suelto', () => {
  const ves = formatoMoneda(1234.5, 'VES');
  const ars = formatoMoneda(1234.5, 'ARS');
  const usd = formatoUSD(1234.5);
  assert.match(ves, /VES/);
  assert.match(ars, /ARS/);
  assert.match(usd, /USD/);
  assert.doesNotMatch(ves, /\$/);
  assert.doesNotMatch(ars, /\$/);
  assert.doesNotMatch(ves, /Bs/);
  assert.doesNotMatch(ars, /Bs/);
});

test('VES conserva el redondeo sin decimales y ARS usa dos decimales', () => {
  assert.equal(redondearMonedaLocal(124.6, 'VES'), 125);
  assert.equal(redondearMonedaLocal(124.4, 'VES'), 124);
  assert.equal(redondearMonedaLocal(124.556, 'ARS'), 124.56);
  assert.equal(redondearMonedaLocal(124.554, 'ARS'), 124.55);
});

test('el formato por defecto no muestra decimales en VES y sí dos en ARS', () => {
  assert.doesNotMatch(formatoMoneda(1234.5, 'VES'), /,\d/);
  assert.match(formatoMoneda(1234.5, 'ARS'), /,50/);
});

test('convierte entre USD y moneda local validando la tasa', () => {
  assert.equal(convertirUsdALocal(10, 120), 1200);
  assert.equal(convertirLocalAUsd(1200, 120), 10);
  assert.equal(convertirLocalAUsd(1200, 0), null);
  assert.equal(convertirLocalAUsd(1200, 'x'), null);
  assert.throws(() => convertirUsdALocal(10, 0), /cotización/);
  assert.throws(() => convertirUsdALocal('x', 120), /cotización/);
});

test('un precio automático usa la moneda activa y un precio fijo conserva la suya', () => {
  assert.equal(monedaDeProducto({ usar_calculo_automatico: 1 }, 'ARS'), 'ARS');
  assert.equal(monedaDeProducto({ usar_calculo_automatico: 0, precio_manual_moneda: 'VES' }, 'ARS'), 'VES');
  assert.equal(monedaDeProducto({ usar_calculo_automatico: 0, precio_manual_moneda: 'ARS' }, 'VES'), 'ARS');
  assert.equal(monedaDeProducto({ usar_calculo_automatico: 0 }, 'ARS'), 'VES');
});

test('calcula precios automáticos según la moneda activa', () => {
  const producto = { usar_calculo_automatico: 1, precio_base_usd: 10, margen_sugerido: 30 };
  assert.equal(calcularPrecioLocal(producto, { moneda_local: 'VES', tasa_bcv: 100 }), 1300);
  assert.equal(calcularPrecioLocal(producto, { moneda_local: 'ARS', tasa_bcv: 950 }), 12350);
  assert.equal(
    calcularPrecioLocal(
      { usar_calculo_automatico: 1, precio_base_usd: 1.239, margen_sugerido: 30 },
      { moneda_local: 'ARS', tasa_bcv: 2 }
    ),
    3.22
  );
});

test('un precio fijo se devuelve tal cual, sin convertirlo', () => {
  const producto = { usar_calculo_automatico: 0, precio_manual_bs: 75, precio_manual_moneda: 'VES' };
  assert.equal(calcularPrecioLocal(producto, { moneda_local: 'ARS', tasa_bcv: 950 }), 75);
});
