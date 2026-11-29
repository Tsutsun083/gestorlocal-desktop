import { inyectarEstilosGlobales, loadPlaceholder, mostrarNotificacion, mostrarModalTasa } from './ui.js';
import { cargarDatosIniciales } from './init.js';
import { loadProductos, mostrarFormularioProducto } from './productos.js';
import { loadVentas } from './ventas.js';
import { loadDashboard } from './dashboard.js';
import { loadReportes } from './reportes.js';
import { loadCompras } from './compras.js';
import { loadClientes } from './clientes.js';
import { setUsuarioActual, usuarioActual, configuracion, setConfiguracion } from './state.js';
import { validarLogin } from './database.js';
import { aplicarTemaYColor, loadConfig } from './config.js';

// ============================================
// ATAJOS DE TECLADO
// ============================================
function setupKeyboardShortcuts() {
    document.addEventListener('keydown', (e) => {
        if (e.key === 'F2' || e.key === 'F3' || e.key === 'F4') {
            e.preventDefault();
        }

        switch (e.key) {
            case 'F2': // Nueva venta
                const ventasNav = document.querySelector('[data-page="ventas"]');
                if (ventasNav) ventasNav.click();
                break;
            case 'F3': // Nuevo producto
                const productosNav = document.querySelector('[data-page="productos"]');
                if (productosNav) {
                    productosNav.click();
                    setTimeout(() => {
                        if (typeof mostrarFormularioProducto === 'function') {
                            mostrarFormularioProducto();
                        }
                    }, 200);
                }
                break;
            case 'F4': // Actualizar tasa BCV
                if (typeof mostrarModalTasa === 'function') {
                    mostrarModalTasa();
                } else {
                    const tasaCard = document.getElementById('tasa-card');
                    if (tasaCard) tasaCard.click();
                }
                break;
        }
    });
}

// ============================================
// APLICAR PERMISOS SEGÚN ROL (Corregido)
// ============================================
function aplicarPermisos() {
    const rol = usuarioActual?.rol;
    if (rol === 'vendedor') {
        const prohibidos = ['[data-page="productos"]', '[data-page="compras"]', '[data-page="reportes"]'];
        prohibidos.forEach(selector => {
            const el = document.querySelector(selector);
            if (el) el.style.display = 'none';
        });
        
        // Si estaba en dashboard o productos, lo mandamos a ventas
        const activePage = document.querySelector('.nav-item.active')?.getAttribute('data-page');
        if (activePage === 'dashboard' || activePage === 'productos') {
            document.querySelector('[data-page="ventas"]')?.click();
        }
    }
}

function mostrarModalCambioClaveObligatorio() {
    return new Promise((resolve) => {
        const overlay = document.createElement('div');
        overlay.style.cssText = 'position:fixed;inset:0;display:flex;align-items:center;justify-content:center;background:rgba(15,23,42,.75);z-index:20000;padding:20px;';
        overlay.innerHTML = `
            <section role="dialog" aria-modal="true" aria-labelledby="titulo-cambio-clave"
                style="background:white;color:#1e293b;width:100%;max-width:420px;padding:24px;border-radius:12px;box-shadow:0 12px 40px rgba(0,0,0,.25);">
                <h2 id="titulo-cambio-clave">Crea una contraseña nueva</h2>
                <p>Debes cambiar la contraseña inicial antes de acceder al sistema.</p>
                <label for="nueva-clave-obligatoria">Nueva contraseña (mínimo 8 caracteres)</label>
                <input id="nueva-clave-obligatoria" type="password" class="form-control" autocomplete="new-password">
                <label for="confirmar-clave-obligatoria" style="display:block;margin-top:12px;">Confirmar contraseña</label>
                <input id="confirmar-clave-obligatoria" type="password" class="form-control" autocomplete="new-password">
                <p id="error-cambio-clave" role="alert" style="color:#dc2626;"></p>
                <button id="guardar-clave-obligatoria" class="btn btn-primary" style="width:100%;margin-top:12px;">Guardar y continuar</button>
            </section>
        `;
        document.body.appendChild(overlay);
        const clave = overlay.querySelector('#nueva-clave-obligatoria');
        const confirmar = overlay.querySelector('#confirmar-clave-obligatoria');
        const boton = overlay.querySelector('#guardar-clave-obligatoria');
        const error = overlay.querySelector('#error-cambio-clave');

        boton.addEventListener('click', async () => {
            if (clave.value.length < 8) {
                error.textContent = 'La contraseña debe tener al menos 8 caracteres.';
                clave.focus();
                return;
            }
            if (clave.value !== confirmar.value) {
                error.textContent = 'Las contraseñas no coinciden.';
                confirmar.focus();
                return;
            }

            boton.disabled = true;
            try {
                await window.electronAPI.cambiarClaveObligatoria(clave.value);
                overlay.remove();
                resolve();
            } catch (requestError) {
                console.error('Error cambiando la contraseña inicial:', requestError);
                error.textContent = requestError.message || 'No se pudo guardar la contraseña.';
                boton.disabled = false;
            }
        });
        clave.focus();
    });
}

