// Celebrations: which show plays for each moment (touchdown, goal, win ...), the shows themselves, and a
// timeline editor to make your own: a lane per light role, blocks you drag and stretch, a live preview of
// your lights, and "Play on my lights". The look and feel follow Limelight's timeline, in seconds instead
// of song beats. The show logic is app/shows.js (a copy of gamedaylights/shows.py).

import {h, icon, mount, plural} from '../dom.js';
import {api, act, toast} from '../api.js';
import {seg, toggle, empty} from '../components.js';
import {rgbToHex} from '../color.js';
import * as S from '../shows.js';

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
  dark: {ease: 'Fade out over'},
};

export function render(root, {params, go}) {
  let data = null;               // /api/celebrations
  let palKey = null;             // whose colours to preview in
  let ed = null;                 // the editor, when one is open
  let route = params || [];

  const pals = () => (data?.palettes?.length ? data.palettes : [SAMPLE]);
  const pal = () => pals().find((p) => p.key === palKey) || pals()[0];
  const showById = (id) => data?.shows.find((s) => s.id === id);
  const shownFor = (m) => showById(m.show) || showById(m.default);

  async function load() {
    try {
      data = await api('celebrations');
      data.shows = data.shows.map((s) => ({...S.clean(s), builtin: !!s.builtin}));
    } catch (e) {
      data = {moments: [], shows: [], palettes: [], lights: {team: [], flash: []}, error: e.message};
    }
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
    const lanes = S.LANES.filter((l) => l.id === 'team' || show.lanes[l.id]?.length);
    return h('div', {class: 'cb-thumb', 'aria-hidden': 'true'}, lanes.map((l) => h('div', {class: 'cb-thumb-lane'},
      show.lanes[l.id].map((c) => clipFill(c, p, show.length)))));
  }

  /** A block's fill: one gradient, or two stripes for dance (every other light). */
  function clipFill(c, p, length, extra = {}) {
    const P = S.palFrom(p);
    const stripes = c.fx === 'dance' ? [0, 1] : [0];
    const style = length ? {left: (c.start / length) * 100 + '%', width: (Math.min(c.dur, length - c.start) / length) * 100 + '%'} : {};
    return h('div', {class: ['cb-fill', 'fx-' + c.fx], style, ...extra},
      stripes.map((part) => h('span', {style: {background: S.clipGradient(c, P, part)}})));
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
    const noLights = !data.lights.team.length && !data.lights.flash.length;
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
                h('button', {class: 'btn btn-ghost btn-icon btn-sm', title: `Try it: plays the ${m.label.toLowerCase()} on your lights`,
                  'aria-label': `Try ${m.label}`, onClick: () => act('play', m.try)}, icon('play', 15)));
            }))))),
        h('section', {class: 'cb-library'},
          h('div', {class: 'cb-lib-head'}, h('div', {class: 'h2'}, 'Celebrations'),
            h('span', {class: 'hint'}, 'Open one to see it on the timeline. Built-in ones are saved as your own copy.')),
          h('div', {class: 'cb-cards'}, data.shows.filter((s) => s.id !== 'none').map(card))))));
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
    const undo = [];
    const lightsOf = (lane) => data.lights[lane] || [];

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
            h('div', {class: 'cb-stage-head'}, h('div', {class: 'eyebrow'}, 'Preview'), clock), stage),
          h('section', {class: 'panel cb-tl-panel'}, tools, tl)),
        insp)));

    // -- state helpers
    function snapshot() { undo.push(JSON.stringify(show)); if (undo.length > 60) undo.shift(); }
    function touch() { dirty = true; confirmLeave = false; dirtyBadge.hidden = false; }
    function commit() { show.length = Math.max(show.length, ...ends()); touch(); drawTimeline(); drawInspector(); seek(t); }
    const ends = () => S.LANES.flatMap((l) => show.lanes[l.id].map((c) => c.start + c.dur));
    const clip = () => (sel ? show.lanes[sel.lane][sel.i] : null);
    function select(s) { sel = s; confirmDelete = false; drawTimeline(); drawInspector(); }
    function sortLane(lane) {
      const c = clip();
      show.lanes[lane].sort((a, b) => a.start - b.start);
      if (c && sel.lane === lane) sel.i = show.lanes[lane].indexOf(c);
    }

    // -- preview
    function plan() { return S.compile(show, S.palFrom(pal())); }
    let cached = null;
    function seek(at) {
      t = clamp(at, 0, Math.max(show.length + 1.6, 0));
      cached = plan();
      paintStage();
      paintHead();
    }
    function paintStage() {
      const P = S.palFrom(pal());
      const n = {team: Math.min(MAX_BULBS, lightsOf('team').length || 4), flash: Math.min(MAX_BULBS, lightsOf('flash').length || 2)};
      const st = S.simulate(cached || plan(), t, n, P);
      for (const lane of ['team', 'flash']) {
        const bulbs = stage.querySelectorAll(`[data-lane="${lane}"] .cb-bulb`);
        bulbs.forEach((b, i) => {
          const s = st[lane][i];
          const on = s.rgb && s.bri > 0.004;
          b.style.setProperty('--c', on ? `rgb(${s.rgb.map(Math.round).join(' ')})` : 'transparent');
          b.style.setProperty('--k', on ? (0.15 + 0.85 * s.bri).toFixed(3) : 0);
        });
      }
      clock.textContent = `${tc(Math.min(t, show.length))} / ${tc(show.length)}`;
    }
    function drawStage() {
      const row = (lane) => {
        const ids = lightsOf(lane.id);
        const count = Math.min(MAX_BULBS, ids.length || (lane.id === 'team' ? 4 : 2));
        return h('div', {class: 'cb-bulbs', dataset: {lane: lane.id}},
          h('div', {class: 'cb-bulbs-label'}, h('b', null, lane.name),
            h('span', {class: 'hint'}, ids.length ? plural(ids.length, 'light') : 'Sample lights')),
          h('div', {class: 'cb-bulbs-row'},
            Array.from({length: count}, (_, i) => h('div', {class: 'cb-bulb', title: ids[i] ? pretty(ids[i]) : 'Sample light'},
              h('span', {class: 'cb-bulb-glow'}), h('span', {class: 'cb-bulb-core'}))),
            ids.length > MAX_BULBS ? h('span', {class: 'hint cb-more'}, `+${ids.length - MAX_BULBS}`) : null));
      };
      mount(stage, S.LANES.map(row));
    }

    function play() {
      if (t >= show.length) t = 0;
      cached = plan();
      const t0 = performance.now() - t * 1000;
      const tick = () => {
        t = (performance.now() - t0) / 1000;
        if (t > show.length + (show.end === 'team' ? 1.6 : 0.2)) { stop(); seek(0); return; }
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
        S.FX.map((f) => h('button', {class: 'btn btn-ghost btn-sm', title: f.hint, onClick: () => addClip(sel?.lane || 'team', t, f.id)},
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

    function drawTimeline() {
      view = 0;
      const ruler = h('div', {class: 'cb-track cb-ruler'});
      const lanes = S.LANES.map((l) => h('div', {class: 'cb-track cb-lane', dataset: {lane: l.id}}));
      mount(tl,
        h('div', {class: 'cb-tl-label cb-tl-corner'}, h('span', {class: 'mono'}, 'sec')), ruler,
        S.LANES.flatMap((l, k) => [
          h('div', {class: 'cb-tl-label'}, h('b', null, l.name), h('span', {class: 'hint'}, lightsOf(l.id).length ? plural(lightsOf(l.id).length, 'light') : 'none picked')),
          lanes[k]]),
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
      for (const lane of lanes) {
        const id = lane.dataset.lane;
        lane.appendChild(h('div', {class: 'cb-past', style: {left: x(show.length) + 'px'}}));
        show.lanes[id].forEach((c, i) => lane.appendChild(clipEl(id, i, c)));
        if (!show.lanes[id].length) lane.appendChild(h('div', {class: 'cb-lane-empty hint'}, 'Double-click to add a block'));
        lane.addEventListener('pointerdown', (e) => onLaneDown(e, id, lane));
        lane.addEventListener('dblclick', (e) => { if (!e.target.closest('.cb-clip')) addClip(id, snap(timeAt(e, lane)), 'glow'); });
      }
      ruler.addEventListener('pointerdown', (e) => onRulerDown(e, ruler, end));
      toolsBar();
      paintHead();
    }

    function clipEl(lane, i, c) {
      const on = sel && sel.lane === lane && sel.i === i;
      const el = h('div', {class: ['cb-clip', on && 'sel'], dataset: {i}, style: {left: x(c.start) + 'px', width: Math.max(6, x(c.dur)) + 'px'},
        role: 'button', 'aria-label': `${fxName(c.fx)}, ${secs(c.start)} to ${secs(c.start + c.dur)}`},
      clipFill(c, pal(), 0),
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
      if (!el) { if (sel) select(null); seek(clamp(timeAt(e, laneEl), 0, show.length)); return; }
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
        flash: {c1: 'secondary', c2: 'primary', b1: 1, b2: 0.6, rate: 1}, dark: {ease: 0.8}}[fx];
      const c = S.cleanClip({...base, fx, start: at, dur: Math.min(fx === 'dark' ? 1 : fx === 'glow' ? 2 : 4, room)});
      list.push(c);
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
        h('i', {style: {background: hex}}), text);
      let snapped = false;
      const picker = h('input', {type: 'color', value: custom ? value : '#ff7a1a', 'aria-label': 'Custom colour',
        onInput: (e) => { if (!snapped) { snapshot(); snapped = true; } onSet(e.target.value, false); },
        onChange: (e) => { snapped = false; onSet(e.target.value); }});
      return h('div', {class: 'cb-field'}, h('label', null, label),
        h('div', {class: 'cb-cols'},
          chip('primary', 'Primary', p.primary), chip('secondary', 'Secondary', p.secondary), chip('white', 'White', rgbToHex(S.WHITE)),
          h('label', {class: 'cb-col', 'aria-pressed': String(custom)}, h('i', {style: {background: custom ? value : 'conic-gradient(#ff5a5a, #ffd75a, #5aff8c, #5ac8ff, #a05aff, #ff5a5a)'}}), 'Custom', picker)));
    }

    function drawInspector() {
      const c = clip();
      if (!c) return drawShowSettings();
      const f = FIELDS[c.fx];
      const set = (k) => (v, done = true) => {
        c[k] = v;
        const repaint = () => { const el = tl.querySelector(`.cb-lane[data-lane="${sel.lane}"] .cb-clip[data-i="${sel.i}"] .cb-fill`); el?.replaceWith(clipFill(c, pal(), 0)); };
        if (done) commit(); else { touch(); repaint(); seek(t); }
      };
      const lane = S.LANES.find((l) => l.id === sel.lane);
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
          h('p', {class: 'hint cb-fxhint'}, S.FX.find((x) => x.id === c.fx).hint),
          f.c1 ? colourField(f.c1, c.c1, set('c1')) : null,
          f.b1 ? slider(f.b1, c.b1, 0.05, 1, 0.05, (v) => `${Math.round(v * 100)}%`, set('b1')) : null,
          f.c2 ? colourField(f.c2, c.c2, set('c2')) : null,
          f.b2 ? slider(f.b2, c.b2, 0, 1, 0.05, (v) => `${Math.round(v * 100)}%`, set('b2')) : null,
          f.rate ? slider(f.rate, c.rate, S.MIN_RATE[c.fx], c.fx === 'flash' ? 4 : 8, 0.1, secs, set('rate')) : null,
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
            seg([['team', 'Back to team colours'], ['hold', 'Stay as it ends']], show.end, (v) => { snapshot(); show.end = v; commit(); }, 'seg-sm')),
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
      destroy() { stop(); ro.disconnect(); document.removeEventListener('keydown', onKey); },
    };
  }

  load().then(draw);
  draw();

  return {
    params(p) { route = p || []; if (data) draw(); return true; },
    destroy() { ed?.destroy(); },
  };
}
