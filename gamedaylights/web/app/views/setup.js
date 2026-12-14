// First run, full screen: connect Home Assistant, pick lights, pick teams, say how you watch, done.
// The lights and teams steps are the real Lights and Teams views, embedded, so nothing is learned twice.

import {h, icon, mount, plural} from '../dom.js';
import {api, act, toast, DEMO} from '../api.js';
import {options, mark, plate} from '../components.js';
import {store, team, loadConfig, refreshStatus, leagueName} from '../store.js';

const STEPS = [
  {id: 'connect', label: 'Home Assistant'},
  {id: 'lights', label: 'Lights'},
  {id: 'teams', label: 'Teams'},
  {id: 'watch', label: 'Your TV'},
  {id: 'done', label: 'Ready'},
];
const SCALE = 60;   // seconds across the delay diagram

export function render(root, {params, go}) {
  let step = Math.max(0, STEPS.findIndex((s) => s.id === params[0]));
  let sub = null;           // the embedded Lights or Teams view
  let cfg = store.config;
  const top = h('header', {class: 'su-top'});
  const main = h('main', {class: 'su-main'});
  const foot = h('footer', {class: 'su-foot'});
  mount(root, top, main, foot);

  const s = () => store.status || {};
  const haOk = () => !!(s().ha?.connected && s().ha?.ok);
  const complete = () => ({connect: haOk(), lights: !!s().ha?.picked, teams: !!s().teams?.length, watch: !!cfg?.delay_preset, done: false});

  function drawTop() {
    mount(top,
      h('div', {class: 'su-brand'}, mark(28), h('span', {class: 'brand-name'}, 'Gameday', h('span', null, 'Lights'))),
      h('ol', {class: 'su-steps', 'aria-label': 'Setup steps'}, STEPS.map((x, i) => {
        const ok = i < step && complete()[x.id];   // a skipped step keeps its number
        return h('li', {class: ['su-step', ok && 'done'], 'aria-current': i === step ? 'step' : null},
          h('span', {class: 'n'}, ok ? icon('check', 12, 2.6) : i + 1), h('span', {class: 'l'}, x.label));
      })),
      h('div', {class: 'su-exit'}, s().setup_done || DEMO ? h('a', {class: 'btn btn-ghost btn-sm', href: '#/game'}, 'Close') : null));
  }

  function drawFoot({next = 'Continue', canSkip = false, hint = '', onNext} = {}) {
    const last = step === STEPS.length - 1;
    mount(foot, h('div', {class: 'su-foot-in'},
      step > 0 ? h('button', {class: 'btn btn-ghost', onClick: () => goStep(step - 1)}, icon('chevLeft', 16), 'Back') : h('span'),
      h('span', {class: 'spacer'}),
      hint ? h('span', {class: 'faint small su-foot-hint'}, hint) : null,
      canSkip ? h('button', {class: 'btn btn-ghost', onClick: () => goStep(step + 1)}, 'Skip for now') : null,
      h('button', {class: ['btn', 'btn-primary', last && 'btn-lg'], onClick: onNext || (() => goStep(step + 1))}, next, last ? null : icon('arrowRight', 16))));
  }

  function goStep(i) { go('setup/' + STEPS[Math.max(0, Math.min(STEPS.length - 1, i))].id); }

  function head(title, text) {
    return h('div', {class: 'su-head'},
      h('div', {class: 'eyebrow'}, `Step ${step + 1} of ${STEPS.length}`),
      h('h1', {class: 'h1'}, title),
      text ? h('p', {class: 'prose'}, text) : null);
  }

  async function draw() {
    sub?.destroy?.(); sub = null;
    if (!cfg) cfg = await loadConfig().catch(() => null);
    drawTop();
    const narrow = ['connect', 'watch', 'done'].includes(STEPS[step].id);
    main.className = narrow ? 'su-main narrow' : 'su-main';
    foot.className = narrow ? 'su-foot narrow' : 'su-foot';
    ({connect, lights, teams, watch, done})[STEPS[step].id]();
    window.scrollTo(0, 0);
  }

  // ---------------------------------------------------------------- 1. connect
  function connect() {
    const feature = (ic, title, text) => h('div', {class: 'su-feature'}, h('span', {class: 'su-feature-icon'}, icon(ic, 18)), h('b', null, title), h('p', null, text));
    const ha = (cfg?.devices || []).find((d) => d.type === 'homeassistant');
    let card;
    connect.wasOk = haOk();
    if (haOk()) {
      card = h('div', {class: 'su-card ok'}, h('span', {class: 'su-card-icon'}, icon('check', 18, 2.4)),
        h('div', null, h('b', null, 'Connected to Home Assistant'),
          h('p', {class: 'hint'}, s().ha.in_addon ? 'Running as an add-on, so there’s nothing to set up.' : `At ${s().ha.host}.`)));
    } else if (ha && ha.paired) {
      card = h('div', {class: 'su-card bad'}, h('span', {class: 'su-card-icon'}, icon('alert', 18)),
        h('div', null, h('b', null, 'Home Assistant isn’t answering'), h('p', {class: 'hint'}, s().ha?.error || 'Check that it’s running, then try again.')),
        h('button', {class: 'btn btn-sm', onClick: () => refreshStatus().then(draw)}, icon('refresh', 14), 'Try again'));
    } else {
      const addr = h('input', {class: 'input', type: 'url', placeholder: 'http://homeassistant.local:8123', value: ha?.host || '', spellcheck: false, 'aria-label': 'Home Assistant address'});
      const tok = h('input', {class: 'input mono', type: 'password', placeholder: 'Long-lived access token', autocomplete: 'off', 'aria-label': 'Access token'});
      card = h('form', {class: 'su-card', onSubmit: async (e) => {
        e.preventDefault();
        if (!addr.value.trim()) return addr.focus();
        if (!tok.value.trim()) return tok.focus();
        try {
          let d = ha;
          if (!d || d.host !== addr.value.trim()) d = (await api('devices/add', {type: 'homeassistant', host: addr.value.trim(), name: 'Home Assistant'})).device;
          await api('devices/token', {id: d.id, token: tok.value.trim()});
          cfg = await loadConfig(); await refreshStatus();
          toast('Connected to Home Assistant', 'ok');
          draw();
        } catch (x) { toast(x.message, 'bad'); }
      }},
      h('span', {class: 'su-card-icon'}, icon('home', 18)),
      h('div', {class: 'stack-sm', style: 'flex:1'},
        h('b', null, 'Connect Home Assistant'),
        h('p', {class: 'hint'}, 'Its address, and a long-lived access token: in Home Assistant, open your profile, then Security, and create one.'),
        addr, tok,
        h('div', null, h('button', {class: 'btn btn-primary', type: 'submit'}, 'Connect'))));
    }
    mount(main,
      head('Your lights, in your team’s colours', 'GamedayLights watches the score and puts on a show when your team scores: timed to your TV, so the lights never spoil a play.'),
      h('div', {class: 'su-features'},
        feature('palette', 'Team colours', 'The lights you pick take on your team’s colours on game day.'),
        feature('tv', 'In time with your TV', 'Scores reach the lights as they reach your screen, never before.'),
        feature('zap', 'A show for every score', 'Touchdowns, goals and wins each get their own effect. Then everything goes back the way it was.')),
      card);
    drawFoot({canSkip: !haOk(), next: haOk() ? 'Pick lights' : 'Continue', onNext: haOk() ? null : () => toast('Connect Home Assistant first, or skip for now.')});
  }

  // ---------------------------------------------------------------- 2. lights
  async function lights() {
    const box = h('div');
    mount(main, head('Pick the lights GamedayLights can use', 'Ticking a light doesn’t change it. What each one does is up to you, later, on the Celebrations page, and you can change these picks any time in Lights.'), box);
    if (!haOk()) {
      mount(box, h('div', {class: 'su-card'}, h('span', {class: 'su-card-icon'}, icon('link', 18)),
        h('div', null, h('b', null, 'Home Assistant isn’t connected'), h('p', {class: 'hint'}, 'The lights come from Home Assistant. Go back a step to connect it, or skip and pick them later.'))));
    } else {
      const mod = await import('./lights.js');
      if (STEPS[step].id !== 'lights') return;
      sub = mod.render(box, {embedded: true});
    }
    const footFor = () => {
      const n = s().ha?.picked || 0;
      drawFoot({canSkip: !n, next: n ? `Continue with ${plural(n, 'light')}` : 'Continue', hint: n ? '' : 'You can pick them later, in Lights.'});
    };
    footFor();
    lights.foot = footFor;
  }

  // ---------------------------------------------------------------- 3. teams
  async function teams() {
    const box = h('div');
    mount(main, head('Who do you follow?', 'Pick a team or several, in any league ESPN covers. The lights follow the one at the top when two play at once.'), box);
    const mod = await import('./teams.js');
    if (STEPS[step].id !== 'teams') return;
    sub = mod.render(box, {embedded: true});
    const footFor = () => {
      const n = s().teams?.length || 0;
      drawFoot({canSkip: !n, hint: n ? plural(n, 'team') : 'Pick at least one team.', onNext: n ? null : () => toast('Pick a team first, or skip for now.')});
    };
    footFor();
    teams.foot = footFor;
  }

  // ---------------------------------------------------------------- 4. how you watch
  function watch() {
    const presets = cfg?.presets || {};
    let cur = cfg?.delay_preset || 'livetv';
    const diagram = h('div', {class: 'su-delay'});
    const drawDiagram = () => {
      const tv = presets[cur]?.delay ?? 35;
      const espn = Math.min(8, tv - 1);
      const at = (sec) => `${(sec / SCALE) * 100}%`;
      mount(diagram,
        h('div', {class: 'su-delay-track'},
          h('div', {class: 'su-delay-fill', style: {width: at(tv)}}),
          h('div', {class: 'su-mark start', style: {left: '0%'}}, h('i'), h('span', null, h('b', null, 'The play'), h('em', null, 'in the stadium'))),
          h('div', {class: 'su-mark espn', style: {left: at(espn)}}, h('i'), h('span', null, h('b', null, 'ESPN has it'), h('em', null, `about ${espn} s`))),
          h('div', {class: 'su-mark tv', style: {left: at(tv)}}, h('i', null, icon('bulb', 13, 2)), h('span', null, h('b', null, 'Your TV, and the lights'), h('em', null, `${tv} s later`)))),
        h('div', {class: 'su-delay-ticks'}, Array.from({length: SCALE / 10 + 1}, (_, i) => h('span', {style: {left: at(i * 10)}}, `${i * 10}s`))));
    };
    drawDiagram();
    mount(main,
      head('How do you watch?', 'TV is a few seconds behind the stadium, streaming more. The lights wait for your picture, so pick the closest. On game day a few Snap! taps set it to the second.'),
      diagram,
      options(Object.entries(presets).map(([k, p]) => {
        const [title, rest] = p.label.split(' (');
        const hint = rest ? rest.replace(/\)$/, '').replace(/ \.\.\.$/, ', and others') : null;
        return {value: k, title, hint: hint && hint[0].toUpperCase() + hint.slice(1), aside: h('span', {class: 'st-delay num'}, p.delay, h('small', null, ' s'))};
      }), cur, async (v) => {
        cur = v; drawDiagram();
        try { await api('settings', {delay_preset: v}); cfg.delay_preset = v; } catch (e) { toast(e.message, 'bad'); }
      }));
    if (!cfg?.delay_preset) api('settings', {delay_preset: cur}).then(() => { if (cfg) cfg.delay_preset = cur; }).catch(() => {});
    drawFoot();
  }

  // ---------------------------------------------------------------- 5. done
  function done() {
    const st = s();
    const keys = st.teams || [];
    const preset = (cfg?.presets || {})[cfg?.delay_preset];
    const lg = keys[0]?.split(':')[0];
    const tryIt = lg && (st.test_buttons?.[lg] || [])[0];
    const line = (ok, title, detail, extra) => h('div', {class: 'su-sum'},
      h('span', {class: ['su-sum-icon', ok ? 'ok' : '']}, icon(ok ? 'check' : 'minus', 14, 2.4)),
      h('div', {class: 'su-sum-text'}, h('b', null, title), detail ? h('span', {class: 'hint'}, detail) : null), extra || null);
    mount(main,
      head('You’re set for game day', 'Lights come on by themselves when a game starts. Open the Game page during a game to fine-tune the timing.'),
      h('div', {class: 'su-summary panel'},
        line(haOk(), haOk() ? 'Home Assistant connected' : 'Home Assistant not connected', haOk() ? null : 'Connect it in Settings, under Connections.'),
        line(!!st.ha?.picked, st.ha?.picked ? `${plural(st.ha.picked, 'light')} picked` : 'No lights picked yet',
          st.ha?.picked ? 'Say what each one does on the Celebrations page, under Lights.' : 'Pick them any time, in Lights.'),
        line(!!keys.length, keys.length ? plural(keys.length, 'team') : 'No teams yet', keys.length ? keys.map((k) => team(k).name).join(', ') : 'Add them in Teams.',
          keys.length ? h('div', {class: 'su-plates'}, keys.slice(0, 5).map((k) => plate(team(k), 30))) : null),
        line(!!preset, preset ? `${preset.label.split(' (')[0]}, ${preset.delay} s behind` : 'TV delay not set', 'Snap! taps on game day fine-tune it.')),
      tryIt ? h('div', {class: 'su-try'},
        h('div', null, h('b', null, 'See it now'), h('p', {class: 'hint'}, `Play a ${tryIt[1].toLowerCase()} for ${leagueName(lg)} on your lights.`)),
        h('button', {class: 'btn', onClick: () => act('play', {league: lg, kind: tryIt[0]})}, icon('play', 15), tryIt[1])) : null);
    drawFoot({next: 'Go to game day', onNext: finish});
  }

  async function finish() {
    try {
      await api('settings', {setup_done: true});
      await refreshStatus();
      go('game');
    } catch (e) { toast(e.message, 'bad'); }
  }

  draw();

  return {
    params(p) {
      const i = STEPS.findIndex((x) => x.id === p[0]);
      step = Math.max(0, i);
      draw();
      return true;
    },
    update() {
      const id = STEPS[step].id;
      if (id === 'lights') lights.foot?.();
      if (id === 'teams') teams.foot?.();
      if (id === 'connect' && haOk() !== connect.wasOk) { connect.wasOk = haOk(); draw(); }
    },
    destroy() { sub?.destroy?.(); },
  };
}
