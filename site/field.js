/*
 * The Field page's sums: light, wind chill, the best hours to be out, and compass correction.
 * All of it is worked out in the browser from /api/v1/now, with no other service.
 */
import { chartWidth, format, onPoint, showTip, svg } from './page.js';
import { EPOCH, WMM } from './wmm.js';

const RAD = Math.PI / 180, HOUR = 36e5, DAY = 24 * HOUR;
const val = (f) => (f && f.value != null ? f.value : null);
export const toF = (c) => c * 9 / 5 + 32;
export const toMph = (ms) => ms * 2.236936;
const POINTS = ['north', 'northeast', 'east', 'southeast', 'south', 'southwest', 'west', 'northwest'];
export const point = (deg) => POINTS[Math.round((((deg % 360) + 360) % 360) / 45) % 8];

// --- Light ------------------------------------------------------------------------------

/** The sun's declination (radians) and the equation of time (minutes), from NOAA's solar calculator. */
export function sunAt(ms) {
  const T = (ms / DAY + 2440587.5 - 2451545) / 36525;
  const L = (280.46646 + T * (36000.76983 + T * .0003032)) * RAD, M = (357.52911 + T * (35999.05029 - .0001537 * T)) * RAD, e = .016708634 - T * .000042037;
  const C = (1.914602 - T * .004817) * Math.sin(M) + (.019993 - .000101 * T) * Math.sin(2 * M) + .000289 * Math.sin(3 * M);
  const omega = (125.04 - 1934.136 * T) * RAD, lon = L + (C - .00569 - .00478 * Math.sin(omega)) * RAD;
  const tilt = (23.439291 - .0130042 * T + .00256 * Math.cos(omega)) * RAD, y = Math.tan(tilt / 2) ** 2;
  const eq = y * Math.sin(2 * L) - 2 * e * Math.sin(M) + 4 * e * y * Math.sin(M) * Math.cos(2 * L) - .5 * y * y * Math.sin(4 * L) - 1.25 * e * e * Math.sin(2 * M);
  return { dec: Math.asin(Math.sin(tilt) * Math.sin(lon)), eq: 4 * eq / RAD };
}

/** "2026-12-31" in the place's own time zone. */
const localDate = (ms, tz) => new Date(ms).toLocaleDateString('en-CA', { timeZone: tz });

/**
 * One local day's light. First and last light are civil twilight, the sun 6° down, when you can
 * still see without a lamp under a clear sky. Times are null where the sun doesn't cross that
 * line that day; `up` and `light` then say which side of it the sun stays on.
 */
export function lightOn(date, lat, lon) {
  const noonAt = (t) => Date.parse(`${date}T00:00:00Z`) + (720 - 4 * lon - sunAt(t).eq) * 60e3;
  const noon = noonAt(noonAt(Date.parse(`${date}T12:00:00Z`)));
  const crossing = (altitude, side) => {
    let t = noon;
    for (let i = 0; i < 4; i++) {
      const { dec } = sunAt(t), cos = (Math.sin(altitude * RAD) - Math.sin(lat * RAD) * Math.sin(dec)) / (Math.cos(lat * RAD) * Math.cos(dec));
      if (Math.abs(cos) > 1) return null;
      t = noonAt(t) + side * Math.acos(cos) / RAD * 4 * 60e3;
    }
    return t;
  };
  const top = Math.asin(Math.sin(lat * RAD) * Math.sin(sunAt(noon).dec) + Math.cos(lat * RAD) * Math.cos(sunAt(noon).dec)) / RAD;
  return { date, noon, first: crossing(-6, -1), rise: crossing(-.833, -1), set: crossing(-.833, 1), last: crossing(-6, 1), up: top > -.833, light: top > -6 };
}

export const lightWeek = (now, tz, lat, lon, days = 7) =>
  Array.from({ length: days }, (_, i) => lightOn(new Date(Date.parse(`${localDate(now, tz)}T12:00:00Z`) + i * DAY).toISOString().slice(0, 10), lat, lon));

/** Is it light at `t`? `week` is from lightWeek. */
export function isLight(t, week) {
  const day = week.find((w) => Math.abs(t - w.noon) <= DAY / 2);
  if (!day) return false;
  return day.first == null ? day.light : t >= day.first && t <= day.last;
}

