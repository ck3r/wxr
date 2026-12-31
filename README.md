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
| `site/` | The public site: static files served at wxr.fm. `index.html` loads `/api/v1/now` (no build step, no framework). Each panel is tagged LIVE, STALE, NO DATA or SOON. Location comes from `?lat=&lon=`, a `/lat,lon` path, or IP. |
| `api/` | Cloudflare Worker. Serves `site/` as static assets and handles `/api/*`. |
| `docs/` | Product notes, the analog-scene concept and sketches, the sensor/station wishlist, and the location-resolution flow diagram. |
| `prototypes/` | Single-file experiments: the analog light-field scene (`scene/`), Vue dashboard (OpenWeather), animated favicon, scrolling title. Not deployed. |
| `local/` | **Gitignored.** Private files that must never be pushed: the old prototype with real API keys, and `inspiration/` screenshots of other weather apps. |
| `.github/workflows/ci.yml` | Runs the `api/` tests on every push and pull request. |
| `.github/workflows/pages.yml` | Temporary: deploys `site/` to GitHub Pages until the Cloudflare cutover. |

## How it's served

```
browser ──► Cloudflare (wxr.fm) ──► Worker "wxr"
                                     ├─ /api/*     → api/src/index.js
                                     ├─ real files → site/
                                     ├─ /lat,lon   → site/index.html
                                     └─ anything else → site/404.html (status 404)
```

Same origin for site and API, so there's no CORS and no `api.` subdomain. When the front end
learns a new kind of location URL (geohash, city), add it to `isLocationPath()` in
`api/src/index.js`; until then it's a 404 rather than the wrong place's weather.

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
| `/api/v1/now?lat=&lon=` | Current observation, 48 h hourly, 7-day forecast and active alerts from NWS, in the normalized model (`api/src/model.js`: SI units, every value a `{ value, unit, source, confidence }` field). Omit `lat`/`lon` to use IP location. Cached per geohash-5 cell (~5 km) for 10 min; IP-located responses are `no-store` in the browser. Non-US points get `404 { error: "outside_coverage" }`; an NWS outage gets `502`. If one part fails (e.g. hourly), the rest still returns and `errors` says what's missing. |

`site/index.html` uses `/api/v1/now`. Next up is station ingest (BACKLOG P1-1).

## Privacy rules

`site/privacy.html` makes promises to visitors. These keep them true, so change them together:

- No third-party requests from the site. The CSP in `site/_headers` blocks them.
- No per-request logs (`invocation_logs: false` in `api/wrangler.jsonc`), because URLs contain coordinates. Pass errors through `redactCoords()` before logging them.
- Responses based on IP location are never publicly cacheable (`api/src/now.js`).

## Cloudflare cutover (one time)

wxr.fm already uses Cloudflare's nameservers, but Cloudflare still passes requests through to GitHub Pages.
**Don't push `main` until step 4 is done.** The new site needs `/api/*`, which Pages can't serve, so
pushing first would break the live site.

1. `cd api && npx wrangler login && npm run deploy`. Test it on the `*.workers.dev` URL it prints.
2. Optional: `npx wrangler secret put NWS_CONTACT` with an address you're happy to share with NWS.
3. In `api/wrangler.jsonc`, uncomment `routes` (wxr.fm + www, and add a comma after the `assets` block) and run `npm run deploy` again. If it complains about existing records, delete the old `A`/`CNAME` records for wxr.fm and www in the Cloudflare DNS tab first.
4. Check https://wxr.fm, https://wxr.fm/api/health, and that https://wxr.fm/nope returns a 404.
5. In the Cloudflare dashboard, make sure Web Analytics is off for wxr.fm. The privacy page says there are no analytics.
6. In GitHub Pages settings, remove the custom domain and turn Pages off. Delete `.github/workflows/pages.yml` and `site/CNAME`, then push.
7. Optional: connect the repo in Cloudflare (Workers → your worker → Settings → Builds) with root directory `api` so every push to `main` deploys automatically.
