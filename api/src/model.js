/**
 * The normalized wxr data model (BACKLOG P0-3).
 *
 * Every provider adapter (NWS today; Open-Meteo, stations, etc. later) returns these
 * shapes, and the front end only ever sees them. Rules:
 *
 * - SI units internally: °C, m/s, Pa, m, mm, %, degrees (bearing, 0 = north).
 *   The front end converts for display (P2-4 units toggle).
 * - Timestamps are ISO 8601 strings with an offset.
 * - Every measured value is a Field: { value, unit, source, confidence }. That lets a
 *   later aggregator mix fields from different sources and keep track of which is which.
 *   `value` is null when the provider had nothing; the field is still present so the
 *   shape never changes.
 *
 * @typedef {'high' | 'medium' | 'low'} Confidence
 *
 * @typedef {object} Field
 * @property {number | null} value
 * @property {string} unit         one of UNITS
 * @property {string} source       provider id, e.g. 'nws'
 * @property {Confidence | null} confidence
 *
 * @typedef {object} Location
 * @property {number} lat
 * @property {number} lon
 * @property {string} geohash      6 chars (~1 km), also the cache key
 * @property {string | null} name  e.g. "Charlotte, NC"
 * @property {string | null} timezone  IANA name
 * @property {'query' | 'place' | 'ip'} from  where the coordinates came from
 * @property {string} path         this place's own page, e.g. "/charlotte-nc" or "/dnq8bg"
 *
 * @typedef {object} Observation   current conditions from a real station
 * @property {string} time
 * @property {{ id: string, name: string | null, lat: number | null, lon: number | null, distance: Field } | null} station
 * @property {number | null} interval  minutes between the station's recent reports (median)
 * @property {string | null} summary
 * @property {Field} temperature
 * @property {Field} dewpoint
 * @property {Field} humidity
 * @property {Field} windSpeed
 * @property {Field} windGust
 * @property {Field} windDirection
 * @property {Field} pressure      sea-level pressure
 * @property {Field} visibility
 * @property {Field} feelsLike     heat index or wind chill when NWS reports one
 * @property {Field} precipLastHour
 *
 * @typedef {object} ForecastPeriod
 * @property {string} start
 * @property {string} end
 * @property {string | null} name  e.g. "Tonight" (daily periods only)
 * @property {boolean} isDaytime
 * @property {string | null} summary
 * @property {string | null} detail
 * @property {Field} temperature
 * @property {Field} dewpoint
 * @property {Field} humidity
 * @property {Field} precipChance
 * @property {Field} windSpeed     upper end of the forecast range
 * @property {Field} windDirection
 *
 * @typedef {object} Alert
 * @property {string} id
 * @property {string} event        e.g. "Tornado Warning"
 * @property {string | null} headline
 * @property {'Extreme' | 'Severe' | 'Moderate' | 'Minor' | 'Unknown'} severity
 * @property {string | null} urgency
 * @property {string | null} certainty
 * @property {string | null} onset
 * @property {string | null} expires
 * @property {string | null} area
 * @property {string | null} description
 * @property {string | null} instruction
 * @property {string} source
 *
 * @typedef {object} Radio         NOAA Weather Radio for this point's county
 * @property {string} callSign     e.g. "WXL70"
 * @property {Field} frequency     in Hz
 * @property {string | null} site  where the transmitter is, e.g. "Spencer Mtn., NC"
 * @property {string | null} sameCode  6 digits, programmed into a receiver to pick a county
 * @property {number | null} lat  the transmitter's position, from src/data/transmitters.json
 * @property {number | null} lon
 * @property {number | null} watts
 * @property {string | null} county  the county sameCode stands for; show it, because the
 *                                 point is a cell center and may sit across a county line
 *
 * @typedef {object} Now           the /api/v1/now response
 * @property {Location} location
 * @property {Observation | null} observation
 * @property {string | null} forecastUpdated  when forecasters last changed the forecast
 * @property {ForecastPeriod[]} hourly
 * @property {ForecastPeriod[]} daily
 * @property {Alert[]} alerts
 * @property {Radio | null} radio
 * @property {{ name: string, outline: [number, number][][] } | null} county  rings of [lat, lon], simplified
 * @property {string[]} sources
 * @property {string} generated
 * @property {string} nextUpdate    when this cell's cached copy expires and NWS is asked again
 * @property {number} nextUpdateIn  the same, in seconds from this response
 * @property {{ part: string, message: string }[]} errors  parts that failed; the rest is still good
 */

