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
import {createPlan, rank, arrange} from '../floorplan.js';
import {planData, floorsOf, painter, liveState} from './lightmap.js';

const SAMPLE = {key: '', name: 'Sample colours', primary: '#2f6bff', secondary: '#f2b33d'};
const SNAP = 0.1;
const MAX_BULBS = 10;
const snap = (v) => Math.round(v / SNAP) * SNAP;
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const secs = (v) => `${(Math.round(v * 10) / 10).toFixed(1).replace(/\.0$/, '')} s`;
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
    data.roles ||= S.BUILTIN_ROLES;
    data.pixels ||= [];
    data.map ||= {rooms: {}, pins: {}};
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
    if (mode === 'new') return openEditor(S.clean({name: 'My celebration', length: 8, lanes: {team: [
      {start: 0, dur: 1.5, fx: 'glow', c1: 'secondary', b1: 1, ease: 0.8},
      {start: 1.5, dur: 5, fx: 'breathe', c1: 'secondary', c2: 'primary', b1: 1, b2: 0.5, rate: 2.4}], flash: []}}), true);
    if (mode === 'edit' && showById(id)) return openEditor(showById(id), false);
    drawList();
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

  function drawList() {
    const p = pal();
    const groups = [];
    for (const m of data.moments) {
      let g = groups.find((x) => x.name === m.group);
      if (!g) groups.push(g = {name: m.group, items: []});
      g.items.push(m);
    }
    const usedFor = (s) => [...new Set(data.moments.filter((m) => shownFor(m)?.id === s.id).map((m) => m.label))];
    const card = (s) => {
      const used = usedFor(s);
      return h('a', {class: 'cb-card', href: `#/celebrations/edit/${s.id}`},
        thumb(s, p),
        h('div', {class: 'cb-card-body'},
          h('div', {class: 'cb-card-top'}, h('b', null, s.name),
            h('span', {class: ['badge', s.builtin ? '' : 'ok']}, s.builtin ? 'Built in' : 'Yours')),
          h('div', {class: 'cb-card-meta mono'}, s.length ? secs(s.length) : '—', s.loop ? ' · repeats' : '', s.end === 'hold' ? ' · stays' : ''),
          s.about ? h('p', {class: 'hint'}, s.about) : null,
          used.length ? h('div', {class: 'cb-used'}, icon('check', 13, 2.2), h('span', null, used.slice(0, 3).join(', ') + (used.length > 3 ? ` +${used.length - 3}` : ''))) : null));
    };
    const noLights = !haLights().length;
    mount(root, h('div', {class: 'page cb-page'},
      h('div', {class: 'page-head'},
        h('div', {class: 'titles'},
          h('div', {class: 'eyebrow'}, 'What the lights do'),
          h('h1', {class: 'h1'}, 'Celebrations'),
          h('p', {class: 'prose small'}, 'Pick a celebration for each moment, or make your own on the timeline. Every change fades on the bulb itself, and nothing flashes faster than about once a second.')),
        h('div', {class: 'actions'}, palPicker(),
          h('a', {class: 'btn btn-primary', href: '#/celebrations/new'}, icon('plus', 16, 2), 'New celebration'))),
      data.error ? h('div', {class: 'notice bad', style: 'margin-bottom:16px'}, icon('alert', 16), h('div', null, data.error)) : null,
      noLights ? h('div', {class: 'notice', style: 'margin-bottom:16px'}, icon('info', 16),
        h('div', null, 'No lights are picked yet, so celebrations have nothing to play on. ', h('a', {href: '#/lights'}, 'Pick your lights'), '.')) : null,
      h('div', {class: 'cb-layout'},
        h('section', {class: 'panel cb-moments'},
          h('div', {class: 'panel-head'}, h('div', {class: 'h2'}, 'When something happens')),
          h('div', {class: 'panel-body'}, groups.map((g) => h('div', {class: 'cb-group'},
            h('div', {class: 'eyebrow'}, g.name),
            g.items.map((m) => {
              const s = shownFor(m);
              return h('div', {class: 'cb-moment'},
                h('div', {class: 'cb-m-text'}, h('b', null, m.label),
                  s ? h('div', {class: 'cb-m-strip'}, s.lanes.team.map((c) => clipFill(c, p, s.length))) : null),
                momentSelect(m),
                lightsChip(m),
                h('button', {class: 'btn btn-ghost btn-icon btn-sm', title: `Try it: plays the ${m.label.toLowerCase()} on your lights`,
                  'aria-label': `Try ${m.label}`, onClick: () => act('play', m.try)}, icon('play', 15)));
            }))))),
        h('section', {class: 'cb-library'},
          h('div', {class: 'cb-lib-head'}, h('div', {class: 'h2'}, 'Celebrations'),
            h('span', {class: 'hint'}, 'Open one to see it on the timeline. Built-in ones are saved as your own copy.')),
          h('div', {class: 'cb-cards'}, data.shows.filter((s) => s.id !== 'none').map(card))))));
  }

  // ---------------------------------------------------------------- which lights join in, per moment
  function lightsChip(m) {
    const all = allLights();
    if (!all.length) return h('span');
    const out = (m.left_out || []).filter((i) => all.includes(i));
    const n = all.length - out.length;
    return h('button', {class: ['btn', 'btn-ghost', 'btn-sm', 'cb-lights', out.length && 'some'],
      title: out.length ? `${n} of ${all.length} lights join in. Change which.` : 'Every light joins in. Change which.',
      'aria-label': `Lights for ${m.label}: ${out.length ? `${n} of ${all.length}` : 'all'}`, onClick: () => openLights(m)},
    icon('bulb', 15), h('span', {class: 'num'}, out.length ? `${n}/${all.length}` : 'All'));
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
        h('p', {class: 'hint'}, m.group === 'Every game' ? `Which lights join in for ${m.label.toLowerCase()}.` : `Which lights join in for a ${m.group.toLowerCase()} ${m.label.toLowerCase()}.`,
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
    let sel = null;              // {lane, i}
    let dirty = isNew;
    let t = 0;                   // playhead, seconds
    let playing = null;          // {start (performance.now - t*1000), raf}
    let view = 0;                // seconds the timeline shows (frozen while dragging)
    let pps = 40;                // pixels per second
    let confirmLeave = false, confirmDelete = false;
    let active = null;           // the lane Add puts a block on, when no block is selected
    const collapsed = new Set(JSON.parse(localStorage.getItem('gdl.cb.collapsed') || '[]'));   // roles with their lights hidden
    const undo = [];

    // -- which lights play what
    const order = rank(data.map);
    const kindOf = (id) => entity(id)?.kind || (id.startsWith('switch.') ? 'onoff' : 'color');
    const flashRole = () => roleById('flash') || S.BUILTIN_ROLES[1];
    /** The role a light plays as: its own, except that a light that can't show colours can't wear team colours. */
    const playsAs = (id) => { const r = roleOfLight(id) || flashRole(); return r.game === 'team' && kindOf(id) !== 'color' ? flashRole() : r; };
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
    function select(s) { sel = s; confirmDelete = false; drawTimeline(); drawInspector(); }
    function sortLane(lane) {
      const c = clip();
      show.lanes[lane].sort((a, b) => a.start - b.start);
      if (c && sel.lane === lane) sel.i = show.lanes[lane].indexOf(c);
    }

    // -- preview
    let stageGroups = [];
    function plan() {
      stageGroups = groupsOf(stageLights());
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
        painted ||= painter({show, pal: S.palFrom(pal()), map: data.map, roles: data.roles, lights: data.lights, entity, total: show.length});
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
        const s = !w ? S.ROOM_LIGHT : w.g.game === 'team' ? S.lightAt(p, t, w.g.lane, home.get(id), w.i, 'team')
          : S.lightAt(p, t, w.g.lane, S.ROOM_LIGHT, w.i, 'asis');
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
      mount(stage, data.roles.map(row));
    }

    function play() {
      if (t >= show.length) t = 0;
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
      paintPlay();
    }
    function paintPlay() {
      mount(playBtn, icon(playing ? 'stop' : 'play', 15), h('span', null, playing ? 'Stop' : 'Preview'));
    }
    async function tryOnLights() {
      const r = await act('shows/try', {show, team: pal().key || null});
      if (r) { toast('Playing on your lights'); stop(); seek(0); play(); }
    }

    // -- timeline
    const toolsBar = () => mount(tools,
      h('div', {class: 'cb-add'}, h('span', {class: 'eyebrow'}, 'Add'),
        S.FX.map((f) => h('button', {class: 'btn btn-ghost btn-sm', title: f.hint, onClick: () => addClip(sel?.lane || active || 'team', t, f.id)},
          h('span', {class: ['cb-fxdot', 'fx-' + f.id]}), f.name))),
      h('span', {class: 'spacer'}),
      h('button', {class: 'btn btn-ghost btn-sm btn-icon', title: 'Undo (Ctrl+Z)', 'aria-label': 'Undo', disabled: !undo.length, onClick: () => doUndo()}, icon('undo', 16)));

    function measure() {
      const track = tl.querySelector('.cb-track');
      const w = track ? track.clientWidth : 600;
      if (!view) view = Math.max(6, Math.ceil(show.length * 1.2 + 1));
      pps = w / view;
    }
    const x = (sec) => sec * pps;
    const timeAt = (e, el) => (e.clientX - el.getBoundingClientRect().left) / pps;

    /**
     * Give a lane blocks of its own, starting from a copy of the lane it was following: a role of yours (it
     * follows the built-in lane of its kind) or a light (it follows its role).
     */
    function ownLane(key, from) {
      snapshot();
      show.lanes[key] = (show.lanes[from] || []).map((c) => ({...c}));
      sel = null;
      active = key;
      commit();
    }
    function followLane(key) {
      snapshot();
      delete show.lanes[key];
      if (sel?.lane === key) sel = null;
      if (active === key) active = null;
      commit();
    }
    function toggleRole(id) {
      collapsed.has(id) ? collapsed.delete(id) : collapsed.add(id);
      localStorage.setItem('gdl.cb.collapsed', JSON.stringify([...collapsed]));
      drawTimeline();
    }
    const fillAt = (lane) => (S.LIGHT_ID.test(lane) ? {i: 0, n: 1} : null);   // a light's own lane: one light

    /** The rows: each role, then (unless folded) each of its lights in map order. */
    function timelineRows() {
      const L = roleLights();
      const where = new Map();   // light -> {i, n}: where it is among the lights playing its lane
      for (const g of groupsOf(L)) g.ids.forEach((id, i) => where.set(id, {i, n: g.ids.length}));
      const rows = [];
      for (const role of data.roles) {
        const ids = L[role.id] || [];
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
        return h('div', {class: ['cb-tl-label', 'light', !own && 'follows', isActive && 'active']},
          h('div', {class: 'cb-tl-name'}, h('b', {title: nameOf(key)}, nameOf(key)),
            own ? h('button', {type: 'button', class: 'cb-follow-btn', title: `Same as ${role.name} again (drops its own blocks)`,
              'aria-label': `${nameOf(key)}: same as ${role.name} again`, onClick: () => followLane(key)}, icon('link', 13)) : null),
          h('span', {class: 'hint'}, own ? (areaOf(key) ? `Own blocks · ${areaOf(key)}` : 'Own blocks') : areaOf(key) || `As ${role.name}`));
      }
      const n = row.ids.length, open = !collapsed.has(key);
      const count = n ? plural(n, 'light') : role.builtin ? 'none picked' : 'no lights yet';
      const base = roleById(row.lane)?.name || 'Team colours';
      return h('div', {class: ['cb-tl-label', 'role', !own && 'follows', isActive && 'active']},
        h('div', {class: 'cb-tl-name'},
          n ? h('button', {type: 'button', class: 'cb-fold', 'aria-expanded': String(open), title: open ? 'Hide its lights' : 'Show its lights',
            'aria-label': `${open ? 'Hide' : 'Show'} the lights in ${role.name}`, onClick: () => toggleRole(key)}, icon(open ? 'chevDown' : 'chevRight', 14))
            : h('span', {class: 'cb-fold'}),
          h('b', {title: role.name}, role.name),
          !role.builtin && own ? h('button', {type: 'button', class: 'cb-follow-btn', title: `Same as ${roleById(row.from)?.name} again (drops this lane)`,
            'aria-label': `${role.name}: same as ${roleById(row.from)?.name} again`, onClick: () => followLane(key)}, icon('link', 14)) : null),
        h('span', {class: 'hint', title: own ? count : `${count}, doing what ${base} do`}, own ? count : `As ${base}`));
    }

    function drawTimeline() {
      view = 0;
      const ruler = h('div', {class: 'cb-track cb-ruler'});
      const rows = timelineRows();
      const lanes = rows.map((r) => h('div', {class: ['cb-track', 'cb-lane', r.kind, !r.own && 'follows', active === r.key && r.own && 'active'], dataset: {lane: r.key}}));
      mount(tl,
        h('div', {class: 'cb-tl-label cb-tl-corner'}, h('span', {class: 'mono'}, 'sec')), ruler,
        rows.flatMap((r, k) => [rowLabel(r), lanes[k]]),
        h('div', {class: 'cb-head'}));
      measure();
      // ruler: a number every `lab` seconds (at least ~36px apart), small ticks between
      const lab = [1, 2, 5, 10].find((v) => v * pps >= 36) || 10;
      const minor = {1: 0.5, 2: 1, 5: 1, 10: 5}[lab];
      for (let s = 0; s <= view + 1e-6; s += minor) {
        const major = Math.abs(s / lab - Math.round(s / lab)) < 1e-6;
        ruler.appendChild(h('span', {class: ['cb-tick', major && 'major'], style: {left: x(s) + 'px'}}, major ? String(Math.round(s)) : null));
      }
      ruler.appendChild(h('div', {class: 'cb-past', style: {left: x(show.length) + 'px'}}));
      const end = h('div', {class: 'cb-end', style: {left: x(show.length) + 'px'}, title: 'Drag to change how long it lasts'}, h('span', null, secs(show.length)));
      ruler.appendChild(end);
      rows.forEach((row, k) => {
        const lane = lanes[k], id = row.key;
        lane.appendChild(h('div', {class: 'cb-past', style: {left: x(show.length) + 'px'}}));
        if (!row.own) {   // a ghost of what it plays now (this light's part of it), and a way to give it its own
          const at = row.kind === 'light' && row.n ? {i: row.i, n: row.n} : null;
          (show.lanes[row.lane] || []).forEach((c) => lane.appendChild(h('div', {class: 'cb-ghost', style: {left: x(c.start) + 'px', width: Math.max(6, x(c.dur)) + 'px'}},
            clipFill(c, pal(), 0, at))));
          const label = row.kind === 'role' ? `Own lane for ${row.role.name}` : 'Own blocks';
          lane.appendChild(h('button', {type: 'button', class: 'btn btn-sm cb-own',
            title: row.kind === 'role' ? `Give ${row.role.name} blocks of its own, starting from a copy of these`
              : `Give ${nameOf(id)} blocks of its own, starting from a copy of what it plays now`,
            'aria-label': row.kind === 'role' ? label : `Own blocks for ${nameOf(id)}`,
            onClick: () => ownLane(id, row.from)}, icon('plus', 14, 2), h('span', {class: 'cb-own-text'}, label)));
          lane.addEventListener('pointerdown', (e) => { if (e.target.closest('button')) return; if (sel) select(null); seek(clamp(timeAt(e, lane), 0, show.length)); });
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
      const on = sel && sel.lane === lane && sel.i === i;
      const el = h('div', {class: ['cb-clip', on && 'sel'], dataset: {i}, style: {left: x(c.start) + 'px', width: Math.max(6, x(c.dur)) + 'px'},
        role: 'button', 'aria-label': `${fxName(c.fx)}, ${secs(c.start)} to ${secs(c.start + c.dur)}`},
      clipFill(c, pal(), 0, fillAt(lane)),
      h('span', {class: 'cb-clip-label'}, h('b', null, fxName(c.fx)), h('span', {hidden: x(c.dur) < 78}, secs(c.dur))),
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

    function onLaneDown(e, lane, laneEl) {
      const el = e.target.closest('.cb-clip');
      if (!el) {
        active = lane;
        if (sel) select(null);
        else {
          tl.querySelectorAll('.active').forEach((n) => n.classList.remove('active'));
          laneEl.classList.add('active'); laneEl.previousElementSibling?.classList.add('active');
        }
        seek(clamp(timeAt(e, laneEl), 0, show.length));
        return;
      }
      e.preventDefault();
      const i = +el.dataset.i;
      const list = show.lanes[lane];
      const c = list[i], orig = {...c};
      const mode = e.target.classList.contains('l') ? 'l' : e.target.classList.contains('r') ? 'r' : 'move';
      const lo = i > 0 ? list[i - 1].start + list[i - 1].dur : 0;
      const hi = i + 1 < list.length ? list[i + 1].start : view;
      const x0 = e.clientX;
      let moved = false;
      if (!(sel && sel.lane === lane && sel.i === i)) { sel = {lane, i}; drawInspector(); tl.querySelectorAll('.cb-clip.sel').forEach((n) => n.classList.remove('sel')); el.classList.add('sel'); }
      laneEl.setPointerCapture(e.pointerId);
      const move = (ev) => {
        const d = snap((ev.clientX - x0) / pps);
        if (!moved && Math.abs(ev.clientX - x0) < 3) return;
        if (!moved) { snapshot(); moved = true; }
        if (mode === 'move') c.start = snap(clamp(orig.start + d, lo, Math.max(lo, hi - orig.dur)));
        else if (mode === 'l') {
          const s = snap(clamp(orig.start + d, lo, orig.start + orig.dur - S.GAP));
          c.dur = snap(orig.start + orig.dur - s); c.start = s;
        } else c.dur = snap(clamp(orig.dur + d, S.GAP, hi - orig.start));
        el.style.left = x(c.start) + 'px';
        el.style.width = Math.max(6, x(c.dur)) + 'px';
        el.querySelector('.cb-clip-label span').textContent = secs(c.dur);
      };
      const up = () => {
        laneEl.removeEventListener('pointermove', move);
        laneEl.removeEventListener('pointerup', up);
        laneEl.removeEventListener('pointercancel', up);
        if (moved) commit();
        else seek(t);
      };
      laneEl.addEventListener('pointermove', move);
      laneEl.addEventListener('pointerup', up);
      laneEl.addEventListener('pointercancel', up);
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
      sel = {lane, i: 0};
      sortLane(lane);
      sel.i = list.indexOf(c);
      commit();
    }

    function removeClip() {
      if (!sel) return;
      snapshot();
      show.lanes[sel.lane].splice(sel.i, 1);
      sel = null;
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
          h('p', {class: 'hint'}, 'Select a block on the timeline to change it. Double-click a lane, or use Add, to put a new one at the playhead.'),
          h('div', {class: 'cb-field'}, h('label', null, 'How long'), h('div', {class: 'cb-nums'},
            numBox('Lasts', show.length, (v) => { show.length = clamp(v, Math.max(1, ...ends()), S.MAX_LENGTH); }))),
          h('div', {class: 'cb-field'}, h('label', null, 'When it ends'),
            seg([['team', 'Back to how they were'], ['hold', 'Stay as it ends']], show.end, (v) => { snapshot(); show.end = v; commit(); }, 'seg-sm'),
            h('span', {class: 'hint'}, show.end === 'team'
              ? 'Team lights blend back to the team look; the rest go back to exactly how they were.'
              : 'Team lights stay as the celebration ends, until the next one. The rest still go back to how they were.')),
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
      if (e.target.closest('input, select, textarea, button, a')) return;
      if ((e.key === 'Delete' || e.key === 'Backspace') && sel) { e.preventDefault(); removeClip(); }
      else if (e.key === ' ') { e.preventDefault(); playing ? stop() : play(); }
      else if (e.key === 'z' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); doUndo(); }
      else if (e.key === 'Escape' && sel) select(null);
      else if ((e.key === 'ArrowLeft' || e.key === 'ArrowRight') && sel) {
        e.preventDefault();
        const c = clip(), list = show.lanes[sel.lane];
        const prev = list[sel.i - 1], next = list[sel.i + 1];
        snapshot();
        c.start = snap(clamp(c.start + (e.key === 'ArrowLeft' ? -1 : 1) * (e.shiftKey ? 1 : SNAP),
          prev ? prev.start + prev.dur : 0, (next ? next.start : S.MAX_LENGTH) - c.dur));
        commit();
      }
    };
    document.addEventListener('keydown', onKey);
    const ro = new ResizeObserver(() => { drawTimeline(); });
    ro.observe(tl);

    dirtyBadge.hidden = !dirty;
    paintPlay();
    drawStage();
    drawTimeline();
    drawInspector();
    seek(0);

    return {
      repaint() { drawTimeline(); drawInspector(); seek(t); root.querySelector('.cb-pal .cb-palsw')?.replaceWith(palPicker().querySelector('.cb-palsw')); },
      destroy() { stop(); ro.disconnect(); stagePlan?.destroy(); document.removeEventListener('keydown', onKey); },
    };
  }

  load().then(draw);
  draw();

  return {
    params(p) { route = p || []; if (data) draw(); return true; },
    destroy() { ed?.destroy(); },
  };
}
