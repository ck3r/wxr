# wxr.fm Backlog

_Last groomed: 2026-12-31_

**Focus:** hobbyist weather stations and radio. Every priority call below asks
whether the work moves us toward "my station + the airwaves around me" or is
generic weather-app polish that any other app already does.

**Decisions so far**
- **US-only at launch, global-ready by design.** NWS is the primary source. Every
  provider sits behind one adapter interface, so adding Open-Meteo / other countries
  later is a new adapter rather than a rewrite (see "Global roadmap" below).
- **Building our own station is part of the project.** It runs as a parallel hardware
  track (H) and is the first "customer" for the ingest API.
- **No accounts for now.** Stations pair with a secret station key; preferences live in localStorage.
- **Monorepo** (`ck3r/wxr`): `site/`, `api/`, `docs/`, `prototypes/`.
- **Cloudflare in front.** One Worker serves the site and `/api/*` from the same origin.

Priorities: **P0** = do now, blocks other work · **P1** = the core product ·
**P2** = makes it nice and shareable · **P3** = later · **Icebox** = parked ideas.
Size: S (≤ a day) · M (a few days) · L (a week or more).

---

## P0: Foundations

| # | Item | Size | Status / notes |
|---|---|---|---|
| P0-1 | **Keep API keys out of git and client code.** The old keyed prototype now lives in gitignored `local/`; its notes moved to `docs/product-notes.md`. Keys belong only in Worker secrets (`wrangler secret put`, or `.dev.vars` locally, which is gitignored). Rotate the ipstack/OpenWeather keys if that file was ever shared; neither key is needed anymore. | S | done (keep the rule) |
| P0-2 | **Monorepo + Cloudflare.** ~~Bring the live site in~~, ~~merge wxr-api in as `api/`~~, ~~serve site + API from one Worker~~ ~~move wxr.fm to Cloudflare~~. | S | done, live since 2026-12-30 |
| P0-3 | **Provider-agnostic data model.** Define one normalized `Observation` / `Forecast` / `Alert` shape: SI units internally, ISO timestamps with timezone, and a `source` + `confidence` on every field. The front end only ever sees this shape. | S | done: `api/src/model.js`. Confidence comes from NWS QC flags on observations (rejected values are dropped) and is `medium` for forecasts |
| P0-4 | **`/api/v1/now?lat=&lon=` backed by NWS.** Call `api.weather.gov/points` → gridpoint forecast + hourly + nearest observation station + active alerts. NWS needs no key but wants a `User-Agent` with a contact (`NWS_CONTACT` secret). Cache by geohash-5 for about 5–10 minutes. Return a clear "outside US coverage" response for non-US points. IP location is already done: `/api/v1/whereami` uses Cloudflare's geolocation, so ipstack is no longer needed. | M | done: `api/src/now.js` + `providers/nws.js`. No lat/lon falls back to IP; skips stale stations; partial failures return what worked. Set a real contact with `wrangler secret put NWS_CONTACT` before launch |
| P0-5 | **Wire the live mockup to real data.** `site/index.html` is a polished static mockup: no scripts, all numbers hardcoded. Keep the terminal look, and port in the fetch, favicon and marquee logic from `prototypes/dashboard-vue.html`, pointed at `/api/v1/now`. Change the source tags to NWS. Mark each panel **live**, **sample** or **coming soon**; the ADS-B, lightning and mesh panels stay "coming soon" until they're real. | M | done. Panels show LIVE / STALE (obs > 2 h) / NO DATA / SOON; refreshes every 10 min; NWS alerts drive the favicon (red ⚠️ for Severe/Extreme) and lead the title marquee. Moon phase is a local approximation. Map and layers are SOON. |
| P0-6 | **Privacy, 404s and config.** Privacy page, no third-party requests (system fonts, CSP), no request logs, real 404s for unknown URLs, `NWS_CONTACT` secret. | S | done. Rules to keep are in the README |
| P0-7 | **Update dev dependencies.** Now on vitest 5, current wrangler, and `@cloudflare/vitest-plugin` (the renamed `vitest-pool-workers`); `npm audit` is clean. | S | done |
| P0-8 | **Run tests in CI** on every push and pull request (`.github/workflows/ci.yml`). | S | done, first run happens on the next push |

## H: Build the wxr station (hardware track, runs in parallel)

Goal: a station you built yourself that reports to wxr.fm over radio. It shows off the
product and tests the ingest API. Each stage is usable on its own.

