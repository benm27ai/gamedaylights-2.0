// Celebrations in the browser: the same clean() / compile() as gamedaylights/shows.py (keep the two in step),
// plus simulate(): what each light looks like at time t, fading the way a bulb does with `transition`.
// The editor previews with it; the server plays the Python copy on the real lights.

import {hexToRgb} from './color.js';

export const FX = [
  {id: 'glow', name: 'Glow', hint: 'Fade into a colour and hold it.'},
  {id: 'breathe', name: 'Breathe', hint: 'A slow swell between two brightnesses or colours.'},
  {id: 'dance', name: 'Dance', hint: 'Neighbouring lights trade the two colours, crossfading.'},
  {id: 'chase', name: 'Chase', hint: 'A light that travels through the room, from one light to the next in map order.'},
  {id: 'sparkle', name: 'Sparkle', hint: 'Lights pop up one at a time, all over, and settle back.'},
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
export const GAMES = {team: 'Team colours all game', asis: 'Left as they are', ball: 'Who has the ball'};
/** Whether a role's lights are the app's all game (team colours, who has the ball): colour lights, and in a
 * celebration they play like team lights. */
export const takesOver = (game) => game !== 'asis';
export const ROLE_ID = /^r_[a-z0-9]{4,12}$/;
export const LIGHT_ID = /^(light|switch)\.[a-z0-9_]{1,80}$/;   // a lane of a light's own
export const MAX_ROLES = 8;
export const MAX_LIGHT_LANES = 48;
export const DIRS = ['fwd', 'back', 'bounce'];
/** The built-in lane a role of this kind follows when a show has no lane of its own for it. */
export const baseLane = (game) => (takesOver(game) ? 'team' : 'flash');
/** The lane a role plays in a show: its own, if the show has one, else the built-in lane of its kind. */
export const laneOf = (show, role) => (Object.hasOwn(show.lanes, role.id) ? role.id : baseLane(role.game));
/** The lane a light plays: its own, if the show has one, else its role's. */
export const laneFor = (show, id, role) => (Object.hasOwn(show.lanes, id) ? id : laneOf(show, role));
/** The lanes team-colour roles play (they last the whole celebration; see compile). */
export const teamLanes = (show, roles) => ['team', ...roles.filter((r) => takesOver(r.game)).map((r) => laneOf(show, r))];
export const MIN_RATE = {breathe: 1.6, dance: 0.8, flash: 0.8, chase: 0.6, sparkle: 0.4};
export const GAP = 0.3;
export const MAX_LENGTH = 60;
export const WHITE = [255, 236, 214];
export const MAX_BACK = 30;   // the slowest fade back to how the lights were, in seconds
export const BACK = 1.5;      // the fade back a show gets unless it says
/** What a light does between its blocks (a lane with no blocks at all leaves its lights alone). */
export const GAPS = {hold: 'Hold the look', dark: 'Off', current: 'As they were'};
export const TAIL = 0.4;      // seconds a light takes to go off (or back) when a block ends and nothing follows
const FX_IDS = FX.map((f) => f.id);

const num = (v, d, lo, hi) => { v = Number(v); return Number.isFinite(v) ? Math.max(lo, Math.min(hi, v)) : d; };
const r2 = (v) => Math.round(v * 100) / 100;
const colour = (v, d) => { v = String(v || '').trim().toLowerCase(); return ['primary', 'secondary', 'white', 'current'].includes(v) || /^#[0-9a-f]{6}$/.test(v) ? v : d; };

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
    dir: DIRS.includes(c.dir) ? c.dir : 'fwd',
  };
}

