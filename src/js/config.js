// config.js - Módulo de configuración (UNIFICADO)

import { configuracion, setConfiguracion } from './state.js';
import { getConfiguracion, updateTasaBCV, updateConfig, getVersions, getTrialStatus } from './database.js';
import { mostrarNotificacion } from './ui.js';

export async function loadConfig() {
    const content = document.getElementById('page-content');
    if (!content) return;

    const rolActual = localStorage.getItem('rol') || 'usuario';
    const esAdmin = rolActual === 'admin';
    if (!esAdmin) {
        content.innerHTML = `
            <div class="config-page">
                <header class="config-page-header">
                    <div class="config-heading-icon" aria-hidden="true"><i class="fas fa-cog"></i></div>
                    <div>
                        <h2>Configuración</h2>
                        <p>Preferencias y administración del sistema</p>
                    </div>
                </header>
                <section class="config-card config-access-message">
                    <i class="fas fa-lock" aria-hidden="true"></i>
                    <div>
                        <h3>Acceso restringido</h3>
                        <p>La configuración está disponible únicamente para el administrador.</p>
                    </div>
                </section>
                <footer class="config-footer">
                    <button class="btn btn-secondary" id="btn-cerrar-sesion">
                        <i class="fas fa-sign-out-alt" aria-hidden="true"></i> Cerrar Sesión
                    </button>
                </footer>
            </div>
        `;
        document.getElementById('btn-cerrar-sesion').addEventListener('click', cerrarSesion);
        return;
    }

    const config = await getConfiguracion();
    const nombreNegocio = config.nombre_negocio || 'Mi Negocio';
    const rif = config.rif || '';
    const pagoMovilInfo = config.pago_movil_info || '';
    const tema = config.tema || 'claro';
    const colorPrimario = config.color_primario || '#2563eb';
    const backups = await obtenerListaBackups();
    const versions = await getVersions();
    const trial = await getTrialStatus();
    const trialLabels = {
        active: 'Activa',
        expired: 'Vencida',
        tampered: 'Integridad no válida',
        unlocked: 'Licencia activada'
    };
    const trialStatusClass = {
        active: 'active',
        expired: 'expired',
        tampered: 'tampered',
        unlocked: 'unlocked'
    }[trial.estado] || 'unknown';
    const trialExpiry = trial.venceEn ? new Date(trial.venceEn).toLocaleString() : 'No disponible';
    const machineId = trial.machineId || '';

    content.innerHTML = `
        <div class="config-page">
            <header class="config-page-header">
                <div class="config-heading-icon" aria-hidden="true"><i class="fas fa-cog"></i></div>
                <div>
                    <h2>Configuración del Sistema</h2>
                    <p>Administra los datos, la apariencia y la seguridad del negocio.</p>
                </div>
            </header>

            <section class="config-grid-top" aria-label="Datos del negocio y apariencia">
                <article class="config-card">
                    <header class="config-card-header">
                        <span class="config-card-icon" aria-hidden="true"><i class="fas fa-store"></i></span>
                        <div>
                            <h3>Datos del Negocio</h3>
                            <p>Información que identifica tu comercio.</p>
                        </div>
                    </header>
                    <div class="config-fields">
                        <div class="form-group">
                            <label for="config-nombre">Nombre del negocio</label>
                            <input type="text" id="config-nombre" class="form-control" value="${escapeHtml(nombreNegocio)}">
                        </div>
                        <div class="form-group">
                            <label for="config-rif">RIF</label>
                            <input type="text" id="config-rif" class="form-control" value="${escapeHtml(rif)}">
                        </div>
                        <div class="form-group">
                            <label for="config-pago-movil">Información de Pago Móvil</label>
                            <textarea id="config-pago-movil" class="form-control" rows="3" aria-describedby="ayuda-pago-movil">${escapeHtml(pagoMovilInfo)}</textarea>
                            <small class="config-help" id="ayuda-pago-movil">Incluye teléfono, banco y cuenta para facilitar el cobro. Ejemplo: 0414-1234567, Banco Mercantil, cuenta 000123456.</small>
                        </div>
                    </div>
                    <button class="btn btn-primary" id="btn-guardar-negocio">
                        <i class="fas fa-save" aria-hidden="true"></i> Guardar Datos del Negocio
                    </button>
                </article>

                <article class="config-card">
                    <header class="config-card-header">
                        <span class="config-card-icon" aria-hidden="true"><i class="fas fa-palette"></i></span>
                        <div>
                            <h3>Apariencia</h3>
                            <p>El tema y el color se aplican globalmente.</p>
                        </div>
                    </header>
                    <div class="config-fields">
                        <div class="form-group">
                            <label for="config-tema">Tema de la aplicación</label>
                            <select id="config-tema" class="form-control">
                                <option value="claro" ${tema === 'claro' ? 'selected' : ''}>Claro</option>
                                <option value="oscuro" ${tema === 'oscuro' ? 'selected' : ''}>Oscuro</option>
                            </select>
                        </div>
                        <div class="form-group">
                            <label for="config-color-primario">Color principal</label>
                            <div class="config-color-control">
                                <input type="color" id="config-color-primario" class="config-color-input" value="${escapeHtml(colorPrimario)}">
                                <output id="config-color-value" for="config-color-primario">${escapeHtml(String(colorPrimario).toUpperCase())}</output>
                            </div>
                            <small class="config-help">Se usa en botones principales y acentos de toda la aplicación.</small>
                        </div>
                    </div>
                    <button class="btn btn-primary" id="btn-guardar-apariencia">
                        <i class="fas fa-check" aria-hidden="true"></i> Guardar Apariencia
                    </button>
                </article>
            </section>

            <section class="config-card config-trial-card" aria-labelledby="config-trial-title">
                <header class="config-card-header">
                    <span class="config-card-icon config-trial-icon" aria-hidden="true"><i class="fas fa-hourglass-half"></i></span>
                    <div>
                        <h3 id="config-trial-title">Período de Prueba</h3>
                        <p>Estado de activación de esta instalación.</p>
                    </div>
                    <span class="config-trial-status status-${trialStatusClass}">${escapeHtml(trialLabels[trial.estado] || trial.estado || 'No disponible')}</span>
                </header>
                <dl class="config-trial-details">
                    <div>
                        <dt>Días restantes</dt>
                        <dd>${Number(trial.diasRestantes) || 0}</dd>
                    </div>
                    <div>
                        <dt>Fecha y hora de vencimiento</dt>
                        <dd>${escapeHtml(trialExpiry)}</dd>
                    </div>
                    <div class="config-machine-id">
                        <dt>Identificador de instalación</dt>
                        <dd>
                            <code>${escapeHtml(machineId || 'No disponible')}</code>
                            <button type="button" class="btn btn-secondary btn-copy-id" id="btn-copiar-machine-id"
                                    data-machine-id="${escapeHtml(machineId)}" ${machineId ? '' : 'disabled'}>
                                <i class="fas fa-copy" aria-hidden="true"></i> Copiar ID
                            </button>
                        </dd>
                    </div>
                </dl>
            </section>

            <section class="config-card config-backups" aria-labelledby="config-backups-title">
                <header class="config-section-heading">
                    <div class="config-card-header">
                        <span class="config-card-icon" aria-hidden="true"><i class="fas fa-database"></i></span>
                        <div>
                            <h3 id="config-backups-title">Copias de Seguridad</h3>
                            <p>Respalda o restaura los datos de tu negocio.</p>
                        </div>
                    </div>
                    <button class="btn btn-success" id="btn-backup-manual">
                        <i class="fas fa-plus" aria-hidden="true"></i> Crear Backup Ahora
                    </button>
                </header>
                ${backups.length === 0 ? `
                    <div class="config-empty-state">
                        <i class="fas fa-box-open" aria-hidden="true"></i>
                        <strong>No hay copias de seguridad</strong>
                        <span>Cuando crees un backup, aparecerá aquí.</span>
                    </div>
                ` : `
                    <div class="config-table-wrap">
                        <table class="config-backup-table">
                            <thead>
                                <tr>
                                    <th scope="col">Archivo</th>
                                    <th scope="col">Fecha</th>
                                    <th scope="col">Tamaño</th>
                                    <th scope="col">Acciones</th>
                                </tr>
                            </thead>
                            <tbody>
                                ${backups.map(backup => `
                                    <tr>
                                        <td class="config-backup-name" title="${escapeHtml(backup.nombre)}">${escapeHtml(backup.nombre)}</td>
                                        <td>${escapeHtml(backup.fecha)}</td>
                                        <td>${escapeHtml(backup.tamano)}</td>
                                        <td>
                                            <div class="config-backup-actions">
                                                <button type="button" class="btn btn-secondary btn-restaurar" data-path="${escapeHtml(backup.ruta)}">
                                                    <i class="fas fa-rotate-left" aria-hidden="true"></i> Restaurar
                                                </button>
                                                <button type="button" class="btn btn-danger-soft btn-eliminar-backup" data-path="${escapeHtml(backup.ruta)}">
                                                    <i class="fas fa-trash-alt" aria-hidden="true"></i> Eliminar
                                                </button>
                                            </div>
                                        </td>
                                    </tr>
                                `).join('')}
                            </tbody>
                        </table>
                    </div>
                `}
            </section>

            <section class="config-card config-security" aria-labelledby="config-security-title">
                <header class="config-card-header">
                    <span class="config-card-icon config-security-icon" aria-hidden="true"><i class="fas fa-shield-alt"></i></span>
                    <div>
                        <h3 id="config-security-title">Seguridad y Accesos</h3>
                        <p>Actualiza las credenciales de las cuentas del negocio.</p>
                    </div>
                </header>
                <div class="config-credentials-grid">
                    <article class="config-credential-card">
                        <h4><i class="fas fa-user-tie" aria-hidden="true"></i> Credenciales del Dueño</h4>
                        <div class="form-group">
                            <label for="admin-user-input">Nuevo usuario Admin</label>
                            <input type="text" id="admin-user-input" class="form-control" autocomplete="username">
                        </div>
                        <div class="form-group">
                            <label for="admin-pass-input">Nueva clave Admin</label>
                            <input type="password" id="admin-pass-input" class="form-control" autocomplete="new-password">
                        </div>
                        <button id="btn-update-admin" class="btn btn-primary">
                            <i class="fas fa-save" aria-hidden="true"></i> Actualizar Dueño
                        </button>
                    </article>
                    <article class="config-credential-card">
                        <h4><i class="fas fa-user" aria-hidden="true"></i> Credenciales del Cajero</h4>
                        <div class="form-group">
                            <label for="vend-user-input">Nuevo usuario Vendedor</label>
                            <input type="text" id="vend-user-input" class="form-control" autocomplete="username">
                        </div>
                        <div class="form-group">
                            <label for="vend-pass-input">Nueva clave Vendedor</label>
                            <input type="password" id="vend-pass-input" class="form-control" autocomplete="new-password">
                        </div>
                        <button id="btn-update-vendedor" class="btn btn-success">
                            <i class="fas fa-save" aria-hidden="true"></i> Actualizar Cajero
                        </button>
                    </article>
                </div>
            </section>

            <footer class="config-footer">
                <span>Sesión iniciada como administrador</span>
                <button id="btn-cerrar-sesion" class="btn btn-secondary">
                    <i class="fas fa-sign-out-alt" aria-hidden="true"></i> Cerrar Sesión
                </button>
            </footer>
        </div>
    `;

    // ============================================
    // EVENTOS
    // ============================================
    document.getElementById('btn-guardar-negocio').addEventListener('click', guardarDatosNegocio);
    document.getElementById('btn-guardar-apariencia').addEventListener('click', guardarApariencia);
    document.getElementById('btn-backup-manual').addEventListener('click', crearBackupManual);

    const colorInput = document.getElementById('config-color-primario');
    const colorValue = document.getElementById('config-color-value');
    colorInput.addEventListener('input', () => {
        colorValue.textContent = colorInput.value.toUpperCase();
    });

    document.getElementById('btn-copiar-machine-id').addEventListener('click', event => {
        copiarIdentificador(event.currentTarget.dataset.machineId);
    });

    document.querySelectorAll('.btn-restaurar').forEach(btn => {
        btn.addEventListener('click', () => restaurarBackup(btn.dataset.path));
    });
    document.querySelectorAll('.btn-eliminar-backup').forEach(btn => {
        btn.addEventListener('click', () => eliminarBackup(btn.dataset.path));
    });

    // Eventos de Seguridad
    if (esAdmin) {
        document.getElementById('btn-update-admin').addEventListener('click', () => guardarCredenciales('admin'));
        document.getElementById('btn-update-vendedor').addEventListener('click', () => guardarCredenciales('vendedor'));
    }

    document.getElementById('btn-cerrar-sesion').addEventListener('click', async () => {
        const confirmar = confirm('¿Estáis seguro que queréis cerrar la sesión?');
        if (confirmar) await cerrarSesion();
    });
}

