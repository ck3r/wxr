import { describe, it, expect } from 'vitest';
import { at, chain, chainWords, cloudOf, dayAround, dragged, groundDrop, measured, moon, nights, readSky, sun } from '../../site/sky.js';

const HOUR = 36e5, RAD = Math.PI / 180, TZ = 'America/New_York', LAT = 35.2271, LON = -80.8431;
const START = Date.parse('2026-12-31T17:00:00Z'); // noon in Charlotte
const f = (value) => ({ value }), c = (degF) => (degF - 32) * 5 / 9;
/** 48 hours from START: clear and still, 50 °F cooling to 30 by dawn, dew point 28, changed by fn(hour of the day). */
const forecast = (fn = () => ({})) => Array.from({ length: 48 }, (_, i) => {
	const hour = (12 + i) % 24, { temp = 40 + 10 * Math.cos((hour - 15) / 24 * 2 * Math.PI), dew = 28, mph = 2, from = 0, rain = 0, summary = 'Clear' } = fn(hour, i);
	return { start: new Date(START + i * HOUR).toISOString(), end: new Date(START + (i + 1) * HOUR).toISOString(), temperature: f(c(temp)), dewpoint: f(dew == null ? null : c(dew)), precipChance: f(rain), windSpeed: f(mph / 2.236936), windDirection: f(from), humidity: f(50), summary };
});
const night = (fn) => chain(nights(readSky(forecast(fn)), TZ, LAT, LON)[0]);

describe('sun and moon', () => {
	it('puts the sun due south and at the right height at noon', () => {
		const day = dayAround(START, TZ, LAT, LON), s = sun(day.noon, LAT, LON);
		expect(Math.abs(s.az / RAD - 180)).toBeLessThan(0.2);
		expect(Math.abs(s.alt / RAD - (90 - LAT - 23.07))).toBeLessThan(0.3);
	});

	it('has the sun on the horizon at sunrise and sunset', () => {
		const day = dayAround(START, TZ, LAT, LON);
		for (const t of [day.rise, day.set]) expect(Math.abs(sun(t, LAT, LON).alt / RAD + 0.833)).toBeLessThan(0.1);
	});

	it('matches known eclipses, when sun and moon line up', () => {
		const t = Date.parse('2024-04-08T18:40:00Z'), [la, lo] = [32.78, -96.8]; // totality in Dallas
		const s = sun(t, la, lo), m = moon(t, la, lo);
		expect(Math.hypot((s.alt - m.alt) / RAD, (s.az - m.az) / RAD * Math.cos(s.alt))).toBeLessThan(0.6);
		expect(m.name).toBe('New moon');
		expect(moon(Date.parse('2025-03-14T06:59:00Z'), LAT, LON)).toMatchObject({ name: 'Full moon' }); // lunar eclipse
	});

	it('copes with a day without sunrise', () => {
		expect(dayAround(START, 'America/Anchorage', 71.29, -156.79)).toMatchObject({ rise: null, up: false });
		expect(nights(readSky(forecast()), 'America/Anchorage', 71.29, -156.79)).toEqual([]);
	});
});

describe('forecast', () => {
	it("reads cloud from NWS's words", () => {
		expect(['Sunny', 'Mostly Clear', 'Partly Cloudy', 'Mostly Cloudy', 'Cloudy', 'Chance Rain Showers', 'Patchy Fog'].map(cloudOf)).toEqual([0, 0.2, 0.45, 0.75, 1, 0.9, null]);
		expect(readSky(forecast((h) => ({ summary: h === 2 ? 'Patchy Fog' : 'Cloudy' }))).every((h) => h.cloud === 1)).toBe(true);
	});

	it('fills in between the hours, and turns the short way around north', () => {
		const hours = readSky(forecast((h) => ({ temp: h, from: h % 2 ? 10 : 350 })));
		const half = at(hours, START + HOUR / 2);
		expect(half.f).toBeCloseTo(12.5, 1);
		expect(Math.min(half.from, 360 - half.from)).toBeLessThan(0.01);
		expect(at(hours, START - 1)).toBeNull();
		expect(at(hours, START + 48 * HOUR)).toBeNull();
	});

	it('uses a recent measurement for now, not an old one', () => {
		const hour = at(readSky(forecast()), START), seen = { time: new Date(START - HOUR).toISOString(), temperature: f(10), windSpeed: f(null), dewpoint: f(5), humidity: f(50), windDirection: f(90) };
		expect(measured(seen, hour, START)).toMatchObject({ f: 50, dew: 41, mph: hour.mph });
		expect(measured(seen, hour, START + HOUR)).toBeNull();
		expect(measured(null, hour, START)).toBeNull();
	});
});

