import { applyD1Migrations } from 'cloudflare:test';
import { env, exports } from 'cloudflare:workers';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { handleIngest } from '../src/ingest.js';
import { parseReading } from '../src/readings.js';
import { hashKey } from '../src/stations.js';

const KEY = `wxr_${'ab'.repeat(16)}`;
const OTHER_KEY = `wxr_${'cd'.repeat(16)}`;
const nowSeconds = () => Math.floor(Date.now() / 1000);

beforeAll(async () => {
	await applyD1Migrations(env.DB, env.TEST_MIGRATIONS);
	const add = env.DB.prepare('INSERT INTO stations (id, key_hash, created_at) VALUES (?, ?, ?)');
	await env.DB.batch([add.bind('st1', await hashKey(KEY), 1), add.bind('st2', await hashKey(OTHER_KEY), 1)]);
});
beforeEach(() => env.DB.exec('DELETE FROM readings'));

const request = (body, init) =>
	new Request('https://wxr.fm/api/v1/ingest/x', { method: 'POST', body: typeof body === 'string' ? body : JSON.stringify(body), ...init });
// Most tests skip the rate limiter, so they don't use up each other's allowance.
const send = (body, { key = KEY, limited = false } = {}) =>
	handleIngest(request(body), { DB: env.DB, INGEST_LIMITER: { limit: async () => ({ success: !limited }) } }, key);
const rows = async () => (await env.DB.prepare('SELECT * FROM readings ORDER BY station_id, sensor, time').all()).results;

describe('POST /api/v1/ingest/{stationKey}', () => {
	it('stores a wxr JSON reading through the Worker', async () => {
		const before = nowSeconds();
		const res = await exports.default.fetch(
			new Request(`https://wxr.fm/api/v1/ingest/${KEY}`, { method: 'POST', body: JSON.stringify({ temperature: 21.456789, humidity: 48, pressure: 100900 }) }),
		);
		expect(res.status).toBe(200);
		expect(res.headers.get('cache-control')).toBe('no-store');
		expect(await res.json()).toEqual({ accepted: 1, ignored: 0, rejected: 0, problems: [] });

		const [row, ...rest] = await rows();
		expect(rest).toEqual([]);
		expect(row).toMatchObject({ station_id: 'st1', sensor: 'main', temperature: 21.457, humidity: 48, pressure: 100900, wind_speed: null });
		expect(row.time).toBeGreaterThanOrEqual(before);
	});

	it('only accepts POST', async () => {
		const res = await exports.default.fetch(`https://wxr.fm/api/v1/ingest/${KEY}`);
		expect(res.status).toBe(405);
		expect(res.headers.get('allow')).toBe('POST');
	});

	it.each([[`wxr_${'0'.repeat(32)}`], ['nope'], ['']])('rejects the unknown key "%s"', async (key) => {
		const res = await send({ temperature: 20 }, { key });
		expect(res.status).toBe(401);
		expect(await rows()).toEqual([]);
	});

	it('never stores the key itself', async () => {
		const { results } = await env.DB.prepare('SELECT * FROM stations').all();
		expect(JSON.stringify(results)).not.toContain(KEY);
	});

	it('keeps stations apart', async () => {
		const time = nowSeconds();
		await send({ temperature: 1, time });
		await send({ temperature: 2, time }, { key: OTHER_KEY });
		expect((await rows()).map((r) => [r.station_id, r.temperature])).toEqual([['st1', 1], ['st2', 2]]);
	});

	it('takes a batch and reports each problem by index', async () => {
		const time = nowSeconds() - 120;
		const res = await send([{ time, temperature: 20 }, { time: time + 60, temperature: 20.5, humidity: 140 }, { humidity: 'wet' }]);
		expect(res.status).toBe(200);
		expect(await res.json()).toEqual({
			accepted: 2,
			ignored: 0,
			rejected: 1,
			problems: [
				{ index: 1, message: 'humidity 140 is outside 0 to 100 (%)' },
				{ index: 2, message: 'humidity is not a number' },
			],
		});
		expect(await rows()).toHaveLength(2);
	});

	it('merges repeated and split messages from the same second', async () => {
		const msg = { model: 'Acurite-5n1', id: 2751, channel: 'A', time: String(nowSeconds()) };
		await send({ ...msg, wind_avg_km_h: 18, wind_dir_deg: 270 });
		await send({ ...msg, wind_avg_km_h: 18, wind_dir_deg: 270 });
		await send({ ...msg, wind_avg_km_h: 18, temperature_F: 68 });
		const all = await rows();
		expect(all).toHaveLength(1);
		expect(all[0]).toMatchObject({ sensor: 'Acurite-5n1/2751/A', wind_speed: 5, wind_direction: 270, temperature: 20 });
	});

	it('quietly skips radio messages that are not weather', async () => {
		const res = await send([
			{ model: 'Schrader', type: 'TPMS', id: 'abc', pressure_kPa: 230, temperature_C: 25 },
			{ model: 'Generic-Remote', id: 1, cmd: 3 },
		]);
		expect(res.status).toBe(200);
		expect(await res.json()).toMatchObject({ accepted: 0, ignored: 2, rejected: 0 });
		expect(await rows()).toEqual([]);
	});

	it.each([
		['{nope', 400, 'bad_json'],
		['', 400, 'bad_json'],
		['{}', 400, 'no_valid_readings'],
		['null', 400, 'no_valid_readings'],
		[JSON.stringify(Array(101).fill({ temperature: 1 })), 413, 'too_many'],
		[' '.repeat(65 * 1024), 413, 'too_large'],
	])('refuses a bad body %#', async (body, status, error) => {
		const res = await send(body);
		expect(res.status).toBe(status);
		expect((await res.json()).error).toBe(error);
	});

	it('stops reading an oversized body that has no content-length', async () => {
		const body = new ReadableStream({
			pull: (c) => c.enqueue(new Uint8Array(16 * 1024)), // never ends
		});
		const res = await handleIngest(request('', { body, duplex: 'half' }), { DB: env.DB, INGEST_LIMITER: { limit: async () => ({ success: true }) } }, KEY);
		expect(res.status).toBe(413);
	});

	it('stores a full batch', async () => {
		const time = nowSeconds() - 6000;
		const res = await send(Array.from({ length: 100 }, (_, i) => ({ time: time + i, temperature: i / 10 })));
		expect((await res.json()).accepted).toBe(100);
		expect(await rows()).toHaveLength(100);
	});

	it('answers 429 when a station sends too often', async () => {
		const res = await send({ temperature: 20 }, { limited: true });
		expect(res.status).toBe(429);
		expect(res.headers.get('retry-after')).toBe('60');
	});

	it('has a working rate limiter configured', async () => {
		let last;
		for (let i = 0; i < 61; i++) last = await env.INGEST_LIMITER.limit({ key: 'test-only' });
		expect(last.success).toBe(false);
	});

	it('finds the latest reading without scanning the history', async () => {
		const plan = await env.DB.prepare('EXPLAIN QUERY PLAN SELECT * FROM readings WHERE station_id = ? AND sensor = ? ORDER BY time DESC LIMIT 1').bind('st1', 'main').all();
		expect(plan.results.map((r) => r.detail).join()).toMatch(/^SEARCH readings USING PRIMARY KEY/);
	});
});

