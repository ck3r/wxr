/**
 * Rebuild the place lists behind search and short links (src/places.js):
 *
 *   src/data/places.txt    key|name|state|lat|lon|population   cities, sorted by key
 *   src/data/airports.txt  code|name|city|state|lat|lon        by IATA, ICAO and FAA code
 *   src/data/zips.txt      zip|nearby city|lat|lon   (a guess: the Census doesn't say which city a ZIP is in)
 *   ../site/land.json      [lat, lon, lat, lon, ...]        one airport per ~120 km square north of
 *                                                           22°N, to draw land on the /space globe
 *
 * Run once a year or so: node scripts/update-places.mjs [folder with the downloads]
 * Sources, all public domain: US Census Bureau (Gazetteer, population estimates) and
 * OurAirports. The Census's ZIP areas leave out ZIPs that are only PO boxes.
 */
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { inflateRawSync } from 'node:zlib';
import { haversine } from '../src/model.js';
import { placeKey } from '../src/places-key.js';

const GAZ = 'https://www2.census.gov/geo/docs/maps-data/data/gazetteer/2025_Gazetteer/';
const SOURCES = [
	`${GAZ}2025_Gaz_place_national.zip`,
	`${GAZ}2025_Gaz_zcta_national.zip`,
	'https://www2.census.gov/programs-surveys/popest/datasets/2020-2024/cities/totals/sub-est2024.csv',
	'https://davidmegginson.github.io/ourairports-data/airports.csv',
];
const TERRITORIES = new Set(['US', 'PR', 'GU', 'VI', 'AS', 'MP']);

/** The Census point is the middle of the city limits, which can be far from the city: San Francisco's is out at sea. */
const CENTERS = {
	'New York|NY': [40.713, -74.006], 'Los Angeles|CA': [34.054, -118.243], 'Chicago|IL': [41.882, -87.628],
	'Houston|TX': [29.76, -95.369], 'Phoenix|AZ': [33.448, -112.074], 'Philadelphia|PA': [39.952, -75.164],
	'San Antonio|TX': [29.424, -98.494], 'San Diego|CA': [32.716, -117.161], 'Dallas|TX': [32.777, -96.797],
	'Fort Worth|TX': [32.755, -97.333], 'Austin|TX': [30.267, -97.743], 'San Jose|CA': [37.338, -121.886],
	'Jacksonville|FL': [30.326, -81.656], 'San Francisco|CA': [37.779, -122.419], 'Seattle|WA': [47.604, -122.33],
	'Denver|CO': [39.739, -104.985], 'Nashville|TN': [36.163, -86.782], 'Oklahoma City|OK': [35.468, -97.516],
	'Boston|MA': [42.36, -71.058], 'Detroit|MI': [42.331, -83.046], 'Portland|OR': [45.515, -122.678],
	'Louisville|KY': [38.253, -85.758], 'Memphis|TN': [35.149, -90.052], 'Milwaukee|WI': [43.039, -87.906],
	'Albuquerque|NM': [35.084, -106.651], 'Tucson|AZ': [32.222, -110.975], 'Kansas City|MO': [39.1, -94.578],
	'Colorado Springs|CO': [38.834, -104.821], 'Virginia Beach|VA': [36.853, -75.978], 'Miami|FL': [25.774, -80.194],
	'Tampa|FL': [27.951, -82.457], 'St. Petersburg|FL': [27.771, -82.639], 'New Orleans|LA': [29.951, -90.072],
	'Cleveland|OH': [41.499, -81.694], 'Oakland|CA': [37.805, -122.273], 'Long Beach|CA': [33.77, -118.194],
	'Honolulu|HI': [21.307, -157.858], 'Anchorage|AK': [61.218, -149.9], 'Juneau|AK': [58.302, -134.42],
	'Sitka|AK': [57.053, -135.33], 'Unalaska|AK': [53.874, -166.537], 'Corpus Christi|TX': [27.796, -97.396],
	'Galveston|TX': [29.301, -94.797], 'Norfolk|VA': [36.847, -76.285], 'Newport News|VA': [36.979, -76.428],
	'Hampton|VA': [37.03, -76.345], 'Chesapeake|VA': [36.717, -76.249], 'Suffolk|VA': [36.728, -76.584],
	'Buffalo|NY': [42.886, -78.878], 'Duluth|MN': [46.786, -92.1], 'Key West|FL': [24.555, -81.78],
	'Salt Lake City|UT': [40.761, -111.891], 'Butte|MT': [46.004, -112.535], 'Anaconda|MT': [46.128, -112.942],
	'Augusta|GA': [33.473, -81.966], 'Goodyear|AZ': [33.435, -112.358], 'Yuma|AZ': [32.693, -114.628], 'Buckeye|AZ': [33.37, -112.584],
};

