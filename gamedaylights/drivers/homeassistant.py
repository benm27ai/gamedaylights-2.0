"""Any light Home Assistant controls (Zigbee, Z-Wave, Matter, Hue, LIFX ...), through its REST API.

Inside the Home Assistant add-on it needs no setup: the Supervisor hands the add-on a token
(SUPERVISOR_TOKEN, enabled by `homeassistant_api: true` in the add-on config). Anywhere else it needs the
Home Assistant URL and a long-lived access token (your profile page in Home Assistant, at the bottom).

Each picked light gets a role (shows.py): one of the built-in two, or one of yours, which is either kind:
  team colours ("team", and yours with game "team")
         team colours while the game is on, and the role's lane in a celebration (colour lights only: a
         white or on/off light in one of these joins in as the next kind does)
  who has the ball (yours with game "ball")
         like team colours, but in the colours of whichever team has the ball (football; `possession()`),
         and the team's own until that's known
  left as they are ("flash", and yours with game "asis")
         left alone, except for the role's lane in a celebration, only if it is on at the time: colours
         on a colour light, brightness on a white one, on/off on a plain one. A switch (a goal lamp on a
         smart plug, say) joins in whether it was on or not. Each goes back to exactly how it was afterwards.
A role of yours plays its own lane if the celebration has one, else the built-in lane of its kind, together
with the built-in role's lights (so a dance alternates across all of them).
A celebration's colour "current" is how each light was when it began: a team light's team-look colour, a
light left as it is its own saved state (colour, brightness, on/off). At the end the lights fade back over
the show's `back` seconds.
Speakers: any media_player picked in "speakers" plays the game-day sounds (Sonos, Google Cast, HomePod via
AirPlay, Echo via Alexa Media ...). Ones that support announcements play it over what's on, which dips
and comes back; the rest stop, play the sound and don't resume.
Commands go Home Assistant -> Zigbee/Z-Wave radio -> light, which is far slower than a LAN light, so the
celebrations (shows.py) send a few commands a second at most and let each bulb fade itself (`transition`).
Lights play in map order (lightmap.py: the engine sets `place`), so the team look and a dance alternate
between neighbours; a moment can leave some lights out (`skip`), which then stay as they are.
House rules (rules.py) can make a room quiet: its team lights (`quiet`) go back to how they were and sit
everything out until the quiet time is over, then join the team look again.
Team lights are saved before the game and put back exactly afterwards (colour mode, colour, brightness, on/off).
Trying a celebration out mid-game (Play on my lights, a test button) only borrows them (`loan`): after it they go
back to how they were just before it, with whatever you had changed since the game began, not to the team look.
Whenever lights go back to how they were, each one is checked once its fade has ended (check_back): a command
lost on the way (a busy Zigbee network, just after a celebration went to every light) or half done (some bulbs
drop the colour when it fades together with the brightness) is sent again, one part at a time.
"""
import json
import os
import threading
import time
import urllib.request

from .. import colors, lightmap, shows
from ..util import USER_AGENT, http_json, log
from .base import SceneDriver

SUPERVISOR = "supervisor"           # host value meaning "the Home Assistant this add-on runs in"
SUPERVISOR_URL = "http://supervisor/core"
COLOR_MODES = {"hs", "xy", "rgb", "rgbw", "rgbww"}
ANNOUNCE = 1048576                  # MediaPlayerEntityFeature.MEDIA_ANNOUNCE
# what to send back for each colour mode (attribute in the state -> same name in light.turn_on)
RESTORE_ATTR = {"hs": "hs_color", "xy": "xy_color", "rgb": "rgb_color", "rgbw": "rgbw_color",
                "rgbww": "rgbww_color", "color_temp": "color_temp_kelvin", "white": "white"}


def in_addon():
    return bool(os.environ.get("SUPERVISOR_TOKEN"))


def base_url(host):
    """'supervisor', '192.168.1.5', 'homeassistant.local:8123' or a full URL -> the API base URL."""
    host = (host or "").strip().rstrip("/")
    if host == SUPERVISOR:
        return SUPERVISOR_URL
    if host.startswith(("http://", "https://")):   # a full URL: use it as given
        return host
    return "http://" + host + ("" if ":" in host else ":8123")


class API:
    def __init__(self, host, token):
        self.url = base_url(host)
        self.token = os.environ.get("SUPERVISOR_TOKEN", "") if host == SUPERVISOR else token

    def _h(self):
        return {"Authorization": "Bearer " + (self.token or "")}

    def get(self, path, timeout=5):
        return http_json(self.url + "/api/" + path, headers=self._h(), timeout=timeout)

    def call(self, service, body, timeout=5, domain="light"):
        return http_json(self.url + f"/api/services/{domain}/" + service, body, method="POST", headers=self._h(),
                         timeout=timeout)

    def template(self, tpl):
        """/api/template answers in plain text, not JSON."""
        req = urllib.request.Request(self.url + "/api/template", data=json.dumps({"template": tpl}).encode(),
                                     headers=dict(self._h(), **{"User-Agent": USER_AGENT, "Content-Type": "application/json"}),
                                     method="POST")
        with urllib.request.urlopen(req, timeout=5) as f:
            return f.read().decode()

    def lights(self):
        return {s["entity_id"]: s for s in self.get("states") if s["entity_id"].startswith("light.")}

    def switchables(self):
        """Lights and switches: what the flash role can use."""
        return {s["entity_id"]: s for s in self.get("states") if s["entity_id"].startswith(("light.", "switch."))}

    def players(self):
        return {s["entity_id"]: s for s in self.get("states") if s["entity_id"].startswith("media_player.")}


