"""The game loop: watch the scoreboard, time effects to the TV, drive the lights.

Timing (ported unchanged from the original script, where it was "right on the mark"):
  * A score seen on the scoreboard at `now` happened about feed_lag seconds earlier, and the TV shows it
    `delay` seconds after it happened:  show at  now - feed_lag + delay.
  * When ESPN posts the scoring play (1-2 min later) with its wallclock, the time is refined to
    wallclock + after_play + delay, and feed_lag is learned from it (only 0-20 s: longer means a replay
    review held the score, not normal lag).
  * Delay calibration: the user taps when they see a snap / puck drop; once the play-by-play has that
    play, delay = tap - play wallclock (picking the play closest to the current delay).
  * "I saw the score" button: if the delay was tap-calibrated recently, it corrects feed_lag instead.
House rules (rules.py) are checked before each celebration and through the game: everyone in bed or a
Limelight show playing holds celebrations back, Home Assistant's vacation switch pauses everything like
Vacation mode in the app, and quiet rooms' lights sit out (and go back to how they were) during quiet hours.
"""
import base64
import collections
import json
import random
import threading
import time
from pathlib import Path

from . import colors, drivers, lightmap, rules, shows, sounds
from .activity import Activity
from .effects import THEME_LENGTH, THEMES, Bars, Effect, Show, visualizer
from .config import data_dir
from .leagues import LEAGUES, league_of
from .util import log

FPS = 20
FADE = 1.5   # seconds to blend from an effect (or one theme) into whatever is shown next
BALL = ("ball", "opp_ball")   # football: the ball changed hands (lights showing who has it change colour)
POLL_LIVE, POLL_IDLE = 3, 10   # scoreboard poll interval (s) during play / otherwise


