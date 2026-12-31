/**
 * Rebuild src/data/transmitters.json: where each NOAA Weather Radio transmitter is, and its
 * power. NWS's API doesn't give either. Run now and then: node scripts/update-transmitters.mjs
 * Format: { callSign: [lat, lon, watts] }
 */
import { writeFileSync } from 'node:fs';

const res = await fetch('https://www.weather.gov/source/nwr/JS/CCL.js');
if (!res.ok) throw new Error(`NWS answered ${res.status}`);
const text = await res.text();
const column = (name) => new Map([...text.matchAll(new RegExp(`^${name}\\[(\\d+)\\] = "([^"]*)"`, 'gm'))].map((m) => [m[1], m[2]]));
const [calls, lats, lons, watts] = ['CALLSIGN', 'LAT', 'LON', 'PWR'].map(column);

const out = {};
for (const [i, call] of calls) {
	const row = [Number(lats.get(i)), Number(lons.get(i)), Number(watts.get(i))];
	if (call && row.every((n) => Number.isFinite(n) && n !== 0)) out[call] = [+row[0].toFixed(3), +row[1].toFixed(3), row[2]];
}
const names = Object.keys(out).sort();
if (names.length < 900) throw new Error(`only ${names.length} transmitters; has the file's format changed?`);
writeFileSync(new URL('../src/data/transmitters.json', import.meta.url), `{\n${names.map((c) => `${JSON.stringify(c)}:${JSON.stringify(out[c])}`).join(',\n')}\n}\n`);
console.log(`${names.length} transmitters`);
