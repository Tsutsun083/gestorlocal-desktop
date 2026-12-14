'use strict';

const fs = require('fs');
const path = require('path');
const JavaScriptObfuscator = require('javascript-obfuscator');

const ROOT = path.resolve(__dirname, '..');
const OUT = path.join(ROOT, 'dist-obf');

const HTML_FILES = ['index.html', 'activation.html', 'legal.html'];
const ASSET_DIRS = ['src/css', 'src/assets'];
const JS_ENTRY_FILES = ['main.js', 'preload.js'];
const JS_DIRS = ['src/js', 'src/main', 'src/legal'];

const EXCLUDED_FILES = new Set([
  'src/js/renderer_old.js'
]);

const EXCLUDED_PATTERNS = [
  /\.(test|spec)\.(js|mjs|cjs)$/i,
  /\.map$/i,
  /\.md$/i,
  /\.(db|db-wal|db-shm|db-journal|sqlite|sqlite3)$/i,
  /\.(pem|key|p12|pfx|env)$/i,
  /\.(tmp|temp|cache|log|bak)$/i,
  /^\.(gestogo|gestorlocal)-restore_/i
];

const BASE_OPTIONS = {
  compact: true,
  controlFlowFlattening: false,
  deadCodeInjection: false,
  debugProtection: false,
  disableConsoleOutput: false,
  identifierNamesGenerator: 'hexadecimal',
  ignoreImports: true,
  log: false,
  numbersToExpressions: false,
  renameGlobals: false,
  renameProperties: false,
  selfDefending: false,
  simplify: true,
  sourceMap: false,
  splitStrings: false,
  stringArray: true,
  stringArrayEncoding: ['base64'],
  stringArrayThreshold: 0.5,
  transformObjectKeys: false,
  unicodeEscapeSequence: false,
  reservedNames: [
    '^require$',
    '^module$',
    '^exports$',
    '^__dirname$',
    '^__filename$',
    '^process$',
    '^Buffer$',
    '^global$',
    '^globalThis$',
    '^electron$',
    '^app$',
    '^BrowserWindow$',
    '^ipcMain$',
    '^Menu$',
    '^dialog$',
    '^shell$',
    '^session$',
    '^screen$',
    '^nativeImage$',
    '^path$',
    '^fs$',
    '^crypto$',
    '^os$',
    '^child_process$',
    '^sqlite3$'
  ],
  reservedStrings: [
    '^\\.\\.?\\/',
    '^electron$',
    '^path$',
    '^fs$',
    '^crypto$',
    '^os$',
    '^child_process$',
    '^sqlite3$',
    '^node:'
  ]
};

const MAIN_OPTIONS = {
  ...BASE_OPTIONS,
  target: 'node'
};

const RENDERER_OPTIONS = {
  ...BASE_OPTIONS,
  target: 'browser',
  reservedNames: [
    ...BASE_OPTIONS.reservedNames,
    '^window$',
    '^document$',
    '^navigator$',
    '^localStorage$',
    '^sessionStorage$',
    '^contextBridge$',
    '^ipcRenderer$'
  ]
};

function ensureInsideRoot(target) {
  const rel = path.relative(ROOT, target);
  if (!rel) {
    if (target === ROOT) return;
    throw new Error(`Ruta inválida: ${target}`);
  }
  if (rel.startsWith('..') || path.isAbsolute(rel)) {
    throw new Error(`Ruta fuera del proyecto: ${target}`);
  }
}

function walk(dir) {
  if (!fs.existsSync(dir)) return [];
  const result = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) result.push(...walk(full));
    else if (entry.isFile()) result.push(full);
  }
  return result;
}

function isExcluded(file) {
  const rel = path.relative(ROOT, file).replace(/\\/g, '/');
  if (EXCLUDED_FILES.has(rel)) return true;
  const base = path.basename(file);
  return EXCLUDED_PATTERNS.some(rx => rx.test(base));
}

function rmDir(dir) {
  ensureInsideRoot(dir);
  if (dir === ROOT) throw new Error('No se puede borrar la raíz del proyecto.');
  fs.rmSync(dir, { recursive: true, force: true });
}

function writeFile(dest, content) {
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.writeFileSync(dest, content, 'utf8');
}

function copyFile(src, dest) {
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.copyFileSync(src, dest);
}

function obfuscate(src, dest, options) {
  const code = fs.readFileSync(src, 'utf8');
  const result = JavaScriptObfuscator.obfuscate(code, options);
  writeFile(dest, result.getObfuscatedCode());
}

function collectJsFiles() {
  const files = [];
  for (const rel of JS_ENTRY_FILES) {
    const full = path.join(ROOT, rel);
    if (fs.existsSync(full)) files.push(full);
  }
  for (const rel of JS_DIRS) {
    files.push(...walk(path.join(ROOT, rel)));
  }
  return [...new Set(files)]
    .filter(file => file.endsWith('.js'))
    .filter(file => !isExcluded(file));
}

function collectAssets() {
  const files = [];
  for (const rel of ASSET_DIRS) {
    files.push(...walk(path.join(ROOT, rel)));
  }
  return [...new Set(files)].filter(file => !isExcluded(file));
}

function validate() {
  const required = [
    'main.js',
    'preload.js',
    'index.html',
    'activation.html',
    'legal.html',
    'src/css/main.css',
    'src/assets/gestogo_favicon.ico',
    'src/main/licenseManager.js',
    'src/main/trialManager.js',
    'src/main/backupManager.js',
    'src/main/salesTransaction.js',
    'src/main/currencyMigration.js',
    'src/legal/legalDocuments.js',
    'src/js/main_renderer.js',
    'src/js/activation.js',
    'src/js/legal.js'
  ];

  const missing = required.filter(rel => !fs.existsSync(path.join(OUT, rel)));
  if (missing.length) {
    throw new Error(`Faltan archivos en dist-obf: ${missing.join(', ')}`);
  }

  const forbidden = walk(OUT).filter(file => {
    const base = path.basename(file);
    return /\.(db|db-wal|db-shm|db-journal|sqlite|sqlite3|pem|key|p12|pfx|map|md|env|tmp|temp|cache|log|bak)$/i.test(base)
      || /\.(test|spec)\.(js|mjs|cjs)$/i.test(base)
      || base === 'renderer_old.js'
      || /^\.(gestogo|gestorlocal)-restore_/i.test(base);
  });

  if (forbidden.length) {
    throw new Error(`Archivos prohibidos en dist-obf: ${forbidden.join(', ')}`);
  }
}

function main() {
  rmDir(OUT);
  fs.mkdirSync(OUT, { recursive: true });

  for (const rel of HTML_FILES) {
    copyFile(path.join(ROOT, rel), path.join(OUT, rel));
  }

  for (const src of collectAssets()) {
    copyFile(src, path.join(OUT, path.relative(ROOT, src)));
  }

  const jsFiles = collectJsFiles();

  for (const src of jsFiles) {
    const rel = path.relative(ROOT, src);
    const renderer = rel.replace(/\\/g, '/').startsWith('src/js/');
    obfuscate(src, path.join(OUT, rel), renderer ? RENDERER_OPTIONS : MAIN_OPTIONS);
  }

  validate();

  console.log(`dist-obf listo: ${jsFiles.length} archivos JS ofuscados.`);
  console.log('Excluidos: bases de datos, pruebas, mapas, llaves, scripts y archivos temporales.');
}

try {
  main();
} catch (error) {
  console.error(`ERROR build-obfuscated: ${error.message}`);
  process.exit(1);
}
