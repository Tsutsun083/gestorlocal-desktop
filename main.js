const { app, BrowserWindow, Menu, ipcMain, dialog } = require('electron');
const path = require('path');
const sqlite3 = require('sqlite3').verbose();
const fs = require('fs');
const crypto = require('crypto');
const { execFile } = require('child_process');
const { TRIAL_DURATION_MS, calcularEstadoPrueba } = require('./src/main/trialManager');
const {
  crearBackupValidado,
  crearCopiaConsistente,
  reemplazarBaseDeDatosValidada,
  validarBaseDeDatos
} = require('./src/main/backupManager');
const {
  ejecutarConVentasEnPausa,
  registrarAbonoEnTransaccion,
  registrarVentaEnTransaccion
} = require('./src/main/salesTransaction');
const {
  crearHuellaEquipo,
  verificarLicenciaFirmada
} = require('./src/main/licenseManager');
const { migrarMonedaLocal } = require('./src/main/currencyMigration');
const { LEGAL_DOCUMENTS } = require('./src/legal/legalDocuments');

const TIPOS_LICENCIA = new Set(['trial', 'full']);
const MONEDAS_LOCALES = new Set(['VES', 'ARS']);

let mainWindow;
let db;
let dbReadyPromise;
let dbResolve;
let dbReject;
let sesionActiva = null;
let cierreAppEnProgreso = false;
let exportacionVentasEnCurso = false;
let inicioAppCompletado = false;
let hwidPromise = null;
let licenciaActiva = null;
let monitorLicencia = null;
let redireccionActivacionEnCurso = false;
let mostrandoActivacion = false;
let activacionLicenciaEnCurso = false;
let consentimientoLegalAceptado = false;

function reiniciarEstadoListoBaseDatos() {
  dbReadyPromise = new Promise((resolve, reject) => {
    dbResolve = resolve;
    dbReject = reject;
  });
}

reiniciarEstadoListoBaseDatos();

function generarCredenciales(clave) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(clave, salt, 64).toString('hex');
  return { salt, hash };
}

function verificarClave(clave, hashGuardado, salt) {
  if (!salt) {
    const hashAnterior = crypto.createHash('sha256').update(clave).digest('hex');
    const esperado = Buffer.from(hashGuardado, 'hex');
    const recibido = Buffer.from(hashAnterior, 'hex');
    return esperado.length === recibido.length && crypto.timingSafeEqual(esperado, recibido);
  }

  const esperado = Buffer.from(hashGuardado, 'hex');
  if (esperado.length !== 64) return false;
  const recibido = crypto.scryptSync(clave, salt, 64);
  return crypto.timingSafeEqual(esperado, recibido);
}

function registrarIPC(channel, roles, handler, permitirCambioClave = false) {
  ipcMain.handle(channel, async (event, ...args) => {
    if (!comprobarAccesoLicenciado()) {
      throw new Error('Activa una licencia válida para continuar.');
    }
    if (!consentimientoLegalAceptado) {
      throw new Error('Debes aceptar los términos y la política de privacidad para continuar.');
    }
    if (!sesionActiva || event.sender.id !== sesionActiva.webContentsId) {
      throw new Error('Se requiere una sesión activa para realizar esta operación.');
    }
    if (sesionActiva.debeCambiarClave && !permitirCambioClave) {
      throw new Error('Debes cambiar tu contraseña antes de continuar.');
    }
    if (roles && !roles.includes(sesionActiva.rol)) {
      throw new Error('No tienes permiso para realizar esta operación.');
    }
    return handler(event, ...args);
  });
}

function registrarIPCPublico(channel, handler) {
  ipcMain.handle(channel, async (event, ...args) => {
    if (event.sender !== mainWindow?.webContents) {
      throw new Error('Origen IPC no autorizado.');
    }
    return handler(event, ...args);
  });
}

function obtenerUuidConPowerShell() {
  return new Promise((resolve, reject) => {
    const script = [
      "[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding $false",
      "$ErrorActionPreference = 'Stop'",
      "$systemUuid = Get-CimInstance -ClassName Win32_ComputerSystemProduct -ErrorAction Stop | Select-Object -First 1 -ExpandProperty UUID",
      "[PSCustomObject]@{ SystemUuid = $systemUuid } | ConvertTo-Json -Compress"
    ].join('; ');

    execFile(
      'powershell.exe',
      ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', script],
      { windowsHide: true, timeout: 8000, maxBuffer: 1024 * 1024 },
      (error, stdout) => {
        if (error) {
          reject(new Error('No se pudo consultar el identificador del equipo con PowerShell CIM.'));
          return;
        }

        let identificadores;
        try {
          identificadores = JSON.parse(String(stdout || '').replace(/^\uFEFF/, '').trim());
        } catch (parseError) {
          reject(new Error('PowerShell CIM devolvió una respuesta inválida al consultar el identificador.'));
          return;
        }

        resolve(identificadores?.SystemUuid);
      }
    );
  });
}

function obtenerUuidConWmic() {
  return new Promise((resolve, reject) => {
    execFile(
      'wmic',
      ['csproduct', 'get', 'uuid'],
      { windowsHide: true, timeout: 5000, maxBuffer: 1024 * 1024 },
      (error, stdout) => {
        if (error) {
          reject(new Error('No se pudo consultar el UUID del sistema con WMIC.'));
          return;
        }

        const uuidSistema = String(stdout || '')
          .split(/\r?\n/)
          .map(line => line.trim())
          .find(line => line && !/^uuid$/i.test(line));
        if (!uuidSistema) {
          reject(new Error('WMIC no devolvió el UUID del sistema.'));
          return;
        }
        resolve(uuidSistema);
      }
    );
  });
}

async function obtenerHwidDesdeHardware() {
  let errorPowerShell;
  try {
    const uuidSistema = await obtenerUuidConPowerShell();
    const hwid = crearHuellaEquipo({ uuidSistema });
    if (hwid) return hwid;
    errorPowerShell = new Error('PowerShell CIM no devolvió un UUID válido.');
  } catch (error) {
    errorPowerShell = error;
  }

  try {
    const uuidSistema = await obtenerUuidConWmic();
    const hwid = crearHuellaEquipo({ uuidSistema });
    if (hwid) return hwid;
    throw new Error('WMIC devolvió un UUID genérico o no válido.');
  } catch (errorWmic) {
    throw new Error(
      `No se pudo obtener un UUID válido del sistema. PowerShell: ${errorPowerShell.message} WMIC: ${errorWmic.message}`
    );
  }
}

function obtenerHwid() {
  if (!hwidPromise) {
    if (process.platform !== 'win32') {
      return Promise.reject(new Error('La activación por identificadores de hardware está disponible únicamente en Windows.'));
    }
    hwidPromise = obtenerHwidDesdeHardware().catch(error => {
      hwidPromise = null;
      throw error;
    });
  }
  return hwidPromise;
}

async function obtenerEstadoLicencia() {
  await dbReadyPromise;
  let hwid;
  try {
    hwid = await obtenerHwid();
  } catch (error) {
    licenciaActiva = null;
    return {
      estado: 'hwid_error',
      hwid: null,
      trialAvailable: false,
      error: error.message
    };
  }

  const licencia = await consultar(
    'SELECT clave, tipo, hwid, activada_en FROM licencia_app WHERE id = 1'
  );
  const trialYaUsado = licencia?.tipo === 'trial'
    && licencia.hwid === hwid;

  if (!licencia) {
    licenciaActiva = null;
    return { estado: 'sin_licencia', hwid, trialAvailable: true };
  }

  const validacion = verificarLicenciaFirmada(licencia.clave, hwid);
  const payload = validacion.payload;
  const licenciaDelEquipo = licencia.hwid === hwid
    && payload?.hwid === hwid
    && payload?.type === licencia.tipo;

  if (!validacion.valid && validacion.reason === 'expired'
      && licenciaDelEquipo && licencia.tipo === 'trial') {
    const prueba = calcularEstadoPrueba(payload.issuedAt);
    licenciaActiva = {
      tipo: 'trial',
      hwid,
      activada_en: payload.issuedAt,
      clave: licencia.clave
    };
    bloquearPorVencimiento();
    return {
      ...prueba,
      estado: 'prueba_vencida',
      tipo: 'trial',
      hwid,
      trialAvailable: false
    };
  }

  if (!validacion.valid || !licenciaDelEquipo) {
    licenciaActiva = null;
    return {
      estado: 'licencia_invalida',
      hwid,
      trialAvailable: !trialYaUsado
    };
  }

  if (licencia.tipo === 'full') {
    licenciaActiva = {
      tipo: 'full',
      hwid,
      activada_en: payload.issuedAt,
      clave: licencia.clave
    };
    return {
      estado: 'completa',
      tipo: 'full',
      hwid,
      diasRestantes: null,
      venceEn: null,
      trialAvailable: false
    };
  }

  const activadaEn = payload.issuedAt;
  if (!Number.isSafeInteger(activadaEn) || activadaEn <= 0) {
    licenciaActiva = null;
    return {
      estado: 'licencia_invalida',
      hwid,
      trialAvailable: false
    };
  }

  let prueba;
  try {
    prueba = calcularEstadoPrueba(activadaEn);
  } catch (error) {
    licenciaActiva = null;
    console.error('La fecha de activación de la prueba no es válida:', error);
    return { estado: 'licencia_invalida', hwid, trialAvailable: false };
  }
  if (prueba.estado === 'expired') {
    licenciaActiva = { ...licencia };
    bloquearPorVencimiento();
    return {
      ...prueba,
      estado: 'prueba_vencida',
      tipo: 'trial',
      hwid,
      trialAvailable: false
    };
  }

  licenciaActiva = {
    tipo: 'trial',
    hwid,
    activada_en: activadaEn,
    clave: licencia.clave
  };
  return {
    ...prueba,
    estado: 'prueba_activa',
    tipo: 'trial',
    hwid,
    trialAvailable: false
  };
}

function bloquearPorVencimiento() {
  if (redireccionActivacionEnCurso) return;
  redireccionActivacionEnCurso = true;
  licenciaActiva = null;
  if (monitorLicencia) {
    clearInterval(monitorLicencia);
    monitorLicencia = null;
  }
  sesionActiva = null;
  if (db) db.run('DELETE FROM usuario_actual');
  if (mainWindow && !mainWindow.isDestroyed() && !mostrandoActivacion) {
    mostrandoActivacion = true;
    mainWindow.loadFile('activation.html')
      .catch(error => console.error('No se pudo mostrar la pantalla de activación:', error))
      .finally(() => { redireccionActivacionEnCurso = false; });
  } else {
    redireccionActivacionEnCurso = false;
  }
}

function comprobarAccesoLicenciado() {
  if (!licenciaActiva) return false;
  if (licenciaActiva.tipo === 'full') return true;

  const vencimiento = Number(licenciaActiva.activada_en) + TRIAL_DURATION_MS;
  if (Date.now() < vencimiento) return true;

  bloquearPorVencimiento();
  return false;
}

function iniciarMonitorLicencia() {
  if (monitorLicencia) {
    clearInterval(monitorLicencia);
    monitorLicencia = null;
  }
  if (licenciaActiva?.tipo !== 'trial') return;
  monitorLicencia = setInterval(() => {
    if (licenciaActiva?.tipo === 'trial') comprobarAccesoLicenciado();
  }, 5000);
  monitorLicencia.unref();
}

async function cargarEstadoConsentimientoLegal() {
  try {
    const fila = await consultar('SELECT version FROM consentimiento_legal WHERE id = 1');
    consentimientoLegalAceptado = fila?.version === LEGAL_DOCUMENTS.version;
  } catch (error) {
    console.error('No se pudo consultar el consentimiento legal:', error);
    consentimientoLegalAceptado = false;
  }
  return consentimientoLegalAceptado;
}

function licenciaPermiteAcceso(estadoLicencia) {
  return ['completa', 'prueba_activa'].includes(estadoLicencia?.estado);
}
// ============================================
// BASE DE DATOS
// ============================================
function getDatabasePath() {
  // Se conserva el nombre histórico del archivo para no romper instalaciones
  // existentes que ya tienen datos, licencia y respaldos asociados.
  if (app.isPackaged) {
    return path.join(app.getPath('userData'), 'gestorlocal.db');
  }
  return path.join(__dirname, 'src', 'database', 'gestorlocal.db');
}

function initDatabase(reutilizarPromesaPendiente = false) {
  if (!reutilizarPromesaPendiente) reiniciarEstadoListoBaseDatos();
  return new Promise((resolve, reject) => {
    const dbPath = getDatabasePath();
    if (app.isPackaged && !fs.existsSync(dbPath)) {
      try {
        fs.mkdirSync(path.dirname(dbPath), { recursive: true });
        const bundledDbPath = path.join(__dirname, 'src', 'database', 'gestorlocal.db');
        if (fs.existsSync(bundledDbPath)) {
          fs.writeFileSync(dbPath, fs.readFileSync(bundledDbPath));
        }
      } catch (err) {
        reject(err);
        return;
      }
    }

    db = new sqlite3.Database(dbPath, (err) => {
      if (err) {
        console.error('❌ Error:', err);
        dbReject(err);
        reject(err);
        return;
      }
      console.log('✅ Conectado a SQLite');

      db.configure('busyTimeout', 10000);
      ejecutar('PRAGMA foreign_keys = ON')
        .then(() => ejecutar('PRAGMA journal_mode = WAL'))
        .then(() => ejecutar('PRAGMA synchronous = FULL'))
        .then(() => crearTablas())
        .then(() => crearRespaldoSiFaltaMigracionMoneda())
        .then(() => ejecutar('DELETE FROM usuario_actual'))
        .then(() => {
          return migrarEsquema();
        })
        .then(() => {
          crearIndices();
          return asegurarIndiceProductosFTS();
        })
        .then(() => asegurarUsuariosIniciales())
        .then(() => {
          dbResolve();
          resolve();
        })
        .catch((initError) => {
          dbReject(initError);
          reject(initError);
        });
    });
  });
}

function ejecutar(sql, parametros = []) {
  return new Promise((resolve, reject) => {
    db.run(sql, parametros, function(error) {
      if (error) reject(error);
      else resolve(this);
    });
  });
}

function consultar(sql, parametros = []) {
  return new Promise((resolve, reject) => {
    db.get(sql, parametros, (error, row) => {
      if (error) reject(error);
      else resolve(row);
    });
  });
}

function consultarTodos(sql, parametros = []) {
  return new Promise((resolve, reject) => {
    db.all(sql, parametros, (error, rows) => {
      if (error) reject(error);
      else resolve(rows);
    });
  });
}

async function agregarColumnasSiFaltan(tabla, columnas) {
  const existentes = await consultarTodos(`PRAGMA table_info(${tabla})`);
  const nombres = new Set(existentes.map(columna => columna.name));
  for (const columna of columnas) {
    if (!nombres.has(columna.nombre)) {
      await ejecutar(`ALTER TABLE ${tabla} ADD COLUMN ${columna.definicion}`);
    }
  }
}

async function migrarDetallesVentaACascade() {
  const tabla = await consultar(
    "SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'venta_detalles'"
  );
  if (!tabla?.sql || /ON\s+DELETE\s+CASCADE/i.test(tabla.sql)) return;

  await ejecutar('BEGIN TRANSACTION');
  try {
    await ejecutar(`CREATE TABLE venta_detalles_migracion (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      venta_id INTEGER,
      producto_id INTEGER,
      cantidad REAL NOT NULL,
      precio_unitario REAL NOT NULL,
      subtotal REAL NOT NULL,
      tipo_ingreso TEXT,
      unidad TEXT,
      tasa_bcv REAL DEFAULT 1.0,
      FOREIGN KEY (venta_id) REFERENCES ventas(id) ON DELETE CASCADE,
      FOREIGN KEY (producto_id) REFERENCES productos(id)
    )`);
    await ejecutar(`INSERT INTO venta_detalles_migracion
      (id, venta_id, producto_id, cantidad, precio_unitario, subtotal, tipo_ingreso, unidad, tasa_bcv)
      SELECT id, venta_id, producto_id, cantidad, precio_unitario, subtotal, tipo_ingreso, unidad, tasa_bcv
      FROM venta_detalles`);
    await ejecutar('DROP TABLE venta_detalles');
    await ejecutar('ALTER TABLE venta_detalles_migracion RENAME TO venta_detalles');
    await ejecutar('CREATE INDEX IF NOT EXISTS idx_venta_det_producto ON venta_detalles(producto_id)');
    await ejecutar('COMMIT');
  } catch (error) {
    await ejecutar('ROLLBACK');
    throw error;
  }
}

