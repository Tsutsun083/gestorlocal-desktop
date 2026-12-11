const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const sqlite3 = require('sqlite3').verbose();
const { migrarMonedaLocal } = require('./currencyMigration');

function openDatabase(filePath) {
  return new Promise((resolve, reject) => {
    const database = new sqlite3.Database(filePath, error => {
      if (error) reject(error);
      else resolve(database);
    });
  });
}

function run(database, sql, params = []) {
  return new Promise((resolve, reject) => {
    database.run(sql, params, error => error ? reject(error) : resolve());
  });
}

function get(database, sql, params = []) {
  return new Promise((resolve, reject) => {
    database.get(sql, params, (error, row) => error ? reject(error) : resolve(row));
  });
}

function all(database, sql, params = []) {
  return new Promise((resolve, reject) => {
    database.all(sql, params, (error, rows) => error ? reject(error) : resolve(rows));
  });
}

function close(database) {
  return new Promise((resolve, reject) => {
    database.close(error => error ? reject(error) : resolve());
  });
}

async function agregarColumnasSiFaltan(database, tabla, columnas) {
  const existentes = await all(database, `PRAGMA table_info(${tabla})`);
  const nombres = new Set(existentes.map(columna => columna.name));
  for (const columna of columnas) {
    if (!nombres.has(columna.nombre)) {
      await run(database, `ALTER TABLE ${tabla} ADD COLUMN ${columna.definicion}`);
    }
  }
}

async function crearBaseLegada(database) {
  await run(database, 'PRAGMA foreign_keys = ON');
  await run(database, `CREATE TABLE configuracion (
    id INTEGER PRIMARY KEY,
    nombre_negocio TEXT,
    tasa_bcv_actual REAL
  )`);
  await run(database, `CREATE TABLE clientes (
    id INTEGER PRIMARY KEY,
    nombre TEXT,
    deuda REAL DEFAULT 0
  )`);
  await run(database, `CREATE TABLE productos (
    id INTEGER PRIMARY KEY,
    nombre TEXT,
    usar_calculo_automatico INTEGER DEFAULT 1,
    precio_manual_bs REAL
  )`);
  await run(database, `CREATE TABLE ventas (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    fecha TEXT,
    total REAL,
    metodo_pago TEXT,
    cliente_id INTEGER
  )`);
  await run(database, `CREATE TABLE ventas_archivadas (
    id INTEGER PRIMARY KEY,
    fecha TEXT,
    total REAL,
    metodo_pago TEXT
  )`);
  await run(database, `CREATE TABLE ordenes_compra (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    proveedor_id INTEGER,
    fecha_orden TEXT,
    estado TEXT,
    total REAL
  )`);

  await run(database, "INSERT INTO configuracion (id, nombre_negocio, tasa_bcv_actual) VALUES (1, 'Mi Negocio', 120)");
  await run(database, "INSERT INTO clientes (id, nombre, deuda) VALUES (1, 'Con deuda', 250)");
  await run(database, "INSERT INTO clientes (id, nombre, deuda) VALUES (2, 'Sin deuda', 0)");
  await run(database, "INSERT INTO productos (id, nombre, usar_calculo_automatico, precio_manual_bs) VALUES (1, 'Automático', 1, NULL)");
  await run(database, "INSERT INTO productos (id, nombre, usar_calculo_automatico, precio_manual_bs) VALUES (2, 'Fijo', 0, 35)");
  await run(database, "INSERT INTO ventas (id, fecha, total, metodo_pago, cliente_id) VALUES (1, '2026-01-02 10:00:00', 100, 'efectivo', 1)");
  await run(database, "INSERT INTO ventas_archivadas (id, fecha, total, metodo_pago) VALUES (1, '2025-12-31 09:00:00', 80, 'efectivo')");
  await run(database, "INSERT INTO ordenes_compra (id, proveedor_id, fecha_orden, estado, total) VALUES (1, 1, '2026-01-01', 'pendiente', 40)");
}

async function migrar(database) {
  await migrarMonedaLocal({
    agregarColumnasSiFaltan: (tabla, columnas) => agregarColumnasSiFaltan(database, tabla, columnas),
    ejecutar: (sql, params = []) => run(database, sql, params)
  });
}

