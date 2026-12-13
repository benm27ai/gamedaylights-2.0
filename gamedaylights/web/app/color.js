// Team colours for the interface. ESPN's colours are made for white paper and jerseys: navy and black
// vanish on a dark screen. This picks the more vivid of a team's two colours and lifts it (in OKLCH, so
// the hue stays true) until it reads well on the app's graphite, then sets the CSS variables.

const lin = (v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
const gam = (v) => (v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055);

export function hexToRgb(hex) {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex || '');
  if (!m) return null;
  const n = parseInt(m[1], 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
export const rgbToHex = (rgb) => '#' + rgb.map((v) => Math.round(Math.max(0, Math.min(255, v))).toString(16).padStart(2, '0')).join('');

export function toOklch([r, g, b]) {
  [r, g, b] = [r, g, b].map((v) => lin(v / 255));
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  const L = 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s;
  const A = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
  const B = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
  return [L, Math.hypot(A, B), (Math.atan2(B, A) * 180 / Math.PI + 360) % 360];
}

function oklchToRgbRaw([L, C, H]) {
  const a = C * Math.cos(H * Math.PI / 180), b = C * Math.sin(H * Math.PI / 180);
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ];
}

/** OKLCH to sRGB, lowering chroma until it fits the sRGB gamut. */
export function fromOklch([L, C, H]) {
  for (let c = C; c >= 0; c -= 0.005) {
    const rgb = oklchToRgbRaw([L, c, H]);
    if (rgb.every((v) => v >= -0.0005 && v <= 1.0005)) return rgb.map((v) => gam(Math.max(0, Math.min(1, v))) * 255);
  }
  return oklchToRgbRaw([L, 0, H]).map((v) => gam(Math.max(0, Math.min(1, v))) * 255);
}

const luminance = ([r, g, b]) => 0.2126 * lin(r / 255) + 0.7152 * lin(g / 255) + 0.0722 * lin(b / 255);

/** {accent, ink, a, b}: the UI accent (lifted), text colour on it, and the two raw-ish team colours. */
export function teamAccent(primary, alternate) {
  const cands = [primary, alternate].map(hexToRgb).filter(Boolean).map((rgb) => ({rgb, lch: toOklch(rgb)}));
  if (!cands.length) return null;
  // The primary colour, unless it's near-grey (black, silver) and the other one has colour.
  let pick = cands[0];
  if (pick.lch[1] < 0.06 && cands[1] && cands[1].lch[1] > pick.lch[1] + 0.03) pick = cands[1];
  const [L, C, H] = pick.lch;
  // vivid colours keep their own lightness (Bengals orange stays orange); dull ones are lifted more
  const floor = 0.74 - 0.1 * Math.min(1, C / 0.18);
  const lifted = fromOklch([Math.min(0.86, Math.max(floor, L)), C < 0.04 ? C : Math.max(C, 0.11), H]);
  const ink = luminance(lifted) > 0.32 ? '#0f1013' : '#ffffff';
  const other = cands.find((c) => c !== pick) || pick;
  const raw = (c) => rgbToHex(fromOklch([Math.min(0.7, Math.max(0.5, c.lch[0])), c.lch[1], c.lch[2]]));
  return {accent: rgbToHex(lifted), ink, a: raw(pick), b: raw(other)};
}

/** Washes, bars and logo plates for any team (the opponent too): its colour, or its second colour when
 * the first is black or grey (Steelers gold, not black). */
export function teamTint(hex, alt) {
  let rgb = hexToRgb(hex);
  if (!rgb) return '#5b6472';
  const a = hexToRgb(alt);
  if (a && toOklch(rgb)[1] < 0.06 && toOklch(a)[1] > 0.08) rgb = a;
  const [L, C, H] = toOklch(rgb);
  return rgbToHex(fromOklch([Math.min(0.68, Math.max(0.5, L)), C, H]));
}

export function applyAccent(team) {
  const root = document.documentElement.style;
  const t = team ? teamAccent(team.color, team.alt) : null;
  if (!t) {
    for (const k of ['--accent', '--accent-ink', '--accent-soft', '--accent-line', '--team-a', '--team-b']) root.removeProperty(k);
    return;
  }
  const [r, g, b] = hexToRgb(t.accent);
  root.setProperty('--accent', t.accent);
  root.setProperty('--accent-ink', t.ink);
  root.setProperty('--accent-soft', `rgba(${r}, ${g}, ${b}, .14)`);
  root.setProperty('--accent-line', `rgba(${r}, ${g}, ${b}, .45)`);
  root.setProperty('--team-a', t.a);
  root.setProperty('--team-b', t.b);
  document.querySelector('meta[name=theme-color]')?.setAttribute('content', '#0a0b0d');
}