async function copiarIdentificador(machineId) {
    if (!machineId) {
        mostrarNotificacion('No hay un identificador disponible para copiar.', 'error');
        return;
    }

    try {
        if (navigator.clipboard?.writeText) {
            await navigator.clipboard.writeText(machineId);
        } else {
            const campoTemporal = document.createElement('textarea');
            campoTemporal.value = machineId;
            campoTemporal.setAttribute('readonly', '');
            campoTemporal.style.position = 'fixed';
            campoTemporal.style.opacity = '0';
            document.body.appendChild(campoTemporal);
            let copiado;
            try {
                campoTemporal.select();
                copiado = document.execCommand('copy');
            } finally {
                campoTemporal.remove();
            }
            if (!copiado) throw new Error('El navegador no pudo copiar el identificador.');
        }
        mostrarNotificacion('Identificador copiado al portapapeles.');
    } catch (error) {
        console.error('Error copiando el identificador de instalación:', error);
        mostrarNotificacion('No se pudo copiar el identificador.', 'error');
    }
}

async function cerrarSesion() {
    try {
        await window.electronAPI.cerrarSesion();
        localStorage.removeItem('rol');
        window.location.reload();
    } catch (error) {
        console.error('Error cerrando sesión:', error);
        mostrarNotificacion('No se pudo cerrar la sesión.', 'error');
    }
}

