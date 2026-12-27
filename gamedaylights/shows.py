"""Celebrations for Home Assistant lights: short timelines ("shows") that play on a score, a win, a kickoff.

Lights are put into roles. Two are built in: "team" (team colours all game) and "flash" (left as they are,
joining in when they're on). You can add your own ("Tree", "Ceiling", "Accents" ...), each one either kind
(`game`: "team" or "asis"), or "ball": who has the ball (football: your colours while your team has it,
theirs while they do; otherwise like "team"). Kept in config.json under "roles"; each light's role is in
the Home Assistant device's "lights" map. In a celebration a "ball" role plays like a team one.
A show has a lane per role and clips on each lane. The "team" and "flash" lanes are always there; a role of
your own follows the built-in lane of its kind until the show gives it a lane of its own. A light can have a
lane of its own too, keyed by its entity id ("light.kitchen_pendant"): it plays that instead of its role's.
Lights that play the same lane play it together, in map order. Clips, in seconds:
  {"start": 2, "dur": 4, "fx": "breathe", "c1": "secondary", "c2": "primary", "b1": 1, "b2": 0.5, "rate": 2.4}
Effects are built for Zigbee / Z-Wave speed: a few commands a second at most, each one using the light's
own `transition` so the bulb fades by itself, smoothly, instead of being stepped:
  glow     fade into colour c1 at b1 (over `ease` s) and hold it
  fade     go to c1/b1, then drift to c2/b2 over the rest of the clip
  breathe  swell between c1/b1 and c2/b2, one breath every `rate` s
  dance    neighbouring lights trade c1 and c2 every `rate` s, crossfading
  flash    c1/b1 then c2/b2, every `rate` s: never faster than FLASH_MIN (comfort)
  chase    c1/b1 travels from light to light in map order, one pass every `rate` s (`dir`: "fwd", "back" or
           "bounce"), and each light it leaves settles to c2/b2
  sparkle  a light at a time, in a shuffled order (every light once a round, the same every time), lights
           up in c1/b1 and settles back to c2/b2; one every `rate` s, the rest at c2/b2
  dark     fade off (over `ease` s)
Colours: "primary" / "secondary" (the team's two), "white", "#rrggbb", or "current": whatever each light was
showing when the celebration began (its own colour and brightness; for team lights, the team look), so a fade
can start from how a light is and a chase can leave each light as it found it. A "current" command carries
rgb "current" and the driver fills it in per light.
Between blocks (`gaps`) a light either keeps the last block's look ("hold"), goes off ("dark": like a stage
show, a light is lit only while a block is on its row, so blocks can hop from light to light), or goes back to
how it was ("current"; team lights: the team look). Either way a lane with no blocks at all leaves its lights
alone: that's how a light sits a celebration out.
A show ends (`end`) either back to how the lights were ("team": team lights blend back to the team look, the
rest to exactly how they were) or held as it ends ("hold", team lights only); `back` is how long, in seconds,
the lights take to fade back.
Built-in shows live in web/presets.json (the web page reads the same file for its preview); shows you make
are kept in config.json under "shows", which show plays for each moment under "celebrations", and the
lights you leave out of a moment (a flag needn't light the whole house) under "left_out".
The web page has its own copy of compile() (app/shows.js) to preview a show: keep the two in step.
"""
import json
import re
import uuid
from pathlib import Path

from .leagues import LEAGUES

PRESETS_FILE = Path(__file__).parent / "web" / "presets.json"
FX = ("glow", "fade", "breathe", "dance", "flash", "chase", "sparkle", "dark")
DIRS = ("fwd", "back", "bounce")   # which way a chase goes, in map order
LANES = ("team", "flash")    # the built-in roles' lanes: every show has them
GAMES = ("team", "asis", "ball")   # what a role's lights do all game: team colours, stay as they are, or
                                   # show who has the ball
