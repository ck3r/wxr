/*
 * The sky instrument: a dial of the sun, the moon and the next 24 hours of weather, and the chain
 * of causes that ends in fog, frost or dew. Worked out in the browser from /api/v1/now.
 */
import { feelsLike, lightOn, lightWeek, readHours, sunAt } from './field.js';
import { format, svg } from './page.js';

const RAD = Math.PI / 180, MIN = 60e3, HOUR = 36e5, DAY = 24 * HOUR, TURN = 2 * Math.PI;
const rev = (x) => ((x % 360) + 360) % 360;
const sind = (x) => Math.sin(x * RAD), cosd = (x) => Math.cos(x * RAD);
const mean = (list) => list.reduce((a, b) => a + b, 0) / list.length;
const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));

// --- Sun and moon -------------------------------------------------------------------------

/** Altitude and bearing in radians, from the hour angle and declination. */
function altAz(H, dec, lat) {
  const phi = lat * RAD;
  return {
    alt: Math.asin(clamp(Math.sin(phi) * Math.sin(dec) + Math.cos(phi) * Math.cos(dec) * Math.cos(H), -1, 1)),
    az: Math.atan2(Math.sin(H), Math.cos(H) * Math.sin(phi) - Math.tan(dec) * Math.cos(phi)) + Math.PI,
    H, dec,
  };
}

export function sun(ms, lat, lon) {
  const { dec, eq } = sunAt(ms), minutes = (ms % DAY) / MIN;
  return altAz((rev((minutes + eq + 4 * lon) / 4) - 180) * RAD, dec, lat);
}

/** Low-precision lunar theory (Schlyter, Meeus): good to a few tenths of a degree, as seen from the place. */
export function moon(ms, lat, lon) {
  const d = ms / DAY + 2440587.5 - 2451543.5;
  const N = rev(125.1228 - .0529538083 * d), inc = 5.1454, w = rev(318.0634 + .1643573223 * d), a = 60.2666, e = .0549, M = rev(115.3654 + 13.0649929509 * d);
  const ws = 282.9404 + 4.70935e-5 * d, Ms = rev(356.047 + .9856002585 * d), ecl = 23.4393 - 3.563e-7 * d;
  let E = M + (e / RAD) * sind(M) * (1 + e * cosd(M));
  for (let k = 0; k < 5; k++) E -= (E - (e / RAD) * sind(E) - M) / (1 - e * cosd(E));
  const xv = a * (cosd(E) - e), yv = a * Math.sqrt(1 - e * e) * sind(E), v = Math.atan2(yv, xv) / RAD;
  let r = Math.hypot(xv, yv);
  const xh = r * (cosd(N) * cosd(v + w) - sind(N) * sind(v + w) * cosd(inc)), yh = r * (sind(N) * cosd(v + w) + cosd(N) * sind(v + w) * cosd(inc)), zh = r * sind(v + w) * sind(inc);
  let l = Math.atan2(yh, xh) / RAD, b = Math.atan2(zh, Math.hypot(xh, yh)) / RAD;
  const Ls = rev(Ms + ws), Lm = rev(M + w + N), D = rev(Lm - Ls), F = rev(Lm - N);
  l += -1.274 * sind(M - 2 * D) + .658 * sind(2 * D) - .186 * sind(Ms) - .059 * sind(2 * M - 2 * D) - .057 * sind(M - 2 * D + Ms) + .053 * sind(M + 2 * D)
    + .046 * sind(2 * D - Ms) + .041 * sind(M - Ms) - .035 * sind(D) - .031 * sind(M + Ms) - .015 * sind(2 * F - 2 * D) + .011 * sind(M - 4 * D);
  b += -.173 * sind(F - 2 * D) - .055 * sind(M - F - 2 * D) - .046 * sind(M + F - 2 * D) + .033 * sind(F + 2 * D) + .017 * sind(2 * M + F);
  r += -.58 * cosd(M - 2 * D) - .46 * cosd(2 * D);
  const xe = cosd(l) * cosd(b), ye = sind(l) * cosd(b), ze = sind(b), yq = ye * cosd(ecl) - ze * sind(ecl), zq = ye * sind(ecl) + ze * cosd(ecl);
  const ra = Math.atan2(yq, xe) / RAD, dec = Math.atan2(zq, Math.hypot(xe, yq)), hours = (ms % DAY) / HOUR;
  const pos = altAz((rev(Ls + 180 + hours * 15 + lon - ra + 180) - 180) * RAD, dec, lat);
  pos.alt -= Math.asin(1 / r) * Math.cos(pos.alt); // seen from the ground, not the Earth's center
  const Es = Ms + (.016709 / RAD) * sind(Ms) * (1 + .016709 * cosd(Ms));
  const sunLon = rev(Math.atan2(Math.sqrt(1 - .016709 ** 2) * sind(Es), cosd(Es) - .016709) / RAD + ws), phase = rev(l - sunLon) / 360;
  return {
    ...pos, phase, lit: (1 - cosd(l - sunLon) * cosd(b)) / 2, // phase: 0 new, .5 full
    name: ['New moon', 'Waxing crescent moon', 'First quarter moon', 'Waxing gibbous moon', 'Full moon', 'Waning gibbous moon', 'Last quarter moon', 'Waning crescent moon'][Math.round(phase * 8) % 8],
  };
}

