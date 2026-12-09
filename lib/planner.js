// Builds the day-by-day itinerary. Pure: takes ranked POIs and a Transport, does no I/O.
//
// 1. Work out each day's sightseeing window (arrival day starts after the hotel transfer and
//    check-in; departure day ends early enough to collect bags and reach the airport/station).
// 2. Cluster the best POIs geographically, one cluster per day, so each day stays in one area.
// 3. Per day, solve a small orienteering / TSP-with-time-windows problem over the complete graph of
//    travel times: cheapest-insertion (value per minute spent) to choose and order stops, then
//    2-opt to shorten the route, re-checking opening hours and the lunch break on every move.
// 4. Leftover top POIs are offered to any day with spare time.

const { distanceKm, fmtTime, weekdayOf, datesBetween, WEEKDAYS } = require('./geo');
const { earliestStart } = require('./openingHours');

const PACES = {
  relaxed: { start: 10 * 60, end: 18 * 60, maxStops: 5 },
  normal: { start: 9 * 60, end: 19 * 60, maxStops: 7 },
  packed: { start: 8 * 60 + 30, end: 21 * 60, maxStops: 10 },
};
const LUNCH = { earliest: 12 * 60, preferred: 12 * 60 + 30, latest: 14 * 60, duration: 60 };
const MAX_WAIT = 45;         // minutes we'd accept waiting for a place to open
const CHECK_IN = 30;         // drop bags / check in after arriving at the hotel
const COLLECT_BAGS = 15;     // pick up luggage on the last day
const HUB_BUFFER = { airport: 120, train: 20, bus: 15 }; // be at the hub this long before departure
const MIN_WINDOW = 90;       // shorter than this: no sightseeing that day
const REPEAT_FACTOR = 0.55;  // each extra stop of a category already on the day is worth this much less

/** Sightseeing windows for every date of the trip. */
function planDays(input, transport) {
  const { hotel, arrival, departure } = input;
  const pace = PACES[input.pace] || PACES.normal;
  const dates = datesBetween(arrival.date, departure.date);
  const toHotel = transport.leg(arrival.place, hotel);
  const toHub = transport.leg(hotel, departure.place);
  const leaveHotelBy = departure.time - (HUB_BUFFER[departure.kind] ?? 60) - toHub.minutes;

  return dates.map((date, i) => {
    const first = i === 0;
    const last = i === dates.length - 1;
    let start = pace.start;
    let end = pace.end;
    if (first) start = Math.max(start, arrival.time + toHotel.minutes + CHECK_IN);
    if (last) end = Math.min(end, leaveHotelBy - COLLECT_BAGS);
    return {
      index: i, date, weekday: weekdayOf(date), first, last, start, end,
      sightseeing: end - start >= MIN_WINDOW,
      lunch: start <= LUNCH.latest - 30 && end >= LUNCH.preferred + LUNCH.duration,
      toHotel, toHub, leaveHotelBy,
    };
  });
}

/**
 * Simulates a day visiting `order` from and back to the hotel. Returns null if any stop misses its
 * opening hours (or would mean waiting too long) or the day runs past its end.
 */
function simulate(order, day, hotel, transport) {
  let t = day.start;
  let departAt = day.start;
  let cur = hotel;
  let lunchDone = !day.lunch;
  let travel = 0;
  let wait = 0;
  const steps = [];
  const lunch = () => {
    steps.push({ type: 'lunch', start: t, end: t + LUNCH.duration, at: { lat: cur.lat, lon: cur.lon, name: cur.name } });
    t += LUNCH.duration;
    lunchDone = true;
  };

  for (const p of order) {
    const leg = transport.leg(cur, p);
    if (!lunchDone && (t >= LUNCH.preferred || (t >= LUNCH.earliest && t + leg.minutes + p.duration > LUNCH.latest))) lunch();
    let arrive = t + leg.minutes;
    const start = earliestStart(p.hours, day.weekday, arrive, p.duration);
    if (start == null) return null;
    if (cur === hotel && !steps.length && start > arrive) {
      // First stop not open yet: leave the hotel later instead of waiting outside.
      t = start - leg.minutes;
      departAt = t;
      arrive = start;
    }
    if (start - arrive > MAX_WAIT) return null;
    steps.push({ type: 'travel', start: t, end: arrive, from: cur, to: p, leg });
    steps.push({ type: 'visit', start, end: start + p.duration, poi: p, wait: start - arrive });
    travel += leg.minutes;
    wait += start - arrive;
    t = start + p.duration;
    cur = p;
  }
  const back = transport.leg(cur, hotel);
  if (!lunchDone && t + back.minutes > LUNCH.preferred) lunch();
  steps.push({ type: 'travel', start: t, end: t + back.minutes, from: cur, to: hotel, leg: back, home: true });
  t += back.minutes;
  travel += back.minutes;
  if (t > day.end) return null;
  return { steps, travel, wait, departAt, endTime: t, cost: travel + wait };
}