test('migra una base legada a VES sin alterar importes ni datos', async t => {
  const directorio = fs.mkdtempSync(path.join(os.tmpdir(), 'gestorlocal-migracion-'));
  t.after(() => fs.rmSync(directorio, { recursive: true, force: true }));
  const ruta = path.join(directorio, 'legado.db');

  let database = await openDatabase(ruta);
  await crearBaseLegada(database);
  await migrar(database);
  await migrar(database); // idempotente

  const config = await get(database, 'SELECT * FROM configuracion WHERE id = 1');
  assert.equal(config.moneda_local, 'VES');
  assert.equal(config.nombre_negocio, 'Mi Negocio');
  assert.equal(config.tasa_bcv_actual, 120);

  const venta = await get(database, 'SELECT * FROM ventas WHERE id = 1');
  assert.equal(venta.total, 100);
  assert.equal(venta.moneda_local, 'VES');
  assert.equal(venta.tasa_bcv, 1);

  const archivada = await get(database, 'SELECT * FROM ventas_archivadas WHERE id = 1');
  assert.equal(archivada.total, 80);
  assert.equal(archivada.moneda_local, 'VES');

  const conDeuda = await get(database, 'SELECT * FROM clientes WHERE id = 1');
  assert.equal(conDeuda.deuda, 250);
  assert.equal(conDeuda.deuda_moneda, 'VES');

  const sinDeuda = await get(database, 'SELECT * FROM clientes WHERE id = 2');
  assert.equal(sinDeuda.deuda, 0);
  assert.equal(sinDeuda.deuda_moneda, null);

  const fijo = await get(database, 'SELECT * FROM productos WHERE id = 2');
  assert.equal(fijo.precio_manual_bs, 35);
  assert.equal(fijo.precio_manual_moneda, 'VES');

  const orden = await get(database, 'SELECT * FROM ordenes_compra WHERE id = 1');
  assert.equal(orden.total, 40);
  assert.equal(orden.tasa_bcv, 120);
  assert.equal(orden.moneda_local, 'VES');

  await close(database);
  database = null;

  // Los datos siguen intactos después de reabrir el archivo.
  database = await openDatabase(ruta);
  const ventaReabierta = await get(database, 'SELECT total, moneda_local FROM ventas WHERE id = 1');
  assert.deepEqual(ventaReabierta, { total: 100, moneda_local: 'VES' });
  await close(database);
});

test('respeta una moneda local existente y no la sobrescribe', async t => {
  const directorio = fs.mkdtempSync(path.join(os.tmpdir(), 'gestorlocal-migracion-ars-'));
  t.after(() => fs.rmSync(directorio, { recursive: true, force: true }));
  const ruta = path.join(directorio, 'ars.db');

  const database = await openDatabase(ruta);
  await run(database, `CREATE TABLE configuracion (
    id INTEGER PRIMARY KEY, tasa_bcv_actual REAL, moneda_local TEXT NOT NULL DEFAULT 'VES'
  )`);
  await run(database, "INSERT INTO configuracion (id, tasa_bcv_actual, moneda_local) VALUES (1, 950, 'ARS')");
  await run(database, 'CREATE TABLE clientes (id INTEGER PRIMARY KEY, deuda REAL DEFAULT 0, deuda_moneda TEXT)');
  await run(database, 'CREATE TABLE productos (id INTEGER PRIMARY KEY, usar_calculo_automatico INTEGER DEFAULT 1, precio_manual_bs REAL, precio_manual_moneda TEXT NOT NULL DEFAULT \'VES\')');
  await run(database, 'CREATE TABLE ventas (id INTEGER PRIMARY KEY AUTOINCREMENT, fecha TEXT, total REAL, metodo_pago TEXT, cliente_id INTEGER, tasa_bcv REAL, moneda_local TEXT NOT NULL DEFAULT \'VES\')');
  await run(database, 'CREATE TABLE ventas_archivadas (id INTEGER PRIMARY KEY, fecha TEXT, total REAL, metodo_pago TEXT, moneda_local TEXT NOT NULL DEFAULT \'VES\')');
  await run(database, 'CREATE TABLE ordenes_compra (id INTEGER PRIMARY KEY AUTOINCREMENT, total REAL, tasa_bcv REAL, moneda_local TEXT NOT NULL DEFAULT \'VES\')');

  await migrar(database);
  const config = await get(database, 'SELECT moneda_local FROM configuracion WHERE id = 1');
  assert.equal(config.moneda_local, 'ARS');
  await close(database);
});