/** The solar day around the noon nearest `ms`: light times, and the moon's rise and set. */
export function dayAround(ms, tz, lat, lon) {
  const days = lightWeek(ms - DAY, tz, lat, lon, 3), day = days.reduce((a, b) => (Math.abs(b.noon - ms) < Math.abs(a.noon - ms) ? b : a));
  const from = day.noon - DAY / 2, path = [];
  for (let t = from; t <= from + DAY; t += 4 * MIN) { const s = sun(t, lat, lon); path.push({ t, alt: s.alt / RAD, az: s.az }); }
  let moonrise = null, moonset = null, was = moon(from, lat, lon).alt / RAD;
  for (let t = from + 5 * MIN; t <= from + DAY; t += 5 * MIN) {
    const m = moon(t, lat, lon), is = m.alt / RAD;
    if (!moonrise && was < -.833 && is >= -.833) moonrise = { t, az: m.az };
    if (!moonset && was >= -.833 && is < -.833) moonset = { t, az: m.az };
    was = is;
  }
  return { ...day, path, moonrise, moonset };
}

// --- Weather ------------------------------------------------------------------------------

/** How much sky the clouds cover, 0 to 1, from NWS's words. Null where the words don't say. */
export function cloudOf(summary) {
  const s = (summary || '').toLowerCase();
  if (/rain|snow|shower|storm|drizzle|sleet|flurr|ice|wintry/.test(s)) return .9;
  if (/mostly (sunny|clear)/.test(s)) return .2;
  if (/partly/.test(s)) return .45;
  if (/mostly cloudy/.test(s)) return .75;
  if (/cloudy|overcast/.test(s)) return 1;
  if (/sunny|clear|fair/.test(s)) return 0;
  return null;
}

/** readHours() with a cloud figure for every hour: an hour whose words don't say takes the nearest one's. */
export function readSky(hourly) {
  const hours = readHours(hourly), said = hours.map((h) => cloudOf(h.summary));
  return hours.map((h, i) => {
    let cloud = said[i];
    for (let k = 1; cloud == null && k < hours.length; k++) cloud = said[i - k] ?? said[i + k] ?? null;
    return { ...h, cloud };
  });
}

/** The forecast at any minute, drawn straight between the hours. Null outside them. */
export function at(hours, ms) {
  const i = hours.findIndex((h) => ms >= h.start && ms < h.end);
  if (i < 0) return null;
  const a = hours[i], b = hours[i + 1]?.start === a.end ? hours[i + 1] : a, k = (ms - a.start) / (a.end - a.start);
  const mix = (key) => (a[key] == null || b[key] == null ? a[key] : a[key] + (b[key] - a[key]) * k);
  const turn = a.from == null || b.from == null ? 0 : ((b.from - a.from + 540) % 360) - 180;
  return { ...a, f: mix('f'), dew: mix('dew'), mph: mix('mph'), feels: mix('feels'), from: a.from == null ? null : rev(a.from + turn * k) };
}

// --- Why: fog, frost and dew --------------------------------------------------------------

/**
 * How much colder the ground gets than the air at head height on a night like this, in °F.
 * A rule of thumb: about 7° under a clear, still sky, and nothing under thick cloud or in wind.
 */
export const groundDrop = (cloud, mph) => 7 * clamp(1 - (cloud ?? .5), 0, 1) * clamp((10 - mph) / 7, 0, 1);

/** The nights in the forecast, each with its hours. A night that has begun keeps the hours left. */
export function nights(hours, tz, lat, lon) {
  if (!hours.length) return [];
  const days = lightWeek(hours[0].start - DAY, tz, lat, lon, 5), out = [];
  for (let i = 0; i < days.length - 1; i++) {
    const set = days[i].set, rise = days[i + 1].rise;
    if (set == null || rise == null) continue;
    const own = hours.filter((h) => h.end > set && h.start < rise);
    // Half a night can't tell you how it ends.
    if (own.length && own.at(-1).end >= rise) out.push({ set, rise, hours: own });
  }
  return out;
}

/**
 * The chain for one night: sunset, sky, air, ground, and how it ends. Each link `holds` (true),
 * doesn't (false), or half does (null). `ends` is fog, frost, dew, or none.
 */