/** Mean lunar month from a known new moon; good to within about a day. */
export function moon(ms) {
  const MONTH = 29.530588853, age = (((ms - Date.UTC(2000, 0, 6, 18, 14)) / DAY) % MONTH + MONTH) % MONTH;
  const lit = Math.round((1 - Math.cos(2 * Math.PI * age / MONTH)) / 2 * 100), waxing = age < MONTH / 2;
  const name = lit <= 3 ? 'New moon' : lit >= 97 ? 'Full moon' : lit >= 45 && lit <= 55 ? (waxing ? 'First quarter moon' : 'Last quarter moon') : `${waxing ? 'Waxing' : 'Waning'} ${lit < 50 ? 'crescent' : 'gibbous'} moon`;
  return `${name}, ${lit}% lit`;
}

// --- Best window ------------------------------------------------------------------------

/** NWS's wind chill and heat index, in °F, or just the temperature between them. */
export function feelsLike(f, mph, humidity) {
  if (f <= 50 && mph > 3) return 35.74 + .6215 * f - 35.75 * mph ** .16 + .4275 * f * mph ** .16;
  if (f >= 80 && humidity != null) {
    const h = humidity;
    return Math.max(f, -42.379 + 2.04901523 * f + 10.14333127 * h - .22475541 * f * h - .00683783 * f * f - .05481717 * h * h + .00122874 * f * f * h + .00085282 * f * h * h - .00000199 * f * f * h * h);
  }
  return f;
}

/** Forecast hours in the units people here use. Hours without a temperature are left out. */
export const readHours = (hourly) => hourly.filter((h) => val(h.temperature) != null).map((h) => {
  const f = toF(val(h.temperature)), mph = toMph(val(h.windSpeed) ?? 0);
  return { start: Date.parse(h.start), end: Date.parse(h.end), f, dew: val(h.dewpoint) == null ? null : toF(val(h.dewpoint)), mph, from: val(h.windDirection), rain: val(h.precipChance) ?? 0, feels: feelsLike(f, mph, val(h.humidity)), storm: /thunder|t-storm/i.test(h.summary || ''), summary: h.summary };
});

/** How far each hour is from a fine day. Rough by design: it only has to put the hours in order. */
const penalties = (h) => ({
  thunderstorms: h.storm ? 60 : 0,
  rain: Math.max(0, h.rain - 10) * .8,
  cold: Math.max(0, 50 - h.feels),
  heat: Math.max(0, h.feels - 80) * 2,
  wind: Math.max(0, h.mph - 10) * 2.5,
});
const MIN_HOURS = 3, MAX_HOURS = 6;

/** The best 3 to 6 hours in a row, all in light, or null if there are none. */
export function bestWindow(hours, now, week) {
  let best = null;
  const ok = (h) => h.start >= now - HOUR / 2 && isLight(h.start, week) && isLight(h.end, week);
  for (let i = 0; i < hours.length; i++) {
    const run = [];
    for (const h of hours.slice(i, i + MAX_HOURS)) {
      if (!ok(h) || (run.length && run.at(-1).end !== h.start)) break;
      run.push(h);
      if (run.length < MIN_HOURS) continue;
      const lost = run.reduce((sum, x) => sum + Object.values(penalties(x)).reduce((a, b) => a + b, 0), 0) / run.length;
      const rank = lost - run.length * 1.5; // a slightly worse hour is worth having for a longer outing
      if (!best || rank < best.rank - 1e-9) best = { rank, lost, run: [...run] };
    }
  }
  if (!best) return null;
  const { run, lost } = best, span = (k) => { const v = run.map((h) => Math.round(h[k])); return [Math.min(...v), Math.max(...v)]; };
  const total = {};
  for (const h of run) for (const [k, p] of Object.entries(penalties(h))) total[k] = (total[k] || 0) + p;
  const [why, most] = Object.entries(total).sort((a, b) => b[1] - a[1])[0];
  // Averaged as arrows, so that north-northwest and north-northeast make north.
  const winds = run.filter((h) => h.from != null), sum = (fn) => winds.reduce((s, h) => s + h.mph * fn(h.from * RAD), 0);
  return {
    start: run[0].start, end: run.at(-1).end, f: span('f'), feels: span('feels'), rain: span('rain')[1], mph: span('mph')[1],
    from: winds.length ? (Math.atan2(sum(Math.sin), sum(Math.cos)) / RAD + 360) % 360 : null,
    verdict: run.some((h) => h.storm) || lost > 45 ? 'poor' : lost > 20 ? 'fair' : 'good',
    because: most / run.length > 8 ? why : null,
  };
}

// --- Compass ----------------------------------------------------------------------------

