// productos.js - Funciones para la gestión de productos

import { productos, categorias, configuracion, setProductos, calcularPrecioBs } from './state.js';
import { formatoMoneda, formatoUSD, monedaDeProducto } from './currency.js';
import { getProductos, addProducto, buscarProductosFiltros, updateProducto, deleteProducto, getProveedores } from './database.js';
import { crearModal, cerrarTodosLosModales, mostrarNotificacion } from './ui.js';

function escapeHtml(valor) {
    return String(valor ?? '').replace(/[&<>"']/g, caracter => ({
        '&': '&amp;',
        '<': '&lt;',
        '>': '&gt;',
        '"': '&quot;',
        "'": '&#39;'
    })[caracter]);
}

// ============================================
// CARGA INICIAL
// ============================================
export async function loadProductos() {
    const content = document.getElementById('page-content');
    if (!content) return;

    let paginaActual = 1;
    const POR_PAGINA = 30;
    let filtrosActuales = {};



    // Filtros y catálogo de productos
    content.innerHTML = `
        <section class="productos-page">
            <header class="productos-page-header">
                <div>
                    <p class="productos-eyebrow">INVENTARIO</p>
                    <h2>Gestión de Productos</h2>
                    <p class="productos-page-description">Administra tus productos, precios y existencias.</p>
                </div>
                <button class="btn btn-primary" id="btn-nuevo-producto">
                    <i class="fas fa-plus" aria-hidden="true"></i> Nuevo Producto
                </button>
            </header>

            <section class="productos-filtros-card" aria-label="Filtros de productos">
                <div class="productos-filtros-heading">
                    <div>
                        <h3>Buscar y filtrar</h3>
                        <p>Combina los campos para encontrar productos específicos.</p>
                    </div>
                    <i class="fas fa-sliders-h" aria-hidden="true"></i>
                </div>
                <div class="productos-filtros-grid">
                    <div class="productos-filtro-field">
                        <label for="filtro-nombre">Nombre</label>
                        <input type="text" id="filtro-nombre" class="form-control" placeholder="Buscar por nombre">
                    </div>
                    <div class="productos-filtro-field">
                        <label for="filtro-categoria">Categoría</label>
                        <select id="filtro-categoria" class="form-control">
                            <option value="">Todas las categorías</option>
                            ${categorias.map(c => `<option value="${c.id}">${escapeHtml(c.nombre)}</option>`).join('')}
                        </select>
                    </div>
                    <div class="productos-filtro-field">
                        <label for="filtro-marca">Marca</label>
                        <input type="text" id="filtro-marca" class="form-control" placeholder="Buscar por marca">
                    </div>
                    <div class="productos-filtro-field">
                        <label for="filtro-proveedor">Proveedor</label>
                        <select id="filtro-proveedor" class="form-control">
                            <option value="">Todos los proveedores</option>
                            ${await cargarOpcionesProveedores()}
                        </select>
                    </div>
                    <div class="productos-filtro-field productos-precio-rango">
                        <label>Rango de precio (${configuracion.moneda_local || 'VES'})</label>
                        <div>
                            <input type="number" id="filtro-precio-min" class="form-control" placeholder="Mínimo" step="1">
                            <input type="number" id="filtro-precio-max" class="form-control" placeholder="Máximo" step="1">
                        </div>
                    </div>
                </div>
                <div class="productos-filtros-actions">
                    <button class="btn btn-primary" id="btn-buscar-productos">
                        <i class="fas fa-search" aria-hidden="true"></i> Buscar
                    </button>
                    <button class="btn btn-secondary" id="btn-limpiar-filtros">
                        <i class="fas fa-eraser" aria-hidden="true"></i> Limpiar filtros
                    </button>
                </div>
            </section>

            <div class="productos-catalogo-heading">
                <h3>Catálogo</h3>
                <div id="paginador-productos" class="productos-paginador"></div>
            </div>
            <div id="productos-grid" class="productos-grid" aria-live="polite">
                <div class="productos-empty-state">Cargando productos...</div>
            </div>
        </section>
    `;

    // Función auxiliar para cargar opciones de proveedores
    async function cargarOpcionesProveedores() {
        try {
            const proveedores = await getProveedores();
            return proveedores.map(p => `<option value="${p.id}">${escapeHtml(p.nombre_empresa)}</option>`).join('');
        } catch { return ''; }
    }

    // Función para cargar productos con filtros
    async function cargarProductosFiltrados(pagina = 1) {
    paginaActual = pagina;
    const minValue = document.getElementById('filtro-precio-min').value;
    const maxValue = document.getElementById('filtro-precio-max').value;

    filtrosActuales = {
        nombre: document.getElementById('filtro-nombre').value,
        categoria_id: document.getElementById('filtro-categoria').value,
        marca: document.getElementById('filtro-marca').value,
        proveedor_id: document.getElementById('filtro-proveedor').value,
        precio_min_bs: minValue === '' ? undefined : parseFloat(minValue),
        precio_max_bs: maxValue === '' ? undefined : parseFloat(maxValue),
        limit: POR_PAGINA,
        offset: (pagina - 1) * POR_PAGINA
    };

    const resultado = await buscarProductosFiltros(filtrosActuales);
    const productos = resultado.productos;
    const total = resultado.total;

    const catalogo = document.getElementById('productos-grid');
    if (!productos || productos.length === 0) {
        catalogo.innerHTML = `
            <div class="productos-empty-state">
                <i class="fas fa-box-open" aria-hidden="true"></i>
                <strong>No se encontraron productos</strong>
                <span>Prueba cambiando o limpiando los filtros.</span>
            </div>
        `;
        document.getElementById('paginador-productos').innerHTML = '';
        return;
    }

    catalogo.innerHTML = productos.map(p => {
        const stockActual = Number(p.stock_actual) || 0;
        const stockMinimo = Number(p.stock_minimo) || 5;
        const stockBajo = stockActual <= stockMinimo;
        const precioLocal = calcularPrecioBs(p);
        const esAuto = Boolean(p.usar_calculo_automatico);
        const monedaPrecio = monedaDeProducto(p, configuracion.moneda_local);
        const tasa = Number(configuracion.tasa_bcv) || 1;
        const precioUsd = esAuto ? precioLocal / tasa : null;
        const monedaDistinta = !esAuto && monedaPrecio !== configuracion.moneda_local;
        const estadoStock = stockActual === 0
            ? 'Sin stock'
            : stockBajo ? 'Stock bajo' : 'Normal';
        const estadoClase = stockActual === 0
            ? 'sin-stock'
            : stockBajo ? 'bajo' : 'normal';
        return `
            <article class="producto-admin-card" data-producto-id="${escapeHtml(p.id)}"
                     tabindex="0" aria-label="Abrir edición de ${escapeHtml(p.nombre)}">
                <div class="producto-admin-card-top">
                    <span class="producto-admin-categoria">${escapeHtml(p.categoria_nombre || 'Sin categoría')}</span>
                    <span class="producto-admin-stock estado-${estadoClase}">
                        <span class="producto-admin-stock-dot" aria-hidden="true"></span>${estadoStock}
                    </span>
                </div>
                <h4 class="producto-admin-nombre">${escapeHtml(p.nombre)}</h4>
                <div class="producto-admin-precio">
                    <strong>${formatoMoneda(precioLocal, monedaPrecio)}</strong>
                    ${esAuto
                        ? `<span>≈ ${formatoUSD(precioUsd)}</span>`
                        : `<span>Precio fijo${monedaDistinta ? ` · revisar: moneda activa ${configuracion.moneda_local}` : ''}</span>`}
                </div>
                <div class="producto-admin-stock-info">
                    <span><i class="fas fa-cubes" aria-hidden="true"></i> Stock actual</span>
                    <strong>${stockActual.toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${escapeHtml(p.unidad_medida || 'unidad')}</strong>
                    <span>Stock mínimo</span>
                    <strong>${stockMinimo.toLocaleString('es-VE', { maximumFractionDigits: 2 })} ${escapeHtml(p.unidad_medida || 'unidad')}</strong>
                </div>
                <dl class="producto-admin-detalles">
                    <div><dt>Marca</dt><dd>${escapeHtml(p.marca || '-')}</dd></div>
                    <div><dt>Proveedor</dt><dd>${escapeHtml(p.nombre_proveedor || '-')}</dd></div>
                    <div><dt>Vencimiento</dt><dd>${p.fecha_vencimiento ? escapeHtml(new Date(p.fecha_vencimiento).toLocaleDateString()) : '-'}</dd></div>
                </dl>
                <div class="producto-admin-acciones">
                    <button type="button" class="btn btn-secondary btn-product-edit" data-id="${escapeHtml(p.id)}" aria-label="Editar ${escapeHtml(p.nombre)}">
                        <i class="fas fa-edit" aria-hidden="true"></i> Editar
                    </button>
                    <button type="button" class="btn btn-danger-soft btn-product-delete" data-id="${escapeHtml(p.id)}" aria-label="Eliminar ${escapeHtml(p.nombre)}">
                        <i class="fas fa-trash" aria-hidden="true"></i> Eliminar
                    </button>
                </div>
            </article>
        `;
    }).join('');

    catalogo.querySelectorAll('.producto-admin-card').forEach(card => {
        const abrirEdicion = () => {
            const producto = productos.find(p => String(p.id) === card.dataset.productoId);
            if (producto) mostrarFormularioProducto(producto);
        };
        card.addEventListener('click', event => {
            if (event.target.closest('button')) return;
            abrirEdicion();
        });
        card.addEventListener('keydown', event => {
            if ((event.key === 'Enter' || event.key === ' ') && event.target === card) {
                event.preventDefault();
                abrirEdicion();
            }
        });
    });

    catalogo.querySelectorAll('.btn-product-edit').forEach(btn => {
        btn.addEventListener('click', (e) => {
            const id = btn.getAttribute('data-id');
            const producto = productos.find(p => String(p.id) === id);
            if (producto) mostrarFormularioProducto(producto);
        });
    });
    catalogo.querySelectorAll('.btn-product-delete').forEach(btn => {
        btn.addEventListener('click', async (e) => {
            const id = btn.getAttribute('data-id');
            if (confirm('¿Eliminar producto?')) {
                await deleteProducto(parseInt(id));
                mostrarNotificacion('Producto eliminado');
                cargarProductosFiltrados(paginaActual);
            }
        });
    });

    // Renderizar paginación
    const totalPaginas = Math.ceil(total / POR_PAGINA);
    const paginadorDiv = document.getElementById('paginador-productos');
    if (!paginadorDiv) return;
    if (totalPaginas <= 1) {
        paginadorDiv.innerHTML = '';
        return;
    }
    let paginadorHtml = `<div class="pagination">`;
    // Botón anterior
    if (paginaActual > 1) {
        paginadorHtml += `<button class="btn-pagina" data-pagina="${paginaActual - 1}">« Anterior</button>`;
    }
    // Números de página (mostrar máximo 5)
    let inicio = Math.max(1, paginaActual - 2);
    let fin = Math.min(totalPaginas, inicio + 4);
    if (fin - inicio < 4 && inicio > 1) inicio = Math.max(1, fin - 4);
    for (let i = inicio; i <= fin; i++) {
        paginadorHtml += `<button class="btn-pagina ${i === paginaActual ? 'active' : ''}" data-pagina="${i}">${i}</button>`;
    }
    // Botón siguiente
    if (paginaActual < totalPaginas) {
        paginadorHtml += `<button class="btn-pagina" data-pagina="${paginaActual + 1}">Siguiente »</button>`;
    }
    paginadorHtml += `</div>`;
    paginadorDiv.innerHTML = paginadorHtml;

    // Agregar eventos a los botones de página
    paginadorDiv.querySelectorAll('.btn-pagina').forEach(btn => {
        btn.addEventListener('click', () => {
            const pagina = parseInt(btn.dataset.pagina);
            if (!isNaN(pagina)) cargarProductosFiltrados(pagina);
        });
    });
}

    // Eventos
    document.getElementById('btn-buscar-productos').addEventListener('click', () => cargarProductosFiltrados(1));
    document.getElementById('btn-limpiar-filtros').addEventListener('click', () => {
        document.getElementById('filtro-nombre').value = '';
        document.getElementById('filtro-categoria').value = '';
        document.getElementById('filtro-marca').value = '';
        document.getElementById('filtro-proveedor').value = '';
        document.getElementById('filtro-precio-min').value = '';
        document.getElementById('filtro-precio-max').value = '';
        cargarProductosFiltrados(1);
    });
    document.getElementById('btn-nuevo-producto').addEventListener('click', () => mostrarFormularioProducto());


    const resultado = await buscarProductosFiltros(filtrosActuales);

    // Carga inicial
    await cargarProductosFiltrados(1);
}

