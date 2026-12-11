// ventas.js - Funciones para el punto de venta

import {
    carritoVentas, setCarritoVentas, configuracion, calcularPrecioBs,
    categorias, clienteSeleccionado, setClienteSeleccionado
} from './state.js';
import { getProductos, getCategorias, registrarVenta, getClientes } from './database.js';
import { formatoMoneda, formatoUSD, monedaDeProducto } from './currency.js';
import { crearModal, mostrarNotificacion } from './ui.js';
import { getPaymentMethods, isPaymentMethodAvailable, paymentMethodLabel } from './paymentMethods.js';

// ============================================
// CARGA INICIAL
// ============================================
async function cargarProductosVentas() {
    return await getProductos();
}

// ============================================
// PÁGINA DE VENTAS
// ============================================
export function loadVentas() {
    const content = document.getElementById('page-content');
    if (!content) return;
    metodoPagoSeleccionado = getPaymentMethods(configuracion.moneda_local)[0]?.value || 'efectivo';
    categoriaActiva = 'all';
    terminoBusquedaActual = '';
    productosBusquedaFTS = null;
    if (!clienteSeleccionado) {
        setClienteSeleccionado({ id: null, nombre: 'Consumidor Final', ci: 'V-00000000' });
    }

    content.innerHTML = `
        <section class="ventas-layout" aria-label="Punto de venta">
            <section class="panel-productos ventas-catalogo">
                <header class="ventas-panel-header">
                    <div>
                        <p class="ventas-eyebrow">CATÁLOGO</p>
                        <h2>Productos</h2>
                    </div>
                    <span class="ventas-ayuda">Selecciona un producto para agregarlo</span>
                </header>
                <div class="ventas-search">
                    <i class="fas fa-search" aria-hidden="true"></i>
                    <input type="search" id="buscador-ventas" class="form-control buscador-grande"
                           placeholder="Buscar por nombre o producto..." autocomplete="off"
                           aria-label="Buscar productos">
                    <button type="button" class="btn-action-icon" id="limpiar-busqueda"
                            aria-label="Limpiar búsqueda" title="Limpiar búsqueda">
                        <i class="fas fa-times" aria-hidden="true"></i>
                    </button>
                </div>
                <div id="categorias-ventas" class="ventas-categorias" role="group" aria-label="Filtrar por categoría">
                    <button type="button" class="btn ventas-filtro active" data-category-id="all" aria-pressed="true">Todos</button>
                </div>
                <div id="resultados-busqueda" class="resultados-grid" aria-live="polite">
                    <div class="loading-message">Cargando catálogo...</div>
                </div>
            </section>

            <aside class="panel-carrito ventas-ticket" aria-label="Ticket de venta">
                <header class="ventas-panel-header">
                    <div>
                        <p class="ventas-eyebrow">CAJA</p>
                        <h2>Ticket de venta</h2>
                    </div>
                    <span class="ventas-ticket-icon" aria-hidden="true"><i class="fas fa-receipt"></i></span>
                </header>
                <section class="ventas-cliente">
                    <div class="ventas-cliente-avatar" aria-hidden="true"><i class="fas fa-user"></i></div>
                    <div class="ventas-cliente-datos">
                        <span>Cliente</span>
                        <strong id="label-cliente-venta">Consumidor Final</strong>
                        <small id="identificacion-cliente-venta">V-00000000</small>
                    </div>
                    <button id="btn-seleccionar-cliente" class="btn btn-secondary">Cambiar / Fiar</button>
                </section>
                <div id="carrito-items" class="carrito-items" aria-live="polite">
                    <div class="carrito-vacio">El ticket está vacío. Agrega productos desde el catálogo.</div>
                </div>
                <section class="ventas-cobro">
                    <div class="metodos-pago">
                        <h3>Método de pago</h3>
                        <div id="metodos-pago" class="ventas-metodos-grid" role="group" aria-label="Método de pago"></div>
                    </div>
                    <div class="carrito-total">
                        <div>
                            <span>Total a cobrar</span>
                            <small id="total-referencia-usd">≈ ${formatoUSD(0)}</small>
                        </div>
                        <strong id="total-venta" class="total-valor">${formatoMoneda(0, configuracion.moneda_local)}</strong>
                    </div>
                    <div class="acciones-venta">
                        <button class="btn btn-danger-soft" id="cancelar-venta"><i class="fas fa-times" aria-hidden="true"></i> Cancelar</button>
                        <button class="btn btn-primary btn-finalizar-venta" id="finalizar-venta"><i class="fas fa-check" aria-hidden="true"></i> Finalizar Venta</button>
                    </div>
                </section>
            </aside>
        </section>
    `;

    setupBuscadorVentas();
    setupFiltrosCategorias();
    renderizarMetodosPago();
    setupMetodosPago();
    setupControlesCarrito();
    setupFinalizarVenta();
    document.getElementById('btn-seleccionar-cliente').addEventListener('click', abrirModalClientes);
    actualizarClienteVentaUI();
    actualizarCarritoUI();

    document.getElementById('cancelar-venta').addEventListener('click', () => {
        if (carritoVentas.length > 0) {
            if (confirm('¿Cancelar la venta actual?')) {
                setCarritoVentas([]);
                actualizarCarritoUI();
            }
        }
    });

    cargarCatalogoInicial();
}

