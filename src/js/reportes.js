// reportes.js - Módulo de estadísticas e historial
import { configuracion } from './state.js';
import {
    getHistorialVentas,
    getTotalesReportes,
    getReporteInventario,
    getVentasExportacionCSV,
    getVentasArchivadas,
    getDetallesVentaArchivada
} from './database.js';
import { mostrarNotificacion } from './ui.js'; 
import { formatoMoneda, formatoUSD } from './currency.js';
import { paymentMethodLabel } from './paymentMethods.js';

const LIMITE_VENTAS_ARCHIVADAS = 50;
const LIMITE_MOVIMIENTOS = 50;

function configurarPestanasReportes() {
    const btnVentas = document.getElementById('btn-tab-reporte-ventas');
    const btnInventario = document.getElementById('btn-tab-reporte-inventario');
    const panelVentas = document.getElementById('reportes-ventas-panel');
    const panelInventario = document.getElementById('reportes-inventario-panel');
    let inventarioCargado = false;

    const activarPestana = (mostrarInventario) => {
        panelVentas.hidden = mostrarInventario;
        panelInventario.hidden = !mostrarInventario;
        btnVentas.className = `btn ${mostrarInventario ? 'btn-secondary' : 'btn-primary'}`;
        btnInventario.className = `btn ${mostrarInventario ? 'btn-primary' : 'btn-secondary'}`;
        btnVentas.setAttribute('aria-selected', String(!mostrarInventario));
        btnInventario.setAttribute('aria-selected', String(mostrarInventario));
        if (mostrarInventario && !inventarioCargado) {
            inventarioCargado = true;
            inicializarReporteInventario(panelInventario);
        }
    };

    btnVentas.addEventListener('click', () => activarPestana(false));
    btnInventario.addEventListener('click', () => activarPestana(true));
}

function inicializarReporteInventario(panel) {
    const desde = panel.querySelector('#inv-fecha-desde');
    const hasta = panel.querySelector('#inv-fecha-hasta');
    const tipo = panel.querySelector('#inv-filtro-tipo');
    const tablaInventario = panel.querySelector('#inv-tabla-inventario');
    const tablaMovimientos = panel.querySelector('#inv-tabla-movimientos');
    const filtroCategoria = panel.querySelector('#inv-filtro-categoria');
    const filtroStock = panel.querySelector('#inv-filtro-stock');
    const botonAnterior = panel.querySelector('#btn-movimientos-anterior');
    const botonSiguiente = panel.querySelector('#btn-movimientos-siguiente');
    let datosReporte = null;
    let desplazamiento = 0;
    let numeroSolicitud = 0;

    desde.value = fechaLocalISO(new Date(new Date().getFullYear(), new Date().getMonth(), 1));
    hasta.value = fechaLocalISO(new Date());

    const cargar = async () => {
        const solicitud = ++numeroSolicitud;
        const filtros = {
            fechaDesde: desde.value || null,
            fechaHasta: hasta.value || null,
            tipo: tipo.value,
            limite: LIMITE_MOVIMIENTOS,
            desplazamiento
        };
        panel.querySelector('#btn-aplicar-filtros-movimientos').disabled = true;
        tablaInventario.innerHTML = '<tr><td colspan="7" class="inventory-empty">Cargando inventario...</td></tr>';
        tablaMovimientos.innerHTML = '<tr><td colspan="8" class="inventory-empty">Cargando movimientos...</td></tr>';
        try {
            const resultado = await getReporteInventario(filtros);
            if (solicitud !== numeroSolicitud || !panel.isConnected) return;
            datosReporte = resultado;
            renderizarResumenInventario(resultado);
            renderizarFiltroCategorias(filtroCategoria, resultado.inventario);
            renderizarTablaInventario(tablaInventario, resultado.inventario, filtroCategoria.value, filtroStock.value);
            renderizarTablaMovimientos(tablaMovimientos, resultado);
            botonAnterior.disabled = desplazamiento <= 0;
            botonSiguiente.disabled = desplazamiento + resultado.limite >= resultado.totalMovimientos;
            const totalPaginas = Math.max(1, Math.ceil(resultado.totalMovimientos / resultado.limite));
            const paginaActual = Math.floor(desplazamiento / resultado.limite) + 1;
            panel.querySelector('#inv-pagina-actual').textContent = `Página ${paginaActual} de ${totalPaginas}`;
            panel.querySelector('#inv-movimientos-paginacion').textContent = resultado.totalMovimientos
                ? `Mostrando ${desplazamiento + 1}–${Math.min(desplazamiento + resultado.movimientos.length, resultado.totalMovimientos)} de ${resultado.totalMovimientos} movimientos`
                : 'No hay movimientos en el período seleccionado.';
        } catch (error) {
            if (solicitud !== numeroSolicitud || !panel.isConnected) return;
            console.error('Error cargando el reporte de inventario:', error);
            tablaInventario.innerHTML = '<tr><td colspan="7" class="inventory-empty">No se pudo cargar el inventario.</td></tr>';
            tablaMovimientos.innerHTML = '<tr><td colspan="8" class="inventory-empty">No se pudieron cargar los movimientos.</td></tr>';
            mostrarNotificacion(error.message || 'No se pudo cargar el reporte de inventario.', 'error');
        } finally {
            if (solicitud === numeroSolicitud && panel.isConnected) {
                panel.querySelector('#btn-aplicar-filtros-movimientos').disabled = false;
            }
        }
    };

    panel.querySelector('#inv-form-movimientos').addEventListener('submit', event => {
        event.preventDefault();
        desplazamiento = 0;
        cargar();
    });
    filtroCategoria.addEventListener('change', () => {
        if (datosReporte) renderizarTablaInventario(tablaInventario, datosReporte.inventario, filtroCategoria.value, filtroStock.value);
    });
    filtroStock.addEventListener('change', () => {
        if (datosReporte) renderizarTablaInventario(tablaInventario, datosReporte.inventario, filtroCategoria.value, filtroStock.value);
    });
    botonAnterior.addEventListener('click', () => {
        desplazamiento = Math.max(0, desplazamiento - LIMITE_MOVIMIENTOS);
        cargar();
    });
    botonSiguiente.addEventListener('click', () => {
        if (!datosReporte || desplazamiento + datosReporte.limite >= datosReporte.totalMovimientos) return;
        desplazamiento += datosReporte.limite;
        cargar();
    });
    panel.querySelector('#btn-imprimir-inventario').addEventListener('click', () => window.print());
    panel.querySelector('#btn-exportar-inventario').addEventListener('click', () => exportarReporteInventario(datosReporte, filtrosActuales));

    function filtrosActuales() {
        return { fechaDesde: desde.value || null, fechaHasta: hasta.value || null, tipo: tipo.value };
    }

    cargar();
}

