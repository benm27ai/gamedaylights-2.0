// Lights: pick the Home Assistant lights GamedayLights may use. Search, filter (floor, room, label, kind, brand,
// on/off), bulk-select a room, see each light's colour live and blink one to find it. Picking a light changes
// nothing on it: what each light does (its role, and the celebrations) is set on the Celebrations page.
// Picks save as you go (the Home Assistant device's "lights" map: entity -> role id); a new pick starts in the
// built-in role of its kind (roles.js).

import {h, icon, mount, plural, debounce} from '../dom.js';
import {api, act, toast} from '../api.js';
import {check, swatch, empty, sheet} from '../components.js';
import {refreshStatus} from '../store.js';
import * as lightMap from './lightmap.js';
import {defaultRole} from '../roles.js';

const KINDS = {color: ['Colour', 'palette'], white: ['White', 'sun'], onoff: ['On/off', 'power']};
const BRANDS = {hue: 'Philips Hue', govee_light_local: 'Govee', govee: 'Govee', twinkly: 'Twinkly', zha: 'Zigbee (ZHA)',
  mqtt: 'MQTT', zwave_js: 'Z-Wave', matter: 'Matter', lifx: 'LIFX', wled: 'WLED', nanoleaf: 'Nanoleaf', tplink: 'TP-Link',
  esphome: 'ESPHome', group: 'Group', switch_as_x: 'Switch as light', homekit_controller: 'HomeKit', tuya: 'Tuya',
  yeelight: 'Yeelight', shelly: 'Shelly', deconz: 'deCONZ', tradfri: 'IKEA', lutron_caseta: 'Lutron', template: 'Template',
  wiz: 'WiZ', switchbot: 'SwitchBot', elgato: 'Elgato', kasa: 'Kasa', insteon: 'Insteon', hassio: 'Add-on'};
export const brandName = (i) => BRANDS[i] || (i ? i.replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase()) : 'Other');
/** Links to the Celebrations page open its Lights tab: who does what. */
const toCelebrations = () => localStorage.setItem('gdl.cb.tab', 'lights');

