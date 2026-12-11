function ejecutar(database, sql, params = []) {
  return new Promise((resolve, reject) => {
    database.run(sql, params, function(error) {
      if (error) reject(error);
      else resolve({ lastID: this.lastID, changes: this.changes });
    });
  });
}

function consultar(database, sql, params = []) {
  return new Promise((resolve, reject) => {
    database.get(sql, params, (error, row) => {
      if (error) reject(error);
      else resolve(row);
    });
  });
}

function cerrar(database) {
  return new Promise((resolve, reject) => {
    database.close(error => {
      if (error) reject(error);
      else resolve();
    });
  });
}

let salesOperationTail = Promise.resolve();

function ejecutarConVentasEnPausa(operacion) {
  const anterior = salesOperationTail;
  let liberar;
  salesOperationTail = new Promise(resolve => {
    liberar = resolve;
  });

  return anterior.then(operacion).finally(() => liberar());
}

async function registrarVentaAhora(databasePath, sqlite3, ventaData) {
  const { items, total, metodoPago, clienteId } = ventaData || {};
  if (!Array.isArray(items) || items.length === 0) {
    throw new Error('La venta debe incluir al menos un producto.');
  }
  if (!Number.isFinite(Number(total)) || Number(total) < 0) {
    throw new Error('El total de la venta no es válido.');
  }

  const database = await new Promise((resolve, reject) => {
    const connection = new sqlite3.Database(databasePath, error => {
      if (error) reject(error);
      else resolve(connection);
    });
  });
  let transactionStarted = false;
  let transactionCommitted = false;
  let operationError;

  try {
    await ejecutar(database, 'PRAGMA foreign_keys = ON');
    await ejecutar(database, 'PRAGMA busy_timeout = 10000');
    await ejecutar(database, 'PRAGMA synchronous = FULL');
    await ejecutar(database, 'BEGIN IMMEDIATE');
    transactionStarted = true;

    const config = await consultar(
      database,
      'SELECT tasa_bcv_actual, moneda_local FROM configuracion WHERE id = 1'
    );
    const tasaDelMomento = config && config.tasa_bcv_actual
      ? config.tasa_bcv_actual
      : 1;
    const monedaLocal = config?.moneda_local === 'ARS' ? 'ARS' : 'VES';
    if (metodoPago === 'credito' && clienteId) {
      const cliente = await consultar(
        database,
        'SELECT deuda, deuda_moneda FROM clientes WHERE id = ?',
        [clienteId]
      );
      if (!cliente) throw new Error('El cliente seleccionado no existe.');
      const monedaDeuda = cliente.deuda_moneda || 'VES';
      if (Number(cliente.deuda) > 0 && monedaDeuda !== monedaLocal) {
        throw new Error(
          `Este cliente conserva una deuda en ${monedaDeuda}. ` +
          'No se puede agregar crédito en otra moneda hasta saldarla.'
        );
      }
    }
    const venta = await ejecutar(
      database,
      `INSERT INTO ventas (fecha, total, metodo_pago, cliente_id, tasa_bcv, moneda_local)
       VALUES (datetime('now', 'localtime'), ?, ?, ?, ?, ?)`,
      [total, metodoPago, clienteId || null, tasaDelMomento, monedaLocal]
    );

    for (const item of items) {
      const cantidad = Number(item.cantidad);
      if (!Number.isFinite(cantidad) || cantidad <= 0) {
        throw new Error('La cantidad de un producto no es válida.');
      }
      const producto = await consultar(
        database,
        'SELECT usar_calculo_automatico, precio_manual_moneda FROM productos WHERE id = ?',
        [item.producto_id]
      );
      if (!producto) throw new Error('Uno de los productos de la venta ya no existe.');
      if (!producto.usar_calculo_automatico &&
          (producto.precio_manual_moneda || 'VES') !== monedaLocal) {
        throw new Error(
          `El precio fijo de un producto sigue expresado en ${producto.precio_manual_moneda || 'VES'}. ` +
          'Actualiza o reasigna su precio antes de venderlo.'
        );
      }

      const detalle = await ejecutar(
        database,
        `INSERT INTO venta_detalles
         (venta_id, producto_id, cantidad, precio_unitario, subtotal, tipo_ingreso, unidad)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [
          venta.lastID,
          item.producto_id,
          cantidad,
          item.precio_unitario,
          item.subtotal,
          item.tipo_ingreso || null,
          item.unidad || null
        ]
      );
      const actualizacionStock = await ejecutar(
        database,
        `UPDATE productos
         SET stock_actual = stock_actual - ?
         WHERE id = ? AND stock_actual >= ?`,
        [cantidad, item.producto_id, cantidad]
      );
      if (actualizacionStock.changes !== 1) {
        throw new Error('Stock insuficiente para completar la venta.');
      }

      const tasaEfectiva = Number(tasaDelMomento) > 0
        ? Number(tasaDelMomento)
        : 1;
      await ejecutar(
        database,
        `INSERT INTO movimientos_inventario
         (fecha, tipo, motivo, producto_id, cantidad, unidad, valor_unitario_bs,
          valor_unitario_usd, tasa_bcv, moneda_local, referencia_origen, referencia_id,
          referencia_detalle_id, observaciones)
         VALUES (datetime('now', 'localtime'), 'salida', 'venta', ?, ?, ?, ?, ?, ?,
                 ?, 'venta', ?, ?, ?)`,
        [
          item.producto_id,
          cantidad,
          item.unidad || null,
          item.precio_unitario,
          Number(item.precio_unitario) / tasaEfectiva,
          tasaEfectiva,
          monedaLocal,
          venta.lastID,
          detalle.lastID,
          item.tipo_ingreso === 'monto' ? 'Venta ingresada por monto' : null
        ]
      );
    }

    if (metodoPago === 'credito' && clienteId) {
      const deuda = await ejecutar(
        database,
        `UPDATE clientes
         SET deuda = deuda + ?,
             deuda_moneda = CASE WHEN deuda <= 0 THEN ? ELSE deuda_moneda END
         WHERE id = ? AND (deuda <= 0 OR deuda_moneda = ?)`,
        [total, monedaLocal, clienteId, monedaLocal]
      );
      if (deuda.changes !== 1) {
        throw new Error('No se pudo actualizar la deuda del cliente en la moneda activa.');
      }
    }

    await ejecutar(database, 'COMMIT');
    transactionStarted = false;
    transactionCommitted = true;
    return { success: true, ventaId: venta.lastID };
  } catch (error) {
    operationError = error;
    if (transactionStarted) {
      try {
        await ejecutar(database, 'ROLLBACK');
        transactionStarted = false;
      } catch (rollbackError) {
        error.rollbackError = rollbackError;
      }
    }
    throw error;
  } finally {
    try {
      await cerrar(database);
    } catch (closeError) {
      if (operationError) {
        operationError.closeError = closeError;
      } else if (transactionCommitted) {
        console.error('Error cerrando la conexión de ventas después del commit:', closeError);
      } else {
        throw closeError;
      }
    }
  }
}

async function registrarAbonoAhora(databasePath, sqlite3, datos) {
  const { clienteId, monto, metodoPago, moneda } = datos || {};
  const cantidad = Number(monto);
  if (!clienteId || !Number.isFinite(cantidad) || cantidad <= 0 ||
      !['VES', 'ARS'].includes(moneda)) {
    throw new Error('Los datos del abono no son válidos.');
  }

  const database = await new Promise((resolve, reject) => {
    const connection = new sqlite3.Database(databasePath, error => {
      if (error) reject(error);
      else resolve(connection);
    });
  });
  let transactionStarted = false;
  let operationError;
  try {
    await ejecutar(database, 'PRAGMA foreign_keys = ON');
    await ejecutar(database, 'PRAGMA busy_timeout = 10000');
    await ejecutar(database, 'PRAGMA synchronous = FULL');
    await ejecutar(database, 'BEGIN IMMEDIATE');
    transactionStarted = true;

    const cliente = await consultar(
      database,
      'SELECT deuda, deuda_moneda FROM clientes WHERE id = ?',
      [clienteId]
    );
    if (!cliente || Number(cliente.deuda) <= 0) {
      throw new Error('El cliente no tiene una deuda pendiente.');
    }
    const monedaDeuda = cliente.deuda_moneda || 'VES';
    if (moneda !== monedaDeuda) {
      throw new Error(`El abono debe registrarse en ${monedaDeuda}, moneda de la deuda pendiente.`);
    }
    if (cantidad > Number(cliente.deuda) + 0.000001) {
      throw new Error('El abono no puede superar la deuda pendiente.');
    }

    const config = await consultar(
      database,
      'SELECT tasa_bcv_actual, moneda_local FROM configuracion WHERE id = 1'
    );
    const tasa = config?.moneda_local === monedaDeuda && Number(config.tasa_bcv_actual) > 0
      ? Number(config.tasa_bcv_actual)
      : null;
    const actualizacion = await ejecutar(
      database,
      `UPDATE clientes
       SET deuda = MAX(0, deuda - ?),
           deuda_moneda = CASE WHEN deuda - ? <= 0.000001 THEN NULL ELSE deuda_moneda END
       WHERE id = ? AND deuda >= ? AND COALESCE(deuda_moneda, 'VES') = ?`,
      [cantidad, cantidad, clienteId, cantidad, monedaDeuda]
    );
    if (actualizacion.changes !== 1) {
      throw new Error('La deuda cambió mientras se registraba el abono. Actualiza la lista e inténtalo otra vez.');
    }

    const venta = await ejecutar(
      database,
      `INSERT INTO ventas
       (fecha, total, metodo_pago, subtotal, descuento, cliente_id, tasa_bcv, moneda_local)
       VALUES (datetime('now', 'localtime'), ?, ?, 0, 0, ?, ?, ?)`,
      [cantidad, `Abono - ${metodoPago || 'pago'}`, clienteId, tasa, monedaDeuda]
    );
    await ejecutar(database, 'COMMIT');
    transactionStarted = false;
    return { success: true, ventaId: venta.lastID };
  } catch (error) {
    operationError = error;
    if (transactionStarted) {
      try {
        await ejecutar(database, 'ROLLBACK');
        transactionStarted = false;
      } catch (rollbackError) {
        error.rollbackError = rollbackError;
      }
    }
    throw error;
  } finally {
    try {
      await cerrar(database);
    } catch (closeError) {
      if (operationError) operationError.closeError = closeError;
      else console.error('Error cerrando la conexión tras registrar un abono:', closeError);
    }
  }
}

function registrarVentaEnTransaccion(databasePath, sqlite3, ventaData) {
  return ejecutarConVentasEnPausa(() =>
    registrarVentaAhora(databasePath, sqlite3, ventaData)
  );
}

function registrarAbonoEnTransaccion(databasePath, sqlite3, datos) {
  return ejecutarConVentasEnPausa(() =>
    registrarAbonoAhora(databasePath, sqlite3, datos)
  );
}

module.exports = {
  ejecutarConVentasEnPausa,
  registrarAbonoEnTransaccion,
  registrarVentaEnTransaccion
};
