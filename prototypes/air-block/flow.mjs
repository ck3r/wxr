// Works out which way water runs from every spot on the block, 425 feet apart. Writes flow.json.
// Run after ground.py and relief.mjs: node flow.mjs
// Each spot drains to its steepest neighbor, once hollows are filled to their rim. Only the heights decide. The mapped rivers
// (OpenStreetMap) and the basins (USGS Watershed Boundary Dataset) are there to check it; cutting the rivers in first gained nothing.
import { readFileSync, writeFileSync } from 'node:fs';
const LAT = 35.2084, LON = -80.8319, MILES = 20, dLat = MILES / 69, dLon = MILES / (69.172 * Math.cos(LAT * Math.PI / 180)); // the same square as ground.py
const R = JSON.parse(readFileSync('relief.json', 'utf8')), G = JSON.parse(readFileSync('ground.json', 'utf8')), M = R.n, b64 = Buffer.from(R.tenths, 'base64'), ft = Float64Array.from({ length: M * M }, (_, k) => b64.readUInt16LE(k * 2) / 10);
const cell = ([la, lo]) => [((lo - LON) / dLon + 1) / 2 * (M - 1), (1 - (la - LAT) / dLat) / 2 * (M - 1)], STEPS = [[1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1], [0, -1], [1, -1]], OUT = 8;
const inside = (x, y, rings) => { let hit = false; for (const r of rings) for (let i = 0, j = r.length - 1; i < r.length; j = i++) { const [x1, y1] = r[i], [x2, y2] = r[j]; if ((y1 > y) !== (y2 > y) && x < (x2 - x1) * (y - y1) / (y2 - y1) + x1) hit = !hit; } return hit; };

// Spots on a mapped river or creek at least 0.3 miles long. Shorter scraps are mostly ditches.
const river = new Uint8Array(M * M);
for (const l of G.rivers) { const long = l.slice(1).reduce((s, p, i) => s + Math.hypot((p[0] - l[i][0]) * 69, (p[1] - l[i][1]) * 56.5), 0); if (long < .3) continue; for (let i = 1; i < l.length; i++) { const [a, b] = cell(l[i - 1]), [c, d] = cell(l[i]), n = Math.ceil(Math.hypot(c - a, d - b) * 2) || 1; for (let t = 0; t <= n; t++) { const x = Math.round(a + (c - a) * t / n), y = Math.round(b + (d - b) * t / n); if (x >= 0 && y >= 0 && x < M && y < M) river[y * M + x] = 1; } } }

function drain(h) {
	// Fill hollows from the edges inward, lowest first, leaving a hair of slope so flat water still runs out.
	const full = new Float64Array(M * M).fill(Infinity), heap = []; const less = (a, b) => full[a] < full[b];
	const push = (k) => { let i = heap.push(k) - 1; while (i) { const p = (i - 1) >> 1; if (!less(heap[i], heap[p])) break; [heap[i], heap[p]] = [heap[p], heap[i]]; i = p; } };
	const pop = () => { const top = heap[0], end = heap.pop(); if (heap.length) { heap[0] = end; let i = 0; for (;;) { let s = i; const l = 2 * i + 1; if (l < heap.length && less(heap[l], heap[s])) s = l; if (l + 1 < heap.length && less(heap[l + 1], heap[s])) s = l + 1; if (s === i) break; [heap[i], heap[s]] = [heap[s], heap[i]]; i = s; } } return top; };
	for (let i = 0; i < M; i++) for (const k of new Set([i, (M - 1) * M + i, i * M, i * M + M - 1])) if (full[k] === Infinity) { full[k] = h[k]; push(k); }
	const order = [];
	while (heap.length) { const k = pop(), x = k % M, y = (k - x) / M; order.push(k); for (const [dx, dy] of STEPS) { const u = x + dx, v = y + dy, n = v * M + u; if (u < 0 || v < 0 || u >= M || v >= M || full[n] !== Infinity) continue; full[n] = Math.max(h[n], full[k] + .0005); push(n); } }
	const dir = new Uint8Array(M * M).fill(OUT), area = new Float64Array(M * M).fill(1);
	for (const k of order) { const x = k % M, y = (k - x) / M; let best = 0; STEPS.forEach(([dx, dy], s) => { const u = x + dx, v = y + dy; if (u < 0 || v < 0 || u >= M || v >= M) return; const fall = (full[k] - full[v * M + u]) / Math.hypot(dx, dy); if (fall > best) { best = fall; dir[k] = s; } }); }
	const next = (k) => (dir[k] === OUT ? -1 : k + STEPS[dir[k]][0] + STEPS[dir[k]][1] * M), high = [...order].sort((a, b) => full[b] - full[a]); for (const k of high) { const n = next(k); if (n >= 0) area[n] += area[k]; }
	const end = new Int32Array(M * M); for (let i = high.length - 1; i >= 0; i--) { const k = high[i], n = next(k); end[k] = n < 0 ? k : end[n]; } return { dir, area, next, end };
}