export function clean(show = {}) {
  const lanes = show.lanes || {};
  const out = {
    id: show.id || '', name: String(show.name || '').trim() || 'My celebration', about: show.about || '',
    length: r2(num(show.length, 8, 0, MAX_LENGTH)), end: show.end === 'hold' ? 'hold' : 'team',
    back: r2(num(show.back, BACK, 0, MAX_BACK)), gaps: Object.hasOwn(GAPS, show.gaps) ? show.gaps : 'hold', loop: !!show.loop,
    builtin: !!show.builtin, lanes: {},
  };
  const own = [...Object.keys(lanes).filter((k) => ROLE_ID.test(k)).slice(0, MAX_ROLES * 2),
    ...Object.keys(lanes).filter((k) => LIGHT_ID.test(k)).slice(0, MAX_LIGHT_LANES)];
  for (const id of [...LANES.map((l) => l.id), ...own]) {
    const raw = Array.isArray(lanes[id]) ? lanes[id] : [];
    out.lanes[id] = raw.slice(0, 40).filter((c) => c && typeof c === 'object').map(cleanClip)
      .filter((c) => c.start < out.length).sort((a, b) => a.start - b.start);
  }
  return out;
}

/** A colour in this game's colours: [r, g, b], or 'current' (each light's own, filled in as it plays). */
export function resolve(c, pal) {
  if (c === 'current') return 'current';
  if (c === 'primary') return pal.primary;
  if (c === 'secondary') return pal.secondary;
  if (c === 'white') return WHITE;
  return hexToRgb(c);
}

const cmd = (t, part, rgb, bri, tr, sw) => ({t: Math.round(t * 1000) / 1000, part, rgb,
  bri: rgb === 'current' ? 1 : rgb ? bri : 0, tr: Math.max(0, r2(tr)), sw});

/** Whether a command for `part` (null: every light; [k, m]: lights k, k + m ...) reaches light i, in map order. */
export const hits = (part, i) => part === null || i % part[1] === part[0];

/** Which light the head of a chase or sparkle is on at each step (see _path in shows.py). */
function* path(c, n) {
  if (c.fx === 'chase') {
    for (let k = 0; ; k++) {
      if (n < 2) yield 0;
      else if (c.dir === 'back') yield n - 1 - (k % n);
      else if (c.dir === 'bounce') { const j = k % (2 * n - 2); yield j < n ? j : 2 * n - 2 - j; } else yield k % n;
    }
  }
  let seed = ((Math.round(c.start * 100) % 2147483646) + 1) * 16807 % 2147483647, prev = -1;
  for (;;) {
    const order = Array.from({length: n}, (_, i) => i);
    for (let j = n - 1; j > 0; j--) {
      seed = (seed * 48271) % 2147483647;
      const r = seed % (j + 1);
      [order[j], order[r]] = [order[r], order[j]];
    }
    if (n > 1 && order[0] === prev) [order[0], order[1]] = [order[1], order[0]];
    yield* order;
    prev = order[n - 1];
  }
}

function travel(c, s, stop, last, c1, c2, n) {
  const out = [];
  if (c.fx === 'sparkle') out.push(cmd(s, null, c2, c.b2, Math.min(c.ease, stop - s), c.b2 >= 0.5));
  const step = c.fx === 'chase' ? Math.max(c.rate / n, GAP) : c.rate;
  const it = path(c, n), headTr = Math.min(0.25, step / 2), tailTr = Math.min(step * 2.5, 1.5);
  let prev = null;
  for (let t = s + (c.fx === 'sparkle' ? step : 0), k = 0; t <= last + 1e-9 || (k === 0 && t < stop); t += step, k++) {
    if (n === 1) {
      const on = k % 2 === 0;
      out.push(cmd(t, null, on ? c1 : c2, on ? c.b1 : c.b2, on ? headTr : tailTr, on ? true : c.b2 >= 0.5));
      continue;
    }
    const i = it.next().value;
    if (prev !== null && prev !== i) out.push(cmd(t, [prev, n], c2, c.b2, tailTr, c.b2 >= 0.5));
    out.push(cmd(t, [i, n], c1, c.b1, headTr, true));
    prev = i;
  }
  return out;
}

