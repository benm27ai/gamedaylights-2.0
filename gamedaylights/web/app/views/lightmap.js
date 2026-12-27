// Lights › Map: a floor plan of your house with your lights on it (spec: light map).
// Rooms are Home Assistant areas, laid out on a grid the first time; drag them into place and drag each
// light to where it is. The map shows what every light is doing right now, and plays any celebration so
// you can see it without the real lights. It is also the order lights play in: dances go left to right.

import {h, icon, mount, plural, debounce} from '../dom.js';
import {api, act, toast} from '../api.js';
import {seg, empty, swatch} from '../components.js';
import {hexToRgb} from '../color.js';
import {store} from '../store.js';
import * as S from '../shows.js';
import {createPlan, autoLayout, rank, arrange, W, H} from '../floorplan.js';


/** List / Map switch for the Lights page head. */
export function viewSwitch(active) {
  return seg([['list', 'List', 'list'], ['map', 'Map', 'map']], active, (v) => { location.hash = v === 'map' ? '#/lights/map' : '#/lights'; }, 'seg-sm');
}

/** The light state for drawing: {rgb: [r, g, b], bri} from a catalog entity, or null when it's off. */
export function liveState(e) {
  if (!e || !e.on || e.available === false) return null;
  return {rgb: e.rgb ? hexToRgb(e.rgb) : [255, 196, 140], bri: Math.max(0.12, e.bri ?? 1)};
}

/** Rooms, floors and lights for the plan, from the light picker's catalog (picked lights only). */
export function planData(cat, extraIds = []) {
  const picked = cat.entities.filter((e) => e.role || extraIds.includes(e.id));
  const areaIds = new Set(picked.map((e) => e.area).filter(Boolean));
  const floorOf = (a) => cat.areas.find((x) => x.id === a)?.floor || '';
  const rooms = cat.areas.filter((a) => areaIds.has(a.id)).map((a) => ({id: a.id, name: a.name, floor: a.floor || ''}));
  const lights = picked.map((e) => ({id: e.id, name: e.name, area: e.area && areaIds.has(e.area) ? e.area : null, floor: e.area ? floorOf(e.area) : ''}));
  const used = new Set([...rooms.map((r) => r.floor)]);
  return {rooms, lights, used};
}

/**
 * How a celebration looks on the map, light by light, the way the lights will do it (drivers/homeassistant.py):
 * each role's lights play its lane (its own, or the built-in one it follows), roles on the same lane together;
 * team-colour lights start and end in the team look (every other light, in map order, across all of them),
 * lights left as they are join in only if they're on; only the lights that join in take turns in a dance.
 * after: 'team' (team lights end in the team look, as in a game) or 'was' (taken for this one only: they go
 * back to how they are now, as Play on my lights does). before: 'team' (they start in the team look) or 'was'
 * (as they are now: Play on my lights in a game).
 * {show, pal (palFrom), map, roles, lights: {role id: [ids]}, out (Set), entity(id), total?, after?, before?}
 *   -> {length, at(t) -> stateOf, rest -> stateOf}
 */
