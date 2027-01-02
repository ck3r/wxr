"""Counts who lives in each fifth of a mile of the block's 40-mile square. Writes people.json.

2020 Census, block by block, through the Census Bureau's TIGERweb (public domain, no key). A block bigger than a square is
spread evenly over a circle of its own land area. Row 0 is the north edge.
"""
import array, base64, json, math, sys, time, urllib.parse, urllib.request
LAT, LON, MILES = 35.2084, -80.8319, 20  # the same square as ground.py
DLAT, DLON = MILES / 69, MILES / (69.172 * math.cos(math.radians(LAT)))
N, URL = 200, 'https://tigerweb.geo.census.gov/arcgis/rest/services/TIGERweb/tigerWMS_Census2020/MapServer/10/query'
blocks, PAGE = {}, 5000

def get(url, data):
    for wait in (5, 20, 0):
        try: return json.load(urllib.request.urlopen(urllib.request.Request(url, data, {'User-Agent': 'weather-prototype/1.0'}), timeout=90))
        except Exception as e:
            print('  retry:', str(e)[:100], flush=True)
            if not wait: raise
            time.sleep(wait)

while True:
    d = get(URL, urllib.parse.urlencode({'where': 'POP100>0', 'geometry': f'{LON - DLON},{LAT - DLAT},{LON + DLON},{LAT + DLAT}', 'geometryType': 'esriGeometryEnvelope', 'inSR': 4326,
        'outFields': 'GEOID,POP100,AREALAND,INTPTLAT,INTPTLON', 'returnGeometry': 'false', 'orderByFields': 'OBJECTID', 'resultOffset': len(blocks), 'resultRecordCount': PAGE, 'f': 'json'}).encode())
    if 'error' in d: raise SystemExit(d['error'])
    new = [f['attributes'] for f in d['features']]; before = len(blocks); blocks.update((a['GEOID'], a) for a in new); print(len(blocks), 'blocks', flush=True)
    if len(blocks) - before < len(new): raise SystemExit('the pages overlap, so some blocks would be missing')
    if len(new) < PAGE: break
cells, side, lost = [0.0] * (N * N), 2 * MILES / N, 0
for a in blocks.values():
    x, y = (float(a['INTPTLON']) - LON) / DLON * MILES, (float(a['INTPTLAT']) - LAT) / DLAT * MILES; area = a['AREALAND'] / 2589988.11; R = math.sqrt(area / math.pi); K = min(400, max(1, round(area / side ** 2 * 12)))
    for k in range(K):
        r, t = (R * math.sqrt((k + .5) / K), k * 2.399963) if K > 1 else (0, 0); i, j = math.floor((x + r * math.cos(t) + MILES) / side), math.floor((MILES - y - r * math.sin(t)) / side)
        if 0 <= i < N and 0 <= j < N: cells[j * N + i] += a['POP100'] / K
        else: lost += a['POP100'] / K
out, carry = array.array('H'), 0.0  # whole people, carrying the leftover fraction along so the total stays right
for v in cells: carry += v; n = math.floor(carry + 1e-6) if v else 0; out.append(n); carry -= n
if sys.byteorder == 'big': out.byteswap()
json.dump({'n': N, 'people': base64.b64encode(out.tobytes()).decode()}, open('people.json', 'w'))
print(f'{sum(out):,} people inside, {lost:,.0f} just outside; fullest square {max(out):,}')
big = sorted(((sum(out[(j + b) * N + i + a] for a in (0, 1) for b in (0, 1)), i, j) for j in range(0, N, 2) for i in range(0, N, 2)), reverse=True)
for n, i, j in big[:6]: print(f'  {n:,} in 0.4 mi square at {(i + 1) * side - MILES:+.1f} east, {MILES - (j + 1) * side:+.1f} north')
print('0.4 mi squares by people:', [big[int(len(big) * f)][0] for f in (.01, .05, .1, .25, .5, .75)], 'empty', sum(1 for b in big if not b[0]))
