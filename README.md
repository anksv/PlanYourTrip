# PlanYourTrip

Plan a city trip day by day: which sights to see, in what order, how to get between them by public
transport, where to have lunch, and how to get from the airport or station to the hotel and back.

## Run

```bash
npm start
```

Opens http://localhost:3000 (set `PORT` to change, `NO_OPEN=1` to skip opening the browser). No
dependencies to install, Node 18+. The page loads Leaflet (map) from unpkg and the Fraunces and
Inter fonts from Google Fonts; offline, it falls back to system fonts and shows the plan without
the map.

```bash
npm test
```

## What you enter

- Destination city, and your hotel (its name, address, or just the area, e.g. "Baixa")
- When you arrive and leave, and whether at an airport, train station or bus station (optionally
  which one, e.g. "LIS" or "Santa Apolónia"; blank means the city's main one)
- What you like: famous places only, museums & galleries, monuments & history, hidden gems, parks &
  viewpoints, churches/temples/mosques, markets, nightlife
- Pace: relaxed (10:00–18:00, up to 5 sights a day), normal (09:00–19:00, up to 7) or packed
  (08:30–21:00, up to 10)

The form is remembered in the browser for next time. The switch in the top-right corner turns dark mode on or off;
until you use it, the page follows your system's light/dark setting. While it plans, a small plane animation shows
what it's working on.

## What you get

A summary banner (destination, hotel, arrival/departure points, and totals: days, sights, meals,
time spent getting around), then a tab per day with a timeline next to a map. On the map, sights
are numbered pins in the day's colour joined by the route, and suggested restaurants are amber dots.
On a phone, the timeline and map stack.

- **Arrival day**: arrive at the airport/station → transfer to the hotel → check in → sights with
  what time is left.
- **Each day**: the time to leave the hotel (later if the first sight opens later), each sight with
  its visit time and opening hours, the public transport between them (which kind, from which stop
  to which, about how long), a **lunch break** around 12:30–14:00 with three nearby restaurants open
  at that time, the way back to the hotel, and dinner suggestions near the hotel. With "Nightlife",
  bars and clubs near the hotel for the evening.
- **Departure day**: sights until it's time to collect the luggage → transfer to the airport/station,
  arriving 2 h before a flight (20 min before a train).
- Good sights that didn't fit, as cards below, each with directions from the hotel.

Every travel leg has a **Live directions** link (Google Maps, public transport) for the exact line
and timetable.

## How the plan is made

1. **Geocoding** the city, hotel and hubs (OpenStreetMap Nominatim).
2. **Sights** within a radius of the centre from OpenStreetMap (Overpass): museums, galleries,
   castles and palaces, monuments, historic sites, viewpoints, parks, places of worship, markets,
   zoos. Opening hours come from OSM's `opening_hours` (parsed in `lib/openingHours.js`); when a
   sight has none, a typical default for its kind is used and the page says "check before you go".
3. **Ranking** (`lib/places.js`): how well-known a sight is comes from Wikidata, by the number of
   Wikipedia languages with an article on it (São Jorge Castle ~50, a parish church ~3). "Famous
   only" keeps sights with articles in 8+ languages, "Hidden gems" favours the rest, and each
   chosen interest boosts matching sights.
4. **Days** (`lib/planner.js`): the best sights are clustered geographically, one cluster per day,
   so each day stays in one part of town; the richest cluster goes to the longest day.
5. **Routing each day** is a small orienteering / travelling-salesman problem with time windows over
   the complete graph of travel times between hotel and sights: cheapest insertion (value per
   minute spent) picks and orders the stops, then **2-opt** removes crossings to shorten the route.
   Every candidate route is simulated minute by minute, so a sight is only placed when it is open
   for the whole visit, and the lunch break is inserted where it falls. A second pass lets days with
   spare time take good sights left over from other days, and repeated sights of one kind on a day
   (five viewpoints in a row) count for less.
6. **Travel times** (`lib/transport.js`): under 1.2 km you walk; otherwise the best of metro/train,
   tram or bus with a stop within ~900 m of both ends (2 km at an airport/station), estimated from
   distance, typical speed, waiting and walking to the stops. No stop nearby and too far to walk: taxi.
7. **Restaurants** near each lunch spot and the hotel, preferring places open at that time, with a
   listed cuisine, and different cuisines.

## Map data

Everything comes from free, public services: OpenStreetMap (Nominatim, Overpass) and Wikidata.
Answers are cached under `data/cache/` (git-ignored) for 14 days, so the first plan for a city takes
a minute or two and later ones are instant.

The public Overpass servers are often busy and may refuse a network outright (e.g. a shared office
IP). The app tries several servers in turn. If none work, wait and retry, or point it at your own
or a commercial instance:

```bash
OVERPASS_URL=https://your-overpass/api/interpreter npm start
```

To re-fetch a city (e.g. after its OSM data improved), delete `data/cache/`.

## Configuration

All optional, as environment variables to `npm start`:

| Variable | Default | Effect |
| --- | --- | --- |
| `PORT` | `3000` | Port of the local server |
| `NO_OPEN` | unset | Set to `1` to not open the browser |
| `OVERPASS_URL` | public servers | Overpass endpoint(s), comma-separated, tried in order |
| `SEARCH_RADIUS_KM` | half the city's size, 5–15 km | How far from the centre sights are searched |

## Project layout

```
server.js              HTTP server: static files + POST /api/plan, GET /api/preferences
lib/trip.js            Request validation and the whole pipeline (geocode → fetch → plan → restaurants)
lib/osm.js             Nominatim, Overpass and Wikidata clients with the disk cache
lib/places.js          OSM element → sight: category, visit length, default hours, score
lib/openingHours.js    Parser for OSM opening_hours
lib/transport.js       Walk / transit / taxi time estimates and nearest stops
lib/planner.js         Day windows, clustering, routing (insertion + 2-opt), timeline
lib/geo.js             Distances, dates and times
public/index.html      Page structure: hero, 3-step form, result area
public/style.css       All styling (hero, form cards, timeline, map pins, mobile layout)
public/app.js          Form handling, calls /api/plan, renders summary, day tabs, timeline and map
test/                  Unit tests (node:test, no network)
```

## Limits (for now)

- Travel times are estimates from distance, not a timetable: there is no free worldwide transit
  router. The line name is not known, and ferries and cable cars are not modelled (a river crossing
  may show as a bus). Use the Live directions link for the real connection.
- Opening hours ignore public holidays and seasonal (month) rules; tickets and queues are not known.
- Times are the destination's local wall-clock time.
