const tabsContainer = document.getElementById('legal-tabs');
const contentContainer = document.getElementById('legal-content');
const acceptButton = document.getElementById('btn-aceptar');
const rejectButton = document.getElementById('btn-rechazar');
const message = document.getElementById('legal-message');
const versionLabel = document.getElementById('legal-version');

let documentos = [];
let versionActual = '';
let documentoActivo = 0;

function mostrarDocumento(indice) {
    const documento = documentos[indice];
    if (!documento) return;
    documentoActivo = indice;

    document.querySelectorAll('.legal-tab').forEach((tab, posicion) => {
        tab.setAttribute('aria-selected', String(posicion === indice));
        tab.tabIndex = posicion === indice ? 0 : -1;
    });

    contentContainer.replaceChildren();
    const titulo = document.createElement('h2');
    titulo.textContent = documento.titulo;
    const cuerpo = document.createElement('div');
    cuerpo.textContent = documento.contenido;
    contentContainer.append(titulo, cuerpo);
    contentContainer.scrollTop = 0;
}

function renderizarDocumentos() {
    tabsContainer.replaceChildren();
    documentos.forEach((documento, indice) => {
        const tab = document.createElement('button');
        tab.type = 'button';
        tab.className = 'legal-tab';
        tab.setAttribute('role', 'tab');
        tab.setAttribute('aria-selected', String(indice === documentoActivo));
        tab.tabIndex = indice === documentoActivo ? 0 : -1;
        tab.textContent = documento.titulo;
        tab.addEventListener('click', () => mostrarDocumento(indice));
        tab.addEventListener('keydown', evento => {
            if (evento.key !== 'ArrowRight' && evento.key !== 'ArrowLeft') return;
            evento.preventDefault();
            const siguiente = evento.key === 'ArrowRight'
                ? (indice + 1) % documentos.length
                : (indice - 1 + documentos.length) % documentos.length;
            mostrarDocumento(siguiente);
            tabsContainer.querySelectorAll('.legal-tab')[siguiente]?.focus();
        });
        tabsContainer.appendChild(tab);
    });
    mostrarDocumento(0);
}

async function cargarDocumentos() {
    try {
        const respuesta = await window.electronAPI.getLegalDocuments();
        documentos = Array.isArray(respuesta?.documents) ? respuesta.documents : [];
        versionActual = respuesta?.version || '';
        if (documentos.length === 0) {
            throw new Error('No hay documentos legales configurados.');
        }
        versionLabel.textContent = `Versión de los documentos: ${versionActual}`;
        renderizarDocumentos();
        acceptButton.disabled = false;
    } catch (error) {
        console.error('No se pudieron cargar los documentos legales:', error);
        contentContainer.textContent = 'No se pudieron cargar los documentos legales. Reinicia la aplicación e inténtalo de nuevo.';
        message.textContent = error.message || 'Error al cargar los documentos.';
        acceptButton.disabled = true;
        rejectButton.disabled = true;
    }
}

acceptButton.addEventListener('click', async () => {
    if (!versionActual) return;
    acceptButton.disabled = true;
    rejectButton.disabled = true;
    message.textContent = 'Guardando tu aceptación...';
    try {
        await window.electronAPI.acceptLegalConsent(versionActual);
        message.textContent = 'Aceptación registrada. Abriendo GestoGo...';
        window.location.replace('index.html');
    } catch (error) {
        console.error('No se pudo registrar la aceptación:', error);
        message.textContent = error.message || 'No se pudo registrar la aceptación.';
        acceptButton.disabled = false;
        rejectButton.disabled = false;
    }
});

rejectButton.addEventListener('click', async () => {
    acceptButton.disabled = true;
    rejectButton.disabled = true;
    message.textContent = 'Has rechazado los documentos. Se cerrará GestoGo.';
    try {
        await window.electronAPI.rejectLegalConsent();
    } catch (error) {
        console.error('No se pudo cerrar la aplicación tras el rechazo:', error);
        message.textContent = 'No se pudo cerrar la aplicación. Ciérrala manualmente.';
        rejectButton.disabled = false;
    }
});

cargarDocumentos();