// ============================================
// FUNCIONES DE SEGURIDAD (NUEVAS)
// ============================================
async function guardarCredenciales(rol) {
    const isAdmin = rol === 'admin';
    const userEl = document.getElementById(isAdmin ? 'admin-user-input' : 'vend-user-input');
    const passEl = document.getElementById(isAdmin ? 'admin-pass-input' : 'vend-pass-input');

    const nuevoUsuario = userEl.value.trim();
    const nuevaClave = passEl.value.trim();

    if (!nuevoUsuario || !nuevaClave) {
        mostrarNotificacion('¡Vergación! Tenéis que llenar usuario y clave pa\' poder guardar.', 'warning');
        return;
    }
    if (nuevaClave.length < 8) {
        mostrarNotificacion('La contraseña debe tener al menos 8 caracteres.', 'warning');
        return;
    }

    const confirmar = confirm(`¿Estáis seguro de cambiar los datos del ${rol}?`);
    if (!confirmar) return;

    try {
        const res = await window.electronAPI.updateCredenciales({
            rol: rol,
            nuevoUsuario: nuevoUsuario,
            nuevaClave: nuevaClave
        });

        if (res.success) {
            mostrarNotificacion(`¡Molleja de bien! Los datos se actualizaron al pelo.`, 'success');
            userEl.value = '';
            passEl.value = '';
        } else {
            mostrarNotificacion(`Hubo un rollo: ${res.message}`, 'error');
        }
    } catch (error) {
        console.error("Error cambiando clave:", error);
        mostrarNotificacion('Se escoñetó la conexión con la base de datos.', 'error');
    }
}

