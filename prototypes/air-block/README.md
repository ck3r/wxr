# Air block: when, where, why

A mockup of the layout from the January 2027 sketches: time down the left, a map in the middle, and a block of the
air over the map's gold square on the right. One time control moves all three. Double-click `index.html`; it needs no internet.

- **Data:** a saved Charlotte afternoon. `snapshot.py` collects it (the ground heights take about half an hour the first time,
  because Open-Meteo limits how many it gives a minute), then `node build.mjs` works out every time step with the live
  site's own `site/sky.js` and writes `index.html` from `template.html`,
  and `portrait.html` from `portrait.template.html`.
- **Real:** forecast, airport cloud height, radar, ground heights, sun and moon directions, the radio tower, the county line.
- **Estimated:** ground temperature and fog. **Made up:** only the "Made-up rain" switch, off at first.
- **Looking Glass framing** previews how the block fills a 3:4 screen. `portrait.html` is the real 3D version.

Not solved: cloud heights in the future, wind above the ground, and rain in three dimensions.

## The ground in `portrait.html`

`ground.py` collects the rock, roads, water and towns into `ground.json` (about 2 minutes). Run it, `people.py`, `relief.mjs` and then `flow.mjs` before `build.mjs`.

- **Rock:** the states' geologic maps through Macrostrat (CC BY 4.0). Mapped at the surface only, so the walls draw each
  rock straight down and fade it out. The crust's bottom, about 23 miles, comes from seismic studies of the Carolina
  terrane (36 to 37 km; one study found 28 to 33). Weathered soil is drawn 100 ft thick; USGS reports 0 to 150 ft or more.
- **Roads, water, towns:** OpenStreetMap contributors (ODbL).
- **Sun and moon** ride an arch a third of the way in from the south edge. Their place along it is real; its height isn't.
- **People:** `python people.py` counts who lives in each fifth of a mile (2020 Census blocks through TIGERweb, public domain,
  a few seconds) and writes `people.json`. Spikes stand on squares 0.4 miles wide; their height is people, not feet.
- **City lights** use the same counts plus the main roads, and come on as the sun sets. They show where people live, so places
  that are bright but have few residents, like the airport, offices and malls, look too dark. NASA's Black Marble has
  measured night lights, in squares about 1,600 ft wide.
- **Top down** tips the block flat, presses the air close to the ground, and shrinks it to fit at any turn.
- **Rain paths:** `node flow.mjs` works out which way water runs from every spot, from the heights alone, and writes `flow.json`.
  Checked against USGS: 99.9% of spots leave by the right basin, and 91% of mapped river spots have a worked-out creek within
  850 ft. Blue creeks belong to the Catawba, violet to the Rocky River, and the dashed line is the USGS divide. Beads show the
  way, not the speed. Storm drains and pipes in the city aren't included.
- **Live weather:** opened through `prototypes/serve.py`, the page swaps the saved afternoon for live weather: forecast, airport
  measurements and radar from wxr.fm, and cloud heights from the National Weather Service. It asks every 5 minutes, and the
  clock, sun and moon move every minute. `steps.js` works out the time steps for both the live and the saved weather. If a
  source fails, the last good weather stays; after 30 minutes the clock stops and the page says so.
- **Planes** are live from adsb.lol (ODbL), updated every 30 seconds and glided along in between. Airline flights show their
  number; private aircraft don't show a tail number. Planes on the ground are left out. The feed can't be called from a web
  page, so `prototypes/serve.py` fetches it. Without a key it allows 500 requests a day, about 4 hours of planes.
- **Dome** wraps the top-down map over a ball, so the middle comes out of the glass and spikes fan outward. The bend is for
  looks: the real Earth drops about 270 ft over 20 miles. Heights are halved, and there's no scale bar because the bend
  squeezes the edges; the grid squares are 5 miles instead.
- **Combo** stacks the same square three times: a standing street map, the land with its weather, and the rock. West is at the
  left on all three, and each line joins one place on every layer. The map shows the land instead if Ground is set to roads.
  The yellow ring is 10 miles from Charlotte. Underground turns the rock sheet on and off.
- **Exploded** pulls the block into up to eight sheets: sky, rain, wind, people, roads, water, land and rock. **Pull apart** sets how
  far, and the Sheets buttons pick which; the rest spread out to fill the space. Rain comes on by itself when the radar shows some,
  until you press its button. Gaps are only for looks, so plane labels give the height. Each sheet leans a little more the higher
  it is, so all show the same amount of face. Dotted lines join the same places on every sheet.
- **Heights:** `node relief.mjs` fetches 25 public Terrain Tiles from AWS (3 MB, kept in the temp folder) and writes
  `relief.json`, with a height every 425 feet. They agree with the older coarse heights to about 17 ft, and run about
  19 ft lower, most likely because those were measured over treetops.

## On the Looking Glass Portrait

1. Start Looking Glass Bridge.
2. From the repo, run `python prototypes/serve.py --open` and use the page it opens, in Chrome. Double-clicking `portrait.html`
   also works, with the saved afternoon and no planes. Both need the internet for three.js and Looking Glass's library.
3. Click **Open on the Looking Glass**. The first time, Chrome asks if the page may manage windows on all your displays; allow it.
   The window opens on the Portrait, and your next click anywhere on the page fills the screen.

Chrome allows one window action for each click, which is why it takes two. **Open it when this page loads** saves the first one,
once you allow pop-ups for the page. Without the permission, or if no screen is named "LKG", a window opens on the main screen to
drag over and click. The page sees each screen's name, size and position, and Bridge gives it the display's calibration and
serial number. Bridge's answer is saved in the browser, so Bridge only has to run once; until then the picture is flat. Nothing is sent anywhere.
Chrome keeps a separate copy for `localhost` and for the double-clicked file.

The controls stay on the main screen. Moving your head looks around the block; the sliders move time and turn it.
Only the plane level with the glass is truly sharp, so all text sits on it, facing you, with a thin line back to the real
spot. Labels move to keep clear of each other as the block turns, and **Text size** changes them all. Lower **Depth** if the near and far corners blur.
The framing numbers near the top of `portrait.template.html` were tuned by eye on a real Portrait.

Arrows drift and rain leans with the surface wind. **Made-up storm** adds lightning, and a shell of sound from each strike that
spreads 10 times faster than real sound and fades at 10 miles. Charlotte's post pulses when it arrives. Heights are
stretched and the shell isn't, so only its width along the ground is to scale.