BUILTIN_ROLES = (
    {"id": "team", "name": "Team colours", "game": "team", "builtin": True},
    {"id": "flash", "name": "Flash on scores", "game": "asis", "builtin": True},
)
ROLE_ID = re.compile(r"r_[a-z0-9]{4,12}")
LIGHT_ID = re.compile(r"(light|switch)\.[a-z0-9_]{1,80}")   # a lane of a light's own
MAX_ROLES = 8                # of your own, on top of the built-in two
MAX_LIGHT_LANES = 48
MIN_RATE = {"breathe": 1.6, "dance": 0.8, "flash": 0.8, "chase": 0.6, "sparkle": 0.4}   # flash: at most 1.25 a second
GAP = 0.3            # seconds between two commands to the same lights: Zigbee needs the room
GAPS = ("hold", "dark", "current")   # what a light does between its blocks
TAIL = 0.4           # seconds a light takes to go off (or back) when a block ends and nothing follows
MAX_LENGTH = 60.0
MAX_BACK = 30.0      # the slowest fade back to how the lights were, in seconds
BACK = 1.5           # the fade back a show gets unless it says
MAX_CLIPS = 40
WHITE = (255, 236, 214)
FAMILY_NAMES = {"football": "Football", "basketball": "Basketball", "baseball": "Baseball",
                "hockey": "Hockey", "soccer": "Soccer"}
END_MOMENTS = [("win", "Win", "victory"), ("loss", "Loss", "fadeout")]   # each sport's, at the final whistle
# Moments that have a switch of their own in config (flags, first downs). Every other moment is on
# unless it's in "moments_off"; the two flags share one switch, and "moments_off" turns one of them off alone.
SWITCHES = {"football:first": "first_downs", "football:flag": "flags", "football:challenge": "flags"}
BALL_MOMENT = "football:ball"   # who has the ball: not a celebration, but a switch on the Football tab all the same
# A sport's own settings, at the top of its tab on the Celebrations page (config "sports": family -> these).
# on: the lights do anything at all for its games; look: team colours during the game (None: config
# "game_look"); opp: the other team's scores play (None: config "celebrate_opp"); win: "full" (2 minutes) or
# "short" (10 seconds).
SPORT_DEFAULTS = {"on": True, "look": None, "opp": None, "win": "full"}

_presets = None


def presets():
    global _presets
    if _presets is None:
        with open(PRESETS_FILE) as f:
            _presets = [clean(s, keep_id=True) for s in json.load(f)["shows"]]
        for s in _presets:
            s["builtin"] = True
    return _presets


# ---------------------------------------------------------------- shapes

def _num(v, default, lo, hi):
    try:
        v = float(v)
    except (TypeError, ValueError):
        return default
    return max(lo, min(hi, v)) if v == v else default


def _colour(v, default):
    v = str(v or "").strip().lower()
    if v in ("primary", "secondary", "white", "current") or re.fullmatch(r"#[0-9a-f]{6}", v):
        return v
    return default


def clean_clip(c):
    c = c if isinstance(c, dict) else {}
    fx = c.get("fx") if c.get("fx") in FX else "glow"
    return {
        "start": round(_num(c.get("start"), 0.0, 0.0, MAX_LENGTH), 2),
        "dur": round(_num(c.get("dur"), 2.0, GAP, MAX_LENGTH), 2),
        "fx": fx,
        "c1": _colour(c.get("c1"), "secondary"),
        "c2": _colour(c.get("c2"), "primary"),
        "b1": round(_num(c.get("b1"), 1.0, 0.0, 1.0), 2),
        "b2": round(_num(c.get("b2"), 0.5, 0.0, 1.0), 2),
        "rate": round(_num(c.get("rate"), 2.0, MIN_RATE.get(fx, 0.8), 10.0), 2),
        "ease": round(_num(c.get("ease"), 0.8, 0.0, 10.0), 2),
        "dir": c.get("dir") if c.get("dir") in DIRS else "fwd",
    }


def clean(show, keep_id=False):
    """A show from the web page (or a file), made safe: known fields only, clamped, clips sorted."""
    s = show if isinstance(show, dict) else {}
    lanes = s.get("lanes") if isinstance(s.get("lanes"), dict) else {}
    out = {
        "id": str(s.get("id") or "")[:40] if keep_id else "",
        "name": (str(s.get("name") or "").strip() or "My celebration")[:40],
        "about": str(s.get("about") or "")[:140],
        "length": round(_num(s.get("length"), 8.0, 0.0, MAX_LENGTH), 2),
        "end": "hold" if s.get("end") == "hold" else "team",
        "back": round(_num(s.get("back"), BACK, 0.0, MAX_BACK), 2),
        "gaps": s.get("gaps") if s.get("gaps") in GAPS else "hold",
        "loop": bool(s.get("loop")),
        "lanes": {},
    }
    own = [k for k in lanes if isinstance(k, str) and ROLE_ID.fullmatch(k)][:MAX_ROLES * 2]
    own += [k for k in lanes if isinstance(k, str) and LIGHT_ID.fullmatch(k)][:MAX_LIGHT_LANES]
    for lane in list(LANES) + own:
        raw = lanes.get(lane) if isinstance(lanes.get(lane), list) else []
        clips = [clean_clip(c) for c in raw[:MAX_CLIPS] if isinstance(c, dict)]
        out["lanes"][lane] = sorted((c for c in clips if c["start"] < out["length"]), key=lambda c: c["start"])
    return out


