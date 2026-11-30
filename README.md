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
| `.github/workflows/pages.yml` | Temporary: deploys `site/` to GitHub Pages until the Cloudflare cutover. |

## How it's served

```
browser ──► Cloudflare (wxr.fm) ──► Worker "wxr"
                                     ├─ /api/*     → api/src/index.js
                                     ├─ real files → site/
                                     └─ anything else (/dnjh, /charlotte-nc) → site/index.html
```

Same origin for site and API, so there's no CORS and no `api.` subdomain. Short location
URLs work because unknown paths fall back to `index.html`.

## Develop

```sh
cd api
npm install
cp .dev.vars.example .dev.vars   # optional: set your NWS User-Agent contact
npm run dev                      # http://localhost:8787 serves the site + /api/*
npm test
```

Endpoints:

| Endpoint | What it returns |
|---|---|
| `/api/health` | `{ status, time }` |
| `/api/v1/whereami` | IP location from Cloudflare (no key) |
| `/api/v1/now?lat=&lon=` | Current observation, 48 h hourly, 7-day forecast and active alerts from NWS, in the normalized model (`api/src/model.js`: SI units, every value a `{ value, unit, source, confidence }` field). Omit `lat`/`lon` to use IP location. Cached per geohash-5 cell (~5 km) for 10 min. Non-US points get `404 { error: "outside_coverage" }`; an NWS outage gets `502`. If one part fails (e.g. hourly), the rest still returns and `errors` says what's missing. |

`site/index.html` uses `/api/v1/now`. Next up is station ingest (BACKLOG P1-1).

## Cloudflare cutover (one time)

Until this is done, wxr.fm is still served by GitHub Pages via `pages.yml`.

1. **Before your first push of the monorepo:** in GitHub, go to Settings → Pages → Source and select **GitHub Actions**. Otherwise Pages will publish the repo root (this README) instead of `site/`.
2. Create a free Cloudflare account, select **Add a domain**, enter `wxr.fm`, and import the existing DNS records.
3. At your registrar, change wxr.fm's nameservers to the two Cloudflare gives you. Wait until the zone shows **Active**.
4. `cd api && npx wrangler login && npm run deploy`. Test it on the `*.workers.dev` URL it prints.
5. In `api/wrangler.jsonc`, uncomment `routes` (wxr.fm + www) and run `npm run deploy` again. Wrangler replaces the old GitHub Pages DNS records with the Worker. If it complains about existing records, delete the old `A`/`CNAME` records for wxr.fm and www in the Cloudflare DNS tab first.
6. Check https://wxr.fm and https://wxr.fm/api/health.
7. Clean up: in GitHub Pages settings, remove the custom domain and turn Pages off. Delete `.github/workflows/pages.yml` and `site/CNAME`.
8. Optional: connect the repo in Cloudflare (Workers → your worker → Settings → Builds) with root directory `api` so every push to `main` deploys automatically.
