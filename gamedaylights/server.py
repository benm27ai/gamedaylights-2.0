"""Web UI + JSON API (stdlib http.server). Meant for your home network only: there is no login."""
import json
import os
import threading
import time
import uuid
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlparse

from . import __version__, colors, discovery, lightmap, rules, shows, sounds
from .config import DELAY_PRESETS
from .drivers import TYPES
from .drivers import homeassistant as ha_drv
from .effects import THEME_HUE, THEMES, VISUALIZERS
from .leagues import LEAGUES
from .util import log

WEB = Path(__file__).parent / "web"
PAGES = {"/", "/setup", "/index.html"}   # the app is one page; /setup is the old setup page's address
SOUND_TYPES = {".wav": "audio/wav", ".mp3": "audio/mpeg", ".m4a": "audio/mp4", ".aac": "audio/aac",
               ".ogg": "audio/ogg", ".flac": "audio/flac"}
CTYPES = {".html": "text/html; charset=utf-8", ".css": "text/css; charset=utf-8", ".js": "text/javascript; charset=utf-8",
          ".svg": "image/svg+xml", ".png": "image/png", ".woff2": "font/woff2", ".webmanifest": "application/manifest+json",
          ".json": "application/json"}


def static_file(path):
    """The file under web/ for a URL path, or None (no escaping the folder, only known types)."""
    if path in PAGES:
        return WEB / "index.html"
    try:
        f = (WEB / path.lstrip("/")).resolve()
        f.relative_to(WEB.resolve())
    except (ValueError, OSError):
        return None
    return f if f.is_file() and f.suffix in CTYPES else None


