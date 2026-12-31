import { describe, it, expect } from 'vitest';
import { handleRivers } from '../src/rivers.js';

const NOW = Date.parse('2026-12-31T18:00:00Z');
const obs = (o = {}) => ({ primary: 10, primaryUnit: 'ft', secondary: 0.5, secondaryUnit: 'kcfs', floodCategory: 'no_flooding', validTime: '2026-12-31T17:45:00Z', ...o });
const none = { primary: -999, primaryUnit: '', secondary: -999, secondaryUnit: '', floodCategory: 'fcst_not_current', validTime: '0001-01-01T00:00:00Z' };
const gauge = (lid, lat, { name = `${lid} River`, code = 'HGIRG', observed = obs(), forecast = none } = {}) => ({ lid, name, latitude: lat, longitude: -116.2, pedts: { observed: code }, status: { observed, forecast } });

/** A cache that remembers, as Cloudflare's does. */
const memory = () => {
	const m = new Map();
	return { m, match: async (k) => m.get(k.url)?.clone(), put: async (k, res) => void m.set(k.url, res) };
};
const run = (up, { cache = memory(), now = NOW, q = 'lat=43.6&lon=-116.2' } = {}) =>
	handleRivers(new Request(`https://wxr.fm/api/v1/rivers?${q}`), {}, undefined, { cache, now, fetch: async (url) => up(new URL(url)) });
const list = (...gauges) => () => Response.json({ gauges });

describe('/api/v1/rivers', () => {
	it('gives the nearest gauges in SI units, with the peak ahead', async () => {
		const res = await run(list(
			gauge('FAR', 43.9, { observed: obs({ primary: 1 }) }),
			gauge('NEAR', 43.61, { forecast: obs({ primary: 14, floodCategory: 'minor', validTime: '2027-01-02T00:00:00Z' }) }),
			// Some gauges put flow first.
			gauge('FLOW', 43.7, { code: 'QRIRZ', observed: { primary: 2, primaryUnit: 'kcfs', secondary: -999, secondaryUnit: 'ft', floodCategory: 'not_defined', validTime: '2026-12-31T17:00:00Z' } }),
		));
		const { gauges } = await res.json();
		expect(gauges.map((g) => g.id)).toEqual(['NEAR', 'FLOW', 'FAR']);
		expect(gauges[0]).toMatchObject({ stage: { value: 3.05, unit: 'm' }, flow: { value: 14.16, unit: 'm3/s' }, flood: 'none', forecast: { stage: { value: 4.27 }, flood: 'minor' } });
		expect(gauges[1]).toMatchObject({ stage: { value: null }, flow: { value: 56.63 }, flood: null, forecast: null });
	});

	it('leaves out reservoirs, tides, old readings, repeats and far-off gauges', async () => {
		const res = await run(list(
			gauge('LAKE', 43.6, { code: 'HPIRG' }),
			gauge('TIDE', 43.6, { name: 'Bay Tide Gauge' }),
			gauge('OLD', 43.6, { observed: obs({ validTime: '2026-12-31T09:00:00Z' }) }),
			gauge('DEAD', 43.6, { observed: none }),
			gauge('GOOD', 43.65),
			gauge('SAME', 43.66),
			gauge('FAR', 44.3, { observed: obs({ primary: 3 }) }),
		));
		expect((await res.json()).gauges.map((g) => g.id)).toEqual(['GOOD']);
	});

	it('asks NOAA for a whole tile, once for everyone in it', async () => {
		const asked = [];
		const up = (url) => (asked.push(url), Response.json({ gauges: [gauge('A', 43.6)] }));
		const cache = memory();
		await run(up, { cache });
		await run(up, { cache, q: 'lat=43.9&lon=-116.7' });
		expect(asked).toHaveLength(1);
		const box = ['xmin', 'ymin', 'xmax', 'ymax'].map((k) => Number(asked[0].searchParams.get(`bbox.${k}`)));
		expect(box[0]).toBeLessThan(-117.5);
		expect(box[1]).toBeCloseTo(42.55);
		expect(box[2]).toBeGreaterThan(-115.5);
		expect(box[3]).toBeCloseTo(44.45);
	});

	it('uses the last good copy when NOAA refuses, and waits before asking again', async () => {
		const cache = memory();
		await run(list(gauge('A', 43.6)), { cache });
		let asked = 0;
		const refuse = () => (asked++, new Response('slow down', { status: 429 }));
		const later = { cache, now: NOW + 3600e3 };
		const body = await (await run(refuse, later)).json();
		expect(body).toMatchObject({ generated: '2026-12-31T18:00:00.000Z', gauges: [{ id: 'A' }] });
		await run(refuse, later);
		expect(asked).toBe(1);
		expect([...cache.m].find(([k]) => k.endsWith('/paused'))[1].headers.get('cache-control')).toBe('public, max-age=60');
	});

	it('says so when there is nothing to fall back on', async () => {
		const res = await run(() => new Response('no', { status: 500 }));
		expect(res.status).toBe(502);
		expect(res.headers.get('cache-control')).toBe('no-store');
		expect((await run(list(), { q: 'place=nowhere-zz' })).status).toBe(404);
	});
});
