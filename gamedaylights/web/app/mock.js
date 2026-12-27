// Made-up data for ?demo: a house in Home Assistant, a live game, teams. Lets the interface be designed
// and checked without Home Assistant, lights or a game on. Nothing here talks to the network.

const NFL = `ARI Arizona Cardinals 97233F 000000|ATL Atlanta Falcons A71930 000000|BAL Baltimore Ravens 29126F 9E7C0C|BUF Buffalo Bills 00338D C60C30|CAR Carolina Panthers 0085CA 101820|CHI Chicago Bears 0B162A C83803|CIN Cincinnati Bengals FB4F14 000000|CLE Cleveland Browns 311D00 FF3C00|DAL Dallas Cowboys 003594 869397|DEN Denver Broncos FB4F14 002244|DET Detroit Lions 0076B6 B0B7BC|GB Green Bay Packers 203731 FFB612|HOU Houston Texans 03202F A71930|IND Indianapolis Colts 002C5F A2AAAD|JAX Jacksonville Jaguars 101820 D7A22A|KC Kansas City Chiefs E31837 FFB81C|LV Las Vegas Raiders 000000 A5ACAF|LAC Los Angeles Chargers 0080C6 FFC20E|LAR Los Angeles Rams 003594 FFA300|MIA Miami Dolphins 008E97 FC4C02|MIN Minnesota Vikings 4F2683 FFC62F|NE New England Patriots 002244 C60C30|NO New Orleans Saints D3BC8D 101820|NYG New York Giants 0B2265 A71930|NYJ New York Jets 125740 000000|PHI Philadelphia Eagles 004C54 A5ACAF|PIT Pittsburgh Steelers 000000 FFB612|SF San Francisco 49ers AA0000 B3995D|SEA Seattle Seahawks 002244 69BE28|TB Tampa Bay Buccaneers D50A0A FF7900|TEN Tennessee Titans 0C2340 4B92DB|WSH Washington Commanders 5A1414 FFB612`;
const NHL = `BOS Boston Bruins FFB81C 000000|DET Detroit Red Wings CE1126 FFFFFF|SEA Seattle Kraken 001628 99D9D9|TOR Toronto Maple Leafs 00205B FFFFFF|VGK Vegas Golden Knights B4975A 333F42|COL Colorado Avalanche 6F263D 236192`;
const EPL = `ARS Arsenal EF0107 FFFFFF|CHE Chelsea 034694 DBA111|LIV Liverpool C8102E 00B2A9|MCI Manchester City 6CABDD 1C2C5B|MUN Manchester United DA291C FBE122|TOT Tottenham Hotspur 132257 FFFFFF`;

function teamList(league, src, path) {
  return src.split('|').map((row) => {
    const p = row.split(' ');
    const abbr = p[0], color = '#' + p[p.length - 2], alt = '#' + p[p.length - 1], name = p.slice(1, -2).join(' ');
    return {key: `${league}:${abbr}`, abbr, name, short: name.split(' ').slice(-1)[0], id: abbr, color, alt,
      logo: `https://a.espncdn.com/i/teamlogos/${path}/500/${abbr.toLowerCase()}.png`,
      logo_dark: `https://a.espncdn.com/i/teamlogos/${path}/500-dark/${abbr.toLowerCase()}.png`};
  });
}
const TEAMS = {nfl: teamList('nfl', NFL, 'nfl'), nhl: teamList('nhl', NHL, 'nhl'), 'eng.1': teamList('eng.1', EPL, 'soccer')};
const TEAM = Object.fromEntries(Object.values(TEAMS).flat().map((t) => [t.key, t]));

// a team's colours on the lights, the way colors.py makes them from ESPN's (lifted to full brightness; a black
// one swapped for the other colour, or for white)
const rgbOf = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const hexOf = (c) => '#' + c.map((v) => Math.round(v).toString(16).padStart(2, '0')).join('');
const lift = (c) => { const m = Math.max(...c) || 1; return c.map((v) => Math.floor((v * 255) / m)); };
const greyish = (c) => Math.max(...c) - Math.min(...c) < 40;
function ownColours(t) {
  if (!t) return {primary: '#ffd2a0', secondary: '#0028ff'};
  let b = rgbOf(t.color), a = rgbOf(t.alt);
  if (Math.max(...b) < 30 && Math.max(...a) >= 60) [b, a] = [a, null];
  if (!a || (greyish(a) && Math.max(...a) < 60) || a.join() === b.join()) a = [255, 255, 255];
  if (Math.max(...b) < 30) b = [200, 200, 200];
  return {primary: hexOf(lift(b)), secondary: hexOf(lift(a))};
}

const FLOORS = [{id: 'main', name: 'Main floor'}, {id: 'upstairs', name: 'Upstairs'}, {id: 'basement', name: 'Basement'}];
const AREAS = [
  {id: 'living_room', name: 'Living room', floor: 'main'}, {id: 'kitchen', name: 'Kitchen', floor: 'main'},
  {id: 'dining_room', name: 'Dining room', floor: 'main'}, {id: 'entry', name: 'Entry', floor: 'main'},
  {id: 'office', name: 'Office', floor: 'main'}, {id: 'primary_bedroom', name: 'Primary bedroom', floor: 'upstairs'},
  {id: 'kids_room', name: "Kids' room", floor: 'upstairs'}, {id: 'hallway', name: 'Hallway', floor: 'upstairs'},
  {id: 'family_room', name: 'Family room', floor: 'basement'}, {id: 'bar', name: 'Bar', floor: 'basement'},
  {id: 'backyard', name: 'Backyard', floor: null},
];
const LABELS = [{id: 'accent', name: 'Accent'}, {id: 'game_day', name: 'Game day'}, {id: 'holiday', name: 'Holiday'}, {id: 'outdoor', name: 'Outdoor'}];

// id, name, area, kind, integration, maker, labels, on, rgb, bri, extra
const L = (id, name, area, kind, integration, manufacturer, labels, on, rgb, bri, extra = {}) =>
  Object.assign({id, name, domain: id.split('.')[0], area, kind, integration, manufacturer, model: null, labels, group: false,
    on, available: true, rgb: on ? rgb : null, bri: on ? bri : 0}, extra);
