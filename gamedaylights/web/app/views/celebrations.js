// Celebrations: which show plays for each moment (touchdown, goal, win ...), the shows themselves, and a
// timeline editor to make your own: a row per light role and, under it, a row per light. A role of yours
// follows the built-in lane of its kind until you give it its own, and a light follows its role until you give
// it blocks of its own. Blocks you drag and stretch (chase and sparkle move through the room, in map order),
// a live preview of your lights, and "Play on my lights". The look and feel follow Limelight's timeline, in
// seconds instead of song beats. The show logic is app/shows.js (a copy of gamedaylights/shows.py).

import {h, icon, mount, plural, debounce} from '../dom.js';
import {api, act, toast} from '../api.js';
import {seg, toggle, empty, check, swatch, sheet} from '../components.js';
import {rgbToHex} from '../color.js';
import * as S from '../shows.js';
import {fits, defaultRole, roleHint, roleMark, editRoles, settle} from '../roles.js';
import {createPlan, rank, arrange} from '../floorplan.js';
import {planData, floorsOf, painter, liveState} from './lightmap.js';

const SAMPLE = {key: '', name: 'Sample colours', primary: '#2f6bff', secondary: '#f2b33d'};
const SNAP = 0.1;             // blocks snap to this; to FINE when you zoom in
const FINE = 0.05;
const PPS_MAX = 600;          // the closest zoom, in pixels a second
const MAX_BULBS = 10;
const ALT = /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent) ? 'Option' : 'Alt';
const r2 = (v) => Math.round(v * 100) / 100;
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const secs = (v) => `${r2(v).toFixed(2).replace(/\.?0+$/, '')} s`;
const GAP_HINT = {
  hold: 'Each light keeps the look its last block left it in, until its next block.',
  dark: 'Like a stage show: a light is on only while a block is on its row, so light can hop from light to light. Rows with no blocks at all sit it out.',
  current: 'Between blocks each light goes back to how it was (team lights: the team look).',
};
const tc = (t) => `${Math.floor(t / 60)}:${Math.max(0, t % 60).toFixed(1).padStart(4, '0')}`;
const fxName = (id) => S.FX.find((f) => f.id === id)?.name || id;
const pretty = (id) => {
  const s = id.split('.').pop().replace(/_/g, ' ');
  return s.charAt(0).toUpperCase() + s.slice(1);
};

/** What the two colour slots mean for each effect, and which settings it has. */
const FIELDS = {
  glow: {c1: 'Colour', b1: 'Brightness', ease: 'Fade in over'},
  fade: {c1: 'From', b1: 'Brightness at the start', c2: 'To', b2: 'Brightness at the end', ease: 'Fade into the first colour over'},
  breathe: {c1: 'At the top', b1: 'Brightest', c2: 'At the bottom', b2: 'Dimmest', rate: 'One breath every'},
  dance: {c1: 'Colour A', c2: 'Colour B', b1: 'Brightness', rate: 'Trade every'},
  flash: {c1: 'On', b1: 'Brightness on', c2: 'In between', b2: 'Brightness in between', rate: 'One flash every'},
  chase: {c1: 'Moving light', b1: 'Its brightness', c2: 'Behind it', b2: 'Brightness behind it', rate: 'One pass every', dir: 'Direction'},
  sparkle: {c1: 'Sparkle', b1: 'Sparkle brightness', c2: 'Background', b2: 'Background brightness', rate: 'A sparkle every'},
  dark: {ease: 'Fade out over'},
};
const MOVES = new Set(['dance', 'chase', 'sparkle']);   // blocks that play differently on each light

