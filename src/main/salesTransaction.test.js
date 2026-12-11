const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const sqlite3 = require('sqlite3').verbose();
const { registrarAbonoEnTransaccion, registrarVentaEnTransaccion } = require('./salesTransaction');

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

async function createDatabase(filePath) {
  const database = await openDatabase(filePath);
  await run(database, 'PRAGMA journal_mode = WAL');
  await run(database, 'PRAGMA foreign_keys = ON');
  await run(database, 'CREATE TABLE configuracion (id INTEGER PRIMARY KEY, tasa_bcv_actual REAL, moneda_local TEXT NOT NULL DEFAULT \'VES\')');
  await run(database, 'CREATE TABLE clientes (id INTEGER PRIMARY KEY, deuda REAL DEFAULT 0, deuda_moneda TEXT)');
  await run(database, `CREATE TABLE productos (
    id INTEGER PRIMARY KEY, stock_actual REAL NOT NULL,
    usar_calculo_automatico INTEGER DEFAULT 1,
    precio_manual_bs REAL,
    precio_manual_moneda TEXT NOT NULL DEFAULT 'VES'
  )`);
  await run(database, `CREATE TABLE ventas (
    id INTEGER PRIMARY KEY AUTOINCREMENT, fecha TEXT, total REAL, metodo_pago TEXT,
    cliente_id INTEGER, tasa_bcv REAL, moneda_local TEXT NOT NULL DEFAULT 'VES',
    subtotal REAL, descuento REAL DEFAULT 0,
    FOREIGN KEY (cliente_id) REFERENCES clientes(id)
  )`);
  await run(database, `CREATE TABLE venta_detalles (
    id INTEGER PRIMARY KEY AUTOINCREMENT, venta_id INTEGER, producto_id INTEGER,
    cantidad REAL NOT NULL, precio_unitario REAL NOT NULL, subtotal REAL NOT NULL,
    tipo_ingreso TEXT, unidad TEXT,
    FOREIGN KEY (venta_id) REFERENCES ventas(id) ON DELETE CASCADE,
    FOREIGN KEY (producto_id) REFERENCES productos(id)
  )`);
  await run(database, `CREATE TABLE movimientos_inventario (
    id INTEGER PRIMARY KEY AUTOINCREMENT, fecha TEXT NOT NULL, tipo TEXT NOT NULL,
    motivo TEXT NOT NULL, producto_id INTEGER NOT NULL, cantidad REAL NOT NULL,
    unidad TEXT, valor_unitario_bs REAL, valor_unitario_usd REAL, tasa_bcv REAL,
    moneda_local TEXT,
    referencia_origen TEXT, referencia_id INTEGER, referencia_detalle_id INTEGER,
    observaciones TEXT,
    FOREIGN KEY (producto_id) REFERENCES productos(id)
  )`);
  await run(database, 'INSERT INTO configuracion (id, tasa_bcv_actual, moneda_local) VALUES (1, 40, \'VES\')');
  await run(database, 'INSERT INTO clientes (id, deuda, deuda_moneda) VALUES (1, 0, NULL)');
  await run(database, 'INSERT INTO productos (id, stock_actual) VALUES (1, 10)');
  await run(database, 'INSERT INTO productos (id, stock_actual) VALUES (2, 10)');
  await close(database);
}

function createTestDirectory(t) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'gestorlocal-sale-test-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  return directory;
}

async function configureDatabase(databasePath, { tasa = 40, moneda = 'VES' } = {}) {
  const database = await openDatabase(databasePath);
  await run(database, 'UPDATE configuracion SET tasa_bcv_actual = ?, moneda_local = ? WHERE id = 1', [tasa, moneda]);
  await close(database);
}

function item(productoId, cantidad = 2) {
  return {
    producto_id: productoId,
    cantidad,
    precio_unitario: 5,
    subtotal: cantidad * 5,
    tipo_ingreso: null,
    unidad: 'unidad'
  };
}

test('commits sale, details, stock, inventory movement, and customer debt together', async t => {
  const directory = createTestDirectory(t);
  const databasePath = path.join(directory, 'sales.db');
  await createDatabase(databasePath);

  const result = await registrarVentaEnTransaccion(databasePath, sqlite3, {
    items: [item(1)],
    total: 10,
    metodoPago: 'credito',
    clienteId: 1
  });

  const database = await openDatabase(databasePath);
  assert.equal((await get(database, 'SELECT COUNT(*) AS count FROM ventas')).count, 1);
  assert.equal((await get(database, 'SELECT COUNT(*) AS count FROM venta_detalles')).count, 1);
  assert.equal((await get(database, 'SELECT stock_actual FROM productos WHERE id = 1')).stock_actual, 8);
  assert.equal((await get(database, 'SELECT COUNT(*) AS count FROM movimientos_inventario')).count, 1);
  assert.equal((await get(database, 'SELECT deuda FROM clientes WHERE id = 1')).deuda, 10);
  assert.deepEqual(await all(database, 'PRAGMA foreign_key_check'), []);
  await close(database);
  assert.equal(result.success, true);
});