export function chain({ set, rise, hours }) {
  const known = hours.filter((h) => h.dew != null);
  if (!known.length) return null;
  // The hour when the ground comes closest to the dew point, or furthest past it.
  const rated = known.map((h) => {
    const i = hours.indexOf(h), before = hours.slice(Math.max(0, i - 3), i + 1); // the ground answers to the last few hours
    const cloud = mean(before.map((x) => x.cloud ?? .5)), mph = mean(before.map((x) => x.mph));
    return { h, cloud, mph, ground: h.f - groundDrop(cloud, mph) };
  });
  const isDamp = (r) => Math.round(r.ground) <= Math.round(r.h.dew);
  // Damp air alone doesn't make dew. An hour with a whole chain behind it comes first.
  const whole = rated.filter((r) => isDamp(r) && r.cloud < .7 && r.mph < 9);
  const key = (whole.length ? whole : rated).reduce((a, b) => (b.ground - b.h.dew < a.ground - a.h.dew - .01 ? b : a));
  const wet = hours.some((x) => x.rain >= 50);
  // Fog needs the air itself, not only the ground, to cool to its dew point.
  const misty = whole.find((r) => r.h.f - r.h.dew <= 2.5 && r.mph <= 7);
  const said = (word) => hours.find((x) => word.test(x.summary || ''));
  const saidFog = said(/fog/i), saidFrost = said(/frost/i);
  const ends = saidFog ? 'fog' : saidFrost ? 'frost' : misty ? 'fog' : whole.length ? (Math.round(key.ground) <= 32 ? 'frost' : 'dew') : 'none';
  // Every figure is for the hour the chain points at, so that it matches the dial there.
  const hour = (ends === 'fog' && saidFog) || (ends === 'frost' && saidFrost), at = (hour ? rated.find((r) => r.h === hour) : ends === 'fog' ? misty : null) ?? key;
  const { h, cloud, mph, ground } = at, damp = isDamp(at);
  const sky = cloud <= .35 ? true : cloud >= .7 ? false : null, air = mph <= 5 ? true : mph >= 9 ? false : null;
  return { set, rise, sky, air, damp, wet, cloud, mph, ground, f: h.f, dew: h.dew, ends, nws: !!(ends === 'fog' ? saidFog : ends === 'frost' && saidFrost), t: Math.max(h.start, set), coldest: Math.min(...rated.map((r) => r.ground)), low: Math.min(...hours.map((x) => x.f)) };
}

/** The chain in words: [what happens, the figures behind it, does it hold]. */
export function chainWords(c, tz) {
  const time = (t) => format(t, tz, { hour: 'numeric', minute: '2-digit' }).replace(':00', ''), deg = (x) => `${Math.round(x)}°`;
  const long = Math.round((c.rise - c.set) / MIN), mph = Math.round(c.mph), wind = mph < 1 ? 'No wind' : `Wind about ${mph} mph`;
  const links = [
    ['The sun sets', `${time(c.set)}. No sunlight for ${Math.floor(long / 60)} h ${long % 60} min.`, true],
    c.sky ? ['The sky is clear, so heat escapes', 'The ground loses its warmth straight to space.', true]
      : c.sky === false ? ['Clouds hold the heat in', 'They send back most of the warmth that the ground gives off.', false]
        : ['Some cloud, so some heat escapes', 'The ground cools, but slower than under a clear sky.', null],
    c.air ? ['The air is still', `${wind}. Cold air stays where it forms, against the ground.`, true]
      : c.air === false ? ['Wind stirs the air', `${wind}. It keeps mixing in warmer air from above.`, false]
        : ['A light wind stirs the air', `${wind}. It takes the edge off the cold at the ground.`, null],
    [c.damp ? (c.f - c.ground < 2 ? 'The air is already close to its dew point' : 'The ground cools to the dew point') : 'The ground stays above the dew point',
      `Ground near ${deg(c.ground)}, air ${deg(c.f)}, dew point ${deg(c.dew)}. ${c.damp ? (c.f - c.ground < 2 ? 'It wouldn’t take much cooling.' : 'The air touching it can’t hold all its water.') : 'The air can still hold its water.'}`, c.damp],
  ];
  const when = time(c.t), clearNight = c.sky !== false && c.air !== false && c.damp;
  const end = c.ends === 'fog' ? (c.nws ? [`NWS forecasts fog, from about ${when}`, clearNight ? 'The air cools until its water turns to droplets.' : 'It isn’t the clear, still night kind. Damp air moving in, rain or low cloud can make fog too.'] : [`Fog could form, around ${when}`, 'The air itself cools almost to its dew point, so its water can turn to droplets. NWS’s forecast doesn’t mention fog.'])
    : c.ends === 'frost' ? [c.nws ? `NWS forecasts frost, from about ${when}` : `Frost could form, around ${when}`, `The water freezes onto grass and glass${c.f > 32 ? `, though the air stays above freezing at ${deg(c.f)}` : ''}.`]
      : c.ends === 'dew' ? [`Dew could form, around ${when}`, 'Water collects on grass and glass.']
        : c.damp ? ['Damp, but no fog, frost or dew expected', `${c.sky === false ? 'The clouds keep' : 'The wind keeps'} the ground from cooling enough.`]
        : c.low <= 32 ? ['Freezing, but too dry for frost', `The air gets down to ${deg(c.low)}. Plants and pipes can still freeze.`]
          : ['No fog, frost or dew expected', c.sky === false ? 'The chain breaks at the clouds.' : c.air === false ? 'The chain breaks at the wind.' : 'The air is too dry.'];
  if (c.ends === 'fog' && clearNight && Math.round(c.coldest) <= 32) end[1] += ' The ground drops below freezing, so look for frost too.';
  if (c.wet) end[1] += ' Rain or snow is likely that night, which wets everything anyway.';
  return { links, end, happens: c.ends !== 'none' };
}

