"""House rules: when the lights hold back. Kept in config.json under "rules".

  bed        Home Assistant sensors that read "on" when someone's in bed (a bed occupancy sensor, a
             sleep-mode toggle). Once all of them are on (or any, if you choose), celebrations are held:
             no light show and no sound. Team colours stay as they are.
  vacation   a Home Assistant entity that means you're away: an input_boolean or switch that's on, or an
             alarm set to Vacation. While it is, there are no game lights and no themes, the same as
             Vacation mode in the app (the engine's paused()).
  limelight  while a Limelight show plays, celebrations are held, and a game that starts waits for the
             show to finish before taking the lights.
  quiet      rooms (Home Assistant areas) with quiet hours, e.g. the bedroom from 22:00 to 07:00. Their
             lights sit celebrations out, and during a game they go back to how they were until the quiet
             time is over. from == to means all day.

Checker asks Home Assistant for what the rules need, in one template call (sensor states, the lights'
rooms and Home Assistant's own clock, so quiet hours follow its time zone) plus Limelight's status over
the websocket, and keeps the answer for a few seconds. A rule it can't check doesn't hold anything back.
"""
import json
import re
import threading
import time

from .drivers import ha_websocket
from .drivers import homeassistant as ha
from .util import log

DEFAULT = {"bed": {"ids": [], "need": "all"}, "vacation": None, "limelight": True, "quiet": {}}
BED_DOMAINS = ("binary_sensor", "input_boolean", "switch")
VACATION_DOMAINS = ("input_boolean", "switch", "binary_sensor", "alarm_control_panel")
ENTITY = re.compile(r"^[a-z_]+\.[a-z0-9_]+$")
AREA = re.compile(r"^[A-Za-z0-9_:\-. ]{1,80}$")
HHMM = re.compile(r"^([01]\d|2[0-3]):[0-5]\d$")
LIMELIGHT_ACTIVE = ("intro", "starting", "running", "jumping")   # Limelight's engine states while a show is on
MAX_IDS, MAX_ROOMS = 20, 100

# Sensor states, the picked lights' rooms and Home Assistant's clock. IDS / LIGHTS / AREAS are JSON lists of
# checked ids (ENTITY / AREA), so nothing from outside reaches the template as code.
RULES_TPL = """{%- set ns = namespace(s=[], a=[], n=[]) -%}
{%- for i in IDS -%}{%- set ns.s = ns.s + [[i, states(i), state_attr(i, 'friendly_name')]] -%}{%- endfor -%}
{%- for i in LIGHTS -%}{%- set ns.a = ns.a + [[i, area_id(i)]] -%}{%- endfor -%}
{%- for x in AREAS -%}{%- set ns.n = ns.n + [[x, area_name(x)]] -%}{%- endfor -%}
{{ {"now": now().strftime('%H:%M'), "s": ns.s, "a": ns.a, "n": ns.n} | to_json }}"""


def _ids(v, domains):
    out = []
    for i in v if isinstance(v, list) else []:
        if isinstance(i, str) and ENTITY.match(i) and i.split(".", 1)[0] in domains and i not in out:
            out.append(i)
    return out[:MAX_IDS]


def clean(r):
    r = r if isinstance(r, dict) else {}
    bed = r.get("bed") if isinstance(r.get("bed"), dict) else {}
    vac = r.get("vacation")
    quiet = {}
    for area, q in (r.get("quiet") if isinstance(r.get("quiet"), dict) else {}).items():
        if len(quiet) >= MAX_ROOMS or not (isinstance(area, str) and AREA.match(area)) or not isinstance(q, dict):
            continue
        frm, to = q.get("from"), q.get("to")
        if isinstance(frm, str) and isinstance(to, str) and HHMM.match(frm) and HHMM.match(to):
            quiet[area] = {"from": frm, "to": to}
    return {"bed": {"ids": _ids(bed.get("ids"), BED_DOMAINS), "need": "any" if bed.get("need") == "any" else "all"},
            "vacation": vac if isinstance(vac, str) and ENTITY.match(vac) and vac.split(".", 1)[0] in VACATION_DOMAINS else None,
            "limelight": r.get("limelight") is not False,
            "quiet": quiet}


def get(cfg):
    return clean(cfg.get("rules"))


def save(cfg, r):
    r = clean(r)
    with cfg.lock:
        cfg["rules"] = r
        cfg.save()
    return r


def is_on(entity, state):
    """Does this sensor say "yes" (in bed / on vacation)?"""
    if entity.startswith("alarm_control_panel."):
        return state == "armed_vacation"
    return state == "on"


def in_window(now, frm, to):
    """Is "HH:MM" `now` inside quiet hours from `frm` to `to` (they can run over midnight; equal = all day)?"""
    if frm == to:
        return True
    if frm < to:
        return frm <= now < to
    return now >= frm or now < to


