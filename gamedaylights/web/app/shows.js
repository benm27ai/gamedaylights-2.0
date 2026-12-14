// Celebrations in the browser: the same clean() / compile() as gamedaylights/shows.py (keep the two in step),
// plus simulate(): what each light looks like at time t, fading the way a bulb does with `transition`.
// The editor previews with it; the server plays the Python copy on the real lights.

import {hexToRgb} from './color.js';

export const FX = [
  {id: 'glow', name: 'Glow', hint: 'Fade into a colour and hold it.'},
  {id: 'breathe', name: 'Breathe', hint: 'A slow swell between two brightnesses or colours.'},
  {id: 'dance', name: 'Dance', hint: 'Neighbouring lights trade the two colours, crossfading.'},
  {id: 'fade', name: 'Fade', hint: 'Start in one colour and drift to another across the block.'},
  {id: 'flash', name: 'Flash', hint: 'On and off. Never faster than about once a second.'},
  {id: 'dark', name: 'Dark', hint: 'Fade the lights off: a beat of darkness before the next block.'},
];
/** The built-in roles; their lanes are in every show. Roles of your own come from the server (shows.roles). */
export const BUILTIN_ROLES = [
  {id: 'team', name: 'Team colours', game: 'team', builtin: true},
  {id: 'flash', name: 'Flash on scores', game: 'asis', builtin: true},
];
export const LANES = BUILTIN_ROLES.map(({id, name}) => ({id, name}));
export const GAMES = {team: 'Team colours all game', asis: 'Left as they are'};
export const ROLE_ID = /^r_[a-z0-9]{4,12}$/;
export const MAX_ROLES = 8;
/** The built-in lane a role of this kind follows when a show has no lane of its own for it. */
export const baseLane = (game) => (game === 'team' ? 'team' : 'flash');
/** The lane a role plays in a show: its own, if the show has one, else the built-in lane of its kind. */
export const laneOf = (show, role) => (Object.hasOwn(show.lanes, role.id) ? role.id : baseLane(role.game));
/** The lanes team-colour roles play (they last the whole celebration; see compile). */
export const teamLanes = (show, roles) => ['team', ...roles.filter((r) => r.game === 'team').map((r) => laneOf(show, r))];
export const MIN_RATE = {breathe: 1.6, dance: 0.8, flash: 0.8};
export const GAP = 0.3;
export const MAX_LENGTH = 60;
export const WHITE = [255, 236, 214];
const FX_IDS = FX.map((f) => f.id);