// ============================================
// BUSCADOR
// ============================================
let timeoutIdBusqueda;
let solicitudBusqueda = 0;
let productosEncontrados = new Map();
let productosCatalogo = [];
let productosBusquedaFTS = null;
let categoriaActiva = 'all';
let terminoBusquedaActual = '';
let metodoPagoSeleccionado = 'efectivo';

function escaparHTML(valor) {
    return String(valor ?? '').replace(/[&<>"']/g, caracter => ({
        '&': '&amp;',
        '<': '&lt;',
        '>': '&gt;',
        '"': '&quot;',
        "'": '&#39;'
    })[caracter]);
}

function formatoBs(valor, moneda = configuracion.moneda_local) {
    return formatoMoneda(valor, moneda);
}

function formatoUsd(valorLocal, moneda = configuracion.moneda_local) {
    const tasa = Number(configuracion.tasa_bcv) || 0;
    if (tasa <= 0 || moneda !== configuracion.moneda_local) return '';
    return `≈ ${formatoUSD(Number(valorLocal || 0) / tasa)}`;
}

async function cargarCatalogoInicial() {
    const resultadosDiv = document.getElementById('resultados-busqueda');
    if (!resultadosDiv) return;

    try {
        const productos = await cargarProductosVentas();
        if (!resultadosDiv.isConnected) return;
        productosCatalogo = Array.isArray(productos) ? productos : [];
        let categoriasDisponibles = categorias;
        try {
            const categoriasBackend = await getCategorias();
            if (Array.isArray(categoriasBackend)) categoriasDisponibles = categoriasBackend;
        } catch (errorCategorias) {
            console.error('Error cargando categorías para ventas:', errorCategorias);
        }
        if (!resultadosDiv.isConnected) return;
        renderizarCategorias(categoriasDisponibles);
        aplicarFiltrosCatalogo(productosCatalogo);
    } catch (error) {
        console.error('Error cargando el catálogo de ventas:', error);
        if (resultadosDiv.isConnected) {
            resultadosDiv.innerHTML = '<div class="error-message">No se pudo cargar el catálogo de productos.</div>';
        }
    }
}

function renderizarCategorias(listaCategorias) {
    const container = document.getElementById('categorias-ventas');
    if (!container) return;

    container.innerHTML = `
        <button type="button" class="btn ventas-filtro${categoriaActiva === 'all' ? ' active' : ''}"
                data-category-id="all" aria-pressed="${categoriaActiva === 'all'}">Todos</button>
        ${(listaCategorias || []).map(categoria => `
            <button type="button" class="btn ventas-filtro${String(categoriaActiva) === String(categoria.id) ? ' active' : ''}"
                    data-category-id="${escaparHTML(categoria.id)}"
                    aria-pressed="${String(categoriaActiva) === String(categoria.id)}">
                ${escaparHTML(categoria.icono || '')} ${escaparHTML(categoria.nombre)}
            </button>
        `).join('')}
    `;
}

function setupFiltrosCategorias() {
    const container = document.getElementById('categorias-ventas');
    if (!container) return;

    container.addEventListener('click', event => {
        const button = event.target instanceof Element ? event.target.closest('[data-category-id]') : null;
        if (!button || !container.contains(button)) return;
        categoriaActiva = button.dataset.categoryId;
        container.querySelectorAll('.ventas-filtro').forEach(filtro => {
            const activo = filtro === button;
            filtro.classList.toggle('active', activo);
            filtro.setAttribute('aria-pressed', String(activo));
        });
        aplicarFiltrosCatalogo(
            productosBusquedaFTS !== null ? productosBusquedaFTS : productosCatalogo,
            productosBusquedaFTS === null
        );
    });
}