export function painter({show, pal, map, roles = S.BUILTIN_ROLES, lights = {}, out = new Set(), entity = () => null, total, after = 'team', before = 'team'}) {
  const clean = S.clean(show);
  const length = total ?? Math.min(30, clean.length * (clean.loop ? 2 : 1));
  const r = rank(map);
  const now = (id) => (entity(id) ? liveState(entity(id)) : S.ROOM_LIGHT);
  // which lights play which lane (a light's own, else its role's), in map order
  const all = S.groupLights(clean, roles, lights, (id) => entity(id)?.kind ?? 'color').map((g) => ({...g, ids: arrange(g.ids, r)}));
  const teamIds = arrange(all.filter((g) => g.game === 'team').flatMap((g) => g.ids), r);
  const homeOf = new Map(teamIds.map((id, i) => [id, {rgb: i % 2 ? pal.secondary : pal.primary, bri: 1}]));
  // the ones that join in: not sitting this moment out, and (lights left as they are) only if they're on
  const groups = all.map((g) => ({...g, ids: g.ids.filter((i) => !out.has(i) && (g.game === 'team' || now(i)))})).filter((g) => g.ids.length);
  const p = S.compileFor(clean, pal, groups, length);
  const play = new Map();   // id -> {lane, game, i}
  for (const g of groups) g.ids.forEach((id, i) => play.set(id, {lane: g.lane, game: g.game, i}));
  const rest = (id) => (homeOf.has(id) ? homeOf.get(id) : now(id));
  const at = (t) => (id) => {
    const x = play.get(id);
    if (!x) return rest(id);
    if (x.game === 'team') return S.lightAt(p, t, x.lane, before === 'was' ? now(id) || S.OFF : homeOf.get(id), x.i, 'team', after === 'was' ? now(id) : undefined);
    const was = now(id), st = S.lightAt(p, t, x.lane, was, x.i, 'asis');
    const k = entity(id)?.kind;
    if (k === 'white') return {rgb: was.rgb, bri: st.bri};
    if (k === 'onoff') return st.bri > 0.02 ? was : null;
    return st;
  };
  return {length: length + (clean.end === 'team' ? 1.6 : 0.4), plan: p, at, rest};
}

export function floorsOf(cat, map, data) {
  const used = new Set(data.used);
  for (const l of data.lights) if (map.pins[l.id]) used.add(map.pins[l.id].f || '');
  const out = cat.floors.filter((f) => used.has(f.id)).map((f) => ({id: f.id, name: f.name}));
  if (used.has('') || !out.length) out.push({id: '', name: cat.floors.length ? 'Other' : 'Home'});
  return out;
}

