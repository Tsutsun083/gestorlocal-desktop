// reportes.js - Módulo de estadísticas e historial
import { configuracion } from './state.js';
import {
    getHistorialVentas,
    getTotalesReportes,
    getVentasArchivadas,
    getDetallesVentaArchivada
} from './database.js';
import { mostrarNotificacion } from './ui.js'; 

const LIMITE_VENTAS_ARCHIVADAS = 50;

export async function loadReportes() {
    const content = document.getElementById('page-content');
    if (!content) return;

    // 1. Dibujamos la estructura (HTML)
    content.innerHTML = `
        <div class="reports-section">
            <div class="dashboard-grid"> 
                <div class="card" style="border-left: 5px solid #2563eb;">
                    <div class="card-content">
                        <h3>Ventas Hoy</h3>
                        <p class="card-value" id="rep-hoy">0.00 $</p>
                    </div>
                </div>
                <div class="card" style="border-left: 5px solid #7c3aed;">
                    <div class="card-content">
                        <h3>Esta Semana</h3>
                        <p class="card-value" id="rep-semana">0.00 $</p>
                    </div>
                </div>
                <div class="card" style="border-left: 5px solid #059669;">
                    <div class="card-content">
                        <h3>Este Mes</h3>
                        <p class="card-value" id="rep-mes">0.00 $</p>
                    </div>
                </div>
            </div>

            <div class="table-container" style="background: white; border-radius: 12px; padding: 20px; margin-top: 20px; box-shadow: 0 2px 8px rgba(0,0,0,0.1);">
                <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 20px;">
                    <h3>Historial de Ventas</h3>
                    <button class="btn btn-secondary" id="btn-exportar-pdf" style="background-color: #dc2626; color: white; border: none;">
                        <i class="fas fa-file-pdf"></i> Exportar Manual
                    </button>
                </div>
                <table class="productos-table"> 
                    <thead>
                        <tr>
                            <th>Fecha</th>
                            <th>Método</th>
                            <th>Total Bs.</th>
                            <th>Total USD.</th>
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
                                <th>Total Bs.</th>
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
        </div>
    `;

    // 2. Ejecutamos la carga de datos
    actualizarCifrasReporte();
    renderizarTablaHistorial();
    configurarArchivoVentas();

    // 3. AQUÍ ES DONDE VA LA LÓGICA DEL BOTÓN (Después de que existe en el HTML)
    const btnExportar = document.getElementById('btn-exportar-pdf');
    if (btnExportar) {
        btnExportar.addEventListener('click', async () => {
            const textoOriginal = btnExportar.innerHTML;
            btnExportar.innerHTML = '⏳ Generando PDF...';
            btnExportar.disabled = true;

            try {
                const res = await window.electronAPI.exportarTodasVentasPDF();
                
                if (res.cancelado) {
                    console.log("Exportación cancelada por el usuario.");
                } else if (res.empty) {
                    mostrarNotificacion('No hay ventas registradas.', 'warning');
                } else if (res.success) {
                    mostrarNotificacion(`¡Reporte guardado!`, 'success');
                } else {
                    console.error("Error del backend:", res.error);
                    mostrarNotificacion('Error al generar el PDF.', 'error');
                }
            } catch (error) {
                console.error("Error exportando:", error);
                mostrarNotificacion('Error al exportar las ventas.', 'error');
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
                    `${Number(detalle.cantidad).toLocaleString('es-VE')} × ${Number(detalle.precio_unitario).toFixed(2)} Bs.</li>`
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
                        <td>${escaparHTML(venta.metodo_pago || 'N/A')}</td>
                        <td>${Number(venta.total || 0).toFixed(2)} Bs.</td>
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
        document.getElementById('rep-hoy').innerText = `${totales.hoy.toFixed(2)} $`;
        document.getElementById('rep-semana').innerText = `${totales.semana.toFixed(2)} $`;
        document.getElementById('rep-mes').innerText = `${totales.mes.toFixed(2)} $`;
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
            const tasaVenta = v.tasa_bcv || configuracion.tasa_bcv;
            const montoUSD = v.total / tasaVenta;
            
            return `
                <tr>
                    <td>${new Date(v.fecha).toLocaleString()}</td>
                    <td><span class="stock-badge stock-normal">${v.metodo_pago}</span></td>
                    <td style="font-weight: bold; color: #059669;">${v.total.toFixed(2)} Bs.</td>
                    <td style="color: #64748b;">${montoUSD.toLocaleString('es-VE', {minimumFractionDigits: 2, maximumFractionDigits: 2})} $</td>
                    <td>${v.cliente_nombre || 'Consumidor Final'}</td>
                </tr>
            `;
        }).join('');
    } catch (err) {
        console.error("Error en tabla historial:", err);
    }
}