export const UNITS = Object.freeze({
	temperature: 'degC',
	speed: 'm/s',
	pressure: 'Pa',
	distance: 'm',
	precip: 'mm',
	percent: '%',
	bearing: 'deg',
	frequency: 'Hz',
	flow: 'm3/s',
});

/** @returns {Field} */
export const field = (value, unit, source, confidence = null) => {
	const v = typeof value === 'number' && Number.isFinite(value) ? round(value) : null;
	return { value: v, unit, source, confidence: v == null ? null : confidence };
};

const round = (n) => Math.round(n * 100) / 100;

/** 16-point compass name → degrees. */
const COMPASS = ['N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE', 'S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW'];
export const compassToDegrees = (name) => {
	const i = COMPASS.indexOf(String(name ?? '').toUpperCase());
	return i < 0 ? null : i * 22.5;
};

// --- Geohash -------------------------------------------------------------------

const BASE32 = '0123456789bcdefghjkmnpqrstuvwxyz';

export function geohashEncode(lat, lon, precision = 5) {
	let [latLo, latHi, lonLo, lonHi] = [-90, 90, -180, 180];
	let hash = '';
	let bits = 0;
	let ch = 0;
	let even = true;
	while (hash.length < precision) {
		if (even) {
			const mid = (lonLo + lonHi) / 2;
			if (lon >= mid) (ch = (ch << 1) | 1), (lonLo = mid);
			else (ch <<= 1), (lonHi = mid);
		} else {
			const mid = (latLo + latHi) / 2;
			if (lat >= mid) (ch = (ch << 1) | 1), (latLo = mid);
			else (ch <<= 1), (latHi = mid);
		}
		even = !even;
		if (++bits === 5) {
			hash += BASE32[ch];
			bits = 0;
			ch = 0;
		}
	}
	return hash;
}

/** Center of a geohash cell, rounded to 4 decimals (what NWS /points accepts). */
export function geohashCenter(hash) {
	let [latLo, latHi, lonLo, lonHi] = [-90, 90, -180, 180];
	let even = true;
	for (const c of hash) {
		const n = BASE32.indexOf(c);
		if (n < 0) throw new Error(`bad geohash: ${hash}`);
		for (let b = 4; b >= 0; b--) {
			const bit = (n >> b) & 1;
			if (even) bit ? (lonLo = (lonLo + lonHi) / 2) : (lonHi = (lonLo + lonHi) / 2);
			else bit ? (latLo = (latLo + latHi) / 2) : (latHi = (latLo + latHi) / 2);
			even = !even;
		}
	}
	const r4 = (n) => Math.round(n * 1e4) / 1e4;
	return { lat: r4((latLo + latHi) / 2), lon: r4((lonLo + lonHi) / 2) };
}

/** Eight more points inside a geohash cell, around its center (a 3 × 3 grid without the middle). */
export function geohashSpread(hash) {
	const { lat, lon } = geohashCenter(hash);
	const bits = hash.length * 5;
	const stepLat = 180 / 2 ** Math.floor(bits / 2) / 3;
	const stepLon = 360 / 2 ** Math.ceil(bits / 2) / 3;
	const r4 = (n) => Math.round(n * 1e4) / 1e4;
	return [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]].map(([y, x]) => ({
		lat: r4(lat + y * stepLat),
		lon: r4(lon + x * stepLon),
	}));
}

/** Great-circle distance in metres. */
export function haversine(lat1, lon1, lat2, lon2) {
	const rad = Math.PI / 180;
	const dLat = (lat2 - lat1) * rad;
	const dLon = (lon2 - lon1) * rad;
	const a = Math.sin(dLat / 2) ** 2 + Math.cos(lat1 * rad) * Math.cos(lat2 * rad) * Math.sin(dLon / 2) ** 2;
	return 2 * 6371008.8 * Math.asin(Math.sqrt(a));
}