def can_color(st):
    return bool(COLOR_MODES & set((st.get("attributes") or {}).get("supported_color_modes") or []))


def snapshot(st):
    """What to put back later: on/off, brightness and the colour in the light's current colour mode. An RGBW
    light in its white mode is put back in it (white, at its brightness). A light that doesn't say which mode
    it's in keeps the colour it shows, in the first form it gives."""
    a = st.get("attributes") or {}
    mode = a.get("color_mode")
    attr = RESTORE_ATTR.get(mode)
    value = a.get(attr) if attr else None
    if attr == "white":
        value = a.get("brightness") or 255
    elif attr is None and st.get("state") == "on" and mode not in ("onoff", "brightness"):
        for k in ("color_temp_kelvin", "hs_color", "xy_color", "rgb_color"):
            if a.get(k) is not None:
                attr, value = k, a[k]
                break
    return {"on": st.get("state") == "on", "bri": a.get("brightness"),
            "attr": attr, "value": value, "effect": a.get("effect")}


def restore_calls(entity, s, transition=1, fade_off=False):
    """[(service, body)] that put a light back as saved, fading over `transition` seconds. A light that was
    off gets its old colour back first (so it comes on as it used to, next time), then goes off: at once, or
    (fade_off) fading out over the same time."""
    body = {"entity_id": entity, "transition": transition}
    if s.get("attr") == "white":   # white mode, at its brightness
        body["white"] = s.get("value") or s.get("bri") or 255
    else:
        if s.get("bri"):
            body["brightness"] = s["bri"]
        if s.get("attr") and s.get("value") is not None:
            body[s["attr"]] = s["value"]
    calls = []
    if s["on"] or len(body) > 2:
        calls.append(("turn_on", body))
    if not s["on"]:
        calls.append(("turn_off", {"entity_id": entity, "transition": transition} if fade_off else {"entity_id": entity}))
    return calls


def again_calls(entity, s):
    """Like restore_calls, but at once and one part at a time (the colour, then the brightness): for a light
    that missed going back, or did half of it."""
    domain = entity.split(".", 1)[0]
    if domain != "light" or not s["on"]:
        return [("turn_on" if s["on"] else "turn_off", {"entity_id": entity})]
    if s.get("attr") == "white":
        return [("turn_on", {"entity_id": entity, "white": s.get("value") or s.get("bri") or 255})]
    calls = []
    if s.get("attr") and s.get("value") is not None:
        calls.append(("turn_on", {"entity_id": entity, s["attr"]: s["value"]}))
    if s.get("bri"):
        calls.append(("turn_on", {"entity_id": entity, "brightness": s["bri"]}))
    return calls or [("turn_on", {"entity_id": entity})]


def back_as_saved(st, s):
    """Whether a light shows what was saved, give or take the rounding lights do. None: can't tell (it's
    unavailable, or gone)."""
    if not st or st.get("state") not in ("on", "off"):
        return None
    on = st["state"] == "on"
    if on != s["on"] or not on:
        return on == s["on"]
    a = st.get("attributes") or {}
    attr, want = s.get("attr"), s.get("value")
    if attr == "white":
        return a.get("color_mode") == "white" and (not a.get("brightness") or abs(a["brightness"] - want) <= 5)
    if s.get("bri") and a.get("brightness") is not None and abs(a["brightness"] - s["bri"]) > 5:
        return False
    if not attr or want is None:
        return True
    got = a.get(attr)
    if got is None:
        return False
    if attr == "color_temp_kelvin":
        return abs(got - want) <= max(60, want * 0.03)
    if attr == "hs_color":
        dh = abs(got[0] - want[0]) % 360
        return min(dh, 360 - dh) <= 4 and abs(got[1] - want[1]) <= 4
    if attr == "xy_color":
        return all(abs(g - w) <= 0.012 for g, w in zip(got, want))
    return all(abs(g - w) <= 10 for g, w in zip(got, want))   # rgb, rgbw, rgbww