async function migrarEstadosYRecepcionesCompra() {
  await agregarColumnasSiFaltan('detalle_compra', [
    { nombre: 'cantidad_recibida', definicion: 'cantidad_recibida REAL NOT NULL DEFAULT 0' }
  ]);

  const tabla = await consultar(
    "SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'ordenes_compra'"
  );
  if (!tabla?.sql || !/['"]parcial['"]/i.test(tabla.sql) || !/['"]completada['"]/i.test(tabla.sql)) {
    await ejecutar('PRAGMA foreign_keys = OFF');
    let transaccionIniciada = false;
    try {
      await ejecutar('BEGIN TRANSACTION');
      transaccionIniciada = true;
      await ejecutar(`CREATE TABLE ordenes_compra_migracion (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        proveedor_id INTEGER,
        fecha_orden DATETIME DEFAULT CURRENT_TIMESTAMP,
        fecha_recibido DATETIME,
        estado TEXT DEFAULT 'pendiente' CHECK(estado IN ('pendiente','parcial','completada','cancelado')),
        total REAL,
        observaciones TEXT,
        FOREIGN KEY (proveedor_id) REFERENCES proveedores(id)
      )`);
      await ejecutar(`INSERT INTO ordenes_compra_migracion
        (id, proveedor_id, fecha_orden, fecha_recibido, estado, total, observaciones)
        SELECT id, proveedor_id, fecha_orden, fecha_recibido,
          CASE WHEN estado = 'recibido' THEN 'completada' ELSE estado END,
          total, observaciones
        FROM ordenes_compra`);
      await ejecutar('DROP TABLE ordenes_compra');
      await ejecutar('ALTER TABLE ordenes_compra_migracion RENAME TO ordenes_compra');
      await ejecutar(`UPDATE detalle_compra
        SET cantidad_recibida = cantidad
        WHERE orden_id IN (SELECT id FROM ordenes_compra WHERE estado = 'completada')`);
      await ejecutar('COMMIT');
      transaccionIniciada = false;
    } catch (error) {
      if (transaccionIniciada) await ejecutar('ROLLBACK');
      throw error;
    } finally {
      await ejecutar('PRAGMA foreign_keys = ON');
    }
  } else {
    await ejecutar(`UPDATE detalle_compra
      SET cantidad_recibida = cantidad
      WHERE cantidad_recibida = 0
        AND orden_id IN (SELECT id FROM ordenes_compra WHERE estado = 'completada')`);
  }
}

async function crearRespaldoSiFaltaMigracionMoneda() {
  const columnasConfiguracion = (await consultarTodos('PRAGMA table_info(configuracion)'))
    .map(columna => columna.name);
  const columnasVentas = (await consultarTodos('PRAGMA table_info(ventas)'))
    .map(columna => columna.name);
  const requiereMigracion = !columnasConfiguracion.includes('moneda_local') ||
    !columnasVentas.includes('moneda_local');
  if (!requiereMigracion) return;

  const backupDir = path.join(app.getPath('userData'), 'backups');
  try {
    const backupPath = await crearBackupValidado(db, sqlite3, backupDir);
    console.log(`✅ Respaldo validado previo a la migración de moneda: ${backupPath}`);
    return;
  } catch (error) {
    console.warn('⚠️ No se pudo validar el respaldo previo a la migración; se guardará una copia consistente.', error);
  }

  // Si la base tiene relaciones heredadas inválidas, se conserva igualmente
  // una copia consistente para una recuperación manual antes de migrar.
  const fallbackPath = path.join(backupDir, `gestogo-previo-migracion-${Date.now()}.db`);
  const copia = await crearCopiaConsistente(db, fallbackPath);
  console.log(`✅ Copia consistente previa a la migración de moneda: ${copia}`);
}

async function migrarEsquema() {
  await agregarColumnasSiFaltan('configuracion', [
    { nombre: 'rif', definicion: 'rif TEXT' },
    { nombre: 'pago_movil_info', definicion: 'pago_movil_info TEXT' },
    { nombre: 'foto_negocio', definicion: 'foto_negocio TEXT' },
    { nombre: 'tema', definicion: "tema TEXT DEFAULT 'claro'" },
    { nombre: 'color_primario', definicion: "color_primario TEXT DEFAULT '#2563eb'" }
  ]);
  await agregarColumnasSiFaltan('usuarios', [
    { nombre: 'password_salt', definicion: 'password_salt TEXT' },
    { nombre: 'debe_cambiar_clave', definicion: 'debe_cambiar_clave INTEGER NOT NULL DEFAULT 1' }
  ]);
  await migrarDetallesVentaACascade();
  await migrarEstadosYRecepcionesCompra();
  await migrarMonedaLocal({ agregarColumnasSiFaltan, ejecutar });
  await migrarMovimientosInventario();
  await ejecutar(`CREATE TRIGGER IF NOT EXISTS tr_ordenes_estado_update
    AFTER UPDATE OF estado ON ordenes_compra
    BEGIN
      INSERT INTO logs_auditoria (usuario, tabla, registro_id, accion, campo, valor_anterior, valor_nuevo)
      VALUES (COALESCE((SELECT id FROM usuario_actual LIMIT 1), 0), 'ordenes_compra',
        NEW.id, 'UPDATE', 'estado', OLD.estado, NEW.estado);
    END`);
  await ejecutar(`CREATE TRIGGER IF NOT EXISTS tr_ordenes_total_update
    AFTER UPDATE OF total ON ordenes_compra
    BEGIN
      INSERT INTO logs_auditoria (usuario, tabla, registro_id, accion, campo, valor_anterior, valor_nuevo)
      VALUES (COALESCE((SELECT id FROM usuario_actual LIMIT 1), 0), 'ordenes_compra',
        NEW.id, 'UPDATE', 'total', OLD.total, NEW.total);
    END`);
  const erroresFK = await consultarTodos('PRAGMA foreign_key_check');
  if (erroresFK.length > 0) {
    throw new Error(`La migración dejó ${erroresFK.length} relaciones foráneas inválidas.`);
  }
}

async function migrarMovimientosInventario() {
  await ejecutar(`CREATE TABLE IF NOT EXISTS movimientos_inventario (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    fecha DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    tipo TEXT NOT NULL CHECK (tipo IN ('entrada', 'salida')),
    motivo TEXT NOT NULL,
    producto_id INTEGER NOT NULL,
    cantidad REAL NOT NULL CHECK (cantidad > 0),
    unidad TEXT,
    valor_unitario_bs REAL,
    valor_unitario_usd REAL,
    tasa_bcv REAL,
    moneda_local TEXT NOT NULL DEFAULT 'VES',
    referencia_origen TEXT,
    referencia_id INTEGER,
    referencia_detalle_id INTEGER,
    observaciones TEXT,
    FOREIGN KEY (producto_id) REFERENCES productos(id)
  )`);
  await agregarColumnasSiFaltan('movimientos_inventario', [
    { nombre: 'moneda_local', definicion: "moneda_local TEXT NOT NULL DEFAULT 'VES'" }
  ]);
  await ejecutar("UPDATE movimientos_inventario SET moneda_local = 'VES' WHERE moneda_local IS NULL OR moneda_local = ''");
  await ejecutar('CREATE INDEX IF NOT EXISTS idx_movimientos_inventario_fecha ON movimientos_inventario(fecha DESC, id DESC)');
  await ejecutar('CREATE INDEX IF NOT EXISTS idx_movimientos_inventario_producto ON movimientos_inventario(producto_id, fecha DESC)');
  await ejecutar('CREATE INDEX IF NOT EXISTS idx_movimientos_inventario_referencia ON movimientos_inventario(referencia_origen, referencia_detalle_id)');

  await ejecutar(`INSERT INTO movimientos_inventario
    (fecha, tipo, motivo, producto_id, cantidad, unidad, valor_unitario_bs, valor_unitario_usd,
     tasa_bcv, moneda_local, referencia_origen, referencia_id, referencia_detalle_id, observaciones)
    SELECT v.fecha, 'salida', 'venta', vd.producto_id, vd.cantidad, vd.unidad,
      vd.precio_unitario,
      CASE WHEN COALESCE(v.tasa_bcv, vd.tasa_bcv, 0) > 0
        THEN vd.precio_unitario / COALESCE(NULLIF(v.tasa_bcv, 0), NULLIF(vd.tasa_bcv, 0))
        ELSE NULL END,
      COALESCE(NULLIF(v.tasa_bcv, 0), NULLIF(vd.tasa_bcv, 0)), COALESCE(v.moneda_local, 'VES'),
      'venta', v.id, vd.id, 'Importado del historial de ventas'
    FROM venta_detalles vd
    JOIN ventas v ON v.id = vd.venta_id
    WHERE vd.producto_id IS NOT NULL
      AND NOT EXISTS (
        SELECT 1 FROM movimientos_inventario mi
        WHERE mi.referencia_origen = 'venta' AND mi.referencia_detalle_id = vd.id
      )`);
  await ejecutar(`INSERT INTO movimientos_inventario
    (fecha, tipo, motivo, producto_id, cantidad, unidad, valor_unitario_bs, valor_unitario_usd,
     tasa_bcv, moneda_local, referencia_origen, referencia_id, referencia_detalle_id, observaciones)
    SELECT va.fecha, 'salida', 'venta', vda.producto_id, vda.cantidad, vda.unidad,
      vda.precio_unitario,
      CASE WHEN COALESCE(va.tasa_bcv, vda.tasa_bcv, 0) > 0
        THEN vda.precio_unitario / COALESCE(NULLIF(va.tasa_bcv, 0), NULLIF(vda.tasa_bcv, 0))
        ELSE NULL END,
      COALESCE(NULLIF(va.tasa_bcv, 0), NULLIF(vda.tasa_bcv, 0)), COALESCE(va.moneda_local, 'VES'),
      'venta_archivada', va.id, vda.id, 'Importado del historial de ventas archivadas'
    FROM venta_detalles_archivadas vda
    JOIN ventas_archivadas va ON va.id = vda.venta_id
    WHERE vda.producto_id IS NOT NULL
      AND EXISTS (SELECT 1 FROM productos p WHERE p.id = vda.producto_id)
      AND NOT EXISTS (
        SELECT 1 FROM movimientos_inventario mi
        WHERE mi.referencia_origen = 'venta_archivada' AND mi.referencia_detalle_id = vda.id
      )`);
  await ejecutar(`INSERT INTO movimientos_inventario
    (fecha, tipo, motivo, producto_id, cantidad, unidad, valor_unitario_bs, valor_unitario_usd,
     tasa_bcv, moneda_local, referencia_origen, referencia_id, referencia_detalle_id, observaciones)
    SELECT COALESCE(o.fecha_recibido, o.fecha_orden), 'entrada', 'compra', d.producto_id,
      d.cantidad_recibida, p.unidad_medida, d.precio_unitario * COALESCE(NULLIF(c.tasa_bcv_actual, 0), 1),
      d.precio_unitario, COALESCE(NULLIF(c.tasa_bcv_actual, 0), 1), COALESCE(c.moneda_local, 'VES'),
      'compra_legacy', o.id, d.id, 'Importado de cantidades recibidas en órdenes existentes'
    FROM detalle_compra d
    JOIN ordenes_compra o ON o.id = d.orden_id
    JOIN productos p ON p.id = d.producto_id
    LEFT JOIN configuracion c ON c.id = 1
    WHERE d.cantidad_recibida > 0
      AND NOT EXISTS (
        SELECT 1 FROM movimientos_inventario mi
        WHERE mi.referencia_origen = 'compra_legacy' AND mi.referencia_detalle_id = d.id
      )`);
}

async function asegurarUsuariosIniciales() {
  const fila = await consultar('SELECT COUNT(*) AS cantidad FROM usuarios');
  if (fila.cantidad > 0) return;

  for (const usuario of [
    { username: 'admin', password: 'admin123', rol: 'admin' },
    { username: 'vendedor', password: 'ventas123', rol: 'vendedor' }
  ]) {
    const credenciales = generarCredenciales(usuario.password);
    await ejecutar(
      `INSERT INTO usuarios (username, password, password_salt, debe_cambiar_clave, rol)
       VALUES (?, ?, ?, 1, ?)`,
      [usuario.username, credenciales.hash, credenciales.salt, usuario.rol]
    );
  }
  console.log('Usuarios iniciales creados; deben cambiar su contraseña al ingresar.');
}

function asegurarIndiceProductosFTS() {
  return new Promise((resolve, reject) => {
    db.get('PRAGMA user_version', (err, row) => {
      if (err) return reject(err);
      if ((row?.user_version || 0) >= 1) return resolve();

      db.run("INSERT INTO productos_fts(productos_fts) VALUES('rebuild')", (rebuildError) => {
        if (rebuildError) return reject(rebuildError);
        db.run('PRAGMA user_version = 1', (versionError) => {
          if (versionError) reject(versionError);
          else resolve();
        });
      });
    });
  });
}

function crearTablas() {
  return new Promise((resolve, reject) => {
    // 🔥 ACTIVAR FOREIGN KEYS (importante para integridad referencial)
    db.run("PRAGMA foreign_keys = ON");

    db.serialize(() => {

      // ==================================================
      // USUARIOS
      // ==================================================
      db.run(`CREATE TABLE IF NOT EXISTS usuarios (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        username TEXT UNIQUE NOT NULL,
        password TEXT NOT NULL,
        rol TEXT NOT NULL CHECK(rol IN ('admin', 'vendedor')),
        password_salt TEXT,
        debe_cambiar_clave INTEGER NOT NULL DEFAULT 1
      )`);

      // ==================================================
      // CATEGORÍAS
      // ==================================================
      db.run(`CREATE TABLE IF NOT EXISTS categorias (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        nombre TEXT NOT NULL UNIQUE,
        icono TEXT DEFAULT '📦',
        color TEXT DEFAULT '#667eea',
        orden INTEGER DEFAULT 0,
        activa INTEGER DEFAULT 1
      )`);

      // ==================================================
      // PROVEEDORES (antes de productos por la FK)
      // ==================================================
      db.run(`CREATE TABLE IF NOT EXISTS proveedores (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        rubro TEXT,
        nombre_empresa TEXT NOT NULL,
        nombre_contacto TEXT,
        telefono TEXT,
        direccion TEXT,
        fecha_registro DATETIME DEFAULT CURRENT_TIMESTAMP
      )`);

      // ==================================================
      // PRODUCTOS
      // ==================================================
      db.run(`CREATE TABLE IF NOT EXISTS productos (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        codigo TEXT UNIQUE,
        nombre TEXT NOT NULL,
        descripcion TEXT,
        categoria_id INTEGER,
        precio_compra_usd REAL,
        margen_sugerido REAL DEFAULT 30,
        precio_base_usd REAL,
        precio_manual_bs REAL,
        precio_manual_moneda TEXT NOT NULL DEFAULT 'VES',
        usar_calculo_automatico INTEGER DEFAULT 1,
        stock_actual REAL DEFAULT 0,
        stock_minimo REAL DEFAULT 5,
        unidad_medida TEXT DEFAULT 'unidad' CHECK(unidad_medida IN ('unidad','kg','g','l','ml')),
        activo INTEGER DEFAULT 1,
        marca TEXT,
        proveedor_id INTEGER,
        fecha_vencimiento DATE,
        FOREIGN KEY (categoria_id) REFERENCES categorias(id),
        FOREIGN KEY (proveedor_id) REFERENCES proveedores(id)
      )`);

      // ==================================================
      // CLIENTES (antes de ventas por FK cliente_id)
      // ==================================================
      db.run(`CREATE TABLE IF NOT EXISTS clientes (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        nombre TEXT NOT NULL,
        ci TEXT UNIQUE,
        telefono TEXT,
        fecha_registro DATETIME DEFAULT CURRENT_TIMESTAMP,
        deuda REAL DEFAULT 0,
        deuda_moneda TEXT
      )`);

      // ==================================================
      // VENTAS (incluye cliente_id directo en el CREATE)
      // ==================================================
      db.run(`CREATE TABLE IF NOT EXISTS ventas (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        fecha DATETIME DEFAULT CURRENT_TIMESTAMP,
        total REAL,
        metodo_pago TEXT,
        subtotal REAL,
        descuento REAL DEFAULT 0,
        cliente_id INTEGER REFERENCES clientes(id),
        tasa_bcv REAL DEFAULT 1.0,
        moneda_local TEXT NOT NULL DEFAULT 'VES'
      )`);

      // ==================================================
      // DETALLES DE VENTA
      // ==================================================
      db.run(`CREATE TABLE IF NOT EXISTS venta_detalles (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        venta_id INTEGER,
        producto_id INTEGER,
        cantidad REAL NOT NULL,
        precio_unitario REAL NOT NULL,
        subtotal REAL NOT NULL,
        tipo_ingreso TEXT,
        unidad TEXT,
        tasa_bcv REAL DEFAULT 1.0,
        FOREIGN KEY (venta_id) REFERENCES ventas(id) ON DELETE CASCADE,
        FOREIGN KEY (producto_id) REFERENCES productos(id)
      )`);

      // ==================================================
      // ÓRDENES DE COMPRA Y DETALLES
      // ==================================================
      db.run(`CREATE TABLE IF NOT EXISTS ordenes_compra (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        proveedor_id INTEGER,
        fecha_orden DATETIME DEFAULT CURRENT_TIMESTAMP,
        fecha_recibido DATETIME,
        estado TEXT DEFAULT 'pendiente' CHECK(estado IN ('pendiente','parcial','completada','cancelado')),
        total REAL,
        tasa_bcv REAL,
        moneda_local TEXT NOT NULL DEFAULT 'VES',
        observaciones TEXT,
        FOREIGN KEY (proveedor_id) REFERENCES proveedores(id)
      )`);

      db.run(`CREATE TABLE IF NOT EXISTS detalle_compra (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        orden_id INTEGER,
        producto_id INTEGER,
        cantidad REAL NOT NULL,
        precio_unitario REAL NOT NULL,
        subtotal REAL NOT NULL,
        cantidad_recibida REAL NOT NULL DEFAULT 0,
        FOREIGN KEY (orden_id) REFERENCES ordenes_compra(id),
        FOREIGN KEY (producto_id) REFERENCES productos(id)
      )`);

      db.run(`CREATE TABLE IF NOT EXISTS ventas_archivadas (
        id INTEGER PRIMARY KEY,
        fecha DATETIME,
        total REAL,
        metodo_pago TEXT,
        subtotal REAL,
        descuento REAL DEFAULT 0,
        cliente_id INTEGER,
        tasa_bcv REAL,
        moneda_local TEXT NOT NULL DEFAULT 'VES',
        cliente_nombre TEXT,
        archivado_en DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
      )`);

      db.run(`CREATE TABLE IF NOT EXISTS venta_detalles_archivadas (
        id INTEGER PRIMARY KEY,
        venta_id INTEGER NOT NULL,
        producto_id INTEGER,
        producto_nombre TEXT,
        cantidad REAL NOT NULL,
        precio_unitario REAL NOT NULL,
        subtotal REAL NOT NULL,
        tipo_ingreso TEXT,
        unidad TEXT,
        tasa_bcv REAL
      )`);
      db.run(`CREATE INDEX IF NOT EXISTS idx_venta_detalles_archivadas_venta
        ON venta_detalles_archivadas(venta_id)`);
      db.run(`CREATE INDEX IF NOT EXISTS idx_ventas_archivadas_fecha
        ON ventas_archivadas(fecha)`);

      // ==================================================
      // CONFIGURACIÓN
      // ==================================================
      db.run(`CREATE TABLE IF NOT EXISTS configuracion (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        nombre_negocio TEXT DEFAULT 'Mi Negocio',
        tasa_bcv_actual REAL DEFAULT 50.00,
        moneda_local TEXT NOT NULL DEFAULT 'VES',
        fecha_actualizacion_tasa DATETIME,
        redondear_precios INTEGER DEFAULT 1,
        actualizado_en DATETIME DEFAULT CURRENT_TIMESTAMP,
        rif TEXT,
        pago_movil_info TEXT,
        foto_negocio TEXT,
        tema TEXT DEFAULT 'claro',
        color_primario TEXT DEFAULT '#2563eb'
      )`, function(err) {
        if (!err) {
          db.get(`SELECT * FROM configuracion WHERE id = 1`, (err, row) => {
            if (!row) {
              db.run(`INSERT INTO configuracion 
                (id, nombre_negocio, tasa_bcv_actual, rif, pago_movil_info, tema, color_primario) 
                VALUES (1, 'Mi Negocio', 50.00, '', '', 'claro', '#2563eb')`);
            }
          });
        }
      });

      db.run(`CREATE TABLE IF NOT EXISTS licencia_app (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        clave TEXT NOT NULL,
        tipo TEXT NOT NULL CHECK (tipo IN ('trial', 'full')),
        hwid TEXT NOT NULL,
        activada_en INTEGER NOT NULL
      )`);

      db.run(`CREATE TABLE IF NOT EXISTS consentimiento_legal (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        version TEXT NOT NULL,
        aceptado_en DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
      )`);

      // ==================================================
      // BÚSQUEDA AVANZADA FTS5
      // ==================================================
      db.run(`CREATE VIRTUAL TABLE IF NOT EXISTS productos_fts USING fts5(
        nombre, 
        descripcion,
        content=productos,
        content_rowid=id
      )`);

      // Triggers FTS5 (mantener sincronizado)
      db.run(`CREATE TRIGGER IF NOT EXISTS productos_ai AFTER INSERT ON productos BEGIN
        INSERT INTO productos_fts (rowid, nombre, descripcion) VALUES (new.id, new.nombre, new.descripcion);
      END;`);
      db.run(`CREATE TRIGGER IF NOT EXISTS productos_ad AFTER DELETE ON productos BEGIN
        INSERT INTO productos_fts (productos_fts, rowid, nombre, descripcion) VALUES('delete', old.id, old.nombre, old.descripcion);
      END;`);
      db.run(`CREATE TRIGGER IF NOT EXISTS productos_au AFTER UPDATE ON productos BEGIN
        INSERT INTO productos_fts (productos_fts, rowid, nombre, descripcion) VALUES('delete', old.id, old.nombre, old.descripcion);
        INSERT INTO productos_fts (rowid, nombre, descripcion) VALUES (new.id, new.nombre, new.descripcion);
      END;`);

      // ==================================================
      // AUDITORÍA: tabla temporal + tabla logs
      // ==================================================
      db.run("CREATE TABLE IF NOT EXISTS usuario_actual (id INTEGER PRIMARY KEY)");

      db.run(`CREATE TABLE IF NOT EXISTS logs_auditoria (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        usuario INTEGER,                                    -- 🔥 INTEGER, no TEXT
        fecha DATETIME DEFAULT CURRENT_TIMESTAMP,
        tabla TEXT NOT NULL,
        registro_id INTEGER NOT NULL,
        accion TEXT NOT NULL,
        campo TEXT,
        nombre_producto TEXT,
        nombre_cliente TEXT,
        valor_anterior TEXT,
        valor_nuevo TEXT
      )`);

      // Índices para auditoría (mejora consultas por fecha/usuario/tabla)
      db.run(`CREATE INDEX IF NOT EXISTS idx_logs_fecha ON logs_auditoria(fecha)`);
      db.run(`CREATE INDEX IF NOT EXISTS idx_logs_usuario ON logs_auditoria(usuario)`);
      db.run(`CREATE INDEX IF NOT EXISTS idx_logs_tabla ON logs_auditoria(tabla)`);

      // ==================================================
      // TRIGGERS DE AUDITORÍA (sin prefijo "temp.")
      // ==================================================

      // Productos
      db.run(`CREATE TRIGGER IF NOT EXISTS tr_productos_stock_update
      AFTER UPDATE OF stock_actual ON productos
      BEGIN
        INSERT INTO logs_auditoria (usuario, tabla, registro_id, accion, campo, valor_anterior, valor_nuevo, nombre_producto)
        VALUES (COALESCE((SELECT id FROM usuario_actual LIMIT 1), 0), 'productos', NEW.id, 'UPDATE', 'stock_actual', OLD.stock_actual, NEW.stock_actual, NEW.nombre);
      END`);

      db.run(`CREATE TRIGGER IF NOT EXISTS tr_productos_precio_usd_update
      AFTER UPDATE OF precio_base_usd ON productos
      BEGIN
        INSERT INTO logs_auditoria (usuario, tabla, registro_id, accion, campo, valor_anterior, valor_nuevo, nombre_producto)
        VALUES (COALESCE((SELECT id FROM usuario_actual LIMIT 1), 0), 'productos', NEW.id, 'UPDATE', 'precio_base_usd', OLD.precio_base_usd, NEW.precio_base_usd, NEW.nombre);
      END`);

      db.run(`CREATE TRIGGER IF NOT EXISTS tr_productos_precio_bs_update
      AFTER UPDATE OF precio_manual_bs ON productos
      BEGIN
        INSERT INTO logs_auditoria (usuario, tabla, registro_id, accion, campo, valor_anterior, valor_nuevo, nombre_producto)
        VALUES (COALESCE((SELECT id FROM usuario_actual LIMIT 1), 0), 'productos', NEW.id, 'UPDATE', 'precio_manual_bs', OLD.precio_manual_bs, NEW.precio_manual_bs, NEW.nombre);
      END`);

      db.run(`CREATE TRIGGER IF NOT EXISTS tr_productos_activo_update
      AFTER UPDATE OF activo ON productos
      BEGIN
        INSERT INTO logs_auditoria (usuario, tabla, registro_id, accion, campo, valor_anterior, valor_nuevo, nombre_producto)
        VALUES (COALESCE((SELECT id FROM usuario_actual LIMIT 1), 0), 'productos', NEW.id, 'UPDATE', 'activo', OLD.activo, NEW.activo, NEW.nombre);
      END`);

      db.run(`CREATE TRIGGER IF NOT EXISTS tr_productos_proveedor_update
      AFTER UPDATE OF proveedor_id ON productos
      BEGIN
        INSERT INTO logs_auditoria (usuario, tabla, registro_id, accion, campo, valor_anterior, valor_nuevo, nombre_producto)
        VALUES (COALESCE((SELECT id FROM usuario_actual LIMIT 1), 0), 'productos', NEW.id, 'UPDATE', 'proveedor_id', OLD.proveedor_id, NEW.proveedor_id, NEW.nombre);
      END`);

      // Clientes
      db.run(`CREATE TRIGGER IF NOT EXISTS tr_clientes_deuda_update
      AFTER UPDATE OF deuda ON clientes
      BEGIN
        INSERT INTO logs_auditoria (usuario, tabla, registro_id, accion, campo, valor_anterior, valor_nuevo, nombre_cliente)
        VALUES (COALESCE((SELECT id FROM usuario_actual LIMIT 1), 0), 'clientes', NEW.id, 'UPDATE', 'deuda', OLD.deuda, NEW.deuda, NEW.nombre);
      END`);

      db.run(`CREATE TRIGGER IF NOT EXISTS tr_clientes_nombre_update
      AFTER UPDATE OF nombre ON clientes
      BEGIN
        INSERT INTO logs_auditoria (usuario, tabla, registro_id, accion, campo, valor_anterior, valor_nuevo, nombre_cliente)
        VALUES (COALESCE((SELECT id FROM usuario_actual LIMIT 1), 0), 'clientes', NEW.id, 'UPDATE', 'nombre', OLD.nombre, NEW.nombre, NEW.nombre);
      END`);

      db.run(`CREATE TRIGGER IF NOT EXISTS tr_clientes_ci_update
      AFTER UPDATE OF ci ON clientes
      BEGIN
        INSERT INTO logs_auditoria (usuario, tabla, registro_id, accion, campo, valor_anterior, valor_nuevo, nombre_cliente)
        VALUES (COALESCE((SELECT id FROM usuario_actual LIMIT 1), 0), 'clientes', NEW.id, 'UPDATE', 'ci', OLD.ci, NEW.ci, NEW.nombre);
      END`);

      db.run(`CREATE TRIGGER IF NOT EXISTS tr_clientes_telefono_update
      AFTER UPDATE OF telefono ON clientes
      BEGIN
        INSERT INTO logs_auditoria (usuario, tabla, registro_id, accion, campo, valor_anterior, valor_nuevo, nombre_cliente)
        VALUES (COALESCE((SELECT id FROM usuario_actual LIMIT 1), 0), 'clientes', NEW.id, 'UPDATE', 'telefono', OLD.telefono, NEW.telefono, NEW.nombre);
      END`);

      // Órdenes de compra
      db.run(`CREATE TRIGGER IF NOT EXISTS tr_ordenes_estado_update
      AFTER UPDATE OF estado ON ordenes_compra
      BEGIN
        INSERT INTO logs_auditoria (usuario, tabla, registro_id, accion, campo, valor_anterior, valor_nuevo)
        VALUES (COALESCE((SELECT id FROM usuario_actual LIMIT 1), 0), 'ordenes_compra', NEW.id, 'UPDATE', 'estado', OLD.estado, NEW.estado);
      END`);

      db.run(`CREATE TRIGGER IF NOT EXISTS tr_ordenes_total_update
      AFTER UPDATE OF total ON ordenes_compra
      BEGIN
        INSERT INTO logs_auditoria (usuario, tabla, registro_id, accion, campo, valor_anterior, valor_nuevo)
        VALUES (COALESCE((SELECT id FROM usuario_actual LIMIT 1), 0), 'ordenes_compra', NEW.id, 'UPDATE', 'total', OLD.total, NEW.total);
      END`);

      // Configuración (tasa BCV)
      db.run(`CREATE TRIGGER IF NOT EXISTS tr_configuracion_tasa_update
      AFTER UPDATE OF tasa_bcv_actual ON configuracion
      BEGIN
        INSERT INTO logs_auditoria (usuario, tabla, registro_id, accion, campo, valor_anterior, valor_nuevo)
        VALUES (COALESCE((SELECT id FROM usuario_actual LIMIT 1), 0), 'configuracion', NEW.id, 'UPDATE', 'tasa_bcv_actual', OLD.tasa_bcv_actual, NEW.tasa_bcv_actual);
      END`);

      // Usuarios
      db.run(`CREATE TRIGGER IF NOT EXISTS tr_usuarios_insert
      AFTER INSERT ON usuarios
      BEGIN
        INSERT INTO logs_auditoria (usuario, tabla, registro_id, accion, campo, valor_nuevo)
        VALUES (COALESCE((SELECT id FROM usuario_actual LIMIT 1), 0), 'usuarios', NEW.id, 'INSERT', 'rol', NEW.rol);
      END`);

      db.run(`CREATE TRIGGER IF NOT EXISTS tr_usuarios_delete
      AFTER DELETE ON usuarios
      BEGIN
        INSERT INTO logs_auditoria (usuario, tabla, registro_id, accion, campo, valor_anterior)
        VALUES (COALESCE((SELECT id FROM usuario_actual LIMIT 1), 0), 'usuarios', OLD.id, 'DELETE', 'rol', OLD.rol);
      END`);

      db.run(`CREATE TRIGGER IF NOT EXISTS tr_usuarios_rol_update
      AFTER UPDATE OF rol ON usuarios
      BEGIN
        INSERT INTO logs_auditoria (usuario, tabla, registro_id, accion, campo, valor_anterior, valor_nuevo)
        VALUES (COALESCE((SELECT id FROM usuario_actual LIMIT 1), 0), 'usuarios', NEW.id, 'UPDATE', 'rol', OLD.rol, NEW.rol);
      END`);

      // ==================================================
      // ÍNDICES ADICIONALES (rendimiento)
      // ==================================================
      db.run(`CREATE INDEX IF NOT EXISTS idx_ventas_fecha ON ventas(fecha)`);
      db.run(`CREATE INDEX IF NOT EXISTS idx_venta_det_producto ON venta_detalles(producto_id)`);
      db.run(`CREATE INDEX IF NOT EXISTS idx_productos_nombre ON productos(nombre)`);
      db.run(`CREATE INDEX IF NOT EXISTS idx_productos_categoria ON productos(categoria_id)`);
    // ==================================================
      // LIMPIEZA DE LOGS ANTIGUOS (más de 180 días)
      // ==================================================
      const fechaLimite = new Date();
      fechaLimite.setDate(fechaLimite.getDate() - 180);
      db.run(`DELETE FROM logs_auditoria WHERE fecha < ?`, [fechaLimite.toISOString()], (err) => {
        if (err) console.error('Error limpiando logs antiguos:', err);
        else console.log('🗑️ Logs antiguos eliminados (>180 días)');
      });

      // ==================================================
      // CATEGORÍAS POR DEFECTO
      // ==================================================
      const categoriasDefault = [
        ['Víveres', '🍚', '#2563eb', 1],
        ['Charcutería y Lácteos', '🧀', '#059669', 2],
        ['Chucherías y Snacks', '🍬', '#d97706', 3],
        ['Bebidas', '🥤', '#7c3aed', 4],
        ['Higiene y Limpieza', '🧼', '#dc2626', 5],
        ['Proteínas y Frescos', '🥩', '#0891b2', 6],
        ['Papelería', '📄', '#6b7280', 7],
        ['Panadería', '🍞', '#b45309', 8],
        ['Otros', '📦', '#4b5563', 9],
        ['Hortalizas', '🥬', '#4ade80', 10],
        ['Tabaco', '🚬', '#f97316', 11],
        ['Agua y Hielo', '💧', '#38bdf8', 12],
        ['Helados', '🍦', '#facc15', 13],
        ['Condimentos', '🧂', '#a855f7', 14],
        ['Enlatados', '🥫', '#6b7280', 15],
        ['Ferretería', '🔧', '#fef08a', 16],
        ['Quincallería', '🔩', '#9ca3af', 17]
      ];

      const stmtCategorias = db.prepare(`INSERT OR IGNORE INTO categorias (nombre, icono, color, orden) VALUES (?, ?, ?, ?)`);
      categoriasDefault.forEach(cat => stmtCategorias.run(cat));
      stmtCategorias.finalize();

      // ==================================================
      // FINALIZAR CREACIÓN DE TABLAS
      // ==================================================
      db.get('SELECT 1 FROM usuario_actual LIMIT 1', (error) => {
        if (error) reject(error);
        else resolve();
      });
    });
  });
}

// ============================================
// ÍNDICES
// ============================================
function crearIndices() {
  db.serialize(() => {
    db.run("CREATE INDEX IF NOT EXISTS idx_productos_nombre ON productos(nombre)");
    db.run("CREATE INDEX IF NOT EXISTS idx_productos_categoria ON productos(categoria_id)");
    db.run("CREATE INDEX IF NOT EXISTS idx_ventas_fecha ON ventas(fecha)");
    db.run("CREATE INDEX IF NOT EXISTS idx_venta_detalles_producto ON venta_detalles(producto_id)");
    console.log('✅ Índices creados/verificados');
  });
}

// ============================================
// VENTANA PRINCIPAL
// ============================================
function createMainWindow(estadoLicencia) {
  mainWindow = new BrowserWindow({
    title: 'GestoGo',
    width: 1200,
    height: 800,
    minWidth: 1000,
    minHeight: 600,
    icon: path.join(__dirname, 'src/assets/gestogo_favicon.ico'),
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      preload: path.join(__dirname, 'preload.js')
    },
    show: false,
    frame: false,
    backgroundColor: '#f8fafc'
  });

  mainWindow.webContents.on('did-start-navigation', (event, url, isInPlace, isMainFrame) => {
    if (isMainFrame) {
      mostrandoActivacion = url.toLowerCase().endsWith('activation.html');
    }
    if (isMainFrame && mainWindow && sesionActiva?.webContentsId === mainWindow.webContents.id) {
      sesionActiva = null;
      if (db) db.run('DELETE FROM usuario_actual');
    }
  });
  mainWindow.webContents.on('will-navigate', (event, url) => {
    const destino = url.split(/[?#]/)[0].toLowerCase();
    if (!destino.endsWith('index.html')) return;
    const licenciaValida = Boolean(licenciaActiva) && (
      licenciaActiva.tipo === 'full'
      || Date.now() < Number(licenciaActiva.activada_en) + TRIAL_DURATION_MS
    );
    if (licenciaValida && consentimientoLegalAceptado) return;
    event.preventDefault();
    const pagina = licenciaValida ? 'legal.html' : 'activation.html';
    mainWindow.loadFile(pagina)
      .catch(error => console.error(`No se pudo mostrar ${pagina}:`, error));
  });
  const licenciaValida = licenciaPermiteAcceso(estadoLicencia);
  const paginaInicial = !licenciaValida
    ? 'activation.html'
    : (consentimientoLegalAceptado ? 'index.html' : 'legal.html');
  mostrandoActivacion = paginaInicial === 'activation.html';
  mainWindow.loadFile(paginaInicial)
    .catch(error => console.error(`Error cargando ${paginaInicial}:`, error));

  mainWindow.once('ready-to-show', () => mainWindow.show());
  mainWindow.on('closed', () => {
    mainWindow = null;
    sesionActiva = null;
  });
}

// ============================================
// BACKUP
// ============================================
async function crearBackupInterno() {
  try {
    await dbReadyPromise;
    if (!db) throw new Error('Base de datos no disponible');

    const backupDir = path.join(app.getPath('userData'), 'backups');
    const backupPath = await crearBackupValidado(db, sqlite3, backupDir);
    console.log(`✅ Backup realizado en ${backupPath}`);
    return { success: true, path: backupPath };
  } catch (err) {
    console.error('❌ Error al realizar backup:', err);
    return { success: false, error: err.message };
  }
}

function realizarBackup() {
  return ejecutarConVentasEnPausa(crearBackupInterno);
}

// ============================================
// HELPER PARA ESPERAR BD
// ============================================
async function withDbReady(fn) {
  await dbReadyPromise;
  return fn();
}

// ============================================
// MANEJADORES IPC - CONFIGURACIÓN
// ============================================
registrarIPCPublico('init-database', async () => {
  await dbReadyPromise;
  return { success: true, message: 'BD ya inicializada' };
});

registrarIPC('get-configuracion', ['admin', 'vendedor'], async () => {
  return withDbReady(() => new Promise((resolve, reject) => {
    db.get(`SELECT * FROM configuracion WHERE id = 1`, [], (err, row) => {
      if (err) reject(err);
      else resolve(row || { tasa_bcv_actual: 50.00, moneda_local: 'VES', nombre_negocio: 'Mi Negocio' });
    });
  }));
});

registrarIPC('update-tasa-bcv', ['admin'], async (event, tasa) => {
  return withDbReady(() => new Promise((resolve, reject) => {
    db.run(`UPDATE configuracion SET tasa_bcv_actual = ?, fecha_actualizacion_tasa = CURRENT_TIMESTAMP WHERE id = 1`, [tasa], function(err) {
      if (err) reject(err);
      else resolve({ success: true });
    });
  }));
});

registrarIPC('update-moneda-local', ['admin'], async (event, moneda, tasa) => {
  if (!MONEDAS_LOCALES.has(moneda)) {
    throw new Error('La moneda local seleccionada no es válida.');
  }
  const tasaNumerica = Number(tasa);
  if (!Number.isFinite(tasaNumerica) || tasaNumerica <= 0) {
    throw new Error(`Debes indicar la tasa de ${moneda} por USD para cambiar de moneda.`);
  }
  return withDbReady(() => new Promise((resolve, reject) => {
    db.run(
      `UPDATE configuracion
       SET moneda_local = ?, tasa_bcv_actual = ?, fecha_actualizacion_tasa = CURRENT_TIMESTAMP
       WHERE id = 1`,
      [moneda, tasaNumerica],
      function(error) {
        if (error) reject(error);
        else if (this.changes !== 1) reject(new Error('No se pudo guardar la moneda local.'));
        else resolve({ success: true, moneda_local: moneda, tasa_bcv_actual: tasaNumerica });
      }
    );
  }));
});

registrarIPC('get-impacto-cambio-moneda', ['admin'], async (event, moneda) => {
  if (!MONEDAS_LOCALES.has(moneda)) {
    throw new Error('La moneda local seleccionada no es válida.');
  }
  return withDbReady(async () => {
    const [ventas, archivadas, deudas, productosFijos, movimientos] = await Promise.all([
      consultarTodos(
        `SELECT COALESCE(moneda_local, 'VES') AS moneda, COUNT(*) AS cantidad,
                COALESCE(SUM(total), 0) AS total
         FROM ventas WHERE moneda_local != ? GROUP BY COALESCE(moneda_local, 'VES')`,
        [moneda]
      ),
      consultarTodos(
        `SELECT COALESCE(moneda_local, 'VES') AS moneda, COUNT(*) AS cantidad,
                COALESCE(SUM(total), 0) AS total
         FROM ventas_archivadas WHERE moneda_local != ? GROUP BY COALESCE(moneda_local, 'VES')`,
        [moneda]
      ),
      consultarTodos(
        `SELECT COALESCE(deuda_moneda, 'VES') AS moneda, COUNT(*) AS cantidad,
                COALESCE(SUM(deuda), 0) AS total
         FROM clientes WHERE deuda > 0 AND COALESCE(deuda_moneda, 'VES') != ?
         GROUP BY COALESCE(deuda_moneda, 'VES')`,
        [moneda]
      ),
      consultarTodos(
        `SELECT COALESCE(precio_manual_moneda, 'VES') AS moneda, COUNT(*) AS cantidad
         FROM productos
         WHERE activo = 1 AND usar_calculo_automatico = 0
           AND COALESCE(precio_manual_moneda, 'VES') != ?
         GROUP BY COALESCE(precio_manual_moneda, 'VES')`,
        [moneda]
      ),
      consultarTodos(
        `SELECT COALESCE(moneda_local, 'VES') AS moneda, COUNT(*) AS cantidad
         FROM movimientos_inventario WHERE moneda_local != ?
         GROUP BY COALESCE(moneda_local, 'VES')`,
        [moneda]
      )
    ]);
    return { moneda, ventas, archivadas, deudas, productosFijos, movimientos };
  });
});

registrarIPC('realizar-backup', ['admin'], async () => realizarBackup());

// ============================================
// MANEJADORES IPC - PRODUCTOS
// ============================================
registrarIPC('get-categorias', ['admin', 'vendedor'], async () => {
  return withDbReady(() => new Promise((resolve, reject) => {
    db.all(`SELECT * FROM categorias WHERE activa = 1 ORDER BY orden`, [], (err, rows) => {
      if (err) reject(err);
      else resolve(rows);
    });
  }));
});

registrarIPC('add-producto', ['admin'], async (event, producto) => {
  return withDbReady(async () => {
    const {
      nombre, precio_base_usd, margen_sugerido, categoria_id, stock_minimo, stock_actual,
      usar_calculo_automatico, precio_manual_bs, precio_manual_moneda, unidad_medida, marca, proveedor_id,
      fecha_vencimiento
    } = producto;
    if (!MONEDAS_LOCALES.has(precio_manual_moneda || 'VES')) {
      throw new Error('La moneda del precio fijo no es válida.');
    }
    const stockInicial = stock_actual === undefined || stock_actual === null ? 0 : Number(stock_actual);
    if (!Number.isFinite(stockInicial) || stockInicial < 0 ||
        (stock_minimo !== undefined && (!Number.isFinite(Number(stock_minimo)) || Number(stock_minimo) < 0)) ||
        (precio_base_usd && precio_base_usd < 0) || (precio_manual_bs && precio_manual_bs < 0)) {
      throw new Error('Los valores de stock y precio no pueden ser negativos');
    }

    await ejecutar('BEGIN IMMEDIATE');
    try {
      const resultado = await ejecutar(`INSERT INTO productos (
        nombre, precio_base_usd, margen_sugerido, categoria_id,
        stock_minimo, stock_actual, usar_calculo_automatico, precio_manual_bs, precio_manual_moneda, unidad_medida,
        marca, proveedor_id, fecha_vencimiento, activo
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)`, [
        nombre, precio_base_usd, margen_sugerido, categoria_id, stock_minimo, stockInicial,
        usar_calculo_automatico ? 1 : 0, precio_manual_bs, precio_manual_moneda || 'VES', unidad_medida,
        marca || null, proveedor_id || null, fecha_vencimiento || null
      ]);

      if (stockInicial > 0) {
        const configuracionActual = await consultar('SELECT tasa_bcv_actual, moneda_local FROM configuracion WHERE id = 1');
        const tasa = Number(configuracionActual?.tasa_bcv_actual);
        const tasaEfectiva = Number.isFinite(tasa) && tasa > 0 ? tasa : 1;
        const precioBs = usar_calculo_automatico
          ? Number(precio_base_usd || 0) * (1 + Number(margen_sugerido || 30) / 100) * tasaEfectiva
          : Number(precio_manual_bs || 0);
        const monedaActiva = configuracionActual?.moneda_local === 'ARS' ? 'ARS' : 'VES';
        const monedaMovimiento = usar_calculo_automatico
          ? monedaActiva
          : (MONEDAS_LOCALES.has(precio_manual_moneda) ? precio_manual_moneda : 'VES');
        const mismaMoneda = monedaMovimiento === monedaActiva;
        await ejecutar(`INSERT INTO movimientos_inventario
          (fecha, tipo, motivo, producto_id, cantidad, unidad, valor_unitario_bs, valor_unitario_usd,
           tasa_bcv, moneda_local, referencia_origen, referencia_id, observaciones)
          VALUES (datetime('now', 'localtime'), 'entrada', 'saldo_inicial', ?, ?, ?, ?, ?, ?, ?, 'producto', ?, 'Stock inicial del producto')`, [
          resultado.lastID, stockInicial, unidad_medida || 'unidad', precioBs,
          mismaMoneda ? precioBs / tasaEfectiva : null,
          mismaMoneda ? tasaEfectiva : null, monedaMovimiento, resultado.lastID
        ]);
      }

      await ejecutar('COMMIT');
      console.log('✅ Producto insertado ID:', resultado.lastID, 'Stock:', stockInicial);
      return { id: resultado.lastID, success: true };
    } catch (error) {
      await ejecutar('ROLLBACK');
      console.error('❌ Error insertando:', error);
      throw error;
    }
  });
});
registrarIPC('get-productos', ['admin', 'vendedor'], async () => {
  return withDbReady(() => {
    return new Promise((resolve, reject) => {
      db.all(`
        SELECT p.*, c.nombre as categoria_nombre, c.icono as categoria_icono, 
               pr.nombre_empresa as nombre_proveedor
        FROM productos p
        LEFT JOIN categorias c ON p.categoria_id = c.id
        LEFT JOIN proveedores pr ON p.proveedor_id = pr.id
        WHERE p.activo = 1
        ORDER BY p.nombre
      `, [], (err, rows) => {
        if (err) reject(err);
        else resolve(rows);
      });
    });
  });
});

registrarIPC('buscar-productos-fts', ['admin', 'vendedor'], async (event, termino) => {
  const consulta = crearConsultaFTSProductos(termino);
  if (!consulta) return [];

  return withDbReady(() => {
    return new Promise((resolve, reject) => {
      const query = `
        SELECT p.*, 
               c.nombre as categoria_nombre, 
               c.icono as categoria_icono,
               pr.nombre_empresa as nombre_proveedor
        FROM productos p
        JOIN (
          SELECT rowid 
          FROM productos_fts 
          WHERE productos_fts MATCH ?
        ) AS fts ON p.id = fts.rowid
        LEFT JOIN categorias c ON p.categoria_id = c.id
        LEFT JOIN proveedores pr ON p.proveedor_id = pr.id
        WHERE p.activo = 1
        ORDER BY p.nombre
      `;
      db.all(query, [consulta], (err, rows) => {
        if (err) reject(err);
        else resolve(rows);
      });
    });
  });
});

registrarIPC('buscar-productos-filtros', ['admin'], async (event, filtros) => {
  return withDbReady(() => {
    return new Promise((resolve, reject) => {
      let { nombre, categoria_id, marca, proveedor_id, precio_min_bs, precio_max_bs, limit, offset } = filtros;
      let condiciones = [];
      let params = [];

      // Obtener tasa BCV
      db.get(`SELECT tasa_bcv_actual FROM configuracion WHERE id = 1`, (err, row) => {
        if (err) return reject(err);
        const tasa = (row && row.tasa_bcv_actual) || 50.00;

        // Condiciones de búsqueda
        if (nombre && nombre.trim()) {
          condiciones.push("p.nombre LIKE ?");
          params.push(`%${nombre.trim()}%`);
        }
        if (categoria_id && categoria_id !== '') {
          condiciones.push("p.categoria_id = ?");
          params.push(categoria_id);
        }
        if (marca && marca.trim()) {
          condiciones.push("p.marca LIKE ?");
          params.push(`%${marca.trim()}%`);
        }
        if (proveedor_id && proveedor_id !== '') {
          condiciones.push("p.proveedor_id = ?");
          params.push(proveedor_id);
        }

        // Condiciones de precio (en Bs)
        let precioCond = "";
        const min = parseFloat(precio_min_bs);
        const max = parseFloat(precio_max_bs);
        if (!isNaN(min)) {
          precioCond += ` AND (CASE WHEN p.usar_calculo_automatico = 1 THEN ROUND((p.precio_base_usd * (1 + p.margen_sugerido/100)) * ${tasa}, 2) ELSE p.precio_manual_bs END) >= ${min}`;
        }
        if (!isNaN(max)) {
          precioCond += ` AND (CASE WHEN p.usar_calculo_automatico = 1 THEN ROUND((p.precio_base_usd * (1 + p.margen_sugerido/100)) * ${tasa}, 2) ELSE p.precio_manual_bs END) <= ${max}`;
        }

        // Consulta principal con paginación
        let sql = `
          SELECT p.*, c.nombre as categoria_nombre, c.icono as categoria_icono,
                 pr.nombre_empresa as nombre_proveedor
          FROM productos p
          LEFT JOIN categorias c ON p.categoria_id = c.id
          LEFT JOIN proveedores pr ON p.proveedor_id = pr.id
          WHERE p.activo = 1
        `;
        if (condiciones.length > 0) sql += " AND " + condiciones.join(" AND ");
        sql += precioCond;
        sql += " ORDER BY p.nombre";

        // Aplicar LIMIT y OFFSET si se proporcionaron
        if (limit && !isNaN(parseInt(limit))) {
          sql += ` LIMIT ${parseInt(limit)}`;
          if (offset && !isNaN(parseInt(offset))) {
            sql += ` OFFSET ${parseInt(offset)}`;
          }
        }

        // Consulta para contar el total (sin paginación)
        let countSql = `
          SELECT COUNT(*) as total
          FROM productos p
          WHERE p.activo = 1
        `;
        if (condiciones.length > 0) countSql += " AND " + condiciones.join(" AND ");
        countSql += precioCond;

        // Ejecutar ambas consultas
        db.all(sql, params, (err, rows) => {
          if (err) return reject(err);
          db.get(countSql, params, (errCount, countRow) => {
            if (errCount) return reject(errCount);
            resolve({
              productos: rows,
              total: countRow ? countRow.total : 0
            });
          });
        });
      });
    });
  });
});

registrarIPC('update-producto', ['admin'], async (event, id, producto) => {
  return withDbReady(async () => {
    const {
      nombre, precio_base_usd, margen_sugerido, categoria_id, stock_minimo, stock_actual,
      usar_calculo_automatico, precio_manual_bs, precio_manual_moneda, unidad_medida, marca, proveedor_id,
      fecha_vencimiento
    } = producto;
    if (precio_manual_moneda !== undefined && !MONEDAS_LOCALES.has(precio_manual_moneda)) {
      throw new Error('La moneda del precio fijo no es válida.');
    }
    if ((stock_actual !== undefined && (!Number.isFinite(Number(stock_actual)) || Number(stock_actual) < 0)) ||
        (stock_minimo !== undefined && Number(stock_minimo) < 0) ||
        (precio_base_usd && precio_base_usd < 0) || (precio_manual_bs && precio_manual_bs < 0)) {
      throw new Error('Los valores de stock y precio no pueden ser negativos');
    }

    await ejecutar('BEGIN IMMEDIATE');
    try {
      const anterior = await consultar('SELECT stock_actual FROM productos WHERE id = ?', [id]);
      if (!anterior) throw new Error('El producto que intentas actualizar no existe.');
      const resultado = await ejecutar(`UPDATE productos SET
        nombre = COALESCE(?, nombre),
        precio_base_usd = ?,
        margen_sugerido = COALESCE(?, margen_sugerido),
        categoria_id = COALESCE(?, categoria_id),
        stock_minimo = COALESCE(?, stock_minimo),
        stock_actual = COALESCE(?, stock_actual),
        usar_calculo_automatico = COALESCE(?, usar_calculo_automatico),
        precio_manual_bs = ?,
        precio_manual_moneda = COALESCE(?, precio_manual_moneda),
        unidad_medida = COALESCE(?, unidad_medida),
        marca = COALESCE(?, marca),
        proveedor_id = COALESCE(?, proveedor_id),
        fecha_vencimiento = COALESCE(?, fecha_vencimiento)
        WHERE id = ?`, [
        nombre || null, precio_base_usd ?? null, margen_sugerido || null, categoria_id || null,
        stock_minimo !== undefined ? stock_minimo : null,
        stock_actual !== undefined ? stock_actual : null,
        usar_calculo_automatico !== undefined ? usar_calculo_automatico : null,
        precio_manual_bs ?? null, precio_manual_moneda ?? null, unidad_medida || null, marca || null,
        proveedor_id !== undefined && proveedor_id !== null ? proveedor_id : null,
        fecha_vencimiento || null, id
      ]);

      const stockAnterior = Number(anterior.stock_actual) || 0;
      const stockNuevo = stock_actual === undefined ? stockAnterior : Number(stock_actual);
      if (stockNuevo !== stockAnterior) {
        const actualizado = await consultar(`SELECT p.stock_actual, p.stock_minimo, p.unidad_medida,
          p.precio_base_usd, p.precio_manual_bs, p.precio_manual_moneda, p.margen_sugerido,
          p.usar_calculo_automatico, c.tasa_bcv_actual, c.moneda_local
          FROM productos p CROSS JOIN configuracion c
          WHERE p.id = ? AND c.id = 1`, [id]);
        const tasa = Number(actualizado?.tasa_bcv_actual);
        const tasaEfectiva = Number.isFinite(tasa) && tasa > 0 ? tasa : 1;
        const precioBs = actualizado?.usar_calculo_automatico
          ? Number(actualizado.precio_base_usd || 0) * (1 + Number(actualizado.margen_sugerido || 30) / 100) * tasaEfectiva
          : Number(actualizado?.precio_manual_bs || 0);
        const monedaActiva = actualizado?.moneda_local === 'ARS' ? 'ARS' : 'VES';
        const monedaMovimiento = actualizado?.usar_calculo_automatico
          ? monedaActiva
          : (MONEDAS_LOCALES.has(actualizado?.precio_manual_moneda) ? actualizado.precio_manual_moneda : 'VES');
        const mismaMoneda = monedaMovimiento === monedaActiva;
        const tipo = stockNuevo > stockAnterior ? 'entrada' : 'salida';
        await ejecutar(`INSERT INTO movimientos_inventario
          (fecha, tipo, motivo, producto_id, cantidad, unidad, valor_unitario_bs, valor_unitario_usd,
           tasa_bcv, moneda_local, referencia_origen, referencia_id, observaciones)
          VALUES (datetime('now', 'localtime'), ?, 'ajuste', ?, ?, ?, ?, ?, ?, ?, 'ajuste_producto', ?, 'Ajuste desde la edición del producto')`, [
          tipo, id, Math.abs(stockNuevo - stockAnterior), actualizado?.unidad_medida || 'unidad',
          precioBs, mismaMoneda ? precioBs / tasaEfectiva : null,
          mismaMoneda ? tasaEfectiva : null, monedaMovimiento, id
        ]);
      }

      await ejecutar('COMMIT');
      console.log('✅ Producto actualizado ID:', id, 'Stock:', stockNuevo);
      return { success: true, changes: resultado.changes };
    } catch (error) {
      await ejecutar('ROLLBACK');
      console.error('❌ Error SQL en update-producto:', error);
      throw error;
    }
  });
});

registrarIPC('delete-producto', ['admin'], async (event, id) => {
  return withDbReady(() => new Promise((resolve, reject) => {
    db.run(`UPDATE productos SET activo = 0 WHERE id = ?`, [id], function(err) {
      if (err) reject(err);
      else resolve({ success: true });
    });
  }));
});

registrarIPC('get-productos-stock-bajo', ['admin', 'vendedor'], async () => {
  return withDbReady(() => {
    return new Promise((resolve, reject) => {
      db.all(`
        SELECT id, nombre, stock_actual, stock_minimo, unidad_medida
        FROM productos
        WHERE activo = 1 AND stock_actual <= stock_minimo
        ORDER BY (stock_actual / stock_minimo) ASC
      `, [], (err, rows) => {
        if (err) reject(err);
        else resolve(rows);
      });
    });
  });
});

function crearConsultaFTSProductos(termino) {
  const tokens = typeof termino === 'string' ? termino.match(/[\p{L}\p{N}]+/gu) || [] : [];
  return tokens.map(token => `"${token.replace(/"/g, '""')}"*`).join(' AND ');
}

// ============================================
// MANEJADORES IPC - VENTAS
// ============================================
registrarIPC('registrar-venta', ['admin', 'vendedor'], async (event, ventaData) => {
  return withDbReady(async () => {
    const resultado = await registrarVentaEnTransaccion(
      getDatabasePath(),
      sqlite3,
      ventaData
    );
    verificarYExportarVentas();
    return resultado;
  });
});
registrarIPC('get-ventas-dia', ['admin', 'vendedor'], async () => {
  return withDbReady(async () => {
    const config = await consultar('SELECT moneda_local FROM configuracion WHERE id = 1');
    const monedaActiva = config?.moneda_local || 'VES';
    const porMoneda = await consultarTodos(
      `SELECT COALESCE(moneda_local, 'VES') AS moneda, COUNT(*) AS cantidad,
              COALESCE(SUM(total), 0) AS total
       FROM ventas
       WHERE fecha >= datetime('now', 'start of day')
         AND fecha < datetime('now', 'start of day', '+1 day')
         AND metodo_pago != 'credito'
       GROUP BY COALESCE(moneda_local, 'VES')
       ORDER BY moneda`
    );
    const activa = porMoneda.find(fila => fila.moneda === monedaActiva) || { cantidad: 0, total: 0 };
    return {
      cantidad: activa.cantidad || 0,
      total: activa.total || 0,
      moneda: monedaActiva,
      porMoneda
    };
  });
});
// ============================================
// HISTORIAL DE DEUDAS 
// ============================================
registrarIPC('get-detalles-deuda', ['admin', 'vendedor'], async (event, clienteId) => {
  return withDbReady(() => new Promise((resolve, reject) => {
    // Cruzamos ventas, detalles y productos para traer la lista exacta
    const query = `
      SELECT v.fecha, p.nombre as producto, vd.cantidad, vd.precio_unitario, vd.subtotal,
             COALESCE(v.moneda_local, 'VES') AS moneda_local
      FROM ventas v
      JOIN venta_detalles vd ON v.id = vd.venta_id
      JOIN productos p ON vd.producto_id = p.id
      WHERE v.cliente_id = ? AND v.metodo_pago = 'credito'
      ORDER BY v.fecha DESC
    `;
    
    db.all(query, [clienteId], (err, rows) => {
      if (err) {
          console.error("Error buscando detalles de deuda:", err);
          reject(err);
      } else {
          resolve(rows || []);
      }
    });
  }));
});
// ============================================
// MANEJADORES IPC - PROVEEDORES
// ============================================
registrarIPC('get-proveedores', ['admin'], async () => {
  return withDbReady(() => new Promise((resolve, reject) => {
    db.all(`SELECT * FROM proveedores ORDER BY nombre_empresa`, [], (err, rows) => {
      if (err) reject(err);
      else resolve(rows);
    });
  }));
});

registrarIPC('add-proveedor', ['admin'], async (event, proveedor) => {
  return withDbReady(() => new Promise((resolve, reject) => {
    const { rubro, nombre_empresa, nombre_contacto, telefono, direccion } = proveedor;
    db.run(`INSERT INTO proveedores (rubro, nombre_empresa, nombre_contacto, telefono, direccion) VALUES (?, ?, ?, ?, ?)`, [rubro, nombre_empresa, nombre_contacto, telefono, direccion], function(err) {
      if (err) reject(err);
      else resolve({ id: this.lastID });
    });
  }));
});

registrarIPC('update-proveedor', ['admin'], async (event, id, proveedor) => {
  return withDbReady(() => new Promise((resolve, reject) => {
    const { rubro, nombre_empresa, nombre_contacto, telefono, direccion } = proveedor;
    db.run(`UPDATE proveedores SET rubro=?, nombre_empresa=?, nombre_contacto=?, telefono=?, direccion=? WHERE id=?`, [rubro, nombre_empresa, nombre_contacto, telefono, direccion, id], function(err) {
      if (err) reject(err);
      else resolve({ changes: this.changes });
    });
  }));
});

registrarIPC('delete-proveedor', ['admin'], async (event, id) => {
  return withDbReady(() => new Promise((resolve, reject) => {
    db.run(`DELETE FROM proveedores WHERE id=?`, [id], function(err) {
      if (err) reject(err);
      else resolve({ changes: this.changes });
    });
  }));
});

// ============================================
// MANEJADORES IPC - ÓRDENES DE COMPRA
// ============================================
registrarIPC('crear-orden-compra', ['admin'], async (event, ordenData) => {
  return withDbReady(async () => {
    const { proveedor_id, observaciones, items } = ordenData;
    if (!Array.isArray(items) || items.length === 0) {
      throw new Error('La orden debe incluir al menos un producto.');
    }
    const config = await consultar('SELECT tasa_bcv_actual, moneda_local FROM configuracion WHERE id = 1');
    const tasa = Number(config?.tasa_bcv_actual) > 0 ? Number(config.tasa_bcv_actual) : 1;
    const moneda = config?.moneda_local === 'ARS' ? 'ARS' : 'VES';
    let total = items.reduce((sum, i) => sum + (i.cantidad * i.precio_unitario), 0);
    return new Promise((resolve, reject) => {
      db.serialize(() => {
        db.run('BEGIN TRANSACTION');
        db.run(`INSERT INTO ordenes_compra (proveedor_id, total, tasa_bcv, moneda_local, observaciones) VALUES (?, ?, ?, ?, ?)`, [proveedor_id, total, tasa, moneda, observaciones], function(err) {
          if (err) { db.run('ROLLBACK'); reject(err); return; }
          const ordenId = this.lastID;
          let pendientes = items.length;
          let error = false;
          items.forEach(item => {
            const subtotal = item.cantidad * item.precio_unitario;
            db.run(`INSERT INTO detalle_compra (orden_id, producto_id, cantidad, precio_unitario, subtotal) VALUES (?, ?, ?, ?, ?)`, [ordenId, item.producto_id, item.cantidad, item.precio_unitario, subtotal], function(err) {
              if (err) error = true;
              pendientes--;
              if (pendientes === 0) {
                if (error) {
                  db.run('ROLLBACK', () => reject(new Error('Error al insertar detalles')));
                } else {
                  db.run('COMMIT', commitError => {
                    if (commitError) {
                      db.run('ROLLBACK');
                      reject(commitError);
                    } else {
                      resolve({ id: ordenId, tasa_bcv: tasa, moneda_local: moneda });
                    }
                  });
                }
              }
            });
          });
        });
      });
    });
  });
});

registrarIPC('recibir-orden', ['admin'], async (event, ordenId, itemsModificados) => {
  return withDbReady(() => new Promise((resolve, reject) => {
    if (!Array.isArray(itemsModificados) || itemsModificados.length === 0) {
      reject(new Error('Indica al menos una línea y una cantidad para recibir.'));
      return;
    }

    db.get('SELECT estado, tasa_bcv, moneda_local FROM ordenes_compra WHERE id = ?', [ordenId], (orderError, orden) => {
      if (orderError) return reject(orderError);
      if (!orden || !['pendiente', 'parcial'].includes(orden.estado)) {
        return reject(new Error('La orden no existe o ya fue completada/cancelada.'));
      }

      db.all(
        `SELECT d.id, d.producto_id, d.cantidad, d.cantidad_recibida, d.precio_unitario,
          p.unidad_medida
         FROM detalle_compra d
         JOIN productos p ON p.id = d.producto_id
         WHERE d.orden_id = ?`,
        [ordenId],
        (detailsError, detalles) => {
          if (detailsError) return reject(detailsError);
          const detallePorId = new Map(detalles.map(detalle => [detalle.id, detalle]));
          const idsRecibidos = new Set();
          for (const item of itemsModificados) {
            const cantidad = Number(item.cantidadRecibida);
            const detalle = detallePorId.get(Number(item.detalle_id));
            if (!detalle || idsRecibidos.has(detalle.id) || !Number.isFinite(cantidad) || cantidad <= 0 ||
                cantidad > detalle.cantidad - detalle.cantidad_recibida) {
              return reject(new Error('Una cantidad recibida es inválida o supera lo pendiente.'));
            }
            idsRecibidos.add(detalle.id);
          }

          db.serialize(() => {
            db.run('BEGIN IMMEDIATE', (beginError) => {
              if (beginError) {
                reject(beginError);
                return;
              }
            let pendientes = itemsModificados.length;
            let fallo = null;
            const terminarLinea = () => {
              pendientes--;
              if (pendientes !== 0) return;
              if (fallo) {
                db.run('ROLLBACK', () => reject(fallo));
                return;
              }

              db.all(
                'SELECT cantidad, cantidad_recibida FROM detalle_compra WHERE orden_id = ?',
                [ordenId],
                (estadoError, lineas) => {
                  if (estadoError) {
                    db.run('ROLLBACK', () => reject(estadoError));
                    return;
                  }
                  const estado = lineas.every(linea => linea.cantidad_recibida >= linea.cantidad)
                    ? 'completada'
                    : 'parcial';
                  db.run(
                    `UPDATE ordenes_compra
                     SET estado = ?, fecha_recibido = CASE WHEN ? = 'completada' THEN CURRENT_TIMESTAMP ELSE NULL END
                     WHERE id = ? AND estado IN ('pendiente', 'parcial')`,
                    [estado, estado, ordenId],
                    function(updateError) {
                      if (updateError || this.changes !== 1) {
                        db.run('ROLLBACK', () => reject(updateError || new Error('La orden cambió mientras se recibía.')));
                        return;
                      }
                      db.run('COMMIT', (commitError) => {
                        if (commitError) {
                          db.run('ROLLBACK');
                          reject(commitError);
                        } else {
                          resolve({ success: true, estado });
                        }
                      });
                    }
                  );
                }
              );
            };

            itemsModificados.forEach(item => {
              const detalle = detallePorId.get(Number(item.detalle_id));
              const cantidad = Number(item.cantidadRecibida);
              db.run(
                `UPDATE detalle_compra
                 SET cantidad_recibida = cantidad_recibida + ?
                 WHERE id = ? AND orden_id = ? AND cantidad_recibida + ? <= cantidad`,
                [cantidad, detalle.id, ordenId, cantidad],
                function(updateError) {
                  if (updateError || this.changes !== 1) {
                    fallo = updateError || new Error('La cantidad pendiente de una línea cambió.');
                    terminarLinea();
                    return;
                  }
                  db.run(
                    'UPDATE productos SET stock_actual = stock_actual + ? WHERE id = ?',
                    [cantidad, detalle.producto_id],
                    function(stockError) {
                      if (stockError || this.changes !== 1) {
                        fallo = stockError || new Error('No se pudo actualizar el inventario del producto.');
                        terminarLinea();
                        return;
                      }
                      const tasa = Number(orden.tasa_bcv);
                      const tasaEfectiva = Number.isFinite(tasa) && tasa > 0 ? tasa : 1;
                      db.run(`INSERT INTO movimientos_inventario
                        (fecha, tipo, motivo, producto_id, cantidad, unidad, valor_unitario_bs, valor_unitario_usd,
                         tasa_bcv, moneda_local, referencia_origen, referencia_id, referencia_detalle_id, observaciones)
                        VALUES (datetime('now', 'localtime'), 'entrada', 'compra', ?, ?, ?, ?, ?, ?, ?, 'compra', ?, ?, ?)`,
                      [
                        detalle.producto_id, cantidad, detalle.unidad_medida || null,
                        Number(detalle.precio_unitario) * tasaEfectiva, Number(detalle.precio_unitario),
                        tasaEfectiva, orden.moneda_local === 'ARS' ? 'ARS' : 'VES', ordenId, detalle.id,
                        `Recepción de orden de compra #${ordenId}`
                      ], movementError => {
                        if (movementError) fallo = movementError;
                        terminarLinea();
                      });
                    }
                  );
                }
              );
            });
            });
          });
        }
      );
    });
  }));
});

registrarIPC('get-ordenes-compra', ['admin'], async () => {
  return withDbReady(() => new Promise((resolve, reject) => {
    const sql = `SELECT o.*, p.nombre_empresa FROM ordenes_compra o LEFT JOIN proveedores p ON o.proveedor_id = p.id ORDER BY o.fecha_orden DESC`;
    db.all(sql, [], (err, rows) => {
      if (err) reject(err);
      else resolve(rows);
    });
  }));
});

registrarIPC('get-orden-detalle', ['admin'], async (event, ordenId) => {
  return withDbReady(() => new Promise((resolve, reject) => {
    const sql = `SELECT d.*, p.nombre, p.unidad_medida,
      o.tasa_bcv AS orden_tasa_bcv, o.moneda_local AS orden_moneda_local
      FROM detalle_compra d
      JOIN productos p ON d.producto_id = p.id
      JOIN ordenes_compra o ON o.id = d.orden_id
      WHERE d.orden_id = ?`;
    db.all(sql, [ordenId], (err, rows) => {
      if (err) reject(err);
      else resolve(rows);
    });
  }));
});

registrarIPC('update-orden-compra', ['admin'], async (event, id, datos) => {
  return withDbReady(() => new Promise((resolve, reject) => {
    if (datos.estado !== 'cancelado') {
      reject(new Error('Solo se permite cancelar una orden desde esta operación.'));
      return;
    }
    db.run(`UPDATE ordenes_compra SET estado = 'cancelado'
      WHERE id = ? AND estado = 'pendiente'`, [id], function(err) {
      if (err) reject(err);
      else if (this.changes !== 1) reject(new Error('Solo se pueden cancelar órdenes pendientes.'));
      else resolve({ success: true });
    });
  }));
});

registrarIPC('update-orden-completa', ['admin'], async (event, ordenId, ordenData) => {
  return withDbReady(() => new Promise((resolve, reject) => {
    const { proveedor_id, observaciones, items, total } = ordenData;
    db.serialize(() => {
      db.run('BEGIN TRANSACTION');
      db.run(`UPDATE ordenes_compra
        SET proveedor_id = ?, observaciones = ?, total = ?
        WHERE id = ? AND estado = 'pendiente'`,
        [proveedor_id, observaciones, total, ordenId], function(err) {
        if (err) { db.run('ROLLBACK'); reject(err); return; }
        if (this.changes !== 1) {
          db.run('ROLLBACK');
          reject(new Error('Solo se pueden editar órdenes pendientes.'));
          return;
        }
        db.run(`DELETE FROM detalle_compra WHERE orden_id = ?`, [ordenId], function(err) {
          if (err) { db.run('ROLLBACK'); reject(err); return; }
          let pendientes = items.length;
          let error = false;
          items.forEach(item => {
            const subtotal = item.cantidad * item.precio_unitario;
            db.run(`INSERT INTO detalle_compra (orden_id, producto_id, cantidad, precio_unitario, subtotal) VALUES (?, ?, ?, ?, ?)`, [ordenId, item.producto_id, item.cantidad, item.precio_unitario, subtotal], function(err) {
              if (err) error = true;
              pendientes--;
              if (pendientes === 0) {
                if (error) { db.run('ROLLBACK'); reject(new Error('Error al actualizar detalles')); }
                else { db.run('COMMIT'); resolve({ success: true }); }
              }
            });
          });
        });
      });
    });
  }));
});


// ============================================
// MANEJADORES IPC - REPORTES
// ============================================
registrarIPC('get-historial-ventas', ['admin'], async () => {
  return withDbReady(() => new Promise((resolve, reject) => {
    db.all("SELECT ventas.*, clientes.nombre AS cliente_nombre FROM ventas LEFT JOIN clientes ON ventas.cliente_id = clientes.id ORDER BY fecha DESC LIMIT 100", [], (err, rows) => {
      if (err) reject(err);
      else resolve(rows || []);
    });
  }));
});

registrarIPC('get-ventas-exportacion-csv', ['admin'], async () => {
  return withDbReady(() => consultarTodos(`
    SELECT id, fecha, total, metodo_pago, tasa_bcv, moneda_local, cliente_nombre
    FROM (
      SELECT v.id, v.fecha, v.total, v.metodo_pago, v.tasa_bcv,
        COALESCE(v.moneda_local, 'VES') AS moneda_local, c.nombre AS cliente_nombre
      FROM ventas v
      LEFT JOIN clientes c ON v.cliente_id = c.id
      UNION ALL
      SELECT id, fecha, total, metodo_pago, tasa_bcv,
        COALESCE(moneda_local, 'VES') AS moneda_local, cliente_nombre
      FROM ventas_archivadas
    )
    ORDER BY fecha DESC, id DESC
  `));
});

registrarIPC('get-totales-reportes', ['admin'], async () => {
  return withDbReady(async () => {
    const config = await consultar('SELECT moneda_local FROM configuracion WHERE id = 1');
    const monedaActiva = config?.moneda_local === 'ARS' ? 'ARS' : 'VES';
    const filas = await consultarTodos(`
      SELECT COALESCE(moneda_local, 'VES') AS moneda,
        SUM(CASE WHEN date(fecha) = date('now', 'localtime') AND metodo_pago != 'credito' THEN total ELSE 0 END) AS hoy,
        SUM(CASE WHEN strftime('%Y-%W', fecha) = strftime('%Y-%W', 'now', 'localtime') AND metodo_pago != 'credito' THEN total ELSE 0 END) AS semana,
        SUM(CASE WHEN strftime('%m-%Y', fecha) = strftime('%m-%Y', 'now', 'localtime') AND metodo_pago != 'credito' THEN total ELSE 0 END) AS mes
      FROM (
        SELECT fecha, total, metodo_pago, COALESCE(moneda_local, 'VES') AS moneda_local FROM ventas
        UNION ALL
        SELECT fecha, total, metodo_pago, COALESCE(moneda_local, 'VES') AS moneda_local FROM ventas_archivadas
      )
      WHERE fecha >= date('now', 'localtime', 'start of month', '-7 days')
      GROUP BY COALESCE(moneda_local, 'VES')
      ORDER BY moneda`);
    const porMoneda = periodo => filas.map(fila => ({
      moneda: fila.moneda,
      total: Number(fila[periodo]) || 0
    }));
    const activo = periodo => Number(filas.find(fila => fila.moneda === monedaActiva)?.[periodo]) || 0;
    return {
      moneda: monedaActiva,
      hoy: activo('hoy'),
      semana: activo('semana'),
      mes: activo('mes'),
      porMoneda: {
        hoy: porMoneda('hoy'),
        semana: porMoneda('semana'),
        mes: porMoneda('mes')
      }
    };
  });
});

registrarIPC('get-reporte-inventario', ['admin'], async (event, filtros = {}) => {
  if (!filtros || typeof filtros !== 'object' || Array.isArray(filtros)) {
    throw new Error('Los filtros del reporte no son válidos.');
  }
  const fechaDesde = filtros.fechaDesde || null;
  const fechaHasta = filtros.fechaHasta || null;
  const tipo = filtros.tipo || 'todos';
  const limiteSolicitado = Number.parseInt(filtros.limite, 10);
  const desplazamientoSolicitado = Number.parseInt(filtros.desplazamiento, 10);
  const limite = Math.min(Math.max(limiteSolicitado || 50, 1), 200);
  const desplazamiento = Math.min(Math.max(desplazamientoSolicitado || 0, 0), 10000000);
  const fechaValida = valor => valor === null || (typeof valor === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(valor));
  if (!fechaValida(fechaDesde) || !fechaValida(fechaHasta)) {
    throw new Error('El rango de fechas del reporte no es válido.');
  }
  if (fechaDesde && fechaHasta && fechaDesde > fechaHasta) {
    throw new Error('La fecha inicial no puede ser posterior a la fecha final.');
  }
  if (!['todos', 'entrada', 'salida'].includes(tipo)) {
    throw new Error('El tipo de movimiento seleccionado no es válido.');
  }

  return withDbReady(async () => {
    for (const fecha of [fechaDesde, fechaHasta]) {
      if (fecha) {
        const validada = await consultar('SELECT date(?) AS fecha', [fecha]);
        if (validada?.fecha !== fecha) throw new Error('El rango de fechas del reporte no es válido.');
      }
    }
    const config = await consultar('SELECT tasa_bcv_actual, moneda_local FROM configuracion WHERE id = 1');
    const tasaActual = Number(config?.tasa_bcv_actual);
    const tasa = Number.isFinite(tasaActual) && tasaActual > 0 ? tasaActual : 1;
    const monedaActiva = config?.moneda_local === 'ARS' ? 'ARS' : 'VES';
    const inventario = await consultarTodos(`SELECT p.id, p.nombre, p.categoria_id,
      COALESCE(c.nombre, 'Sin categoría') AS categoria_nombre,
      COALESCE(p.stock_actual, 0) AS stock_actual,
      COALESCE(p.stock_minimo, 0) AS stock_minimo,
      COALESCE(p.unidad_medida, 'unidad') AS unidad,
      CASE WHEN p.usar_calculo_automatico = 1
        THEN COALESCE(p.precio_base_usd, 0) * (1 + COALESCE(p.margen_sugerido, 30) / 100) * ?
        ELSE COALESCE(p.precio_manual_bs, 0)
      END AS precio_unitario_local,
      CASE WHEN p.usar_calculo_automatico = 1
        THEN ?
        ELSE COALESCE(NULLIF(p.precio_manual_moneda, ''), 'VES')
      END AS moneda
      FROM productos p
      LEFT JOIN categorias c ON c.id = p.categoria_id
      WHERE p.activo = 1
      ORDER BY p.nombre COLLATE NOCASE`, [tasa, monedaActiva]);

    const condiciones = [];
    const parametrosFecha = [];
    if (fechaDesde) {
      condiciones.push("date(m.fecha) >= date(?)");
      parametrosFecha.push(fechaDesde);
    }
    if (fechaHasta) {
      condiciones.push("date(m.fecha) <= date(?)");
      parametrosFecha.push(fechaHasta);
    }
    const filtroFecha = condiciones.length ? `WHERE ${condiciones.join(' AND ')}` : '';
    const agregadosPorUnidad = await consultarTodos(`SELECT
      COALESCE(NULLIF(unidad, ''), 'unidad') AS unidad,
      COALESCE(SUM(CASE WHEN tipo = 'entrada' THEN cantidad ELSE 0 END), 0) AS total_entradas,
      COALESCE(SUM(CASE WHEN tipo = 'salida' THEN cantidad ELSE 0 END), 0) AS total_salidas,
      COUNT(*) AS cantidad_movimientos
      FROM movimientos_inventario m ${filtroFecha}
      GROUP BY COALESCE(NULLIF(unidad, ''), 'unidad')
      ORDER BY unidad`, parametrosFecha);
    const cantidadMovimientos = agregadosPorUnidad.reduce(
      (total, unidad) => total + Number(unidad.cantidad_movimientos || 0),
      0
    );

    const condicionesDetalle = [...condiciones];
    const parametrosDetalle = [...parametrosFecha];
    if (tipo !== 'todos') {
      condicionesDetalle.push('m.tipo = ?');
      parametrosDetalle.push(tipo);
    }
    const filtroDetalle = condicionesDetalle.length ? `WHERE ${condicionesDetalle.join(' AND ')}` : '';
    const totalMovimientos = tipo === 'todos'
      ? cantidadMovimientos
      : (await consultar(
        `SELECT COUNT(*) AS total FROM movimientos_inventario m ${filtroDetalle}`,
        parametrosDetalle
      )).total;
    const movimientos = await consultarTodos(`SELECT m.id, m.fecha, m.tipo, m.motivo,
      m.producto_id, COALESCE(p.nombre, 'Producto eliminado') AS producto_nombre,
      m.cantidad, COALESCE(m.unidad, p.unidad_medida, 'unidad') AS unidad,
      m.valor_unitario_bs, m.valor_unitario_usd, m.tasa_bcv,
      COALESCE(NULLIF(m.moneda_local, ''), 'VES') AS moneda_local,
      m.referencia_origen, m.referencia_id, m.observaciones
      FROM movimientos_inventario m
      LEFT JOIN productos p ON p.id = m.producto_id
      ${filtroDetalle}
      ORDER BY m.fecha DESC, m.id DESC
      LIMIT ? OFFSET ?`, [...parametrosDetalle, limite, desplazamiento]);

    const inventarioConValores = inventario.map(producto => {
      const stock = Number(producto.stock_actual) || 0;
      const precioLocal = Number(producto.precio_unitario_local) || 0;
      const moneda = producto.moneda === 'ARS' ? 'ARS' : 'VES';
      const precioUsd = moneda === monedaActiva ? precioLocal / tasa : null;
      return {
        ...producto,
        stock_actual: stock,
        stock_minimo: Number(producto.stock_minimo) || 0,
        moneda,
        precio_unitario_local: precioLocal,
        precio_unitario_usd: precioUsd,
        valor_total_local: stock * precioLocal,
        valor_total_usd: precioUsd == null ? null : stock * precioUsd
      };
    });
    const totalesInventarioPorMoneda = [...inventarioConValores.reduce((totales, producto) => {
      const acumulado = totales.get(producto.moneda) || { moneda: producto.moneda, total: 0 };
      acumulado.total += producto.valor_total_local;
      totales.set(producto.moneda, acumulado);
      return totales;
    }, new Map()).values()];
    const productosStockBajo = inventarioConValores.filter(producto => producto.stock_actual <= producto.stock_minimo).length;
    const productosSinStock = inventarioConValores.filter(producto => producto.stock_actual <= 0).length;
    const totalesPorUnidad = agregadosPorUnidad.map(unidad => {
      const entradas = Number(unidad.total_entradas) || 0;
      const salidas = Number(unidad.total_salidas) || 0;
      return {
        unidad: unidad.unidad,
        entradas,
        salidas,
        balance_neto: entradas - salidas
      };
    });

    return {
      tasa_bcv: tasa,
      moneda: monedaActiva,
      inventario: inventarioConValores,
      movimientos,
      resumen: {
        total_inventario_por_moneda: totalesInventarioPorMoneda,
        totales_por_unidad: totalesPorUnidad,
        productos_stock_bajo: productosStockBajo,
        productos_sin_stock: productosSinStock,
        total_movimientos: cantidadMovimientos
      },
      totalMovimientos,
      limite,
      desplazamiento
    };
  });
});

registrarIPC('get-ventas-archivadas', ['admin'], async (event, paginacion = {}) => {
  return withDbReady(async () => {
    const limite = Math.min(Math.max(Number.parseInt(paginacion.limite, 10) || 100, 1), 500);
    const desplazamiento = Math.max(Number.parseInt(paginacion.desplazamiento, 10) || 0, 0);
    const [ventas, total] = await Promise.all([
      consultarTodos(
        `SELECT * FROM ventas_archivadas ORDER BY fecha DESC, id DESC LIMIT ? OFFSET ?`,
        [limite, desplazamiento]
      ),
      consultar('SELECT COUNT(*) AS total FROM ventas_archivadas')
    ]);
    return { ventas, total: total.total, limite, desplazamiento };
  });
});

registrarIPC('get-detalles-venta-archivada', ['admin'], async (event, ventaId) => {
  return withDbReady(() => consultarTodos(
    `SELECT d.*, COALESCE(v.moneda_local, 'VES') AS venta_moneda_local
     FROM venta_detalles_archivadas d
     LEFT JOIN ventas_archivadas v ON v.id = d.venta_id
     WHERE d.venta_id = ? ORDER BY d.id`,
    [ventaId]
  ));
});

// ============================================
// CONTROL DE VENTANAS
// ============================================
ipcMain.on('minimize-window', (event) => {
  if (event.sender === mainWindow?.webContents) mainWindow.minimize();
});
ipcMain.on('maximize-window', (event) => {
  if (event.sender !== mainWindow?.webContents) return;
  if (mainWindow?.isMaximized()) mainWindow.unmaximize();
  else mainWindow?.maximize();
});
ipcMain.on('close-window', (event) => {
  if (event.sender === mainWindow?.webContents) mainWindow.close();
});

registrarIPCPublico('get-legal-documents', () => ({
  version: LEGAL_DOCUMENTS.version,
  documents: LEGAL_DOCUMENTS.documents
}));

registrarIPCPublico('accept-legal-consent', async (event, version) => {
  await dbReadyPromise;
  if (typeof version !== 'string' || version !== LEGAL_DOCUMENTS.version) {
    throw new Error('La versión de los documentos legales cambió. Reinicia la aplicación para revisarla de nuevo.');
  }
  await ejecutar(
    `INSERT OR REPLACE INTO consentimiento_legal (id, version, aceptado_en)
     VALUES (1, ?, CURRENT_TIMESTAMP)`,
    [version]
  );
  consentimientoLegalAceptado = true;
  return { success: true, version };
});

registrarIPCPublico('reject-legal-consent', () => {
  cierreAppEnProgreso = true;
  setTimeout(() => app.quit(), 800);
  return { success: true };
});

registrarIPCPublico('get-license-status', async () => {
  const estado = await obtenerEstadoLicencia();
  iniciarMonitorLicencia();
  const aceptado = await cargarEstadoConsentimientoLegal();
  return {
    ...estado,
    requiereConsentimientoLegal: licenciaPermiteAcceso(estado) && !aceptado
  };
});

registrarIPCPublico('activate-license', async (event, datos = {}) => {
  await dbReadyPromise;
  const { tipo } = datos;
  const llave = typeof datos.llave === 'string' ? datos.llave.trim() : '';
  if (!TIPOS_LICENCIA.has(tipo) || !llave || llave.length > 4096) {
    return { success: false, message: 'Selecciona una modalidad e ingresa el token de licencia firmado.' };
  }

  let hwid;
  try {
    hwid = await obtenerHwid();
  } catch (error) {
    return { success: false, message: error.message };
  }
  const validacion = verificarLicenciaFirmada(llave, hwid);
  if (!validacion.valid) {
    const mensajes = {
      expired: 'El token de prueba ya venció.',
      wrong_hwid: 'El token de licencia pertenece a otro equipo.',
      invalid_signature: 'La firma del token no es válida.',
      invalid_expiration: 'El vencimiento del token no es válido.',
      invalid_issued_at: 'La fecha de emisión del token no es válida.',
      invalid_payload: 'El contenido del token no es válido.'
    };
    return {
      success: false,
      message: mensajes[validacion.reason] || 'El token de licencia no es válido.'
    };
  }
  if (validacion.payload.type !== tipo) {
    return { success: false, message: 'La modalidad seleccionada no coincide con el token.' };
  }

  if (activacionLicenciaEnCurso) {
    return { success: false, message: 'Ya hay una activación en curso. Inténtalo de nuevo.' };
  }
  activacionLicenciaEnCurso = true;
  try {
    await ejecutar('BEGIN IMMEDIATE');
    let activadaEn;
    try {
      const licenciaAnterior = await consultar(
        'SELECT clave, tipo, hwid, activada_en FROM licencia_app WHERE id = 1'
      );
      const pruebaYaIniciada = licenciaAnterior?.tipo === 'trial'
        && licenciaAnterior.hwid === hwid;
      if (tipo === 'trial' && pruebaYaIniciada) {
        await ejecutar('ROLLBACK');
        return { success: false, message: 'El período de prueba ya fue activado en este equipo.' };
      }

      const licenciaCompletaValidada = licenciaAnterior?.tipo === 'full'
        ? verificarLicenciaFirmada(licenciaAnterior.clave, hwid)
        : null;
      const licenciaCompletaActiva = licenciaAnterior?.tipo === 'full'
        && licenciaAnterior.hwid === hwid
        && licenciaCompletaValidada?.valid
        && licenciaCompletaValidada.payload.type === 'full';
      if (tipo === 'trial' && licenciaCompletaActiva) {
        await ejecutar('ROLLBACK');
        return { success: false, message: 'Este equipo ya tiene una licencia completa activa.' };
      }

      activadaEn = validacion.payload.issuedAt;
      await ejecutar(
        `INSERT OR REPLACE INTO licencia_app (id, clave, tipo, hwid, activada_en)
         VALUES (1, ?, ?, ?, ?)`,
        [llave, validacion.payload.type, hwid, activadaEn]
      );
      await ejecutar('COMMIT');
    } catch (error) {
      await ejecutar('ROLLBACK');
      throw error;
    }

    licenciaActiva = { tipo, hwid, activada_en: activadaEn, clave: llave };
    iniciarMonitorLicencia();

    return {
      success: true,
      estado: tipo === 'full' ? 'completa' : 'prueba_activa',
      requiereConsentimientoLegal: !consentimientoLegalAceptado,
      diasRestantes: tipo === 'trial'
        ? calcularEstadoPrueba(activadaEn).diasRestantes
        : null
    };
  } finally {
    activacionLicenciaEnCurso = false;
  }
});

// ============================================
// INICIO DE LA APLICACIÓN
// ============================================
app.commandLine.appendSwitch('enable-features', 'NativeNotifications');
app.commandLine.appendSwitch('disable-features', 'NetworkService');
app.commandLine.appendSwitch('disable-gpu-compositing');

app.whenReady().then(async () => {
  try {
    await initDatabase();
  } catch (error) {
    console.error('No se pudo inicializar la base de datos:', error);
    dialog.showErrorBox('No se pudo iniciar GestoGo', 'No fue posible preparar la base de datos. Revisa los permisos y vuelve a intentarlo.');
    app.quit();
    return;
  }

  let estadoLicencia;
  try {
    estadoLicencia = await obtenerEstadoLicencia();
  } catch (error) {
    console.error('No se pudo comprobar la licencia guardada:', error);
    estadoLicencia = { estado: 'licencia_invalida', error: error.message };
  }

  await cargarEstadoConsentimientoLegal();
  createMainWindow(estadoLicencia);
  iniciarMonitorLicencia();
  inicioAppCompletado = true;
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      obtenerEstadoLicencia()
        .then(async estado => {
          await cargarEstadoConsentimientoLegal();
          createMainWindow(estado);
        })
        .catch(error => {
          console.error('No se pudo comprobar la licencia al reabrir la ventana:', error);
          createMainWindow({ estado: 'licencia_invalida' });
        });
    }
  });
});

