# Scene prototype: past · now · future

The analog scene from `docs/concept-analog-scene.md`, as one HTML file (three.js from a CDN).

- **Open it:** double-click `index.html`, or run `npx serve prototypes/scene` and open the printed URL.
  It needs internet access the first time to load three.js.
- **Lean:** move the mouse across the scene, drag on touch, or use ←/→. Centre is now, left is the past, right is the future.
- **Tune:** time span and mapping (continuous vs. 3 zones). The "between your eyes" figure estimates how far apart
  in time each eye's view is on a Looking Glass Portrait or Go.

Data is sample weather (a cold front with a storm about 6 h out) on top of **real** sun and moon positions for
Charlotte, NC. The sundial's shadow comes from the actual sun direction, so it shows real solar time.

Next: Looking Glass mode via `@lookingglass/webxr` (needs Looking Glass Bridge + Chrome), giving each rendered view its own time.