const WARM = '#ffb46b', SOFT = '#ffcf9e', COOL = '#f4f1ff';
const ENTITIES = [
  L('light.living_room_floor_lamp', 'Floor lamp', 'living_room', 'color', 'hue', 'Signify', ['accent'], true, WARM, .62),
  L('light.living_room_tv_lightstrip', 'TV lightstrip', 'living_room', 'color', 'hue', 'Signify', ['accent', 'game_day'], true, '#5a7bff', .8),
  L('light.living_room_ceiling_1', 'Ceiling 1', 'living_room', 'white', 'zha', 'IKEA of Sweden', [], true, SOFT, .45),
  L('light.living_room_ceiling_2', 'Ceiling 2', 'living_room', 'white', 'zha', 'IKEA of Sweden', [], true, SOFT, .45),
  L('light.living_room_shelf', 'Shelf glow', 'living_room', 'color', 'govee_light_local', 'Govee', ['accent', 'game_day'], true, '#ff7a3d', .7),
  L('light.living_room_go', 'Hue Go', 'living_room', 'color', 'hue', 'Signify', ['game_day'], false, null, 0),
  L('light.living_room', 'Living room', 'living_room', 'color', 'hue', 'Signify', [], true, WARM, .6, {group: true}),
  L('light.kitchen_pendants', 'Pendants', 'kitchen', 'white', 'zha', 'Sengled', [], true, COOL, .9),
  L('light.kitchen_under_cabinet', 'Under-cabinet', 'kitchen', 'color', 'mqtt', 'Gledopto', ['accent'], true, '#ffd7a8', .5),
  L('light.kitchen_island', 'Island', 'kitchen', 'color', 'hue', 'Signify', [], false, null, 0),
  L('light.dining_chandelier', 'Chandelier', 'dining_room', 'white', 'lutron_caseta', 'Lutron', [], false, null, 0),
  L('light.dining_sideboard', 'Sideboard lamp', 'dining_room', 'color', 'lifx', 'LIFX', ['accent'], true, '#ff9e5a', .4),
  L('light.entry_sconces', 'Sconces', 'entry', 'white', 'zwave_js', 'Zooz', [], true, WARM, .3),
  L('switch.entry_tree', 'Christmas tree', 'entry', 'onoff', 'tplink', 'TP-Link', ['holiday'], true, WARM, 1),
  L('light.office_desk', 'Desk lamp', 'office', 'color', 'hue', 'Signify', [], false, null, 0),
  L('light.office_bias', 'Monitor bias', 'office', 'color', 'govee_light_local', 'Govee', ['accent'], false, null, 0),
  L('light.primary_bedroom_lamp_left', 'Bedside left', 'primary_bedroom', 'color', 'hue', 'Signify', [], false, null, 0),
  L('light.primary_bedroom_lamp_right', 'Bedside right', 'primary_bedroom', 'color', 'hue', 'Signify', [], false, null, 0),
  L('light.primary_bedroom_ceiling', 'Ceiling', 'primary_bedroom', 'white', 'zha', 'IKEA of Sweden', [], false, null, 0),
  L('light.kids_room_nightlight', 'Nightlight', 'kids_room', 'color', 'zha', 'Innr', [], true, '#7d6bff', .12),
  L('light.kids_room_stars', 'Star projector', 'kids_room', 'color', 'tuya', 'Tuya', [], false, null, 0),
  L('light.hallway_ceiling', 'Ceiling', 'hallway', 'white', 'zha', 'IKEA of Sweden', [], false, null, 0),
  L('light.family_room_tv_backlight', 'TV backlight', 'family_room', 'color', 'hue', 'Signify', ['game_day'], true, '#ff6a1f', .85),
  L('light.family_room_corner_left', 'Corner lamp left', 'family_room', 'color', 'hue', 'Signify', ['game_day', 'accent'], true, '#ff6a1f', .7),
  L('light.family_room_corner_right', 'Corner lamp right', 'family_room', 'color', 'hue', 'Signify', ['game_day', 'accent'], true, '#1d1d1d', .7),
  L('light.family_room_cove', 'Ceiling cove', 'family_room', 'color', 'wled', 'WLED', ['game_day'], true, '#ff6a1f', .55),
  L('light.family_room_recessed', 'Recessed', 'family_room', 'white', 'lutron_caseta', 'Lutron', [], true, SOFT, .25),
  L('light.family_room_twinkly', 'Twinkly wall', 'family_room', 'color', 'twinkly', 'LEDWORKS', ['game_day'], true, '#ff6a1f', .9),
  L('light.bar_shelves', 'Bar shelves', 'bar', 'color', 'govee_light_local', 'Govee', ['game_day', 'accent'], true, '#ff6a1f', .8),
  L('light.bar_pendants', 'Bar pendants', 'bar', 'white', 'zha', 'Sengled', [], true, WARM, .5),
  L('switch.bar_goal_light', 'Goal light', 'bar', 'onoff', 'tplink', 'TP-Link', ['game_day'], false, null, 0),
  L('light.bar_neon', 'Neon sign', 'bar', 'onoff', 'shelly', 'Shelly', [], true, '#ff4d6d', 1),
  L('light.backyard_string', 'String lights', 'backyard', 'white', 'tplink', 'TP-Link', ['outdoor'], false, null, 0),
  L('light.backyard_flood', 'Floodlight', 'backyard', 'white', 'zwave_js', 'Leviton', ['outdoor'], false, null, 0),
  L('light.backyard_uplights', 'Uplights', 'backyard', 'color', 'hue', 'Signify', ['outdoor', 'holiday'], false, null, 0),
  L('light.porch', 'Porch', null, 'color', 'hue', 'Signify', ['outdoor'], true, WARM, .7),
  L('light.basement', 'Basement (all)', 'family_room', 'color', 'group', null, [], true, '#ff6a1f', .7, {group: true}),
  L('switch.garage_fan', 'Garage fan', null, 'onoff', 'tplink', 'TP-Link', [], false, null, 0),
  L('light.guest_lamp', 'Guest lamp', 'office', 'color', 'hue', 'Signify', [], false, null, 0, {available: false}),
];
// two roles of the house's own: the TV backlights (team colours, with their own lane in "Who Dey roar") and
// accent lights (left as they are)
const MY_ROLES = [{id: 'r_tvglow', name: 'TV backlights', game: 'team'}, {id: 'r_accent', name: 'Accents', game: 'asis'},
  {id: 'r_ballxx', name: 'Who has the ball', game: 'ball'}];
