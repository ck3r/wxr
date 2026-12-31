/**
 * GET /api/v1/now?lat=&lon=   or ?place=charlotte-nc (anything src/places.js can find)
 *
 * Without a place it uses Cloudflare's IP location, so the front end can make one call.
 * Requests are snapped to the center of their geohash-6 cell (~1 km) and cached per
 * cell, so everyone in the same cell shares one set of NWS calls.
 */
import { geohashEncode, geohashCenter, geohashSpread } from './model.js';
import { redactCoords } from './privacy.js';
import { findPlace } from './places.js';
import * as nws from './providers/nws.js';

const CACHE_VERSION = 'v7';
const TTL = { ok: 600, partial: 60, outside: 86400 }; // seconds
const CLIENT_MAX_AGE = 300;
/** ?refresh=1 skips a cached copy at least this old, so one cell can't be made to call NWS nonstop. */
const REFRESH_MIN_AGE_MS = 60_000;

/**
 * @param {Request} request
 * @param {{ NWS_CONTACT?: string }} env
 * @param {ExecutionContext} ctx
 * @param {{ fetch?: typeof fetch, cache?: Cache, now?: Date }} [deps]  injectable for tests
 */
export async function handleNow(request, env, ctx, deps = {}) {
	const coords = readCoords(request);
	if (coords.error) return json({ error: coords.status === 404 ? 'unknown_place' : 'bad_request', message: coords.error }, coords.status ?? 400, 'no-store');

	const geohash = geohashEncode(coords.lat, coords.lon, 6);
	const center = geohashCenter(geohash);
	const cache = deps.cache ?? caches.default;
	const key = new Request(`https://wxr.fm/__cache/now/${CACHE_VERSION}/${geohash}`);

	const now = () => deps.now ?? new Date();
	const hit = await cache.match(key);
	const cached = hit && (await hit.json());
	const refresh = new URL(request.url).searchParams.get('refresh') === '1' && now() - Date.parse(cached?.generated) >= REFRESH_MIN_AGE_MS;
	if (hit && !refresh) return finish(cached, hit.status, coords, 'hit', now());

	let body;
	let status = 200;
	let ttl;
	try {
		const r = await nws.getNow(center.lat, center.lon, {
			userAgent: nws.userAgent(env.NWS_CONTACT),
			fetch: deps.fetch,
			now: deps.now,
			// Shore towns can sit in a cell that's all water, so then look in the ~5 km cell around it.
			alternates: [geohashSpread(geohash), geohashSpread(geohash.slice(0, 5))],
		});
		body = {
			location: { ...center, geohash, name: r.place.name, timezone: r.place.timezone },
			observation: r.observation,
			forecastUpdated: r.forecastUpdated,
			hourly: r.hourly,
			daily: r.daily,
			alerts: r.alerts,
			radio: r.radio,
			county: r.county,
			sources: r.sources,
			generated: (deps.now ?? new Date()).toISOString(),
			errors: r.errors,
		};
		ttl = r.errors.length ? TTL.partial : TTL.ok;
		body.nextUpdate = new Date(now().getTime() + ttl * 1000).toISOString();
	} catch (err) {
		if (err instanceof nws.OutsideCoverageError) {
			status = 404;
			ttl = TTL.outside;
			body = { error: 'outside_coverage', message: err.message, location: { ...center, geohash } };
		} else {
			console.error('now: upstream failure', redactCoords(err?.stack ?? err));
			if (cached) return finish(cached, hit.status, coords, 'hit', now()); // a refresh failed; this is still good
			return json({ error: 'upstream_error', message: 'The National Weather Service is not responding. Try again in a few minutes.' }, 502, 'no-store');
		}
	}

	const stored = new Response(JSON.stringify(body), {
		status,
		headers: { 'content-type': 'application/json', 'cache-control': `public, max-age=${ttl}` },
	});
	const put = cache.put(key, stored);
	ctx?.waitUntil ? ctx.waitUntil(put) : await put;

	return finish(body, status, coords, 'miss', now());
}

/** Add the per-request bits that can't live in the shared cached body. */
function finish(body, status, { from, place }, cacheState, now) {
	// Seconds, so a page can count down without trusting the visitor's clock.
	if (body.nextUpdate) body.nextUpdateIn = Math.max(0, Math.round((Date.parse(body.nextUpdate) - now) / 1000));
	if (body.location) {
		body.location.from = from;
		if (place?.name) body.location.name = place.name;
		body.location.path = place?.path ?? `/${body.location.geohash}`;
	}
	// An IP-located answer belongs to one visitor: the same URL means another place for
	// someone else, or for them after they move. The per-cell edge cache still applies.
	const cc = status === 200 && from !== 'ip' ? `public, max-age=${CLIENT_MAX_AGE}` : 'no-store';
	return json(body, status, cc, { 'x-wxr-cache': cacheState });
}

/** The place a request is about: ?place=, ?lat=&lon=, or else IP location. Also used by rivers.js. */
export function readCoords(request) {
	const q = new URL(request.url).searchParams;
	const hasLat = q.has('lat');
	const hasLon = q.has('lon');

	if (q.has('place')) {
		const place = findPlace(q.get('place'));
		return place ? { lat: place.lat, lon: place.lon, from: 'place', place } : { error: "We don't know that place.", status: 404 };
	}
	if (!hasLat && !hasLon) {
		const cf = request.cf ?? {};
		const lat = Number(cf.latitude);
		const lon = Number(cf.longitude);
		if (cf.latitude == null || !Number.isFinite(lat) || !Number.isFinite(lon)) {
			return { error: 'Pass lat and lon; IP location is unavailable for this request.' };
		}
		return { lat, lon, from: 'ip' };
	}
	if (hasLat !== hasLon) return { error: 'Pass both lat and lon.' };

	const lat = Number(q.get('lat'));
	const lon = Number(q.get('lon'));
	if (q.get('lat').trim() === '' || !Number.isFinite(lat) || lat < -90 || lat > 90) {
		return { error: 'lat must be a number from -90 to 90.' };
	}
	if (q.get('lon').trim() === '' || !Number.isFinite(lon) || lon < -180 || lon > 180) {
		return { error: 'lon must be a number from -180 to 180.' };
	}
	return { lat, lon, from: 'query' };
}

const json = (body, status, cacheControl, headers = {}) =>
	Response.json(body, { status, headers: { 'cache-control': cacheControl, ...headers } });