// The official basins: the Rocky River's, and everything else here is the Catawba's.
const url = 'https://hydro.nationalmap.gov/arcgis/rest/services/wbd/MapServer/4/query?' + new URLSearchParams({ geometry: [LON - dLon, LAT - dLat, LON + dLon, LAT + dLat].join(), geometryType: 'esriGeometryEnvelope', inSR: 4326, outSR: 4326, maxAllowableOffset: .0006, geometryPrecision: 4, outFields: 'huc8,name', f: 'json' });
const found = (await (await fetch(url, { headers: { 'User-Agent': 'weather-prototype/1.0' }, signal: AbortSignal.timeout(90000) })).json()).features.map((f) => ({ id: f.attributes.huc8, name: f.attributes.name, rings: f.geometry.rings.map((r) => r.map(([lo, la]) => cell([la, lo]))) }));
if (found.some((f) => !/^030[45]/.test(f.id))) throw new Error('a basin this page does not know: ' + found.map((f) => f.name));
const rocky = found.filter((f) => f.id.startsWith('0304')).flatMap((f) => f.rings), official = Uint8Array.from({ length: M * M }, (_, k) => +inside(k % M, Math.floor(k / M), rocky));

// Checks, first from the hills alone.
const MI2 = (2 * MILES / (M - 1)) ** 2, near = (k, set, r) => { const x = k % M, y = (k - x) / M; for (let v = Math.max(0, y - r); v <= Math.min(M - 1, y + r); v++) for (let u = Math.max(0, x - r); u <= Math.min(M - 1, x + r); u++) if (set[v * M + u]) return true; return false; };
const f = drain(ft), same = official.reduce((n, o, k) => n + (o === official[f.end[k]]), 0) / M / M, creek = f.area.map((v) => +(v * MI2 > 3)), mapped = [...river.keys()].filter((k) => river[k]), share = (list) => (list.filter((k) => near(k, creek, 2)).length / list.length * 100).toFixed(0) + '%';
console.log(`${(same * 100).toFixed(1)}% of spots leave by the basin USGS puts them in; ${share(mapped)} of ${mapped.length} mapped river spots have a worked-out creek within 850 ft (${share([...creek.keys()])} of all land does)`);
const trip = (k) => { let n = 0, drop = ft[k]; while (f.next(k) >= 0) { n += Math.hypot(...STEPS[f.dir[k]]); k = f.next(k); } return [(n * 2 * MILES / (M - 1)).toFixed(0) + ' miles', Math.round(drop - ft[k]) + ' ft down', official[k] ? 'Rocky' : 'Catawba', 'leaves at ' + [(k % M / (M - 1) * 40 - 20).toFixed(0) + ' E', (20 - Math.floor(k / M) / (M - 1) * 40).toFixed(0) + ' N']].join(', '); };
console.log('uptown:', trip(250 * M + 250)); console.log('university area:', trip(Math.round((1 - 6.6 / 20) / 2 * 500) * M + Math.round((1 + 5.8 / 20) / 2 * 500)));
// Each spot's byte: which way it drains (8 leaves the square), plus 16 where it ends up in the Rocky River.
const bytes = Buffer.from(f.dir.map((d, k) => d + 16 * official[f.end[k]])), line = []; for (const r of rocky) { let run = []; for (const [x, y] of r) { if (x < 0 || y < 0 || x > M - 1 || y > M - 1) { if (run.length > 1) line.push(run); run = []; } else run.push([+x.toFixed(1), +y.toFixed(1)]); } if (run.length > 1) line.push(run); }
writeFileSync('flow.json', JSON.stringify({ n: M, cells: bytes.toString('base64'), divide: line })); console.log('Rocky River share of the square:', (official.reduce((a, b) => a + b) / M / M * 100).toFixed(0) + '%', 'divide pieces', line.map((l) => l.length));
