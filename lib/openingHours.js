// Parser for the common subset of OpenStreetMap's `opening_hours` syntax.
//
// Handles: "24/7", "Mo-Fr 09:00-18:00; Sa,Su 10:00-16:00", "Tu-Su 10:00-18:00; Mo off",
// split ranges ("09:00-12:00,13:00-17:00"), times past midnight ("18:00-02:00"), "sunrise-sunset",
// and later rules overriding earlier ones for the same days (as OSM specifies).
// Public holiday (PH/SH) rules and month/week selectors are skipped, so the result is the regular
// weekly schedule. Anything not understood returns null and callers fall back to a default.

const DAY_NAMES = ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su'];
const MONTHS = /\b(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\b/;
const SUNRISE = 7 * 60;
const SUNSET = 19 * 60;

function parseDays(sel) {
  const days = new Set();
  for (const part of sel.split(',')) {
    const [a, b] = part.split('-').map((s) => s.trim());
    const i = DAY_NAMES.indexOf(a);
    if (i < 0) return null;
    if (b === undefined) { days.add(i); continue; }
    const j = DAY_NAMES.indexOf(b);
    if (j < 0) return null;
    for (let k = i; ; k = (k + 1) % 7) { days.add(k); if (k === j) break; }
  }
  return days;
}

function parseClock(s) {
  if (s === 'sunrise') return SUNRISE;
  if (s === 'sunset') return SUNSET;
  const m = /^(\d{1,2}):(\d{2})$/.exec(s);
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
}

function parseRanges(s) {
  const out = [];
  for (const part of s.split(',')) {
    const m = /^\s*(sunrise|sunset|\d{1,2}:\d{2})\s*-\s*(sunrise|sunset|\d{1,2}:\d{2})\+?\s*$/.exec(part);
    if (!m) return null;
    const a = parseClock(m[1]);
    let b = parseClock(m[2]);
    if (b <= a) b += 1440; // open past midnight
    out.push([a, b]);
  }
  return out;
}

/**
 * @returns {Array<Array<[number, number]>> | null} seven entries (Mo..Su) of [openMin, closeMin]
 *          intervals, or null when the string is not understood.
 */
function parseOpeningHours(raw) {
  if (!raw || typeof raw !== 'string') return null;
  const text = raw.trim();
  if (text === '24/7') return DAY_NAMES.map(() => [[0, 1440]]);

  const week = DAY_NAMES.map(() => []);
  let understood = false;
  for (let rule of text.split(/;|\|\|/)) {
    rule = rule.trim().replace(/"[^"]*"/g, '').trim(); // drop comments like "on appointment"
    if (!rule) continue;
    if (/\b(PH|SH)\b/.test(rule) || MONTHS.test(rule) || /\bweek\b|\[\d\]/.test(rule)) continue;

    const m = /^((?:Mo|Tu|We|Th|Fr|Sa|Su)(?:\s*[-,]\s*(?:Mo|Tu|We|Th|Fr|Sa|Su))*)?\s*(.*)$/.exec(rule);
    const days = m[1] ? parseDays(m[1].replace(/\s+/g, '')) : new Set([0, 1, 2, 3, 4, 5, 6]);
    if (!days) return null;
    const rest = m[2].trim();

    if (rest === '' && m[1]) return null; // "Mo-Fr" with no times: ambiguous
    if (/^(off|closed)$/i.test(rest)) {
      for (const d of days) week[d] = [];
      understood = true;
      continue;
    }
    const ranges = parseRanges(rest);
    if (!ranges) return null;
    for (const d of days) week[d] = ranges; // later rules override earlier ones
    understood = true;
  }
  return understood ? week : null;
}

/**
 * Earliest start >= `arrive` at which a visit of `duration` minutes fits entirely inside an opening
 * interval on `weekday`, or null if it does not fit that day.
 */
function earliestStart(week, weekday, arrive, duration) {
  const intervals = [...(week[weekday] || [])];
  // An interval from the previous day that runs past midnight is open early this day.
  for (const [, b] of week[(weekday + 6) % 7] || []) if (b > 1440) intervals.push([0, b - 1440]);
  intervals.sort((x, y) => x[0] - y[0]);
  for (const [a, b] of intervals) {
    const s = Math.max(arrive, a);
    if (s + duration <= b) return s;
  }
  return null;
}

/** Whether the place is open at `minute` on `weekday`. */
function isOpenAt(week, weekday, minute) {
  return earliestStart(week, weekday, minute, 1) === minute;
}

module.exports = { parseOpeningHours, earliestStart, isOpenAt };
