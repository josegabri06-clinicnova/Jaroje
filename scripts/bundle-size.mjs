// Peso del JavaScript que descarga el navegador al abrir cada página (comprimido con gzip, como lo sirve Vercel).
// Uso, después de `npx next build`:
//   node scripts/bundle-size.mjs                      → tabla por página
//   node scripts/bundle-size.mjs --save base.json     → guarda las cifras para comparar después
//   node scripts/bundle-size.mjs --compare base.json  → compara; sale con error si una página crece más de 3 KB
// Solo cuenta lo que se descarga al abrir la página; lo que se carga aparte al pulsar algo (next/dynamic) no suma.
// No incluye la base de Next.js y React (unos 167 KB), que es igual en todas las páginas y el navegador guarda tras la primera visita.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import vm from 'node:vm';

const ROOT = '.next';
const APP = path.join(ROOT, 'server', 'app');
const LIMIT_KB = 3;

if (!fs.existsSync(APP)) {
  console.error('No hay compilación: ejecuta antes `npx next build`.');
  process.exit(1);
}

const gzCache = new Map();
const gz = file => {
  if (!gzCache.has(file)) {
    const full = path.join(ROOT, file);
    gzCache.set(file, fs.existsSync(full) ? zlib.gzipSync(fs.readFileSync(full)).length : 0);
  }
  return gzCache.get(file);
};

/** Páginas (no rutas de API) con su manifiesto de componentes de cliente */
function findPages(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (path.relative(APP, full).split(path.sep)[0] !== 'api') findPages(full, out);
    } else if (entry.name === 'page_client-reference-manifest.js') {
      out.push(full);
    }
  }
  return out;
}

/** Archivos JS que se descargan al abrir la página (los del layout raíz y los de la propia página) */
function entryFiles(manifestFile) {
  const sandbox = { self: {}, globalThis: {} };
  sandbox.globalThis = sandbox;
  vm.runInNewContext(fs.readFileSync(manifestFile, 'utf8'), sandbox);
  const all = sandbox.__RSC_MANIFEST || sandbox.self.__RSC_MANIFEST || {};
  const files = new Set();
  for (const manifest of Object.values(all)) {
    for (const [entry, list] of Object.entries(manifest.entryJSFiles || {})) {
      if (entry.endsWith('/layout') || entry.endsWith('/page')) list.forEach(f => files.add(f));
    }
  }
  return files;
}

const sizes = {};
for (const manifest of findPages(APP)) {
  const route = '/' + path.relative(APP, path.dirname(manifest)).split(path.sep).join('/');
  const total = [...entryFiles(manifest)].reduce((sum, f) => sum + gz(f), 0);
  sizes[route] = Math.round(total / 102.4) / 10; // KB con un decimal
}

const routes = Object.keys(sizes).sort((a, b) => sizes[b] - sizes[a]);
const args = process.argv.slice(2);
const flag = name => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : null; };

const saveTo = flag('--save');
if (saveTo) {
  fs.writeFileSync(saveTo, JSON.stringify(sizes, null, 2));
  console.log(`Guardado en ${saveTo}`);
}

const compareWith = flag('--compare');
if (compareWith) {
  const base = JSON.parse(fs.readFileSync(compareWith, 'utf8'));
  let failed = false;
  console.log('Página'.padEnd(26) + 'Antes'.padStart(10) + 'Ahora'.padStart(10) + 'Cambio'.padStart(10));
  for (const r of routes) {
    const before = base[r];
    const diff = before === undefined ? null : Math.round((sizes[r] - before) * 10) / 10;
    if (diff !== null && diff > LIMIT_KB) failed = true;
    const mark = diff === null ? '   (nueva)' : `${diff > 0 ? '+' : ''}${diff} KB`.padStart(10);
    console.log(r.padEnd(26) + (before === undefined ? '—' : `${before} KB`).padStart(10) + `${sizes[r]} KB`.padStart(10) + mark + (diff !== null && diff > LIMIT_KB ? '  ⚠' : ''));
  }
  if (failed) {
    console.error(`\nAlguna página crece más de ${LIMIT_KB} KB: revisa qué se ha añadido antes de mergear.`);
    process.exit(1);
  }
} else {
  console.log('Página'.padEnd(26) + 'JS de la app al abrir (gzip)'.padStart(30));
  for (const r of routes) console.log(r.padEnd(26) + `${sizes[r]} KB`.padStart(30));
}
