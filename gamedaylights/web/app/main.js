// The app: a shell (sidebar, icon rail or tab bar depending on width), a hash router and status polling.
// Views live in app/views/*.js and export render(root, ctx) -> {update(store)?, destroy()?}.

import {h, icon, mount} from './dom.js';
import {DEMO} from './api.js';
import {mark} from './components.js';
import {store, subscribe, refreshStatus, loadConfig} from './store.js';

const NAV = [
  {id: 'game', label: 'Game', icon: 'game'},
  {id: 'lights', label: 'Lights', icon: 'bulb'},
  {id: 'celebrations', label: 'Celebrations', short: 'Shows', icon: 'spark'},
  {id: 'rules', label: 'House rules', short: 'Rules', icon: 'home'},
  {id: 'teams', label: 'Teams', icon: 'shield'},
  {id: 'activity', label: 'Activity', icon: 'list', phone: false},   // (on phones: from the Game page)
  {id: 'settings', label: 'Settings', icon: 'sliders'},
];
const VIEWS = {
  game: () => import('./views/game.js'),
  lights: () => import('./views/lights.js'),
  celebrations: () => import('./views/celebrations.js'),
  rules: () => import('./views/rules.js'),
  teams: () => import('./views/teams.js'),
  settings: () => import('./views/settings.js'),
  activity: () => import('./views/activity.js'),
  setup: () => import('./views/setup.js'),
};

const app = document.getElementById('app');
let current = null;   // {id, view, root}
let navLinks = [];

function parseRoute() {
  const [id, ...rest] = location.hash.replace(/^#\/?/, '').split('/');
  return {id: VIEWS[id] ? id : 'game', params: rest};
}
export function go(path) { location.hash = '#/' + path; }

function shell() {
  const link = (n, cls) => h('a', {href: '#/' + n.id, class: cls, dataset: {id: n.id}}, icon(n.icon, n.id === 'game' ? 19 : 18),
    h('span', null, cls === 'tab-link' && n.short ? n.short : n.label),
    cls === 'side-link' ? h('span', {class: 'count', dataset: {count: n.id}}) : null);
  const brand = () => h('a', {href: '#/game', class: 'brand', 'aria-label': 'GamedayLights'}, mark(30),
    h('span', {class: 'brand-name'}, 'Gameday', h('span', null, 'Lights')));
  const side = h('aside', {class: 'side'},
    brand(),
    h('nav', {class: 'nav', 'aria-label': 'Main'}, NAV.map((n) => link(n, 'side-link'))),
    h('div', {class: 'side-foot'},
      h('div', {class: 'side-now', id: 'side-now'}),
      h('div', {class: 'conn', id: 'side-conn'}),
      h('div', {class: 'ver', id: 'side-ver'})));
  const tabbar = h('nav', {class: 'tabbar', 'aria-label': 'Main'}, NAV.filter((n) => n.phone !== false).map((n) => link(n, 'tab-link')));
  const main = h('main', {class: 'main', id: 'main'});
  const top = h('header', {class: 'mobile-top'}, brand(), h('span', {class: 'spacer'}), DEMO ? h('span', {class: 'badge warn'}, 'Demo') : null);
  mount(app, h('div', {class: 'shell'}, side, h('div', {class: 'main-wrap'}, top, main)), tabbar);
  navLinks = [...app.querySelectorAll('.nav a, .tabbar a')];
  return main;
}

function drawChrome() {
  const s = store.status;
  for (const a of navLinks) {
    if (a.dataset.id === current?.id) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
  }
  if (!s) return;
  const counts = {lights: s.ha?.picked || '', teams: s.teams.length || ''};
  for (const c of app.querySelectorAll('[data-count]')) c.textContent = counts[c.dataset.count] ?? '';

  const now = app.querySelector('#side-now');
  if (now) {
    const g = s.game;
    const what = s.paused_until || s.rules?.vacation ? 'Vacation mode' : s.playing ? s.playing : g && g.state === 'in' ? (s.game_look === false ? 'As they are' : 'Team colours')
      : g ? 'Waiting for kickoff' : s.theme_now || 'Resting';
    const live = !!(s.playing || (g && g.state === 'in'));
    mount(now,
      h('div', {class: 'eyebrow'}, 'On the lights'),
      h('div', {class: 'row'}, h('span', {class: ['dot', live ? 'live' : s.theme_now ? 'ok' : '']}), h('span', {class: 'ellipsis', style: 'font-weight:560'}, what)),
      h('div', {class: 'hint'}, s.ha?.picked ? `${s.ha.picked} Home Assistant light${s.ha.picked === 1 ? '' : 's'}` : 'No lights picked yet'));
  }
  const conn = app.querySelector('#side-conn');
  if (conn) {
    const ok = s.ha?.ok, err = store.error;
    mount(conn, h('span', {class: ['dot', err ? 'bad' : ok ? 'ok' : 'warn']}),
      h('span', {class: 'ellipsis'}, err ? 'Server unreachable' : ok ? 'Home Assistant connected' : s.ha?.connected ? 'Home Assistant not answering' : 'Home Assistant not connected'));
    app.querySelector('#side-ver').textContent = (DEMO ? 'Demo: a made-up house and game · ' : 'Version ') + s.version;
  }
}

async function route() {
  const {id, params} = parseRoute();
  if (store.status && !store.status.setup_done && id !== 'setup' && !DEMO) return go('setup');
  if (current && current.id === id && current.view?.params?.(params)) { drawChrome(); return; }
  current?.view?.destroy?.();
  const full = id === 'setup';
  document.body.classList.toggle('is-setup', full);
  let root;
  if (full) {
    root = h('div', {class: 'setup-root'});
    mount(app, root);
    navLinks = [];
  } else {
    root = app.querySelector('#main') || shell();
    if (!app.querySelector('.shell')) root = shell();
    mount(root);
  }
  current = {id, root, view: null};
  const mod = await VIEWS[id]();
  if (current.root !== root) return;   // navigated away while loading
  current.view = mod.render(root, {params, go}) || {};
  drawChrome();
  window.scrollTo(0, 0);
}

subscribe(() => { drawChrome(); current?.view?.update?.(store); });

async function poll() {
  if (document.visibilityState === 'visible') await refreshStatus();
  setTimeout(poll, store.status?.game?.state === 'in' ? 2000 : 3000);
}

(async () => {
  await Promise.all([refreshStatus(), loadConfig().catch(() => {})]);
  window.addEventListener('hashchange', route);
  await route();
  setTimeout(poll, 2500);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') refreshStatus(); });
})();
