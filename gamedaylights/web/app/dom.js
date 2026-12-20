// DOM helpers shared by every view. h() has the same signature as Limelight's (app/ui.js there), so views
// can move between the two apps.

const SVG = 'http://www.w3.org/2000/svg';

/**
 * Create an element.
 * props: { class (string | array), style (string | object, --vars allowed), dataset, attrs, on<Event>, ...properties }
 * children: nodes, strings, numbers, arrays; null / undefined / false are skipped.
 */
export function h(tag, props, ...children) {
  const el = document.createElement(tag);
  let selectValue;
  for (const [k, v] of Object.entries(props || {})) {
    if (v == null || v === false && k !== 'value') continue;
    if (k === 'class' || k === 'className') el.className = Array.isArray(v) ? v.filter(Boolean).join(' ') : String(v);
    else if (k === 'style') {
      if (typeof v === 'string') el.style.cssText = v;
      else for (const [sk, sv] of Object.entries(v)) {
        if (sv == null) continue;
        if (sk.startsWith('--')) el.style.setProperty(sk, String(sv)); else el.style[sk] = sv;
      }
    } else if (k === 'dataset') Object.assign(el.dataset, v);
    else if (k === 'attrs') {
      for (const [ak, av] of Object.entries(v)) if (av != null && av !== false) el.setAttribute(ak, av === true ? '' : String(av));
    } else if (/^on[A-Z]/.test(k) && typeof v === 'function') el.addEventListener(k.slice(2).toLowerCase(), v);
    else if (k === 'for') el.htmlFor = v;
    else if (k === 'value' && tag === 'select') selectValue = v;
    else if (k.startsWith('aria-') || k === 'role') el.setAttribute(k, v === true ? 'true' : String(v));
    else if (k in el) el[k] = v;
    else el.setAttribute(k, v === true ? '' : String(v));
  }
  append(el, children);
  if (selectValue !== undefined) el.value = selectValue;
  return el;
}

function append(el, children) {
  for (const c of children) {
    if (c == null || c === false || c === true) continue;
    if (Array.isArray(c)) append(el, c);
    else el.appendChild(c instanceof Node ? c : document.createTextNode(String(c)));
  }
}

export function clear(el) {
  while (el.firstChild) el.removeChild(el.firstChild);
  return el;
}

/** Replace el's children. */
export function mount(el, ...children) {
  clear(el);
  append(el, children);
  return el;
}

