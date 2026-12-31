/** Stations and their secret keys. The key is the only credential, for sending and for reading. */

const KEY = /^wxr_[0-9a-f]{32}$/;

/** @returns {Promise<{ id: string, created_at: number } | null>} */
export async function findStation(env, key) {
	if (!KEY.test(key)) return null;
	return env.DB.prepare('SELECT id, created_at FROM stations WHERE key_hash = ?').bind(await hashKey(key)).first();
}

/** Station keys are 128 random bits, so a plain hash is enough: there is nothing to guess. */
export async function hashKey(key) {
	const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(key));
	return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

const NO_STORE = { 'cache-control': 'no-store' };
export const fail = (status, error, message, headers = {}) => Response.json({ error, message }, { status, headers: { ...NO_STORE, ...headers } });
export const unknownStation = () => fail(401, 'unknown_station', 'This station key is not valid.');
