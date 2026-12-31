/**
 * POST /api/v1/ingest/{stationKey}   (BACKLOG P1-1)
 *
 * Body: one reading or an array of them, as described in readings.js.
 * The key is the only credential. It's in the path because store-bought consoles can set a
 * URL but not a header, so never log request URLs (invocation_logs is off in wrangler.jsonc).
 */
import { FIELDS, parseReading } from './readings.js';

const MAX_BYTES = 64 * 1024;
const MAX_READINGS = 100;
const KEY = /^wxr_[0-9a-f]{32}$/;

/** Handles the part of the path after /api/v1/ingest/. */
export async function handleIngest(request, env, key) {
	const keyHash = KEY.test(key) ? await hashKey(key) : null;
	const station = keyHash && (await env.DB.prepare('SELECT id FROM stations WHERE key_hash = ?').bind(keyHash).first());
	if (!station) return fail(401, 'unknown_station', 'This station key is not valid.');

	const { success } = await env.INGEST_LIMITER.limit({ key: station.id });
	if (!success) return fail(429, 'rate_limited', 'Too many requests. Send at most 60 a minute, or batch readings in an array.', { 'retry-after': '60' });

	const text = await readText(request, MAX_BYTES);
	if (text === null) return fail(413, 'too_large', `Send at most ${MAX_BYTES / 1024} KB per request.`);
	let body;
	try {
		body = JSON.parse(text);
	} catch {
		return fail(400, 'bad_json', 'The body is not valid JSON.');
	}
	const messages = Array.isArray(body) ? body : [body];
	if (messages.length > MAX_READINGS) return fail(413, 'too_many', `Send at most ${MAX_READINGS} readings per request.`);

	const now = Math.floor(Date.now() / 1000);
	const readings = [];
	const problems = [];
	let ignored = 0;
	let rejected = 0;
	messages.forEach((msg, index) => {
		const r = parseReading(msg, now);
		if (r.ignored) return void ignored++;
		if (r.error) {
			rejected++;
			return void problems.push({ index, message: r.error });
		}
		readings.push(r.reading);
		problems.push(...r.warnings.map((message) => ({ index, message })));
	});

	if (readings.length) await env.DB.batch(readings.map((r) => upsert(env.DB, station.id, r)));

	// Nothing usable is the sender's mistake; a stray non-weather message is not.
	const status = rejected && !readings.length ? 400 : 200;
	return Response.json(
		{ ...(status === 400 && { error: 'no_valid_readings' }), accepted: readings.length, ignored, rejected, problems },
		{ status, headers: NO_STORE },
	);
}

/** Station keys are 128 random bits, so a plain hash is enough: there is nothing to guess. */
export async function hashKey(key) {
	const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(key));
	return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

const NAMES = Object.keys(FIELDS);
const COLUMNS = NAMES.map((n) => FIELDS[n].column);

/**
 * Radio sensors repeat each message, and some split one reading over several (wind in one,
 * temperature in the next). Merging within the same second handles both.
 */
const UPSERT = `INSERT INTO readings (station_id, sensor, time, ${COLUMNS.join(', ')})
	VALUES (?, ?, ?, ${COLUMNS.map(() => '?').join(', ')})
	ON CONFLICT DO UPDATE SET ${COLUMNS.map((c) => `${c} = COALESCE(excluded.${c}, ${c})`).join(', ')}`;

const upsert = (db, stationId, r) =>
	db.prepare(UPSERT).bind(stationId, r.sensor, r.time, ...NAMES.map((n) => r.values[n] ?? null));

/** The body as text, or null as soon as it passes `max` bytes. */
async function readText(request, max) {
	if (Number(request.headers.get('content-length')) > max) return null;
	const decoder = new TextDecoder();
	let size = 0;
	let text = '';
	for await (const chunk of request.body ?? []) {
		size += chunk.byteLength;
		if (size > max) return null;
		text += decoder.decode(chunk, { stream: true });
	}
	return text + decoder.decode();
}

const NO_STORE = { 'cache-control': 'no-store' };
const fail = (status, error, message, headers = {}) => Response.json({ error, message }, { status, headers: { ...NO_STORE, ...headers } });
