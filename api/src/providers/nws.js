/**
 * National Weather Service adapter (api.weather.gov). US only, no key.
 *
 * Flow for one point:
 *   /points/{lat},{lon}  → grid office, forecast URLs, station list, time zone, place name
 *   then in parallel:
 *     forecast (daily periods) · forecastHourly · nearest station's latest observation · active alerts
 *     · weather radio transmitter and county name
 *
 * Only /points failing is fatal. Any other part that fails is reported in `errors`
 * and the rest of the response still goes out.
 *
 * NWS wants a User-Agent with a contact: see userAgent() and env.NWS_CONTACT.
 * Docs: https://www.weather.gov/documentation/services-web-api
 */
import { UNITS, field, compassToDegrees, haversine } from '../model.js';
import { airportsNear } from '../places.js';
import transmitters from '../data/transmitters.json';

export const SOURCE = 'nws';
const BASE = 'https://api.weather.gov';
const TIMEOUT_MS = 8000;
const HOURLY_LIMIT = 48;
const DAILY_LIMIT = 14;
const MAX_STATIONS = 3;
const STALE_OBS_MS = 2 * 60 * 60 * 1000;

/** The User-Agent NWS asks for. `contact` is an email or URL they can reach us at. */
export const userAgent = (contact) => `wxr.fm (${['https://wxr.fm', contact].filter(Boolean).join(', ')})`;

export class OutsideCoverageError extends Error {
	constructor(message = 'NWS has no data for this point (US and territories only).') {
		super(message);
		this.name = 'OutsideCoverageError';
	}
}

export class UpstreamError extends Error {
	constructor(message, status) {
		super(message);
		this.name = 'UpstreamError';
		this.status = status;
	}
}

/**
 * @param {number} lat
 * @param {number} lon
 * @param {{ userAgent: string, fetch?: typeof fetch, now?: Date, alternates?: { lat: number, lon: number }[][] }} opts
 *   alternates: other points to try when lat,lon is on water, in groups, nearest group first
 * @returns {Promise<Omit<import('../model.js').Now, 'location' | 'generated'> & { place: { name: string | null, timezone: string | null } }>}
 */
export async function getNow(lat, lon, { userAgent, fetch: doFetch = fetch, now = new Date(), alternates = [] }) {
	const get = async (url) => {
		const res = await doFetch(url, {
			headers: { 'user-agent': userAgent, accept: 'application/geo+json' },
			signal: AbortSignal.timeout(TIMEOUT_MS),
		});
		if (!res.ok) {
			let detail = '';
			try {
				detail = (await res.json())?.detail ?? '';
			} catch {}
			throw new UpstreamError(`NWS ${res.status} for ${new URL(url).pathname}${detail ? `: ${detail}` : ''}`, res.status);
		}
		return res.json();
	};

	let point;
	try {
		point = (await get(`${BASE}/points/${lat},${lon}`)).properties;
	} catch (err) {
		// NWS answers 404 for points outside its grid (oceans, other countries).
		if (err instanceof UpstreamError && err.status === 404) throw new OutsideCoverageError();
		throw err;
	}

	// A cell center can be in a bay while the city is on shore (Miami, Honolulu). NWS then
	// gives marine forecasts and alerts, so prefer land nearby.
	if (point.type === 'marine') {
		for (const group of alternates) {
			const tries = await Promise.all(
				group.map((p) => get(`${BASE}/points/${p.lat},${p.lon}`).then((r) => ({ ...p, point: r.properties }), () => null)),
			);
			const distance = (p) => haversine(lat, lon, p.lat, p.lon);
			const land = tries.filter((t) => t?.point.type === 'land').sort((a, b) => distance(a) - distance(b))[0];
			if (land) {
				({ lat, lon, point } = land);
				break;
			}
		}
	}

	const errors = [];
	const part = (name, promise) =>
		promise.catch((err) => {
			errors.push({ part: name, message: String(err?.message ?? err) });
			return null;
		});

	// A 404 here is a gap in NWS's list, not an outage; retrying every minute won't help.
	const optional = (url) =>
		get(url).catch((err) => {
			if (err.status !== 404) errors.push({ part: 'radio', message: err.message });
			return null;
		});
	const callSign = point.nwr?.transmitter;

	let forecastUpdated = null;
	const periods = (limit) => (d) => {
		forecastUpdated = d.properties.updateTime ?? forecastUpdated;
		return d.properties.periods.slice(0, limit).map(period);
	};

	const [daily, hourly, observation, alerts, transmitter, zone] = await Promise.all([
		part('daily', get(`${point.forecast}?units=si`).then(periods(DAILY_LIMIT))),
		part('hourly', get(`${point.forecastHourly}?units=si`).then(periods(HOURLY_LIMIT))),
		part('observation', latestObservation(get, point.observationStations, lat, lon, now)),
		part('alerts', get(`${BASE}/alerts/active?point=${lat},${lon}`).then((d) => d.features.map(alert))),
		callSign ? optional(`${BASE}/radio/${encodeURIComponent(callSign)}`) : null,
		point.county ? optional(point.county) : null,
	]);

	const rel = point.relativeLocation?.properties;
	return {
		place: {
			name: rel?.city ? [rel.city, rel.state].filter(Boolean).join(', ') : null,
			timezone: point.timeZone ?? null,
		},
		observation,
		forecastUpdated,
		hourly: hourly ?? [],
		daily: daily ?? [],
		alerts: alerts ?? [],
		radio: callSign ? weatherRadio(point.nwr, transmitter, zone) : null,
		county: zone?.properties?.name ? { name: zone.properties.name, outline: outline(zone.geometry) } : null,
		sources: [SOURCE],
		errors,
	};
}

