const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('electronAPI', {
    // Control de ventanas
    minimizeWindow: () => ipcRenderer.send('minimize-window'),
    maximizeWindow: () => ipcRenderer.send('maximize-window'),
    closeWindow: () => ipcRenderer.send('close-window'),
    
    // Base de datos
    initDatabase: () => ipcRenderer.invoke('init-database'),
    getConfiguracion: () => ipcRenderer.invoke('get-configuracion'),
    updateTasaBCV: (tasa) => ipcRenderer.invoke('update-tasa-bcv', tasa),
    updateMonedaLocal: (moneda, tasa) => ipcRenderer.invoke('update-moneda-local', moneda, tasa),
    getImpactoCambioMoneda: (moneda) => ipcRenderer.invoke('get-impacto-cambio-moneda', moneda),
    getCategorias: () => ipcRenderer.invoke('get-categorias'),
    getProductos: () => ipcRenderer.invoke('get-productos'),
    realizarBackup: () => ipcRenderer.invoke('realizar-backup'),
    buscarProductosFTS: (termino) => ipcRenderer.invoke('buscar-productos-fts', termino),
    getProductosStockBajo: () => ipcRenderer.invoke('get-productos-stock-bajo'),
    
    // CRUD Productos
    addProducto: (producto) => ipcRenderer.invoke('add-producto', producto),
    updateProducto: (id, producto) => ipcRenderer.invoke('update-producto', id, producto),
    deleteProducto: (id) => ipcRenderer.invoke('delete-producto', id),
    registrarVenta: (ventaData) => ipcRenderer.invoke('registrar-venta', ventaData),
    getVentasDia: () => ipcRenderer.invoke('get-ventas-dia'),
    buscarProductosFiltros: (filtros) => ipcRenderer.invoke('buscar-productos-filtros', filtros),

    // COMPRAS/PROVEEDORES
    getProveedores: () => ipcRenderer.invoke('get-proveedores'),
    addProveedor: (proveedor) => ipcRenderer.invoke('add-proveedor', proveedor),
    updateProveedor: (id, proveedor) => ipcRenderer.invoke('update-proveedor', id, proveedor),
    deleteProveedor: (id) => ipcRenderer.invoke('delete-proveedor', id),
    crearOrdenCompra: (ordenData) => ipcRenderer.invoke('crear-orden-compra', ordenData),
    recibirOrden: (ordenId, items) => ipcRenderer.invoke('recibir-orden', ordenId, items),
    getOrdenesCompra: () => ipcRenderer.invoke('get-ordenes-compra'),
    getOrdenDetalle: (ordenId) => ipcRenderer.invoke('get-orden-detalle', ordenId),
    updateOrdenCompra: (id, datos) => ipcRenderer.invoke('update-orden-compra', id, datos),
    updateOrdenCompleta: (id, ordenData) => ipcRenderer.invoke('update-orden-completa', id, ordenData),

    // REPORTES
    getHistorialVentas: () => ipcRenderer.invoke('get-historial-ventas'),
    getTotalesReportes: () => ipcRenderer.invoke('get-totales-reportes'),
    getReporteInventario: (filtros) => ipcRenderer.invoke('get-reporte-inventario', filtros),
    getVentasExportacionCSV: () => ipcRenderer.invoke('get-ventas-exportacion-csv'),
    getVentasArchivadas: (paginacion) => ipcRenderer.invoke('get-ventas-archivadas', paginacion),
    getDetallesVentaArchivada: (ventaId) => ipcRenderer.invoke('get-detalles-venta-archivada', ventaId),
    
    // Clientes
    getClientes: () => ipcRenderer.invoke('get-clientes'),
    addCliente: (cliente) => ipcRenderer.invoke('add-cliente', cliente),
    asignarDeuda: (data) => ipcRenderer.invoke('asignar-deuda', data),
    abonarDeudaCliente: (datos) => ipcRenderer.invoke('abonar-deuda', datos),
    getDetallesDeuda: (clienteId) => ipcRenderer.invoke('get-detalles-deuda', clienteId),

   // Usuarios
    validarLogin: (datos) => ipcRenderer.invoke('validar-login', datos),
   cambiarClaveObligatoria: (clave) => ipcRenderer.invoke('cambiar-clave-obligatoria', clave),
   cerrarSesion: () => ipcRenderer.invoke('cerrar-sesion'),
    updateCredenciales: (datos) => ipcRenderer.invoke('update-credenciales', datos), 
    setUsuarioActual: (usuarioId) => ipcRenderer.invoke('set-usuario-actual', usuarioId),

    onAutoSalesExportError: (callback) => {
        ipcRenderer.on('auto-sales-export-error', (event, message) => callback(message));
    },

    //Config
    updateConfig: (datos) => ipcRenderer.invoke('update-config', datos),
    listarBackups: () => ipcRenderer.invoke('listar-backups'),
    getAppVersion: () => ipcRenderer.invoke('get-app-version'),
    restaurarBackup: (ruta) => ipcRenderer.invoke('restaurar-backup', ruta),
    eliminarBackup: (ruta) => ipcRenderer.invoke('eliminar-backup', ruta),
    getVersions: () => ipcRenderer.invoke('get-versions'),
    getLicenseStatus: () => ipcRenderer.invoke('get-license-status'),
    activateLicense: (datos) => ipcRenderer.invoke('activate-license', datos),

    // Documentos legales
    getLegalDocuments: () => ipcRenderer.invoke('get-legal-documents'),
    acceptLegalConsent: (version) => ipcRenderer.invoke('accept-legal-consent', version),
    rejectLegalConsent: () => ipcRenderer.invoke('reject-legal-consent'),
});