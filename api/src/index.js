/**
 * wxr.fm Worker
 *
 * Requests under /api/* run through here (see run_worker_first in wrangler.jsonc).
 * Files in ../site are served by Cloudflare's asset layer without reaching this code.
 * Paths that match no file land here too: location URLs get the app, the rest get a 404.
 */

import { handleIngest } from './ingest.js';
import { handleNow } from './now.js';
import { findPlace, handlePlaces } from './places.js';
import { redactCoords } from './privacy.js';
import { handleRadar } from './radar.js';
import { handleRivers } from './rivers.js';
import { handleSpace, handleSpaceFile } from './space.js';
import { handleStation } from './station.js';

const json = (body, init = {}) =>
	Response.json(body, {
		...init,
		headers: { 'cache-control': 'no-store', ...init.headers },
	});

/** Stations POST here; the rest of the path is their key. */
const INGEST = '/api/v1/ingest/';

/** Radar frames; the rest of the path is a geohash and maybe a time. */
const RADAR = '/api/v1/radar/';

/** Space weather files for the charts on /space. */
const SPACE = '/api/v1/space/';

/** Route table for GET /api/*. Handlers get (request, env, ctx). */
const routes = {
	'/api/health': () => json({ status: 'ok', time: new Date().toISOString() }),

	// Cloudflare's own IP geolocation: replaces ipstack, no key needed.
	'/api/v1/whereami': (request) => {
		const cf = request.cf ?? {};
		return json({
			city: cf.city ?? null,
			region: cf.regionCode ?? cf.region ?? null,
			country: cf.country ?? null,
			lat: cf.latitude ? Number(cf.latitude) : null,
			lon: cf.longitude ? Number(cf.longitude) : null,
			timezone: cf.timezone ?? null,
			source: 'ip',
			accuracy: 'city',
		});
	},

	// Current conditions, forecast and alerts for a point (NWS, US only).
	'/api/v1/now': handleNow,

	// Place search: cities, ZIP codes and airports.
	'/api/v1/places': handlePlaces,

	// River levels, flow and flood status near a point (NOAA).
	'/api/v1/rivers': handleRivers,

	// Solar flares, magnetic storms and what drives them (NOAA). The same for everyone.
	'/api/v1/space': handleSpace,

	// A station's own latest readings, for whoever has its key.
	'/api/v1/station': handleStation,
};

/**
 * True for paths that name a place: /charlotte-nc, /28202, /clt, /dnq8bg or /lat,lon.
 * The front end passes the path to /api/v1/now?place=, which uses the same findPlace().
 * Anything else must 404, because the app would show the visitor's own weather instead.
 */
export function isLocationPath(pathname) {
	try {
		return findPlace(decodeURIComponent(pathname).replace(/^\/|\/$/g, '')) != null;
	} catch {
		return false;
	}
}

/** Pages that can be about one place, at /{place}/{page}, like /boise-id/space. */
const PLACE_PAGES = ['field', 'sky', 'space'];
function pageFor(pathname) {
	const [, place, page] = pathname.match(/^(\/.+)\/([a-z]+)\/?$/) ?? [];
	if (PLACE_PAGES.includes(page) && isLocationPath(place)) return `/${page}`;
	return isLocationPath(pathname) ? '/' : null;
}

async function notFoundPage(request, env) {
	const page = await env.ASSETS.fetch(new URL('/404', request.url));
	const headers = new Headers(page.headers);
	headers.set('cache-control', 'no-store');
	headers.delete('etag');
	return new Response(page.body, { status: 404, headers });
}

export default {
	async fetch(request, env, ctx) {
		const { pathname } = new URL(request.url);

		if (pathname.startsWith('/api/')) {
			const path = pathname.replace(/\/+$/, '');
			const isIngest = path.startsWith(INGEST);
			const handler = isIngest ? () => handleIngest(request, env, path.slice(INGEST.length)) : path.startsWith(RADAR) ? () => handleRadar(request, env, ctx, path.slice(RADAR.length)) : path.startsWith(SPACE) ? () => handleSpaceFile(request, env, ctx, path.slice(SPACE.length)) : routes[path];
			if (!handler) return json({ error: 'not_found', path: pathname }, { status: 404 });
			const allow = isIngest ? ['POST'] : ['GET', 'HEAD'];
			if (!allow.includes(request.method)) {
				return json({ error: 'method_not_allowed' }, { status: 405, headers: { allow: allow.join(', ') } });
			}
			try {
				return await handler(request, env, ctx);
			} catch (err) {
				console.error('api: unhandled error', redactCoords(err?.stack ?? err));
				return json({ error: 'internal_error', message: 'Something went wrong on our side.' }, { status: 500 });
			}
		}

		const page = pageFor(pathname);
		if (page) return env.ASSETS.fetch(new Request(new URL(page, request.url), request));

		// Normally the asset layer has already served any real file. Check anyway, so a request
		// that reaches the Worker directly gets the page instead of a 404.
		const file = await env.ASSETS.fetch(request);
		if (file.status !== 404) return file;
		return notFoundPage(request, env);
	},
};
