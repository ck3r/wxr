/**
 * GET /api/v1/station   (BACKLOG P1-2)
 *
 * A station's latest readings, for whoever has its key. The key goes in an
 * "Authorization: Bearer" header, which stays out of browser history and shared links.
 */
import { field } from './model.js';
import { FIELDS } from './readings.js';
import { fail, findStation, unknownStation } from './stations.js';

const SOURCE = 'station';
const MAX_SENSORS = 100;
const MERGE_ROWS = 20;
const MERGE_SECONDS = 15 * 60;

/** Steps from one sensor name to the next, so it reads one row per sensor, not the whole history. */
export const SENSORS = `WITH RECURSIVE s(sensor) AS (
		SELECT min(sensor) FROM readings WHERE station_id = ?1
		UNION ALL
		SELECT (SELECT min(sensor) FROM readings WHERE station_id = ?1 AND sensor > s.sensor) FROM s WHERE s.sensor IS NOT NULL
	)
	SELECT sensor FROM s WHERE sensor IS NOT NULL LIMIT ${MAX_SENSORS}`;

const RECENT = `SELECT * FROM readings WHERE station_id = ? AND sensor = ? ORDER BY time DESC LIMIT ${MERGE_ROWS}`;

export async function handleStation(request, env) {
	const key = request.headers.get('authorization')?.match(/^Bearer (\S+)$/i)?.[1] ?? '';
	const station = await findStation(env, key);
	if (!station) return unknownStation();

	const { success } = await env.STATION_READ_LIMITER.limit({ key: station.id });
	if (!success) return fail(429, 'rate_limited', 'Too many requests. Try again in a minute.', { 'retry-after': '60' });

	const { results } = await env.DB.prepare(SENSORS).bind(station.id).all();
	const recent = results.length ? await env.DB.batch(results.map((r) => env.DB.prepare(RECENT).bind(station.id, r.sensor))) : [];
	const sensors = recent.map((r) => latest(r.results)).sort((a, b) => b.time.localeCompare(a.time) || a.sensor.localeCompare(b.sensor));

	return Response.json(
		{
			station: { id: station.id, created: iso(station.created_at), lastSeen: sensors[0]?.time ?? null },
			sensors,
			generated: new Date().toISOString(),
		},
		{ headers: { 'cache-control': 'no-store' } },
	);
}

/**
 * The newest value of each field. Some radio sensors alternate between messages (wind, then
 * temperature), so the last row alone would be missing half of them.
 */
function latest(rows) {
	const { sensor, time } = rows[0];
	const usable = rows.filter((r) => r.time >= time - MERGE_SECONDS);
	const out = { sensor, time: iso(time) };
	for (const [name, { column, unit }] of Object.entries(FIELDS)) {
		out[name] = field(usable.find((r) => r[column] !== null)?.[column] ?? null, unit, SOURCE);
	}
	return out;
}

const iso = (seconds) => new Date(seconds * 1000).toISOString();
