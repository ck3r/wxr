// Collects fine ground heights for the block's 40-mile square. Writes relief.json. Run: node relief.mjs
// Source: Terrain Tiles on AWS (Mapzen/Tilezen), which use USGS 3DEP in the United States. Each picture's colors hold heights.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { inflateSync } from 'node:zlib';
const LAT = 35.2084, LON = -80.8319, MILES = 20, Z = 11, M = 501, RAD = Math.PI / 180, cache = join(tmpdir(), 'wxr-terrain-tiles');
mkdirSync(cache, { recursive: true });
const dLat = MILES / 69, dLon = MILES / (69.172 * Math.cos(LAT * RAD)), size = 2 ** Z * 256;
const px = (lon) => (lon + 180) / 360 * size - .5, py = (lat) => (1 - Math.asinh(Math.tan(lat * RAD)) / Math.PI) / 2 * size - .5;

/** Unpacks a plain 8-bit RGB or RGBA PNG. */
function pixels(b) {
	if (b.readUInt32BE(0) !== 0x89504e47) throw new Error('not a PNG');
	let at = 8, w, h, n, data = [];
	while (at < b.length) { const len = b.readUInt32BE(at), kind = b.toString('latin1', at + 4, at + 8), d = b.subarray(at + 8, at + 8 + len); if (kind === 'IHDR') { w = d.readUInt32BE(0); h = d.readUInt32BE(4); n = { 2: 3, 6: 4 }[d[9]]; if (d[8] !== 8 || !n || d[12]) throw new Error('unexpected kind of PNG'); } if (kind === 'IDAT') data.push(d); at += len + 12; }
	const raw = inflateSync(Buffer.concat(data)), row = w * n, out = new Uint8Array(row * h);
	for (let y = 0; y < h; y++) for (let x = 0; x < row; x++) {
		const f = raw[y * (row + 1)], v = raw[y * (row + 1) + 1 + x], a = x >= n ? out[y * row + x - n] : 0, u = y ? out[(y - 1) * row + x] : 0, c = x >= n && y ? out[(y - 1) * row + x - n] : 0;
		const p = a + u - c, pa = Math.abs(p - a), pu = Math.abs(p - u), pc = Math.abs(p - c);
		out[y * row + x] = v + [0, a, u, (a + u) >> 1, pa <= pu && pa <= pc ? a : pu <= pc ? u : c][f];
	}
	return { w, h, n, out };
}
const x0 = Math.floor(px(LON - dLon) / 256), x1 = Math.floor((px(LON + dLon) + 1) / 256), y0 = Math.floor(py(LAT + dLat) / 256), y1 = Math.floor((py(LAT - dLat) + 1) / 256), W = (x1 - x0 + 1) * 256, all = new Float32Array(W * (y1 - y0 + 1) * 256), want = [];
for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) want.push([x, y]);
let bytes = 0; const count = want.length;
await Promise.all(Array.from({ length: 4 }, async () => {
	for (let t; (t = want.shift());) {
		const [x, y] = t, file = join(cache, `${Z}-${x}-${y}.png`);
		if (!existsSync(file)) { const r = await fetch(`https://s3.amazonaws.com/elevation-tiles-prod/terrarium/${Z}/${x}/${y}.png`, { signal: AbortSignal.timeout(60000) }); if (!r.ok) throw new Error(`tile ${x}/${y}: ${r.status}`); const b = Buffer.from(await r.arrayBuffer()); pixels(b); writeFileSync(file, b); }
		const b = readFileSync(file), { w, h, n, out } = pixels(b); bytes += b.length; if (w !== 256 || h !== 256) throw new Error('unexpected size');
		for (let j = 0; j < 256; j++) for (let i = 0; i < 256; i++) { const k = (j * 256 + i) * n; all[((y - y0) * 256 + j) * W + (x - x0) * 256 + i] = out[k] * 256 + out[k + 1] + out[k + 2] / 256 - 32768; }
	}
}));
// Evenly spaced points, north-west corner first.
const ft = new Float32Array(M * M), tenths = new Uint16Array(M * M);
for (let j = 0; j < M; j++) for (let i = 0; i < M; i++) {
	const X = px(LON - dLon + 2 * dLon * i / (M - 1)) - x0 * 256, Y = py(LAT + dLat - 2 * dLat * j / (M - 1)) - y0 * 256, a = Math.floor(X), b = Math.floor(Y), u = X - a, v = Y - b, g = (p, q) => all[q * W + p];
	ft[j * M + i] = ((g(a, b) * (1 - u) + g(a + 1, b) * u) * (1 - v) + (g(a, b + 1) * (1 - u) + g(a + 1, b + 1) * u) * v) * 3.28084; tenths[j * M + i] = Math.round(ft[j * M + i] * 10);
}
const sorted = [...ft].sort((a, b) => a - b); console.log(count, 'tiles,', (bytes / 1e6).toFixed(1), 'MB; lowest', sorted.slice(0, 1).map(Math.round), '1%', Math.round(sorted[M * M * .01 | 0]), 'middle', Math.round(sorted[M * M >> 1]), 'highest', Math.round(sorted.at(-1)));
// Check against the coarse heights, which came from a different survey.
const near = JSON.parse(readFileSync('snapshot.json')).near, gaps = near.ft.map((h, k) => ft[Math.round(Math.floor(k / near.n) / (near.n - 1) * (M - 1)) * M + Math.round(k % near.n / (near.n - 1) * (M - 1))] - h), abs = gaps.map(Math.abs).sort((a, b) => a - b);
console.log('against the coarse heights: typical gap', Math.round(abs[abs.length >> 1]), 'ft, lean', (gaps.reduce((a, b) => a + b) / gaps.length).toFixed(1), 'ft, 95% within', Math.round(abs[abs.length * .95 | 0]), 'ft');
writeFileSync('relief.json', JSON.stringify({ n: M, tenths: Buffer.from(tenths.buffer).toString('base64') }));