class App:
    """What the request handler needs: config, state, engine, plus background jobs (network scans)."""

    def __init__(self, cfg, state, engine):
        self.cfg, self.state, self.engine = cfg, state, engine
        threading.Thread(target=self._sounds, daemon=True).start()
        self.scan = {"running": False, "found": [], "at": 0}
        if ha_drv.in_addon() and not any(d["type"] == "homeassistant" for d in cfg["devices"]):
            self.add_device({"type": "homeassistant", "host": ha_drv.SUPERVISOR, "name": "Home Assistant"})
            log("home assistant: connected to the one this add-on runs in")

    def ha_device(self, dev_id=None):
        """The Home Assistant device (the one asked for, else the first), connected or not."""
        for d in self.cfg["devices"]:
            if d["type"] == "homeassistant" and (dev_id in (None, "", d["id"])):
                return d
        return None

    # ---- devices ----
    @staticmethod
    def _sounds():
        try:
            sounds.ensure()
        except Exception as e:
            log("sounds: couldn't write the built-in sounds:", e)

    def add_device(self, body):
        t, host = body.get("type"), (body.get("host") or "").strip()
        if t not in TYPES:
            raise ValueError("unknown device type")
        if t != "preview" and not host:
            raise ValueError("host needed")
        for d in self.cfg["devices"]:
            if d["type"] == t and d.get("host") == host and t != "preview":
                return d
        d = {"id": uuid.uuid4().hex[:8], "type": t, "name": body.get("name") or "", "enabled": True}
        if host:
            d["host"] = host
        if t == "homeassistant":
            d["lights"] = {}
        if t == "homeassistant" and host == ha_drv.SUPERVISOR:
            d["key"] = "supervisor"   # the add-on's own token is used (it lives in the environment, not here)
        if t == "preview":
            d["leds"] = int(body.get("leds") or 200)
            d["layout"] = {"turns": 7}
            d["name"] = d["name"] or "Preview (in this page)"
        with self.cfg.lock:
            self.cfg["devices"].append(d)
            self.cfg.save()
        self.engine.reload = True
        return d

    def update_device(self, body):
        d = self.cfg.device(body.get("id"))
        if not d:
            raise ValueError("no such device")
        with self.cfg.lock:
            for k in ("name", "enabled", "brightness", "layout", "lights", "leds", "volume", "speakers", "options"):
                if k in body:
                    d[k] = body[k]
            self.cfg.save()
        self.engine.reload = True
        return d

    def remove_device(self, dev_id):
        with self.cfg.lock:
            self.cfg["devices"] = [d for d in self.cfg["devices"] if d["id"] != dev_id]
            self.cfg.save()
        self.engine.reload = True

    def run_scan(self):
        if self.scan["running"]:
            return
        self.scan["running"] = True

        def run():
            try:
                self.scan["found"] = discovery.all_devices()
            except Exception as e:
                log("scan error:", e)
            finally:
                self.scan.update(running=False, at=time.time())
        threading.Thread(target=run, daemon=True).start()

    def look_now(self, lg):
        """Whether the lights wear team colours in this league's games (its sport is on, and its "During the
        game" too): the Game page says "As they are" when not."""
        sp = shows.sport(self.cfg, lg)
        return sp["on"] and sp["look"]

    # ---- status for the phone page ----
    def status(self):
        e, cfg = self.engine, self.cfg
        g = e.status["game"]
        t = time.time()
        lid = g["league"] if g else (cfg["teams"][0].split(":", 1)[0] if cfg["teams"] else "nfl")
        lg = LEAGUES.get(lid, LEAGUES["nfl"])
        at = e.status["last_score_at"]
        # the delay shown/changed on the game page: the playing team's, else your first team's
        dkey = g["team"] if g else (cfg["teams"][0] if cfg["teams"] else "default")
        return {
            "version": __version__, "setup_done": cfg["setup_done"],
            "game": g, "league": lid, "delay": cfg.delay(dkey), "delay_key": dkey,
            "delay_team": (g["abbr"] if g else dkey.split(":", 1)[-1] if dkey != "default" else ""), "feed_lag": self.state.feed_lag(lid),
            "last_score": e.status["last_score"], "ago": int(t - at) if at else None,
            "hist": [[round(t - a, 1), c, p] for a, c, p in e.status["hist"]],
            "muted": bool(self.state["muted"]), "skipped": self.state["muted"],
            "paused_until": self.state["paused_until"] if e.paused(max_age=float("inf")) else None,
            "rules": dict(e.rules.summary(), held=e.held if e.held and t - e.held["at"] < 600 else None),
            "next_game": {k: (e.status.get("next_game") or {}).get(k) for k in ("id", "abbr", "opp_abbr", "start")}
                         if e.status.get("next_game") else None, "cal": e.status["cal_msg"], "pending_taps": len(e.status["taps"]),
            # your other games on now (the lights follow one at a time: the Game page can switch)
            "others": [{k: x.get(k) for k in ("id", "league", "team", "opp", "abbr", "opp_abbr", "us", "them", "state",
                                              "final", "clock", "start")} for x in e.status.get("others") or []],
            "tap_label": lg.tap_label, "tap_help": lg.tap_help, "period_label": lg.period_label,
            "periods": lg.periods, "has_clock": lg.has_clock, "clock_up": lg.clock_up,
            "theme": cfg["theme"], "theme_now": e.status["theme_now"], "themes": THEMES, "game_look": self.look_now(lg),
            "playing": e.status["playing"],
            "activity": e.activity.list(6),   # the latest of what the lights did (all of it: /api/activity)
            "devices": [d.status() for d in e.devices],
            "ha": self.ha_status(),
            "has_pixels": any(d.kind == "pixels" for d in e.devices),
            "dancing": time.time() - e.mic["at"] < 1.5, "airplay": bool(os.environ.get("AIRPLAY_PIPE")) and os.path.exists(os.environ["AIRPLAY_PIPE"]),
            "timing": {k: g.get("report") for k, g in e.gaps.items()}, "viz": cfg["viz"], "viz_album": cfg["viz_album"], "now_playing": e.now_playing_status(), "visualizers": {k: v[0] for k, v in VISUALIZERS.items()},
            "theme_colours": {k: ["#%02x%02x%02x" % c for c in v[0]] for k, v in THEME_HUE.items()},
            "teams": cfg["teams"], "test_buttons": {l.id: l.test_buttons for l in LEAGUES.values()},
            "league_names": {l.id: l.name for l in LEAGUES.values()},
        }

    def ha_status(self):
        d = self.ha_device()
        if not d:
            return {"in_addon": ha_drv.in_addon(), "id": None}
        drv = next((x for x in self.engine.devices if x.id == d["id"]), None)
        picks = d.get("lights") or {}
        rs = shows.roles(self.cfg)
        known = {r["id"]: r["game"] for r in rs}
        return {"in_addon": ha_drv.in_addon(), "id": d["id"], "connected": bool(d.get("key")),
                "ok": bool(drv and drv.ok), "error": drv.error if drv else None, "host": d.get("host"),
                "picked": len(picks), "team": sum(known.get(r, "asis") != "asis" for r in picks.values()),
                "flash": sum(known.get(r, "asis") == "asis" for r in picks.values()),
                "roles": [dict(r, n=sum(v == r["id"] for v in picks.values())) for r in rs]}

    def celebrations(self):
        """For the Celebrations page: moments, shows, your teams' colours (to preview in) and your lights."""
        cfg, pals = self.cfg, []
        names = {}
        for lid in dict.fromkeys(k.split(":", 1)[0] for k in cfg["teams"]):
            try:
                names.update({t["key"]: t["name"] for t in LEAGUES[lid].teams()})   # (also learns their colours)
            except Exception:
                pass
        sports = shows.sports(cfg)
        for key in cfg["teams"]:
            base, accent = colors.palette(key)["hue"]
            pals.append({"key": key, "name": names.get(key, key.split(":", 1)[-1]),
                         "primary": "#%02x%02x%02x" % tuple(base), "secondary": "#%02x%02x%02x" % tuple(accent)})
            lg = LEAGUES.get(key.split(":", 1)[0])
            for sp in sports:   # each sport's teams, with their colours
                if lg and sp["key"] == shows.family(lg):
                    sp.setdefault("teams", []).append(pals[-1])
        d = self.ha_device() or {}
        picks = d.get("lights") or {}
        rs = shows.roles(cfg)
        known = {r["id"] for r in rs}
        return {"moments": shows.moments(cfg), "shows": shows.all_shows(cfg), "palettes": pals, "roles": rs,
                "lights": {r["id"]: [i for i, x in picks.items() if (x if x in known else "flash") == r["id"]] for r in rs},
                "pixels": [{"id": x["id"], "name": x.get("name") or "Twinkly"} for x in cfg["devices"]
                           if x["type"] == "twinkly" and x.get("enabled", True)],
                "map": lightmap.get(cfg), "rows": shows.clean_rows(cfg.get("rows")),
                "ha": d.get("id"), "pregame_minutes": cfg["pregame_minutes"],
                "sports": sports, "ball": shows.is_on(cfg, shows.BALL_MOMENT),
                "fx": list(shows.FX), "min_rate": shows.MIN_RATE, "max_length": shows.MAX_LENGTH}

    def house_rules(self, fresh=True):
        """For the House rules page: the rules, and what each one says right now."""
        e = self.engine
        res = e.rules.check(5 if fresh else float("inf"))
        det = e.rules.detail
        return {"rules": rules.get(self.cfg), "ha": bool(e.ha_config()),
                "now": {"hold": res["hold"], "vacation": res["vacation"], "quiet_rooms": res["quiet_rooms"],
                        "clock": det.get("now"), "sensors": det.get("states") or {},
                        "limelight": det.get("limelight"), "room_lights": det.get("room_lights") or {},
                        "room_names": det.get("rooms") or {},
                        "error": det.get("error")},
                "paused_until": self.state["paused_until"] if e.paused(max_age=float("inf")) else None,
                "held": e.held}

    def teams(self, league):
        lg = LEAGUES[league]
        mine = self.cfg["teams"]
        return [dict(t, on=t["key"] in mine, rank=(mine.index(t["key"]) if t["key"] in mine else None),
                     base=colors.rgbw_to_css(colors.palette(t["key"])["base"]),
                     accent=colors.rgbw_to_css(colors.palette(t["key"])["accent"]), **self.team_colours(t["key"]))
                for t in lg.teams()]

    def team_colours(self, key):
        """A team's colours on the lights ("lights": {"primary", "secondary"}), its own ("own"), and whether
        you chose them ("custom")."""
        return {"lights": colors.hexes(colors.palette(key)), "own": colors.hexes(colors.own(key)),
                "custom": key in (self.cfg.get("team_colors") or {})}