# ---------------------------------------------------------------- roles

def base_lane(game):
    """The built-in lane a role of this kind follows."""
    return "flash" if game == "asis" else "team"


def takes_over(game):
    """Whether a role's lights are the app's all game (team colours, who has the ball) rather than left as
    they are: they need colour, they're saved and put back, and in a celebration they play like team lights."""
    return game != "asis"


def clean_roles(rs):
    """Your own roles, made safe: [{"id": "r_...", "name", "game": "team" | "asis" | "ball"}], at most MAX_ROLES."""
    out, seen = [], set(LANES)
    for r in rs if isinstance(rs, list) else []:
        if not isinstance(r, dict):
            continue
        rid = str(r.get("id") or "")
        if not ROLE_ID.fullmatch(rid) or rid in seen:
            rid = "r_" + uuid.uuid4().hex[:6]
        out.append({"id": rid, "name": " ".join(str(r.get("name") or "").split())[:30] or "New role",
                    "game": r.get("game") if r.get("game") in GAMES else "team"})
        seen.add(rid)
        if len(out) >= MAX_ROLES:
            break
    return out


def roles(cfg):
    """Every role: the built-in two, then yours."""
    return [dict(r) for r in BUILTIN_ROLES] + [dict(r, builtin=False) for r in clean_roles(cfg.get("roles") or [])]


def clean_rows(rows):
    """The order of the timeline's rows, as you dragged them, made safe: {"roles": [role ids], "lights": [entity
    ids]}. Ones not in it come after, in their usual order. It's how the timeline looks and nothing else: the
    order lights play in (a dance, a chase) is the light map's."""
    rows = rows if isinstance(rows, dict) else {}

    def ids(key, ok, most):
        v = rows.get(key)
        return list(dict.fromkeys(i for i in (v if isinstance(v, list) else []) if isinstance(i, str) and ok(i)))[:most]
    return {"roles": ids("roles", lambda i: i in LANES or ROLE_ID.fullmatch(i), len(LANES) + MAX_ROLES),
            "lights": ids("lights", LIGHT_ID.fullmatch, 500)}


def save_rows(cfg, rows):
    rows = clean_rows(rows)
    with cfg.lock:
        cfg.data["rows"] = rows
        cfg.save()
    return rows


def lane_of(show, role):
    """The lane a role plays in a show: its own if the show has one, else the built-in lane of its kind."""
    return role["id"] if role["id"] in show["lanes"] else base_lane(role["game"])


def lane_for(show, light, role):
    """The lane a light plays: its own if the show has one, else its role's."""
    return light if light in show["lanes"] else lane_of(show, role)


def team_lanes(show, rs):
    """The lanes team-colour roles play in this show (they last the whole celebration; see compile)."""
    return {lane_of(show, r) for r in rs if takes_over(r["game"])} | {"team"}


def save_roles(cfg, rs):
    """Replace your roles. Lights in a role that's gone go to the built-in role of its kind, and your shows
    lose its lane. Returns every role."""
    new = clean_roles(rs)
    with cfg.lock:
        old = {r["id"]: r for r in clean_roles(cfg.get("roles") or [])}
        keep = {r["id"] for r in new}
        gone = {rid: base_lane(r["game"]) for rid, r in old.items() if rid not in keep}
        cfg.data["roles"] = new
        if gone:
            for d in cfg.get("devices") or []:
                if d.get("type") == "homeassistant" and isinstance(d.get("lights"), dict):
                    d["lights"] = {i: gone.get(r, r) for i, r in d["lights"].items()}
            cfg.data["shows"] = [dict(x, lanes={k: v for k, v in (x.get("lanes") or {}).items() if k not in gone})
                                 for x in cfg.get("shows") or []]
        cfg.save()
    return roles(cfg)


