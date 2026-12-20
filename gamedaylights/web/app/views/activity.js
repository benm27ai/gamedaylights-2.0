// Activity: what the lights did, newest first. Each celebration and what set it off, test buttons and Play
// on my lights, team colours going on and off, the lights going back to how they were, and anything a house
// rule held back or that's switched off. (activity.py keeps the newest 400; the Game page shows the last few.)

import {h, icon, mount, plural} from '../dom.js';
import {api, act, toast} from '../api.js';
import {seg, empty} from '../components.js';

// what each kind looks like: [icon, tone]
export const KINDS = {
  celebration: ['spark', 'accent'], test: ['play', 'muted'], try: ['play', 'muted'],
  held: ['moon', 'warn'], off: ['eyeOff', 'muted'],
  game: ['game', 'muted'], look: ['bulb', 'ok'], back: ['undo', 'muted'], ball: ['ball', 'muted'],
  quiet: ['bed', 'muted'], theme: ['tree', 'muted'], colours: ['palette', 'muted'], away: ['suitcase', 'muted'],
  problem: ['alert', 'bad'],
};
const FILTERS = [
  ['all', 'All'],
  ['fired', 'Celebrations', (k) => ['celebration', 'test', 'try'].includes(k)],
  ['held', 'Held back', (k) => ['held', 'off'].includes(k)],
  ['lights', 'The lights', (k) => !['celebration', 'test', 'try', 'held', 'off'].includes(k)],
];

const clock = (t) => new Date(t * 1000).toLocaleTimeString([], {hour: 'numeric', minute: '2-digit'});
function dayName(t) {
  const d = new Date(t * 1000), days = Math.round((new Date().setHours(0, 0, 0, 0) - new Date(d).setHours(0, 0, 0, 0)) / 864e5);
  return days === 0 ? 'Today' : days === 1 ? 'Yesterday'
    : d.toLocaleDateString([], days < 7 ? {weekday: 'long'} : {weekday: 'short', month: 'short', day: 'numeric'});
}

/** One entry: its time, an icon for what it was, what happened and the details. */
export function row(a, {compact = false} = {}) {
  const [ic, tone] = KINDS[a.kind] || ['info', 'muted'];
  return h('li', {class: ['ac-row', 'is-' + tone, compact && 'compact']},
    h('time', {class: 'ac-time num', datetime: new Date(a.t * 1000).toISOString()}, clock(a.t)),
    h('span', {class: 'ac-icon', 'aria-hidden': 'true'}, icon(ic, compact ? 14 : 15)),
    h('div', {class: 'ac-what'},
      h('div', {class: 'ac-text'}, a.text,
        a.test && a.kind === 'celebration' ? h('span', {class: 'badge outline'}, 'Test') : null,
        a.cut ? h('span', {class: 'badge warn'}, 'Cut short') : null),
      a.detail || a.score ? h('div', {class: 'ac-detail'}, [a.cut ? a.detail.replace(/ · cut short$/, '') : a.detail, compact ? null : a.score]
        .filter(Boolean).join(' · ')) : null));
}

export function render(root) {
  let items = null, filter = 'all', sig = '', timer = 0, gone = false;
  const list = h('div', {class: 'ac-list'});
  const count = h('span', {class: 'faint small'});
  const clearBtn = h('button', {class: 'btn btn-ghost btn-sm', onClick: clearAll}, icon('trash', 15), 'Clear');
  mount(root, h('div', {class: 'page activity-page'},
    h('div', {class: 'page-head'},
      h('div', {class: 'titles'},
        h('div', {class: 'eyebrow'}, 'History'), h('h1', {class: 'h1'}, 'Activity'),
        h('p', {class: 'prose small'}, 'What the lights did and what set it off, and anything that didn’t play and why.')),
      h('div', {class: 'actions'}, clearBtn)),
    h('div', {class: 'ac-bar'}, seg(FILTERS.map(([v, l]) => [v, l]), filter, (v) => { filter = v; draw(); }), h('span', {class: 'spacer'}), count),
    list));

  async function load() {
    try {
      const j = await api('activity?limit=400');
      const next = j.items || [];
      const s = next.map((a) => `${a.id}:${a.detail}`).join('|');
      if (s !== sig || items === null) { sig = s; items = next; draw(); }
    } catch (e) {
      if (items === null) mount(list, empty('alert', 'Couldn’t load the activity', e.message));
    }
    if (!gone) timer = setTimeout(load, document.visibilityState === 'visible' ? 4000 : 15000);
  }

  function draw() {
    if (items === null) return;
    const test = FILTERS.find(([v]) => v === filter)[2];
    const shown = test ? items.filter((a) => test(a.kind)) : items;
    count.textContent = items.length ? plural(shown.length, 'entry', 'entries') : '';
    clearBtn.disabled = !items.length;
    if (!shown.length) {
      return mount(list, h('div', {class: 'panel'}, items.length
        ? empty('filter', 'Nothing of that kind yet', 'Try another filter, or All.')
        : empty('clock', 'Nothing yet', 'When the lights do something (a celebration, team colours, a test button), it shows up here. So does anything a house rule holds back.')));
    }
    const days = [];
    for (const a of shown) {
      const d = dayName(a.t);
      if (days.at(-1)?.name !== d) days.push({name: d, items: []});
      days.at(-1).items.push(a);
    }
    mount(list, days.map((d) => h('section', {class: 'panel ac-day'},
      h('div', {class: 'ac-day-head'}, h('span', {class: 'eyebrow'}, d.name), h('span', {class: 'faint small'}, plural(d.items.length, 'entry', 'entries'))),
      h('ol', {class: 'ac-rows'}, d.items.map((a) => row(a))))));
  }

  async function clearAll() {
    if (!confirm('Clear the whole activity history? This can’t be undone.')) return;
    if (await act('activity/clear', {})) { items = []; sig = ''; draw(); toast('Activity cleared', 'ok'); }
  }

  load();
  return {destroy() { gone = true; clearTimeout(timer); }};
}
