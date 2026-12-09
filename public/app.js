// PlanYourTrip front end: form -> POST /api/plan -> per-day timeline and map.

const form = document.getElementById('trip');
const errorEl = document.getElementById('error');
const result = document.getElementById('result');
const ICONS = { arrive: '🛬', leave: '🛫', hotel: '🏨', depart: '🚪', travel: '➜', visit: '📍', lunch: '🍽️', dinner: '🍷', nightlife: '🌙', note: 'ℹ️' };
const MODE = { walk: '🚶', rail: '🚇', tram: '🚊', bus: '🚌', taxi: '🚕' };
const COLORS = ['#2563eb', '#db2777', '#059669', '#d97706', '#7c3aed', '#dc2626', '#0891b2'];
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
  const prefs = await fetch('/api/preferences').then((r) => r.json());
  const saved = JSON.parse(localStorage.getItem(STORE) || '{}');
  const chosen = new Set(saved.prefs || ['famous', 'museums']);
  document.getElementById('prefs').innerHTML = Object.entries(prefs)
    .map(([k, label]) => `<label class="chip"><input type="checkbox" name="prefs" value="${esc(k)}" ${chosen.has(k) ? 'checked' : ''}> ${esc(label)}</label>`)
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
  document.getElementById('days-hint').textContent = days > 0 ? `${days} day${days > 1 ? 's' : ''}, ${days - 1} night${days === 2 ? '' : 's'}` : '';
}
form.addEventListener('input', updateDaysHint);

form.addEventListener('submit', async (e) => {
  e.preventDefault();
  const data = formData();
  localStorage.setItem(STORE, JSON.stringify(data));
  const button = form.querySelector('button');
  button.disabled = true;
  button.textContent = 'Planning… (a new city can take a couple of minutes)';
  errorEl.textContent = '';
  try {
    const res = await fetch('/api/plan', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) });
    const body = await res.json();
    if (!res.ok) throw new Error(body.error || res.statusText);
    plan = body;
    renderPlan();
  } catch (err) {
    errorEl.textContent = err.message;
  } finally {
    button.disabled = false;
    button.textContent = 'Plan my trip';
  }
});

// ---------- result ----------

function renderPlan() {
  result.hidden = false;
  const sights = plan.days.reduce((n, d) => n + d.steps.filter((s) => s.kind === 'visit').length, 0);
  document.getElementById('summary').innerHTML = `
    <h2>${esc(plan.destination.name)} — ${plan.days.length} day${plan.days.length > 1 ? 's' : ''}, ${sights} sights</h2>
    <p class="muted">Hotel located as: ${esc(plan.hotel.resolvedAs)}<br>
      Arrive: ${esc(plan.arrival.resolvedAs)}<br>Leave: ${esc(plan.departure.resolvedAs)}</p>
    ${plan.warnings.map((w) => `<p class="warn">${esc(w)}</p>`).join('')}`;

  document.getElementById('day-tabs').innerHTML = plan.days
    .map((d, i) => `<button role="tab" data-day="${i}" style="--c:${COLORS[i % COLORS.length]}">
        <strong>Day ${i + 1}</strong><span>${esc(d.weekday.slice(0, 3))} ${esc(d.date.slice(5))}</span><small>${esc(d.title)}</small></button>`)
    .join('');
  document.querySelectorAll('#day-tabs button').forEach((b) => b.addEventListener('click', () => showDay(Number(b.dataset.day))));

  document.getElementById('extras').innerHTML = plan.unplanned.length
    ? `<h3>Also worth a visit (didn't fit)</h3><ul class="extras">${plan.unplanned
      .map((p) => `<li>${esc(p.name)} <span class="muted">${esc(p.category)}</span> ${link(p.mapsUrl, 'directions')}</li>`).join('')}</ul>`
    : '';
  showDay(0);
  result.scrollIntoView({ behavior: 'smooth' });
}

function legHtml(leg) {
  const extra = leg.mode === 'transit' ? ` <span class="muted">(~${leg.minutes} min incl. walking & waiting)</span>` : ` <span class="muted">(~${leg.minutes} min)</span>`;
  return `${MODE[leg.kind || leg.mode] || ''} ${esc(leg.text)}${extra} ${link(leg.mapsUrl, 'Live directions')}`;
}

