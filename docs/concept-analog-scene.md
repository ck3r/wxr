# Concept: the analog scene (light-field "past · now · future")

_Status: exploration. Sketches in `docs/sketches/`. Prototype in `prototypes/scene/`._

## The idea

The dashboard reads weather as numbers. The scene **shows** it, using objects people
already know how to read: a sundial, a windsock, a thermometer, a rain gauge, the
sun and moon on their arcs. No labels are needed to get the gist. Numbers are
available on demand, never the first thing you see.

On a **light-field display** (Looking Glass Portrait / Go) the scene is truly 3D, and
**your horizontal viewing angle is time**: lean left to see the past, look straight
on for now, lean right for the forecast. On flat screens, the same scene is driven
by drag, tilt or a slider.

## Scene layout (from `sketches/scene-past-now-future.png`)

Top to bottom, like looking up through the sky and down into the ground:

| Layer | Object | What it encodes |
|---|---|---|
| Space | Star field | Night/day, events (meteor showers, ISS passes, aurora) |
| Sky, high | Sun on its arc | Time of day, sunrise/sunset, UV ("index"), solar storms |
| Sky, mid | Moon on its arc | Phase, rise/set |
| Sky, low | Clouds | Cover, rain, lightning, storms |
| Ground, center | **Sundial** | The clock. Its shadow is the selected time. |
| Ground, left | Windsock | Wind speed (how full and level it flies), direction (where it points) |
| Ground, right | Thermometer | Temperature, with feels-like / high / low ticks |
| Ground/water | Shoreline / waves | Tide, rain totals, water level |
| Foreground | Compass "N" | Orientation |
| Below the frame | past · now · future | Viewing angle → time |

## Instrument metaphors (from `sketches/analog-instruments-page.png`)

| Metric | Real-world instrument in the sketches | Notes |
|---|---|---|
| Temperature | Thermometer (°F/°C bulb, ticks for 32°, feels-like, high/low, forecast, record high/low) | Unit shown in the bulb |
| Wind | Cup anemometer + vane, **windsock** | Windsock is the most readable at a glance |
| Rain | Rain gauge | Fill level = rainfall |
| Pressure | Barometer with fair/storm faces; Galileo thermometer | Pressure **change** matters more than the value |
| Time / date | Sundial, Stonehenge calendar, Dalí soft 3D clock | |
| Time zone / location | Spinning globe picker | |
| Sky state | Sun/moon/stars arcs, zenith index | |
| Color scale | ROYGBIV wheel / hexagram | Temperature or alert severity palette |
| Forecast | Day/week cards ("standby") **vs** a slider that looks the same from every angle | The flat-screen fallback |
| Scale | "Size of": atmosphere layers, planets | Educational zoom-out |

**Vertical "layers" list** (potential zoom levels): stars · sun · objects · moon ·
magnetic (solar flares) · exosphere · thermosphere (base) · mesosphere (Kármán line) ·
stratosphere (ozone) · troposphere · ocean · crust (continent) · asthenosphere · mantle ·
outer core · inner core.

Other sketched ideas: a combined "totem" (windsock + compass + thermometer on one pole),
and a **Halo-style HUD** frame.

## Light-field mechanics: what the hardware means for the design

From Looking Glass's docs:
- About a **58° view cone**. Portrait renders **48 views** (8×6 quilt, 3360²) and Go renders **66 views** (11×6, 4092²).
- **Each eye sees several neighboring views blended together.** Your two eyes are roughly 7–10 views apart at normal distance.

Consequences:
1. **Time can't change much between neighboring views**, or each eye sees a different
   time. The scene then smears or ghosts instead of looking solid. Mapping ±12 h
   across 58° puts roughly 3 h between your eyes, so the sun would ghost.
   - **Keep the stage static.** The sundial, poles, ground and frame never move with
     time, so stereo depth stays solid.
   - **Move only the "hands."** Sun/moon position, the shadow, the windsock and the
     thermometer level change with time. A small eye-to-eye difference then reads as a
     motion trail along the sun's arc. That's arguably a feature.
   - **Keep the time span small or quantized.** Try ±3–6 h continuous, or 3 zones
     (past · now · future) with a short crossfade between them. The prototype has a
     slider for this to tune by eye.
2. **Keep text out of the depth.** Labels only stay sharp on the zero-parallax
   (focal) plane, so the few numbers we show sit there.
3. **The display is a "picture frame," not an app.** Ambient and glanceable, best on a
   shelf. A good fit for "my station at home."

## Build path

1. **Browser prototype** (`prototypes/scene/`): three.js scene, sample data, viewing
   angle simulated by mouse/touch drag. _(done: first pass)_
2. **Looking Glass mode**: add `@lookingglass/webxr` (requires Looking Glass Bridge,
   Chrome). Swap the simulated angle for a real per-view time: each rendered view gets
   its own time, set in a custom per-camera render pass.
3. **Real data**: feed from `/api/v1/now` (hourly forecast + recent observations; past
   comes from station history).
4. **Flat-screen version** for wxr.fm itself: same scene, time on a scrubber,
   optionally gyro-driven on phones.

## Open design questions

- Time span per view cone: hours (a day view) or days (a week view)? Could be switchable.
- Day/week "standby" cards vs. one continuous slider (both are in the sketch).
- How much number text, if any, shows by default?
