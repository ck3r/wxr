// Puts snapshot.json into template.html, with every time step worked out by the live site's own code.
// Run after snapshot.py, ground.py, people.py, relief.mjs and flow.mjs: node build.mjs   → index.html and portrait.html, which open by double-clicking.
import { readFileSync, writeFileSync } from 'node:fs';
import { readWeather } from './steps.js';

const s = JSON.parse(readFileSync('snapshot.json', 'utf8')), d = s.now, { lat, lon, timezone: tz } = d.location;
const taken = Math.max(Date.parse(d.generated), Date.parse(s.radar.frames.at(-1).time)), fmt = (t, o) => new Date(t).toLocaleString('en-US', { timeZone: tz, ...o });
const frames = s.radar.frames, { steps, clouds } = readWeather(s, taken);
const data = {
	place: d.location.name, lat, lon, tz, taken, takenText: fmt(taken, { weekday: 'long', month: 'long', day: 'numeric', hour: 'numeric', minute: '2-digit' }), steps, near: s.near, wide: s.wide, cities: s.cities, county: d.county,
	clouds, station: d.observation?.station && { id: d.observation.station.id, lat: d.observation.station.lat, lon: d.observation.station.lon },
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
