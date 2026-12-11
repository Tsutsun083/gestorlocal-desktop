// Catálogo de métodos de pago según la moneda local activa.
//
// `value` es el código que se guarda en la base de datos y NO debe cambiar
// para no romper reportes históricos. `label` es lo que ve el usuario.
//
// Reglas de compatibilidad:
// - `tarjeta` se reutiliza en VES y ARS para agrupar el historial.
// - `efectivo`, `transferencia`, `mixto` y `credito` existen en ambas monedas.
// - `credito` es funcional para el flujo de fiado/cuentas por cobrar.

export const PAYMENT_METHODS = {
    VES: [
        { value: 'efectivo', label: 'Efectivo', icon: 'fa-money-bill-wave' },
        { value: 'pagomovil', label: 'Pago Móvil', icon: 'fa-mobile-alt' },
        { value: 'transferencia', label: 'Transferencia bancaria', icon: 'fa-university' },
        { value: 'tarjeta', label: 'Tarjeta de débito o crédito', icon: 'fa-credit-card' },
        { value: 'biopago', label: 'Biopago', icon: 'fa-fingerprint' },
        { value: 'mixto', label: 'Mixto', icon: 'fa-random' },
        { value: 'credito', label: 'Crédito', icon: 'fa-hand-holding-usd' }
    ],
    ARS: [
        { value: 'mercadopago', label: 'Mercado Pago', icon: 'fa-wallet' },
        { value: 'efectivo', label: 'Efectivo', icon: 'fa-money-bill-wave' },
        { value: 'transferencia', label: 'Transferencia bancaria', icon: 'fa-university' },
        { value: 'tarjeta', label: 'Tarjeta de débito o crédito', icon: 'fa-credit-card' },
        { value: 'mixto', label: 'Mixto', icon: 'fa-random' },
        { value: 'credito', label: 'Crédito', icon: 'fa-hand-holding-usd' }
    ]
};

// Etiquetas legibles para códigos actuales e históricos. Las claves están
// normalizadas sin espacios, guiones ni guiones bajos.
const ETIQUETAS = {
    mercadopago: 'Mercado Pago',
    efectivo: 'Efectivo',
    transferencia: 'Transferencia bancaria',
    tarjeta: 'Tarjeta de débito o crédito',
    pagomovil: 'Pago Móvil',
    biopago: 'Biopago',
    mixto: 'Mixto',
    credito: 'Crédito'
};

export function getPaymentMethods(moneda) {
    return PAYMENT_METHODS[moneda] || PAYMENT_METHODS.VES;
}

export function isPaymentMethodAvailable(moneda, value) {
    return getPaymentMethods(moneda).some(metodo => metodo.value === value);
}

export function paymentMethodLabel(value) {
    const texto = String(value ?? '').trim();
    if (!texto) return 'N/A';

    // Los abonos de deuda se guardan como "Abono - efectivo"; se traduce la
    // parte del método conservando el prefijo.
    const abono = texto.match(/^abono\s*-\s*(.+)$/i);
    if (abono) {
        return `Abono - ${paymentMethodLabel(abono[1])}`;
    }

    const clave = texto.toLowerCase().replace(/[\s_-]+/g, '');
    return ETIQUETAS[clave] || texto;
}