// --- The dial -----------------------------------------------------------------------------

const C = { grey: '#737373', light: '#D9D9D9', blue: '#0088FF', gold: '#FFD700', sun: '#FFCC00', ink: '#2f2f2f', dew: '#00C0E8' };
// From the inside out. Here: temperature and dew point. Where: the sky. When: the 24-hour rings.
const R = { core: 62, here: 120, moonTrack: 160, moon: 20, moonBand: 196, hourNum: 236, sunTrack: 214, sun: 30, scaleIn: 266, scaleOut: 290, rim: 300, w0: 314, tempIn: 318, tempOut: 336, rainIn: 341, rainOut: 367, wind: 390, lightIn: 412, lightOut: 420, hour: 446 };
const SIZE = 482;
const n1 = (x) => x.toFixed(1);
const path = (pts, close = true) => `M${pts.map((p) => `${n1(p[0])},${n1(p[1])}`).join('L')}${close ? 'Z' : ''}`;
const rgb = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
const blend = (a, b, t) => { const A = rgb(a), B = rgb(b), k = clamp(t, 0, 1); return `rgb(${A.map((v, i) => Math.round(v + (B[i] - v) * k)).join(',')})`; };
/** Blue hour and golden hour by the sun's altitude, between the colors for night and day. */
function lightColor(alt, night = C.grey, day = C.grey) {
  const keys = [[-9, night], [-6, C.blue], [-4.5, C.blue], [-1.5, C.gold], [3.5, C.gold], [6.5, day]];
  if (alt <= -9) return night;
  const i = keys.findIndex(([a]) => alt <= a);
  return i < 0 ? day : blend(keys[i - 1][1], keys[i][1], (alt - keys[i - 1][0]) / (keys[i][0] - keys[i - 1][0]));
}

/**
 * Draws into `chart`. Call set() when the data or a switch changes, and draw(ms) for a moment.
 * `clockwise` looks down at a sundial; otherwise you lie on your back, head to the south.
 */
