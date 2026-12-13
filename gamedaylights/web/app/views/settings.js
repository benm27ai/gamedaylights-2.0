// Settings: how you watch (TV delay), game-day timing, sounds and speakers, connections (Home Assistant,
// Twinkly, the on-screen preview) and about. One page with a section index; #/settings/<section> jumps there.

import {h, icon, mount, plural} from '../dom.js';
import {api, act, toast, DEMO} from '../api.js';
import {setting, toggle, stepper, options, empty, notice, check} from '../components.js';
import {store, team, loadConfig, refreshStatus} from '../store.js';

const SECTIONS = [
  ['watching', 'TV & timing', 'tv'],
  ['sounds', 'Sounds', 'speaker'],
  ['connections', 'Connections', 'plug'],
  ['about', 'About', 'info'],
];
const TYPE_NAMES = {homeassistant: 'Home Assistant', twinkly: 'Twinkly', sonos: 'Sonos speaker', preview: 'On-screen preview'};
const REPO = 'https://github.com/benm27ai/gamedaylights-2.0';
const UPSTREAM = 'https://github.com/roundmango/gamedaylights';

/** A range input with its value shown beside it. */
function slider(value, min, max, onChange, fmt = (v) => v, label = '') {
  const out = h('output', {class: 'num'}, fmt(value));
  const paint = (v) => { input.style.setProperty('--p', ((v - min) / (max - min)) * 100 + '%'); out.textContent = fmt(v); };
  const input = h('input', {type: 'range', class: 'range', min, max, value, 'aria-label': label,
    onInput: (e) => paint(+e.target.value), onChange: (e) => onChange(+e.target.value)});
  paint(value);
  return h('div', {class: 'st-slider'}, input, out);
}