# ---------------------------------------------------------------- compile

def resolve(colour, palette):
    """'primary' / 'secondary' / 'white' / '#rrggbb' -> (r, g, b) in this game's colours ('current' stays
    'current': each light's own, filled in when it plays)."""
    if colour == "current":
        return "current"
    base, accent = palette["hue"]
    if colour == "primary":
        return tuple(base)
    if colour == "secondary":
        return tuple(accent)
    if colour == "white":
        return WHITE
    return tuple(int(colour[i:i + 2], 16) for i in (1, 3, 5))


def _cmd(t, part, rgb, bri, tr, sw):
    """One command. part: None = every light in the lane, [k, m] = lights k, k + m, k + 2m ... in map order
    ([0, 2] / [1, 2]: every other light, for dance; [i, n] of a lane's n lights: light i alone, for chase).
    rgb None = off, "current" = how each light was (its own brightness too: bri 1). sw: what a plain on/off
    light does (True on, False off, None leave it)."""
    bri = 1.0 if rgb == "current" else round(bri, 3) if rgb else 0.0
    return {"t": round(t, 3), "part": part, "rgb": rgb, "bri": bri,
            "tr": round(max(0.0, tr), 2), "sw": sw}


def hits(part, i):
    """Whether a command for `part` reaches light i (counted in map order from 0)."""
    return part is None or i % part[1] == part[0]


def _path(c, n):
    """Which light the head of a chase or sparkle is on at each step: chase in map order, sparkle at random
    (a fixed sequence for the clip, so the preview and the lights agree; never the same light twice running)."""
    if c["fx"] == "chase":
        k = 0
        while True:
            if n < 2:
                yield 0
            elif c["dir"] == "back":
                yield n - 1 - k % n
            elif c["dir"] == "bounce":
                j = k % (2 * n - 2)
                yield j if j < n else 2 * n - 2 - j
            else:
                yield k % n
            k += 1
    # sparkle: every light once a round, in a shuffled order (a seeded shuffle, so it's the same every time)
    seed, prev = (int(round(c["start"] * 100)) % 2147483646 + 1) * 16807 % 2147483647, -1
    while True:
        order = list(range(n))
        for j in range(n - 1, 0, -1):
            seed = seed * 48271 % 2147483647
            r = seed % (j + 1)
            order[j], order[r] = order[r], order[j]
        if n > 1 and order[0] == prev:
            order[0], order[1] = order[1], order[0]
        yield from order
        prev = order[-1]


def _travel(c, s, stop, last, c1, c2, n):
    """chase / sparkle: a head that moves from light to light; the light it leaves settles to c2/b2."""
    out = []
    if c["fx"] == "sparkle":   # everyone to the background first, then the sparkles
        out.append(_cmd(s, None, c2, c["b2"], min(c["ease"], stop - s), c["b2"] >= 0.5))
    step = max(c["rate"] / n, GAP) if c["fx"] == "chase" else c["rate"]
    t = s + (step if c["fx"] == "sparkle" else 0.0)
    path, prev, k = _path(c, n), None, 0
    head_tr, tail_tr = min(0.25, step / 2), min(step * 2.5, 1.5)
    while t <= last + 1e-9 or (k == 0 and t < stop):
        if n == 1:   # one light: on, then back, in turn
            on = k % 2 == 0
            out.append(_cmd(t, None, c1 if on else c2, c["b1"] if on else c["b2"], head_tr if on else tail_tr,
                            True if on else c["b2"] >= 0.5))
        else:
            i = next(path)
            if prev is not None and prev != i:
                out.append(_cmd(t, [prev, n], c2, c["b2"], tail_tr, c["b2"] >= 0.5))
            out.append(_cmd(t, [i, n], c1, c["b1"], head_tr, True))
            prev = i
        t, k = t + step, k + 1
    return out