function actualizarOverlayPrueba(estado) {
    const overlay = document.getElementById('trial-lock-overlay');
    if (!overlay) return;

    if (estado?.estado === 'active' || estado?.estado === 'unlocked') {
        overlay.hidden = true;
        return;
    }

    overlay.hidden = false;
    const detalle = document.getElementById('trial-lock-message');
    const machineId = document.getElementById('trial-lock-machine-id');
    if (detalle) {
        detalle.textContent = estado?.estado === 'tampered'
            ? 'La prueba gratuita terminó o no se pudo validar la integridad del reloj y la licencia.'
            : 'La prueba gratuita de 14 días ha terminado.';
    }
    if (machineId) machineId.textContent = estado?.machineId || 'No disponible';
}

async function consultarEstadoPrueba() {
    try {
        const estado = await window.electronAPI.getTrialStatus();
        actualizarOverlayPrueba(estado);
        return estado;
    } catch (error) {
        console.error('No se pudo consultar el período de prueba:', error);
        actualizarOverlayPrueba({ estado: 'tampered' });
        return null;
    }
}

function iniciarVigilanciaPrueba() {
    window.setInterval(consultarEstadoPrueba, 15000);
    window.addEventListener('focus', consultarEstadoPrueba);
    document.addEventListener('visibilitychange', () => {
        if (!document.hidden) consultarEstadoPrueba();
    });
}

// ============================================
// PANTALLA DE LOGIN
// ============================================
async function mostrarPantallaLogin() {
    return new Promise((resolve) => {
        const body = document.body;
        const loginHTML = `
            <div id="login-overlay" class="login-overlay">
                <div class="login-card" style="position: relative;">
                    <button id="btn-cerrar-app" style="position: absolute; top: 10px; right: 15px; background: none; border: none; font-size: 20px; cursor: pointer; color: #666;">✖</button>
                    <h2>🔐 GestorLocal</h2>
                    <p>¡Bienvenido! por favor, identificate.</p>
                    <div class="form-group">
                        <label>Usuario</label>
                        <input type="text" id="login-user" class="form-control" placeholder="Ej: admin">
                    </div>
                    <div class="form-group">
                        <label>Contraseña</label>
                        <div style="display: flex; gap: 5px;">
                            <input type="password" id="login-pass" class="form-control" style="flex: 1;">
                            <button id="btn-ver-clave" class="btn btn-secondary" style="padding: 0 10px; cursor: pointer;" type="button" title="Mostrar/Ocultar">👁️</button>
                        </div>
                    </div>
                    <button id="btn-login" class="btn btn-primary" style="width:100%; margin-top:10px;">Entrar</button>
                </div>
            </div>
        `;
        body.insertAdjacentHTML('beforeend', loginHTML);

        const botonLogin = document.getElementById('btn-login');
        const userInput = document.getElementById('login-user');
        const passInput = document.getElementById('login-pass');
        const btnCerrarApp = document.getElementById('btn-cerrar-app');
        const btnVerClave = document.getElementById('btn-ver-clave');

        if (btnCerrarApp) {
            btnCerrarApp.addEventListener('click', () => window.electronAPI.closeWindow());
        }
        if (btnVerClave) {
            btnVerClave.addEventListener('click', () => {
                if (passInput.type === 'password') {
                    passInput.type = 'text';
                    btnVerClave.textContent = '🙈';
                } else {
                    passInput.type = 'password';
                    btnVerClave.textContent = '👁️';
                }
            });
        }
        const entrarConEnter = (evento) => {
            if (evento.key === 'Enter') botonLogin.click();
        };
        userInput.addEventListener('keyup', entrarConEnter);
        passInput.addEventListener('keyup', entrarConEnter);

        botonLogin.addEventListener('click', async () => {
            const user = userInput.value.trim();
            const pass = passInput.value.trim();
            if (!user || !pass) {
                return mostrarNotificacion('Por favor, completa todos los campos', 'error');
            }
            try {
                const res = await validarLogin(user, pass);
                if (res.estado === 'CAMBIO_CLAVE_REQUERIDO') {
                    setUsuarioActual(res.usuario);
                    localStorage.setItem('rol', res.usuario.rol);
                    await mostrarModalCambioClaveObligatorio();
                } else if (!res.success) {
                    mostrarNotificacion(res.message || 'Usuario o clave incorrectos', 'error');
                    return;
                }

                if (res.success || res.estado === 'CAMBIO_CLAVE_REQUERIDO') {
                    setUsuarioActual(res.usuario);
                    localStorage.setItem('rol', res.usuario.rol);
                    document.getElementById('login-overlay').remove();
                    await cargarDatosIniciales();
                    if (typeof setupNavigation === 'function') setupNavigation();
                    if (typeof setupButtons === 'function') setupButtons();
                    aplicarPermisos(); // Aplicar permisos justo al entrar
                    if (typeof loadDashboard === 'function') loadDashboard();
                    
                    mostrarNotificacion(`¡Bienvenido, ${res.usuario.username}! Entraste sin problemas.`);
                    resolve();
                } else {
                    mostrarNotificacion('Usuario o clave incorrectos', 'error');
                }
            } catch (error) {
                console.error(error);
                mostrarNotificacion('Error al intentar iniciar sesión', 'error');
            }
        });
        
        userInput.focus();
    });
}