test('rolls back every sale effect when a later item violates a foreign key', async t => {
  const directory = createTestDirectory(t);
  const databasePath = path.join(directory, 'sales.db');
  await createDatabase(databasePath);

  await assert.rejects(
    registrarVentaEnTransaccion(databasePath, sqlite3, {
      items: [item(1), item(999)],
      total: 20,
      metodoPago: 'credito',
      clienteId: 1
    })
  );

  const database = await openDatabase(databasePath);
  assert.equal((await get(database, 'SELECT COUNT(*) AS count FROM ventas')).count, 0);
  assert.equal((await get(database, 'SELECT COUNT(*) AS count FROM venta_detalles')).count, 0);
  assert.equal((await get(database, 'SELECT stock_actual FROM productos WHERE id = 1')).stock_actual, 10);
  assert.equal((await get(database, 'SELECT COUNT(*) AS count FROM movimientos_inventario')).count, 0);
  assert.equal((await get(database, 'SELECT deuda FROM clientes WHERE id = 1')).deuda, 0);
  await close(database);
});

test('serializes competing sales so stock cannot be oversold', async t => {
  const directory = createTestDirectory(t);
  const databasePath = path.join(directory, 'sales.db');
  await createDatabase(databasePath);

  const outcomes = await Promise.allSettled([
    registrarVentaEnTransaccion(databasePath, sqlite3, {
      items: [item(1, 7)],
      total: 35,
      metodoPago: 'efectivo'
    }),
    registrarVentaEnTransaccion(databasePath, sqlite3, {
      items: [item(1, 7)],
      total: 35,
      metodoPago: 'efectivo'
    })
  ]);
  const database = await openDatabase(databasePath);

  assert.equal(outcomes.filter(outcome => outcome.status === 'fulfilled').length, 1);
  assert.equal((await get(database, 'SELECT stock_actual FROM productos WHERE id = 1')).stock_actual, 3);
  assert.equal((await get(database, 'SELECT COUNT(*) AS count FROM ventas')).count, 1);
  assert.equal((await get(database, 'SELECT COUNT(*) AS count FROM venta_detalles')).count, 1);
  await close(database);
});

test('recovers atomically after process exit before commit and preserves a completed commit', async t => {
  const directory = createTestDirectory(t);
  const databasePath = path.join(directory, 'sales.db');
  await createDatabase(databasePath);
  const childScript = `
    const sqlite3 = require('sqlite3').verbose();
    const database = new sqlite3.Database(process.argv[1], error => {
      if (error) process.exit(2);
      database.run('PRAGMA foreign_keys = ON', () => {
        database.run('PRAGMA synchronous = FULL', () => {
          database.run('BEGIN IMMEDIATE', () => {
            database.run("INSERT INTO ventas (total, metodo_pago, tasa_bcv) VALUES (10, 'efectivo', 40)", error => {
              if (error) process.exit(3);
              database.run('UPDATE productos SET stock_actual = stock_actual - 2 WHERE id = 1', error => {
                if (error) process.exit(4);
                if (process.argv[2] === 'commit') {
                  database.run('COMMIT', error => process.exit(error ? 5 : 0));
                } else {
                  process.exit(0);
                }
              });
            });
          });
        });
      });
    });
  `;

  const interrupted = spawnSync(process.execPath, ['-e', childScript, databasePath, 'interrupt'], {
    encoding: 'utf8',
    timeout: 15000
  });
  assert.equal(interrupted.status, 0, interrupted.stderr);
  let database = await openDatabase(databasePath);
  assert.equal((await get(database, 'SELECT COUNT(*) AS count FROM ventas')).count, 0);
  assert.equal((await get(database, 'SELECT stock_actual FROM productos WHERE id = 1')).stock_actual, 10);
  await close(database);

  const committed = spawnSync(process.execPath, ['-e', childScript, databasePath, 'commit'], {
    encoding: 'utf8',
    timeout: 15000
  });
  assert.equal(committed.status, 0, committed.stderr);
  database = await openDatabase(databasePath);
  assert.equal((await get(database, 'SELECT COUNT(*) AS count FROM ventas')).count, 1);
  assert.equal((await get(database, 'SELECT stock_actual FROM productos WHERE id = 1')).stock_actual, 8);
  await close(database);
});

