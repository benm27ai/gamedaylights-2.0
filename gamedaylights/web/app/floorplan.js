// The light map: a floor plan per floor, rooms from Home Assistant areas, your lights pinned where they are.
// One component, three uses: arranging the map (Lights › Map), choosing the lights for a moment
// (Celebrations), and the timeline editor's preview. The glow drawing is Limelight's room preview
// (views/stage.js there), turned to look down on a floor plan: each light washes its own room.
// Saved as {rooms: {area: {x, y, w, h}}, pins: {light: {x, y, f}}} on a W x H grid (gamedaylights/lightmap.py).

import {h, icon} from './dom.js';

export const W = 24, H = 16;
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const round = (v, step) => Math.round(v / step) * step;
const inside = (p, r) => p.x >= r.x && p.x <= r.x + r.w && p.y >= r.y && p.y <= r.y + r.h;
const overlaps = (a, b) => a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;

/** The same order the lights play in (gamedaylights/lightmap.py order()): each floor, left to right. */
export function rank(map) {
  const pins = map?.pins || {};
  const ids = Object.keys(pins).sort((a, b) => {
    const p = pins[a], q = pins[b];
    return p.f < q.f ? -1 : p.f > q.f ? 1 : p.x - q.x || p.y - q.y || (a < b ? -1 : a > b ? 1 : 0);
  });
  return new Map(ids.map((id, n) => [id, n]));
}
export function arrange(ids, r) {
  return ids.map((id, i) => [id, i]).sort((a, b) => (r.get(a[0]) ?? r.size) - (r.get(b[0]) ?? r.size) || a[1] - b[1]).map((x) => x[0]);
}

/**
 * Fill in what isn't on the map yet: rooms go in the first free spot on their floor (left to right, then
 * down), lights spread out inside their room. Lights with no room stay off the map until you place them.
 * rooms: [{id, name, floor}], lights: [{id, area}]. Returns {map, changed}.
 */
export function autoLayout(map, rooms, lights) {
  const m = {rooms: {...(map?.rooms || {})}, pins: {...(map?.pins || {})}};
  let changed = false;
  for (const room of rooms) {
    if (m.rooms[room.id]) continue;
    const floorRooms = rooms.filter((r) => r.floor === room.floor);
    const taken = floorRooms.filter((r) => m.rooms[r.id]).map((r) => m.rooms[r.id]);
    // a tidy grid that fills the floor: 3 rooms side by side, 8 in two rows, and so on
    const k = floorRooms.length, cols = Math.min(k, Math.ceil(Math.sqrt(k * 1.6))), rows = Math.ceil(k / cols);
    const sizes = [[Math.min(10, Math.floor(W / cols)), Math.min(8, Math.floor(H / rows))], [6, 5], [5, 4], [4, 4], [3, 3]];
    let spot = null;
    for (const [w, hh] of sizes) {
      for (let y = 0; y <= H - hh && !spot; y++) {
        for (let x = 0; x <= W - w && !spot; x++) {
          const r = {x, y, w, h: hh};
          if (!taken.some((t) => overlaps(r, t))) spot = r;
        }
      }
      if (spot) break;
    }
    m.rooms[room.id] = spot || {x: 0, y: 0, w: 4, h: 4};
    changed = true;
  }
  for (const room of rooms) {
    const r = m.rooms[room.id];
    const mine = lights.filter((l) => l.area === room.id);
    if (!mine.some((l) => !m.pins[l.id])) continue;
    const top = Math.min(1, r.h * 0.2);   // clear of the room's name
    const cols = Math.max(1, Math.ceil(Math.sqrt(mine.length * r.w / Math.max(1, r.h - top))));
    const rows = Math.max(1, Math.ceil(mine.length / cols));
    mine.forEach((l, k) => {
      if (m.pins[l.id]) return;
      const c = k % cols, row = Math.floor(k / cols);
      m.pins[l.id] = {x: round(r.x + (c + 0.5) * r.w / cols, 0.05), y: round(r.y + top + (row + 0.5) * (r.h - top) / rows, 0.05), f: room.floor || ''};
      changed = true;
    });
  }
  return {map: m, changed};
}

// ------------------------------------------------------------------ the plan

/**
 * opts: {map, floor, rooms: [{id, name, floor}], lights: [{id, name, area}], editable, labels,
 *        onChange(map), onPinClick(id), onPlanClick({x, y}), pinClass(id), pinTitle(id), roomClass(id), roomNote(id)}
 * Returns {el, set(opts), paint(stateOf), destroy()}. stateOf(id) -> {rgb: [r, g, b], bri} | null (off).
 */