function fechaLocalISO(fecha) {
    const desplazamiento = fecha.getTimezoneOffset() * 60000;
    return new Date(fecha.getTime() - desplazamiento).toISOString().slice(0, 10);
}

function formatoCantidad(valor) {
    const numero = Number(valor);
    return (Number.isFinite(numero) ? numero : 0).toLocaleString('es-VE', {
        maximumFractionDigits: 3
    });
}

function formatoTotalesPorUnidad(totales, propiedad) {
    if (!totales?.length) return '0';
    return totales.map(total => `${formatoCantidad(total[propiedad])} ${escaparHTML(total.unidad || 'unidad')}`).join(' · ');
}

function renderizarResumenInventario(datos) {
    const resumen = datos.resumen;
    const totales = resumen.total_inventario_por_moneda || [];
    const valorLocal = totales.length
        ? totales.map(total => formatoMoneda(total.total, total.moneda)).join(' · ')
        : formatoMoneda(0, datos.moneda || configuracion.moneda_local);
    const totalUsd = (datos.inventario || []).reduce(
        (total, producto) => total + (Number(producto.valor_total_usd) || 0),
        0
    );
    document.getElementById('inv-kpi-valor').textContent = valorLocal;
    document.getElementById('inv-kpi-valor-usd').textContent = `≈ ${formatoUSD(totalUsd)}`;
    document.getElementById('inv-kpi-entradas').innerHTML = formatoTotalesPorUnidad(resumen.totales_por_unidad, 'entradas');
    document.getElementById('inv-kpi-salidas').innerHTML = formatoTotalesPorUnidad(resumen.totales_por_unidad, 'salidas');
    document.getElementById('inv-kpi-balance').innerHTML = formatoTotalesPorUnidad(resumen.totales_por_unidad, 'balance_neto');
    document.getElementById('inv-kpi-stock-bajo').textContent = String(resumen.productos_stock_bajo || 0);
    document.getElementById('inv-kpi-sin-stock').textContent = `${resumen.productos_sin_stock || 0} sin stock`;
}