function setupBuscadorVentas() {
    const buscador = document.getElementById('buscador-ventas');
    const resultadosDiv = document.getElementById('resultados-busqueda');
    if (!buscador || !resultadosDiv) return;

    solicitudBusqueda++;
    clearTimeout(timeoutIdBusqueda);
    productosEncontrados.clear();
    productosBusquedaFTS = null;

    resultadosDiv.addEventListener('click', (event) => {
        const card = event.target instanceof Element
            ? event.target.closest('.producto-venta-card[data-producto-id]')
            : null;
        if (!card || !resultadosDiv.contains(card)) return;

        const producto = productosEncontrados.get(card.dataset.productoId);
        if (!producto) {
            mostrarNotificacion('El producto ya no está disponible en los resultados. Vuelve a buscarlo.', 'error');
            return;
        }
        seleccionarProducto(producto);
    });

    document.getElementById('limpiar-busqueda')?.addEventListener('click', () => {
        buscador.value = '';
        terminoBusquedaActual = '';
        productosEncontrados.clear();
        productosBusquedaFTS = null;
        solicitudBusqueda++;
        clearTimeout(timeoutIdBusqueda);
        aplicarFiltrosCatalogo(productosCatalogo);
        buscador.focus();
    });

    buscador.addEventListener('input', (e) => {
        const termino = e.target.value.trim();
        terminoBusquedaActual = termino;
        const solicitud = ++solicitudBusqueda;
        clearTimeout(timeoutIdBusqueda);
        productosEncontrados.clear();
        productosBusquedaFTS = null;

        if (termino.length < 2) {
            aplicarFiltrosCatalogo(productosCatalogo);
            return;
        }

        resultadosDiv.innerHTML = '<div class="loading-message">Buscando...</div>';
        timeoutIdBusqueda = setTimeout(() => {
            buscarProductosVenta(termino, solicitud);
        }, 300);
    });
}

function aplicarFiltrosCatalogo(productos, filtrarTexto = true) {
    const resultadosDiv = document.getElementById('resultados-busqueda');
    if (!resultadosDiv) return;

    const termino = terminoBusquedaActual.toLocaleLowerCase();
    const filtrados = productos.filter(producto => {
        const coincideCategoria = categoriaActiva === 'all' ||
            String(producto.categoria_id) === String(categoriaActiva);
        const coincideTexto = !filtrarTexto || !termino ||
            String(producto.nombre || '').toLocaleLowerCase().includes(termino) ||
            String(producto.categoria_nombre || '').toLocaleLowerCase().includes(termino);
        return coincideCategoria && coincideTexto;
    });
    renderizarProductos(filtrados);
}

async function buscarProductosVenta(termino, solicitud) {
    const resultadosDiv = document.getElementById('resultados-busqueda');
    if (!resultadosDiv || solicitud !== solicitudBusqueda) return;
    resultadosDiv.innerHTML = '<div class="loading-message">Buscando...</div>';
    try {
        const resultados = await window.electronAPI.buscarProductosFTS(termino);
        if (solicitud !== solicitudBusqueda || !resultadosDiv.isConnected) return;
        productosBusquedaFTS = resultados;
        aplicarFiltrosCatalogo(resultados, false);
    } catch (error) {
        if (solicitud !== solicitudBusqueda || !resultadosDiv.isConnected) return;
        console.error('Error en búsqueda FTS5:', error);
        resultadosDiv.innerHTML = '<div class="error-message">Error al buscar productos</div>';
    }
}

