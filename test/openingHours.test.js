const test = require('node:test');
const assert = require('node:assert');
const { parseOpeningHours, earliestStart, isOpenAt } = require('../lib/openingHours');

const H = (h, m = 0) => h * 60 + m;

test('24/7 is open every day all day', () => {
  const w = parseOpeningHours('24/7');
  assert.deepStrictEqual(w[3], [[0, 1440]]);
});

test('weekday ranges, closed days and later rules overriding earlier ones', () => {
  const w = parseOpeningHours('Mo-Su 10:00-18:00; Mo off; Th 10:00-20:00');
  assert.deepStrictEqual(w[0], []);
  assert.deepStrictEqual(w[1], [[H(10), H(18)]]);
  assert.deepStrictEqual(w[3], [[H(10), H(20)]]);
});

test('lists, wrapping day ranges and split times', () => {
  const w = parseOpeningHours('Sa,Su 09:00-12:00,13:00-17:00; Fr-Mo 08:00-09:00');
  assert.deepStrictEqual(w[4], [[H(8), H(9)]]);
  assert.deepStrictEqual(w[0], [[H(8), H(9)]]);
  assert.deepStrictEqual(w[1], []);
});

test('public holiday and month rules are skipped, junk is rejected', () => {
  assert.ok(parseOpeningHours('Tu-Su 10:00-18:00; PH off'));
  assert.strictEqual(parseOpeningHours('by appointment'), null);
  assert.strictEqual(parseOpeningHours(''), null);
});

test('earliestStart waits for opening and needs the whole visit to fit', () => {
  const w = parseOpeningHours('Mo-Su 10:00-18:00');
  assert.strictEqual(earliestStart(w, 2, H(9), 60), H(10));
  assert.strictEqual(earliestStart(w, 2, H(17), 60), H(17));
  assert.strictEqual(earliestStart(w, 2, H(17, 30), 60), null);
});

test('hours past midnight carry into the next morning', () => {
  const w = parseOpeningHours('Fr 20:00-03:00');
  assert.ok(isOpenAt(w, 4, H(23)));
  assert.ok(isOpenAt(w, 5, H(2)));
  assert.ok(!isOpenAt(w, 5, H(4)));
});