// ------------------------------------------------------------------ icons
// 24x24, stroke only, drawn for this app. Each is a list of SVG path d strings (or [tag, attrs]).
const I = {
  game: ['M3 6.5A2.5 2.5 0 0 1 5.5 4h13A2.5 2.5 0 0 1 21 6.5v8a2.5 2.5 0 0 1-2.5 2.5h-13A2.5 2.5 0 0 1 3 14.5z', 'M12 4v13', 'M8.5 20h7', 'M7 9.5v3', 'M16.5 9.5c.9 0 1.5.6 1.5 1.5s-.6 1.5-1.5 1.5'],
  bulb: ['M9 18h6', 'M10 21h4', 'M12 3a6 6 0 0 0-3.6 10.8c.7.6 1.1 1.3 1.1 2.2h5c0-.9.4-1.6 1.1-2.2A6 6 0 0 0 12 3z'],
  shield: ['M12 3l7.5 3v5.5c0 4.6-3.2 8.2-7.5 9.5-4.3-1.3-7.5-4.9-7.5-9.5V6z', 'M12 8v8', 'M8.5 11.5h7'],
  sliders: ['M4 7h9', 'M17 7h3', 'M4 17h3', 'M11 17h9', ['circle', {cx: 15, cy: 7, r: 2}], ['circle', {cx: 9, cy: 17, r: 2}]],
  play: ['M8 5.5v13a.7.7 0 0 0 1.1.6l10-6.5a.7.7 0 0 0 0-1.2l-10-6.5A.7.7 0 0 0 8 5.5z'],
  stop: [['rect', {x: 6, y: 6, width: 12, height: 12, rx: 2}]],
  plus: ['M12 5v14', 'M5 12h14'],
  minus: ['M5 12h14'],
  check: ['M5 12.5l4.5 4.5L19 7.5'],
  x: ['M6 6l12 12', 'M18 6L6 18'],
  search: [['circle', {cx: 11, cy: 11, r: 6.5}], 'M20 20l-4.2-4.2'],
  filter: ['M4 6h16', 'M7 12h10', 'M10 18h4'],
  chevDown: ['M7 10l5 5 5-5'],
  chevRight: ['M10 7l5 5-5 5'],
  chevLeft: ['M14 7l-5 5 5 5'],
  arrowUp: ['M12 19V5', 'M6 11l6-6 6 6'],
  arrowDown: ['M12 5v14', 'M6 13l6 6 6-6'],
  arrowRight: ['M5 12h14', 'M13 6l6 6-6 6'],
  zap: ['M13 3L5 13.5h6L10 21l8-10.5h-6z'],
  ball: ['M4.5 19.5c-1-3.5.5-8.5 4-12s8.5-5 12-4c1 3.5-.5 8.5-4 12s-8.5 5-12 4z', 'M9 15l6-6', 'M10 12l2 2', 'M12 10l2 2'],
  identify: [['circle', {cx: 12, cy: 12, r: 6.5}], 'M12 2.5v3', 'M12 18.5v3', 'M2.5 12h3', 'M18.5 12h3', ['circle', {cx: 12, cy: 12, r: 1.6, fill: 'currentColor', stroke: 'none'}]],
  tv: [['rect', {x: 3, y: 5, width: 18, height: 12, rx: 2}], 'M8 21h8', 'M12 17v4'],
  clock: [['circle', {cx: 12, cy: 12, r: 8.5}], 'M12 7.5V12l3 2'],
  users: [['circle', {cx: 9, cy: 8.5, r: 3.2}], 'M3 19c.6-3.2 3-5 6-5s5.4 1.8 6 5', 'M15.5 5.6a3.2 3.2 0 0 1 0 5.8', 'M17.5 14.3c1.8.6 3.1 2.2 3.5 4.7'],
  layers: ['M12 4l8.5 4.5L12 13 3.5 8.5z', 'M3.5 12.5L12 17l8.5-4.5', 'M3.5 16.5L12 21l8.5-4.5'],
  plug: ['M9 3v5', 'M15 3v5', 'M6.5 8h11v3a5.5 5.5 0 0 1-11 0z', 'M12 16.5V21'],
  palette: ['M12 3a9 9 0 1 0 0 18c1.2 0 1.8-.8 1.8-1.7 0-1.4-1.2-1.6-1.2-2.8 0-.9.7-1.5 1.6-1.5H17a4 4 0 0 0 4-4C21 6.6 17 3 12 3z', ['circle', {cx: 7.5, cy: 11, r: 1.2}], ['circle', {cx: 10, cy: 7, r: 1.2}], ['circle', {cx: 14.5, cy: 7, r: 1.2}]],
  sun: [['circle', {cx: 12, cy: 12, r: 4}], 'M12 2.5v2', 'M12 19.5v2', 'M2.5 12h2', 'M19.5 12h2', 'M5.3 5.3l1.4 1.4', 'M17.3 17.3l1.4 1.4', 'M5.3 18.7l1.4-1.4', 'M17.3 6.7l1.4-1.4'],
  power: ['M12 3.5V11', 'M7 6.3a7.5 7.5 0 1 0 10 0'],
  refresh: ['M20 11a8 8 0 0 0-14.5-4.5L4 8', 'M4 4v4h4', 'M4 13a8 8 0 0 0 14.5 4.5L20 16', 'M20 20v-4h-4'],
  home: ['M4 10.5L12 4l8 6.5V19a1 1 0 0 1-1 1h-4.5v-5.5h-5V20H5a1 1 0 0 1-1-1z'],
  music: ['M9 18V5.5l11-2V16', ['circle', {cx: 6.5, cy: 18, r: 2.5}], ['circle', {cx: 17.5, cy: 16, r: 2.5}]],
  mic: [['rect', {x: 9, y: 3, width: 6, height: 11, rx: 3}], 'M5.5 11a6.5 6.5 0 0 0 13 0', 'M12 17.5V21'],
  speaker: [['rect', {x: 6, y: 3, width: 12, height: 18, rx: 2.5}], ['circle', {cx: 12, cy: 14, r: 3}], 'M12 7h.01'],
  upload: ['M12 15V4', 'M7 9l5-5 5 5', 'M4.5 15v3.5A1.5 1.5 0 0 0 6 20h12a1.5 1.5 0 0 0 1.5-1.5V15'],
  trash: ['M4.5 7h15', 'M9.5 7V4.5h5V7', 'M6.5 7l1 13h9l1-13'],
  info: [['circle', {cx: 12, cy: 12, r: 8.5}], 'M12 11v5', 'M12 8h.01'],
  alert: ['M12 4l9 15.5H3z', 'M12 10v4', 'M12 17h.01'],
  link: ['M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1', 'M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1'],
  calendar: [['rect', {x: 3.5, y: 5, width: 17, height: 15, rx: 2}], 'M3.5 10h17', 'M8 3v4', 'M16 3v4'],
  trophy: ['M8 4h8v5a4 4 0 0 1-8 0z', 'M8 6H5a3 3 0 0 0 3 4', 'M16 6h3a3 3 0 0 1-3 4', 'M12 13v4', 'M8.5 20h7', 'M10 17h4v3h-4z'],
  flag: ['M5 21V4', 'M5 4h11l-2 4 2 4H5'],
  pause: ['M9 5v14', 'M15 5v14'],
  moon: ['M19.5 14.5A8 8 0 0 1 9.5 4.5a8 8 0 1 0 10 10z'],
  wave: ['M3 12h2', 'M7 8v8', 'M11 5v14', 'M15 9v6', 'M19 7v10'],
  tree: ['M12 3l5 6h-3l4 5h-3l3.5 4.5h-13L9 14H6l4-5H7z', 'M12 18.5V21'],
  grip: [['circle', {cx: 9, cy: 7, r: 1}], ['circle', {cx: 15, cy: 7, r: 1}], ['circle', {cx: 9, cy: 12, r: 1}], ['circle', {cx: 15, cy: 12, r: 1}], ['circle', {cx: 9, cy: 17, r: 1}], ['circle', {cx: 15, cy: 17, r: 1}]],
  dots: [['circle', {cx: 6, cy: 12, r: 1.2}], ['circle', {cx: 12, cy: 12, r: 1.2}], ['circle', {cx: 18, cy: 12, r: 1.2}]],
  eye: ['M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z', ['circle', {cx: 12, cy: 12, r: 3}]],
  edit: ['M4 20h4L18.5 9.5a2.8 2.8 0 0 0-4-4L4 16v4z', 'M13.5 6.5l4 4'],
  eyeOff: ['M4.5 9.2C3.2 10.7 2.5 12 2.5 12S6 18.5 12 18.5c1.4 0 2.6-.3 3.7-.8', 'M9.6 5.9c.8-.3 1.6-.4 2.4-.4 6 0 9.5 6.5 9.5 6.5s-.8 1.5-2.3 3.1', 'M9.9 9.9a3 3 0 0 0 4.2 4.2', 'M3.5 3.5l17 17'],
  hand: ['M8 13V5.5a1.5 1.5 0 0 1 3 0V11', 'M11 10V4.5a1.5 1.5 0 0 1 3 0V11', 'M14 10.5V6a1.5 1.5 0 0 1 3 0v7.5a6.5 6.5 0 0 1-6.5 6.5h-.5a6 6 0 0 1-4.7-2.3L3.6 15a1.5 1.5 0 0 1 2.3-1.9L8 15'],
  wifi: ['M5 12.5a10 10 0 0 1 14 0', 'M8.5 16a5 5 0 0 1 7 0', 'M12 19.5h.01', 'M2 9a14.5 14.5 0 0 1 20 0'],
  spark: ['M11 3.5l1.9 5.6 5.6 1.9-5.6 1.9L11 18.5l-1.9-5.6L3.5 11l5.6-1.9z', 'M18.5 15.5l.7 2 2 .7-2 .7-.7 2-.7-2-2-.7 2-.7z'],
  undo: ['M9 14.5L4 9.5l5-5', 'M4 9.5h10a5.5 5.5 0 0 1 0 11h-3'],
  swap: ['M4 8.5h14.5', 'M15 5l3.5 3.5L15 12', 'M20 15.5H5.5', 'M9 12l-3.5 3.5L9 19'],
  copy: [['rect', {x: 8.5, y: 8.5, width: 11.5, height: 11.5, rx: 2}], 'M15.5 8.5V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v7.5a2 2 0 0 0 2 2h2.5'],
  pick: ['M4 8V5.5A1.5 1.5 0 0 1 5.5 4H8', 'M16 4h2.5A1.5 1.5 0 0 1 20 5.5V8', 'M20 16v2.5a1.5 1.5 0 0 1-1.5 1.5H16', 'M8 20H5.5A1.5 1.5 0 0 1 4 18.5V16', 'M8.5 12l2.5 2.5 4.5-5'],
  map: ['M3.5 6.5l5.5-2 6 2 5.5-2v13l-5.5 2-6-2-5.5 2z', 'M9 4.5v13', 'M15 6.5v13'],
  list: ['M9 6.5h11', 'M9 12h11', 'M9 17.5h11', 'M4.5 6.5h.01', 'M4.5 12h.01', 'M4.5 17.5h.01'],
  bed: ['M3 19V6', 'M3 15h18v4', 'M21 15v-3a3 3 0 0 0-3-3h-7.5v6', ['circle', {cx: 6.75, cy: 11.25, r: 1.75}]],
  suitcase: [['rect', {x: 3.5, y: 7.5, width: 17, height: 12, rx: 2}], 'M9 7.5V5.5A1.5 1.5 0 0 1 10.5 4h3A1.5 1.5 0 0 1 15 5.5v2', 'M8 7.5v12', 'M16 7.5v12'],
  clapper: ['M4 10.5h16V19a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1z', 'M4 10.5l-.5-2.9a1 1 0 0 1 .8-1.2l13.7-2.4a1 1 0 0 1 1.2.8l.5 2.9z', 'M8.6 5.3l2.3 3.5', 'M13.6 4.4l2.3 3.5'],
  chevron: ['M9.5 6l6 6-6 6'],
  external: ['M14 4h6v6', 'M20 4l-9 9', 'M18 14v4.5a1.5 1.5 0 0 1-1.5 1.5h-11A1.5 1.5 0 0 1 4 18.5v-11A1.5 1.5 0 0 1 5.5 6H10'],
};

