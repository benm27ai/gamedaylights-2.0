# How GamedayLights works

GamedayLights watches a live game and makes your lights celebrate when your team scores, **at the moment
you see it on your TV**. That timing is the hard part, and most of this page explains it. The rest
covers how the effects are drawn, how each kind of light is driven and put back afterwards, and how
setup finds your lights.

<p align="center">
  <img src="images/touchdown.gif" width="250" alt="Touchdown effect on a virtual tree">
  <img src="images/goal.gif" width="250" alt="Hockey goal effect">
  <img src="images/opponent.gif" width="250" alt="Opponent field goal in their colours">
</p>

*These are rendered from the real effect code onto a virtual 250-LED tree (`tools/render_demo.py`).*

---

## The pieces

```mermaid
flowchart LR
    ESPN[(ESPN scoreboard<br/>+ play-by-play)] -->|poll every 3-10 s| Engine
    Phone[Phone web page] <-->|taps, settings, status| Server[Web server]
    Server <--> Engine[Game engine]
    Engine -->|frames, 20 fps| Pixels[Twinkly / preview]
    Engine -->|light and switch services| HA[Home Assistant]
    Engine <--> Data[(data/config.json<br/>data/state.json)]
```

It's one Python process using only the standard library:

| Module | Job |
|---|---|
| `engine.py` | The game loop: polls scores, schedules effects, drives the lights |
| `leagues/` | ESPN client, plus the rules for each sport (what a score means, which plays to calibrate against) |
| `effects.py` | Every animation as a function of time and LED position, plus the between-game themes |
| `drivers/` | Home Assistant (lights, switches and speakers), Twinkly, Sonos and the on-screen preview |
| `rules.py` | House rules: bedtime, vacation mode, Limelight shows and quiet rooms |
| `discovery.py` | Finds lights on your network |
| `server.py`, `web/` | The JSON API and the interface (plain JavaScript modules, no build step) |

## Following the game

Supported: **NFL, college football (FBS), NHL, NBA, MLB** and soccer (**Premier League, MLS, LaLiga,
Bundesliga, Serie A, Ligue 1, Champions League**).

The engine polls ESPN's scoreboard for every league you follow: every 10 seconds normally, and every
3 seconds while one of your games is being played.

- **When the lights come on:** a game "starts" for the lights an hour before kickoff (you can change
  this). Your lights switch to soft stripes in your team's colours.
- **Two games at once:** if two of your teams play at the same time, the lights follow the team higher in
  your list. The Game page lists your other games on now, and **Switch the lights** moves them to one of
  those (from one team's colours straight to the other's, with no blink back to how they were). When the
  game they're on ends, they move on by themselves: as soon as its result has played (the win, or the
  loss), to the next of your games that's on. So when the Titans win and the Ravens are in overtime, the
  lights go to the Ravens straight after the Titans' win, instead of staying in Titans colours.
- **Opponent scores:** these get the same effect in the *opponent's* colours, a bit shorter. You can
  turn this off in setup.
- **When the game ends:**
  - **Win:** a two-minute victory show. After that the lights move to your next game if one's on; if not,
    your between-games theme comes on if you picked one, or the lights stay in team colours for a couple
    of hours.
  - **Loss (or a draw):** the lights fade out and go straight back to normal.
- **"Lights off for this game":** turns them off for the rest of that game only.
- **Activity:** everything the lights do is noted, newest first: each celebration and the moment that set
  it off (with the score), test buttons and Play on my lights, team colours going on and off, the lights
  going back to how they were (and why), a move to another game, and anything a house rule held back or
  that's switched off on the Celebrations page. The **Activity** page shows the last 400, by day, with
  filters; the Game page shows the latest few. It's kept in `activity.json` beside the settings, so it
  survives a restart.

Scores are detected by watching the score itself change, not by parsing commentary. Each sport
decides what a change means:

- **Football (NFL and college):** the size of the jump says what happened. 6+ is a touchdown, 3 a field
  goal, 2 a two-point conversion or safety, 1 an extra point.
- **Hockey and soccer:** every change is a goal.
- **Basketball:** scores come too often to celebrate every basket, so only these count:
  - your team **taking the lead**;
  - a **run** of 8+ unanswered points (once per run);
  - a **buzzer-beater** (you score as the clock runs out).

  Plus the tip-off and the win.
