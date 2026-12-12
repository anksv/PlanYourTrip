// Assembles the static site into one folder: public/ at the root and lib/ under lib/, the same
// layout `npm start` serves. Used by the GitHub Pages workflow (_site) and the phone apps (www).
// Usage: node scripts/build-web.js [outDir]   (default: www)
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const out = path.resolve(root, process.argv[2] || 'www');
fs.rmSync(out, { recursive: true, force: true });
fs.cpSync(path.join(root, 'public'), out, { recursive: true, filter: (src) => !src.endsWith('.DS_Store') });
fs.cpSync(path.join(root, 'lib'), path.join(out, 'lib'), { recursive: true, filter: (src) => !src.endsWith('.DS_Store') });
fs.writeFileSync(path.join(out, '.nojekyll'), ''); // GitHub Pages: serve files as they are
console.log(`Site assembled in ${path.relative(root, out) || '.'}/`);
