// PlanYourTrip front end: the whole planner runs here in the browser (lib/), so the site is static
// and can be hosted anywhere, e.g. GitHub Pages.
//
// Optional URL parameters: ?overpass=<endpoint>[,<endpoint>...] to use other Overpass servers,
// ?radius=<km> to change how far from the centre sights are searched.

import { planTrip, InputError } from './lib/trip.js';
import { configure } from './lib/osm.js';
import { PREFERENCES } from './lib/places.js';
import { browserCache } from './lib/browserCache.js';

const params = new URLSearchParams(location.search);
configure({
  cache: browserCache() || undefined,
  overpassUrls: params.get('overpass')?.split(',').map((s) => s.trim()).filter(Boolean),
});
const PLAN_OPTIONS = { searchRadiusKm: Number(params.get('radius')) || undefined };

const form = document.getElementById('trip');
const errorEl = document.getElementById('error');
const result = document.getElementById('result');
const ICONS = { arrive: '🛬', leave: '🛫', hotel: '🏨', depart: '🚪', travel: '➜', visit: '📍', lunch: '🍽️', dinner: '🍷', nightlife: '🌙', note: 'ℹ️' };
const MODE = { walk: '🚶', rail: '🚇', tram: '🚊', bus: '🚌', taxi: '🚕' };
const COLORS = ['#ff6b4a', '#2563eb', '#0f9d8a', '#a855f7', '#e11d74', '#d97706', '#0891b2'];
const PREF_ICONS = { famous: '⭐', museums: '🏛️', history: '🏰', hidden: '💎', nature: '🌳', religious: '⛪', markets: '🧺', nightlife: '🍸' };
const LAST_PLAN = 'planyourtrip:lastPlan';
const STORE = 'planyourtrip:form';

let map;
let layer;
let plan;

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const link = (href, text) => (href ? `<a href="${esc(href)}" target="_blank" rel="noopener">${esc(text)}</a>` : '');
const wikiUrl = (w) => {
  const m = /^([a-z-]+):(.+)$/.exec(w || '');
  return m ? `https://${m[1]}.wikipedia.org/wiki/${encodeURIComponent(m[2].replace(/ /g, '_'))}` : null;
};

// ---------- form ----------

async function initPrefs() {
  const prefs = PREFERENCES;
  const saved = JSON.parse(localStorage.getItem(STORE) || '{}');
  const chosen = new Set(saved.prefs || ['famous', 'museums']);
  document.getElementById('prefs').innerHTML = Object.entries(prefs)
    .map(([k, label]) => `<label class="chip"><input type="checkbox" name="prefs" value="${esc(k)}" ${chosen.has(k) ? 'checked' : ''}><span>${PREF_ICONS[k] || ''}</span><span>${esc(label)}</span></label>`)
    .join('');
  for (const [k, v] of Object.entries(saved)) if (k !== 'prefs' && form.elements[k]) form.elements[k].value = v;
  if (!form.elements.arrivalAt.value) {
    const d = new Date(Date.now() + 14 * 864e5);
    const day = (offset) => new Date(d.getTime() + offset * 864e5).toISOString().slice(0, 10);
    form.elements.arrivalAt.value = `${day(0)}T10:30`;
    form.elements.departureAt.value = `${day(3)}T18:00`;
  }
  updateDaysHint();
}

function formData() {
  const data = Object.fromEntries(new FormData(form));
  data.prefs = [...form.querySelectorAll('input[name=prefs]:checked')].map((i) => i.value);
  return data;
}

function updateDaysHint() {
  const a = form.elements.arrivalAt.value.slice(0, 10);
  const d = form.elements.departureAt.value.slice(0, 10);
  const days = a && d ? Math.round((Date.parse(d) - Date.parse(a)) / 864e5) + 1 : 0;
  document.getElementById('days-hint').textContent = days > 0 ? `🗓️ ${days} day${days > 1 ? 's' : ''} · ${days - 1} night${days === 2 ? '' : 's'}` : '';
}
form.addEventListener('input', updateDaysHint);

form.addEventListener('submit', async (e) => {
  e.preventDefault();
  const data = formData();
  localStorage.setItem(STORE, JSON.stringify(data));
  const button = form.querySelector('button[type=submit]');
  const loading = document.getElementById('loading');
  const loadingText = document.getElementById('loading-text');
  button.disabled = true;
  errorEl.textContent = '';
  result.hidden = true;
  loading.hidden = false;
  loadingText.textContent = 'Starting…';
  try {
    plan = await planTrip(data, {
      ...PLAN_OPTIONS,
      onProgress: (message) => { loadingText.textContent = message; },
    });
    try { localStorage.setItem(LAST_PLAN, JSON.stringify(plan)); } catch { /* too big or blocked: fine */ }
    renderPlan();
  } catch (err) {
    console.error(err);
    errorEl.textContent = err instanceof InputError
      ? err.message
      : `Could not get map data: ${err.message}. Try again in a few minutes.`;
  } finally {
    loading.hidden = true;
    button.disabled = false;
  }
});