function renderizarFiltroCategorias(select, productos) {
    const categoriaActual = select.value;
    const categorias = [...new Map(productos
        .filter(producto => producto.categoria_id !== null && producto.categoria_id !== undefined)
        .map(producto => [String(producto.categoria_id), producto.categoria_nombre])).entries()]
        .sort((a, b) => a[1].localeCompare(b[1], 'es'));
    select.innerHTML = '<option value="">Todas</option>' + categorias
        .map(([id, nombre]) => `<option value="${escaparHTML(id)}">${escaparHTML(nombre)}</option>`)
        .join('');
    if (categorias.some(([id]) => id === categoriaActual)) select.value = categoriaActual;
}

function renderizarTablaInventario(tbody, productos, categoria, estado) {
    const filtrados = productos.filter(producto => {
        const stock = Number(producto.stock_actual) || 0;
        const minimo = Number(producto.stock_minimo) || 0;
        const categoriaCoincide = !categoria || String(producto.categoria_id) === categoria;
        const estadoCoincide = estado === 'todos'
            || (estado === 'sin-stock' && stock <= 0)
            || (estado === 'bajo' && stock > 0 && stock <= minimo)
            || (estado === 'normal' && stock > minimo);
        return categoriaCoincide && estadoCoincide;
    });
    if (!filtrados.length) {
        tbody.innerHTML = '<tr><td colspan="7" class="inventory-empty">No hay productos para los filtros seleccionados.</td></tr>';
        return;
    }
    tbody.innerHTML = filtrados.map(producto => {
        const stock = Number(producto.stock_actual) || 0;
        const minimo = Number(producto.stock_minimo) || 0;
        const clase = stock <= 0 || stock <= minimo ? 'stock-bajo' : 'stock-normal';
        const estadoTexto = stock <= 0 ? 'Sin stock' : stock <= minimo ? 'Stock bajo' : 'Normal';
        const moneda = producto.moneda || configuracion.moneda_local;
        const referenciaUsd = producto.precio_unitario_usd == null
            ? ''
            : `<br><small>≈ ${formatoUSD(producto.precio_unitario_usd)}</small>`;
        const valorUsd = producto.valor_total_usd == null
            ? ''
            : `<br><small>≈ ${formatoUSD(producto.valor_total_usd)}</small>`;
        return `<tr>
            <td>${escaparHTML(producto.nombre || 'Producto')}</td>
            <td>${escaparHTML(producto.categoria_nombre || 'Sin categoría')}</td>
            <td><span class="stock-badge ${clase}">${formatoCantidad(stock)} · ${escaparHTML(producto.unidad)}</span><small class="inventory-stock-state">${estadoTexto}</small></td>
            <td>${formatoCantidad(minimo)}</td>
            <td>${escaparHTML(producto.unidad || 'unidad')}</td>
            <td>${formatoMoneda(producto.precio_unitario_local, moneda)}${referenciaUsd}</td>
            <td><strong>${formatoMoneda(producto.valor_total_local, moneda)}</strong>${valorUsd}</td>
        </tr>`;
    }).join('');
}

