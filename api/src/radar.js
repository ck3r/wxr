/**
 * NOAA radar for the scope on the home page (BACKLOG B-2).
 *
 *   GET /api/v1/radar/{geohash5}              → the frames available for the last hour
 *   GET /api/v1/radar/{geohash5}/{time}.png   → one frame, e.g. 20261231T032813Z
 *
 * Frames are MRMS base reflectivity, a square centered on the cell. They go through here so a
 * visitor's browser never contacts NOAA (site/privacy.html), and so a cell's visitors share them.
 * Frame times come from NOAA's own list: asked for a time it doesn't have, NOAA can answer
 * with an empty picture, which would look like "no rain".
 */
import { geohashCenter } from './model.js';

const BASE = 'https://opengeo.ncep.noaa.gov/geoserver';
const USER_AGENT = 'wxr.fm (https://wxr.fm)';
const TIMEOUT_MS = 10_000;
export const RADIUS_M = 75 * 1609.344;
const PIXELS = 440;
const HOUR = 3600e3;
const STEP = 600e3;
const MAX_AGE = 3 * HOUR;

/** NOAA's radar mosaics: [name, south, north, west, east]. */
const REGIONS = [
	['conus', 20, 55, -130, -60],
	['alaska', 50, 72, -176, -126],
	['hawaii', 15, 26, -164, -151],
	['carib', 10, 25, -90, -60],
	['guam', 9, 18, 140, 150],
];
export const regionFor = ({ lat, lon }) => REGIONS.find(([, s, n, w, e]) => lat >= s && lat <= n && lon >= w && lon <= e)?.[0] ?? null;

const layerUrl = (region, params) => `${BASE}/${region}/${region}_bref_qcd/ows?${new URLSearchParams({ service: 'WMS', ...params })}`;

/** "2026-12-31T03:28:13.000Z" ↔ "20261231T032813Z" */
const compact = (ms) => new Date(ms).toISOString().replace(/[-:]|\.\d+/g, '');
const parseCompact = (s) => {
	const m = s.match(/^(\d{4})(\d\d)(\d\d)T(\d\d)(\d\d)(\d\d)Z$/);
	return m ? Date.parse(`${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6]}Z`) : NaN;
};

/**
 * The newest frame, and the first one after each ten-minute mark in the hour before it.
 * Fixed marks keep the choice the same from one minute to the next, so frames stay cached.
 */
export function pickFrames(times) {
	const sorted = times.filter(Number.isFinite).sort((a, b) => a - b);
	const newest = sorted.at(-1);
	if (newest == null) return [];
	const picked = new Set();
	for (let mark = Math.ceil((newest - HOUR) / STEP) * STEP; mark < newest; mark += STEP) {
		picked.add(sorted.find((t) => t >= mark));
	}
	return [...picked.add(newest)];
}

/** @param {string} path  what follows /api/v1/radar/ */
export async function handleRadar(request, env, ctx, path, deps = {}) {
	const m = path.match(/^([0-9b-hjkmnp-z]{5})(?:\/(\w+)\.png)?$/);
	if (!m) return fail(404, 'not_found', 'Use /api/v1/radar/{geohash} with a 5-character geohash.');
	const [, geohash, stamp] = m;
	const center = geohashCenter(geohash);
	const region = regionFor(center);
	if (!region) return fail(404, 'no_radar', 'There is no radar coverage for this place.');

	const { fetch: doFetch = fetch, cache = caches.default, now = Date.now() } = deps;
	const get = (url) => doFetch(url, { headers: { 'user-agent': USER_AGENT }, signal: AbortSignal.timeout(TIMEOUT_MS) });
	const cached = async (key, ttl, make) => {
		const req = new Request(`https://wxr.fm/__cache/radar/v1/${key}`);
		const hit = await cache.match(req);
		if (hit) return hit;
		const res = await make();
		res.headers.set('cache-control', `public, max-age=${ttl}`);
		const put = cache.put(req, res.clone());
		ctx?.waitUntil ? ctx.waitUntil(put) : await put;
		return res;
	};

	try {
		if (stamp) {
			const time = parseCompact(stamp);
			if (!(time <= now && time > now - MAX_AGE)) return fail(404, 'no_frame', 'Frames are kept for about two hours.');
			const res = await cached(`${geohash}/${stamp}`, MAX_AGE / 1000, async () => {
				const up = await get(layerUrl(region, { version: '1.1.1', request: 'GetMap', layers: `${region}_bref_qcd`, styles: '', format: 'image/png', transparent: 'true', srs: 'EPSG:3857', bbox: bbox(center).join(','), width: PIXELS, height: PIXELS, time: new Date(time).toISOString() }));
				// WMS reports errors as XML with status 200.
				if (!up.ok || !up.headers.get('content-type')?.startsWith('image/png')) throw new Error(`NOAA radar image: ${up.status} ${up.headers.get('content-type')}`);
				return new Response(up.body, { headers: { 'content-type': 'image/png' } });
			});
			return new Response(res.body, { headers: { 'content-type': 'image/png', 'cache-control': 'public, max-age=7200, immutable' } });
		}

		const list = await cached(`times/${region}`, 120, async () => {
			const up = await get(layerUrl(region, { version: '1.3.0', request: 'GetCapabilities' }));
			const text = up.ok ? await up.text() : '';
			const times = text.match(/<Dimension[^>]*name="time"[^>]*>([^<]+)</)?.[1].split(',').map((t) => Date.parse(t.trim())).filter(Number.isFinite) ?? [];
			if (!times.length) throw new Error(`NOAA radar times: ${up.status}, none found`);
			return Response.json(times);
		});
		const frames = pickFrames(await list.json()).filter((t) => t <= now && t > now - MAX_AGE + STEP);
		if (!frames.length) return fail(503, 'radar_stale', 'NOAA has no recent radar right now.');
		return Response.json(
			{ geohash, center, radius: Math.round(RADIUS_M), region, source: 'noaa-mrms', frames: frames.map((t) => ({ time: new Date(t).toISOString(), url: `/api/v1/radar/${geohash}/${compact(t)}.png` })) },
			{ headers: { 'cache-control': 'public, max-age=60' } },
		);
	} catch (err) {
		console.error('radar: upstream failure', err?.message ?? err);
		return fail(502, 'upstream_error', 'NOAA radar is not responding. Try again in a few minutes.');
	}
}

/** Web Mercator stretches with latitude, so widen the box to keep RADIUS_M true on the ground. */
function bbox({ lat, lon }) {
	const k = 20037508.342789244 / 180;
	const x = lon * k;
	const y = (Math.log(Math.tan(((90 + lat) * Math.PI) / 360)) / (Math.PI / 180)) * k;
	const h = RADIUS_M / Math.cos((lat * Math.PI) / 180);
	return [x - h, y - h, x + h, y + h].map(Math.round);
}

const fail = (status, error, message) => Response.json({ error, message }, { status, headers: { 'cache-control': 'no-store' } });