/** What people call it, where the Census says something else. */
const RENAME = {
	'Urban Honolulu|HI': 'Honolulu', 'Nashville-Davidson|TN': 'Nashville', 'Louisville/Jefferson County|KY': 'Louisville',
	'Lexington-Fayette|KY': 'Lexington', 'Boise City|ID': 'Boise', 'San Buenaventura (Ventura)|CA': 'Ventura',
	'Augusta-Richmond County|GA': 'Augusta', 'Athens-Clarke County|GA': 'Athens', 'Macon-Bibb County|GA': 'Macon',
	'Butte-Silver Bow|MT': 'Butte', 'Anaconda-Deer Lodge County|MT': 'Anaconda',
	'El Paso de Robles (Paso Robles)|CA': 'Paso Robles',
};

/** The estimates cover incorporated cities only. Rough 2020 counts for big places that aren't, used only for ranking. */
const POPULATION = {
	'Honolulu|HI': 350000, 'Arlington|VA': 238000, 'Enterprise|NV': 221000, 'Spring Valley|NV': 215000, 'Sunrise Manor|NV': 205000,
	'Paradise|NV': 191000, 'Metairie|LA': 143000, 'East Los Angeles|CA': 118000, 'Brandon|FL': 114000, 'The Woodlands|TX': 114000,
	'Columbia|MD': 104000, 'Highlands Ranch|CO': 103000, 'Silver Spring|MD': 81000, 'Bethesda|MD': 68000, 'Reston|VA': 63000,
	'Hilo|HI': 44000, 'Kahului|HI': 28000, 'San Juan|PR': 320000, 'Bayamón|PR': 180000, 'Carolina|PR': 145000, 'Ponce|PR': 120000,
	'Caguas|PR': 76000, 'Mayagüez|PR': 63000,
};

/** Not in the Census file: the other territories, and New York's boroughs. */
const EXTRA = [
	['Hagåtña', 'GU', 13.475, 144.75, 1000], ['Dededo', 'GU', 13.518, 144.839, 45000], ['Tamuning', 'GU', 13.488, 144.781, 19000],
	['Saipan', 'MP', 15.187, 145.754, 43000], ['Tinian', 'MP', 14.969, 145.62, 2000], ['Rota', 'MP', 14.139, 145.137, 2000],
	['Pago Pago', 'AS', -14.276, -170.702, 3000], ['Tafuna', 'AS', -14.336, -170.72, 8000],
	['Charlotte Amalie', 'VI', 18.342, -64.931, 14000], ['Christiansted', 'VI', 17.747, -64.703, 2000], ['Frederiksted', 'VI', 17.713, -64.883, 1000],
	['Manhattan', 'NY', 40.783, -73.971, 1600000], ['Brooklyn', 'NY', 40.693, -73.99, 2600000], ['Queens', 'NY', 40.728, -73.795, 2300000],
	['Bronx', 'NY', 40.827, -73.923, 1380000], ['Staten Island', 'NY', 40.643, -74.077, 490000],
];

// --- Read ------------------------------------------------------------------------