function renderizarProductos(productos) {
    const resultadosDiv = document.getElementById('resultados-busqueda');
    if (!resultadosDiv) return;
    productosEncontrados = new Map(productos.map(producto => [String(producto.id), producto]));

    if (!productos.length) {
        resultadosDiv.innerHTML = '<div class="loading-message">No hay productos que coincidan con los filtros.</div>';
        return;
    }

    resultadosDiv.innerHTML = productos.map(producto => {
        const precioLocal = calcularPrecioBs(producto);
        const monedaPrecio = monedaDeProducto(producto, configuracion.moneda_local);
        const precioBloqueado = !producto.usar_calculo_automatico && monedaPrecio !== configuracion.moneda_local;
        const referenciaPrecio = precioBloqueado
            ? `Precio fijo en ${monedaPrecio}; moneda activa ${configuracion.moneda_local}`
            : formatoUsd(precioLocal, monedaPrecio);
        const stock = Number(producto.stock_actual) || 0;
        const stockClass = stock <= (Number(producto.stock_minimo) || 5) ? 'stock-bajo' : 'stock-normal';
        return `
            <button type="button" class="producto-venta-card" data-producto-id="${escaparHTML(producto.id)}">
                <span class="producto-categoria">${escaparHTML(producto.categoria_nombre || 'Sin categoría')}</span>
                <span class="producto-nombre">${escaparHTML(producto.nombre)}</span>
                <span class="producto-precio">${formatoBs(precioLocal, monedaPrecio)}</span>
                <span class="producto-usd">${escaparHTML(referenciaPrecio)}</span>
                <span class="producto-stock ${stockClass}">
                    <i class="fas fa-cubes" aria-hidden="true"></i> Stock: ${stock.toLocaleString('es-VE', { maximumFractionDigits: 2 })} ${escaparHTML(producto.unidad_medida || 'unidad')}
                </span>
            </button>
        `;
    }).join('');
}

// ============================================
// SELECCIÓN DE PRODUCTO (MODAL)
// ============================================
function seleccionarProducto(producto) {
    const stockActual = Number(producto.stock_actual) || 0;
    if (stockActual <= 0) {
        mostrarNotificacion(`No hay existencias de ${producto.nombre}. Registra una compra antes de venderlo.`, 'error');
        return;
    }

    const monedaActiva = configuracion.moneda_local || 'VES';
    const monedaPrecio = monedaDeProducto(producto, monedaActiva);
    if (!producto.usar_calculo_automatico && monedaPrecio !== monedaActiva) {
        mostrarNotificacion(
            `El precio fijo de ${producto.nombre} está expresado en ${monedaPrecio}; ` +
            `la moneda activa es ${monedaActiva}. Revisa el producto antes de venderlo.`,
            'error'
        );
        return;
    }
    const precioBs = calcularPrecioBs(producto);
    const unidad = producto.unidad_medida || 'unidad';
    const unidadSegura = escaparHTML(unidad);

    const contenido = `
        <p>Precio: ${formatoBs(precioBs, monedaActiva)}/${unidadSegura}</p>
        
        <div style="margin-bottom: 15px;">
            <label style="display: block; margin-bottom: 5px;">Modo de ingreso:</label>
            <select id="modo-ingreso" class="form-control">
                <option value="cantidad">Por cantidad (${unidadSegura})</option>
                <option value="monto">Por monto (${monedaActiva})</option>
            </select>
        </div>
        
        <div id="input-cantidad" style="display: block;">
            <div class="form-group">
                <label>Cantidad (${unidadSegura}):</label>
                <input type="number" id="cantidad-venta" step="0.01" min="0.01" value="1" class="form-control">
            </div>
            <div style="margin: 10px 0; text-align: center; font-weight: bold;">
                Total: <span id="total-preview-cantidad">${formatoBs(precioBs, monedaActiva)}</span>
            </div>
        </div>
        
        <div id="input-monto" style="display: none;">
            <div class="form-group">
                <label>Monto (${monedaActiva}):</label>
                <input type="number" id="monto-venta" step="100" min="100" value="${precioBs}" class="form-control">
            </div>
            <div style="margin: 10px 0; text-align: center; font-weight: bold;">
                Equivale a: <span id="cantidad-preview-monto">1 ${unidadSegura}</span>
            </div>
        </div>
        
        <div class="modal-actions">
            <button class="btn btn-secondary" onclick="this.closest('.modal').remove()">Cancelar</button>
            <button class="btn btn-primary" id="btn-agregar-venta">Agregar al carrito</button>
        </div>
    `;

    const modal = crearModal(escaparHTML(producto.nombre), contenido, '400px');

    const modoSelect = document.getElementById('modo-ingreso');
    const divCantidad = document.getElementById('input-cantidad');
    const divMonto = document.getElementById('input-monto');
    const inputCantidad = document.getElementById('cantidad-venta');
    const inputMonto = document.getElementById('monto-venta');
    const totalPreviewCantidad = document.getElementById('total-preview-cantidad');
    const cantidadPreviewMonto = document.getElementById('cantidad-preview-monto');
    const btnAgregar = document.getElementById('btn-agregar-venta');

    modoSelect.addEventListener('change', function() {
        if (this.value === 'cantidad') {
            divCantidad.style.display = 'block';
            divMonto.style.display = 'none';
            actualizarPreviewCantidad();
        } else {
            divCantidad.style.display = 'none';
            divMonto.style.display = 'block';
            actualizarPreviewMonto();
        }
    });

    function actualizarPreviewCantidad() {
        const cant = parseFloat(inputCantidad.value) || 0;
        totalPreviewCantidad.textContent = formatoBs(precioBs * cant, monedaActiva);
    }

    function actualizarPreviewMonto() {
        const monto = parseFloat(inputMonto.value) || 0;
        const cantidadEquivalente = monto / precioBs;
        cantidadPreviewMonto.textContent = cantidadEquivalente.toFixed(3) + ' ' + unidad;
    }

    inputCantidad.addEventListener('input', actualizarPreviewCantidad);
    inputMonto.addEventListener('input', actualizarPreviewMonto);

    btnAgregar.addEventListener('click', function() {
        const modo = modoSelect.value;
        let cantidad, monto, tipoIngreso;

        if (modo === 'cantidad') {
            cantidad = parseFloat(inputCantidad.value);
            if (isNaN(cantidad) || cantidad <= 0) {
                mostrarNotificacion('Cantidad inválida', 'error');
                return;
            }
            monto = precioBs * cantidad;
            tipoIngreso = 'cantidad';
        } else {
            monto = parseFloat(inputMonto.value);
            if (isNaN(monto) || monto <= 0) {
                mostrarNotificacion('Monto inválido', 'error');
                return;
            }
            cantidad = +(monto / precioBs).toFixed(3);
            tipoIngreso = 'monto';
        }

        const cantidadEnCarrito = carritoVentas
            .filter(item => String(item.producto_id) === String(producto.id))
            .reduce((total, item) => total + item.cantidad, 0);
        if (cantidad + cantidadEnCarrito > stockActual) {
            mostrarNotificacion(`Stock insuficiente. Disponible: ${(stockActual - cantidadEnCarrito).toFixed(2)} ${unidad}`, 'error');
            return;
        }

        // Actualizar carrito (inmutable)
        const nuevoCarrito = [
            ...carritoVentas,
            {
                producto_id: producto.id,
                nombre: producto.nombre,
                cantidad,
                unidad,
                precio_unitario: precioBs,
                subtotal: monto,
                tipo_ingreso: tipoIngreso,
                moneda: monedaActiva,
                detalle: tipoIngreso === 'cantidad' 
                    ? `${cantidad.toFixed(3)} ${unidad}`
                    : `${formatoBs(monto, monedaActiva)} (${cantidad.toFixed(3)} ${unidad})`
            }
        ];
        setCarritoVentas(nuevoCarrito);

        modal.remove();
        actualizarCarritoUI();
    });

    inputCantidad.focus();
}

