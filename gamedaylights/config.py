"""Settings (what the user chose) and state (what the app remembers between restarts).

Both live in the data directory, outside the repo: $GAMEDAYLIGHTS_DATA, else ./data.
  config.json  devices, teams, TV delay, theme ... (written by the setup wizard and the phone page)
  state.json   learned feed lag, light states saved before a game, muted game ...
Files are written owner-only because config.json can hold a Home Assistant access token.
"""
import copy
import json
import os
import threading
from pathlib import Path

from .util import log, write_json_private

DELAY_PRESETS = {   # seconds from the real play until it is on your screen
    "antenna": {"label": "Antenna (over the air)", "delay": 6},
    "cable": {"label": "Cable / satellite box", "delay": 10},
    "livetv": {"label": "Live TV app (YouTube TV, Hulu Live, Sling ...)", "delay": 35},
    "streaming": {"label": "Streaming service (Peacock, Prime, ESPN+ ...)", "delay": 45},
}

DEFAULT_CONFIG = {
    "version": 1,
    "setup_done": False,
    "devices": [],          # see drivers/__init__.py for each type's fields
    "teams": [],            # "league:ABBR", priority order (first wins when two play at once)
    "celebrate_opp": True,  # their scores play, in a sport you haven't set either way ("sports" opp)
    "viz": "glow",          # music visualizer style: effects.VISUALIZERS
    "viz_album": True,      # AirPlay music: colours from the album cover
    "flags": False,         # football: a yellow flag effect for penalties, red for coach's challenges
    "first_downs": True,    # football: a short, calm celebration for each of our first downs
    "moments_off": [],      # moments switched off on the Celebrations page ("hockey:goal", "football:opp_fg",
                            # "football:ball" ...): see shows.is_on
    "sound": {
        "on": False,        # off until you turn it on in Settings › Sounds
        "url": "",          # how speakers reach this server, e.g. http://192.168.1.20:8080 (they fetch the sounds)
        "sounds": {},       # category ("big", "small", "start", "flag", "win", "opp") -> sound; missing = default
        "team": {},         # team key -> {category: sound}: e.g. your team's own goal horn (an upload)
    },
    "pregame_minutes": 60,
    "game_look": True,      # "During the game", in a sport you haven't set either way ("sports" look): team-colour
                            # lights wear the colours from pregame_minutes before the start to the end; off: every
                            # light stays as it is until a celebration plays
    "sports": {},           # sport ("football" ...) -> what the lights do in its games: shows.SPORT_DEFAULTS
    "after_win_hours": 2,
    "delay_preset": None,
    "delay": {"default": 40.0},   # per team ("nfl:CIN": 8.0) or league ("nhl": 41.0) once set, else default
    "team_settings": {},    # team key -> overrides of TEAM_DEFAULTS (what the lights do is set per sport: "sports")
    "team_colors": {},      # team key -> {"primary": "#rrggbb", "secondary": "#rrggbb"}: colours you chose for the
                            # lights, either or both (colors.palette); missing: the team's own
    "celebrations": {},     # moment ("football:td", "football:opp_td", "football:win" ...) -> show id; missing = shows.default_for
    "shows": [],            # celebrations you made in the timeline editor (see shows.py)
    "roles": [],            # your own light roles: [{"id": "r_...", "name", "game": "team" | "asis"}] (shows.py)
    "left_out": {},         # moment -> lights (entity / device ids) that sit it out; missing = every light joins in
    "map": {"rooms": {}, "pins": {}},   # the light map: rooms and lights on a floor plan (see lightmap.py)
    "rows": {"roles": [], "lights": []},   # the timeline's rows, in the order you dragged them into (shows.py)
    "rules": {"bed": {"ids": [], "need": "all"}, "vacation": None, "limelight": True, "quiet": {}},   # house rules (rules.py)
    "theme": None,          # None | "shuffle" | a theme id
    "shuffle_minutes": 5,
}

TEAM_DEFAULTS = {
    "devices": None,    # device ids that play this team's games; None = all
    "watch": None,      # delay preset for this team (e.g. antenna for one team, streaming for another)
}

