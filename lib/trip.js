// Glues the pieces together: validates the request, geocodes, fetches OSM data, runs the planner,
// then attaches restaurant and nightlife suggestions to the meal and evening steps.

import { distanceKm, parseTime, weekdayOf } from './geo.js';
import { geocode, fetchSights, fetchStops, fetchFood, fetchSitelinks } from './osm.js';
import { rankPois, PREFERENCES } from './places.js';
import { Transport, toStops, mapsUrl } from './transport.js';
import { buildItinerary, PACES } from './planner.js';
import { parseOpeningHours, isOpenAt } from './openingHours.js';

const MAX_DAYS = 14;
const HUB_WORDS = { airport: 'airport', train: 'train station', bus: 'bus station' };

class InputError extends Error {}

function splitDateTime(value, label) {
  const m = /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})/.exec(String(value || ''));
  if (!m) throw new InputError(`${label}: give a date and time`);
  return { date: m[1], time: parseTime(m[2]) };
}

async function locate(text, city, label) {
  const q = String(text || '').trim();
  if (!q) throw new InputError(`${label}: required`);
  const hit = (await geocode(`${q}, ${city}`)) || (await geocode(q));
  if (!hit) throw new InputError(`${label}: could not find "${q}"`);
  return hit;
}

function validate(body) {
  const city = String(body.destination || '').trim();
  if (!city) throw new InputError('Destination: required');
  const arrival = splitDateTime(body.arrivalAt, 'Arrival');
  const departure = splitDateTime(body.departureAt, 'Departure');
  if (String(body.departureAt) <= String(body.arrivalAt)) throw new InputError('Departure must be after arrival');
  const days = (Date.parse(departure.date) - Date.parse(arrival.date)) / 864e5 + 1;
  if (days > MAX_DAYS) throw new InputError(`Trips up to ${MAX_DAYS} days are supported`);
  const prefs = (Array.isArray(body.prefs) ? body.prefs : []).filter((p) => p in PREFERENCES);
  const pace = body.pace in PACES ? body.pace : 'normal';
  const kind = (k) => (k in HUB_WORDS ? k : 'airport');
  return { city, arrival, departure, prefs, pace, arrivalKind: kind(body.arrivalKind), departureKind: kind(body.departureKind) };
}

function radiusKm(cityHit, override) {
  if (override > 0) return override;
  if (!cityHit.bbox) return 6;
  const [s, n, w, e] = cityHit.bbox;
  const diag = distanceKm({ lat: s, lon: w }, { lat: n, lon: e });
  return Math.min(15, Math.max(5, diag / 2));
}

