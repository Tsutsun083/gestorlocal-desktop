// config.js - Módulo de configuración (UNIFICADO)

import { configuracion, setConfiguracion } from './state.js';
import { getConfiguracion, updateConfig, updateMonedaLocal, getImpactoCambioMoneda, getVersions, getLicenseStatus } from './database.js';
import { formatoMoneda } from './currency.js';
import { mostrarNotificacion, solicitarTasaCambio } from './ui.js';

const BACKUPS_POR_PAGINA = 5;
const MAX_FOTO_NEGOCIO_BYTES = 4 * 1024 * 1024;
const FOTO_NEGOCIO_MIME_TYPES = ['image/jpeg', 'image/png', 'image/webp'];
let fotoNegocioActual = '';
let fotoNegocioPendiente;
let solicitudLecturaFoto = 0;

export async function loadConfig() {
    solicitudLecturaFoto += 1;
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
    const monedaLocal = config.moneda_local || 'VES';
    const tasaActual = Number(config.tasa_bcv_actual ?? config.tasa_bcv ?? 0) || 0;
    fotoNegocioActual = config.foto_negocio || '';
    fotoNegocioPendiente = undefined;
    const tema = config.tema || 'claro';
    const colorPrimario = config.color_primario || '#2563eb';
    const backups = await obtenerListaBackups();
    const versions = await getVersions();
    let licencia;
    try {
        licencia = await getLicenseStatus();
    } catch (error) {
        console.error('No se pudo consultar el estado de la licencia:', error);
        licencia = { estado: 'unknown', diasRestantes: 0, venceEn: null };
    }
    const licenciaLabels = {
        prueba_activa: 'Prueba activa',
        prueba_vencida: 'Prueba vencida',
        completa: 'Licencia completa',
        sin_licencia: 'Pendiente de activación',
        licencia_invalida: 'Licencia no válida',
        hwid_error: 'HWID no disponible',
        unknown: 'No disponible'
    };
    const licenciaStatusClass = {
        prueba_activa: 'active',
        prueba_vencida: 'expired',
        completa: 'full'
    }[licencia.estado] || 'unknown';
    const diasRestantes = licencia.estado === 'completa'
        ? 'Sin límite'
        : Number(licencia.diasRestantes) || 0;
    const vencimiento = licencia.estado === 'completa'
        ? 'Sin vencimiento'
        : licencia.venceEn ? new Date(licencia.venceEn).toLocaleString() : 'No disponible';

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
                            <label for="config-foto-negocio">Foto del negocio</label>
                            <div class="config-business-photo-field">
                                <div class="config-business-photo-preview" aria-hidden="true">
                                    <img id="config-foto-preview" alt="" hidden>
                                    <i class="fas fa-store" id="config-foto-placeholder"></i>
                                </div>
                                <div class="config-business-photo-controls">
                                    <input type="file" id="config-foto-negocio" class="form-control"
                                           accept="image/jpeg,image/png,image/webp" aria-describedby="ayuda-foto-negocio">
                                    <small class="config-help" id="ayuda-foto-negocio">JPG, PNG o WebP; máximo 4 MB.</small>
                                    <button type="button" class="btn btn-secondary config-remove-photo" id="btn-quitar-foto-negocio">
                                        Quitar foto
                                    </button>
                                </div>
                            </div>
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

            <section class="config-card" aria-labelledby="config-moneda-title">
                <header class="config-card-header">
                    <span class="config-card-icon" aria-hidden="true"><i class="fas fa-coins"></i></span>
                    <div>
                        <h3 id="config-moneda-title">Moneda local y tasa de cambio</h3>
                        <p>USD es la referencia interna; la moneda local es la que se usa para vender y cobrar.</p>
                    </div>
                </header>
                <div class="config-fields">
                    <div class="form-group">
                        <label for="config-moneda-local">Moneda local</label>
                        <select id="config-moneda-local" class="form-control">
                            <option value="VES" ${monedaLocal === 'VES' ? 'selected' : ''}>VES · Bolívar</option>
                            <option value="ARS" ${monedaLocal === 'ARS' ? 'selected' : ''}>ARS · Peso argentino</option>
                        </select>
                        <small class="config-help">
                            Tasa actual: <strong>${tasaActual.toFixed(2)} ${monedaLocal}/USD</strong>.
                            Las ventas y deudas ya registradas conservan su moneda y su tasa histórica.
                        </small>
                    </div>
                </div>
                <button class="btn btn-primary" id="btn-cambiar-moneda">
                    <i class="fas fa-exchange-alt" aria-hidden="true"></i> Cambiar moneda local
                </button>
            </section>

            <section class="config-card config-trial-card" aria-labelledby="config-trial-title">
                <header class="config-card-header">
                    <span class="config-card-icon config-trial-icon" aria-hidden="true"><i class="fas fa-hourglass-half"></i></span>
                    <div>
                        <h3 id="config-trial-title">Licencia y período de prueba</h3>
                        <p>La prueba dura 14 días desde la activación; la licencia completa no vence.</p>
                    </div>
                    <span class="config-trial-status status-${licenciaStatusClass}">${escapeHtml(licenciaLabels[licencia.estado] || licencia.estado || 'No disponible')}</span>
                </header>
                <dl class="config-trial-details">
                    <div>
                        <dt>Días restantes</dt>
                        <dd>${escapeHtml(String(diasRestantes))}</dd>
                    </div>
                    <div>
                        <dt>Fecha y hora de vencimiento</dt>
                        <dd>${escapeHtml(vencimiento)}</dd>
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
                <div id="backups-content" aria-live="polite"></div>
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
    document.getElementById('btn-cambiar-moneda').addEventListener('click', cambiarMonedaLocal);

    const colorInput = document.getElementById('config-color-primario');
    const colorValue = document.getElementById('config-color-value');
    colorInput.addEventListener('input', () => {
        colorValue.textContent = colorInput.value.toUpperCase();
    });

    const photoInput = document.getElementById('config-foto-negocio');
    const photoPreview = document.getElementById('config-foto-preview');
    const photoPlaceholder = document.getElementById('config-foto-placeholder');
    mostrarFotoNegocio(photoPreview, photoPlaceholder, fotoNegocioActual);
    photoInput.addEventListener('change', () => cargarFotoNegocioSeleccionada(photoInput, photoPreview, photoPlaceholder));
    document.getElementById('btn-quitar-foto-negocio').addEventListener('click', () => {
        solicitudLecturaFoto += 1;
        document.getElementById('btn-guardar-negocio').disabled = false;
        fotoNegocioPendiente = '';
        photoInput.value = '';
        mostrarFotoNegocio(photoPreview, photoPlaceholder, '');
    });

    const backupsContent = document.getElementById('backups-content');
    let paginaBackups = 1;
    const renderizarBackups = () => {
        if (backups.length === 0) {
            backupsContent.innerHTML = `
                <div class="config-empty-state">
                    <i class="fas fa-box-open" aria-hidden="true"></i>
                    <strong>No hay copias de seguridad</strong>
                    <span>Cuando crees un backup, aparecerá aquí.</span>
                </div>
            `;
            return;
        }

        const totalPaginas = Math.ceil(backups.length / BACKUPS_POR_PAGINA);
        paginaBackups = Math.min(Math.max(1, paginaBackups), totalPaginas);
        const inicio = (paginaBackups - 1) * BACKUPS_POR_PAGINA;
        const backupsPagina = backups.slice(inicio, inicio + BACKUPS_POR_PAGINA);
        const desde = inicio + 1;
        const hasta = inicio + backupsPagina.length;
        backupsContent.innerHTML = `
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
                        ${backupsPagina.map(backup => `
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
            <nav class="config-backup-pagination" aria-label="Paginación de copias de seguridad">
                <span class="config-backup-count">Mostrando ${desde}–${hasta} de ${backups.length} ${backups.length === 1 ? 'copia' : 'copias'}</span>
                <div class="config-backup-pagination-controls">
                    <button type="button" class="btn btn-secondary" data-backup-page="${paginaBackups - 1}"
                            ${paginaBackups === 1 ? 'disabled' : ''} aria-label="Página anterior">
                        <i class="fas fa-chevron-left" aria-hidden="true"></i> Anterior
                    </button>
                    <span aria-current="page">Página ${paginaBackups} de ${totalPaginas}</span>
                    <button type="button" class="btn btn-secondary" data-backup-page="${paginaBackups + 1}"
                            ${paginaBackups === totalPaginas ? 'disabled' : ''} aria-label="Página siguiente">
                        Siguiente <i class="fas fa-chevron-right" aria-hidden="true"></i>
                    </button>
                </div>
            </nav>
        `;
    };
    backupsContent.addEventListener('click', event => {
        const target = event.target instanceof Element ? event.target.closest('button') : null;
        if (!target || !backupsContent.contains(target)) return;
        if (target.hasAttribute('data-backup-page')) {
            paginaBackups = Number(target.dataset.backupPage);
            renderizarBackups();
        } else if (target.classList.contains('btn-restaurar')) {
            restaurarBackup(target.dataset.path);
        } else if (target.classList.contains('btn-eliminar-backup')) {
            eliminarBackup(target.dataset.path);
        }
    });
    renderizarBackups();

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

function mostrarFotoNegocio(imagen, placeholder, foto) {
    const esImagenValida = typeof foto === 'string'
        && /^data:image\/(?:jpeg|png|webp);base64,[A-Za-z0-9+/]+={0,2}$/.test(foto);
    if (esImagenValida) {
        imagen.src = foto;
        imagen.hidden = false;
        placeholder.hidden = true;
    } else {
        imagen.removeAttribute('src');
        imagen.hidden = true;
        placeholder.hidden = false;
    }
}

function cargarFotoNegocioSeleccionada(input, preview, placeholder) {
    const solicitud = ++solicitudLecturaFoto;
    const guardarButton = document.getElementById('btn-guardar-negocio');
    guardarButton.disabled = false;
    const archivo = input.files && input.files[0];
    if (!archivo) return;
    if (!FOTO_NEGOCIO_MIME_TYPES.includes(archivo.type) || archivo.size > MAX_FOTO_NEGOCIO_BYTES) {
        input.value = '';
        mostrarNotificacion('Selecciona una imagen JPG, PNG o WebP de máximo 4 MB.', 'error');
        return;
    }

    const lector = new FileReader();
    guardarButton.disabled = true;
    lector.onload = () => {
        if (solicitud !== solicitudLecturaFoto) return;
        guardarButton.disabled = false;
        if (typeof lector.result !== 'string') {
            mostrarNotificacion('No se pudo leer la imagen seleccionada.', 'error');
            return;
        }
        fotoNegocioPendiente = lector.result;
        mostrarFotoNegocio(preview, placeholder, fotoNegocioPendiente);
    };
    lector.onerror = () => {
        if (solicitud !== solicitudLecturaFoto) return;
        guardarButton.disabled = false;
        mostrarNotificacion('No se pudo leer la imagen seleccionada.', 'error');
    };
    lector.readAsDataURL(archivo);
}

function actualizarPerfilNegocio(datos = configuracion) {
    const nombre = datos.nombre_negocio || 'Mi Negocio';
    const nombreCorto = document.getElementById('business-profile-name');
    const nombreCompleto = document.getElementById('business-profile-name-full');
    const rif = document.getElementById('business-profile-rif');
    const pagoMovil = document.getElementById('business-profile-pago-movil');
    if (!nombreCorto || !nombreCompleto || !rif || !pagoMovil) return;

    nombreCorto.textContent = nombre;
    nombreCompleto.textContent = nombre;
    rif.textContent = datos.rif || 'No configurado';
    pagoMovil.textContent = datos.pago_movil_info || 'No configurado';
    rif.parentElement.hidden = !datos.rif;
    pagoMovil.parentElement.hidden = !datos.pago_movil_info;

    const foto = datos.foto_negocio || '';
    mostrarFotoNegocio(
        document.getElementById('business-profile-avatar-image'),
        document.getElementById('business-profile-avatar-placeholder'),
        foto
    );
    mostrarFotoNegocio(
        document.getElementById('business-profile-popover-image'),
        document.getElementById('business-profile-popover-placeholder'),
        foto
    );
}

export function inicializarMiniPerfilNegocio() {
    const toggle = document.getElementById('business-profile-toggle');
    const container = document.getElementById('business-profile-container');
    const popover = document.getElementById('business-profile-popover');
    const close = document.getElementById('business-profile-close');
    if (!toggle || !container || !popover) return;

    actualizarPerfilNegocio();
    if (toggle.dataset.profileInitialized === 'true') return;
    toggle.dataset.profileInitialized = 'true';
    const setAbierto = abierto => {
        popover.hidden = !abierto;
        toggle.setAttribute('aria-expanded', String(abierto));
    };
    toggle.addEventListener('click', () => setAbierto(popover.hidden));
    close?.addEventListener('click', () => setAbierto(false));
    document.addEventListener('click', event => {
        if (!container.contains(event.target)) setAbierto(false);
    });
    document.addEventListener('keydown', event => {
        if (event.key === 'Escape') setAbierto(false);
    });
}

async function guardarDatosNegocio() {
    const nombre = document.getElementById('config-nombre').value.trim();
    const rif = document.getElementById('config-rif').value.trim();
    const pagoMovil = document.getElementById('config-pago-movil').value.trim();
    if (!nombre) return mostrarNotificacion('El nombre no puede estar vacío', 'error');
    const nuevosDatos = { nombre_negocio: nombre, rif, pago_movil_info: pagoMovil };
    if (fotoNegocioPendiente !== undefined) nuevosDatos.foto_negocio = fotoNegocioPendiente;
    try {
        await updateConfig(nuevosDatos);
    } catch (error) {
        console.error('No se pudieron guardar los datos del negocio:', error);
        mostrarNotificacion(error.message || 'No se pudieron guardar los datos del negocio.', 'error');
        return;
    }
    fotoNegocioActual = fotoNegocioPendiente === undefined ? fotoNegocioActual : fotoNegocioPendiente;
    fotoNegocioPendiente = undefined;
    setConfiguracion({ ...configuracion, ...nuevosDatos });
    actualizarPerfilNegocio(configuracion);
    mostrarNotificacion('Datos del negocio actualizados');
}

function describirImpacto(etiqueta, grupos, conTotal = false) {
    if (!Array.isArray(grupos) || grupos.length === 0) {
        return `${etiqueta}: sin registros en otra moneda`;
    }
    return grupos.map(grupo => {
        const total = conTotal ? ` (${formatoMoneda(grupo.total, grupo.moneda)})` : '';
        return `${etiqueta} en ${grupo.moneda}: ${grupo.cantidad}${total}`;
    }).join('\n');
}

async function cambiarMonedaLocal() {
    const select = document.getElementById('config-moneda-local');
    const nueva = select.value;
    const actual = configuracion.moneda_local || 'VES';
    if (nueva === actual) {
        mostrarNotificacion(`La moneda local ya es ${actual}`, 'info');
        return;
    }

    let impacto;
    try {
        impacto = await getImpactoCambioMoneda(nueva);
    } catch (error) {
        console.error('No se pudo calcular el impacto del cambio de moneda:', error);
        mostrarNotificacion(error.message || 'No se pudo calcular el impacto del cambio.', 'error');
        select.value = actual;
        return;
    }

    const mensaje = [
        `¿Cambiar la moneda local de ${actual} a ${nueva}?`,
        '',
        'Estos registros conservarán su moneda y su tasa histórica, sin convertirse:',
        `• ${describirImpacto('Ventas activas', impacto.ventas, true)}`,
        `• ${describirImpacto('Ventas archivadas', impacto.archivadas, true)}`,
        `• ${describirImpacto('Deudas pendientes', impacto.deudas, true)}`,
        `• ${describirImpacto('Productos con precio fijo', impacto.productosFijos)}`,
        `• ${describirImpacto('Movimientos de inventario', impacto.movimientos)}`,
        '',
        'Los productos con precio fijo en otra moneda quedarán bloqueados para venta hasta que los revises.',
        '',
        `A continuación se pedirá la tasa de cambio para ${nueva} (${nueva} por USD).`,
        'La tasa actual no se reutiliza, porque corresponde a otra moneda.',
        '',
        '¿Continuar?'
    ].join('\n');

    if (!confirm(mensaje)) {
        select.value = actual;
        return;
    }

    const nuevaTasa = await solicitarTasaCambio(nueva);
    if (nuevaTasa === null) {
        select.value = actual;
        mostrarNotificacion(`Cambio cancelado: falta la tasa de ${nueva}`, 'info');
        return;
    }

    try {
        await updateMonedaLocal(nueva, nuevaTasa);
        setConfiguracion({ ...configuracion, moneda_local: nueva, tasa_bcv: nuevaTasa });
        document.dispatchEvent(new CustomEvent('gestogo:moneda-cambiada', { detail: { moneda: nueva } }));
        mostrarNotificacion(`Moneda local actualizada a ${nueva} con tasa ${nuevaTasa} ${nueva}/USD`);
        await loadConfig();
    } catch (error) {
        console.error('No se pudo cambiar la moneda local:', error);
        mostrarNotificacion(error.message || 'No se pudo cambiar la moneda local.', 'error');
        select.value = actual;
    }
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
        mostrarNotificacion(resultado.error || 'Error al crear backup', 'error');
    }
}

async function restaurarBackup(ruta) {
    if (confirm('¿Restaurar este backup? Se perderán los cambios actuales.')) {
        const resultado = await window.electronAPI.restaurarBackup(ruta);
        if (resultado.success) {
            mostrarNotificacion(resultado.warning || 'Backup restaurado. La aplicación se cerrará.', resultado.warning ? 'error' : 'success');
            setTimeout(() => window.electronAPI.closeWindow(), 2000);
        } else {
            mostrarNotificacion(resultado.error || 'Error al restaurar', 'error');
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
        .sidebar .user-info {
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