/** Degrees from true north to magnetic north, east positive, at sea level. */
export function declination(lat, lon, ms) {
  const years = 1970 + ms / DAY / 365.2425 - EPOCH, a = 6378.137, f = 1 / 298.257223563, e2 = f * (2 - f), phi = lat * RAD, lam = lon * RAD;
  // From map latitude to a point around the Earth's center.
  const N = a / Math.sqrt(1 - e2 * Math.sin(phi) ** 2), p = N * Math.cos(phi), z = N * (1 - e2) * Math.sin(phi);
  const r = Math.hypot(p, z), geo = Math.asin(z / r), ct = Math.sin(geo), st = Math.cos(geo);
  // Legendre functions (Schmidt's scaling) and their slopes, built up from the ones before.
  const P = [[1]], dP = [[0]];
  let X = 0, Y = 0, Z = 0;
  for (let i = 0; i < WMM.length; i += 6) {
    const [n, m, g0, h0, dg, dh] = WMM.slice(i, i + 6);
    P[n] ??= []; dP[n] ??= [];
    if (n === m) {
      const k = n === 1 ? 1 : Math.sqrt(1 - 1 / (2 * n));
      P[n][n] = k * st * P[n - 1][n - 1];
      dP[n][n] = k * (st * dP[n - 1][n - 1] + ct * P[n - 1][n - 1]);
    } else {
      const k = Math.sqrt((n - 1) ** 2 - m * m), d = Math.sqrt(n * n - m * m), two = (T) => (n - 2 >= m ? T[n - 2][m] : 0);
      P[n][m] = ((2 * n - 1) * ct * P[n - 1][m] - k * two(P)) / d;
      dP[n][m] = ((2 * n - 1) * (ct * dP[n - 1][m] - st * P[n - 1][m]) - k * two(dP)) / d;
    }
    const g = g0 + dg * years, h = h0 + dh * years, q = (6371.2 / r) ** (n + 2), along = g * Math.cos(m * lam) + h * Math.sin(m * lam);
    X += q * along * dP[n][m];
    Y += q * m * (g * Math.sin(m * lam) - h * Math.cos(m * lam)) * P[n][m] / st;
    Z -= q * (n + 1) * along * P[n][m];
  }
  const tilt = geo - phi;
  return Math.atan2(Y, X * Math.cos(tilt) - Z * Math.sin(tilt)) / RAD;
}

// --- Charts -----------------------------------------------------------------------------