class HomeAssistant(SceneDriver):
    type = "homeassistant"
    # shared by every copy of the driver (a reload makes a new one mid-game): which lights were taken since a
    # check was due (each take adds one), the last command sent to each, and how lights that went back but
    # aren't checked yet should be (the next celebration, if it comes first, saves that, not a half-way state)
    claims, sent, pending = {}, {}, {}
    check_after, check_gap = 1.5, 2.5   # the check: this long after the fade back ends, then between tries

    def __init__(self, cfg, state):
        super().__init__(cfg, state)
        self.api = API(cfg.get("host"), cfg.get("key"))
        self.picks = dict(cfg.get("lights") or {})   # entity -> role id, as picked
        self.roles = [dict(r) for r in shows.BUILTIN_ROLES]   # every role; the engine sets shows.roles(cfg)
        self.kinds = {}            # entity left as it is -> kind(): how it can join in
        self.assign()
        self.gen, self.flashing, self.home = 0, set(), None   # flashing: lanes of lights left as they are, playing
        self.brief = False         # taken over for one celebration only (no game look): it ends back as they were
        self.given_back = set()    # team lights that faded back to how they were already (brief)
        self.loan = None           # trying one out mid-game: entity -> snapshot(), how each was just before it
        self.ball = None           # the palette of the team with the ball (football), None: not known
        self.later = None          # (role_of, team_ids, ball_ids) with lights picked mid-game, for the next game
        self.place = dict          # () -> {light: rank on the map}; the engine points it at the light map
        self.quiet = set()         # lights in a quiet room right now (house rules): left alone
        self.speaker_ids = list(cfg.get("speakers") or [])
        self.announce = set()      # speakers that play over what's on
        self.volume = int(cfg.get("volume", 40))
        self.report = None         # (kind, text, detail): the engine's activity log

    def assign(self, lights=None):
        """Each picked light's role (role_of), and the lights in team colours (team_ids) and the ones left as
        they are (flash_ids). lights: Home Assistant's states, once known. A light in a role that's gone takes
        the built-in role of its kind; one that can't show colours can't wear team colours, so it joins in as
        the lights left as they are do."""
        known = {r["id"]: r for r in self.roles}
        self.role_of = {}
        for i, rid in self.picks.items():
            if lights is not None and i not in lights:
                continue
            k = kind(lights[i]) if lights is not None else ("onoff" if i.startswith("switch.") else "color")
            r = known.get(rid) or known["team" if k == "color" else "flash"]
            if shows.takes_over(r["game"]) and k != "color":
                r = known["flash"]
            self.role_of[i] = r["id"]
        game = {r["id"]: r["game"] for r in self.roles}
        self.team_ids = [i for i, r in self.role_of.items() if shows.takes_over(game[r])]   # (ball lights too)
        self.ball_ids = [i for i, r in self.role_of.items() if game[r] == "ball"]
        self.flash_ids = [i for i, r in self.role_of.items() if game[r] == "asis"]

    @property
    def plays_sound(self):
        return bool(self.speaker_ids)

    def play(self, url, volume=None):
        threading.Thread(target=self._play, args=(url, volume), daemon=True).start()

    def _play(self, url, volume):
        vol = max(0, min(100, int(volume if volume is not None else self.volume))) / 100
        over = [i for i in self.speaker_ids if i in self.announce]
        rest = [i for i in self.speaker_ids if i not in self.announce]
        for ids, announce in ((over, True), (rest, False)):
            if not ids:
                continue
            body = {"entity_id": ids, "media_content_id": url, "media_content_type": "music"}
            if announce:
                body.update(announce=True, extra={"volume": vol})
            try:
                self.api.call("play_media", body, domain="media_player")
            except Exception as e:
                log(f"home assistant: couldn't play {url.rsplit('/', 1)[-1]} on {', '.join(ids)}: {e}")

    def start(self):
        if not self.api.token:
            self.ok, self.error = False, "no access token"
            return
        try:
            lights = self.api.switchables()
            missing = [i for i in self.picks if i not in lights]
            self.assign(lights)
            self.kinds = {i: kind(lights[i]) for i in self.flash_ids}
            if self.speaker_ids:
                players = self.api.players()
                missing += [i for i in self.speaker_ids if i not in players]
                self.speaker_ids = [i for i in self.speaker_ids if i in players]
                self.announce = {i for i in self.speaker_ids
                                 if int((players[i].get("attributes") or {}).get("supported_features") or 0) & ANNOUNCE}
            self.ok, self.error = True, (f"{len(missing)} light(s)/speaker(s) no longer in Home Assistant" if missing else None)
            mine = [r for r in self.roles if not r.get("builtin") and r["id"] in self.role_of.values()]
            log(f"home assistant: {len(self.team_ids)} team light(s), {len(self.flash_ids)} flash-on-score light(s)"
                + (f" ({', '.join(r['name'] for r in mine)} among them)" if mine else "")
                + (f", {len(self.speaker_ids)} speaker(s)" if self.speaker_ids else ""))
        except Exception as e:
            self.ok, self.error = False, f"{type(e).__name__}: {e}"
            log(f"home assistant {self.api.url}: unavailable ({self.error})")

    # ---- helpers ----
    def on(self, ids, rgb, bri=255, transition=0.0, split=None):
        """Turn lights on in a colour. split: a second colour for every other light (a two-colour look)."""
        groups = [(ids[0::2], rgb), (ids[1::2], split)] if split else [(ids, rgb)]
        for g, c in groups:
            if not g:
                continue
            self._call("turn_on", {"entity_id": g, "rgb_color": [int(max(0, min(255, v))) for v in c],
                                   "brightness": int(bri), "transition": transition})

    # ---- take over / give back ----
    def take_over(self):
        if not self.ok or self.active:
            return
        if self.saved is None:   # else: never restored (restart mid-game), the saved state is still the real one
            lights = self.api.lights()
            self.saved = {i: self.was(i, lights[i]) for i in self.team_ids if i in lights and i not in self.quiet}
            log(f"{self.name}: saved {len(self.saved)} light(s)")
        self.claim(self.saved)
        self.active = True

    def adopt(self, old):
        """Carry on from the device this one replaces mid-game, when your picks or roles changed: the lights
        still in the team look stay exactly as they are (no blink), ones no longer in it go back to how they
        were, and lights that are new to it wait for the next game, so picking a light never changes it."""
        old.gen += 1   # its celebration, if one is playing, stops
        saved = dict(old.saved or {})
        keep = set(self.team_ids)
        gone = {i: s for i, s in saved.items() if i not in keep}
        self.claim(gone)
        prev = {i: self.sent.get(i) for i in gone}
        for i, s in gone.items():
            for service, body in restore_calls(i, s):
                self._call(service, body)
        self.check_back(gone, prev, 1 + self.check_after)
        self.saved = {i: s for i, s in saved.items() if i in keep}
        self.claim(self.saved)
        new = [i for i in self.team_ids if i not in saved and i not in old.quiet]
        if new:
            self.later = (dict(self.role_of), list(self.team_ids), list(self.ball_ids))
            self.role_of = {i: r for i, r in self.role_of.items() if i not in new}
            self.team_ids = [i for i in self.team_ids if i not in new]
            self.ball_ids = [i for i in self.ball_ids if i not in new]
        self.active, self.home, self.ball, self.quiet = True, old.home, old.ball, set(old.quiet)
        gone = len(saved) - len(self.saved)
        log(f"{self.name}: your lights changed mid-game"
            + (f", {gone} back to how they were" if gone else "")
            + (f", {len(new)} new one(s) join in from the next game" if new else ""))

    def ordered(self, ids, skip=()):
        """ids in map order, without the ones sitting this out."""
        return [i for i in lightmap.arrange(ids, self.place()) if i not in skip]

    def team(self, palette, transition=0.5):
        self.home = palette
        if not self.active:
            return
        self.look(self.team_ids, palette, transition)

    def look(self, ids, palette, transition=0.5):
        """The team look on some of the team lights: the two colours on every other light, counted across all
        of them in map order, so part of the house blends back to the same look as the rest. Lights showing
        who has the ball do the same among themselves, in that team's colours."""
        ball = set(self.ball_ids)
        for group, pal in ((i for i in self.team_ids if i not in ball), palette), (self.ball_ids, self.ball or palette):
            pos = {i: k for k, i in enumerate(self.ordered(list(group), self.quiet))}
            b, a = pal["hue"]
            mine = sorted((i for i in ids if i in pos), key=pos.get)
            self.claim(mine, ours=True)
            for colour, part in ((b, 0), (a, 1)):
                self.on([i for i in mine if pos[i] % 2 == part], colour, transition=transition)

    def possession(self, palette, transition=1.5):
        """Who has the ball (football): palette of the team that has it, ours or theirs (None: not known, or
        the game is over). Lights showing who has the ball fade to that team's colours."""
        if palette == self.ball:
            return
        self.ball = palette
        if self.active and self.ok and self.ball_ids:
            self.look(self.ball_ids, self.home or palette, transition)

    def set_quiet(self, ids):
        """The lights in a quiet room now (house rules). Ones that just went quiet go back to how they were;
        ones whose quiet time is over join the team look again."""
        ids = set(ids)
        gone, back = ids - self.quiet, self.quiet - ids
        if not gone and not back:
            return
        self.quiet = ids
        if not self.active or not self.ok:
            return
        saved = dict(self.saved or {})
        quieted = {i: saved.pop(i) for i in self.team_ids if i in gone and i in saved}
        self.claim(quieted)
        prev = {i: self.sent.get(i) for i in quieted}
        for i, s in quieted.items():
            for service, body in restore_calls(i, s):
                self._call(service, body)
        self.check_back(quieted, prev, 1 + self.check_after)
        back = [i for i in self.team_ids if i in back]
        if back:
            try:
                lights = self.api.lights()
                saved.update({i: snapshot(lights[i]) for i in back if i in lights})   # (as it is now: you may have changed it)
                self.claim(back)
            except Exception as e:
                log("home assistant error:", e)
                back = []
        self.saved = saved
        if back and self.home:
            self.look(back, self.home, transition=1.5)
        quieted = sum(i in gone for i in self.team_ids)
        parts = ([f"{quieted} light(s) back to how they were"] if quieted else []) + \
                ([f"{len(back)} back in team colours"] if back else [])
        if parts:
            log(f"{self.name}: quiet rooms: " + ", ".join(parts))

    def release(self):
        self.gen += 1
        self.ball, self.loan = None, None
        if self.saved and not self.ok:
            return   # unreachable: keep what we saved and try again later
        if self.saved:
            back = {i: s for i, s in self.saved.items() if i not in self.given_back}   # (the rest faded back already)
            self.claim(back)
            prev = {i: self.sent.get(i) for i in back}
            for i, s in back.items():
                for service, body in restore_calls(i, s):
                    self._call(service, body)
            self.check_back(back, prev, 1 + self.check_after)
            self.saved = None
            log(f"{self.name}: lights back to how they were")
        self.active, self.brief = False, False
        self.given_back = set()
        if self.later:   # lights picked during the game: they join in from now on
            self.role_of, self.team_ids, self.ball_ids = self.later
            self.later = None

    def interrupt(self):
        self.gen += 1
        if self.loan is not None:
            self.end_loan(0.5)
        elif self.active and self.home:
            self.team(self.home)

    # ---- trying a celebration out mid-game ----
    def lend(self):
        """The next celebration is only being tried out, in a game with the team look on: note how each team light
        is right now (you may have dimmed them, or switched one off), so they go back to that after it. True if
        it could; else they blend back to the team look, as after a score. end_loan() when it's over."""
        self.loan = None
        if not self.ok or not self.active:
            return False
        lights = self.api.lights()
        self.loan = {i: self.was(i, lights[i]) for i in self.team_ids
                     if i not in self.quiet and (lights.get(i) or {}).get("state") in ("on", "off")}
        return True

    def end_loan(self, transition=1):
        """It's over (or was cut short): lights still on loan go back too, such as after a celebration that stays
        as it ends."""
        loan, self.loan = self.loan, None
        if loan is not None:
            self.gen += 1
            self._fade_back(self._take(loan, list(loan)), transition)

    @staticmethod
    def _take(loan, ids):
        """These lights off the loan, with how they were: each goes back once, whoever gets to it first."""
        got = {i: loan.pop(i, None) for i in ids}
        return {i: s for i, s in got.items() if s is not None}

    # ---- effects ----
    def groups(self, show, skip=()):
        """[(lane, game, lights in map order)]: which lights play which of the show's lanes. A light with a lane
        of its own plays that; the rest play their role's. Roles that play the same lane play it together (a
        dance alternates across all of them, a chase runs through all of them). skip: lights sitting it out.
        game: "team" (the app's all game: team colours, who has the ball) or "asis"."""
        out = {}
        for r in self.roles:
            game = "team" if shows.takes_over(r["game"]) else "asis"
            for i, x in self.role_of.items():
                if x == r["id"] and i not in skip:
                    out.setdefault((shows.lane_for(show, i, r), game), []).append(i)
        return [(lane, game, self.ordered(ids)) for (lane, game), ids in out.items()]

    def effect(self, eff, palette, home, show=None, length=None, skip=()):
        """Play a celebration (shows.py) in `palette`, then blend back to `home`.
        Each role's lights play its lane: team lights throughout, lights left as they are only if they're on
        (and switches). skip: lights that sit this one out (they stay as they are)."""
        if not self.ok or show is None:
            return
        show = shows.clean(show, keep_id=True)
        groups = self.groups(show, set(skip) | self.quiet)
        total = shows.play_length(show, eff.length) if length is None else length
        loop = {lane for lane, game, _ in groups if game == "team"} | {"team"}

        def make(sizes):   # the plan, for this many lights on each lane (a chase goes from one to the next)
            return shows.compile(show, palette, total, loop=loop, sizes=sizes)
        plan = make({lane: len(ids) for lane, _, ids in groups})
        self.home = home
        self.gen += 1
        if self.active:   # (a check still due on them from the last one is off; a loan is only of lights that play)
            mine = [i for lane, game, ids in groups if game == "team" and plan["lanes"].get(lane) for i in ids]
            self.claim(mine, ours=True)
            if self.loan is not None:
                self.loan = {i: s for i, s in self.loan.items() if i in mine}
        for lane, game, ids in groups:
            if not plan["lanes"].get(lane):
                continue
            if game == "asis":
                if lane not in self.flashing:
                    threading.Thread(target=self._flash, args=(make, lane, ids), daemon=True).start()
            elif self.active:
                threading.Thread(target=self._effect, args=(plan, self.gen, lane, ids, self.loan), daemon=True).start()

    def _wait(self, until, gen=None):
        """Sleep until `until`; False if a newer effect (or an interrupt) took over meanwhile."""
        while True:
            if gen is not None and gen != self.gen:
                return False
            left = until - time.time()
            if left <= 0:
                return True
            time.sleep(min(left, 0.1))

    def _send(self, ids, c, kinds=None, before=None):
        """One show command to some lights. kinds: entity -> kind(), for the flash lane's mix of lights;
        before: entity -> snapshot(), how they were (for the colour "current"; team lights: the team look)."""
        if not ids:
            return
        if c["rgb"] == "current":
            if before is None:
                if self.home:
                    self.look(ids, self.home, transition=c["tr"])
                return
            for i in ids:
                s = before.get(i)
                if s is None:
                    continue
                if i.startswith("switch.") or (kinds or {}).get(i) == "onoff":
                    self._call("turn_on" if s["on"] else "turn_off", {"entity_id": i}, domain=i.split(".", 1)[0])
                    continue
                for service, body in restore_calls(i, s, c["tr"]):
                    self._call(service, body)
            return
        if kinds is None:   # team lights: all colour
            groups = {"color": ids}
        else:
            groups = {}
            for i in ids:
                groups.setdefault(kinds.get(i, "onoff"), []).append(i)
        for k, g in groups.items():
            if k in ("onoff", "switch"):
                if c["sw"] is not None:
                    for i in g:
                        self._call("turn_on" if c["sw"] else "turn_off", {"entity_id": i}, domain=i.split(".", 1)[0])
                continue
            if c["rgb"] is None or c["bri"] <= 0.004:
                self._call("turn_off", {"entity_id": g, "transition": c["tr"]})
                continue
            body = {"entity_id": g, "brightness": max(1, min(255, round(c["bri"] * 255))), "transition": c["tr"]}
            if k == "color":
                body["rgb_color"] = list(c["rgb"])
            self._call("turn_on", body)

    def _effect(self, plan, gen, lane, ids, loan=None):
        """One lane on team lights, then they blend back to the team look (taken over for this celebration
        only, with no game look to go back to: back to exactly how they were). loan: only trying it out
        mid-game; entity -> how it was just before, which is where it goes back to."""
        t0 = time.time()
        before = dict(loan) if loan is not None else None
        for c in plan["lanes"][lane]:
            if not self._wait(t0 + c["t"], gen):
                return
            self._send(part(ids, c), c, before=before)
        if not self._wait(t0 + plan["ends"][lane], gen):
            return
        if plan["end"] != "team":
            return
        if before is not None:
            self._fade_back(self._take(loan, ids), plan["back"])
            ids = [i for i in ids if i not in before]   # (one we couldn't read goes back to the team look)
        if self.brief:
            self.give_back(ids, plan["back"])
        elif self.home and ids:
            self.look(ids, self.home, transition=plan["back"])   # blend back, don't jump

    def give_back(self, ids, transition):
        """Team lights fade straight back to how they were before we took them (release() then leaves them be)."""
        saved = self.saved or {}
        back = {i: saved[i] for i in ids if i in saved and i not in self.given_back}
        self.given_back.update(back)
        self._fade_back(back, transition)

    def _fade_back(self, back, transition):
        """Fade lights back to how they were (entity -> snapshot()), and check that they got there."""
        prev = {i: self.sent.get(i) for i in back}
        for i, s in back.items():
            for service, body in restore_calls(i, s, transition, fade_off=True):
                self._call(service, body)
        self.check_back(back, prev, transition + self.check_after)

    def _flash(self, make, lane, flash):
        """One lane on lights left as they are: the ones that are on right now (and switches, on or not), then
        each one goes back to exactly how it was. make(sizes): the plan, for the lights that join in."""
        self.flashing.add(lane)
        try:
            now = self.api.switchables()
            was = {i: self.was(i, now[i]) for i in flash if i in now}
            before = {i: s for i, s in was.items() if s["on"] or i.startswith("switch.")}
            if not before:
                return
            ids = [i for i in flash if i in before]   # still in map order
            self.claim(ids)
            plan = make({lane: len(ids)})
            t0 = time.time()
            for c in plan["lanes"][lane]:
                self._wait(t0 + c["t"])
                self._send(part(ids, c), c, self.kinds, before)
            self._wait(t0 + plan["ends"][lane])
            prev = {i: self.sent.get(i) for i in ids}
            self._send(ids, {"rgb": "current", "tr": plan["back"]}, self.kinds, before)   # back as they were
            self.check_back({i: before[i] for i in ids}, prev, plan["back"] + self.check_after)
        except Exception as e:
            log("home assistant flash error:", e)
        finally:
            self.flashing.discard(lane)

    def _call(self, service, body, domain="light"):
        ids = body.get("entity_id")
        for i in ids if isinstance(ids, list) else [ids]:
            self.sent[i] = service
        try:
            self.api.call(service, body, domain=domain)
        except Exception as e:
            log("home assistant error:", e)

    # ---- making sure lights really went back ----
    def claim(self, ids, ours=False):
        """These lights are ours again (a celebration, the team look): a check still due on them is off. ours: they
        show something new from here on, so how they should have been after the last one no longer counts."""
        for i in ids:
            self.claims[i] = self.claims.get(i, 0) + 1
            if ours:
                self.pending.pop(i, None)

    def was(self, i, st):
        """How a light is, to put it back to after a celebration: as it should be after going back from the last
        one, if that isn't checked yet (a few seconds), else as it is."""
        return self.pending.get(i) or snapshot(st)

    def check_back(self, saved, prev, after):
        """`after` seconds from now (once the fade back has ended), check that each light in saved (entity ->
        snapshot) is back as it was, and send it again if not. prev: the command each one had before going back
        (one switched off since by someone else is left off)."""
        if not saved:
            return
        tokens = {i: self.claims.get(i, 0) for i in saved}
        self.pending.update(saved)
        threading.Thread(target=self._check_back, args=(dict(saved), dict(prev), tokens, after), daemon=True).start()

    def _check_back(self, saved, prev, tokens, after):
        try:
            self._check(saved, prev, tokens, after)
        finally:
            for i, s in saved.items():
                if self.pending.get(i) is s:
                    self.pending.pop(i, None)

    def _check(self, saved, prev, tokens, after, tries=3):
        resent, names, wait = set(), {}, after
        for n in range(tries):
            time.sleep(wait)
            wait = self.check_gap
            try:
                now = self.api.switchables()
            except Exception as e:
                log(f"{self.name}: couldn't check the lights went back: {e}")
                continue
            wrong = []
            for i, s in saved.items():
                if self.claims.get(i, 0) != tokens[i]:
                    continue   # taken again since (the next celebration, the game): not for this check
                st = now.get(i)
                names[i] = ((st or {}).get("attributes") or {}).get("friendly_name") or i
                if back_as_saved(st, s) is not False:
                    continue
                if s["on"] and st["state"] == "off" and prev.get(i) != "turn_off":
                    continue   # switched off since, by you or an automation: leave it off
                wrong.append(i)
            if not wrong:
                break
            if n == tries - 1:
                log(f"{self.name}: {', '.join(wrong)} still not back to how they were")
                self._report("problem", f"{who(names, wrong)} didn\u2019t go back to how {it(wrong)} {was(wrong)}",
                             "Sent it three times, but Home Assistant still shows it differently. Check the light in Home Assistant.")
                return
            log(f"{self.name}: {', '.join(wrong)} didn't go back to how they were: sending it again")
            for i in wrong:
                for service, body in again_calls(i, saved[i]):
                    self._call(service, body, domain=i.split(".", 1)[0])
            resent.update(wrong)
        if resent:
            fixed = sorted(resent)
            self._report("back", f"{who(names, fixed)} back to how {it(fixed)} {was(fixed)}",
                         "Home Assistant missed it the first time, so GamedayLights sent it again")

    def _report(self, kind, text, detail):
        if self.report:
            try:
                self.report(kind, text, detail)
            except Exception as e:
                log("activity:", e)

    def status(self):
        return dict(super().status(), team_lights=len(self.team_ids), flash_lights=len(self.flash_ids),
                    roles={r["id"]: sum(x == r["id"] for x in self.role_of.values()) for r in self.roles})


