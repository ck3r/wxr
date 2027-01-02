"""Collects what lies on and under the block's 40-mile square: rock, roads, water and towns. Writes ground.json.

Rock: the states' geologic maps, through Macrostrat (CC BY 4.0). Roads, water and towns: OpenStreetMap (ODbL).
"""
import json, math, time, urllib.parse, urllib.request
LAT, LON, MILES = 35.2084, -80.8319, 20
DLAT, DLON = MILES / 69, MILES / (69.172 * math.cos(math.radians(LAT)))
BOX = f'{LAT - DLAT:.4f},{LON - DLON:.4f},{LAT + DLAT:.4f},{LON + DLON:.4f}'

def get(url, data=None):
    for wait in (5, 20, 60, 0):
        try:
            req = urllib.request.Request(url, data, {'User-Agent': 'weather-prototype/1.0'})
            return json.load(urllib.request.urlopen(req, timeout=90))
        except Exception as e:
            print('  retry:', str(e)[:100], flush=True)
            if not wait: raise
            time.sleep(wait)

def thin(line, tol):
    """Douglas-Peucker: drops points that barely bend the line. Works in degrees."""
    if len(line) < 3: return line
    keep, stack = {0, len(line) - 1}, [(0, len(line) - 1)]
    while stack:
        a, b = stack.pop(); (x1, y1), (x2, y2) = line[a], line[b]; L = math.hypot(x2 - x1, y2 - y1); far, at = 0, None
        for i in range(a + 1, b):
            x, y = line[i]; d = abs((x2 - x1) * (y1 - y) - (x1 - x) * (y2 - y1)) / L if L else math.hypot(x - x1, y - y1)
            if d > far: far, at = d, i
        if far > tol: keep.add(at); stack += [(a, at), (at, b)]
    return [line[i] for i in sorted(keep)]
pack = lambda line, tol: [[round(y, 4), round(x, 4)] for x, y in thin(line, tol)]  # to [lat, lon]

def inside(x, y, rings):
    hit = False
    for r in rings:
        for (x1, y1), (x2, y2) in zip(r, r[1:] + r[:1]):
            if (y1 > y) != (y2 > y) and x < (x2 - x1) * (y - y1) / (y2 - y1) + x1: hit = not hit
    return hit

def join(parts):
    """Joins shoreline pieces end to end into closed rings."""
    parts, rings = [list(x) for x in parts if len(x) > 1], []
    while parts:
        r = parts.pop()
        while r[0] != r[-1]:
            i = next((i for i, x in enumerate(parts) if r[-1] in (x[0], x[-1])), None)
            if i is None: break
            x = parts.pop(i); r += x[1:] if x[0] == r[-1] else x[::-1][1:]
        rings.append(r)
    return rings

# --- Rock: ask at a grid of points, skipping any that fall in a shape already found ---
shapes, asked, N = {}, 0, 18
for j in range(N):
    for i in range(N):
        lon, lat = LON + DLON * ((i + .5) / N * 2 - 1), LAT + DLAT * ((j + .5) / N * 2 - 1)
        if any(inside(lon, lat, p) for s in shapes.values() for p in s['polys']): continue
        asked += 1
        got = get(f'https://macrostrat.org/api/v2/geologic_units/map?lat={lat:.4f}&lng={lon:.4f}&scale=medium&format=geojson_bare')['features']
        # Bedrock only: the state maps, not the newer map of weathered cover.
        got = [f for f in got if 'saprolite' not in (f['properties']['name'] or '').lower() and f['properties']['source_id'] not in (522,)]
        if not got: print('  nothing at', lat, lon); continue
        f = next((f for f in got if f['properties']['source_id'] == 133), got[-1]); p, g = f['properties'], f['geometry']
        polys = [g['coordinates']] if g['type'] == 'Polygon' else g['coordinates']
        shapes[p['map_id']] = {'name': p['name'], 'lith': p['lith'], 'about': p['descrip'], 'from': p['b_int_name'], 'to': p['t_int_name'], 'ages': [p['b_int_age'], p['t_int_age']], 'source': p['source_id'], 'polys': polys}
        time.sleep(.15)
print('rock:', len(shapes), 'shapes from', asked, 'questions')
rock = [{**s, 'polys': [[pack(r, .0015) for r in p] for p in s['polys']]} for s in shapes.values()]
for s in sorted({(s['name'], s['lith'], s['from'], s['to'], s['source']) for s in shapes.values()}, key=str): print('  ', s)

# --- Roads, water, towns ---
q = f'''[out:json][timeout:80][bbox:{BOX}];
(way["highway"~"^(motorway|trunk|primary)$"]; way["natural"="water"]["name"~"^(Lake|Mountain Island)"]; relation["natural"="water"]["name"~"^(Lake|Mountain Island)"]; way["waterway"="river"]; node["place"~"^(city|town)$"];);
out geom;'''
osm = get('https://overpass-api.de/api/interpreter', urllib.parse.urlencode({'data': q}).encode())['elements']
pts = lambda g: [(p['lon'], p['lat']) for p in g]
roads, water, rivers, towns = [], [], [], []
for e in osm:
    t = e.get('tags', {})
    if e['type'] == 'node': towns.append({'name': t.get('name'), 'lat': e['lat'], 'lon': e['lon'], 'people': int(''.join(filter(str.isdigit, t.get('population', ''))) or 0), 'kind': t['place']})
    elif t.get('highway'): roads.append({'k': 'mtp'['motorway trunk primary'.split().index(t['highway'])], 'line': pack(pts(e['geometry']), .0006)})
    elif t.get('waterway'): rivers.append(pack(pts(e['geometry']), .0006))
    elif e['type'] == 'way': water.append({'name': t['name'], 'rings': [pack(pts(e['geometry']), .0004)]})
    else: water.append({'name': t['name'], 'rings': [pack(r, .0004) for r in join(pts(m['geometry']) for m in e['members'] if m.get('geometry'))]})
print('roads', len(roads), 'water', [(w['name'], len(w['rings'])) for w in water][:20], 'rivers', len(rivers), 'towns', [(t['name'], t['people']) for t in towns])
json.dump({'rock': rock, 'roads': roads, 'water': water, 'rivers': rivers, 'towns': towns}, open('ground.json', 'w'), separators=(',', ':'))
import os; print(os.path.getsize('ground.json') // 1024, 'KB')