const num = (v, d, lo, hi) => { v = Number(v); return Number.isFinite(v) ? Math.max(lo, Math.min(hi, v)) : d; };
const r2 = (v) => Math.round(v * 100) / 100;
const colour = (v, d) => { v = String(v || '').trim().toLowerCase(); return ['primary', 'secondary', 'white'].includes(v) || /^#[0-9a-f]{6}$/.test(v) ? v : d; };

export function cleanClip(c = {}) {
  const fx = FX_IDS.includes(c.fx) ? c.fx : 'glow';
  return {
    start: r2(num(c.start, 0, 0, MAX_LENGTH)),
    dur: r2(num(c.dur, 2, GAP, MAX_LENGTH)),
    fx,
    c1: colour(c.c1, 'secondary'),
    c2: colour(c.c2, 'primary'),
    b1: r2(num(c.b1, 1, 0, 1)),
    b2: r2(num(c.b2, 0.5, 0, 1)),
    rate: r2(num(c.rate, 2, MIN_RATE[fx] || 0.8, 10)),
    ease: r2(num(c.ease, 0.8, 0, 10)),
  };
}

export function clean(show = {}) {
  const lanes = show.lanes || {};
  const out = {
    id: show.id || '', name: String(show.name || '').trim() || 'My celebration', about: show.about || '',
    length: r2(num(show.length, 8, 0, MAX_LENGTH)), end: show.end === 'hold' ? 'hold' : 'team', loop: !!show.loop,
    builtin: !!show.builtin, lanes: {},
  };
  const own = Object.keys(lanes).filter((k) => ROLE_ID.test(k)).slice(0, MAX_ROLES * 2);
  for (const id of [...LANES.map((l) => l.id), ...own]) {
    const raw = Array.isArray(lanes[id]) ? lanes[id] : [];
    out.lanes[id] = raw.slice(0, 40).filter((c) => c && typeof c === 'object').map(cleanClip)
      .filter((c) => c.start < out.length).sort((a, b) => a.start - b.start);
  }
  return out;
}

export function resolve(c, pal) {
  if (c === 'primary') return pal.primary;
  if (c === 'secondary') return pal.secondary;
  if (c === 'white') return WHITE;
  return hexToRgb(c);
}

const cmd = (t, part, rgb, bri, tr, sw) => ({t: Math.round(t * 1000) / 1000, part, rgb, bri: rgb ? bri : 0, tr: Math.max(0, r2(tr)), sw});

function clipCmds(c, stop, pal) {
  const s = c.start, last = stop - GAP, out = [];
  const c1 = resolve(c.c1, pal), c2 = resolve(c.c2, pal);
  if (c.fx === 'glow') out.push(cmd(s, null, c1, c.b1, Math.min(c.ease, stop - s), true));
  else if (c.fx === 'dark') out.push(cmd(s, null, null, 0, Math.min(c.ease, stop - s), false));
  else if (c.fx === 'fade') {
    const e = Math.min(c.ease, stop - s);
    out.push(cmd(s, null, c1, c.b1, e, Math.max(c.b1, c.b2) > 0.02));
    const t = s + Math.max(e, GAP);
    if (t <= last + 1e-9) out.push(cmd(t, null, c2, c.b2, stop - t, null));
  } else if (c.fx === 'breathe') {
    const half = c.rate / 2;
    for (let t = s, k = 0; t <= last + 1e-9 || k === 0; t += half, k++) {
      const hi = k % 2 === 0;
      out.push(cmd(t, null, hi ? c1 : c2, hi ? c.b1 : c.b2, Math.min(half, stop - t), k === 0 ? true : null));
    }
  } else if (c.fx === 'dance') {
    for (let t = s, k = 0; t <= last + 1e-9 || k === 0; t += c.rate, k++) {
      const [a, b] = k % 2 === 0 ? [c1, c2] : [c2, c1];
      const tr = Math.min(c.rate * 0.75, stop - t);
      out.push(cmd(t, 0, a, c.b1, tr, k === 0 ? true : null), cmd(t, 1, b, c.b1, tr, k === 0 ? true : null));
    }
  } else if (c.fx === 'flash') {
    const half = c.rate / 2;
    for (let t = s, k = 0; t <= last + 1e-9 || k === 0; t += half, k++) {
      const on = k % 2 === 0;
      out.push(cmd(t, null, on ? c1 : c2, on ? c.b1 : c.b2, on ? 0 : Math.min(0.25, half - 0.05), on ? true : c.b2 >= 0.5));
    }
  }
  return out;
}

export function laneCmds(clips, length, pal) {
  const out = [];
  clips.forEach((c, i) => {
    const next = i + 1 < clips.length ? clips[i + 1].start : length;
    const stop = Math.min(c.start + c.dur, next, length);
    if (stop - c.start >= GAP - 1e-9) out.push(...clipCmds(c, stop, pal));
  });
  return out;
}

/**
 * Show + colours ({primary:[r,g,b], secondary:[r,g,b]}) -> {lanes: {lane: [cmd]}, ends: {lane: s}, length, end}.
 * loop: the lanes team-colour lights play (teamLanes()): they last the whole celebration, a looping show repeats
 * them, and they blend back to team colours at its end. The rest play once and end with their last block.
 */
export function compile(show, pal, total, loop = ['team']) {
  show = clean(show);
  const length = show.length;
  total = total == null ? length : Math.max(0, total);
  const repeat = show.loop && length >= 2;
  if (!repeat) total = Math.min(total, length);
  const loops = new Set(loop);
  const out = {lanes: {}, ends: {}, length: total, end: show.end};
  for (const [lane, clips] of Object.entries(show.lanes)) {
    let cmds = laneCmds(clips, length, pal), end;
    if (loops.has(lane)) {
      if (repeat) {
        const reps = [];
        for (let k = 0; k <= Math.floor(total / length); k++) {
          for (const c of cmds) if (c.t + k * length < total - GAP) reps.push({...c, t: Math.round((c.t + k * length) * 1000) / 1000});
        }
        cmds = reps;
      } else cmds = cmds.filter((c) => c.t < total);
      end = cmds.length ? total : 0;
    } else end = cmds.length ? Math.min(length, Math.max(0, ...clips.map((c) => c.start + c.dur))) : 0;
    out.lanes[lane] = cmds;
    out.ends[lane] = end;
  }
  return out;
}

// ------------------------------------------------------------------ preview

const mix = (a, b, k) => a.map((v, i) => v + (b[i] - v) * k);

/** Where a light is at time t, given what it was told: [{t, rgb, bri, tr}] in order, starting from `start`. */
function follow(cmds, t, start) {
  let from = start, to = start, t0 = -1, tr = 0;
  const at = (time) => {
    const k = tr <= 0 ? 1 : Math.max(0, Math.min(1, (time - t0) / tr));
    if (!to.rgb) return {rgb: from.rgb, bri: from.bri * (1 - k)};
    if (!from.rgb || from.bri <= 0.004) return {rgb: to.rgb, bri: to.bri * k};
    return {rgb: mix(from.rgb, to.rgb, k), bri: from.bri + (to.bri - from.bri) * k};
  };
  for (const c of cmds) {
    if (c.t > t) break;
    from = at(c.t); to = {rgb: c.rgb, bri: c.bri}; t0 = c.t; tr = c.tr;
  }
  return at(t);
}

/**
 * What a row of sample lights shows at time t: rows [{lane, game, n}]. Team-colour lights start (and end) in
 * the team look, primary and secondary on every other light; lights left as they are start as a warm room light.
 * Returns [[{rgb, bri}], ...], a list per row.
 */
export function simulate(plan, t, rows, pal) {
  return rows.map(({lane, game, n}) => Array.from({length: n}, (_, i) => (game === 'team'
    ? lightAt(plan, t, lane, {rgb: i % 2 ? pal.secondary : pal.primary, bri: 1}, i % 2, 'team')
    : lightAt(plan, t, lane, ROOM_LIGHT, i % 2, 'asis'))));
}

export const ROOM_LIGHT = {rgb: [255, 196, 140], bri: 0.55};   // a flash light, as it might be before the show

/**
 * One light at time t, playing `lane`. home: how it looks before (and after) the show; part: 0 / 1, its turn in
 * a dance (every other light, in map order, counting only the lights that join in); game: 'team' (team
 * colours, blending back to the team look over 1.5 s) or 'asis' (back to how it was over 1 s).
 */
export function lightAt(plan, t, lane, home, part, game = lane === 'team' ? 'team' : 'asis') {
  const mine = (plan.lanes[lane] || []).filter((c) => c.part === null || c.part === part);
  const end = plan.ends[lane];
  if (game === 'team' && end && plan.end === 'team') mine.push({t: end, rgb: home.rgb, bri: home.bri, tr: 1.5});
  if (game !== 'team' && end) mine.push({t: end, rgb: home.rgb, bri: home.bri, tr: 1});
  return follow(mine, t, home);
}

/** CSS colour of a light state, dimmed the way it looks in a room (never fully black while on). */
export function css({rgb, bri}) {
  if (!rgb || bri <= 0.004) return 'rgb(20 22 26)';
  const k = 0.18 + 0.82 * bri;
  return `rgb(${rgb.map((v) => Math.round(v * k)).join(' ')})`;
}

/** A clip on its own, sampled: a CSS gradient for drawing it on the timeline. part 0 / 1 for dance. */
export function clipGradient(clip, pal, part = 0, steps = 28) {
  const c = cleanClip(clip);
  const solo = {length: c.dur, lanes: {team: [{...c, start: 0}]}};
  const plan = compile(solo, pal);
  const mine = plan.lanes.team.filter((x) => x.part === null || x.part === part);
  const start = {rgb: resolve(c.fx === 'dance' && part ? c.c2 : c.c1, pal), bri: c.fx === 'dark' ? 0.9 : 0.25};
  const stops = [];
  for (let i = 0; i <= steps; i++) {
    const t = (i / steps) * c.dur;
    stops.push(`${css(follow(mine, Math.min(t, c.dur - 0.01), start))} ${((i / steps) * 100).toFixed(1)}%`);
  }
  return `linear-gradient(90deg, ${stops.join(', ')})`;
}

export function palFrom(p) {
  return {primary: hexToRgb(p.primary), secondary: hexToRgb(p.secondary)};
}