def evaluate(r, states, now, areas, limelight=None):
    """What the rules say right now.
    r: clean(rules); states: {entity: state}; now: "HH:MM" (Home Assistant's clock); areas: {light: area id};
    limelight: {"state": ..., "show": name} or None when it's off or unknown.
    -> {"hold": why celebrations are held or None, "vacation": bool, "quiet_rooms": [area], "quiet": {light}}"""
    bed = r["bed"]
    hold = None
    if bed["ids"]:
        known = [i for i in bed["ids"] if states.get(i) not in (None, "unknown", "unavailable")]
        yes = [i for i in known if is_on(i, states[i])]
        if known and (len(yes) == len(bed["ids"]) if bed["need"] == "all" else yes):
            hold = "Everyone’s in bed" if bed["need"] == "all" and len(bed["ids"]) > 1 else "Someone’s in bed" if len(bed["ids"]) > 1 else "Bedtime"
    if limelight and r["limelight"] and limelight.get("state") in LIMELIGHT_ACTIVE:
        hold = hold or "A Limelight show is playing"
    vac = bool(r["vacation"] and is_on(r["vacation"], states.get(r["vacation"])))
    rooms = [a for a, q in r["quiet"].items() if now and in_window(now, q["from"], q["to"])]
    quiet = {i for i, a in areas.items() if a and a in rooms}
    return {"hold": hold, "vacation": vac, "quiet_rooms": rooms, "quiet": quiet}


EMPTY = {"hold": None, "vacation": False, "quiet_rooms": [], "quiet": set()}


class Checker:
    """Checks the rules against Home Assistant, at most every few seconds (whoever asks: the engine before a
    celebration, the web page). `ha` returns the Home Assistant device config, or None."""

    def __init__(self, cfg, ha_device):
        self.cfg, self.ha_device = cfg, ha_device
        self.lock = threading.Lock()
        self.at, self.result, self.detail = 0.0, dict(EMPTY), {}
        self.no_limelight_until = 0.0   # Limelight isn't installed: ask again in a while, not every check

    def check(self, max_age=15.0):
        with self.lock:
            if time.time() - self.at < max_age:
                return self.result
            self.at = time.time()
            try:
                self.result, self.detail = self._check()
            except Exception as e:   # can't tell: hold nothing back
                log(f"house rules: couldn't check ({type(e).__name__}: {e})")
                self.result, self.detail = dict(EMPTY), {"error": str(e)}
            return self.result

    def _check(self):
        r = get(self.cfg)
        d = self.ha_device()
        if not d or not d.get("key"):
            return dict(EMPTY), {"error": "Home Assistant isn't connected"}
        api = ha.API(d.get("host"), d.get("key"))
        ids = list(dict.fromkeys(r["bed"]["ids"] + ([r["vacation"]] if r["vacation"] else [])))
        lights = [i for i in (d.get("lights") or {}) if ENTITY.match(i)] if r["quiet"] else []
        states, names, areas, area_names, now = {}, {}, {}, {}, None
        if ids or r["quiet"]:
            tpl = (RULES_TPL.replace("IDS", json.dumps(ids)).replace("LIGHTS", json.dumps(lights))
                   .replace("AREAS", json.dumps([a for a in r["quiet"] if AREA.match(a)])))
            j = json.loads(api.template(tpl))
            states = {i: s for i, s, _ in j["s"]}
            names = {i: n or i for i, _, n in j["s"]}
            areas = {i: a for i, a in j["a"]}
            area_names = {a: n or a for a, n in j["n"]}
            now = j["now"]
        limelight = None
        if r["limelight"] and time.time() >= self.no_limelight_until:
            limelight = limelight_status(api)
            if limelight and limelight["state"] == "missing":
                self.no_limelight_until = time.time() + 600
        elif r["limelight"]:
            limelight = {"state": "missing"}
        res = evaluate(r, states, now, areas, limelight)
        detail = {"now": now, "states": {i: {"state": states.get(i), "name": names.get(i, i),
                                             "yes": is_on(i, states.get(i))} for i in ids},
                  "limelight": limelight, "rooms": area_names,
                  "room_lights": {a: sorted(i for i, x in areas.items() if x == a) for a in r["quiet"]}}
        return res, detail

    def summary(self):
        """For the app's status: what's holding the lights back right now (from the last check)."""
        res, det = self.result, self.detail
        names = det.get("rooms") or {}
        vac = get(self.cfg)["vacation"]
        return {"hold": res["hold"], "vacation": (det.get("states", {}).get(vac) or {}).get("name", vac) if res["vacation"] else None,
                "quiet": [names.get(a, a) for a in res["quiet_rooms"]], "quiet_ids": list(res["quiet_rooms"]),
                "limelight": (det.get("limelight") or {}).get("state")}


def limelight_status(api):
    """{"state": "idle" | "running" | ..., "show": name} from Limelight, {"state": "missing"} if it isn't
    installed, None if Home Assistant's websocket couldn't be reached."""
    try:
        (ok, st), (ok2, lst) = ha_websocket.call(api.url, api.token,
                                                 [{"type": "limelight/engine/status"}, {"type": "limelight/shows/list"}])
    except Exception as e:
        log(f"house rules: Limelight status unavailable ({type(e).__name__}: {e})")
        return None
    if not ok:
        return {"state": "missing"} if (st or {}).get("code") in ("unknown_command", "not_loaded", "not_found") else None
    name = None
    if ok2 and isinstance(lst, list):
        name = next((s.get("name") for s in lst if isinstance(s, dict) and s.get("id") == st.get("show_id")), None)
    return {"state": st.get("state"), "show": name}
