"""Serves the prototypes on this computer only, and fetches live weather and planes for them: python prototypes/serve.py --open

The plane feed (adsb.lol, ODbL) can't be called from a web page, so /planes asks for it here. It allows 500 requests a day
without a key, about 4 hours at this pace. Nothing is asked unless a page wants it, and every page shares one answer.

The weather comes from wxr.fm and the airport's cloud heights from the National Weather Service, every 5 minutes.
"""
import base64, functools, http.server, json, os, re, sys, threading, time, urllib.error, urllib.request, webbrowser
PORT, PACE = 8790, 30
FEED = os.environ.get('PLANES_FEED', 'https://api.adsb.lol/v2/point/35.2084/-80.8319/30')  # Charlotte, 30 nautical miles around
lock, kept = threading.Lock(), {'body': None, 'at': 0.0, 'next': 0.0, 'error': None}

def tidy(a, now):
    """Keeps what the page draws. Airline flights keep their number; private aircraft keep no tail number."""
    flight, alt = (a.get('flight') or '').strip(), a.get('alt_geom', a.get('alt_baro'))
    if a.get('alt_baro') == 'ground' or not isinstance(alt, (int, float)) or a.get('lat') is None or a.get('gs') is None or a.get('track') is None or a.get('seen_pos', 99) > 30: return None
    return {'id': a['hex'], 'flight': flight if re.fullmatch(r'[A-Z]{3}\d\w*', flight) else None, 'kind': 'helicopter' if a.get('category') == 'A7' else 'plane', 'lat': a['lat'], 'lon': a['lon'],
            'ft': alt, 'mph': a['gs'] * 1.15078, 'track': a['track'], 'climb': a.get('geom_rate', a.get('baro_rate')) or 0, 'at': now - a['seen_pos']}

def planes():
    with lock:
        if time.time() < kept['next']: return kept
        pace = PACE
        try:
            with urllib.request.urlopen(urllib.request.Request(FEED, headers={'User-Agent': 'weather-prototype/1.0'}), timeout=12) as r:
                d, left = json.load(r), r.headers.get('x-ratelimit-remaining', '')
            now = d['now'] / 1000; kept.update(body=[p for p in (tidy(a, now) for a in d['ac']) if p], at=now, error=None)
            if left.isdigit() and int(left) < 60: kept['error'] = f'About {int(left) * PACE // 60} minutes of live planes are left today.'
        except urllib.error.HTTPError as e:
            wait = e.headers.get('Retry-After', ''); pace = min(3600, max(60, int(wait) if wait.isdigit() else 300)); kept['error'] = 'The plane feed’s daily limit is used up.' if e.code == 429 else f'The plane feed answered with error {e.code}.'
        except Exception as e: pace = 60; kept['error'] = 'The plane feed can’t be reached.'; print('planes:', e, file=sys.stderr)
        kept['next'] = time.time() + pace; return kept

LIVE = ('/planes', '/weather')
WXR, NWS = os.environ.get('WEATHER_FEED', 'https://wxr.fm'), os.environ.get('CLOUD_FEED', 'https://api.weather.gov')
sky_lock, sky, pics = threading.Lock(), {'raw': None, 'at': 0.0, 'next': 0.0, 'error': None}, {}

def get(url):
    with urllib.request.urlopen(urllib.request.Request(url, headers={'User-Agent': 'weather-prototype/1.0'}), timeout=15) as r: return r.read()

def cloud_layers():
    """The newest sky the airport measured. The site's own feed leaves out cloud heights."""
    for o in json.loads(get(NWS + '/stations/KCLT/observations?limit=4'))['features']:
        p = o['properties']
        if p['cloudLayers']: return {'time': p['timestamp'], 'summary': p['textDescription'], 'layers': [{'ft': round(c['base']['value'] * 3.28084, -2), 'amount': c['amount']} for c in p['cloudLayers'] if (c.get('base') or {}).get('value') is not None]}

def weather():
    with sky_lock:
        if time.time() < sky['next']: return sky
        try:
            now = json.loads(get(WXR + '/api/v1/now?place=charlotte-nc')); radar = json.loads(get(f"{WXR}/api/v1/radar/{now['location']['geohash'][:5]}")); fresh = {f['url']: pics.get(f['url']) or base64.b64encode(get(WXR + f['url'])).decode() for f in radar['frames']}
            pics.clear(); pics.update(fresh)
            try: clouds = cloud_layers()
            except Exception as e: clouds = sky['raw'] and sky['raw']['clouds']; print('clouds:', e, file=sys.stderr)  # the page ignores old ones
            sky.update(raw={'now': now, 'clouds': clouds, 'radar': {**radar, 'frames': [{'time': f['time'], 'png': fresh[f['url']]} for f in radar['frames']]}}, at=time.time(), next=time.time() + 300, error=None)
        except Exception as e: sky.update(next=time.time() + 60, error='The weather can’t be refreshed right now.'); print('weather:', e, file=sys.stderr)
        return sky

class Handler(http.server.SimpleHTTPRequestHandler):
    extensions_map = {**http.server.SimpleHTTPRequestHandler.extensions_map, '.js': 'text/javascript'}  # Windows can have this wrong
    def translate_path(self, path):
        m = re.fullmatch(r'/site/([\w-]+\.js)', path.split('?')[0])  # the live site's own code, which steps.js uses
        return os.path.join(self.directory, '..', 'site', m[1]) if m else super().translate_path(path)
    def do_GET(self):
        path = self.path.split('?')[0]
        if path not in LIVE: return super().do_GET()
        if path == '/weather': k = weather(); d = {'raw': k['raw']}
        else: k = planes(); d = {'planes': k['body'] or []}
        body = json.dumps({**d, 'at': k['at'], 'now': time.time(), 'again': max(2, k['next'] - time.time()), 'error': k['error']}).encode()
        self.send_response(200); self.send_header('Content-Type', 'application/json'); self.send_header('Cache-Control', 'no-store'); self.send_header('Content-Length', str(len(body))); self.end_headers(); self.wfile.write(body)
    def end_headers(self):
        if self.path.split('?')[0] not in LIVE: self.send_header('Cache-Control', 'no-cache')  # so a rebuilt page shows up on reload
        super().end_headers()
    def log_message(self, *a): pass

if __name__ == '__main__':
    port = int(os.environ.get('PORT', PORT)); server = http.server.ThreadingHTTPServer(('127.0.0.1', port), functools.partial(Handler, directory=os.path.dirname(os.path.abspath(__file__)))); url = f'http://localhost:{port}/air-block/portrait.html'
    print(f'{url}\nLeave this window open. Ctrl+C stops it.', flush=True)
    if '--open' in sys.argv: webbrowser.open(url)
    try: server.serve_forever()
    except KeyboardInterrupt: pass