export function icon(name, size = 18, stroke = 1.7) {
  const svg = document.createElementNS(SVG, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('width', size);
  svg.setAttribute('height', size);
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', stroke);
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');
  svg.classList.add('i');
  for (const part of I[name] || I.info) {
    const [tag, attrs] = typeof part === 'string' ? ['path', {d: part}] : part;
    const el = document.createElementNS(SVG, tag);
    for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
    svg.appendChild(el);
  }
  return svg;
}

// ------------------------------------------------------------------ small formatters
export const plural = (n, one, many = one + 's') => `${n} ${n === 1 ? one : many}`;

export function when(t) {
  const d = new Date(t * 1000), now = new Date();
  const days = Math.round((new Date(d).setHours(0, 0, 0, 0) - new Date(now).setHours(0, 0, 0, 0)) / 864e5);
  const time = d.toLocaleTimeString([], {hour: 'numeric', minute: '2-digit'});
  if (days === 0) return `Today ${time}`;
  if (days === 1) return `Tomorrow ${time}`;
  if (days > 1 && days < 7) return `${d.toLocaleDateString([], {weekday: 'long'})} ${time}`;
  return `${d.toLocaleDateString([], {weekday: 'short', month: 'short', day: 'numeric'})}, ${time}`;
}

export function countdown(t) {
  let s = Math.max(0, Math.round(t - Date.now() / 1000));
  const d = Math.floor(s / 86400); s -= d * 86400;
  const hh = Math.floor(s / 3600); s -= hh * 3600;
  const m = Math.floor(s / 60);
  if (d) return `${d}d ${hh}h`;
  if (hh) return `${hh}h ${m}m`;
  return `${m}m`;
}

export function debounce(fn, ms) {
  let t;
  return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); };
}
