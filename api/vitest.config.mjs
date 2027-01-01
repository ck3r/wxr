import { cloudflareTest, readD1Migrations } from '@cloudflare/vitest-plugin';
import { defineConfig } from 'vitest/config';

export default defineConfig({
	test: {
		projects: [
			{
				// API code, run inside the Workers runtime. Requests here skip the static files.
				plugins: [
					cloudflareTest(async () => ({
						wrangler: { configPath: './wrangler.jsonc' },
						miniflare: { bindings: { TEST_MIGRATIONS: await readD1Migrations('./migrations') } },
					})),
				],
				test: { name: 'api', include: ['test/now.spec.js', 'test/ingest.spec.js', 'test/station.spec.js', 'test/radar.spec.js', 'test/places.spec.js', 'test/space.spec.js', 'test/rivers.spec.js'] },
			},
			{
				// The whole Worker as deployed, static files and routing included, and the pages' shared code.
				test: { name: 'site', environment: 'node', include: ['test/index.spec.js', 'test/space-page.spec.js', 'test/field-page.spec.js', 'test/sky-page.spec.js'] },
			},
		],
	},
});
