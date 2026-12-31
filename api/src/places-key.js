/**
 * How place names are compared: "St. Louis, MO", "st-louis-mo" and "Saint Louis Missouri"
 * all become "saint louis mo". The lists in src/data are sorted by this, so rebuild them
 * (scripts/update-places.mjs) after changing it.
 */
const STATES = Object.fromEntries(
	'alabama:al alaska:ak arizona:az arkansas:ar california:ca colorado:co connecticut:ct delaware:de florida:fl georgia:ga hawaii:hi idaho:id illinois:il indiana:in iowa:ia kansas:ks kentucky:ky louisiana:la maine:me maryland:md massachusetts:ma michigan:mi minnesota:mn mississippi:ms missouri:mo montana:mt nebraska:ne nevada:nv new hampshire:nh new jersey:nj new mexico:nm new york:ny north carolina:nc north dakota:nd ohio:oh oklahoma:ok oregon:or pennsylvania:pa rhode island:ri south carolina:sc south dakota:sd tennessee:tn texas:tx utah:ut vermont:vt virginia:va washington:wa west virginia:wv wisconsin:wi wyoming:wy puerto rico:pr guam:gu'
		.split(/(?<=:..) /)
		.map((s) => s.split(':')),
);
const WORDS = { st: 'saint', ste: 'sainte', ft: 'fort', mt: 'mount' };

/** @param {boolean} [states]  false keeps a trailing state name as it is: "Port Washington" is a town */
export function placeKey(text, states = true) {
	const words = split(text);
	// Only at the start: "MT" at the end is Montana.
	if (words.length > 1 && WORDS[words[0]]) words[0] = WORDS[words[0]];
	for (const n of states ? [2, 1] : []) {
		const state = words.length > n && STATES[words.slice(-n).join(' ')];
		if (state) return [...words.slice(0, -n), state].join(' ');
	}
	return words.join(' ');
}

const split = (text) => text.normalize('NFD').replace(/[\u0300-\u036f'’.]/g, '').toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);

/** "St. Louis MO" → "st-louis-mo", which placeKey() can read back. */
export const placeSlug = (text) => split(text).join('-');