test('captures the active local currency and rate on the sale and its inventory movement', async t => {
  const directory = createTestDirectory(t);
  const databasePath = path.join(directory, 'sales.db');
  await createDatabase(databasePath);
  await configureDatabase(databasePath, { tasa: 125, moneda: 'ARS' });

  await registrarVentaEnTransaccion(databasePath, sqlite3, {
    items: [item(1)],
    total: 10,
    metodoPago: 'efectivo'
  });

  const database = await openDatabase(databasePath);
  const venta = await get(database, 'SELECT moneda_local, tasa_bcv FROM ventas');
  assert.equal(venta.moneda_local, 'ARS');
  assert.equal(venta.tasa_bcv, 125);
  const movimiento = await get(database, 'SELECT moneda_local, tasa_bcv FROM movimientos_inventario');
  assert.equal(movimiento.moneda_local, 'ARS');
  assert.equal(movimiento.tasa_bcv, 125);
  await close(database);
});

test('blocks credit when the customer already owes in another currency', async t => {
  const directory = createTestDirectory(t);
  const databasePath = path.join(directory, 'sales.db');
  await createDatabase(databasePath);
  let database = await openDatabase(databasePath);
  await run(database, 'UPDATE clientes SET deuda = 50, deuda_moneda = \'VES\' WHERE id = 1');
  await close(database);
  await configureDatabase(databasePath, { tasa: 125, moneda: 'ARS' });

  await assert.rejects(
    registrarVentaEnTransaccion(databasePath, sqlite3, {
      items: [item(1)],
      total: 10,
      metodoPago: 'credito',
      clienteId: 1
    }),
    /deuda en VES/
  );

  database = await openDatabase(databasePath);
  assert.equal((await get(database, 'SELECT COUNT(*) AS count FROM ventas')).count, 0);
  assert.equal((await get(database, 'SELECT stock_actual FROM productos WHERE id = 1')).stock_actual, 10);
  assert.equal((await get(database, 'SELECT deuda FROM clientes WHERE id = 1')).deuda, 50);
  await close(database);
});

test('blocks selling a fixed-price product whose currency differs from the active one', async t => {
  const directory = createTestDirectory(t);
  const databasePath = path.join(directory, 'sales.db');
  await createDatabase(databasePath);
  let database = await openDatabase(databasePath);
  await run(database, `UPDATE productos
    SET usar_calculo_automatico = 0, precio_manual_bs = 100, precio_manual_moneda = 'VES'
    WHERE id = 1`);
  await close(database);
  await configureDatabase(databasePath, { tasa: 125, moneda: 'ARS' });

  await assert.rejects(
    registrarVentaEnTransaccion(databasePath, sqlite3, {
      items: [item(1)],
      total: 10,
      metodoPago: 'efectivo'
    }),
    /precio fijo de un producto sigue expresado en VES/
  );

  database = await openDatabase(databasePath);
  assert.equal((await get(database, 'SELECT COUNT(*) AS count FROM ventas')).count, 0);
  assert.equal((await get(database, 'SELECT stock_actual FROM productos WHERE id = 1')).stock_actual, 10);
  await close(database);
});

test('registers a debt payment in the debt currency and rejects a different currency', async t => {
  const directory = createTestDirectory(t);
  const databasePath = path.join(directory, 'sales.db');
  await createDatabase(databasePath);
  let database = await openDatabase(databasePath);
  await run(database, 'UPDATE clientes SET deuda = 50, deuda_moneda = \'ARS\' WHERE id = 1');
  await close(database);
  await configureDatabase(databasePath, { tasa: 125, moneda: 'ARS' });

  await assert.rejects(
    registrarAbonoEnTransaccion(databasePath, sqlite3, {
      clienteId: 1,
      monto: 10,
      metodoPago: 'efectivo',
      moneda: 'VES'
    }),
    /ARS/
  );

  const result = await registrarAbonoEnTransaccion(databasePath, sqlite3, {
    clienteId: 1,
    monto: 10,
    metodoPago: 'efectivo',
    moneda: 'ARS'
  });
  assert.equal(result.success, true);

  database = await openDatabase(databasePath);
  let cliente = await get(database, 'SELECT deuda, deuda_moneda FROM clientes WHERE id = 1');
  assert.equal(cliente.deuda, 40);
  assert.equal(cliente.deuda_moneda, 'ARS');
  const venta = await get(database, 'SELECT total, moneda_local, metodo_pago FROM ventas WHERE id = ?', [result.ventaId]);
  assert.equal(venta.total, 10);
  assert.equal(venta.moneda_local, 'ARS');
  assert.equal(venta.metodo_pago, 'Abono - efectivo');
  await close(database);

  await registrarAbonoEnTransaccion(databasePath, sqlite3, {
    clienteId: 1,
    monto: 40,
    metodoPago: 'efectivo',
    moneda: 'ARS'
  });

  database = await openDatabase(databasePath);
  cliente = await get(database, 'SELECT deuda, deuda_moneda FROM clientes WHERE id = 1');
  assert.equal(cliente.deuda, 0);
  assert.equal(cliente.deuda_moneda, null);
  await close(database);
});
