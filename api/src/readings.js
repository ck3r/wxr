/**
 * Turns what a station sends into normalized readings (BACKLOG P1-1).
 *
 * Two message formats, told apart by rtl_433's required `model` field:
 *
 * - wxr JSON: { time?, sensor?, ...FIELDS } in SI units, e.g. { "temperature": 21.5, "humidity": 48 }
 * - rtl_433 JSON: one decoded message, https://github.com/merbanan/rtl_433/blob/master/docs/DATA_FORMAT.md
 */

/** Everything a station can measure: SI unit and the range we accept as plausible. */
export const FIELDS = Object.freeze({
	temperature: { column: 'temperature', unit: 'degC', min: -90, max: 85 },
	humidity: { column: 'humidity', unit: '%', min: 0, max: 100 },
	// As measured at the station. NOT sea-level pressure, which is what NWS observations carry.
	pressure: { column: 'pressure', unit: 'Pa', min: 30000, max: 110000 },
	windSpeed: { column: 'wind_speed', unit: 'm/s', min: 0, max: 120 },
	windGust: { column: 'wind_gust', unit: 'm/s', min: 0, max: 120 },
	windDirection: { column: 'wind_direction', unit: 'deg', min: 0, max: 360 },
	// Running total since the sensor last reset, so rainfall is the difference between readings.
	rainTotal: { column: 'rain_total', unit: 'mm', min: 0, max: 1e6 },
	light: { column: 'light', unit: 'lx', min: 0, max: 200000 },
	uv: { column: 'uv', unit: 'index', min: 0, max: 25 },
	battery: { column: 'battery', unit: '0-1', min: 0, max: 1 },
});

const MAX_AGE = 30 * 86400; // seconds: how far back a station may backfill after an outage
const MAX_AHEAD = 5 * 60; // allowance for a station clock that runs fast
const SENSOR_NAME = /^[\w.:\/ -]{1,64}$/;

/**
 * @typedef {object} Reading
 * @property {string} sensor
 * @property {number} time  unix seconds
 * @property {Record<string, number>} values  keyed by FIELDS name
 *
 * @param {unknown} msg
 * @param {number} now  unix seconds
 * @returns {{ reading: Reading, warnings: string[] } | { ignored: string } | { error: string }}
 *   ignored: a valid message that isn't weather. error: the sender should fix something.
 */
export function parseReading(msg, now) {
	if (msg === null || typeof msg !== 'object' || Array.isArray(msg)) return { error: 'a reading must be a JSON object' };

	const isRtl = 'model' in msg;
	// Tire pressure monitors identify passing cars. Never keep those.
	if (isRtl && msg.type === 'TPMS') return { ignored: 'tire pressure monitor' };

	const warnings = [];
	const values = {};
	for (const [name, value] of Object.entries(isRtl ? fromRtl433(msg) : pickFields(msg))) {
		const { min, max, unit } = FIELDS[name];
		if (typeof value !== 'number' || !Number.isFinite(value)) warnings.push(`${name} is not a number`);
		else if (value < min || value > max) warnings.push(`${name} ${round(value)} is outside ${min} to ${max} (${unit})`);
		else values[name] = round(value);
	}
	if (!Object.keys(values).some((name) => name !== 'battery')) {
		if (isRtl && !warnings.length) return { ignored: 'no weather data' };
		return { error: warnings.join('; ') || `no weather values; expected any of ${Object.keys(FIELDS).join(', ')}` };
	}

	const sensor = isRtl ? rtlSensor(msg) : (msg.sensor ?? 'main');
	if (typeof sensor !== 'string' || !SENSOR_NAME.test(sensor)) {
		return { error: 'sensor must be 1 to 64 letters, digits, spaces or _ . : / -' };
	}

	let time = now;
	if (msg.time != null) {
		const t = parseTime(msg.time);
		if (t === null) warnings.push('time has no time zone or is unreadable; used the time it arrived');
		else if (t > now + MAX_AHEAD) return { error: 'time is in the future; check the station clock' };
		else if (t < now - MAX_AGE) return { error: 'time is more than 30 days ago; check the station clock' };
		else time = t;
	}

	return { reading: { sensor, time, values }, warnings };
}

const round = (n) => Math.round(n * 1000) / 1000;

const pickFields = (msg) => Object.fromEntries(Object.keys(FIELDS).filter((k) => msg[k] != null).map((k) => [k, msg[k]]));

/** Unix seconds, or ISO 8601 with an offset. Null for local times, which could be hours off. */
function parseTime(t) {
	if (typeof t === 'number' || /^\d{9,11}(\.\d+)?$/.test(t)) {
		const n = Math.floor(Number(t));
		return Number.isFinite(n) ? n : null;
	}
	if (typeof t !== 'string' || !/^\d{4}-\d\d-\d\d[T ]\d\d:\d\d.*(Z|[+-]\d\d:?\d\d)$/i.test(t)) return null;
	const ms = Date.parse(t.replace(' ', 'T').replace(/([+-]\d\d)(\d\d)$/, '$1:$2'));
	return Number.isNaN(ms) ? null : Math.floor(ms / 1000);
}

// --- rtl_433 ------------------------------------------------------------------------

/** rtl_433 key → [our field, converter]. Metric spellings first; the first one present wins. */
const RTL = [
	['temperature_C', 'temperature', (v) => v],
	['temperature_F', 'temperature', (v) => ((v - 32) * 5) / 9],
	['humidity', 'humidity', (v) => v],
	['pressure_hPa', 'pressure', (v) => v * 100],
	['wind_avg_m_s', 'windSpeed', (v) => v],
	['wind_avg_km_h', 'windSpeed', (v) => v / 3.6],
	['wind_avg_mi_h', 'windSpeed', (v) => v * 0.44704],
	['wind_max_m_s', 'windGust', (v) => v],
	['wind_max_km_h', 'windGust', (v) => v / 3.6],
	['wind_max_mi_h', 'windGust', (v) => v * 0.44704],
	['wind_dir_deg', 'windDirection', (v) => v],
	['rain_mm', 'rainTotal', (v) => v],
	['rain_in', 'rainTotal', (v) => v * 25.4],
	['light_lux', 'light', (v) => v],
	['uvi', 'uv', (v) => v],
	['battery_ok', 'battery', (v) => v],
];

function fromRtl433(msg) {
	const out = {};
	for (const [key, name, convert] of RTL) {
		if (msg[key] != null && !(name in out)) out[name] = typeof msg[key] === 'number' ? convert(msg[key]) : msg[key];
	}
	return out;
}

/** One radio hears many sensors: "Acurite-5n1/2751/A". */
const rtlSensor = (msg) =>
	[msg.model, msg.id, msg.channel]
		.filter((p) => p != null && p !== '')
		.map((p) => String(p).replace(/[^\w.:-]/g, '_'))
		.join('/')
		.slice(0, 64);
