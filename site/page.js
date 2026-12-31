/*
 * Shared by the pages about one place, /field and /space, and by the charts in field.js and space.js.
 */
export const svg = (tag, attrs, text) => { const n = document.createElementNS('http://www.w3.org/2000/svg', tag); for (const k in attrs) n.setAttribute(k, attrs[k]); if (text != null) n.textContent = text; return n; };
/** Draw charts this wide, so that labels keep their size on wide screens. Narrower than `least`, they shrink to fit. */
export const chartWidth = (chart, least) => Math.max(least, Math.round(chart.getBoundingClientRect().width));
export const format = (t, tz, o) => new Date(t).toLocaleString('en-US', { timeZone: tz, ...o });
export const dayTime = (t, tz) => format(t, tz, { weekday: 'long', hour: 'numeric', minute: '2-digit' }).replace(':00', '');

// --- The place ---------------------------------------------------------------------------

/** "/boise-id/space" → "boise-id", and "/space" → "". */
export const placeOnPath = (page) => decodeURIComponent(location.pathname).replace(new RegExp(`/?${page}/?$`), '').slice(1);

/** The place saved on the home page, in this browser only. */
function savedPlace() {
  try { const s = JSON.parse(localStorage.getItem('wxr.place')); return s && /^\/[^/]+$/.test(s.path) ? s.path.slice(1) : ''; } catch { return ''; }
}

/** /api/v1/now for the place on the path, or the saved one, or else wherever the visitor's IP suggests. */
export async function loadNow(named) {
  const ask = async (place) => {
    const res = await fetch(`/api/v1/now${place ? `?place=${encodeURIComponent(place)}` : ''}`);
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw Object.assign(new Error(body.message || "Couldn't reach wxr.fm."), { code: body.error });
    return body;
  };
  const own = named ? '' : savedPlace();
  try { return await ask(named || own); } catch (err) {
    if (own && err.code === 'unknown_place') return ask('');
    throw err;
  }
}

// --- Tooltip ----------------------------------------------------------------------------

let tip;
export function showTip(e, text) {
  if (!tip) {
    tip = document.createElement('div');
    tip.style.cssText = 'position:fixed;pointer-events:none;z-index:5;padding:6px 10px;border:1px solid #b3bad8;border-radius:4px;background:#0b1116;color:#f1f3fb;font-size:14px;white-space:pre';
    tip.setAttribute('aria-hidden', 'true'); // the same figures are in the table and label
    document.body.append(tip);
    addEventListener('scroll', hideTip, { passive: true });
  }
  tip.hidden = false;
  tip.textContent = text;
  tip.style.left = `${Math.max(8, Math.min(e.clientX + 14, innerWidth - tip.offsetWidth - 8))}px`;
  tip.style.top = `${Math.max(8, e.clientY - tip.offsetHeight - 12)}px`;
}
export function hideTip() { if (tip) tip.hidden = true; }

/** Calls `move` under a mouse or a finger, and `leave` after. A tapped tip stays until the next touch. */
export function onPoint(node, move, leave = () => {}) {
  node.addEventListener('pointerdown', move);
  node.addEventListener('pointermove', move);
  node.addEventListener('pointerleave', (e) => { if (e.pointerType !== 'touch') { hideTip(); leave(); } });
}
