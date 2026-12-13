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
const out = {};
for (const s of shows) {
  const p = compile(s, pal, s.loop ? 40 : undefined);
  out[s.id] = {team: p.team, flash: p.flash, length: p.length, team_end: p.teamEnd, flash_end: p.flashEnd, end: p.end};
}
// the map order lights play in (gamedaylights/lightmap.py order())
const map = JSON.parse(readFileSync(new URL('./map_sample.json', import.meta.url)));
out.__map_order__ = [...rank(map).keys()];
console.log(JSON.stringify(out));
