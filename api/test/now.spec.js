import { describe, it, expect } from 'vitest';
import { SELF } from 'cloudflare:test';
import { handleNow } from '../src/now.js';
import { redactCoords } from '../src/privacy.js';
import { parseWindSpeed, qv, userAgent } from '../src/providers/nws.js';
import { geohashEncode, geohashCenter, geohashSpread, compassToDegrees } from '../src/model.js';

const ENV = { NWS_CONTACT: 'test@example.com' };
/** The ~1 km cell that 35.2271,-80.8431 is in. */
const CELL = geohashEncode(35.2271, -80.8431, 6);
const NOW = new Date('2026-11-30T15:00:00Z');

// --- Fake NWS --------------------------------------------------------------------

const q = (unitCode, value, qualityControl = 'V') => ({ unitCode, value, qualityControl });

const fixtures = {
	points: {
		properties: {
			forecast: 'https://api.weather.gov/gridpoints/GSP/119,65/forecast',
			forecastHourly: 'https://api.weather.gov/gridpoints/GSP/119,65/forecast/hourly',
			observationStations: 'https://api.weather.gov/gridpoints/GSP/119,65/stations',
			timeZone: 'America/New_York',
			relativeLocation: { properties: { city: 'Charlotte', state: 'NC' } },
			county: 'https://api.weather.gov/zones/county/NCC119',
			nwr: { transmitter: 'WXL70', sameCode: '037119' },
		},
	},
	forecast: {
		properties: {
			updateTime: '2026-11-30T09:12:00+00:00',
			periods: [
				{
					name: 'Today',
					startTime: '2026-11-30T10:00:00-05:00',
					endTime: '2026-11-30T18:00:00-05:00',
					isDaytime: true,
					temperature: 12,
					temperatureUnit: 'C',
					probabilityOfPrecipitation: { unitCode: 'wmoUnit:percent', value: null },
					windSpeed: '10 to 20 km/h',
					windDirection: 'NW',
					shortForecast: 'Sunny',
					detailedForecast: 'Sunny, with a high near 12.',
				},
			],
		},
	},
	hourly: {
		properties: {
			periods: Array.from({ length: 60 }, (_, i) => ({
				startTime: new Date(NOW.getTime() + i * 3600e3).toISOString(),
				endTime: new Date(NOW.getTime() + (i + 1) * 3600e3).toISOString(),
				isDaytime: true,
				temperature: 10,
				temperatureUnit: 'C',
				dewpoint: q('wmoUnit:degC', 2),
				relativeHumidity: q('wmoUnit:percent', 55),
				probabilityOfPrecipitation: q('wmoUnit:percent', 20),
				windSpeed: '18 km/h',
				windDirection: 'S',
				shortForecast: 'Partly Cloudy',
			})),
		},
	},
	radio: { callSign: 'WXL70', transmitterFrequency: '162.475', siteName: 'Charlotte', siteCity: 'Spencer Mtn.', siteState: 'NC' },
	county: {
		properties: { name: 'Mecklenburg', state: 'NC' },
		geometry: { type: 'Polygon', coordinates: [[[-81, 35], [-81.001, 35], [-80.6, 35], [-80.6, 35.5], [-80.8, 35.6], [-81, 35.5], [-81, 35]]] },
	},
	stations: {
		features: [
			{ properties: { stationIdentifier: 'KSTALE', name: 'Stale Airport' }, geometry: { coordinates: [-80.9, 35.2] } },
			{ properties: { stationIdentifier: 'KCLT', name: 'Charlotte Douglas' }, geometry: { coordinates: [-80.95, 35.21] } },
		],
	},
	obs: {
		KSTALE: {
			properties: { timestamp: '2026-11-29T03:00:00+00:00', temperature: q('wmoUnit:degC', 8), textDescription: 'Clear' },
		},
		KCLT: {
			properties: {
				timestamp: '2026-11-30T14:52:00+00:00',
				textDescription: 'Mostly Cloudy',
				temperature: q('wmoUnit:degC', 11.1),
				dewpoint: q('wmoUnit:degC', 1.7, 'C'),
				relativeHumidity: q('wmoUnit:percent', 52.3, 'Z'),
				windSpeed: q('wmoUnit:km_h-1', 36),
				windGust: q('wmoUnit:km_h-1', null),
				windDirection: q('wmoUnit:degree_(angle)', 320),
				barometricPressure: q('wmoUnit:Pa', 101500),
				seaLevelPressure: q('wmoUnit:Pa', 101800),
				visibility: q('wmoUnit:m', 16090, 'X'),
				windChill: q('wmoUnit:degC', 9.5),
				heatIndex: q('wmoUnit:degC', null),
				precipitationLastHour: q('wmoUnit:mm', null),
			},
		},
	},
	alerts: {
		features: [
			{
				id: 'urn:oid:1',
				properties: {
					id: 'urn:oid:1',
					event: 'Wind Advisory',
					headline: 'Wind Advisory until 6 PM',
					severity: 'Moderate',
					urgency: 'Expected',
					certainty: 'Likely',
					effective: '2026-11-30T09:00:00-05:00',
					expires: '2026-11-30T18:00:00-05:00',
					areaDesc: 'Mecklenburg',
					description: 'Gusts to 45 mph.',
					instruction: 'Secure outdoor objects.',
				},
			},
		],
	},
};

