// File cache for map data when planning from Node (scripts/plan.js): data/cache/<ns>/<sha1>.json.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'data', 'cache');
const fileFor = (ns, key) => path.join(DIR, ns, `${crypto.createHash('sha1').update(key).digest('hex')}.json`);

export function fileCache() {
  return {
    async get(ns, key) {
      const file = fileFor(ns, key);
      try {
        return { t: fs.statSync(file).mtimeMs, v: JSON.parse(fs.readFileSync(file, 'utf8')) };
      } catch {
        return null;
      }
    },
    async set(ns, key, entry) {
      const file = fileFor(ns, key);
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, JSON.stringify(entry.v));
    },
  };
}
