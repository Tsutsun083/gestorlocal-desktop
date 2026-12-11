// Documentos legales que se muestran después de activar la licencia y antes
// de permitir el acceso a la aplicación.
//
// Para publicar cambios en los textos:
//   1. Reemplaza el `contenido` del documento correspondiente.
//   2. Cambia `version` por una nueva fecha o identificador.
// La versión almacenada en la base de datos determina si el usuario debe
// volver a aceptar los documentos. Si la versión cambia, se pedirá de nuevo.

const LEGAL_DOCUMENTS = {
  version: '2026-12-11',
  documents: [
    {
      id: 'terminos-uso',
      titulo: 'Términos de Uso y Condiciones del Servicio',
      contenido: `Marco Legal y de Seguridad — GestoGo
Sandev IT Solutions

Última actualización: Diciembre de 2026

Alcance: Aplicable a todas las instalaciones, pruebas gratuitas y licencias completas del software GestoGo.

Al instalar, activar, pagar o utilizar GestoGo (ya sea en modalidad de prueba gratuita o licencia completa), el Cliente declara haber leído y aceptado íntegramente los Términos de Uso, la Política de Privacidad y la Política de Seguridad descritos a continuación.

1. Términos de Uso y Condiciones del Servicio

Proveedor / Titular: Sandev IT Solutions (en adelante, "EL PROVEEDOR").

Producto: GestoGo y sus módulos o adaptaciones entregadas (en adelante, "EL SOFTWARE").

Usuario / Cliente: La persona natural o jurídica que instala, prueba, adquiere o utiliza EL SOFTWARE (en adelante, "EL CLIENTE").

1.1 Naturaleza de la Licencia y Propiedad Intelectual

Licencia de uso: EL CLIENTE adquiere una licencia personal, intransferible y no exclusiva para operar EL SOFTWARE en un (1) equipo (PC) autorizado mediante llave digital criptográfica vinculada al hardware.

Propiedad del código: La arquitectura, código fuente, diseño de interfaz, marca, logotipos y documentación pertenecen exclusivamente a EL PROVEEDOR. No se transfiere propiedad intelectual ni derechos de reventa.

Operación offline: EL SOFTWARE funciona de manera local en el equipo de EL CLIENTE sin requerir conexión permanente a internet. EL PROVEEDOR no aloja ni gestiona en la nube la base de datos comercial del negocio.

Alcance de la versión base: La licencia cubre exclusivamente las funciones incluidas en la versión entregada. Desarrollos a medida, reportes personalizados, integraciones externas o carga inicial de productos que supere el tope incluido (150 productos) se cotizan y facturan por separado.

1.2 Período de Prueba, Pago y Activación

Prueba gratuita (14 días): EL PROVEEDOR puede otorgar una licencia temporal de evaluación por catorce (14) días calendario. Al vencer dicho plazo, el acceso operativo se bloqueará automáticamente hasta la activación de una licencia completa.

Pago único y modalidad fraccionada: La licencia base es de pago único (sin mensualidades obligatorias por el uso de la versión adquirida). En caso de acordarse pago en dos (2) cuotas:

El primer abono (50%) habilita el inicio o la continuidad controlada bajo período de prueba.

El segundo abono (50%) es requisito indispensable para la emisión de la llave de licencia completa (Full).

Política de no reembolsos: Una vez instalado EL SOFTWARE y/o emitida la llave de activación (temporal o completa), no se realizan reembolsos totales ni parciales, al tratarse de un producto digital entregado y verificado en el equipo de EL CLIENTE.

1.3 Reemisión de Llaves y Cambios de Equipo

Vinculación por hardware: Cada llave de activación está asociada técnicamente al identificador de hardware del equipo autorizado.

Primera reemisión sin costo: Si EL CLIENTE formatea su PC, sustituye componentes críticos o cambia de equipo, tiene derecho a una (1) reemisión gratuita, previa validación de identidad y comprobación de la licencia original.

Reemisiones posteriores: A partir de la segunda reemisión de llave, se aplicará un cargo administrativo de $20 USD (o su equivalente en la moneda local acordada) por cada nueva emisión.

Uso no autorizado en múltiples equipos: Instalar, clonar o compartir una misma licencia en más de un equipo sin autorización constituye incumplimiento grave y faculta a EL PROVEEDOR a revocar la llave sin reembolso.

1.4 Soporte Técnico y Exclusiones

Soporte incluido (40 días): La adquisición de la licencia completa incluye cuarenta (40) días calendario de soporte técnico básico, contados desde la fecha de activación, para atender dudas de operación y fallos propios de la versión entregada.

Exclusiones: El soporte incluido no cubre daños por virus/malware, fluctuaciones o cortes eléctricos, fallas físicas de disco o hardware, desconfiguraciones de Windows, borrado accidental de archivos ni manipulación externa de la base de datos.

Asistencia posterior: Finalizados los 40 días, cualquier soporte adicional, visita técnica, mantenimiento o actualización mayor será cotizado de forma independiente.

1.5 Configuración de Moneda, Tasas e Impuestos

EL CLIENTE es el único responsable de configurar y verificar su moneda local (VES, ARS u otra habilitada), tasa de cambio de referencia, precios base, márgenes y reglas de redondeo.

Alcance administrativo: EL SOFTWARE es una herramienta de control interno de inventario y ventas; no constituye asesoría contable ni sustituye sistemas de facturación fiscal o electrónica homologados ante organismos tributarios (como SENIAT, AFIP/ARCA u otros).

1.6 Limitación de Responsabilidad

EL SOFTWARE se entrega "tal cual" (as is) conforme a la demostración y funcionalidades validadas al momento de la entrega.

En ningún caso EL PROVEEDOR será responsable por lucro cesante, pérdidas comerciales indirectas, multas tributarias o interrupciones operativas. Cualquier responsabilidad máxima fundada quedará limitada al monto efectivamente pagado por la licencia afectada.`
    },
    {
      id: 'politica-privacidad',
      titulo: 'Política de Privacidad',
      contenido: `2. Política de Privacidad

2.1 Datos Comerciales del Negocio (100% Locales)

GestoGo opera bajo una arquitectura local/offline.

Todos los registros ingresados por EL CLIENTE —productos, precios, costos, proveedores, ventas, cuentas por cobrar, clientes finales y reportes— se almacenan exclusivamente en la base de datos SQLite ubicada en la computadora de EL CLIENTE.

Sandev IT Solutions NO recopila, NO transmite a servidores externos y NO vende información comercial ni datos de los clientes finales del negocio.

2.2 Datos Recopilados para Licenciamiento y Atención

Para emitir licencias, gestionar pruebas de 14 días, brindar soporte y llevar control administrativo de entregas, EL PROVEEDOR únicamente recopila los datos suministrados directamente por EL CLIENTE:

Nombre y apellido del responsable del negocio.

Nombre comercial del establecimiento o empresa.

Teléfono / WhatsApp y/o correo electrónico de contacto.

Identificador técnico de hardware (Hardware ID): huella técnica empleada exclusivamente para vincular criptográficamente la licencia al equipo autorizado. No contiene contraseñas, archivos personales ni información bancaria.

Registro administrativo de pagos, fecha de activación, vigencia de soporte y conteo de reemisiones de llave.

2.3 Uso de la Información y Soporte Remoto

Los datos de contacto y licenciamiento se utilizan únicamente para generar/reemitir llaves, gestionar soporte y comunicar avisos técnicos relevantes sobre EL SOFTWARE.

Si EL CLIENTE comparte voluntariamente su pantalla, archivos de base de datos o respaldos durante una sesión de soporte, EL PROVEEDOR accederá a ellos exclusivamente durante el diagnóstico y no conservará copias una vez cerrada la incidencia, salvo autorización expresa.`
    },
    {
      id: 'politica-seguridad',
      titulo: 'Política de Seguridad',
      contenido: `3. Política de Seguridad

3.1 Integridad del Software y Prohibición de Manipulación

EL SOFTWARE emplea mecanismos de verificación criptográfica y ofuscación de código para proteger su integridad y la validez de las licencias.

Queda prohibido descompilar, desensamblar, realizar ingeniería inversa, alterar el código ofuscado, manipular fechas del sistema para evadir vencimientos o modificar la base de datos SQLite con herramientas externas no autorizadas. Cualquier alteración deliberada puede corromper los datos y conllevar la anulación definitiva de la licencia.

3.2 Seguridad del Entorno Informático del Cliente

Al ejecutarse de forma 100% local, la protección de la información depende directamente del entorno físico y digital de la computadora de EL CLIENTE. Es responsabilidad de EL CLIENTE:

Mantener el sistema operativo Windows actualizado y protegido con un antivirus activo.

Configurar contraseñas de usuario en Windows y controlar el acceso de personal no autorizado al equipo.

Utilizar un regulador de voltaje o UPS para reducir el riesgo de cierres abruptos que puedan dañar la base de datos local.

3.3 Gestión de Respaldos (Backups) y Pérdida de Datos

Aunque EL SOFTWARE puede facilitar copias o recordatorios de respaldo automático local, la custodia, verificación y almacenamiento externo de los respaldos (pendrive, disco duro externo o nube privada) es responsabilidad exclusiva de EL CLIENTE.

Sandev IT Solutions no posee acceso ni copias en la nube de los datos del cliente y no podrá recuperar información perdida por fallas de disco, robo, incendio, formateo sin respaldo o mal uso del equipo.

3.4 Canales Oficiales y Prevención de Suplantación

Las llaves de activación, instaladores oficiales, actualizaciones y soporte técnico se gestionan únicamente a través de los canales oficiales de Sandev IT Solutions.

EL CLIENTE debe abstenerse de descargar parches, instaladores modificados o "activadores" de terceros, ya que pueden contener código malicioso o comprometer la seguridad de su negocio.

3.5 Reporte de Incidentes y Cambios a este Documento

Cualquier comportamiento inusual, error crítico o posible fallo de seguridad deberá ser reportado de inmediato por los canales oficiales para su evaluación según las condiciones de soporte vigentes.

Sandev IT Solutions podrá actualizar este marco legal y de seguridad para adaptarlo a mejoras técnicas o cambios operativos. La versión vigente estará disponible dentro de EL SOFTWARE y/o bajo solicitud directa del cliente.`
    }
  ]
};

module.exports = { LEGAL_DOCUMENTS };