export function makeDial(chart, onDrag) {
  chart.setAttribute('viewBox', `${-SIZE} ${-SIZE} ${2 * SIZE} ${2 * SIZE}`);
  const still = svg('g', {}), moving = svg('g', {}), hit = svg('g', {});
  const defs = svg('defs', {});
  const gradient = (tag, id, attrs, stops) => { const g = svg(tag, { id, ...attrs }); g.append(...stops.map(([offset, color, opacity = 1]) => svg('stop', { offset, 'stop-color': color, 'stop-opacity': opacity }))); defs.append(g); };
  gradient('linearGradient', 'face', { x1: -206, y1: -186, x2: 206, y2: 194, gradientUnits: 'userSpaceOnUse' }, [[0, C.light], [.764, C.grey]]);
  gradient('linearGradient', 'moon-band', { gradientTransform: 'rotate(42.39 .5 .5)' }, [[.447, C.grey], [1, C.light]]);
  gradient('linearGradient', 'here', { gradientTransform: 'rotate(-120 .5 .5)' }, [[.447, '#4c4c4c'], [1, '#8a8a8a']]);
  gradient('linearGradient', 'temp', { x1: 0, y1: 0, x2: 0, y2: 1 }, [[.12, '#d40000'], [1, '#0000d4']]);
  gradient('radialGradient', 'sun-glow', {}, [[0, C.sun, .5], [1, C.sun, 0]]);
  chart.replaceChildren(defs, still, moving, hit);

  let o = null, day = null, page = -1, scale = 1, seasons = [], clockFormat;
  const P = (az, r) => [r * Math.sin(az), (o.clockwise ? -1 : 1) * r * Math.cos(az)];
  const put = (to, tag, attrs, text) => { const e = svg(tag, attrs, text); to.append(e); return e; };
  const font = (size) => Math.max(size, 11 / scale); // never under 11 px on a phone
  const sector = (a, b, r1, r2) => {
    const n = Math.max(2, Math.ceil((b - a) / (1.5 * RAD))), pts = [];
    for (let i = 0; i <= n; i++) pts.push(P(a + (b - a) * i / n, r2));
    for (let i = n; i >= 0; i--) pts.push(P(a + (b - a) * i / n, r1));
    return path(pts);
  };
  const spoke = (to, az, r1, r2, attrs) => { const [x1, y1] = P(az, r1), [x2, y2] = P(az, r2); return put(to, 'line', { x1: n1(x1), y1: n1(y1), x2: n1(x2), y2: n1(y2), ...attrs }); };
  const label = (to, az, r, text, size, attrs) => { const [x, y] = P(az, r), s = font(size); return put(to, 'text', { x: n1(x), y: n1(y + s * .36), 'text-anchor': 'middle', 'font-size': n1(s), ...attrs }, text); };
  /** Minutes since midnight on the place's clocks. */
  const clockMinutes = (ms) => { const [h, m] = clockFormat.format(ms).split(':').map(Number); return h * 60 + m + (ms % MIN) / MIN; };
  /** Noon sits where a sundial's noon shadow falls, to the north, and time runs with the shadow. */
  const ringAz = (ms) => TURN * (clockMinutes(ms) / 1440 - .5);
  const apart = (a, b) => Math.abs(Math.atan2(Math.sin(a - b), Math.cos(a - b)));

  function arrow(to, az, h, big) {
    if (h?.from == null || h.mph < .5) return;
    const long = Math.min(28, 9 + 1.3 * h.mph) * (big ? 1.25 : 1), [cx, cy] = P(az, R.wind), [ux, uy] = P(h.from * RAD + Math.PI, 1), head = big ? 8 : 6;
    const [x2, y2] = [cx + ux * long / 2, cy + uy * long / 2], back = (side) => `${n1(x2 - ux * head - side * uy * head * .7)},${n1(y2 - uy * head + side * ux * head * .7)}`;
    put(to, 'path', { d: `M${n1(cx - ux * long / 2)},${n1(cy - uy * long / 2)}L${n1(x2)},${n1(y2)}M${back(1)}L${n1(x2)},${n1(y2)}L${back(-1)}`, fill: 'none', stroke: big ? '#fff' : `rgba(235,235,235,${n1(.45 + .5 * Math.min(1, h.mph / 16))})`, 'stroke-width': big ? 3.5 : 2.5, 'stroke-linecap': 'round' });
  }

  function drawStill(ms) {
    still.replaceChildren();
    const from = o.hours[0].start + page * DAY, shown = o.hours.filter((h) => h.start >= from && h.start < from + DAY);

    // When: the 24-hour rings.
    put(still, 'circle', { r: R.lightOut, fill: '#262626' });
    for (let t = from; t < from + DAY; t += 5 * MIN) put(still, 'path', { d: sector(ringAz(t), ringAz(t) + 1.45 * RAD, R.lightIn, R.lightOut), fill: lightColor(sun(t + 2.5 * MIN, o.lat, o.lon).alt / RAD, '#1d2a44', '#e8e2c8') });
    const hot = shown.reduce((a, b) => (b.f > a.f ? b : a)), cold = shown.reduce((a, b) => (b.f < a.f ? b : a));
    for (const h of shown) {
      const a = ringAz(h.start), step = TURN / 24;
      for (let k = 0; k < 4; k++) put(still, 'path', { d: sector(a + step * k / 4, a + step * (k + 1) / 4 + .003, R.tempIn, R.tempOut), fill: blend('#0088FF', '#FF0000', (at(o.hours, h.start + (k + .5) * HOUR / 4).f - cold.f) / (hot.f - cold.f || 1)) });
      put(still, 'path', { d: sector(a, a + step + .003, R.rainIn, R.rainOut), fill: blend('#2c2c2c', '#c3c8d0', h.cloud ?? 0) });
      if (h.rain >= 5) put(still, 'path', { d: sector(a + .012, a + step - .012, R.rainIn, R.rainIn + (R.rainOut - R.rainIn) * h.rain / 100), fill: '#2f8bef', stroke: '#16233f', 'stroke-width': .8 });
      if (o.show.wind) arrow(still, a + step / 2, h, false);
    }
    if (hot !== cold) for (const [h, color, text] of [[hot, '#c40000', 'H'], [cold, '#0062c4', 'L']]) {
      const az = ringAz(h.start + HOUR / 2), [cx, cy] = P(az, (R.tempIn + R.tempOut) / 2), size = font(12);
      put(still, 'circle', { cx: n1(cx), cy: n1(cy), r: n1(size * .85), fill: color, stroke: '#fff', 'stroke-width': 1.5 });
      label(still, az, (R.tempIn + R.tempOut) / 2, text, 12, { fill: '#fff', 'font-weight': 600 });
    }
    const suns = [];
    for (const d of lightWeek(from - DAY, o.tz, o.lat, o.lon, 4)) for (const t of [d.rise, d.set]) if (t != null && t >= from && t < from + DAY) suns.push(t);
    for (const t of suns) {
      spoke(still, ringAz(t), R.lightIn - 4, R.lightOut + 12, { stroke: 'var(--sun)', 'stroke-width': 4 });
      label(still, ringAz(t), R.hour - 6, format(t, o.tz, { hour: 'numeric', minute: '2-digit' }).replace(/ .*/, ''), 19, { 'text-anchor': ['end', 'middle', 'start'][1 + Math.round(Math.sin(ringAz(t)) * .9)], fill: 'var(--sun)', 'font-weight': 600 });
    }
    for (let h = 0; h < 24; h++) {
      const az = TURN * (h / 24 - .5);
      spoke(still, az, R.lightOut, R.lightOut + (h % 3 ? 5 : 10), { stroke: 'var(--ink)', 'stroke-width': h % 3 ? 1.5 : 2.5 });
      if (h % 3 === 0 && !suns.some((t) => apart(ringAz(t), az) * R.hour < font(19) * 1.9)) label(still, az, R.hour, h === 0 ? '12a' : h === 12 ? '12p' : h % 12, 20, { fill: 'var(--ink)' });
    }
    // Where the forecast starts, and so where one day's ring meets the next.
    spoke(still, ringAz(from), R.w0, R.lightOut, { stroke: '#fff', 'stroke-width': 1.5, 'stroke-dasharray': '3 4' });

    // Where: the sky. The rim is colored where the sun stands in the blue and golden hours.
    for (let deg = 0; deg < 360; deg++) {
      const az = deg * RAD, near = day.path.reduce((a, b) => (apart(b.az, az) < apart(a.az, az) ? b : a));
      put(still, 'path', { d: sector(az - .6 * RAD, az + .6 * RAD, R.scaleOut, R.rim + 4), fill: lightColor(near.alt) });
    }
    put(still, 'circle', { r: R.scaleOut, fill: 'url(#face)' });
    put(still, 'circle', { r: R.moonBand, fill: 'url(#moon-band)' });
    put(still, 'circle', { r: R.here, fill: 'url(#here)' });
    for (let deg = 0; deg < 360; deg += 5) spoke(still, deg * RAD, R.scaleOut, R.scaleOut - (deg % 45 ? (deg % 15 ? 5 : 10) : 16), { stroke: C.ink, 'stroke-width': deg % 45 ? 1 : 2, 'stroke-opacity': .75 });
    spoke(still, 0, 0, R.scaleOut, { stroke: '#fff', 'stroke-opacity': .28, 'stroke-width': 1.5, 'stroke-dasharray': '2 6' });
    spoke(still, Math.PI, 0, R.scaleOut, { stroke: '#fff', 'stroke-opacity': .28, 'stroke-width': 1.5, 'stroke-dasharray': '2 6' });
    if (o.show.seasons) for (const { az, wide } of seasons) put(still, 'path', { d: path([P(az - wide * RAD, R.rim + 6), P(az + wide * RAD, R.rim + 6), P(az, R.scaleOut - 4)]), fill: '#b8902a', stroke: '#1f1f1f' });
    for (const t of [day.rise, day.set]) if (t != null) spoke(still, sun(t, o.lat, o.lon).az, R.here, R.rim + 4, { stroke: '#fff', 'stroke-width': 4 });
    // Sundial hours: where the shadow points at each hour on the clock today.
    const placed = [];
    for (let t = Math.ceil((day.noon - DAY / 2) / HOUR) * HOUR; t < day.noon + DAY / 2; t += HOUR) {
      const s = sun(t, o.lat, o.lon), az = s.az + Math.PI;
      if (s.alt < -.833 * RAD) continue;
      spoke(still, az, R.scaleIn + 2, R.scaleOut, { stroke: C.ink, 'stroke-width': 2.5 });
      if (placed.some((p) => apart(p, az) * R.hourNum < font(19) * 1.25)) continue;
      placed.push(az);
      label(still, az, R.hourNum, format(t, o.tz, { hour: 'numeric' }).replace(/ .*/, ''), 19, { fill: C.ink, 'font-weight': 600 });
    }
    for (const [deg, text] of [[0, 'N'], [90, 'E'], [180, 'S'], [270, 'W']]) if (!placed.some((p) => apart(p, deg * RAD) * R.hourNum < font(21) * 1.2)) label(still, deg * RAD, R.hourNum, text, 21, { fill: C.ink, 'font-weight': 700 });
    if (o.show.moon) for (const m of [day.moonrise, day.moonset]) if (m) spoke(still, m.az, R.moonBand - 10, R.moonBand, { stroke: '#fff', 'stroke-width': 3 });
  }

  function draw(ms, weather) {
    const turn = Math.max(0, Math.floor((ms - o.hours[0].start) / DAY));
    if (!day || Math.abs(ms - day.noon) > DAY / 2 + MIN || turn !== page) { day = dayAround(ms, o.tz, o.lat, o.lon); page = turn; drawStill(ms); }
    moving.replaceChildren(); hit.replaceChildren();
    const s = sun(ms, o.lat, o.lon), m = moon(ms, o.lat, o.lon), up = s.alt > -.833 * RAD, az = ringAz(ms), shadow = s.az + Math.PI;

    spoke(moving, az, R.w0, R.lightOut + 12, { stroke: C.gold, 'stroke-width': 4 });
    put(moving, 'path', { d: path([P(az, R.lightOut + 1), P(az - 1.7 * RAD, R.lightOut + 17), P(az + 1.7 * RAD, R.lightOut + 17)]), fill: 'var(--sun)', stroke: 'var(--halo)' });
    if (o.show.wind && weather) {
      const [cx, cy] = P(az, R.wind);
      put(moving, 'circle', { cx: n1(cx), cy: n1(cy), r: 20, fill: '#1f1f1f', stroke: C.gold });
      arrow(moving, az, weather, true);
    }
    put(hit, 'path', { class: 'grip', 'data-grip': 'clock', d: sector(az - 9 * RAD, az + 9 * RAD, R.w0, SIZE), fill: 'transparent' });

    // The shadow, opposite the sun. Dashed at night, when there isn't one.
    const [tx, ty] = P(shadow, R.scaleOut), [sx, sy] = P(shadow + Math.PI / 2, 13);
    put(moving, 'path', { d: path([[0, 0], [tx + sx, ty + sy], [tx - sx, ty - sy]]), fill: '#4f4f4f', ...(up ? {} : { opacity: .45, stroke: C.light, 'stroke-width': 1.5, 'stroke-dasharray': '6 6' }) });
    put(hit, 'path', { class: 'grip', 'data-grip': 'shadow', d: sector(shadow - 10 * RAD, shadow + 10 * RAD, R.here, R.scaleOut), fill: 'transparent' });

    // The sun's path today: solid behind it, dotted ahead.
    if (day.up) {
      const a = day.rise ?? day.noon - DAY / 2, b = day.set ?? day.noon + DAY / 2, now = clamp(ms, a, b);
      const track = (t0, t1, attrs) => { if (t1 - t0 < MIN) return; const pts = []; for (let i = 0; i <= 60; i++) pts.push(P(sun(t0 + (t1 - t0) * i / 60, o.lat, o.lon).az, R.sunTrack)); put(moving, 'path', { d: path(pts, false), fill: 'none', stroke: C.sun, 'stroke-linecap': 'round', ...attrs }); };
      track(now, b, { 'stroke-opacity': .6, 'stroke-width': 3, 'stroke-dasharray': '2 8' });
      for (let i = 0; i < 5; i++) track(a + (now - a) * i / 5, a + (now - a) * (i + 1) / 5, { 'stroke-opacity': n1(.15 + .15 * i), 'stroke-width': 3 + 3 * i, 'stroke-linecap': 'butt' });
    }
    if (o.show.moon) {
      const [x, y] = P(m.az, R.moonTrack), [x2, y2] = P(s.az, R.sunTrack), r = R.moon, g = put(moving, 'g', { transform: `translate(${n1(x)} ${n1(y)}) rotate(${n1(Math.atan2(y2 - y, x2 - x) / RAD)})`, opacity: m.alt < 0 ? .45 : 1 });
      g.append(svg('circle', { r, fill: '#111', stroke: '#fff', 'stroke-width': 1.5 }));
      if (m.lit > .02) g.append(svg('path', { d: `M0,${-r}A${r},${r} 0 0 1 0,${r}A${n1(r * Math.abs(2 * m.lit - 1))},${r} 0 0 ${m.lit > .5 ? 1 : 0} 0,${-r}Z`, fill: '#fff' }));
    }
    const [x, y] = P(s.az, R.sunTrack);
    if (up) {
      put(moving, 'circle', { cx: n1(x), cy: n1(y), r: n1(R.sun * (1.3 + .9 * Math.max(0, Math.sin(s.alt)))), fill: 'url(#sun-glow)' });
      put(moving, 'circle', { cx: n1(x), cy: n1(y), r: R.sun, fill: C.sun });
    } else put(moving, 'circle', { cx: n1(x), cy: n1(y), r: R.sun - 2, fill: 'none', stroke: C.sun, 'stroke-width': 2, 'stroke-dasharray': '4 5' });

    // Here: the dew point ring closes on the center as the air nears the point where its water comes out.
    if (!weather) return;
    if (weather.dew != null) {
      const gap = Math.max(0, weather.f - weather.dew), r = R.core + 3 + Math.min(gap, 25) * 2;
      put(moving, 'circle', { r: n1(r), fill: C.dew, 'fill-opacity': .22, stroke: C.dew, 'stroke-width': gap < 3 ? 6 : 3 });
    }
    put(moving, 'circle', { r: R.core, fill: '#e4e4e4' });
    const big = scale > .7;
    put(moving, 'text', { y: big ? 14 : 21, 'text-anchor': 'middle', fill: 'url(#temp)', 'font-size': big ? 54 : 62, 'letter-spacing': -1 }, `${Math.round(weather.f)}°`);
    if (big && weather.dew != null) put(moving, 'text', { y: 37, 'text-anchor': 'middle', fill: '#005a70', 'font-size': 15 }, `dew pt ${Math.round(weather.dew)}°`);
  }

  // --- Dragging ---
  let grip = null, held = null; // `held` may run past the forecast's ends, so that dragging back is smooth
  const bearing = (e) => { const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(chart.getScreenCTM().inverse()); return Math.atan2(p.x, (o.clockwise ? -1 : 1) * p.y); };
  chart.addEventListener('pointerdown', (e) => {
    grip = e.target.dataset?.grip; held = null;
    if (!grip) return;
    e.preventDefault();
    chart.setPointerCapture(e.pointerId);
  });
  chart.addEventListener('pointermove', (e) => { if (grip) onDrag((ms) => (held = dragged(grip, bearing(e), held ?? ms, o, ringAz))); });
  for (const type of ['pointerup', 'pointercancel']) chart.addEventListener(type, () => { grip = null; });

  return {
    set(options) {
      o = options;
      clockFormat = new Intl.DateTimeFormat('en-GB', { timeZone: o.tz, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
      scale = (chart.getBoundingClientRect().width || 700) / (2 * SIZE);
      const year = new Date().getFullYear();
      seasons = [['06-21', 1.8], ['03-20', 1], ['12-21', 1.8]].flatMap(([date, wide]) => { const d = lightOn(`${year}-${date}`, o.lat, o.lon); return [d.rise, d.set].filter((t) => t != null).map((t) => ({ az: sun(t, o.lat, o.lon).az, wide })); });
      day = null;
    },
    draw,
    day: () => day,
  };
}

/** The time nearest `ms` that puts the pointer, or the sundial's shadow, at this bearing. */
export function dragged(grip, az, ms, { lat, lon }, ringAz) {
  const off = (a, b) => Math.atan2(Math.sin(a - b), Math.cos(a - b));
  if (grip === 'clock') return ms + off(az, ringAz(ms)) / TURN * DAY;
  let best = ms, least = 9;
  for (let k = -72; k <= 72; k++) { // the shadow moves unevenly, so look for it
    const t = ms + k * 5 * MIN, gap = Math.abs(off(sun(t, lat, lon).az + Math.PI, az)) + Math.abs(k) * 1e-5;
    if (gap < least) { least = gap; best = t; }
  }
  return best;
}

/** Sun, Earth and moon from above the North Pole. Distances and sizes aren't to scale. */
export function drawOrrery(chart, ms, lat, lon) {
  const s = sun(ms, lat, lon), m = moon(ms, lat, lon), spot = (angle, r) => [r * Math.cos(angle), -r * Math.sin(angle)];
  chart.setAttribute('viewBox', '-140 -100 280 200');
  chart.replaceChildren();
  const add = (tag, attrs, text) => chart.append(svg(tag, attrs, text));
  const you = Math.PI + s.H, [yx, yy] = spot(you, 24), [mx, my] = spot(Math.PI + TURN * m.phase, 72);
  add('circle', { cx: -220, cy: 0, r: 110, fill: C.sun });
  add('circle', { r: 72, fill: 'none', stroke: 'var(--soft)', 'stroke-dasharray': '2 5' });
  add('circle', { r: 24, fill: '#3f86cc' });
  add('path', { d: 'M0,-24A24,24 0 0 1 0,24Z', fill: '#0b1126', opacity: .75 });
  add('circle', { cx: n1(yx), cy: n1(yy), r: 5, fill: '#fff', stroke: '#1f1f1f', 'stroke-width': 1.5 });
  add('text', { x: n1(yx * 1.7), y: n1(yy * 1.6 + 5), 'text-anchor': 'middle', class: 'strong halo' }, 'You');
  add('circle', { cx: n1(mx), cy: n1(my), r: 9, fill: '#1a1a1a', stroke: 'var(--soft)' });
  add('path', { d: `M${n1(mx)},${n1(my - 9)}A9,9 0 0 0 ${n1(mx)},${n1(my + 9)}Z`, fill: '#fff' });
  const h = s.H / RAD, turning = Math.abs(h) < 20 ? 'You’re facing the sun: the middle of the day.' : s.alt < -.833 * RAD ? 'You’re on the night side.' : h > 0 ? 'You’re turning away from the sun, toward evening.' : 'You’re turning toward the sun: morning.';
  const shape = m.phase < .06 || m.phase > .94 ? 'The moon is between us and the sun, so its lit side faces away.' : Math.abs(m.phase - .5) < .06 ? 'The moon is on the far side of us from the sun, so we see all of its lit side.' : `We see ${Math.round(m.lit * 100)}% of the moon lit, because we look at it from the side.`;
  chart.setAttribute('aria-label', `Sun, Earth and moon from above the North Pole. ${turning} ${shape}`);
  return `${turning} ${shape}`;
}

/** What the station measured, for the moment "now"; null if it's over 90 minutes old. */
export function measured(observation, forecast, now) {
  const v = (x) => (x && x.value != null ? x.value : null), t = observation && v(observation.temperature);
  if (t == null || !forecast || now - Date.parse(observation.time) > 1.5 * HOUR) return null;
  const f = t * 9 / 5 + 32, mph = v(observation.windSpeed) == null ? forecast.mph : v(observation.windSpeed) * 2.236936;
  return { ...forecast, f, mph, dew: v(observation.dewpoint) == null ? forecast.dew : v(observation.dewpoint) * 9 / 5 + 32, from: v(observation.windDirection), feels: feelsLike(f, mph, v(observation.humidity)), summary: observation.summary || forecast.summary };
}