// ============================================
// FORMULARIO DE PRODUCTO (con nuevos campos)
// ============================================
export async function mostrarFormularioProducto(producto = null) {
    cerrarTodosLosModales();
    
    const isEdit = !!producto;
    const categoriasOptions = categorias.map(c => 
        `<option value="${c.id}" ${producto?.categoria_id == c.id ? 'selected' : ''}>
            ${c.icono || '📦'} ${c.nombre}
        </option>`
    ).join('');
    
    // Obtener proveedores para el select
    let proveedores = [];
    try {
        proveedores = await getProveedores();
    } catch (error) {
        console.error('Error cargando proveedores:', error);
    }
    const proveedoresOptions = proveedores.map(p => 
        `<option value="${p.id}" ${producto?.proveedor_id == p.id ? 'selected' : ''}>
            ${p.nombre_empresa}
        </option>`
    ).join('');

    const monedaFijo = producto?.precio_manual_moneda || configuracion.moneda_local || 'VES';
    
    const contenido = `
        <div class="form-group">
            <label>Nombre *</label>
            <input type="text" id="producto-nombre" value="${producto?.nombre || ''}" 
                   class="form-control" placeholder="Ej: Pan Canilla" autofocus>
        </div>
        
        <div class="form-group">
            <label>Categoría</label>
            <select id="producto-categoria" class="form-control">
                <option value="">-- Seleccionar --</option>
                ${categoriasOptions}
            </select>
        </div>
        
        <div class="form-group">
            <label>Marca</label>
            <input type="text" id="producto-marca" value="${producto?.marca || ''}" 
                   class="form-control" placeholder="Ej: Polar">
        </div>
        
        <div class="form-group">
            <label>Proveedor (opcional)</label>
            <select id="producto-proveedor" class="form-control">
                <option value="">-- Seleccionar proveedor --</option>
                ${proveedoresOptions}
            </select>
            <small><a href="#" id="link-nuevo-proveedor-form">+ Agregar nuevo proveedor</a></small>
        </div>
        
        <div class="form-group">
            <label>Fecha de vencimiento</label>
            <input type="date" id="producto-fecha-venc" value="${producto?.fecha_vencimiento || ''}" 
                   class="form-control">
        </div>
        
        <div class="form-group">
            <label>Unidad de medida</label>
            <select id="producto-unidad" class="form-control">
                <option value="unidad" ${producto?.unidad_medida === 'unidad' ? 'selected' : ''}>Unidad</option>
                <option value="kg" ${producto?.unidad_medida === 'kg' ? 'selected' : ''}>Kilogramo (kg)</option>
                <option value="g" ${producto?.unidad_medida === 'g' ? 'selected' : ''}>Gramo (g)</option>
                <option value="l" ${producto?.unidad_medida === 'l' ? 'selected' : ''}>Litro (l)</option>
                <option value="ml" ${producto?.unidad_medida === 'ml' ? 'selected' : ''}>Mililitro (ml)</option>
            </select>
        </div>
        
        <div class="form-group">
            <label>Tipo de precio</label>
            <select id="producto-tipo" class="form-control">
                <option value="auto" ${(!producto || producto.usar_calculo_automatico) ? 'selected' : ''}>
                    Automático (USD + Margen)
                </option>
                <option value="fijo" ${(producto && !producto.usar_calculo_automatico) ? 'selected' : ''}>
                    Precio fijo en moneda local
                </option>
            </select>
        </div>
        
        <div id="auto-fields" style="display:${(!producto || producto.usar_calculo_automatico) ? 'block' : 'none'};">
            <div class="form-group">
                <label>Precio base (USD)</label>
                <input type="number" id="producto-precio-usd" step="0.01" min="0" 
                       value="${producto?.precio_base_usd || ''}" class="form-control" placeholder="0.00">
            </div>
            <div class="form-group">
                <label>Margen (%)</label>
                <input type="number" id="producto-margen" min="0" max="1000" 
                       value="${producto?.margen_sugerido || 30}" class="form-control">
            </div>
            <div class="preview-price" id="preview-auto" style="padding:10px; border-radius:4px;">
                Precio estimado: <strong>0</strong>
            </div>
        </div>
        
        <div id="fijo-fields" style="display:${(producto && !producto.usar_calculo_automatico) ? 'block' : 'none'};">
            <div class="form-group">
                <label>Precio fijo</label>
                <div style="display:flex; gap:8px;">
                    <input type="number" id="producto-precio-fijo" min="0" 
                           value="${producto?.precio_manual_bs || ''}" class="form-control" placeholder="0">
                    <select id="producto-precio-fijo-moneda" class="form-control" style="max-width:110px;">
                        <option value="VES" ${monedaFijo === 'VES' ? 'selected' : ''}>VES</option>
                        <option value="ARS" ${monedaFijo === 'ARS' ? 'selected' : ''}>ARS</option>
                    </select>
                </div>
                <small>El producto solo se podrá vender cuando la moneda activa coincida con esta.</small>
            </div>
        </div>
        
        <div class="form-row">
            <div class="form-group">
                <label>Stock mínimo</label>
                <input type="number" id="producto-stock-min" min="0" step="0.01"
                       value="${producto?.stock_minimo || 5}" class="form-control">
            </div>
            <div class="form-group">
                <label>Stock actual</label>
                <input type="number" id="producto-stock-actual" min="0" step="0.01"
                       value="${producto?.stock_actual || 0}" class="form-control">
            </div>
        </div>
        
        <div class="modal-actions">
            <button class="btn btn-secondary" id="btn-cancelar">Cancelar</button>
            <button class="btn btn-primary" id="guardar-producto">
                ${isEdit ? 'Actualizar' : 'Guardar'}
            </button>
        </div>
    `;
    
    const modal = crearModal(isEdit ? '✏️ Editar Producto' : '➕ Nuevo Producto', contenido);
    
    // Evento para abrir modal de nuevo proveedor (opcional)
    document.getElementById('link-nuevo-proveedor-form')?.addEventListener('click', async (e) => {
        e.preventDefault();
        // Llamamos a la función que crea un proveedor (reutilizamos la misma lógica de compras.js)
        // Para no duplicar código, puedes mostrar un modal simple similar al de compras.
        // Por simplicidad, te sugiero que el usuario cree el proveedor desde el módulo de compras.
        mostrarNotificacion('Puede agregar proveedores desde el módulo de Compras', 'info');
    });
    
    // Preview de precio
    const updatePreview = () => {
        if (document.getElementById('producto-tipo').value !== 'auto') return;
        const usd = parseFloat(document.getElementById('producto-precio-usd').value) || 0;
        const margen = parseFloat(document.getElementById('producto-margen').value) || 30;
        const precio = calcularPrecioBs({
            usar_calculo_automatico: 1,
            precio_base_usd: usd,
            margen_sugerido: margen
        });
        document.getElementById('preview-auto').innerHTML = 
            `Precio estimado: <strong>${formatoMoneda(precio, configuracion.moneda_local)}</strong> (tasa: ${Number(configuracion.tasa_bcv) || 0} ${configuracion.moneda_local}/USD)`;
    };
    
    document.getElementById('producto-tipo').addEventListener('change', (e) => {
        const isAuto = e.target.value === 'auto';
        document.getElementById('auto-fields').style.display = isAuto ? 'block' : 'none';
        document.getElementById('fijo-fields').style.display = isAuto ? 'none' : 'block';
        if (isAuto) updatePreview();
    });
    
    document.getElementById('producto-precio-usd')?.addEventListener('input', updatePreview);
    document.getElementById('producto-margen')?.addEventListener('input', updatePreview);
    
    document.getElementById('btn-cancelar').addEventListener('click', () => modal.remove());
    
    document.getElementById('guardar-producto').addEventListener('click', async () => {
        const nombre = document.getElementById('producto-nombre').value.trim();
        if (!nombre) {
            mostrarNotificacion('⚠️ El nombre es obligatorio', 'error');
            return;
        }
        
        const tipo = document.getElementById('producto-tipo').value;
        const unidad = document.getElementById('producto-unidad').value;
        const marca = document.getElementById('producto-marca').value.trim() || null;
        const proveedor_id = document.getElementById('producto-proveedor').value || null;
        const fecha_vencimiento = document.getElementById('producto-fecha-venc').value || null;
        
        const productoData = {
            nombre,
            categoria_id: document.getElementById('producto-categoria').value || null,
            unidad_medida: unidad,
            stock_minimo: parseFloat(document.getElementById('producto-stock-min').value) || 5,
            stock_actual: parseFloat(document.getElementById('producto-stock-actual').value) || 0,
            usar_calculo_automatico: tipo === 'auto' ? 1 : 0,
            marca,
            proveedor_id: proveedor_id ? parseInt(proveedor_id) : null,
            fecha_vencimiento
        };
        
        if (tipo === 'auto') {
            const precioUSD = parseFloat(document.getElementById('producto-precio-usd').value);
            if (isNaN(precioUSD) || precioUSD <= 0) {
                mostrarNotificacion('⚠️ Ingrese un precio USD válido', 'error');
                return;
            }
            productoData.precio_base_usd = precioUSD;
            productoData.margen_sugerido = parseInt(document.getElementById('producto-margen').value) || 30;
            productoData.precio_manual_bs = null;
            productoData.precio_manual_moneda = null;
        } else {
            const precioFijo = parseFloat(document.getElementById('producto-precio-fijo').value);
            const monedaFijoSeleccionada = document.getElementById('producto-precio-fijo-moneda').value;
            if (isNaN(precioFijo) || precioFijo <= 0) {
                mostrarNotificacion('⚠️ Ingrese un precio fijo válido', 'error');
                return;
            }
            if (monedaFijoSeleccionada !== 'VES' && monedaFijoSeleccionada !== 'ARS') {
                mostrarNotificacion('⚠️ Seleccione una moneda válida para el precio fijo', 'error');
                return;
            }
            productoData.precio_manual_bs = precioFijo;
            productoData.precio_manual_moneda = monedaFijoSeleccionada;
            productoData.precio_base_usd = null;
            productoData.margen_sugerido = null;
        }
        
        try {
            if (isEdit) {
                await updateProducto(producto.id, productoData);
                mostrarNotificacion('✅ Producto actualizado');
            } else {
                await addProducto(productoData);
                mostrarNotificacion('✅ Producto creado');
            }
            
            modal.remove();
            document.body.focus();   
            //await cargarProductos();
            
            const activePage = document.querySelector('.nav-item.active').getAttribute('data-page');
            if (activePage === 'productos') {
                loadProductos();
            } else if (activePage === 'dashboard') {
                const { loadDashboard } = await import('./dashboard.js');
                loadDashboard();
            }
            
        } catch (error) {
            console.error(error);
            const mensaje = (error && (error.message || String(error))) || 'Error al guardar';
            mostrarNotificacion('❌ ' + mensaje, 'error');
        }
    });
    
    updatePreview();
}