import { applyD1Migrations } from 'cloudflare:test';
import { env, exports } from 'cloudflare:workers';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { SENSORS } from '../src/station.js';
import { hashKey } from '../src/stations.js';

const KEY = `wxr_${'ab'.repeat(16)}`;
const OTHER_KEY = `wxr_${'cd'.repeat(16)}`;
const T = 1798680000;

const get = (key) => exports.default.fetch('https://wxr.fm/api/v1/station', key ? { headers: { authorization: `Bearer ${key}` } } : {});
const add = (station, sensor, time, values) => {
	const cols = Object.keys(values);
	return env.DB.prepare(`INSERT INTO readings (station_id, sensor, time, ${cols}) VALUES (?, ?, ?, ${cols.map(() => '?')})`).bind(station, sensor, time, ...Object.values(values));
};

beforeAll(async () => {
	await applyD1Migrations(env.DB, env.TEST_MIGRATIONS);
	const station = env.DB.prepare('INSERT INTO stations (id, key_hash, created_at) VALUES (?, ?, ?)');
	await env.DB.batch([station.bind('st1', await hashKey(KEY), T), station.bind('st2', await hashKey(OTHER_KEY), T)]);
});
beforeEach(() => env.DB.exec('DELETE FROM readings'));

describe('GET /api/v1/station', () => {
	it.each([[undefined], ['nope'], [`wxr_${'0'.repeat(32)}`]])('refuses the key %s', async (key) => {
		expect((await get(key)).status).toBe(401);
	});

	it('answers for a station that has not reported yet', async () => {
		const res = await get(KEY);
		expect(res.status).toBe(200);
		expect(res.headers.get('cache-control')).toBe('no-store');
		expect(await res.json()).toMatchObject({ station: { id: 'st1', lastSeen: null }, sensors: [] });
	});

	it('returns the latest reading of each sensor, newest first, and nobody else\'s', async () => {
		await env.DB.batch([
			add('st1', 'porch', T, { temperature: 1 }),
			add('st1', 'porch', T + 60, { temperature: 2 }),
			add('st1', 'attic', T + 120, { temperature: 30 }),
			add('st2', 'secret', T + 180, { temperature: 99 }),
		]);
		const body = await (await get(KEY)).json();
		expect(body.station.lastSeen).toBe(new Date((T + 120) * 1000).toISOString());
		expect(body.sensors.map((s) => [s.sensor, s.temperature.value])).toEqual([['attic', 30], ['porch', 2]]);
		expect(body.sensors[0].temperature).toEqual({ value: 30, unit: 'degC', source: 'station', confidence: null });
		expect(body.sensors[0].humidity.value).toBeNull();
	});

	it('combines alternating messages, but not old ones', async () => {
		await env.DB.batch([
			add('st1', 'main', T - 3600, { pressure: 100000 }),
			add('st1', 'main', T, { temperature: 5, wind_speed: 1 }),
			add('st1', 'main', T + 18, { wind_speed: 2, wind_direction: 90 }),
		]);
		const [s] = (await (await get(KEY)).json()).sensors;
		expect([s.temperature.value, s.windSpeed.value, s.windDirection.value, s.pressure.value]).toEqual([5, 2, 90, null]);
	});

	it('does not read the whole history', async () => {
		await env.DB.batch(Array.from({ length: 1000 }, (_, i) => add('st1', i % 2 ? 'a' : 'b', T + i, { temperature: 1 })));
		expect((await (await get(KEY)).json()).sensors).toHaveLength(2);
		const { results, meta } = await env.DB.prepare(SENSORS).bind('st1').all();
		expect(results).toEqual([{ sensor: 'a' }, { sensor: 'b' }]);
		expect(meta.rows_read).toBeLessThan(20);
	});
});
