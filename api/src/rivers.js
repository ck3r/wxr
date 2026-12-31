/**
 * GET /api/v1/rivers?place=  or ?lat=&lon=: the river gauges nearest a place, for /field.
 *
 * From NOAA's National Water Prediction Service (api.water.noaa.gov, no key), which carries
 * USGS and other gauges with flood levels and forecasts added.
 *
 * NOAA allows 10 requests per 5 minutes per address (December 2026; its docs don't say so), and
 * Workers share addresses. So we ask for one-degree tiles, which everyone inside shares, keep
 * the last good copy of each for 6 hours in case NOAA refuses, and pause after a refusal.
 *
 *   gauges[]  id, name, lat, lon, distance, flood, time
 *             stage     height of the water on the gauge's own scale; compare it only with itself
 *             flow      either can be null; not every gauge measures both
 *             forecast  the highest point ahead, { stage, flow, flood, time }, or null
 *   flood     'none' 'low' 'action' 'minor' 'moderate' 'major', or null if nobody has set levels
 */
import { UNITS, field, geohashCenter, geohashEncode, haversine } from './model.js';
import { readCoords } from './now.js';

const BASE = 'https://api.water.noaa.gov/nwps/v1/gauges';
const USER_AGENT = 'wxr.fm (https://wxr.fm)';
const TIMEOUT_MS = 10_000;
const FRESH_MS = 900e3; // most gauges report every 15 minutes
const PAUSE_S = 60;
const MARGIN_M = 50_000; // asked for around each tile, so it's also how far away a gauge can be
const MAX_AGE_MS = 6 * 3600e3;
const COUNT = 3;

const FT = 0.3048;
const KCFS = 28.316846592; // thousand cubic feet per second → m³/s
const FLOOD = { no_flooding: 'none', low_threshold: 'low', action: 'action', minor: 'minor', moderate: 'moderate', major: 'major' };

/** NOAA puts height or flow first, depending on the gauge, and -999 for nothing. */
function reading(s) {
	const pick = (unit) => [[s?.primary, s?.primaryUnit], [s?.secondary, s?.secondaryUnit]].find(([v, u]) => u === unit && typeof v === 'number' && v > -900)?.[0];
	const [ft, kcfs] = [pick('ft'), pick('kcfs')];
	if (ft == null && kcfs == null) return null;
	return {
		stage: field(ft == null ? null : ft * FT, UNITS.distance, 'nwps', 'high'),
		flow: field(kcfs == null ? null : kcfs * KCFS, UNITS.flow, 'nwps', 'high'),
		flood: FLOOD[s.floodCategory] ?? null,
		time: s.validTime,
	};
}

/** NOAA's list for a tile, cut down to the working river gauges. */
export function readGauges(list) {
	return list
		// HG and QR are river height and flow. The rest are reservoirs, tides and dam tailwater.
		.filter((g) => /^(HG|QR)/.test(g.pedts?.observed ?? '') && !/\btid(e|al)\b/i.test(g.name))
		.map((g) => ({ id: g.lid, name: g.name, lat: g.latitude, lon: g.longitude, seen: reading(g.status?.observed), ahead: reading(g.status?.forecast) }))
		.filter((g) => g.seen);
}

export function nearestGauges(gauges, { lat, lon }, now) {
	return gauges
		.map((g) => ({ ...g, m: haversine(lat, lon, g.lat, g.lon) }))
		.filter((g) => g.m <= MARGIN_M && now - Date.parse(g.seen.time) <= MAX_AGE_MS)
		.sort((a, b) => a.m - b.m)
		// NOAA lists some gauges twice under two names, with the very same readings.
		.filter((g, i, all) => !all.slice(0, i).some((o) => o.seen.time === g.seen.time && o.seen.flow.value != null && o.seen.flow.value === g.seen.flow.value && o.seen.stage.value === g.seen.stage.value))
		.slice(0, COUNT)
		.map(({ m, seen, ahead, ...g }) => ({ ...g, distance: field(m, UNITS.distance, 'nwps', 'high'), ...seen, forecast: ahead && Date.parse(ahead.time) > now ? ahead : null }));
}

export async function handleRivers(request, env, ctx, deps = {}) {
	const { fetch: doFetch = fetch, cache = caches.default, now = Date.now() } = deps;
	const coords = readCoords(request);
	if (coords.error) return json({ error: coords.status === 404 ? 'unknown_place' : 'bad_request', message: coords.error }, coords.status ?? 400, 'no-store');

	const at = geohashCenter(geohashEncode(coords.lat, coords.lon, 6));
	const [south, west] = [Math.floor(at.lat), Math.floor(at.lon)];
	const key = new Request(`https://wxr.fm/__cache/rivers/v1/${south},${west}`);
	const paused = new Request('https://wxr.fm/__cache/rivers/v1/paused');
	const store = (k, body, seconds) => {
		const put = cache.put(k, json(body, 200, `public, max-age=${seconds}`));
		return ctx?.waitUntil ? ctx.waitUntil(put) : put;
	};

	let tile = await cache.match(key).then((hit) => hit?.json());
	if (!(now - tile?.time < FRESH_MS)) {
		try {
			if (await cache.match(paused)) throw new Error('paused after a refusal');
			const dLat = MARGIN_M / 111_000;
			const dLon = dLat / Math.cos((Math.min(Math.abs(at.lat) + 1, 80) * Math.PI) / 180);
			const box = { 'bbox.xmin': west - dLon, 'bbox.ymin': south - dLat, 'bbox.xmax': west + 1 + dLon, 'bbox.ymax': south + 1 + dLat };
			const q = new URLSearchParams({ ...Object.fromEntries(Object.entries(box).map(([k, v]) => [k, v.toFixed(2)])), srid: 'EPSG_4326' });
			const res = await doFetch(`${BASE}?${q}`, { headers: { 'user-agent': USER_AGENT }, signal: AbortSignal.timeout(TIMEOUT_MS) });
			if (res.status === 429) await store(paused, {}, PAUSE_S);
			if (!res.ok) throw new Error(`NOAA answered ${res.status}`);
			const { gauges } = await res.json();
			if (!Array.isArray(gauges)) throw new Error('NOAA sent no gauge list');
			tile = { time: now, gauges: readGauges(gauges) };
			await store(key, tile, MAX_AGE_MS / 1000);
		} catch (err) {
			console.error('rivers: upstream failure', err?.message ?? err);
			if (!tile) return json({ error: 'upstream_error', message: "NOAA's river gauges are not responding." }, 502, 'no-store');
		}
	}
	return json({ source: 'noaa-nwps', generated: new Date(tile.time).toISOString(), gauges: nearestGauges(tile.gauges, at, now) }, 200, coords.from === 'ip' ? 'no-store' : 'public, max-age=300');
}

const json = (body, status, cacheControl) => Response.json(body, { status, headers: { 'cache-control': cacheControl } });
