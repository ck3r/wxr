/*
 * Space weather, shared by the fm column (index.html) and /space (space.html).
 * NOAA's figures are for the whole planet; this works out what they mean for one place.
 * `space` is the body of /api/v1/space, and `d` the body of /api/v1/now.
 */
const RAD = Math.PI / 180, STORM_KP = 4.67; // NOAA rounds 4.67 up to Kp 5, a G1 storm

export const svg = (tag, attrs, text) => { const n = document.createElementNS('http://www.w3.org/2000/svg', tag); for (const k in attrs) n.setAttribute(k, attrs[k]); if (text != null) n.textContent = text; return n; };
export const format = (t, tz, o) => new Date(t).toLocaleString('en-US', { timeZone: tz, ...o });
export const dayTime = (t, tz) => format(t, tz, { weekday: 'long', hour: 'numeric', minute: '2-digit' }).replace(':00', '');

// --- Aurora -----------------------------------------------------------------------------

export const POLE = [80.8, -72.8]; // the 2025 geomagnetic pole

// How far south (in magnetic latitude) aurora has been seen at each Kp, 0 to 9. From 5 up
// these are set to fit the places NOAA's storm scale names (northern Michigan and Maine at 5,
// New York 6, Illinois 7, Alabama 8, Florida 9); below that, roughly where the aurora sits.
export const AURORA = [67, 65, 63, 61, 59, 55, 53, 48, 42, 37];

export const magneticLatitude = (lat, lon) =>
  Math.asin(Math.sin(lat * RAD) * Math.sin(POLE[0] * RAD) + Math.cos(lat * RAD) * Math.cos(POLE[0] * RAD) * Math.cos((lon - POLE[1]) * RAD)) / RAD;

/** The Kp it takes to see aurora from a place, or -1 if it's too far south. */
export const kpNeeded = ({ lat, lon }) => AURORA.findIndex((m) => m <= magneticLatitude(lat, lon));

/** The highest Kp forecast for the next 24 hours, counting only the dark ones if `d` is given. */
export function peakTonight(space, d) {
  const now = Date.now();
  const spans = d ? d.hourly.slice(0, 24).filter((h) => !h.isDaytime).map((h) => [Date.parse(h.start), Date.parse(h.end)]) : [[now, now + 24 * 36e5]];
  const kps = space.kpForecast.filter((k) => spans.some(([a, b]) => a < Date.parse(k.end) && b > Date.parse(k.start))).map((k) => k.kp);
  return kps.length ? Math.min(9, Math.round(Math.max(...kps))) : null;
}

export function auroraTonight(space, d) {
  const kp = peakTonight(space, d), need = kpNeeded(d.location);
  if (kp == null) return null;
  if (need < 0) return 'Too far south';
  return kp >= need ? 'Possible to the north, if skies are clear and dark' : `Not expected: Kp ${kp} forecast, needs about ${need}`;
}

// --- In words ---------------------------------------------------------------------------

const STORM = ['', 'Minor', 'Moderate', 'Strong', 'Severe', 'Extreme'];
/** NOAA's G scale: Kp 5 is G1, 8 up to 9- is G4, and only a full 9 is G5. */
const stormName = (kp) => STORM[kp >= 9 ? 5 : Math.min(4, Math.round(kp) - 4)];

/** What it's doing to radio now. `day` is true, false, or null if unknown. */
export function headline(space, day) {
  const { R = null, S = null, G = null } = space.scales || {};
  if (!space.scales) return { text: '', strong: false };
  if (R > 0 && day !== false) return { text: `A solar flare is weakening shortwave radio in daylight (R${R}, ${STORM[R].toLowerCase()}).`, strong: R >= 3 };
  if (G > 0) return { text: `${STORM[G]} magnetic storm (G${G}). Shortwave may fade, most of all on northern paths.`, strong: G >= 3 };
  if (R > 0) return { text: `A solar flare is weakening shortwave on the daylight side of Earth (R${R}). It's night here.`, strong: false };
  if (S > 0) return { text: `Solar radiation storm (S${S}). It affects shortwave near the poles.`, strong: false };
  return { text: 'Quiet. Nothing from the sun is disturbing radio right now.', strong: false };
}