describe('why', () => {
	it('finds the whole nights in the forecast', () => {
		const list = nights(readSky(forecast()), TZ, LAT, LON);
		expect(list).toHaveLength(2);
		expect(list[0].hours[0].end).toBeGreaterThan(list[0].set);
	});

	it('cools the ground most under a clear, still sky', () => {
		expect(groundDrop(0, 2)).toBe(7);
		expect(groundDrop(1, 2)).toBe(0);
		expect(groundDrop(0, 12)).toBe(0);
	});

	it('makes frost on a clear, still night, even with the air above freezing', () => {
		const n = night((h) => ({ temp: h < 8 ? 35 : 45, dew: 30 }));
		expect(n).toMatchObject({ sky: true, air: true, damp: true, ends: 'frost', nws: false });
		expect(n.f).toBeGreaterThan(32);
		expect(chainWords(n, TZ).end[1]).toContain('stays above freezing at 35°');
	});

	it('breaks at clouds, wind or dry air', () => {
		const mild = (h) => ({ temp: h < 8 ? 45 : 55, dew: 40 });
		expect(night(mild)).toMatchObject({ ends: 'dew' });
		expect(chainWords(night((h) => ({ ...mild(h), summary: 'Cloudy' })), TZ).end).toEqual(['No fog, frost or dew expected', 'The chain breaks at the clouds.']);
		expect(chainWords(night((h) => ({ ...mild(h), mph: 15 })), TZ).end[1]).toBe('The chain breaks at the wind.');
		expect(chainWords(night((h) => ({ ...mild(h), dew: 10 })), TZ).end[1]).toBe('The air is too dry.');
	});

	it('makes fog when the air itself reaches its dew point', () => {
		expect(night((h) => ({ temp: h < 8 ? 46 : 60, dew: 45 }))).toMatchObject({ ends: 'fog', nws: false });
		expect(night((h) => ({ temp: h < 8 ? 46 : 60, dew: 45, mph: 15 })).ends).not.toBe('fog');
	});

	it('gives the figures for the hour it names', () => {
		const list = readSky(forecast((h) => ({ temp: h < 8 ? 40 - h : 50, dew: 33 }))), n = chain(nights(list, TZ, LAT, LON)[0]);
		expect(n.ends).toBe('fog');
		expect(at(list, n.t).f).toBeCloseTo(n.f, 5);
	});

	it("doesn't promise dew just because the air is damp", () => {
		const n = night(() => ({ temp: 57, dew: 57, mph: 20, rain: 80, summary: 'Rain' }));
		expect(n).toMatchObject({ ends: 'none', damp: true });
		expect(chainWords(n, TZ)).toMatchObject({ happens: false, end: [expect.stringMatching(/^Damp, but no fog/), expect.stringContaining('clouds keep')] });
	});

	it('mentions frost under freezing fog', () => {
		expect(chainWords(night((h) => ({ temp: h < 8 ? 34 : 50, dew: 33 })), TZ).end[1]).toContain('look for frost too');
	});

	it("puts NWS's own words first", () => {
		const n = night((h) => ({ temp: 50, dew: 30, mph: 12, summary: h === 3 ? 'Patchy Fog' : 'Cloudy' }));
		expect(n).toMatchObject({ ends: 'fog', nws: true });
		expect(chainWords(n, TZ).end[0]).toBe('NWS forecasts fog, from about 3 AM');
	});

	it('says when it freezes without frost, and when dew points are missing', () => {
		expect(chainWords(night(() => ({ temp: 20, dew: -10 })), TZ).end[0]).toBe('Freezing, but too dry for frost');
		expect(night(() => ({ dew: null }))).toBeNull();
	});
});

describe('dragging', () => {
	const place = { lat: LAT, lon: LON }, ring = (ms) => 2 * Math.PI * (ms - START) / (24 * HOUR);
	it('takes the short way, past midnight too', () => {
		expect(dragged('clock', ring(START + HOUR), START, place, ring)).toBeCloseTo(START + HOUR, -1);
		expect(dragged('clock', ring(START + 25 * HOUR), START + 23 * HOUR, place, ring)).toBeCloseTo(START + 25 * HOUR, -1);
	});
	it('follows the shadow', () => {
		const t = START + 2 * HOUR;
		expect(Math.abs(dragged('shadow', sun(t, LAT, LON).az + Math.PI, START, place, ring) - t)).toBeLessThan(5 * 60e3 + 1);
	});
});