function placesHtml(list, emptyText) {
  if (!list || !list.length) return `<p class="muted">${esc(emptyText)}</p>`;
  return `<ul class="places">${list.map((r) => `<li>
      <strong>${esc(r.name)}</strong>
      ${r.cuisine ? `<span class="tag">${esc(r.cuisine)}</span>` : ''}
      <span class="muted">${Math.round(r.km * 1000)} m away${r.open ? ' · open then' : ''}</span>
      ${link(r.mapsUrl, 'map')} ${link(r.website, 'website')}
    </li>`).join('')}</ul>`;
}

function stepHtml(s) {
  const time = `<time>${esc(s.time)}${s.endTime && s.kind !== 'travel' ? `–${esc(s.endTime)}` : ''}</time>`;
  if (s.kind === 'travel') return `<li class="step travel">${time}<div>${legHtml(s.leg)}</div></li>`;
  let body = `<div><div class="title">${s.n ? `<span class="num">${s.n}</span>` : ''}${esc(s.title)}</div>`;
  if (s.subtitle) body += `<div class="muted">${esc(s.subtitle)}${s.famous ? ' · landmark' : ''}</div>`;
  if (s.wait) body += `<div class="muted">${esc(s.wait)}</div>`;
  if (s.kind === 'visit') {
    body += `<div class="muted">${s.hours ? `Hours: ${esc(s.hours)}` : 'Opening hours not listed — check before you go'}</div>`;
    body += `<div>${link(s.website, 'website')} ${link(wikiUrl(s.wikipedia), 'wikipedia')}</div>`;
  }
  if (s.kind === 'lunch' || s.kind === 'dinner') body += placesHtml(s.restaurants, 'No restaurants with details listed nearby — look around on the map.');
  if (s.kind === 'nightlife') body += placesHtml(s.venues, 'No bars or clubs listed within 1.5 km of the hotel.');
  if (s.note) body += `<div class="muted">${esc(s.note)}</div>`;
  return `<li class="step ${esc(s.kind)}"><span class="icon">${ICONS[s.kind] || ''}</span>${time}${body}</div></li>`;
}

function showDay(i) {
  const day = plan.days[i];
  document.querySelectorAll('#day-tabs button').forEach((b) => b.setAttribute('aria-selected', String(Number(b.dataset.day) === i)));
  const header = `<li class="day-head"><h3>Day ${i + 1} · ${esc(day.weekday)} ${esc(day.date)}</h3>
    <span class="muted">${day.window ? `Sightseeing ${esc(day.window)} · ~${day.travelMinutes} min travelling` : ''}</span></li>`;
  document.getElementById('timeline').innerHTML = header + day.steps.map(stepHtml).join('');
  drawMap(day, COLORS[i % COLORS.length]);
}

// ---------- map ----------

function drawMap(day, color) {
  if (!window.L) return; // CDN blocked: the timeline still works
  if (!map) {
    map = L.map('map');
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19, attribution: '&copy; OpenStreetMap contributors',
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
      icon: L.divIcon({ className: 'pin', html: `<span style="background:${s.kind === 'visit' ? color : '#fff'}">${esc(label)}</span>`, iconSize: [28, 28] }),
    }).bindPopup(`<strong>${esc(s.time)}</strong> ${esc(s.title)}`).addTo(layer);
    for (const r of [...(s.restaurants || []), ...(s.venues || [])]) {
      L.circleMarker([r.lat, r.lon], { radius: 5, color: '#92400e', fillOpacity: 0.8 }).bindPopup(esc(r.name)).addTo(layer);
    }
  }
  if (route.length > 1) L.polyline(route, { color, weight: 4, opacity: 0.7, dashArray: '6 6' }).addTo(layer);
  const bounds = route.length ? L.latLngBounds(route) : L.latLngBounds([[plan.hotel.lat, plan.hotel.lon]]);
  map.fitBounds(bounds.pad(0.15), { maxZoom: 15 });
  setTimeout(() => map.invalidateSize(), 0);
}

initPrefs();
