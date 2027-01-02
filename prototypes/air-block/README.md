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

## On the Looking Glass Portrait

1. Start Looking Glass Bridge.
2. Open `portrait.html` in Chrome. It needs the internet for three.js and Looking Glass's library.
3. Click **Open on the Looking Glass**. If the window opens on the main screen, drag it to the Portrait and double-click it.

The controls stay on the main screen. Moving your head looks around the block; the sliders move time and turn it.
The sharpest plane runs through Charlotte's post, the temperature and the time. Lower **Depth** if the near and far corners blur.
The framing numbers near the top of `portrait.template.html` were tuned by eye on a real Portrait.

Arrows drift and rain leans with the surface wind. **Made-up storm** adds lightning, and a shell of sound from each strike that
spreads 10 times faster than real sound and fades at 10 miles. Charlotte's post pulses when it arrives. Heights are
stretched and the shell isn't, so only its width along the ground is to scale.