| # | Item | Size | Notes |
|---|---|---|---|
| H-0 | **Listen before you build: RTL-SDR + rtl_433.** A cheap SDR dongle decodes neighbors' 433/915 MHz weather sensors and gets real local data flowing into wxr before you own any hardware. Doubles as the radio-band-analyzer idea. | S | fastest path to real station data |
| H-1 | **Indoor/porch breadboard: ESP32 + BME280** (temperature, humidity, pressure). Posts JSON over Wi-Fi to the ingest endpoint every minute. | S | first data from your own sensor |
| H-2 | **Outdoor kit: anemometer, wind vane and rain gauge** (e.g. a SparkFun-style weather meter kit), plus a radiation shield and a solar/battery enclosure. | M | real siting matters: 2 m up, shaded, away from walls |
| H-3 | **Radio link: LoRa / Meshtastic.** Put the sensors on a Meshtastic node (it has built-in BME280/BME680 environment telemetry). A gateway at home forwards to wxr via MQTT. This is what turns "Mesh: no nodes paired" into a live panel. | M | |
| H-4 | **Extras from the wishlist:** light/UV sensor, lightning detector (AS3935), sky camera / cloud log. | M–L | pick one at a time |
| H-5 | **Share upstream.** Feed CWOP/APRS (non-hams can join; check current sign-up rules) so the station also helps NWS models. | S | |
| H-6 | **Write it up.** Publish a build log/guide at `wxr.fm/build`. This doubles as marketing to the exact audience. | M | |

## L: The analog scene / light field (exploration track)

An intuitive display instead of a data-heavy one: real-world instruments (sundial,
windsock, thermometer, sun and moon arcs) in one 3D scene. On a Looking Glass, your
viewing angle **is** time: lean left for the past, look straight on for now, lean
right for the forecast. See `docs/concept-analog-scene.md` and `docs/sketches/`.

| # | Item | Size | Notes |
|---|---|---|---|
| L-0 | Capture the sketches and concept | S | done |
| L-1 | **Browser prototype** (`prototypes/scene/`): three.js scene, real sun and moon positions, sample weather, viewing angle simulated by mouse/drag, dashed "now" sun ring as an anchor | M | first pass done, needs an eyes-on review |
| L-2 | **Pick the time mapping on real hardware.** On a Portrait, each eye is about 8 views apart, so ±6 h continuous puts about 1.7 h between your eyes. Compare continuous at ±1–3 h with 3 zones. | S | decide by eye |
| L-3 | **Looking Glass mode.** Add `@lookingglass/webxr` (needs Looking Glass Bridge + Chrome), or render the quilt yourself (Portrait 8×6 = 48 views, Go 11×6 = 66 views). Either way, give **each view its own time** in a custom render loop. | M | the core trick |
| L-4 | **Real data.** Forecast side from `/api/v1/now`; past side from station history (P1-1/P1-2) or NWS observations | M | unblocked |
| L-5 | **Flat-screen version on wxr.fm.** Same scene, time on a scrubber; phone tilt as the "lean" | M | |
| L-6 | **More instruments:** rain gauge, barometer with pressure trend, star/event layer (ISS, meteor showers, aurora), Stonehenge-style calendar, time-zone globe | L | one at a time |
| L-7 | **"Size of" zoom-out.** Sky → atmosphere layers → planets, and down through the ground layers | L | icebox-ish |
| L-8 | **Planes on the live site.** They already fly in the Portrait prototype through `prototypes/serve.py`. For the site they need a fetch and cache in the Worker, and a feed allowance above 500 requests a day | M | adsb.lol, ODbL, needs attribution; a free request-form key gives 1,000 a day, feeding the network 7,200 |
| L-9 | **Real lightning in the block.** GOES-19's lightning mapper, public on AWS, a new file every 20 seconds. It sees flashes from above to within about 5 miles, not exact landing points | M | source checked 2027-01-01; files are NetCDF |
| L-10 | **Space view: an inverted pyramid.** Above the block the view widens as it climbs, like the sky seen from one spot: aurora and magnetic storms (60 miles and up), then satellites (ISS near 260 miles, GPS 12,550, weather satellites 22,236). The pyramid's width at each height is the patch of sky overhead, so satellites stay in view for minutes, not seconds | L | the owner's idea; Kp is already fetched; orbits from CelesTrak; do after L-8 |
| L-11 | **Quakes at their real depth** under the block (USGS) | S | the rock and depth scale are already there |
| L-12 | **Before the block goes on the live site:** add screens to `/privacy`. It asks Chrome to manage windows on all displays, sees each screen's name (which includes the Looking Glass's serial number), size and position, and gets calibration from Looking Glass Bridge on the visitor's computer. None of it is sent to us; the calibration and serial number are saved in the visitor's browser. Also allow `ws://localhost:11222` in the CSP, and host three.js and the Looking Glass library ourselves | S | the prototype page already says this itself |