export function render(root, {params}) {
  let cfg = store.config;
  let snd = null;                 // /api/sounds
  let speakers = null;            // Home Assistant media players
  let scan = {running: false, found: [], at: 0};
  const sec = Object.fromEntries(SECTIONS.map(([id]) => [id, h('section', {class: 'st-section', id: 'st-' + id})]));
  const nav = h('nav', {class: 'st-nav', 'aria-label': 'Settings sections'});
  mount(root, h('div', {class: 'page settings-page'},
    h('div', {class: 'page-head'}, h('div', {class: 'titles'},
      h('div', {class: 'eyebrow'}, 'GamedayLights'), h('h1', {class: 'h1'}, 'Settings'))),
    h('div', {class: 'st-layout'}, nav, h('div', {class: 'st-body'}, Object.values(sec)))));

  const ha = () => (cfg.devices || []).find((d) => d.type === 'homeassistant');
  const devStatus = (id) => (store.status?.devices || []).find((d) => d.id === id);
  const reload = async () => { cfg = await loadConfig(); };
  async function updateDevice(id, fields, quiet) {
    try {
      await api('devices/update', {id, ...fields});
      const d = cfg.devices.find((x) => x.id === id);
      if (d) Object.assign(d, fields);
      if (!quiet) toast('Saved');
    } catch (e) { toast(e.message, 'bad'); }
  }
  async function saveSettings(fields, msg) {
    Object.assign(cfg, fields);
    try { await api('settings', fields); if (msg) toast(msg); } catch (e) { toast(e.message, 'bad'); }
  }

  // ---------------------------------------------------------------- section index
  function drawNav(active) {
    if (nav.dataset.active === active) return;
    nav.dataset.active = active;
    mount(nav, SECTIONS.map(([id, label, ic]) => h('a', {href: '#/settings/' + id, class: 'st-link', 'aria-current': id === active ? 'true' : null,
      onClick: (e) => { e.preventDefault(); history.replaceState(null, '', '#/settings/' + id); jump(id); }}, icon(ic, 16), label)));
    const cur = nav.querySelector('[aria-current]');
    if (cur && nav.scrollWidth > nav.clientWidth) nav.scrollTo({left: cur.offsetLeft - 16, behavior: 'smooth'});   // the chip row on narrow screens
  }
  function jump(id, instant) {
    const el = sec[id];
    if (!el) return;
    drawNav(id);
    el.scrollIntoView({behavior: instant ? 'auto' : 'smooth', block: 'start'});
  }
  let moved = false;   // the user scrolled themselves
  const onMove = () => { moved = true; };
  addEventListener('wheel', onMove, {passive: true, once: true});
  addEventListener('touchmove', onMove, {passive: true, once: true});
  const spy = new IntersectionObserver((entries) => {
    const vis = entries.filter((e) => e.isIntersecting).sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top)[0];
    if (vis) drawNav(vis.target.id.slice(3));
  }, {rootMargin: '-10% 0px -70% 0px'});

  // ---------------------------------------------------------------- TV & timing
  function drawWatching() {
    const presets = cfg.presets || {};
    const d = cfg.delay || {};
    const own = cfg.teams.filter((k) => d[k] !== undefined);
    mount(sec.watching,
      h('div', {class: 'st-title'}, h('h2', {class: 'h2'}, 'TV & timing'),
        h('p', {class: 'hint'}, 'Scores reach ESPN before they reach your TV. The lights wait for your screen, never spoil it.')),
      h('div', {class: 'panel'},
        h('div', {class: 'panel-head'}, h('div', {class: 'h3'}, 'How you watch')),
        h('div', {class: 'panel-body stack-sm'},
          options(Object.entries(presets).map(([k, p]) => {
            const [title, rest] = p.label.split(' (');
            const hint = rest ? rest.replace(/\)$/, '').replace(/ \.\.\.$/, ', and others') : null;
            return {value: k, title, hint: hint && hint[0].toUpperCase() + hint.slice(1),
              aside: h('span', {class: 'st-delay num'}, p.delay, h('small', null, ' s'))};
          }), cfg.delay_preset, (v) => {
            saveSettings({delay_preset: v}, `TV delay set to ${presets[v].delay} s. A few Snap! taps fine-tune it.`).then(reload).then(drawWatching);
          }),
          h('div', {class: 'st-note'},
            icon('info', 15),
            h('span', null, `Right now: ${Math.round(d.default ?? 40)} s`,
              own.length ? `, with ${own.map((k) => `${team(k).abbr} ${Math.round(d[k])} s`).join(', ')} from your taps.` : '.',
              ' Changing this starts the taps over, except for teams you watch another way.')))),
      h('div', {class: 'panel'},
        h('div', {class: 'panel-head'}, h('div', {class: 'h3'}, 'Game day')),
        h('div', {class: 'panel-body'},
          setting('Lights on before kickoff', 'Team colours come on this long before the game starts.',
            stepper(cfg.pregame_minutes, (s) => {
              const v = Math.max(0, Math.min(240, cfg.pregame_minutes + s * 15));
              saveSettings({pregame_minutes: v}); drawWatching();
            }, (v) => (v ? `${v} min` : 'At kickoff'), ['Later', 'Earlier'])),
          setting('After a win', 'How long the lights stay in team colours once your team wins.',
            stepper(cfg.after_win_hours, (s) => {
              const v = Math.max(0, Math.min(12, cfg.after_win_hours + s));
              saveSettings({after_win_hours: v}); drawWatching();
            }, (v) => (v ? `${v} h` : 'Just the show'), ['Shorter', 'Longer'])),
          setting('Theme shuffle', 'Between games, how often a shuffled theme changes.',
            stepper(cfg.shuffle_minutes, (s) => {
              const v = Math.max(1, Math.min(60, cfg.shuffle_minutes + s * (cfg.shuffle_minutes + s > 5 ? 5 : 1)));
              saveSettings({shuffle_minutes: v}); drawWatching();
            }, (v) => `${v} min`)))));
  }

  // ---------------------------------------------------------------- sounds
  async function loadSounds() {
    try { snd = await api('sounds'); } catch (e) { snd = null; }
    const d = ha();
    if (d?.paired) {
      try { speakers = (await api('speakers?id=' + encodeURIComponent(d.id))).speakers; } catch (e) { speakers = []; }
    }
    drawSounds();
  }

  function drawSounds() {
    const sc = cfg.sound || {};
    const d = ha();
    const sonos = cfg.devices.filter((x) => x.type === 'sonos');
    const picked = new Set(d?.speakers || []);
    const hasSpeaker = picked.size || sonos.length;
    const ref = (k) => (sc.sounds || {})[k] || snd?.categories[k]?.default || 'none';
    const choices = (cur, extra = []) => [...extra,
      ...Object.entries(snd?.builtin || {}).map(([k, l]) => [k, l]),
      ...(snd?.custom || []).map((n) => ['custom/' + n, n.replace(/\.[^.]+$/, '')]),
      ['none', 'No sound']].map(([v, l]) => h('option', {value: v, selected: v === cur}, l));
    const play = (r) => h('button', {class: 'btn btn-ghost btn-icon btn-sm', 'aria-label': 'Play it', title: 'Play it on your speakers', disabled: !hasSpeaker,
      onClick: (e) => { const v = r(); if (v && v !== 'none') act('sound/test', {ref: v}); }}, icon('play', 15));
    const pick = (label, cur, save, extra) => {
      const sel = h('select', {class: 'select', 'aria-label': label, onChange: (e) => save(e.target.value)}, choices(cur, extra));
      return h('div', {class: 'st-sound'}, h('span', {class: 'st-sound-label'}, label), sel, play(() => sel.value));
    };

    // speakers
    let spk;
    if (!d?.paired && !sonos.length) {
      spk = h('div', {class: 'panel-body'}, empty('speaker', 'No speakers yet', 'Connect Home Assistant and its speakers show up here.',
        h('a', {class: 'btn', href: '#/settings/connections', onClick: (e) => { e.preventDefault(); jump('connections'); }}, 'Open connections')));
    } else {
      const rows = [];
      if (speakers === null && d?.paired) rows.push(h('div', {class: 'list-row'}, h('div', {class: 'skel', style: 'height:14px;width:40%'})));
      let room = null;
      for (const s of speakers || []) {
        if (s.room !== room) { room = s.room; rows.push(h('div', {class: 'st-group eyebrow'}, room || 'No room')); }
        rows.push(h('label', {class: 'list-row st-spk'},
          check(picked.has(s.id), () => {
            picked.has(s.id) ? picked.delete(s.id) : picked.add(s.id);
            updateDevice(d.id, {speakers: [...picked]}, true).then(drawSounds);
          }, s.name),
          h('span', {class: 'st-spk-name'}, h('span', {class: 'ellipsis'}, s.name), h('span', {class: 'mono faint xs ellipsis'}, s.id)),
          s.announce ? h('span', {class: 'badge', title: 'Plays the sound over whatever is on, then carries on'}, 'Plays over the TV')
            : h('span', {class: 'badge outline', title: 'Stops what is playing to play the sound'}, 'Stops what’s on')));
      }
      for (const x of sonos) rows.push(h('div', {class: 'list-row st-spk'}, icon('speaker', 16), h('span', {class: 'st-spk-name'}, x.name || 'Sonos', h('span', {class: 'mono faint xs'}, x.host)), h('span', {class: 'badge'}, 'Sonos')));
      if (speakers && !speakers.length && !sonos.length) rows.push(h('div', {class: 'list-row faint small'}, 'Home Assistant has no speakers (media players).'));
      spk = h('div', null, h('div', {class: 'list st-spk-list'}, rows),
        d?.paired ? h('div', {class: 'panel-body'}, setting('Volume', 'For the sounds, not what’s already playing.',
          slider(d.volume ?? 40, 5, 100, (v) => updateDevice(d.id, {volume: v}, true), (v) => `${v}%`, 'Sound volume'))) : null);
    }

    const ipHost = /^\d+\.\d+\.\d+\.\d+$/.test(location.hostname);
    const url = h('input', {class: 'input', type: 'url', value: sc.url || '', placeholder: ipHost ? location.origin : 'http://192.168.1.20:8471', spellcheck: false,
      onChange: async (e) => { sc.url = e.target.value.trim().replace(/\/$/, ''); await api('sound', {url: sc.url}).catch((x) => toast(x.message, 'bad')); toast('Saved'); }});
    const file = h('input', {type: 'file', accept: 'audio/*', hidden: true, onChange: async (e) => {
      const f = e.target.files[0];
      if (!f) return;
      if (DEMO) return toast('Uploads are off in the demo.');
      try {
        const r = await fetch('api/sound/upload?name=' + encodeURIComponent(f.name), {method: 'POST', body: f});
        const j = await r.json();
        if (!r.ok) throw new Error(j.error || r.statusText);
        toast(`Added ${f.name}`, 'ok');
        loadSounds();
      } catch (x) { toast(`Couldn’t add it: ${x.message}`, 'bad'); }
      e.target.value = '';
    }});
    const teamRef = (k, c) => ((sc.team || {})[k] || {})[c] || '';
    const saveTeam = (k, c) => (v) => {
      const tm = {...(sc.team || {})};
      tm[k] = {...(tm[k] || {})};
      if (v) tm[k][c] = v; else delete tm[k][c];
      sc.team = tm;
      api('sound', {team: tm}).catch((x) => toast(x.message, 'bad'));
    };

    mount(sec.sounds,
      h('div', {class: 'st-title'}, h('h2', {class: 'h2'}, 'Sounds'),
        h('p', {class: 'hint'}, 'A goal horn, a whistle, a fanfare: played on your speakers at the same moment as the lights.')),
      h('div', {class: 'panel'},
        h('div', {class: 'panel-body'},
          setting('Play sounds', hasSpeaker ? 'With the lights, on the speakers below.' : 'Pick a speaker first.',
            toggle(sc.on, (v) => { sc.on = v; api('sound', {on: v}).catch((x) => toast(x.message, 'bad')); drawSounds(); })))),
      h('div', {class: 'panel'},
        h('div', {class: 'panel-head'}, h('div', {class: 'h3'}, 'Speakers'), d?.paired ? h('span', {class: 'faint small'}, plural(picked.size, 'picked', 'picked')) : null),
        spk),
      h('div', {class: ['panel', !sc.on && 'st-dim']},
        h('div', {class: 'panel-head'}, h('div', {class: 'h3'}, 'What plays when'),
          h('button', {class: 'btn btn-sm', onClick: () => file.click()}, icon('upload', 15), 'Add your own'), file),
        h('div', {class: 'panel-body'},
          !snd ? h('div', {class: 'skel', style: 'height:120px'})
            : h('div', {class: 'st-sounds'}, Object.entries(snd.categories).map(([k, c]) => pick(c.label.split(' (')[0], ref(k), (v) => {
              sc.sounds = {...(sc.sounds || {}), [k]: v};
              api('sound', {sounds: sc.sounds}).catch((x) => toast(x.message, 'bad'));
            }))),
          snd?.custom.length ? h('div', {class: 'st-customs'},
            h('div', {class: 'eyebrow'}, 'Yours'),
            snd.custom.map((n) => h('div', {class: 'st-custom'}, icon('music', 15), h('span', {class: 'ellipsis'}, n),
              h('button', {class: 'btn btn-ghost btn-icon btn-sm', 'aria-label': `Delete ${n}`, onClick: async () => {
                if (!confirm(`Delete ${n}?`)) return;
                await act('sound/delete', {name: n}); loadSounds();
              }}, icon('trash', 15))))) : null,
          cfg.teams.length && snd ? h('div', {class: 'st-customs'},
            h('div', {class: 'eyebrow'}, 'Per team'),
            h('p', {class: 'hint', style: 'margin:0 0 6px'}, 'Your team’s own goal horn or fight song, in place of the one above.'),
            h('div', {class: 'st-sounds'}, cfg.teams.flatMap((k) => [['big', 'big scores'], ['win', 'wins']].map(([c, l]) =>
              pick(`${team(k).short || team(k).name}, ${l}`, teamRef(k, c), saveTeam(k, c), [['', 'Same as above']]))))) : null)),
      h('div', {class: 'panel'},
        h('div', {class: 'panel-body'},
          h('div', {class: 'field'},
            h('label', {class: 'label'}, 'This app’s address, for speakers'),
            url,
            h('span', {class: 'hint'}, 'Speakers fetch the sound from here, so it needs your server’s network address (not “localhost”).')))));
  }

  // ---------------------------------------------------------------- connections
  function drawConnections() {
    const s = store.status?.ha || {};
    const d = ha();
    let haBody;
    if (d && d.paired) {
      const st = devStatus(d.id);
      const ok = st ? st.ok : s.ok;
      haBody = h('div', {class: 'st-conn'},
        h('div', {class: ['st-conn-icon', ok ? 'ok' : 'bad']}, icon('home', 20)),
        h('div', {class: 'st-conn-text'},
          h('b', null, ok ? 'Connected' : 'Not answering'),
          h('span', {class: 'hint'}, s.in_addon && d.host === 'supervisor' ? 'Through the add-on: nothing to set up.' : h('span', {class: 'mono'}, d.host),
            ok ? '' : ` · ${st?.error || s.error || 'check that Home Assistant is running'}`),
          h('span', {class: 'hint'}, `${plural(s.picked || 0, 'light')} picked · ${s.team || 0} team colours, ${s.flash || 0} flash`)),
        h('div', {class: 'row-wrap'},
          h('a', {class: 'btn btn-sm', href: '#/lights'}, icon('bulb', 15), 'Pick lights'),
          d.host !== 'supervisor' ? h('button', {class: 'btn btn-ghost btn-sm', onClick: () => tokenForm(d)}, 'New token') : null));
    } else if (d) {
      haBody = tokenBody(d);
    } else {
      const addr = h('input', {class: 'input', type: 'url', placeholder: 'http://homeassistant.local:8123', spellcheck: false, 'aria-label': 'Home Assistant address'});
      haBody = h('form', {class: 'stack-sm', onSubmit: async (e) => {
        e.preventDefault();
        const host = addr.value.trim();
        if (!host) return addr.focus();
        try {
          await api('devices/add', {type: 'homeassistant', host, name: 'Home Assistant'});
          await reload(); drawConnections();
        } catch (x) { toast(x.message, 'bad'); }
      }},
      h('p', {class: 'hint', style: 'margin:0'}, 'Running as a Home Assistant add-on connects by itself. Otherwise, give its address:'),
      h('div', {class: 'row'}, addr, h('button', {class: 'btn btn-primary', type: 'submit'}, 'Connect')));
    }

    const others = cfg.devices.filter((x) => x.type !== 'homeassistant');
    const known = new Set(cfg.devices.map((x) => x.host));
    const found = scan.found.filter((f) => !known.has(f.host) && f.type !== 'homeassistant');
    const manual = h('input', {class: 'input', placeholder: '192.168.1.48', spellcheck: false, 'aria-label': 'Device address'});
    mount(sec.connections,
      h('div', {class: 'st-title'}, h('h2', {class: 'h2'}, 'Connections'),
        h('p', {class: 'hint'}, 'Home Assistant runs the lights. Twinkly lights connect directly, for effects that run pixel by pixel.')),
      h('div', {class: 'panel'},
        h('div', {class: 'panel-head'}, h('div', {class: 'h3'}, 'Home Assistant')),
        h('div', {class: 'panel-body'}, haBody)),
      h('div', {class: 'panel'},
        h('div', {class: 'panel-head'}, h('div', {class: 'h3'}, 'Pixel lights and speakers'),
          h('button', {class: 'btn btn-sm', disabled: scan.running, onClick: runScan}, scan.running ? h('span', {class: 'spin'}) : icon('wifi', 15), scan.running ? 'Looking…' : 'Find on my network')),
        others.length ? h('div', {class: 'list st-devs'}, others.map(deviceRow)) : null,
        found.length ? h('div', {class: 'st-found'},
          h('div', {class: 'eyebrow'}, 'Found on your network'),
          found.map((f) => h('div', {class: 'st-found-row'}, icon(f.type === 'sonos' ? 'speaker' : 'tree', 16),
            h('span', {class: 'ellipsis'}, f.name || TYPE_NAMES[f.type]), h('span', {class: 'mono faint xs'}, f.host), h('span', {class: 'spacer'}),
            h('button', {class: 'btn btn-sm btn-primary', onClick: () => addDevice(f)}, icon('plus', 14), 'Add')))) : null,
        !others.length && !found.length ? h('div', {class: 'panel-body'}, h('p', {class: 'hint', style: 'margin:0'},
          scan.at && !scan.running ? 'Nothing new turned up. Is it on the same network? You can also add it by its address.' : 'None yet. Find them on your network, or add one by its address.')) : null,
        h('form', {class: 'panel-body st-manual', onSubmit: async (e) => {
          e.preventDefault();
          const host = manual.value.trim();
          if (!host) return manual.focus();
          try {
            const {device} = await api('probe', {host});
            await addDevice({type: device.type, host: device.host || host, name: device.name});
          } catch (x) { toast(x.message, 'bad'); }
        }}, manual, h('button', {class: 'btn', type: 'submit'}, 'Add by address')),
        !cfg.devices.some((x) => x.type === 'preview') ? h('div', {class: 'panel-body st-manual'},
          h('span', {class: 'hint', style: 'flex:1'}, 'No pixel lights? A preview string on the Game page shows the effects.'),
          h('button', {class: 'btn btn-ghost btn-sm', onClick: () => addDevice({type: 'preview'})}, icon('plus', 14), 'Add a preview')) : null));
  }

  function tokenBody(d) {
    const tok = h('input', {class: 'input mono', type: 'password', placeholder: 'Long-lived access token', autocomplete: 'off', 'aria-label': 'Access token'});
    return h('form', {class: 'stack-sm', onSubmit: async (e) => {
      e.preventDefault();
      if (!tok.value.trim()) return tok.focus();
      try {
        await api('devices/token', {id: d.id, token: tok.value.trim()});
        toast('Connected to Home Assistant', 'ok');
        await reload(); await refreshStatus(); drawConnections();
      } catch (x) { toast(x.message, 'bad'); }
    }},
    h('p', {class: 'hint', style: 'margin:0'}, 'In Home Assistant (', h('span', {class: 'mono'}, d.host), '), open your profile, then Security, and create a long-lived access token. Paste it here.'),
    h('div', {class: 'row'}, tok, h('button', {class: 'btn btn-primary', type: 'submit'}, 'Connect')),
    h('button', {class: 'btn btn-ghost btn-sm', type: 'button', style: 'align-self:flex-start', onClick: () => removeDevice(d)}, 'Use another address'));
  }
  function tokenForm(d) {
    d.paired = false;
    drawConnections();
  }

  function deviceRow(d) {
    const st = devStatus(d.id);
    const pixels = d.type === 'twinkly' || d.type === 'preview';
    const lay = d.layout || {};
    const name = d.name || st?.name || TYPE_NAMES[d.type];
    return h('div', {class: 'st-dev'},
      h('div', {class: 'st-dev-head'},
        h('span', {class: ['dot', !st ? '' : st.ok ? 'ok' : 'bad']}),
        h('div', {class: 'st-dev-text'},
          h('b', {class: 'ellipsis'}, name),
          h('span', {class: 'faint xs'}, [TYPE_NAMES[d.type], d.host, st?.leds ? `${st.leds} LEDs` : null, st && !st.ok ? (st.error || 'not answering') : null].filter(Boolean).join(' · '))),
        toggle(d.enabled !== false, (v) => updateDevice(d.id, {enabled: v}, true).then(() => toast(v ? `${name} on` : `${name} off for now`))),
        d.type !== 'sonos' ? h('button', {class: 'btn btn-ghost btn-sm', onClick: () => act('devices/test', {id: d.id})}, icon('zap', 14), 'Test')
          : h('button', {class: 'btn btn-ghost btn-sm', onClick: () => act('sound/test', {ref: 'horn', speaker: d.id})}, icon('play', 14), 'Test'),
        h('button', {class: 'btn btn-ghost btn-icon btn-sm', 'aria-label': `Remove ${name}`, onClick: () => removeDevice(d)}, icon('trash', 15))),
      pixels ? h('div', {class: 'st-dev-body'},
        setting('Brightness', null, slider(Math.round((d.brightness ?? 1) * 100), 10, 100, (v) => updateDevice(d.id, {brightness: v / 100}, true), (v) => `${v}%`, `${name} brightness`)),
        d.type === 'twinkly' ? setting('Shape', lay.override ? null : 'From the Twinkly app’s mapping.',
          h('select', {class: 'select', 'aria-label': `${name} shape`, onChange: (e) => {
            const v = e.target.value;
            const l = {reverse: !!lay.reverse};
            if (v !== 'mapped') l.override = true;
            if (v === 'strip') l.turns = 1;
            updateDevice(d.id, {layout: l}, true).then(drawConnections);
          }},
          h('option', {value: 'mapped', selected: !lay.override}, 'As mapped in the Twinkly app'),
          h('option', {value: 'strip', selected: lay.override && lay.turns === 1}, 'A straight strip'),
          h('option', {value: 'tree', selected: lay.override && lay.turns !== 1}, 'Wound round a tree'))) : null) : null,
      d.type === 'sonos' ? h('div', {class: 'st-dev-body'}, setting('Volume', null,
        slider(d.volume ?? 40, 5, 100, (v) => updateDevice(d.id, {volume: v}, true), (v) => `${v}%`, `${name} volume`))) : null);
  }

  async function addDevice(f) {
    try {
      const {device} = await api('devices/add', f);
      toast(`Added ${device.name || TYPE_NAMES[device.type]}`, 'ok');
      await reload(); await refreshStatus(); drawConnections();
    } catch (x) { toast(x.message, 'bad'); }
  }
  async function removeDevice(d) {
    const name = d.name || TYPE_NAMES[d.type];
    if (!confirm(`Remove ${name}?`)) return;
    try {
      await api('devices/remove', {id: d.id});
      await reload(); await refreshStatus(); drawConnections(); drawSounds();
    } catch (x) { toast(x.message, 'bad'); }
  }
  async function runScan() {
    try { await api('scan', {}); } catch (x) { return toast(x.message, 'bad'); }
    scan.running = true; drawConnections();
    const t0 = Date.now();
    do {
      await new Promise((r) => setTimeout(r, 1200));
      try { scan = await api('scan'); } catch (x) { break; }
    } while (scan.running && Date.now() - t0 < 30000);
    scan.running = false; scan.at = scan.at || Date.now() / 1000;
    drawConnections();
  }

  // ---------------------------------------------------------------- about
  function drawAbout() {
    const v = store.status?.version || '';
    mount(sec.about,
      h('div', {class: 'st-title'}, h('h2', {class: 'h2'}, 'About')),
      h('div', {class: 'panel'},
        h('div', {class: 'panel-body st-about'},
          h('div', {class: 'row', style: 'gap:14px'},
            h('div', {class: 'st-about-mark'}, document.querySelector('.brand-mark')?.cloneNode(true) || null),
            h('div', null, h('b', null, 'GamedayLights'), h('div', {class: 'faint small mono'}, 'Version ' + v))),
          h('p', {class: 'prose small'}, 'Your home’s lights in your team’s colours, in time with your TV. Built on ',
            h('a', {href: UPSTREAM, target: '_blank', rel: 'noopener'}, 'gamedaylights'), ' by roundmango (MIT licence), with a new interface and Home Assistant at its centre.'),
          h('p', {class: 'prose small faint'}, 'Scores come from ESPN’s public scoreboard. Not affiliated with ESPN, any league or any team; team names, colours and logos belong to their owners. Type: Archivo and JetBrains Mono, under the SIL Open Font License.'),
          h('div', {class: 'row-wrap'},
            h('a', {class: 'btn btn-sm', href: REPO, target: '_blank', rel: 'noopener'}, icon('external', 14), 'Source and help'),
            h('a', {class: 'btn btn-ghost btn-sm', href: '#/setup'}, icon('refresh', 14), 'Run setup again')))));
  }

  // ---------------------------------------------------------------- start
  async function start() {
    if (!cfg) {
      try { cfg = await loadConfig(); } catch (e) {
        return mount(sec.watching, h('div', {class: 'panel'}, empty('alert', 'Couldn’t load your settings', e.message)));
      }
    }
    drawNav(params[0] || 'watching');
    drawWatching(); drawSounds(); drawConnections(); drawAbout();
    for (const el of Object.values(sec)) spy.observe(el);
    if (params[0]) requestAnimationFrame(() => jump(params[0], true));
    await loadSounds();
    // the speakers list loads after the first jump and pushes later sections down: land there again
    if (['connections', 'about'].includes(params[0]) && !moved) jump(params[0], true);
  }
  start();

  return {
    params(p) { if (p[0]) jump(p[0]); return true; },
    update() { if (cfg && !document.activeElement?.closest?.('#st-connections')) drawConnectionsQuiet(); },
    destroy() { spy.disconnect(); removeEventListener('wheel', onMove); removeEventListener('touchmove', onMove); },
  };

  // the connection dots follow the status poll, without redrawing under someone's cursor
  function drawConnectionsQuiet() {
    const sig = JSON.stringify([store.status?.ha, store.status?.devices?.map((d) => [d.id, d.ok, d.error])]);
    if (sig === drawConnectionsQuiet.sig) return;
    drawConnectionsQuiet.sig = sig;
    drawConnections();
  }
}
