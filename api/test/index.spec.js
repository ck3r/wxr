import { afterAll, beforeAll, describe, it, expect } from 'vitest';
import { createTestHarness } from 'wrangler';

const server = createTestHarness({ workers: [{ configPath: './wrangler.jsonc' }] });
beforeAll(() => server.listen(), 60_000);
afterAll(() => server.close());

describe('wxr Worker', () => {
	it('GET /api/health returns ok JSON', async () => {
		const res = await server.fetch('https://wxr.fm/api/health');
		expect(res.status).toBe(200);
		const body = await res.json();
		expect(body.status).toBe('ok');
		expect(Date.parse(body.time)).not.toBeNaN();
	});

	it('GET /api/v1/whereami returns a location shape', async () => {
		const res = await server.fetch('https://wxr.fm/api/v1/whereami');
		expect(res.status).toBe(200);
		const body = await res.json();
		expect(body).toMatchObject({ source: 'ip', accuracy: 'city' });
		expect(body).toHaveProperty('lat');
		expect(body).toHaveProperty('timezone');
	});

	it('unknown /api/* paths are JSON 404s, not the site', async () => {
		const res = await server.fetch('https://wxr.fm/api/nope');
		expect(res.status).toBe(404);
		expect((await res.json()).error).toBe('not_found');
	});

	it('rejects non-GET on API routes', async () => {
		const res = await server.fetch('https://wxr.fm/api/health', { method: 'POST' });
		expect(res.status).toBe(405);
	});

	it('serves the site at /', async () => {
		const res = await server.fetch('https://wxr.fm/');
		expect(res.status).toBe(200);
		expect(await res.text()).toContain('id="scope"');
	});

	it.each(['/35.23,-80.84', '/35.23,%20-80.84', '/35,-80/', '/charlotte-nc', '/St.%20Louis,%20MO', '/28202', '/clt', '/KCLT', '/dnq8bg'])('serves the app for the location URL %s', async (path) => {
		const res = await server.fetch(`https://wxr.fm${path}`);
		expect(res.status).toBe(200);
		expect(await res.text()).toContain('id="scope"');
	});

	it.each(['/nope', '/charlotte', '/charlotte-zz', '/00000', '/events', '/91,0', '/nope/space', '/nope/field', '/nope/sky', '/boise-id/nope', '/boise-id/privacy', '/robots.txt', '/%E0%A4%A'])('serves the 404 page for %s', async (path) => {
		const res = await server.fetch(`https://wxr.fm${path}`);
		expect(res.status).toBe(404);
		expect(res.headers.get('content-type')).toContain('text/html');
		expect(await res.text()).toContain('No signal here');
	});

	it.each(['/space', '/boise-id/space', '/28202/space/', '/35.23,-80.84/space'])('serves the space weather page for %s', async (path) => {
		const res = await server.fetch(`https://wxr.fm${path}`);
		expect(res.status).toBe(200);
		expect(await res.text()).toContain('id="globe"');
	});

	it.each(['/field', '/boise-id/field', '/28202/field/'])('serves the Field page for %s', async (path) => {
		const res = await server.fetch(`https://wxr.fm${path}`);
		expect(res.status).toBe(200);
		expect(await res.text()).toContain('id="compass"');
	});

	it.each(['/sky', '/boise-id/sky', '/28202/sky/'])('serves the sky page for %s', async (path) => {
		const res = await server.fetch(`https://wxr.fm${path}`);
		expect(res.status).toBe(200);
		expect(await res.text()).toContain('id="dial"');
	});

	it.each(['/privacy', '/station', '/terminal'])('serves %s', async (path) => {
		const res = await server.fetch(`https://wxr.fm${path}`);
		expect(res.status).toBe(200);
	});

	it('loads nothing from third parties', async () => {
		for (const path of ['/', '/privacy', '/station', '/terminal', '/space', '/sky', '/field', '/nope']) {
			const res = await server.fetch(`https://wxr.fm${path}`);
			expect(res.headers.get('content-security-policy')).toContain("default-src 'none'");
			// A canonical link names the page's own address; browsers don't fetch it.
			const html = (await res.text()).replace(/<link rel="canonical" href="https:\/\/wxr\.fm\/[a-z]*">/, '');
			expect(html).not.toMatch(/<(?:script|link|img|iframe)[^>]+(?:src|href)=["']?(?:https?:)?\/\//i);
		}
	});
});