- **Baseball:** every **run**. A **home run** gets a bigger effect, and a **grand slam** the biggest.
  It's a home run if ESPN's last-play text says so; if the play-by-play arrives before the effect plays,
  it can still upgrade a run to a home run.

## The hard part: matching your TV

Your TV is behind the real game: a few seconds on an antenna, up to a minute on some streaming apps.
ESPN's scoreboard is behind the real game too, by a different amount. If the lights fired when ESPN
updated, they would spoil goals on slow streams and be late on antennas.

So the engine works out **when the play really happened**, then adds **your TV delay**:

```mermaid
sequenceDiagram
    participant Field as The real game
    participant ESPN as ESPN scoreboard
    participant App as GamedayLights
    participant TV as Your TV
    Field->>Field: Goal! (time T)
    Field-->>ESPN: score updates about feed_lag s later
    ESPN-->>App: seen on the next poll
    Note over App: T ≈ seen − feed_lag<br/>schedule at T + delay
    Field-->>TV: shows on your screen at T + delay
    App->>TV: lights fire at the same moment
```

### Step 1: a first estimate

When a poll shows the score changed at time `now`:

```
show_at = now − feed_lag + delay
```

`feed_lag` is how far ESPN's scoreboard usually trails the real play (it starts at 8 s and is learned,
see step 2). `delay` is your TV delay.

### Step 2: refining from the play-by-play

A minute or two later ESPN posts the play itself, with a **wallclock**: the real time it happened. When
it appears, the engine:

1. Moves the effect to the exact time (if it hasn't played yet):
   `wallclock + after_play + delay`. `after_play` is how long after that timestamp the score becomes
   visible on TV:
   - **Football** timestamps the snap: 6 s for a touchdown, 4 s for a field goal, 3 s for an extra
     point, 5 s for a two-point play.
   - **Hockey and soccer** timestamp the goal itself: 0 s.
   - **Basketball:** 1 s.
   - **Baseball** timestamps the pitch: about 4 s for a home run, 5 s for other runs.
2. Learns `feed_lag` from how late the scoreboard was this time, averaged with what it knew before.
   It only learns from 0–20 s gaps: a longer one means a replay review held the score up, which says
   nothing about normal lag.

### Step 3: calibrating your delay with a tap

On the game page there's a big green button. You tap it the instant you see the matching moment on TV:

| Sport | Button | Matched to |
|---|---|---|
| Football | **Snap!** | Snaps |
| Hockey | **Puck drop!** | Faceoffs |
| Basketball | **Basket!** | Any basket, either team |
| Baseball | **Pitch!** | Pitches |
| Soccer | **Kick-off!** | The kick-off of each half |

1. You tap the button. The app notes the time.
2. It waits until ESPN has posted plays from after your tap (up to 4 minutes).
3. It looks at those plays from the 3 minutes before your tap, and picks the one whose gap to your
   tap is closest to your current delay.
4. Your delay becomes `tap time − that play's wallclock`, to the second.

Each league keeps its own delay, so a hockey channel and a football stream can differ. Two or three
taps are enough.

- **Frequent plays** (faceoffs, baskets, pitches) can come every 20 seconds or so. The clearest ones to
  tap have a gap before them: the first one after a stoppage, or the start of a period.
- **Soccer** only has two plays the app can match to per match. ESPN only timestamps key events, so the
  kick-off of each half is the one that works.

### Other ways to set it

- **Preset:** setup asks how you watch (antenna, cable, live TV app, streaming) and starts from a
  typical delay for that.
- **Clock slider:** during play, drag until the game clock on the page matches the one on your TV.
- **"I just saw the score on TV!":** tap it when a score appears. If you've calibrated with taps
  recently, this fine-tunes `feed_lag`; if not, it sets the delay directly.

## Drawing the effects

Every addressable light is treated as a list of LEDs, each with a **height** `y` (0 at the bottom,
1 at the top) and an **angle** `a` (0–1 around the tree). Every animation is a function of the time and
those two numbers, so the same touchdown works on any device:

- A **Twinkly** tree uses the 3D shape you mapped in the Twinkly app.
- A string **wound round a tree** is laid out as a spiral.
- A **straight strip** (set in Settings › Connections) gets `y` = position along the strip, so "fill the
  tree from the bottom" becomes "fill along the roofline".

**During the game** the lights show two stripes of your team's accent colour spiralling slowly up
through the base colour, with occasional soft glints. There are no black gaps or hard sparkles,
because that read as blinky. For colours that mix well (gold and gold) the stripes blend smoothly; for
colours that don't (blue and red would make pink) they fade gently through dark instead.

**Team colours** come from ESPN, brightened for LEDs: dark navy looks like nothing on an LED. A few
teams have hand-tuned colours in `colors.py`. Pull requests that tune more teams are welcome.

You can choose your own for any team, either colour or both (`team_colors` in the config: team key to
`{"primary", "secondary"}`, `POST /api/team_colors` with `team` and a colour, `null` for the team's own, or
`reset`). They win over ESPN's and the tuned ones everywhere `colors.palette()` is used: the team look,
celebrations, who has the ball, their scores, Twinkly and the previews. A change during a game reaches the
lights at once (the engine's `recolour`). A colour is shown at full brightness, like ESPN's; one too dark to
show (its brightest channel under 30 of 255) is refused, and one that comes out the same as the team's own is
forgotten. The **Teams** page shows each team's two colours as the lights wear them, with **Change**; the
**Game** page shows this game's (or the next one's) two teams side by side and says when they look alike on
lights (OKLab distance under 0.08 between the primaries, or between both colours, either way round).

| Event | Pixel effect (Twinkly, preview) | Length (theirs) | Home Assistant lights (default celebration) |
|---|---|---|---|
| Touchdown | Fill from the bottom, strobe with a white wave, settle | 15 s (12 s) | Swell |
| Field goal | 3 pulses shooting up like a kick | 6 s (5 s) | Glow |
| Extra point | Gentle pulse | 2.5 s (2 s) | Nod |
| Two-point / safety | Pulse | 4 s (3 s) | Glow |
| Kickoff / puck drop / tip-off / first pitch | Ball climbs the tree, burst, spinning stripes | 10 s | Sunrise |
| Penalty / challenge flag | The flag drops and waves | 5 s / 7 s | Flag wave |
| Football: first down (ours) | Gentle pulse | 4 s | Chains |
| Hockey goal | Red goal lamp spins round, then a team-colour strobe | 15 s (10 s) | Swell |
| Soccer goal | Touchdown burst | 15 s (10 s) | Swell |
| Basketball: lead change | Field-goal pulses | 6 s (5 s) | Glow |
| Basketball: run | Touchdown burst | 12 s (10 s) | Swell |
| Basketball: buzzer-beater | Touchdown burst | 15 s (12 s) | Swell |
| Baseball: run | Field-goal pulses | 6 s (5 s) | Glow |
| Baseball: home run | Ball climbs the tree, then a burst | 10 s (8 s) | Swell |
| Baseball: grand slam | Touchdown burst | 15 s (12 s) | Swell |
| Their scores (if on for that sport) | The same as ours, in their colours | as above | Glow for a big one, Nod for the rest |
| Win | Victory spiral with sparkles | 2 min (10 s if short) | Victory, repeated |
| Loss | Fade out | 8 s | Fade out |

**First downs** come from the scoreboard's down and distance, read every few seconds with the score. It's
a first down when your team has the ball before and after, nobody scored, and either the down goes back
to 1st from a later down, or it's 1st down again with a fresh distance (a long gain on first down, or a
penalty that gives a new set). A penalty that keeps the same set changes the distance by exactly the
yards it moves the ball (1st & 20 after holding, 1st & 5 after offside), so it doesn't count; nor do
interceptions, fumbles, punts and kickoffs. It's timed to the TV the same way a score is. On by default;
the **First down** switch on the Celebrations page's Football tab turns it off.

**Who has the ball** (football) comes from the same down-and-distance reading: when it changes hands
(a drive starts, a turnover), lights in a **Who has the ball** role change to the colours of the team that
has it, timed to the TV like a score. A reading without a team on the ball (between plays, at times)
changes nothing. These lights are team-colour lights otherwise: in a celebration they play like a
team-colour role, then go back to whose ball it is. At kickoff they start in your colours, and at the end
of the game they go back with the rest. Pick them in the **Who has the ball** row at the top of the
Celebrations page's Football tab: ticking a light there puts it in a Who has the ball role (made for you
the first time), unticking it puts it back in Team colours. The row's switch (`football:ball` in
`moments_off`) turns it off: the lights then stay in your team's colours, and the Game page still says who
has the ball.

