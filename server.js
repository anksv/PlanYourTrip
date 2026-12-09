// Zero-dependency server: serves ./public and the planning API, then opens the browser.
const http = require('http');
const fs = require('fs');
const path = require('path');
const { exec } = require('child_process');
const { planTrip, InputError } = require('./lib/trip');
const { PREFERENCES } = require('./lib/places');

const PORT = process.env.PORT || 3000;
const PUBLIC = path.join(__dirname, 'public');
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml' };

function json(res, status, body) {
  res.writeHead(status, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(body));
}

function readBody(req, limit = 64 * 1024) {
  return new Promise((resolve, reject) => {
    let data = '';
    req.on('data', (c) => {
      data += c;
      if (data.length > limit) { reject(new InputError('Request too large')); req.destroy(); }
    });
    req.on('end', () => {
      try { resolve(JSON.parse(data || '{}')); } catch { reject(new InputError('Invalid JSON')); }
    });
    req.on('error', reject);
  });
}

http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  if (url.pathname === '/api/preferences') return json(res, 200, PREFERENCES);
  if (url.pathname === '/api/plan' && req.method === 'POST') {
    try {
      const started = Date.now();
      const plan = await planTrip(await readBody(req));
      console.log(`Planned ${plan.destination.name}: ${plan.days.length} days in ${Date.now() - started} ms`);
      return json(res, 200, plan);
    } catch (e) {
      if (e instanceof InputError) return json(res, 400, { error: e.message });
      console.error(e);
      return json(res, 502, { error: `Could not get map data: ${e.message}. Try again in a few minutes, or see "Map data" in the README.` });
    }
  }
  const rel = url.pathname === '/' ? 'index.html' : url.pathname;
  const file = path.normalize(path.join(PUBLIC, rel));
  if (!file.startsWith(PUBLIC)) { res.writeHead(403); return res.end(); }
  fs.readFile(file, (err, buf) => {
    if (err) { res.writeHead(404); return res.end('Not found'); }
    res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream' });
    res.end(buf);
  });
}).listen(PORT, () => {
  const target = `http://localhost:${PORT}`;
  console.log(`PlanYourTrip running at ${target}`);
  const opener = process.platform === 'darwin' ? 'open' : process.platform === 'win32' ? 'start ""' : 'xdg-open';
  if (!process.env.NO_OPEN) exec(`${opener} ${target}`);
});