// ============================================
// CARRITO UI
// ============================================
export function actualizarCarritoUI() {
    const container = document.getElementById('carrito-items');
    const totalSpan = document.getElementById('total-venta');
    const referenciaUsd = document.getElementById('total-referencia-usd');

    if (!container) return;

    if (carritoVentas.length === 0) {
        container.innerHTML = '<div class="carrito-vacio"><i class="fas fa-shopping-basket" aria-hidden="true"></i><span>El ticket está vacío. Agrega productos desde el catálogo.</span></div>';
        if (totalSpan) totalSpan.textContent = formatoMoneda(0, configuracion.moneda_local);
        if (referenciaUsd) referenciaUsd.textContent = `≈ ${formatoUSD(0)}`;
        return;
    }

    const monedaCarrito = carritoVentas[0]?.moneda || configuracion.moneda_local;
    let total = 0;
    container.innerHTML = carritoVentas.map((item, index) => {
        total += item.subtotal;
        const monedaItem = item.moneda || monedaCarrito;
        return `
            <article class="carrito-item">
                <div class="carrito-item-info">
                    <strong>${escaparHTML(item.nombre)}</strong>
                    <small>${escaparHTML(item.detalle)}</small>
                </div>
                <div class="carrito-item-cantidad" aria-label="Cantidad">
                    <button type="button" class="btn-qty" data-action="decrease" data-index="${index}" aria-label="Disminuir cantidad de ${escaparHTML(item.nombre)}">−</button>
                    <span>${Number(item.cantidad).toLocaleString('es-VE', { maximumFractionDigits: 3 })}</span>
                    <button type="button" class="btn-qty" data-action="increase" data-index="${index}" aria-label="Aumentar cantidad de ${escaparHTML(item.nombre)}">+</button>
                </div>
                <div class="carrito-item-precio">
                    <strong>${formatoBs(item.subtotal, monedaItem)}</strong>
                    <small>${formatoUsd(item.subtotal, monedaItem)}</small>
                </div>
                <button type="button" class="btn-action-icon btn-eliminar" data-action="remove" data-index="${index}" aria-label="Eliminar ${escaparHTML(item.nombre)}" title="Eliminar producto">
                    <i class="fas fa-trash-alt" aria-hidden="true"></i>
                </button>
            </article>
        `;
    }).join('');

    if (totalSpan) totalSpan.textContent = formatoBs(total, monedaCarrito);
    if (referenciaUsd) referenciaUsd.textContent = formatoUsd(total, monedaCarrito);
}