/** Adds POIs from `pool` by best value per extra minute until nothing more fits. */
function insertGreedy(order, pool, day, hotel, transport, maxStops) {
  let current = simulate(order, day, hotel, transport);
  if (!current) return order;
  const used = new Set(order.map((p) => p.id));
  while (order.length < maxStops) {
    let best = null;
    for (const c of pool) {
      if (used.has(c.id)) continue;
      for (let i = 0; i <= order.length; i++) {
        const trial = [...order.slice(0, i), c, ...order.slice(i)];
        const sim = simulate(trial, day, hotel, transport);
        if (!sim) continue;
        const extra = sim.cost - current.cost + c.duration;
        const same = order.filter((p) => p.category === c.category).length;
        const value = (c.score * REPEAT_FACTOR ** same) / Math.max(extra, 1);
        if (!best || value > best.value) best = { value, trial, sim, c };
      }
    }
    if (!best) break;
    order = best.trial;
    current = best.sim;
    used.add(best.c.id);
  }
  return order;
}

/** 2-opt: reverse segments while that shortens the day and keeps every stop open on arrival. */
function twoOpt(order, day, hotel, transport) {
  let best = simulate(order, day, hotel, transport);
  if (!best) return order;
  let improved = true;
  while (improved) {
    improved = false;
    for (let i = 0; i < order.length - 1; i++) {
      for (let j = i + 1; j < order.length; j++) {
        const trial = [...order.slice(0, i), ...order.slice(i, j + 1).reverse(), ...order.slice(j + 1)];
        const sim = simulate(trial, day, hotel, transport);
        if (sim && sim.cost < best.cost - 0.5) {
          order = trial;
          best = sim;
          improved = true;
        }
      }
    }
  }
  return order;
}

/** k-means on lat/lon with deterministic farthest-point seeding from the best POI. */
function cluster(points, k) {
  if (k <= 1 || points.length <= k) return points.length <= k ? points.map((p) => [p]) : [points];
  const centers = [points[0]];
  while (centers.length < k) {
    let far = null;
    let farD = -1;
    for (const p of points) {
      const d = Math.min(...centers.map((c) => distanceKm(c, p))) * Math.sqrt(p.score);
      if (d > farD) { farD = d; far = p; }
    }
    centers.push({ lat: far.lat, lon: far.lon });
  }
  let groups = [];
  for (let iter = 0; iter < 25; iter++) {
    groups = centers.map(() => []);
    for (const p of points) {
      let bi = 0;
      for (let i = 1; i < centers.length; i++) if (distanceKm(centers[i], p) < distanceKm(centers[bi], p)) bi = i;
      groups[bi].push(p);
    }
    let moved = false;
    groups.forEach((g, i) => {
      if (!g.length) return;
      const lat = g.reduce((s, p) => s + p.lat, 0) / g.length;
      const lon = g.reduce((s, p) => s + p.lon, 0) / g.length;
      if (Math.abs(lat - centers[i].lat) + Math.abs(lon - centers[i].lon) > 1e-6) moved = true;
      centers[i] = { lat, lon };
    });
    if (!moved) break;
  }
  return groups.filter((g) => g.length);
}

function routeDay(pool, day, hotel, transport, maxStops) {
  let order = insertGreedy([], pool, day, hotel, transport, maxStops);
  order = twoOpt(order, day, hotel, transport);
  order = insertGreedy(order, pool, day, hotel, transport, maxStops); // 2-opt may have freed time
  return twoOpt(order, day, hotel, transport);
}

/**
 * @param input {{ hotel, arrival:{date,time,place,kind}, departure:{date,time,place,kind}, pace }}
 * @param pois ranked POIs (best first), each with hours/duration/score
 */
function buildItinerary(input, pois, transport) {
  const pace = PACES[input.pace] || PACES.normal;
  const hotel = { ...input.hotel, name: input.hotel.name || 'Hotel' };
  const days = planDays(input, transport);
  const active = days.filter((d) => d.sightseeing);
  const warnings = [];

  // Only consider as many POIs as the trip could plausibly use (x3 for choice), near the hotel first.
  const capacity = active.reduce((s, d) => s + Math.min(pace.maxStops, Math.ceil((d.end - d.start) / 75)), 0);
  const candidates = pois.slice(0, Math.max(12, capacity * 3));

  // One cluster per sightseeing day; the richest cluster goes to the longest day.
  const groups = cluster(candidates, active.length)
    .sort((a, b) => b.reduce((s, p) => s + p.score, 0) - a.reduce((s, p) => s + p.score, 0));
  const byLength = [...active].sort((a, b) => (b.end - b.start) - (a.end - a.start));
  const poolOf = new Map();
  byLength.forEach((d, i) => poolOf.set(d.index, groups[i] || []));

  const orders = new Map();
  const used = new Set();
  for (const d of byLength) {
    const pool = poolOf.get(d.index).filter((p) => !used.has(p.id));
    const order = routeDay(pool, d, hotel, transport, pace.maxStops);
    order.forEach((p) => used.add(p.id));
    orders.set(d.index, order);
  }
  // Second pass: any day with spare time may take good POIs left over from other clusters.
  for (const d of byLength) {
    const rest = candidates.filter((p) => !used.has(p.id));
    let order = insertGreedy(orders.get(d.index), rest, d, hotel, transport, pace.maxStops);
    order = twoOpt(order, d, hotel, transport);
    order.forEach((p) => used.add(p.id));
    orders.set(d.index, order);
  }

  const result = days.map((d) => renderDay(d, orders.get(d.index) || [], input, hotel, transport));
  if (!active.length) warnings.push('The trip leaves no time for sightseeing between arrival and departure.');
  days.filter((d) => d.last && d.leaveHotelBy < d.start).forEach(() => warnings.push('Departure is earlier than the time you can leave the hotel; check the dates and times.'));
  const unplanned = candidates.filter((p) => !used.has(p.id)).slice(0, 8);
  return { days: result, unplanned, warnings };
}

