"""Celebrations for Home Assistant lights: short timelines ("shows") that play on a score, a win, a kickoff.

A show has a lane per light role ("team" lights, "flash" lights) and clips on each lane, in seconds:
  {"start": 2, "dur": 4, "fx": "breathe", "c1": "secondary", "c2": "primary", "b1": 1, "b2": 0.5, "rate": 2.4}
Effects are built for Zigbee / Z-Wave speed: a few commands a second at most, each one using the light's
own `transition` so the bulb fades by itself, smoothly, instead of being stepped:
  glow     fade into colour c1 at b1 (over `ease` s) and hold it
  fade     go to c1/b1, then drift to c2/b2 over the rest of the clip
  breathe  swell between c1/b1 and c2/b2, one breath every `rate` s
  dance    neighbouring lights trade c1 and c2 every `rate` s, crossfading
  flash    c1/b1 then c2/b2, every `rate` s: never faster than FLASH_MIN (comfort)
  dark     fade off (over `ease` s)
Colours: "primary" / "secondary" (the team's two), "white", or "#rrggbb".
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
FX = ("glow", "fade", "breathe", "dance", "flash", "dark")
LANES = ("team", "flash")
MIN_RATE = {"breathe": 1.6, "dance": 0.8, "flash": 0.8}   # flash: at most 1.25 a second
GAP = 0.3            # seconds between two commands to the same lights: Zigbee needs the room
MAX_LENGTH = 60.0
MAX_CLIPS = 40
WHITE = (255, 236, 214)
FAMILY_NAMES = {"football": "Football", "basketball": "Basketball", "baseball": "Baseball",
                "hockey": "Hockey", "soccer": "Soccer"}
COMMON_MOMENTS = [("opp", "Their score", "glow"), ("win", "Win", "victory"), ("loss", "Loss", "fadeout")]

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
    if v in ("primary", "secondary", "white") or re.fullmatch(r"#[0-9a-f]{6}", v):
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
        "loop": bool(s.get("loop")),
        "lanes": {},
    }
    for lane in LANES:
        clips = [clean_clip(c) for c in (lanes.get(lane) or [])[:MAX_CLIPS] if isinstance(c, dict)]
        out["lanes"][lane] = sorted((c for c in clips if c["start"] < out["length"]), key=lambda c: c["start"])
    return out


# ---------------------------------------------------------------- compile

def resolve(colour, palette):
    """'primary' / 'secondary' / 'white' / '#rrggbb' -> (r, g, b) in this game's colours."""
    base, accent = palette["hue"]
    if colour == "primary":
        return tuple(base)
    if colour == "secondary":
        return tuple(accent)
    if colour == "white":
        return WHITE
    return tuple(int(colour[i:i + 2], 16) for i in (1, 3, 5))


def _cmd(t, part, rgb, bri, tr, sw):
    """One command. part: None = every light in the lane, 0 / 1 = every other light (for dance).
    rgb None = off. sw: what a plain on/off light does (True on, False off, None leave it)."""
    return {"t": round(t, 3), "part": part, "rgb": rgb, "bri": round(bri, 3) if rgb else 0.0,
            "tr": round(max(0.0, tr), 2), "sw": sw}


def _clip_cmds(c, stop, palette):
    """Commands for one clip that has to be done by `stop` (the next clip, or the end of the show)."""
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
            out.append(_cmd(t, 0, a, c["b1"], tr, True if k == 0 else None))
            out.append(_cmd(t, 1, b, c["b1"], tr, True if k == 0 else None))
            t, k = t + step, k + 1
    elif fx == "flash":
        half, t, k = c["rate"] / 2, s, 0
        while t <= last + 1e-9 or k == 0:
            on = k % 2 == 0
            out.append(_cmd(t, None, c1 if on else c2, c["b1"] if on else c["b2"], 0.0 if on else min(0.25, half - 0.05),
                            True if on else c["b2"] >= 0.5))
            t, k = t + half, k + 1
    return out


def lane_cmds(clips, length, palette):
    out = []
    for i, c in enumerate(clips):
        nxt = clips[i + 1]["start"] if i + 1 < len(clips) else length
        stop = min(c["start"] + c["dur"], nxt, length)
        if stop - c["start"] >= GAP - 1e-9:
            out += _clip_cmds(c, stop, palette)
    return out


def lane_end(clips, length):
    return min(length, max((c["start"] + c["dur"] for c in clips), default=0.0))


def play_length(show, event_length):
    """How long a show plays for an event: a looping show fills the event (a 2-minute win), others are
    as long as they are."""
    return float(event_length) if show.get("loop") else float(show["length"])


def compile(show, palette, total=None):
    """Show + this game's colours -> {"team": [cmd], "flash": [cmd], "team_end": s, "flash_end": s, "length": s}.
    total: how long to play (a looping show repeats until then)."""
    show = clean(show, keep_id=True)
    length = show["length"]
    total = length if total is None else max(0.0, float(total))
    team = lane_cmds(show["lanes"]["team"], length, palette)
    if show["loop"] and length >= 2:   # repeat the team lane until `total`
        team = [dict(c, t=round(c["t"] + k * length, 3)) for k in range(int(total // length) + 1) for c in team
                if c["t"] + k * length < total - GAP]
    else:
        total = min(total, length)
        team = [c for c in team if c["t"] < total]
    flash = lane_cmds(show["lanes"]["flash"], length, palette)   # never loops: the room lights go back after one pass
    return {"team": team, "flash": flash, "length": total,
            "team_end": total if team else 0.0, "flash_end": lane_end(show["lanes"]["flash"], length) if flash else 0.0,
            "end": show["end"]}


# ---------------------------------------------------------------- moments (which show plays when)

def family(league):
    return league.path.split("/", 1)[0]


def moment_key(league, kind):
    if kind in ("win", "win_short"):
        return "win"
    if kind == "loss":
        return "loss"
    if kind.startswith("opp_"):
        return "opp"
    return f"{family(league)}:{kind}"


def default_for(league, kind):
    """The built-in show a moment gets until you choose: big scores swell, small ones glow, and so on."""
    key = moment_key(league, kind)
    common = {k: d for k, _, d in COMMON_MOMENTS}
    if key in common:
        return common[key]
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


def moments(cfg):
    """Every moment for the sports you follow: [{key, label, group, default, show, left_out, try: {league, kind}}]."""
    chosen = cfg.get("celebrations") or {}
    out_of = cfg.get("left_out") or {}
    out, seen = [], set()
    mine = _leagues(cfg)
    for lg in mine:
        fam = family(lg)
        if fam in seen:
            continue
        seen.add(fam)
        for kind in [lg.start_kind] + [k for k in lg.events if k != lg.start_kind]:
            key = moment_key(lg, kind)
            out.append({"key": key, "label": lg.events[kind].label, "group": FAMILY_NAMES.get(fam, fam.title()),
                        "default": default_for(lg, kind), "show": chosen.get(key), "left_out": out_of.get(key, []),
                        "try": {"league": lg.id, "kind": kind}})
    first = mine[0]
    big = next((k for k, e in first.events.items() if e.room >= 4), next(iter(first.events)))
    kinds = {"opp": "opp_" + big, "win": "win_short", "loss": "loss"}
    for key, label, d in COMMON_MOMENTS:
        out.append({"key": key, "label": label, "group": "Every game", "default": d, "show": chosen.get(key),
                    "left_out": out_of.get(key, []), "try": {"league": first.id, "kind": kinds[key]}})
    return out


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
