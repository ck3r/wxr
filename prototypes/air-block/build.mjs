// Puts snapshot.json into template.html, with every time step worked out by the live site's own code.
// Run after snapshot.py, ground.py, people.py, relief.mjs and flow.mjs: node build.mjs   → index.html and portrait.html, which open by double-clicking.
import { readFileSync, writeFileSync } from 'node:fs';
import { groundDrop, measured, moon, readSky, sun, at, cloudOf } from '../../site/sky.js';

const s = JSON.parse(readFileSync('snapshot.json', 'utf8')), d = s.now, { lat, lon, timezone: tz } = d.location;
const taken = Math.max(Date.parse(d.generated), Date.parse(s.radar.frames.at(-1).time)), HOUR = 36e5, deg = 180 / Math.PI, r1 = (x) => (x == null ? null : Math.round(x * 10) / 10);
const hours = readSky(d.hourly), seen = { ...(measured(d.observation, at(hours, taken), taken) ?? at(hours, taken)) };
// The past and now use the cloud that the airport measured, not the forecast's.
if (s.clouds) { seen.cloud = Math.max(0, ...s.clouds.layers.map((l) => ({ FEW: .2, SCT: .45, BKN: .75, OVC: 1, VV: 1 })[l.amount] ?? 0)); seen.summary = s.clouds.summary || seen.summary; }
const fmt = (t, o) => new Date(t).toLocaleString('en-US', { timeZone: tz, ...o });
const step = (kind, t, w, more) => {
	const S = sun(t, lat, lon), M = moon(t, lat, lon), cloud = w.cloud ?? .5, night = S.alt * deg < -.833;
	const drop = night ? groundDrop(cloud, w.mph) : 0, gap = w.dew == null ? null : w.f - w.dew;
	return {
		kind, t, clock: fmt(t, { hour: 'numeric', minute: '2-digit' }), day: fmt(t, { weekday: 'long' }), f: Math.round(w.f), feels: w.feels == null ? null : Math.round(w.feels), dew: w.dew == null ? null : Math.round(w.dew),
		mph: Math.round(w.mph), from: w.from, cloud, rain: w.rain ?? 0, summary: w.summary, night, sun: [r1(S.az * deg), r1(S.alt * deg)], moon: [r1(M.az * deg), r1(M.alt * deg), Math.round(M.lit * 100) / 100],
		ground: Math.round(w.f - drop), fog: /fog/i.test(w.summary || '') || (night && gap != null && gap <= 2.5 && w.mph <= 7 && cloud < .7), ...more,
	};
};
const frames = s.radar.frames, steps = frames.slice(0, -1).map((f, i) => step('past', Date.parse(f.time), seen, { frame: i }));
steps.push(step('now', taken, seen, { frame: frames.length - 1 }));
const next = hours.filter((h) => h.start > taken).slice(0, 24);
steps.push(...next.map((h) => step('hour', h.start, h, {})));
for (const p of d.daily.filter((p) => p.isDaytime && Date.parse(p.start) > next.at(-1).start)) {
	const v = (x) => x?.value ?? null, t = Date.parse(p.start) + 7 * HOUR;
	steps.push(step('day', t, { f: v(p.temperature) * 9 / 5 + 32, dew: null, feels: null, mph: (v(p.windSpeed) ?? 0) * 2.236936, from: v(p.windDirection), rain: v(p.precipChance) ?? 0, cloud: cloudOf(p.summary), summary: p.summary }, {}));
}
const data = {
	place: d.location.name, lat, lon, tz, taken, takenText: fmt(taken, { weekday: 'long', month: 'long', day: 'numeric', hour: 'numeric', minute: '2-digit' }), steps, near: s.near, wide: s.wide, cities: s.cities, county: d.county,
	clouds: s.clouds && { layers: s.clouds.layers, clock: fmt(s.clouds.time, { hour: 'numeric', minute: '2-digit' }) }, station: d.observation?.station && { id: d.observation.station.id, lat: d.observation.station.lat, lon: d.observation.station.lon },
	radio: d.radio && { call: d.radio.callSign, mhz: (d.radio.frequency.value / 1e6).toFixed(3), lat: d.radio.lat, lon: d.radio.lon, site: d.radio.site },
	radar: { lat: s.radar.center.lat, lon: s.radar.center.lon, miles: s.radar.radius / 1609.344, frames: frames.map((f) => f.png) },
};
const page = readFileSync('template.html', 'utf8').replace('/*DATA*/null', () => JSON.stringify(data).replace(/</g, '\\u003c'));
writeFileSync('index.html', page);
// The Looking Glass page shares the data, pictures and ground colors: everything from the data to the map's own code.
const from = page.indexOf('const D = '), to = page.indexOf('// --- Where ---');
if (from < 0 || to < from) throw new Error('template.html no longer has the shared part that portrait.html needs');
writeFileSync('portrait.html', readFileSync('portrait.template.html', 'utf8').replace('/*SHARED*/', () => page.slice(from, to) + 'let wet;').replace('/*RELIEF*/null', () => readFileSync('relief.json', 'utf8')).replace('/*PEOPLE*/null', () => readFileSync('people.json', 'utf8')).replace('/*FLOW*/null', () => readFileSync('flow.json', 'utf8')).replace('/*GROUND*/null', () => readFileSync('ground.json', 'utf8').replace(/</g, '\\u003c')));
console.log(steps.length, 'steps;', steps.filter((x) => x.fog).map((x) => x.clock).join(', ') || 'no fog', '; cloud', data.clouds);