const [placeText, zipText, popText, airportText] = await Promise.all(SOURCES.map(async (url) => {
	const local = process.argv[2] && join(process.argv[2], url.split('/').at(-1));
	let buf;
	if (local && existsSync(local)) buf = readFileSync(local);
	else {
		const res = await fetch(url);
		if (!res.ok) throw new Error(`${url} answered ${res.status}`);
		buf = Buffer.from(await res.arrayBuffer());
	}
	return (url.endsWith('.zip') ? unzip(buf) : buf).toString('utf8').replace(/^\uFEFF/, '');
}));

/** The first file in a zip. */
function unzip(buf) {
	const dir = buf.readUInt32LE(buf.lastIndexOf(Buffer.from('PK\x05\x06', 'latin1')) + 16);
	const size = buf.readUInt32LE(dir + 20);
	const at = buf.readUInt32LE(dir + 42);
	const data = at + 30 + buf.readUInt16LE(at + 26) + buf.readUInt16LE(at + 28);
	const method = buf.readUInt16LE(dir + 10);
	return method === 0 ? buf.subarray(data, data + size) : inflateRawSync(buf.subarray(data, data + size));
}

function table(text, split) {
	const [head, ...rows] = text.split(/\r?\n/).filter(Boolean).map(split);
	return rows.map((r) => Object.fromEntries(head.map((h, i) => [h.trim(), r[i]?.trim() ?? ''])));
}
const pipes = (line) => line.split('|');
const csv = (line) => [...line.matchAll(/(?:^|,)(?:"((?:[^"]|"")*)"|([^,]*))/g)].map((m) => (m[1] != null ? m[1].replaceAll('""', '"') : m[2]));

// --- Cities ------------------------------------------------------------------------

const population = new Map(table(popText, csv).filter((r) => r.SUMLEV === '162').map((r) => [r.STATE + r.PLACE, Number(r.POPESTIMATE2024)]));
const KIND = / (?:city and borough|(?:consolidated|metropolitan|metro|unified) government|zona urbana|urban county|city|town|village|borough|CDP|municipality|comunidad|corporation)$/;

const places = table(placeText, pipes).map((r) => {
	let name = r.NAME.replace(/ \(balance\)$/, '').replace(KIND, '');
	name = RENAME[`${name}|${r.USPS}`] ?? name;
	const id = `${name}|${r.USPS}`;
	const mid = [Number(r.INTPTLAT), Number(r.INTPTLONG)];
	return { name, state: r.USPS, mid, radius: Math.sqrt(Number(r.ALAND) / Math.PI), pop: population.get(r.GEOID) ?? 0, id };
});
// Overrides go to the largest place of that name in the state, and each must find one.
places.sort((a, b) => b.pop - a.pop || b.radius - a.radius);
for (const [list, set] of [[POPULATION, 'pop'], [CENTERS, 'center']]) {
	for (const [id, value] of Object.entries(list)) {
		const p = places.find((x) => x.id === id);
		if (!p) throw new Error(`no place called ${id}`);
		p[set] = value;
	}
}
if (places.length < 30000 || places.some((p) => p.mid.some(Number.isNaN))) throw new Error('the city list looks wrong; has its format changed?');

const n4 = (n) => String(+Number(n).toFixed(4));
const clean = (s) => s.replace(/[|\n]/g, ' ');
const rows = [
	...places.map((p) => [p.name, p.state, ...(p.center ?? p.mid), p.pop]),
	...EXTRA,
].map(([name, state, lat, lon, pop]) => ({ key: placeKey(`${name} ${state}`), pop, line: [clean(name), state, n4(lat), n4(lon), pop].join('|') }));
const byKey = (a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : b.pop - a.pop);
save('places.txt', rows.sort(byKey).map((r) => `${r.key}|${r.line}`));

// --- ZIP codes ----------------------------------------------------------------------

