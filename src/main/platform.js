'use strict';

const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');
const { crearHuellaEquipo } = require('./licenseManager');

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

async function obtenerHwidDesdeHardwareWindows() {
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

function leerArchivoTextoLinux(ruta) {
  try {
    return fs.readFileSync(ruta, 'utf8');
  } catch (error) {
    return null;
  }
}

function normalizarUuidLinux(valor) {
  if (typeof valor !== 'string') return null;
  const limpio = valor.trim().replace(/\s+/g, '').toUpperCase();
  if (!limpio) return null;

  const uuidConGuiones = /^[0-9A-F]{8}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{12}$/.test(limpio)
    ? limpio
    : (/^[0-9A-F]{32}$/.test(limpio)
      ? `${limpio.slice(0, 8)}-${limpio.slice(8, 12)}-${limpio.slice(12, 16)}-${limpio.slice(16, 20)}-${limpio.slice(20)}`
      : null);

  if (!uuidConGuiones) return null;
  if (/^0{8}-0{4}-0{4}-0{4}-0{12}$/.test(uuidConGuiones)
      || /^F{8}-F{4}-F{4}-F{4}-F{12}$/.test(uuidConGuiones)) {
    return null;
  }
  return uuidConGuiones;
}

function obtenerHwidDesdeHardwareLinux() {
  const fuentes = [
    { nombre: '/sys/class/dmi/id/product_uuid', valor: leerArchivoTextoLinux('/sys/class/dmi/id/product_uuid') },
    { nombre: '/etc/machine-id', valor: leerArchivoTextoLinux('/etc/machine-id') }
  ];

  const errores = [];
  for (const fuente of fuentes) {
    if (!fuente.valor) {
      errores.push(`${fuente.nombre}: no disponible o sin permisos de lectura`);
      continue;
    }
    const uuid = normalizarUuidLinux(fuente.valor);
    if (!uuid) {
      errores.push(`${fuente.nombre}: valor vacío o no válido`);
      continue;
    }
    const hwid = crearHuellaEquipo({ uuidSistema: uuid });
    if (hwid) return hwid;
    errores.push(`${fuente.nombre}: no produjo una huella válida`);
  }

  throw new Error(
    `No se pudo obtener un identificador de hardware válido en Linux. ${errores.join('. ')}`
  );
}

let hwidPromise = null;

function obtenerHwid() {
  if (!hwidPromise) {
    if (process.platform === 'win32') {
      hwidPromise = obtenerHwidDesdeHardwareWindows().catch(error => {
        hwidPromise = null;
        throw error;
      });
    } else if (process.platform === 'linux') {
      hwidPromise = Promise.resolve().then(() => obtenerHwidDesdeHardwareLinux()).catch(error => {
        hwidPromise = null;
        throw error;
      });
    } else {
      return Promise.reject(new Error('La activación por identificadores de hardware está disponible únicamente en Windows y Linux.'));
    }
  }
  return hwidPromise;
}

function getWindowIconPath(baseDir) {
  const fileName = process.platform === 'linux' ? 'gestor_bodegas_icon_512.png' : 'gestogo_favicon.ico';
  return path.join(baseDir, 'src', 'assets', fileName);
}

function _resetHwidCacheForTests() {
  hwidPromise = null;
}

module.exports = {
  obtenerHwid,
  obtenerHwidDesdeHardwareWindows,
  obtenerHwidDesdeHardwareLinux,
  normalizarUuidLinux,
  getWindowIconPath,
  _resetHwidCacheForTests
};