/** Three rows on one clock: temperature, chance of rain, wind. Night is shaded and the best window outlined. */
export function drawHours(chart, hours, { tz, week, window: best, now }) {
  const W = chartWidth(chart, 300), H = 306, t0 = hours[0].start, t1 = hours.at(-1).end;
  const X = (t) => (t - t0) / (t1 - t0) * W, w = W / hours.length, time = (t, o = { hour: 'numeric' }) => format(t, tz, o);
  chart.setAttribute('viewBox', `0 0 ${W} ${H}`);
  chart.replaceChildren();
  const add = (tag, attrs, text) => chart.append(svg(tag, attrs, text));
  const nights = [];
  for (const h of hours) if (!isLight((h.start + h.end) / 2, week)) { if (nights.length && nights.at(-1)[1] === h.start) nights.at(-1)[1] = h.end; else nights.push([h.start, h.end]); }
  for (const [a, b] of nights) add('rect', { x: X(a), y: 0, width: X(b) - X(a), height: 278, fill: 'var(--night)' });
  if (best) add('rect', { x: X(best.start), y: 1, width: X(best.end) - X(best.start), height: 276, rx: 4, fill: 'var(--r)', 'fill-opacity': .14, stroke: 'var(--r)', 'stroke-width': 2 });

  const rows = [[24, 82, 'Temperature'], [124, 172, 'Chance of rain or snow'], [214, 262, 'Wind']];
  for (const [y, base, name] of rows) { add('text', { x: 6, y: y - 8, class: 'strong halo' }, name); add('line', { x1: 0, x2: W, y1: base, y2: base, stroke: 'var(--line)' }); }
  const line = (key, [top, base], lo, hi) => {
    const Y = (v) => base - (v - lo) / Math.max(hi - lo, 1) * (base - top - 8);
    add('path', { d: hours.map((h, i) => `${i ? 'L' : 'M'}${(X(h.start) + w / 2).toFixed(1)} ${Y(h[key]).toFixed(1)}`).join(''), fill: 'none', stroke: 'var(--ink)', 'stroke-width': 2.5, 'stroke-linejoin': 'round' });
    return Y;
  };
  const mark = (h, y, text) => { const x = X(h.start) + w / 2; add('text', { x, y, class: 'strong halo', 'text-anchor': x < 30 ? 'start' : x > W - 30 ? 'end' : 'middle' }, text); };
  const most = (key, sign = 1) => hours.reduce((a, b) => (sign * b[key] > sign * a[key] ? b : a));

  const hot = most('f'), cold = most('f', -1), T = line('f', [36, 74], cold.f, hot.f);
  mark(hot, T(hot.f) - 7, `${Math.round(hot.f)}°`);
  if (Math.round(hot.f) !== Math.round(cold.f)) mark(cold, T(cold.f) + 18, `${Math.round(cold.f)}°`);
  for (const h of hours) if (h.rain > 0) add('rect', { x: X(h.start) + 1, y: 172 - h.rain * .34, width: Math.max(1, w - 2), height: h.rain * .34, fill: 'var(--rain)' });
  const wet = most('rain');
  if (wet.rain > 0) mark(wet, 172 - wet.rain * .34 - 5, `${wet.rain}%`);
  const windy = most('mph'), G = line('mph', [220, 262], 0, Math.max(windy.mph, 15));
  mark(windy, G(windy.mph) - 7, `${Math.round(windy.mph)} mph`);
  hours.forEach((h, i) => { // arrows point the way the wind blows
    if (h.from == null || i % (W < 500 ? 4 : 3) !== 1) return;
    add('path', { d: 'M0 6V-6M-3.5 -2L0 -6L3.5 -2', transform: `translate(${X(h.start) + w / 2} 271) rotate(${h.from + 180}) scale(.8)`, fill: 'none', stroke: 'var(--soft)', 'stroke-width': 1.8 });
  });

  let last = -99;
  for (const h of hours) {
    const hour = Number(new Date(h.start).toLocaleTimeString('en-US', { timeZone: tz, hour: 'numeric', hourCycle: 'h23' }));
    if (hour % 6 || X(h.start) < 14 || X(h.start) > W - 22 || X(h.start) - last < 38) continue;
    last = X(h.start);
    add('line', { x1: last, x2: last, y1: 278, y2: 283, stroke: 'var(--soft)' });
    add('text', { x: last, y: 299, 'text-anchor': 'middle', class: hour ? '' : 'strong' }, hour ? time(h.start) : time(h.start, { weekday: 'short' }));
  }
  if (now > t0) add('line', { x1: X(now), x2: X(now), y1: 0, y2: 278, stroke: 'var(--ink)', 'stroke-dasharray': '2 3' });
  for (const h of hours) {
    const hit = svg('rect', { x: X(h.start), y: 0, width: w, height: 278, fill: 'transparent' });
    const wind = `${Math.round(h.mph)} mph${h.from == null ? '' : ` from the ${point(h.from)}`}`;
    onPoint(hit, (e) => showTip(e, `${time(h.start, { weekday: 'long', hour: 'numeric' })}\n${Math.round(h.f)}°${Math.abs(h.feels - h.f) >= 3 ? `, feels like ${Math.round(h.feels)}°` : ''}${h.summary ? `, ${h.summary.toLowerCase()}` : ''}\n${h.rain}% chance of rain or snow\nWind ${wind}`));
    chart.append(hit);
  }
  chart.setAttribute('aria-label', `The next ${hours.length} hours. Temperature ${Math.round(cold.f)}° to ${Math.round(hot.f)}°. Highest chance of rain or snow ${wet.rain}%. Strongest wind ${Math.round(windy.mph)} mph.`);
}

/** A compass rose with true north up, and the needle where a compass would point. */
export function drawCompass(chart, dec) {
  chart.setAttribute('viewBox', '0 0 180 196');
  chart.replaceChildren();
  const add = (tag, attrs, text) => chart.append(svg(tag, attrs, text));
  add('text', { x: 90, y: 13, 'text-anchor': 'middle', class: 'strong' }, 'True north');
  add('circle', { cx: 90, cy: 106, r: 84, fill: 'none', stroke: 'var(--soft)' });
  for (let d = 0; d < 360; d += 10) add('line', { x1: 90, x2: 90, y1: 22, y2: d % 90 ? (d % 30 ? 27 : 31) : 36, transform: `rotate(${d} 90 106)`, stroke: 'var(--soft)', 'stroke-width': d % 90 ? 1 : 2 });
  add('line', { x1: 90, x2: 90, y1: 106, y2: 24, stroke: 'var(--ink)', 'stroke-dasharray': '4 4', 'stroke-width': 1.5 });
  add('path', { d: 'M90 40L96 106H84Z', fill: 'var(--needle)', transform: `rotate(${dec} 90 106)` });
  add('path', { d: 'M90 172L96 106H84Z', fill: 'var(--soft)', transform: `rotate(${dec} 90 106)` });
  add('circle', { cx: 90, cy: 106, r: 4, fill: 'var(--ink)' });
  chart.setAttribute('aria-label', `A compass needle here points ${Math.abs(dec).toFixed(1)}° ${dec < 0 ? 'west' : 'east'} of true north.`);
}
