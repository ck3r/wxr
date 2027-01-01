# wxr.fm

Hackable, real-time weather signals for personal weather stations, mesh networks and
radio: your own sensors, nearby amateur stations, and the radio-side signals (APRS,
Meshtastic/LoRa, ADS-B, lightning, NOAA Weather Radio), alongside the usual forecast.

- **Live:** https://wxr.fm
- **Future alias:** 🌦️.fm, a redirect to wxr.fm once purchased
- **Scope:** US-only at launch (NWS), designed to go global. We're also building our own station (BACKLOG, hardware track H).

## Layout (monorepo: `ck3r/wxr`)

| Path | What it is |
|---|---|
| `BACKLOG.md` | Prioritized backlog. Start here. |
| `site/` | The public site: static files served at wxr.fm. `index.html` is the home page: wx (weather), r (radar), fm (radio). No build step, no framework. |
| `api/` | Cloudflare Worker. Serves `site/` as static assets and handles `/api/*`. |
| `docs/` | Product notes, the analog-scene concept and sketches, the sensor/station wishlist, and the location-resolution flow diagram. |
| `prototypes/` | Single-file experiments: the analog light-field scene (`scene/`), Vue dashboard (OpenWeather), animated favicon, scrolling title. Not deployed. |
| `local/` | **Gitignored.** Private files that must never be pushed: the old prototype with real API keys, and `inspiration/` screenshots of other weather apps. |
| `.github/workflows/ci.yml` | Runs the `api/` tests on every push and pull request. |

## How it's served

```
browser ──► Cloudflare (wxr.fm) ──► Worker "wxr"
                                     ├─ /api/*     → api/src/index.js
                                     ├─ real files → site/
                                     ├─ a place    → site/index.html   (/charlotte-nc, /28202, /clt, /dnq8bg, /35.23,-80.84)
                                     └─ anything else → site/404.html (status 404)
```

Same origin for site and API, so there's no CORS and no `api.` subdomain. `findPlace()` in
`api/src/places.js` decides what counts as a place, for both the address and `/api/v1/now?place=`.
Anything it doesn't know is a 404 rather than the wrong place's weather.

The place lists (`api/src/data/*.txt`) are built from Census Bureau and OurAirports files. Refresh
them about once a year: `cd api && node scripts/update-places.mjs`.

## Develop

```sh
cd api
npm install
cp .dev.vars.example .dev.vars   # optional: set NWS_CONTACT
npm run dev                      # http://localhost:8787 serves the site + /api/*
npm test
```

Endpoints:

