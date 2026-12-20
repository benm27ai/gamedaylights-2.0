<p align="center"><img src="docs/images/logo.svg" width="96" alt="GamedayLights logo"></p>

# GamedayLights 2.0

**Your Home Assistant lights celebrate when your team scores, at the moment you see it on your TV.**

> A fork of [roundmango/gamedaylights](https://github.com/roundmango/gamedaylights) (MIT licence; the
> original copyright is kept in [LICENSE](LICENSE)), rebuilt around Home Assistant with a new interface.
> [SPEC.md](SPEC.md) has the plan; [CHANGELOG.md](CHANGELOG.md) has what's changed.

<p align="center"><img src="docs/images/v2-game.png" width="860" alt="The Game page: a live scoreboard, TV sync and what's on the lights"></p>

Touchdowns and goals set off a celebration in your team's colours. While the game is on, your lights
stay in team colours. Between games, pick an ambient theme, or let the lights dance to music.

- **Timed to your TV, not the live feed.** Lights fire when the score is on *your* screen, never before.
  Tap **Snap!** or **Puck drop!** a couple of times during a game and the app matches your taps to the
  play-by-play, setting your TV delay to the second.
- **Any light in Home Assistant:** Hue, Zigbee (ZHA or Zigbee2MQTT), Z-Wave, Matter, Govee, WLED, LIFX
  and the rest, through their Home Assistant integrations. Twinkly lights connect directly too, for effects
  that run pixel by pixel.
- **A light picker built for big houses:** search; filter by floor, room, label, brand, colour / white /
  on-off and what's on now; pick a whole room at once; see each light's colour live; blink one to find it.
  Groups are hidden by default so no bulb is driven twice. Switches can join in: a plug with a goal lamp
  on it flashes on scores. Picking a light only lets GamedayLights use it; it never changes the light.