// ---------- result ----------

function renderPlan({ scroll = true } = {}) {
  result.hidden = false;
  const count = (kinds) => plan.days.reduce((n, d) => n + d.steps.filter((s) => kinds.includes(s.kind)).length, 0);
  const travel = plan.days.reduce((n, d) => n + d.travelMinutes, 0);
  const stat = (value, label) => `<div class="stat"><b>${esc(value)}</b><span>${esc(label)}</span></div>`;
  document.getElementById('summary').innerHTML = `
    <div>
      <p class="eyebrow">Your trip to</p>
      <h2>${esc(plan.destination.name)}</h2>
      <p class="where">🏨 ${esc(plan.hotel.resolvedAs)}<br>✈︎ ${esc(plan.arrival.resolvedAs)}${plan.departure.resolvedAs !== plan.arrival.resolvedAs ? `<br>🛫 ${esc(plan.departure.resolvedAs)}` : ''}</p>
    </div>
    <div class="stats">
      ${stat(plan.days.length, plan.days.length > 1 ? 'days' : 'day')}
      ${stat(count(['visit']), 'sights')}
      ${stat(count(['lunch', 'dinner']), 'meals')}
      ${stat(`${Math.floor(travel / 60)}h${String(travel % 60).padStart(2, '0')}`, 'getting around')}
    </div>
    ${plan.warnings.length ? `<div style="flex-basis:100%">${plan.warnings.map((w) => `<p class="warn">${esc(w)}</p>`).join('')}</div>` : ''}`;

  document.getElementById('day-tabs').innerHTML = plan.days
    .map((d, i) => `<button role="tab" data-day="${i}" style="--c:${COLORS[i % COLORS.length]}">
        <strong>Day ${i + 1}</strong><span>${esc(d.weekday)}, ${esc(fmtDate(d.date))}</span><small>${esc(d.title)}</small></button>`)
    .join('');
  document.querySelectorAll('#day-tabs button').forEach((b) => b.addEventListener('click', () => showDay(Number(b.dataset.day))));

  document.getElementById('extras').innerHTML = plan.unplanned.length
    ? `<h3>Also worth a visit</h3><ul class="extras">${plan.unplanned
      .map((p) => `<li class="card"><strong>${esc(p.name)}</strong><span class="muted">${esc(p.category)}</span>${link(p.mapsUrl, 'Directions →')}</li>`).join('')}</ul>`
    : '';
  showDay(0);
  if (scroll) result.scrollIntoView({ behavior: 'smooth' });
}

function legHtml(leg) {
  const note = leg.mode === 'transit' ? 'incl. walking & waiting' : '';
  return `<div class="leg"><span class="mins">~${leg.minutes} min</span> <span>${esc(leg.text)}</span>
    ${note ? `<span class="muted">${note}</span>` : ''} ${link(leg.mapsUrl, 'Live directions ↗')}</div>`;
}

function placesHtml(list, emptyText) {
  if (!list || !list.length) return `<p class="muted">${esc(emptyText)}</p>`;
  return `<ul class="places">${list.map((r) => `<li>
      <strong>${esc(r.name)}</strong>
      ${r.cuisine ? `<span class="tag">${esc(r.cuisine)}</span>` : ''}
      <span class="muted">${Math.round(r.km * 1000)} m${r.open ? ' · open then' : ''}</span>
      <span class="links">${link(r.mapsUrl, 'Map')} ${link(r.website, 'Website')}</span>
    </li>`).join('')}</ul>`;
}

function stepHtml(s) {
  const time = `<time>${esc(s.time)}${s.endTime && s.kind !== 'travel' ? `<small>until ${esc(s.endTime)}</small>` : ''}</time>`;
  if (s.kind === 'travel') {
    return `<li class="step travel"><span class="dot">${MODE[s.leg.kind || s.leg.mode] || '➜'}</span>${time}<div class="body">${legHtml(s.leg)}</div></li>`;
  }
  const dot = s.kind === 'visit' ? s.n : ICONS[s.kind] || '•';
  let body = `<div class="title">${esc(s.title)}`;
  if (s.kind === 'visit') {
    body += ` <span class="pill">${esc(s.subtitle)}</span>${s.famous ? ' <span class="pill gold">★ Landmark</span>' : ''}`;
  }
  body += '</div>';
  if (s.wait) body += `<div style="margin-top:6px"><span class="pill wait">⏳ ${esc(s.wait)}</span></div>`;
  if (s.kind === 'visit') {
    body += `<div class="muted" style="margin-top:6px">🕘 ${s.hours ? esc(s.hours) : 'Hours not listed — check before you go'}</div>`;
    const links = [link(s.website, 'Website ↗'), link(wikiUrl(s.wikipedia), 'Wikipedia ↗')].filter(Boolean).join('');
    if (links) body += `<div class="links">${links}</div>`;
  }
  if (s.kind === 'lunch' || s.kind === 'dinner') body += placesHtml(s.restaurants, 'No restaurants with details listed nearby — look around on the map.');
  if (s.kind === 'nightlife') body += placesHtml(s.venues, 'No bars or clubs listed within 1.5 km of the hotel.');
  if (s.note) body += `<div class="muted" style="margin-top:4px">${esc(s.note)}</div>`;
  return `<li class="step ${esc(s.kind)}"><span class="dot">${esc(dot)}</span>${time}<div class="body">${body}</div></li>`;
}