class Engine:
    def __init__(self, cfg, state):
        self.cfg, self.state = cfg, state
        self.requests = collections.deque()
        self.lock = threading.RLock()
        self.status = {"game": None, "last_score_at": None, "last_score": "", "hist": [], "taps": [],
                       "cal_msg": "", "theme_now": None, "playing": None, "ball": None, "others": []}
        self.devices, self.pixels, self.scenes, self.shows = [], [], [], {}
        self.adopted, self.kept = set(), set()   # device ids the last reload handed over / left as they were
        self.ball_pal, self.ball_shown = None, True   # who has the ball: that team's colours, and whether shown
        self.reload = True
        self.recolour = False   # you changed a team's colours: a game on now takes them at once
        self.activity = Activity(Path(state.path).parent / "activity.json")   # what the lights did (activity.py)
        colors.custom_from(lambda: cfg.get("team_colors") or {})
        self.theme = {"on": False, "cur": None, "since": 0, "t0": 0}
        self.next_start_retry = 0
        self.last_keepalive = 0
        self.last_frame = {}   # device id -> the frame it shows now
        self.fade = None       # {"t0", "from": {device id: frame}}: blending out of what was showing
        # music heard by a phone's mic (the game page's "Dance to music"): loudness, last beat, last heard
        self.mic = {"loud": 0.0, "beat": 0, "beat_at": 0.0, "at": 0.0, "bands": []}
        self.bars, self.bars_at = Bars(), 0.0
        self.viz_state = {}
        self.gaps = {}
        self.album = {}   # AirPlay: title, artist, album, art (image bytes), colours, at
        try:   # the last song's cover, from before a restart
            j = json.loads((data_dir() / "airplay-cover.json").read_text())
            self.album.update(art=base64.b64decode(j["art"]), colours=[tuple(c) for c in j["colours"] or []] or None)
        except (OSError, ValueError, KeyError):
            pass   # device id -> a visualizer's own state (rings, sparkles...)
        self.mic_k = 0.0   # how far the tree is dancing: 0..1, eased in and out
        self.sitting_out = set()   # device ids left out of the celebration playing now: they keep team colours
        self.rules = rules.Checker(cfg, self.ha_config)
        self.quiet = set()   # Home Assistant lights in a quiet room right now (house rules)
        self.held = None     # {"what", "why", "at"}: the last celebration house rules held back

    # ---------- devices ----------
    def signature(self, dev_cfg):
        """What a device is built from: its settings, and the light roles. Same signature, nothing to rebuild."""
        return json.dumps([dev_cfg, shows.roles(self.cfg)], sort_keys=True, default=str)

    def load_devices(self):
        """(Re)build the devices from the config. Ones whose settings didn't change carry on untouched, and a
        Home Assistant whose picks changed mid-game takes over from the old one without a blink (adopt): your
        lights only change when a celebration plays, never because you picked one. adopted: those device ids."""
        wanted = {d["id"]: d for d in self.cfg["devices"] if d.get("enabled", True)}
        keep, handover = {}, {}
        for d in self.devices:
            c = wanted.get(d.id)
            if c is not None and d.ok and getattr(d, "sig", None) == self.signature(c):
                keep[d.id] = d
            elif c is not None and d.active and hasattr(d, "adopt") and c.get("type") == d.type:
                handover[d.id] = d
            elif d.active:
                self.safe(d.release)
        built = drivers.build(self.cfg, self.state)
        self.devices, self.adopted, self.kept = [], set(), set(keep)
        for d in built:
            if d.id in keep:
                self.devices.append(keep[d.id])
                continue
            d.sig = self.signature(d.cfg)
            if hasattr(d, "place"):   # Home Assistant lights play in the light map's order
                d.place = lambda: lightmap.order(self.cfg)
            if hasattr(d, "quiet"):   # and know which are in a quiet room now
                d.quiet = set(self.quiet)
            if hasattr(d, "roles"):   # and the light roles (yours as well as the built-in two)
                d.roles = shows.roles(self.cfg)
            if hasattr(d, "report"):  # and say in the activity log when a light needed telling twice to go back
                d.report = self.note
            d.start()
            old = handover.pop(d.id, None)
            if old is not None:
                if d.ok and old.ok:
                    self.safe(d.adopt, old)
                    self.adopted.add(d.id)
                else:
                    self.safe(old.release)
            self.devices.append(d)
        for old in handover.values():
            self.safe(old.release)
        self.pixels = [d for d in self.devices if d.kind == "pixels"]
        self.scenes = [d for d in self.devices if d.kind == "scene"]
        self.speakers = [d for d in self.devices if d.plays_sound]
        self.shows = {d.id: (self.shows.get(d.id) if d.id in keep and d.id in self.shows else Show(d))
                      for d in self.pixels if d.ok}
        self.reload = False
        self.next_start_retry = time.time() + 60

    def retry_failed(self):
        if time.time() < self.next_start_retry:
            return
        self.next_start_retry = time.time() + 60
        for d in self.devices:
            if not d.ok:
                d.start()
                if d.ok and d.kind == "pixels":
                    self.shows[d.id] = Show(d)

    def safe(self, fn, *a):
        try:
            return fn(*a)
        except Exception as e:
            log(f"device error ({getattr(fn, '__qualname__', fn)}): {type(e).__name__}: {e}")
            dev = getattr(fn, "__self__", None)
            self.note("problem", f"{getattr(dev, 'name', None) or 'A device'} didn't answer", f"{type(e).__name__}: {e}"[:160])

    def note(self, kind, text, detail="", **extra):
        """Put it in the activity log (activity.py): what the lights did, and what didn't play and why."""
        try:
            return self.activity.add(kind, text, detail, **extra)
        except Exception as e:
            log("activity:", e)
            return None

    @staticmethod
    def label(league, kind):
        """A moment's name: "Touchdown", "Their field goal", "First down"."""
        try:
            return league.effect(kind).label or kind
        except Exception:
            return {"ball": "Our ball", "opp_ball": "Their ball", "first": "First down"}.get(kind, kind.replace("_", " ").capitalize())

    def score_line(self):
        g = self.status.get("game")
        return f"{g['abbr']} {g['us']}\u2013{g['them']} {g['opp_abbr']}" if g else ""

    # ---------- house rules ----------
    def ha_config(self):
        """The Home Assistant connection (its device config), for the house rules' checks."""
        return next((d for d in self.cfg["devices"] if d["type"] == "homeassistant" and d.get("enabled", True)
                     and d.get("key")), None)

    def hold(self, kind, max_age=6.0, league=None):
        """Why house rules hold this celebration back right now (everyone's in bed, a Limelight show), or None."""
        why = self.rules.check(max_age)["hold"]
        if why:
            self.held = {"what": kind, "why": why, "at": time.time()}
            log(f"{kind}: held back by house rules ({why})")
            self.note("held", f"{self.label(league, kind) if league else kind} held back", f"House rules: {why}",
                      score=self.score_line() or None)
        return why

    def switched_off(self, league, kind):
        """Whether this moment is switched off on the Celebrations page (then it doesn't play; tests still do)."""
        if shows.moment_key(league, kind) in (self.cfg.get("moments_off") or []):
            log(f"{kind}: switched off on the Celebrations page")
            self.note("off", f"{self.label(league, kind)} didn't play", "Switched off on the Celebrations page",
                      score=self.score_line() or None)
            return True
        return False

    def apply_quiet(self, max_age=30.0):
        """Hand quiet rooms' lights back (and take them again once their quiet time is over)."""
        q = set(self.rules.check(max_age)["quiet"])
        if q != self.quiet:
            if self.status.get("game") and any(d.active for d in self.scenes):
                rooms = self.rules.detail.get("rooms") or {}
                name = lambda ids: ", ".join(sorted(rooms.get(a, a.replace("_", " ").capitalize()) for a in ids))
                if q - self.quiet:
                    self.note("quiet", f"Quiet now: {name(q - self.quiet)}", "House rules: its lights went back to how they were")
                if self.quiet - q:
                    self.note("quiet", f"Quiet time over: {name(self.quiet - q)}", "Its lights are back in team colours")
            self.quiet = q
            for d in self.scenes:
                if hasattr(d, "set_quiet"):
                    self.safe(d.set_quiet, q)

    def limelight_on(self, max_age=10.0):
        return self.rules.check(max_age)["hold"] == "A Limelight show is playing"

    def take_over(self, pixels=True, scenes=True, ids=None, brief=False):
        """ids: only these device ids (the lights picked for a team); None = all. brief: for one celebration
        only (no game look to go back to): when it ends, the lights fade straight back to how they were."""
        for d in (self.pixels if pixels else []) + (self.scenes if scenes else []):
            if d.ok and not d.active and (ids is None or d.id in ids):
                self.safe(d.take_over)
                if brief and hasattr(d, "brief"):
                    d.brief = True

    def release(self, pixels=True, scenes=True):
        if scenes:
            self.status["ball"] = None
        for d in (self.pixels if pixels else []) + (self.scenes if scenes else []):
            if d.active or d.saved:
                self.safe(d.release)
        if pixels:
            self.theme["on"] = False
            self.status["theme_now"] = None

    def keepalive(self, force=False):
        if force or time.time() - self.last_keepalive > 30:
            self.last_keepalive = time.time()
            for d in self.pixels:
                if d.ok and d.active:
                    self.safe(d.keepalive)

    def use(self, pal, skip=()):
        for i, s in self.shows.items():
            if i not in skip:
                s.use(pal)

    def fade_out(self):
        """The next frames blend in from what's showing now, over FADE seconds (no jump after an effect)."""
        self.fade = {"t0": time.time(), "from": dict(self.last_frame)}

    def now_playing(self, track, art=None, colours=None):
        """AirPlay track info (and its cover, with the colours picked from it)."""
        a = self.album   # (the cover can come before or after the title: each replaces only its own part)
        if art is not None:
            a.update(art=art or None, colours=colours)
            log(f"airplay: cover, colours {colours}" if art else "airplay: no cover")
            try:   # kept, so a restart mid-song doesn't lose it (AirPlay sends the cover once, as the song starts)
                f = data_dir() / "airplay-cover.json"
                if art:
                    f.write_text(json.dumps({"art": base64.b64encode(art).decode(), "colours": colours}))
                else:
                    f.unlink(missing_ok=True)
            except OSError as e:
                log("airplay: couldn't keep the cover:", e)
        if track.get("title") and track.get("title") != a.get("title"):
            log(f"airplay: {track.get('title')} - {track.get('artist')}")
        if track.get("title"):
            a.update(title=track["title"], artist=track.get("artist"), album=track.get("album"))
        a["at"] = time.time()

    def now_playing_status(self):
        a = self.album
        if not a.get("title") or time.time() - self.mic["at"] > 5:
            return None
        return {"title": a["title"], "artist": a.get("artist"), "album": a.get("album"), "art": bool(a.get("art")),
                "colours": ["#%02x%02x%02x" % tuple(c[:3]) for c in a.get("colours") or []]}

    def album_cols(self):
        """The album cover's colours while its music plays (and the setting is on), else None."""
        if self.cfg["viz_album"] and self.album.get("colours") and time.time() - self.mic["at"] < 1.5:
            return self.album["colours"]
        return None

    def _gap(self, what, now):
        """Timing health (for /api/status): the longest gap between calls over the last few seconds."""
        g = self.gaps.setdefault(what, {"last": now, "max": 0.0, "since": now, "n": 0, "rate": 0.0})
        g["max"], g["last"], g["n"] = max(g["max"], now - g["last"]), now, g["n"] + 1
        if now - g["since"] > 5:
            g["report"] = {"max_gap_ms": int(g["max"] * 1000), "per_s": round(g["n"] / (now - g["since"]), 1)}
            g.update(max=0.0, since=now, n=0)

    def heard(self, loud, beat, bands=()):
        """A phone's mic report (about 20 a second): loudness 0..1, its beat counter, band levels 0..1."""
        m, now = self.mic, time.time()
        self._gap("music", now)
        m["bands"] = [max(0.0, min(1.0, float(v))) for v in list(bands)[:16]]
        if beat != m["beat"]:
            m["beat"], m["beat_at"] = beat, now
        m["loud"], m["at"] = max(0.0, min(1.0, float(loud))), now

    def draw(self, fn, s, length=0):
        now = time.time()
        self._gap("draw", now)
        live = fn in THEMES and now - self.mic["at"] < 1.5   # the phone stopped (or locked): fade out
        self.mic_k = max(0.0, min(1.0, self.mic_k + (1 if live else -1) / (FPS * 1.5)))
        if self.mic_k > 0:
            dt, self.bars_at = min(0.2, now - self.bars_at), now
            self.bars.step(self.mic["bands"] if live else [], dt)
        fade = self.fade if self.fade and now - self.fade["t0"] < FADE else None
        if fade:
            k = (now - fade["t0"]) / FADE
            k = k * k * (3 - 2 * k)   # ease in and out
        for d in self.pixels:
            show = self.shows.get(d.id)
            if not (d.ok and d.active and show):
                continue
            try:
                if d.id in self.sitting_out:
                    f = show.team(now)   # (absolute time, like team_frames: no jump either side)
                else:
                    f = getattr(show, fn)(s, length) if fn != "team" else show.team(s)
                if self.mic_k > 0 and fn in THEMES:   # the visualizer, blended in over the theme as it starts / stops
                    st = self.viz_state.setdefault(d.id, {})
                    v = visualizer(show.t, self.bars, now - self.mic["beat_at"], self.cfg["viz"], now, st, f,
                                   self.album_cols())
                    k2 = self.mic_k
                    f = [tuple(x + (y - x) * k2 for x, y in zip((tuple(o) + (0,))[:4], n)) for o, n in zip(f, v)]
                old = fade["from"].get(d.id) if fade else None
                if old and len(old) == len(f):
                    f = [tuple(a + (b - a) * k for a, b in zip(o, n)) for o, n in zip(old, f)]
                self.last_frame[d.id] = f
                d.frame(f)
            except Exception as e:
                log(f"{d.name}: {type(e).__name__}: {e}")
                d.ok, d.error = False, str(e)

    def frames(self, fn, length, t0, until):
        """Draw fn from t0 until `until` or a phone request. Returns False if interrupted."""
        while time.time() < until:
            if self.requests:
                return False
            tick = time.time()
            self.draw(fn, tick - t0, length)
            time.sleep(max(0.0, 1 / FPS - (time.time() - tick)))
        return True

    # ---------- effects ----------
    def play(self, league, kind, pal, home, source="game", back=False):
        """Run one event on every device, in `pal` colours, then back to `home`: the pixel animation on
        Twinkly and the preview, the celebration chosen for this moment (shows.py) on Home Assistant lights.
        source: "game" (a moment in a game), "test" (a test button) or "" (not logged); back: the lights are
        taken for this one only, and go back to how they were after it (for the activity log). A test button in
        a game with the team look on only borrows them: they go back to how they were just before it."""
        eff = league.effect(kind)
        pal = eff.palette(pal)
        show = shows.for_event(self.cfg, league, kind)
        skip = shows.left_out(self.cfg, league, kind) | self.quiet
        length = shows.play_length(show, eff.length)
        self.sitting_out = {d.id for d in self.pixels if d.id in skip}
        if any(d.ok and d.active and d.id not in skip for d in self.pixels):
            length = max(length, eff.length)
        lent = source == "test" and not back and self.lend()
        log(f"playing {kind}: {show['name']} ({length:.0f}s)" + (f", {len(skip)} light(s) sitting it out" if skip else ""))
        entry = None
        if source:
            sat = sum(1 for i in skip if "." in i or any(d.id == i for d in self.pixels))
            bits = [show["name"], f"{length:.0f} s", f"{sat} light{'s' if sat != 1 else ''} sat it out" if sat else None,
                    "then back to how they were" if back or lent else None]
            entry = self.note("celebration" if source == "game" else "test", self.label(league, kind),
                              " \u00b7 ".join(b for b in bits if b), show=show["name"], moment=shows.moment_key(league, kind),
                              score=self.score_line() if source == "game" else None, test=source == "test" or None)
        self.sound(league, kind, eff)
        self.status["playing"] = eff.label or kind
        self.keepalive(force=True)
        self.use(pal, self.sitting_out)
        for d in self.scenes:
            if d.ok and d.active:
                self.safe(d.effect, eff, pal, home, show, shows.play_length(show, eff.length), skip)
        start = time.time()
        done = self.frames(eff.pixels, length, start, start + length)
        if not done:
            log(f"{kind} interrupted")
            if entry:
                self.activity.update(entry, detail=entry["detail"] + " \u00b7 cut short", cut=True)
            for d in self.scenes:
                self.safe(d.interrupt)
        if lent:
            self.end_loan(show["back"])
        self.sitting_out = set()
        self.use(home)
        self.fade_out()
        self.status["playing"] = None
        return show

    def possession(self, side, pal, force=False):
        """Who has the ball now ("us", "them" or None), in TV time: lights showing it take that team's colours.
        With "Who has the ball" switched off on the Football tab they stay in team colours (the Game page still
        says who has it); force: a test button, which shows it either way."""
        self.status["ball"] = side
        self.ball_pal = pal
        self.ball_shown = force or shows.is_on(self.cfg, shows.BALL_MOMENT)
        for d in self.scenes:
            if hasattr(d, "possession"):
                self.safe(d.possession, pal if self.ball_shown else None)

    def ball_switched(self):
        """"Who has the ball" switched on or off mid-game: the lights showing it follow now."""
        if self.ball_pal is not None and self.ball_shown != shows.is_on(self.cfg, shows.BALL_MOMENT):
            log("who has the ball: " + ("on" if not self.ball_shown else "off, team colours"))
            self.possession(self.status["ball"], self.ball_pal)

    def try_ball(self, side, pal, opp):
        """The test buttons for who has the ball, with no game on: team colours, then the ball lights change."""
        self.take_over()
        for d in self.scenes:
            self.safe(d.team, pal)
        self.status["playing"] = "Our ball" if side == "us" else "Their ball"
        until = time.time() + 7
        while time.time() < until and not self.requests:
            if time.time() > until - 5.8:
                self.possession(side, pal if side == "us" else opp, force=True)
            time.sleep(0.1)
        self.status["playing"] = None
        self.possession(None, None)
        self.release(pixels=not self.theme["on"])

    def settle(self, show):
        """Outside a game: let the lights fade back (over the show's own time) before handing them back."""
        until = time.time() + (show["back"] if show and show["end"] == "team" else 0)
        while time.time() < until and not self.requests:
            time.sleep(0.1)

    def lend(self):
        """In a game with the team look on, before trying a celebration out: the lights note how they are right
        now, to go back to that after it. False if none of them could (they then go back to the team look)."""
        return any([self.safe(d.lend) for d in self.scenes if d.ok and d.active and hasattr(d, "lend")])

    def end_loan(self, transition=1):
        for d in self.scenes:
            if hasattr(d, "end_loan"):
                self.safe(d.end_loan, transition)

    def try_show(self, show, key, game_id, reply=None):
        """The timeline editor's "Play on my lights": one celebration on the Home Assistant lights, in a team's
        colours (`key`, or the game's), and then back to how they were just before it. With no game on (or the
        team look off) they're taken for this one, and settle into team colours first; in a game with the look
        on it starts from how they are now. A light we couldn't read first goes back to the team look.
        reply: {"back": "was" | "team", "start": "team" | "now", "started": Event}, filled in as it starts (the
        page plays along)."""
        show = shows.clean(show, keep_id=True)
        g = self.status.get("game")
        home = colors.palette(g["team"]) if game_id and g else colors.palette(key) if key else colors.DEFAULT
        borrow = not game_id or not any(d.ok and d.active for d in self.scenes)
        if borrow:
            self.take_over(pixels=False, brief=True)
            for d in self.scenes:
                self.safe(d.team, home)
            time.sleep(1.2)   # let them settle into the team colours first
        was = borrow or self.lend()
        length = min(30.0, show["length"] * (2 if show["loop"] else 1))   # a looping one: twice round
        self.status["playing"] = show["name"]
        who = (g["abbr"] if game_id and g else key.split(":", 1)[-1] if key else None)
        entry = self.note("try", f"Play on my lights: {show['name']}",
                          " \u00b7 ".join(b for b in [f"In {who}\u2019s colours" if who else None, f"{length:.0f} s",
                                                     "then back to how they were" if was else "then back to team colours"] if b),
                          show=show["name"])
        eff = Effect("pulse", length, label=show["name"])
        for d in self.scenes:
            if d.ok and d.active:
                self.safe(d.effect, eff, home, home, show, length)
        start = time.time()
        if reply is not None:
            reply["back"], reply["start"] = "was" if was else "team", "team" if borrow else "now"
            reply["started"].set()
        while time.time() < start + length + (show["back"] + 0.1 if show["end"] == "team" else 0.2):
            if self.requests:
                for d in self.scenes:
                    self.safe(d.interrupt)
                if entry:
                    self.activity.update(entry, detail=entry["detail"] + " \u00b7 cut short", cut=True)
                break
            time.sleep(0.1)
        self.status["playing"] = None
        if borrow:
            self.release(pixels=False)
        else:
            self.end_loan()

    def sound(self, league, kind, eff):
        """The event's sound on every speaker, if sound is on and one is picked for it."""
        sc = self.cfg["sound"]
        cat = sounds.category(kind, eff)
        if not self.speakers or not sc.get("on") or not cat:
            return
        g = self.status.get("game")
        team = g["team"] if g else next((k for k in self.wanted() if k.startswith(league.id + ":")), None)
        ref = (sc.get("team", {}).get(team) or {}).get(cat) or sc.get("sounds", {}).get(cat, sounds.CATEGORIES[cat][1])
        self.play_sound(ref)

    def play_sound(self, ref, speaker=None):
        """Play a sound ('horn', 'custom/x.mp3') on the speakers (or one). False if it can't."""
        if not ref or ref == "none" or not sounds.path_for(ref):
            return False
        base = (self.cfg["sound"].get("url") or "").rstrip("/")
        if not base:
            log("sound: set this server's address on the setup page so speakers can fetch the sounds")
            return False
        url = f"{base}/sounds/{ref if ref.startswith('custom/') else ref + '.wav'}"
        sent = False
        for d in self.speakers:
            if speaker in (None, d.id) and (d.ok or d.type == "sonos"):   # (Sonos re-checks each time)
                d.play(url); sent = True
        return sent

    def team_frames(self, until):
        self.frames("team", 0, 0, until)   # absolute time: no jump between calls

    # ---------- ESPN ----------
    def wanted(self):
        return list(self.cfg["teams"])

    def scoreboard(self):
        games, wanted = [], self.wanted()
        for lid in sorted({k.split(":", 1)[0] for k in wanted}):
            lg = LEAGUES.get(lid)
            if not lg:
                continue
            try:
                games += lg.scoreboard(wanted)
            except Exception as e:
                log(f"{lid} scoreboard error:", e)
        return games

    def paused(self, max_age=60.0):
        """Vacation mode: from the app (it clears itself when its time runs out) or Home Assistant's vacation
        switch (house rules). No game lights, no themes. max_age: how old the house rules' answer may be."""
        p = self.state["paused_until"]
        if p and p != -1 and time.time() > p:
            self.state.update(paused_until=None)
            log("pause over: lights back on")
            p = None
        return bool(p) or bool(self.rules.check(max_age)["vacation"])

    def on_now(self, games, now):
        """Your games the lights could follow now: live, or starting within the pregame window."""
        pre = self.cfg["pregame_minutes"] * 60
        return [g for g in games if g["state"] == "in" or (g["state"] == "pre" and g["start"] - now < pre)]

    def sport_on(self, g):
        return g["league"] not in LEAGUES or shows.sport(self.cfg, LEAGUES[g["league"]])["on"]

    def pick(self, games, now, current, prefer=None):
        """The game the lights follow: the one they're on while ESPN lists it, else the one you switched to
        (prefer), else your highest-ranked game that's on."""
        if self.paused():
            return None
        if current:
            same = [g for g in games if g["id"] == current]
            if same:
                return same[0]
        live = self.on_now(games, now)
        chosen = [g for g in live if g["id"] == prefer] if prefer else []
        if chosen:
            return chosen[0]
        live = [g for g in live if g["id"] != self.state["muted"]]
        # a game in a sport that's switched off only when nothing else is on (the Game page still shows it)
        return sorted(live, key=lambda g: (not self.sport_on(g), g["rank"]))[0] if live else None

    def match_taps(self, game):
        """Match calibration taps to the play-by-play once ESPN has posted those plays."""
        taps = self.status["taps"]
        if not taps:
            return
        lg = LEAGUES[game["league"]]
        team = game["team"]
        now = time.time()
        try:
            ps = [p for p in lg.plays(game["id"]) if lg.is_tap_play(p)]
        except Exception as e:
            log("tap matching: play-by-play unavailable:", e)
            return
        newest = ps[-1].t if ps else 0
        delay = self.cfg.delay(team)
        for tap in list(taps):
            # wait until the feed has plays after the tap (so the one you saw is posted), max 4 minutes
            if newest < tap and now - tap < 240:
                continue
            taps.remove(tap)
            cands = [p for p in ps if 0 < tap - p.t < 180]
            if not cands:
                self.status["cal_msg"] = "Couldn't find that play on the feed. Try again on another one."
                continue
            best = min(cands, key=lambda p: abs((tap - p.t) - delay))
            new = round(tap - best.t)
            self.status["cal_msg"] = (f"Matched your tap to {lg.period_label}{best.period} {best.clock}: "
                                      f"{best.text[:60]}. Delay {delay:.0f}s -> {new}s.")
            self.cfg.set_delay(team, new)
            with self.state.lock:
                self.state["snap_cal_at"][team] = time.time()
                self.state.save()
            delay = float(new)
            log("tap calibration:", self.status["cal_msg"])

    # ---------- phone buttons (called from the web thread) ----------
    def tap(self):
        g = self.status["game"]
        if not g or g["state"] != "in":
            return "No game being played right now."
        self.status["taps"].append(time.time())
        self.status["cal_msg"] = "Got it. ESPN posts plays a minute or two late, so it gets matched shortly..."
        return ""

    def saw_score(self):
        g = self.status["game"]
        at = self.status["last_score_at"]
        if not (g and at and time.time() - at < 300):
            return "No score on the live feed in the last 5 minutes. Tap this right after a score."
        lid, team = g["league"], g["team"]
        seen = time.time() - at   # the TV showed it this long after the scoreboard did
        delay = self.cfg.delay(team)
        with self.state.lock:
            if time.time() - self.state["snap_cal_at"].get(team, 0) < 6 * 3600:   # delay is tap-calibrated: fix the lag
                self.state["feed_lag"][lid] = round(max(0.0, min(40.0, delay - seen)), 1)
                self.state.save()
                msg = (f"Thanks. ESPN's scoreboard runs about {self.state['feed_lag'][lid]:.0f}s behind the real play; "
                       f"scores now allow for that. TV delay stays {delay:.0f}s.")
            else:
                self.cfg.set_delay(team, round(seen + self.state.feed_lag(lid)))
                msg = f"Delay for {g['abbr'] or 'this team'} set to {self.cfg.delay(team):.0f} seconds."
        log("saw button:", msg)
        return msg

    def request(self, r):
        self.requests.append(r)

    # ---------- the loop ----------
    def run_forever(self):
        while True:
            try:
                self.run()
            except Exception as e:
                log("error:", type(e).__name__, e)
                time.sleep(30)

    def run(self):
        if self.reload:
            self.load_devices()
        log(f"ready: {len(self.devices)} device(s), watching {', '.join(self.wanted()) or 'no teams yet'}")
        queue, game_id, win_until, finished = [], None, 0, False
        prev_g, memo, home, opp_pal, league = None, {}, None, None, None
        mode, win_kind, ids = "all", "win", None   # this game's sport's settings (shows.sport) and team's lights
        # mode "all": the lights do this sport's games; "off": the sport is switched off on the Celebrations page
        pending, used_plays, next_pbp = [], set(), 0
        flagged, next_flags = set(), 0   # flag plays already handled (wallclock, kind)
        last_state, next_poll = None, 0
        standby = False   # a game is on but a Limelight show has the lights: take them when it's over
        look = True       # this game's team look (the sport's "During the game"); off: as they are between moments
        tests = set()     # queued moments that came from a test button: house rules don't hold those
        prefer = None     # a game you switched to from the Game page (picked at the next scoreboard)
        why = None        # why the lights are moving to another game, for the activity log
        handoff = False   # moving from one game to another: the lights go straight to the new colours
        while True:
            now = time.time()
            if self.reload:
                self.load_devices()
                if game_id and mode == "all" and look and not standby:
                    self.use(home)
                    self.take_over(ids=ids)
                    for d in self.scenes:
                        if d.id not in self.adopted and d.id not in self.kept:   # (the rest are as they were)
                            self.safe(d.team, home)
            if self.recolour:   # you changed a team's colours (Teams or Game page): this game takes them now
                self.recolour = False
                cur = self.status.get("game")
                if game_id and cur:
                    home, opp_pal = colors.palette(cur["team"]), colors.palette(cur["opp"])
                    self.use(home)
                    if mode == "all" and look and not standby:
                        for d in self.scenes:
                            if d.active:
                                self.safe(d.team, home)
                    side = self.status.get("ball")
                    if side and self.ball_pal is not None:
                        self.possession(side, home if side == "us" else opp_pal)
                    log(f"team colours changed: {cur['team']} vs {cur['opp']} in their new colours")
                    self.note("look", "Team colours changed", f"{cur['abbr']} vs {cur['opp_abbr']} in their new colours, now")
            self.retry_failed()

            # ---- requests from the phone page ----
            while self.requests:
                r = self.requests.popleft()
                if isinstance(r, tuple) and r[0] == "show":   # the timeline editor's "Play on my lights"
                    self.try_show(r[1], r[2], game_id, r[3] if len(r) > 3 else None)
                    continue
                if r == "mute" and game_id:
                    self.state.update(muted=game_id)
                    queue.clear(); self.release(); game_id, win_until, self.status["game"] = None, 0, None
                    log("lights off for this game (from phone)")
                    self.note("away", "Lights off for this game", "From the app: the lights went back to how they were")
                elif r == "unmute":
                    self.state.update(muted=None); next_poll = 0
                elif r.startswith("switch:"):   # follow another of your games that's on now
                    to = r[7:]
                    if to and to != game_id:
                        if to == self.state["muted"]:
                            self.state.update(muted=None)
                        prefer, why, next_poll = to, "You switched games in the app", 0
                        log(f"switching to game {to} (from phone)")
                elif r == "skip":   # skip the next game (or the one on now) without waiting for it to start
                    nxt = game_id or (self.status.get("next_game") or {}).get("id")
                    if nxt:
                        self.state.update(muted=nxt)
                        log(f"skipping game {nxt} (from phone)")
                        self.note("away", "Skipping the next game" if not game_id else "Skipping this game", "From the app")
                        if game_id:
                            queue.clear(); self.release(); game_id, win_until, self.status["game"] = None, 0, None
                elif r.startswith("pause:"):
                    secs = float(r[6:] or -1)
                    self.state.update(paused_until=-1 if secs < 0 else time.time() + secs)
                    queue.clear(); self.release(); game_id, win_until, self.status["game"] = None, 0, None
                    log("paused from phone " + ("until resumed" if secs < 0 else f"for {secs / 3600:.0f} h"))
                    self.note("away", "Vacation mode on", "Until you turn it off" if secs < 0 else f"For {secs / 3600:.0f} hours")
                elif r == "resume":
                    self.state.update(paused_until=None); next_poll = 0
                    log("resumed from phone")
                    self.note("away", "Vacation mode off", "Game lights and themes are back")
                elif r == "stop":
                    log("animation stopped from phone")
                elif r == "demo":
                    self.theme_demo(game_id)
                elif r in THEMES:   # theme preview during a game
                    self.take_over(scenes=False)
                    self.keepalive(force=True)
                    t0 = time.time()
                    self.frames(r, THEME_LENGTH, t0, t0 + THEME_LENGTH)
                    self.fade_out()
                elif r.startswith("test:"):
                    self.test_device(r[5:], game_id)
                elif r.startswith("play:"):
                    lid, _, kind = r[5:].partition(":")
                    lg = LEAGUES.get(lid)
                    if not lg:
                        continue
                    if game_id and lg is league:
                        queue.insert(0, (now, kind)); tests.add((now, kind))
                    elif not game_id:   # no game on: show it in that league's first team's colours and go straight back
                        key = next((k for k in self.wanted() if k.startswith(lid + ":")), None)
                        try:
                            others = [t["key"] for t in lg.teams() if t["key"] != key]
                        except Exception:
                            others = []
                        pal = colors.palette(key)
                        opp = colors.palette(random.choice(others)) if others else colors.DEFAULT
                        if kind in BALL:
                            self.try_ball("us" if kind == "ball" else "them", pal, opp)
                            continue
                        self.take_over(brief=True)
                        for d in self.scenes:
                            self.safe(d.team, pal)
                        self.settle(self.play(lg, kind, opp if kind.startswith("opp_") else pal, pal, "test", back=True))
                        self.release(pixels=not self.theme["on"])   # a theme keeps the tree: no blink back to its own mode

            # ---- scoreboard ----
            if now >= next_poll:
                in_play = game_id and self.status["game"] and self.status["game"]["state"] == "in"
                next_poll = now + (POLL_LIVE if in_play else POLL_IDLE)
                games = self.scoreboard()
                ahead = sorted((x for x in games if x["state"] in ("pre", "in")), key=lambda x: (x["start"], x["rank"]))
                self.status["next_game"] = ahead[0] if ahead else None
                g = self.pick(games, now, game_id)
                cur = self.status["game"]
                if game_id and self.paused():   # Home Assistant's vacation switch went on mid-game
                    log("vacation mode: game lights off")
                    self.note("back", "Lights back to how they were", "Vacation mode came on in Home Assistant")
                    queue.clear(); self.release(); game_id, win_until, self.status["game"] = None, 0, None
                    standby, cur = False, None
                if game_id and cur and cur["team"] not in self.wanted():
                    log(f"{cur['team']} unticked: game lights off")
                    self.note("back", "Lights back to how they were", f"{cur['abbr']} isn\u2019t one of your teams any more")
                    queue.clear(); self.release(); game_id, win_until, self.status["game"] = None, 0, None
                    g = self.pick(games, now, None)
                # ---- another of your games: one you switched to, or the next one on once this one's over ----
                target = None
                if prefer and prefer != game_id:
                    target = self.pick(games, now, None, prefer)
                    if not target or target["id"] != prefer:
                        log(f"game {prefer} isn't on any more: the lights stay where they are")
                        target, why = None, None
                    prefer = None
                elif (game_id and finished and g and g["id"] == game_id
                      and not any(k in ("win", "win_short", "loss") for _, k in queue)):   # its result has played
                    nxt = self.pick(games, now, None)
                    if nxt and nxt["id"] != game_id and self.sport_on(nxt):
                        target = nxt
                        why = f"{g['abbr'] or 'The last'}\u2019s game is over and {nxt['abbr']}\u2019s is on"
                if target:
                    if game_id:
                        was = self.status["game"] or g
                        log(f"switching games: {was['team']} -> {target['team']} ({why})")
                        queue.clear(); pending.clear(); tests.clear(); self.possession(None, None)
                        game_id, win_until, self.status["game"], standby = None, 0, None, False
                        handoff = True
                    g = target
                if g and g["id"] != game_id and g["state"] in ("pre", "in"):
                    game_id, finished, league = g["id"], False, LEAGUES[g["league"]]
                    prev_g, memo = g, {}   # scores already on the board when we start aren't new
                    pending.clear(); queue.clear()
                    last_state = g["state"]
                    flagged.clear()
                    try:   # plays already on the feed (e.g. after a restart) can't be new scores or flags
                        known = league.plays(g["id"])
                        used_plays.update(p.t for p in known if p.scoring)
                        flagged.update((p.t, league.flag_kind(p)) for p in known if league.flag_kind(p))
                    except Exception:
                        pass
                    try:
                        league.teams()
                    except Exception:
                        pass
                    home, opp_pal = colors.palette(g["team"]), colors.palette(g["opp"])
                    self.possession(None, None)   # not known yet
                    ts, sp = self.cfg.team(g["team"]), shows.sport(self.cfg, league)
                    mode, ids = ("all" if sp["on"] else "off"), (set(ts["devices"]) if ts["devices"] else None)
                    win_kind = "win_short" if sp["win"] == "short" else "win"
                    self.use(home)
                    standby = False
                    look = mode == "all" and sp["look"]
                    day = f"{'Now following' if why else 'Game day:'} {g['abbr']} vs {g['opp_abbr']}"
                    because = f"{why}. " if why else ""
                    fam = shows.FAMILY_NAMES.get(shows.family(league), shows.family(league).title())
                    if mode == "off":
                        log(f"game day: {g['team']} vs {g['opp']}, {shows.family(league)} is off: the lights stay as they are")
                        self.note("game", day, f"{because}{fam} is switched off: the lights stay as they are")
                        if handoff:
                            self.release()
                    elif not look:
                        log(f"game day: {g['team']} vs {g['opp']}, the lights stay as they are until something happens")
                        self.note("game", day, f"{because}Team colours are off for {fam.lower()}: the lights stay as they are until something happens")
                        if handoff and not self.theme["on"]:
                            self.release()
                    elif self.limelight_on():
                        standby = True
                        log(f"game day: {g['team']} vs {g['opp']}, waiting for the Limelight show to finish")
                        self.note("game", day, f"{because}Waiting for the Limelight show to finish, then team colours")
                        if self.theme["on"] or handoff:
                            self.release()
                    else:
                        log(f"game day: {g['team']} vs {g['opp']}, lights on")
                        self.note("look", day, f"{because}Team colours on")
                        self.fade_out()   # from the theme (or the last game) into team colours
                        if self.theme["on"] or handoff:   # the lights' real state is already saved: keep them
                            self.theme["on"], self.status["theme_now"] = False, None
                            for d in self.devices:   # (only the ones picked for this team)
                                if d.active and ids is not None and d.id not in ids:
                                    self.safe(d.release)
                        self.apply_quiet(0)
                        self.take_over(ids=ids)
                        for d in self.scenes:
                            self.safe(d.team, home)
                    why, handoff = None, False
                if g and g["id"] == game_id:
                    self.status["game"] = g
                    lid = league.id
                    self.match_taps(g)
                    if g["state"] == "in" and league.has_clock:
                        self.status["hist"] = [h for h in self.status["hist"] if now - h[0] < 300] + \
                                              [(now, g["clock_s"], g["period"])]
                    delay, lag = self.cfg.delay(g["team"]), self.state.feed_lag(lid)
                    if last_state == "pre" and g["state"] == "in" and mode == "all":   # kickoff / puck drop
                        when = now - lag + delay
                        log(f"{league.start_kind}, showing it in {when - now:.0f}s")
                        queue.append((when, league.start_kind)); queue.sort()
                    last_state = g["state"]
                    if g["us"] > prev_g["us"]:
                        self.status["last_score_at"] = now
                        self.status["last_score"] = f"+{g['us'] - prev_g['us']} ({g['us']}-{g['them']})"
                    for side, k, d in league.detect(prev_g, g, memo):
                        if mode == "off":   # the sport is switched off: nothing plays
                            continue
                        if k in BALL:   # football: the ball changed hands
                            when = now - lag + delay
                            log(f"{g['team'] if side == 'us' else g['opp']} ball, showing it in {when - now:.0f}s")
                            queue.append((when, k)); queue.sort()
                            continue
                        if k == "first":   # football: our first down (scoreboard down and distance)
                            if self.cfg["first_downs"]:
                                when = now - lag + delay
                                log(f"{g['team']}: first down ({(g.get('situation') or {}).get('text') or '?'}), "
                                    f"showing it in {when - now:.0f}s")
                                queue.append((when, k)); queue.sort()
                            continue
                        if side == "them" and not shows.sport(self.cfg, league)["opp"] and g["opp"] not in self.wanted():
                            log(f"{g['opp']}: {k} ({g['us']}-{g['them']}), their scores are off for {shows.family(league)}")
                            continue
                        who = g["team"] if side == "us" else g["opp"]
                        # the scoreboard updates a few seconds after the real play; the TV shows it `delay` after it
                        when = now - lag + delay
                        log(f"{who}: {k} (+{d}, {g['us']}-{g['them']}), showing it in {when - now:.0f}s")
                        queue.append((when, k)); queue.sort()
                        pending.append({"q": (when, k), "at": now, "k": k, "d": d})
                    prev_g = g
                    if pending and now >= next_pbp:   # ESPN posts plays 1-2 min late: keep looking until it does
                        next_pbp = now + 6
                        try:
                            sc = [p for p in league.plays(game_id) if p.scoring and p.t not in used_plays]
                        except Exception:
                            sc = []
                        for pd in list(pending):
                            hit = [p for p in sc if pd["at"] - 180 < p.t <= pd["at"]]
                            if hit:
                                p = hit[-1]; used_plays.add(p.t); sc.remove(p); pending.remove(pd)
                                kind = league.refine(pd["k"], p, pd["d"])   # e.g. a run that was a home run
                                after = league.after(kind)
                                lag_now = pd["at"] - (p.t + after)   # how late the scoreboard was this time
                                if 0 <= lag_now <= 20:   # longer = a replay review held the score, not normal lag
                                    with self.state.lock:
                                        self.state["feed_lag"][lid] = round(0.5 * self.state.feed_lag(lid) + 0.5 * lag_now, 1)
                                        self.state.save()
                                when = max(now, p.t + delay + after)
                                was_queued = pd["q"] in queue
                                if was_queued:
                                    queue.remove(pd["q"]); queue.append((when, kind)); queue.sort()
                                log(f"  {kind}: play posted ({p.text[:50]}); scoreboard was {lag_now:.0f}s behind, "
                                    f"{'now showing in %.0fs' % (when - now) if was_queued else 'already shown'}")
                            elif now - pd["at"] > 240:
                                pending.remove(pd)
                    if (self.cfg["flags"] and league.has_flags and mode == "all" and g["state"] == "in"
                            and now >= next_flags):
                        next_flags = now + 8
                        try:
                            fl = [(p, league.flag_kind(p)) for p in league.plays(game_id)]
                        except Exception:
                            fl = []
                        for p, k in fl:
                            if not k or (p.t, k) in flagged:
                                continue
                            flagged.add((p.t, k))
                            # ESPN posts a play ~40-80 s after it happens. A penalty shows ~5 s after the snap
                            # on TV, or as soon as we know (about when the ref announces it). A challenge is
                            # added to the play when the review ends, so that one shows when it's posted.
                            when = max(now, p.t + delay + 5) if k == "flag" else now
                            if k == "flag" and now > p.t + delay + 90:
                                log(f"  flag too old to show ({p.text[:60]})")
                                continue
                            log(f"{k}: {p.text.strip()[:70]}, showing it in {when - now:.0f}s")
                            queue.append((when, k)); queue.sort()
                    if g["final"] and not finished:
                        finished = True
                        won = g["won"] if g.get("won") is not None else g["us"] > g["them"]   # a draw fades out like a loss
                        log(f"final {g['us']}-{g['them']}: {'WIN' if won else 'draw' if g['us'] == g['them'] else 'loss'}")
                        self.note("game", f"Final: {g['abbr']} {g['us']}\u2013{g['them']} {g['opp_abbr']}",
                                  "A win" if won else "A draw" if g["us"] == g["them"] else "A loss")
                        if mode == "all":
                            queue.append((now + delay + 5, win_kind if won else "loss"))
                        else:   # the sport is off: nothing to show
                            game_id, self.status["game"] = None, None
                elif not game_id:
                    self.status["game"] = g
                if handoff:   # (the game it was moving to wasn't there after all)
                    self.release(); handoff, why = False, None
                # your other games on now: the Game page offers to switch to one
                shown = (self.status["game"] or {}).get("id")
                self.status["others"] = [] if self.paused() else [x for x in self.on_now(games, now) if x["id"] != shown]

            if game_id and mode == "all" and look:
                self.ball_switched()

            # ---- the sport, or its "During the game", switched on the Celebrations page mid-game ----
            want = look
            if game_id:
                sp = shows.sport(self.cfg, league)
                if (mode == "all") != sp["on"]:
                    mode = "all" if sp["on"] else "off"
                    log(f"{shows.family(league)} switched {'on' if sp['on'] else 'off'} mid-game")
                    if mode == "off":
                        queue[:] = [q for q in queue if q in tests]
                want = mode == "all" and sp["look"]
            if game_id and look != want:
                look = want
                if not look:
                    log("the team look is off: lights back to how they were")
                    self.note("back", "Lights back to how they were", "Team colours switched off for this sport")
                    standby = False
                    self.release()
                elif self.limelight_on():
                    standby = True
                else:
                    log("the team look is on: team colours")
                    self.note("look", "Team colours on", "Switched on for this sport mid-game")
                    self.fade_out()
                    self.apply_quiet(0)
                    self.take_over(ids=ids)
                    for d in self.scenes:
                        self.safe(d.team, home)
            if game_id and mode == "off" and finished:   # switched off after the final: the game's over for us
                self.release(); game_id, win_until, self.status["game"] = None, 0, None
                self.note("back", "Lights back to how they were", "The game\u2019s over")

            # ---- no game: theme or idle ----
            if game_id is None:
                for d in self.devices:   # left over from a game that ended while we were restarting
                    if d.saved and not d.active and d.ok:
                        self.safe(d.release)
                try:
                    if self.theme_tick():
                        continue
                except Exception as e:
                    log("theme error:", e); self.theme["on"] = False; time.sleep(5)
                time.sleep(1)
                continue

            # ---- game on, but its sport is off, or the team look is: the lights stay as they are (or run the
            # theme) and are taken only while a celebration plays ----
            if mode == "off" or not look:
                if queue and queue[0][0] <= now:
                    item = queue.pop(0); _, k = item
                    ends = k in ("win", "win_short") or (k == "loss" and mode == "all")
                    if k in BALL:   # no lights show who has it now; the Game page still does
                        tests.discard(item)
                        if mode == "all":
                            self.possession("them" if k.startswith("opp_") else "us", opp_pal if k.startswith("opp_") else home)
                        continue
                    if ends and item not in tests:
                        self.possession(None, None)
                    if item not in tests and (self.switched_off(league, k) or self.hold(k, league=league)):
                        if ends:
                            game_id, self.status["game"] = None, None
                        continue
                    src = "test" if item in tests else "game"
                    tests.discard(item)
                    self.apply_quiet(0)
                    self.take_over(ids=ids, brief=True)   # a running theme keeps the tree (its real state is already saved)
                    for d in self.scenes:
                        self.safe(d.team, home)
                    self.settle(self.play(league, k, opp_pal if k.startswith("opp_") else home, home, src, back=True))
                    self.release(pixels=not self.theme["on"])
                    if ends:   # (in wins mode, anything else was a test button)
                        game_id, self.status["game"] = None, None
                    continue
                if not self.theme_tick():
                    time.sleep(max(0.0, min(1.0, next_poll - time.time(), queue[0][0] - time.time() if queue else 1.0)))
                continue

            # ---- game on ----
            if standby:   # a Limelight show has the lights: wait for it to finish, then take them
                if self.limelight_on():
                    while queue and queue[0][0] <= now:   # the moments it missed: held, like any other
                        item = queue.pop(0); tests.discard(item)
                        self.hold(item[1], max_age=10, league=league)
                        if item[1] in ("win", "win_short"):
                            win_until = time.time() + (1 if self.cfg["theme"] else self.cfg["after_win_hours"] * 3600)
                        elif item[1] == "loss":
                            game_id, self.status["game"], standby = None, None, False
                    if game_id and win_until and time.time() > win_until:
                        game_id, win_until, self.status["game"], standby = None, 0, None, False
                    time.sleep(1)
                    continue
                standby = False
                log("the Limelight show is over: game lights on")
                self.note("look", "Team colours on", "The Limelight show is over")
                self.fade_out()
                self.apply_quiet(0)
                self.take_over(ids=ids)
                for d in self.scenes:
                    self.safe(d.team, home)
            self.apply_quiet()
            if queue and queue[0][0] - now < 4:
                self.rules.check(4)   # fresh before the next celebration (so playing it doesn't wait on it)
            if queue and queue[0][0] <= now:
                item = queue.pop(0); _, k = item
                theirs = k.startswith("opp_")
                if k in BALL:   # not a celebration: the lights showing who has the ball change colour
                    tests.discard(item)
                    self.possession("them" if theirs else "us", opp_pal if theirs else home)
                    cur = self.status.get("game") or {}
                    if self.ball_shown and any(getattr(d, "ball_ids", None) and d.active for d in self.scenes):
                        self.note("ball", f"{cur.get('opp_abbr' if theirs else 'abbr') or ('Their' if theirs else 'Our')} ball",
                                  "Who has the ball lights in their colours", score=self.score_line() or None)
                    continue
                if k in ("win", "win_short", "loss") and item not in tests:
                    self.possession(None, None)   # the game's over: back to team colours
                if item in tests or not (self.switched_off(league, k) or self.hold(k, league=league)):
                    self.play(league, k, opp_pal if theirs else home, home, "test" if item in tests else "game")
                tests.discard(item)
                if k in ("win", "win_short"):   # team colours for a while after a win, unless a theme is picked
                    win_until = time.time() + (1 if self.cfg["theme"] else self.cfg["after_win_hours"] * 3600)
                elif k == "loss":
                    self.release(); game_id, self.status["game"] = None, None
                    self.note("back", "Lights back to how they were", "The game\u2019s over")
                    continue
            if win_until and time.time() > win_until:
                self.release(); game_id, win_until, self.status["game"] = None, 0, None
                self.note("back", "Lights back to how they were", "After the win" + (", for the theme" if self.cfg["theme"] else ""))
                continue
            self.keepalive()
            self.take_over(ids=ids)   # devices that came back / were added mid-game
            self.team_frames(min(time.time() + 1, next_poll, queue[0][0] if queue else time.time() + 1))

    # ---------- themes ----------
    def theme_tick(self):
        """Outside games: keep the chosen theme running on the pixel devices. False when no theme is on."""
        th = self.cfg["theme"]
        if not th or not self.shows or self.paused():
            if self.theme["on"]:
                self.release()
                self.note("theme", "Theme off", "Vacation mode" if self.paused() else "The Twinkly lights are back to how they were")
            return False
        now = time.time()
        if not self.theme["on"]:
            self.take_over(scenes=False)
            self.theme.update(on=True, cur=None, since=0)
            self.keepalive(force=True)
        cur = th if th in THEMES else self.theme["cur"]
        if th == "shuffle" and (cur is None or now - self.theme["since"] > self.cfg["shuffle_minutes"] * 60):
            cur = random.choice([k for k in THEMES if k != self.theme["cur"]])
        if cur != self.theme["cur"]:
            if not self.theme["cur"] or th != "shuffle":   # (not each shuffle to the next one)
                self.note("theme", f"Theme: {'Shuffle' if th == 'shuffle' else THEMES[cur]}", "Between games, on the Twinkly lights")
            if self.theme["cur"]:
                self.fade_out()   # shuffle: blend into the next theme
            self.theme.update(cur=cur, since=now, t0=now)
            self.status["theme_now"] = THEMES[cur]
            log("theme:", THEMES[cur])
        self.keepalive()
        self.take_over(scenes=False)
        self.frames(cur, THEME_LENGTH, self.theme["t0"], now + 1)
        return True

    def theme_demo(self, game_id):
        log("theme demo")
        self.take_over(scenes=False)
        self.keepalive(force=True)
        for t in THEMES:
            t0 = time.time()
            self.fade_out()
            self.status["theme_now"] = THEMES[t]
            if not self.frames(t, THEME_LENGTH, t0, t0 + 6):
                break
        self.status["theme_now"] = None
        self.fade_out()
        if not game_id:
            self.release()

    def test_device(self, dev_id, game_id):
        """Wave a rainbow along one device for 4 s so you can see which it is."""
        d = next((x for x in self.pixels if x.id == dev_id and x.ok), None)
        if not d or not self.shows.get(dev_id):
            return
        was_active = d.active
        self.safe(d.take_over)
        show = self.shows[dev_id]
        t0 = time.time()
        while time.time() - t0 < 4:
            f = show.x_rainbow(time.time() - t0, 4)
            self.last_frame[d.id] = f
            self.safe(d.frame, f)
            time.sleep(1 / FPS)
        self.fade_out()
        if not was_active and not game_id and not self.theme["on"]:
            self.safe(d.release)