function setupControlesCarrito() {
    const container = document.getElementById('carrito-items');
    if (!container) return;
    container.addEventListener('click', event => {
        const button = event.target instanceof Element ? event.target.closest('[data-action][data-index]') : null;
        if (!button || !container.contains(button)) return;
        const index = Number(button.dataset.index);
        if (button.dataset.action === 'remove') {
            eliminarItemCarrito(index);
        } else {
            ajustarCantidadCarrito(index, button.dataset.action === 'increase' ? 1 : -1);
        }
    });
}

function eliminarItemCarrito(index) {
    setCarritoVentas(carritoVentas.filter((_, itemIndex) => itemIndex !== index));
    actualizarCarritoUI();
}

async function ajustarCantidadCarrito(index, direccion) {
    const item = carritoVentas[index];
    if (!item) return;

    const cantidadActual = Number(item.cantidad) || 0;
    const paso = direccion > 0
        ? (cantidadActual < 1 ? 0.01 : 1)
        : (cantidadActual > 1 ? 1 : Math.min(0.01, cantidadActual));
    const nuevaCantidad = Number((cantidadActual + direccion * paso).toFixed(3));

    if (nuevaCantidad <= 0) {
        eliminarItemCarrito(index);
        return;
    }

    if (direccion > 0) {
        try {
            const productosActuales = await getProductos();
            if (carritoVentas[index] !== item) return;
            const producto = productosActuales.find(p => String(p.id) === String(item.producto_id));
            const cantidadRestante = (Number(producto?.stock_actual) || 0) -
                carritoVentas.reduce((suma, actual, itemIndex) =>
                    itemIndex !== index && String(actual.producto_id) === String(item.producto_id)
                        ? suma + Number(actual.cantidad)
                        : suma, 0);
            if (!producto || nuevaCantidad > cantidadRestante) {
                mostrarNotificacion(
                    producto
                        ? `Stock insuficiente. Disponible: ${Math.max(0, cantidadRestante).toFixed(2)} ${producto.unidad_medida || item.unidad}`
                        : 'El producto ya no está disponible.',
                    'error'
                );
                return;
            }
        } catch (error) {
            console.error('Error validando stock al ajustar el carrito:', error);
            mostrarNotificacion('No se pudo validar el stock. Inténtalo de nuevo.', 'error');
            return;
        }
    }

    const subtotal = Number((Number(item.precio_unitario) * nuevaCantidad).toFixed(2));
    const detalle = item.tipo_ingreso === 'monto'
        ? `${formatoBs(subtotal, item.moneda || configuracion.moneda_local)} (${nuevaCantidad.toFixed(3)} ${item.unidad})`
        : `${nuevaCantidad.toFixed(3)} ${item.unidad}`;
    setCarritoVentas(carritoVentas.map((actual, itemIndex) =>
        itemIndex === index ? { ...actual, cantidad: nuevaCantidad, subtotal, detalle } : actual
    ));
    actualizarCarritoUI();
}

window.eliminarDelCarrito = function(index) {
    eliminarItemCarrito(index);
};

function renderizarMetodosPago() {
    const container = document.getElementById('metodos-pago');
    if (!container) return;

    const metodos = getPaymentMethods(configuracion.moneda_local);
    if (!isPaymentMethodAvailable(configuracion.moneda_local, metodoPagoSeleccionado)) {
        metodoPagoSeleccionado = metodos[0]?.value || 'efectivo';
    }

    container.innerHTML = metodos.map(metodo => {
        const activo = metodo.value === metodoPagoSeleccionado;
        return `<button type="button" class="btn-pay-method${activo ? ' active' : ''}" data-method="${metodo.value}" aria-pressed="${activo}"><i class="fas ${metodo.icon}" aria-hidden="true"></i><span>${metodo.label}</span></button>`;
    }).join('');
}

