const TRIAL_DURATION_MS = 14 * 24 * 60 * 60 * 1000;

function calcularEstadoPrueba(activadaEn, ahora = Date.now()) {
  const inicio = Number(activadaEn);
  const tiempoActual = Number(ahora);
  if (!Number.isSafeInteger(inicio) || inicio <= 0 || !Number.isFinite(tiempoActual)) {
    throw new TypeError('A valid activation timestamp is required to calculate the trial.');
  }

  const venceEnMs = inicio + TRIAL_DURATION_MS;
  if (!Number.isSafeInteger(venceEnMs) || !Number.isFinite(new Date(venceEnMs).getTime())) {
    throw new TypeError('The trial expiry timestamp is outside the supported date range.');
  }
  const diasRestantes = Math.max(
    0,
    Math.ceil((venceEnMs - tiempoActual) / (24 * 60 * 60 * 1000))
  );

  return {
    estado: tiempoActual < venceEnMs ? 'active' : 'expired',
    diasRestantes,
    venceEn: new Date(venceEnMs).toISOString()
  };
}

module.exports = {
  TRIAL_DURATION_MS,
  calcularEstadoPrueba
};
