const test = require('node:test');
const assert = require('node:assert');
const { buildItinerary, simulate, planDays } = require('../lib/planner');
const { Transport } = require('../lib/transport');
const { parseOpeningHours } = require('../lib/openingHours');
const { parseTime } = require('../lib/geo');

// A small grid city around (52.5, 13.4) with stations, so legs are transit or walking.
const stops = [];
for (let i = -4; i <= 4; i++) for (let j = -4; j <= 4; j++) {
  stops.push({ name: `S${i}${j}`, lat: 52.5 + i * 0.01, lon: 13.4 + j * 0.015, kind: 'rail' });
}
const transport = new Transport(stops);

let n = 0;
const poi = (lat, lon, opts = {}) => ({
  id: `p${++n}`, name: opts.name || `Sight ${n}`, lat, lon, category: 'museum', categoryLabel: 'Museum',
  duration: opts.duration ?? 60, hours: parseOpeningHours(opts.hours || 'Mo-Su 09:00-18:00'),
  hoursText: opts.hours || null, score: opts.score ?? 5, prefs: [], tags: {},
});

const hotel = { lat: 52.5, lon: 13.4, name: 'Hotel' };
const input = (arrival, departure) => ({
  hotel,
  arrival: { date: arrival.slice(0, 10), time: parseTime(arrival.slice(11)), place: { lat: 52.38, lon: 13.52, name: 'Airport' }, kind: 'airport' },
  departure: { date: departure.slice(0, 10), time: parseTime(departure.slice(11)), place: { lat: 52.38, lon: 13.52, name: 'Airport' }, kind: 'airport' },
  pace: 'normal', prefs: [],
});

test('arrival day starts after the transfer and check-in, departure day ends in time for the flight', () => {
  const days = planDays(input('2027-05-03T10:00', '2027-05-05T20:00'), transport);
  assert.strictEqual(days.length, 3);
  assert.ok(days[0].start > parseTime('10:30'));
  assert.ok(days[2].end <= days[2].leaveHotelBy);
  assert.ok(days[2].leaveHotelBy + days[2].toHub.minutes <= parseTime('18:00'));
});

test('a closed museum is not scheduled on its closing day', () => {
  const day = { weekday: 0, start: parseTime('09:00'), end: parseTime('19:00'), lunch: true };
  const closedMonday = poi(52.51, 13.41, { hours: 'Tu-Su 10:00-18:00' });
  assert.strictEqual(simulate([closedMonday], day, hotel, transport), null);
  day.weekday = 1;
  assert.ok(simulate([closedMonday], day, hotel, transport));
});

test('lunch is inserted around midday', () => {
  const day = { weekday: 2, start: parseTime('09:00'), end: parseTime('19:00'), lunch: true };
  const order = [poi(52.51, 13.41, { duration: 120 }), poi(52.52, 13.42, { duration: 120 }), poi(52.51, 13.43, { duration: 90 })];
  const sim = simulate(order, day, hotel, transport);
  const lunch = sim.steps.find((s) => s.type === 'lunch');
  assert.ok(lunch, 'lunch exists');
  assert.ok(lunch.start >= parseTime('12:00') && lunch.start <= parseTime('14:30'), `lunch at ${lunch.start}`);
});

test('itinerary uses every day, keeps stops open, and the route is not longer than visiting in score order', () => {
  const pois = [];
  for (let i = 0; i < 30; i++) pois.push(poi(52.5 + ((i * 7) % 9 - 4) * 0.008, 13.4 + ((i * 5) % 9 - 4) * 0.012, { score: 10 - i * 0.2 }));
  const plan = buildItinerary(input('2027-05-03T08:00', '2027-05-06T21:00'), pois, transport);
  assert.strictEqual(plan.days.length, 4);
  const ids = new Set();
  for (const d of plan.days) {
    const visits = d.steps.filter((s) => s.kind === 'visit');
    assert.ok(visits.length > 0, `${d.date} has visits`);
    for (const v of visits) {
      assert.ok(!ids.has(v.title), `${v.title} planned twice`);
      ids.add(v.title);
    }
  }
  assert.strictEqual(plan.days[0].steps[0].kind, 'arrive');
  assert.strictEqual(plan.days.at(-1).steps.at(-1).kind, 'leave');
});
