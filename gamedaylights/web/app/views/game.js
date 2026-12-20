// Game: the scoreboard, TV sync (Snap! taps, the delay, "I saw the score"), what's on the lights,
// test effects, and between-games themes with the music visualizer.

import {h, icon, mount, when, countdown, plural} from '../dom.js';
import {api, act, toast} from '../api.js';
import {plate, panel, seg, stepper, empty, notice} from '../components.js';
import {teamTint} from '../color.js';
import {store, team, refreshStatus, leagueName} from '../store.js';
import {pair, clash, editColours} from '../teamcolours.js';
import {row as activityRow} from './activity.js';

export function render(root, {go}) {
  let delay = null, dragging = false, hist = [], pauseOpen = false;
  const timers = [];

  const head = h('div', {class: 'page-head'});
  const board = h('section', {class: 'panel scoreboard'});
  const alsoOn = h('section', {class: 'panel also-on', hidden: true});
  const recent = h('section', {class: 'panel'});
  const sync = h('section', {class: 'panel'});
  const lightsNow = h('section', {class: 'panel'});
  const tests = h('section', {class: 'panel'});
  const themes = h('section', {class: 'panel'});
  const canvas = h('canvas', {class: 'preview', hidden: true});
  mount(root, h('div', {class: 'page game-page'}, head,
    h('div', {class: 'game-grid'},
      h('div', {class: 'stack'}, board, alsoOn, sync, themes),
      h('div', {class: 'stack'}, lightsNow, canvas, tests, recent))));

  // ---------------------------------------------------------------- header
  function drawHead(s) {
    const g = s.game;
    const us = g && team(g.team), them = g && team(g.opp);
    mount(head, h('div', {class: 'titles'},
      h('div', {class: 'eyebrow'}, g ? `${leagueName(g.league)} · ${g.state === 'in' ? 'Live' : g.final ? 'Final' : 'Today'}` : 'Game day'),
      h('h1', {class: 'h1'}, g ? `${us.short || us.name} vs ${them.short || them.name}` : s.paused_until || s.rules?.vacation ? 'Vacation mode' : 'No game on')),
    h('div', {class: 'actions'},
      s.playing ? h('button', {class: 'btn', onClick: () => act('stop').then(refreshStatus)}, icon('stop', 16), 'Stop effect') : null));
  }

  // ---------------------------------------------------------------- scoreboard
  function drawBoard(s) {
    const g = s.game;
    board.classList.toggle('is-live', !!(g && g.state === 'in'));
    board.classList.toggle('is-away', !!(s.paused_until || s.rules?.vacation));
    if (s.paused_until || s.rules?.vacation) {
      board.style.removeProperty('--wash-l'); board.style.removeProperty('--wash-r');
      return mount(board, h('div', {class: 'sb-empty'},
        h('div', {class: 'sb-empty-glyph'}, icon('suitcase', 24)),
        h('div', {class: 'h2'}, !s.paused_until ? 'Vacation mode is on in Home Assistant'
          : s.paused_until === -1 ? 'Vacation mode, until you turn it off' : `Vacation mode until ${when(s.paused_until)}`),
        h('p', {class: 'muted small'}, s.paused_until ? 'No game lights and no themes while you’re away.'
          : `${s.rules.vacation} is on, so there are no game lights and no themes. They’re back when it’s off.`),
        s.paused_until ? h('button', {class: 'btn btn-primary', onClick: () => act('resume').then(refreshStatus)}, icon('power', 16), 'Turn vacation mode off')
          : h('a', {class: 'btn', href: '#/rules'}, 'House rules')));
    }
    if (!g) {
      const n = s.next_game;
      if (!n) {
        board.style.removeProperty('--wash-l'); board.style.removeProperty('--wash-r');
        return mount(board, s.teams.length
          ? h('div', {class: 'sb-empty'}, h('div', {class: 'sb-empty-glyph'}, icon('calendar', 24)), h('div', {class: 'h2'}, 'Nothing on the schedule'),
            h('p', {class: 'muted small'}, 'Your teams have no games in ESPN’s current window. Lights come on by themselves when one starts.'))
          : empty('shield', 'Pick your teams', 'The lights follow the teams you pick, in their colours.', h('button', {class: 'btn btn-primary', onClick: () => go('teams')}, 'Choose teams')));
      }
      const key = s.teams.find((k) => k.endsWith(':' + n.abbr)) || s.teams[0];
      const lg = key.split(':')[0];
      const us = team(key), them = team(`${lg}:${n.opp_abbr}`);
      board.style.setProperty('--wash-l', teamTint(us.color, us.alt));
      board.style.setProperty('--wash-r', teamTint(them.color, them.alt));
      const skipping = s.skipped === n.id;
      return mount(board,
        h('div', {class: 'sb-top'}, h('span', {class: 'sb-tag'}, icon('calendar', 14), 'Next up'), h('span', {class: 'spacer'}),
          skipping ? h('span', {class: 'badge warn'}, 'Skipping') : h('span', {class: 'badge outline num'}, 'in ' + countdown(n.start))),
        h('div', {class: 'sb-main'},
          side(us, n.abbr),
          h('div', {class: 'sb-mid'}, h('div', {class: 'sb-when'}, when(n.start)), h('div', {class: 'faint small'}, leagueName(lg))),
          side(them, n.opp_abbr, true)),
        h('div', {class: 'sb-foot'}, icon('bulb', 15), h('span', null, s.theme_now ? `Showing ${s.theme_now} until then` : 'Lights come on in team colours before kickoff')));
    }
    const us = team(g.team), them = team(g.opp);
    board.style.setProperty('--wash-l', teamTint(us.color, us.alt));
    board.style.setProperty('--wash-r', teamTint(them.color, them.alt));
    const live = g.state === 'in';
    const clock = (g.clock || '').replace(/\s*-\s*/, ' · ');
    mount(board,
      h('div', {class: 'sb-top'},
        live ? h('span', {class: 'sb-live'}, h('span', {class: 'dot live'}), 'Live') : h('span', {class: 'sb-tag'}, g.final ? 'Final' : 'Pregame'),
        h('span', {class: 'sb-clock num'}, clock),
        live && g.situation?.text ? h('span', {class: 'sb-down num'}, g.situation.text) : null,
        h('span', {class: 'spacer'}),
        h('span', {class: 'badge outline num', title: 'Your TV is this far behind the live game'}, icon('tv', 13), `+${Math.round(s.delay)}s`)),
      h('div', {class: 'sb-main'},
        side(us, g.abbr, false, live && s.ball === 'us'),
        h('div', {class: 'sb-score num'},
          h('span', {class: g.us >= g.them ? 'lead' : ''}, g.us),
          h('span', {class: 'sb-dash'}),
          h('span', {class: g.them >= g.us ? 'lead' : ''}, g.them)),
        side(them, g.opp_abbr, true, live && s.ball === 'them')),
      h('div', {class: ['sb-foot', s.playing && 'is-playing']},
        s.playing ? [eq(), h('span', null, h('b', null, s.playing), ' on the lights now')]
          : s.last_score ? [icon('clock', 15), h('span', null, `Last score ${s.last_score}`, h('span', {class: 'faint'}, ` · ${ago(s.ago)} ago on the live feed`))]
            : [icon('bulb', 15), h('span', null, live ? 'Team colours on the lights' : 'Lights on in team colours')]));
  }
  const side = (t, abbr, right, ball = false) => h('div', {class: ['sb-team', right && 'right']}, plate(t, 76),
    h('div', {class: 'sb-name'}, h('b', null, t.short || t.name), h('span', {class: 'faint sb-abbr'}, abbr,
      ball ? h('i', {class: 'sb-ball', title: 'Has the ball (as on your TV)', 'aria-label': 'Has the ball'}, icon('ball', 14)) : null)));
  const eq = () => h('span', {class: 'eq', 'aria-hidden': 'true'}, h('i'), h('i'), h('i'), h('i'));
  const ago = (s) => (s == null ? '' : s < 90 ? `${s}s` : `${Math.round(s / 60)} min`);

  // ---------------------------------------------------------------- your other games on now
  // The lights follow one game at a time. When it ends they move to the next of yours that's on by
  // themselves; this switches now (say, your other team's game is going to overtime).
  let switching = null;
  function drawAlsoOn(s) {
    const others = s.paused_until || s.rules?.vacation ? [] : s.others || [];
    if (switching && (s.game?.id === switching || !others.some((o) => o.id === switching))) switching = null;
    alsoOn.hidden = !others.length;
    if (!others.length) return;
    const g = s.game;
    mount(alsoOn,
      h('div', {class: 'panel-head'}, h('div', {class: 'h2'}, others.length > 1 ? 'Your other games on now' : 'Your other game on now',
        h('div', {class: 'hint', style: 'font-weight:420;margin-top:3px'}, g
          ? `The lights follow ${g.abbr} vs ${g.opp_abbr}. ${g.final ? 'Once its result has played they move on by themselves, or switch now.' : 'Switch to follow this one instead.'}`
          : 'Switch to light it up.'))),
      h('div', {class: 'panel-body ao-list'}, others.map((o) => {
        const us = team(o.team), them = team(o.opp), live = o.state === 'in';
        const busy = switching === o.id;
        return h('div', {class: 'ao-row'},
          h('div', {class: 'ao-teams'}, plate(us, 30), plate(them, 30)),
          h('div', {class: 'ao-what'},
            h('div', {class: 'ao-score num'}, h('b', null, o.abbr), live || o.final ? ` ${o.us}\u2013${o.them} ` : ' vs ', h('b', null, o.opp_abbr)),
            h('div', {class: 'ao-clock'}, live ? h('span', {class: 'dot live'}) : null,
              live ? (o.clock || 'Live') : o.state === 'pre' ? `Starts ${when(o.start)}` : o.clock || 'Final')),
          h('button', {class: ['btn btn-sm', !g || g.final ? 'btn-primary' : ''], disabled: !!switching, onClick: () => switchTo(o)},
            icon(busy ? 'refresh' : 'swap', 15), busy ? 'Switching…' : g ? 'Switch the lights' : 'Light it up'));
      })));
  }
  async function switchTo(o) {
    switching = o.id;
    drawAlsoOn(store.status);
    if (!(await act('switch', {id: o.id}))) { switching = null; return drawAlsoOn(store.status); }
    toast(`The lights are moving to ${o.abbr} vs ${o.opp_abbr}`, 'ok');
    for (const ms of [700, 1600, 3000]) setTimeout(refreshStatus, ms);
    setTimeout(() => { if (switching === o.id) { switching = null; drawAlsoOn(store.status); } }, 8000);
  }

  // ---------------------------------------------------------------- what the lights did lately
  let recentSig = '';
  function drawRecent(s) {
    const items = (s.activity || []).slice(0, 5);
    const sig = items.map((a) => `${a.id}:${a.detail}`).join('|');
    if (sig === recentSig && recent.childNodes.length) return;
    recentSig = sig;
    mount(recent,
      h('div', {class: 'panel-head'}, h('div', {class: 'h2'}, 'What the lights did'),
        h('a', {class: 'btn btn-ghost btn-sm', href: '#/activity'}, 'All activity', icon('chevron', 14))),
      h('div', {class: 'panel-body'}, items.length
        ? h('ol', {class: 'ac-rows compact'}, items.map((a) => activityRow(a, {compact: true})))
        : h('p', {class: 'muted small'}, 'Nothing yet. Celebrations, team colours and anything held back show up here.')));
  }

  // ---------------------------------------------------------------- TV sync
  let syncBuilt = false, delayOut, calLine, tapBtn, clockOut, range, sawHint;
  function drawSync(s) {
    if (!dragging) delay = s.delay;
    const g = s.game, live = !!(g && g.state === 'in');
    if (!syncBuilt) {
      syncBuilt = true;
      tapBtn = h('button', {class: 'snap', onClick: async () => {
        tapBtn.classList.remove('tapped'); void tapBtn.offsetWidth; tapBtn.classList.add('tapped');
        const j = await act('tap');
        if (j) refreshStatus();
      }});
      delayOut = h('div', {class: 'delay-num num'});
      calLine = h('div', {class: 'cal-line'});
      sawHint = h('span', {class: 'hint'});
      clockOut = h('div', {class: 'fine-clock num'});
      range = h('input', {type: 'range', class: 'range', min: 0, max: 120, step: 1, 'aria-label': 'TV delay in seconds',
        onInput: () => { dragging = true; delay = +range.value; drawDelay(); },
        onChange: async () => { dragging = false; await setDelay(+range.value); }});
      const fine = h('details', {class: 'fine'},
        h('summary', null, icon('chevRight', 15), 'Fine-tune with the game clock'),
        h('div', {class: 'fine-body'},
          h('p', {class: 'hint'}, 'Drag until this clock matches the one on your TV. Works while the game clock is running.'),
          clockOut, range));
      mount(sync,
        h('div', {class: 'panel-head'}, h('div', {class: 'h2'}, 'TV sync', h('div', {class: 'hint', style: 'font-weight:420;margin-top:3px'}, 'Lights fire when the play is on your screen, never before.'))),
        h('div', {class: 'panel-body stack'},
          h('div', {class: 'sync-grid'},
            tapBtn,
            h('div', {class: 'delay-box'},
              h('div', {class: 'eyebrow'}, 'TV delay'),
              delayOut,
              stepper(0, (d) => nudge(d), () => '', ['One second less', 'One second more']))),
          calLine,
          h('div', {class: 'saw-row'},
            h('button', {class: 'btn', onClick: async () => { await act('saw'); refreshStatus(); }}, icon('eye', 16), 'I saw the score'),
            sawHint),
          fine));
      sync.querySelector('.stepper output').remove();
    }
    tapBtn.disabled = !live || !s.tap_label;
    mount(tapBtn, h('span', {class: 'snap-label'}, s.tap_label || 'Tap'),
      h('span', {class: 'snap-sub'}, live ? (s.pending_taps ? `${plural(s.pending_taps, 'tap')} waiting for the play-by-play` : s.tap_help) : 'Works while a game is live'));
    const msg = s.cal;
    mount(calLine, msg ? notice(msg, '', 'clock') : null);
    sawHint.textContent = s.last_score ? `Tap it the moment the ${s.last_score.split(' ')[0]} shows on your TV.` : 'Tap it the moment a score shows on your TV.';
    drawDelay();
  }
  function drawDelay() {
    if (!delayOut) return;
    mount(delayOut, String(Math.round(delay ?? 0)), h('small', null, 's'));
    const team = store.status?.delay_team;
    delayOut.title = team ? `TV delay for ${team}` : 'TV delay';
    if (!dragging) range.value = delay ?? 0;
    range.style.setProperty('--p', `${((delay ?? 0) / 120) * 100}%`);
    clockOut.textContent = hist.length ? clockAt(Date.now() / 1000 - (delay ?? 0)) : 'No live clock';
  }
  const setDelay = (v) => api('delay', {key: store.status.delay_key, v}).catch((e) => toast(e.message, 'bad'));
  async function nudge(d) { delay = Math.max(0, Math.round(delay ?? 0) + d); drawDelay(); await setDelay(delay); }

  // the game clock as it was at time t, from the server's samples (runs between them)
  function fmt(c, p) {
    const s = store.status;
    if (c == null) return '--:--';
    c = Math.max(0, c);
    return `${s.period_label}${p > s.periods ? 'OT' : p}  ${Math.floor(c / 60)}:${String(Math.floor(c % 60)).padStart(2, '0')}`;
  }
  function clockAt(t) {
    const dir = store.status?.clock_up ? -1 : 1;
    let e = null, n = null;
    for (const x of hist) { if (x.t <= t) e = x; else n = n || x; }
    if (!e) return '--:--';
    let run;
    if (n) run = n.p === e.p && dir * (e.c - n.c) > 0;
    else { const pr = hist[hist.indexOf(e) - 1]; run = pr && pr.p === e.p && dir * (pr.c - e.c) > 0; }
    let c = e.c;
    if (run) { c = e.c - dir * (t - e.t); if (n) c = dir < 0 ? Math.min(c, n.c) : Math.max(c, n.c); }
    return fmt(c, e.p);
  }

  // ---------------------------------------------------------------- on the lights now
  function drawLights(s) {
    const g = s.game, ha = s.ha || {};
    const pixels = s.devices.filter((d) => d.kind === 'pixels');
    const away = !!(s.paused_until || s.rules?.vacation);
    const what = s.playing || (away ? 'Vacation mode' : g && g.state === 'in' ? (s.game_look === false ? 'As they are until something happens' : 'Team colours') : g ? (s.game_look === false ? 'As they are' : 'Team colours at kickoff') : s.theme_now || (s.theme ? 'Starting theme…' : 'Resting'));
    const skipping = s.next_game && s.skipped === s.next_game.id && !g;
    // lights per role: the built-in two, then yours ("2 TV backlights")
    const bits = [
      ...(ha.roles ? ha.roles.filter((r) => r.n).map((r) => (r.id === 'team' ? plural(r.n, 'team-colour light')
        : r.id === 'flash' ? `${r.n} flash on scores` : `${r.n} ${r.name}`))
        : [ha.team ? plural(ha.team, 'team-colour light') : null, ha.flash ? `${ha.flash} flash on scores` : null]),
      ...pixels.map((d) => `${d.name}${d.leds ? ` (${d.leds} LEDs)` : ''}`),
    ].filter(Boolean);
    const pause = h('details', {class: 'pause-menu', open: pauseOpen, onToggle: (e) => (pauseOpen = e.target.open)},
      h('summary', {class: 'btn btn-ghost btn-sm'}, icon('suitcase', 15), 'Away?'),
      h('div', {class: 'pause-pop'}, h('div', {class: 'eyebrow', style: 'padding:6px 8px'}, 'Vacation mode for'),
        [['1 day', 24], ['3 days', 72], ['1 week', 168], ['Until I turn it off', null]].map(([label, hours]) =>
          h('button', {class: 'menu-item', onClick: async () => { pauseOpen = false; await act('pause', {hours}); refreshStatus(); }}, label))));
    const r = s.rules || {};
    const held = r.held && Date.now() / 1000 - r.held.at < 1800 ? r.held : null;
    const rules = r.hold || r.quiet?.length || held
      ? h('a', {class: ['gm-rules', r.hold ? 'hold' : ''], href: '#/rules'}, icon(r.hold ? 'moon' : 'home', 15),
        h('span', null, [r.hold ? `Celebrations held: ${r.hold.toLowerCase().replace('limelight', 'Limelight')}` : null,
          r.quiet?.length ? `Quiet now: ${r.quiet.join(', ')}` : null,
          held && !r.hold ? `Held back a celebration at ${when(held.at)}` : null].filter(Boolean).join(' · ')),
        icon('chevron', 14))
      : null;
    // this game's (or the next one's) two teams, in their colours on the lights: change one if they look alike
    const n = s.next_game, nk = n && (s.teams.find((k) => k.endsWith(':' + n.abbr)) || s.teams[0]);
    const vs = g ? [g.team, g.opp] : n && nk ? [nk, `${nk.split(':')[0]}:${n.opp_abbr}`] : null;
    const [us, them] = vs ? vs.map(team) : [];
    const alike = vs && !away ? clash(us, them) : null;
    const colours = vs && !away ? h('div', {class: 'stack-sm'},
      h('div', {class: 'gm-colours'}, pair(us), h('b', null, us.abbr), h('span', {class: 'vs'}, 'vs'), pair(them), h('b', null, them.abbr),
        h('span', {class: 'spacer'}),
        h('button', {class: 'btn btn-ghost btn-sm', onClick: () => editColours(vs, () => drawLights(store.status))}, icon('palette', 15), 'Team colours')),
      alike ? notice(`${alike} Change one so you can tell them apart.`, 'warn') : null) : null;
    mount(lightsNow,
      h('div', {class: 'panel-head'}, h('div', {class: 'h2'}, h('div', {class: 'eyebrow', style: 'margin-bottom:6px'}, 'On the lights'),
        h('span', {class: 'now-what'}, s.playing ? eq() : h('span', {class: ['dot', (g && g.state === 'in') || s.theme_now ? 'ok' : '']}), what)),
      s.paused_until || r.vacation ? null : pause),
      h('div', {class: 'panel-body stack-sm'},
        rules,
        colours,
        bits.length ? h('div', {class: 'muted small'}, bits.join(' · ')) : h('div', {class: 'muted small'}, 'No lights picked yet. ', h('a', {href: '#/lights'}, 'Pick lights')),
        s.paused_until || r.vacation ? null : g
          ? h('div', {class: 'row-wrap', style: 'margin-top:6px'},
            h('button', {class: 'btn btn-sm', onClick: async () => { await act('mute'); refreshStatus(); }}, icon('power', 15), 'Lights off for this game'))
          : s.next_game ? h('div', {class: 'row-wrap', style: 'margin-top:6px'},
            skipping ? h('button', {class: 'btn btn-sm', onClick: async () => { await act('unmute'); refreshStatus(); }}, icon('play', 14), 'Light up this game after all')
              : h('button', {class: 'btn btn-sm', onClick: async () => { await act('skip'); refreshStatus(); }}, 'Skip next game')) : null));
  }

  // ---------------------------------------------------------------- try it
  let testsSig = '', testLeague = null;
  function drawTests(s) {
    const leagues = [...new Set(s.teams.map((k) => k.split(':')[0]))];
    if (!leagues.length) leagues.push('nfl');
    if (!leagues.includes(testLeague)) testLeague = s.game ? s.game.league : leagues[0];
    const sig = leagues.join(',') + '|' + testLeague + '|' + (s.playing || '');
    if (sig === testsSig) return;
    testsSig = sig;
    const btn = (l, kind, label) => h('button', {class: 'fx', onClick: async () => { await act('play', {league: l, kind}); refreshStatus(); }},
      icon('play', 13), h('span', {class: 'ellipsis'}, label));
    mount(tests,
      h('div', {class: 'panel-head'}, h('div', {class: 'h2'}, 'Try an effect'),
        h('button', {class: 'btn btn-sm', onClick: () => act('stop').then(refreshStatus), disabled: !s.playing}, icon('stop', 14), 'Stop')),
      h('div', {class: 'panel-body stack-sm'},
        leagues.length > 1 ? seg(leagues.map((l) => [l, leagueName(l)]), testLeague, (l) => { testLeague = l; drawTests(store.status); }, 'seg-sm seg-block') : null,
        h('div', {class: 'fx-grid'}, (s.test_buttons[testLeague] || []).map(([k, label]) => btn(testLeague, k, label)),
          btn(testLeague, 'win', 'Win'))));
  }

  // ---------------------------------------------------------------- between games
  let mic = null, themesSig = '';
  function drawThemes(s) {
    themes.hidden = !s.has_pixels;
    if (!s.has_pixels) return;
    const sig = [s.theme, s.theme_now, s.viz, !!mic, s.dancing, s.airplay].join('|');
    if (sig === themesSig) return;
    themesSig = sig;
    const pick = async (v) => { const j = await act('theme', {v}); if (j) refreshStatus(); };
    const tile = (k, name) => h('button', {class: 'theme', 'aria-pressed': String(s.theme === k), onClick: () => pick(k)},
      h('span', {class: 'theme-strip'}, (s.theme_colours?.[k] || ['#333', '#555']).map((c) => h('i', {style: {background: c}}))),
      h('span', {class: 'ellipsis'}, name));
    mount(themes,
      h('div', {class: 'panel-head'}, h('div', {class: 'h2'}, 'Between games', h('div', {class: 'hint', style: 'font-weight:420;margin-top:3px'}, s.theme_now ? `On now: ${s.theme_now}` : 'A look for the lights when no game is on. Game days take over.')),
        seg([['shuffle', 'Shuffle'], ['off', 'Off']], s.theme === 'shuffle' ? 'shuffle' : !s.theme ? 'off' : '', pick, 'seg-sm')),
      h('div', {class: 'panel-body stack'},
        h('div', {class: 'theme-grid'}, Object.entries(s.themes).map(([k, n]) => tile(k, n))),
        h('div', {class: 'divider'}),
        h('div', {class: 'stack-sm'},
          h('div', {class: 'row'}, icon('music', 16), h('b', {style: 'font-weight:600'}, 'With music'), h('span', {class: 'spacer'}),
            h('button', {class: ['btn btn-sm', mic && 'btn-primary'], onClick: () => (mic ? micStop() : micStart())}, icon('mic', 15), mic ? 'Stop listening' : 'Dance to music')),
          h('div', {class: 'row-wrap'}, Object.entries(s.visualizers).map(([k, n]) =>
            h('button', {class: 'chip', 'aria-pressed': String(s.viz === k), onClick: async () => { await act('settings', {viz: k}); themesSig = ''; refreshStatus(); }}, n))),
          h('p', {class: 'hint'}, !s.theme ? 'Pick a theme first: that’s what dances to the music.'
            : mic ? (s.dancing ? 'Dancing. Keep this page open near the speaker.' : 'Listening…')
              : s.dancing ? 'Dancing to music from AirPlay.'
                : 'Uses this device’s microphone. Only sound levels leave it, and only to your lights.'))));
  }

  async function micStart() {
    if (!window.isSecureContext || !navigator.mediaDevices) return toast('The microphone needs this page over https.', 'bad');
    let stream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({audio: {echoCancellation: false, noiseSuppression: false, autoGainControl: false}});
    } catch (e) { return toast('No microphone: ' + e.message, 'bad'); }
    const ctx = new (window.AudioContext || window.webkitAudioContext)();
    const an = ctx.createAnalyser();
    an.fftSize = 2048; an.smoothingTimeConstant = 0.5; an.minDecibels = -90; an.maxDecibels = -20;
    ctx.createMediaStreamSource(stream).connect(an);
    const freq = new Uint8Array(an.frequencyBinCount), wave = new Float32Array(an.fftSize);
    const hz = ctx.sampleRate / an.fftSize, lo = Math.max(1, Math.round(40 / hz)), hi = Math.max(lo + 1, Math.round(160 / hz));
    let avg = 0, lastBeat = 0, beat = 0, peak = 0.02, lastSend = 0, lock = null;
    const NB = 8, edges = [...Array(NB + 1)].map((_, i) => Math.max(1, Math.round(50 * Math.pow(200, i / NB) / hz)));
    const bmax = new Array(NB).fill(0.3), bmin = new Array(NB).fill(0.1);
    try { lock = await navigator.wakeLock.request('screen'); } catch (e) { /* the screen may sleep */ }
    const tick = () => {
      an.getByteFrequencyData(freq);
      let bass = 0;
      for (let i = lo; i <= hi; i++) bass += freq[i];
      bass /= (hi - lo + 1) * 255;
      an.getFloatTimeDomainData(wave);
      let rms = 0;
      for (const v of wave) rms += v * v;
      rms = Math.sqrt(rms / wave.length);
      peak = Math.max(rms, peak * 0.998, 0.005);
      const now = performance.now();
      let hit = false;
      if (bass > avg * 1.25 + 0.02 && now - lastBeat > 280) { beat++; lastBeat = now; hit = true; }
      avg = avg * 0.94 + bass * 0.06;
      const bands = [];
      for (let b = 0; b < NB; b++) {
        let v = 0;
        for (let i = edges[b]; i < Math.max(edges[b] + 1, edges[b + 1]); i++) v = Math.max(v, freq[i] || 0);
        v /= 255;
        bmax[b] = Math.max(v, bmax[b] * 0.997, bmin[b] + 0.15);
        bmin[b] = Math.min(v, bmin[b] + 0.0008);
        bands.push(Math.round(Math.max(0, Math.min(1, (v - bmin[b]) / (bmax[b] - bmin[b]))) ** 1.5 * 100) / 100);
      }
      if (hit || now - lastSend > 50) { lastSend = now; api('mic', {loud: Math.min(1, rms / peak), beat, bands}).catch(() => {}); }
    };
    mic = {stream, ctx, lock, timer: setInterval(tick, 25)};
    themesSig = ''; drawThemes(store.status);
  }
  function micStop() {
    if (!mic) return;
    clearInterval(mic.timer);
    mic.stream.getTracks().forEach((t) => t.stop());
    mic.ctx.close();
    mic.lock?.release().catch(() => {});
    mic = null;
    themesSig = ''; drawThemes(store.status);
  }
  const onHide = () => { if (document.hidden) micStop(); };
  document.addEventListener('visibilitychange', onHide);

  // ---------------------------------------------------------------- the on-screen preview string
  async function drawPreview() {
    const s = store.status;
    if (!s || !s.devices.some((d) => d.type === 'preview')) { canvas.hidden = true; return; }
    let devices;
    try { ({devices} = await api('preview')); } catch (e) { return; }
    if (!devices.length) { canvas.hidden = true; return; }
    canvas.hidden = false;
    const d = devices[0], n = d.y.length, dpr = window.devicePixelRatio || 1;
    const W = canvas.clientWidth, H = canvas.clientHeight;
    if (canvas.width !== W * dpr) { canvas.width = W * dpr; canvas.height = H * dpr; }
    const g = canvas.getContext('2d');
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, W, H);
    const pts = [];
    for (let i = 0; i < n; i++) {
      const ang = d.a[i] * 2 * Math.PI, r = (1 - d.y[i] * 0.92) * H * 0.38;
      pts.push({x: W / 2 + Math.sin(ang) * r, y: H - 16 - d.y[i] * (H - 36), z: Math.cos(ang), c: '#' + d.colors.substr(i * 6, 6)});
    }
    pts.sort((p, q) => q.z - p.z);
    for (const p of pts) {
      const front = (1 - p.z) / 2;
      g.globalAlpha = 0.35 + 0.65 * front;
      g.shadowColor = p.c; g.shadowBlur = 10; g.fillStyle = p.c;
      g.beginPath(); g.arc(p.x, p.y, 2.2 + 2 * front, 0, 7); g.fill();
    }
    g.globalAlpha = 1; g.shadowBlur = 0;
  }

  // ---------------------------------------------------------------- wiring
  function update(st) {
    const s = st.status;
    if (!s) return;
    const now = Date.now() / 1000;
    hist = (s.hist || []).map((x) => ({t: now - x[0], c: x[1], p: x[2]}));
    drawHead(s); drawBoard(s); drawAlsoOn(s); drawSync(s); drawLights(s); drawTests(s); drawThemes(s); drawRecent(s);
  }
  timers.push(setInterval(drawDelay, 250), setInterval(drawPreview, 100));
  update(store);
  return {
    update,
    destroy() { timers.forEach(clearInterval); micStop(); document.removeEventListener('visibilitychange', onHide); },
  };
}
