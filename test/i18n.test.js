import test from 'node:test';
import assert from 'node:assert';
import { t, setLanguage, pickLanguage, fmtKm } from '../lib/i18n.js';

test('every English text has a German one, with the same placeholders', async () => {
  const src = await import('node:fs').then((fs) => fs.readFileSync(new URL('../lib/i18n.js', import.meta.url), 'utf8'));
  const keys = (block) => new Set([...block.matchAll(/^ {2}'?([\w.]+)'?:/gm)].map((m) => m[1]));
  const [enBlock, deBlock] = src.split(/^const de = \{/m);
  const en = keys(enBlock.slice(enBlock.indexOf('const en = {')));
  const de = keys(deBlock.slice(0, deBlock.indexOf('\n};')));
  assert.deepStrictEqual([...en].filter((k) => !de.has(k)), [], 'missing in German');
  assert.deepStrictEqual([...de].filter((k) => !en.has(k)), [], 'only in German');
  for (const k of en) {
    setLanguage('en');
    const a = t(k, {});
    setLanguage('de');
    const b = t(k, {});
    if (typeof a !== 'string') continue;
    const holes = (s) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort().join();
    assert.strictEqual(holes(b), holes(a), `placeholders of ${k}`);
  }
  setLanguage('en');
});

test('language choice, placeholders, plurals and number format', () => {
  assert.strictEqual(pickLanguage(['de-AT', 'en']), 'de');
  assert.strictEqual(pickLanguage(['fr-FR', 'en-GB']), 'en');
  assert.strictEqual(pickLanguage(['fr']), 'en');
  setLanguage('de');
  assert.strictEqual(t('step.to', { place: 'Belém' }), 'Nach Belém');
  assert.strictEqual(t('day.sights', { n: 1 }), '1 Ort');
  assert.strictEqual(fmtKm(2.45), '2,5 km');
  assert.strictEqual(t('no.such.key'), 'no.such.key');
  setLanguage('xx');
  assert.strictEqual(t('day.sights', { n: 2 }), '2 sights');
  assert.strictEqual(fmtKm(0.444), '440 m');
});
