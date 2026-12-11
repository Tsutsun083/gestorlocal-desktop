const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const REQUIRED_TABLES = ['productos', 'ventas', 'venta_detalles', 'configuracion'];

function openDatabase(sqlite3, filePath, flags) {
  return new Promise((resolve, reject) => {
    const database = new sqlite3.Database(filePath, flags, error => {
      if (error) reject(error);
      else resolve(database);
    });
  });
}

function queryAll(database, sql) {
  return new Promise((resolve, reject) => {
    database.all(sql, (error, rows) => {
      if (error) reject(error);
      else resolve(rows);
    });
  });
}

function closeDatabase(database) {
  return new Promise((resolve, reject) => {
    database.close(error => {
      if (error) reject(error);
      else resolve();
    });
  });
}

function nombreUnico(prefijo, extension = '.db') {
  const fecha = new Date().toISOString().replace(/[:.]/g, '-');
  const aleatorio = crypto.randomBytes(4).toString('hex');
  return `${prefijo}_${fecha}_${aleatorio}${extension}`;
}

function eliminarSidecars(filePath) {
  for (const suffix of ['-wal', '-shm', '-journal']) {
    const sidecar = `${filePath}${suffix}`;
    if (fs.existsSync(sidecar)) fs.unlinkSync(sidecar);
  }
}

async function validarBaseDeDatos(sqlite3, filePath) {
  const stats = fs.statSync(filePath);
  if (!stats.isFile() || stats.size < 100) {
    throw new Error('El archivo no parece una base de datos SQLite válida.');
  }

  const database = await openDatabase(sqlite3, filePath, sqlite3.OPEN_READONLY);
  let validationError;
  try {
    const checks = await queryAll(database, 'PRAGMA quick_check');
    if (checks.length !== 1 || checks[0].quick_check !== 'ok') {
      throw new Error('La comprobación de integridad SQLite no pasó.');
    }

    const foreignKeyViolations = await queryAll(database, 'PRAGMA foreign_key_check');
    if (foreignKeyViolations.length > 0) {
      throw new Error('El respaldo contiene relaciones de claves foráneas inválidas.');
    }

    const tables = await queryAll(
      database,
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'"
    );
    const existing = new Set(tables.map(table => table.name));
    const missing = REQUIRED_TABLES.filter(table => !existing.has(table));
    if (missing.length > 0) {
      throw new Error(`El respaldo no contiene tablas esenciales: ${missing.join(', ')}.`);
    }
  } catch (error) {
    validationError = error;
  }

  try {
    await closeDatabase(database);
  } catch (error) {
    if (!validationError) validationError = error;
  }

  if (validationError) throw validationError;
  return { valid: true, size: stats.size };
}

function ejecutarBackupOnline(database, destination) {
  return new Promise((resolve, reject) => {
    const backup = database.backup(destination);
    backup.step(-1, stepError => {
      backup.finish(finishError => {
        if (stepError) reject(stepError);
        else if (finishError) reject(finishError);
        else resolve();
      });
    });
  });
}

async function copiarBaseConsistente(sqlite3, sourcePath, destinationPath) {
  const source = await openDatabase(sqlite3, sourcePath, sqlite3.OPEN_READONLY);
  let operationError;
  try {
    await ejecutarBackupOnline(source, destinationPath);
  } catch (error) {
    operationError = error;
  }
  try {
    await closeDatabase(source);
  } catch (error) {
    if (!operationError) operationError = error;
  }
  if (operationError) throw operationError;
}

async function crearBackupValidado(database, sqlite3, backupDir) {
  fs.mkdirSync(backupDir, { recursive: true });
  const backupPath = path.join(backupDir, nombreUnico('gestogo'));
  const temporaryPath = path.join(backupDir, `.${path.basename(backupPath)}.tmp`);

  try {
    await ejecutarBackupOnline(database, temporaryPath);
    await validarBaseDeDatos(sqlite3, temporaryPath);
    fs.renameSync(temporaryPath, backupPath);
    return backupPath;
  } catch (error) {
    for (const filePath of [temporaryPath, backupPath]) {
      try {
        if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
        eliminarSidecars(filePath);
      } catch (cleanupError) {
        error.cleanupError = cleanupError;
      }
    }
    throw error;
  }
}

async function crearCopiaConsistente(database, destinationPath) {
  fs.mkdirSync(path.dirname(destinationPath), { recursive: true });
  const temporaryPath = `${destinationPath}.tmp`;

  try {
    await ejecutarBackupOnline(database, temporaryPath);
    fs.renameSync(temporaryPath, destinationPath);
    return destinationPath;
  } catch (error) {
    for (const filePath of [temporaryPath, destinationPath]) {
      try {
        if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
        eliminarSidecars(filePath);
      } catch (cleanupError) {
        error.cleanupError = cleanupError;
      }
    }
    throw error;
  }
}

async function reemplazarBaseDeDatosValidada(sqlite3, sourcePath, targetPath) {
  const targetDir = path.dirname(targetPath);
  fs.mkdirSync(targetDir, { recursive: true });
  const replacementPath = path.join(targetDir, `.${nombreUnico('gestogo-restore', '.tmp')}`);
  const previousPath = path.join(targetDir, `.${nombreUnico('gestogo-previous')}`);

  try {
    await copiarBaseConsistente(sqlite3, sourcePath, replacementPath);
    await validarBaseDeDatos(sqlite3, replacementPath);
  } catch (error) {
    if (fs.existsSync(replacementPath)) fs.unlinkSync(replacementPath);
    eliminarSidecars(replacementPath);
    throw error;
  }

  const hadPrevious = fs.existsSync(targetPath);
  try {
    eliminarSidecars(targetPath);
    if (hadPrevious) fs.renameSync(targetPath, previousPath);
    fs.renameSync(replacementPath, targetPath);
    await validarBaseDeDatos(sqlite3, targetPath);
  } catch (error) {
    if (fs.existsSync(targetPath)) fs.unlinkSync(targetPath);
    eliminarSidecars(targetPath);
    if (hadPrevious && fs.existsSync(previousPath)) {
      fs.renameSync(previousPath, targetPath);
    }
    if (fs.existsSync(replacementPath)) fs.unlinkSync(replacementPath);
    throw error;
  }

  let finalized = false;
  return {
    previousPath: hadPrevious ? previousPath : null,
    finalize() {
      if (finalized) return;
      if (hadPrevious && fs.existsSync(previousPath)) fs.unlinkSync(previousPath);
      finalized = true;
    },
    rollback() {
      if (finalized) throw new Error('No se puede revertir una sustitución ya finalizada.');
      if (fs.existsSync(targetPath)) fs.unlinkSync(targetPath);
      eliminarSidecars(targetPath);
      if (hadPrevious && fs.existsSync(previousPath)) {
        fs.renameSync(previousPath, targetPath);
      }
      finalized = true;
    }
  };
}

module.exports = {
  crearBackupValidado,
  crearCopiaConsistente,
  reemplazarBaseDeDatosValidada,
  validarBaseDeDatos
};