describe('parseReading', () => {
	const NOW = Date.UTC(2026, 11, 30, 12) / 1000;
	const parse = (extra) => parseReading({ temperature: 20, ...extra }, NOW);

	it('converts rtl_433 imperial units', () => {
		const { reading } = parseReading(
			{ model: 'X', temperature_F: 32, wind_avg_mi_h: 10, wind_max_mi_h: 20, rain_in: 2, pressure_hPa: 1013.2, humidity: 50, battery_ok: 1, uvi: 3, light_lux: 900 },
			NOW,
		);
		expect(reading.sensor).toBe('X');
		expect(reading.values).toEqual({
			temperature: 0, windSpeed: 4.47, windGust: 8.941, rainTotal: 50.8, pressure: 101320, humidity: 50, battery: 1, uv: 3, light: 900,
		});
	});

	it.each([
		[NOW - 60],
		[String(NOW - 60)],
		['2026-12-30T11:59:00Z'],
		['2026-12-30 06:59:00-0500'],
		['2026-12-30T06:59:00.25-05:00'],
	])('reads the time %s', (time) => {
		expect(parse({ time })).toMatchObject({ reading: { time: NOW - 60 }, warnings: [] });
	});

	it('uses the arrival time when the time zone is unknown', () => {
		const r = parse({ time: '2026-12-30 06:59:00' }); // rtl_433's default
		expect(r.reading.time).toBe(NOW);
		expect(r.warnings[0]).toContain('no time zone');
	});

	it.each([
		[{ time: NOW + 3600 }, 'future'],
		[{ time: 0 }, '30 days'],
		[{ time: NOW * 1000 }, 'future'], // milliseconds by mistake
		[{ sensor: '<b>' }, 'sensor'],
		[{ sensor: 5 }, 'sensor'],
		[{ temperature: null, battery: 0.5 }, 'no weather values'],
		[{ temperature: undefined, pressure: 1013 }, 'outside 30000 to 110000 (Pa)'], // hPa by mistake
	])('explains what is wrong with %o', (extra, message) => {
		expect(parse(extra).error).toContain(message);
	});
});