**Their scores.** Each kind of score of theirs is a moment of its own (`football:opp_td`,
`hockey:opp_goal`, `basketball:opp_run` ...), with its own celebration, lights and switch, played in their
colours and a little shorter. Whether they play at all is set for the whole sport (`opp` in that sport's
settings, the switch at the top of Their team on its tab): on, their scores play in every one of your
teams' games in that sport. A sport you haven't set follows `celebrate_opp`, the old setting for every
game. When the other team is one of yours too, its scores always play. Settings from before 2.0.0b10 had
one "Their score" moment (`opp`); its celebration and lights are copied to each of these when the app
starts.

### Celebrations on Home Assistant lights

Zigbee, Z-Wave and Wi-Fi bulbs behind Home Assistant can't take 20 frames a second, and hard colour
cuts on them look harsh. So on those lights each moment plays a **celebration**: a short timeline with a
lane for each light role and blocks on each lane. Every block is a few
commands that use the bulb's own `transition`, so the bulb fades smoothly by itself:

| Block | What the lights do |
|---|---|
| Glow | Fade into a colour and hold it |
| Breathe | Swell between two brightnesses or colours, one breath every 1.6 s or slower |
| Dance | Neighbouring lights trade two colours, crossfading, every 0.8 s or slower |
| Fade | Start in one colour and drift to another across the block |
| Flash | On and off, never faster than once every 0.8 s |
| Chase | A light travels from one light to the next in map order (forwards, backwards or back and forth); each light it leaves settles to a second colour. One step every 0.3 s or slower |
| Sparkle | Lights pop up one at a time in a shuffled order (every light once a round, the same order every time) and settle back |
| Dark | Fade off |

Commands to the same lights are always at least 0.3 s apart. Colours are the team's primary and
secondary (the flag's colour for flags), white, any colour you pick, or **Current**: each light as it was
when the celebration began, with its own brightness (a team light's is the team look). So a fade can start
from how the lights are, and a chase can leave each light as it found it. After a celebration the team
lights blend back into team colours (or stay as they ended, for the loss), and flash lights that were on
go back exactly as they were, over the celebration's **Fade back over** time (1.5 s unless you change it,
up to 30 s). When the lights were taken for that one celebration only (**Play on my lights** with no game
on or with the game's team colours off, a test button with no game on, or any celebration in a game with
team colours off), the team lights fade straight back to exactly how they were too, over the same time
(the driver's `brief` take-over: `give_back()` puts each light back as it was saved, a light that was off
fades out, and `release()` then leaves them be). In a game with team colours on, **Play on my lights** and the
test buttons only borrow the team lights: `lend()` notes how each one is right now, and after it they fade
back to exactly that, with whatever you changed since the game began, not to the team look (`end_loan()` sees
to any still out: cut short, or a celebration that stays as it ends). What was saved before the game isn't
touched, and a real score still blends back into team colours.

**Between blocks** is set for each celebration (`gaps` in the show): **Hold the look** (`hold`, the
default for built-in ones: a light keeps the look its last block left it in until its next block),
**Off** (`dark`, new celebrations: a light is off before its first block, between blocks and after its
last one until the celebration ends, like a stage show, so blocks can hop from light to light) or **As
they were** (`current`: back to how each light was, a team light to the team look). When a block ends
and nothing follows, the light goes off (or back) over 0.4 s, if there are at least 0.3 s before the next
block. A lane with no blocks at all leaves its lights alone whichever you pick, which is how a light sits
a celebration out: the crossed-out eye on a light's row gives it an empty lane of its own.

**Celebrations** in the sidebar has a tab for each sport you follow, then **Lights** (who does what) and
the **Library**. Everything about what the lights do is set there, sport by sport, the same for every team
you follow in that sport; the Teams page only has who you follow, their order, how you watch them and which
devices their games use. A sport's tab has a switch of its own and four parts: **The game** (team colours
during the game, in football who has the ball, the start, flags), **Your team** (each kind of score, first
downs), **Their team** (each kind of score of theirs, under one switch for the whole sport) and **The
result** (the win, with how long it runs, and the loss; `football:win`, `hockey:loss` ...). Each moment has
a switch: off, nothing plays for it and the lights carry on as they were (the engine skips it, and logs
why; the test buttons still play it). The two flags share one setting (`flags`) with a switch each: switch
on a challenge flag and `flags` comes on with it, while the penalty flag stays off. The moments switched off
are kept in `moments_off`. Each moment's **Lights** button says which lights join in
("All lights", "5 of 18"); the rest stay as they are for that moment.

