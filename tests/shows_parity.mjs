// Prints app/shows.js's compile() of every built-in show (and a few edge cases) as JSON, for test_shows.py
// to compare with the Python copy. Run: node tests/shows_parity.mjs
import {readFileSync} from 'node:fs';
import {compile} from '../gamedaylights/web/app/shows.js';
import {rank} from '../gamedaylights/web/app/floorplan.js';

const pal = {primary: [0, 34, 68], secondary: [105, 190, 40]};
const shows = JSON.parse(readFileSync(new URL('../gamedaylights/web/presets.json', import.meta.url))).shows;
shows.push({id: 'edge', length: 5, lanes: {team: [
  {start: 0, dur: 0.2, fx: 'glow'}, {start: 0.4, dur: 1, fx: 'flash', rate: 0.1}, {start: 1.3, dur: 9, fx: 'dance', rate: 3},
  {start: 4.9, dur: 2, fx: 'fade', c1: '#ff8000', ease: 3}], flash: [{start: 1, dur: 2, fx: 'breathe', c1: 'white', rate: 1.6}]}});
// lanes for roles of your own: a team-colour one (r_tree01, repeats) and one left as it is (r_accent)
shows.push({id: 'roles', length: 4, loop: true, lanes: {team: [{start: 0, dur: 3, fx: 'breathe'}], flash: [],
  r_tree01: [{start: 0, dur: 4, fx: 'dance', c1: '#ff0000', rate: 1}], r_accent: [{start: 0.5, dur: 2, fx: 'glow', c1: 'white'}],
  bogus: [{start: 0, dur: 1}]}});
// motion: chase each way and sparkle, on lanes of several lights and on a light's own lane (one light)
shows.push({id: 'motion', length: 9, lanes: {team: [{start: 0, dur: 3, fx: 'chase', rate: 1.2, c1: 'white', b2: 0.2},
  {start: 3, dur: 3, fx: 'chase', dir: 'bounce', rate: 0.6}, {start: 6.2, dur: 2.8, fx: 'sparkle', rate: 0.5, c2: '#101010', b2: 0.1}],
flash: [{start: 0.5, dur: 4, fx: 'chase', dir: 'back', rate: 2}], 'light.tree_top': [{start: 1, dur: 3, fx: 'sparkle', rate: 0.4},
  {start: 4, dur: 2, fx: 'chase', rate: 0.6}], 'light.Bad': [{start: 0, dur: 1}], 'switch.goal_lamp': []}});
// "current" (each light as it was) and a show's own fade back
shows.push({id: 'as_was', length: 6, end: 'hold', back: 7.25, lanes: {
  team: [{start: 0, dur: 3, fx: 'fade', c1: 'current', c2: '#ff0000', b1: 0.2, ease: 0.5}, {start: 3, dur: 3, fx: 'chase', c2: 'current', rate: 1}],
  flash: [{start: 0, dur: 4, fx: 'sparkle', c2: 'CURRENT', rate: 0.5}, {start: 4, dur: 2, fx: 'dance', c1: 'current'}]}});
// gaps: off between blocks (light hopping from pendant to pendant), and back to how they were (a repeating show)
shows.push({id: 'gaps_dark', length: 6, gaps: 'dark', lanes: {team: [{start: 1, dur: 1.5, fx: 'glow', ease: 0}, {start: 2.7, dur: 1, fx: 'fade'}],
  flash: [{start: 0.2, dur: 1, fx: 'glow'}, {start: 3, dur: 0.8, fx: 'glow', c1: 'white'}], 'light.pendant_1': [{start: 0.8, dur: 0.8, fx: 'glow', ease: 0},
  {start: 2, dur: 0.8, fx: 'glow', ease: 0}, {start: 5.8, dur: 1, fx: 'glow'}], 'light.pendant_2': [{start: 1.2, dur: 0.8, fx: 'glow', ease: 0.2}], 'light.pendant_3': []}});
shows.push({id: 'gaps_current', length: 5, loop: true, gaps: 'current', lanes: {team: [{start: 0.5, dur: 1, fx: 'glow'}, {start: 3, dur: 1.5, fx: 'breathe'}],
  flash: [{start: 1, dur: 1, fx: 'dance'}, {start: 2.5, dur: 1, fx: 'glow'}], r_tree01: [{start: 0, dur: 4.8, fx: 'glow'}]}});
const LOOP = ['team', 'r_tree01'];
const SIZES = {team: 5, flash: 3, r_tree01: 4, 'light.tree_top': 1};
const out = {};
for (const s of shows) {
  const p = compile(s, pal, s.loop ? 40 : undefined, LOOP, SIZES);
  out[s.id] = {lanes: p.lanes, ends: p.ends, length: p.length, end: p.end, back: p.back};
}
// the map order lights play in (gamedaylights/lightmap.py order())
const map = JSON.parse(readFileSync(new URL('./map_sample.json', import.meta.url)));
out.__map_order__ = [...rank(map).keys()];
console.log(JSON.stringify(out));
