import { cloudflareTest } from '@cloudflare/vitest-plugin';
import { defineConfig } from 'vitest/config';

export default defineConfig({
	test: {
		projects: [
			{
				// API code, run inside the Workers runtime. Requests here skip the static files.
				plugins: [cloudflareTest({ wrangler: { configPath: './wrangler.jsonc' } })],
				test: { name: 'api', include: ['test/now.spec.js'] },
			},
			{
				// The whole Worker as deployed, static files and routing included.
				test: { name: 'site', environment: 'node', include: ['test/index.spec.js'] },
			},
		],
	},
});
