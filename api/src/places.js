/**
 * Finding places by name, from lists that ship with the Worker (src/data/*.txt, built by
 * scripts/update-places.mjs). No search company sees what anyone types.
 *
 *   GET /api/v1/places?q=charl  → { places: [{ name, detail, path }] }, best first
 *
 * The lists stay as text and are searched by binary chop: parsing them would cost far more
 * than the search.
 */
import { geohashCenter, geohashEncode, haversine } from './model.js';
import { placeKey, placeSlug } from './places-key.js';
import { regionFor } from './radar.js';
import AIRPORTS from './data/airports.txt';
import PLACES from './data/places.txt';
import ZIPS from './data/zips.txt';

const MAX_QUERY = 80;
const LIMIT = 8;
/** Rank for places the population estimates leave out; most are small towns. */
const UNKNOWN_POPULATION = 1500;

/** Position of the first line whose key is at or after `key`. Lines start after a "\n". */
function lowerBound(list, key) {
	let lo = 1;
	let hi = list.length;
	while (lo < hi) {
		const start = list.lastIndexOf('\n', ((lo + hi) >> 1) - 1) + 1;
		if (list.slice(start, list.indexOf('|', start)) < key) lo = list.indexOf('\n', start) + 1;
		else hi = start;
	}
	return lo;
}

/** The line for exactly this key, split into columns, or null. The first one if several match. */
function lookup(list, key) {
	const at = lowerBound(list, key);
	return list.startsWith(`${key}|`, at) ? list.slice(at, list.indexOf('\n', at)).split('|') : null;
}

const NICKNAMES = { nyc: 'new york ny', dc: 'washington dc', sf: 'san francisco ca', la: 'los angeles ca', philly: 'philadelphia pa', vegas: 'las vegas nv' };

const city = ([, name, state, lat, lon]) => ({ name: `${name}, ${state}`, path: `/${placeSlug(`${name} ${state}`)}`, lat: Number(lat), lon: Number(lon) });
function airport([code, name, town, state, lat, lon]) {
	return { name: `${town || name}, ${state} (${code.toUpperCase()})`, detail: name, path: `/${code}`, lat: Number(lat), lon: Number(lon) };
}
// "Near", because the city is worked out from distances and can be the one next door.
function zip([code, label, lat, lon]) {
	return { name: label ? `Near ${label} ${code}` : `ZIP code ${code}`, detail: 'ZIP code', path: `/${code}`, lat: Number(lat), lon: Number(lon) };
}

/**
 * The one place that `text` names exactly, or null: "charlotte-nc" or "Charlotte, NC", a ZIP,
 * an airport code, a 6-character geohash or "lat,lon".
 * @returns {{ name: string | null, path: string, lat: number, lon: number } | null}
 */
export function findPlace(text) {
	text = String(text).trim().toLowerCase();
	if (!text || text.length > MAX_QUERY) return null;

	text = NICKNAMES[text] ?? text;

	const point = text.match(/^(-?\d+(?:\.\d+)?),\s*(-?\d+(?:\.\d+)?)$/);
	if (point) {
		const [lat, lon] = [Number(point[1]), Number(point[2])];
		return Math.abs(lat) <= 90 && Math.abs(lon) <= 180 ? { name: null, path: `/${geohashEncode(lat, lon, 6)}`, lat, lon } : null;
	}
	if (/^\d{5}(-\d{4})?$/.test(text)) {
		const row = lookup(ZIPS, text.slice(0, 5));
		return row && zip(row);
	}
	if (/^[a-z]{3,4}$/.test(text)) {
		const row = lookup(AIRPORTS, text);
		return row && airport(row);
	}
	if (/^[0-9b-hjkmnp-z]{6}$/.test(text)) {
		// Some cells are all letters, and so are words like "events". Take those only near the US.
		const center = geohashCenter(text);
		if (/\d/.test(text) || regionFor(center)) return { name: null, path: `/${text}`, ...center };
	}
	if (!/^[\p{L}\d .,'’/()-]+$/u.test(text)) return null;
	const row = lookup(PLACES, placeKey(text));
	return row && city(row);
}

/** The airports nearest a point, up to 100 km away: [{ id: "PANC", name, lat, lon }]. */
export function airportsNear(lat, lon, count) {
	return AIRPORTS.trim()
		.split('\n')
		.map((line) => line.split('|'))
		.filter(([code]) => code.length === 4)
		.map(([code, name, , , aLat, aLon]) => ({ id: code.toUpperCase(), name, lat: Number(aLat), lon: Number(aLon) }))
		.map((a) => ({ a, distance: haversine(lat, lon, a.lat, a.lon) }))
		.filter(({ distance }) => distance < 100_000)
		.sort((a, b) => a.distance - b.distance)
		.slice(0, count)
		.map(({ a }) => a);
}

/** @returns {{ name: string, detail?: string, path: string }[]} */
export function searchPlaces(q) {
	q = String(q).trim().slice(0, MAX_QUERY);
	const exact = findPlace(q);
	const keys = [...new Set([placeKey(q), placeKey(q, false)])].filter((k) => k.length > 1);

	const found = [];
	for (const key of keys) {
		let previous = '';
		for (let at = lowerBound(PLACES, key); PLACES.startsWith(key, at); ) {
			const end = PLACES.indexOf('\n', at);
			const row = PLACES.slice(at, end).split('|');
			at = end + 1;
			// The exact name beats a longer one, unless the longer one is much bigger.
			const whole = row[0] === key || (row[0].length === key.length + 3 && row[0][key.length] === ' ');
			// Two towns with one name in one state: the bigger has the short link, the other uses its cell.
			found.push({ row, whole, second: row[0] === previous, score: (Number(row[5]) || UNKNOWN_POPULATION) * (whole ? 30 : 1) });
			previous = row[0];
		}
	}
	found.sort((a, b) => b.score - a.score);
	const list = found.slice(0, LIMIT).map(({ row, second }) => {
		const p = city(row);
		return second ? { ...p, path: `/${geohashEncode(p.lat, p.lon, 6)}` } : p;
	});
	if (exact && !list.some((p) => p.path === exact.path)) {
		// "ely" is a town and an airport code, and "paso" is the start of a town; the town goes first.
		const word = found[0]?.whole || /^[^k]...$/i.test(q);
		const after = exact.detail && found.length && word ? 1 : 0;
		list.splice(after, 0, { ...exact, name: exact.name ?? `${exact.lat}, ${exact.lon}` });
	}
	return list.slice(0, LIMIT);
}

export function handlePlaces(request) {
	const q = new URL(request.url).searchParams.get('q');
	if (!q?.trim()) return Response.json({ error: 'bad_request', message: 'Pass a city, ZIP code or airport code as q.' }, { status: 400, headers: { 'cache-control': 'no-store' } });
	const places = searchPlaces(q).map(({ name, detail, path }) => ({ name, detail, path }));
	return Response.json({ places }, { headers: { 'cache-control': 'public, max-age=3600' } });
}