// ============================================
// NAVEGACIÓN (Limpiada la ruta de config)
// ============================================
function setupNavigation() {
    const navItems = document.querySelectorAll('.nav-item');
    navItems.forEach(item => {
        item.addEventListener('click', function(e) {
            e.preventDefault();
            const page = this.getAttribute('data-page');
            const rol = usuarioActual?.rol;
            
            if (rol === 'vendedor' && (page === 'productos' || page === 'compras' || page === 'reportes')) {
                mostrarNotificacion('No tienes permiso para entrar ahí.', 'error');
                return;
            }
            
            navItems.forEach(i => i.classList.remove('active'));
            this.classList.add('active');
            
            const titles = {
                'dashboard': 'Dashboard',
                'productos': 'Gestión de Productos',
                'ventas': 'Punto de Venta',
                'reportes': 'Reportes',
                'config': 'Configuración',
                'compras': 'Compras',
                'clientes': 'Clientes'
            }; 

            document.getElementById('page-title').textContent = titles[page];
            switch(page) {
                case 'dashboard': loadDashboard(); break;
                case 'productos': loadProductos(); break;
                case 'ventas': loadVentas(); break;
                case 'compras': loadCompras(); break;
                case 'reportes': loadReportes(); break;
                case 'clientes': loadClientes(); break;
                case 'config': loadConfig(); break;
                default: loadPlaceholder(page, titles[page]);
            }
        });
    });
}

// ============================================
// BOTONES PRINCIPALES
// ============================================
function setupButtons() {
    document.getElementById('btn-nueva-venta')?.addEventListener('click', () => {
        document.querySelector('[data-page="ventas"]')?.click();
    });
    document.getElementById('btn-actualizar')?.addEventListener('click', async () => {
        if (typeof cargarProductos === 'function') await cargarProductos();
        const activePage = document.querySelector('.nav-item.active')?.getAttribute('data-page');
        if (activePage === 'dashboard') {
            loadDashboard();
        } else if (activePage === 'productos') {
            loadProductos();
        }
    });
}

// ============================================
// INICIALIZACIÓN PRINCIPAL
// ============================================
document.addEventListener('DOMContentLoaded', async function() {
    inyectarEstilosGlobales();
    setupKeyboardShortcuts();

    if (!window.electronAPI) {
        console.warn('⚠️ electronAPI no disponible');
        return;
    }

    iniciarVigilanciaPrueba();
    const trialStatus = await consultarEstadoPrueba();
    if (!trialStatus || !['active', 'unlocked'].includes(trialStatus.estado)) return;

    window.electronAPI.onAutoSalesExportError((message) => {
        mostrarNotificacion(`No se pudo generar/archivar el corte automático: ${message}`, 'error');
    });

    await mostrarPantallaLogin();

    // ✅ Ya no va res aquí

    const tema = configuracion.tema || 'claro';
    const colorPrimario = configuracion.color_primario || '#2563eb';
    aplicarTemaYColor(tema, colorPrimario);

    setupNavigation();
    setupButtons();
    loadDashboard();
});