## B: Brand and home page

The name is the layout. **wx** = weather, by time. **r** = radar, by place. **fm** = radio, by
frequency. New features go in the part whose question they answer: "when", "where" or "on what
frequency". Prototype: `prototypes/wx-r-fm.html` (open the file; it holds a snapshot of real data).

| # | Task | Size | Notes |
|---|------|------|-------|
| ~~B-1~~ | ~~Agree on the direction from the prototype~~ | S | done |
| ~~B-2~~ | ~~**Radar endpoint.** NOAA radar through the Worker, cached per cell~~ | M | done, `api/src/radar.js`. Covers the lower 48, Alaska, Hawaii, Puerto Rico and Guam |
| ~~B-3~~ | ~~**Build the home page** on `/api/v1/now` and B-2~~ | M | done. The first home page is now `/terminal`; decide whether to keep it |
| B-4 | Self-host an open DIN-style font | S | the page uses Bahnschrift, which only Windows has; other devices get a fallback |
| B-5 | `/station`, `/privacy` and the 404 page in the same style | S | page metadata, icon and social image are done |
| ~~B-6~~ | ~~**Find a place** without typing coordinates into the address~~ | S | done with P2-3 |
| ~~B-7~~ | ~~**Space weather** in the fm column: flares, magnetic storms, aurora~~ | M | done, `api/src/space.js`. Kp chart in the fm column; aurora globe, X-rays and the sun at `/space` or `/{place}/space` |
| ~~B-8~~ | ~~**Field page** for any place, like `/boise-id/field`~~ | M–L | done, `site/field.html`: best hours, light, river gauges (NOAA, which carries USGS's), compass correction, printed card. Left out on purpose: moon-based fishing times and legal hunting hours. **Watch:** NOAA limits river requests per address, and Workers share addresses |
| B-9 | **More earth science:** quakes on the scope (USGS), rock type and age (Macrostrat), tides, fire and smoke | M | check each source's terms |
| B-10 | **Sky and why** (`/sky`): the dial from the Sky Instrument artifact on live weather, and the fog, frost and dew chain | M | built; check the chain's calls against real mornings before adding more chains |
| B-11 | **Mars page.** Curiosity's daily weather from NASA's public JSON feed, which runs weeks to months behind; Perseverance's feed stopped in April 2024 | M | idea, feeds checked 2027-01-01 |

## P1: Stations and radio (the differentiator)

| # | Item | Size | Notes |
|---|---|---|---|
| P1-1 | **Ingest endpoint.** `POST /api/v1/ingest/{stationKey}` accepts wxr JSON first (from H-1), then the rtl_433 JSON format (H-0). Later it should take the common "custom server" console formats (Ecowitt, Wunderground-style) so people with store-bought stations can join. Store readings in D1. Pairing is a secret key only, with no accounts. | M | wxr JSON and rtl_433 done (`api/src/ingest.js`, README "Stations"). No KV: its free plan allows 1,000 writes a day and one station a minute needs 1,440. **Left:** Ecowitt and Wunderground formats |
| P1-2 | **`/station` page.** Generate a station key (needs its own rate limit; `npm run station:new` does it for now), show copy-paste setup per source, and run a "last packet received" check. Your station leads the dashboard, with a **station vs. NWS delta** (e.g. "your sensor reads 3° colder than the forecast"). | M | First version done: enter a key, see each sensor's latest reading, last packet time and temperature vs. NWS. **Left:** public key creation, your station on the main dashboard, pressure comparison (stations report it as measured, NWS at sea level) |
| P1-3 | **NWS alerts + favicon/title states.** Use alerts from P0-4. Switch the favicon to warning states (⚠️ / red background) and lead the marquee with the alert. | S | the prototypes already have the favicon and marquee code |
| ~~P1-4~~ | ~~**NOAA Weather Radio panel.** Show the nearest NWR transmitter, its frequency (162.400–162.550 MHz) and SAME code.~~ | S | **Done.** `radio` in `/api/v1/now`, from NWS. NWS's API has no on-air status, so outages aren't shown |
| ~~P1-4a~~ | ~~**Right county near borders and coasts.**~~ Weather is now looked up per ~1 km cell instead of ~5 km. Manhattan and Anchorage get their own alerts and SAME codes. A cell on a county line can still get the neighbor's. | S | done |
| P1-5 | **Nearby amateur stations (CWOP/APRS)** on the map and Signals panel, via APRS-IS (Workers can open TCP sockets) or a third-party API. | M | **Shelved 2026-12-30**, waiting on an answer about which login a receive-only site without a ham license should use. An 11-minute listen found 24 weather stations within 50 miles of Charlotte (10 within 25, 1 within 10). Findings: receive-only (`pass -1`) is an official mode; a local Worker connected fine. Needs both `noam.aprs2.net` and `cwop.aprs.net` (port 14580, `r/lat/lon/km` filter), which carry different stations. Stations report every 5–15 min, so hold a connection per viewed area in a Durable Object; the free plan allows about 28 h of that a day in total. aprs.fi's API forbids background collection. NWS's own station list has no amateur stations. **Decided:** show rough distance only ("3 mi NE"), and strip callsigns and positions on the server |
| P1-6 | **Meshtastic / LoRa panel.** Show live data from H-3, plus any public mesh nodes nearby that report environment telemetry. | M | |

## P2: Location, URLs, sharing

| # | Item | Size | Notes |
|---|---|---|---|
| P2-1 | _Partly done:_ search, and "Make this my place" kept in the browser. **Left:** browser geolocation. **Location resolution per `docs/location-resolution-flow.svg`.** Check localStorage first, then IP + timezone, then the "not you?" prompt. Offer browser geolocation on explicit click only. Output a canonical location object. | M | |
| P2-2 | ~~**Path routing.**~~ Solved by the Worker: `/lat,lon` serves `site/index.html` and the front end reads `location.pathname`; other unknown paths are a 404. | S | done |
| ~~P2-3~~ | ~~**URL scheme.**~~ `/charlotte-nc`, `/28202`, `/clt`, 6-character geohashes and `/lat,lon`. | M | done, `api/src/places.js` |
| P2-3a | **Townships and neighborhoods in search.** The Census city list leaves out New England towns and the townships of NJ, PA, NY and the Midwest unless they have a built-up center of the same name. ZIP codes work there. Fix: add the Census county-subdivision list. ZIPs that are only PO boxes are missing too. | S | |
| P2-4 | **Units toggle.** Support °F/°C, mph/kt/m·s, hPa/inHg. Defaults follow locale, which is free once the internal units are SI (P0-3). | S | |
| P2-5 | **Context-aware views.** A shared link shows a snapshot card with an OG image. A return visit leads with "what changed". | M–L | |

## Global roadmap (after US launch)

1. **Adapter #2: Open-Meteo** (global, no key) as the fallback for non-US points. The outside-US response from P0-4 becomes real data.
2. **Alerts outside the US:** use national feeds in Common Alerting Protocol (CAP) format country by country, starting with Canada (ECCC) and the EU via MeteoAlarm. Check each source's terms.
3. **Localize the radio panels.** NOAA Weather Radio is US-only. Other countries get their own equivalents, or the panel hides itself.
4. **i18n + units by locale**, plus non-US place search (geocoder choice TBD).
5. **Station ingest is already global.** It doesn't care where the station is, so stations can appear worldwide before forecasts do.

## P3: Later

- Radar/map layers: lightning (Blitzortung; check its usage terms), aircraft via ADS-B (check terms and cost), public webcams.
- Optimistic loading: render low-res cached data instantly, then upgrade.
- Multi-source aggregation with confidence scoring.
- Resolution picker and grid-cell averaging.
- Sun/moon, UV, air quality and allergens.
- Station history charts and CSV export.

## Icebox

- **Accounts / profiles** (`wxr.fm/@user`, callsign identity). Parked by decision; station keys cover pairing.
- Niche subdomains (`uav.`, `farm.`, `fire.`, `surf.`, `sail.`, `trail.`, `star.`…). Build `uav.` first if any.
- what3words links. Their API is commercial; geohash covers most of this.
- Short IDs and word-based short URLs.
- Static/magnetic-field detectors and scanner decoding. Check local laws before decoding scanner traffic.
- Social / business-review heatmaps, and training your own models on station data.
- **🌦️.fm** as a pure redirect to wxr.fm once purchased. Check that the emoji-with-variation-selector and plain punycode forms both resolve. Test address-bar and social rendering before using it in marketing.

---

## Suggested next sprint

1. ~~Cloudflare cutover.~~ Done.
2. ~~P0-3 + P0-4: build `/api/v1/now` on NWS.~~ Done.
3. ~~P0-5: wire `site/index.html` to it.~~ Done (it calls `/api/v1/now` directly, which falls back to IP location).
4. H-0: order an RTL-SDR dongle and get rtl_433 running.
5. L-1/L-2: review the scene prototype, then try it on the Portrait once L-3 lands.

## Open questions

_None right now. Resolved: monorepo, Cloudflare, US-first, no accounts._