def _clip_cmds(c, stop, palette, n=1):
    """Commands for one clip that has to be done by `stop` (the next clip, or the end of the show).
    n: how many lights play the lane (a chase goes from one to the next)."""
    s, out = c["start"], []
    last = stop - GAP           # the next clip's first command needs room too
    c1, c2 = resolve(c["c1"], palette), resolve(c["c2"], palette)
    fx = c["fx"]
    if fx == "glow":
        out.append(_cmd(s, None, c1, c["b1"], min(c["ease"], stop - s), True))
    elif fx == "dark":
        out.append(_cmd(s, None, None, 0, min(c["ease"], stop - s), False))
    elif fx == "fade":
        e = min(c["ease"], stop - s)
        out.append(_cmd(s, None, c1, c["b1"], e, max(c["b1"], c["b2"]) > 0.02))
        t = s + max(e, GAP)
        if t <= last + 1e-9:
            out.append(_cmd(t, None, c2, c["b2"], stop - t, None))
    elif fx == "breathe":
        half, t, k = c["rate"] / 2, s, 0
        while t <= last + 1e-9 or k == 0:
            hi = k % 2 == 0
            out.append(_cmd(t, None, c1 if hi else c2, c["b1"] if hi else c["b2"], min(half, stop - t), True if k == 0 else None))
            t, k = t + half, k + 1
    elif fx == "dance":
        step, t, k = c["rate"], s, 0
        while t <= last + 1e-9 or k == 0:
            a, b = (c1, c2) if k % 2 == 0 else (c2, c1)
            tr = min(step * 0.75, stop - t)
            out.append(_cmd(t, [0, 2], a, c["b1"], tr, True if k == 0 else None))
            out.append(_cmd(t, [1, 2], b, c["b1"], tr, True if k == 0 else None))
            t, k = t + step, k + 1
    elif fx == "flash":
        half, t, k = c["rate"] / 2, s, 0
        while t <= last + 1e-9 or k == 0:
            on = k % 2 == 0
            out.append(_cmd(t, None, c1 if on else c2, c["b1"] if on else c["b2"], 0.0 if on else min(0.25, half - 0.05),
                            True if on else c["b2"] >= 0.5))
            t, k = t + half, k + 1
    elif fx in ("chase", "sparkle"):
        out += _travel(c, s, stop, last, c1, c2, max(1, int(n)))
    return out


def _gap(t, gaps, room):
    """Where a lane has no block: off, or back to how each light was."""
    if gaps == "dark":
        return _cmd(t, None, None, 0, min(TAIL, room), False)
    return _cmd(t, None, "current", 1, min(TAIL, room), None)


def lane_cmds(clips, length, palette, n=1, gaps="hold", tail=True):
    """A lane's commands. gaps: what its lights do between blocks (GAPS); with "dark" they're off until the
    first block too. tail: and after the last block (until the show ends)."""
    out = []
    if gaps == "dark" and clips and clips[0]["start"] >= GAP - 1e-9:
        out.append(_gap(0.0, gaps, clips[0]["start"]))
    for i, c in enumerate(clips):
        nxt = clips[i + 1]["start"] if i + 1 < len(clips) else length
        stop = min(c["start"] + c["dur"], nxt, length)
        if stop - c["start"] < GAP - 1e-9:
            continue
        out += _clip_cmds(c, stop, palette, n)
        if gaps != "hold" and nxt - stop >= GAP - 1e-9 and (tail or i + 1 < len(clips)):
            out.append(_gap(stop, gaps, nxt - stop))
    return out


def lane_end(clips, length):
    return min(length, max((c["start"] + c["dur"] for c in clips), default=0.0))


def play_length(show, event_length):
    """How long a show plays for an event: a looping show fills the event (a 2-minute win), others are
    as long as they are."""
    return float(event_length) if show.get("loop") else float(show["length"])


