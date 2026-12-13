// House rules: when the lights hold back. Bedtime (bed sensors in Home Assistant), Vacation mode (here or a
// Home Assistant switch), Limelight shows and quiet rooms. Each rule says what it's doing right now.

import {h, icon, mount, plural, when, debounce} from '../dom.js';
import {api, act, toast} from '../api.js';
import {toggle, seg, empty, check, sheet} from '../components.js';
import {store, refreshStatus} from '../store.js';

const AWAY = [['1 day', 24], ['3 days', 72], ['1 week', 168], ['Until I turn it off', null]];
const BEDISH = /bed|sleep|night|asleep/i;

export function render(root, {go}) {
  let data = null;                 // /api/rules: {rules, now, ha, paused_until, held}
  let cat = null;                  // ha/catalog: the rooms your lights are in
  let ents = {bed: [], vacation: []};
  let failed = null;
  const timers = [];

  const nowbar = h('div', {class: 'hr-now'});
  const cards = {bed: h('section', {class: 'panel hr-card'}), vacation: h('section', {class: 'panel hr-card'}),
    limelight: h('section', {class: 'panel hr-card hr-limelight'}), quiet: h('section', {class: 'panel hr-card hr-quiet'})};
  const body = h('div', {class: 'hr-body'});
  mount(root, h('div', {class: 'page rules-page'},
    h('div', {class: 'page-head'}, h('div', {class: 'titles'},
      h('div', {class: 'eyebrow'}, 'When the lights hold back'), h('h1', {class: 'h1'}, 'House rules'),
      h('p', {class: 'prose small'}, 'Bedtime, vacations, Limelight shows and quiet rooms. The lights check these before every celebration, and through the game.'))),
    body));

  // ---------------------------------------------------------------- data
  async function load() {
    try {
      [data, cat, ents] = await Promise.all([api('rules'), api('ha/catalog').catch(() => null), api('ha/entities').catch(() => ({bed: [], vacation: []}))]);
      failed = null;
    } catch (e) { failed = e.message; }
    draw();
  }
  async function poll() {   // what the rules say now: every 10 s while the page is open
    try { const j = await api('rules'); data = {...j, rules: data?.rules || j.rules}; drawNow(); drawLive(); } catch { /* next time */ }
  }
  const push = debounce(async () => {
    try {
      const j = await api('rules', {rules: data.rules});
      data = {...j, rules: data.rules};
      drawNow(); drawLive();
      refreshStatus();
    } catch (e) { toast(e.message, 'bad'); }
  }, 450);
  function change(fn, redraw = true) { fn(data.rules); if (redraw) draw(); push(); }

  // ---------------------------------------------------------------- helpers
  const entity = (id) => [...ents.bed, ...ents.vacation].find((e) => e.id === id);
  const sensor = (id) => data.now.sensors?.[id];
  const nameOf = (id) => sensor(id)?.name || entity(id)?.name || id;
  const areaName = (id) => cat?.areas?.find((a) => a.id === id)?.name || data.now.room_names?.[id] || id;
  const floorName = (id) => cat?.floors?.find((f) => f.id === id)?.name;
  function pill(text, kind = '') { return h('span', {class: ['badge', kind]}, text); }
  function momentName(kind) {   // 'opp_td' -> 'Their touchdown', from the Game page's test buttons
    for (const list of Object.values(store.status?.test_buttons || {})) {
      const hit = list.find(([k]) => k === kind);
      if (hit) return hit[1];
    }
    return ({win: 'Win', win_short: 'Win', loss: 'Loss'})[kind] || kind.replace(/_/g, ' ');
  }
  function cardHead(ic, title, lead, state) {
    return h('div', {class: 'hr-head'}, h('span', {class: 'hr-ic'}, icon(ic, 20)),
      h('div', {class: 'hr-titles'}, h('div', {class: 'h3'}, title), h('p', {class: 'hint'}, lead)),
      h('span', {class: 'hr-state', dataset: {state: 'x'}}, state));
  }

  // ---------------------------------------------------------------- right now
  function drawNow() {
    if (!data) return;
    const n = data.now, vac = data.paused_until || n.vacation;
    const quiet = (n.quiet_rooms || []).map(areaName);
    const [kind, ic, text] = vac ? ['warn', 'suitcase', 'Vacation mode: no game lights, no themes']
      : n.hold ? ['warn', 'moon', `Celebrations held: ${n.hold.toLowerCase()}`]
        : ['ok', 'check', 'Celebrations play as usual'];
    const held = data.held && Date.now() / 1000 - data.held.at < 6 * 3600
      ? h('span', {class: 'hr-now-sub'}, `Last held back: ${momentName(data.held.what)} · ${when(data.held.at)} · ${data.held.why}`) : null;
    mount(nowbar, h('span', {class: ['hr-now-ic', kind]}, icon(ic, 16, 2)),
      h('div', {class: 'hr-now-text'}, h('b', null, text),
        h('span', {class: 'hr-now-sub'}, [quiet.length ? `Quiet now: ${quiet.join(', ')}` : 'No room is quiet right now',
          n.clock ? `Home Assistant time ${n.clock}` : null].filter(Boolean).join(' · ')), held));
  }

  // the live parts of each card (sensor states, Limelight, quiet now) without rebuilding the controls
  function drawLive() {
    for (const el of body.querySelectorAll('[data-live]')) {
      const [kind, id] = el.dataset.live.split('|');
      if (kind === 'sensor') mount(el, sensorState(id));
      if (kind === 'room') mount(el, (data.now.quiet_rooms || []).includes(id) ? pill('Quiet now', 'accent') : null);
      if (kind === 'limelight') mount(el, limelightState());
      if (kind === 'vacation') mount(el, vacationState());
    }
    for (const [k, el] of Object.entries(cards)) {
      const st = el.querySelector('.hr-state');
      if (st) mount(st, cardState(k));
    }
  }

  function cardState(k) {
    const r = data.rules, n = data.now;
    if (k === 'bed') return !r.bed.ids.length ? pill('Off') : n.hold && n.hold !== 'A Limelight show is playing' ? pill('Holding', 'warn') : pill('Watching', 'ok');
    if (k === 'vacation') return data.paused_until || n.vacation ? pill('On', 'warn') : pill('Off');
    if (k === 'limelight') return !r.limelight ? pill('Off') : n.limelight?.state === 'missing' ? pill('Not installed')
      : n.hold === 'A Limelight show is playing' ? pill('Holding', 'warn') : pill('Watching', 'ok');
    if (k === 'quiet') { const q = Object.keys(r.quiet).length; return q ? pill(plural(q, 'room'), (n.quiet_rooms || []).length ? 'accent' : '') : pill('Off'); }
    return null;
  }

  // ---------------------------------------------------------------- bedtime
  function sensorState(id) {
    const s = sensor(id) || (entity(id) && {state: entity(id).state, yes: entity(id).state === 'on'});
    if (!s || s.state == null) return pill('Checking…');
    if (s.state === 'unavailable' || s.state === 'unknown') return pill('Unavailable', 'bad');
    return s.yes ? pill('In bed', 'warn') : pill(id.startsWith('binary_sensor.') ? 'Up' : 'Off');
  }
  function drawBed() {
    const b = data.rules.bed;
    const rows = b.ids.map((id) => h('div', {class: 'hr-row'},
      h('span', {class: 'hr-row-ic'}, icon('bed', 16)),
      h('div', {class: 'hr-row-text'}, h('b', {class: 'ellipsis'}, nameOf(id)), h('span', {class: 'hint mono ellipsis'}, id)),
      h('span', {dataset: {live: 'sensor|' + id}}, sensorState(id)),
      h('button', {class: 'btn btn-ghost btn-icon btn-sm', 'aria-label': `Stop using ${nameOf(id)}`,
        onClick: () => change((r) => { r.bed.ids = r.bed.ids.filter((x) => x !== id); })}, icon('x', 16))));
    mount(cards.bed,
      cardHead('moon', 'Bedtime', 'No celebrations once you’re in bed: no light show, no sound. Team colours stay as they are.', cardState('bed')),
      h('div', {class: 'hr-card-body'},
        rows.length ? h('div', {class: 'hr-rows'}, rows)
          : h('p', {class: 'hr-empty'}, 'Pick a sensor for each of you: a bed occupancy sensor, or a sleep-mode toggle that your bedtime routine switches on.'),
        b.ids.length > 1 ? h('div', {class: 'hr-line'}, h('span', {class: 'hr-line-label'}, 'Hold celebrations when'),
          seg([['all', 'Everyone’s in bed'], ['any', 'Anyone’s in bed']], b.need, (v) => change((r) => { r.bed.need = v; }, false), 'seg-sm')) : null,
        h('div', {class: 'row-wrap'}, h('button', {class: 'btn btn-sm', onClick: pickBed, disabled: !ents.bed.length && !failed},
          icon('plus', 15), b.ids.length ? 'Add another sensor' : 'Choose sensors'))));
  }

  function pickBed() {
    let q = '';
    const chosen = new Set(data.rules.bed.ids);
    const list = h('div', {class: 'hr-pick-list'});
    const drawList = () => {
      const match = (e) => !q || `${e.name} ${e.id} ${e.room}`.toLowerCase().includes(q);
      const likely = ents.bed.filter((e) => match(e) && (BEDISH.test(e.name + e.id) || ['occupancy', 'presence'].includes(e.class)));
      const rest = ents.bed.filter((e) => match(e) && !likely.includes(e));
      const row = (e) => h('div', {class: 'hr-pick', onClick: () => { chosen.has(e.id) ? chosen.delete(e.id) : chosen.add(e.id); drawList(); }},
        check(chosen.has(e.id), null, e.name),
        h('div', {class: 'hr-row-text'}, h('b', {class: 'ellipsis'}, e.name), h('span', {class: 'hint ellipsis'}, [e.room, e.id].filter(Boolean).join(' · '))),
        h('span', {class: 'hint'}, e.state === 'on' ? 'On' : e.state === 'off' ? 'Off' : e.state));
      mount(list,
        likely.length ? [h('div', {class: 'eyebrow hr-pick-group'}, 'Looks like a bed or sleep sensor'), likely.map(row)] : null,
        rest.length ? [h('div', {class: 'eyebrow hr-pick-group'}, likely.length ? 'Everything else' : 'Sensors and toggles'), rest.map(row)] : null,
        !likely.length && !rest.length ? h('p', {class: 'hr-empty'}, q ? 'Nothing matches that.' : 'No binary sensors, toggles or switches in Home Assistant.') : null);
    };
    drawList();
    const s = sheet('Bed sensors', h('div', {class: 'stack-sm'},
      h('p', {class: 'hint'}, 'Anything that reads “on” while someone’s in bed: a bed occupancy sensor, a sleep-mode toggle, a “goodnight” switch.'),
      h('label', {class: 'search hr-search'}, icon('search', 16), h('input', {class: 'input', type: 'search', placeholder: 'Search sensors', 'aria-label': 'Search sensors',
        onInput: (e) => { q = e.target.value.trim().toLowerCase(); drawList(); }})),
      list),
    h('div', {class: 'row'}, h('span', {class: 'spacer'}),
      h('button', {class: 'btn', onClick: () => s.close()}, 'Cancel'),
      h('button', {class: 'btn btn-primary', onClick: () => { s.close(); change((r) => { r.bed.ids = [...chosen].slice(0, 20); }); }}, 'Done')));
  }

  // ---------------------------------------------------------------- vacation
  function vacationState() {
    const v = data.rules.vacation, p = data.paused_until;
    if (p) return h('span', {class: 'hint'}, p === -1 ? 'On in this app until you turn it off' : `On in this app until ${when(p)}`);
    if (v && data.now.vacation) return h('span', {class: 'hint'}, `On, because ${nameOf(v)} is on in Home Assistant`);
    return h('span', {class: 'hint'}, 'Off right now');
  }
  function drawVacation() {
    const v = data.rules.vacation, p = data.paused_until;
    const opts = ents.vacation;
    const sel = h('select', {class: 'select', 'aria-label': 'Home Assistant vacation switch', onChange: (e) => change((r) => { r.vacation = e.target.value || null; })},
      h('option', {value: ''}, 'Nothing'),
      [['input_boolean', 'Toggles'], ['switch', 'Switches'], ['alarm_control_panel', 'Alarms (on when set to Vacation)'], ['binary_sensor', 'Sensors']].map(([d, label]) => {
        const xs = opts.filter((e) => e.id.startsWith(d + '.'));
        return xs.length ? h('optgroup', {label}, xs.map((e) => h('option', {value: e.id, selected: e.id === v}, e.name))) : null;
      }),
      v && !opts.some((e) => e.id === v) ? h('option', {value: v, selected: true}, v) : null);
    const set = async (hours) => { await act('pause', {hours}); await refreshStatus(); await poll(); drawVacation(); };
    mount(cards.vacation,
      cardHead('suitcase', 'Vacation mode', 'No game lights and no themes while you’re away. If a game’s on when it ends, the lights join in.', cardState('vacation')),
      h('div', {class: 'hr-card-body'},
        h('div', {dataset: {live: 'vacation'}}, vacationState()),
        p ? h('div', {class: 'row-wrap'}, h('button', {class: 'btn btn-sm', onClick: async () => { await act('resume'); await refreshStatus(); await poll(); drawVacation(); }},
          icon('power', 15), 'Turn vacation mode off'))
          : h('div', {class: 'hr-line'}, h('span', {class: 'hr-line-label'}, 'Turn on for'),
            h('div', {class: 'row-wrap'}, AWAY.map(([label, hours]) => h('button', {class: 'btn btn-sm', onClick: () => set(hours)}, label)))),
        h('div', {class: 'hr-line hr-follow'}, h('span', {class: 'hr-line-label'}, 'Follow Home Assistant'), sel),
        h('p', {class: 'hint'}, 'Use the switch your vacation routine already turns on, or an alarm panel set to Vacation.')));
  }

  // ---------------------------------------------------------------- Limelight
  function limelightState() {
    const ll = data.now.limelight;
    if (!data.rules.limelight) return h('span', {class: 'hint'}, 'Off: celebrations play even during a show');
    if (!ll) return h('span', {class: 'hint'}, 'Couldn’t ask Limelight just now');
    if (ll.state === 'missing') return h('span', {class: 'hint'}, 'Limelight isn’t installed in this Home Assistant');
    if (['intro', 'starting', 'running', 'jumping'].includes(ll.state)) return h('span', {class: 'hr-live'}, h('span', {class: 'dot live'}), ll.show ? `Playing “${ll.show}”` : 'A show is playing');
    return h('span', {class: 'hint'}, 'No show playing');
  }
  function drawLimelight() {
    mount(cards.limelight,
      cardHead('clapper', 'Limelight shows', 'While a Limelight show plays, scores don’t interrupt it. A game that starts mid-show takes the lights when it’s over.', cardState('limelight')),
      h('div', {class: 'hr-card-body'},
        toggle(data.rules.limelight, (on) => change((r) => { r.limelight = on; }), 'Stand aside for Limelight'),
        h('div', {dataset: {live: 'limelight'}}, limelightState())));
  }

  // ---------------------------------------------------------------- quiet rooms
  function rooms() {
    const picked = (cat?.entities || []).filter((e) => e.role);
    const count = {};
    for (const e of picked) if (e.area) count[e.area] = (count[e.area] || 0) + 1;
    const ids = new Set([...Object.keys(count), ...Object.keys(data.rules.quiet)]);
    const floorIx = (f) => { const i = (cat?.floors || []).findIndex((x) => x.id === f); return i < 0 ? 99 : i; };
    return [...ids].map((id) => ({id, name: areaName(id), floor: cat?.areas?.find((a) => a.id === id)?.floor, n: count[id] || 0}))
      .sort((a, b) => floorIx(a.floor) - floorIx(b.floor) || a.name.localeCompare(b.name));
  }
  function drawQuiet() {
    const list = rooms();
    const row = (rm) => {
      const q = data.rules.quiet[rm.id];
      const allDay = q && q.from === q.to;
      const time = (k) => h('input', {class: 'input hr-time', type: 'time', value: q[k], 'aria-label': `${rm.name}: quiet ${k === 'from' ? 'from' : 'until'}`,
        onChange: (e) => { if (/^\d\d:\d\d$/.test(e.target.value)) change((r) => { r.quiet[rm.id][k] = e.target.value; }, false); }});
      return h('div', {class: ['hr-room', q ? 'on' : '']},
        h('div', {class: 'hr-room-main'},
          h('div', {class: 'hr-row-text'}, h('b', null, rm.name),
            h('span', {class: 'hint'}, [floorName(rm.floor), rm.n ? plural(rm.n, 'light') : 'No lights picked'].filter(Boolean).join(' · '))),
          h('span', {dataset: {live: 'room|' + rm.id}}, (data.now.quiet_rooms || []).includes(rm.id) ? pill('Quiet now', 'accent') : null),
          toggle(!!q, (on) => change((r) => { if (on) r.quiet[rm.id] = {from: '22:00', to: '07:00'}; else delete r.quiet[rm.id]; }))),
        q ? h('div', {class: 'hr-room-when'},
          allDay ? h('span', {class: 'hint'}, 'Quiet all day')
            : [h('span', {class: 'hint'}, 'From'), time('from'), h('span', {class: 'hint'}, 'until'), time('to')],
          h('label', {class: 'hr-allday'}, h('input', {type: 'checkbox', checked: allDay,
            onChange: (e) => change((r) => { r.quiet[rm.id] = e.target.checked ? {from: '00:00', to: '00:00'} : {from: '22:00', to: '07:00'}; })}), 'All day')) : null);
    };
    mount(cards.quiet,
      cardHead('bulb', 'Quiet rooms', 'During quiet hours a room’s lights sit celebrations out. If a game’s on, they go back to how they were until quiet time ends.', cardState('quiet')),
      h('div', {class: 'hr-card-body'},
        list.length ? h('div', {class: 'hr-rooms'}, list.map(row))
          : h('p', {class: 'hr-empty'}, 'Rooms come from Home Assistant areas. Pick some lights first and their rooms show up here. ',
            h('a', {href: '#/lights'}, 'Pick lights'))));
  }

  // ---------------------------------------------------------------- page
  function draw() {
    if (failed && !data) return mount(body, h('div', {class: 'panel'}, empty('alert', 'Couldn’t load the house rules', failed, h('button', {class: 'btn', onClick: load}, 'Try again'))));
    if (!data) return mount(body, h('div', {class: 'panel hr-loading'}, h('div', {class: 'muted small'}, 'Checking the house…')));
    if (!data.ha) {
      return mount(body, h('div', {class: 'panel'}, empty('home', 'Connect Home Assistant first',
        'House rules read your bed sensors, vacation switch and rooms from Home Assistant.',
        h('button', {class: 'btn btn-primary', onClick: () => go('settings/connections')}, 'Connections'))));
    }
    drawNow(); drawBed(); drawVacation(); drawLimelight(); drawQuiet();
    if (!body.contains(nowbar)) mount(body, nowbar, h('div', {class: 'hr-grid'}, cards.bed, cards.vacation, cards.limelight, cards.quiet));
  }

  draw();
  load();
  timers.push(setInterval(() => { if (document.visibilityState === 'visible' && data) poll(); }, 10000));
  return {
    update() { if (data && (store.status?.paused_until ?? null) !== (data.paused_until ?? null)) { data.paused_until = store.status.paused_until; drawNow(); drawVacation(); } },
    destroy() { timers.forEach(clearInterval); },
  };
}
