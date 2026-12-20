// Teams: the teams the lights follow (in priority order, each with how you watch it), and a browser to add
// more from any league ESPN covers. What the lights do in their games is set sport by sport on Celebrations.

import {h, icon, mount, plural, debounce} from '../dom.js';
import {api, toast} from '../api.js';
import {plate, setting, check, empty} from '../components.js';
import {teamTint} from '../color.js';
import {store, team, loadLeague, loadConfig, refreshStatus, ensureTeams, leagueName} from '../store.js';
import {pair, editColours} from '../teamcolours.js';

const SPORT_ORDER = ['Football', 'Hockey', 'Basketball', 'Baseball', 'Soccer'];

export function render(root, {embedded} = {}) {
  let cfg = store.config;
  let open = null;                 // the team whose settings are showing
  let league = null, q = '';
  const head = h('div', {class: 'page-head'},
    h('div', {class: 'titles'},
      h('div', {class: 'eyebrow'}, 'Who you follow'),
      h('h1', {class: 'h1'}, 'Teams'),
      h('p', {class: 'prose small'}, 'The lights follow these teams, in their colours. When two play at once, the one higher on the list wins.')));
  const mine = h('section', {class: 'panel'});
  const every = h('section', {class: 'panel'});
  const browse = h('section', {class: 'panel tm-browse'});
  mount(root, h('div', {class: ['page', 'teams-page', embedded && 'embedded']}, embedded ? null : head,
    h('div', {class: 'tm-layout'}, h('div', {class: 'stack'}, mine, embedded ? null : every), browse)));

  const keys = () => cfg?.teams || [];
  const settingsOf = (k) => ({devices: null, watch: null, ...(cfg.team_settings?.[k] || {})});
  const sportOf = (k) => (cfg.leagues || []).find((l) => l.id === k.split(':')[0])?.sport || leagueName(k.split(':')[0]);
  const sportSettings = (name) => {
    const s = cfg.sports?.[name.toLowerCase()] || {};
    return {on: s.on !== false, look: s.look ?? cfg.game_look ?? true, opp: s.opp ?? cfg.celebrate_opp ?? true, win: s.win || 'full'};
  };
  // opens Celebrations on this sport's tab
  const toSport = (name, label = `${name} celebrations`) => h('a', {class: 'btn btn-sm', href: '#/celebrations',
    onClick: () => localStorage.setItem('gdl.cb.tab', name)}, label, icon('arrowRight', 14));
  const delayOf = (k) => {
    const d = cfg.delay || {};
    return d[k] ?? d[k.split(':')[0]] ?? d.default ?? 40;
  };

  async function setTeams(list) {
    cfg.teams = list;
    drawMine(); drawBrowseGrid(); if (!embedded) drawEvery();
    try {
      await api('teams', {teams: list});
      await ensureTeams(list);
      refreshStatus();
    } catch (e) {
      toast(`Couldn’t save your teams: ${e.message}`, 'bad');
      cfg = await loadConfig();
      drawMine(); drawBrowseGrid();
    }
  }

  async function setTeam(key, fields) {
    cfg.team_settings = cfg.team_settings || {};
    cfg.team_settings[key] = {...(cfg.team_settings[key] || {}), ...fields};
    drawMine();
    try {
      const {team: t} = await api('team', {key, ...fields});
      cfg.team_settings[key] = t;
      if ('watch' in fields) cfg = await loadConfig();   // the team's delay changed with it
      drawMine();
    } catch (e) {
      toast(e.message, 'bad');
    }
  }

  // ---------------------------------------------------------------- your teams
  function drawMine() {
    const list = keys();
    mount(mine,
      h('div', {class: 'panel-head'},
        h('div', {class: 'h2'}, 'Your teams', list.length ? h('span', {class: 'badge num', style: 'margin-left:8px'}, list.length) : null)),
      list.length
        ? h('ol', {class: 'tm-list'}, list.map((k, i) => item(k, i, list)))
        : h('div', {class: 'panel-body'}, empty('shield', 'No teams yet', `Pick a team from the list${matchMedia('(max-width: 1080px)').matches ? ' below' : ''}. The lights take on its colours on game day.`)));
  }

  function item(key, i, list) {
    const t = team(key), s = settingsOf(key), lg = key.split(':')[0];
    const isOpen = open === key;
    const presets = cfg.presets || {};
    const watchLabel = s.watch ? presets[s.watch]?.label.split(' (')[0] : null;
    const move = (d) => {
      const next = [...list];
      next.splice(i, 1);
      next.splice(i + d, 0, key);
      setTeams(next);
    };
    const off = !sportSettings(sportOf(key)).on;
    const summary = [leagueName(lg), off ? `Lights off for ${sportOf(key).toLowerCase()}` : null,
      watchLabel ? `${watchLabel}, ${Math.round(delayOf(key))} s` : null].filter(Boolean);
    return h('li', {class: ['tm-item', isOpen && 'open'], style: {'--tc': teamTint(t.color, t.alt)}},
      h('div', {class: 'tm-row'},
        h('span', {class: 'tm-rank num'}, i + 1),
        plate(t, 44),
        h('button', {class: 'tm-main', 'aria-expanded': String(isOpen), onClick: () => { open = isOpen ? null : key; drawMine(); }},
          h('span', {class: 'tm-name'}, t.name),
          h('span', {class: 'tm-sub'}, summary.flatMap((x, j) => (j ? [h('span', {class: 'sep'}, '·'), x] : [x])))),
        pair(t),
        h('div', {class: 'tm-moves'},
          h('button', {class: 'btn btn-ghost btn-icon btn-sm', 'aria-label': `Move ${t.name} up`, disabled: i === 0, onClick: () => move(-1)}, icon('arrowUp', 15)),
          h('button', {class: 'btn btn-ghost btn-icon btn-sm', 'aria-label': `Move ${t.name} down`, disabled: i === list.length - 1, onClick: () => move(1)}, icon('arrowDown', 15))),
        h('button', {class: 'btn btn-ghost btn-icon btn-sm tm-chev', 'aria-label': isOpen ? 'Hide settings' : `${t.name} settings`, 'aria-expanded': String(isOpen),
          onClick: () => { open = isOpen ? null : key; drawMine(); }}, icon('chevDown', 16))),
      isOpen ? detail(key, t, s) : null);
  }

  function detail(key, t, s) {
    const presets = cfg.presets || {};
    const dev = (cfg.devices || []).filter((d) => d.type !== 'sonos');
    const usesAll = !s.devices;
    const chosen = new Set(s.devices || dev.map((d) => d.id));
    const devName = (d) => d.name || {homeassistant: 'Home Assistant', twinkly: 'Twinkly', preview: 'Preview'}[d.type] || d.type;
    return h('div', {class: 'tm-detail'},
      setting('Colours on the lights', t.custom ? 'Yours: the lights, celebrations and previews use them.'
        : 'The team’s own. Change one if it looks like a rival’s on your lights.',
      h('div', {class: 'tm-colours'}, pair(t, 'lg'),
        h('button', {class: 'btn btn-sm', onClick: () => editColours([key], () => drawMine())}, icon('palette', 15), 'Change'))),
      setting('How you watch them', s.watch ? `Their TV delay: ${Math.round(delayOf(key))} s. Snap! taps fine-tune it.` : 'Same as your TV setting, unless they’re on another channel or app.',
        h('select', {class: 'select', 'aria-label': `How you watch ${t.name}`, onChange: (e) => setTeam(key, {watch: e.target.value || null})},
          h('option', {value: '', selected: !s.watch}, 'Same as everything'),
          Object.entries(presets).map(([k, p]) => h('option', {value: k, selected: s.watch === k}, p.label.split(' (')[0])))),
      dev.length > 1 ? h('div', {class: 'tm-field'},
        h('div', {class: 'label'}, 'Lights for their games', h('span', {class: 'faint'}, usesAll ? ' · all of them' : '')),
        h('div', {class: 'tm-devs'}, dev.map((d) => h('label', {class: 'tm-dev'},
          check(chosen.has(d.id), () => {
            chosen.has(d.id) ? chosen.delete(d.id) : chosen.add(d.id);
            const all = dev.every((x) => chosen.has(x.id));
            if (!chosen.size) return toast('Leave at least one on, or remove the team.', 'warn');
            setTeam(key, {devices: all ? null : [...chosen]});
          }, devName(d)),
          h('span', null, devName(d)),
          h('span', {class: 'faint xs'}, d.type === 'homeassistant' ? 'your picked lights' : d.host || ''))))) : null,
      h('div', {class: 'tm-detail-foot'},
        toSport(sportOf(key)),
        h('span', {class: 'spacer'}),
        h('button', {class: 'btn btn-ghost btn-sm btn-danger', onClick: () => { open = null; setTeams(keys().filter((k) => k !== key)); }}, icon('trash', 15), 'Remove')));
  }

  // ---------------------------------------------------------------- what the lights do
  // A pointer to Celebrations, a line per sport you follow: what its games do, set there for the whole sport.
  function drawEvery() {
    const names = [...new Set(keys().map(sportOf))];
    mount(every,
      h('div', {class: 'panel-head'}, h('div', {class: 'h2'}, 'In their games')),
      h('div', {class: 'panel-body'},
        h('p', {class: 'hint tm-every-hint'}, 'What the lights do is set sport by sport on the Celebrations page, the same for every team you follow in it.'),
        names.length ? names.map((n) => {
          const sp = sportSettings(n);
          const what = !sp.on ? 'Off: the lights stay as they are'
            : [sp.look ? 'Team colours all game' : 'Just the celebrations', sp.opp ? 'their scores too' : 'not their scores',
              sp.win === 'short' ? 'a short win' : null].filter(Boolean).join(', ');
          return setting(n, what, toSport(n, 'Change'));
        }) : h('a', {class: 'btn btn-sm', href: '#/celebrations'}, 'Celebrations', icon('arrowRight', 14))));
  }

  // ---------------------------------------------------------------- browse
  const grid = h('div', {class: 'tm-grid'});
  const gridNote = h('div', {class: 'tm-grid-note'});
  function drawBrowse() {
    const leagues = cfg.leagues || [];
    const bySport = {};
    for (const l of leagues) (bySport[l.sport] = bySport[l.sport] || []).push(l);
    const sports = Object.keys(bySport).sort((a, b) => (SPORT_ORDER.indexOf(a) + 99) % 99 - (SPORT_ORDER.indexOf(b) + 99) % 99);
    const search = h('input', {class: 'input', type: 'search', placeholder: 'Search teams', value: q, 'aria-label': 'Search teams',
      onInput: debounce((e) => { q = e.target.value; drawBrowseGrid(); }, 80)});
    mount(browse,
      h('div', {class: 'panel-head'}, h('div', {class: 'h2'}, 'Add a team')),
      h('div', {class: 'tm-browse-tools'},
        h('label', {class: 'tm-league'},
          h('select', {class: 'select', 'aria-label': 'League', onChange: (e) => { league = e.target.value; q = ''; search.value = ''; drawBrowseGrid(); }},
            sports.map((sp) => h('optgroup', {label: sp}, bySport[sp].map((l) => h('option', {value: l.id, selected: l.id === league}, l.name)))))),
        h('div', {class: 'search'}, icon('search', 16), search)),
      gridNote, grid);
    drawBrowseGrid();
  }

  async function drawBrowseGrid() {
    if (!league) return;
    const want = league;
    if (!store.leagues[want]) mount(grid, Array.from({length: 12}, () => h('div', {class: 'tm-tile skel-tile'}, h('div', {class: 'skel', style: 'width:36px;height:36px;border-radius:10px'}), h('div', {class: 'skel', style: 'width:60%;height:10px'}))));
    let list;
    try {
      list = await loadLeague(want);
    } catch (e) {
      mount(gridNote);
      return mount(grid, h('div', {class: 'tm-grid-empty'}, empty('alert', 'Couldn’t load the teams', `ESPN didn’t answer (${e.message}). Try again in a minute.`)));
    }
    if (want !== league) return;
    const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean);
    const shown = list.filter((t) => !words.length || words.every((w) => `${t.name} ${t.abbr} ${t.short || ''}`.toLowerCase().includes(w)))
      .sort((a, b) => a.name.localeCompare(b.name));
    const set = new Set(keys());
    const picked = list.filter((t) => set.has(t.key)).length;
    const lname = (cfg.leagues || []).find((l) => l.id === league)?.name || leagueName(league);
    mount(gridNote, h('span', {class: 'faint small'}, `${plural(list.length, 'team')} in ${lname}` + (picked ? ` · ${picked} yours` : '')));
    if (!list.length) return mount(grid, h('div', {class: 'tm-grid-empty'}, empty('calendar', 'No teams listed', `ESPN isn’t listing any ${lname} teams right now.`)));
    if (!shown.length) return mount(grid, h('div', {class: 'tm-grid-empty'}, empty('search', 'No team by that name', 'Try the city, the nickname or the three-letter code.')));
    mount(grid, shown.map((t) => {
      const on = set.has(t.key);
      return h('button', {class: 'tm-tile', 'aria-pressed': String(on), title: on ? `Remove ${t.name}` : `Follow ${t.name}`,
        style: {'--tc': teamTint(t.color, t.alt)},
        onClick: () => setTeams(on ? keys().filter((k) => k !== t.key) : [...keys(), t.key])},
      plate(t, 36),
      h('span', {class: 'tm-tile-text'}, h('b', null, t.abbr), h('span', {class: 'ellipsis'}, t.short || t.name)),
      h('span', {class: 'tm-tile-mark'}, icon(on ? 'check' : 'plus', 13, on ? 2.6 : 2)));
    }));
  }

  // ---------------------------------------------------------------- start
  async function start() {
    if (!cfg) {
      mount(mine, h('div', {class: 'panel-body'}, h('div', {class: 'skel', style: 'height:60px'})));
      cfg = await loadConfig().catch(() => null);
      if (!cfg) return mount(mine, h('div', {class: 'panel-body'}, empty('alert', 'Couldn’t load your settings', 'Check that GamedayLights is running, then reload.')));
    }
    league = league || keys()[0]?.split(':')[0] || 'nfl';
    await ensureTeams(keys());
    drawMine(); if (!embedded) drawEvery(); drawBrowse();
  }
  start();

  return {};
}