function fakeNws({ fail = {}, outside = false, noStations = false, pointType = () => 'land' } = {}) {
	const calls = [];
	const fetch = async (url, init) => {
		calls.push({ url: String(url), ua: init?.headers?.['user-agent'] });
		const u = new URL(url);
		const ok = (body) => Response.json(body);
		const err = (status) => Response.json({ detail: 'nope' }, { status });
		if (u.pathname.startsWith('/points/')) return outside ? err(404) : fail.points ? err(500) : ok({ properties: { ...fixtures.points.properties, type: pointType(u.pathname) } });
		if (u.pathname.endsWith('/forecast/hourly')) return fail.hourly ? err(500) : ok(fixtures.hourly);
		if (u.pathname.endsWith('/forecast')) return ok(fixtures.forecast);
		if (u.pathname.endsWith('/stations')) return ok(noStations ? { features: [] } : fixtures.stations);
		if (u.pathname.startsWith('/alerts/active')) return ok(fixtures.alerts);
		if (u.pathname === '/radio/WXL70') return fail.radio ? err(fail.radio) : ok(fixtures.radio);
		if (u.pathname === '/zones/county/NCC119') return ok(fixtures.county);
		if (u.pathname === '/stations/KCLT/observations') return fail.history ? err(500) : ok({ features: ['14:52', '13:52', '11:52', '10:52', '10:20', '09:52'].map((t) => ({ properties: { timestamp: `2026-11-30T${t}:00+00:00` } })) });
		const st = u.pathname.match(/^\/stations\/(\w+)\/observations\/latest$/)?.[1];
		if (st) return ok(fixtures.obs[st]);
		return err(404);
	};
	return { fetch, calls };
}

function memoryCache() {
	const store = new Map();
	return {
		store,
		match: async (req) => store.get(req.url)?.clone(),
		put: async (req, res) => void store.set(req.url, res.clone()),
	};
}

const get = (qs, deps, init) => handleNow(new Request(`https://wxr.fm/api/v1/now${qs}`, init), ENV, undefined, { now: NOW, ...deps });

// --- Tests --------------------------------------------------------------------------