// --- Observations ---------------------------------------------------------------

/** Nearest station with a fresh temperature; falls back to the nearest one with anything. */
async function latestObservation(get, stationsUrl, lat, lon, now) {
	let stations = (await get(stationsUrl)).features.slice(0, MAX_STATIONS);
	// NWS lists no stations at all for some areas (Anchorage, December 2026). Most airports
	// are stations under their own code, so ask for those.
	if (!stations.length) {
		stations = airportsNear(lat, lon, MAX_STATIONS + 2).map((a) => ({ properties: { stationIdentifier: a.id, name: a.name }, geometry: { coordinates: [a.lon, a.lat] } }));
	}
	let fallback = null;
	for (const st of stations) {
		let obs;
		try {
			obs = await get(`${BASE}/stations/${st.properties.stationIdentifier}/observations/latest`);
		} catch {
			continue;
		}
		const normalized = observation(obs.properties, st, lat, lon);
		const fresh = now - Date.parse(normalized.time) < STALE_OBS_MS;
		if (normalized.temperature.value != null && fresh) return { ...normalized, interval: await reportInterval(get, normalized.station.id) };
		fallback ??= normalized;
	}
	if (!fallback) throw new Error('no observation from the nearest stations');
	return fallback;
}

/**
 * How often a station reports, in minutes: the median gap between its last few reports.
 * The median ignores a missed report. Null when we can't tell; that's not worth an error.
 */
async function reportInterval(get, id) {
	try {
		const { features } = await get(`${BASE}/stations/${id}/observations?limit=6`);
		const times = features.map((f) => Date.parse(f.properties.timestamp)).sort((a, b) => b - a);
		const gaps = times.slice(1).map((t, i) => (times[i] - t) / 60_000).sort((a, b) => a - b);
		return gaps.length >= 3 ? Math.round(gaps[Math.floor((gaps.length - 1) / 2)]) : null;
	} catch {
		return null;
	}
}

function observation(p, station, lat, lon) {
	const [sLon, sLat] = station.geometry?.coordinates ?? [];
	const feelsLike = p.heatIndex?.value != null ? p.heatIndex : p.windChill;
	return {
		time: p.timestamp,
		station: {
			id: station.properties.stationIdentifier,
			name: station.properties.name ?? null,
			lat: sLat ?? null,
			lon: sLon ?? null,
			distance: field(sLat == null ? null : haversine(lat, lon, sLat, sLon), UNITS.distance, SOURCE, 'high'),
		},
		interval: null,
		summary: p.textDescription || null,
		temperature: qv(p.temperature, UNITS.temperature),
		dewpoint: qv(p.dewpoint, UNITS.temperature),
		humidity: qv(p.relativeHumidity, UNITS.percent),
		windSpeed: qv(p.windSpeed, UNITS.speed),
		windGust: qv(p.windGust, UNITS.speed),
		windDirection: qv(p.windDirection, UNITS.bearing),
		pressure: qv(p.seaLevelPressure?.value != null ? p.seaLevelPressure : p.barometricPressure, UNITS.pressure),
		visibility: qv(p.visibility, UNITS.distance),
		feelsLike: qv(feelsLike, UNITS.temperature),
		precipLastHour: qv(p.precipitationLastHour, UNITS.precip),
	};
}

// --- Forecast periods -------------------------------------------------------------

function period(p) {
	const conf = 'medium'; // a forecast, not a measurement
	return {
		start: p.startTime,
		end: p.endTime,
		name: p.name || null,
		isDaytime: Boolean(p.isDaytime),
		summary: p.shortForecast || null,
		detail: p.detailedForecast || null,
		temperature:
			typeof p.temperature === 'object' && p.temperature
				? qv(p.temperature, UNITS.temperature, conf)
				: field(toCelsius(p.temperature, p.temperatureUnit), UNITS.temperature, SOURCE, conf),
		dewpoint: qv(p.dewpoint, UNITS.temperature, conf),
		humidity: qv(p.relativeHumidity, UNITS.percent, conf),
		// NWS sends a null value when no precipitation is expected; a missing object means no data.
		precipChance: field(p.probabilityOfPrecipitation ? (p.probabilityOfPrecipitation.value ?? 0) : null, UNITS.percent, SOURCE, conf),
		windSpeed: field(parseWindSpeed(p.windSpeed), UNITS.speed, SOURCE, conf),
		windDirection: field(compassToDegrees(p.windDirection), UNITS.bearing, SOURCE, conf),
	};
}