function showDay(i) {
  const day = plan.days[i];
  document.querySelectorAll('#day-tabs button').forEach((b) => b.setAttribute('aria-selected', String(Number(b.dataset.day) === i)));
  const sights = day.steps.filter((s) => s.kind === 'visit').length;
  const header = `<li class="day-head"><h3>Day ${i + 1} · ${esc(day.weekday)}, ${esc(fmtDate(day.date))}</h3>
    <span class="muted">${day.window ? `<span>🕘 Sightseeing ${esc(day.window)}</span><span>📍 ${sights} sights</span><span>🚇 ~${day.travelMinutes} min getting around</span>` : ''}</span></li>`;
  const timeline = document.getElementById('timeline');
  timeline.style.setProperty('--c', COLORS[i % COLORS.length]);
  timeline.innerHTML = header + day.steps.map(stepHtml).join('');
  drawMap(day, COLORS[i % COLORS.length]);
}

// ---------- map ----------

function drawMap(day, color) {
  if (!window.L) return; // CDN blocked: the timeline still works
  if (!map) {
    map = L.map('map');
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
    }).addTo(map);
  }
  if (layer) layer.remove();
  layer = L.layerGroup().addTo(map);

  const route = [];
  for (const s of day.steps) {
    if (!s.point) continue;
    const ll = [s.point.lat, s.point.lon];
    if (s.kind !== 'dinner' && s.kind !== 'nightlife') route.push(ll);
    const label = s.kind === 'visit' ? String(s.n) : ICONS[s.kind] || '•';
    L.marker(ll, {
      icon: L.divIcon({
        className: 'pin',
        html: `<span style="background:${s.kind === 'visit' ? color : '#0b1f3a'}"><i>${esc(label)}</i></span>`,
        iconSize: [30, 30], iconAnchor: [15, 34], popupAnchor: [0, -30],
      }),
    }).bindPopup(`<strong>${esc(s.time)}</strong> ${esc(s.title)}`).addTo(layer);
    for (const r of [...(s.restaurants || []), ...(s.venues || [])]) {
      L.circleMarker([r.lat, r.lon], { radius: 5, color: '#fff', weight: 2, fillColor: '#f59e0b', fillOpacity: 1 }).bindPopup(`🍽️ ${esc(r.name)}`).addTo(layer);
    }
  }
  if (route.length > 1) {
    L.polyline(route, { color: '#fff', weight: 8, opacity: 0.9 }).addTo(layer);
    L.polyline(route, { color, weight: 4, opacity: 0.9, dashArray: '2 8', lineCap: 'round' }).addTo(layer);
  }
  const bounds = route.length ? L.latLngBounds(route) : L.latLngBounds([[plan.hotel.lat, plan.hotel.lon]]);
  map.fitBounds(bounds.pad(0.15), { maxZoom: 15 });
  setTimeout(() => map.invalidateSize(), 0);
}

// ---------- theme ----------

const THEME_KEY = 'planyourtrip:theme';
const toggle = document.getElementById('theme-toggle');

function applyTheme(theme) {
  const dark = theme === 'dark';
  document.documentElement.dataset.theme = theme;
  toggle.setAttribute('aria-checked', String(dark));
  toggle.querySelector('.knob').textContent = dark ? '☾' : '☀';
  toggle.querySelector('.label').textContent = dark ? 'Dark' : 'Light';
}

toggle.addEventListener('click', () => {
  const next = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
  try { localStorage.setItem(THEME_KEY, next); } catch { /* storage blocked: still switch for this visit */ }
  applyTheme(next);
});

// Follow the system setting until the user picks a theme themselves.
matchMedia('(prefers-color-scheme: dark)').addEventListener('change', (e) => {
  let saved = null;
  try { saved = localStorage.getItem(THEME_KEY); } catch { /* ignore */ }
  if (!saved) applyTheme(e.matches ? 'dark' : 'light');
});

applyTheme(document.documentElement.dataset.theme || 'light');

function fmtDate(iso) {
  return new Date(`${iso}T12:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' });
}

initPrefs();

// Show the last plan again, so a planned trip opens instantly, even offline.
try {
  const saved = JSON.parse(localStorage.getItem(LAST_PLAN) || 'null');
  if (saved?.days?.length) { plan = saved; renderPlan({ scroll: false }); }
} catch { /* nothing saved */ }

// Installable app: cache the site for offline use.
if ('serviceWorker' in navigator && location.protocol !== 'file:') {
  navigator.serviceWorker.register('./sw.js').catch(() => { /* still works online */ });
}