app.on('before-quit', (event) => {
  if (!inicioAppCompletado) return;
  if (cierreAppEnProgreso) return;
  event.preventDefault();
  realizarBackup()
    .then((resultado) => {
      if (!resultado.success) {
        console.error('No se pudo completar el respaldo al cerrar:', resultado.error);
        dialog.showErrorBox('Error en el respaldo', resultado.error);
      }
    })
    .catch((error) => console.error('Error al respaldar durante el cierre:', error))
    .finally(() => {
      cierreAppEnProgreso = true;
      if (!db) {
        app.quit();
        return;
      }
      db.close((error) => {
        if (error) console.error('Error cerrando SQLite:', error);
        app.quit();
      });
    });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

// ============================================
// CLIENTES Y CUENTAS POR COBRAR
// ============================================

registrarIPC('get-clientes', ['admin', 'vendedor'], async () => {
  return withDbReady(() => {
    return new Promise((resolve, reject) => {
      db.all("SELECT * FROM clientes ORDER BY nombre", [], (err, rows) => {
        if (err) reject(err); else resolve(rows || []);
      });
    });
  });
});

registrarIPC('add-cliente', ['admin', 'vendedor'], async (event, cliente) => {
  return withDbReady(() => {
    return new Promise((resolve, reject) => {
      const sql = `INSERT INTO clientes (nombre, ci, telefono) VALUES (?, ?, ?)`;
      db.run(sql, [cliente.nombre, cliente.ci, cliente.telefono], function(err) {
        if (err) reject(err); else resolve({ success: true, id: this.lastID });
      });
    });
  });
});

registrarIPC('abonar-deuda', ['admin', 'vendedor'], async (event, data) => {
  return withDbReady(() =>
    registrarAbonoEnTransaccion(getDatabasePath(), sqlite3, data)
  );
});

registrarIPC('asignar-deuda', ['admin', 'vendedor'], async (event, data) => {
  return withDbReady(async () => {
    const clienteId = Number(data?.clienteId);
    const monto = Number(data?.monto);
    if (!Number.isInteger(clienteId) || clienteId <= 0 ||
        !Number.isFinite(monto) || monto <= 0) {
      throw new Error('Los datos de la deuda no son válidos.');
    }
    const config = await consultar('SELECT moneda_local FROM configuracion WHERE id = 1');
    const moneda = config?.moneda_local || 'VES';
    const resultado = await ejecutar(
      `UPDATE clientes
       SET deuda = deuda + ?,
           deuda_moneda = CASE WHEN deuda <= 0 THEN ? ELSE deuda_moneda END
       WHERE id = ? AND (deuda <= 0 OR COALESCE(deuda_moneda, 'VES') = ?)`,
      [monto, moneda, clienteId, moneda]
    );
    if (resultado.changes !== 1) {
      throw new Error('El cliente mantiene una deuda en otra moneda; no se puede mezclar.');
    }
    return { success: true };
  });
});
// ============================================
// MANEJADORES IPC - LOGIN Y SEGURIDAD
// ============================================
registrarIPCPublico('validar-login', async (event, { user, pass }) => {
  await dbReadyPromise;
  if (!comprobarAccesoLicenciado()) {
    throw new Error('Activa una licencia válida antes de iniciar sesión.');
  }
  if (!consentimientoLegalAceptado) {
    throw new Error('Debes aceptar los términos y la política de privacidad antes de iniciar sesión.');
  }
  const row = await consultar(
    'SELECT id, username, rol, password, password_salt, debe_cambiar_clave FROM usuarios WHERE username = ?',
    [String(user || '').trim()]
  );
  if (!row || typeof pass !== 'string' || !verificarClave(pass, row.password, row.password_salt)) {
    return { success: false, message: 'Usuario o clave incorrectos' };
  }

  const debeCambiarClave = !row.password_salt || Number(row.debe_cambiar_clave) === 1;
  if (!row.password_salt && Number(row.debe_cambiar_clave) !== 1) {
    await ejecutar('UPDATE usuarios SET debe_cambiar_clave = 1 WHERE id = ?', [row.id]);
  }

  await ejecutar('DELETE FROM usuario_actual');
  await ejecutar('INSERT INTO usuario_actual (id) VALUES (?)', [row.id]);
  sesionActiva = {
    id: row.id,
    username: row.username,
    rol: row.rol,
    webContentsId: event.sender.id,
    debeCambiarClave
  };

  if (debeCambiarClave) {
    return { estado: 'CAMBIO_CLAVE_REQUERIDO', usuario: { id: row.id, username: row.username, rol: row.rol } };
  }
  return { success: true, usuario: { id: row.id, username: row.username, rol: row.rol } };
});

registrarIPC('cambiar-clave-obligatoria', ['admin', 'vendedor'], async (event, nuevaClave) => {
  if (typeof nuevaClave !== 'string' || nuevaClave.length < 8) {
    throw new Error('La contraseña debe tener al menos 8 caracteres.');
  }
  const credenciales = generarCredenciales(nuevaClave);
  const resultado = await ejecutar(
    `UPDATE usuarios SET password = ?, password_salt = ?, debe_cambiar_clave = 0
     WHERE id = ? AND debe_cambiar_clave = 1`,
    [credenciales.hash, credenciales.salt, sesionActiva.id]
  );
  if (resultado.changes !== 1) {
    throw new Error('No se pudo actualizar la contraseña de esta sesión.');
  }
  sesionActiva.debeCambiarClave = false;
  return { success: true };
}, true);

registrarIPC('cerrar-sesion', ['admin', 'vendedor'], async (event) => {
  await ejecutar('DELETE FROM usuario_actual');
  sesionActiva = null;
  return { success: true };
});

registrarIPC('set-usuario-actual', ['admin', 'vendedor'], async (event, usuarioId) => {
  if (Number(usuarioId) !== sesionActiva.id) {
    throw new Error('No puedes asignar otra identidad a la sesión activa.');
  }
  await ejecutar('DELETE FROM usuario_actual');
  await ejecutar('INSERT INTO usuario_actual (id) VALUES (?)', [sesionActiva.id]);
  return { success: true };
});

// NUEVA FUNCIÓN: Actualizar usuarios
registrarIPC('update-credenciales', ['admin'], async (event, { rol, nuevoUsuario, nuevaClave }) => {
  if (!['admin', 'vendedor'].includes(rol) || !nuevoUsuario?.trim() ||
      typeof nuevaClave !== 'string' || nuevaClave.length < 8) {
    throw new Error('Usuario, contraseña o rol inválido.');
  }
  const credenciales = generarCredenciales(nuevaClave);
  try {
    const resultado = await ejecutar(
      `UPDATE usuarios
       SET username = ?, password = ?, password_salt = ?, debe_cambiar_clave = 0
       WHERE rol = ?`,
      [nuevoUsuario.trim(), credenciales.hash, credenciales.salt, rol]
    );
    if (resultado.changes !== 1) throw new Error('No se encontró el usuario para ese rol.');
    return { success: true };
  } catch (error) {
    if (error.message.includes('UNIQUE')) {
      return { success: false, message: 'Ese nombre de usuario ya está ocupado' };
    }
    throw error;
  }
});

// ============================================
// VENTANA OCULTA PARA PDF AUTOMÁTICO
// ============================================
async function verificarYExportarVentas() {
    const limite = 500; // El número ideal de ventas para no guindar la PC
    if (exportacionVentasEnCurso) return;
    exportacionVentasEnCurso = true;

    try {
      const conteo = await consultar('SELECT COUNT(*) AS total FROM ventas');
      if (!conteo || conteo.total < limite) return;

      const [config, ventas] = await Promise.all([
        consultar('SELECT tasa_bcv_actual FROM configuracion WHERE id = 1'),
        consultarTodos(`SELECT v.*, c.nombre AS cliente_nombre
          FROM ventas v LEFT JOIN clientes c ON v.cliente_id = c.id
          ORDER BY v.id`)
      ]);
      if (ventas.length === 0) return;

      const tasaBCV = config?.tasa_bcv_actual || 1;
      const formatearMoneda = (valor, moneda) => {
        const decimales = moneda === 'ARS' ? 2 : 0;
        return new Intl.NumberFormat(
          moneda === 'ARS' ? 'es-AR' : 'es-VE',
          {
            style: 'currency',
            currency: moneda,
            currencyDisplay: 'code',
            minimumFractionDigits: decimales,
            maximumFractionDigits: decimales
          }
        ).format(Number(valor) || 0);
      };
      const formatearUSD = valor => new Intl.NumberFormat('en-US', {
        style: 'currency',
        currency: 'USD',
        currencyDisplay: 'code',
        minimumFractionDigits: 2,
        maximumFractionDigits: 2
      }).format(Number(valor) || 0);
      // Traduce los códigos de pago a etiquetas legibles sin alterar lo
      // almacenado en la base de datos. Se mantiene aquí para el reporte PDF
      // generado en el proceso principal.
      const formatearMetodoPago = valor => {
        const texto = String(valor ?? '').trim();
        if (!texto) return 'N/A';
        const abono = texto.match(/^abono\s*-\s*(.+)$/i);
        if (abono) return `Abono - ${formatearMetodoPago(abono[1])}`;
        const etiquetas = {
          mercadopago: 'Mercado Pago',
          efectivo: 'Efectivo',
          transferencia: 'Transferencia bancaria',
          tarjeta: 'Tarjeta de débito o crédito',
          pagomovil: 'Pago Móvil',
          biopago: 'Biopago',
          mixto: 'Mixto',
          credito: 'Crédito'
        };
        return etiquetas[texto.toLowerCase().replace(/[\s_-]+/g, '')] || texto;
      };
      let htmlFilas = '';
      const totalesPorMoneda = new Map();
      for (const venta of ventas) {
        const cliente = venta.cliente_nombre || 'Consumidor Final';
        const moneda = venta.moneda_local === 'ARS' ? 'ARS' : 'VES';
        const totalLocal = Number(venta.total) || 0;
        const tasaVenta = Number(venta.tasa_bcv) > 0 ? Number(venta.tasa_bcv) : Number(tasaBCV) || 1;
        const totalUSD = totalLocal / tasaVenta;
        if (venta.metodo_pago !== 'credito') {
          const acumulado = totalesPorMoneda.get(moneda) || { moneda, total: 0, usd: 0 };
          acumulado.total += totalLocal;
          acumulado.usd += totalUSD;
          totalesPorMoneda.set(moneda, acumulado);
        }
        htmlFilas += `<tr><td>${venta.fecha}</td><td>${cliente}</td>
          <td>${formatearMetodoPago(venta.metodo_pago)}</td><td>${moneda}</td>
          <td>${formatearMoneda(totalLocal, moneda)}</td>
          <td>${formatearUSD(totalUSD)}</td></tr>`;
      }
      const resumenTotales = [...totalesPorMoneda.values()]
        .map(acumulado => `<p>Total ${acumulado.moneda}: ${formatearMoneda(acumulado.total, acumulado.moneda)} · ≈ ${formatearUSD(acumulado.usd)}</p>`)
        .join('');

      const contenidoHTML = `<html><head><style>
        body { font-family: Arial, sans-serif; padding: 20px; }
        h2 { text-align: center; color: #1e293b; }
        table { width: 100%; border-collapse: collapse; margin-top: 20px; font-size: 12px; }
        th, td { border: 1px solid #ddd; padding: 8px; text-align: left; }
        th { background-color: #f8fafc; }
        .totales { margin-top: 20px; font-size: 16px; font-weight: bold; text-align: right; }
      </style></head><body>
        <h2>Reporte de Ventas Automático (Corte de ${limite} transacciones)</h2>
        <p><strong>Fecha de corte:</strong> ${new Date().toLocaleString()}</p>
        <table><thead><tr><th>Fecha</th><th>Cliente</th><th>Método de Pago</th>
        <th>Moneda</th><th>Total local</th><th>Referencia USD</th></tr></thead><tbody>${htmlFilas}</tbody></table>
        <div class="totales">${resumenTotales || '<p>Sin ventas cobradas.</p>'}</div>
      </body></html>`;

      const carpetaReportes = path.join(app.getPath('documents'), 'GestoGo_Reportes');
      fs.mkdirSync(carpetaReportes, { recursive: true });
      const rutaPDF = path.join(carpetaReportes, `Corte_Ventas_${Date.now()}.pdf`);
      const printWindow = new BrowserWindow({ show: false });
      try {
        await printWindow.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(contenidoHTML)}`);
        const pdf = await printWindow.webContents.printToPDF({ printBackground: true, pageSize: 'A4' });
        fs.writeFileSync(rutaPDF, pdf);
      } finally {
        if (!printWindow.isDestroyed()) printWindow.close();
      }

      await archivarYEliminarVentas(ventas);
      console.log(`✅ PDF y archivo de auditoría guardados: ${rutaPDF}`);
    } catch (error) {
      console.error('Error exportando o archivando ventas automáticamente:', error);
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('auto-sales-export-error', error.message);
      }
    } finally {
      exportacionVentasEnCurso = false;
    }
}

async function archivarYEliminarVentas(ventas) {
  return ejecutarConVentasEnPausa(async () => {
    const ids = ventas.map(venta => venta.id);
    if (ids.length === 0) return;
    const placeholders = ids.map(() => '?').join(', ');

    await ejecutar('BEGIN IMMEDIATE');
    try {
      const detallesEsperados = await consultar(
        `SELECT COUNT(*) AS total FROM venta_detalles WHERE venta_id IN (${placeholders})`,
        ids
      );
      await ejecutar(`INSERT OR IGNORE INTO ventas_archivadas
        (id, fecha, total, metodo_pago, subtotal, descuento, cliente_id, tasa_bcv, moneda_local, cliente_nombre)
        SELECT v.id, v.fecha, v.total, v.metodo_pago, v.subtotal, v.descuento, v.cliente_id,
          v.tasa_bcv, COALESCE(v.moneda_local, 'VES'), c.nombre
        FROM ventas v LEFT JOIN clientes c ON v.cliente_id = c.id
        WHERE v.id IN (${placeholders})`, ids);
      await ejecutar(`INSERT OR IGNORE INTO venta_detalles_archivadas
        (id, venta_id, producto_id, producto_nombre, cantidad, precio_unitario, subtotal,
         tipo_ingreso, unidad, tasa_bcv)
        SELECT d.id, d.venta_id, d.producto_id, p.nombre, d.cantidad, d.precio_unitario,
          d.subtotal, d.tipo_ingreso, d.unidad, d.tasa_bcv
        FROM venta_detalles d LEFT JOIN productos p ON d.producto_id = p.id
        WHERE d.venta_id IN (${placeholders})`, ids);

      const archivadas = await consultar(
        `SELECT COUNT(*) AS total FROM ventas_archivadas WHERE id IN (${placeholders})`,
        ids
      );
      if (archivadas.total !== ids.length) {
        throw new Error('No todas las ventas se copiaron al archivo de auditoría.');
      }
      const detallesArchivados = await consultar(
        `SELECT COUNT(*) AS total FROM venta_detalles_archivadas WHERE venta_id IN (${placeholders})`,
        ids
      );
      if (detallesArchivados.total !== detallesEsperados.total) {
        throw new Error('No todos los detalles se copiaron al archivo de auditoría.');
      }

      const borrado = await ejecutar(`DELETE FROM ventas WHERE id IN (${placeholders})`, ids);
      if (borrado.changes !== ids.length) {
        throw new Error('No se pudieron retirar todas las ventas archivadas.');
      }
      await ejecutar('COMMIT');
    } catch (error) {
      await ejecutar('ROLLBACK');
      throw error;
    }
  });
}

// ============================================
// MANEJADORES IPC - CONFIGURACION
// ============================================

registrarIPC('update-config', ['admin'], async (event, nuevosDatos) => {
  const camposPermitidos = new Set([
    'nombre_negocio',
    'rif',
    'pago_movil_info',
    'foto_negocio',
    'tema',
    'color_primario'
  ]);
  if (!nuevosDatos || typeof nuevosDatos !== 'object' || Array.isArray(nuevosDatos)) {
    throw new Error('Los datos de configuración no son válidos.');
  }
  const claves = Object.keys(nuevosDatos);
  if (claves.some(clave => !camposPermitidos.has(clave))) {
    throw new Error('La configuración incluye campos no permitidos.');
  }
  if (Object.prototype.hasOwnProperty.call(nuevosDatos, 'foto_negocio')) {
    const foto = nuevosDatos.foto_negocio;
    if (typeof foto !== 'string') {
      throw new Error('La foto del negocio no es válida.');
    }
    if (foto !== '') {
      const coincidencia = /^data:image\/(jpeg|png|webp);base64,([A-Za-z0-9+/]+={0,2})$/.exec(foto);
      if (!coincidencia) throw new Error('Formato de foto del negocio no permitido.');
      const imagen = Buffer.from(coincidencia[2], 'base64');
      if (imagen.length === 0 || imagen.length > 4 * 1024 * 1024 || imagen.toString('base64') !== coincidencia[2]) {
        throw new Error('La foto del negocio excede el tamaño permitido o está dañada.');
      }

      const tipo = coincidencia[1];
      const esJpeg = tipo === 'jpeg' && imagen[0] === 0xff && imagen[1] === 0xd8 && imagen[2] === 0xff;
      const esPng = tipo === 'png'
        && imagen.length >= 8
        && imagen.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
      const esWebp = tipo === 'webp'
        && imagen.length >= 12
        && imagen.toString('ascii', 0, 4) === 'RIFF'
        && imagen.toString('ascii', 8, 12) === 'WEBP';
      if (!esJpeg && !esPng && !esWebp) throw new Error('El contenido de la foto no coincide con su formato.');
    }
  }

  return withDbReady(() => {
    return new Promise((resolve, reject) => {
      const campos = claves.map(k => `${k} = ?`).join(', ');
      const valores = Object.values(nuevosDatos);
      if (campos.length === 0) return resolve({ success: true });
      db.run(`UPDATE configuracion SET ${campos} WHERE id = 1`, valores, function(err) {
        if (err) reject(err);
        else resolve({ success: true });
      });
    });
  });
});

// Obtener lista de backups
registrarIPC('listar-backups', ['admin'], async () => {
    const backupDir = path.join(app.getPath('userData'), 'backups');
    if (!fs.existsSync(backupDir)) return [];
    const archivos = fs.readdirSync(backupDir);
    return archivos
        .filter(f => (f.startsWith('gestorlocal_') || f.startsWith('gestogo_')) && f.endsWith('.db'))
        .map(f => {
            const ruta = path.join(backupDir, f);
            const stats = fs.statSync(ruta);
            return {
                nombre: f,
                ruta: ruta,
                fecha: stats.mtime,
                tamano: stats.size
            };
        });
});

// Obtener versión de la app (desde package.json)
registrarIPCPublico('get-app-version', () => {
    return app.getVersion();
});

function resolverRutaBackup(backupPath) {
    if (typeof backupPath !== 'string' || backupPath.trim() === '') {
      throw new Error('La ruta del respaldo no es válida.');
    }

    const backupDir = path.resolve(app.getPath('userData'), 'backups');
    const resolvedPath = path.resolve(backupPath);
    if (path.dirname(resolvedPath) !== backupDir ||
        !/^(gestorlocal_|gestogo_)/.test(path.basename(resolvedPath)) ||
        !path.basename(resolvedPath).endsWith('.db')) {
      throw new Error('El archivo seleccionado no pertenece a la carpeta de respaldos.');
    }

    const stats = fs.lstatSync(resolvedPath);
    if (!stats.isFile() || stats.isSymbolicLink()) {
      throw new Error('El respaldo seleccionado no es un archivo regular.');
    }
    if (path.dirname(fs.realpathSync(resolvedPath)) !== fs.realpathSync(backupDir)) {
      throw new Error('La ruta real del respaldo está fuera de la carpeta de respaldos.');
    }
    return resolvedPath;
}

async function cerrarBaseDeDatosActual() {
    if (!db) return;
    const database = db;
    await new Promise((resolve, reject) => {
      database.close(error => error ? reject(error) : resolve());
    });
    db = null;
}

// Restaurar backup
registrarIPC('restaurar-backup', ['admin'], async (event, backupPath) => {
  return ejecutarConVentasEnPausa(async () => {
    let databaseClosed = false;
    let initializationStarted = false;
    let replacement = null;
    let safetyBackupPath = null;
    try {
        await dbReadyPromise;
        const selectedBackup = resolverRutaBackup(backupPath);
        await validarBaseDeDatos(sqlite3, selectedBackup);

        const safetyBackup = await crearBackupInterno();
        if (!safetyBackup.success) {
          throw new Error(`No se pudo crear un respaldo preventivo: ${safetyBackup.error}`);
        }
        safetyBackupPath = safetyBackup.path;

        const dbPath = getDatabasePath();
        await cerrarBaseDeDatosActual();
        databaseClosed = true;
        reiniciarEstadoListoBaseDatos();
        replacement = await reemplazarBaseDeDatosValidada(
          sqlite3,
          selectedBackup,
          dbPath
        );
        initializationStarted = true;
        await initDatabase(true);
        try {
          replacement.finalize();
        } catch (cleanupError) {
          console.error('Error limpiando el archivo anterior tras restaurar:', cleanupError);
          return {
            success: true,
            warning: 'El respaldo se restauró, pero quedó un archivo temporal de recuperación.'
          };
        }
        return { success: true, safetyBackupPath };
    } catch (error) {
        console.error('Error restaurando backup:', error);
        let recoveryError = null;
        if (replacement) {
          try {
            await cerrarBaseDeDatosActual();
            replacement.rollback();
          } catch (rollbackError) {
            recoveryError = rollbackError;
          }
        }
        if (databaseClosed && !db && !recoveryError) {
          try {
            await initDatabase(!initializationStarted);
          } catch (reopenError) {
            recoveryError = reopenError;
          }
        }
        const message = recoveryError
          ? `${error.message} No se pudo reabrir la base anterior: ${recoveryError.message}. Respaldo preventivo: ${safetyBackupPath || 'no disponible'}`
          : error.message;
        return { success: false, error: message, safetyBackupPath };
    }
  });
});

// Eliminar backup
registrarIPC('eliminar-backup', ['admin'], async (event, backupPath) => {
    try {
        fs.unlinkSync(resolverRutaBackup(backupPath));
        return { success: true };
    } catch (error) {
        console.error('Error eliminando backup:', error);
        return { success: false };
    }
});

registrarIPCPublico('get-versions', () => {
    return {
        electron: process.versions.electron,
        node: process.versions.node,
        chrome: process.versions.chrome
    };
});