# ---- the light picker ----
AREAS_TPL = "{% for s in states.light %}{{ s.entity_id }}\t{{ area_name(s.entity_id) or '' }}\n{% endfor %}"

# Everything the picker needs from Home Assistant's registries, in one template call (the REST API has no
# registry endpoints). Needs Home Assistant 2024.4+ (floors and labels); older ones fall back to AREAS_TPL.
CATALOG_TPL = """{%- set ns = namespace(e=[], f=[], a=[], l=[]) -%}
{%- for s in (states.light | list) + (states.switch | list) -%}
{%- set i = s.entity_id -%}{%- set ce = config_entry_id(i) -%}
{%- set ns.e = ns.e + [[i, area_id(i), labels(i), config_entry_attr(ce, 'domain') if ce else none,
  device_attr(i, 'manufacturer'), device_attr(i, 'model')]] -%}
{%- endfor -%}
{%- for f in floors() -%}{%- set ns.f = ns.f + [[f, floor_name(f)]] -%}{%- endfor -%}
{%- for a in areas() -%}{%- set ns.a = ns.a + [[a, area_name(a), floor_id(a)]] -%}{%- endfor -%}
{%- for x in labels() -%}{%- set ns.l = ns.l + [[x, label_name(x)]] -%}{%- endfor -%}
{{ {"e": ns.e, "f": ns.f, "a": ns.a, "l": ns.l} | to_json }}"""