// ============================================
// FUNCIONES AUXILIARES
// ============================================
function escapeHtml(str) {
    return String(str ?? '').replace(/[&<>"']/g, caracter => ({
        '&': '&amp;',
        '<': '&lt;',
        '>': '&gt;',
        '"': '&quot;',
        "'": '&#39;'
    })[caracter]);
}

async function obtenerListaBackups() {
    const lista = await window.electronAPI.listarBackups();
    return [...lista]
        .sort((a, b) => new Date(b.fecha).getTime() - new Date(a.fecha).getTime())
        .map(b => ({
            nombre: b.nombre,
            ruta: b.ruta,
            fecha: new Date(b.fecha).toLocaleString(),
            tamano: (b.tamano / 1024 / 1024).toFixed(2) + ' MB'
        }));
}

async function obtenerVersionApp() {
    return await window.electronAPI.getAppVersion() || '1.0.0';
}

async function guardarDatosNegocio() {
    const nombre = document.getElementById('config-nombre').value.trim();
    const rif = document.getElementById('config-rif').value.trim();
    const pagoMovil = document.getElementById('config-pago-movil').value.trim();
    if (!nombre) return mostrarNotificacion('El nombre no puede estar vacío', 'error');
    await updateConfig({ nombre_negocio: nombre, rif, pago_movil_info: pagoMovil });
    setConfiguracion({ ...configuracion, nombre_negocio: nombre, rif, pago_movil_info: pagoMovil });
    mostrarNotificacion('Datos del negocio actualizados');
}