document.addEventListener('gestogo:moneda-cambiada', () => {
    // Solo actúa si la vista de ventas está montada en este momento.
    if (document.getElementById('metodos-pago')) {
        renderizarMetodosPago();
    }
});

function setupMetodosPago() {
    const container = document.getElementById('metodos-pago');
    if (!container) return;
    container.addEventListener('click', event => {
        const button = event.target instanceof Element ? event.target.closest('[data-method]') : null;
        if (!button || !container.contains(button)) return;
        const metodo = button.dataset.method;
        if (metodo === 'credito' && !clienteSeleccionado?.id) {
            mostrarNotificacion('Para vender a crédito debes seleccionar un cliente registrado.', 'error');
            return;
        }
        metodoPagoSeleccionado = metodo;
        container.querySelectorAll('.btn-pay-method').forEach(opcion => {
            const activo = opcion === button;
            opcion.classList.toggle('active', activo);
            opcion.setAttribute('aria-pressed', String(activo));
        });
    });
}

function actualizarClienteVentaUI() {
    const label = document.getElementById('label-cliente-venta');
    const identificacion = document.getElementById('identificacion-cliente-venta');
    if (label && clienteSeleccionado) {
        label.textContent = clienteSeleccionado.nombre || 'Consumidor Final';
        label.title = clienteSeleccionado.ci || '';
    }
    if (identificacion && clienteSeleccionado) {
        identificacion.textContent = clienteSeleccionado.ci || 'Sin documento';
    }
}

