const assert = require('node:assert/strict');
const test = require('node:test');
const { calcularEstadoPrueba, TRIAL_DURATION_MS } = require('./trialManager');

test('calculates the 14-day trial from its activation timestamp', () => {
  const activationTime = Date.UTC(2026, 0, 1);
  const status = calcularEstadoPrueba(activationTime, activationTime);

  assert.equal(status.estado, 'active');
  assert.equal(status.diasRestantes, 14);
  assert.equal(status.venceEn, new Date(activationTime + TRIAL_DURATION_MS).toISOString());
});

test('reports remaining days relative to the original activation', () => {
  const activationTime = Date.UTC(2026, 0, 1);
  const status = calcularEstadoPrueba(
    activationTime,
    activationTime + 3 * 24 * 60 * 60 * 1000
  );

  assert.equal(status.estado, 'active');
  assert.equal(status.diasRestantes, 11);
});

test('marks the trial as expired at the exact 14-day boundary', () => {
  const activationTime = Date.UTC(2026, 0, 1);
  const status = calcularEstadoPrueba(
    activationTime,
    activationTime + TRIAL_DURATION_MS
  );

  assert.equal(status.estado, 'expired');
  assert.equal(status.diasRestantes, 0);
});

test('rejects invalid activation timestamps', () => {
  assert.throws(() => calcularEstadoPrueba(0), /activation timestamp/i);
});
