import { afterEach, beforeEach, describe, it, expect, vi } from 'vitest';
import { flareClass, headline, kpNeeded, peakTonight, readAurora, stormAhead } from '../../site/space.js';

const at = (h) => new Date(Date.parse('2026-12-31T18:00:00Z') + h * 3600e3).toISOString();
const step = (h, kp) => ({ start: at(h), end: at(h + 3), kp });

beforeEach(() => vi.useFakeTimers({ now: Date.parse(at(1)) }));
afterEach(() => vi.useRealTimers());

describe('site/space.js', () => {
	// The places NOAA's storm scale names for G1 to G5, and one that never sees it.
	it.each([
		['Fairbanks', 64.8, -147.7, 1],
		['Marquette', 46.5, -87.4, 5],
		['Plattsburgh, NY', 44.7, -73.5, 6],
		['Springfield, IL', 39.8, -89.6, 7],
		['Birmingham, AL', 33.5, -86.8, 8],
		['Guam', 13.5, 144.8, -1],
	])('says what Kp %s needs for aurora', (_, lat, lon, kp) => expect(kpNeeded({ lat, lon })).toBe(kp));

	it("finds tonight's peak, counting only dark hours when it knows them", () => {
		const space = { kpForecast: [step(0, 6), step(6, 4.67), step(30, 8)] };
		const hourly = [{ start: at(1), end: at(2), isDaytime: true }, { start: at(7), end: at(8), isDaytime: false }];
		expect(peakTonight(space, { hourly })).toBe(5);
		expect(peakTonight(space)).toBe(6);
		expect(peakTonight(space, { hourly: hourly.slice(0, 1) })).toBeNull();
	});

	it('names the strongest storm ahead', () => {
		const say = (...kps) => stormAhead({ kpForecast: kps.map((kp, i) => step(i * 3, kp)) }, 'UTC');
		expect(say(8, 3, 4.33)).toBe('No magnetic storms are forecast for the next 3 days.'); // the 8 is now
		expect(say(2, 4.67)).toMatch(/^Minor magnetic storm forecast for Thursday/);
		expect(say(2, 8.67)).toMatch(/^Severe/);
		expect(say(2, 9)).toMatch(/^Extreme/);
		expect(say()).toBe('');
	});

	it('describes flares by day and by night', () => {
		const space = { scales: { R: 3, S: 0, G: 0 } };
		expect(headline(space, true)).toMatchObject({ strong: true, text: expect.stringContaining('R3, strong') });
		expect(headline(space, false).text).toContain("It's night here");
		expect(headline({ scales: null }, true).text).toBe('');
	});

	it('rates flares, and trims the aurora map to the north', () => {
		expect([4e-8, 1e-6, 1.25e-5, 2e-4, 1.2e-3].map(flareClass)).toEqual(['A4.0', 'C1.0', 'M1.3', 'X2.0', 'X12.0']);
		expect(readAurora({ 'Forecast Time': at(0), coordinates: [[0, -70, 9], [0, 66, 9], [1, 66, 9], [2, 66, 1]] })).toEqual({ time: Date.parse(at(0)), cells: [[0, 66, 9]] });
	});
});