export function createPlan(opts) {
  let o = {...opts};
  const roomsEl = h('div', {class: 'fp-rooms'});
  const canvas = h('canvas', {class: 'fp-glow', attrs: {'aria-hidden': 'true'}});
  const pinsEl = h('div', {class: 'fp-pins'});
  const el = h('div', {class: ['fp', o.editable && 'fp-edit'], role: 'group', 'aria-label': 'Light map'}, roomsEl, canvas, pinsEl);
  const g = canvas.getContext('2d');
  let cssW = 0, cssH = 0, dpr = 1, stateOf = null, raf = 0, alive = true;
  let drag = null;
  let view = {x: 0, y: 0, w: W, h: H};    // the part of the plan shown: all of it to edit, else just the rooms
  const pinEls = new Map(), roomEls = new Map();

  const map = () => o.map;
  const at = (e) => {
    const b = el.getBoundingClientRect();
    return {x: clamp(view.x + ((e.clientX - b.left) / b.width) * view.w, 0, W), y: clamp(view.y + ((e.clientY - b.top) / b.height) * view.h, 0, H)};
  };
  const onFloor = (id) => (map().pins[id]?.f ?? null) === (o.floor ?? '');
  const roomRect = (id) => (drag?.room === id ? drag.rect : map().rooms[id]);
  const pinPos = (id) => (drag?.pins?.[id]) || map().pins[id];
  const place = (node, r) => Object.assign(node.style, {left: ((r.x - view.x) / view.w) * 100 + '%', top: ((r.y - view.y) / view.h) * 100 + '%',
    ...(r.w != null ? {width: (r.w / view.w) * 100 + '%', height: (r.h / view.h) * 100 + '%'} : {})});

  /** Just the rooms and lights on this floor, with a little room round them (whole grid squares). */
  function fit(rooms, lights) {
    if (o.editable) return {x: 0, y: 0, w: W, h: H};
    const m = 0.6;   // room round a light that's outside every room
    const boxes = [...rooms.map((r) => map().rooms[r.id]), ...lights.map((l) => ({x: map().pins[l.id].x - m, y: map().pins[l.id].y - m, w: 2 * m, h: 2 * m}))];
    if (!boxes.length) return {x: 0, y: 0, w: W, h: H};
    let x0 = Math.max(0, Math.floor(Math.min(...boxes.map((b) => b.x)))), y0 = Math.max(0, Math.floor(Math.min(...boxes.map((b) => b.y))));
    let x1 = Math.min(W, Math.ceil(Math.max(...boxes.map((b) => b.x + b.w)))), y1 = Math.min(H, Math.ceil(Math.max(...boxes.map((b) => b.y + b.h))));
    const grow = (a, b, want, max) => { while (b - a < want && (a > 0 || b < max)) { if (b < max) b++; if (b - a < want && a > 0) a--; } return [a, b]; };
    if ((x1 - x0) / (y1 - y0) > 3) [y0, y1] = grow(y0, y1, Math.ceil((x1 - x0) / 3), H);   // not a sliver
    if ((x1 - x0) / (y1 - y0) < 1.2) [x0, x1] = grow(x0, x1, Math.ceil((y1 - y0) * 1.2), W);
    return {x: x0, y: y0, w: x1 - x0, h: y1 - y0};
  }

  function render() {
    roomEls.clear(); pinEls.clear();
    const rooms = o.rooms.filter((r) => (r.floor || '') === (o.floor ?? '') && map().rooms[r.id]);
    const lights = o.lights.filter((l) => map().pins[l.id] && onFloor(l.id));
    view = fit(rooms, lights);
    el.style.aspectRatio = `${view.w} / ${view.h}`;
    el.style.setProperty('--gw', view.w);
    el.style.setProperty('--gh', view.h);
    roomsEl.replaceChildren(...rooms.map((r) => {
      const note = o.roomNote?.(r.id);
      const node = h('div', {class: ['fp-room', o.roomClass?.(r.id)], dataset: {room: r.id},
        ...(o.editable ? {tabindex: 0, 'aria-label': `${r.name}${note ? ` (${note})` : ''}. Drag to move it; drag its corner, or Shift and the arrow keys, to resize it.`} : {})},
      h('span', {class: 'fp-room-name'}, r.name, note ? h('span', {class: 'fp-room-note'}, icon('moon', 11, 2), note) : null),
      o.editable ? h('span', {class: 'fp-grip', dataset: {grip: r.id}, 'aria-hidden': 'true'}) : null);
      place(node, map().rooms[r.id]);
      roomEls.set(r.id, node);
      return node;
    }));
    pinsEl.replaceChildren(...lights.map((l) => {
      const node = h('button', {type: 'button', class: ['fp-pin', o.pinClass?.(l.id)], dataset: {pin: l.id},
        title: o.pinTitle?.(l.id) ?? l.name, 'aria-label': o.pinTitle?.(l.id) ?? l.name},
      h('span', {class: 'fp-dot'}), o.labels ? h('span', {class: 'fp-label'}, l.name) : null);
      place(node, map().pins[l.id]);
      pinEls.set(l.id, node);
      return node;
    }));
    schedule();
  }

  // ---------------------------------------------------------------- glow (after Limelight's stage.js)
  function measure() {
    const w = el.clientWidth, hh = el.clientHeight, d = Math.min(3, window.devicePixelRatio || 1);
    if (w === cssW && hh === cssH && d === dpr) return;
    cssW = w; cssH = hh; dpr = d;
    canvas.width = Math.max(1, Math.round(w * d));
    canvas.height = Math.max(1, Math.round(hh * d));
    schedule();
  }
  const ro = new ResizeObserver(measure);
  ro.observe(el);

  function schedule() { if (!raf && alive) raf = requestAnimationFrame(draw); }

  function glow(x, y, rgb, b, u) {
    const k = Math.pow(clamp(b, 0, 1), 0.7);
    const R = u * 4.2 * (0.45 + 0.55 * k);
    const a = 0.22 + 0.6 * k;
    const c = (al) => `rgba(${rgb[0] | 0},${rgb[1] | 0},${rgb[2] | 0},${(al * a).toFixed(3)})`;
    const gr = g.createRadialGradient(x, y, 0, x, y, R);
    gr.addColorStop(0, c(0.9)); gr.addColorStop(0.15, c(0.62)); gr.addColorStop(0.4, c(0.3));
    gr.addColorStop(0.7, c(0.09)); gr.addColorStop(1, c(0));
    g.fillStyle = gr;
    g.beginPath(); g.arc(x, y, R, 0, Math.PI * 2); g.fill();
  }

  function draw() {
    raf = 0;
    if (!alive || !cssW) return;
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.clearRect(0, 0, canvas.width, canvas.height);
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.globalCompositeOperation = 'lighter';
    const u = cssW / view.w;
    g.translate(-view.x * u, -view.y * u);
    const roomsHere = o.rooms.filter((r) => (r.floor || '') === (o.floor ?? '') && map().rooms[r.id]);
    for (const [id, node] of pinEls) {
      const st = stateOf ? stateOf(id) : null;
      const on = !!(st && st.rgb && st.bri > 0.004);
      node.classList.toggle('off', !on);
      node.style.setProperty('--c', on ? `rgb(${st.rgb.map((v) => Math.round(v)).join(' ')})` : 'transparent');
      node.style.setProperty('--k', on ? (0.25 + 0.75 * st.bri).toFixed(3) : 0);
      if (!on) continue;
      const p = pinPos(id);
      const light = o.lights.find((l) => l.id === id);
      const own = roomsHere.find((r) => r.id === light?.area && inside(p, roomRect(r.id)));
      const room = own || roomsHere.find((r) => inside(p, roomRect(r.id)));
      g.save();
      if (room) {   // light stays in its room: walls stop it
        const r = roomRect(room.id);
        g.beginPath(); g.rect(r.x * u, r.y * u, r.w * u, r.h * u); g.clip();
      }
      glow(p.x * u, p.y * u, st.rgb, st.bri, u);
      g.restore();
    }
    g.globalCompositeOperation = 'source-over';
  }

  // ---------------------------------------------------------------- editing
  function down(e) {
    if (e.button !== undefined && e.button !== 0) return;
    const pin = e.target.closest('.fp-pin'), grip = e.target.closest('.fp-grip'), room = e.target.closest('.fp-room');
    const start = at(e);
    drag = {pointer: e.pointerId, start, moved: false, pin: pin?.dataset.pin, x0: e.clientX, y0: e.clientY};
    if (o.editable && grip) drag.resize = grip.dataset.grip;
    else if (o.editable && room && !pin) drag.roomId = room.dataset.room;
    try { el.setPointerCapture(e.pointerId); } catch { /* ignore */ }
    if (o.editable && (pin || grip || room)) e.preventDefault();
  }
  function move(e) {
    if (!drag || e.pointerId !== drag.pointer) return;
    if (!drag.moved && Math.hypot(e.clientX - drag.x0, e.clientY - drag.y0) < 4) return;
    if (!o.editable) return;
    drag.moved = true;
    const p = at(e);
    const dx = p.x - drag.start.x, dy = p.y - drag.start.y;
    if (drag.pin) {
      const q = map().pins[drag.pin];
      drag.pins = {[drag.pin]: {...q, x: round(clamp(q.x + dx, 0, W), 0.05), y: round(clamp(q.y + dy, 0, H), 0.05)}};
      place(pinEls.get(drag.pin), drag.pins[drag.pin]);
      pinEls.get(drag.pin).classList.add('drag');
    } else if (drag.resize) {
      const r = map().rooms[drag.resize];
      drag.room = drag.resize;
      drag.rect = {...r, w: clamp(Math.round(r.w + dx), 2, W - r.x), h: clamp(Math.round(r.h + dy), 2, H - r.y)};
      place(roomEls.get(drag.room), drag.rect);
    } else if (drag.roomId) {
      const r = map().rooms[drag.roomId];
      const nx = clamp(Math.round(r.x + dx), 0, W - r.w), ny = clamp(Math.round(r.y + dy), 0, H - r.h);
      drag.room = drag.roomId;
      drag.rect = {...r, x: nx, y: ny};
      drag.pins = {};
      for (const [id, q] of Object.entries(map().pins)) {   // its lights move with it
        if (onFloor(id) && inside(q, r)) drag.pins[id] = {...q, x: round(q.x + nx - r.x, 0.05), y: round(q.y + ny - r.y, 0.05)};
      }
      place(roomEls.get(drag.room), drag.rect);
      roomEls.get(drag.room).classList.add('drag');
      for (const [id, q] of Object.entries(drag.pins)) if (pinEls.get(id)) place(pinEls.get(id), q);
    }
    schedule();
  }
  function up(e, cancelled) {
    if (!drag || e.pointerId !== drag.pointer) return;
    const d = drag;
    drag = null;
    try { el.releasePointerCapture(e.pointerId); } catch { /* ignore */ }
    el.querySelectorAll('.drag').forEach((n) => n.classList.remove('drag'));
    if (cancelled) { render(); return; }
    if (d.moved) {
      const m = {rooms: {...map().rooms}, pins: {...map().pins}};
      if (d.room) m.rooms[d.room] = d.rect;
      Object.assign(m.pins, d.pins || {});
      o.map = m;
      o.onChange?.(m);
      render();
    } else if (d.pin) o.onPinClick?.(d.pin);
    else o.onPlanClick?.(d.start);
  }
  el.addEventListener('pointerdown', down);
  el.addEventListener('pointermove', move);
  el.addEventListener('pointerup', (e) => up(e, false));
  el.addEventListener('pointercancel', (e) => up(e, true));
  el.addEventListener('click', (e) => { if (e.target.closest('.fp-pin') && e.detail === 0) o.onPinClick?.(e.target.closest('.fp-pin').dataset.pin); });
  el.addEventListener('keydown', (e) => {
    const dir = {ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1]}[e.key];
    if (!dir || !o.editable) return;
    const pin = e.target.closest('.fp-pin'), room = e.target.closest('.fp-room');
    const m = {rooms: {...map().rooms}, pins: {...map().pins}};
    if (pin) {
      const q = m.pins[pin.dataset.pin], s = e.shiftKey ? 1 : 0.25;
      m.pins[pin.dataset.pin] = {...q, x: clamp(q.x + dir[0] * s, 0, W), y: clamp(q.y + dir[1] * s, 0, H)};
    } else if (room) {
      const id = room.dataset.room, r = m.rooms[id];
      if (e.shiftKey) m.rooms[id] = {...r, w: clamp(r.w + dir[0], 2, W - r.x), h: clamp(r.h + dir[1], 2, H - r.y)};
      else {
        const nx = clamp(r.x + dir[0], 0, W - r.w), ny = clamp(r.y + dir[1], 0, H - r.h);
        m.rooms[id] = {...r, x: nx, y: ny};
        for (const [pid, q] of Object.entries(map().pins)) if (onFloor(pid) && inside(q, r)) m.pins[pid] = {...q, x: q.x + nx - r.x, y: q.y + ny - r.y};
      }
    } else return;
    e.preventDefault();
    o.map = m;
    o.onChange?.(m);
    const focus = pin ? `[data-pin="${CSS.escape(pin.dataset.pin)}"]` : `[data-room="${CSS.escape(room.dataset.room)}"]`;
    render();
    el.querySelector(focus)?.focus();
  });

  render();
  measure();
  return {
    el,
    set(next) { o = {...o, ...next}; el.classList.toggle('fp-edit', !!o.editable); render(); },
    paint(fn) { stateOf = fn; schedule(); },
    destroy() { alive = false; ro.disconnect(); if (raf) cancelAnimationFrame(raf); el.remove(); },
  };
}