def who(names, ids):
    """Kitchen pendant 1 / Kitchen pendant 1 and Island / 3 lights."""
    n = [names.get(i, i) for i in ids]
    return n[0] if len(n) == 1 else f"{n[0]} and {n[1]}" if len(n) == 2 else f"{len(n)} lights"


def it(ids):
    return "it" if len(ids) == 1 else "they"


def was(ids):
    return "was" if len(ids) == 1 else "were"


def part(ids, c):
    """The lights a show command is for: all of them, or (part [k, m]) lights k, k + m ... in map order."""
    return ids if c["part"] is None else ids[c["part"][0]::c["part"][1]]


def kind(st):
    """What a light can do: "color", "white" (dimmable or tunable white) or "onoff" (also every switch)."""
    if st.get("entity_id", "").startswith("switch."):
        return "onoff"
    modes = set((st.get("attributes") or {}).get("supported_color_modes") or [])
    if modes & COLOR_MODES:
        return "color"
    if modes & {"color_temp", "white", "brightness"}:
        return "white"
    return "onoff"


def is_group(st):
    """Light groups, old-style groups and Hue rooms/zones: driving them and their bulbs would double up."""
    a = st.get("attributes") or {}
    return bool(a.get("entity_id")) or bool(a.get("is_hue_group"))


