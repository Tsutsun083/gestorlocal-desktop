// dashboard.js - Nueva versión minimalista

import { configuracion } from './state.js';
import { getVentasDia, getProductosStockBajo } from './database.js';
import { mostrarModalTasa } from './ui.js';
import { formatoMoneda, formatoUSD, convertirLocalAUsd } from './currency.js';

export async function loadDashboard() {
    const content = document.getElementById('page-content');
    if (!content) return;

    const monedaActiva = configuracion.moneda_local || 'VES';

    // Obtener ventas del día
    let ventasDia = { cantidad: 0, total: 0, porMoneda: [] };
    try {
        const datos = await getVentasDia();
        const porMoneda = Array.isArray(datos?.porMoneda) ? datos.porMoneda : [];
        const activa = porMoneda.find(fila => fila.moneda === monedaActiva);
        ventasDia = {
            cantidad: Number(activa?.cantidad ?? datos?.cantidad) || 0,
            total: Number(activa?.total ?? datos?.total) || 0,
            porMoneda
        };
    } catch (error) {
        console.error('Error obteniendo ventas:', error);
    }

    const otrasMonedas = ventasDia.porMoneda.filter(fila =>
        fila.moneda !== monedaActiva && Number(fila.cantidad) > 0
    );
    const detalleOtrasMonedas = otrasMonedas.length > 0
        ? ` · Otras monedas: ${otrasMonedas
            .map(fila => `${formatoMoneda(fila.total, fila.moneda)} (${fila.cantidad})`)
            .join(', ')}`
        : '';

    // Calcular total en USD usando tasa actual
    const totalUSD = convertirLocalAUsd(ventasDia.total, configuracion.tasa_bcv);

    // Obtener productos con stock bajo
    let stockBajo = [];
    try {
        stockBajo = await getProductosStockBajo();
    } catch (error) {
        console.error('Error obteniendo stock bajo:', error);
    }

    // Construir HTML
    content.innerHTML = `
        <div class="dashboard-simple">
            <!-- Ventas del día -->
            <div class="dashboard-card card-primary">
                <div class="card-icon"><i class="fas fa-dollar-sign"></i></div>
                <div class="card-content">
                    <h3>Ventas Hoy</h3>
                    <p class="card-value">${formatoMoneda(ventasDia.total, monedaActiva)}</p>
                    <p class="card-sub">${totalUSD === null ? 'USD no disponible' : `≈ ${formatoUSD(totalUSD)}`}</p>
                    <small>${ventasDia.cantidad} transacciones${detalleOtrasMonedas}</small>
                </div>
            </div>

            <!-- Tasa BCV -->
            <div class="dashboard-card card-warning" id="tasa-card" style="cursor:pointer;">
                <div class="card-icon"><i class="fas fa-chart-line"></i></div>
                <div class="card-content">
                    <h3>Cotización ${monedaActiva}/USD</h3>
                    <p class="card-value">${Number(configuracion.tasa_bcv || 0).toFixed(2)} ${monedaActiva}/USD</p>
                    <small>Click para actualizar</small>
                </div>
            </div>
        </div>

        <!-- Productos con stock bajo -->
        <div class="stock-bajo-section">
            <h3><i class="fas fa-exclamation-triangle"></i> Productos con stock bajo</h3>
            ${stockBajo.length === 0 ? `
                <div class="stock-bajo-vacio">
                    <p>✅ No hay productos con stock bajo.</p>
                </div>
            ` : `
                <div class="stock-bajo-lista">
                    ${stockBajo.map(p => `
                        <div class="stock-bajo-item">
                            <div class="stock-bajo-nombre">${p.nombre}</div>
                            <div class="stock-bajo-cantidad">
                                Stock: ${p.stock_actual.toFixed(2)} ${p.unidad_medida}
                                <span class="stock-minimo">(mínimo: ${p.stock_minimo.toFixed(2)})</span>
                            </div>
                        </div>
                    `).join('')}
                </div>
            `}
        </div>
    `;

    // Evento para actualizar tasa
    document.getElementById('tasa-card').addEventListener('click', () => {
        mostrarModalTasa();
    });
}