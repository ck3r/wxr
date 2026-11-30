/**
 * wxr.fm Worker
 *
 * Requests under /api/* run through here (see run_worker_first in wrangler.jsonc).
 * Every other path is served straight from ../site by Cloudflare's asset layer and
 * never reaches this code, except as a fallback through env.ASSETS.
 */

import { handleNow } from './now.js';

const json = (body, init = {}) =>
	Response.json(body, {
		...init,
		headers: { 'cache-control': 'no-store', ...init.headers },
	});

/** Route table for /api/*. Handlers get (request, env, ctx). */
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
};

export default {
	async fetch(request, env, ctx) {
		const { pathname } = new URL(request.url);

		if (pathname.startsWith('/api/')) {
			const handler = routes[pathname.replace(/\/+$/, '')];
			if (!handler) return json({ error: 'not_found', path: pathname }, { status: 404 });
			if (request.method !== 'GET' && request.method !== 'HEAD') {
				return json({ error: 'method_not_allowed' }, { status: 405, headers: { allow: 'GET, HEAD' } });
			}
			return handler(request, env, ctx);
		}

		return env.ASSETS.fetch(request);
	},
};
