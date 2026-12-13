// What every view shares: the server's status (polled), the config, and team details (logos, colours).

import {api} from './api.js';
import {applyAccent} from './color.js';

export const store = {
  status: null,      // /api/status
  config: null,      // /api/config
  teams: {},         // team key -> {key, abbr, name, short, logo, logo_dark, color, alt}
  leagues: {},       // league id -> [teams] once loaded
  error: null,       // the last status error (server unreachable)
};

const subs = new Set();
/** Call fn whenever the status or config changes. Returns an unsubscribe function. */
export function subscribe(fn) {
  subs.add(fn);
  return () => subs.delete(fn);
}
export function notify() {
  for (const fn of [...subs]) {
    try { fn(store); } catch (e) { console.error(e); }
  }
}

export async function refreshStatus() {
  try {
    store.status = await api('status');
    store.error = null;
    await ensureTeams([...store.status.teams, ...(store.status.game ? [store.status.game.team, store.status.game.opp] : [])]);
    applyAccent(focusTeam());
  } catch (e) {
    store.error = e.message;
  }
  notify();
  return store.status;
}

export async function loadConfig() {
  store.config = await api('config');
  notify();
  return store.config;
}

export async function loadLeague(league) {
  if (!store.leagues[league]) {
    const {teams} = await api('teams?league=' + encodeURIComponent(league));
    store.leagues[league] = teams;
    for (const t of teams) store.teams[t.key] = t;
  }
  return store.leagues[league];
}

/** Load the teams lists of every league these team keys are in (quietly: logos are a nicety). */
export async function ensureTeams(keys) {
  const leagues = [...new Set(keys.filter(Boolean).map((k) => k.split(':')[0]))].filter((l) => !store.leagues[l]);
  await Promise.all(leagues.map((l) => loadLeague(l).catch(() => {})));
}

export function team(key) {
  if (!key) return null;
  return store.teams[key] || {key, abbr: key.split(':')[1] || key, name: key.split(':')[1] || key, short: key.split(':')[1] || key, color: '#5b6472', alt: '#8a919c'};
}

/** The team the interface takes its colour from: the one playing now, else your first. */
export function focusTeam() {
  const s = store.status;
  if (!s) return null;
  const key = s.game ? s.game.team : s.teams[0];
  return key ? team(key) : null;
}

export const leagueName = (id) => (store.status?.league_names || {})[id] || id;
