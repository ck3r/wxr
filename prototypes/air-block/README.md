# Air block: when, where, why

A mockup of the layout from the January 2027 sketches: time down the left, a map in the middle, and a block of the
air over the map's gold square on the right. One time control moves all three. Double-click `index.html`; it needs no internet.

- **Data:** a saved Charlotte afternoon. `snapshot.py` collects it (the ground heights take about half an hour the first time,
  because Open-Meteo limits how many it gives a minute), then `node build.mjs` works out every time step with the live
  site's own `site/sky.js` and writes `index.html` from `template.html`.
- **Real:** forecast, airport cloud height, radar, ground heights, sun and moon directions, the radio tower, the county line.
- **Estimated:** ground temperature and fog. **Made up:** only the "Made-up rain" switch, off at first.
- **Looking Glass framing** shows how the block fills a 3:4 screen. It isn't sent to a Looking Glass yet.

Not solved: cloud heights in the future, wind above the ground, and rain in three dimensions.
