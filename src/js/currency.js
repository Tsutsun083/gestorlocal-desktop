export const MONEDAS_LOCALES = ['VES', 'ARS'];

export function validarMonedaLocal(moneda) {
    return MONEDAS_LOCALES.includes(moneda) ? moneda : null;
}

export function formatoMoneda(valor, moneda, opciones = {}) {
    const codigo = validarMonedaLocal(moneda) || 'VES';
    const locale = codigo === 'ARS' ? 'es-AR' : 'es-VE';
    const numero = Number(valor);
    // VES conserva el comportamiento histórico (sin decimales); ARS usa dos.
    const decimalesPorDefecto = codigo === 'ARS' ? 2 : 0;
    return new Intl.NumberFormat(locale, {
        style: 'currency',
        currency: codigo,
        currencyDisplay: 'code',
        minimumFractionDigits: opciones.minimumFractionDigits ?? decimalesPorDefecto,
        maximumFractionDigits: opciones.maximumFractionDigits ?? decimalesPorDefecto
    }).format(Number.isFinite(numero) ? numero : 0);
}

export function formatoUSD(valor, opciones = {}) {
    const numero = Number(valor);
    return new Intl.NumberFormat('en-US', {
        style: 'currency',
        currency: 'USD',
        currencyDisplay: 'code',
        minimumFractionDigits: opciones.minimumFractionDigits ?? 2,
        maximumFractionDigits: opciones.maximumFractionDigits ?? 2
    }).format(Number.isFinite(numero) ? numero : 0);
}

export function redondearMonedaLocal(valor, moneda) {
    const decimales = moneda === 'ARS' ? 2 : 0;
    const factor = 10 ** decimales;
    return Math.round((Number(valor) + Number.EPSILON) * factor) / factor;
}

export function convertirUsdALocal(valorUsd, tasa) {
    const cantidadUsd = Number(valorUsd);
    const cotizacion = Number(tasa);
    if (!Number.isFinite(cantidadUsd) || !Number.isFinite(cotizacion) || cotizacion <= 0) {
        throw new Error('El importe USD o la cotización no son válidos.');
    }
    return cantidadUsd * cotizacion;
}

export function convertirLocalAUsd(valorLocal, tasa) {
    const cantidadLocal = Number(valorLocal);
    const cotizacion = Number(tasa);
    if (!Number.isFinite(cantidadLocal) || !Number.isFinite(cotizacion) || cotizacion <= 0) {
        return null;
    }
    return cantidadLocal / cotizacion;
}

export function monedaDeProducto(producto, monedaActiva) {
    if (producto?.usar_calculo_automatico) return monedaActiva;
    return validarMonedaLocal(producto?.precio_manual_moneda) || 'VES';
}

export function calcularPrecioLocal(producto, configuracion) {
    if (!producto) return 0;
    if (!producto.usar_calculo_automatico) {
        return Number(producto.precio_manual_bs) || 0;
    }
    const precioUsd = Number(producto.precio_base_usd) || 0;
    const margen = Number(producto.margen_sugerido) || 30;
    const tasa = Number(configuracion?.tasa_bcv) || 1;
    return redondearMonedaLocal(
        convertirUsdALocal(precioUsd * (1 + margen / 100), tasa),
        configuracion?.moneda_local
    );
}