/** The strongest storm still to come in the forecast, as a sentence. */
export function stormAhead(space, tz) {
  const ahead = space.kpForecast.filter((k) => Date.parse(k.start) > Date.now());
  if (!ahead.length) return '';
  const top = ahead.reduce((a, b) => (b.kp > a.kp ? b : a));
  return top.kp < STORM_KP ? 'No magnetic storms are forecast for the next 3 days.' : `${stormName(top.kp)} magnetic storm forecast for ${dayTime(top.start, tz)}.`;
}

// --- Tooltip ----------------------------------------------------------------------------

let tip;
export function showTip(e, text) {
  if (!tip) {
    tip = document.createElement('div');
    tip.style.cssText = 'position:fixed;pointer-events:none;z-index:5;padding:6px 10px;border:1px solid #b3bad8;border-radius:4px;background:#0b1116;color:#f1f3fb;font-size:14px;white-space:pre';
    tip.setAttribute('aria-hidden', 'true'); // the same figures are in the table and label
    document.body.append(tip);
    addEventListener('scroll', hideTip, { passive: true });
  }
  tip.hidden = false;
  tip.textContent = text;
  tip.style.left = `${Math.max(8, Math.min(e.clientX + 14, innerWidth - tip.offsetWidth - 8))}px`;
  tip.style.top = `${Math.max(8, e.clientY - tip.offsetHeight - 12)}px`;
}
export function hideTip() { if (tip) tip.hidden = true; }

/** Calls `move` under a mouse or a finger, and `leave` after. A tapped tip stays until the next touch. */
export function onPoint(node, move, leave = () => {}) {
  node.addEventListener('pointerdown', move);
  node.addEventListener('pointermove', move);
  node.addEventListener('pointerleave', (e) => { if (e.pointerType !== 'touch') { hideTip(); leave(); } });
}

// --- Kp bars ----------------------------------------------------------------------------

