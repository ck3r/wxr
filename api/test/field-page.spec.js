import { describe, it, expect } from 'vitest';
import { bestWindow, declination, feelsLike, isLight, lightOn, lightWeek, moon, readHours } from '../../site/field.js';

const HOUR = 36e5;
const near = (ms, iso, minutes = 2) => expect(Math.abs(ms - Date.parse(iso))).toBeLessThanOrEqual(minutes * 60e3);

describe('compass', () => {
	// NOAA's own test values for WMM2025, at sea level.
	it.each([
		[2025, 80, 0, 1.28],
		[2025, 0, 120, -0.16],
		[2025, -80, 240, 68.78],
		[2027.5, 80, 0, 2.59],
		[2027.5, 0, 120, -0.24],
		[2027.5, -80, 240, 68.49],
	])('matches NOAA in %s at %s, %s', (year, lat, lon, expected) => {
		expect(Math.abs(declination(lat, lon, (year - 1970) * 365.2425 * 24 * HOUR) - expected)).toBeLessThan(0.006);
	});
});

describe('light', () => {
	it('finds sunrise and sunset in Charlotte', () => {
		const day = lightOn('2026-12-31', 35.2271, -80.8431);
		near(day.rise, '2026-12-31T12:31:00Z');
		near(day.set, '2026-12-31T22:21:00Z');
		expect(day.first).toBeLessThan(day.rise);
		expect(day.last).toBeGreaterThan(day.set);
	});

	it('knows when the sun stays up or down', () => {
		expect(lightOn('2026-06-21', 71.29, -156.79)).toMatchObject({ rise: null, set: null, first: null, up: true, light: true });
		expect(lightOn('2026-12-31', 71.29, -156.79)).toMatchObject({ rise: null, up: false, light: true }); // twilight at noon
	});

	it("uses the place's own dates", () => {
		const now = Date.parse('2026-12-31T20:00:00Z'); // already January in Guam
		expect(lightWeek(now, 'Pacific/Guam', 13.5, 144.8).map((w) => w.date).slice(0, 2)).toEqual(['2027-01-01', '2027-01-02']);
		expect(lightWeek(now, 'America/New_York', 35.2, -80.8)[0].date).toBe('2026-12-31');
	});

	it('names the moon', () => {
		expect(moon(Date.UTC(2000, 0, 6, 18, 14))).toBe('New moon, 0% lit');
		expect(moon(Date.UTC(2000, 0, 21, 12))).toMatch(/^Full moon/);
	});
});

describe('best hours', () => {
	const now = Date.parse('2026-12-31T11:00:00Z'); // 6 AM in Charlotte
	const week = lightWeek(now, 'America/New_York', 35.2271, -80.8431);
	const f = (value) => ({ value });
	/** 48 fine hours, 59 °F, changed by fn(hour of the day, hours from now). */
	const forecast = (fn = () => ({})) => readHours(Array.from({ length: 48 }, (_, i) => {
		const { temp = 15, rain = 0, wind = 1, from = 0, summary = 'Sunny' } = fn((6 + i) % 24, i);
		return { start: new Date(now + i * HOUR).toISOString(), end: new Date(now + (i + 1) * HOUR).toISOString(), temperature: f(temp), precipChance: f(rain), windSpeed: f(wind), windDirection: f(from), humidity: f(50), summary };
	}));

	it('picks up to 6 hours in a row, all in light', () => {
		const best = bestWindow(forecast(), now, week);
		expect(best.end - best.start).toBe(6 * HOUR);
		expect(isLight(best.start, week) && isLight(best.end, week)).toBe(true);
		expect(best).toMatchObject({ verdict: 'good', because: null, f: [59, 59] });
	});

	it('moves to the drier day', () => {
		const best = bestWindow(forecast((_, i) => ({ rain: i < 20 ? 90 : 0 })), now, week);
		expect(best.start).toBeGreaterThan(now + 20 * HOUR);
	});

	it('says what is wrong with a bad stretch', () => {
		expect(bestWindow(forecast(() => ({ rain: 90 })), now, week)).toMatchObject({ verdict: 'poor', because: 'rain' });
		expect(bestWindow(forecast(() => ({ temp: -30 })), now, week)).toMatchObject({ verdict: 'poor', because: 'cold' });
		expect(bestWindow(forecast(() => ({ summary: 'Chance T-storms' })), now, week)).toMatchObject({ verdict: 'poor', because: 'thunderstorms' });
	});

	it('averages wind directions around north', () => {
		const { from } = bestWindow(forecast((h) => ({ from: h % 2 ? 350 : 10 })), now, week);
		expect(Math.min(from, 360 - from)).toBeLessThan(1);
	});

	it('has none in the dark', () => expect(bestWindow(forecast(), now, week.map((w) => ({ ...w, first: null, last: null, light: false })))).toBeNull());

	it("matches NWS's wind chill and heat index charts", () => {
		expect(Math.round(feelsLike(0, 15, 50))).toBe(-19);
		expect(Math.round(feelsLike(90, 5, 70))).toBe(106);
		expect(feelsLike(65, 20, 50)).toBe(65);
	});
});
