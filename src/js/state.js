// state.js - Estado global y funciones auxiliares

// ============================================
// ESTADO GLOBAL
// ============================================
export let configuracion = { 
    tasa_bcv: 50.00,
    moneda_local: 'VES',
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

import { calcularPrecioLocal as calcularPrecioConConfiguracion } from './currency.js';

export function calcularPrecioLocal(producto) {
    return calcularPrecioConConfiguracion(producto, configuracion);
}

export const calcularPrecioBs = calcularPrecioLocal;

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