describe('/api/v1/now', () => {
	it('returns the normalized shape from NWS', async () => {
		const nws = fakeNws();
		const res = await get('?lat=35.2271&lon=-80.8431', { fetch: nws.fetch, cache: memoryCache() });
		expect(res.status).toBe(200);
		expect(res.headers.get('x-wxr-cache')).toBe('miss');
		expect(res.headers.get('cache-control')).toBe('public, max-age=300');
		const body = await res.json();

		expect(body.location).toMatchObject({ geohash: CELL, name: 'Charlotte, NC', timezone: 'America/New_York', from: 'query' });
		expect(body.sources).toEqual(['nws']);
		expect(body.errors).toEqual([]);
		expect(nws.calls.every((c) => c.ua === 'wxr.fm (https://wxr.fm, test@example.com)')).toBe(true);

		// Skips the stale nearest station and uses the next fresh one.
		const o = body.observation;
		expect(o.station.id).toBe('KCLT');
		expect(o.temperature).toEqual({ value: 11.1, unit: 'degC', source: 'nws', confidence: 'high' });
		expect(o.windSpeed.value).toBe(10); // 36 km/h → 10 m/s
		expect(o.pressure.value).toBe(101800); // prefers sea-level pressure
		expect(o.dewpoint.confidence).toBe('medium');
		expect(o.humidity.confidence).toBe('low');
		expect(o.visibility).toMatchObject({ value: null, confidence: null }); // QC rejected
		expect(o.feelsLike.value).toBe(9.5); // wind chill when no heat index
		expect(o.windGust).toEqual({ value: null, unit: 'm/s', source: 'nws', confidence: null });

		expect(body.hourly).toHaveLength(48);
		expect(body.hourly[0]).toMatchObject({ temperature: { value: 10, unit: 'degC' }, windDirection: { value: 180 }, precipChance: { value: 20 } });
		expect(body.hourly[0].windSpeed.value).toBe(5);

		const d = body.daily[0];
		expect(d).toMatchObject({ name: 'Today', summary: 'Sunny', precipChance: { value: 0 }, windDirection: { value: 315 } });
		expect(d.windSpeed.value).toBeCloseTo(5.56, 2); // upper end of 10–20 km/h
		expect(d.dewpoint).toMatchObject({ value: null, unit: 'degC' }); // not in daily periods

		expect(body.alerts).toEqual([expect.objectContaining({ event: 'Wind Advisory', severity: 'Moderate', expires: '2026-11-30T18:00:00-05:00', source: 'nws' })]);
	});

	it('queries NWS at the geohash cell center and caches per cell', async () => {
		const nws = fakeNws();
		const cache = memoryCache();
		await get('?lat=35.2271&lon=-80.8431', { fetch: nws.fetch, cache });
		const pointsCall = nws.calls.find((c) => c.url.includes('/points/'));
		const { lat, lon } = geohashCenter(CELL);
		expect(pointsCall.url).toBe(`https://api.weather.gov/points/${lat},${lon}`);

		const before = nws.calls.length;
		const res = await get('?lat=35.2272&lon=-80.8432', { fetch: nws.fetch, cache }); // same cell
		expect(res.headers.get('x-wxr-cache')).toBe('hit');
		expect(nws.calls.length).toBe(before);
		expect([...cache.store.values()][0].headers.get('cache-control')).toBe('public, max-age=600');
	});

	it('says when the next update is due, counting down while cached', async () => {
		const deps = { fetch: fakeNws().fetch, cache: memoryCache() };
		const first = await (await get('?lat=35.2271&lon=-80.8431', deps)).json();
		expect(first).toMatchObject({ nextUpdate: '2026-11-30T15:10:00.000Z', nextUpdateIn: 600 });
		const later = await (await get('?lat=35.2271&lon=-80.8431', { ...deps, now: new Date(NOW.getTime() + 240e3) })).json();
		expect(later).toMatchObject({ nextUpdate: '2026-11-30T15:10:00.000Z', nextUpdateIn: 360 });
	});

	it('estimates how often the station reports, and when the forecast changed', async () => {
		const body = await (await get('?lat=35.2271&lon=-80.8431', { fetch: fakeNws().fetch, cache: memoryCache() })).json();
		expect(body.observation.interval).toBe(60); // despite one missed hour and one extra report
		expect(body.forecastUpdated).toBe('2026-11-30T09:12:00+00:00');
		const without = await (await get('?lat=35.2271&lon=-80.8431', { fetch: fakeNws({ fail: { history: true } }).fetch, cache: memoryCache() })).json();
		expect(without.observation).toMatchObject({ interval: null, temperature: { value: 11.1 } });
		expect(without.errors).toEqual([]);
	});

	it('asks nearby airports when NWS lists no stations', async () => {
		const body = await (await get('?lat=35.2271&lon=-80.8431', { fetch: fakeNws({ noStations: true }).fetch, cache: memoryCache() })).json();
		expect(body.observation.station).toMatchObject({ id: 'KCLT', name: 'Charlotte Douglas International Airport', lat: 35.214 });
		expect(body.errors).toEqual([]);
	});

	it('refreshes on request, at most once a minute per cell', async () => {
		const nws = fakeNws();
		const cache = memoryCache();
		const at = (s, extra = '&refresh=1', fetch = nws.fetch) => get(`?lat=35.2271&lon=-80.8431${extra}`, { fetch, cache, now: new Date(NOW.getTime() + s * 1000) });
		await at(0, '');
		const calls = nws.calls.length;
		expect((await at(59)).headers.get('x-wxr-cache')).toBe('hit');
		expect(nws.calls.length).toBe(calls);
		const fresh = await at(60);
		expect(fresh.headers.get('x-wxr-cache')).toBe('miss');
		expect((await fresh.json()).nextUpdateIn).toBe(600);
		expect((await at(61, '')).headers.get('x-wxr-cache')).toBe('hit');
		// If NWS is down, a refresh keeps the copy we have.
		const down = await at(180, '&refresh=1', fakeNws({ fail: { points: true } }).fetch);
		expect(down.status).toBe(200);
		expect((await down.json()).observation.station.id).toBe('KCLT');
	});

	it('keeps going when one part fails and caches that briefly', async () => {
		const cache = memoryCache();
		const res = await get('?lat=35.2271&lon=-80.8431', { fetch: fakeNws({ fail: { hourly: true } }).fetch, cache });
		expect(res.status).toBe(200);
		const body = await res.json();
		expect(body.hourly).toEqual([]);
		expect(body.daily).toHaveLength(1);
		expect(body.errors).toEqual([expect.objectContaining({ part: 'hourly' })]);
		expect([...cache.store.values()][0].headers.get('cache-control')).toBe('public, max-age=60');
	});

	it('uses land in the same cell when the center is on water', async () => {
		const { lat, lon } = geohashCenter(CELL);
		const nws = fakeNws({ pointType: (path) => (path === `/points/${lat},${lon}` ? 'marine' : 'land') });
		await get('?lat=35.2271&lon=-80.8431', { fetch: nws.fetch, cache: memoryCache() });
		const alertPoint = new URL(nws.calls.find((c) => c.url.includes('/alerts/active')).url).searchParams.get('point').split(',').map(Number);
		expect(alertPoint).not.toEqual([lat, lon]);
		expect(geohashEncode(...alertPoint, 6)).toBe(CELL);
	});

	it('looks for land just outside a cell that is all water', async () => {
		const inCell = (path) => geohashEncode(...path.slice(8).split(',').map(Number), 6) === CELL;
		const nws = fakeNws({ pointType: (path) => (inCell(path) ? 'marine' : 'land') });
		await get('?lat=35.2271&lon=-80.8431', { fetch: nws.fetch, cache: memoryCache() });
		const [lat, lon] = new URL(nws.calls.find((c) => c.url.includes('/alerts/active')).url).searchParams.get('point').split(',').map(Number);
		expect(geohashEncode(lat, lon, 6)).not.toBe(CELL);
		expect(geohashEncode(lat, lon, 5)).toBe(CELL.slice(0, 5));
	});

	it('finds a place by name and uses that name', async () => {
		const deps = { fetch: fakeNws().fetch, cache: memoryCache() };
		const named = await (await get('?place=clt', deps)).json();
		expect(named.location).toMatchObject({ name: 'Charlotte, NC (CLT)', path: '/clt', from: 'place' });
		// Same cell, asked for by coordinates: the airport's name must not stick to the cached copy.
		const byPoint = await (await get('?lat=35.214&lon=-80.9431', deps)).json();
		expect(byPoint.location).toMatchObject({ name: 'Charlotte, NC', path: `/${byPoint.location.geohash}`, from: 'query' });
		const unknown = await get('?place=nowhere-zz', deps);
		expect(unknown.status).toBe(404);
		expect((await unknown.json()).error).toBe('unknown_place');
	});

	it('keeps the marine point when the whole cell is water', async () => {
		const { lat, lon } = geohashCenter(CELL);
		const nws = fakeNws({ pointType: () => 'marine' });
		const res = await get('?lat=35.2271&lon=-80.8431', { fetch: nws.fetch, cache: memoryCache() });
		expect(res.status).toBe(200);
		expect(nws.calls.find((c) => c.url.includes('/alerts/active')).url).toContain(`point=${lat},${lon}`);
	});

	it('keeps every alternate point inside its cell', () => {
		for (const cell of [CELL, 'dnq82', 'dhwfx', '87z9p', 'bdvkh', 'de0wu']) {
			const points = geohashSpread(cell);
			expect(points).toHaveLength(8);
			for (const p of points) expect(geohashEncode(p.lat, p.lon, cell.length)).toBe(cell);
		}
	});

	it('gives the weather radio transmitter with its exact frequency', async () => {
		const res = await get('?lat=35.2271&lon=-80.8431', { fetch: fakeNws().fetch, cache: memoryCache() });
		expect((await res.json()).radio).toEqual({
			callSign: 'WXL70',
			frequency: { value: 162475000, unit: 'Hz', source: 'nws', confidence: 'high' },
			site: 'Spencer Mtn., NC',
			lat: 35.297,
			lon: -81.115,
			watts: 1000,
			sameCode: '037119',
			county: 'Mecklenburg',
		});
	});

	it('gives the county border and station position for the scope', async () => {
		const res = await get('?lat=35.2271&lon=-80.8431', { fetch: fakeNws().fetch, cache: memoryCache() });
		const body = await res.json();
		// [lat, lon], with the point 0.001 degrees from its neighbor thinned out
		expect(body.county).toEqual({ name: 'Mecklenburg', outline: [[[35, -81], [35, -80.6], [35.5, -80.6], [35.6, -80.8], [35.5, -81], [35, -81]]] });
		expect(body.observation.station).toMatchObject({ lat: 35.21, lon: -80.95 });
	});

	it.each([
		[500, ['radio'], '60'], // an outage: say so and retry soon
		[404, [], '600'], // NWS doesn't list it: not an error
	])('keeps the call sign and SAME code when the transmitter lookup gives %i', async (status, parts, ttl) => {
		const cache = memoryCache();
		const res = await get('?lat=35.2271&lon=-80.8431', { fetch: fakeNws({ fail: { radio: status } }).fetch, cache });
		const body = await res.json();
		expect(body.radio).toMatchObject({ callSign: 'WXL70', sameCode: '037119', site: null, frequency: { value: null } });
		expect(body.errors.map((e) => e.part)).toEqual(parts);
		expect([...cache.store.values()][0].headers.get('cache-control')).toBe(`public, max-age=${ttl}`);
	});

	it('says clearly when a point is outside NWS coverage', async () => {
		const res = await get('?lat=51.5&lon=-0.12', { fetch: fakeNws({ outside: true }).fetch, cache: memoryCache() });
		expect(res.status).toBe(404);
		expect(await res.json()).toMatchObject({ error: 'outside_coverage', location: { geohash: 'gcpuvr' } });
	});

	it('returns 502 and caches nothing when NWS itself is down', async () => {
		const cache = memoryCache();
		const res = await get('?lat=35.2271&lon=-80.8431', { fetch: fakeNws({ fail: { points: true } }).fetch, cache });
		expect(res.status).toBe(502);
		const body = await res.json();
		expect(body.error).toBe('upstream_error');
		expect(body.message).not.toContain('/points/');
		expect(cache.store.size).toBe(0);
	});

	it('falls back to IP location when lat/lon are omitted', async () => {
		const req = new Request('https://wxr.fm/api/v1/now');
		Object.defineProperty(req, 'cf', { value: { latitude: '35.2271', longitude: '-80.8431' } });
		const res = await handleNow(req, ENV, undefined, { fetch: fakeNws().fetch, cache: memoryCache(), now: NOW });
		expect(res.status).toBe(200);
		expect((await res.json()).location.from).toBe('ip');
		expect(res.headers.get('cache-control')).toBe('no-store'); // same URL, different place per visitor
	});

	it.each([
		['?lat=35', 'both'],
		['?lat=abc&lon=1', 'lat'],
		['?lat=&lon=1', 'lat'],
		['?lat=91&lon=1', 'lat'],
		['?lat=1&lon=181', 'lon'],
	])('rejects bad coordinates %s', async (qs, word) => {
		const res = await get(qs, { fetch: fakeNws().fetch, cache: memoryCache() });
		expect(res.status).toBe(400);
		expect((await res.json()).message).toContain(word);
	});

	it('is routed through the Worker', async () => {
		const res = await SELF.fetch('https://wxr.fm/api/v1/now?lat=999&lon=0');
		expect(res.status).toBe(400);
	});
});