- **Light roles, set with the celebrations:** **team colours** (the whole game, and the full celebration on
  every score), **flash on scores** (left as it is, and joins in when your team scores if it's on), or roles
  of your own, like Tree or TV strip, each with its own lane in a celebration. Switch off **Team colours during
  the game** for a sport and every light stays as it is until a celebration plays.
- **A map of your house:** rooms from Home Assistant, each light where it really is. It shows what your
  lights are doing now, plays celebrations so you can watch them without the real lights, and sets the
  order lights play in: a dance moves from one light to its neighbour.
- **The right lights for each moment:** a penalty flag can light just the basement while a touchdown
  lights the whole house. Lights that sit a moment out keep doing what they were doing.
- **House rules:** no celebrations once everyone's in bed (from your bed or sleep sensors); nothing at all
  in vacation mode, set here or followed from Home Assistant; no celebrations while a
  [Limelight](https://github.com/benm27ai/limelight) show plays; and quiet hours for any room, so the
  bedroom sits games out after 10 PM.
- **Smooth celebrations, and a timeline to make your own:** every change fades on the bulb itself and
  nothing flashes faster than about once a second. Pick a celebration for each moment (touchdown, goal,
  kickoff, win ...) on a tab for each sport, with your team's scores and theirs set apart, the lights each one uses, and a
  switch to turn off the ones you don't want; or open one in the
  timeline editor: drag blocks (glow, breathe, dance, chase, sparkle, fade, flash, dark) on a row for each
  light role and each light, select several across rows and drag them together, in time or up and down
  onto other rows, duplicate a celebration to start a new one from it, pinch to zoom in to a twentieth of a second, turn
  lights off between blocks so light hops from lamp to lamp, start a block from each light's current
  colour, set how slowly they fade back at the end, preview it on your own lights in the page, then play
  it for real.
- **Leagues:** NFL, college football, NHL, NBA, WNBA, MLB, and soccer from the Premier League and MLS to
  the World Cup, with the cups and international competitions in between.
- **Each sport celebrates its own way:** touchdowns, field goals, (calmly) your first downs, and lights
  that show who has the ball; the goal
  lamp; lead changes, runs and buzzer-beaters (not every basket); runs, home runs and grand slams.
- **Set sport by sport:** team colours all game for football, just the goals and the win for hockey, or a
  whole sport switched off; their scores on or off for the sport; a full or short win. Each team keeps its
  own TV delay, for a team you watch a different way.
- **Sounds (optional):** a goal horn, whistle or fanfare on your Home Assistant speakers, timed with the
  lights; or upload your team's own song.
- **A music visualizer between games:** from AirPlay or your phone's microphone. [Music guide →](docs/music.md)
- **Two games at once:** the lights follow your first team, you can switch them to another game that's
  on, and when one game ends they move to the next of yours by themselves.
- **An activity log:** every celebration and what set it off, and anything a house rule held back.
- **Puts everything back:** every light returns to exactly how it was after the game, even after a restart.

**[How it works →](docs/how-it-works.md)**

<p>
  <img src="docs/images/v2-lights.png" width="49%" alt="The light picker: search, filters, rooms, live colours and the Picked tray">
  <img src="docs/images/v2-teams.png" width="49%" alt="Teams: your teams in order with their settings, and a logo grid to add more">
</p>
<p>
  <img src="docs/images/v2-setup.png" width="62%" alt="First-run setup: how you watch, with a picture of the TV delay">
  <img src="docs/images/v2-phone.png" width="21%" alt="The Game page on a phone">
</p>

## Try it without any lights

Run it (below) and open `http://localhost:8080/?demo`. Demo mode shows the whole interface with a made-up
house and a live game. Nothing it does reaches a light.

## Install

### Home Assistant add-on

Add-ons need Home Assistant OS (or a Supervised install). Home Assistant in Docker has no add-on store:
run GamedayLights with Python instead (below) and connect it with a token.

1. Go to **Settings → Add-ons → Add-on store → ⋮ → Repositories**.
2. Add `https://github.com/benm27ai/gamedaylights-2.0`. To try a branch before it's merged, add
   `#` and the branch name to the end, for example
   `https://github.com/benm27ai/gamedaylights-2.0#claude/vibrant-turing-fm1zq2`.
3. Install **GamedayLights** and open **Game-day lights** in the sidebar.

Inside the add-on, Home Assistant is connected already. On your phone, open
`http://homeassistant.local:8471`.

The add-on installs the image CI publishes to `ghcr.io/benm27ai/gamedaylights-2.0`, tagged with the
`version` in `homeassistant/gamedaylights/config.yaml`: on each push to the test branch, and when a version
is tagged (`vX.Y.Z`).

> **Versions must always increase in a way HA understands (2.0.0b1 < 2.0.0b2 < 2.0.0).** Bump the version
> on every change you want to install, because HA only offers an update when the version number goes up.
> Test builds are `2.0.0b3`, `2.0.0b4` and so on; the release is plain `2.0.0`. Never use a hyphenated
> suffix like `-dev` or `-dev.2`: HA doesn't count `2.0.0-dev.2` as newer than `2.0.0-dev`.

### Python 3.9+

```sh
python3 -m gamedaylights
```

Then open `http://<that machine>:8080` and follow the setup. Outside the add-on, connect Home Assistant
with its address and a long-lived access token (your Home Assistant profile → Security).

### Setup

1. **Home Assistant:** found by itself in the add-on; elsewhere, its address and a token.
2. **Lights:** tick the lights that join in, and pick team colours or flash on scores for each.
3. **Teams:** any mix of leagues. The order sets priority when two play at once. Each team's two colours
   can be changed, so two teams that look alike on your lights don't.
4. **Your TV:** antenna, cable, a live TV app or streaming sets a starting delay. Fine-tune it with a
   couple of taps during your first game (**Snap!**, **Puck drop!**, **Basket!**, **Pitch!** or
   **Kick-off!**).

### Commands

```sh
python3 -m gamedaylights               # run (web page on $PORT, default 8080)
python3 -m gamedaylights discover      # list Twinkly lights, Home Assistant and Sonos found on the network
python3 -m gamedaylights test nfl:td   # play one effect on your lights (also nhl:goal, nba:run, mlb:hr, eng.1:goal ...)
```

Settings are stored in `./data` (or `$GAMEDAYLIGHTS_DATA`), including a Home Assistant token if you
gave one, so keep that folder private. The web page has no login: run it on your home network only.

## The interface

Plain HTML, CSS and JavaScript modules in [`gamedaylights/web`](gamedaylights/web), with no build step
and no dependencies, like the Python side. Its `h()` helper has the same signature as
[Limelight](https://github.com/benm27ai/limelight)'s, so views can move between the two apps; the
celebrations timeline follows Limelight's.

- `styles/tokens.css`: colours, type, spacing and motion. The accent follows the team that's playing,
  worked out in OKLCH so it stays readable on dark backgrounds.
- `app/views/`: one file per page (Game, Lights, Celebrations, House rules, Teams, Settings, Setup).
- `app/shows.js`: the browser's copy of `gamedaylights/shows.py`, for the timeline's preview.
- `app/floorplan.js`: the light map, used to arrange it, to pick a moment's lights and as the preview.
  Its glow comes from Limelight's room preview.
- `app/mock.js`: the made-up house and game behind `?demo`.

## What's next

From [SPEC.md](SPEC.md), in order: sounds on the timeline, and a kitchen-tablet card for Home Assistant.

## Disclaimer

Scores come from ESPN's public but **unofficial, undocumented** API. It can change or stop working
without notice. This project isn't affiliated with or endorsed by ESPN, any league or team, Home
Assistant, or any light maker. Team names and logos belong to their owners; logos are loaded from ESPN
at runtime and aren't included in this repository.

## Licence

[MIT](LICENSE). The fonts in `gamedaylights/web/fonts` are under the SIL Open Font License (see the
`OFL-*.txt` files beside them).