export function render(root) {
  let cat = null, data = null, error = null, map = {rooms: {}, pins: {}};
  let floor = null, sel = null, placing = null, saving = 'saved';
  let cel = null;                           // /api/celebrations, for the preview
  let preview = null;                       // {moment, show, plan, t0, raf, length}
  let momentKey = '';
  let plan = null;

  const head = h('div', {class: 'page-head'});
  const body = h('div', {class: 'lm-layout'});
  mount(root, h('div', {class: 'page lights-page lm-page'}, head, body));

  async function load() {
    try {
      [cat, cel] = await Promise.all([api('ha/catalog'), api('celebrations').catch(() => null)]);
      map = cat.map || {rooms: {}, pins: {}};
      data = planData(cat);
      const done = autoLayout(map, data.rooms, data.lights);
      map = done.map;
      if (done.changed) save();
      const floors = floorsOf(cat, map, data);
      if (!floors.some((f) => f.id === floor)) floor = floors[0].id;
      if (cel && !momentKey) momentKey = (cel.moments.find((m) => m.key.endsWith(':td') || m.key.endsWith(':goal')) || cel.moments[0])?.key || '';
    } catch (e) { error = e.message; }
    draw();
  }

  const save = debounce(async () => {
    saving = 'saving'; drawStatus();
    try { await api('map', {map}); saving = 'saved'; } catch (e) { saving = 'error'; toast(`Couldn’t save the map: ${e.message}`, 'bad'); }
    drawStatus();
  }, 600);
  function changed(m) { map = m; saving = 'saving'; save(); drawSide(); drawStatus(); }

  const byId = (id) => cat.entities.find((e) => e.id === id);
  const areaName = (id) => cat.areas.find((a) => a.id === id)?.name || 'No room';
  const unplaced = () => data.lights.filter((l) => !map.pins[l.id]);

  // ---------------------------------------------------------------- drawing
  const statusEl = h('span', {class: 'lm-status'});
  function drawStatus() {
    mount(statusEl, saving === 'saving' ? [h('span', {class: 'spin'}), 'Saving'] : saving === 'error' ? h('span', {style: 'color:var(--bad)'}, 'Not saved')
      : [icon('check', 13), 'Saved']);
  }

  function drawHead() {
    mount(head,
      h('div', {class: 'titles'},
        h('div', {class: 'eyebrow'}, 'From Home Assistant'),
        h('h1', {class: 'h1'}, 'Lights'),
        h('p', {class: 'prose small'}, 'Your house, from above. Drag rooms into place and each light to where it is. Celebrations play across the map in this order, so a dance moves from one light to its neighbour.')),
      h('div', {class: 'actions'}, viewSwitch('map'),
        h('button', {class: 'btn btn-ghost btn-sm', onClick: () => { error = null; load(); }, title: 'Reload from Home Assistant'}, icon('refresh', 15), 'Reload')));
  }

  function draw() {
    drawHead();
    stopPreview();
    plan?.destroy(); plan = null;
    if (error) {
      const notConnected = /connected/i.test(error);
      return mount(body, h('div', {class: 'panel'}, notConnected
        ? empty('link', 'Connect Home Assistant first', 'The map is drawn from Home Assistant’s rooms. Connect it in Settings, then come back here.',
          h('a', {class: 'btn btn-primary', href: '#/settings/connections'}, 'Open connections'))
        : empty('alert', 'Couldn’t reach Home Assistant', error, h('button', {class: 'btn', onClick: () => { error = null; load(); }}, icon('refresh', 15), 'Try again'))));
    }
    if (!cat) return mount(body, h('div', {class: 'skel', style: 'height:480px;border-radius:16px'}));
    if (!data.lights.length) {
      return mount(body, h('div', {class: 'panel'}, empty('bulb', 'No lights picked yet', 'Pick the lights that join in on game day, then put them on the map.',
        h('a', {class: 'btn btn-primary', href: '#/lights'}, 'Pick lights'))));
    }
    const floors = floorsOf(cat, map, data);
    plan = createPlan({map, floor, rooms: data.rooms, lights: data.lights, editable: true, labels: true,
      onChange: changed,
      onPinClick: (id) => { sel = sel === id ? null : id; placing = null; refreshPlan(); drawSide(); },
      onPlanClick: (p) => {
        if (placing) return putOnMap(placing, p);
        if (sel) { sel = null; refreshPlan(); drawSide(); }
      },
      pinClass: (id) => [id === sel && 'sel', preview && isOut(id) && 'out'].filter(Boolean).join(' '),
      roomClass: (id) => ((store.status?.rules?.quiet_ids || []).includes(id) ? 'quiet' : ''),
      roomNote: (id) => ((store.status?.rules?.quiet_ids || []).includes(id) ? 'Quiet now' : null),
      pinTitle: (id) => `${byId(id)?.name || id}${preview && isOut(id) ? ' (sits this one out)' : ''}`});
    const floorTabs = floors.length > 1 ? seg(floors.map((f) => [f.id, f.name]), floor, (v) => { floor = v; sel = null; refreshPlan(); drawSide(); }, 'seg-sm lm-floors') : h('span', {class: 'eyebrow'}, floors[0].name);
    mount(body,
      h('section', {class: 'panel lm-main'},
        h('div', {class: 'lm-bar'}, floorTabs, h('span', {class: 'spacer'}), statusEl),
        h('div', {class: ['lm-plan', placing && 'placing']}, plan.el,
          placing ? h('div', {class: 'lm-placing'}, icon('hand', 15), `Tap the map where ${byId(placing)?.name || 'it'} is`,
            h('button', {class: 'btn btn-ghost btn-sm', onClick: () => { placing = null; draw(); }}, 'Cancel')) : null),
        previewBar()),
      h('aside', {class: 'lm-side'}, sideBox));
    drawStatus();
    drawSide();
    paintLive();
  }
  const sideBox = h('div', {class: 'lm-side-inner'});

  function refreshPlan() { plan?.set({map, floor}); if (!preview) paintLive(); }

  function putOnMap(id, p) {
    const m = {rooms: {...map.rooms}, pins: {...map.pins, [id]: {x: Math.round(p.x * 20) / 20, y: Math.round(p.y * 20) / 20, f: floor}}};
    placing = null; sel = id;
    changed(m);
    draw();
  }

  // ---------------------------------------------------------------- the side panel
  function drawSide() {
    const off = unplaced();
    const e = sel && byId(sel);
    const card = e ? h('section', {class: 'panel lm-sel'},
      h('div', {class: 'lm-sel-head'}, swatch(e), h('div', {class: 'lm-sel-name'}, h('b', {class: 'ellipsis'}, e.name),
        h('span', {class: 'hint'}, `${areaName(e.area)} · ${(cat.roles || S.BUILTIN_ROLES).find((x) => x.id === e.role)?.name || (e.role ? 'Team colours' : 'Not picked')}`)),
      h('button', {class: 'btn btn-ghost btn-icon btn-sm', 'aria-label': 'Close', onClick: () => { sel = null; refreshPlan(); drawSide(); }}, icon('x', 16))),
      h('div', {class: 'lm-sel-actions'},
        h('button', {class: 'btn btn-sm', onClick: () => act('identify', {id: cat.device, light: e.id})}, icon('identify', 15), 'Blink it'),
        h('button', {class: 'btn btn-ghost btn-sm', onClick: () => {
          const pins = {...map.pins}; delete pins[e.id];
          sel = null; changed({rooms: map.rooms, pins}); draw();
        }}, 'Take off the map'))) : null;
    const tray = h('section', {class: 'panel lm-tray'},
      h('div', {class: 'panel-head'}, h('div', {class: 'h2'}, 'Not on the map'), h('span', {class: 'badge num'}, off.length)),
      h('div', {class: 'panel-body'}, off.length
        ? [h('p', {class: 'hint'}, 'Drag one onto the map, or tap it and then tap where it is.'),
          h('div', {class: 'lm-chips'}, off.map((l) => trayChip(l)))]
        : h('p', {class: 'hint'}, 'Every picked light is on the map.')));
    const tips = h('section', {class: 'panel lm-tips'}, h('div', {class: 'panel-body'},
      h('div', {class: 'eyebrow'}, 'Arranging'),
      h('ul', {class: 'hint lm-list'},
        h('li', null, 'Drag a room to move it; its lights come with it.'),
        h('li', null, 'Drag a room’s corner to make it bigger or smaller.'),
        h('li', null, 'Drag a light to where it really is. Tap one to blink it.')),
      h('button', {class: 'btn btn-ghost btn-sm', onClick: tidy}, icon('refresh', 14), 'Lay out this floor again')));
    mount(sideBox, card, tray, tips);
  }

  function trayChip(l) {
    const e = byId(l.id);
    const chip = h('button', {type: 'button', class: ['lm-chip', placing === l.id && 'on'], title: 'Drag onto the map, or tap and then tap the map'},
      swatch(e, 'sm'), h('span', {class: 'ellipsis'}, l.name), h('span', {class: 'faint xs ellipsis'}, e?.area ? areaName(e.area) : 'No room'));
    let start = null, ghost = null;
    chip.addEventListener('pointerdown', (ev) => {
      if (ev.button) return;
      start = {x: ev.clientX, y: ev.clientY, id: ev.pointerId};
      try { chip.setPointerCapture(ev.pointerId); } catch { /* ignore */ }
    });
    chip.addEventListener('pointermove', (ev) => {
      if (!start || ev.pointerId !== start.id) return;
      if (!ghost && Math.hypot(ev.clientX - start.x, ev.clientY - start.y) < 6) return;
      if (!ghost) { ghost = h('div', {class: 'lm-ghost'}, h('span', {class: 'fp-dot'}), h('span', null, l.name)); document.body.appendChild(ghost); }
      ghost.style.transform = `translate(${ev.clientX}px, ${ev.clientY}px)`;
    });
    const end = (ev) => {
      if (!start || ev.pointerId !== start.id) return;
      start = null;
      if (!ghost) { placing = placing === l.id ? null : l.id; sel = null; draw(); return; }
      ghost.remove(); ghost = null;
      const b = plan?.el.getBoundingClientRect();
      if (b && ev.clientX >= b.left && ev.clientX <= b.right && ev.clientY >= b.top && ev.clientY <= b.bottom) {
        putOnMap(l.id, {x: ((ev.clientX - b.left) / b.width) * W, y: ((ev.clientY - b.top) / b.height) * H});
      }
    };
    chip.addEventListener('pointerup', end);
    chip.addEventListener('pointercancel', (ev) => { if (ghost) { ghost.remove(); ghost = null; } start = null; });
    return chip;
  }

  function tidy() {
    if (!confirm('Lay out the rooms on this floor again? Lights go back into the middle of their rooms.')) return;
    const here = new Set(data.rooms.filter((r) => (r.floor || '') === floor).map((r) => r.id));
    const rooms = Object.fromEntries(Object.entries(map.rooms).filter(([id]) => !here.has(id)));
    const pins = Object.fromEntries(Object.entries(map.pins).filter(([id, p]) => (p.f || '') !== floor || !data.lights.find((l) => l.id === id)?.area));
    const done = autoLayout({rooms, pins}, data.rooms, data.lights);
    sel = null;
    changed(done.map);
    draw();
  }

  // ---------------------------------------------------------------- what the lights show
  function paintLive() {
    if (!plan || preview) return;
    plan.paint((id) => liveState(byId(id)));
  }

  async function poll() {
    if (!cat || document.hidden || preview) return;
    try {
      const {states} = await api('ha/states');
      for (const e of cat.entities) if (states[e.id]) Object.assign(e, states[e.id]);
      paintLive();
    } catch { /* next time */ }
  }
  const timer = setInterval(poll, 3000);

  // ---------------------------------------------------------------- preview a celebration on the map
  const moment = () => cel?.moments.find((m) => m.key === momentKey);
  const isOut = (id) => (moment()?.left_out || []).includes(id);

  function previewBar() {
    if (!cel || !cel.moments.length) return null;
    const groups = [];
    for (const m of cel.moments) {
      let g = groups.find((x) => x.name === m.group);
      if (!g) groups.push(g = {name: m.group, items: []});
      g.items.push(m);
    }
    const pal = cel.palettes[0] || {name: 'Sample colours', primary: '#2f6bff', secondary: '#f2b33d'};
    return h('div', {class: 'lm-preview'},
      h('span', {class: 'eyebrow'}, 'Preview'),
      h('select', {class: 'select', 'aria-label': 'Celebration to preview', onChange: (e) => { momentKey = e.target.value; stopPreview(); refreshPlan(); }},
        groups.map((g) => h('optgroup', {label: g.name}, g.items.map((m) => h('option', {value: m.key, selected: m.key === momentKey}, m.label))))),
      h('button', {class: 'btn btn-sm lm-play', onClick: () => (preview ? stopPreview() : startPreview())},
        icon(preview ? 'stop' : 'play', 14), preview ? 'Stop' : 'Play it here'),
      h('span', {class: 'hint lm-preview-hint'}, (() => {
        const m = moment(), n = (m?.left_out || []).filter((i) => data.lights.some((l) => l.id === i)).length;
        return `In ${pal.name} colours. ` + (n ? `${plural(n, 'light')} sit${n === 1 ? 's' : ''} this one out. ` : 'Every light joins in. ');
      })(), h('a', {href: '#/celebrations'}, 'Change')));
  }

  function startPreview() {
    const m = moment();
    const show = cel.shows.find((x) => x.id === m.show) || cel.shows.find((x) => x.id === m.default);
    if (!show) return;
    const pt = painter({show, pal: S.palFrom(cel.palettes[0] || {primary: '#2f6bff', secondary: '#f2b33d'}), map,
      roles: cel.roles, lights: cel.lights, out: new Set(m.left_out || []), entity: byId});
    preview = {t0: performance.now(), length: pt.length, raf: 0};
    refreshPlan();
    const tick = () => {
      const t = (performance.now() - preview.t0) / 1000;
      if (t > preview.length) { stopPreview(); return; }
      plan.paint(pt.at(t));
      preview.raf = requestAnimationFrame(tick);
    };
    preview.raf = requestAnimationFrame(tick);
    mountPreviewBar();
  }
  function stopPreview() {
    if (!preview) return;
    cancelAnimationFrame(preview.raf);
    preview = null;
    refreshPlan();
    mountPreviewBar();
  }
  function mountPreviewBar() {
    const old = body.querySelector('.lm-preview');
    const next = previewBar();
    if (old && next) old.replaceWith(next);
  }

  draw();
  load();
  return {destroy() { clearInterval(timer); stopPreview(); plan?.destroy(); }};
}