def live(st):
    """What a light shows right now, for the picker's swatches: on, colour (css), brightness 0..1."""
    a = st.get("attributes") or {}
    on = st.get("state") == "on"
    rgb = None
    if on:
        if a.get("rgb_color"):
            rgb = tuple(a["rgb_color"][:3])
        elif a.get("hs_color"):
            rgb = colors.hs_to_rgb(*a["hs_color"][:2])
        elif a.get("color_temp_kelvin"):
            rgb = colors.kelvin_to_rgb(a["color_temp_kelvin"])
        else:
            rgb = colors.kelvin_to_rgb(2700)
    bri = a.get("brightness")
    return {"on": on, "available": st.get("state") not in ("unavailable", "unknown"),
            "rgb": "#%02x%02x%02x" % tuple(int(v) for v in rgb) if rgb else None,
            "bri": round(bri / 255, 2) if on and bri is not None else (1.0 if on else 0.0)}


def catalog(host, token):
    """Every light and switch with its place in the house, for the light picker:
    {"entities": [...], "floors": [...], "areas": [...], "labels": [...], "rich": bool}.
    rich is False on Home Assistants too old for floors and labels: entities then carry their area only."""
    api = API(host, token)
    states = [s for s in api.get("states") if s["entity_id"].startswith(("light.", "switch."))]
    reg, rich = {}, True
    floors, areas, labels = [], [], []
    try:
        j = json.loads(api.template(CATALOG_TPL))
        reg = {row[0]: row for row in j["e"]}
        floors = [{"id": f, "name": n} for f, n in j["f"]]
        areas = [{"id": a, "name": n, "floor": f} for a, n, f in j["a"]]
        labels = [{"id": x, "name": n} for x, n in j["l"]]
    except Exception as e:
        rich = False
        log("home assistant: registry details unavailable, areas only:", e)
        try:
            names = {}
            for line in api.template(AREAS_TPL).splitlines():
                if "\t" in line:
                    i, area = line.split("\t", 1)
                    if area.strip():
                        names[i.strip()] = area.strip()
            ids = {n: "area:" + n.lower() for n in set(names.values())}
            areas = [{"id": ids[n], "name": n, "floor": None} for n in sorted(ids)]
            reg = {i: [i, ids[n], [], None, None, None] for i, n in names.items()}
        except Exception as e2:   # areas are only a nicety
            log("home assistant areas:", e2)
    out = []
    for s in states:
        i, a = s["entity_id"], s.get("attributes") or {}
        _, area, labs, integration, maker, model = reg.get(i) or [i, None, [], None, None, None]
        out.append(dict({"id": i, "name": a.get("friendly_name") or i, "domain": i.split(".", 1)[0],
                         "kind": kind(s), "group": is_group(s) or integration == "group",
                         "area": area, "labels": labs or [], "integration": integration,
                         "manufacturer": maker, "model": model}, **live(s)))
    out.sort(key=lambda l: l["name"].lower())
    return {"entities": out, "floors": floors, "areas": areas, "labels": labels, "rich": rich}