// ============================================
// FINALIZAR VENTA
// ============================================
function setupFinalizarVenta() {
    const btnFinalizar = document.getElementById('finalizar-venta');
    if (!btnFinalizar) return;

    btnFinalizar.addEventListener('click', async () => {
        if (!clienteSeleccionado) {
            return mostrarNotificacion('Tienes que asignarle un cliente a la venta primero.', 'error');
        }
        if (carritoVentas.length === 0) {
            mostrarNotificacion('❌ El carrito está vacío', 'error');
            return;
        }

        const monedaActiva = configuracion.moneda_local || 'VES';
        const itemDeOtraMoneda = carritoVentas.find(item =>
            (item.moneda || monedaActiva) !== monedaActiva
        );
        if (itemDeOtraMoneda) {
            mostrarNotificacion(
                `El carrito tiene precios en ${itemDeOtraMoneda.moneda} y la moneda activa es ${monedaActiva}. ` +
                'Vacía el carrito o vuelve a agregar los productos antes de registrar la venta.',
                'error'
            );
            return;
        }

        const metodoPago = metodoPagoSeleccionado;
        if (metodoPago === 'credito' && !clienteSeleccionado.id) {
            return mostrarNotificacion('¡ATENCION! Para vender a crédito tienes que asignar a un cliente registrado, no puedes fiarle al Consumidor Final.', 'error');
        }

        const total = carritoVentas.reduce((sum, item) => sum + item.subtotal, 0);

        const resumen = carritoVentas.map(item =>
            `${item.nombre} - ${item.detalle} = ${formatoBs(item.subtotal, item.moneda || configuracion.moneda_local)}`
        ).join('\n');

        if (!confirm(`¿Registrar venta?\n\n${resumen}\n\nTOTAL: ${formatoBs(total, configuracion.moneda_local)}\nMétodo: ${paymentMethodLabel(metodoPago)}`)) {
            return;
        }

        btnFinalizar.disabled = true;
        try {
            const productosActuales = await getProductos();
            const cantidadesPorProducto = new Map();
            for (const item of carritoVentas) {
                const clave = String(item.producto_id);
                cantidadesPorProducto.set(clave, (cantidadesPorProducto.get(clave) || 0) + item.cantidad);
            }

            for (const [productoId, cantidad] of cantidadesPorProducto) {
                const producto = productosActuales.find(p => String(p.id) === productoId);
                const stockActual = Number(producto?.stock_actual) || 0;
                if (!producto || stockActual < cantidad) {
                    mostrarNotificacion(
                        producto
                            ? `❌ Stock insuficiente para ${producto.nombre}. Disponible: ${stockActual.toFixed(2)} ${producto.unidad_medida || ''}`
                            : '❌ Un producto del carrito ya no está disponible.',
                        'error'
                    );
                    return;
                }
            }

            const resultado = await registrarVenta({
                items: carritoVentas.map(item => ({
                    producto_id: item.producto_id,
                    cantidad: item.cantidad,
                    precio_unitario: item.precio_unitario,
                    subtotal: item.subtotal,
                    tipo_ingreso: item.tipo_ingreso || null,
                    unidad: item.unidad
                })),
                total,
                metodoPago,
                clienteId: clienteSeleccionado.id
            });

            if (resultado.success) {
                mostrarNotificacion('✅ Venta registrada exitosamente');
                setCarritoVentas([]);
                actualizarCarritoUI();

                document.getElementById('buscador-ventas').value = '';
                terminoBusquedaActual = '';
                productosBusquedaFTS = null;
                solicitudBusqueda++;
                clearTimeout(timeoutIdBusqueda);
                await cargarCatalogoInicial();

                const activePage = document.querySelector('.nav-item.active')?.getAttribute('data-page');
                if (activePage === 'dashboard') {
                    const { loadDashboard } = await import('./dashboard.js');
                    await loadDashboard();
                }
            }
        } catch (error) {
            console.error('Error registrando venta:', error);
            mostrarNotificacion(
                error.message === 'Stock insuficiente para completar la venta'
                    ? error.message
                    : '❌ Error al registrar la venta',
                'error'
            );
        } finally {
            btnFinalizar.disabled = false;
        }
    });
}
// ============================================
// MODAL DE SELECCIÓN DE CLIENTE
// ============================================
async function abrirModalClientes() {
    let clientes;
    try {
        clientes = await getClientes() || [];
    } catch (error) {
        console.error('Error cargando clientes para la venta:', error);
        mostrarNotificacion('No se pudo cargar la lista de clientes.', 'error');
        return;
    }

    const contenido = `
        <div class="selector-cliente-container">
            <p>Selecciona el cliente de esta venta o conserva Consumidor Final:</p>
            <select id="select-modal-cliente" class="form-control ventas-select-cliente">
                <option value="">-- Elige un cliente --</option>
                <option value="cf" ${!clienteSeleccionado?.id ? 'selected' : ''}>Consumidor Final</option>
                ${clientes.map(c => `<option value="${escaparHTML(c.id)}" ${String(clienteSeleccionado?.id) === String(c.id) ? 'selected' : ''}>${escaparHTML(c.nombre)} (${escaparHTML(c.ci || 'S/C')})</option>`).join('')}
            </select>
            <div class="modal-actions">
                <button id="btn-nuevo-cliente-modal" class="btn btn-secondary"><i class="fas fa-user-plus" aria-hidden="true"></i> Gestionar clientes</button>
                <button id="btn-confirmar-cliente" class="btn btn-primary">Confirmar</button>
            </div>
        </div>
    `;

    const modal = crearModal("Asignar Cliente", contenido, "400px");

    // Lógica del botón confirmar
    document.getElementById('btn-confirmar-cliente').onclick = () => {
        const val = document.getElementById('select-modal-cliente').value;
        if (!val) return mostrarNotificacion('Selecciona un cliente o Consumidor Final.', 'error');

        if (val === 'cf') {
            setClienteSeleccionado({ id: null, nombre: 'Consumidor Final', ci: 'V-00000000' });
        } else {
            const cliente = clientes.find(c => String(c.id) === val);
            if (cliente) {
                setClienteSeleccionado(cliente);
            } else {
                mostrarNotificacion('El cliente seleccionado ya no está disponible.', 'error');
                return;
            }
        }
        actualizarClienteVentaUI();
        if (!clienteSeleccionado.id && metodoPagoSeleccionado === 'credito') {
            metodoPagoSeleccionado = 'efectivo';
            const creditoButton = document.querySelector('.btn-pay-method[data-method="credito"]');
            creditoButton?.classList.remove('active');
            creditoButton?.setAttribute('aria-pressed', 'false');
            const efectivoButton = document.querySelector('.btn-pay-method[data-method="efectivo"]');
            efectivoButton?.classList.add('active');
            efectivoButton?.setAttribute('aria-pressed', 'true');
        }
        modal.remove();
    };

    // Lógica por si quieres registrar uno nuevo
    document.getElementById('btn-nuevo-cliente-modal').onclick = () => {
        modal.remove();
        document.querySelector('[data-page="clientes"]').click();
    };
}