function clipCmds(c, stop, pal, n = 1) {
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
      out.push(cmd(t, [0, 2], a, c.b1, tr, k === 0 ? true : null), cmd(t, [1, 2], b, c.b1, tr, k === 0 ? true : null));
    }
  } else if (c.fx === 'flash') {
    const half = c.rate / 2;
    for (let t = s, k = 0; t <= last + 1e-9 || k === 0; t += half, k++) {
      const on = k % 2 === 0;
      out.push(cmd(t, null, on ? c1 : c2, on ? c.b1 : c.b2, on ? 0 : Math.min(0.25, half - 0.05), on ? true : c.b2 >= 0.5));
    }
  } else if (c.fx === 'chase' || c.fx === 'sparkle') out.push(...travel(c, s, stop, last, c1, c2, Math.max(1, Math.floor(n))));
  return out;
}

/** Where a lane has no block: off, or back to how each light was. */
const gapCmd = (t, gaps, room) => (gaps === 'dark' ? cmd(t, null, null, 0, Math.min(TAIL, room), false)
  : cmd(t, null, 'current', 1, Math.min(TAIL, room), null));

/** A lane's commands. gaps: what its lights do between blocks (GAPS; "dark": off until the first one too); tail: and after the last. */
export function laneCmds(clips, length, pal, n = 1, gaps = 'hold', tail = true) {
  const out = [];
  if (gaps === 'dark' && clips.length && clips[0].start >= GAP - 1e-9) out.push(gapCmd(0, gaps, clips[0].start));
  clips.forEach((c, i) => {
    const next = i + 1 < clips.length ? clips[i + 1].start : length;
    const stop = Math.min(c.start + c.dur, next, length);
    if (stop - c.start < GAP - 1e-9) return;
    out.push(...clipCmds(c, stop, pal, n));
    if (gaps !== 'hold' && next - stop >= GAP - 1e-9 && (tail || i + 1 < clips.length)) out.push(gapCmd(stop, gaps, next - stop));
  });
  return out;
}

/**
 * Show + colours ({primary:[r,g,b], secondary:[r,g,b]}) -> {lanes: {lane: [cmd]}, ends: {lane: s}, length, end, back}.
 * loop: the lanes team-colour lights play (teamLanes()): they last the whole celebration, a looping show repeats
 * them, and they blend back to team colours at its end. The rest play once and end with their last block.
 * sizes: {lane: how many lights play it} (a chase or a sparkle needs to know; 1 if not given).
 */