Pick a celebration for each moment, or open any of them in the timeline editor:
drag blocks to move them, drag their edges to resize, double-click a lane to add one, preview it on
your own lights in the page, and **Play on my lights** to try it for real. `POST /api/shows/try` answers
as the lights start, with `back` (`"was"`: they go back to how they were just before; `"team"`: to team
colours, in a game, if Home Assistant couldn't say how they were) and `start` (`"now"` in a game with team
colours on, else `"team"`: they settle into team colours first), and the preview plays along from then: with
`"was"`, it ends with each light as it was just before (its live state from Home Assistant), and lights left
as they are join in only if they're on. Select several blocks, on any
rows, with Shift-click (Ctrl or ⌘ too) or by dragging a box round them on empty timeline; on a touch screen,
turn on **Select** first, then tap them or draw the box. Ctrl/⌘+A selects every block. Drag any selected
block and they all move together: left or right in time (each stays between the blocks around it), or up
and down onto other rows, keeping their rows apart. Dragged straight up or down (within 8 px sideways),
they keep their timing. Onto another row they **move** or **copy**, as set above the timeline (Alt, or
Option on a Mac, does the other while you drag; `gdl.cb.drop` in the browser remembers it): they land where
you drop them, over what's there, and blocks they overlap are cut back or split. A row that was following
its role gets blocks of its own first. With blocks selected, the arrow keys nudge them in time (Shift: a
whole second) or move them a row up or down, Delete removes them, and the side panel gives them all one
effect or colour.

**The rows' order** is yours: drag a row by its name, a light among the lights of its role, or a role (with its
lights) among the roles. On a touch screen, press and hold the name first; with the keyboard, the handle at its
left takes the up and down arrows. It's one order for every celebration, kept in `rows` in `config.json`
(`{"roles": [...], "lights": [...]}`, `POST /api/rows`); rows not in it come after, in their usual order (lights
in map order), and **Reset rows** empties it. It's only how the timeline looks: the order lights play in is
still the map's.