/** The last day and the next three, with the Kp it takes to see aurora from `place`. Needs --fm, --storm, --r. */
export function drawKp(chart, table, space, { tz, place }) {
  const now = Date.now();
  const steps = [...(space.kpPast || []), ...space.kpForecast].map((k) => ({ kp: k.kp, start: Date.parse(k.start), end: Date.parse(k.end) }));
  chart.toggleAttribute('hidden', !steps.length);
  if (!steps.length) return false;
  const W = 360, L = 18, B = 160, T = 14, w = (W - L) / steps.length;
  const X = (i) => L + i * w, Y = (k) => B - k / 9 * (B - T);
  const kind = (k) => (k.end <= now ? 'measured' : k.start <= now ? 'so far' : 'forecast');
  const name = (kp) => String(Math.round(kp * 10) / 10);
  chart.setAttribute('viewBox', `0 0 ${W} 186`);
  chart.replaceChildren();
  const add = (tag, attrs, text) => chart.append(svg(tag, attrs, text));

  for (const k of [0, 5, 9]) {
    add('line', { x1: L, x2: W, y1: Y(k), y2: Y(k), stroke: k ? 'var(--line)' : 'var(--soft)' });
    add('text', { x: L - 6, y: Y(k) + 5, 'text-anchor': 'end' }, k);
  }
  let day = '';
  steps.forEach((k, i) => {
    const past = k.start <= now, storm = k.kp >= STORM_KP, color = storm ? 'var(--storm)' : 'var(--fm)';
    const h = Math.max(2, B - Y(k.kp)), bw = w - 2, r = Math.min(2, h);
    add('path', { d: `M${X(i) + 1} ${B}v${r - h}q0 ${-r} ${r} ${-r}h${bw - 2 * r}q${r} 0 ${r} ${r}v${h - r}z`, fill: color, 'fill-opacity': past ? 1 : storm ? .5 : .16, stroke: color, 'stroke-width': past ? 0 : 1.2 });
    const today = format(k.start, tz, { weekday: 'short' });
    if (i && today !== day && X(i) < W - 26) {
      add('text', { x: X(i), y: 181 }, today);
      add('line', { x1: X(i), x2: X(i), y1: B, y2: B + 6, stroke: 'var(--soft)' });
    }
    day = today;
  });

  const at = steps.findIndex((k) => k.end > now);
  if (at >= 0) {
    const x = X(at) + Math.max(0, Math.min(1, (now - steps[at].start) / (steps[at].end - steps[at].start))) * w;
    add('line', { x1: x, x2: x, y1: T, y2: B, stroke: 'var(--ink)' });
    add('text', { x, y: T - 4, class: 'strong', 'text-anchor': 'middle' }, 'Now');
  }
  const need = place ? kpNeeded(place) : -1;
  if (need >= 0) {
    // For the far north the line is down among the bars, so its label goes above them.
    const label = Math.max(need, 6);
    add('line', { x1: L, x2: W, y1: Y(need), y2: Y(need), stroke: 'var(--r)', 'stroke-width': 2, 'stroke-dasharray': '6 4' });
    if (need < label) add('line', { x1: W - 1, x2: W - 1, y1: Y(label), y2: Y(need), stroke: 'var(--r)' });
    add('text', { x: W, y: Y(label) - 6, class: 'strong halo', 'text-anchor': 'end' }, `Aurora here: Kp ${need}`);
  }
  steps.forEach((k, i) => {
    const hit = svg('rect', { x: X(i), y: T, width: w, height: B - T, fill: 'transparent' });
    onPoint(hit, (e) => showTip(e, `Kp ${name(k.kp)}, ${kind(k)}\n${format(k.start, tz, { weekday: 'short', hour: 'numeric' })} to ${format(k.end, tz, { hour: 'numeric' })}`));
    chart.append(hit);
  });

  const top = steps.filter((k) => k.end > now).reduce((a, b) => (b.kp > a.kp ? b : a));
  chart.setAttribute('aria-label', `Magnetic activity (Kp) for the past day and the next three. Highest from now on: ${name(top.kp)}, ${dayTime(top.start, tz)}.${need >= 0 ? ` Aurora here takes about ${need}.` : ''}`);
  const cells = (tag, texts) => { const tr = document.createElement('tr'); tr.append(...texts.map((t) => Object.assign(document.createElement(tag), { textContent: t }))); return tr; };
  table.replaceChildren(cells('th', ['From', '', 'Kp']), ...steps.map((k) => cells('td', [format(k.start, tz, { weekday: 'short', hour: 'numeric' }), kind(k), name(k.kp)])));
  return true;
}

// --- X-rays -----------------------------------------------------------------------------

/** 0.0000012 W/m² → "C1.2" */
export function flareClass(flux) {
  const i = Math.max(0, Math.min(4, Math.floor(Math.log10(flux) + 1e-9) + 8));
  return 'ABCMX'[i] + (flux / 10 ** (i - 8)).toFixed(1);
}

/** NOAA's xrays.json → [[time, flux], ...], only the band flares are rated by. */
export const readXrays = (json) => json.filter((p) => p.energy === '0.1-0.8nm' && p.flux > 0).map((p) => [Date.parse(p.time_tag), p.flux]);

