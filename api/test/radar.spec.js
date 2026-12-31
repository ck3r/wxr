import { describe, it, expect } from 'vitest';
import { SELF } from 'cloudflare:test';
import { handleRadar, pickFrames, regionFor } from '../src/radar.js';

const NOW = Date.parse('2026-12-31T03:30:00Z');
const PNG = new Uint8Array([137, 80, 78, 71]);
const times = (newest, n = 60) => Array.from({ length: n }, (_, i) => newest - i * 120e3);

function fakeNoaa({ newest = NOW - 107e3, status = 200, image = 'image/png', none = false } = {}) {
	const calls = [];
	const fetch = async (url) => {
		calls.push(new URL(url));
		if (url.includes('GetCapabilities')) {
			const list = none ? '' : times(newest).map((t) => new Date(t).toISOString()).join(',');
			return new Response(`<Layer><Dimension name="time" default="x" units="ISO8601">${list}</Dimension></Layer>`, { status });
		}
		return new Response(PNG, { status, headers: { 'content-type': image } });
	};
	return { fetch, calls };
}
function memoryCache() {
	const store = new Map();
	return { store, match: async (r) => store.get(r.url)?.clone(), put: async (r, res) => void store.set(r.url, res.clone()) };
}
const get = (path, noaa, cache = memoryCache()) => handleRadar(new Request('https://wxr.fm/'), {}, undefined, path, { fetch: noaa.fetch, cache, now: NOW });

describe('/api/v1/radar', () => {
	it('lists frames for the last hour, oldest first, ending with the newest', async () => {
		const res = await get('dnq82', fakeNoaa());
		expect(res.status).toBe(200);
		const body = await res.json();
		expect(body).toMatchObject({ geohash: 'dnq82', region: 'conus', radius: 120701 });
		const t = body.frames.map((f) => Date.parse(f.time));
		expect(t.at(-1)).toBe(NOW - 107e3);
		expect(t).toEqual([...t].sort());
		expect(t).toHaveLength(7);
		expect(body.frames.at(-1).url).toBe('/api/v1/radar/dnq82/20261231T032813Z.png');
	});

	it('keeps the same older frames as new ones arrive', () => {
		const a = pickFrames(times(NOW));
		const b = pickFrames([...times(NOW), NOW + 120e3]);
		expect(b.slice(0, -1)).toEqual(expect.arrayContaining(a.slice(1)));
	});

	it('serves a frame from NOAA once, then from the cache', async () => {
		const noaa = fakeNoaa();
		const cache = memoryCache();
		for (let i = 0; i < 2; i++) {
			const res = await get('dnq82/20261231T032813Z.png', noaa, cache);
			expect(res.status).toBe(200);
			expect(res.headers.get('content-type')).toBe('image/png');
			expect(new Uint8Array(await res.arrayBuffer())).toEqual(PNG);
		}
		expect(noaa.calls).toHaveLength(1);
		const q = noaa.calls[0].searchParams;
		expect(q.get('time')).toBe('2026-12-31T03:28:13.000Z');
		const [w, s, e, n] = q.get('bbox').split(',').map(Number);
		expect(e - w).toBeCloseTo(n - s, -1);
	});

	it.each([
		[{ status: 500 }, 'dnq82'],
		[{ none: true }, 'dnq82'],
		[{ image: 'application/vnd.ogc.se_xml' }, 'dnq82/20261231T032813Z.png'],
	])('says so, and caches nothing, when NOAA fails: %o', async (opts, path) => {
		const cache = memoryCache();
		const res = await get(path, fakeNoaa(opts), cache);
		expect(res.status).toBe(502);
		expect(cache.store.size).toBe(0);
	});

	it('does not pass off old radar as current', async () => {
		expect((await get('dnq82', fakeNoaa({ newest: NOW - 4 * 3600e3 }))).status).toBe(503);
	});

	it.each(['gcpuv', 'dnq82/20261231T040000Z.png', 'dnq82/20261230T032813Z.png', 'dnq82/x.png', 'dnq8', 'dnq82/../x', ''])('answers 404 without asking NOAA for %s', async (path) => {
		const noaa = fakeNoaa();
		expect((await get(path, noaa)).status).toBe(404);
		expect(noaa.calls).toHaveLength(0);
	});

	it('knows every US radar region', () => {
		const at = (lat, lon) => regionFor({ lat, lon });
		expect([at(35, -81), at(24.6, -81.8), at(61, -150), at(55.3, -131.6), at(21, -158), at(18.5, -66), at(13.4, 144.8), at(-14.3, -170.7)]).toEqual(['conus', 'conus', 'alaska', 'alaska', 'hawaii', 'carib', 'guam', null]);
	});

	it('is routed through the Worker', async () => {
		expect((await SELF.fetch('https://wxr.fm/api/v1/radar/gcpuv')).status).toBe(404);
		expect((await SELF.fetch('https://wxr.fm/api/v1/radar/dnq82', { method: 'POST' })).status).toBe(405);
	});
});