async function actualizarTasa() {
    const nuevaTasa = parseFloat(document.getElementById('nueva-tasa').value);
    if (isNaN(nuevaTasa) || nuevaTasa <= 0) return mostrarNotificacion('Tasa inválida', 'error');
    await updateTasaBCV(nuevaTasa);
    setConfiguracion({ ...configuracion, tasa_bcv: nuevaTasa });
    document.getElementById('tasa-actual').textContent = nuevaTasa.toFixed(2) + ' Bs/$';
    document.getElementById('nueva-tasa').value = '';
    mostrarNotificacion('Tasa actualizada');
}

async function guardarApariencia() {
    const tema = document.getElementById('config-tema').value;
    const colorPrimario = document.getElementById('config-color-primario').value;
    await updateConfig({ tema, color_primario: colorPrimario });
    setConfiguracion({ ...configuracion, tema, color_primario: colorPrimario });
    aplicarTemaYColor(tema, colorPrimario);
    mostrarNotificacion('Apariencia actualizada');
}

async function crearBackupManual() {
    const resultado = await window.electronAPI.realizarBackup();
    if (resultado.success) {
        mostrarNotificacion('Backup creado correctamente');
        loadConfig(); // recargar página para actualizar lista
    } else {
        mostrarNotificacion('Error al crear backup', 'error');
    }
}

async function restaurarBackup(ruta) {
    if (confirm('¿Restaurar este backup? Se perderán los cambios actuales.')) {
        const resultado = await window.electronAPI.restaurarBackup(ruta);
        if (resultado.success) {
            mostrarNotificacion('Backup restaurado. La aplicación se cerrará.');
            setTimeout(() => window.electronAPI.closeWindow(), 2000);
        } else {
            mostrarNotificacion('Error al restaurar', 'error');
        }
    }
}

async function eliminarBackup(ruta) {
    if (confirm('¿Eliminar este backup permanentemente?')) {
        const resultado = await window.electronAPI.eliminarBackup(ruta);
        if (resultado.success) {
            mostrarNotificacion('Backup eliminado');
            loadConfig();
        } else {
            mostrarNotificacion('Error al eliminar', 'error');
        }
    }
}

