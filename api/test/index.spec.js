import { SELF } from 'cloudflare:test';
import { describe, it, expect } from 'vitest';

describe('wxr Worker', () => {
	it('GET /api/health returns ok JSON', async () => {
		const res = await SELF.fetch('https://wxr.fm/api/health');
		expect(res.status).toBe(200);
		const body = await res.json();
		expect(body.status).toBe('ok');
		expect(Date.parse(body.time)).not.toBeNaN();
	});

	it('GET /api/v1/whereami returns a location shape', async () => {
		const res = await SELF.fetch('https://wxr.fm/api/v1/whereami');
		expect(res.status).toBe(200);
		const body = await res.json();
		expect(body).toMatchObject({ source: 'ip', accuracy: 'city' });
		expect(body).toHaveProperty('lat');
		expect(body).toHaveProperty('timezone');
	});

	it('unknown /api/* paths are JSON 404s, not the site', async () => {
		const res = await SELF.fetch('https://wxr.fm/api/nope');
		expect(res.status).toBe(404);
		expect((await res.json()).error).toBe('not_found');
	});

	it('rejects non-GET on API routes', async () => {
		const res = await SELF.fetch('https://wxr.fm/api/health', { method: 'POST' });
		expect(res.status).toBe(405);
	});

	it('serves the site at /', async () => {
		const res = await SELF.fetch('https://wxr.fm/');
		expect(res.status).toBe(200);
		expect(await res.text()).toContain('wxr');
	});

	it('falls back to index.html for app routes like a geohash', async () => {
		const res = await SELF.fetch('https://wxr.fm/dnjh', { headers: { accept: 'text/html' } });
		expect(res.status).toBe(200);
		expect(await res.text()).toContain('<html');
	});
});
