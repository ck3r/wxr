import { describe, it, expect } from 'vitest';
import { handlePlaces, findPlace, searchPlaces } from '../src/places.js';
import { placeKey } from '../src/places-key.js';
import AIRPORTS from '../src/data/airports.txt';
import PLACES from '../src/data/places.txt';
import ZIPS from '../src/data/zips.txt';

const names = (q) => searchPlaces(q).map((p) => p.name);

describe('place names', () => {
	it('treats different spellings as one place', () => {
		for (const s of ['St. Louis, MO', 'st-louis-mo', 'Saint Louis Missouri']) expect(placeKey(s)).toBe('saint louis mo');
		expect(placeKey('Cañon City, CO')).toBe('canon city co');
		expect(placeKey('Billings MT')).toBe('billings mt');
	});

	it.each([['places', PLACES], ['airports', AIRPORTS], ['zips', ZIPS]])('keeps %s sorted by key, which the search depends on', (_, list) => {
		const keys = list.trim().split('\n').map((l) => l.slice(0, l.indexOf('|')));
		expect(keys.length).toBeGreaterThan(3000);
		expect(keys.findIndex((k, i) => i > 0 && k < keys[i - 1])).toBe(-1);
	});

	it('finds the first and last line of each list', () => {
		for (const list of [PLACES, AIRPORTS, ZIPS]) {
			for (const line of [list.trim().split('\n')[0], list.trim().split('\n').at(-1)]) expect(findPlace(line.split('|')[0]), line).not.toBeNull();
		}
	});
});

describe('findPlace', () => {
	it.each([
		['charlotte-nc', '/charlotte-nc', 35.2, -80.8],
		['Winston-Salem, North Carolina', '/winston-salem-nc', 36.1, -80.3],
		['28202', '/28202', 35.2, -80.8],
		['28202-1234', '/28202', 35.2, -80.8],
		['KCLT', '/kclt', 35.2, -80.9],
		['nyc', '/new-york-ny', 40.7, -74.0],
		['San Francisco CA', '/san-francisco-ca', 37.8, -122.4],
		['Honolulu, Hawaii', '/honolulu-hi', 21.3, -157.9],
		['Hagåtña, Guam', '/hagatna-gu', 13.5, 144.8],
	])('%s', (text, path, lat, lon) => {
		const p = findPlace(text);
		expect(p.path).toBe(path);
		expect(Math.abs(p.lat - lat)).toBeLessThan(0.1);
		expect(Math.abs(p.lon - lon)).toBeLessThan(0.1);
	});

	it.each(['', 'nope', 'charlotte', 'charlotte-zz', '00000', '91,0', 'events', 'robots.txt', '|', '\n', 'a|b', 'x'.repeat(500)])('gives nothing for %j', (text) => {
		expect(findPlace(text)).toBeNull();
	});

	it('takes cells made only of letters when they are near the US', () => {
		expect(findPlace('dnqbcd')).toMatchObject({ path: '/dnqbcd', name: null });
	});
});

describe('searchPlaces', () => {
	it('puts the likeliest place first', () => {
		expect(names('charl')[0]).toBe('Charlotte, NC');
		expect(names('portland').slice(0, 2)).toEqual(['Portland, OR', 'Portland, ME']);
		expect(names('st lou')[0]).toBe('St. Louis, MO');
		expect(names('manh')[0]).toBe('Manhattan, NY');
		expect(names('port washington')).toContain('Port Washington, NY');
		expect(names('springfield, il')[0]).toBe('Springfield, IL');
		expect(names('clt')[0]).toBe('Charlotte, NC (CLT)');
		expect(names('99501')).toEqual(['Near Anchorage, AK 99501']);
		expect(names('96910')).toEqual(['ZIP code 96910']); // Guam: no city in our list
	});

	it('gives links that lead back to the same place', () => {
		for (const q of ['sa', 'la', 'st', 'bayamon', 'oak grove', 'port', 'el', '35.2,-80.8']) {
			const results = searchPlaces(q);
			expect(results.length).toBeGreaterThan(0);
			for (const p of results) {
				const back = findPlace(p.path.slice(1));
				expect(back, p.path).not.toBeNull();
				expect(Math.abs(back.lat - p.lat) + Math.abs(back.lon - p.lon), p.path).toBeLessThan(0.02);
			}
			expect(new Set(results.map((p) => p.path)).size).toBe(results.length);
		}
	});

	it('answers over HTTP without exposing coordinates it was not asked for', async () => {
		const res = handlePlaces(new Request('https://wxr.fm/api/v1/places?q=clt'));
		expect((await res.json()).places[0]).toEqual({ name: 'Charlotte, NC (CLT)', detail: 'Charlotte Douglas International Airport', path: '/clt' });
		expect(handlePlaces(new Request('https://wxr.fm/api/v1/places?q=%20')).status).toBe(400);
		expect((await handlePlaces(new Request('https://wxr.fm/api/v1/places?q=zzzzqq')).json()).places).toEqual([]);
	});
});