// Función global para aplicar tema y color (se llama al inicio y al guardar)
export function aplicarTemaYColor(tema, colorPrimario) {
    const body = document.body;
    body.classList.remove('tema-claro', 'tema-oscuro');
    body.classList.add(`tema-${tema}`);
    body.style.setProperty('--color-primario', colorPrimario);
    
    const styleId = 'tema-dinamico';
    let style = document.getElementById(styleId);
    if (!style) {
        style = document.createElement('style');
        style.id = styleId;
        document.head.appendChild(style);
    }
    
    style.textContent = `
        /* ===== VARIABLES GLOBALES ===== */
        .tema-claro {
            --bg-color: #f8fafc;
            --surface-color: #ffffff;
            --text-color: #1e293b;
            --border-color: #e2e8f0;
            --input-bg: #ffffff;
            --input-text: #1e293b;
            --sidebar-bg: #ffffff;
            --sidebar-text: #334155;
            --sidebar-hover: #f1f5f9;
            --sidebar-active: #eff6ff;
            --muted-color: #64748b;
            --surface-hover: #f1f5f9;
            --primary-soft: #eff6ff;
            --danger-soft: #fff1f2;
        }
        .tema-oscuro {
            --bg-color: #0f172a;
            --surface-color: #1e293b;
            --text-color: #e2e8f0;
            --border-color: #334155;
            --input-bg: #0f172a;
            --input-text: #e2e8f0;
            --sidebar-bg: #111827;
            --sidebar-text: #cbd5e1;
            --sidebar-hover: #1f2937;
            --sidebar-active: #1e3a8a;
            --muted-color: #94a3b8;
            --surface-hover: #334155;
            --primary-soft: #172554;
            --danger-soft: #451a1a;
        }
        
        /* Aplicación base (igual que antes) */
        body {
            background-color: var(--bg-color);
            color: var(--text-color);
        }
        .sidebar {
            background-color: var(--sidebar-bg);
            border-right-color: var(--border-color);
        }
        .sidebar .logo, .sidebar .user-info {
            color: var(--sidebar-text);
        }
        .nav-item {
            color: var(--sidebar-text);
        }
        .nav-item:hover {
            background-color: var(--sidebar-hover);
            color: var(--color-primario);
        }
        .nav-item.active {
            background-color: var(--sidebar-active);
            color: var(--color-primario);
            border-left-color: var(--color-primario);
        }
        
        /* ===== COMPONENTES GENERALES ===== */
        .card, .dashboard-card, .config-section, .productos-table-container,
        .recent-products, .quick-actions, .modal-content, .filtros-productos,
        .panel-productos, .panel-carrito, .ventas-container, .reportes-container,
        .historial-ventas, .table-container, .producto-venta-card, .presentacion-card,
        .cliente-info, .carrito-items, .metodos-pago, .selector-cliente-container,
        .stock-bajo-section, .dashboard-simple .dashboard-card {
            background-color: var(--surface-color) !important;
            color: var(--text-color) !important;
            border-color: var(--border-color) !important;
        }
        
        .ventas-container > div[style*="background"] {
            background-color: var(--surface-color) !important;
        }
        
        .productos-table, .productos-table th, .productos-table td,
        .reportes-table, .reportes-table th, .reportes-table td {
            background-color: var(--surface-color) !important;
            color: var(--text-color) !important;
            border-color: var(--border-color) !important;
        }
        
        .filtros-productos input, .filtros-productos select,
        .form-control, input:not([type="color"]), select, textarea {
            background-color: var(--input-bg) !important;
            color: var(--input-text) !important;
            border-color: var(--border-color) !important;
        }
        .ventas-search .form-control {
            background-color: transparent !important;
            color: var(--input-text) !important;
            border-color: transparent !important;
        }
        
        .btn-secondary, .btn-outline {
            background-color: var(--surface-color);
            color: var(--text-color);
            border-color: var(--border-color);
        }
        .btn-secondary:hover, .btn-outline:hover {
            background-color: var(--surface-hover);
        }
        
        .card-content h3, .card-content .card-value, .card-content small,
        .dashboard-card .card-content h3, .dashboard-card .card-value,
        .cliente-info span, .cliente-info strong,
        h1, h2, h3, h4, .producto-nombre,
        .stock-bajo-nombre, .stock-bajo-cantidad {
            color: var(--text-color) !important;
        }
        
        .action-btn {
            background: var(--surface-color) !important;
            border-color: var(--border-color) !important;
            color: var(--text-color) !important;
        }
        .action-btn:hover {
            background: var(--sidebar-hover) !important;
        }
        
        .tema-oscuro .card-primary .card-icon,
        .tema-oscuro .dashboard-card .card-primary .card-icon {
            background: #1e40af !important;
            color: #93c5fd !important;
        }
        .tema-oscuro .card-warning .card-icon,
        .tema-oscuro .dashboard-card .card-warning .card-icon {
            background: #78350f !important;
            color: #fcd34d !important;
        }
        .tema-oscuro .stock-bajo-section h3 {
            color: #f87171 !important;
        }
        .tema-oscuro .stock-bajo-item {
            background: #451a1a !important;
            border-left-color: #ef4444 !important;
        }
        .tema-oscuro .stock-bajo-nombre {
            color: #fca5a5 !important;
        }
        .tema-oscuro .stock-bajo-cantidad {
            color: #f87171 !important;
        }
        
        .dashboard-card, .card, .ventas-container, .panel-productos, .panel-carrito {
            border: 1px solid var(--border-color);
        }
        
        /* ===== NUEVAS REGLAS PARA COLOR PRIMARIO ===== */
        .title-bar {
            background: linear-gradient(135deg, var(--color-primario) 0%, color-mix(in srgb, var(--color-primario) 80%, black) 100%) !important;
        }
        .btn-primary {
            background-color: var(--color-primario) !important;
            border-color: var(--color-primario) !important;
            color: white !important;
        }
        .btn-primary:hover {
            filter: brightness(0.9);
        }
        .btn-success {
            background-color: #059669 !important;
            border-color: #059669 !important;
            color: white !important;
        }
        .btn-success:hover {
            background-color: #047857 !important;
            border-color: #047857 !important;
        }
        .btn-edit {
            color: var(--color-primario) !important;
        }
        .btn-delete {
            color: #dc2626 !important;
        }
        .window-controls button {
            background: rgba(255, 255, 255, 0.1) !important;
        }
        .window-controls button:hover {
            background: rgba(255, 255, 255, 0.2) !important;
        }
        .close-btn:hover {
            background: #ef4444 !important;
        }
        .modal-actions .btn-primary {
            background-color: var(--color-primario) !important;
        }
        
        /* ===== CORRECCIÓN PARA EL BLOQUE DE PRECIO ESTIMADO ===== */
        #preview-auto, .preview-price {
            background-color: var(--input-bg) !important;
            color: var(--text-color) !important;
            border: 1px solid var(--border-color) !important;
            border-radius: 8px;
            padding: 10px;
        }
    `;
}