const BUILT = [{id: 'team', name: 'Team colours', game: 'team', builtin: true}, {id: 'flash', name: 'Flash on scores', game: 'asis', builtin: true}];
const ROLES = {
  'light.family_room_tv_backlight': 'r_tvglow', 'light.family_room_corner_left': 'team', 'light.family_room_corner_right': 'team',
  'light.family_room_cove': 'team', 'light.bar_shelves': 'r_ballxx', 'light.living_room_tv_lightstrip': 'r_tvglow',
  'light.living_room_shelf': 'team', 'light.family_room_twinkly': 'team', 'light.bar_neon': 'r_accent',
  'switch.bar_goal_light': 'flash', 'light.kitchen_under_cabinet': 'r_accent', 'light.living_room_floor_lamp': 'flash',
  'light.bar_pendants': 'flash', 'light.entry_sconces': 'flash',
  'light.primary_bedroom_lamp_left': 'team', 'light.primary_bedroom_lamp_right': 'team', 'light.kids_room_stars': 'flash',
};

const THEMES = {x_candy: 'Candy cane', x_warm: 'Warm white', x_vintage: 'Vintage', x_snow: 'Snowfall', x_garland: 'Garland & star', x_aurora: 'Northern lights', x_rainbow: 'Rainbow', x_fire: 'Yule log', x_icicles: 'Icicles', x_ornaments: 'Ornaments'};
const THEME_COLOURS = {x_candy: ['#ff0000', '#ffffff', '#ff0000', '#ffffff', '#ff0000'], x_warm: ['#ffaa50', '#ffaa50', '#ffaa50', '#ffaa50', '#ffaa50'], x_vintage: ['#ff0000', '#00a028', '#003cff', '#ff6e00', '#ffb428'], x_snow: ['#0a145a', '#ffffff', '#0a145a', '#ffffff', '#0a145a'], x_garland: ['#00a028', '#ffb428', '#00a028', '#ff0000', '#ffb428'], x_aurora: ['#00ff5a', '#00c8b4', '#7800ff', '#00c8b4', '#00ff5a'], x_rainbow: ['#ff0000', '#ff8c00', '#00c800', '#0050ff', '#a000ff'], x_fire: ['#ff3c00', '#ff7800', '#ff1e00', '#ff8c0a', '#ff3c00'], x_icicles: ['#96c8ff', '#ffffff', '#96c8ff', '#ffffff', '#96c8ff'], x_ornaments: ['#ff0000', '#ffb428', '#0050ff', '#00a028', '#c800c8']};

// house rules: two bed sensors, a vacation toggle, Limelight installed, two quiet rooms
const SENSORS = [
  {id: 'binary_sensor.bed_my_side', name: 'Bed: my side', state: 'off', class: 'occupancy', room: 'Primary bedroom'},
  {id: 'binary_sensor.bed_partner_side', name: 'Bed: partner’s side', state: 'on', class: 'occupancy', room: 'Primary bedroom'},
  {id: 'input_boolean.goodnight', name: 'Goodnight mode', state: 'off', class: null, room: ''},
  {id: 'binary_sensor.front_door', name: 'Front door', state: 'off', class: 'door', room: 'Entry'},
  {id: 'binary_sensor.family_room_motion', name: 'Family room motion', state: 'on', class: 'motion', room: 'Family room'},
  {id: 'binary_sensor.kids_room_window', name: 'Kids’ room window', state: 'off', class: 'window', room: "Kids' room"},
  {id: 'switch.coffee_maker', name: 'Coffee maker', state: 'off', class: 'outlet', room: 'Kitchen'},
];
const VACATION = [
  {id: 'input_boolean.vacation_mode', name: 'Vacation mode', state: 'off', class: null, room: ''},
  {id: 'input_boolean.guest_mode', name: 'Guest mode', state: 'off', class: null, room: ''},
  {id: 'input_boolean.goodnight', name: 'Goodnight mode', state: 'off', class: null, room: ''},
  {id: 'alarm_control_panel.house', name: 'House alarm', state: 'disarmed', class: null, room: ''},
  {id: 'switch.coffee_maker', name: 'Coffee maker', state: 'off', class: 'outlet', room: 'Kitchen'},
];

