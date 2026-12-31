/**
 * Create a station and print its key, until the /station page does this (BACKLOG P1-2).
 *
 *   npm run station:new              local dev database
 *   npm run station:new -- --remote  live wxr.fm
 */
import { spawnSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';

const remote = process.argv.includes('--remote');
const id = randomBytes(6).toString('hex');
const key = `wxr_${randomBytes(16).toString('hex')}`;
const hash = createHash('sha256').update(key).digest('hex');
const sql = `INSERT INTO stations (id, key_hash, created_at) VALUES ('${id}', '${hash}', ${Math.floor(Date.now() / 1000)})`;

const wrangler = fileURLToPath(new URL('../node_modules/wrangler/bin/wrangler.js', import.meta.url));
const res = spawnSync(process.execPath, [wrangler, 'd1', 'execute', 'DB', remote ? '--remote' : '--local', '--yes', '--command', sql], {
	cwd: fileURLToPath(new URL('..', import.meta.url)),
	encoding: 'utf8',
});
if (res.status !== 0) {
	console.error(res.stdout, res.stderr);
	console.error('Could not create the station. Is the database set up? See "Stations" in the README.');
	process.exit(1);
}

console.log(`Station ${id} created (${remote ? 'live' : 'local'}).

Station key, shown only once. Anyone who has it can send readings as this station:
  ${key}

Send readings to:
  ${remote ? 'https://wxr.fm' : 'http://localhost:8787'}/api/v1/ingest/${key}`);