**Duplicate** (on each card in the Library, and in the editor's settings) starts a new, unsaved celebration
as a copy of another, yours or a built-in one, to make a different one from; from the editor it carries the
changes you haven't saved, and the original stays as it was saved. Zoom with a pinch (trackpad or touch screen), Ctrl/⌘
+ scroll, the − and + in the timeline's corner, or the + and − keys; 0 fits the whole celebration again.
Zoomed in, blocks snap to 0.05 s instead of 0.1 s. Built-in ones are saved as
your own copy. The logic is `gamedaylights/shows.py`, with a copy in `web/app/shows.js` for the
preview; a test checks the two agree.

**A sport's own settings** are kept in `sports` in `config.json` (`"football": {"on": true, "look": true,
"opp": true, "win": "full"}`; a sport not there has these, with `look` and `opp` from the old `game_look`
and `celebrate_opp`). **The sport's switch** (`on`): off, the lights do nothing in its games, not even team
colours, and the Game page still follows the score; switched off mid-game, the lights go back as they were
at once. When two of your teams play at once, one in a sport that's on wins over one that's off.

**Team colours during the game** (the first row of each sport's tab, `look`): on, lights in a team-colours role wear the team's colours from `pregame_minutes` before the
start to the end, and lights in a Who has the ball role show who has it. Off, every light stays as it is
during the game: a celebration takes the lights it needs, plays, and gives them back as they were. Switching
it mid-game takes effect at once.

Settings from before 2.0.0b11 had these per team (`mode`, `win` and `opp` in `team_settings`, set on the
Teams page) and the win and loss once for every sport (`win`, `loss`). When the app starts they move over:
a sport whose teams were all "Just the win" (`mode: wins`) gets team colours off and every moment but the
win off; its their scores are on if they were on for any of its teams; its win is short if any team's was;
and the celebration and lights chosen for the win and the loss are copied to each sport's.

**Changing your lights mid-game.** Picking or unpicking a light, or moving one to another role, makes the
engine rebuild only the Home Assistant connection, and the new one takes over from the old (`adopt` in the
driver): lights still in the team look aren't touched, a light no longer in it goes back to how it was, and
a light new to it is left alone until the next game. Other devices, Twinkly say, carry on untouched.

**Light roles.** Every picked light has a role. Two are built in: **Team colours** (colour lights only;
team colours all game, and the celebration's Team colours lane on every score) and **Flash on scores**
(any light; left as it is, then the Flash lane). A light you pick starts in the one for its kind. Which
role each light is in, and your own roles, are set on the Celebrations page, under **Lights** (the Lights
page only picks which lights GamedayLights may use). You can add up to eight roles of your own,
such as Tree or TV strip, and each one is either team colours all game or left as it is. In a celebration
your role plays the Team colours or Flash lane, whichever it's like, until you give it a lane of its own
(**Own lane for …** in the editor copies the lane it was following, to start from). A lane of its own
with no blocks leaves those lights as they are. Lanes for team-colour roles last the whole celebration
(a repeating one, like Victory, repeats them) and blend back to team colours; the others play once and go
back as they were. A white or on/off light can't be in a team-colour
role, so it plays the Flash lane. Roles are kept in `config.json` under `roles` (`[{id, name, game}]`,
ids like `r_tree01`); each light's role is in the Home Assistant device's `lights` map, and each
celebration's lanes are keyed by role id. Deleting a role moves its lights back to the built-in role of
the same kind and drops its lanes.

**A row for every light.** Under each role's row the editor lists that role's lights, in map order. A
light plays its role's blocks until you give it **Own blocks**, which starts from a copy of what it was
playing; its own lane is kept under the light's entity id (`light.kitchen_pendant`) in the celebration's
lanes. Lights that play the same lane play it together: a dance alternates across them and a chase runs
through them in map order, so a light with blocks of its own drops out of its role's chase. A show
command is for every light on its lane or for `part: [k, m]`, lights k, k + m, k + 2m … in map order
(dance uses `[0, 2]` and `[1, 2]`; a chase step on a lane of n lights is `[i, n]`), so the Python player
and the browser preview need to know how many lights play each lane.

**Which lights join in** is chosen per moment, with the button beside each one on the Celebrations page.
A penalty flag can light just the basement while a touchdown lights the whole house. A light that sits a
moment out is left exactly as it is (a team light stays in team colours), and the dance pairs up only
the lights that join in. Twinkly lights can sit a moment out as well; they keep their team pattern.
Kept in `config.json` under `left_out`, by moment.

### The light map

**Lights › Map** is a floor plan for each Home Assistant floor (one plan if you don't use floors). Rooms
are your areas, placed on a 24 × 16 grid the first time and moved or resized from there; each picked
light starts in the middle of its room until you drag it to where it is. Lights with no area wait beside
the map until you place them. The map draws what each light shows right now, and **Play it here** runs
a moment's celebration on it, so you can watch one without the real lights. The timeline editor and the
light chooser use the same map.

The map also decides the order lights play in: each floor, left to right, then top to bottom. Team
colours alternate between neighbours in that order, and a dance trades colours between them, so the
colour moves across the room instead of jumping about. Kept in `config.json` under `map`
(`gamedaylights/lightmap.py`); `web/app/floorplan.js` draws it, with the glow from Limelight's room
preview.

### Between games

<img src="images/themes.gif" width="250" align="right" alt="Themes">

Between games, pick one of 24 ambient themes (holiday ones for now), or shuffle them every few minutes.
A game takes over when it starts, and the theme comes back afterwards. Themes run on addressable
lights (Twinkly and the preview); Home Assistant lights are left alone between games.

<br clear="right">

### Music

While a theme is on, music can take over: the [music visualizer](music.md). The audio comes either from an
AirPlay receiver (shairport-sync writes the raw audio to a pipe; GamedayLights reads it) or from the
phone's microphone (the game page analyses it in the browser and sends only levels). Either way the music
is split into eight frequency bands, bass to treble, each scaled to its own recent range so the highs move
as much as the bass, plus a beat from sudden jumps in the bass. Levels are smoothed (up in about 60 ms,
down over 350 ms, and a calmer half-second version for the smooth styles) so nothing flickers. The AirPlay
receiver also passes on the album cover, and its most striking colours become the visualizer's.

## Driving the lights

Before taking over a device, GamedayLights saves how it was. Afterwards it puts it back exactly. The saved
state is written to `data/state.json`, so a crash or restart mid-game still restores your lights
properly.

| Device | How it's driven | What's saved and restored |
|---|---|---|
| **Twinkly** | Logs in to the local API, switches to realtime mode, streams frames over UDP port 7777 (protocol v1, v2 or v3 depending on firmware; RGB or RGBW) | The mode it was in (movie, playlist, effect, off ...) |
| **Home Assistant** (any light it controls: Hue, Zigbee, Z-Wave, Matter, Govee, WLED ...) | REST API: `light.turn_on` / `turn_off` (and `switch.*` for switches). In the add-on it uses the Supervisor's token; elsewhere a long-lived access token. Each picked light has a role: **team colours** (colour lights: team colours all game, and the celebration's team lane) or **flash on scores** (left alone except for the celebration's flash lane, and only if it's on: colours on colour lights, brightness on white lights, on/off on plain lights and switches) | On/off, brightness and colour in the light's own colour mode (hs, xy, rgb/rgbw/rgbww, colour temperature, or the white channel of an RGBW light in its white mode) |
| **Preview** | Drawn in the web page | Nothing to restore |

Twinkly lights get frames at 20 per second. Home Assistant lights get a few commands a second at most,
each with a fade, because they go through radios and hubs that are rate-limited.

Whenever Home Assistant lights go back to how they were (lights left as they are after a celebration, team
lights at the end of a game or after a one-off celebration, a room going quiet), each one is checked once
its fade back has ended (`check_back()` in the driver, 1.5 s after the fade). A light Home Assistant still
shows differently, give or take the rounding bulbs do, is sent it again at once, the colour and then the
brightness, up to three times 2.5 s apart. That covers a command lost on a busy Zigbee network just after
a celebration went to every light, and bulbs that drop the colour when it fades together with the
brightness. Until the check is done, a light counts as how it should be, so a celebration that starts in
the meantime saves that and not a half-way state. A light you switch off, or that a celebration or the
team look takes, during the check is left alone. **Activity** says when a light needed telling twice, and
shows a problem if one still didn't go back.

Version 2.0 dropped the direct drivers for Hue, Govee, Nanoleaf, WLED and the Hue Sync Box: those lights
work through their Home Assistant integrations instead.

## House rules

**House rules** decide when the lights hold back. The engine checks them before every celebration and
through the game, with one template call to Home Assistant (`gamedaylights/rules.py`). If Home Assistant
can't be reached, nothing is held back.

- **Bedtime.** Bed or sleep sensors: `binary_sensor`, `input_boolean` or `switch` entities, on when
  someone's in bed. With **everyone's in bed**, every sensor must be on (one that's unavailable means no
  hold); with **anyone's in bed**, one is enough. While it holds, a score sets off no celebration and no
  sound, and the win plays nothing; team colours stay as they are.
- **Vacation mode.** Either the app's own (from the Game page or House rules: a day, three days, a week,
  or until you turn it off) or a Home Assistant entity: a switch, helper or binary sensor that's on, or an
  alarm panel armed for vacation. No game lights and no themes; a game in progress lets go of the lights,
  and if a game's still on when vacation mode ends, the lights join in.
- **Limelight shows.** [Limelight](https://github.com/benm27ai/limelight) has no entities, so
  GamedayLights asks it over Home Assistant's websocket API (`limelight/engine/status`, with a small
  standard-library client in `drivers/ha_websocket.py`). While a show plays, scores set off no celebrations; a game
  that starts mid-show leaves the lights to the show and takes them when it ends. If Limelight isn't
  installed, it asks again every ten minutes.
- **Quiet rooms.** A Home Assistant area with quiet hours (`from` and `until`, over midnight is fine;
  the same time for both means all day), on Home Assistant's own clock. A quiet room's lights sit out
  celebrations and team colours. When quiet time starts mid-game they go back to how they were before
  the game; when it ends they come back in team colours.

The test buttons on the Game page always play, whatever the rules say. When a rule holds a celebration
back, the Game page says so for half an hour. Kept in `config.json` under `rules`.

## Setup

The first run walks through five steps; everything can be changed later.

1. **Home Assistant.** Inside the add-on it's the Home Assistant the add-on runs in, with no token.
   Elsewhere, give its address and a long-lived access token from your profile.
2. **Lights.** The picker reads Home Assistant's registries in one template call: every light and switch
   with its area, floor, labels, integration and maker. Search, filter and tick lights (or a whole
   room). Ticking a light changes nothing on it: it only lets GamedayLights use it, and what it does is
   set on the Celebrations page. **Blink** flashes a light so you can find it. Groups are hidden by default, so
   no bulb is driven twice; switches are hidden until you turn them on. Older Home Assistant versions
   without floors and labels still get rooms.
3. **Teams.** Pick a league, then tap teams; there's a search box for big leagues like college football.
   You can mix leagues; the order sets priority.
4. **Your TV.** Pick how you watch, for a starting delay.

Twinkly lights are found on the network (they answer a UDP broadcast on port 5555) or added by address
in **Settings › Connections**, which also adds the on-screen preview.

The **Game page** shows the score, the Snap! button and the TV delay, what's on the lights, test buttons
for every effect, and the between-game themes and music visualizer. With a preview device it also draws
the virtual tree live, so you can try everything without any lights. Add `?demo` to the address to see
the whole interface with a made-up house and game.

## Your data

- Everything lives in `data/` (or `$GAMEDAYLIGHTS_DATA`):
  - `config.json`: your choices (teams, lights, celebrations, the light map, house rules), including a Home Assistant
    token if you gave one. Written readable only by you.
  - `state.json`: learned delays and lights saved mid-game.
- The browser never receives the token.
- The web page has **no login**. Run it on your home network, not exposed to the internet.
- The only outside service contacted is ESPN (scores, team logos).

## Limits and honesty

- ESPN's API is **unofficial and undocumented**. It has been stable for years, but it can change
  without notice.
- Scores reach ESPN some seconds after the real play. If your TV delay is shorter than that (antenna,
  sometimes cable), a score can't fire *before* you see it; it fires as soon as ESPN has it.
- The timing model was tuned on real NFL games. Every other league uses the same model and has been
  checked against ESPN's recorded data, but not yet against a live broadcast. In particular:
  - **Baseball home runs:** recognising one as it happens depends on ESPN's last-play text. Otherwise
    it may show as a plain run.
  - **Basketball buzzer-beaters:** these rely on catching the clock at zero in the same poll.
  - **Soccer:** calibration has only two kick-offs per match to match against.

  Reports are welcome.
- Discovery uses broadcast and multicast, which only reach your own network segment. In Docker that
  needs `network_mode: host`.

## Extending it

**A new league** is a subclass of `League` in `gamedaylights/leagues/__init__.py`. It needs:
- the ESPN path (e.g. `basketball/wnba`);
- `classify()`: what a score change means. Or, for anything more than "each score is an event",
  `detect(prev, game, memo)`. That returns `(side, kind, delta)` events and has a per-game `memo` for
  running state; it's how basketball finds lead changes and runs. `refine(kind, play, delta)` can
  upgrade an event once its play-by-play arrives (how baseball spots home runs);
- an `events` table: which effect each event plays;
- `after_play`: when each kind of score becomes visible on TV;
- `is_tap_play()`: which plays a calibration tap should match.

**A new light type** is a `PixelDriver` (stream frames) or `SceneDriver` (send colour commands) in
`gamedaylights/drivers/`, with `start`, `take_over`, `release` and `send` (pixels) or `team` / `effect`
(scenes). Register it in `drivers/__init__.py` and, if it can be discovered, add a finder in
`discovery.py`.

Run the tests with `python3 -m unittest discover -s tests`. They include a scripted game that checks
the timing end to end.