DEFAULT_STATE = {
    "feed_lag": {},     # league -> seconds the ESPN scoreboard trails the real play
    "snap_cal_at": {},  # league -> when the delay was last set by a snap / puck-drop tap
    "muted": None,      # game id switched off from the phone ("skip this game")
    "paused_until": None,   # pause everything (away from home): epoch seconds, or -1 until resumed
    "saved": {},        # device id -> how it was before we took it over
}


def data_dir():
    if os.environ.get("GAMEDAYLIGHTS_DATA"):
        return Path(os.environ["GAMEDAYLIGHTS_DATA"])
    return Path.cwd() / "data"


class Store:
    """A JSON file with defaults, a lock and save()."""

    def __init__(self, path, defaults):
        self.path, self.lock = Path(path), threading.RLock()
        self.data = copy.deepcopy(defaults)
        try:
            with open(self.path) as f:
                self.data.update(json.load(f))
        except FileNotFoundError:
            pass
        except Exception as e:
            log(f"could not read {self.path} ({e}); starting from defaults")

    def __getitem__(self, k):
        return self.data[k]

    def get(self, k, default=None):
        return self.data.get(k, default)

    def __setitem__(self, k, v):
        with self.lock:
            self.data[k] = v

    def update(self, **kw):
        with self.lock:
            self.data.update(kw)
            self.save()

    def save(self):
        with self.lock:
            try:
                write_json_private(self.path, self.data)
            except Exception as e:
                log(f"could not save {self.path}: {e}")


class Config(Store):
    def __init__(self, path=None):
        super().__init__(path or data_dir() / "config.json", DEFAULT_CONFIG)

    def delay(self, key):
        """TV delay for a team key ("nfl:CIN") or league id: the team's own, else its league's, else default."""
        d = self.data["delay"]
        for k in (key, key.split(":", 1)[0]):
            if k in d:
                return float(d[k])
        return float(d.get("default", 40.0))

    def set_delay(self, key, seconds):
        with self.lock:
            self.data["delay"][key] = round(max(0.0, min(180.0, float(seconds))), 1)
            self.save()

    def apply_preset(self, preset):
        p = DELAY_PRESETS[preset]
        with self.lock:   # a new default resets calibrations, except teams watched a different way
            keep = {k: v for k, v in self.data["delay"].items() if self.team(k)["watch"]}
            self.data["delay"] = dict(keep, default=float(p["delay"]))
            self.data["delay_preset"] = preset
            self.save()

    def team(self, key):
        s = dict(TEAM_DEFAULTS)
        s.update({k: v for k, v in self.data.get("team_settings", {}).get(key, {}).items() if k in TEAM_DEFAULTS})
        return s

    def set_team(self, key, **kw):
        """Change a team's settings (validated). Setting `watch` also sets that team's delay."""
        with self.lock:
            ts = self.data.setdefault("team_settings", {}).setdefault(key, {})
            if "devices" in kw:
                ts["devices"] = [str(x) for x in kw["devices"]] if kw["devices"] else None
            if "watch" in kw:
                w = kw["watch"] if kw["watch"] in DELAY_PRESETS else None
                ts["watch"] = w
                if w:
                    self.data["delay"][key] = float(DELAY_PRESETS[w]["delay"])
                else:
                    self.data["delay"].pop(key, None)
            self.save()
            return self.team(key)

    def device(self, dev_id):
        return next((d for d in self.data["devices"] if d["id"] == dev_id), None)

    def public(self):
        """Config for the browser: everything except secrets."""
        out = copy.deepcopy(self.data)
        for d in out["devices"]:
            if "key" in d:
                d["paired"] = bool(d.pop("key"))
            d.pop("clientkey", None)
        return out


class State(Store):
    def __init__(self, path=None):
        super().__init__(path or data_dir() / "state.json", DEFAULT_STATE)

    def feed_lag(self, league):
        return float(self.data["feed_lag"].get(league, 8.0))