export function render(root, {params, go}) {
  let data = null;               // /api/celebrations
  let cat = null;                // the light picker's catalog (names, rooms, floors), when Home Assistant answers
  let palKey = null;             // whose colours to preview in
  let ed = null;                 // the editor, when one is open
  let route = params || [];

  const pals = () => (data?.palettes?.length ? data.palettes : [SAMPLE]);
  const pal = () => pals().find((p) => p.key === palKey) || pals()[0];
  const showById = (id) => data?.shows.find((s) => s.id === id);
  const shownFor = (m) => showById(m.show) || showById(m.default);

  async function load() {
    try {
      [data, cat] = await Promise.all([api('celebrations'), api('ha/catalog').catch(() => null)]);
      data.shows = data.shows.map((s) => ({...S.clean(s), builtin: !!s.builtin}));
    } catch (e) {
      data = {moments: [], shows: [], palettes: [], roles: S.BUILTIN_ROLES, lights: {team: [], flash: []}, error: e.message};
    }
    data.sports ||= [];
    data.roles ||= S.BUILTIN_ROLES;
    data.pixels ||= [];
    data.map ||= {rooms: {}, pins: {}};
    data.rows ||= {roles: [], lights: []};
  }

  // ---------------------------------------------------------------- your lights
  const entity = (id) => cat?.entities.find((e) => e.id === id) || null;
  const haLights = () => data.roles.flatMap((r) => data.lights[r.id] || []);
  const roleById = (id) => data.roles.find((r) => r.id === id);
  const roleOfLight = (id) => data.roles.find((r) => (data.lights[r.id] || []).includes(id));
  const allLights = () => [...haLights(), ...data.pixels.map((x) => x.id)];
  const nameOf = (id) => entity(id)?.name || data.pixels.find((x) => x.id === id)?.name || pretty(id);
  /** The map, when your lights are on it: {rooms, lights, floors} for createPlan, else null. */
  function mapData() {
    if (!cat) return null;
    const d = planData(cat);
    const lights = d.lights.filter((l) => data.map.pins[l.id]);
    if (!lights.length) return null;
    return {...d, lights, floors: floorsOf(cat, data.map, d)};
  }

  function draw() {
    ed?.destroy();
    ed = null;
    if (!data) {
      mount(root, h('div', {class: 'page cb-page'}, h('div', {class: 'skel', style: 'height:420px;border-radius:16px'})));
      return;
    }
    const [mode, id] = route;
    if (mode === 'new') return openEditor(S.clean({name: 'My celebration', length: 8, gaps: 'dark', lanes: {team: [
      {start: 0, dur: 1.5, fx: 'glow', c1: 'secondary', b1: 1, ease: 0.8},
      {start: 1.5, dur: 6.5, fx: 'breathe', c1: 'secondary', c2: 'primary', b1: 1, b2: 0.5, rate: 2.4}], flash: []}}), true);
    if (mode === 'edit' && showById(id)) return openEditor(showById(id), false);
    if (mode === 'copy' && (copySeed?.from === id || showById(id))) return openEditor(copyOf(copySeed?.from === id ? copySeed.show : showById(id)), true);
    drawList();
  }

  /**
   * Duplicate: a new celebration, not yet saved, that starts as a copy of another (yours or a built-in one), to
   * make a different one from. From the editor it carries the changes you haven't saved (`copySeed`).
   */
  let copySeed = null;
  function copyOf(src) {
    const c = S.clean(JSON.parse(JSON.stringify(src)));
    return {...c, id: '', builtin: false, about: '', name: `${src.name} copy`.slice(0, 40)};
  }
  function duplicate(show) {
    copySeed = {from: show.id, show: JSON.parse(JSON.stringify(show))};
    location.hash = `#/celebrations/copy/${show.id}`;
  }

  // ---------------------------------------------------------------- colours to preview in
  function palPicker() {
    const list = pals();
    const sw = (p) => h('span', {class: 'cb-palsw'}, h('i', {style: {background: p.primary}}), h('i', {style: {background: p.secondary}}));
    if (list.length < 2) return h('div', {class: 'cb-pal', title: 'Previews use these colours'}, sw(list[0]), h('span', null, list[0].name));
    const select = h('select', {class: 'select', 'aria-label': 'Preview in these team colours', onChange: (e) => {
      palKey = e.target.value;
      if (ed) ed.repaint(); else drawList();
    }}, list.map((p) => h('option', {value: p.key, selected: p.key === pal().key}, p.name)));
    return h('label', {class: 'cb-pal'}, sw(pal()), select);
  }

  // ---------------------------------------------------------------- the list
  function thumb(show, p) {
    const lanes = data.roles.filter((r) => r.id === 'team' || show.lanes[r.id]?.length);
    return h('div', {class: 'cb-thumb', 'aria-hidden': 'true'}, lanes.map((r) => h('div', {class: 'cb-thumb-lane'},
      show.lanes[r.id].map((c) => clipFill(c, p, show.length)))));
  }

  /**
   * A block's fill: a stripe per light it plays differently on (dance: two, every other light; chase and
   * sparkle: four, to show the movement), else one gradient. at: {i, n} draws it as light i of n sees it.
   */
  function clipFill(c, p, length, at = null) {
    const P = S.palFrom(p);
    const n = at ? at.n : c.fx === 'dance' ? 2 : MOVES.has(c.fx) ? 4 : 1;
    const stripes = at ? [at.i] : Array.from({length: n}, (_, i) => i);
    const style = length ? {left: (c.start / length) * 100 + '%', width: (Math.min(c.dur, length - c.start) / length) * 100 + '%'} : {};
    return h('div', {class: ['cb-fill', 'fx-' + c.fx], style},
      stripes.map((i) => h('span', {style: {background: S.clipGradient(c, P, i, n)}})));
  }

  function momentSelect(m) {
    const mine = data.shows.filter((s) => !s.builtin), built = data.shows.filter((s) => s.builtin);
    const def = showById(m.default);
    const opt = (s) => h('option', {value: s.id, selected: m.show === s.id}, s.name);
    return h('select', {class: 'select', 'aria-label': `Celebration for ${m.label}`, onChange: async (e) => {
      const v = e.target.value || null;
      m.show = v;
      await act('celebrations', {moment: m.key, show: v});
      drawList();
    }},
    h('option', {value: '', selected: !m.show}, `${def?.name || 'Default'} (default)`),
    mine.length ? h('optgroup', {label: 'Yours'}, mine.map(opt)) : null,
    h('optgroup', {label: 'Built in'}, built.map(opt)));
  }

  // A tab per sport you follow, then who does what (your lights' roles) and the library of celebrations. A sport
  // has a switch of its own, and each of its moments one: off, nothing plays and the lights carry on as they were.
  let tab = localStorage.getItem('gdl.cb.tab') || '';
  const LIB = 'library', WHO = 'lights';
  const tabId = (id) => 'cb-tab-' + id.toLowerCase().replace(/[^a-z0-9]+/g, '-');

  function drawList() {
    const p = pal();
    const groups = [];
    for (const m of data.moments) {
      let g = groups.find((x) => x.name === m.group);
      if (!g) groups.push(g = {name: m.group, items: []});
      g.items.push(m);
    }
    const tabs = [...groups.map((g) => ({id: g.name, name: g.name, g, sp: sportOf(g)})), {id: WHO, name: 'Lights'}, {id: LIB, name: 'Library'}];
    const cur = tabs.find((t) => t.id === tab) || tabs[0];
    const pick = (id) => {
      tab = id;
      localStorage.setItem('gdl.cb.tab', id);
      drawList();
      root.querySelector('.cb-tab[aria-selected="true"]')?.focus({preventScroll: true});
    };

    const tabBar = h('div', {class: 'cb-tabs', role: 'tablist', 'aria-label': 'Celebrations by sport', onKeydown: (e) => {
      const i = tabs.indexOf(cur);
      const to = {ArrowRight: i + 1, ArrowLeft: i - 1, Home: 0, End: tabs.length - 1}[e.key];
      if (to === undefined) return;
      e.preventDefault();
      pick(tabs[(to + tabs.length) % tabs.length].id);
    }});
    const drawTabs = () => mount(tabBar, tabs.map((t) => {
      const n = t.g?.items.length, on = t.g?.items.filter((m) => m.on).length, off = t.sp && !t.sp.on;
      const count = off ? 'Off' : t.g ? (on < n ? `${on}/${n}` : null) : t.id === WHO ? String(allLights().length) : String(data.shows.filter((s) => s.id !== 'none').length);
      return h('button', {type: 'button', role: 'tab', id: tabId(t.id), class: ['cb-tab', t.id === WHO && 'right', off && 'off'], 'aria-selected': String(t === cur),
        'aria-controls': 'cb-tabpanel', tabindex: t === cur ? '0' : '-1', title: off ? `${t.name} is off` : t.g && on < n ? `${on} of ${n} moments on` : null, onClick: () => pick(t.id)},
      t.g ? null : icon(t.id === WHO ? 'bulb' : 'layers', 15), h('span', null, t.name), count ? h('span', {class: 'cb-tab-n num'}, count) : null);
    }));
    drawTabs();

    const noLights = !haLights().length;
    mount(root, h('div', {class: 'page cb-page'},
      h('div', {class: 'page-head'},
        h('div', {class: 'titles'},
          h('div', {class: 'eyebrow'}, 'What the lights do'),
          h('h1', {class: 'h1'}, 'Celebrations'),
          h('p', {class: 'prose small'}, 'What the lights do, sport by sport: switch a sport on or off, pick what plays for each moment, and which lights join in. Every change fades on the bulb itself, and nothing flashes faster than about once a second.')),
        h('div', {class: 'actions'}, palPicker(),
          h('a', {class: 'btn btn-primary', href: '#/celebrations/new'}, icon('plus', 16, 2), 'New celebration'))),
      data.error ? h('div', {class: 'notice bad', style: 'margin-bottom:16px'}, icon('alert', 16), h('div', null, data.error)) : null,
      noLights ? h('div', {class: 'notice', style: 'margin-bottom:16px'}, icon('info', 16),
        h('div', null, 'No lights are picked yet, so celebrations have nothing to play on. ', h('a', {href: '#/lights'}, 'Pick your lights'), '.')) : null,
      tabBar,
      h('div', {class: 'cb-tabpanel', id: 'cb-tabpanel', role: 'tabpanel', 'aria-labelledby': tabId(cur.id)},
        cur.g ? sportPanel(cur.g, p, drawTabs, pick) : cur.id === WHO ? whoDoesWhat() : library(p),
        !groups.length ? h('div', {class: 'notice', style: 'margin-top:16px'}, icon('info', 16),
          h('div', null, 'Follow a team to pick what plays when it scores. ', h('a', {href: '#/teams'}, 'Your teams'), '.')) : null)));
  }

  /** A sport's settings (shows.sport): on, look (team colours during the game), opp (their scores), win. */
  const sportOf = (g) => {
    let sp = data.sports.find((x) => x.name === g.name);
    if (!sp) data.sports.push(sp = {key: g.items[0]?.key.split(':')[0], name: g.name, on: true, look: true, opp: true, win: 'full', teams: []});
    return sp;
  };

  /**
   * One sport, with its own switch (off: the lights do nothing in its games) and four parts: the game (team
   * colours during it, who has the ball, the start, flags), your team (each kind of score, first downs), their
   * team (each kind of score of theirs, under one switch) and the result (the win, how long it runs, the loss).
   * Each moment: a switch, what plays, which lights join in, open it on the timeline, try it.
   */
  function sportPanel(g, p, drawTabs, pick) {
    const sp = sportOf(g);
    const teams = sp.teams || [];
    const rows = new Map(), paints = [];
    const repaint = () => { for (const f of paints) f(); drawTabs(); };
    async function setSport(fields) {
      const old = {...sp};
      Object.assign(sp, fields);
      repaint();
      const j = await act('sport', {sport: sp.key, ...fields});
      Object.assign(sp, j ? j.sport : old);
      repaint();
    }
    const row = (m) => {
      const s = shownFor(m);
      const sub = h('span', {class: 'cb-m-sub'});
      const win = m.key.endsWith(':win') ? seg([['full', 'Full, 2 min'], ['short', 'Short, 10 s']], sp.win, (v) => setSport({win: v}), 'seg-sm cb-win-len') : null;
      const el = h('div', {class: 'cb-moment', dataset: {key: m.key}},
        h('label', {class: 'switch cb-m-switch', title: m.on ? `On: plays a celebration for ${m.label.toLowerCase()}` : 'Off: nothing plays'},
          h('input', {type: 'checkbox', role: 'switch', checked: m.on, 'aria-label': m.label, onChange: (e) => setOn(m, e.target.checked)}),
          h('span', {class: 'track'})),
        h('div', {class: 'cb-m-text'}, h('b', null, m.label), sub, win),
        h('div', {class: 'cb-m-mini', 'aria-hidden': 'true', title: s?.name}, s ? s.lanes.team.map((c) => clipFill(c, p, s.length)) : null),
        momentSelect(m),
        lightsChip(m),
        s ? h('a', {class: 'btn btn-ghost btn-icon btn-sm cb-m-edit', href: `#/celebrations/edit/${s.id}`, title: `Open ${s.name} on the timeline`,
          'aria-label': `Open ${s.name} on the timeline`}, icon('edit', 15)) : h('span'),
        h('button', {class: 'btn btn-ghost btn-icon btn-sm cb-m-try', title: `Try it: plays the ${m.label.toLowerCase()} on your lights`,
          'aria-label': `Try ${m.label}`, onClick: () => act('play', m.try)}, icon('play', 15)));
      const paint = () => {
        el.classList.toggle('off', !m.on);
        el.querySelector('input').checked = m.on;
        mount(sub, m.on ? null : 'Off · the lights carry on as they were');
      };
      paint();
      rows.set(m.key, paint);
      return el;
    };
    const countEl = h('span', {class: 'cb-sport-n hint num'});
    const recount = () => { drawTabs(); mount(countEl, `${g.items.filter((m) => m.on).length} of ${g.items.length} moments on`); };
    async function setOn(m, on) {
      m.on = on;
      rows.get(m.key)?.();
      recount();
      const j = await act('celebrations', {moment: m.key, on});
      if (!j) { m.on = !on; rows.get(m.key)?.(); recount(); return; }
      // a flag and a challenge share one switch in the settings, so one can bring the other along
      for (const x of j.moments || []) {
        const y = data.moments.find((k) => k.key === x.key);
        if (y && y.on !== x.on) { y.on = x.on; rows.get(y.key)?.(); }
      }
      recount();
    }
    recount();

    // the sport's own switch
    const names = teams.map((t) => t.name);
    const games = names.length === 1 ? `${names[0]} games` : names.length === 2 ? `${names[0]} and ${names[1]} games`
      : `${g.name.toLowerCase()} games`;
    const master = h('input', {type: 'checkbox', role: 'switch', 'aria-label': `Lights for ${g.name.toLowerCase()} games`,
      onChange: (e) => setSport({on: e.target.checked})});
    const masterText = h('span', {class: 'text'});
    const offNote = h('div', {class: 'cb-sport-off'});
    const colHead = h('div', {class: 'cb-m-head', 'aria-hidden': 'true'}, h('span', {class: 'c-moment'}, 'Moment'), h('span', {class: 'c-plays'}, 'Celebration'),
      allLights().length ? h('span', {class: 'c-lights'}, 'Lights') : null);

    const side = (s) => g.items.filter((m) => (m.side || 'us') === s);
    const football = g.items.find((m) => m.key.startsWith('football:'));
    const sec = (cls, ic, title, hint, extra, body) => h('div', {class: ['cb-sec', cls]},
      h('div', {class: 'cb-sec-head'},
        h('span', {class: 'cb-sec-ic', 'aria-hidden': 'true'}, ic),
        h('div', {class: 'cb-sec-titles'}, h('b', null, title), h('span', {class: 'hint'}, hint)), extra),
      h('div', {class: 'cb-moment-list'}, body));
    const tp = teams[0] || p;   // this sport's first team's colours
    const ours = h('span', {class: 'cb-sec-pal'}, h('i', {style: {background: tp.primary}}), h('i', {style: {background: tp.secondary}}));
    const panel = h('section', {class: 'panel cb-sport'},
      h('div', {class: 'cb-sport-head'},
        h('div', {class: 'titles'}, h('div', {class: 'h2'}, g.name),
          h('p', {class: 'hint'}, `What the lights do in ${games}. Set here for the whole sport, whichever of your teams is playing.`)),
        h('div', {class: 'cb-sport-side'},
          h('label', {class: 'switch cb-sport-switch'}, master, h('span', {class: 'track'}), masterText), countEl)),
      offNote,
      colHead,
      sec('cb-sec-game', icon('clock', 15), 'The game', football ? 'Either team: team colours, who has the ball, the kickoff and flags.' : 'Either team: team colours and the start.', null,
        [lookRow(sp, setSport, paints, pick), football ? ballRow(football.try.league, sp, paints) : null, side('game').map(row)]),
      sec('cb-sec-us', ours, 'Your team', 'When your team does it: the full show, in your colours.', null, side('us').map(row)),
      side('them').length ? theirSection(sec, side('them').map(row), sp, setSport, paints) : null,
      side('end').length ? sec('cb-sec-end', icon('trophy', 15), 'The result', 'At the final whistle, once it’s on your TV.', null, side('end').map(row)) : null);
    paints.push(() => {
      master.checked = sp.on;
      panel.classList.toggle('sport-off', !sp.on);
      mount(masterText, sp.on ? 'On' : 'Off');
      mount(offNote, sp.on ? null : [icon('info', 16), h('div', null, h('b', null, `${g.name} is off. `),
        `The lights stay as they are in ${games}: nothing below plays. The Game page still follows the score.`)]);
    });
    repaint();
    return panel;
  }

  /** Their team: each kind of score of theirs, with one switch for the whole sport. */
  function theirSection(sec, list, sp, setSport, paints) {
    const input = h('input', {type: 'checkbox', role: 'switch', 'aria-label': 'Their scores', onChange: (e) => setSport({opp: e.target.checked})});
    const label = h('span', {class: 'text'});
    const note = h('p', {class: 'cb-sec-note hint'});
    const el = sec('cb-sec-them', icon('users', 15), 'Their team', 'When the other team scores: a shorter show, in their colours.',
      h('label', {class: 'switch cb-them-switch'}, input, h('span', {class: 'track'}), label), [note, list]);
    paints.push(() => {
      input.checked = sp.opp;
      mount(label, sp.opp ? 'On' : 'Off');
      el.classList.toggle('none', !sp.opp);
      mount(note, sp.opp ? null : `Off: nothing plays when the other team scores, in any ${sp.name.toLowerCase()} game.`);
    });
    return el;
  }

  /** Football: the lights that show who has the ball (your colours while you have it, theirs while they do). */
  function ballRow(league, sp, paints) {
    const ballIds = () => data.roles.filter((r) => r.game === 'ball').flatMap((r) => data.lights[r.id] || []);
    const sub = h('span', {class: 'cb-m-sub'});
    const chip = h('button', {class: 'btn btn-ghost btn-sm cb-lights', onClick: () => openBall()});
    const input = h('input', {type: 'checkbox', role: 'switch', 'aria-label': 'Who has the ball', onChange: async (e) => {
      const v = e.target.checked;
      data.ball = v;
      paint();
      const j = await act('celebrations', {moment: 'football:ball', on: v});
      if (!j) { data.ball = !v; paint(); }
    }});
    const el = h('div', {class: 'cb-moment cb-ball'},
      h('label', {class: 'switch cb-m-switch'}, input, h('span', {class: 'track'})),
      h('div', {class: 'cb-m-text'}, h('b', null, 'Who has the ball'), sub),
      chip, h('span'),
      h('button', {class: 'btn btn-ghost btn-icon btn-sm cb-m-try', title: 'Try it: their ball, for a few seconds', 'aria-label': 'Try who has the ball',
        onClick: () => act('play', {league, kind: 'opp_ball'})}, icon('play', 15)));
    const paint = () => {
      const ids = ballIds(), on = data.ball !== false;
      input.checked = on;
      el.classList.toggle('off', !on);
      el.classList.toggle('empty', !ids.length);
      const what = ids.length === 1 ? nameOf(ids[0]) : plural(ids.length, 'light');
      mount(sub, !on ? `Off · ${ids.length ? what + ' stay' + (ids.length === 1 ? 's' : '') : 'the lights stay'} in your team’s colours`
        : !ids.length ? 'Pick a light to show it: your colours while you have the ball, theirs while they do.'
        : !sp.look ? `${what}: needs Team colours during the game, above`
        : `${what} ${ids.length === 1 ? 'wears' : 'wear'} your colours while you have the ball, theirs while they do.`);
      mount(chip, icon('ball', 15), h('span', {class: 'num'}, ids.length ? plural(ids.length, 'light') : 'Pick'));
      chip.classList.toggle('some', !ids.length && on);
      chip.title = ids.length ? 'Change which lights show who has the ball' : 'Pick the lights that show who has the ball';
    };
    paints.push(paint);
    return el;
  }

  /** The lights that show who has the ball: tick any colour light you picked. Nothing changes on the lights. */
  function openBall() {
    if (!data.ha || !cat) return toast(!data.ha ? 'Connect Home Assistant first: your lights come from it.' : 'Home Assistant isn’t answering right now. Try again in a moment.', 'warn');
    const picks = picksNow();
    const ids = Object.keys(picks).filter((i) => entity(i)?.kind === 'color').sort((a, b) => nameOf(a).localeCompare(nameOf(b)));
    const isBall = (i) => roleById(picks[i])?.game === 'ball';
    const list = h('div', {class: 'cb-lo-list'});
    const areaName = (a) => cat.areas.find((x) => x.id === a)?.name || 'No room';
    let busy = false;
    async function ballRole() {
      const r = data.roles.find((x) => x.game === 'ball');
      if (r) return r.id;
      const own = data.roles.filter((x) => !x.builtin);
      if (own.length >= S.MAX_ROLES) {
        toast('You have as many roles as you can. Make one of them “Who has the ball” in Lights › Roles.', 'warn');
        return null;
      }
      const res = await api('roles', {roles: [...own.map(({id, name, game}) => ({id, name, game})),
        {id: 'r_ball' + Math.random().toString(36).slice(2, 6), name: 'Who has the ball', game: 'ball'}]});
      data.roles = res.roles;
      return data.roles.find((x) => x.game === 'ball')?.id || null;
    }
    async function flip(i) {
      if (busy) return;
      busy = true;
      try {
        const to = isBall(i) ? 'team' : await ballRole();
        if (!to) return;
        picks[i] = to;
        await setRoles({[i]: to});
      } catch (e) {
        toast(`Couldn’t save: ${e.message}`, 'bad');
      } finally {
        busy = false;
        paint();
      }
    }
    function paint() {
      const rooms = new Map();
      for (const i of ids) {
        const a = entity(i).area || '';
        if (!rooms.has(a)) rooms.set(a, []);
        rooms.get(a).push(i);
      }
      mount(list, !ids.length ? h('p', {class: 'hint'}, 'None of the lights you picked can show colours. ', h('a', {href: '#/lights'}, 'Pick a colour light'), '.')
        : [...rooms.keys()].sort((a, b) => areaName(a).localeCompare(areaName(b))).map((a) => h('div', {class: 'cb-lo-room'},
          h('div', {class: 'cb-lo-room-head'}, h('b', null, areaName(a))),
          rooms.get(a).map((i) => {
            const on = isBall(i), was = roleById(picks[i]);
            return h('button', {type: 'button', class: ['cb-lo-row', !on && 'out'], 'aria-pressed': String(on), onClick: () => flip(i)},
              h('span', {class: 'check', 'aria-hidden': 'true', 'aria-checked': String(on)}, icon('check', 14, 2.6)),
              swatch(entity(i), 'sm'), h('span', {class: 'ellipsis'}, nameOf(i)),
              h('span', {class: 'faint xs'}, on ? 'Shows who has the ball' : was?.name || ''));
          }))));
    }
    paint();
    const s = sheet('Lights that show who has the ball',
      h('div', {class: 'cb-lo'},
        h('p', {class: 'hint'}, 'During football games these wear your team’s colours while you have the ball and the other team’s while they do. In celebrations they play along with your team-colour lights. Picking one doesn’t change it now.'),
        list),
      [h('button', {class: 'btn', onClick: () => act('play', {league: data.moments.find((m) => m.key.startsWith('football:'))?.try.league || 'nfl', kind: 'opp_ball'})},
        icon('play', 15), 'Try it on my lights'), h('span', {class: 'spacer'}), h('button', {class: 'btn btn-primary', onClick: () => s.close()}, 'Done')]);
  }

  /** Team colours during the game, for one sport: lights in a team-colours role wear the team's colours all
   * game, or every light stays as it is until a celebration plays (the sport's "look"). */
  function lookRow(sp, setSport, paints, pick) {
    const sub = h('span', {class: 'cb-m-sub'});
    const input = h('input', {type: 'checkbox', role: 'switch', 'aria-label': 'Team colours during the game', onChange: (e) => setSport({look: e.target.checked})});
    const el = h('div', {class: 'cb-moment cb-look'},
      h('label', {class: 'switch cb-m-switch'}, input, h('span', {class: 'track'})),
      h('div', {class: 'cb-m-text'}, h('b', null, 'Team colours during the game'), sub),
      h('button', {type: 'button', class: 'btn btn-ghost btn-sm cb-look-who', onClick: () => pick(WHO)}, icon('bulb', 15), 'Who does what'));
    paints.push(() => {
      input.checked = sp.look;
      el.classList.toggle('off', !sp.look);
      mount(sub, sp.look
        ? `Lights in a team-colours role wear your team’s colours from ${data.pregame_minutes ?? 60} minutes before the start to the end. The rest stay as they are.`
        : 'Off: every light stays as it is until a celebration plays, then goes back to how it was.');
    });
    return el;
  }

  /** Who does what: your lights, role by role, with a menu on each to move it, and the Roles sheet. */
  function whoDoesWhat() {
    const head = h('div', {class: 'cb-lib-head cb-who-head'},
      h('div', {class: 'titles'}, h('div', {class: 'h2'}, 'Who does what'),
        h('p', {class: 'hint'}, 'Each light you picked is in a role. A role has a look during the game and a lane in every celebration, so lights in the same role move together.')),
      h('div', {class: 'actions'},
        h('a', {class: 'btn btn-ghost btn-sm', href: '#/lights'}, icon('check', 15), 'Pick lights'),
        cat && data.ha ? h('button', {class: 'btn btn-sm', onClick: () => openRoles()}, icon('sliders', 15), 'Roles') : null));
    if (!data.ha || !cat) {
      return h('div', {class: 'cb-who'}, head, h('div', {class: 'notice'}, icon('info', 16), h('div', null, !data.ha
        ? ['Connect Home Assistant first: your lights come from it. ', h('a', {href: '#/settings/connections'}, 'Connections'), '.']
        : 'Home Assistant isn’t answering right now, so your lights can’t be listed. Try again in a moment.')));
    }
    const picks = picksNow();
    const playing = (i) => {
      const r = roleById(picks[i]);
      return r && fits(r, entity(i)) ? r.id : defaultRole(entity(i));
    };
    const ids = Object.keys(picks).filter((i) => entity(i));
    const areaName = (a) => cat.areas.find((x) => x.id === a)?.name || 'No room';
    const lightRow = (i) => {
      const e = entity(i), cur = roleById(playing(i));
      const sel = h('select', {'aria-label': `Role for ${e.name}`, onChange: (ev) => {
        const v = ev.target.value;
        if (v === '+new') { ev.target.value = cur.id; return openRoles(e); }
        setRoles({[i]: v});
      }},
      data.roles.filter((r) => fits(r, e)).map((r) => h('option', {value: r.id, selected: r.id === cur.id}, r.name)),
      data.roles.filter((r) => !r.builtin).length < S.MAX_ROLES ? h('option', {value: '+new'}, 'New role…') : null);
      return h('div', {class: 'cb-who-row'}, swatch(e, 'sm'),
        h('div', {class: 'cb-who-name'}, h('span', {class: 'ellipsis'}, e.name), h('span', {class: 'faint xs ellipsis'}, areaName(e.area))),
        h('label', {class: ['role-pick', cur.game], title: roleHint(cur)}, roleMark(cur), sel, icon('chevDown', 14)));
    };
    return h('div', {class: 'cb-who'}, head,
      !ids.length ? h('div', {class: 'notice'}, icon('info', 16),
        h('div', null, 'No lights picked yet. ', h('a', {href: '#/lights'}, 'Pick the lights'), ' GamedayLights can use, then come back to say what each one does.')) : null,
      h('div', {class: 'cb-who-grid'}, data.roles.map((r) => {
        const mine = ids.filter((i) => playing(i) === r.id).sort((a, b) => nameOf(a).localeCompare(nameOf(b)));
        return h('section', {class: 'panel cb-role'},
          h('div', {class: 'cb-role-head'}, h('span', {class: ['role-icon', r.game]}, roleMark(r)),
            h('div', {class: 'titles'}, h('b', null, r.name), h('span', {class: 'hint'}, roleHint(r))),
            h('span', {class: 'faint xs num'}, plural(mine.length, 'light'))),
          mine.length ? h('div', {class: 'cb-role-lights'}, mine.map(lightRow))
            : h('p', {class: 'hint cb-role-empty'}, 'No lights in it yet. Move one here with the menu beside it.'));
      })));
  }

  /** Your picks as Home Assistant has them: entity -> role id. */
  const picksNow = () => Object.fromEntries((cat?.entities || []).filter((e) => e.role).map((e) => [e.id, e.role]));

  /** Move lights into roles (changes: entity -> role id), save, and redraw. Nothing changes on the lights. */
  async function setRoles(changes) {
    const picks = {...picksNow(), ...changes};
    for (const e of cat.entities) if (e.id in changes) e.role = changes[e.id];
    relight();
    drawList();
    try {
      await api('devices/update', {id: cat.device, lights: picks});
    } catch (e) {
      toast(`Couldn’t save: ${e.message}`, 'bad');
    }
  }

  /** data.lights (role -> lights) again, from the picks. */
  function relight() {
    const picks = picksNow();
    const playing = (i) => { const r = roleById(picks[i]); return r && fits(r, entity(i)) ? r.id : defaultRole(entity(i)); };
    data.lights = Object.fromEntries(data.roles.map((r) => [r.id, Object.keys(picks).filter((i) => playing(i) === r.id)]));
  }

  /** The Roles sheet. assign: a light to put in the role it adds. */
  function openRoles(assign = null) {
    const picks = picksNow();
    editRoles({allRoles: data.roles, picks, assign, onSaved: (next, put) => {
      const old = data.roles;
      data.roles = next;
      let changed = settle(picks, next, old, entity);
      if (put && fits(next.find((r) => r.id === put[1]), entity(put[0]))) { picks[put[0]] = put[1]; changed = true; }
      toast('Roles saved.', 'ok');
      if (changed) setRoles(picks); else { relight(); drawList(); }
    }});
  }

  /** Every celebration: yours first, then the built-in ones. */
  function library(p) {
    const usedFor = (s) => [...new Set(data.moments.filter((m) => m.on && shownFor(m)?.id === s.id).map((m) => m.label))];
    const card = (s) => {
      const used = usedFor(s);
      return h('div', {class: 'cb-card-wrap'}, h('a', {class: 'cb-card', href: `#/celebrations/edit/${s.id}`},
        thumb(s, p),
        h('div', {class: 'cb-card-body'},
          h('div', {class: 'cb-card-top'}, h('b', null, s.name),
            h('span', {class: 'cb-card-meta mono'}, s.length ? secs(s.length) : '—', s.loop ? ' · repeats' : '', s.end === 'hold' ? ' · stays' : '')),
          s.about ? h('p', {class: 'hint'}, s.about) : null,
          used.length ? h('div', {class: 'cb-used'}, icon('check', 13, 2.2), h('span', null, used.slice(0, 3).join(', ') + (used.length > 3 ? ` +${used.length - 3}` : ''))) : null)),
      h('a', {class: 'btn btn-sm cb-card-dup', href: `#/celebrations/copy/${s.id}`, onClick: () => { copySeed = null; },
        title: `Duplicate ${s.name}: a new celebration that starts as a copy of it`, 'aria-label': `Duplicate ${s.name}`}, icon('copy', 14), 'Duplicate'));
    };
    const mine = data.shows.filter((s) => !s.builtin), built = data.shows.filter((s) => s.builtin && s.id !== 'none');
    return h('div', {class: 'cb-lib'},
      h('section', null,
        h('div', {class: 'cb-lib-head'}, h('div', {class: 'h2'}, 'Yours'), h('span', {class: 'hint'}, mine.length ? plural(mine.length, 'celebration') : 'Nothing of your own yet.')),
        h('div', {class: 'cb-cards'}, mine.map(card),
          h('a', {class: 'cb-card cb-card-new', href: '#/celebrations/new'},
            h('span', {class: 'cb-new-ic'}, icon('plus', 18, 2)), h('b', null, 'New celebration'),
            h('span', {class: 'hint'}, 'Lay out blocks on a timeline, a row per light.')))),
      h('section', null,
        h('div', {class: 'cb-lib-head'}, h('div', {class: 'h2'}, 'Built in'),
          h('span', {class: 'hint'}, 'Open one to see it on the timeline, or duplicate it to start one of your own from it.')),
        h('div', {class: 'cb-cards'}, built.map(card))));
  }

  // ---------------------------------------------------------------- which lights join in, per moment
  function lightsChip(m) {
    const all = allLights();
    if (!all.length) return h('span');
    const out = (m.left_out || []).filter((i) => all.includes(i));
    const n = all.length - out.length;
    return h('button', {class: ['btn', 'btn-ghost', 'btn-sm', 'cb-lights', out.length && 'some', !n && 'none'],
      title: !n ? 'No lights join in. Change which.' : out.length ? `${n} of ${all.length} lights join in. Change which.` : 'Every light joins in. Change which.',
      'aria-label': `Lights for ${m.label}: ${!n ? 'none' : out.length ? `${n} of ${all.length}` : 'all'}`, onClick: () => openLights(m)},
    icon('bulb', 15), h('span', {class: 'num'}, !n ? 'None' : out.length ? `${n} of ${all.length}` : 'All lights'));
  }

  function openLights(m) {
    const out = new Set((m.left_out || []).filter((i) => allLights().includes(i)));
    const md = mapData();
    let floor = md?.floors[0]?.id ?? '';
    let plan = null, preview = null;
    const p = S.palFrom(pal());
    const save = debounce(() => {
      m.left_out = [...out];
      api('celebrations', {moment: m.key, left_out: m.left_out}).catch((e) => toast(`Couldn’t save: ${e.message}`, 'bad'));
      drawList();
    }, 350);
    const toggleIds = (ids, on) => { for (const i of ids) on ? out.delete(i) : out.add(i); save(); paint(); };
    const show = () => showById(m.show) || showById(m.default);
    const pt = () => painter({show: show(), pal: p, map: data.map, roles: data.roles, lights: data.lights, out, entity});

    const summary = h('div', {class: 'cb-lo-summary'});
    const mapBox = h('div', {class: 'cb-lo-map'});
    const list = h('div', {class: 'cb-lo-list'});
    const previewBtn = h('button', {class: 'btn btn-sm', onClick: () => (preview ? stopPreview() : startPreview())});

    function paint() {
      const all = allLights(), n = all.filter((i) => !out.has(i)).length;
      mount(summary,
        h('div', null, h('b', {class: 'num'}, n === all.length ? 'Every light' : `${n} of ${all.length} lights`),
          h('span', {class: 'hint'}, n === all.length ? ' joins in.' : ' join in. The rest stay as they are.')),
        h('span', {class: 'spacer'}),
        h('button', {class: 'btn btn-ghost btn-sm', disabled: n === all.length, onClick: () => toggleIds(all, true)}, 'All'),
        h('button', {class: 'btn btn-ghost btn-sm', disabled: n === 0, onClick: () => toggleIds(all, false)}, 'None'));
      if (plan) { plan.set({}); if (!preview) plan.paint((id) => (out.has(id) ? null : pt().rest(id))); }
      drawRows();
    }
    function drawMap() {
      plan?.destroy(); plan = null;
      if (!md) return mount(mapBox, h('p', {class: 'hint cb-lo-nomap'}, icon('map', 15), ' Put your lights on the ', h('a', {href: '#/lights/map'}, 'light map'), ' to pick them on a floor plan.'));
      plan = createPlan({map: data.map, floor, rooms: md.rooms, lights: md.lights, labels: false,
        pinClass: (id) => (out.has(id) ? 'out' : ''), pinTitle: (id) => `${nameOf(id)}: ${out.has(id) ? 'sits this one out' : 'joins in'}. Tap to change.`,
        onPinClick: (id) => toggleIds([id], out.has(id))});
      mount(mapBox,
        md.floors.length > 1 ? seg(md.floors.map((f) => [f.id, f.name]), floor, (v) => { floor = v; stopPreview(); drawMap(); }, 'seg-sm') : null,
        plan.el,
        h('div', {class: 'cb-lo-mapfoot'}, h('span', {class: 'hint'}, 'Tap a light to leave it out, or bring it back.'), h('span', {class: 'spacer'}), previewBtn));
      paintPreviewBtn();
      paint();
    }
    function startPreview() {
      if (!plan || !show()) return;
      const x = pt();
      preview = {t0: performance.now(), raf: 0};
      const tick = () => {
        const t = (performance.now() - preview.t0) / 1000;
        if (t > x.length) return stopPreview();
        plan.paint(x.at(t));
        preview.raf = requestAnimationFrame(tick);
      };
      preview.raf = requestAnimationFrame(tick);
      paintPreviewBtn();
    }
    function stopPreview() {
      if (!preview) return;
      cancelAnimationFrame(preview.raf); preview = null;
      paintPreviewBtn(); paint();
    }
    function paintPreviewBtn() { mount(previewBtn, icon(preview ? 'stop' : 'play', 14), preview ? 'Stop' : 'Preview'); }

    function drawRows() {
      const r = rank(data.map);
      const rooms = new Map();
      for (const id of haLights()) {
        const area = entity(id)?.area || '';
        if (!rooms.has(area)) rooms.set(area, []);
        rooms.get(area).push(id);
      }
      const areaName = (a) => cat?.areas.find((x) => x.id === a)?.name || (a ? pretty(a) : cat ? 'No room' : 'Home Assistant lights');
      // rooms floor by floor (as Home Assistant lists them), then left to right as on the map
      const floorAt = (a) => { const f = cat?.areas.find((x) => x.id === a)?.floor; const k = cat?.floors.findIndex((x) => x.id === f) ?? -1; return k < 0 ? 1e3 : k; };
      const first = (a) => Math.min(...rooms.get(a).map((i) => r.get(i) ?? 1e6));
      const order = [...rooms.keys()].sort((a, b) => floorAt(a) - floorAt(b) || first(a) - first(b) || areaName(a).localeCompare(areaName(b)));
      const group = (title, ids) => {
        const n = ids.filter((i) => !out.has(i)).length;
        const state = n === 0 ? false : n === ids.length ? true : 'mixed';
        return h('div', {class: 'cb-lo-room'},
          h('div', {class: 'cb-lo-room-head'}, check(state, () => toggleIds(ids, state !== true), `Every light in ${title}`), h('b', null, title),
            h('span', {class: 'faint xs'}, `${n}/${ids.length}`)),
          ids.map((id) => {
            const e = entity(id), on = !out.has(id);
            const role = roleOfLight(id)?.name || 'Twinkly';
            return h('button', {type: 'button', class: ['cb-lo-row', !on && 'out'], 'aria-pressed': String(on), onClick: () => toggleIds([id], !on)},
              h('span', {class: 'check', 'aria-hidden': 'true', 'aria-checked': String(on)}, icon('check', 14, 2.6)),
              e ? swatch(e, 'sm') : h('span', {class: 'swatch sm', style: {'--c': p.primary ? `rgb(${p.primary.join(' ')})` : '#888'}}),
              h('span', {class: 'ellipsis'}, nameOf(id)), h('span', {class: 'faint xs'}, role));
          }));
      };
      mount(list,
        order.map((a) => group(areaName(a), rooms.get(a).sort((x, y) => (r.get(x) ?? 1e6) - (r.get(y) ?? 1e6)))),
        data.pixels.length ? group('Twinkly', data.pixels.map((x) => x.id)) : null);
    }

    const s = sheet(`Lights for ${m.label.toLowerCase()}`,
      h('div', {class: 'cb-lo'},
        h('p', {class: 'hint'}, m.side === 'them' ? `Which lights join in for ${m.label.toLowerCase()} (${m.group.toLowerCase()}).`
          : `Which lights join in for a ${m.group.toLowerCase()} ${m.label.toLowerCase()}.`,
          ' A light that sits it out keeps doing what it was doing.'),
        summary, mapBox, list),
      [h('button', {class: 'btn', onClick: () => act('play', m.try)}, icon('play', 15), 'Try it on my lights'),
        h('span', {class: 'spacer'}),
        h('button', {class: 'btn btn-primary', onClick: () => close()}, 'Done')]);
    s.el.classList.add('sheet-wide');
    const close = () => { stopPreview(); plan?.destroy(); s.close(); };
    s.el.querySelector('.sheet-head button')?.addEventListener('click', () => { stopPreview(); plan?.destroy(); });
    drawMap();
  }

  // ---------------------------------------------------------------- the editor
  function openEditor(source, isNew) {
    ed = editor(source, isNew);
  }

  function editor(source, isNew) {
    let show = S.clean(JSON.parse(JSON.stringify(source)));
    show.builtin = !!source.builtin;
    let sel = null;              // {lane, i}: the block selected, when it's one
    let many = new Set();        // the blocks selected, when there are several (the clips themselves)
    let picking = false;         // Select is on: a tap adds a block to the selection or takes it away
    let dropMode = localStorage.getItem('gdl.cb.drop') === 'copy' ? 'copy' : 'move';   // a block dragged onto another row
    let dirty = isNew;
    let t = 0;                   // playhead, seconds
    let playing = null;          // {start (performance.now - t*1000), raf}
    let view = 0;                // seconds the timeline shows (frozen while dragging)
    let pps = 40;                // pixels per second
    let zoom = 1, fit = 600;     // zoom 1: the whole celebration fits the width (fit, in pixels)
    let rowsNow = [];            // the rows drawn (timelineRows())
    let drag = null;             // {cancel(), key(e)} while a block is being dragged
    const step = () => (pps >= 160 ? FINE : SNAP);   // finer when zoomed in
    const snap = (v) => r2(Math.round(v / step()) * step());
    let confirmLeave = false, confirmDelete = false;
    let active = null;           // the lane Add puts a block on, when no block is selected
    const collapsed = new Set(JSON.parse(localStorage.getItem('gdl.cb.collapsed') || '[]'));   // roles with their lights hidden
    const undo = [];

    // -- which lights play what
    const order = rank(data.map);
    const kindOf = (id) => entity(id)?.kind || (id.startsWith('switch.') ? 'onoff' : 'color');
    const flashRole = () => roleById('flash') || S.BUILTIN_ROLES[1];
    /** The role a light plays as: its own, except that a light that can't show colours can't wear team colours. */
    const playsAs = (id) => { const r = roleOfLight(id) || flashRole(); return S.takesOver(r.game) && kindOf(id) !== 'color' ? flashRole() : r; };
    /** {role id: your lights in it}, as they play, in map order. */
    function roleLights() {
      const out = Object.fromEntries(data.roles.map((r) => [r.id, []]));
      for (const id of haLights()) (out[playsAs(id).id] ||= []).push(id);
      for (const k of Object.keys(out)) out[k] = arrange(out[k], order);
      return out;
    }
    /** The preview's lights: yours, and a few sample ones for a role with none yet. */
    function stageLights() {
      const real = roleLights();
      return Object.fromEntries(data.roles.map((r) => [r.id, real[r.id].length ? real[r.id]
        : Array.from({length: r.id === 'team' ? 4 : 2}, (_, i) => `sample.${r.id}.${i}`)]));
    }
    /** [{lane, game, ids}]: which lights play which lane, ids in map order (sample lights last). */
    const groupsOf = (lights) => S.groupLights(show, data.roles, lights).map((g) => ({...g, ids: arrange(g.ids, order)}));
    const areaOf = (id) => cat?.areas.find((a) => a.id === entity(id)?.area)?.name || '';

    // -- layout
    const name = h('input', {class: 'cb-name', value: show.name, 'aria-label': 'Name', maxlength: 40, spellcheck: false,
      onInput: (e) => { show.name = e.target.value; touch(); }});
    const back = h('button', {class: 'btn btn-ghost btn-sm cb-back', onClick: () => leave()}, icon('chevLeft', 16), h('span', null, 'Celebrations'));
    const dirtyBadge = h('span', {class: 'badge warn cb-dirty'}, 'Not saved');
    const playBtn = h('button', {class: 'btn', onClick: () => (playing ? stop() : play())});
    const tryBtn = h('button', {class: 'btn', title: 'Plays it on your Home Assistant lights now, then puts them back',
      onClick: () => tryOnLights()}, icon('bulb', 16), h('span', {class: 'cb-long'}, 'Play on my lights'), h('span', {class: 'cb-short'}, 'My lights'));
    const saveBtn = h('button', {class: 'btn btn-primary', onClick: () => save()}, icon('check', 16, 2), h('span', null, 'Save'));
    const clock = h('div', {class: 'cb-clock mono'});
    const stage = h('div', {class: 'cb-stage-lights'});
    const stageTools = h('div', {class: 'cb-stage-tools'});
    const tl = h('div', {class: 'cb-tl', tabindex: 0, 'aria-label': 'Timeline'});
    const tools = h('div', {class: 'cb-tools'});
    const insp = h('aside', {class: 'panel cb-insp'});
    mount(root, h('div', {class: 'page cb-page cb-edit'},
      h('div', {class: 'cb-ed-head'},
        back,
        h('div', {class: 'cb-ed-title'},
          h('div', {class: 'cb-ed-eyebrow'}, h('span', {class: 'eyebrow'}, show.builtin ? 'Built-in celebration' : isNew ? 'New celebration' : 'Your celebration'), dirtyBadge),
          name),
        palPicker(), playBtn, tryBtn, saveBtn),
      h('div', {class: 'cb-ed-grid'},
        h('div', {class: 'cb-ed-main'},
          h('section', {class: 'panel cb-stage'},
            h('div', {class: 'cb-stage-head'}, h('div', {class: 'eyebrow'}, 'Preview'), stageTools, clock), stage),
          h('section', {class: 'panel cb-tl-panel'}, tools, tl)),
        insp)));

    // -- state helpers
    function snapshot() { undo.push(JSON.stringify(show)); if (undo.length > 60) undo.shift(); }
    function touch() { dirty = true; confirmLeave = false; dirtyBadge.hidden = false; }
    function commit() { show.length = Math.max(show.length, ...ends()); touch(); drawTimeline(); drawInspector(); seek(t); }
    const ends = () => Object.values(show.lanes).flat().map((c) => c.start + c.dur);
    const clip = () => (sel ? show.lanes[sel.lane][sel.i] : null);
    function select(s) { sel = s; many = new Set(); confirmDelete = false; drawTimeline(); drawInspector(); }
    const laneOfClip = (c) => Object.keys(show.lanes).find((k) => show.lanes[k].includes(c));
    /** What's selected: [{lane, i, c}], none, one or several. */
    function picks() {
      if (!many.size) { const c = clip(); return c ? [{lane: sel.lane, i: sel.i, c}] : []; }
      const out = [];
      for (const [lane, list] of Object.entries(show.lanes)) list.forEach((c, i) => { if (many.has(c)) out.push({lane, i, c}); });
      return out;
    }
    const isPicked = (lane, i) => (many.size ? many.has(show.lanes[lane]?.[i]) : !!sel && sel.lane === lane && sel.i === i);
    /** Select these blocks (the clips): none, one (the inspector shows it) or several. Doesn't redraw. */
    function setPicks(list) {
      list = [...new Set(list)].filter(Boolean);
      confirmDelete = false;
      many = new Set(list.length > 1 ? list : []);
      const lane = list.length === 1 ? laneOfClip(list[0]) : null;
      sel = lane ? {lane, i: show.lanes[lane].indexOf(list[0])} : null;
    }
    function paintPicks() {
      for (const n of tl.querySelectorAll('.cb-lane > .cb-clip:not(.cb-drop)')) n.classList.toggle('sel', isPicked(n.parentElement.dataset.lane, +n.dataset.i));
    }
    function sortLane(lane) {
      const c = clip();
      show.lanes[lane].sort((a, b) => a.start - b.start);
      if (c && sel.lane === lane) sel.i = show.lanes[lane].indexOf(c);
    }

    // -- preview
    // mirror: playing along with Play on my lights, as the real ones do: the lights end back as they were (the
    // lights left as they are join in only if they're on), and start in team colours ('team') or, in a game,
    // as they are ('now'); else the preview is a celebration in a game, team lights going back to the team look
    let stageGroups = [], mirror = false;
    const wasOf = (id) => (id.startsWith('sample.') || !entity(id) ? S.ROOM_LIGHT : liveState(entity(id)) || S.OFF);
    function plan() {
      stageGroups = groupsOf(stageLights());
      if (mirror) stageGroups = stageGroups.map((g) => (g.game === 'team' ? g : {...g, ids: g.ids.filter((id) => wasOf(id) !== S.OFF)}))
        .filter((g) => g.ids.length);
      return S.compileFor(show, S.palFrom(pal()), stageGroups);
    }
    let cached = null;
    function seek(at) {
      t = clamp(at, 0, Math.max(show.length + show.back + 0.1, 0));
      cached = plan();
      painted = null;
      paintStage();
      paintHead();
    }
    // the preview: your map (lights where they are), or a row of bulbs per lane
    const md = mapData();
    let stageMode = md ? 'map' : 'lanes', stageFloor = md?.floors[0]?.id ?? '', stagePlan = null, painted = null;
    function paintStage() {
      if (stageMode === 'map' && stagePlan) {
        painted ||= painter({show, pal: S.palFrom(pal()), map: data.map, roles: data.roles, lights: data.lights, entity, total: show.length,
          after: mirror ? 'was' : 'team', before: mirror === 'now' ? 'was' : 'team'});
        stagePlan.paint(painted.at(t));
        clock.textContent = `${tc(Math.min(t, show.length))} / ${tc(show.length)}`;
        return;
      }
      const P = S.palFrom(pal());
      const p = cached || plan();
      const where = new Map();   // light -> its lane, and where it is among the lane's lights
      for (const g of stageGroups) g.ids.forEach((id, i) => where.set(id, {g, i}));
      const team = arrange(stageGroups.filter((g) => g.game === 'team').flatMap((g) => g.ids), order);
      const home = new Map(team.map((id, i) => [id, {rgb: i % 2 ? P.secondary : P.primary, bri: 1}]));   // the team look
      for (const b of stage.querySelectorAll('.cb-bulb[data-light]')) {
        const id = b.dataset.light, w = where.get(id);
        const s = !w ? (mirror ? wasOf(id) : S.ROOM_LIGHT)
          : w.g.game === 'team' ? S.lightAt(p, t, w.g.lane, mirror === 'now' ? wasOf(id) : home.get(id), w.i, 'team', mirror ? wasOf(id) : undefined)
          : S.lightAt(p, t, w.g.lane, mirror ? wasOf(id) : S.ROOM_LIGHT, w.i, 'asis');
        const on = s.rgb && s.bri > 0.004;
        b.style.setProperty('--c', on ? `rgb(${s.rgb.map(Math.round).join(' ')})` : 'transparent');
        b.style.setProperty('--k', on ? (0.15 + 0.85 * s.bri).toFixed(3) : 0);
      }
      clock.textContent = `${tc(Math.min(t, show.length))} / ${tc(show.length)}`;
    }
    function drawStage() {
      stagePlan?.destroy(); stagePlan = null; painted = null;
      const switcher = md ? seg([['map', 'Map', 'map'], ['lanes', 'Lanes', 'list']], stageMode, (v) => { stageMode = v; drawStage(); seek(t); }, 'seg-sm') : null;
      mount(stageTools, md && stageMode === 'map' && md.floors.length > 1
        ? seg(md.floors.map((f) => [f.id, f.name]), stageFloor, (v) => { stageFloor = v; drawStage(); seek(t); }, 'seg-sm') : null, switcher);
      if (stageMode === 'map' && md) {
        stagePlan = createPlan({map: data.map, floor: stageFloor, rooms: md.rooms, lights: md.lights, labels: false,
          pinTitle: (id) => `${nameOf(id)} (${roleOfLight(id)?.name || 'Twinkly'})`});
        stage.classList.add('is-map');
        mount(stage, stagePlan.el);
        return;
      }
      stage.classList.remove('is-map');
      const L = stageLights();
      const row = (role) => {
        const ids = L[role.id], real = !ids[0]?.startsWith('sample.');
        return h('div', {class: 'cb-bulbs', dataset: {role: role.id}},
          h('div', {class: 'cb-bulbs-label'}, h('b', {class: 'ellipsis'}, role.name),
            h('span', {class: 'hint'}, real ? plural(ids.length, 'light') : 'Sample lights')),
          h('div', {class: 'cb-bulbs-row'},
            ids.slice(0, MAX_BULBS).map((id) => h('div', {class: 'cb-bulb', dataset: {light: id}, title: real ? nameOf(id) : 'Sample light'},
              h('span', {class: 'cb-bulb-glow'}), h('span', {class: 'cb-bulb-core'}))),
            ids.length > MAX_BULBS ? h('span', {class: 'hint cb-more'}, `+${ids.length - MAX_BULBS}`) : null));
      };
      mount(stage, rolesInOrder().map(row));
    }

    function play() {
      if (t >= show.length) t = 0;
      if (playing) cancelAnimationFrame(playing.raf);
      cached = plan();
      painted = null;
      const t0 = performance.now() - t * 1000;
      const tick = () => {
        t = (performance.now() - t0) / 1000;
        if (t > show.length + show.back + 0.1) { stop(); seek(0); return; }   // (through the fade back)
        paintStage(); paintHead();
        playing.raf = requestAnimationFrame(tick);
      };
      playing = {raf: requestAnimationFrame(tick)};
      paintPlay();
    }
    function stop() {
      if (playing) cancelAnimationFrame(playing.raf);
      playing = null;
      if (mirror) { mirror = false; cached = null; painted = null; }
      paintPlay();
    }
    function paintPlay() {
      mount(playBtn, icon(playing ? 'stop' : 'play', 15), h('span', null, playing ? 'Stop' : 'Preview'));
    }
    let trying = false;
    async function tryOnLights() {
      if (trying) return;
      trying = true; paintTry();
      stop(); seek(0);
      try {
        if (cat && data.ha) {   // how they are now, before the lights are taken: where the preview ends
          const st = await api('ha/states').catch(() => null);
          for (const e of cat.entities) if (st?.states?.[e.id]) Object.assign(e, st.states[e.id]);
        }
        const r = await act('shows/try', {show, team: pal().key || null});   // (answers as the lights start)
        if (!r) return;
        toast(r.back === 'team' ? 'Playing on your lights. Couldn’t tell how they are now, so they go back to team colours after.'
          : 'Playing on your lights. They go back to how they are now after.');
        stop(); seek(0);
        mirror = r.back === 'team' ? false : r.start || 'team';
        play();
      } finally {
        trying = false; paintTry();
      }
    }
    function paintTry() {
      tryBtn.disabled = trying;
      tryBtn.classList.toggle('is-busy', trying);
      mount(tryBtn, icon('bulb', 16), h('span', {class: 'cb-long'}, trying ? 'Getting ready…' : 'Play on my lights'),
        h('span', {class: 'cb-short'}, trying ? 'Starting…' : 'My lights'));
    }

    // -- timeline
    const toolsBar = () => (toolsBarState(), mount(tools,
      h('div', {class: 'cb-add'}, h('span', {class: 'eyebrow'}, 'Add'),
        S.FX.map((f) => h('button', {class: 'btn btn-ghost btn-sm', title: f.hint, onClick: () => addClip(sel?.lane || active || 'team', t, f.id)},
          h('span', {class: ['cb-fxdot', 'fx-' + f.id]}), f.name))),
      h('div', {class: 'cb-tools-r'},
        h('button', {type: 'button', class: 'btn btn-ghost btn-sm cb-pick-btn', 'aria-pressed': String(picking),
          title: 'Select several blocks: tap them, or drag a box round them, across rows. With a mouse: Shift-click, or drag a box, any time.',
          onClick: () => { picking = !picking; toolsBar(); }}, icon('pick', 15), 'Select'),
        h('div', {class: 'cb-dropmode', title: `What dragging blocks onto another row does. Hold ${ALT} as you let go for the other one.`},
          h('span', {class: 'eyebrow'}, 'Onto a row'),
          seg([['move', 'Move'], ['copy', 'Copy']], dropMode, (v) => { dropMode = v; localStorage.setItem('gdl.cb.drop', v); }, 'seg-sm')),
        data.rows.roles.length || data.rows.lights.length ? h('button', {type: 'button', class: 'btn btn-ghost btn-sm cb-rows-reset',
          title: 'Put the rows back in their usual order: the lights as they are on your map, left to right',
          onClick: () => setRows({roles: [], lights: []})}, 'Reset rows') : null,
        h('button', {class: 'btn btn-ghost btn-sm btn-icon', title: 'Undo (Ctrl+Z)', 'aria-label': 'Undo', disabled: !undo.length, onClick: () => doUndo()}, icon('undo', 16)))));
    function toolsBarState() { tl.classList.toggle('picking', picking); }
    /** Zoom, in the corner above the row names. */
    const zoomCtl = () => h('div', {class: 'cb-zoom', role: 'group', 'aria-label': 'Zoom'},
        h('button', {class: 'btn btn-ghost btn-sm btn-icon', title: 'Zoom out (−)', 'aria-label': 'Zoom out', disabled: zoom <= 1.001,
          onClick: () => zoomTo(zoom / 1.6)}, icon('minus', 14, 2)),
        h('button', {class: 'btn btn-ghost btn-sm cb-zoom-val', title: 'Fit the whole celebration (0)', 'aria-label': 'Zoom to fit',
          onClick: () => zoomTo(1)}, zoom > 1.01 ? `${zoom < 10 ? zoom.toFixed(1).replace(/\.0$/, '') : Math.round(zoom)}×` : 'Fit'),
        h('button', {class: 'btn btn-ghost btn-sm btn-icon', title: 'Zoom in (+). Or pinch, or Ctrl/⌘ + scroll', 'aria-label': 'Zoom in',
          disabled: zoom >= zmax() - 0.001, onClick: () => zoomTo(zoom * 1.6)}, icon('plus', 14, 2)));

    const labelW = () => tl.querySelector('.cb-tl-corner')?.offsetWidth || 0;
    function measure() {
      fit = Math.max(120, tl.clientWidth - labelW());
      if (!view) view = Math.max(6, Math.ceil(show.length * 1.2 + 1));
      zoom = clamp(zoom, 1, zmax());
      pps = (fit / view) * zoom;
      tl.style.setProperty('--cb-w', zoom > 1.001 ? `${Math.floor(view * pps)}px` : '');
      tl.style.setProperty('--cb-fit', `${fit}px`);
    }
    const zmax = () => Math.max(1, (PPS_MAX * (view || 10)) / fit);
    const x = (sec) => sec * pps;
    const timeAt = (e, el) => (e.clientX - el.getBoundingClientRect().left) / pps;
    const syncScroll = () => tl.style.setProperty('--sx', `${tl.scrollLeft}px`);

    /**
     * Zoom to z, keeping one moment where it is on screen: `at` (seconds) under clientX, or whatever is under
     * clientX now, or (from the buttons) the playhead if you can see it, else the middle.
     */
    function zoomTo(z, clientX, at) {
      const left = tl.getBoundingClientRect().left + labelW();
      if (clientX == null) {
        const head = left + x(t) - tl.scrollLeft;
        clientX = head >= left && head <= left + fit ? head : left + fit / 2;
      }
      const px = clamp(clientX - left, 0, fit);
      if (at == null) at = (px + tl.scrollLeft) / pps;
      z = clamp(z, 1, zmax());
      if (Math.abs(z - zoom) > 1e-4) { zoom = z; drawTimeline(); }
      tl.scrollLeft = at * pps - px;
      syncScroll();
    }
    let zoomFrame = 0, zoomWant = null;   // pinches and wheels: at most one redraw a frame
    const zoomBase = () => (zoomWant ? zoomWant[0] : zoom);
    function zoomSoon(z, clientX, at) {
      zoomWant = [clamp(z, 1, zmax()), clientX, at];
      zoomFrame ||= requestAnimationFrame(() => { const w = zoomWant; zoomFrame = 0; zoomWant = null; zoomTo(...w); });
    }

    /**
     * Give a lane blocks of its own, starting from a copy of the lane it was following: a role of yours (it
     * follows the built-in lane of its kind) or a light (it follows its role).
     */
    function ownLane(key, from) {
      snapshot();
      show.lanes[key] = (show.lanes[from] || []).map((c) => ({...c}));
      sel = null;
      many = new Set();
      active = key;
      commit();
    }
    /** Sit a light (or a role of yours) out of this celebration: an own lane with no blocks leaves it as it is. */
    function leaveOut(key) {
      snapshot();
      show.lanes[key] = [];
      if (sel?.lane === key) sel = null;
      many = new Set();
      commit();
    }
    function followLane(key) {
      snapshot();
      delete show.lanes[key];
      if (sel?.lane === key) sel = null;
      many = new Set();
      if (active === key) active = null;
      commit();
    }
    function toggleRole(id) {
      collapsed.has(id) ? collapsed.delete(id) : collapsed.add(id);
      localStorage.setItem('gdl.cb.collapsed', JSON.stringify([...collapsed]));
      drawTimeline();
    }
    const fillAt = (lane) => (S.LIGHT_ID.test(lane) ? {i: 0, n: 1} : null);   // a light's own lane: one light

    // the order of the rows: as you dragged them (data.rows, the same for every celebration), the rest after in
    // their usual order (roles: built-in ones first; lights: map order). Only how the timeline looks: a dance or
    // a chase still goes through the lights in map order
    const inOrder = (ids, saved) => {
      const at = new Map(saved.map((id, n) => [id, n]));
      return ids.map((id, i) => [id, at.get(id) ?? saved.length + i]).sort((a, b) => a[1] - b[1]).map((v) => v[0]);
    };
    const rolesInOrder = () => inOrder(data.roles.map((r) => r.id), data.rows.roles).map(roleById);
    /** The rows a row can trade places with: every role, or the lights of its role. */
    const siblings = (row) => (row.kind === 'role' ? rolesInOrder().map((r) => r.id)
      : rowsNow.filter((r) => r.kind === 'light' && r.role.id === row.role.id).map((r) => r.key));

    /** Put a row at place `to` among its siblings (a role takes its lights along), and keep it that way. */
    async function moveRow(row, to) {
      const was = siblings(row), keys = was.filter((k) => k !== row.key);
      to = clamp(to, 0, keys.length);
      keys.splice(to, 0, row.key);
      if (keys.join() === was.join()) return;
      await setRows(row.kind === 'role' ? {...data.rows, roles: keys}
        : {...data.rows, lights: [...data.rows.lights.filter((k) => !keys.includes(k)), ...keys]});
    }
    async function setRows(next) {
      const before = data.rows;
      const show1 = (rows) => { data.rows = rows; if (!tl.isConnected) return; drawTimeline(); if (stageMode === 'lanes') { drawStage(); seek(t); } };
      show1(next);
      if (!await act('rows', next) && data.rows === next) show1(before);   // (not saved: act() said why)
    }

    /** The rows: each role, then (unless folded) each of its lights. */
    function timelineRows() {
      const L = roleLights();
      const where = new Map();   // light -> {i, n}: where it is among the lights playing its lane
      for (const g of groupsOf(L)) g.ids.forEach((id, i) => where.set(id, {i, n: g.ids.length}));
      const rows = [];
      for (const role of rolesInOrder()) {
        const ids = inOrder(L[role.id] || [], data.rows.lights);
        const lane = S.laneOf(show, role);
        rows.push({kind: 'role', key: role.id, role, ids, lane, own: Object.hasOwn(show.lanes, role.id), from: S.baseLane(role.game)});
        if (collapsed.has(role.id)) continue;
        for (const id of ids) rows.push({kind: 'light', key: id, role, lane, own: Object.hasOwn(show.lanes, id), from: lane, ...where.get(id)});
      }
      return rows;
    }

    function rowLabel(row) {
      const {kind, key, role, own} = row;
      const isActive = active === key && own;
      if (kind === 'light') {
        const out = own && !show.lanes[key].length;
        return h('div', {class: ['cb-tl-label', 'light', !own && 'follows', out && 'left-out', isActive && 'active'], dataset: {row: key}},
          gripFor(row, nameOf(key)),
          h('div', {class: 'cb-tl-name'}, h('b', {title: nameOf(key)}, nameOf(key)),
            own ? h('button', {type: 'button', class: 'cb-follow-btn', title: `Same as ${role.name} again${out ? '' : ' (drops its own blocks)'}`,
              'aria-label': `${nameOf(key)}: same as ${role.name} again`, onClick: () => followLane(key)}, icon('link', 13))
              : h('button', {type: 'button', class: 'cb-follow-btn cb-out-btn', title: 'Leave this light out of this celebration (it stays as it is)',
                'aria-label': `Leave ${nameOf(key)} out`, onClick: () => leaveOut(key)}, icon('eyeOff', 13))),
          h('span', {class: 'hint'}, out ? 'Left out: stays as it is' : own ? (areaOf(key) ? `Own blocks · ${areaOf(key)}` : 'Own blocks') : areaOf(key) || `As ${role.name}`));
      }
      const n = row.ids.length, open = !collapsed.has(key);
      const count = n ? plural(n, 'light') : role.builtin ? 'none picked' : 'no lights yet';
      const base = roleById(row.lane)?.name || 'Team colours';
      return h('div', {class: ['cb-tl-label', 'role', !own && 'follows', isActive && 'active'], dataset: {row: key}},
        gripFor(row, role.name),
        h('div', {class: 'cb-tl-name'},
          n ? h('button', {type: 'button', class: 'cb-fold', 'aria-expanded': String(open), title: open ? 'Hide its lights' : 'Show its lights',
            'aria-label': `${open ? 'Hide' : 'Show'} the lights in ${role.name}`, onClick: () => toggleRole(key)}, icon(open ? 'chevDown' : 'chevRight', 14))
            : h('span', {class: 'cb-fold'}),
          h('b', {title: role.name}, role.name),
          !role.builtin && own ? h('button', {type: 'button', class: 'cb-follow-btn', title: `Same as ${roleById(row.from)?.name} again (drops this lane)`,
            'aria-label': `${role.name}: same as ${roleById(row.from)?.name} again`, onClick: () => followLane(key)}, icon('link', 14))
            : !role.builtin ? h('button', {type: 'button', class: 'cb-follow-btn cb-out-btn', title: `Leave ${role.name} out of this celebration (its lights stay as they are)`,
              'aria-label': `Leave ${role.name} out`, onClick: () => leaveOut(key)}, icon('eyeOff', 14)) : null),
        h('span', {class: 'hint', title: own ? count : `${count}, doing what ${base} do`},
          own && !role.builtin && !show.lanes[key].length ? 'Left out' : own ? count : `As ${base}`));
    }

    /** The handle at the left of a row's name. The whole name drags too (onNameDown); this also takes the arrow keys. */
    const gripFor = (row, name) => (siblings(row).length < 2 ? null
      : h('button', {type: 'button', class: 'cb-grip', 'aria-label': `Move ${name}: up and down arrow keys`,
        title: row.kind === 'role' ? 'Drag to move this group' : `Drag to move this light within ${row.role.name}`,
        onKeydown: async (e) => {
          if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
          e.preventDefault();
          e.stopPropagation();
          const moved = moveRow(row, siblings(row).indexOf(row.key) + (e.key === 'ArrowUp' ? -1 : 1));
          labelEl(row.key)?.querySelector('.cb-grip')?.focus({preventScroll: true});   // (redrawn already, saved in a moment)
          await moved;
        }}, icon('grip', 12)));
    const labelEl = (key) => [...tl.querySelectorAll('.cb-tl-label[data-row]')].find((n) => n.dataset.row === key);

    /**
     * Dragging a row by its name: a light among the lights of its role, or a role (with its lights) among the
     * roles. A line shows where it lands. On a touch screen, press and hold the name first (a swipe still
     * scrolls the page). Esc puts it back.
     */
    function onNameDown(e, row, el) {
      if (e.button > 0 || drag || e.target.closest('button:not(.cb-grip)')) return;
      const keys = siblings(row), at0 = keys.indexOf(row.key);
      if (keys.length < 2) return;
      const touch = e.pointerType === 'touch', x0 = e.clientX, y0 = e.clientY;
      let on = false, went = false, to = at0, line = null, y = y0, frame = 0;   // went: moved since it was picked up
      // a row's own label and lane, and for a role those of its lights too
      const parts = (key) => {
        const k = rowIdx(key), out = [rowsNow[k]];
        if (row.kind === 'role') for (let j = k + 1; rowsNow[j]?.kind === 'light'; j++) out.push(rowsNow[j]);
        return out.flatMap((r) => [labelEl(r.key), laneEl(r.key)]).filter(Boolean);
      };
      const spans = () => keys.map((k) => { const p = parts(k); return [p[0].getBoundingClientRect().top, p[p.length - 1].getBoundingClientRect().bottom]; });
      const start = () => {
        on = true;
        tl.classList.add('moving-row');
        parts(row.key).forEach((n) => n.classList.add('row-moving'));
        tl.appendChild(line = h('div', {class: ['cb-row-line', row.kind]}));
        frame = requestAnimationFrame(edge);
        paint();
      };
      function paint() {
        const s = spans();
        const n = s.filter(([a, b], k) => k !== at0 && y > (a + b) / 2).length;   // how many of the others it's below
        to = n;
        const slot = n < at0 ? s[n][0] : n > at0 ? s[n][1] : s[at0][0];   // (its own place: along its top)
        line.classList.toggle('same', n === at0);
        Object.assign(line.style, {top: `${slot - tl.getBoundingClientRect().top - 1}px`, left: `${tl.scrollLeft}px`, width: `${tl.clientWidth}px`});
      }
      // near the top or bottom of the window: scroll along
      function edge() {
        frame = requestAnimationFrame(edge);
        const v = y < 60 ? y - 60 : y > innerHeight - 60 ? y - innerHeight + 60 : 0;
        if (!v || !went) return;
        window.scrollBy(0, clamp(v, -60, 60) * 0.25);
        paint();
      }
      const move = (ev) => {
        y = ev.clientY;
        if (on) { ev.preventDefault(); went ||= Math.abs(y - y0) > 8; paint(); return; }
        const far = Math.hypot(ev.clientX - x0, ev.clientY - y0);
        if (touch && !e.target.closest('.cb-grip')) { if (far > 8) done(); } else if (far >= 4) start();
      };
      const noScroll = (ev) => { if (on) ev.preventDefault(); };
      const hold = touch ? setTimeout(() => { if (!on) start(); }, 350) : 0;
      function done() {
        clearTimeout(hold);
        cancelAnimationFrame(frame);
        el.removeEventListener('pointermove', move);
        el.removeEventListener('pointerup', up);
        el.removeEventListener('pointercancel', done);
        el.removeEventListener('touchmove', noScroll);
        line?.remove();
        tl.classList.remove('moving-row');
        tl.querySelectorAll('.row-moving').forEach((n) => n.classList.remove('row-moving'));
        drag = null;
      }
      const up = () => { const go1 = on && to !== at0; done(); if (go1) moveRow(row, to); };
      if (!touch) { e.preventDefault(); tl.focus({preventScroll: true}); }
      el.setPointerCapture(e.pointerId);
      el.addEventListener('pointermove', move);
      el.addEventListener('pointerup', up);
      el.addEventListener('pointercancel', done);
      el.addEventListener('touchmove', noScroll, {passive: false});
      drag = {cancel: done, key() {}};
    }

    function drawTimeline() {
      view = 0;
      const ruler = h('div', {class: 'cb-track cb-ruler'});
      const rows = rowsNow = timelineRows();
      const lanes = rows.map((r) => h('div', {class: ['cb-track', 'cb-lane', r.kind, !r.own && 'follows', active === r.key && r.own && 'active'], dataset: {lane: r.key}}));
      mount(tl,
        h('div', {class: 'cb-tl-label cb-tl-corner'}, zoomCtl()), ruler,
        rows.flatMap((r, k) => [rowLabel(r), lanes[k]]),
        h('div', {class: 'cb-head'}));
      measure();
      // ruler: a number every `lab` seconds (at least ~44px apart), small ticks between (and grid lines down the lanes)
      const lab = [0.2, 0.5, 1, 2, 5, 10].find((v) => v * pps >= 44) || 10;
      const divides = (v) => Math.abs(lab / v - Math.round(lab / v)) < 1e-6;
      const minor = [0.05, 0.1, 0.25, 0.5, 1, 5].find((v) => v * pps >= 12 && v <= lab && divides(v)) || lab;
      const every = Math.round(lab / minor);
      for (let k = 0; k * minor <= view + 1e-6; k++) {
        const major = k % every === 0;
        ruler.appendChild(h('span', {class: ['cb-tick', major && 'major'], style: {left: x(k * minor) + 'px'}}, major ? String(r2(k * minor)) : null));
      }
      tl.style.setProperty('--g-minor', `${x(minor)}px`);
      tl.style.setProperty('--g-major', `${x(lab)}px`);
      ruler.appendChild(h('div', {class: 'cb-past', style: {left: x(show.length) + 'px'}}));
      const end = h('div', {class: 'cb-end', style: {left: x(show.length) + 'px'}, title: 'Drag to change how long it lasts'}, h('span', null, secs(show.length)));
      ruler.appendChild(end);
      rows.forEach((row, k) => {
        const lane = lanes[k], id = row.key;
        const label = lane.previousElementSibling;
        if (label.querySelector('.cb-grip')) label.addEventListener('pointerdown', (e) => onNameDown(e, row, label));
        lane.appendChild(h('div', {class: 'cb-past', style: {left: x(show.length) + 'px'}}));
        if (!row.own) {   // a ghost of what it plays now (this light's part of it), and a way to give it its own
          const at = row.kind === 'light' && row.n ? {i: row.i, n: row.n} : null;
          (show.lanes[row.lane] || []).forEach((c) => lane.appendChild(h('div', {class: 'cb-ghost', style: {left: x(c.start) + 'px', width: Math.max(6, x(c.dur)) + 'px'}},
            clipFill(c, pal(), 0, at))));
          const own = row.kind === 'role' ? `Own lane for ${row.role.name}` : 'Own blocks';
          lane.appendChild(h('button', {type: 'button', class: 'btn btn-sm cb-own',
            title: row.kind === 'role' ? `Give ${row.role.name} blocks of its own, starting from a copy of these`
              : `Give ${nameOf(id)} blocks of its own, starting from a copy of what it plays now`,
            'aria-label': row.kind === 'role' ? own : `Own blocks for ${nameOf(id)}`,
            onClick: () => ownLane(id, row.from)}, icon('plus', 14, 2), h('span', {class: 'cb-own-text'}, own)));
          lane.addEventListener('pointerdown', (e) => onEmptyDown(e, id, lane, false));
          lane.addEventListener('dblclick', (e) => { if (!e.target.closest('button')) ownLane(id, row.from); });
          return;
        }
        show.lanes[id].forEach((c, i) => lane.appendChild(clipEl(id, i, c)));
        if (!show.lanes[id].length) {
          lane.appendChild(h('div', {class: 'cb-lane-empty hint'}, row.kind === 'light' ? 'Empty: this light stays as it is. Double-click to add a block.'
            : row.role.builtin ? 'Double-click to add a block' : 'Empty: these lights stay as they are. Double-click to add a block.'));
        }
        lane.addEventListener('pointerdown', (e) => onLaneDown(e, id, lane));
        lane.addEventListener('dblclick', (e) => { if (!e.target.closest('.cb-clip')) addClip(id, snap(timeAt(e, lane)), 'glow'); });
      });
      ruler.addEventListener('pointerdown', (e) => onRulerDown(e, ruler, end));
      toolsBar();
      paintHead();
    }

    function clipEl(lane, i, c) {
      const on = isPicked(lane, i);
      const el = h('div', {class: ['cb-clip', on && 'sel'], dataset: {i}, style: {left: x(c.start) + 'px', width: Math.max(6, x(c.dur)) + 'px'},
        role: 'button', 'aria-label': `${fxName(c.fx)}, ${secs(c.start)} to ${secs(c.start + c.dur)}`},
      clipFill(c, pal(), 0, fillAt(lane)),
      h('span', {class: 'cb-clip-label'}, h('b', {hidden: x(c.dur) < 44}, fxName(c.fx)), h('span', {hidden: x(c.dur) < 78}, secs(c.dur))),
      h('span', {class: 'cb-grab l', title: 'Drag to change the start'}), h('span', {class: 'cb-grab r', title: 'Drag to change the length'}));
      return el;
    }

    function paintHead() {
      const head = tl.querySelector('.cb-head');
      if (head) head.style.transform = `translateX(${x(Math.min(t, view))}px)`;
    }

    function onRulerDown(e, ruler, end) {
      e.preventDefault();
      const onEnd = e.target.closest('.cb-end');
      const min = Math.max(1, ...ends());
      ruler.setPointerCapture(e.pointerId);
      const move = (ev) => {
        const at = clamp(timeAt(ev, ruler), 0, view);
        if (onEnd) {
          show.length = clamp(snap(at), min, S.MAX_LENGTH);
          end.style.left = x(show.length) + 'px';
          end.firstChild.textContent = secs(show.length);
          tl.querySelectorAll('.cb-past').forEach((p) => { p.style.left = x(show.length) + 'px'; });
        } else seek(at);
      };
      const up = () => {
        ruler.removeEventListener('pointermove', move);
        ruler.removeEventListener('pointerup', up);
        if (onEnd) { touch(); drawTimeline(); drawInspector(); seek(Math.min(t, show.length)); }
      };
      if (onEnd) snapshot();
      ruler.addEventListener('pointermove', move);
      ruler.addEventListener('pointerup', up);
      move(e);
    }

    /** The row under a point on screen (its lane), or null. */
    function rowAt(y) {
      for (const ln of tl.querySelectorAll('.cb-lane')) {
        const r = ln.getBoundingClientRect();
        if (y >= r.top && y < r.bottom) return rowsNow.find((w) => w.key === ln.dataset.lane) || null;
      }
      return null;
    }
    const laneEl = (key) => [...tl.querySelectorAll('.cb-lane')].find((n) => n.dataset.lane === key);
    /** Which clips a block from a to b lands on, of those a lane shows. */
    const under = (list, a, b) => list.map((o, k) => (o.start < b - 1e-6 && o.start + o.dur > a + 1e-6 ? k : -1)).filter((k) => k >= 0);

    /** Puts block c on a lane over whatever is there: blocks it covers go, ones it overlaps are cut back (or in two). */
    function overwrite(list, c) {
      const a = c.start, b = c.start + c.dur, out = [];
      for (const o of list) {
        const oa = o.start, ob = o.start + o.dur;
        if (ob <= a + 1e-6 || oa >= b - 1e-6) { out.push(o); continue; }
        if (a - oa >= S.GAP - 1e-6) out.push({...o, dur: r2(a - oa)});
        if (ob - b >= S.GAP - 1e-6) out.push({...o, start: r2(b), dur: r2(ob - b)});
      }
      out.push(c);
      return out.sort((p, q) => p.start - q.start);
    }

    const rowIdx = (key) => rowsNow.findIndex((w) => w.key === key);
    /**
     * How far these blocks can move in time together, [earliest, latest] in seconds: each stays between the
     * blocks around it on its row that aren't moving with it, and inside 0 to `end`.
     */
    function limits(list, end) {
      const moving = new Set(list.map((p) => p.c));
      let lo = -Infinity, hi = Infinity;
      for (const p of list) {
        const a = p.c.start, b = a + p.c.dur, others = show.lanes[p.lane].filter((o) => !moving.has(o));
        lo = Math.max(lo, Math.max(0, ...others.filter((o) => o.start + o.dur <= a + 1e-6).map((o) => o.start + o.dur)) - a);
        hi = Math.min(hi, Math.min(end, ...others.filter((o) => o.start >= b - 1e-6).map((o) => o.start)) - b);
      }
      return hi < lo ? [0, 0] : [lo, hi];
    }

    /**
     * Blocks dropped onto other rows: each goes `off` rows down (up, if negative) and `ds` seconds later, over
     * whatever is there in that stretch. Moving takes them off the rows they were on; copying leaves them there.
     * A row that was following its role gets blocks of its own first (a copy of what it played). The blocks
     * that land stay selected, so they can go on moving.
     */
    function dropGroup(list, origs, off, ds, moving) {
      const to = list.map((p, k) => ({row: rowsNow[rowIdx(p.lane) + off], c: S.cleanClip({...origs[k], start: r2(origs[k].start + ds)})}));
      if (moving) for (const p of list) { const L = show.lanes[p.lane], j = L.indexOf(p.c); if (j >= 0) L.splice(j, 1); }
      for (const {row, c} of to) {
        if (!Object.hasOwn(show.lanes, row.key)) show.lanes[row.key] = (show.lanes[row.from] || []).map((k) => ({...k}));
        show.lanes[row.key] = overwrite(show.lanes[row.key], c);
      }
      setPicks(to.map((w) => w.c));
      active = to[0].row.key;
      commit();
    }
    const moves = (ev) => (dropMode === 'move') !== !!ev.altKey;   // (Alt / Option: the other one)
    const sameSet = (a, b) => a.length === b.length && a.every((v) => b.includes(v));

    /**
     * Pressing a block. Shift, Ctrl or ⌘ (or Select, on a touch screen) adds it to the selection (a click on
     * one already selected takes it away); otherwise it's selected, unless it's one of several already, which
     * all stay selected to be dragged together (a click without dragging then selects just it). Dragging moves the selection in time, or up and
     * down onto other rows; dragging an edge changes that one block's start or length.
     */
    function onLaneDown(e, lane, laneEl0) {
      const el = e.target.closest('.cb-clip');
      if (!el) return onEmptyDown(e, lane, laneEl0, true);
      if (e.button > 0) return;
      e.preventDefault();
      tl.focus({preventScroll: true});   // (so Delete and the arrow keys reach it, not the last button pressed)
      const i = +el.dataset.i;
      const list = show.lanes[lane];
      const c = list[i], orig = {...c};
      const mode = e.target.classList.contains('l') ? 'l' : e.target.classList.contains('r') ? 'r' : 'move';
      const before = picks().map((p) => p.c);
      let narrow = false;   // pressed one of several: just it, if this turns out to be a click
      let unpick = false;   // pressed a selected block with Shift (or Select on): out it goes, if it's a click
      if (mode === 'move' && (e.shiftKey || e.metaKey || e.ctrlKey || picking)) {
        if (isPicked(lane, i)) unpick = true;
        else setPicks([...before, c]);
      } else if (mode !== 'move' || !isPicked(lane, i)) setPicks([c]);
      else narrow = many.size > 0;
      if (!sameSet(before, picks().map((p) => p.c))) { paintPicks(); drawInspector(); }

      const group = mode === 'move' ? picks().filter((p) => rowIdx(p.lane) >= 0) : [{lane, i, c}];
      const one = group.length === 1;
      const origs = group.map((p) => ({...p.c}));
      const els = group.map((p) => laneEl(p.lane)?.querySelector(`.cb-clip[data-i="${p.i}"]`));
      const idx = group.map((p) => rowIdx(p.lane)), at0 = rowIdx(lane);
      const offMin = -Math.min(...idx), offMax = rowsNow.length - 1 - Math.max(...idx);
      const [dmin, dmax] = limits(group, view);
      const tMin = -Math.min(...origs.map((o) => o.start)), tMax = S.MAX_LENGTH - Math.max(...origs.map((o) => o.start + o.dur));
      const lo = i > 0 ? list[i - 1].start + list[i - 1].dur : 0;
      const hi = i + 1 < list.length ? list[i + 1].start : view;
      const x0 = e.clientX, y0 = e.clientY, sx0 = tl.scrollLeft;
      let moved = false, last = e, over = null, auto = 0;   // over: {off, ds, moving, drops, lanes} while on other rows
      laneEl0.setPointerCapture(e.pointerId);
      const tip = h('div', {class: 'cb-drag-tip', hidden: true});
      document.body.appendChild(tip);
      const showTip = (ev, main, sub) => {
        mount(tip, h('b', null, main), sub ? h('span', null, sub) : null);
        tip.hidden = false;
        tip.style.transform = `translate(${Math.round(ev.clientX + 14)}px, ${Math.round(ev.clientY + 18)}px)`;
      };
      const place = () => group.forEach((p, k) => {
        const n = els[k];
        if (!n) return;
        n.style.left = x(p.c.start) + 'px';
        n.style.width = Math.max(6, x(p.c.dur)) + 'px';
        const s = n.querySelector('.cb-clip-label span');
        if (s) s.textContent = secs(p.c.dur);
      });
      const who = (row) => (row.kind === 'role' ? row.role.name : nameOf(row.key));
      function unhover() {
        if (!over) return;
        over.drops.forEach((n) => n.remove());
        over.lanes.forEach((n) => { n?.classList.remove('drop-on'); n?.querySelectorAll('.covered').forEach((m) => m.classList.remove('covered')); });
        els.forEach((n) => n?.classList.remove('leaving'));
        over = null;
      }
      function hover(off, ds, ev) {
        const moving = moves(ev);
        group.forEach((p, k) => Object.assign(p.c, origs[k]));
        place();
        els.forEach((n) => n?.classList.toggle('leaving', moving));
        if (over?.off !== off) {
          unhover();
          over = {off, drops: [], lanes: []};
          group.forEach((p, k) => {
            const row = rowsNow[idx[k] + off], ln = laneEl(row.key);
            const drop = h('div', {class: 'cb-clip cb-drop'}, clipFill(origs[k], pal(), 0, fillAt(row.key)),
              h('span', {class: 'cb-clip-label'}, h('b', {hidden: x(origs[k].dur) < 44}, fxName(origs[k].fx))));
            ln?.appendChild(drop);
            ln?.classList.add('drop-on');
            over.drops.push(drop);
            over.lanes.push(ln);
          });
        }
        Object.assign(over, {ds, moving});
        const mine = new Set(group.map((p) => p.c));
        let covers = 0;
        group.forEach((p, k) => {
          const row = rowsNow[idx[k] + off], ln = over.lanes[k], a = r2(origs[k].start + ds);
          over.drops[k].style.left = x(a) + 'px';
          over.drops[k].style.width = Math.max(6, x(origs[k].dur)) + 'px';
          if (!ln) return;
          // what it lands on: the row's own blocks, or (following its role) the ones it plays now
          const shown = row.own ? show.lanes[row.key] : show.lanes[row.lane] || [];
          const hit = new Set(under(shown, a, a + origs[k].dur).filter((j) => !(moving && mine.has(shown[j]))));
          covers += hit.size;
          ln.querySelectorAll(row.own ? '.cb-clip:not(.cb-drop)' : '.cb-ghost').forEach((n, j) => n.classList.toggle('covered', hit.has(row.own ? +n.dataset.i : j)));
        });
        const verb = moving ? 'Move' : 'Copy';
        const when = one ? `${secs(r2(origs[0].start + ds))} – ${secs(r2(origs[0].start + origs[0].dur + ds))}`
          : ds ? `${ds > 0 ? 'later' : 'earlier'} by ${secs(Math.abs(ds))}` : 'at the same time';
        showTip(ev, one ? `${verb} to ${who(rowsNow[idx[0] + off])}` : `${verb} ${group.length} blocks ${plural(Math.abs(off), 'row')} ${off > 0 ? 'down' : 'up'}`,
          `${when}${covers ? ', over what’s there' : ''}${ev.pointerType === 'touch' ? '' : ` · ${ALT} to ${moving ? 'copy' : 'move'} instead`}`);
      }
      const move = (ev) => {
        last = ev;
        if (!moved && Math.hypot(ev.clientX - x0, ev.clientY - y0) < 4) return;
        if (!moved) { snapshot(); moved = true; els.forEach((n) => n?.classList.add('dragging')); auto = requestAnimationFrame(edge); }
        const dx = ev.clientX - x0;
        const d = ((mode === 'move' && Math.abs(dx) < 8 ? 0 : dx) + tl.scrollLeft - sx0) / pps;   // (straight up or down keeps the time)
        if (mode === 'move') {
          const row = rowAt(ev.clientY);
          const off = row ? clamp(rowIdx(row.key) - at0, offMin, offMax) : 0;
          if (off) { hover(off, clamp(snap(d), tMin, tMax), ev); return; }
          unhover();
          if (one) c.start = snap(clamp(orig.start + d, lo, Math.max(lo, hi - orig.dur)));
          else { const ds = clamp(snap(d), dmin, dmax); group.forEach((p, k) => { p.c.start = r2(origs[k].start + ds); }); }
          place();
          const ds = r2(c.start - orig.start);
          if (one) showTip(ev, `${secs(c.start)} – ${secs(c.start + c.dur)}`, rowsNow.length > 1 ? `Drag up or down onto another row to ${dropMode === 'move' ? 'move' : 'copy'} it` : '');
          else showTip(ev, `${group.length} blocks`, ds ? `${ds > 0 ? 'Later' : 'Earlier'} by ${secs(Math.abs(ds))}` : 'Left or right in time, up or down onto other rows');
          return;
        }
        if (mode === 'l') {
          const s = snap(clamp(orig.start + d, lo, orig.start + orig.dur - S.GAP));
          c.dur = r2(orig.start + orig.dur - s); c.start = s;
        } else c.dur = snap(clamp(orig.dur + d, S.GAP, hi - orig.start));
        place();
        showTip(ev, secs(c.dur), `${secs(c.start)} – ${secs(c.start + c.dur)}`);
      };
      // near the edge of a zoomed-in timeline: scroll along
      function edge() {
        auto = requestAnimationFrame(edge);
        if (tl.scrollWidth <= tl.clientWidth + 1) return;
        const box = tl.getBoundingClientRect(), left = box.left + labelW();
        const v = last.clientX < left + 32 ? last.clientX - left - 32 : last.clientX > box.right - 32 ? last.clientX - box.right + 32 : 0;
        if (!v) return;
        const before = tl.scrollLeft;
        tl.scrollLeft += clamp(v, -32, 32) * 0.6;
        if (tl.scrollLeft !== before) { syncScroll(); move(last); }
      }
      const key = (ke) => { if (ke.key === 'Alt') { ke.preventDefault(); if (over) move({clientX: last.clientX, clientY: last.clientY, altKey: ke.type === 'keydown', pointerType: last.pointerType}); } };
      const done = () => {
        laneEl0.removeEventListener('pointermove', move);
        laneEl0.removeEventListener('pointerup', up);
        laneEl0.removeEventListener('pointercancel', cancel);
        document.removeEventListener('keyup', key);
        cancelAnimationFrame(auto);
        tip.remove();
        els.forEach((n) => n?.classList.remove('dragging'));
        drag = null;
      };
      function up(ev) {
        done();
        if (over) {
          const o = over;
          unhover();
          dropGroup(group, origs, o.off, o.ds, moves(ev));
          return;
        }
        if (moved) { commit(); return; }
        if (unpick || narrow) { setPicks(unpick ? picks().map((p) => p.c).filter((v) => v !== c) : [c]); paintPicks(); drawInspector(); }
        seek(t);
      }
      function cancel() {   // (no redraw: a second finger starting a pinch is still on these elements)
        done();
        unhover();
        group.forEach((p, k) => Object.assign(p.c, origs[k]));
        place();
        if (moved) undo.pop();
      }
      laneEl0.addEventListener('pointermove', move);
      laneEl0.addEventListener('pointerup', up);
      laneEl0.addEventListener('pointercancel', cancel);
      document.addEventListener('keyup', key);
      drag = {cancel, key};
    }

    /**
     * Pressing empty timeline. A click puts the playhead there (on a row with blocks of its own, it's also the
     * row Add puts blocks on). Dragging draws a box: the blocks it touches are selected, across rows (with
     * Shift, Ctrl or ⌘, added to what's selected). On a touch screen dragging scrolls, unless Select is on.
     */
    function onEmptyDown(e, lane, laneEl0, own) {
      if (e.target.closest('button') || e.button > 0) return;
      const click = () => {
        if (own) active = lane;
        if (sel || many.size) select(null);
        else if (own) {
          tl.querySelectorAll('.active').forEach((n) => n.classList.remove('active'));
          laneEl0.classList.add('active'); laneEl0.previousElementSibling?.classList.add('active');
        }
        seek(clamp(timeAt(e, laneEl0), 0, show.length));
      };
      if (e.pointerType === 'touch' && !picking) { click(); return; }
      e.preventDefault();
      tl.focus({preventScroll: true});
      const x0 = e.clientX, y0 = e.clientY;
      const base = e.shiftKey || e.metaKey || e.ctrlKey || picking ? picks().map((p) => p.c) : [];
      let box = null;
      laneEl0.setPointerCapture(e.pointerId);
      const move = (ev) => {
        if (!box && Math.hypot(ev.clientX - x0, ev.clientY - y0) < 4) return;
        if (!box) document.body.appendChild(box = h('div', {class: 'cb-marquee'}));
        const l = Math.min(x0, ev.clientX), r = Math.max(x0, ev.clientX), top = Math.min(y0, ev.clientY), bot = Math.max(y0, ev.clientY);
        Object.assign(box.style, {left: l + 'px', top: top + 'px', width: r - l + 'px', height: bot - top + 'px'});
        const hits = [];
        for (const n of tl.querySelectorAll('.cb-lane > .cb-clip:not(.cb-drop)')) {
          const q = n.getBoundingClientRect();
          if (q.right > l && q.left < r && q.bottom > top && q.top < bot) hits.push(show.lanes[n.parentElement.dataset.lane]?.[+n.dataset.i]);
        }
        setPicks([...base, ...hits]);
        paintPicks();
      };
      const end = (ev) => {
        laneEl0.removeEventListener('pointermove', move);
        laneEl0.removeEventListener('pointerup', end);
        laneEl0.removeEventListener('pointercancel', end);
        if (!box) { if (ev.type === 'pointerup') click(); return; }
        box.remove();
        drawInspector();
      };
      laneEl0.addEventListener('pointermove', move);
      laneEl0.addEventListener('pointerup', end);
      laneEl0.addEventListener('pointercancel', end);
    }

    function addClip(lane, at, fx) {
      const list = show.lanes[lane];
      at = snap(clamp(at, 0, S.MAX_LENGTH - S.GAP));
      const inside = list.find((c) => at >= c.start && at < c.start + c.dur);
      if (inside) at = snap(inside.start + inside.dur);   // the playhead is on a block: add right after it
      const next = list.find((c) => c.start >= at);
      const room = (next ? next.start : S.MAX_LENGTH) - at;
      if (room < S.GAP) { toast('No room there: move or shorten a block first.'); return; }
      snapshot();
      const base = {glow: {c1: 'secondary', b1: 1, ease: 0.8}, breathe: {c1: 'secondary', c2: 'primary', b1: 1, b2: 0.5, rate: 2.4},
        dance: {c1: 'secondary', c2: 'primary', b1: 1, rate: 1.6}, fade: {c1: 'secondary', c2: 'primary', b1: 1, b2: 1, ease: 0.6},
        chase: {c1: 'white', c2: 'current', b1: 1, b2: 0.25, rate: 2, dir: 'fwd'}, sparkle: {c1: 'white', c2: 'current', b1: 1, b2: 0.35, rate: 0.6, ease: 0.8},
        flash: {c1: 'secondary', c2: 'primary', b1: 1, b2: 0.6, rate: 1}, dark: {ease: 0.8}}[fx];
      const c = S.cleanClip({...base, fx, start: at, dur: Math.min(fx === 'dark' ? 1 : fx === 'glow' ? 2 : 4, room)});
      list.push(c);
      active = lane;
      many = new Set();
      sel = {lane, i: 0};
      sortLane(lane);
      sel.i = list.indexOf(c);
      commit();
    }

    function removeClip() {
      const list = picks();
      if (!list.length) return;
      snapshot();
      for (const p of list) show.lanes[p.lane].splice(show.lanes[p.lane].indexOf(p.c), 1);
      sel = null;
      many = new Set();
      commit();
    }

    function duplicateClip() {
      const c = clip();
      if (!c) return;
      addClip(sel.lane, c.start + c.dur, c.fx);
      const n = clip();
      Object.assign(n, {...c, start: n.start, dur: Math.min(c.dur, n.dur)});
      commit();
    }

    function doUndo() {
      if (!undo.length) return;
      show = JSON.parse(undo.pop());
      sel = null;
      many = new Set();
      name.value = show.name;
      commit();
    }

    // -- inspector
    function slider(label, value, min, max, step, fmt, onSet) {
      const out = h('output', {class: 'num'}, fmt(value));
      const paint = (v) => { input.style.setProperty('--p', ((v - min) / (max - min)) * 100 + '%'); out.textContent = fmt(v); };
      let snapped = false;
      const input = h('input', {type: 'range', class: 'range', min, max, step, value, 'aria-label': label,
        onInput: (e) => { if (!snapped) { snapshot(); snapped = true; } paint(+e.target.value); onSet(+e.target.value, false); },
        onChange: (e) => { snapped = false; onSet(+e.target.value, true); }});
      paint(value);
      return h('div', {class: 'cb-field'}, h('label', null, label), h('div', {class: 'cb-slider'}, input, out));
    }

    function colourField(label, value, onSet) {
      const p = pal();
      const custom = /^#/.test(value);
      const chip = (v, text, hex) => h('button', {type: 'button', class: 'cb-col', 'aria-pressed': String(value === v), onClick: () => { snapshot(); onSet(v); }},
        h('i', {class: hex ? null : 'cb-col-cur', style: hex ? {background: hex} : null}), text);
      let snapped = false;
      const picker = h('input', {type: 'color', value: custom ? value : '#ff7a1a', 'aria-label': 'Custom colour',
        onInput: (e) => { if (!snapped) { snapshot(); snapped = true; } onSet(e.target.value, false); },
        onChange: (e) => { snapped = false; onSet(e.target.value); }});
      return h('div', {class: 'cb-field'}, h('label', null, label),
        h('div', {class: 'cb-cols'},
          chip('current', 'Current', null),
          chip('primary', 'Primary', p.primary), chip('secondary', 'Secondary', p.secondary), chip('white', 'White', rgbToHex(S.WHITE)),
          h('label', {class: 'cb-col', 'aria-pressed': String(custom)}, h('i', {style: {background: custom ? value : 'conic-gradient(#ff5a5a, #ffd75a, #5aff8c, #5ac8ff, #a05aff, #ff5a5a)'}}), 'Custom', picker)),
        value === 'current' ? h('span', {class: 'hint'}, 'Each light as it was when the celebration began: its own colour and brightness. Team lights: the team look.') : null);
    }

    function drawInspector() {
      const several = picks();
      if (several.length > 1) return drawGroup(several);
      const c = clip();
      if (!c) return drawShowSettings();
      const f = FIELDS[c.fx];
      const set = (k) => (v, done = true) => {
        c[k] = v;
        const repaint = () => { const el = tl.querySelector(`.cb-lane[data-lane="${sel.lane}"] .cb-clip[data-i="${sel.i}"] .cb-fill`); el?.replaceWith(clipFill(c, pal(), 0, fillAt(sel.lane))); };
        if (done) commit(); else { touch(); repaint(); seek(t); }
      };
      const lane = roleById(sel.lane) || {name: nameOf(sel.lane)};
      const solo = S.LIGHT_ID.test(sel.lane);
      mount(insp,
        h('div', {class: 'cb-insp-head'},
          h('div', null, h('div', {class: 'eyebrow'}, lane.name), h('div', {class: 'h2'}, fxName(c.fx))),
          h('button', {class: 'btn btn-ghost btn-icon btn-sm', title: 'Duplicate', 'aria-label': 'Duplicate block', onClick: duplicateClip}, icon('copy', 16)),
          h('button', {class: 'btn btn-ghost btn-icon btn-sm btn-danger', title: 'Delete (Del)', 'aria-label': 'Delete block', onClick: removeClip}, icon('trash', 16)),
          h('button', {class: 'btn btn-ghost btn-icon btn-sm', title: 'Done', 'aria-label': 'Close', onClick: () => select(null)}, icon('x', 16))),
        h('div', {class: 'cb-insp-body'},
          h('div', {class: 'cb-fxgrid', role: 'radiogroup', 'aria-label': 'Effect'}, S.FX.map((x) => h('button', {type: 'button', role: 'radio',
            'aria-checked': String(x.id === c.fx), title: x.hint, onClick: () => {
              if (x.id === c.fx) return;
              snapshot();
              Object.assign(c, S.cleanClip({...c, fx: x.id, rate: Math.max(c.rate, S.MIN_RATE[x.id] || 0)}));
              commit();
            }}, h('span', {class: ['cb-fxdot', 'fx-' + x.id]}), x.name))),
          h('p', {class: 'hint cb-fxhint'}, solo && MOVES.has(c.fx) && c.fx !== 'dance'
            ? `On one light, a ${fxName(c.fx).toLowerCase()} is a pulse. Put it on a role’s row to move through the room.`
            : S.FX.find((x) => x.id === c.fx).hint),
          f.c1 ? colourField(f.c1, c.c1, set('c1')) : null,
          f.b1 && (c.c1 !== 'current' || c.fx === 'dance') ? slider(f.b1, c.b1, 0.05, 1, 0.05, (v) => `${Math.round(v * 100)}%`, set('b1')) : null,
          f.c2 ? colourField(f.c2, c.c2, set('c2')) : null,
          f.b2 && c.c2 !== 'current' ? slider(f.b2, c.b2, 0, 1, 0.05, (v) => `${Math.round(v * 100)}%`, set('b2')) : null,
          f.rate ? slider(f.rate, c.rate, S.MIN_RATE[c.fx], c.fx === 'flash' || c.fx === 'sparkle' ? 4 : 8, 0.1, secs, set('rate')) : null,
          f.dir ? h('div', {class: 'cb-field'}, h('label', null, f.dir),
            seg([['fwd', 'Forwards'], ['back', 'Backwards'], ['bounce', 'Back and forth']], c.dir, (v) => { snapshot(); set('dir')(v); }, 'seg-sm'),
            h('span', {class: 'hint'}, 'In map order: each floor, left to right.')) : null,
          f.ease ? slider(f.ease, c.ease, 0, 4, 0.1, secs, set('ease')) : null,
          h('div', {class: 'cb-field cb-timing'}, h('label', null, 'Timing'),
            h('div', {class: 'cb-nums'},
              numBox('Starts at', c.start, (v) => { const list = show.lanes[sel.lane]; const prev = list[sel.i - 1], next = list[sel.i + 1];
                c.start = clamp(v, prev ? prev.start + prev.dur : 0, (next ? next.start : S.MAX_LENGTH) - c.dur); }),
              numBox('Lasts', c.dur, (v) => { const next = show.lanes[sel.lane][sel.i + 1];
                c.dur = clamp(v, S.GAP, (next ? next.start : S.MAX_LENGTH) - c.start); })))));
    }

    /** Several blocks selected: what they are, and an effect and colour to give them all. */
    function drawGroup(list) {
      const rows = [...new Set(list.map((p) => p.lane))].map((k) => roleById(k)?.name || nameOf(k));
      const a = Math.min(...list.map((p) => p.c.start)), b = Math.max(...list.map((p) => p.c.start + p.c.dur));
      const fxs = new Set(list.map((p) => p.c.fx));
      const coloured = list.filter((p) => FIELDS[p.c.fx].c1);
      const c1s = new Set(coloured.map((p) => p.c.c1));
      const fills = () => coloured.forEach((p) => tl.querySelector(`.cb-lane[data-lane="${p.lane}"] .cb-clip[data-i="${p.i}"] .cb-fill`)
        ?.replaceWith(clipFill(p.c, pal(), 0, fillAt(p.lane))));
      mount(insp,
        h('div', {class: 'cb-insp-head'},
          h('div', null, h('div', {class: 'eyebrow'}, rows.length === 1 ? rows[0] : `On ${plural(rows.length, 'row')}`), h('div', {class: 'h2'}, `${list.length} blocks`)),
          h('button', {class: 'btn btn-ghost btn-icon btn-sm btn-danger', title: 'Delete them (Del)', 'aria-label': 'Delete these blocks', onClick: removeClip}, icon('trash', 16)),
          h('button', {class: 'btn btn-ghost btn-icon btn-sm', title: 'Done', 'aria-label': 'Close', onClick: () => select(null)}, icon('x', 16))),
        h('div', {class: 'cb-insp-body'},
          h('div', {class: 'cb-group-sum'},
            h('div', null, h('span', {class: 'hint'}, 'From'), h('b', {class: 'num'}, `${secs(a)} – ${secs(b)}`)),
            rows.length > 1 ? h('div', null, h('span', {class: 'hint'}, 'Rows'), h('b', null, rows.join(', '))) : null),
          h('p', {class: 'hint'}, `Drag any of them to move them all: left or right in time, up or down onto other rows (${dropMode === 'move' ? 'moved' : 'copied'}: change it above the timeline). Arrow keys nudge them, and Delete removes them.`),
          h('div', {class: 'cb-field'}, h('label', null, 'Effect, for all of them'),
            h('div', {class: 'cb-fxgrid', role: 'radiogroup', 'aria-label': 'Effect'}, S.FX.map((x) => h('button', {type: 'button', role: 'radio',
              'aria-checked': String(fxs.size === 1 && fxs.has(x.id)), title: x.hint, onClick: () => {
                if (fxs.size === 1 && fxs.has(x.id)) return;
                snapshot();
                for (const p of list) Object.assign(p.c, S.cleanClip({...p.c, fx: x.id, rate: Math.max(p.c.rate, S.MIN_RATE[x.id] || 0)}));
                commit();
              }}, h('span', {class: ['cb-fxdot', 'fx-' + x.id]}), x.name)))),
          coloured.length ? colourField(coloured.length === list.length ? 'Colour, for all of them' : `Colour, for ${coloured.length === 1 ? 'the one' : `the ${coloured.length}`} with a colour`,
            c1s.size === 1 ? [...c1s][0] : null, (v, done = true) => {
              for (const p of coloured) p.c.c1 = v;
              if (done) commit(); else { touch(); fills(); seek(t); }
            }) : null));
    }

    function numBox(label, value, onSet) {
      return h('label', {class: 'cb-num'}, h('span', null, label),
        h('input', {class: 'input mono', type: 'number', min: 0, max: S.MAX_LENGTH, step: 0.1, value: Math.round(value * 10) / 10,
          onChange: (e) => { snapshot(); onSet(snap(+e.target.value || 0)); commit(); }}), h('i', null, 's'));
    }

    function drawShowSettings() {
      const saved = !isNew && !show.builtin && data.shows.some((s) => s.id === show.id);
      const plays = data.moments.filter((m) => shownFor(m)?.id === show.id);
      mount(insp,
        h('div', {class: 'cb-insp-head'}, h('div', null, h('div', {class: 'eyebrow'}, 'This celebration'), h('div', {class: 'h2'}, 'Settings'))),
        h('div', {class: 'cb-insp-body'},
          h('p', {class: 'hint'}, `Select a block on the timeline to change it. Double-click a lane, or use Add, to put a new one at the playhead. Select several with Shift-click or by dragging a box round them (on a touch screen, turn on Select), then drag them together, in time or up and down onto other rows. Drag a row by its name to move it (on a touch screen, press and hold it first). Pinch, or Ctrl/⌘ + scroll, to zoom.`),
          h('div', {class: 'cb-field'}, h('label', null, 'How long'), h('div', {class: 'cb-nums'},
            numBox('Lasts', show.length, (v) => { show.length = clamp(v, Math.max(1, ...ends()), S.MAX_LENGTH); }))),
          h('div', {class: 'cb-field'}, h('label', null, 'When it ends'),
            seg([['team', 'Back to how they were'], ['hold', 'Stay as it ends']], show.end, (v) => { snapshot(); show.end = v; commit(); }, 'seg-sm'),
            h('span', {class: 'hint'}, show.end === 'team'
              ? 'In a game with team colours on, team lights blend back to them after a score. Otherwise (Play on my lights, or a game with team colours off) every light goes back to exactly how it was, over the fade below. The preview shows a game; Play on my lights shows your lights.'
              : 'Team lights stay as the celebration ends, until the next one (with no team colours on, they go back to how they were just after). The rest still go back to how they were.')),
          h('div', {class: 'cb-field'}, h('label', null, 'Between blocks'),
            seg(Object.entries(S.GAPS), show.gaps, (v) => { snapshot(); show.gaps = v; commit(); }, 'seg-sm'),
            h('span', {class: 'hint'}, GAP_HINT[show.gaps])),
          slider('Fade back over', show.back, 0, S.MAX_BACK, 0.5, (v) => (v ? secs(v) : 'At once'),
            (v, done) => { show.back = v; if (done) commit(); else touch(); }),
          h('div', {class: 'cb-field'}, toggle(show.loop, (v) => { snapshot(); show.loop = v; commit(); }, 'Repeat it',
            'For the win: keeps going for as long as the win celebration lasts (two minutes, or ten seconds).')),
          h('div', {class: 'cb-field'}, h('label', null, 'Plays for'),
            saved || show.builtin ? h('div', {class: 'cb-plays'}, [...new Set(data.moments.map((m) => m.group))].map((g) => h('div', {class: 'cb-plays-group'},
              h('span', {class: 'cb-plays-name'}, g), data.moments.filter((m) => m.group === g).map((m) => {
              const on = shownFor(m)?.id === show.id;
              return h('button', {type: 'button', class: 'chip', 'aria-pressed': String(on),
                onClick: async () => {
                  const v = on ? null : show.id;
                  if (on && m.default === show.id) { toast(`${show.name} is the default for ${m.label.toLowerCase()}. Pick another celebration for it instead.`); return; }
                  if (await act('celebrations', {moment: m.key, show: v})) { m.show = v; drawInspector(); }
                }}, on ? icon('check', 13, 2.4) : null, m.label);
            })))) : h('p', {class: 'hint'}, 'Save it first, then choose the moments it plays for.'),
            plays.length && show.builtin ? h('p', {class: 'hint'}, 'Changes to a built-in celebration are saved as your own copy.') : null),
          !isNew ? h('div', {class: 'cb-field'}, h('label', null, 'Start another from this one'),
            h('div', null, h('button', {class: 'btn btn-sm', onClick: () => duplicate(show)}, icon('copy', 15), 'Duplicate')),
            h('span', {class: 'hint'}, dirty ? 'A new celebration, with the changes you haven’t saved. This one stays as it was last saved.'
              : 'A new celebration that starts as a copy of this one: change it and save it under its own name.')) : null,
          !show.builtin && !isNew ? h('div', {class: 'cb-field cb-danger'},
            h('button', {class: ['btn', 'btn-sm', confirmDelete ? 'btn-danger' : 'btn-ghost btn-danger'], onClick: async () => {
              if (!confirmDelete) { confirmDelete = true; drawShowSettings(); return; }
              if (await act('shows/delete', {id: show.id})) { dirty = false; await load(); go('celebrations'); }
            }}, icon('trash', 15), confirmDelete ? 'Delete it for good' : 'Delete this celebration')) : null));
    }

    // -- save / leave
    async function save() {
      const body = {...show};
      if (show.builtin) {
        body.id = '';
        const original = data.shows.find((s) => s.id === show.id);
        if (original && body.name === original.name) body.name = `My ${original.name.toLowerCase()}`;
      }
      if (isNew) body.id = '';
      const r = await act('shows/save', {show: body});
      if (!r?.show) return;
      dirty = false;
      await load();
      if (r.show.id !== show.id || isNew) { location.hash = `#/celebrations/edit/${r.show.id}`; return; }   // (the router redraws)
      dirtyBadge.hidden = true;
      drawInspector();
    }
    function leave() {
      if (dirty && !confirmLeave) {
        confirmLeave = true;
        mount(back, icon('alert', 15), h('span', null, 'Leave without saving?'));
        back.classList.add('btn-danger');
        return;
      }
      go('celebrations');
    }

    // -- keys and size
    const onKey = (e) => {
      if (drag) { if (e.key === 'Escape') { e.preventDefault(); drag.cancel(); } else drag.key(e); return; }
      if (e.target.closest('input, select, textarea, button, a')) return;
      if (!e.metaKey && !e.ctrlKey && !e.altKey && (e.key === '=' || e.key === '+' || e.key === '-' || e.key === '0')) {
        e.preventDefault();
        zoomTo(e.key === '0' ? 1 : e.key === '-' ? zoom / 1.6 : zoom * 1.6);
        return;
      }
      const any = !!sel || many.size > 0;
      if ((e.key === 'Delete' || e.key === 'Backspace') && any) { e.preventDefault(); removeClip(); }
      else if (e.key === ' ') { e.preventDefault(); playing ? stop() : play(); }
      else if (e.key === 'z' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); doUndo(); }
      else if (e.key === 'a' && (e.metaKey || e.ctrlKey)) {   // every block you can see
        e.preventDefault();
        setPicks(rowsNow.filter((r) => r.own).flatMap((r) => show.lanes[r.key]));
        paintPicks(); drawInspector();
      } else if (e.key === 'Escape' && any) select(null);
      else if ((e.key === 'ArrowUp' || e.key === 'ArrowDown') && any) {   // a row up or down
        e.preventDefault();
        const list = picks().filter((p) => rowIdx(p.lane) >= 0), off = e.key === 'ArrowUp' ? -1 : 1;
        if (!list.length || list.some((p) => !rowsNow[rowIdx(p.lane) + off])) return;
        snapshot();
        dropGroup(list, list.map((p) => ({...p.c})), off, 0, dropMode === 'move');
      } else if ((e.key === 'ArrowLeft' || e.key === 'ArrowRight') && many.size) {
        e.preventDefault();
        const list = picks(), [lo, hi] = limits(list, S.MAX_LENGTH);
        const ds = clamp((e.key === 'ArrowLeft' ? -1 : 1) * (e.shiftKey ? 1 : step()), lo, hi);
        if (!ds) return;
        snapshot();
        for (const p of list) p.c.start = r2(p.c.start + ds);
        commit();
      } else if ((e.key === 'ArrowLeft' || e.key === 'ArrowRight') && sel) {
        e.preventDefault();
        const c = clip(), list = show.lanes[sel.lane];
        const prev = list[sel.i - 1], next = list[sel.i + 1];
        snapshot();
        c.start = snap(clamp(c.start + (e.key === 'ArrowLeft' ? -1 : 1) * (e.shiftKey ? 1 : step()),
          prev ? prev.start + prev.dur : 0, (next ? next.start : S.MAX_LENGTH) - c.dur));
        commit();
      }
    };
    document.addEventListener('keydown', onKey);
    const ro = new ResizeObserver(() => { drawTimeline(); });
    ro.observe(tl);
    tl.addEventListener('scroll', syncScroll, {passive: true});
    // zoom: a trackpad pinch (a wheel with ctrlKey), Ctrl/⌘ + scroll, Safari's gesture events, two fingers on a screen
    tl.addEventListener('wheel', (e) => {
      if (!(e.ctrlKey || e.metaKey)) return;
      e.preventDefault();
      const dy = clamp(e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY, -60, 60);
      zoomSoon(zoomBase() * Math.exp(-dy * 0.012), e.clientX);
    }, {passive: false});
    let pinch = null, g0 = 1;
    tl.addEventListener('gesturestart', (e) => { e.preventDefault(); g0 = zoom; });
    tl.addEventListener('gesturechange', (e) => { e.preventDefault(); if (!pinch) zoomSoon(g0 * e.scale, e.clientX); });
    tl.addEventListener('gestureend', (e) => e.preventDefault());
    const fingers = (ts) => ({d: Math.max(12, Math.hypot(ts[0].clientX - ts[1].clientX, ts[0].clientY - ts[1].clientY)), x: (ts[0].clientX + ts[1].clientX) / 2});
    // A touch's events go to the element it started on, even once a zoom has redrawn the timeline without it:
    // so a pinch listens on those elements, not on the timeline.
    const pinchMove = (e) => {
      if (!pinch || e.touches.length < 2) return;
      e.preventDefault();
      const f = fingers(e.touches);
      zoomSoon(pinch.z * (f.d / pinch.d), f.x, pinch.at);
    };
    const pinchEnd = (e) => {
      if (!pinch || e.touches?.length >= 2) return;
      for (const n of pinch.nodes) {
        n.removeEventListener('touchmove', pinchMove);
        n.removeEventListener('touchend', pinchEnd);
        n.removeEventListener('touchcancel', pinchEnd);
      }
      pinch = null;
    };
    tl.addEventListener('touchstart', (e) => {
      if (e.touches.length !== 2) return;
      e.preventDefault();
      drag?.cancel();
      pinchEnd({});
      const f = fingers(e.touches), left = tl.getBoundingClientRect().left + labelW();
      const nodes = new Set([...e.touches].map((k) => k.target));
      pinch = {...f, z: zoom, at: (f.x - left + tl.scrollLeft) / pps, nodes};   // the moment between your fingers stays between them
      for (const n of nodes) {
        n.addEventListener('touchmove', pinchMove, {passive: false});
        n.addEventListener('touchend', pinchEnd);
        n.addEventListener('touchcancel', pinchEnd);
      }
    }, {passive: false});
    const touches = new Set();   // a second finger: a pinch, not a second drag
    tl.addEventListener('pointerdown', (e) => {
      if (e.pointerType !== 'touch') return;
      touches.add(e.pointerId);
      if (touches.size > 1) { e.stopPropagation(); drag?.cancel(); }
    }, true);
    const lift = (e) => touches.delete(e.pointerId);
    window.addEventListener('pointerup', lift, true);
    window.addEventListener('pointercancel', lift, true);

    dirtyBadge.hidden = !dirty;
    paintPlay();
    drawStage();
    drawTimeline();
    drawInspector();
    seek(0);

    return {
      repaint() { drawTimeline(); drawInspector(); seek(t); root.querySelector('.cb-pal .cb-palsw')?.replaceWith(palPicker().querySelector('.cb-palsw')); },
      destroy() {
        stop(); ro.disconnect(); stagePlan?.destroy(); drag?.cancel(); cancelAnimationFrame(zoomFrame);
        document.removeEventListener('keydown', onKey);
        window.removeEventListener('pointerup', lift, true);
        window.removeEventListener('pointercancel', lift, true);
      },
    };
  }

  load().then(draw);
  draw();

  return {
    params(p) { route = p || []; if (data) draw(); return true; },
    destroy() { ed?.destroy(); },
  };
}