| Endpoint | What it returns |
|---|---|
| `/api/health` | `{ status, time }` |
| `/api/v1/whereami` | IP location from Cloudflare (no key) |
| `/api/v1/places?q=` | Up to 8 matching US cities, ZIP codes and airports, best first, each with a `name` and the `path` of its page |
| `/api/v1/now?lat=&lon=` or `?place=` | Current observation, 48 h hourly, 7-day forecast, active alerts and the NOAA Weather Radio transmitter from NWS, in the normalized model (`api/src/model.js`: SI units, every value a `{ value, unit, source, confidence }` field). `place` takes anything that works as an address, such as `charlotte-nc`; one we don't know gets `404 { error: "unknown_place" }`. With neither, it uses IP location. Cached per geohash-6 cell (~1 km) for 10 min, looked up at the cell center, or at land up to about 5 km away if the center is on water; IP-located responses are `no-store` in the browser. `nextUpdate` and `nextUpdateIn` (seconds) say when the cached copy expires; `refresh=1` skips a copy more than a minute old. `observation.interval` is how often the station reports, in minutes, and `forecastUpdated` is when the forecast last changed. Non-US points get `404 { error: "outside_coverage" }`; an NWS outage gets `502`. If one part fails (e.g. hourly), the rest still returns and `errors` says what's missing. |
| `/api/v1/radar/{geohash5}` | The last hour of NOAA radar around a cell: `frames`, oldest first, each with a `time` and the `url` of a PNG (75 miles from center to edge). `404 no_radar` where NOAA has no mosaic, `503 radar_stale` when it has nothing recent. |
| `/api/v1/rivers?place=` or `?lat=&lon=` | Up to 3 working river gauges within about 30 miles, nearest first, from NOAA: height, flow, flood status and the highest point forecast. NOAA allows 10 requests per 5 minutes per address, so gauges are fetched by one-degree tile, refreshed after 15 min and kept for 6 h in case it refuses. `502` when there's nothing to fall back on |
| `/api/v1/space` | Space weather from NOAA, the same for everyone: the R, S and G scales, Kp now, for the past day and forecast for 3, X-ray level, latest flare and solar flux. Cached for 5 min. Parts that fail are null and listed in `errors` |
| `/api/v1/space/{file}` | NOAA files passed on unread, for the charts on `/space`: `aurora.json` (NOAA's aurora map, 925 KB before compression), `xrays.json` (6 hours) and `sun.jpg`. `502` when NOAA fails or its file is old |
| `POST /api/v1/ingest/{stationKey}` | Stores readings from a weather station. See Stations below. |
| `/api/v1/station` | A station's latest reading from each sensor. Needs an `Authorization: Bearer {stationKey}` header. |

`site/index.html` uses `/api/v1/now`, `/api/v1/radar`, `/api/v1/places` and `/api/v1/space`; `site/terminal.html`, the first home page, uses only `/api/v1/now`. `site/space.html` (wxr.fm/space, or wxr.fm/boise-id/space for one place) uses `/api/v1/space` and its files, and `/api/v1/now` for the place. Its charts and wording are in `site/space.js`, shared with the home page. `site/field.html` (wxr.fm/field, or wxr.fm/boise-id/field) uses `/api/v1/now` and `/api/v1/rivers`; light times, the best hours and compass correction are worked out in `site/field.js`, and printing it gives a one-page card. `site/sky.html` (wxr.fm/sky, or wxr.fm/boise-id/sky) uses only `/api/v1/now`: the sky dial and the fog, frost and dew chain are in `site/sky.js`, where the ground temperature is a rule of thumb (`groundDrop`), not a forecast. `site/wmm.js` holds NOAA's magnetic model, which **needs replacing by the end of 2029**. `site/page.js` is shared by both pages. The globe's land is `site/land.json`, made by `scripts/update-places.mjs`. `site/station.html` (wxr.fm/station) uses both `/api/v1/station` and `/api/v1/now`.

## Stations

Readings go into a D1 database (`api/migrations/`). See them at wxr.fm/station with the station's key.

Run these in `api/`. Without `--remote`, both use the local dev database instead:

```sh
npx wrangler d1 migrations apply DB --remote   # creates the tables; run again whenever migrations/ changes
node scripts/new-station.mjs --remote          # prints a new station's key, once
```

Send one reading or an array of up to 100, at most 60 requests a minute:

```sh
curl https://wxr.fm/api/v1/ingest/$KEY -d '{"temperature": 21.5, "humidity": 48, "pressure": 100900}'
```

- **Fields**, all optional: `temperature` °C, `humidity` %, `pressure` Pa, `windSpeed` and `windGust` m/s, `windDirection` °,
  `rainTotal` mm since the sensor last reset, `light` lx, `uv` index, `battery` 0–1. The full list and limits are in `api/src/readings.js`.
- `pressure` is as measured at the station, **not** sea-level pressure like the NWS values. Convert before comparing them.
- `sensor` names the sensor if a station has several (default `main`).
- `time` is unix seconds, or ISO 8601 with a time zone. Leave it out to use the time the reading arrives.
- Values out of range are dropped and listed in `problems` in the response, so check that while setting up.

For [rtl_433](https://github.com/merbanan/rtl_433), send its JSON as it is. Each sensor it hears is stored separately, and
anything that isn't weather is skipped (including tire pressure monitors, which can identify cars):

```sh
rtl_433 -F json -M time:unix | while read -r line; do curl -s "https://wxr.fm/api/v1/ingest/$KEY" -d "$line"; echo; done
```

## Privacy rules

`site/privacy.html` makes promises to visitors. These keep them true, so change them together:

- No third-party requests from the site. The CSP in `site/_headers` blocks them.
- No per-request logs (`invocation_logs: false` in `api/wrangler.jsonc`), because URLs contain coordinates. Pass errors through `redactCoords()` before logging them.
- Responses based on IP location are never publicly cacheable (`api/src/now.js`).
- Station keys are stored only as hashes, and never logged. We store no location or IP address for a station.
- The browser stores a station key only when "Remember on this device" is ticked (`site/station.html`).

## Deploy

```sh
cd api
npm run deploy    # first time: npx wrangler login
```

This publishes whatever is in the working folder, committed or not, to wxr.fm and www.wxr.fm. Pushing to
GitHub runs the tests but doesn't deploy. To deploy on every push to `main`, connect the repo in Cloudflare
(Workers → wxr → Settings → Builds) with root directory `api`.

- Optional: `npx wrangler secret put NWS_CONTACT` with an address you're happy to share with NWS.
- Keep Web Analytics off for wxr.fm in the Cloudflare dashboard. The privacy page says there are no analytics.
- Keep the `MX` and `TXT` DNS records: they handle email forwarding.
