// Talking to the server, plus toasts. Paths are relative ("api/status"), so the app works behind
// Home Assistant's ingress prefix. Open the app with ?demo to run it on made-up data (app/mock.js).

import {h, icon} from './dom.js';

export const DEMO = new URLSearchParams(location.search).has('demo');
let mock = null;

export async function api(path, body) {
  if (DEMO) {
    mock ||= (await import('./mock.js')).createMock();
    return mock(path, body);
  }
  const opt = body === undefined ? {} : {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(body)};
  const r = await fetch('api/' + path, opt);
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || r.statusText || 'Something went wrong');
  return j;
}

/** POST, show the server's message (or error) as a toast, return the reply or null. */
export async function act(path, body) {
  try {
    const j = await api(path, body || {});
    if (j && j.msg) toast(j.msg);
    return j;
  } catch (e) {
    toast(e.message, 'bad');
    return null;
  }
}

let box = null;
export function toast(msg, kind = '') {
  if (!msg) return;
  box ||= document.body.appendChild(h('div', {class: 'toasts', role: 'status', 'aria-live': 'polite'}));
  const el = h('div', {class: ['toast', kind]}, icon(kind === 'bad' ? 'alert' : kind === 'ok' ? 'check' : 'info', 16), h('span', null, msg));
  box.appendChild(el);
  while (box.children.length > 3) box.firstChild.remove();
  setTimeout(() => {
    el.style.transition = 'opacity .25s';
    el.style.opacity = '0';
    setTimeout(() => el.remove(), 260);
  }, Math.max(3200, msg.length * 55));
}
