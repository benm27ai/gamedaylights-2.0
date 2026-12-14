// Light roles: what a light does in celebrations and during the game. The built-in two ("team", "flash") and
// your own ("r_..."). Set on the Celebrations page (its Lights tab); the Lights page only picks which lights
// GamedayLights may use, and a new pick starts in the built-in role of its kind.

import {h, icon, mount, plural} from './dom.js';
import {api, toast} from './api.js';
import {seg, sheet} from './components.js';
import * as S from './shows.js';

/** The role a light starts in when you pick it: colour lights wear team colours, the rest are left as they are. */
export const defaultRole = (e) => (e?.kind === 'color' ? 'team' : 'flash');
/** Whether a light can take a role: team colours (and who has the ball) need a colour light; anything can be
 * left as it is. */
export const fits = (r, e) => !!r && (!S.takesOver(r.game) || e?.kind === 'color');

const HINTS = {
  team: 'Team colours during the game, and the full show on every score.',
  flash: 'Left as they are during the game, with a quick flash when your team scores (if they’re on).',
};
/** What a role does, in a line. */
export function roleHint(r) {
  if (HINTS[r.id]) return HINTS[r.id];
  if (r.game === 'ball') {
    return 'Football: your colours while your team has the ball, theirs while they do. Celebrations play the Team colours lane on these unless you give them a lane of their own.';
  }
  return r.game === 'team'
    ? 'Team colours during the game. Celebrations play the Team colours lane on these unless you give them a lane of their own.'
    : 'Left as they are during the game. Celebrations play the Flash lane on these unless you give them a lane of their own.';
}
/** A small mark for a role: the team's two colours, a ball for who has it, or a bolt for lights left as they are. */
export const roleMark = (r) => (r.game === 'team' ? h('span', {class: 'role-dot', 'aria-hidden': 'true'})
  : icon(r.game === 'ball' ? 'ball' : 'zap', 12));

function newRoleId(taken) {
  for (;;) {
    const id = 'r_' + Array.from(crypto.getRandomValues(new Uint8Array(6)), (b) => (b % 36).toString(36)).join('');
    if (!taken.has(id)) return id;
  }
}

/**
 * Settle your picks on a new list of roles: a light in a role that's gone goes to the built-in role that role was
 * like; one in a role that no longer fits it, to Flash. picks: entity -> role id (changed in place). Returns
 * whether anything moved.
 */
export function settle(picks, next, old, byId) {
  let changed = false;
  for (const [i, rid] of Object.entries(picks)) {
    const e = byId(i);
    let r = next.find((x) => x.id === rid);
    if (!r) {
      const was = old.find((x) => x.id === rid);
      picks[i] = was ? S.baseLane(was.game) : defaultRole(e);
      r = next.find((x) => x.id === picks[i]);
      changed = true;
    }
    if (e && r && !fits(r, e)) { picks[i] = 'flash'; changed = true; }
  }
  return changed;
}

/**
 * The Roles sheet: add, rename, change and delete your own roles. allRoles: every role now; picks: entity -> role
 * id (to count lights); assign: a light to put in the role it adds. onSaved(roles, put): put is [entity, role id]
 * when the light should move into the new role.
 */
export function editRoles({allRoles, picks, assign = null, onSaved}) {
  let draft = allRoles.filter((r) => !r.builtin).map((r) => ({...r}));
  const taken = () => new Set([...allRoles, ...draft].map((r) => r.id));
  const fresh = () => ({id: newRoleId(taken()), name: '', game: assign && assign.kind !== 'color' ? 'asis' : 'team', isNew: true});
  let added = assign ? fresh() : null;
  if (added) draft.push(added);
  const count = (id) => Object.values(picks).filter((x) => x === id).length;
  const listEl = h('div', {class: 'roles-list'});
  const drawRoles = (focusLast) => {
    mount(listEl,
      S.BUILTIN_ROLES.map((r) => h('div', {class: 'role-row builtin'},
        h('span', {class: ['role-icon', r.game]}, roleMark(r)),
        h('div', {class: 'role-main'}, h('b', null, r.name), h('span', {class: 'hint'}, roleHint(r))),
        h('span', {class: 'faint xs num'}, plural(count(r.id), 'light')))),
      draft.map((r) => h('div', {class: 'role-row'},
        h('span', {class: ['role-icon', r.game]}, roleMark(r)),
        h('div', {class: 'role-main'},
          h('input', {class: 'input', value: r.name, maxLength: 30, placeholder: 'Name, like Tree or TV strip', 'aria-label': 'Role name',
            onInput: (ev) => { r.name = ev.target.value; }}),
          h('div', {class: 'role-game'},
            seg([['team', 'Team colours', 'palette'], ['ball', 'Who has the ball', 'ball'], ['asis', 'Left as they are', 'zap']], r.game, (v) => { r.game = v; drawRoles(); }, 'seg-sm'),
            h('span', {class: 'faint xs'}, r.isNew ? 'New' : plural(count(r.id), 'light')))),
        h('button', {class: 'btn btn-ghost btn-icon btn-sm', title: 'Delete this role', 'aria-label': `Delete ${r.name || 'this role'}`,
          onClick: () => { draft = draft.filter((x) => x !== r); if (r === added) added = null; drawRoles(); }}, icon('trash', 15)))),
      draft.length < S.MAX_ROLES
        ? h('button', {class: 'btn btn-ghost btn-sm roles-add', onClick: () => { draft.push(fresh()); drawRoles(true); }}, icon('plus', 15), 'Add a role')
        : h('div', {class: 'hint'}, `That’s the most: ${S.MAX_ROLES} roles of your own.`));
    const inputs = listEl.querySelectorAll('input');
    if (focusLast) inputs[inputs.length - 1]?.focus();
  };
  drawRoles();
  const saveBtn = h('button', {class: 'btn btn-primary', onClick: async () => {
    saveBtn.disabled = true;
    try {
      const res = await api('roles', {roles: draft.map(({id, name, game}) => ({id, name: name.trim(), game}))});
      onSaved(res.roles, added && res.roles.some((r) => r.id === added.id) ? [assign.id, added.id] : null);
      s.close();
    } catch (err) {
      saveBtn.disabled = false;
      toast(`Couldn’t save your roles: ${err.message}`, 'bad');
    }
  }}, 'Save roles');
  const s = sheet('Light roles', h('div', {class: 'stack roles-sheet'},
    h('p', {class: 'prose small'}, 'Put lights into roles, like Tree, TV strip or Ceiling, then give each role its own lane in a celebration. ',
      'A role you don’t give a lane of its own plays the Team colours or Flash lane, whichever it’s like. ',
      'A “Who has the ball” role shows, in football, which team has it: your colours or theirs.'),
    listEl),
  [h('span', {class: 'spacer'}), h('button', {class: 'btn btn-ghost', onClick: () => s.close()}, 'Cancel'), saveBtn]);
  s.el.classList.add('sheet-wide');
  if (added) { const ins = s.el.querySelectorAll('.roles-list input'); ins[ins.length - 1]?.focus(); }
}