/** Day -> list of display steps with clock times. */
function renderDay(d, order, input, hotel, transport) {
  const steps = [];
  const sim = d.sightseeing && order.length ? simulate(order, d, hotel, transport) : null;

  if (d.first) {
    steps.push({ kind: 'arrive', time: fmtTime(input.arrival.time), title: `Arrive at ${input.arrival.place.name}`, point: input.arrival.place });
    steps.push({ kind: 'travel', time: fmtTime(input.arrival.time), endTime: fmtTime(input.arrival.time + d.toHotel.minutes), title: `To ${hotel.name}`, leg: d.toHotel });
    steps.push({ kind: 'hotel', time: fmtTime(input.arrival.time + d.toHotel.minutes), title: 'Check in / drop your bags', point: hotel });
  }

  if (sim) {
    steps.push({ kind: 'depart', time: fmtTime(sim.departAt), title: `Leave ${hotel.name}`, point: hotel });
    let n = 0;
    for (const s of sim.steps) {
      if (s.type === 'travel') {
        steps.push({ kind: 'travel', time: fmtTime(s.start), endTime: fmtTime(s.end), title: s.home ? `Back to ${hotel.name}` : `To ${s.to.name}`, leg: s.leg });
      } else if (s.type === 'visit') {
        n += 1;
        const p = s.poi;
        steps.push({
          kind: 'visit', n, time: fmtTime(s.start), endTime: fmtTime(s.end),
          title: p.name, subtitle: p.categoryLabel, point: { lat: p.lat, lon: p.lon },
          wait: s.wait > 0 ? `Opens at ${fmtTime(s.start)}, ${s.wait} min wait` : null,
          hours: p.hoursText, hoursUnverified: !p.hoursText, website: p.website, wikipedia: p.wikipedia, famous: p.famous,
        });
      } else if (s.type === 'lunch') {
        steps.push({ kind: 'lunch', time: fmtTime(s.start), endTime: fmtTime(s.end), title: `Lunch near ${s.at.name || 'here'}`, point: { lat: s.at.lat, lon: s.at.lon }, mealMinute: s.start, restaurants: [] });
      }
    }
    if (!d.last) steps.push({ kind: 'hotel', time: fmtTime(sim.endTime), title: `Back at ${hotel.name}`, point: hotel });
  } else if (d.sightseeing && !d.last) {
    steps.push({ kind: 'note', time: fmtTime(d.start), title: 'Free time: no planned sights fit this day (opening hours or distance)' });
  }

  const dinnerAt = Math.max(19 * 60 + 30, (sim?.endTime ?? d.start) + 30);
  if (!d.last && dinnerAt < 22 * 60) {
    steps.push({ kind: 'dinner', time: fmtTime(dinnerAt), title: 'Dinner near your hotel', point: hotel, mealMinute: dinnerAt, restaurants: [] });
  }
  if (input.prefs?.includes('nightlife') && !d.last) {
    steps.push({ kind: 'nightlife', time: fmtTime(Math.max(dinnerAt + 90, 21 * 60 + 30)), title: 'Evening out', point: hotel, venues: [] });
  }

  if (d.last) {
    steps.push({ kind: 'hotel', time: fmtTime(d.leaveHotelBy - COLLECT_BAGS), title: 'Collect your luggage / check out', point: hotel });
    steps.push({ kind: 'travel', time: fmtTime(d.leaveHotelBy), endTime: fmtTime(d.leaveHotelBy + d.toHub.minutes), title: `To ${input.departure.place.name}`, leg: d.toHub });
    steps.push({ kind: 'leave', time: fmtTime(input.departure.time), title: `Depart from ${input.departure.place.name}`, point: input.departure.place, note: `Be there by ${fmtTime(d.leaveHotelBy + d.toHub.minutes)} (${HUB_BUFFER[input.departure.kind] ?? 60} min before)` });
  }

  const visits = steps.filter((s) => s.kind === 'visit');
  return {
    date: d.date,
    weekday: WEEKDAYS[d.weekday],
    title: d.first && d.last ? 'Arrival & departure' : d.first ? 'Arrival day' : d.last ? 'Departure day' : `${visits.length} sights`,
    window: d.sightseeing ? `${fmtTime(d.start)}–${fmtTime(d.end)}` : null,
    travelMinutes: sim?.travel ?? 0,
    steps,
  };
}

module.exports = { PACES, LUNCH, HUB_BUFFER, planDays, simulate, twoOpt, insertGreedy, cluster, buildItinerary };
