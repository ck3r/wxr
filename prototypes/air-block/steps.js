// Works out every time step the block shows, with the live site's own code. build.mjs uses it for the saved afternoon, and the
// page uses it for live weather. `raw` is what snapshot.py and serve.py collect: { now, clouds, radar }.
import { groundDrop, measured, moon, readSky, sun, at, cloudOf } from '../../site/sky.js';

const HOUR = 36e5, deg = 180 / Math.PI, r1 = (x) => (x == null ? null : Math.round(x * 10) / 10), COVER = { FEW: .2, SCT: .45, BKN: .75, OVC: 1, VV: 1 };

export function readWeather(raw, time) {
	const d = raw.now, { lat, lon, timezone: tz } = d.location, frames = raw.radar?.frames ?? [], fmt = (t, o) => new Date(t).toLocaleString('en-US', { timeZone: tz, ...o });
	const hours = readSky(d.hourly), real = measured(d.observation, at(hours, time), time), seen = { ...(real ?? at(hours, time)) };
	// The past and now use the cloud that the airport measured, not the forecast's, unless the measurement is old.
	const sky = raw.clouds && time - Date.parse(raw.clouds.time) < 2.5 * HOUR ? raw.clouds : null;
	if (sky) { seen.cloud = Math.max(0, ...sky.layers.map((l) => COVER[l.amount] ?? 0)); seen.summary = sky.summary || seen.summary; }
	if (!Number.isFinite(seen.f)) throw new RangeError('no temperature for now');
	const step = (kind, t, w, more) => {
		const S = sun(t, lat, lon), M = moon(t, lat, lon), cloud = w.cloud ?? .5, night = S.alt * deg < -.833, mph = w.mph ?? 0;
		const drop = night ? groundDrop(cloud, mph) : 0, gap = w.dew == null ? null : w.f - w.dew;
		return {
			kind, t, clock: fmt(t, { hour: 'numeric', minute: '2-digit' }), day: fmt(t, { weekday: 'long' }), f: Math.round(w.f), feels: w.feels == null ? null : Math.round(w.feels), dew: w.dew == null ? null : Math.round(w.dew),
			mph: Math.round(mph), from: w.from, cloud, rain: w.rain ?? 0, summary: w.summary || '', night, sun: [r1(S.az * deg), r1(S.alt * deg)], moon: [r1(M.az * deg), r1(M.alt * deg), Math.round(M.lit * 100) / 100],
			ground: Math.round(w.f - drop), fog: /fog/i.test(w.summary || '') || (night && gap != null && gap <= 2.5 && mph <= 7 && cloud < .7), ...more,
		};
	};
	const steps = frames.slice(0, -1).map((f, i) => step('past', Date.parse(f.time), seen, { frame: i }));
	steps.push(step('now', time, seen, frames.length ? { frame: frames.length - 1 } : {}));
	const next = hours.filter((h) => h.start > time).slice(0, 24);
	steps.push(...next.map((h) => step('hour', h.start, h, {})));
	for (const p of d.daily.filter((p) => p.isDaytime && Date.parse(p.start) > (next.at(-1)?.start ?? time))) {
		const v = (x) => x?.value ?? null, t = Date.parse(p.start) + 7 * HOUR;
		steps.push(step('day', t, { f: v(p.temperature) * 9 / 5 + 32, dew: null, feels: null, mph: (v(p.windSpeed) ?? 0) * 2.236936, from: v(p.windDirection), rain: v(p.precipChance) ?? 0, cloud: cloudOf(p.summary), summary: p.summary }, {}));
	}
	const clock = (t) => fmt(t, { hour: 'numeric', minute: '2-digit' });
	return { steps, clouds: sky && { layers: sky.layers, clock: clock(sky.time) }, seenAt: real ? clock(d.observation.time) : null, radarAt: frames.length ? clock(frames.at(-1).time) : null };
}