export function drawXrays(chart, points, tz) {
  const L = 26, W = 400, T = 8, B = 184, t0 = points[0][0], t1 = points.at(-1)[0];
  const X = (t) => L + (t - t0) / (t1 - t0) * (W - L);
  const Y = (f) => Math.max(T, Math.min(B, B - (Math.log10(f) + 8) / 5 * (B - T)));
  const time = (t, o = { hour: 'numeric', minute: '2-digit' }) => format(t, tz, o);
  chart.setAttribute('viewBox', `0 0 ${W} 210`);
  chart.replaceChildren();
  const add = (tag, attrs, text) => chart.append(svg(tag, attrs, text));
  [...'ABCMX'].forEach((c, i) => {
    const y = B - i / 5 * (B - T);
    add('line', { x1: L, x2: W, y1: y, y2: y, stroke: i ? 'var(--line)' : 'var(--soft)' });
    add('text', { x: L - 10, y: y - (B - T) / 10 + 5, 'text-anchor': 'end' }, c);
  });
  // Satellites miss a while now and then; leave a gap instead of drawing across it.
  add('path', { d: points.map(([t, f], i) => `${i && t - points[i - 1][0] < 10 * 60e3 ? 'L' : 'M'}${X(t).toFixed(1)} ${Y(f).toFixed(1)}`).join(''), fill: 'none', stroke: 'var(--fm)', 'stroke-width': 2, 'stroke-linejoin': 'round' });
  for (let t = Math.ceil(t0 / 72e5) * 72e5; t < t1 - 45e5; t += 72e5) if (X(t) > L + 8) add('text', { x: X(t), y: 204, 'text-anchor': 'middle' }, time(t, { hour: 'numeric' }));
  add('text', { x: W, y: 204, 'text-anchor': 'end', class: 'strong' }, Date.now() - t1 < 20 * 60e3 ? 'Now' : time(t1));
  const top = points.reduce((a, b) => (b[1] > a[1] ? b : a)), right = X(top[0]) > 320;
  add('circle', { cx: X(top[0]), cy: Y(top[1]), r: 4, fill: 'var(--fm)', stroke: 'var(--sky)', 'stroke-width': 2 });
  add('text', { x: X(top[0]) + (right ? -8 : 8), y: Math.max(18, Y(top[1]) - 8), class: 'strong halo', 'text-anchor': right ? 'end' : 'start' }, `Peak ${flareClass(top[1])}`);
  const cursor = svg('line', { y1: T, y2: B, stroke: 'var(--ink)', visibility: 'hidden' });
  const hit = svg('rect', { x: L, y: T, width: W - L, height: B - T, fill: 'transparent', style: 'touch-action: pan-y' });
  onPoint(hit, (e) => {
    const box = hit.getBoundingClientRect(), t = t0 + (e.clientX - box.left) / box.width * (t1 - t0);
    const p = points.reduce((a, b) => (Math.abs(b[0] - t) < Math.abs(a[0] - t) ? b : a));
    cursor.setAttribute('x1', X(p[0])); cursor.setAttribute('x2', X(p[0])); cursor.setAttribute('visibility', 'visible');
    showTip(e, `${flareClass(p[1])}\n${time(p[0])}`);
  }, () => cursor.setAttribute('visibility', 'hidden'));
  chart.append(cursor, hit);
  chart.setAttribute('aria-label', `X-ray level from the sun, ${time(t0)} to ${time(t1)}. Highest ${flareClass(top[1])} at ${time(top[0])}, latest ${flareClass(points.at(-1)[1])}.`);
}

// --- Globe ------------------------------------------------------------------------------

/** NOAA's aurora.json → { time, cells: [[lon, lat, strength], ...] }, thinned to what the globe draws. */
export const readAurora = (json) => ({
  time: Date.parse(json['Forecast Time']),
  cells: json.coordinates.filter(([lon, lat, v]) => lat >= 40 && lat < 90 && lon % 2 === 0 && v >= 2),
});

