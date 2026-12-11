import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const directorio = path.dirname(fileURLToPath(import.meta.url));
const fuente = fs.readFileSync(path.join(directorio, '..', 'js', 'paymentMethods.js'), 'utf8');
const modulo = await import(`data:text/javascript;base64,${Buffer.from(fuente).toString('base64')}`);
const {
  PAYMENT_METHODS,
  getPaymentMethods,
  isPaymentMethodAvailable,
  paymentMethodLabel
} = modulo;

test('VES usa los métodos locales y los compartidos', () => {
  assert.deepEqual(
    getPaymentMethods('VES').map(metodo => metodo.value),
    ['efectivo', 'pagomovil', 'transferencia', 'tarjeta', 'biopago', 'mixto', 'credito']
  );
});

test('ARS usa Mercado Pago y los métodos compartidos', () => {
  assert.deepEqual(
    getPaymentMethods('ARS').map(metodo => metodo.value),
    ['mercadopago', 'efectivo', 'transferencia', 'tarjeta', 'mixto', 'credito']
  );
});

test('los métodos compartidos existen en ambas monedas', () => {
  for (const codigo of ['efectivo', 'transferencia', 'tarjeta', 'mixto', 'credito']) {
    assert.ok(isPaymentMethodAvailable('VES', codigo), `VES debe incluir ${codigo}`);
    assert.ok(isPaymentMethodAvailable('ARS', codigo), `ARS debe incluir ${codigo}`);
  }
});

test('cada moneda excluye los métodos exclusivos de la otra', () => {
  assert.equal(isPaymentMethodAvailable('ARS', 'pagomovil'), false);
  assert.equal(isPaymentMethodAvailable('ARS', 'biopago'), false);
  assert.equal(isPaymentMethodAvailable('VES', 'mercadopago'), false);
});

test('los códigos son únicos dentro de cada moneda', () => {
  for (const metodos of Object.values(PAYMENT_METHODS)) {
    const codigos = metodos.map(metodo => metodo.value);
    assert.equal(new Set(codigos).size, codigos.length);
  }
});

test('una moneda desconocida cae en el catálogo VES', () => {
  assert.deepEqual(getPaymentMethods('USD'), getPaymentMethods('VES'));
  assert.deepEqual(getPaymentMethods(undefined), getPaymentMethods('VES'));
});

test('las etiquetas traducen códigos actuales e históricos', () => {
  assert.equal(paymentMethodLabel('mercadopago'), 'Mercado Pago');
  assert.equal(paymentMethodLabel('efectivo'), 'Efectivo');
  assert.equal(paymentMethodLabel('transferencia'), 'Transferencia bancaria');
  assert.equal(paymentMethodLabel('tarjeta'), 'Tarjeta de débito o crédito');
  assert.equal(paymentMethodLabel('pagomovil'), 'Pago Móvil');
  assert.equal(paymentMethodLabel('pago_movil'), 'Pago Móvil');
  assert.equal(paymentMethodLabel('pago movil'), 'Pago Móvil');
  assert.equal(paymentMethodLabel('biopago'), 'Biopago');
  assert.equal(paymentMethodLabel('mixto'), 'Mixto');
  assert.equal(paymentMethodLabel('credito'), 'Crédito');
});

test('las etiquetas conservan abonos, vacíos y valores desconocidos', () => {
  assert.equal(paymentMethodLabel('Abono - efectivo'), 'Abono - Efectivo');
  assert.equal(paymentMethodLabel('abono - tarjeta'), 'Abono - Tarjeta de débito o crédito');
  assert.equal(paymentMethodLabel(''), 'N/A');
  assert.equal(paymentMethodLabel(null), 'N/A');
  assert.equal(paymentMethodLabel('otro-metodo'), 'otro-metodo');
});
