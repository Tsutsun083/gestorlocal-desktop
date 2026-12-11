// Migración aditiva para la moneda local configurable.
// Mantiene intactos los importes históricos: solo agrega columnas y
// rellena los registros existentes con la moneda que ya usaban (VES).

const COLUMNAS_MONEDA = {
  configuracion: [
    { nombre: 'moneda_local', definicion: "moneda_local TEXT NOT NULL DEFAULT 'VES'" }
  ],
  ventas: [
    { nombre: 'tasa_bcv', definicion: 'tasa_bcv REAL DEFAULT 1.0' },
    { nombre: 'moneda_local', definicion: "moneda_local TEXT NOT NULL DEFAULT 'VES'" }
  ],
  ventas_archivadas: [
    { nombre: 'moneda_local', definicion: "moneda_local TEXT NOT NULL DEFAULT 'VES'" }
  ],
  productos: [
    { nombre: 'precio_manual_moneda', definicion: "precio_manual_moneda TEXT NOT NULL DEFAULT 'VES'" }
  ],
  clientes: [
    { nombre: 'deuda_moneda', definicion: 'deuda_moneda TEXT' }
  ],
  ordenes_compra: [
    { nombre: 'tasa_bcv', definicion: 'tasa_bcv REAL' },
    { nombre: 'moneda_local', definicion: "moneda_local TEXT NOT NULL DEFAULT 'VES'" }
  ]
};

async function migrarMonedaLocal({ agregarColumnasSiFaltan, ejecutar }) {
  for (const [tabla, columnas] of Object.entries(COLUMNAS_MONEDA)) {
    await agregarColumnasSiFaltan(tabla, columnas);
  }

  await ejecutar("UPDATE ventas SET moneda_local = 'VES' WHERE moneda_local IS NULL OR moneda_local = ''");
  await ejecutar("UPDATE ventas_archivadas SET moneda_local = 'VES' WHERE moneda_local IS NULL OR moneda_local = ''");
  await ejecutar("UPDATE clientes SET deuda_moneda = 'VES' WHERE deuda > 0 AND (deuda_moneda IS NULL OR deuda_moneda = '')");
  await ejecutar("UPDATE productos SET precio_manual_moneda = 'VES' WHERE precio_manual_moneda IS NULL OR precio_manual_moneda = ''");

  await ejecutar(`UPDATE ordenes_compra
    SET tasa_bcv = COALESCE(
      NULLIF(tasa_bcv, 0),
      (SELECT NULLIF(tasa_bcv_actual, 0) FROM configuracion WHERE id = 1),
      1
    )
    WHERE tasa_bcv IS NULL OR tasa_bcv <= 0`);
  await ejecutar("UPDATE ordenes_compra SET moneda_local = 'VES' WHERE moneda_local IS NULL OR moneda_local = ''");
}

module.exports = { COLUMNAS_MONEDA, migrarMonedaLocal };
