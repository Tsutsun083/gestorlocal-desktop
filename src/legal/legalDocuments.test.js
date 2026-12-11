const { test } = require('node:test');
const assert = require('node:assert/strict');
const { LEGAL_DOCUMENTS } = require('./legalDocuments');

test('los documentos legales están completos y versionados', () => {
  assert.match(LEGAL_DOCUMENTS.version, /^\d{4}-\d{2}-\d{2}$/);
  assert.equal(LEGAL_DOCUMENTS.documents.length, 3);
  assert.deepEqual(
    LEGAL_DOCUMENTS.documents.map(documento => documento.id),
    ['terminos-uso', 'politica-privacidad', 'politica-seguridad']
  );
  for (const documento of LEGAL_DOCUMENTS.documents) {
    assert.ok(documento.titulo.length > 0);
    assert.ok(documento.contenido.length > 200);
    assert.ok(!documento.contenido.includes('BORRADOR'), 'no debe quedar contenido de borrador');
  }
});

test('los documentos incluyen las secciones legales requeridas', () => {
  const textoCompleto = LEGAL_DOCUMENTS.documents
    .map(documento => documento.contenido)
    .join('\n');
  for (const marcador of [
    'Términos de Uso y Condiciones del Servicio',
    'Política de Privacidad',
    'Política de Seguridad',
    'Sandev IT Solutions',
    'Hardware ID',
    'respaldos'
  ]) {
    assert.ok(textoCompleto.includes(marcador), `falta el marcador: ${marcador}`);
  }
});
