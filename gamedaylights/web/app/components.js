// Building blocks used across views. Each returns a DOM node.

import {h, icon} from './dom.js';
import {teamTint} from './color.js';

/** A team's logo (the dark-background version), or its abbreviation on its colour if there's no logo. */
export function plate(team, size = 40) {
  const t = team || {abbr: '?', color: '#444'};
  const el = h('span', {class: 'plate', style: {'--s': size + 'px', '--tc': teamTint(t.color, t.alt)}, title: t.name || t.abbr});
  const fallback = () => el.replaceChildren(h('span', {class: 'mono-plate'}, (t.abbr || '?').slice(0, 4)));
  const src = t.logo_dark || t.logo;
  if (src) el.appendChild(h('img', {src, alt: '', loading: 'lazy', decoding: 'async', onError: fallback}));
  else fallback();
  return el;
}

/** Segmented control. options: [[value, label, icon?]]. */
export function seg(options, value, onChange, cls = '') {
  const el = h('div', {class: ['seg', cls], role: 'group'});
  const draw = (v) => {
    for (const b of el.children) b.setAttribute('aria-pressed', String(b.dataset.v === String(v)));
  };
  for (const [v, label, ic] of options) {
    el.appendChild(h('button', {type: 'button', dataset: {v: String(v)}, onClick: () => { draw(v); onChange(v); }},
      ic ? icon(ic, 15) : null, label));
  }
  draw(value);
  return el;
}

/** An on/off switch with an optional title and hint beside it. */
export function toggle(checked, onChange, title, hint) {
  const input = h('input', {type: 'checkbox', checked: !!checked, role: 'switch', onChange: (e) => onChange(e.target.checked)});
  return h('label', {class: 'switch'}, input, h('span', {class: 'track'}),
    title ? h('span', {class: 'text'}, h('span', null, title), hint ? h('span', {class: 'hint'}, hint) : null) : null);
}

/** Setting row: what it is on the left, the control on the right. */
export function setting(title, hint, control, cls = '') {
  return h('div', {class: ['setting', cls]},
    h('div', {class: 'text'}, h('b', null, title), hint ? h('span', {class: 'hint'}, hint) : null),
    h('div', {class: 'control'}, control));
}

/** Selection checkbox: state true | false | 'mixed'. */
export function check(state, onClick, label) {
  return h('button', {type: 'button', class: 'check', role: 'checkbox', 'aria-checked': String(state), 'aria-label': label || 'Select', onClick},
    icon(state === 'mixed' ? 'minus' : 'check', 14, 2.6));
}

export function stepper(value, onStep, fmt = (v) => v, labels = ['Less', 'More']) {
  const out = h('output', null, fmt(value));
  return h('div', {class: 'stepper'},
    h('button', {type: 'button', 'aria-label': labels[0], onClick: () => onStep(-1)}, icon('minus', 16, 2)),
    out,
    h('button', {type: 'button', 'aria-label': labels[1], onClick: () => onStep(1)}, icon('plus', 16, 2)));
}

/** Radio-style option cards. options: [{value, title, hint, aside}]. */
export function options(list, value, onPick) {
  const el = h('div', {class: 'options', role: 'radiogroup'});
  const draw = (v) => { for (const o of el.children) o.setAttribute('aria-checked', String(o.dataset.v === String(v))); };
  for (const o of list) {
    el.appendChild(h('button', {type: 'button', class: 'option', role: 'radio', dataset: {v: String(o.value)},
      onClick: () => { draw(o.value); onPick(o.value); }},
    h('span', {class: 'radio'}),
    h('span', {class: 'text'}, h('b', null, o.title), o.hint ? h('span', {class: 'hint'}, o.hint) : null),
    o.aside || null));
  }
  draw(value);
  return el;
}

/** A light's live colour. */
export function swatch(l, cls = '') {
  if (l.available === false) return h('span', {class: ['swatch', 'na', cls], title: 'Unavailable'});
  if (!l.on || !l.rgb) return h('span', {class: ['swatch', 'off', cls], title: 'Off'});
  return h('span', {class: ['swatch', cls], style: {'--c': l.rgb, '--b': Math.max(0.15, l.bri ?? 1)},
    title: `On, ${Math.round((l.bri ?? 1) * 100)}%`});
}

export function empty(ic, title, text, ...actions) {
  return h('div', {class: 'empty'}, h('div', {class: 'glyph'}, icon(ic, 22)), h('div', {class: 'h2'}, title),
    text ? h('p', null, text) : null, actions.length ? h('div', {class: 'row-wrap', style: 'justify-content:center;margin-top:6px'}, actions) : null);
}

export function notice(text, kind = '', ic = kind ? 'alert' : 'info') {
  return h('div', {class: ['notice', kind]}, icon(ic, 16), h('div', null, text));
}

export function panel(title, opts, ...body) {
  const {actions, eyebrow, cls} = opts || {};
  return h('section', {class: ['panel', cls]},
    title ? h('div', {class: 'panel-head'},
      h('div', {class: 'h2'}, eyebrow ? h('div', {class: 'eyebrow', style: 'margin-bottom:6px'}, eyebrow) : null, title),
      actions || null) : null,
    h('div', {class: 'panel-body'}, body));
}

/** A side drawer (a bottom sheet on phones). Returns {close}. */
export function sheet(title, body, foot) {
  const prev = document.activeElement;
  const close = () => {
    scrim.remove(); el.remove();
    document.removeEventListener('keydown', esc);
    window.removeEventListener('hashchange', close);   // (Back, or a link: the page under it is going)
    prev?.focus?.();
  };
  const esc = (e) => { if (e.key === 'Escape') close(); };
  window.addEventListener('hashchange', close);
  const scrim = h('div', {class: 'scrim', onClick: close});
  const el = h('div', {class: 'sheet', role: 'dialog', 'aria-modal': 'true', 'aria-label': title},
    h('div', {class: 'sheet-head'}, h('div', {class: 'h2'}, title),
      h('button', {class: 'btn btn-ghost btn-icon btn-sm', 'aria-label': 'Close', onClick: close}, icon('x', 18))),
    h('div', {class: 'sheet-body'}, body),
    foot ? h('div', {class: 'sheet-foot'}, foot) : null);
  document.body.append(scrim, el);
  document.addEventListener('keydown', esc);
  el.querySelector('.sheet-body button, .sheet-body input, .sheet-body select')?.focus?.();
  return {close, el};
}

/** The brand mark: a floodlight bank over a field line. */
export function mark(size = 30) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 32 32');
  svg.setAttribute('width', size);
  svg.setAttribute('height', size);
  svg.classList.add('brand-mark');
  svg.innerHTML = `<rect width="32" height="32" rx="8" fill="#16191e"/><rect x=".5" y=".5" width="31" height="31" rx="7.5" fill="none" stroke="rgba(255,255,255,.09)"/>
    <g fill="var(--accent)"><circle cx="10" cy="10" r="2.2"/><circle cx="16" cy="10" r="2.2"/><circle cx="22" cy="10" r="2.2"/>
    <circle cx="10" cy="15.5" r="2.2" opacity=".55"/><circle cx="16" cy="15.5" r="2.2" opacity=".55"/><circle cx="22" cy="15.5" r="2.2" opacity=".55"/></g>
    <path d="M6 23.5h20" stroke="#f1f2f4" stroke-width="1.8" stroke-linecap="round"/><path d="M16 21v5" stroke="#f1f2f4" stroke-width="1.8" stroke-linecap="round" opacity=".5"/>`;
  return svg;
}