def compile(show, palette, total=None, loop=("team",), sizes=None):
    """Show + this game's colours -> {"lanes": {lane: [cmd]}, "ends": {lane: s}, "length": s, "end": ..., "back": s}.
    total: how long to play (a looping show repeats until then).
    sizes: how many lights play each lane (a chase or a sparkle needs to know; 1 if not given).
    loop: the lanes team-colour lights play (team_lanes()). They last the whole celebration: a looping show
    repeats them, and they blend back to team colours at its end. The other lanes (lights left as they are)
    play once and go back as they were when their last block ends (with gaps "dark": when the show ends, off
    until then). Either way over `back` seconds."""
    show = clean(show, keep_id=True)
    length = show["length"]
    total = length if total is None else max(0.0, float(total))
    repeat = show["loop"] and length >= 2
    if not repeat:
        total = min(total, length)
    out = {"lanes": {}, "ends": {}, "length": total, "end": show["end"], "back": show["back"]}
    gaps = show["gaps"]
    for lane, clips in show["lanes"].items():
        cmds = lane_cmds(clips, length, palette, (sizes or {}).get(lane, 1), gaps, tail=lane in loop or gaps == "dark")
        if lane in loop:
            if repeat:
                cmds = [dict(c, t=round(c["t"] + k * length, 3)) for k in range(int(total // length) + 1) for c in cmds
                        if c["t"] + k * length < total - GAP]
            else:
                cmds = [c for c in cmds if c["t"] < total]
            end = total if cmds else 0.0
        else:
            end = (length if gaps == "dark" else lane_end(clips, length)) if cmds else 0.0
        out["lanes"][lane], out["ends"][lane] = cmds, end
    return out


# ---------------------------------------------------------------- moments (which show plays when)

def family(league):
    return league.path.split("/", 1)[0]


def moment_key(league, kind):
    """Which moment a kind of event is: "football:td" (yours), "football:opp_td" (theirs), "football:win" ..."""
    return f"{family(league)}:{'win' if kind == 'win_short' else kind}"


def side_of(league, kind):
    """Whose moment it is: "us" (your team scores, your first downs), "them" (theirs), "game" (the start, a
    flag: either team's) or "end" (the win, the loss)."""
    if kind.startswith("opp_"):
        return "them"
    if kind in ("win", "win_short", "loss"):
        return "end"
    return "us" if kind in league.opp_length or kind == "first" else "game"


def default_for(league, kind):
    """The built-in show a moment gets until you choose: big scores swell, small ones glow, and so on. Their
    scores: a glow for a big one, a nod for the rest (in their colours, shorter)."""
    end = {k: d for k, _, d in END_MOMENTS}
    if kind in ("win", "win_short", "loss"):
        return end["win" if kind == "win_short" else kind]
    if kind.startswith("opp_"):
        eff = league.events.get(kind[4:])
        return "glow" if eff and eff.room >= 4 else "nod"
    if kind in league.default_shows:
        return league.default_shows[kind]
    if kind == league.start_kind:
        return "sunrise"
    eff = league.events.get(kind)
    if eff is None:
        return "glow"
    if eff.color:
        return "flagwave"
    return "swell" if eff.room >= 4 else "glow" if eff.room >= 2 else "nod"


def all_shows(cfg):
    return presets() + [dict(s, builtin=False) for s in (cfg.get("shows") or [])]


def find(cfg, show_id):
    return next((s for s in all_shows(cfg) if s["id"] == show_id), None)


def for_event(cfg, league, kind):
    chosen = (cfg.get("celebrations") or {}).get(moment_key(league, kind))
    return find(cfg, chosen) or find(cfg, default_for(league, kind)) or presets()[0]


def _leagues(cfg):
    """Your leagues, in team order (all of them if you have no teams yet: one per sport)."""
    out = []
    for key in cfg.get("teams") or []:
        lg = LEAGUES.get(key.split(":", 1)[0])
        if lg and lg not in out:
            out.append(lg)
    if not out:
        for lg in LEAGUES.values():
            if family(lg) not in [family(x) for x in out]:
                out.append(lg)
    return out


def left_out(cfg, league, kind):
    """The lights (Home Assistant entities, Twinkly device ids) that sit this moment out."""
    return set((cfg.get("left_out") or {}).get(moment_key(league, kind)) or [])


def set_left_out(cfg, moment, ids):
    """Which lights sit a moment out ([] or None: every light joins in)."""
    if not isinstance(moment, str) or not 0 < len(moment) <= 60:
        raise ValueError("unknown moment")
    ids = [i for i in dict.fromkeys(ids or []) if isinstance(i, str) and 0 < len(i) <= 120][:500]
    with cfg.lock:
        out = dict(cfg.get("left_out") or {})
        if ids:
            out[moment] = ids
        else:
            out.pop(moment, None)
        cfg.data["left_out"] = out
        cfg.save()


def is_on(cfg, key):
    """Whether a moment (moment_key()) celebrates at all. Switched off, the lights carry on as they were."""
    sw = SWITCHES.get(key)
    return (sw is None or bool(cfg.get(sw))) and key not in (cfg.get("moments_off") or [])


def set_on(cfg, key, on):
    """Switch a moment on or off. A moment with a switch of its own sets that switch (flags, first downs)."""
    if not isinstance(key, str) or not 0 < len(key) <= 60:
        raise ValueError("unknown moment")
    sw = SWITCHES.get(key)
    partners = [k for k, v in SWITCHES.items() if sw and v == sw and k != key]
    with cfg.lock:
        off = [k for k in cfg.get("moments_off") or [] if k != key]
        if on:
            if sw and not cfg.get(sw):
                cfg.data[sw] = True
                off += [k for k in partners if k not in off]   # they were off with the switch: they stay off
        elif sw and all(k in off for k in partners):   # the last one on its switch: turn the switch off
            cfg.data[sw] = False
            off = [k for k in off if k not in partners]
        else:
            off.append(key)
        cfg.data["moments_off"] = off
        cfg.save()


def moments(cfg):
    """Every moment for the sports you follow: [{key, label, group, side, default, show, on, left_out,
    try: {league, kind}}]. A sport's moments come in its order: the game's own (the start, flags), yours (each
    kind of score, first downs), theirs (each kind of score, in their colours), then the win and the loss."""
    chosen = cfg.get("celebrations") or {}
    out_of = cfg.get("left_out") or {}
    out, seen = [], set()
    for lg in _leagues(cfg):
        fam = family(lg)
        if fam in seen:
            continue
        seen.add(fam)
        kinds = [lg.start_kind] + [k for k in lg.events if k != lg.start_kind]
        kinds = ([k for k in kinds if side_of(lg, k) == "game"] + [k for k in kinds if side_of(lg, k) == "us"]
                 + ["opp_" + k for k in lg.events if k in lg.opp_length] + ["win_short", "loss"])
        labels = {k: label for k, label, _ in END_MOMENTS}
        for kind in kinds:
            key = moment_key(lg, kind)
            out.append({"key": key, "label": labels.get(key.split(":")[1]) or lg.effect(kind).label,
                        "group": FAMILY_NAMES.get(fam, fam.title()), "side": side_of(lg, kind),
                        "default": default_for(lg, kind), "show": chosen.get(key), "on": is_on(cfg, key),
                        "left_out": out_of.get(key, []), "try": {"league": lg.id, "kind": kind}})
    return out


def opp_moments():
    """Every sport's moments for the other team's scores ("football:opp_td" ...)."""
    out = []
    for lg in LEAGUES.values():
        for k in lg.opp_length:
            key = moment_key(lg, "opp_" + k)
            if key not in out:
                out.append(key)
    return out


FAMILIES = list(dict.fromkeys(family(lg) for lg in LEAGUES.values()))


def sport(cfg, fam):
    """A sport's settings (SPORT_DEFAULTS), with the defaults filled in. fam: "football", or a league."""
    fam = fam if isinstance(fam, str) else family(fam)
    s = dict(SPORT_DEFAULTS, **((cfg.get("sports") or {}).get(fam) or {}))
    if s["look"] is None:
        s["look"] = bool(cfg.get("game_look", True))
    if s["opp"] is None:
        s["opp"] = bool(cfg.get("celebrate_opp", True))
    return s


def set_sport(cfg, fam, **kw):
    """Change a sport's settings (on, look, opp: booleans; win: "full" | "short"). Returns them."""
    if fam not in FAMILIES:
        raise ValueError("unknown sport")
    with cfg.lock:
        every = dict(cfg.get("sports") or {})
        s = dict(every.get(fam) or {})
        for k in ("on", "look", "opp"):
            if isinstance(kw.get(k), bool):
                s[k] = kw[k]
        if kw.get("win") in ("full", "short"):
            s["win"] = kw["win"]
        every[fam] = s
        cfg.data["sports"] = every
        cfg.save()
    return sport(cfg, fam)


def sports(cfg):
    """The sports you follow, for the Celebrations page: [{key, name, ...sport()}], in team order."""
    out = []
    for lg in _leagues(cfg):
        fam = family(lg)
        if fam not in [s["key"] for s in out]:
            out.append(dict(sport(cfg, fam), key=fam, name=FAMILY_NAMES.get(fam, fam.title())))
    return out


def _family_moments(fam):
    """Every moment key a sport has (for settings moved from one moment to many)."""
    out = []
    for lg in LEAGUES.values():
        if family(lg) == fam:
            for kind in list(lg.events) + ["opp_" + k for k in lg.opp_length] + ["win", "loss"]:
                key = moment_key(lg, kind)
                if key not in out:
                    out.append(key)
    return out


def migrate(cfg):
    """Settings from earlier versions, moved to where they are now. Returns whether anything changed.
    - The one "Their score" moment ("opp", before 2.0.0b10): its celebration and lights go to each sport's
      moments for each kind of their scores.
    - "win" and "loss" (before 2.0.0b11, one for every sport): to each sport's.
    - What each team did on game day (team settings "mode", "win", "opp", before 2.0.0b11) is now set for
      each sport: a sport whose teams were all "just the win" keeps its lights as they are during the game and
      plays only the win; a short win stays short; their scores stay on if they were on for any of its teams."""
    with cfg.lock:
        changed = False
        moved = {"opp": [k for k in opp_moments()]}
        for x in ("win", "loss"):
            moved[x] = [f"{fam}:{x}" for fam in FAMILIES]
        for name in ("celebrations", "left_out"):
            d = dict(cfg.get(name) or {})
            for old, new in moved.items():
                if old in d:
                    v = d.pop(old)
                    for key in new:
                        d.setdefault(key, v)
                    changed = True
            cfg.data[name] = d
        off = list(cfg.get("moments_off") or [])
        for old, new in moved.items():
            if old in off:
                off = [k for k in off if k != old] + ([k for k in new if k not in off] if old != "opp" else [])
                changed = True
        teams = cfg.get("team_settings") or {}
        every = dict(cfg.get("sports") or {})
        by_fam = {}
        for key in list(cfg.get("teams") or []) + [k for k in teams if k not in (cfg.get("teams") or [])]:
            lg = LEAGUES.get(key.split(":", 1)[0])
            if lg and any(f in (teams.get(key) or {}) for f in ("mode", "win", "opp")):
                by_fam.setdefault(family(lg), []).append(key)
        for fam, keys in by_fam.items():
            s = dict(every.get(fam) or {})
            ts = [dict(teams.get(k) or {}) for k in keys]
            followed = [t for k, t in zip(keys, ts) if k in (cfg.get("teams") or [])] or ts
            if "opp" not in s and any("opp" in t for t in followed):
                s["opp"] = any(t.get("opp", bool(cfg.get("celebrate_opp", True))) for t in followed)
            if "win" not in s and any(t.get("win") == "short" for t in followed):
                s["win"] = "short"
            if "look" not in s and followed and all(t.get("mode") == "wins" for t in followed):
                s["look"] = False   # just the win: every other moment of this sport off
                off += [k for k in _family_moments(fam) + ([BALL_MOMENT] if fam == "football" else [])
                        if k != f"{fam}:win" and k not in off]
            every[fam] = s
            for k in keys:
                teams[k] = {f: v for f, v in (teams.get(k) or {}).items() if f not in ("mode", "win", "opp")}
            changed = True
        if by_fam:
            cfg.data["sports"], cfg.data["team_settings"] = every, teams
        cfg.data["moments_off"] = off
        if changed:
            cfg.save()
        return changed


def save(cfg, show):
    """Add or replace one of your shows. A built-in one is saved as a copy. Returns the saved show."""
    s = clean(show, keep_id=True)
    mine = list(cfg.get("shows") or [])
    if not s["id"] or any(p["id"] == s["id"] for p in presets()):
        s["id"] = "my_" + uuid.uuid4().hex[:8]
    with cfg.lock:
        idx = next((i for i, x in enumerate(mine) if x["id"] == s["id"]), None)
        if idx is None:
            mine.append(s)
        else:
            mine[idx] = s
        cfg.data["shows"] = mine
        cfg.save()
    return s


def delete(cfg, show_id):
    with cfg.lock:
        cfg.data["shows"] = [s for s in cfg.get("shows") or [] if s["id"] != show_id]
        cfg.data["celebrations"] = {k: v for k, v in (cfg.get("celebrations") or {}).items() if v != show_id}
        cfg.save()


def choose(cfg, moment, show_id):
    """Pick the show for a moment (None: back to the default)."""
    if show_id is not None and not find(cfg, show_id):
        raise ValueError("That celebration isn't there any more.")
    with cfg.lock:
        cel = dict(cfg.get("celebrations") or {})
        if show_id is None:
            cel.pop(moment, None)
        else:
            cel[moment] = show_id
        cfg.data["celebrations"] = cel
        cfg.save()