function renderizarTablaMovimientos(tbody, datos) {
    if (!datos.movimientos.length) {
        tbody.innerHTML = '<tr><td colspan="8" class="inventory-empty">No hay movimientos para los filtros seleccionados.</td></tr>';
        return;
    }
    tbody.innerHTML = datos.movimientos.map(movimiento => {
        const motivo = String(movimiento.motivo || 'ajuste').replace(/_/g, ' ');
        const referencia = movimiento.referencia_id
            ? `${movimiento.referencia_origen || 'Ref.'} #${movimiento.referencia_id}`
            : '—';
        const moneda = movimiento.moneda_local || configuracion.moneda_local;
        const precioUSD = movimiento.valor_unitario_usd == null
            ? null
            : Number(movimiento.valor_unitario_usd);
        return `<tr>
            <td>${escaparHTML(new Date(movimiento.fecha).toLocaleString())}</td>
            <td><span class="inventory-movement-type ${movimiento.tipo === 'entrada' ? 'is-entry' : 'is-exit'}">${movimiento.tipo === 'entrada' ? 'Entrada' : 'Salida'}</span></td>
            <td>${escaparHTML(motivo)}</td>
            <td>${escaparHTML(movimiento.producto_nombre || `Producto #${movimiento.producto_id}`)}</td>
            <td>${formatoCantidad(movimiento.cantidad)} ${escaparHTML(movimiento.unidad || 'unidad')}</td>
            <td>${movimiento.valor_unitario_bs == null ? '—' : formatoMoneda(movimiento.valor_unitario_bs, moneda)}<br><small>${precioUSD == null ? '' : `≈ ${formatoUSD(precioUSD)}`}</small></td>
            <td>${escaparHTML(referencia)}</td>
            <td>${escaparHTML(movimiento.observaciones || '—')}</td>
        </tr>`;
    }).join('');
}

async function exportarReporteInventario(datosActuales, obtenerFiltros) {
    if (!datosActuales) {
        mostrarNotificacion('Espera a que cargue el reporte antes de exportarlo.', 'warning');
        return;
    }
    const boton = document.getElementById('btn-exportar-inventario');
    boton.disabled = true;
    try {
        const filtros = obtenerFiltros();
        const inventario = datosActuales.inventario;
        const movimientos = [];
        for (let desplazamiento = 0; desplazamiento < datosActuales.totalMovimientos; desplazamiento += 200) {
            const pagina = await getReporteInventario({ ...filtros, limite: 200, desplazamiento });
            movimientos.push(...pagina.movimientos);
        }
        descargarCSV('inventario', [
            ['Producto', 'Categoría', 'Stock actual', 'Stock mínimo', 'Unidad', 'Moneda', 'Precio unitario local', 'Precio unitario USD', 'Valor total local', 'Valor total USD'],
            ...inventario.map(producto => [
                producto.nombre, producto.categoria_nombre, producto.stock_actual, producto.stock_minimo,
                producto.unidad, producto.moneda, producto.precio_unitario_local, producto.precio_unitario_usd,
                producto.valor_total_local, producto.valor_total_usd
            ])
        ]);
        descargarCSV('movimientos-inventario', [
            ['Fecha', 'Tipo', 'Motivo', 'Producto', 'Cantidad', 'Unidad', 'Moneda', 'Valor unitario local', 'Valor unitario USD', 'Referencia', 'Observaciones'],
            ...movimientos.map(movimiento => [
                movimiento.fecha, movimiento.tipo, movimiento.motivo, movimiento.producto_nombre,
                movimiento.cantidad, movimiento.unidad, movimiento.moneda_local, movimiento.valor_unitario_bs,
                movimiento.valor_unitario_usd, movimiento.referencia_origen && movimiento.referencia_id
                    ? `${movimiento.referencia_origen} #${movimiento.referencia_id}` : '',
                movimiento.observaciones
            ])
        ]);
        mostrarNotificacion('Reportes de inventario y movimientos descargados.', 'success');
    } catch (error) {
        console.error('Error exportando el reporte de inventario:', error);
        mostrarNotificacion(error.message || 'No se pudieron exportar los reportes.', 'error');
    } finally {
        boton.disabled = false;
    }
}