def make_handler(app):
    class Handler(BaseHTTPRequestHandler):
        server_version = "gamedaylights"

        def log_message(self, *a):
            pass

        def reply(self, body, code=200, ctype="application/json"):
            b = body if isinstance(body, bytes) else (body.encode() if isinstance(body, str) else json.dumps(body).encode())
            self.send_response(code)
            self.send_header("Content-Type", ctype)
            self.send_header("Content-Length", str(len(b)))
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            self.wfile.write(b)

        def redirect(self, to):
            self.send_response(302)
            self.send_header("Location", to)
            self.end_headers()

        def do_GET(self):
            u = urlparse(self.path)
            q = {k: v[0] for k, v in parse_qs(u.query).items()}
            p = u.path
            try:
                if p == "/setup":   # the old setup page: now a part of the app
                    return self.redirect("./#/setup")   # relative: works behind a path prefix (Home Assistant ingress)
                f = None if p.startswith("/api/") else static_file(p)
                if f:
                    return self.reply(f.read_bytes(), ctype=CTYPES[f.suffix])
                if p == "/api/status":
                    return self.reply(app.status())
                if p == "/api/airplay/art":   # the AirPlay track's album cover
                    art = app.engine.album.get("art")
                    if not art:
                        return self.reply({"error": "no cover"}, 404)
                    return self.reply(art, ctype="image/png" if art[:4] == b"\x89PNG" else "image/jpeg")
                if p.startswith("/sounds/"):   # for speakers to fetch
                    f = sounds.path_for(p[8:] if p.startswith("/sounds/custom/") else p[8:].removesuffix(".wav"))
                    if not f:
                        return self.reply({"error": "not found"}, 404)
                    return self.reply(f.read_bytes(), ctype=SOUND_TYPES.get(f.suffix.lower(), "application/octet-stream"))
                if p == "/api/sounds":
                    return self.reply({"builtin": sounds.BUILTIN, "custom": sounds.customs(),
                                       "categories": {k: {"label": l, "default": d} for k, (l, d) in sounds.CATEGORIES.items()},
                                       "speakers": [d.status() for d in app.engine.speakers]})
                if p == "/api/config":
                    return self.reply(dict(app.cfg.public(), presets=DELAY_PRESETS,
                                           leagues=[{"id": l.id, "name": l.name, "sport": l.sport} for l in LEAGUES.values()]))
                if p == "/api/teams":
                    return self.reply({"teams": app.teams(q.get("league", "nfl"))})
                if p == "/api/celebrations":
                    return self.reply(app.celebrations())
                if p == "/api/activity":   # what the lights did, newest first: ?limit=, ?after= (an id)
                    lim = q.get("limit")
                    return self.reply({"items": app.engine.activity.list(int(lim) if (lim or "").isdigit() else None,
                                                                         int(q.get("after") or 0))})
                if p == "/api/rules":
                    return self.reply(app.house_rules())
                if p == "/api/ha/entities":   # the house rules' pickers: {"bed": [...], "vacation": [...]}
                    d = app.ha_device(q.get("id"))
                    if not d or not d.get("key"):
                        return self.reply({"error": "Home Assistant isn't connected"}, 400)
                    every = ha_drv.list_entities(d["host"], d["key"], tuple(dict.fromkeys(rules.BED_DOMAINS + rules.VACATION_DOMAINS)))
                    return self.reply({"bed": [x for x in every if x["id"].split(".", 1)[0] in rules.BED_DOMAINS],
                                       "vacation": [x for x in every if x["id"].split(".", 1)[0] in rules.VACATION_DOMAINS]})
                if p == "/api/preview":
                    return self.reply({"devices": [{"id": d.id, "name": d.name, "colors": d.last,
                                                    "y": [round(v, 3) for v in d.y], "a": [round(v, 3) for v in d.a]}
                                                   for d in app.engine.pixels if d.type == "preview" and d.ok]})
                if p == "/api/scan":
                    return self.reply({"running": app.scan["running"], "found": app.scan["found"], "at": app.scan["at"]})
                if p == "/api/speakers":   # Home Assistant media players, for the sound picker
                    d = app.cfg.device(q.get("id"))
                    if not d or d["type"] != "homeassistant" or not d.get("key"):
                        return self.reply({"error": "not connected"}, 400)
                    picked = set(d.get("speakers") or [])
                    return self.reply({"speakers": [dict(s, on=s["id"] in picked)
                                                    for s in ha_drv.list_speakers(d["host"], d["key"])]})
                if p in ("/api/ha/catalog", "/api/ha/states"):   # the light picker
                    d = app.ha_device(q.get("id"))
                    if not d or not d.get("key"):
                        return self.reply({"error": "Home Assistant isn't connected"}, 400)
                    if p == "/api/ha/states":
                        ids = [i for i in (q.get("ids") or "").split(",") if i]
                        return self.reply({"states": ha_drv.live_states(d["host"], d["key"], ids or None)})
                    roles = d.get("lights") or {}
                    cat = ha_drv.catalog(d["host"], d["key"])
                    for x in cat["entities"]:
                        x["role"] = roles.get(x["id"])
                    return self.reply(dict(cat, device=d["id"], options=d.get("options") or {}, map=lightmap.get(app.cfg),
                                           roles=shows.roles(app.cfg)))
                if p == "/api/lights":   # Home Assistant: lights to pick roles for
                    d = app.cfg.device(q.get("id"))
                    if not d or d["type"] != "homeassistant" or not d.get("key"):
                        return self.reply({"error": "not connected"}, 400)
                    roles = d.get("lights") or {}
                    return self.reply({"lights": [dict(l, role=roles.get(l["id"], "none"))
                                                  for l in ha_drv.list_lights(d["host"], d["key"])]})
                return self.reply({"error": "not found"}, 404)
            except Exception as e:
                log("web error:", self.path, type(e).__name__, e)
                return self.reply({"error": str(e)}, 500)

        def do_POST(self):
            u = urlparse(self.path)
            p = u.path
            if p == "/api/sound/upload":   # raw file body, ?name=goal.mp3
                try:
                    n = int(self.headers.get("Content-Length") or 0)
                    if not 0 < n <= 15_000_000:
                        raise ValueError("pick a sound file under 15 MB")
                    name = sounds.safe_name(parse_qs(u.query).get("name", [""])[0])
                    (sounds.folder() / "custom" / name).write_bytes(self.rfile.read(n))
                    log("sound uploaded:", name)
                    return self.reply({"ok": True, "ref": "custom/" + name})
                except ValueError as e:
                    return self.reply({"error": str(e)}, 400)
            try:
                n = int(self.headers.get("Content-Length") or 0)
                body = json.loads(self.rfile.read(n) or b"{}") if n else {}
            except Exception:
                return self.reply({"error": "bad JSON"}, 400)
            try:
                return self.reply(self.post(p, body) or {"ok": True})
            except ValueError as e:
                return self.reply({"error": str(e)}, 400)
            except Exception as e:
                log("web error:", p, type(e).__name__, e)
                return self.reply({"error": str(e)}, 500)

        def post(self, p, b):
            e, cfg = app.engine, app.cfg
            if p == "/api/scan":
                app.run_scan()
            elif p == "/api/probe":
                found = discovery.probe_host(b.get("host", "").strip())
                if not found:
                    raise ValueError("No Twinkly, Sonos speaker or Home Assistant answered at that address.")
                return {"device": found}
            elif p == "/api/devices/add":
                return {"device": app.add_device(b)}
            elif p == "/api/devices/update":
                return {"device": app.update_device(b)}
            elif p == "/api/devices/remove":
                app.remove_device(b.get("id"))
            elif p == "/api/devices/test":
                e.request("test:" + str(b.get("id")))
            elif p == "/api/identify":
                d = cfg.device(b.get("id"))
                if not d or d["type"] != "homeassistant":
                    raise ValueError("no such Home Assistant")
                ha_drv.identify(d["host"], d.get("key"), b.get("light"))
            elif p == "/api/devices/token":   # Home Assistant outside the add-on: a long-lived access token
                d = cfg.device(b.get("id"))
                tok = (b.get("token") or "").strip()
                if not d or d["type"] != "homeassistant":
                    raise ValueError("no such Home Assistant")
                try:
                    ha_drv.check_token(d["host"], tok)
                except Exception as ex:
                    raise ValueError(f"Home Assistant didn't accept that token ({ex})")
                with cfg.lock:
                    d["key"] = tok
                    cfg.save()
                e.reload = True
            elif p == "/api/mic":   # the game page's "Dance to music": what the phone's mic hears
                e.heard(b.get("loud", 0), int(b.get("beat", 0)), b.get("bands") or [])
            elif p == "/api/teams":
                teams = [t for t in b.get("teams", []) if isinstance(t, str) and t.split(":", 1)[0] in LEAGUES]
                cfg.update(teams=list(dict.fromkeys(teams)))
                log("teams now:", ", ".join(cfg["teams"]) or "none")
            elif p == "/api/settings":
                for k in ("celebrate_opp", "flags", "first_downs", "viz", "viz_album", "pregame_minutes", "after_win_hours", "setup_done",
                          "shuffle_minutes", "game_look"):
                    if k in b:
                        cfg[k] = b[k]
                cfg.save()
                if b.get("delay_preset") in DELAY_PRESETS:
                    cfg.apply_preset(b["delay_preset"])
            elif p == "/api/delay":
                cfg.set_delay(b.get("key") or b.get("league") or "default", b["v"])
            elif p == "/api/team":   # per-team settings: devices, watch (what the lights do is per sport: /api/sport)
                key = b.get("key")
                if key not in cfg["teams"]:
                    raise ValueError("not one of your teams")
                fields = {k: b[k] for k in ("devices", "watch") if k in b}
                return {"team": cfg.set_team(key, **fields)}
            elif p == "/api/team_colors":   # {"team": "nfl:CIN", "primary": "#rrggbb" | null, "secondary": ...} (null:
                # the team's own; either left out: as it is), or {"team", "reset": true}: its own colours again
                key = str(b.get("team") or "")
                if key.split(":", 1)[0] not in LEAGUES or ":" not in key:
                    raise ValueError("unknown team")
                change = {"primary": None, "secondary": None} if b.get("reset") else \
                    {k: b[k] for k in ("primary", "secondary") if k in b}
                with cfg.lock:
                    tc = colors.set_custom(dict(cfg.get("team_colors") or {}), key, **change)
                    cfg.update(team_colors=tc)
                e.recolour = True
                log(f"team colours: {key} " + (", ".join(f"{k} {v}" for k, v in tc[key].items()) if key in tc else "back to its own"))
                e.note("colours", f"{key.split(':', 1)[-1]} colours changed",
                       ", ".join(f"{k.title()} {v.upper()}" for k, v in tc[key].items()) if key in tc else "Back to the team\u2019s own")
                return dict(app.team_colours(key), team=key)
            elif p == "/api/activity/clear":
                e.activity.clear()
            elif p == "/api/sport":   # {"sport": "football", "on": bool, "look": bool, "opp": bool, "win": "full" | "short"}
                return {"sport": shows.set_sport(cfg, str(b.get("sport") or ""),
                                                 **{k: b[k] for k in ("on", "look", "opp", "win") if k in b})}
            elif p == "/api/celebrations":   # {"moment": "football:td", "show": "swell" | null, "on": bool, "left_out": [ids]}
                if "on" in b:
                    shows.set_on(cfg, str(b.get("moment") or ""), bool(b["on"]))
                if "show" in b:
                    shows.choose(cfg, str(b.get("moment") or ""), b.get("show"))
                if "left_out" in b:
                    shows.set_left_out(cfg, b.get("moment"), b["left_out"] if isinstance(b["left_out"], list) else [])
                if "on" in b:   # switching one on or off can move its partners too (a flag and a challenge share one)
                    return {"moments": shows.moments(cfg)}
            elif p == "/api/rules":   # house rules: {"rules": {bed, vacation, limelight, quiet}}
                r = rules.save(cfg, b.get("rules"))
                e.rules.at = 0   # check them again now
                log("house rules saved")
                return dict(app.house_rules(), rules=r)
            elif p == "/api/roles":   # your own light roles: {"roles": [{id, name, game}]}; the built-in two stay
                rs = shows.save_roles(cfg, b.get("roles"))
                e.reload = True
                log("light roles saved:", ", ".join(r["name"] for r in rs if not r["builtin"]) or "the built-in two")
                d = app.ha_device() or {}
                return {"roles": rs, "lights": d.get("lights") or {}}
            elif p == "/api/map":   # the light map: {"rooms": {...}, "pins": {...}}
                return {"map": lightmap.save(cfg, b.get("map"))}
            elif p == "/api/rows":   # the timeline's rows, as you dragged them: {"roles": [ids], "lights": [ids]}
                return {"rows": shows.save_rows(cfg, b)}
            elif p == "/api/shows/save":
                s = shows.save(cfg, b.get("show"))
                return {"show": dict(s, builtin=False), "msg": f"Saved \u201c{s['name']}\u201d."}
            elif p == "/api/shows/delete":
                shows.delete(cfg, str(b.get("id") or ""))
            elif p == "/api/shows/try":   # play a show (saved or not) on the lights right now
                if not any(d.ok for d in e.scenes):
                    raise ValueError("Home Assistant isn't connected, so there are no lights to play it on.")
                key = b.get("team") if b.get("team") in cfg["teams"] else (cfg["teams"][0] if cfg["teams"] else None)
                reply = {"back": "was", "start": "team", "started": threading.Event()}
                e.request(("show", b.get("show") or {}, key, reply))
                # answer as it starts, so the page's preview plays along: "back" says where the lights go after
                # it ("was": how they were just before; "team": the team look, if they couldn't be read first),
                # "start" what it starts from ("team": team colours; "now": how they are, in a game)
                started = reply["started"].wait(8)
                return {"started": started, "back": reply["back"], "start": reply["start"]}
            elif p == "/api/tap":
                return {"msg": e.tap()}
            elif p == "/api/saw":
                return {"msg": e.saw_score()}
            elif p == "/api/theme":
                v = b.get("v")
                cfg.update(theme=v if (v in THEMES or v == "shuffle") else None)
                if e.status["game"] and v in THEMES:   # game lights are on: show it once as a preview
                    e.request(v)
                    return {"msg": f"Previewing {THEMES[v]} now. It takes over when the game's over."}
                e.request("stop")   # cut short whatever's showing so the change is instant
                if cfg["theme"] and e.status["game"]:
                    return {"msg": "Saved. It starts when the game's over."}
            elif p == "/api/sound":   # settings: on, url, sounds {category: ref}, team {key: {category: ref}}
                with cfg.lock:
                    sc = cfg["sound"]
                    if "on" in b:
                        sc["on"] = bool(b["on"])
                    if "url" in b:
                        sc["url"] = str(b["url"]).strip().rstrip("/")
                    for k in ("sounds", "team"):
                        if isinstance(b.get(k), dict):
                            sc[k] = b[k]
                    cfg["sound"] = sc
                    cfg.save()
            elif p == "/api/sound/test":
                if not e.speakers:
                    raise ValueError("Add a speaker first.")
                if not cfg["sound"].get("url"):
                    raise ValueError("Set this server's address first, so the speaker can fetch the sound.")
                if not e.play_sound(b.get("ref"), b.get("speaker")):
                    raise ValueError("That sound isn't there any more.")
            elif p == "/api/sound/delete":
                f = sounds.path_for("custom/" + sounds.safe_name(b.get("name", "")))
                if f:
                    f.unlink()
            elif p == "/api/play":
                if b.get("league") in LEAGUES:
                    e.request(f"play:{b['league']}:{b.get('kind')}")
            elif p in ("/api/mute", "/api/unmute", "/api/stop", "/api/demo", "/api/skip", "/api/resume"):
                e.request(p[5:])
            elif p == "/api/switch":   # {"id": game id}: follow another of your games that's on now
                if not any(x["id"] == str(b.get("id")) for x in e.status.get("others") or []):
                    raise ValueError("That game isn’t on now.")
                e.request("switch:" + str(b["id"]))
            elif p == "/api/pause":   # {"hours": 24} or {"hours": null} = until resumed
                h = b.get("hours")
                e.request("pause:" + ("-1" if h in (None, "", -1) else str(float(h) * 3600)))
            else:
                raise ValueError("unknown action")

    return Handler


def serve(app, port, host="0.0.0.0"):
    """Bind now (so a busy port fails at startup) and serve in a background thread."""
    srv = ThreadingHTTPServer((host, port), make_handler(app))
    srv.daemon_threads = True
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    log(f"web page on http://{host if host != '0.0.0.0' else 'localhost'}:{port}")
    return srv
