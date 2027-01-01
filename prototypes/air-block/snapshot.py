"""Collects the real data behind the mockup into snapshot.json. Ground heights: Open-Meteo (Copernicus DEM). Run from this folder: python snapshot.py"""
import base64, json, math, os, tempfile, time, urllib.error, urllib.parse, urllib.request

LAT, LON = 35.2084, -80.8319
MI_LAT = 1 / 69.0; MI_LON = 1 / (69.172 * math.cos(math.radians(LAT)))
CACHE = os.path.join(tempfile.gettempdir(), 'wxr-air-block'); os.makedirs(CACHE, exist_ok=True)
AGENT = {'User-Agent': 'wxr-prototype'}

def get(url, data=None, tries=3):
    for i in range(tries):
        try:
            with urllib.request.urlopen(urllib.request.Request(url, data=data, headers=AGENT), timeout=40) as r: return r.read()
        except Exception:
            if i == tries - 1: raise
            time.sleep(2)

def terrain(radius, n):
    """n x n ground heights in feet, north-west corner first, over a square `radius` miles each way."""
    pts = [[LON + (2 * x / (n - 1) - 1) * radius * MI_LON, LAT + (1 - 2 * y / (n - 1)) * radius * MI_LAT] for y in range(n) for x in range(n)]
    out = []
    for a in range(0, len(pts), 100):
        some, name = pts[a:a + 100], os.path.join(CACHE, f'{radius}-{n}-{a}.json')
        if not os.path.exists(name):
            url = 'https://api.open-meteo.com/v1/elevation?' + urllib.parse.urlencode({'latitude': ','.join(f'{p[1]:.4f}' for p in some), 'longitude': ','.join(f'{p[0]:.4f}' for p in some)})
            while True: # their free service allows only so many points a minute
                try: body = get(url, tries=1); break
                except urllib.error.HTTPError as e:
                    if e.code != 429: raise
                    print('limit reached:', e.read()[:200]); time.sleep(61)
            open(name, 'wb').write(body); time.sleep(1)
        out += [None if m is None else round(m * 3.28084) for m in json.load(open(name))['elevation']]
    missing = sum(v is None for v in out)
    print(f'terrain {radius} mi: {len(out)} points, {missing} missing, {min(v for v in out if v is not None)} to {max(v for v in out if v is not None)} ft')
    return {'radius': radius, 'n': n, 'ft': out}

now = json.loads(get('https://wxr.fm/api/v1/now?place=charlotte-nc'))
obs = json.loads(get('https://api.weather.gov/stations/KCLT/observations?limit=6'))['features']
clouds = next(({'time': o['properties']['timestamp'], 'summary': o['properties']['textDescription'], 'layers': [{'ft': round(c['base']['value'] * 3.28084, -2), 'amount': c['amount']} for c in o['properties']['cloudLayers'] if c['base']['value'] is not None]} for o in obs if o['properties']['cloudLayers']), None)
cell = now['location']['geohash'][:5]
radar = json.loads(get(f'https://wxr.fm/api/v1/radar/{cell}'))
print('radar', json.dumps(radar)[:500]); print('clouds', clouds)
names = {'gastonia nc', 'concord nc', 'rock hill sc', 'hickory nc', 'statesville nc', 'spartanburg sc', 'monroe nc', 'salisbury nc', 'asheboro nc', 'chester sc', 'lancaster sc', 'shelby nc', 'albemarle nc', 'winston-salem nc'}
cities = [{'name': p[1], 'lat': float(p[3]), 'lon': float(p[4])} for p in (line.strip().split('|') for line in open('../../api/src/data/places.txt', encoding='utf8')) if p[0] in names]
print('cities', len(cities))
for f in radar['frames']: f['png'] = base64.b64encode(get('https://wxr.fm' + f['url'])).decode()
json.dump({'now': now, 'clouds': clouds, 'radar': radar, 'cities': cities, 'near': terrain(20, 50), 'wide': terrain(75, 60)}, open('snapshot.json', 'w'))