function descargarCSV(nombre, filas) {
    const escaparCelda = valor => {
        let texto = String(valor ?? '');
        if (/^[\s]*[=+\-@]/.test(texto)) texto = `'${texto}`;
        return `"${texto.replace(/"/g, '""')}"`;
    };
    const contenido = `\uFEFF${filas.map(fila => fila.map(escaparCelda).join(';')).join('\r\n')}`;
    const url = URL.createObjectURL(new Blob([contenido], { type: 'text/csv;charset=utf-8' }));
    const enlace = document.createElement('a');
    enlace.href = url;
    enlace.download = `${nombre}-${fechaLocalISO(new Date())}.csv`;
    document.body.appendChild(enlace);
    enlace.click();
    enlace.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export async function loadReportes() {
    const content = document.getElementById('page-content');
    if (!content) return;

    // 1. Dibujamos la estructura (HTML)
    content.innerHTML = `
        <div class="reports-section">
            <nav class="reports-tabs" aria-label="Tipo de reporte">
                <button type="button" class="btn btn-primary" id="btn-tab-reporte-ventas" aria-selected="true">
                    <i class="fas fa-chart-line" aria-hidden="true"></i> Ventas
                </button>
                <button type="button" class="btn btn-secondary" id="btn-tab-reporte-inventario" aria-selected="false">
                    <i class="fas fa-boxes-stacked" aria-hidden="true"></i> Inventario y Movimientos
                </button>
            </nav>

            <section class="reports-panel" id="reportes-ventas-panel" aria-label="Reporte de ventas">
            <div class="dashboard-grid">
                <div class="card" style="border-left: 5px solid #2563eb;">
                    <div class="card-content">
                        <h3>Ventas Hoy</h3>
                        <p class="card-value" id="rep-hoy">—</p>
                    </div>
                </div>
                <div class="card" style="border-left: 5px solid #7c3aed;">
                    <div class="card-content">
                        <h3>Esta Semana</h3>
                        <p class="card-value" id="rep-semana">—</p>
                    </div>
                </div>
                <div class="card" style="border-left: 5px solid #059669;">
                    <div class="card-content">
                        <h3>Este Mes</h3>
                        <p class="card-value" id="rep-mes">—</p>
                    </div>
                </div>
            </div>

            <div class="table-container" style="background: white; border-radius: 12px; padding: 20px; margin-top: 20px; box-shadow: 0 2px 8px rgba(0,0,0,0.1);">
                <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 20px;">
                    <h3>Historial de Ventas</h3>
                    <button type="button" class="btn btn-primary" id="btn-exportar-ventas-csv">
                        <i class="fas fa-file-csv" aria-hidden="true"></i> Descargar CSV
                    </button>
                </div>
                <table class="productos-table"> 
                    <thead>
                        <tr>
                            <th>Fecha</th>
                            <th>Método</th>
                            <th>Total local</th>
                            <th>Referencia USD</th>
                            <th>Nombre de cliente</th>
                        </tr>
                    </thead>
                    <tbody id="lista-ventas-reporte">
                        <tr><td colspan="5" style="text-align:center;">Cargando datos...</td></tr>
                    </tbody>
                </table>
            </div>

            <div class="table-container" style="background: white; border-radius: 12px; padding: 20px; margin-top: 20px; box-shadow: 0 2px 8px rgba(0,0,0,0.1);">
                <div style="display: flex; justify-content: space-between; align-items: center;">
                    <h3>Ventas archivadas</h3>
                    <button class="btn btn-secondary" id="btn-ventas-archivadas" aria-expanded="false">
                        Consultar archivo de auditoría
                    </button>
                </div>
                <div id="archivo-ventas-contenido" hidden>
                    <p id="archivo-ventas-paginacion" aria-live="polite"></p>
                    <table class="productos-table">
                        <thead>
                            <tr>
                                <th>Fecha</th>
                                <th>Cliente</th>
                                <th>Método</th>
                                <th>Total local</th>
                                <th>Detalle</th>
                            </tr>
                        </thead>
                        <tbody id="lista-ventas-archivadas"></tbody>
                    </table>
                    <div style="display: flex; justify-content: space-between; margin-top: 12px;">
                        <button class="btn btn-secondary" id="btn-archivo-anterior">Anterior</button>
                        <button class="btn btn-secondary" id="btn-archivo-siguiente">Siguiente</button>
                    </div>
                </div>
            </div>
            </section>

            <section class="reports-panel inventory-report" id="reportes-inventario-panel" aria-label="Reportes de inventario" hidden>
                <header class="inventory-report-heading">
                    <div>
                        <h2>Inventario y Movimientos</h2>
                        <p>Consulta existencias y cuantifica entradas y salidas por período.</p>
                    </div>
                    <div class="inventory-report-actions">
                        <button type="button" class="btn btn-secondary" id="btn-imprimir-inventario">
                            <i class="fas fa-print" aria-hidden="true"></i> Imprimir
                        </button>
                        <button type="button" class="btn btn-primary" id="btn-exportar-inventario">
                            <i class="fas fa-file-csv" aria-hidden="true"></i> Descargar CSV
                        </button>
                    </div>
                </header>

                <div class="inventory-kpis" aria-live="polite">
                    <article class="inventory-kpi">
                        <span class="inventory-kpi-icon"><i class="fas fa-coins" aria-hidden="true"></i></span>
                        <div><h3>Valor del inventario actual</h3><strong id="inv-kpi-valor">—</strong><small id="inv-kpi-valor-usd"></small></div>
                    </article>
                    <article class="inventory-kpi">
                        <span class="inventory-kpi-icon inventory-kpi-entry"><i class="fas fa-arrow-down" aria-hidden="true"></i></span>
                        <div><h3>Entradas del período</h3><strong id="inv-kpi-entradas">—</strong></div>
                    </article>
                    <article class="inventory-kpi">
                        <span class="inventory-kpi-icon inventory-kpi-exit"><i class="fas fa-arrow-up" aria-hidden="true"></i></span>
                        <div><h3>Salidas del período</h3><strong id="inv-kpi-salidas">—</strong></div>
                    </article>
                    <article class="inventory-kpi">
                        <span class="inventory-kpi-icon inventory-kpi-net"><i class="fas fa-scale-balanced" aria-hidden="true"></i></span>
                        <div><h3>Balance neto del período</h3><strong id="inv-kpi-balance">—</strong></div>
                    </article>
                    <article class="inventory-kpi">
                        <span class="inventory-kpi-icon inventory-kpi-low"><i class="fas fa-triangle-exclamation" aria-hidden="true"></i></span>
                        <div><h3>Stock bajo o agotado</h3><strong id="inv-kpi-stock-bajo">—</strong><small id="inv-kpi-sin-stock"></small></div>
                    </article>
                </div>

                <section class="inventory-report-card" aria-labelledby="inv-inventario-title">
                    <header class="inventory-card-heading">
                        <div><h3 id="inv-inventario-title">Estado del Inventario</h3><p>Valorado con los precios de venta actuales.</p></div>
                        <div class="inventory-filters">
                            <label>Categoría
                                <select id="inv-filtro-categoria" class="form-control"><option value="">Todas</option></select>
                            </label>
                            <label>Estado de stock
                                <select id="inv-filtro-stock" class="form-control">
                                    <option value="todos">Todos</option>
                                    <option value="normal">Stock normal</option>
                                    <option value="bajo">Stock bajo</option>
                                    <option value="sin-stock">Sin stock</option>
                                </select>
                            </label>
                        </div>
                    </header>
                    <div class="inventory-table-wrap">
                        <table class="productos-table inventory-table">
                            <thead><tr>
                                <th>Producto</th><th>Categoría</th><th>Stock actual</th><th>Stock mínimo</th>
                                <th>Unidad</th><th>Precio unitario</th><th>Valor total</th>
                            </tr></thead>
                            <tbody id="inv-tabla-inventario"></tbody>
                        </table>
                    </div>
                </section>

                <section class="inventory-report-card" aria-labelledby="inv-movimientos-title">
                    <header class="inventory-card-heading">
                        <div><h3 id="inv-movimientos-title">Entradas y Salidas</h3><p id="inv-movimientos-resumen">Totales por unidad para el período.</p></div>
                        <form class="inventory-filters inventory-movement-filters" id="inv-form-movimientos">
                            <label>Desde <input type="date" id="inv-fecha-desde" class="form-control"></label>
                            <label>Hasta <input type="date" id="inv-fecha-hasta" class="form-control"></label>
                            <label>Tipo
                                <select id="inv-filtro-tipo" class="form-control">
                                    <option value="todos">Todos</option>
                                    <option value="entrada">Entradas</option>
                                    <option value="salida">Salidas</option>
                                </select>
                            </label>
                            <button type="submit" class="btn btn-primary" id="btn-aplicar-filtros-movimientos">
                                <i class="fas fa-filter" aria-hidden="true"></i> Aplicar
                            </button>
                        </form>
                    </header>
                    <p class="inventory-movement-count" id="inv-movimientos-paginacion" aria-live="polite"></p>
                    <div class="inventory-table-wrap">
                        <table class="productos-table inventory-table inventory-movements-table">
                            <thead><tr>
                                <th>Fecha</th><th>Tipo</th><th>Motivo</th><th>Producto</th><th>Cantidad</th>
                                <th>Valor unitario</th><th>Referencia</th><th>Observaciones</th>
                            </tr></thead>
                            <tbody id="inv-tabla-movimientos"></tbody>
                        </table>
                    </div>
                    <div class="inventory-pagination">
                        <button type="button" class="btn btn-secondary" id="btn-movimientos-anterior">Anterior</button>
                        <span id="inv-pagina-actual" aria-live="polite"></span>
                        <button type="button" class="btn btn-secondary" id="btn-movimientos-siguiente">Siguiente</button>
                    </div>
                </section>
            </section>
        </div>
    `;

    // 2. Ejecutamos la carga de datos
    actualizarCifrasReporte();
    renderizarTablaHistorial();
    configurarArchivoVentas();
    configurarPestanasReportes();

    // 3. AQUÍ ES DONDE VA LA LÓGICA DEL BOTÓN (Después de que existe en el HTML)
    const btnExportar = document.getElementById('btn-exportar-ventas-csv');
    if (btnExportar) {
        btnExportar.addEventListener('click', async () => {
            const textoOriginal = btnExportar.innerHTML;
            btnExportar.innerHTML = '<i class="fas fa-spinner fa-spin" aria-hidden="true"></i> Generando CSV...';
            btnExportar.disabled = true;

            try {
                const ventas = await getVentasExportacionCSV();
                if (!ventas.length) {
                    mostrarNotificacion('No hay ventas registradas.', 'warning');
                } else {
                    descargarCSV('reporte-ventas', [
                        ['Fecha', 'Cliente', 'Método de pago', 'Moneda', 'Total local', 'Referencia USD'],
                        ...ventas.map(venta => {
                            const moneda = venta.moneda_local || 'VES';
                            const totalLocal = Number(venta.total) || 0;
                            const tasa = Number(venta.tasa_bcv) > 0
                                ? Number(venta.tasa_bcv)
                                : Number(configuracion.tasa_bcv) > 0 ? Number(configuracion.tasa_bcv) : 1;
                            return [
                                venta.fecha,
                                venta.cliente_nombre || 'Consumidor Final',
                                venta.metodo_pago ? paymentMethodLabel(venta.metodo_pago) : 'N/A',
                                moneda,
                                totalLocal.toFixed(2),
                                (totalLocal / tasa).toFixed(2)
                            ];
                        })
                    ]);
                    mostrarNotificacion('Reporte de ventas descargado en CSV.', 'success');
                }
            } catch (error) {
                console.error('Error exportando el reporte de ventas:', error);
                mostrarNotificacion(error.message || 'Error al exportar las ventas.', 'error');
            } finally {
                btnExportar.innerHTML = textoOriginal;
                btnExportar.disabled = false;
            }
        });
    }
}

function configurarArchivoVentas() {
    const boton = document.getElementById('btn-ventas-archivadas');
    const contenido = document.getElementById('archivo-ventas-contenido');
    const anterior = document.getElementById('btn-archivo-anterior');
    const siguiente = document.getElementById('btn-archivo-siguiente');
    const cuerpo = document.getElementById('lista-ventas-archivadas');
    if (!boton || !contenido || !anterior || !siguiente || !cuerpo) return;

    let desplazamiento = 0;
    let cargado = false;
    boton.addEventListener('click', async () => {
        const expandido = boton.getAttribute('aria-expanded') === 'true';
        boton.setAttribute('aria-expanded', String(!expandido));
        contenido.hidden = expandido;
        if (!expandido && !cargado) {
            cargado = await cargarPaginaArchivo(0);
        }
    });
    anterior.addEventListener('click', async () => {
        desplazamiento = Math.max(0, desplazamiento - LIMITE_VENTAS_ARCHIVADAS);
        cargado = await cargarPaginaArchivo(desplazamiento);
    });
    siguiente.addEventListener('click', async () => {
        desplazamiento += LIMITE_VENTAS_ARCHIVADAS;
        cargado = await cargarPaginaArchivo(desplazamiento);
    });
    cuerpo.addEventListener('click', async (evento) => {
        const botonDetalle = evento.target.closest('[data-venta-archivada]');
        if (!botonDetalle) return;
        const fila = botonDetalle.closest('tr');
        const filaExistente = fila.nextElementSibling;
        if (filaExistente?.classList.contains('detalle-venta-archivada')) {
            filaExistente.remove();
            return;
        }
        botonDetalle.disabled = true;
        try {
            const detalles = await getDetallesVentaArchivada(Number(botonDetalle.dataset.ventaArchivada));
            if (!fila.isConnected) return;
            const filaDetalle = document.createElement('tr');
            filaDetalle.className = 'detalle-venta-archivada';
            const celda = document.createElement('td');
            celda.colSpan = 5;
            celda.innerHTML = detalles.length
                ? `<ul style="margin: 0; padding-left: 20px;">${detalles.map(detalle =>
                    `<li>${escaparHTML(detalle.producto_nombre || `Producto #${detalle.producto_id || 'eliminado'}`)} — ` +
                    `${Number(detalle.cantidad).toLocaleString('es-VE')} × ${formatoMoneda(detalle.precio_unitario, detalle.venta_moneda_local || 'VES')}</li>`
                ).join('')}</ul>`
                : 'Esta venta no tiene detalles archivados.';
            filaDetalle.appendChild(celda);
            fila.after(filaDetalle);
        } catch (error) {
            console.error('Error consultando detalle archivado:', error);
            mostrarNotificacion('No se pudo cargar el detalle de la venta archivada.', 'error');
        } finally {
            botonDetalle.disabled = false;
        }
    });

    async function cargarPaginaArchivo(nuevoDesplazamiento) {
        cuerpo.innerHTML = '<tr><td colspan="5" style="text-align:center;">Cargando archivo...</td></tr>';
        try {
            const resultado = await getVentasArchivadas({
                limite: LIMITE_VENTAS_ARCHIVADAS,
                desplazamiento: nuevoDesplazamiento
            });
            if (!cuerpo.isConnected) return false;
            desplazamiento = nuevoDesplazamiento;
            if (resultado.ventas.length === 0) {
                cuerpo.innerHTML = '<tr><td colspan="5" style="text-align:center;">No hay ventas archivadas.</td></tr>';
            } else {
                cuerpo.innerHTML = resultado.ventas.map(venta => `
                    <tr>
                        <td>${escaparHTML(new Date(venta.fecha).toLocaleString())}</td>
                        <td>${escaparHTML(venta.cliente_nombre || 'Consumidor Final')}</td>
                        <td>${escaparHTML(paymentMethodLabel(venta.metodo_pago))}</td>
                        <td>${formatoMoneda(venta.total, venta.moneda_local || 'VES')}</td>
                        <td><button class="btn btn-secondary" data-venta-archivada="${Number(venta.id)}">Ver detalle</button></td>
                    </tr>
                `).join('');
            }
            document.getElementById('archivo-ventas-paginacion').textContent =
                resultado.total === 0 ? 'Sin registros' :
                    `Mostrando ${nuevoDesplazamiento + 1}-${Math.min(nuevoDesplazamiento + LIMITE_VENTAS_ARCHIVADAS, resultado.total)} de ${resultado.total}`;
            anterior.disabled = nuevoDesplazamiento === 0;
            siguiente.disabled = nuevoDesplazamiento + LIMITE_VENTAS_ARCHIVADAS >= resultado.total;
            return true;
        } catch (error) {
            console.error('Error consultando ventas archivadas:', error);
            if (cuerpo.isConnected) {
                cuerpo.innerHTML = '<tr><td colspan="5" style="text-align:center;">No se pudo cargar el archivo.</td></tr>';
            }
            return false;
        }
    }
}

function escaparHTML(valor) {
    return String(valor).replace(/[&<>"']/g, caracter => ({
        '&': '&amp;',
        '<': '&lt;',
        '>': '&gt;',
        '"': '&quot;',
        "'": '&#39;'
    })[caracter]);
}

