const trialButton = document.getElementById('choose-trial');
const fullButton = document.getElementById('choose-full');
const form = document.getElementById('activation-form');
const keyInput = document.getElementById('activation-key');
const activateButton = document.getElementById('activate-license');
const message = document.getElementById('activation-message');
const description = document.getElementById('activation-description');
const hwidOutput = document.getElementById('activation-hwid');
const copyHwidButton = document.getElementById('copy-hwid');

let selectedType = 'trial';
let trialAvailable = true;

function selectLicenseType(type) {
    selectedType = type;
    trialButton.setAttribute('aria-pressed', String(type === 'trial'));
    fullButton.setAttribute('aria-pressed', String(type === 'full'));
    description.textContent = type === 'trial'
        ? 'La prueba vence 14 días después de emitir el token; genéralo al momento de activarla.'
        : 'La licencia completa no tiene límite de días.';
    message.textContent = '';
}

trialButton.addEventListener('click', () => selectLicenseType('trial'));
fullButton.addEventListener('click', () => selectLicenseType('full'));
copyHwidButton.addEventListener('click', async () => {
    const hwid = hwidOutput.textContent.trim();
    if (!hwid || hwid === 'No disponible' || hwid === 'Consultando...') return;

    try {
        if (navigator.clipboard?.writeText) {
            await navigator.clipboard.writeText(hwid);
        } else {
            const selection = document.createElement('textarea');
            selection.value = hwid;
            selection.style.position = 'fixed';
            selection.style.opacity = '0';
            document.body.appendChild(selection);
            selection.select();
            const copied = document.execCommand('copy');
            selection.remove();
            if (!copied) throw new Error('El navegador no permitió copiar el código.');
        }
        message.textContent = 'Código de equipo copiado. Envíalo al vendedor.';
        message.classList.add('is-success');
    } catch (error) {
        console.error('No se pudo copiar el código de equipo:', error);
        message.textContent = 'No se pudo copiar automáticamente. Selecciona y copia el código mostrado.';
        message.classList.remove('is-success');
    }
});

form.addEventListener('submit', async event => {
    event.preventDefault();
    const token = keyInput.value.trim();
    if (!token || token.length > 4096) {
        message.textContent = 'Ingresa un token de licencia firmado válido.';
        return;
    }
    if (selectedType === 'trial' && !trialAvailable) {
        message.textContent = 'El período de prueba ya fue utilizado. Selecciona la licencia completa.';
        return;
    }

    activateButton.disabled = true;
    message.textContent = 'Verificando firma del token...';
    message.classList.remove('is-success');
    try {
        const result = await window.electronAPI.activateLicense({ tipo: selectedType, llave: token });
        if (!result.success) {
            message.textContent = result.message || 'No se pudo activar la licencia.';
            activateButton.disabled = false;
            return;
        }
        message.textContent = 'Licencia activada. Abriendo el sistema...';
        window.location.replace(result.requiereConsentimientoLegal ? 'legal.html' : 'index.html');
    } catch (error) {
        console.error('Error activando la licencia:', error);
        message.textContent = error.message || 'No se pudo validar la llave.';
        activateButton.disabled = false;
    }
});

async function cargarEstadoLicencia() {
    try {
        const estado = await window.electronAPI.getLicenseStatus();
        hwidOutput.textContent = estado.hwid || 'No disponible';
        trialAvailable = estado.trialAvailable === true;
        trialButton.disabled = !trialAvailable;
        if (estado.estado === 'completa' || estado.estado === 'prueba_activa') {
            window.location.replace(estado.requiereConsentimientoLegal ? 'legal.html' : 'index.html');
            return;
        }
        if (estado.estado === 'prueba_vencida') {
            selectLicenseType('full');
            trialButton.disabled = true;
            message.textContent = 'La prueba venció. Para continuar, ingresa una llave completa.';
        } else if (estado.estado === 'hwid_error') {
            trialButton.disabled = true;
            fullButton.disabled = true;
            keyInput.disabled = true;
            activateButton.disabled = true;
            message.textContent = estado.error || 'No se pudo obtener un UUID válido del sistema.';
        } else if (estado.estado === 'licencia_invalida') {
            if (!trialAvailable) {
                selectLicenseType('full');
                trialButton.disabled = true;
                message.textContent = 'La llave guardada no es válida. Ingresa una licencia completa.';
            } else {
                message.textContent = 'La licencia guardada no es válida. Activa una nueva modalidad.';
            }
        }
    } catch (error) {
        console.error('Error consultando el estado de licencia:', error);
        hwidOutput.textContent = 'No disponible';
        trialButton.disabled = true;
        fullButton.disabled = true;
        keyInput.disabled = true;
        activateButton.disabled = true;
        message.textContent = 'No se pudo consultar la licencia. Reinicia la aplicación e inténtalo de nuevo.';
    }
}

cargarEstadoLicencia();
