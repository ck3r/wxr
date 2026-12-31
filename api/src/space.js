/**
 * GET /api/v1/space: space weather from NOAA's Space Weather Prediction Center, for the
 * fm column and /space. It's the same for everyone, so there is no location in the request;
 * the page works out what it means for one place (aurora, day or night).
 *
 *   scales       NOAA's 0–5 scales right now: R radio blackouts, S radiation, G magnetic storms
 *   kp           planetary magnetic activity, 0–9, estimated each minute
 *   kpPast       three-hour steps that have ended, the last 24 hours
 *   kpForecast   three-hour steps from the current one on, about three days
 *   xray, flare  the sun's X-ray level now, and the latest flare's peak (A < B < C < M < X)
 *   solarFlux    10.7 cm radio flux, measured three times a day
 *
 * A part that fails or is out of date is null and listed in `errors`.
 *
 * GET /api/v1/space/{aurora.json, xrays.json, sun.jpg}: three NOAA files as they are, for the
 * charts on /space. They go through here so the browser never contacts NOAA (site/privacy.html).
 * The aurora map is 925 KB, too much to parse in a free Worker's 10 ms, so the page trims it.
 */
const BASE = 'https://services.swpc.noaa.gov';
const USER_AGENT = 'wxr.fm (https://wxr.fm)';
const TIMEOUT_MS = 8000;
const TTL = { ok: 300, partial: 60 };
const HOUR = 3600e3;

/** SWPC times are UTC, and most don't say so. */
const time = (s) => Date.parse(/Z$/.test(s) ? s : `${s.replace(' ', 'T')}Z`);
const number = (v) => (v == null || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));
const flareClass = (s) => (/^[ABCMX]\d/.test(s ?? '') ? s : null);

/** [path, oldest usable age in ms, (data, now) → { time, ...fields }] */
const PARTS = {
	scales: ['/products/noaa-scales.json', 2 * HOUR, (d) => {
		const now = d['0'];
		const level = (k) => number(now[k]?.Scale);
		return { time: time(`${now.DateStamp}T${now.TimeStamp}`), scales: { R: level('R'), S: level('S'), G: level('G') } };
	}],
	kp: ['/json/planetary_k_index_1m.json', 2 * HOUR, (d) => {
		const last = d.at(-1);
		return { time: time(last.time_tag), kp: { value: number(last.estimated_kp), time: new Date(time(last.time_tag)).toISOString() } };
	}],
	kpForecast: ['/products/noaa-planetary-k-index-forecast.json', Infinity, (d, now) => {
		const steps = d.map((p) => ({ start: time(p.time_tag), end: time(p.time_tag) + 3 * HOUR, kp: number(p.kp) })).filter((p) => p.kp != null && p.end > now - 24 * HOUR);
		const list = (some) => some.map((p) => ({ start: new Date(p.start).toISOString(), end: new Date(p.end).toISOString(), kp: p.kp }));
		const ahead = steps.filter((p) => p.end > now);
		if (!ahead.length) throw new Error('no forecast steps ahead');
		return { time: now, kpPast: list(steps.filter((p) => p.end <= now)), kpForecast: list(ahead) };
	}],
	xray: ['/json/goes/primary/xray-flares-latest.json', 2 * HOUR, (d) => {
		const f = d[0];
		const peak = flareClass(f.max_class);
		return { time: time(f.time_tag), xray: flareClass(f.current_class), flare: peak && f.max_time ? { class: peak, time: new Date(time(f.max_time)).toISOString() } : null };
	}],
	solarFlux: ['/products/summary/10cm-flux.json', 72 * HOUR, (d) => ({ time: time(d[0].time_tag), solarFlux: { value: number(d[0].flux), time: new Date(time(d[0].time_tag)).toISOString() } })],
};

export async function handleSpace(request, env, ctx, deps = {}) {
	const { fetch: doFetch = fetch, cache = caches.default, now = Date.now() } = deps;
	const key = new Request('https://wxr.fm/__cache/space/v2');
	const hit = await cache.match(key);
	if (hit) return reply(await hit.json(), 'hit');

	const body = { source: 'noaa-swpc', generated: new Date(now).toISOString(), scales: null, kp: null, kpPast: [], kpForecast: [], xray: null, flare: null, solarFlux: null, errors: [] };
	await Promise.all(
		Object.entries(PARTS).map(async ([part, [path, maxAge, read]]) => {
			try {
				const res = await doFetch(BASE + path, { headers: { 'user-agent': USER_AGENT }, signal: AbortSignal.timeout(TIMEOUT_MS) });
				if (!res.ok) throw new Error(`NOAA answered ${res.status}`);
				const { time: measured, ...fields } = read(await res.json(), now);
				if (!(now - measured <= maxAge)) throw new Error('out of date');
				Object.assign(body, fields);
			} catch (err) {
				body.errors.push({ part, message: String(err?.message ?? err) });
			}
		}),
	);
	if (body.errors.length === Object.keys(PARTS).length) {
		console.error('space: upstream failure', body.errors[0].message);
		return fail(502, 'upstream_error', "NOAA's space weather center is not responding.");
	}

	const put = cache.put(key, Response.json(body, { headers: { 'cache-control': `public, max-age=${body.errors.length ? TTL.partial : TTL.ok}` } }));
	ctx?.waitUntil ? ctx.waitUntil(put) : await put;
	return reply(body, 'miss');
}

/** name: [path, content type, seconds to cache, oldest usable age in ms] */
const FILES = {
	'aurora.json': ['/json/ovation_aurora_latest.json', 'application/json', 300, 3 * HOUR],
	'xrays.json': ['/json/goes/primary/xrays-6-hour.json', 'application/json', 120, 3 * HOUR],
	'sun.jpg': ['/images/animations/sdo-hmii/latest.jpg', 'image/jpeg', 600, 24 * HOUR],
};

/** @param {string} name  what follows /api/v1/space/ */
export async function handleSpaceFile(request, env, ctx, name, deps = {}) {
	if (!Object.hasOwn(FILES, name)) return fail(404, 'not_found', `Use one of: ${Object.keys(FILES).join(', ')}.`);
	const { fetch: doFetch = fetch, cache = caches.default, now = Date.now() } = deps;
	const [path, type, ttl, maxAge] = FILES[name];
	const key = new Request(`https://wxr.fm/__cache/space/v2/${name}`);
	const hit = await cache.match(key);
	if (hit) return hit;
	try {
		const up = await doFetch(BASE + path, { headers: { 'user-agent': USER_AGENT }, signal: AbortSignal.timeout(20_000) });
		if (!up.ok || !up.headers.get('content-type')?.toLowerCase().startsWith(type)) throw new Error(`${name}: ${up.status} ${up.headers.get('content-type')}`);
		const modified = up.headers.get('last-modified');
		if (modified && now - Date.parse(modified) > maxAge) throw new Error(`${name}: out of date`);
		const res = new Response(up.body, { headers: { 'content-type': type, 'cache-control': `public, max-age=${ttl}` } });
		const put = cache.put(key, res.clone());
		ctx?.waitUntil ? ctx.waitUntil(put) : await put;
		return res;
	} catch (err) {
		console.error('space: upstream failure', err?.message ?? err);
		return fail(502, 'upstream_error', "NOAA's space weather center is not responding.");
	}
}

const fail = (status, error, message) => Response.json({ error, message }, { status, headers: { 'cache-control': 'no-store' } });
const reply = (body, state) => Response.json(body, { headers: { 'cache-control': 'public, max-age=60', 'x-wxr-cache': state } });