/** Looking down on the north. `aurora`, `kp` (tonight's peak) and `place` can each be missing. */
export function drawGlobe(canvas, { land, aurora, kp, place }) {
  const size = canvas.clientWidth, scale = devicePixelRatio || 1;
  if (!size) return;
  canvas.width = canvas.height = Math.round(size * scale);
  const g = canvas.getContext('2d');
  g.scale(scale, scale);
  const m = size / 2, radius = m - 3, lat0 = 62 * RAD, lon0 = (place ? place.lon : -95) * RAD;
  const at = (lat, lon) => {
    const a = lat * RAD, l = lon * RAD - lon0;
    return [m + radius * Math.cos(a) * Math.sin(l), m - radius * (Math.cos(lat0) * Math.sin(a) - Math.sin(lat0) * Math.cos(a) * Math.cos(l)), Math.sin(lat0) * Math.sin(a) + Math.cos(lat0) * Math.cos(a) * Math.cos(l)];
  };
  const cell = (lat, lon, dLat, dLon, fill) => {
    const p = [at(lat, lon), at(lat, lon + dLon), at(lat + dLat, lon + dLon), at(lat + dLat, lon)];
    if (p.some((q) => q[2] < 0)) return; // around the far side
    g.fillStyle = fill; g.beginPath(); p.forEach((q, i) => g[i ? 'lineTo' : 'moveTo'](q[0], q[1])); g.fill();
  };
  const line = (points, style, width, dash = []) => {
    g.strokeStyle = style; g.lineWidth = width; g.setLineDash(dash); g.beginPath();
    let on = false;
    for (const [lat, lon] of points) { const p = at(lat, lon); if (p[2] < 0) { on = false; continue; } g[on ? 'lineTo' : 'moveTo'](p[0], p[1]); on = true; }
    g.stroke(); g.setLineDash([]);
  };
  const range = (a, b, step) => Array.from({ length: Math.round((b - a) / step) + 1 }, (_, i) => a + i * step);

  g.save(); g.beginPath(); g.arc(m, m, radius, 0, 7); g.clip();
  g.fillStyle = '#0b1220'; g.fillRect(0, 0, size, size);

  // Daylight. Where the sun is overhead, good to a few degrees.
  const now = Date.now(), day = (now - Date.UTC(new Date(now).getUTCFullYear(), 0, 1)) / 864e5;
  const sunLat = -23.44 * Math.cos(2 * Math.PI * (day + 10) / 365.25) * RAD, sunLon = 180 - (now % 864e5) / 864e5 * 360;
  for (let lat = -30; lat < 90; lat += 2) for (let lon = -180; lon < 180; lon += 3) {
    const a = (lat + 1) * RAD, up = Math.sin(a) * Math.sin(sunLat) + Math.cos(a) * Math.cos(sunLat) * Math.cos((lon + 1.5 - sunLon) * RAD);
    // Solid colors, because see-through cells would show streaks where they overlap.
    const mix = Math.min(1, (up + .1) / .3) * .42;
    if (mix > 0) cell(lat, lon, 2.2, 3.3, `rgb(${[[11, 96], [18, 130], [32, 190]].map(([dark, lit]) => Math.round(dark + (lit - dark) * mix)).join()})`);
  }

  for (const lat of [30, 60]) line(range(-180, 180, 3).map((lon) => [lat, lon]), '#ffffff1c', 1);
  for (let lon = -180; lon < 180; lon += 30) line(range(0, 88, 4).map((lat) => [lat, lon]), '#ffffff1c', 1);

  g.fillStyle = '#c3cbe6';
  for (let i = 0; i < (land || []).length; i += 2) { const p = at(land[i], land[i + 1]); if (p[2] > 0) { g.globalAlpha = .3 + .4 * p[2]; g.fillRect(p[0] - .8, p[1] - .8, 1.6, 1.6); } }
  g.globalAlpha = 1;

  for (const [lon, lat, v] of aurora ? aurora.cells : []) cell(lat, lon, 1.05, 2.1, `rgba(127,224,176,${Math.min(.9, v / 45)})`);

  if (kp != null) { // everywhere at the same magnetic latitude: a circle around the magnetic pole
    const a = (90 - AURORA[kp]) * RAD, p = POLE[0] * RAD;
    line(range(0, 360, 3).map((deg) => {
      const b = deg * RAD, lat = Math.asin(Math.sin(p) * Math.cos(a) + Math.cos(p) * Math.sin(a) * Math.cos(b));
      return [lat / RAD, POLE[1] + Math.atan2(Math.sin(b) * Math.sin(a) * Math.cos(p), Math.cos(a) - Math.sin(p) * Math.sin(lat)) / RAD];
    }), '#ffb65c', 2, [7, 5]);
  }
  if (place) {
    const [x, y] = at(place.lat, place.lon), name = place.name || 'You are here';
    g.fillStyle = '#0b1116'; g.strokeStyle = '#fff'; g.lineWidth = 3; g.beginPath(); g.arc(x, y, 6, 0, 7); g.fill(); g.stroke();
    g.font = `15px ${getComputedStyle(canvas).fontFamily}`; g.textBaseline = 'middle'; g.lineWidth = 4; g.strokeStyle = '#0b1220'; g.fillStyle = '#fff';
    g.strokeText(name, x + 13, y); g.fillText(name, x + 13, y);
  }
  g.restore();
  g.strokeStyle = '#7fe0b0'; g.lineWidth = 2; g.beginPath(); g.arc(m, m, radius, 0, 7); g.stroke();
}