function rankFood(elements, point, minute, date, wantAmenities, maxKm, city) {
  const wd = weekdayOf(date);
  return elements
    .filter((el) => wantAmenities.includes(el.tags?.amenity) && el.tags?.name)
    .map((el) => {
      const t = el.tags;
      const p = { lat: el.lat ?? el.center?.lat, lon: el.lon ?? el.center?.lon };
      const km = distanceKm(point, p);
      const hours = parseOpeningHours(t.opening_hours);
      const open = hours ? isOpenAt(hours, wd, minute) : null;
      let score = -km * 4;
      if (t.cuisine) score += 1.5;
      if (t.website || t['contact:website']) score += 1;
      if (t.wikidata) score += 1;
      if (open === true) score += 1.5;
      if (open === false) score -= 10;
      return {
        name: t.name, ...p, km, score, open,
        type: t.amenity,
        cuisine: t.cuisine ? t.cuisine.split(';').map((c) => c.replace(/_/g, ' ')).join(', ') : null,
        website: t.website || t['contact:website'] || null,
        hours: t.opening_hours || null,
        mapsUrl: `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${t.name}, ${t['addr:street'] || ''} ${city}`.replace(/\s+/g, ' '))}`,
      };
    })
    .filter((r) => r.km <= maxKm && r.open !== false)
    .sort((a, b) => b.score - a.score);
}

/** Top `n`, preferring different cuisines and skipping names already suggested on the trip. */
function pick(list, n, seen) {
  const out = [];
  const cuisines = new Set();
  for (const pass of [true, false]) {
    for (const r of list) {
      if (out.length >= n) break;
      if (seen.has(r.name) || out.includes(r)) continue;
      if (pass && r.cuisine && cuisines.has(r.cuisine)) continue;
      out.push(r);
      if (r.cuisine) cuisines.add(r.cuisine);
    }
  }
  out.forEach((r) => seen.add(r.name));
  return out.map(({ score, ...r }) => ({ ...r, km: Math.round(r.km * 100) / 100 }));
}

/**
 * @param body the form: destination, hotel, arrivalAt, departureAt, kinds/places, prefs, pace
 * @param options {{ searchRadiusKm?: number, onProgress?: (message: string) => void }}
 */
async function planTrip(body, options = {}) {
  const progress = options.onProgress || (() => {});
  const v = validate(body);
  progress(`Finding ${v.city} on the map…`);
  const cityHit = await geocode(v.city);
  if (!cityHit) throw new InputError(`Destination: could not find "${v.city}"`);

  progress('Locating your hotel and the airport or station…');
  const hotel = await locate(body.hotel, v.city, 'Hotel');
  const hubText = (text, kind) => String(text || '').trim() || `${cityHit.name} ${HUB_WORDS[kind]}`;
  const arrivalText = hubText(body.arrivalPlace, v.arrivalKind);
  const departureText = hubText(body.departurePlace, v.departureKind);
  const arrivalPlace = await locate(arrivalText, v.city, 'Arrival point');
  const departurePlace = departureText.toLowerCase() === arrivalText.toLowerCase()
    ? arrivalPlace
    : await locate(departureText, v.city, 'Departure point');

  const km = radiusKm(cityHit, Number(options.searchRadiusKm));
  const center = distanceKm(cityHit, hotel) < km ? cityHit : hotel; // hotel outside the city: plan around it
  progress(`Collecting sights in ${cityHit.name}…`);
  const sightEls = await fetchSights(center, km);
  progress('Collecting metro, tram and bus stops…');
  const stopEls = await fetchStops(center, km, [arrivalPlace, departurePlace, hotel]);

  const transport = new Transport(toStops(stopEls));
  const wikidataIds = sightEls.map((el) => el.tags?.wikidata).filter(Boolean);
  progress('Checking which sights are best known…');
  const sitelinks = await fetchSitelinks(wikidataIds).catch((e) => {
    console.warn(`Wikidata unavailable, ranking without popularity: ${e.message}`);
    return {};
  });
  const pois = rankPois(sightEls, v.prefs, sitelinks);
  const input = {
    hotel: { lat: hotel.lat, lon: hotel.lon, name: String(body.hotel).trim() },
    arrival: { date: v.arrival.date, time: v.arrival.time, place: { lat: arrivalPlace.lat, lon: arrivalPlace.lon, name: arrivalPlace.name, hub: true }, kind: v.arrivalKind },
    departure: { date: v.departure.date, time: v.departure.time, place: { lat: departurePlace.lat, lon: departurePlace.lon, name: departurePlace.name, hub: true }, kind: v.departureKind },
    pace: v.pace,
    prefs: v.prefs,
  };
  progress('Plotting the shortest routes around opening hours…');
  const plan = buildItinerary(input, pois, transport);

  // Meals and evenings: one Overpass call for every meal point on the trip.
  const mealSteps = plan.days.flatMap((d) => d.steps.filter((s) => s.kind === 'lunch' || s.kind === 'dinner' || s.kind === 'nightlife').map((s) => ({ d, s })));
  if (mealSteps.length) {
    const points = [];
    for (const { s } of mealSteps) if (!points.some((p) => distanceKm(p, s.point) < 0.2)) points.push(s.point);
    progress('Picking lunch and dinner spots…');
    const food = await fetchFood(points, v.prefs.includes('nightlife')).catch((e) => {
      plan.warnings.push(`Restaurant suggestions are unavailable right now (${e.message}).`);
      return [];
    });
    const seen = new Set();
    for (const { d, s } of mealSteps) {
      if (s.kind === 'nightlife') {
        s.venues = pick(rankFood(food, s.point, 22 * 60, d.date, ['bar', 'pub', 'nightclub'], 1.5, cityHit.name), 3, seen);
      } else {
        s.restaurants = pick(rankFood(food, s.point, s.mealMinute, d.date, ['restaurant'], 0.7, cityHit.name), 3, seen);
      }
      delete s.mealMinute;
    }
  }

  return {
    destination: { name: cityHit.name, displayName: cityHit.displayName, lat: cityHit.lat, lon: cityHit.lon },
    hotel: { ...input.hotel, resolvedAs: hotel.displayName },
    arrival: { ...input.arrival.place, kind: v.arrivalKind, resolvedAs: arrivalPlace.displayName },
    departure: { ...input.departure.place, kind: v.departureKind, resolvedAs: departurePlace.displayName },
    prefs: v.prefs,
    pace: v.pace,
    sightsConsidered: pois.length,
    days: plan.days,
    unplanned: plan.unplanned.map((p) => ({ name: p.name, category: p.categoryLabel, lat: p.lat, lon: p.lon, mapsUrl: mapsUrl(input.hotel, p) })),
    warnings: plan.warnings,
  };
}

export { planTrip, InputError, validate };