async function actualizarCifrasReporte() {
    try {
        const totales = await getTotalesReportes();
        const describir = (valorActivo, grupos) => {
            const monedaActiva = totales.moneda || configuracion.moneda_local;
            const principal = formatoMoneda(valorActivo || 0, monedaActiva);
            const otros = (grupos || [])
                .filter(grupo => grupo.moneda !== monedaActiva && Number(grupo.total) > 0)
                .map(grupo => formatoMoneda(grupo.total, grupo.moneda));
            return otros.length ? `${principal}<br><small>Otros: ${otros.join(' · ')}</small>` : principal;
        };
        document.getElementById('rep-hoy').innerHTML = describir(totales.hoy, totales.porMoneda?.hoy);
        document.getElementById('rep-semana').innerHTML = describir(totales.semana, totales.porMoneda?.semana);
        document.getElementById('rep-mes').innerHTML = describir(totales.mes, totales.porMoneda?.mes);
    } catch (err) {
        console.error("Error cargando totales:", err);
    }
}

async function renderizarTablaHistorial() {
    try {
        const ventas = await getHistorialVentas();
        const tbody = document.getElementById('lista-ventas-reporte');
        
        if (ventas.length === 0) {
            tbody.innerHTML = '<tr><td colspan="5" style="text-align:center;">No hay ventas registradas</td></tr>';
            return;
        }

        tbody.innerHTML = ventas.map(v => {
            const moneda = v.moneda_local || 'VES';
            const tasaVenta = Number(v.tasa_bcv) > 0
                ? Number(v.tasa_bcv)
                : Number(configuracion.tasa_bcv) > 0 ? Number(configuracion.tasa_bcv) : 1;
            const montoUSD = (Number(v.total) || 0) / tasaVenta;
            
            return `
                <tr>
                    <td>${new Date(v.fecha).toLocaleString()}</td>
                    <td><span class="stock-badge stock-normal">${escaparHTML(paymentMethodLabel(v.metodo_pago))}</span></td>
                    <td style="font-weight: bold; color: #059669;">${formatoMoneda(v.total, moneda)}</td>
                    <td style="color: #64748b;">≈ ${formatoUSD(montoUSD)}</td>
                    <td>${v.cliente_nombre || 'Consumidor Final'}</td>
                </tr>
            `;
        }).join('');
    } catch (err) {
        console.error("Error en tabla historial:", err);
    }
}