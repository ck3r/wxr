"""Serves the prototypes on this computer only, and fetches live planes for them: python prototypes/serve.py --open

The plane feed (adsb.lol, ODbL) can't be called from a web page, so /planes asks for it here. It allows 500 requests a day
without a key, about 4 hours at this pace. Nothing is asked unless a page wants it, and every page shares one answer.
"""
import functools, http.server, json, os, re, sys, threading, time, urllib.error, urllib.request, webbrowser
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

class Handler(http.server.SimpleHTTPRequestHandler):
    def do_GET(self):
        if self.path.split('?')[0] != '/planes': return super().do_GET()
        k = planes(); body = json.dumps({'planes': k['body'] or [], 'at': k['at'], 'now': time.time(), 'again': max(2, k['next'] - time.time()), 'error': k['error']}).encode()
        self.send_response(200); self.send_header('Content-Type', 'application/json'); self.send_header('Cache-Control', 'no-store'); self.send_header('Content-Length', str(len(body))); self.end_headers(); self.wfile.write(body)
    def end_headers(self):
        if self.path.split('?')[0] != '/planes': self.send_header('Cache-Control', 'no-cache')  # so a rebuilt page shows up on reload
        super().end_headers()
    def log_message(self, *a): pass

if __name__ == '__main__':
    port = int(os.environ.get('PORT', PORT)); server = http.server.ThreadingHTTPServer(('127.0.0.1', port), functools.partial(Handler, directory=os.path.dirname(os.path.abspath(__file__)))); url = f'http://localhost:{port}/air-block/portrait.html'
    print(f'{url}\nLeave this window open. Ctrl+C stops it.', flush=True)
    if '--open' in sys.argv: webbrowser.open(url)
    try: server.serve_forever()
    except KeyboardInterrupt: pass