def live_states(host, token, ids=None):
    """{entity: live(state)} for the picker's swatches, every few seconds."""
    want = set(ids) if ids else None
    return {s["entity_id"]: live(s) for s in API(host, token).get("states")
            if s["entity_id"].startswith(("light.", "switch.")) and (want is None or s["entity_id"] in want)}


def list_lights(host, token):
    """Lights with their area (the simple list, kept for scripts and older pages)."""
    cat = catalog(host, token)
    names = {a["id"]: a["name"] for a in cat["areas"]}
    out = [{"id": e["id"], "name": e["name"], "room": names.get(e["area"], ""), "color": e["kind"] == "color",
            "group": e["group"], "on": e["on"]} for e in cat["entities"] if e["domain"] == "light"]
    return sorted(out, key=lambda l: (l["room"] or "~", l["name"].lower()))


def list_speakers(host, token):
    """Media players, with their area and whether they can play a sound over what's on."""
    api = API(host, token)
    players = api.players()
    areas = {}
    try:
        for line in api.template(AREAS_TPL.replace("states.light", "states.media_player")).splitlines():
            if "\t" in line:
                e, area = line.split("\t", 1)
                areas[e.strip()] = area.strip()
    except Exception as e:
        log("home assistant areas:", e)
    out = []
    for i, s in players.items():
        a = s.get("attributes") or {}
        if s.get("state") == "unavailable":
            continue
        out.append({"id": i, "name": a.get("friendly_name") or i, "room": areas.get(i, ""),
                    "announce": bool(int(a.get("supported_features") or 0) & ANNOUNCE)})
    return sorted(out, key=lambda l: (l["room"] or "~", l["name"].lower()))