const toCelsius = (t, unit) => (typeof t !== 'number' ? null : unit === 'F' ? ((t - 32) * 5) / 9 : t);

/** "10 km/h", "5 to 15 km/h", "10 mph" → m/s, upper end of a range. */
export function parseWindSpeed(s) {
	const m = String(s ?? '').match(/(\d+(?:\.\d+)?)(?:\s*to\s*(\d+(?:\.\d+)?))?\s*(km\/h|mph|kt|m\/s)?/i);
	if (!m) return null;
	const n = Number(m[2] ?? m[1]);
	const unit = (m[3] ?? 'km/h').toLowerCase();
	return n * { 'km/h': 1 / 3.6, mph: 0.44704, kt: 0.514444, 'm/s': 1 }[unit];
}

// --- Alerts -------------------------------------------------------------------------

function alert(f) {
	const p = f.properties;
	return {
		id: p.id ?? f.id,
		event: p.event,
		headline: p.headline ?? null,
		severity: p.severity ?? 'Unknown',
		urgency: p.urgency ?? null,
		certainty: p.certainty ?? null,
		onset: p.onset ?? p.effective ?? null,
		expires: p.ends ?? p.expires ?? null,
		area: p.areaDesc ?? null,
		description: p.description ?? null,
		instruction: p.instruction ?? null,
		source: SOURCE,
	};
}

// --- NOAA Weather Radio ---------------------------------------------------------------

/**
 * The transmitter NWS assigns to this point. The call sign and SAME code come with
 * /points, so they survive a failed lookup of the frequency or county name.
 * NWS's API doesn't say whether a transmitter is on the air.
 */
function weatherRadio(nwr, tx, zone) {
	const mhz = Number(tx?.transmitterFrequency);
	const [lat, lon, watts] = transmitters[nwr.transmitter] ?? [null, null, null];
	return {
		callSign: nwr.transmitter,
		frequency: field(mhz >= 162.4 && mhz <= 162.55 ? Math.round(mhz * 1e6) : null, UNITS.frequency, SOURCE, 'high'),
		site: tx?.siteCity ? [tx.siteCity, tx.siteState].filter(Boolean).join(', ') : null,
		lat,
		lon,
		watts,
		sameCode: nwr.sameCode ?? null,
		county: zone?.properties?.name ?? null,
	};
}

/** A county's border, thinned to about 1 km between points (more for very large counties). */
export function outline(geometry) {
	const polygons = geometry?.type === 'Polygon' ? [geometry.coordinates] : geometry?.type === 'MultiPolygon' ? geometry.coordinates : [];
	const total = polygons.reduce((n, p) => n + p[0].length, 0);
	const step = total > 4000 ? 0.04 : 0.01; // degrees
	return polygons
		.map(([ring]) => {
			let last;
			return ring.filter((p) => !last || Math.hypot(p[0] - last[0], p[1] - last[1]) > step ? ((last = p), true) : false).map(([lon, lat]) => [+lat.toFixed(3), +lon.toFixed(3)]);
		})
		.filter((ring) => ring.length > 4);
}

// --- NWS quantitative values ----------------------------------------------------------

/** NWS unitCode → [our unit, converter]. */
const CONVERT = {
	'wmoUnit:degC': [UNITS.temperature, (v) => v],
	'wmoUnit:degF': [UNITS.temperature, (v) => ((v - 32) * 5) / 9],
	'wmoUnit:K': [UNITS.temperature, (v) => v - 273.15],
	'wmoUnit:km_h-1': [UNITS.speed, (v) => v / 3.6],
	'wmoUnit:m_s-1': [UNITS.speed, (v) => v],
	'wmoUnit:Pa': [UNITS.pressure, (v) => v],
	'wmoUnit:m': [UNITS.distance, (v) => v],
	'wmoUnit:mm': [UNITS.precip, (v) => v],
	'wmoUnit:percent': [UNITS.percent, (v) => v],
	'wmoUnit:degree_(angle)': [UNITS.bearing, (v) => v],
};

/**
 * MADIS quality-control flags on observations. Rejected or questioned values are
 * dropped rather than shown with a low score.
 */
const QC = { V: 'high', G: 'high', S: 'medium', C: 'medium', Z: 'low' };
const QC_REJECT = new Set(['X', 'Q', 'B']);

/**
 * Convert an NWS { unitCode, value, qualityControl } into a Field in `unit`.
 * An unknown unitCode yields a null value rather than a wrongly scaled number.
 */
export function qv(q, unit, confidence) {
	const known = CONVERT[q?.unitCode];
	const conv = known && known[0] === unit ? known[1] : null;
	if (!conv || q.value == null || QC_REJECT.has(q.qualityControl)) return field(null, unit, SOURCE);
	const conf = confidence ?? QC[q.qualityControl] ?? 'low';
	return field(conv(q.value), unit, SOURCE, conf);
}