export function createMock() {
  const t0 = Date.now() / 1000;
  const roles = {...ROLES};
  let myRoles = MY_ROLES.map((r) => ({...r}));
  const allRoles = () => [...BUILT, ...myRoles.map((r) => ({...r, builtin: false}))];
  const gameOf = (rid) => allRoles().find((r) => r.id === rid)?.game;
  const cfg = {
    setup_done: true, teams: ['nfl:CIN', 'nfl:BUF', 'nhl:DET', 'eng.1:ARS'], team_colors: {}, celebrate_opp: true, flags: true, first_downs: true, theme: 'x_aurora',
    viz: 'glow', viz_album: true, pregame_minutes: 60, game_look: true, after_win_hours: 2, delay_preset: 'livetv', shuffle_minutes: 5,
    delay: {default: 35, 'nfl:CIN': 38}, team_settings: {},
    sports: {hockey: {look: false, win: 'short'}},
    sound: {on: true, url: 'http://192.168.1.20:8471', sounds: {}, team: {}},
    devices: [
      {id: 'ha1', type: 'homeassistant', host: 'supervisor', name: 'Home Assistant', enabled: true, paired: true, lights: roles, speakers: ['media_player.family_room_sonos']},
      {id: 'tw1', type: 'twinkly', host: '192.168.1.48', name: 'Tree', enabled: true, brightness: .8, layout: {}},
    ],
    presets: {antenna: {label: 'Antenna (over the air)', delay: 6}, cable: {label: 'Cable / satellite box', delay: 10},
      livetv: {label: 'Live TV app (YouTube TV, Hulu Live, Sling ...)', delay: 35}, streaming: {label: 'Streaming service (Peacock, Prime, ESPN+ ...)', delay: 45}},
    leagues: [{id: 'nfl', name: 'NFL', sport: 'Football'}, {id: 'ncaaf', name: 'College football (FBS)', sport: 'Football'},
      {id: 'nhl', name: 'NHL', sport: 'Hockey'}, {id: 'nba', name: 'NBA', sport: 'Basketball'}, {id: 'wnba', name: 'WNBA', sport: 'Basketball'},
      {id: 'mlb', name: 'MLB', sport: 'Baseball'}, {id: 'eng.1', name: 'Premier League', sport: 'Soccer'}, {id: 'usa.1', name: 'MLS', sport: 'Soccer'}],
  };
  // celebrations: the real built-in shows (presets.json), the moments for the demo's sports, your own shows
  const presets = fetch('presets.json').then((r) => r.json()).then((j) => j.shows.map((x) => ({...x, builtin: true})));
  const mine = [];
  const chosen = {'football:td': 'my_whodey'};
  // a flag only lights the basement; their touchdown is the family room only, their field goal one lamp
  const FAMILY = ['light.family_room_tv_backlight', 'light.family_room_corner_left', 'light.family_room_corner_right', 'light.family_room_cove', 'light.family_room_twinkly'];
  const notIn = (keep) => [...Object.keys(ROLES), 'tw1'].filter((i) => !keep.includes(i));
  const leftOut = {'football:flag': ['light.living_room_tv_lightstrip', 'light.living_room_shelf', 'light.kitchen_under_cabinet', 'light.living_room_floor_lamp', 'light.entry_sconces'],
    'football:challenge': ['light.living_room_tv_lightstrip', 'light.living_room_shelf', 'light.kitchen_under_cabinet', 'light.living_room_floor_lamp', 'light.entry_sconces'],
    'football:opp_td': notIn(FAMILY), 'football:opp_fg': notIn(['light.family_room_tv_backlight'])};
  let rows = {roles: [], lights: []};      // the timeline's rows, once you've dragged them
  let lightMap = {rooms: {}, pins: {}};   // laid out by the page the first time, like a real install
  // moments switched off (shows.py is_on / set_on): a few follow a switch of their own in the settings
  let momentsOff = ['football:challenge', 'football:opp_pat', 'football:opp_two'];
  const SWITCHES = {'football:first': 'first_downs', 'football:flag': 'flags', 'football:challenge': 'flags'};
  const isOn = (k) => (!SWITCHES[k] || !!cfg[SWITCHES[k]]) && !momentsOff.includes(k);
  const setOn = (k, on) => {
    const sw = SWITCHES[k], partners = Object.keys(SWITCHES).filter((x) => sw && SWITCHES[x] === sw && x !== k);
    let off = momentsOff.filter((x) => x !== k);
    if (on) {
      if (sw && !cfg[sw]) { cfg[sw] = true; off.push(...partners.filter((x) => !off.includes(x))); }
    } else if (sw && partners.every((x) => off.includes(x))) { cfg[sw] = false; off = off.filter((x) => !partners.includes(x)); }
    else off.push(k);
    momentsOff = off;
  };
  let rules = {bed: {ids: ['binary_sensor.bed_my_side', 'binary_sensor.bed_partner_side'], need: 'all'}, vacation: 'input_boolean.vacation_mode',
    limelight: true, quiet: {primary_bedroom: {from: '22:00', to: '07:00'}, kids_room: {from: '19:30', to: '07:30'}}};
  let pausedUntil = null;
  const held = {what: 'flag', why: 'A Limelight show is playing', at: Date.now() / 1000 - 1500};
  const hhmm = () => { const d = new Date(); return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; };
  const inWindow = (n, f, t) => (f === t ? true : f < t ? f <= n && n < t : n >= f || n < t);
  const ruleNow = () => {
    const ents = Object.fromEntries([...SENSORS, ...VACATION].map((e) => [e.id, e]));
    const yes = (id) => (id.startsWith('alarm_control_panel.') ? ents[id]?.state === 'armed_vacation' : ents[id]?.state === 'on');
    const b = rules.bed.ids;
    const inBed = b.filter(yes);
    const hold = b.length && (rules.bed.need === 'all' ? inBed.length === b.length : inBed.length)
      ? (b.length < 2 ? 'Bedtime' : rules.bed.need === 'all' ? 'Everyone’s in bed' : 'Someone’s in bed') : null;
    const clock = hhmm();
    const quiet = Object.entries(rules.quiet).filter(([, q]) => inWindow(clock, q.from, q.to)).map(([a]) => a);
    return {hold, vacation: !!(rules.vacation && yes(rules.vacation)), quiet_rooms: quiet, clock,
      sensors: Object.fromEntries([...b, rules.vacation].filter(Boolean).map((id) => [id, {state: ents[id]?.state ?? null, name: ents[id]?.name || id, yes: yes(id)}])),
      limelight: rules.limelight ? {state: 'idle', show: null} : null,
      room_lights: {}, room_names: Object.fromEntries(AREAS.map((a) => [a.id, a.name])), error: null};
  };
  mine.push({id: 'my_whodey', name: 'Who Dey roar', about: '', length: 12, end: 'team', back: 4, loop: false, lanes: {
    team: [{start: 0, dur: 1.2, fx: 'dark', ease: 0.6}, {start: 1.2, dur: 1.4, fx: 'glow', c1: 'primary', b1: 1, ease: 0.4},
      {start: 2.6, dur: 6, fx: 'dance', c1: 'primary', c2: 'secondary', b1: 1, rate: 1.4},
      {start: 8.6, dur: 3.4, fx: 'breathe', c1: 'primary', c2: 'primary', b1: 1, b2: 0.45, rate: 2.2}],
    flash: [{start: 1.2, dur: 4, fx: 'flash', c1: 'primary', c2: 'primary', b1: 1, b2: 0.3, rate: 1}],
    r_tvglow: [{start: 0, dur: 1.2, fx: 'glow', c1: 'primary', b1: 0.35, ease: 0.6}, {start: 1.2, dur: 7.4, fx: 'breathe', c1: 'secondary', c2: 'primary', b1: 1, b2: 0.55, rate: 2.6},
      {start: 8.6, dur: 3.4, fx: 'glow', c1: 'primary', b1: 1, ease: 1.2}],
    // the bar shelves have a part of their own: they hold dim, then flash white while the room dances
    'light.bar_shelves': [{start: 0, dur: 2.6, fx: 'glow', c1: 'primary', b1: 0.3, ease: 0.6}, {start: 2.6, dur: 3, fx: 'flash', c1: 'white', c2: 'primary', b1: 1, b2: 0.2, rate: 1},
      {start: 5.6, dur: 6.4, fx: 'glow', c1: 'secondary', b1: 1, ease: 1}]}});
  // a lap of the house: a white light runs through every team light in map order, then back and forth in the second colour
  mine.push({id: 'my_lap', name: 'Lap of the house', about: '', length: 10, end: 'team', loop: false, lanes: {
    team: [{start: 0, dur: 4.4, fx: 'chase', c1: 'white', c2: 'primary', b1: 1, b2: 0.2, rate: 2.2},
      {start: 4.4, dur: 3.6, fx: 'chase', c1: 'secondary', c2: 'primary', b1: 1, b2: 0.3, rate: 1.8, dir: 'bounce'},
      {start: 8, dur: 2, fx: 'glow', c1: 'secondary', b1: 1, ease: 1}],
    flash: [{start: 0, dur: 6, fx: 'sparkle', c1: 'white', c2: 'current', b1: 1, b2: 0.4, rate: 0.6}]}});
  // off between blocks: light hops along the family room and back, a block per light (like pendants in a row)
  const hop = (start, c1) => ({start, dur: 0.6, fx: 'glow', c1, b1: 1, ease: 0.1});
  const intro = {start: 0, dur: 1.6, fx: 'glow', c1: 'primary', b1: 0.7, ease: 0.8};
  mine.push({id: 'my_hop', name: 'Light hop', about: '', length: 6, end: 'team', gaps: 'dark', loop: false, lanes: {
    team: [intro, {start: 2, dur: 3.4, fx: 'breathe', c1: 'primary', c2: 'primary', b1: 0.6, b2: 0.15, rate: 1.7}], flash: [],
    'light.family_room_corner_left': [intro, hop(2, 'primary'), hop(4.7, 'white')],
    'light.family_room_cove': [intro, hop(2.3, 'primary'), hop(4.4, 'white')],
    'light.family_room_corner_right': [intro, hop(2.6, 'primary'), hop(4.1, 'white')],
    'light.family_room_twinkly': [intro, hop(2.9, 'primary'), hop(3.8, 'white')]}});
  // (shows.py moments(): each sport's own moments, then yours, then theirs)
  const M = (key, label, group, def, league, kind, side = 'us') => ({key, label, group, side, default: def, try: {league, kind}});
  const END = (fam, group, league) => [M(`${fam}:win`, 'Win', group, 'victory', league, 'win_short', 'end'),
    M(`${fam}:loss`, 'Loss', group, 'fadeout', league, 'loss', 'end')];
  const MOMENTS = [
    M('football:kickoff', 'Kickoff', 'Football', 'sunrise', 'nfl', 'kickoff', 'game'),
    M('football:flag', 'Penalty flag', 'Football', 'flagwave', 'nfl', 'flag', 'game'),
    M('football:challenge', 'Challenge flag', 'Football', 'flagwave', 'nfl', 'challenge', 'game'),
    M('football:td', 'Touchdown', 'Football', 'swell', 'nfl', 'td'), M('football:fg', 'Field goal', 'Football', 'glow', 'nfl', 'fg'),
    M('football:pat', 'Extra point', 'Football', 'nod', 'nfl', 'pat'), M('football:two', 'Two-point / safety', 'Football', 'glow', 'nfl', 'two'),
    M('football:first', 'First down', 'Football', 'chains', 'nfl', 'first'),
    M('football:opp_td', 'Their touchdown', 'Football', 'glow', 'nfl', 'opp_td', 'them'),
    M('football:opp_fg', 'Their field goal', 'Football', 'nod', 'nfl', 'opp_fg', 'them'),
    M('football:opp_pat', 'Their extra point', 'Football', 'nod', 'nfl', 'opp_pat', 'them'),
    M('football:opp_two', 'Their two-point / safety', 'Football', 'nod', 'nfl', 'opp_two', 'them'),
    ...END('football', 'Football', 'nfl'),
    M('hockey:puckdrop', 'Puck drop', 'Hockey', 'sunrise', 'nhl', 'puckdrop', 'game'), M('hockey:goal', 'Goal', 'Hockey', 'swell', 'nhl', 'goal'),
    M('hockey:opp_goal', 'Their goal', 'Hockey', 'glow', 'nhl', 'opp_goal', 'them'),
    ...END('hockey', 'Hockey', 'nhl'),
    M('soccer:kickoff', 'Kick-off', 'Soccer', 'sunrise', 'eng.1', 'kickoff', 'game'), M('soccer:goal', 'Goal', 'Soccer', 'swell', 'eng.1', 'goal'),
    M('soccer:opp_goal', 'Their goal', 'Soccer', 'glow', 'eng.1', 'opp_goal', 'them'),
    ...END('soccer', 'Soccer', 'eng.1'),
  ];
  const chosenOpp = {'football:opp_td': 'twinkle'};
  Object.assign(chosen, chosenOpp);
  // each sport's own settings (shows.sport): on, team colours during the game, their scores, the win's length
  const sport = (fam) => {
    const s = cfg.sports[fam] || {};
    return {on: s.on !== false, look: s.look ?? cfg.game_look, opp: s.opp ?? cfg.celebrate_opp, win: s.win || 'full'};
  };
  const momentsNow = () => MOMENTS.map((m) => ({...m, show: chosen[m.key] || null, on: isOn(m.key), left_out: leftOut[m.key] || []}));
  // team colours: yours (cfg.team_colors), else the team's own
  const colours = (key) => {
    const own = ownColours(TEAM[key]), mine = cfg.team_colors[key] || {};
    const lights = Object.fromEntries(['primary', 'secondary'].map((k) => [k, mine[k] ? hexOf(lift(rgbOf(mine[k]))) : own[k]]));
    return {lights, own, custom: !!cfg.team_colors[key]};
  };
  const pals = () => cfg.teams.map((key) => ({key, name: TEAM[key]?.name || key, ...colours(key).lights}));
  const celebrations = async () => ({
    moments: momentsNow(),
    shows: [...(await presets), ...mine],
    palettes: pals(),
    sports: [['football', 'Football', 'nfl'], ['hockey', 'Hockey', 'nhl'], ['soccer', 'Soccer', 'eng.1']]
      .map(([key, name, lg]) => ({key, name, ...sport(key), teams: pals().filter((x) => x.key.startsWith(lg + ':'))})),
    ball: !momentsOff.includes('football:ball'),
    roles: allRoles(),
    lights: Object.fromEntries(allRoles().map((r) => [r.id, Object.keys(roles).filter((k) => roles[k] === r.id)])),
    pixels: [{id: 'tw1', name: 'Tree'}], map: lightMap, rows: JSON.parse(JSON.stringify(rows)), ha: 'ha1', pregame_minutes: cfg.pregame_minutes,
  });

  let us = 24, them = 17, clock = 252, ball = 'us', playing = null, playingUntil = 0, lastScoreAt = t0 - 94, cal = '', delay = 38;
  const hist = () => {
    const now = Date.now() / 1000, el = now - t0;
    return [0, 20, 40, 60].map((a) => [a, clock - el + a, 3]);
  };
  const live = (e) => {
    const r = roles[e.id];
    if (!r || !e.on) return e;
    if (e.kind === 'color' && r === 'team' && sport('football').look && !pausedUntil) {   // the game's team colours
      const k = (Math.floor(Date.now() / 4000) + e.id.length) % 3, c = colours(following === '403' ? 'nfl:BUF' : 'nfl:CIN').lights;
      return {...e, rgb: k === 2 ? c.secondary : c.primary, bri: k === 2 ? .55 : .85};
    }
    return e;
  };

  // your other game on now: BUF vs MIA, in overtime (the Game page can switch the lights to it)
  let following = '401';
  const bills = {us: 20, them: 20, clock: 401};
  const otherGame = (now) => {
    const c = Math.max(0, bills.clock - (now - t0));
    return {id: '403', league: 'nfl', team: 'nfl:BUF', opp: 'nfl:MIA', abbr: 'BUF', opp_abbr: 'MIA', rank: 1, start: t0 - 12600,
      state: 'in', final: false, period: 5, clock_s: c, us: bills.us, them: bills.them,
      situation: {pos: 'us', down: 2, distance: 6, yard: 41, text: '2nd & 6 at MIA 41'},
      clock: `${Math.floor(c / 60)}:${String(Math.floor(c % 60)).padStart(2, '0')} - OT`};
  };

  // what the lights did (activity.py): a made-up afternoon, and yesterday's hockey
  const ago = (s) => Math.round((t0 - s) * 10) / 10;
  let nextId = 1;
  const activity = [];
  const note = (kind, text, detail = '', extra = {}, t = Date.now() / 1000) => {
    const a = {id: nextId++, t, kind, text, detail, ...extra};
    activity.unshift(a);
    activity.sort((x, y) => y.t - x.t);
    return a;
  };
  const y = 86400;
  for (const [t, kind, text, detail, extra] of [
    [y + 9800, 'theme', 'Theme: Aurora', 'Between games, on the Twinkly lights'],
    [y + 7400, 'look', 'Game day: DET vs TOR', 'Team colours on'],
    [y + 6900, 'celebration', 'Puck drop', 'Sunrise · 9 s', {score: 'DET 0–0 TOR'}],
    [y + 5600, 'celebration', 'Goal', 'Classic · 12 s', {score: 'DET 1–0 TOR'}],
    [y + 4100, 'held', 'Their goal held back', 'House rules: Everyone’s in bed', {score: 'DET 2–1 TOR'}],
    [y + 2300, 'game', 'Final: DET 4–2 TOR', 'A win'],
    [y + 2290, 'celebration', 'Win', 'Victory · 16 s', {score: 'DET 4–2 TOR'}],
    [y - 4900, 'back', 'Lights back to how they were', 'After the win, for the theme'],
    [6000, 'theme', 'Theme off', 'The Twinkly lights are back to how they were'],
    [5700, 'look', 'Game day: CIN vs PIT', 'Team colours on'],
    [5400, 'celebration', 'Kickoff', 'Sunrise · 9 s', {score: 'CIN 0–0 PIT'}],
    [4300, 'celebration', 'Touchdown', 'Who Dey roar · 12 s · 2 lights sat it out', {score: 'CIN 7–0 PIT'}],
    [3700, 'celebration', 'Their field goal', 'Nod · 3 s', {score: 'CIN 7–3 PIT'}],
    [3100, 'quiet', 'Quiet now: Nursery', 'House rules: its lights went back to how they were'],
    [2400, 'colours', 'PIT colours changed', 'Primary #FFFFFF, Secondary #FFB612'],
    [2390, 'look', 'Team colours changed', 'CIN vs PIT in their new colours, now'],
    [1500, 'held', 'Penalty flag held back', 'House rules: A Limelight show is playing', {score: 'CIN 17–17 PIT'}],
    [1180, 'look', 'Team colours on', 'The Limelight show is over'],
    [640, 'ball', 'PIT ball', 'Who has the ball lights in their colours', {score: 'CIN 17–17 PIT'}],
    [420, 'try', 'Play on my lights: Who Dey roar', 'In CIN’s colours · 12 s · then back to team colours'],
    [300, 'ball', 'CIN ball', 'Who has the ball lights in their colours', {score: 'CIN 17–17 PIT'}],
    [94, 'celebration', 'Touchdown', 'Who Dey roar · 12 s · 2 lights sat it out', {score: 'CIN 24–17 PIT'}],
    [70, 'celebration', 'Their touchdown', 'Twinkle · 8 s', {score: 'CIN 24–17 PIT', cut: true}],
  ]) note(kind, text, detail, extra || {}, ago(t));
  activity.find((a) => a.cut).detail += ' · cut short';

  const status = () => {
    const now = Date.now() / 1000;
    if (playing && now > playingUntil) playing = null;
    const cin = {id: '401', league: 'nfl', team: 'nfl:CIN', opp: 'nfl:PIT', abbr: 'CIN', opp_abbr: 'PIT', rank: 0, start: t0 - 5400,
      state: 'in', final: false, period: 3, clock_s: Math.max(0, clock - (now - t0)), us, them,
      situation: {pos: ball, down: 3, distance: 4, yard: 62, text: ball === 'us' ? '3rd & 4 at PIT 38' : '2nd & 7 at CIN 31'},
      clock: `${Math.floor(Math.max(0, clock - (now - t0)) / 60)}:${String(Math.floor(Math.max(0, clock - (now - t0)) % 60)).padStart(2, '0')} - 3rd`};
    const bf = otherGame(now), g = following === '403' ? bf : cin, away = pausedUntil || ruleNow().vacation;
    const picked = Object.keys(roles).length;
    return {
      version: '2.0.0b17', setup_done: cfg.setup_done, game: away ? null : g, league: 'nfl', delay, delay_key: g.team, delay_team: g.abbr,
      others: away ? [] : [following === '403' ? cin : bf], activity: activity.slice(0, 6),
      feed_lag: 7, last_score: g === cin ? `+7 (${us}-${them})` : '', ago: Math.round(now - lastScoreAt), hist: hist().map(([a, c, p]) => [a, c, p]),
      muted: false, skipped: null, paused_until: pausedUntil,
      rules: (() => { const n = ruleNow(); return {hold: n.hold, vacation: n.vacation ? 'Vacation mode' : null, quiet: n.quiet_rooms.map((a) => AREAS.find((x) => x.id === a)?.name || a),
        quiet_ids: n.quiet_rooms, limelight: n.limelight?.state || null, held}; })(),
      next_game: {id: '402', abbr: 'DET', opp_abbr: 'TOR', start: now + 3600 * 26},
      cal: cal || '', pending_taps: 0, tap_label: 'Snap!', tap_help: 'Tap the instant you see the ball snapped on TV. Do it on 2-3 plays.',
      period_label: 'Q', periods: 4, has_clock: true, clock_up: false,
      theme: cfg.theme, theme_now: null, game_look: sport('football').look, themes: THEMES, theme_colours: THEME_COLOURS, playing,
      devices: [{id: 'ha1', type: 'homeassistant', kind: 'scene', name: 'Home Assistant', ok: true, error: null, active: true, team_lights: 8, flash_lights: 6},
        {id: 'tw1', type: 'twinkly', kind: 'pixels', name: 'Tree', ok: true, error: null, active: true, leds: 250}],
      ha: {in_addon: true, id: 'ha1', connected: true, ok: true, error: null, host: 'supervisor', picked,
        team: Object.values(roles).filter((r) => gameOf(r) !== 'asis').length, flash: Object.values(roles).filter((r) => gameOf(r) === 'asis').length,
        roles: allRoles().map((r) => ({...r, n: Object.values(roles).filter((x) => x === r.id).length}))},
      ball, has_pixels: true, dancing: false, airplay: false, timing: {}, viz: cfg.viz, viz_album: true, now_playing: null,
      visualizers: {glow: 'Glow', bars: 'Equalizer', rings: 'Rings', sparkle: 'Sparkle', wave: 'Wave', fire: 'Fire', strobe: 'Party strobe', spectrum: 'Spectrum'},
      teams: cfg.teams,
      test_buttons: {nfl: [['td', 'Touchdown'], ['fg', 'Field goal'], ['kickoff', 'Kickoff'], ['opp_td', 'Their touchdown'], ['first', 'First down'], ['flag', 'Penalty flag'], ['challenge', 'Challenge flag'], ['ball', 'Our ball'], ['opp_ball', 'Their ball']],
        nhl: [['goal', 'Goal'], ['puckdrop', 'Puck drop'], ['opp_goal', 'Their goal']], 'eng.1': [['goal', 'Goal'], ['kickoff', 'Kick-off'], ['opp_goal', 'Their goal']]},
      league_names: {nfl: 'NFL', nhl: 'NHL', 'eng.1': 'Premier League', nba: 'NBA', mlb: 'MLB'},
    };
  };

  const POST = {
    tap: () => { cal = 'Got it. ESPN posts plays a minute or two late, so it gets matched shortly...'; setTimeout(() => { cal = 'Matched your tap to Q3 4:31: (Shotgun) J.Burrow pass short right to J.Chase. Delay 38s → 37s.'; delay = 37; }, 2500); return {msg: ''}; },
    saw: () => ({msg: 'Thanks. ESPN\'s scoreboard runs about 7s behind the real play; scores now allow for that. TV delay stays 38s.'}),
    delay: (b) => { delay = b.v; return {}; },
    play: (b) => {
      const label = (Object.fromEntries(status().test_buttons[b.league] || [])[b.kind]) || ({win: 'Win'})[b.kind] || b.kind;
      if (b.kind === 'ball' || b.kind === 'opp_ball') {
        ball = b.kind === 'ball' ? 'us' : 'them';
        note('ball', `${ball === 'us' ? 'CIN' : 'PIT'} ball`, 'Who has the ball lights in their colours');
        return {};
      }
      playing = label; playingUntil = Date.now() / 1000 + 8;
      const g = status().game;
      note(g && g.league === b.league ? 'celebration' : 'test', label, `${chosen[`football:${b.kind}`] === 'my_whodey' ? 'Who Dey roar · 12 s' : 'Classic · 8 s'}`
        + (g && g.league === b.league ? '' : ' · then back to how they were'), {test: true});
      return {};
    },
    switch: (b) => {
      if (!['401', '403'].includes(b.id) || b.id === following) throw new Error('That game isn’t on now.');
      following = b.id;
      const g = status().game;
      note('look', `Now following ${g.abbr} vs ${g.opp_abbr}`, 'You switched games in the app. Team colours on');
      return {};
    },
    'activity/clear': () => { activity.length = 0; return {}; },
    stop: () => { playing = null; return {}; },
    'devices/update': (b) => { const d = cfg.devices.find((x) => x.id === b.id); if (d && b.lights) { for (const k of Object.keys(roles)) delete roles[k]; Object.assign(roles, b.lights); } if (d) Object.assign(d, b); return {device: d}; },
    roles: (b) => {   // your roles: lights in one that's gone go to the built-in role of its kind
      const next = (b.roles || []).slice(0, 8).map((r) => ({id: /^r_[a-z0-9]{4,12}$/.test(r.id || '') ? r.id : 'r_' + Math.random().toString(36).slice(2, 8),
        name: String(r.name || '').trim().slice(0, 30) || 'New role', game: ['asis', 'ball'].includes(r.game) ? r.game : 'team'}));
      const gone = Object.fromEntries(myRoles.filter((r) => !next.some((x) => x.id === r.id)).map((r) => [r.id, r.game === 'asis' ? 'flash' : 'team']));
      for (const [k, v] of Object.entries(roles)) if (gone[v]) roles[k] = gone[v];
      for (const sh of mine) for (const id of Object.keys(gone)) delete sh.lanes[id];
      myRoles = next;
      return {roles: allRoles(), lights: {...roles}};
    },
    teams: (b) => { cfg.teams = b.teams; return {}; },
    team_colors: (b) => {   // (as server.py: one colour, both, or reset; a colour back to the team's own is forgotten)
      const key = b.team, own = ownColours(TEAM[key]);
      if (!TEAM[key]) throw new Error('unknown team');
      const want = b.reset ? {} : {...(cfg.team_colors[key] || {})};
      for (const k of ['primary', 'secondary']) {
        if (b.reset || !(k in b)) continue;
        if (!b[k]) { delete want[k]; continue; }
        if (Math.max(...rgbOf(b[k])) < 30) throw new Error('That colour is too dark for lights: they’d just look off. Pick a brighter one.');
        if (hexOf(lift(rgbOf(b[k]))) === own[k]) delete want[k]; else want[k] = b[k].toLowerCase();
      }
      if (Object.keys(want).length) cfg.team_colors[key] = want; else delete cfg.team_colors[key];
      note('colours', `${TEAM[key].abbr} colours changed`, cfg.team_colors[key]
        ? Object.entries(cfg.team_colors[key]).map(([k, v]) => `${k[0].toUpperCase() + k.slice(1)} ${v.toUpperCase()}`).join(', ') : 'Back to the team’s own');
      return {team: key, ...colours(key)};
    },
    team: (b) => {
      const t = cfg.team_settings[b.key] = {...(cfg.team_settings[b.key] || {})};
      for (const k of ['devices', 'watch']) if (k in b) t[k] = b[k];
      return {team: {devices: null, watch: null, ...t}};
    },
    sport: (b) => {
      const s = cfg.sports[b.sport] = {...(cfg.sports[b.sport] || {})};
      for (const k of ['on', 'look', 'opp']) if (typeof b[k] === 'boolean') s[k] = b[k];
      if (['full', 'short'].includes(b.win)) s.win = b.win;
      return {sport: sport(b.sport)};
    },
    settings: (b) => { Object.assign(cfg, b); if (b.delay_preset) cfg.delay.default = cfg.presets[b.delay_preset].delay; return {}; },
    theme: (b) => { cfg.theme = b.v === 'off' ? null : b.v; return {}; },
    identify: () => ({}),
    sound: (b) => { Object.assign(cfg.sound, b); return {}; },
    celebrations: (b) => {
      if ('on' in b) setOn(b.moment, !!b.on);
      if ('show' in b) { if (b.show) chosen[b.moment] = b.show; else delete chosen[b.moment]; }
      if ('left_out' in b) { if (b.left_out?.length) leftOut[b.moment] = [...b.left_out]; else delete leftOut[b.moment]; }
      if ('on' in b) return {moments: momentsNow()};
      return {};
    },
    map: (b) => { lightMap = JSON.parse(JSON.stringify(b.map)); return {map: lightMap}; },
    rows: (b) => { rows = {roles: [...(b.roles || [])], lights: [...(b.lights || [])]}; return {rows}; },
    rules: (b) => { rules = JSON.parse(JSON.stringify(b.rules)); return {rules, ha: true, now: ruleNow(), paused_until: pausedUntil, held}; },
    pause: (b) => { pausedUntil = b.hours == null ? -1 : Date.now() / 1000 + b.hours * 3600; return {}; },
    resume: () => { pausedUntil = null; return {}; },
    'shows/save': (b) => {
      const sh = JSON.parse(JSON.stringify(b.show));
      if (!sh.id || !sh.id.startsWith('my_')) sh.id = 'my_' + Math.random().toString(36).slice(2, 8);
      const i = mine.findIndex((x) => x.id === sh.id);
      if (i < 0) mine.push(sh); else mine[i] = sh;
      return {show: sh, msg: `Saved \u201c${sh.name}\u201d.`};
    },
    'shows/delete': (b) => { const i = mine.findIndex((x) => x.id === b.id); if (i >= 0) mine.splice(i, 1); for (const k of Object.keys(chosen)) if (chosen[k] === b.id) delete chosen[k]; return {}; },
    'shows/try': async (b) => {   // (answers as the lights start: after it they go back to how they are now)
      const start = status().game && sport('football').look ? 'now' : 'team';
      if (start === 'team') await new Promise((r) => setTimeout(r, 1300));   // into team colours first
      playing = b.show?.name || 'Celebration'; playingUntil = Date.now() / 1000 + (b.show?.length || 8);
      const g = status().game;
      note('try', `Play on my lights: ${playing}`, [g ? `In ${g.abbr}’s colours` : null, `${Math.round(b.show?.length || 8)} s`,
        'then back to how they were'].filter(Boolean).join(' · '));
      return {started: true, back: 'was', start};
    },
  };

  return async (path, body) => {
    await new Promise((r) => setTimeout(r, 60 + Math.random() * 120));
    const [p, q] = path.split('?');
    const params = new URLSearchParams(q || '');
    if (body !== undefined) return (POST[p] || (() => ({})))(body) || {};
    if (p === 'status') return status();
    if (p === 'activity') { const after = +params.get('after') || 0, lim = +params.get('limit') || 0; const out = activity.filter((a) => a.id > after); return {items: lim ? out.slice(0, lim) : out}; }
    if (p === 'celebrations') return celebrations();
    if (p === 'rules') return {rules: JSON.parse(JSON.stringify(rules)), ha: true, now: ruleNow(), paused_until: pausedUntil, held};
    if (p === 'ha/entities') return {bed: SENSORS, vacation: VACATION};
    if (p === 'config') return JSON.parse(JSON.stringify(cfg));
    if (p === 'teams') return {teams: (TEAMS[params.get('league')] || []).map((t) => ({...t, on: cfg.teams.includes(t.key), ...colours(t.key)}))};
    if (p === 'ha/catalog') return {entities: ENTITIES.map((e) => ({...live(e), role: roles[e.id] || null})), floors: FLOORS, areas: AREAS, labels: LABELS, rich: true, device: 'ha1', options: {}, map: JSON.parse(JSON.stringify(lightMap)), roles: allRoles()};
    if (p === 'ha/states') return {states: Object.fromEntries(ENTITIES.map((e) => { const x = live(e); return [e.id, {on: x.on, rgb: x.rgb, bri: x.bri, available: x.available}]; }))};
    if (p === 'sounds') return {builtin: {horn: 'Goal horn', horn_crowd: 'Goal horn + crowd', airhorn: 'Air horn', crowd: 'Crowd cheer', charge: 'Charge! bugle', fanfare: 'Victory fanfare', whistle: 'Referee whistle', drums: 'Stadium drums', sad: 'Sad trombone'},
      custom: ['who-dey-chant.mp3'],
      categories: {big: {label: 'Big score (touchdown, goal, home run)', default: 'horn_crowd'}, small: {label: 'Small score (field goal, two-point)', default: 'airhorn'},
        start: {label: 'Game start (kickoff, puck drop)', default: 'charge'}, flag: {label: 'Penalty / challenge flag', default: 'whistle'}, win: {label: 'Win', default: 'fanfare'}, opp: {label: 'Their score', default: null}}, speakers: []};
    if (p === 'speakers') return {speakers: [{id: 'media_player.family_room_sonos', name: 'Family room Sonos', room: 'Family room', announce: true, on: true}, {id: 'media_player.kitchen_nest', name: 'Kitchen display', room: 'Kitchen', announce: false, on: false}]};
    if (p === 'preview') return {devices: []};
    if (p === 'scan') return {running: false, found: [], at: 0};
    return {};
  };
}
