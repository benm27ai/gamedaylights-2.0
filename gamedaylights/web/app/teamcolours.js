// Team colours on the lights: a team's two colours (primary and secondary), and a sheet to change either one,
// so two teams that look alike on the lights (both gold, both blue) don't. Your choice is used for the team
// look, celebrations, who has the ball and the previews. Saved as you go (POST team_colors).

import {h, icon, mount} from './dom.js';
import {act} from './api.js';
import {sheet} from './components.js';
import {store, team} from './store.js';
import {hexToRgb, toOklch} from './color.js';

/** Colours that read well on lights, to pick from (any other with Custom). */
const SUGGESTED = [['#ffffff', 'White'], ['#ffc78a', 'Warm white'], ['#ff1a1a', 'Red'], ['#ff5a00', 'Orange'],
  ['#ffb000', 'Gold'], ['#fff200', 'Yellow'], ['#5cff1f', 'Green'], ['#00ff9c', 'Mint'], ['#00e1ff', 'Cyan'],
  ['#1f6bff', 'Blue'], ['#4b2bff', 'Indigo'], ['#a033ff', 'Purple'], ['#ff2bd6', 'Magenta'], ['#ff6b9a', 'Pink']];

const lightsOf = (t) => t?.lights || {primary: '#ffd2a0', secondary: '#0028ff'};

/** A team's two colours on the lights, as two dots. */
export function pair(t, cls = '') {
  const c = lightsOf(t);
  return h('span', {class: ['tc-pair', cls], title: `${t?.abbr || ''} on your lights${t?.custom ? ' (your colours)' : ''}`.trim()},
    h('i', {style: {'--c': c.primary}}), h('i', {style: {'--c': c.secondary}}));
}

// how far apart two colours look (OKLab); under about 0.08 they're easy to mix up across a room (two blues, red
// and orange-red, orange and gold), while red and pink, or blue and purple, still tell apart
function apart(x, y) {
  const lab = (hex) => { const [L, C, H] = toOklch(hexToRgb(hex) || [0, 0, 0]); const r = (H * Math.PI) / 180; return [L, C * Math.cos(r), C * Math.sin(r)]; };
  const a = lab(x), b = lab(y);
  return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
}
const alike = (x, y) => apart(x, y) < 0.08;

/** When our colours and theirs look alike on the lights: a sentence saying how, else null. */
export function clash(us, them) {
  if (!us || !them || us.key === them.key) return null;
  const a = lightsOf(us), b = lightsOf(them);
  if (alike(a.primary, b.primary) && alike(a.secondary, b.secondary)) return `${us.abbr} and ${them.abbr} look almost the same on your lights.`;
  if (alike(a.primary, b.secondary) && alike(a.secondary, b.primary)) return `${us.abbr} and ${them.abbr} have the same two colours, the other way round.`;
  if (alike(a.primary, b.primary)) return `${us.abbr}’s and ${them.abbr}’s main colours look alike on your lights.`;
  return null;
}

/**
 * The sheet: one team's colours, or two (a game: ours and theirs, with a note when they look alike).
 * onChange(key): after each change saved.
 */
export function editColours(keys, onChange = () => {}) {
  let open = null;   // {key, slot}: whose colour is being picked
  const body = h('div', {class: 'tc-sheet'});
  const save = async (key, change) => {
    const r = await act('team_colors', {team: key, ...change});
    if (!r) return;
    const t = store.teams[key];
    if (t) Object.assign(t, {lights: r.lights, own: r.own, custom: r.custom});
    else store.teams[key] = {...team(key), lights: r.lights, own: r.own, custom: r.custom};
    draw();
    onChange(key);
  };

  function slot(t, k, label) {
    const c = lightsOf(t)[k], own = t.own?.[k], mine = own && c !== own;
    const isOpen = open?.key === t.key && open?.slot === k;
    return h('div', {class: ['tc-slot', isOpen && 'open']},
      h('button', {class: 'tc-swatch', style: {'--c': c}, 'aria-expanded': String(isOpen), 'aria-label': `${t.abbr} ${label.toLowerCase()}: ${c}. Change`,
        onClick: () => { open = isOpen ? null : {key: t.key, slot: k}; draw(); }}),
      h('div', {class: 'tc-slot-text'}, h('b', null, label), h('span', {class: 'mono faint xs'}, c.toUpperCase()),
        h('span', {class: ['badge', mine ? 'accent' : 'outline']}, mine ? 'Yours' : 'Team’s own')),
      isOpen ? h('div', {class: 'tc-pick'},
        h('div', {class: 'tc-grid'}, SUGGESTED.map(([hex, name]) => h('button', {class: ['tc-chip', apart(hex, c) < 0.02 && 'on'], style: {'--c': hex}, title: name, 'aria-label': name,
          onClick: () => { open = null; save(t.key, {[k]: hex}); }}))),
        h('div', {class: 'tc-pick-row'},
          h('label', {class: 'btn btn-sm tc-custom'}, icon('palette', 15), 'Custom',
            h('input', {type: 'color', value: c, 'aria-label': `Any colour for ${t.abbr} ${label.toLowerCase()}`,
              onChange: (e) => { open = null; save(t.key, {[k]: e.target.value}); }})),
          mine ? h('button', {class: 'btn btn-ghost btn-sm', onClick: () => { open = null; save(t.key, {[k]: null}); }},
            h('span', {class: 'tc-dot', style: {'--c': own}}), 'Team’s own') : null)) : null);
  }

  function block(key) {
    const t = team(key), c = lightsOf(t);
    return h('section', {class: 'tc-team'},
      h('div', {class: 'tc-team-head'},
        h('div', null, h('div', {class: 'eyebrow'}, t.abbr), h('div', {class: 'h3'}, t.name)),
        t.custom ? h('button', {class: 'btn btn-ghost btn-sm', onClick: () => { open = null; save(key, {reset: true}); }}, icon('undo', 15), 'Team’s own colours') : null),
      h('div', {class: 'tc-bulbs', 'aria-hidden': 'true'}, Array.from({length: 8}, (_, i) =>
        h('span', {class: 'cb-bulb', style: {'--c': i % 2 ? c.secondary : c.primary, '--k': 1}}, h('span', {class: 'cb-bulb-glow'}), h('span', {class: 'cb-bulb-core'})))),
      h('div', {class: 'tc-slots'}, slot(t, 'primary', 'Primary'),
        h('button', {class: 'btn btn-ghost btn-icon btn-sm tc-swap', title: 'Swap them', 'aria-label': `Swap ${t.abbr}’s colours`,
          onClick: () => { open = null; save(key, {primary: c.secondary, secondary: c.primary}); }}, icon('swap', 16)),
        slot(t, 'secondary', 'Secondary')));
  }

  function draw() {
    const [a, b] = keys.map(team);
    const note = b ? clash(a, b) : null;
    mount(body,
      h('p', {class: 'hint'}, 'Your lights wear these two, every other light, and celebrations use them. Change one when two teams look alike on the lights. Lights show colours at full brightness, so a dark shade comes out brighter.'),
      note ? h('div', {class: 'tc-clash'}, icon('alert', 16), h('span', null, note, ' Change one of them, and the lights tell the teams apart.')) : null,
      keys.map(block));
  }
  draw();
  const s = sheet(keys.length > 1 ? 'Team colours' : `${team(keys[0]).name} colours`, body);
  s.el.classList.add('tc-sheet-wrap');
  return s;
}