ENTITIES_TPL = """{%- for s in states -%}{%- if s.domain in DOMAINS -%}
{{ s.entity_id }}\t{{ area_name(s.entity_id) or '' }}
{% endif -%}{%- endfor -%}"""


def list_entities(host, token, domains):
    """Entities of some domains (for the house rules' pickers: bed sensors, a vacation switch), with their
    state, device class and room. domains: fixed names from rules.py, never user input."""
    api = API(host, token)
    rows = [s for s in api.get("states") if s["entity_id"].split(".", 1)[0] in domains]
    rooms = {}
    try:
        for line in api.template(ENTITIES_TPL.replace("DOMAINS", json.dumps(list(domains)))).splitlines():
            if "\t" in line:
                i, area = line.split("\t", 1)
                rooms[i.strip()] = area.strip()
    except Exception as e:
        log("home assistant areas:", e)
    out = []
    for st in rows:
        a = st.get("attributes") or {}
        out.append({"id": st["entity_id"], "name": a.get("friendly_name") or st["entity_id"],
                    "state": st.get("state"), "class": a.get("device_class"), "room": rooms.get(st["entity_id"], "")})
    return sorted(out, key=lambda x: x["name"].lower())


def identify(host, token, entity):
    """Blink a light so you can tell which one it is (a switch: off and on, or on and off, then back)."""
    api = API(host, token)
    if not entity.startswith("switch."):
        api.call("turn_on", {"entity_id": entity, "flash": "short"})
        return
    was = api.get("states/" + entity).get("state") == "on"
    for service in (("turn_off", "turn_on") if was else ("turn_on", "turn_off")):
        api.call(service, {"entity_id": entity}, domain="switch")
        time.sleep(0.8)


def check_token(host, token):
    """Raises if Home Assistant isn't there or the token is wrong."""
    r = API(host, token).get("", timeout=4)
    if not isinstance(r, dict) or "message" not in r:
        raise RuntimeError("that doesn't look like Home Assistant")


def probe(host):
    """Is Home Assistant at this address? (Its frontend serves a manifest, no login needed.)"""
    if host == SUPERVISOR:
        return {"type": "homeassistant", "host": SUPERVISOR, "name": "Home Assistant (this one)"}
    url = base_url(host)
    m = http_json(url + "/manifest.json", timeout=3)
    if "Home Assistant" not in (m.get("name") or ""):
        raise RuntimeError("not Home Assistant")
    return {"type": "homeassistant", "host": url, "name": "Home Assistant"}


def discover(timeout=2.0):
    if in_addon():   # the Home Assistant we're running inside: no token needed
        return [{"type": "homeassistant", "host": SUPERVISOR, "name": "Home Assistant (this one)"}]
    from ..discovery import mdns
    return [{"type": "homeassistant", "host": f"http://{d['ip']}:8123", "name": d["name"] or "Home Assistant"}
            for d in mdns("_home-assistant._tcp.local", timeout)]