const grid = new Map(); // half-degree squares, so each ZIP is compared only with places nearby
const square = (lat, lon) => `${Math.floor(lat * 2)},${Math.floor(lon * 2)}`;
for (const p of places) {
	p.at = p.center && haversine(...p.center, ...p.mid) > p.radius ? p.center : p.mid;
	const k = square(...p.at);
	grid.has(k) ? grid.get(k).push(p) : grid.set(k, [p]);
}
const zips = table(zipText, pipes).map((r) => {
	const [lat, lon] = [Number(r.INTPTLAT), Number(r.INTPTLONG)];
	const near = [];
	for (const y of [-0.5, 0, 0.5]) for (const x of [-0.5, 0, 0.5]) {
		for (const p of grid.get(square(lat + y, lon + x)) ?? []) {
			const m = haversine(lat, lon, ...p.at);
			near.push({ p, share: m / Math.max(p.radius, 1500), gap: m - p.radius });
		}
	}
	// City limits are treated as circles. Where they overlap, the smaller city is usually the
	// right one: Cambridge sits inside Boston's circle.
	const inside = near.filter((n) => n.share < 1).sort((a, b) => a.p.radius - b.p.radius)[0] ?? near.filter((n) => n.share < 1.2).sort((a, b) => a.share - b.share)[0];
	const best = inside ?? near.sort((a, b) => a.gap - b.gap)[0];
	const label = best ? `${clean(best.p.name)}, ${best.p.state}` : '';
	return [r.GEOID, label, n4(lat), n4(lon)].join('|');
});
if (zips.length < 30000) throw new Error('the ZIP list looks wrong; has its format changed?');
save('zips.txt', zips.sort());

// --- Airports -------------------------------------------------------------------------

const SIZE = { large_airport: 3, medium_airport: 2, small_airport: 1, seaplane_base: 0 };
const airports = new Map();
const add = (code, a, own) => {
	const old = airports.get(code);
	if (code && (!old || own > old.own || (own === old.own && a.size > old.size))) airports.set(code, { ...a, own });
};
for (const r of table(airportText, csv)) {
	if (!TERRITORIES.has(r.iso_country) || !(r.type in SIZE)) continue;
	const [iata, icao] = [r.iata_code, r.icao_code].map((c) => c.toLowerCase());
	if (!/^[a-z]{3}$/.test(iata) && !/^[a-z]{4}$/.test(icao)) continue;
	const state = r.iso_country === 'US' ? r.iso_region.slice(3) : r.iso_country;
	const a = { size: SIZE[r.type], line: [clean(r.name), clean(r.municipality), state, n4(r.latitude_deg), n4(r.longitude_deg)].join('|') };
	if (/^[a-z]{3}$/.test(iata)) add(iata, a, 2);
	if (/^[a-z]{4}$/.test(icao)) add(icao, a, 2);
	if (/^k[a-z]{3}$/.test(icao)) add(icao.slice(1), a, 1); // the FAA code
}
if (airports.size < 3000) throw new Error('the airport list looks wrong; has its format changed?');
save('airports.txt', [...airports].sort(([a], [b]) => (a < b ? -1 : 1)).map(([code, a]) => `${code}|${a.line}`));

// --- Land ------------------------------------------------------------------------------

const land = new Map();
for (const r of table(airportText, csv)) {
	const [lat, lon] = [Number(r.latitude_deg), Number(r.longitude_deg)];
	if (!/^(large|medium|small)_airport$/.test(r.type) || !(lat >= 22)) continue;
	const k = `${Math.round(lat / 1.1)},${Math.round((lon * Math.cos((lat * Math.PI) / 180)) / 1.1)}`;
	if (!land.has(k)) land.set(k, [Number(lat.toFixed(1)), Number(lon.toFixed(1))]);
}
if (land.size < 3000) throw new Error('too few airports to draw land with; has the format changed?');
writeFileSync(new URL('../../site/land.json', import.meta.url), JSON.stringify([...land.values()].flat()));
console.log(`land.json: ${land.size}`);

function save(file, lines) {
	// Lines are searched by binary chop, so each file starts and ends with a line break.
	writeFileSync(new URL(`../src/data/${file}`, import.meta.url), `\n${lines.join('\n')}\n`);
	console.log(`${file}: ${lines.length}`);
}
