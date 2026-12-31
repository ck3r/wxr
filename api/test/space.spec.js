import { describe, it, expect } from 'vitest';
import { handleSpace, handleSpaceFile } from '../src/space.js';

const NOW = Date.parse('2026-12-31T10:28:00Z');
const FEEDS = {
	'/products/noaa-scales.json': { 0: { DateStamp: '2026-12-31', TimeStamp: '10:27:00', R: { Scale: '1' }, S: { Scale: '0' }, G: { Scale: '2' } } },
	'/json/planetary_k_index_1m.json': [{ time_tag: '2026-12-31T10:23:00', estimated_kp: 3 }, { time_tag: '2026-12-31T10:24:00', estimated_kp: 3.33 }],
	'/products/noaa-planetary-k-index-forecast.json': [
		{ time_tag: '2026-12-30T06:00:00', kp: 6 },
		{ time_tag: '2026-12-31T06:00:00', kp: 2.33 },
		{ time_tag: '2026-12-31T09:00:00', kp: 3 },
		{ time_tag: '2026-12-31T12:00:00', kp: 4.67 },
	],
	'/json/goes/primary/xray-flares-latest.json': [{ time_tag: '2026-12-31T10:25:00Z', current_class: 'B6.7', max_time: '2026-12-31T03:58:00Z', max_class: 'C1.1' }],
	'/products/summary/10cm-flux.json': [{ flux: 111, time_tag: '2026-12-30T20:00:00' }],
};

const run = (changes = {}, cache = { match: async () => undefined, put: async () => {} }) =>
	handleSpace(new Request('https://wxr.fm/api/v1/space'), {}, undefined, {
		now: NOW,
		cache,
		fetch: async (url) => {
			const path = new URL(url).pathname;
			const data = path in changes ? changes[path] : FEEDS[path];
			return data === undefined ? new Response('no', { status: 500 }) : Response.json(data);
		},
	});

describe('/api/v1/space', () => {
	it('puts the five feeds together, with times in UTC', async () => {
		const res = await run();
		expect(res.status).toBe(200);
		expect(await res.json()).toEqual({
			source: 'noaa-swpc',
			generated: '2026-12-31T10:28:00.000Z',
			scales: { R: 1, S: 0, G: 2 },
			kp: { value: 3.33, time: '2026-12-31T10:24:00.000Z' },
			// The step we're in counts as forecast. Past steps go back 24 hours.
			kpPast: [{ start: '2026-12-31T06:00:00.000Z', end: '2026-12-31T09:00:00.000Z', kp: 2.33 }],
			kpForecast: [
				{ start: '2026-12-31T09:00:00.000Z', end: '2026-12-31T12:00:00.000Z', kp: 3 },
				{ start: '2026-12-31T12:00:00.000Z', end: '2026-12-31T15:00:00.000Z', kp: 4.67 },
			],
			xray: 'B6.7',
			flare: { class: 'C1.1', time: '2026-12-31T03:58:00.000Z' },
			solarFlux: { value: 111, time: '2026-12-30T20:00:00.000Z' },
			errors: [],
		});
	});

	it('leaves out parts that failed, changed shape or are out of date', async () => {
		let ttl;
		const body = await (
			await run(
				{ '/products/noaa-scales.json': { nope: 1 }, '/json/planetary_k_index_1m.json': [{ time_tag: '2026-12-30T10:24:00', estimated_kp: 9 }], '/products/summary/10cm-flux.json': undefined },
				{ match: async () => undefined, put: async (_, res) => void (ttl = res.headers.get('cache-control')) },
			)
		).json();
		expect(body).toMatchObject({ scales: null, kp: null, solarFlux: null, xray: 'B6.7' });
		expect(body.errors.map((e) => e.part).sort()).toEqual(['kp', 'scales', 'solarFlux']);
		expect(ttl).toBe('public, max-age=60');
	});

	it('says so when NOAA is down', async () => {
		const res = await run(Object.fromEntries(Object.keys(FEEDS).map((k) => [k, undefined])));
		expect(res.status).toBe(502);
		expect(res.headers.get('cache-control')).toBe('no-store');
	});
});

describe('/api/v1/space/{file}', () => {
	const get = (name, up, cache = { match: async () => undefined, put: async () => {} }) =>
		handleSpaceFile(new Request(`https://wxr.fm/api/v1/space/${name}`), {}, undefined, name, { now: NOW, cache, fetch: async (url) => up(new URL(url).pathname) });
	const jpeg = (headers) => new Response('photo', { headers: { 'content-type': 'image/jpeg', ...headers } });

	it('passes NOAA files on as they are, and caches them', async () => {
		let asked, stored;
		const cache = { match: async () => undefined, put: async (_, res) => void (stored = await new Response(res.body).text()) };
		const res = await get('sun.jpg', (path) => ((asked = path), jpeg({ 'last-modified': 'Thu, 31 Dec 2026 10:20:00 GMT', 'set-cookie': 'a=1' })), cache);
		expect(asked).toBe('/images/animations/sdo-hmii/latest.jpg');
		expect(res.headers.get('content-type')).toBe('image/jpeg');
		expect(res.headers.get('cache-control')).toBe('public, max-age=600');
		expect(res.headers.get('set-cookie')).toBeNull();
		expect([await new Response(res.body).text(), stored]).toEqual(['photo', 'photo']);
	});

	it.each([
		['an error', () => new Response('no', { status: 500 })],
		['the wrong type of file', () => new Response('<html>', { headers: { 'content-type': 'text/html' } })],
		['an old file', () => jpeg({ 'last-modified': 'Tue, 29 Dec 2026 10:20:00 GMT' })],
	])('answers 502 for %s', async (_, up) => {
		const res = await get('sun.jpg', up);
		expect(res.status).toBe(502);
		expect(res.headers.get('cache-control')).toBe('no-store');
	});

	it.each(['', 'nope.json', 'toString', '../scales'])('has no file called "%s"', async (name) => {
		expect((await get(name, () => { throw new Error('should not ask NOAA'); })).status).toBe(404);
	});
});
