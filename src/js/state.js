// state.js - Estado global y funciones auxiliares

// ============================================
// ESTADO GLOBAL
// ============================================
export let configuracion = { 
    tasa_bcv: 50.00,
    nombre_negocio: 'Mi Negocio',
    rif: '',
    pago_movil_info: '',
    foto_negocio: '',
    tema: 'claro',               // ← nuevo
    color_primario: '#2563eb'    // ← nuevo
};

export let categorias = [];
export let productos = [];
export let carritoVentas = [];

// ============================================
// FUNCIONES DE ACTUALIZACIÓN DE ESTADO
// ============================================
export function setConfiguracion(nuevaConfig) {
    configuracion = { ...configuracion, ...nuevaConfig };
}

export function setCategorias(nuevasCategorias) {
    categorias = nuevasCategorias;
}

export function setProductos(nuevosProductos) {
    productos = nuevosProductos;
}

export function setCarritoVentas(nuevoCarrito) {
    carritoVentas = nuevoCarrito;
}

// ============================================
// FUNCIONES AUXILIARES (PURAS)
// ============================================

// Calcular precio en Bs (no depende del DOM, solo del estado)
export function calcularPrecioBs(producto) {
    if (!producto) return 0;
    if (!producto.usar_calculo_automatico && producto.precio_manual_bs) {
        return producto.precio_manual_bs;
    }
    const precioUSD = producto.precio_base_usd || 0;
    const margen = producto.margen_sugerido || 30;
    const tasa = configuracion.tasa_bcv || 50;
    return Math.round(precioUSD * (1 + margen/100) * tasa);
}

// Redondear cantidad a 3 decimales (útil en ventas)
export function redondearCantidad(cantidad) {
    return Math.round(cantidad * 1000) / 1000;
}

// Cliente seleccionado para ventas
export let clienteSeleccionado = null;
export function setClienteSeleccionado(cliente) {
    clienteSeleccionado = cliente;
}

// Usuario actual
export let usuarioActual = null;
export function setUsuarioActual(user) {
    usuarioActual = user;
    if(user) {
        localStorage.setItem('ultimoUsuario', user.username);
    } else {
        localStorage.removeItem('ultimoUsuario');
    }
}