export function compile(show, pal, total, loop = ['team'], sizes = {}) {
  show = clean(show);
  const length = show.length;
  total = total == null ? length : Math.max(0, total);
  const repeat = show.loop && length >= 2;
  if (!repeat) total = Math.min(total, length);
  const loops = new Set(loop);
  const out = {lanes: {}, ends: {}, length: total, end: show.end, back: show.back};
  for (const [lane, clips] of Object.entries(show.lanes)) {
    let cmds = laneCmds(clips, length, pal, sizes[lane] || 1, show.gaps, loops.has(lane) || show.gaps === 'dark'), end;
    if (loops.has(lane)) {
      if (repeat) {
        const reps = [];
        for (let k = 0; k <= Math.floor(total / length); k++) {
          for (const c of cmds) if (c.t + k * length < total - GAP) reps.push({...c, t: Math.round((c.t + k * length) * 1000) / 1000});
        }
        cmds = reps;
      } else cmds = cmds.filter((c) => c.t < total);
      end = cmds.length ? total : 0;
    } else end = !cmds.length ? 0 : show.gaps === 'dark' ? length : Math.min(length, Math.max(0, ...clips.map((c) => c.start + c.dur)));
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
 * Which lights play which lane: [{lane, game, ids}], ids in the order given (map order). roles: every role;
 * lights: {role id: [entity ids]}; kindOf(id): 'color' | 'white' | 'onoff'. A light plays its own lane if the
 * show has one, else its role's; one that can't show colours can't wear team colours, so it plays as the
 * lights left as they are do (the driver's groups(), in the browser).
 */
export function groupLights(show, roles, lights, kindOf = () => 'color') {
  const flash = roles.find((r) => r.id === 'flash') || BUILTIN_ROLES[1];
  const out = new Map();
  for (const role of roles) {
    for (const id of lights[role.id] || []) {
      const ro = takesOver(role.game) && kindOf(id) !== 'color' ? flash : role;
      const lane = laneFor(show, id, ro);
      const game = takesOver(ro.game) ? 'team' : 'asis';   // (who has the ball plays like team colours)
      const key = `${lane}|${game}`;
      if (!out.has(key)) out.set(key, {lane, game, ids: []});
      out.get(key).ids.push(id);
    }
  }
  return [...out.values()];
}

/** compile() for some groups (groupLights()): their team lanes loop, and each lane knows its number of lights. */
export function compileFor(show, pal, groups, total) {
  return compile(show, pal, total, ['team', ...groups.filter((g) => g.game === 'team').map((g) => g.lane)],
    Object.fromEntries(groups.map((g) => [g.lane, g.ids.length])));
}

export const ROOM_LIGHT = {rgb: [255, 196, 140], bri: 0.55};   // a flash light, as it might be before the show

/** Commands with 'current' filled in: how this light was before the show (`home`). */
const asWas = (cmds, home) => cmds.map((c) => (c.rgb === 'current' ? {...c, rgb: home.rgb, bri: home.bri} : c));

export const OFF = {rgb: null, bri: 0};

/**
 * One light at time t, playing `lane`. home: how it looks before (and after) the show; i: where it is among the
 * lane's lights, in map order, counting only the lights that join in (for dance, chase and sparkle); game:
 * 'team' (team colours, blending back to the team look) or 'asis' (back to how it was), over the show's `back`.
 * after: where a team light goes back to, if not the team look (taken for one celebration, with no game look
 * on: how it was before; null when it was off).
 */
export function lightAt(plan, t, lane, home, i, game = lane === 'team' ? 'team' : 'asis', after = home) {
  const mine = asWas((plan.lanes[lane] || []).filter((c) => hits(c.part, i)), home);
  const end = plan.ends[lane], tr = plan.back ?? BACK, to = after || OFF;
  if (end && (game !== 'team' || plan.end === 'team')) mine.push({t: end, rgb: to.rgb, bri: to.bri, tr});
  return follow(mine, t, home);
}

/** CSS colour of a light state, dimmed the way it looks in a room (never fully black while on). */
export function css({rgb, bri}) {
  if (!rgb || bri <= 0.004) return 'rgb(20 22 26)';
  const k = 0.18 + 0.82 * bri;
  return `rgb(${rgb.map((v) => Math.round(v * k)).join(' ')})`;
}

/**
 * A clip on its own, sampled: a CSS gradient for drawing it on the timeline, as light i of n sees it (dance:
 * two lights; chase and sparkle: a few, so the block shows the movement; a light's own lane: one).
 */
export const AS_WAS = {rgb: [150, 146, 140], bri: 0.5};   // 'current' on a block of its own: a light as it was

export function clipGradient(clip, pal, i = 0, n = 2, steps = 28) {
  const c = cleanClip(clip);
  const solo = {length: c.dur, lanes: {team: [{...c, start: c.fx === 'sparkle' ? c.start : 0}]}};
  if (c.fx === 'sparkle') solo.length = c.start + c.dur;
  const plan = compile(solo, pal, undefined, ['team'], {team: n});
  const off = c.fx === 'sparkle' ? c.start : 0;   // a sparkle's order depends on when it starts
  const mine = asWas(plan.lanes.team.filter((x) => hits(x.part, i)).map((x) => ({...x, t: x.t - off})), AS_WAS);
  const from = c.fx === 'dance' && i % 2 ? c.c2 : c.fx === 'chase' || c.fx === 'sparkle' ? c.c2 : c.c1;
  const start = from === 'current' ? AS_WAS : {rgb: resolve(from, pal),
    bri: c.fx === 'dark' ? 0.9 : c.fx === 'chase' || c.fx === 'sparkle' ? c.b2 : 0.25};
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
