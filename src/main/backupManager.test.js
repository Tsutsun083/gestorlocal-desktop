const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const sqlite3 = require('sqlite3').verbose();
const {
  crearBackupValidado,
  crearCopiaConsistente,
  reemplazarBaseDeDatosValidada,
  validarBaseDeDatos
} = require('./backupManager');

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

function close(database) {
  return new Promise((resolve, reject) => {
    database.close(error => error ? reject(error) : resolve());
  });
}

async function createDatabase(filePath, marker) {
  const database = await openDatabase(filePath);
  await run(database, 'PRAGMA journal_mode = WAL');
  await run(database, 'CREATE TABLE productos (id INTEGER PRIMARY KEY, nombre TEXT)');
  await run(database, 'CREATE TABLE ventas (id INTEGER PRIMARY KEY, total REAL)');
  await run(database, 'CREATE TABLE venta_detalles (id INTEGER PRIMARY KEY, venta_id INTEGER)');
  await run(database, 'CREATE TABLE configuracion (id INTEGER PRIMARY KEY, nombre TEXT)');
  await run(database, 'INSERT INTO productos (id, nombre) VALUES (1, ?)', [marker]);
  return database;
}

function createTestDirectory(t) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'gestorlocal-backup-test-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  return directory;
}

test('creates a validated online backup containing committed WAL data', async t => {
  const directory = createTestDirectory(t);
  const sourcePath = path.join(directory, 'source.db');
  const database = await createDatabase(sourcePath, 'producto-wal');

  const backupPath = await crearBackupValidado(
    database,
    sqlite3,
    path.join(directory, 'backups')
  );
  const backupDatabase = await openDatabase(backupPath);

  assert.equal((await get(backupDatabase, 'SELECT nombre FROM productos WHERE id = 1')).nombre, 'producto-wal');
  assert.equal((await validarBaseDeDatos(sqlite3, backupPath)).valid, true);

  await close(backupDatabase);
  await close(database);
});

test('rejects a corrupt restore source without replacing the active database', async t => {
  const directory = createTestDirectory(t);
  const activePath = path.join(directory, 'active.db');
  const corruptPath = path.join(directory, 'corrupt.db');
  const active = await createDatabase(activePath, 'keep-me');
  await close(active);
  fs.writeFileSync(corruptPath, 'not a SQLite database');

  await assert.rejects(
    reemplazarBaseDeDatosValidada(sqlite3, corruptPath, activePath)
  );

  const reopened = await openDatabase(activePath);
  assert.equal((await get(reopened, 'SELECT nombre FROM productos WHERE id = 1')).nombre, 'keep-me');
  await close(reopened);
});

test('rejects a structurally valid database with broken foreign-key relations', async t => {
  const directory = createTestDirectory(t);
  const databasePath = path.join(directory, 'broken-relations.db');
  const database = await openDatabase(databasePath);
  await run(database, 'CREATE TABLE productos (id INTEGER PRIMARY KEY)');
  await run(database, 'CREATE TABLE ventas (id INTEGER PRIMARY KEY)');
  await run(database, `CREATE TABLE venta_detalles (
    id INTEGER PRIMARY KEY, venta_id INTEGER REFERENCES ventas(id)
  )`);
  await run(database, 'CREATE TABLE configuracion (id INTEGER PRIMARY KEY)');
  await run(database, 'INSERT INTO venta_detalles (id, venta_id) VALUES (1, 999)');
  await close(database);

  await assert.rejects(
    validarBaseDeDatos(sqlite3, databasePath),
    /claves foráneas inválidas/
  );
});

test('keeps a consistent pre-migration copy even if the source has broken relations', async t => {
  const directory = createTestDirectory(t);
  const databasePath = path.join(directory, 'legacy-broken.db');
  const database = await openDatabase(databasePath);
  await run(database, 'PRAGMA journal_mode = WAL');
  await run(database, 'CREATE TABLE productos (id INTEGER PRIMARY KEY, nombre TEXT)');
  await run(database, 'CREATE TABLE ventas (id INTEGER PRIMARY KEY)');
  await run(database, `CREATE TABLE venta_detalles (
    id INTEGER PRIMARY KEY, venta_id INTEGER REFERENCES ventas(id)
  )`);
  await run(database, 'CREATE TABLE configuracion (id INTEGER PRIMARY KEY, nombre TEXT)');
  await run(database, "INSERT INTO productos (id, nombre) VALUES (1, 'dato-historico')");
  await run(database, 'INSERT INTO venta_detalles (id, venta_id) VALUES (1, 999)');

  const copyPath = path.join(directory, 'backups', 'gestorlocal-previo-migracion.db');
  assert.equal(await crearCopiaConsistente(database, copyPath), copyPath);
  await close(database);

  const copy = await openDatabase(copyPath);
  assert.equal(
    (await get(copy, 'SELECT nombre FROM productos WHERE id = 1')).nombre,
    'dato-historico'
  );
  await close(copy);
  await assert.rejects(validarBaseDeDatos(sqlite3, copyPath), /claves foráneas inválidas/);
});

test('can roll back a replacement and can finalize a validated replacement', async t => {
  const directory = createTestDirectory(t);
  const activePath = path.join(directory, 'active.db');
  const replacementSource = path.join(directory, 'replacement-source.db');
  const active = await createDatabase(activePath, 'old');
  const source = await createDatabase(replacementSource, 'new');
  await close(active);
  await close(source);

  const reversible = await reemplazarBaseDeDatosValidada(
    sqlite3,
    replacementSource,
    activePath
  );
  let reopened = await openDatabase(activePath);
  assert.equal((await get(reopened, 'SELECT nombre FROM productos WHERE id = 1')).nombre, 'new');
  await close(reopened);
  reversible.rollback();

  reopened = await openDatabase(activePath);
  assert.equal((await get(reopened, 'SELECT nombre FROM productos WHERE id = 1')).nombre, 'old');
  await close(reopened);

  const finalized = await reemplazarBaseDeDatosValidada(
    sqlite3,
    replacementSource,
    activePath
  );
  finalized.finalize();
  reopened = await openDatabase(activePath);
  assert.equal((await get(reopened, 'SELECT nombre FROM productos WHERE id = 1')).nombre, 'new');
  await close(reopened);
  assert.equal(finalized.previousPath && fs.existsSync(finalized.previousPath), false);
});