describe('helpers', () => {
	it('strips coordinates from log text', () => {
		expect(redactCoords(new Error('NWS 500 for /points/35.2222,-80.8374: nope'))).toBe('Error: NWS 500 for /points/<point>: nope');
	});

	it('builds the NWS User-Agent with or without a contact', () => {
		expect(userAgent('a@example.com')).toBe('wxr.fm (https://wxr.fm, a@example.com)');
		expect(userAgent()).toBe('wxr.fm (https://wxr.fm)');
	});

	it('encodes and decodes geohashes', () => {
		expect(geohashEncode(57.64911, 10.40744, 11)).toBe('u4pruydqqvj');
		const c = geohashCenter(CELL);
		expect(geohashEncode(c.lat, c.lon, 6)).toBe(CELL);
	});

	it('parses NWS wind strings to m/s', () => {
		expect(parseWindSpeed('36 km/h')).toBe(10);
		expect(parseWindSpeed('5 to 10 mph')).toBeCloseTo(4.47, 2);
		expect(parseWindSpeed('')).toBeNull();
	});

	it('maps compass points and unknown units safely', () => {
		expect(compassToDegrees('wsw')).toBe(247.5);
		expect(compassToDegrees('calm')).toBeNull();
		expect(qv({ unitCode: 'wmoUnit:furlong', value: 3 }, 'm').value).toBeNull();
		expect(qv({ unitCode: 'wmoUnit:degF', value: 212 }, 'degC').value).toBe(100);
	});
});