export function render(root, {embedded, params} = {}) {
  if (!embedded && params?.[0] === 'map') return lightMap.render(root);
  let cat = null, error = null, loading = true;
  let roles = {};                 // entity -> role id, for the lights picked (what's saved, plus unsaved edits)
  let saving = 'saved';           // 'saved' | 'saving' | 'error'
  const f = {q: '', floor: '', area: '', label: '', brand: '', kinds: new Set(), on: false, picked: false};
  let opts = {groups: false, switches: false};

  const head = h('div', {class: 'page-head'});
  const toolbar = h('div', {class: 'lt-toolbar'});
  const list = h('div', {class: 'lt-list'});
  const tray = h('aside', {class: 'lt-tray panel'});
  const mobileBar = h('div', {class: 'lt-bar'});
  mount(root, h('div', {class: ['page', 'lights-page', embedded && 'embedded']},
    embedded ? null : head,
    h('div', {class: 'lt-layout'}, h('div', {class: 'lt-main'}, toolbar, list), tray), mobileBar));

  // ---------------------------------------------------------------- data
  async function load() {
    loading = true; error = null; draw();
    try {
      cat = await api('ha/catalog');
      roles = Object.fromEntries(cat.entities.filter((e) => e.role).map((e) => [e.id, e.role]));
      opts = {groups: false, switches: Object.keys(roles).some((i) => i.startsWith('switch.')), ...cat.options};
    } catch (e) {
      error = e.message;
    }
    loading = false;
    draw();
  }

  const save = debounce(async () => {
    saving = 'saving'; drawTray();
    try {
      await api('devices/update', {id: cat.device, lights: roles});
      saving = 'saved';
      refreshStatus();
    } catch (e) {
      saving = 'error';
      toast(`Couldn’t save your picks: ${e.message}`, 'bad');
    }
    drawTray();
  }, 700);
  const saveOpts = debounce(() => api('devices/update', {id: cat.device, options: opts}).catch(() => {}), 500);

  function setRole(ids, role) {
    for (const i of ids) {
      if (role) roles[i] = role === true ? (roles[i] || defaultRole(byId(i))) : role;
      else delete roles[i];
    }
    saving = 'saving';
    save();
    drawList(); drawTray(); drawHead();
  }

  const byId = (i) => cat.entities.find((e) => e.id === i);
  const areaName = (id) => cat.areas.find((a) => a.id === id)?.name || 'No room';
  const floorOf = (areaId) => cat.areas.find((a) => a.id === areaId)?.floor || null;

  function visible() {
    const q = f.q.trim().toLowerCase();
    return cat.entities.filter((e) => {
      if (e.group && !opts.groups && !roles[e.id]) return false;
      if (e.domain === 'switch' && !opts.switches && !roles[e.id]) return false;
      if (f.picked && !roles[e.id]) return false;
      if (f.kinds.size && !f.kinds.has(e.kind)) return false;
      if (f.on && !e.on) return false;
      if (f.area && e.area !== f.area) return false;
      if (f.floor && floorOf(e.area) !== f.floor) return false;
      if (f.label && !e.labels.includes(f.label)) return false;
      if (f.brand && (e.integration || '') !== f.brand) return false;
      if (q) {
        const hay = [e.name, e.id, areaName(e.area), brandName(e.integration), e.manufacturer, e.model,
          ...e.labels.map((l) => cat.labels.find((x) => x.id === l)?.name)].join(' ').toLowerCase();
        if (!q.split(/\s+/).every((w) => hay.includes(w))) return false;
      }
      return true;
    });
  }
  const filtering = () => !!(f.q || f.floor || f.area || f.label || f.brand || f.kinds.size || f.on || f.picked);

  // ---------------------------------------------------------------- drawing
  function draw() { drawHead(); drawToolbar(); drawList(); drawTray(); }

  function drawHead() {
    if (embedded) return;
    const n = cat ? cat.entities.filter((e) => e.domain === 'light' && !e.group).length : 0;
    mount(head,
      h('div', {class: 'titles'},
        h('div', {class: 'eyebrow'}, 'From Home Assistant'),
        h('h1', {class: 'h1'}, 'Lights'),
        h('p', {class: 'prose small'}, 'Pick the lights GamedayLights can use. Picking one doesn’t change it: what each light does, and when, is set on the ',
          h('a', {href: '#/celebrations', onClick: toCelebrations}, 'Celebrations'), ' page.',
          cat ? ` ${plural(n, 'light')} in ${plural(cat.areas.length, 'room')}.` : '')),
      h('div', {class: 'actions'}, lightMap.viewSwitch('list'),
        h('button', {class: 'btn btn-ghost btn-sm', onClick: load, disabled: loading, title: 'Reload from Home Assistant'}, icon('refresh', 15), 'Reload')));
  }

  function drawToolbar() {
    if (!cat) return mount(toolbar);
    const floors = cat.floors, areas = cat.areas.filter((a) => !f.floor || a.floor === f.floor);
    const brands = [...new Set(cat.entities.map((e) => e.integration || ''))].sort((a, b) => brandName(a).localeCompare(brandName(b)));
    const selectChip = (label, value, choices, onPick) => h('label', {class: ['chip', 'chip-select', value && 'on']},
      h('span', {class: 'faint'}, label),
      h('select', {value, onChange: (e) => onPick(e.target.value), 'aria-label': label},
        h('option', {value: ''}, 'Any'), choices.map(([v, n]) => h('option', {value: v}, n))),
      icon('chevDown', 14));
    const toggleChip = (label, on, ic, onClick) => h('button', {class: 'chip', 'aria-pressed': String(on), onClick}, ic ? icon(ic, 14) : null, label);
    const search = h('input', {class: 'input', type: 'search', placeholder: 'Search lights, rooms, brands…', value: f.q, 'aria-label': 'Search lights',
      onInput: debounce((e) => { f.q = e.target.value; drawList(); drawClear(); }, 120)});
    const clearBox = h('span', {class: 'lt-clear'});
    const drawClear = () => mount(clearBox, filtering() ? h('button', {class: 'btn btn-ghost btn-sm', onClick: () => {
      Object.assign(f, {q: '', floor: '', area: '', label: '', brand: '', on: false, picked: false}); f.kinds.clear(); drawToolbar(); drawList();
    }}, icon('x', 14), 'Clear filters') : null);
    drawClear();
    mount(toolbar,
      h('div', {class: 'lt-search-row'},
        h('div', {class: 'search'}, icon('search', 16), search),
        h('div', {class: 'lt-view'},
          toggleChip('Groups', opts.groups, 'layers', () => { opts.groups = !opts.groups; saveOpts(); drawToolbar(); drawList(); }),
          toggleChip('Switches', opts.switches, 'plug', () => { opts.switches = !opts.switches; saveOpts(); drawToolbar(); drawList(); }))),
      h('div', {class: 'lt-filters'},
        floors.length ? selectChip('Floor', f.floor, floors.map((x) => [x.id, x.name]), (v) => { f.floor = v; f.area = ''; drawToolbar(); drawList(); }) : null,
        selectChip('Room', f.area, areas.map((x) => [x.id, x.name]), (v) => { f.area = v; drawToolbar(); drawList(); }),
        cat.labels.length ? selectChip('Label', f.label, cat.labels.map((x) => [x.id, x.name]), (v) => { f.label = v; drawToolbar(); drawList(); }) : null,
        selectChip('Brand', f.brand, brands.map((b) => [b, brandName(b)]), (v) => { f.brand = v; drawToolbar(); drawList(); }),
        h('span', {class: 'lt-sep'}),
        Object.entries(KINDS).map(([k, [label, ic]]) => toggleChip(label, f.kinds.has(k), ic, () => {
          f.kinds.has(k) ? f.kinds.delete(k) : f.kinds.add(k); drawToolbar(); drawList();
        })),
        toggleChip('On now', f.on, null, () => { f.on = !f.on; drawToolbar(); drawList(); }),
        toggleChip('Picked', f.picked, null, () => { f.picked = !f.picked; drawToolbar(); drawList(); }),
        clearBox));
  }

  function drawList() {
    if (loading && !cat) return mount(list, skeleton());
    if (error) {
      const notConnected = /connected/i.test(error);
      return mount(list, h('div', {class: 'panel'}, notConnected
        ? empty('link', 'Connect Home Assistant first', 'The lights come straight from Home Assistant. Connect it in Settings, then come back here.',
          h('a', {class: 'btn btn-primary', href: '#/settings/connections'}, 'Open connections'))
        : empty('alert', 'Couldn’t reach Home Assistant', error, h('button', {class: 'btn', onClick: load}, icon('refresh', 15), 'Try again'))));
    }
    const shown = visible();
    const hiddenGroups = !opts.groups ? cat.entities.filter((e) => e.group).length : 0;
    const summary = h('div', {class: 'lt-summary'},
      h('span', {class: 'muted small'}, filtering() ? `${shown.length} of ${cat.entities.length} shown` : plural(shown.length, 'light')),
      hiddenGroups && !filtering() ? h('span', {class: 'faint small'}, ` · ${plural(hiddenGroups, 'group')} hidden, so no bulb is driven twice`) : null,
      h('span', {class: 'spacer'}),
      shown.length ? bulk(shown, 'Pick all shown') : null);
    if (!shown.length) {
      return mount(list, summary, h('div', {class: 'panel'}, empty('search', 'No lights match', filtering() ? 'Try fewer filters, or another search.' : 'Home Assistant has no lights yet.')));
    }
    // floor -> area -> lights
    const groups = new Map();
    for (const e of shown) {
      const fl = floorOf(e.area) || '';
      if (!groups.has(fl)) groups.set(fl, new Map());
      const ar = groups.get(fl);
      if (!ar.has(e.area || '')) ar.set(e.area || '', []);
      ar.get(e.area || '').push(e);
    }
    const floorOrder = [...cat.floors.map((x) => x.id), ''];
    const areaOrder = (id) => (id ? cat.areas.findIndex((a) => a.id === id) : 1e9);
    const out = [summary];
    for (const fl of floorOrder) {
      const ar = groups.get(fl);
      if (!ar) continue;
      if (cat.floors.length) out.push(h('div', {class: 'lt-floor eyebrow'}, fl ? cat.floors.find((x) => x.id === fl).name : 'Not on a floor'));
      for (const [areaId, items] of [...ar.entries()].sort((a, b) => areaOrder(a[0]) - areaOrder(b[0]))) out.push(areaCard(areaId, items));
    }
    mount(list, out);
  }

  function bulk(items, label) {
    const usable = items.filter((e) => e.available !== false);
    const n = usable.filter((e) => roles[e.id]).length;
    const state = n === 0 ? false : n === usable.length ? true : 'mixed';
    return h('button', {class: 'btn btn-ghost btn-sm lt-bulk', onClick: () => setRole(usable.map((e) => e.id), state !== true)},
      check(state, null, label), state === true ? 'Unpick all' : label);
  }

  function areaCard(areaId, items) {
    const picked = items.filter((e) => roles[e.id]).length;
    const usable = items.filter((e) => e.available !== false);
    const n = usable.filter((e) => roles[e.id]).length;
    const state = n === 0 ? false : n === usable.length ? true : 'mixed';
    return h('section', {class: 'panel lt-area'},
      h('header', {class: 'lt-area-head'},
        check(state, () => setRole(usable.map((e) => e.id), state !== true), `Pick every light shown in ${areaName(areaId)}`),
        h('div', {class: 'h3'}, areaId ? areaName(areaId) : 'No room'),
        h('span', {class: 'faint small'}, plural(items.length, 'light') + (picked ? ` · ${picked} picked` : ''))),
      h('div', {class: 'lt-rows'}, items.map(row)));
  }

  function row(e) {
    const role = roles[e.id];
    const na = e.available === false;
    const sw = liveSwatch(e);
    const [kindLabel, kindIcon] = KINDS[e.kind];
    const meta = [h('span', {class: 'mono'}, e.id), e.integration ? h('span', null, brandName(e.integration)) : null];
    return h('div', {class: ['lt-row', role && 'picked', na && 'na']},
      check(!!role, () => setRole([e.id], role ? null : true), `Pick ${e.name}`),
      sw,
      h('div', {class: 'lt-name'},
        h('div', {class: 'row', style: 'gap:8px'},
          h('span', {class: 'ellipsis', style: 'font-weight:560'}, e.name),
          e.group ? h('span', {class: 'badge', title: 'A group: its bulbs may also be picked one by one'}, icon('layers', 12), 'Group') : null,
          na ? h('span', {class: 'badge warn'}, 'Unavailable') : null),
        h('div', {class: 'lt-meta'}, meta.filter(Boolean).flatMap((m, i) => (i ? [h('span', {class: 'sep'}, '·'), m] : [m])))),
      h('div', {class: 'lt-tags'},
        h('span', {class: 'badge outline', title: kindLabel + ' light'}, icon(kindIcon, 12), kindLabel),
        e.labels.map((l) => h('span', {class: 'badge'}, cat.labels.find((x) => x.id === l)?.name || l))),
      h('button', {class: 'btn btn-ghost btn-icon btn-sm', title: `Blink ${e.name} to find it`, 'aria-label': `Identify ${e.name}`, disabled: na,
        onClick: async (ev) => {
          const b = ev.currentTarget; b.classList.add('blinking'); setTimeout(() => b.classList.remove('blinking'), 1200);
          await act('identify', {id: cat.device, light: e.id});
        }}, icon('identify', 16)));
  }

  /** A swatch the live poll can find and repaint. */
  function liveSwatch(e, cls = '') {
    const el = swatch(e, cls);
    el.dataset.sw = e.id;
    return el;
  }

  function drawTray() {
    if (!cat) { mount(tray); mount(mobileBar); return; }
    const picked = Object.keys(roles).map(byId).filter(Boolean);
    const status = saving === 'saving' ? h('span', {class: 'faint xs row', style: 'gap:6px'}, h('span', {class: 'spin'}), 'Saving')
      : saving === 'error' ? h('span', {class: 'xs', style: 'color:var(--bad)'}, 'Not saved')
        : h('span', {class: 'faint xs row', style: 'gap:5px'}, icon('check', 13), 'Saved');
    // picked lights room by room, in Home Assistant's order
    const rooms = new Map();
    for (const e of picked.sort((a, b) => a.name.localeCompare(b.name))) {
      if (!rooms.has(e.area || '')) rooms.set(e.area || '', []);
      rooms.get(e.area || '').push(e);
    }
    const order = [...rooms.keys()].sort((a, b) => (a ? cat.areas.findIndex((x) => x.id === a) : 1e9) - (b ? cat.areas.findIndex((x) => x.id === b) : 1e9));
    const body = () => (picked.length
      ? order.map((a) => h('div', {class: 'tray-group'},
        h('div', {class: 'tray-group-head'}, h('b', null, a ? areaName(a) : 'No room'), h('span', {class: 'faint num'}, rooms.get(a).length)),
        h('div', {class: 'tray-items'}, rooms.get(a).map((e) => h('div', {class: 'tray-item'}, liveSwatch(e, 'sm'), h('span', {class: 'ellipsis'}, e.name),
          h('span'),
          h('button', {class: 'btn btn-ghost btn-icon btn-sm', 'aria-label': `Unpick ${e.name}`, onClick: () => setRole([e.id], null)}, icon('x', 14)))))))
      : h('div', {class: 'tray-empty faint small'}, 'None yet. Tick the lights GamedayLights can use.'));
    const next = () => h('div', {class: 'tray-next'}, icon('spark', 15),
      h('div', null, h('b', null, 'Picking changes nothing on a light.'),
        h('span', {class: 'hint'}, 'What each one does during a game, and in each celebration, is set on the ',
          h('a', {href: '#/celebrations', onClick: toCelebrations}, 'Celebrations'), ' page.')));
    mount(tray,
      h('div', {class: 'tray-head'}, h('div', {class: 'h2'}, 'Picked'), h('span', {class: 'badge num'}, picked.length), h('span', {class: 'spacer'}), status),
      h('div', {class: 'tray-body'}, next(), body()),
      h('div', {class: 'tray-foot'}, h('span', {class: 'spacer'}),
        picked.length ? h('button', {class: 'btn btn-ghost btn-sm', onClick: () => { if (confirm('Unpick every light?')) setRole(Object.keys(roles), null); }}, 'Unpick all') : null));
    // phones: a bar that opens the same list in a sheet
    mount(mobileBar, h('button', {class: 'lt-bar-btn', onClick: () => {
      const s = sheet('Picked lights', h('div', {class: 'stack'}, next(), body()), [h('span', {class: 'spacer'})]);
      s.el.addEventListener('click', (ev) => { if (ev.target.closest('.tray-item button, a')) setTimeout(() => s.close(), 0); });
    }},
    h('span', {class: 'badge num'}, picked.length),
    h('span', {class: 'ellipsis'}, picked.length ? `${plural(picked.length, 'light')} picked` : 'No lights picked yet'),
    h('span', {class: 'spacer'}), status, icon('chevRight', 16)));
  }

  const skeleton = () => h('div', {class: 'stack'}, [0, 1].map(() => h('div', {class: 'panel lt-area'},
    h('div', {class: 'lt-area-head'}, h('div', {class: 'skel', style: 'width:140px;height:14px'})),
    [0, 1, 2, 3].map(() => h('div', {class: 'lt-row'}, h('div', {class: 'skel', style: 'width:20px;height:20px;border-radius:6px'}),
      h('div', {class: 'skel', style: 'width:26px;height:26px;border-radius:50%'}), h('div', {class: 'skel', style: 'width:40%;height:12px'}))))));

  // ---------------------------------------------------------------- live colours
  async function poll() {
    if (!cat || document.hidden) return;
    try {
      const {states} = await api('ha/states');
      for (const e of cat.entities) {
        const st = states[e.id];
        if (!st) continue;
        const changed = st.on !== e.on || st.rgb !== e.rgb || st.bri !== e.bri || st.available !== e.available;
        Object.assign(e, st);
        if (!changed) continue;
        for (const el of document.querySelectorAll(`[data-sw="${CSS.escape(e.id)}"]`)) {
          el.replaceWith(liveSwatch(e, el.classList.contains('sm') ? 'sm' : ''));
        }
      }
    } catch (e) { /* the next poll tries again */ }
  }
  const timer = setInterval(poll, 3000);

  load();
  return {destroy() { clearInterval(timer); }};
}
