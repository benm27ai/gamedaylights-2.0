"""Home Assistant driver against a fake Home Assistant REST API (no real lights)."""
import base64
import hashlib
import json
import struct
import tempfile
import threading
import time
import unittest
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

from gamedaylights import shows
from gamedaylights.config import State
from gamedaylights.drivers import homeassistant as ha
from gamedaylights.effects import COMMON, Effect

TOKEN = "good-token"


def light(state, mode=None, modes=("hs", "color_temp"), **attrs):
    a = dict(supported_color_modes=list(modes), color_mode=mode, friendly_name=attrs.pop("name", "x"), **attrs)
    return {"state": state, "attributes": a}


class FakeHA:
    def __init__(self):
        self.lights = {
            "light.lamp": light("on", "color_temp", brightness=200, color_temp_kelvin=2700, name="Lamp"),
            "light.strip": light("off", None, name="Strip"),
            "light.bulb": light("on", "hs", brightness=120, hs_color=[30, 80], name="Bulb"),
            "light.white": light("on", "color_temp", modes=("color_temp",), brightness=90, name="White only"),
        }
        self.calls = []
        self.rich = True   # answers the catalog template (Home Assistant 2024.4+); False: too old, a 400
        self.rules_answer = None   # what the house rules' template returns (rules.py)
        self.templates = []        # templates it was asked
        self.limelight = None      # Limelight's engine status over the websocket; None = not installed
        self.ws_sessions = 0
        self.lose = None       # (service, body) -> True: that command is lost on the way (a busy Zigbee network)
        self.halfway = set()   # lights that drop the colour of a fade that also changes brightness (some IKEA bulbs)
        fake = self

        class H(BaseHTTPRequestHandler):
            def log_message(self, *a):
                pass

            def send(self, obj, code=200, raw=False):
                b = obj.encode() if raw else json.dumps(obj).encode()
                self.send_response(code)
                self.send_header("Content-Length", str(len(b)))
                self.end_headers()
                self.wfile.write(b)

            def authed(self):
                if self.headers.get("Authorization") != "Bearer " + TOKEN:
                    self.send({"message": "401: Unauthorized"}, 401)
                    return False
                return True

            # ---- the websocket API (server side of RFC 6455: unmasked frames out, masked frames in) ----
            def ws_send(self, obj, split=False):
                data = json.dumps(obj).encode()
                parts = [data[:5], data[5:]] if split else [data]
                for n, part in enumerate(parts):
                    op = (0x1 if n == 0 else 0x0) | (0x80 if n == len(parts) - 1 else 0)
                    ln = len(part)
                    head = bytes([op, ln]) if ln < 126 else bytes([op, 126]) + struct.pack("!H", ln)
                    self.wfile.write(head + part)

            def ws_recv(self):
                b0, b1 = self.rfile.read(2)
                n = b1 & 0x7F
                if n == 126:
                    n = struct.unpack("!H", self.rfile.read(2))[0]
                mask = self.rfile.read(4)
                data = bytes(b ^ mask[i % 4] for i, b in enumerate(self.rfile.read(n)))
                return None if b0 & 0x0F == 0x8 else json.loads(data) if b0 & 0x0F == 0x1 else {}

            def websocket(self):
                fake.ws_sessions += 1
                acc = base64.b64encode(hashlib.sha1((self.headers["Sec-WebSocket-Key"] + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11").encode()).digest()).decode()
                self.send_response(101)
                self.send_header("Upgrade", "websocket")
                self.send_header("Connection", "Upgrade")
                self.send_header("Sec-WebSocket-Accept", acc)
                self.end_headers()
                self.ws_send({"type": "auth_required", "ha_version": "2026.12.0"})
                m = self.ws_recv()
                if m.get("access_token") != TOKEN:
                    return self.ws_send({"type": "auth_invalid", "message": "Invalid access token"})
                self.ws_send({"type": "auth_ok"})
                self.wfile.write(bytes([0x89, 2]) + b"hi")   # a ping: the client must answer and carry on
                while True:
                    m = self.ws_recv()
                    if m is None:
                        return
                    if m == {}:
                        continue   # (its pong)
                    if fake.limelight is None:
                        self.ws_send({"id": m["id"], "type": "result", "success": False,
                                      "error": {"code": "unknown_command", "message": "Unknown command."}})
                    elif m["type"] == "limelight/engine/status":
                        self.ws_send({"id": m["id"], "type": "result", "success": True, "result": fake.limelight}, split=True)
                    elif m["type"] == "limelight/shows/list":
                        self.ws_send({"id": m["id"], "type": "result", "success": True,
                                      "result": [{"id": "s1", "name": "Holiday show", "rev": 3}]})

            def do_GET(self):
                if self.path == "/api/websocket" and self.headers.get("Upgrade") == "websocket":
                    return self.websocket()
                if self.path == "/manifest.json":
                    return self.send({"name": "Home Assistant", "short_name": "Assistant"})
                if not self.authed():
                    return
                if self.path == "/api/":
                    return self.send({"message": "API running."})
                if self.path == "/api/states":
                    return self.send([dict(v, entity_id=k) for k, v in fake.lights.items()]
                                     + [{"entity_id": "sensor.t", "state": "1", "attributes": {}}])
                if self.path.startswith("/api/states/"):
                    return self.send(dict(fake.lights[self.path[12:]], entity_id=self.path[12:]))
                self.send({}, 404)

            def do_POST(self):
                if not self.authed():
                    return
                body = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
                if self.path == "/api/template":
                    fake.templates.append(body["template"])
                    if "area_name(x)" in body["template"]:   # the house rules' check
                        return self.send(json.dumps(fake.rules_answer), raw=True)
                    if "s.domain in" in body["template"]:   # the house rules' pickers: rooms
                        return self.send("binary_sensor.ben_bed\tBedroom\n", raw=True)
                    if "floors()" in body["template"]:
                        if not fake.rich:
                            return self.send({"message": "UndefinedError: 'floors' is undefined"}, 400)
                        return self.send(json.dumps({
                            "e": [["light.lamp", "living_room", ["accent"], "hue", "Signify", "Hue go"],
                                  ["light.strip", None, [], "wled", None, None],
                                  ["switch.goal_lamp", "living_room", [], "tplink", "TP-Link", "HS103"]],
                            "f": [["ground", "Ground floor"]],
                            "a": [["living_room", "Living room", "ground"], ["bedroom", "Bedroom", None]],
                            "l": [["accent", "Accent"]]}), raw=True)
                    return self.send("light.lamp\tLiving room\nlight.strip\t\n", raw=True)
                service = self.path.rsplit("/", 1)[-1]
                fake.calls.append((service, body))
                if service == "play_media":
                    return self.send([])
                ids = body["entity_id"] if isinstance(body["entity_id"], list) else [body["entity_id"]]
                if fake.lose and fake.lose(service, body):
                    return self.send([])
                for i in ids:
                    st = fake.lights[i]
                    st["state"] = "on" if service == "turn_on" else "off"
                    if "white" in body:   # an RGBW light's white mode, at that brightness
                        st["attributes"].update(color_mode="white", brightness=body["white"])
                    half = i in fake.halfway and body.get("transition") and "brightness" in body
                    for k in ("brightness", "rgb_color", "hs_color", "color_temp_kelvin", "xy_color"):
                        if k in body and not (k != "brightness" and half):
                            st["attributes"][k] = body[k]
                            if k != "brightness":   # (one colour at a time, as Home Assistant shows it)
                                for o in ("rgb_color", "hs_color", "color_temp_kelvin", "xy_color"):
                                    if o != k:
                                        st["attributes"][o] = None
                                st["attributes"]["color_mode"] = {"rgb_color": "rgb", "hs_color": "hs", "xy_color": "xy",
                                                                  "color_temp_kelvin": "color_temp"}[k]
                self.send([])

        self.srv = ThreadingHTTPServer(("127.0.0.1", 0), H)
        threading.Thread(target=self.srv.serve_forever, daemon=True).start()
        self.host = f"http://127.0.0.1:{self.srv.server_port}"


class TestHomeAssistant(unittest.TestCase):
    def setUp(self):
        self.fake = FakeHA()
        ha.HomeAssistant.pending, ha.HomeAssistant.claims = {}, {}   # (each test's lights are its own)
        self.state = State(Path(tempfile.mkdtemp()) / "state.json")

    def tearDown(self):
        self.fake.srv.shutdown()

    def driver(self, lights):
        d = ha.HomeAssistant({"id": "h", "type": "homeassistant", "host": self.fake.host, "key": TOKEN,
                              "lights": lights}, self.state)
        d.start()
        return d

    def test_base_url(self):
        self.assertEqual(ha.base_url("192.168.1.5"), "http://192.168.1.5:8123")
        self.assertEqual(ha.base_url("homeassistant.local:8123"), "http://homeassistant.local:8123")
        self.assertEqual(ha.base_url("https://ha.example.com/"), "https://ha.example.com")
        self.assertEqual(ha.base_url("supervisor"), "http://supervisor/core")

    def test_setup_helpers(self):
        self.assertEqual(ha.probe(self.fake.host)["type"], "homeassistant")
        ha.check_token(self.fake.host, TOKEN)
        with self.assertRaises(Exception):
            ha.check_token(self.fake.host, "wrong")
        lights = {l["id"]: l for l in ha.list_lights(self.fake.host, TOKEN)}
        self.assertEqual(set(lights), {"light.lamp", "light.strip", "light.bulb", "light.white"})
        self.assertEqual(lights["light.lamp"]["room"], "Living room")
        self.assertFalse(lights["light.white"]["color"])

    def test_game_saves_and_restores(self):
        d = self.driver({"light.lamp": "team", "light.strip": "team", "light.white": "team"})
        self.assertTrue(d.ok)
        self.assertEqual(sorted(d.team_ids), ["light.lamp", "light.strip"])   # white-only light: no team colours...
        self.assertEqual(d.flash_ids, ["light.white"])   # ...it joins in as the lights left as they are do
        d.take_over()
        d.team({"hue": [(0, 34, 68), (105, 190, 40)]})
        L = self.fake.lights
        self.assertEqual(L["light.strip"]["state"], "on")
        self.assertEqual(L["light.lamp"]["attributes"]["color_mode"], "rgb")
        d.release()
        self.assertEqual(L["light.lamp"]["state"], "on")
        self.assertEqual(L["light.lamp"]["attributes"]["color_temp_kelvin"], 2700)
        self.assertEqual(L["light.lamp"]["attributes"]["brightness"], 200)
        self.assertEqual(L["light.strip"]["state"], "off")
        self.assertIsNone(self.state["saved"].get("h"))

    def test_celebration_fades_then_blends_back(self):
        d = self.driver({"light.lamp": "team", "light.bulb": "flash"})
        d.take_over()
        pal = {"hue": [(0, 34, 68), (105, 190, 40)]}
        d.team(pal)
        n = len(self.fake.calls)
        show = {"length": 2.2, "lanes": {
            "team": [{"start": 0, "dur": 0.6, "fx": "glow", "c1": "secondary", "b1": 1, "ease": 0.5},
                     {"start": 0.6, "dur": 1.6, "fx": "dance", "c1": "secondary", "c2": "primary", "rate": 0.8}],
            "flash": [{"start": 0, "dur": 1.6, "fx": "breathe", "c1": "secondary", "c2": "secondary", "b2": 0.4, "rate": 1.6}]}}
        d.effect(Effect("touchdown", 15, room=4, label="TD"), pal, pal, show=show)
        time.sleep(3.6)
        team = [b for s, b in self.fake.calls[n:] if s == "turn_on" and b.get("entity_id") == ["light.lamp"]]
        self.assertGreaterEqual(len(team), 4)   # glow, two dance steps, then back to team colours
        self.assertTrue(all(b["transition"] > 0 for b in team))   # every change fades, none jumps
        self.assertEqual(team[0]["rgb_color"], [105, 190, 40])
        self.assertEqual(team[-1]["rgb_color"], [0, 34, 68])
        bulb = self.fake.lights["light.bulb"]["attributes"]
        self.assertEqual((bulb["hs_color"], bulb["brightness"]), ([30, 80], 120))   # joined in, then put back
        n = len(self.fake.calls)
        d.effect(COMMON["loss"], pal, pal, show=shows.find({}, "fadeout"), length=0.8)
        time.sleep(1.2)
        loss = [b for s, b in self.fake.calls[n:] if s == "turn_on"]
        self.assertEqual([round(b["brightness"] / 255, 1) for b in loss], [0.8, 0.1])   # sinks and stays low
        d.release()

    def test_one_off_fades_straight_back_to_how_they_were(self):
        """Taken for one celebration only (Play on my lights, a test button, a game with team colours off): as it
        ends, team lights fade straight back to how they were, over the show's own fade, not via team colours."""
        d = self.driver({"light.lamp": "team", "light.strip": "team"})
        d.take_over()
        d.brief = True   # (the engine's take_over(brief=True))
        pal = {"hue": [(0, 34, 68), (105, 190, 40)]}
        d.team(pal)
        n = len(self.fake.calls)
        show = {"length": 0.6, "back": 2, "lanes": {"team": [{"start": 0, "dur": 0.6, "fx": "glow", "c1": "secondary", "b1": 1}]}}
        d.effect(Effect("td", 5), pal, pal, show=show)
        time.sleep(1.2)
        after = self.fake.calls[n + 1:]   # (after the glow)
        self.assertNotIn([0, 34, 68], [b.get("rgb_color") for _, b in after])   # no detour through team colours
        self.assertIn(("turn_on", {"entity_id": "light.lamp", "transition": 2.0, "brightness": 200, "color_temp_kelvin": 2700}), after)
        self.assertIn(("turn_off", {"entity_id": "light.strip", "transition": 2.0}), after)   # was off: fades out
        L = self.fake.lights
        self.assertEqual((L["light.lamp"]["attributes"]["color_temp_kelvin"], L["light.strip"]["state"]), (2700, "off"))
        n = len(self.fake.calls)
        d.release()
        self.assertEqual(self.fake.calls[n:], [])   # back already: nothing sent twice
        self.assertIsNone(self.state["saved"].get("h"))
        self.assertFalse(d.active or d.brief)

    def in_a_game(self):
        """A driver with the team look on, then one light dimmed to a warm white by you and one switched off."""
        d = self.driver({"light.lamp": "team", "light.bulb": "team", "light.strip": "team"})
        d.check_after, d.check_gap = 0.2, 0.2
        d.take_over()
        d.team(self.PAL)
        L = self.fake.lights
        L["light.lamp"]["attributes"].update(color_mode="color_temp", color_temp_kelvin=2200, brightness=64, rgb_color=None, hs_color=None)
        L["light.strip"]["state"] = "off"
        return d, L

    PAL = {"hue": [(0, 34, 68), (105, 190, 40)]}
    TRY = {"length": 0.6, "back": 0.4, "lanes": {"team": [{"start": 0, "dur": 0.6, "fx": "glow", "c1": "secondary", "b1": 1, "ease": 0}]}}

    def look_of(self, i):
        a = self.fake.lights[i]["attributes"]
        return self.fake.lights[i]["state"], a.get("brightness"), a.get("color_temp_kelvin"), a.get("rgb_color")

    def test_trying_one_out_mid_game_goes_back_to_just_before(self):
        """Play on my lights in a game with the team look on: each light goes back to how it was just before, with
        what you changed since the game began, not to the team look, and not to how it was before the game."""
        d, L = self.in_a_game()
        before = {i: self.look_of(i) for i in d.team_ids}
        self.assertEqual(before["light.lamp"], ("on", 64, 2200, None))
        saved = json.loads(json.dumps(d.saved))
        self.assertTrue(d.lend())
        d.effect(Effect("pulse", 0.6), self.PAL, self.PAL, self.TRY, 0.6)
        time.sleep(0.3)
        self.assertEqual({self.look_of(i)[3] and tuple(self.look_of(i)[3]) for i in d.team_ids}, {(105, 190, 40)})   # playing
        time.sleep(0.9)
        self.assertEqual(L["light.lamp"]["attributes"]["color_temp_kelvin"], 2200)
        self.assertEqual(L["light.lamp"]["attributes"]["brightness"], 64)
        self.assertEqual(self.look_of("light.bulb"), before["light.bulb"])   # (it was in the team look: still is)
        self.assertEqual(L["light.strip"]["state"], "off")
        n = len(self.fake.calls)
        d.end_loan()
        self.assertEqual(self.fake.calls[n:], [])   # back already: nothing sent twice
        self.assertTrue(d.active)
        self.assertEqual(d.saved, saved)            # the end of the game still goes back to before the game
        d.release()
        self.assertEqual(L["light.lamp"]["attributes"]["color_temp_kelvin"], 2700)

    def test_a_score_after_trying_one_out_still_ends_in_team_colours(self):
        """A real score right after it, while the check that the lights went back is still due: the check doesn't
        undo the celebration or the team look, and they end in team colours."""
        d, L = self.in_a_game()
        d.lend()
        d.effect(Effect("pulse", 0.6), self.PAL, self.PAL, self.TRY, 0.6)
        time.sleep(0.7)
        d.end_loan()
        d.effect(Effect("td", 0.6), self.PAL, self.PAL, self.TRY, 0.6)
        time.sleep(1.6)
        self.assertEqual({tuple(self.look_of(i)[3]) for i in d.team_ids}, {(0, 34, 68), (105, 190, 40)})
        self.assertEqual([self.look_of(i)[0] for i in d.team_ids], ["on"] * 3)
        self.assertEqual([i for i in d.team_ids if i in ha.HomeAssistant.pending], [])
        d.release()

    def test_trying_one_out_cut_short_or_one_that_stays_as_it_ends(self):
        """Stopped half way, or a celebration that stays as it ends: back to just before all the same. Trying
        again straight away goes back to the same place, not to the middle of the last one."""
        d, L = self.in_a_game()
        lamp = lambda: (L["light.lamp"]["attributes"]["color_temp_kelvin"], L["light.lamp"]["attributes"]["brightness"])
        d.lend()
        d.effect(Effect("pulse", 5), self.PAL, self.PAL, dict(self.TRY, length=5), 5)
        time.sleep(0.2)
        d.interrupt()
        self.assertEqual((lamp(), L["light.strip"]["state"]), ((2200, 64), "off"))
        L["light.lamp"]["attributes"].update(color_temp_kelvin=None, brightness=200)   # (half way through its fade)
        d.lend()
        self.assertEqual((d.loan["light.lamp"]["value"], d.loan["light.lamp"]["bri"]), (2200, 64))
        d.effect(Effect("pulse", 0.6), self.PAL, self.PAL, dict(self.TRY, end="hold"), 0.6)
        time.sleep(0.8)
        self.assertEqual(L["light.lamp"]["attributes"]["rgb_color"], [105, 190, 40])   # stays as it ends...
        d.end_loan()
        self.assertEqual((lamp(), L["light.strip"]["state"]), ((2200, 64), "off"))     # ...until it's over
        d.release()

    def test_lights_left_as_they_are_really_go_back(self):
        """Kitchen pendants and the like, left as they are, join in a touchdown and must end exactly as they were:
        an RGBW light in its white mode goes back to white, and one that missed going back (the command lost on
        a busy Zigbee network, or a bulb that dropped the colour of a combined fade) is sent it again."""
        L = self.fake.lights
        L["light.island"] = light("on", "white", modes=("rgbw", "white"), brightness=200, name="Island")
        L["light.pendant"] = light("on", "color_temp", brightness=150, color_temp_kelvin=3000, name="Kitchen pendant")
        d = self.driver({"light.lamp": "team", "light.bulb": "flash", "light.island": "flash", "light.pendant": "flash"})
        d.check_after, d.check_gap = 0.3, 0.3
        notes = []
        d.report = lambda *a: notes.append(a)
        self.fake.halfway.add("light.pendant")
        lost = []
        self.fake.lose = lambda service, body: (body["entity_id"] == "light.bulb" and body.get("transition") == 0.7
                                                and not lost and not lost.append(1))   # (its first way back only)
        show = {"length": 0.6, "back": 0.7, "lanes": {"team": [], "flash": [
            {"start": 0, "dur": 0.6, "fx": "glow", "c1": "#ff0000", "b1": 1, "ease": 0}]}}
        pal = {"hue": [(0, 34, 68), (105, 190, 40)]}
        play = lambda: d._flash(lambda sizes: shows.compile(show, pal, sizes=sizes), "flash", ["light.bulb", "light.island", "light.pendant"])
        play()
        self.assertEqual(L["light.bulb"]["attributes"]["hs_color"], None)          # the way back was lost...
        self.assertEqual(L["light.pendant"]["attributes"]["color_temp_kelvin"], None)   # ...or half done
        self.assertEqual(L["light.island"]["attributes"]["color_mode"], "white")   # white mode: back at once
        time.sleep(1.6)
        bulb, pendant = L["light.bulb"]["attributes"], L["light.pendant"]["attributes"]
        self.assertEqual((bulb["hs_color"], bulb["brightness"]), ([30, 80], 120))
        self.assertEqual((pendant["color_mode"], pendant["color_temp_kelvin"], pendant["brightness"]), ("color_temp", 3000, 150))
        self.assertEqual(L["light.island"]["attributes"]["brightness"], 200)
        self.assertEqual(notes, [("back", "Bulb and Kitchen pendant back to how they were",
                                  "Home Assistant missed it the first time, so GamedayLights sent it again")])
        # the next one comes before the check could put the pendant right: it still goes back to 3000 K
        self.fake.lose, d.check_after = None, 5
        play()
        play()
        self.assertEqual(pendant["brightness"], 150)
        time.sleep(0.3)
        self.assertEqual(ha.HomeAssistant.pending["light.pendant"]["value"], 3000)

    def test_checking_they_went_back_leaves_your_changes_alone(self):
        """The check doesn't undo you: a light switched off since stays off, and one the next celebration has taken
        is left to it. One that still isn't back after three tries is reported."""
        L = self.fake.lights
        d = self.driver({"light.bulb": "flash", "light.lamp": "flash", "light.white": "flash"})
        d.check_after, d.check_gap = 0.2, 0.2
        notes = []
        d.report = lambda *a: notes.append(a)
        saved = {i: ha.snapshot(L[i]) for i in ("light.bulb", "light.lamp", "light.white")}
        L["light.bulb"]["state"] = "off"                                       # you switched it off
        L["light.lamp"]["attributes"].update(color_mode="rgb", rgb_color=[255, 0, 0], color_temp_kelvin=None)
        L["light.white"]["attributes"]["brightness"] = 10                      # never takes anything again
        self.fake.lose = lambda service, body: "light.white" in json.dumps(body["entity_id"])
        d.check_back(saved, {i: "turn_on" for i in saved}, 0.2)
        d.claim(["light.lamp"])                                                # the next celebration has it
        time.sleep(1.2)
        self.assertEqual(L["light.bulb"]["state"], "off")
        self.assertEqual(L["light.lamp"]["attributes"]["rgb_color"], [255, 0, 0])
        self.assertEqual([(k, t) for k, t, _ in notes], [("problem", "White only didn\u2019t go back to how it was")])

    def test_white_mode_and_a_light_that_says_no_mode(self):
        s = ha.snapshot(light("on", "white", modes=("rgbw", "white"), brightness=180))
        self.assertEqual((s["attr"], s["value"]), ("white", 180))
        self.assertEqual(ha.restore_calls("light.x", s, 2), [("turn_on", {"entity_id": "light.x", "transition": 2, "white": 180})])
        s = ha.snapshot(light("on", "unknown", brightness=90, hs_color=[200, 50]))
        self.assertEqual((s["attr"], s["value"]), ("hs_color", [200, 50]))
        self.assertEqual(ha.again_calls("light.x", s), [("turn_on", {"entity_id": "light.x", "hs_color": [200, 50]}),
                                                         ("turn_on", {"entity_id": "light.x", "brightness": 90})])
        self.assertTrue(ha.back_as_saved(light("on", "hs", brightness=92, hs_color=[202, 51]), s))   # (rounding)
        self.assertFalse(ha.back_as_saved(light("on", "rgb", brightness=90, rgb_color=[255, 0, 0]), s))
        self.assertIsNone(ha.back_as_saved({"state": "unavailable"}, s))

    def test_map_order_and_lights_left_out(self):
        d = self.driver({"light.lamp": "team", "light.strip": "team", "light.bulb": "team"})
        d.place = lambda: {"light.bulb": 0, "light.lamp": 1, "light.strip": 2}   # left to right on the map
        d.take_over()
        pal = {"hue": [(0, 34, 68), (105, 190, 40)]}
        d.team(pal)
        self.assertEqual([b["entity_id"] for s, b in self.fake.calls if s == "turn_on"],
                         [["light.bulb", "light.strip"], ["light.lamp"]])   # neighbours in different colours
        n = len(self.fake.calls)
        show = {"length": 1.2, "lanes": {"team": [{"start": 0, "dur": 1.2, "fx": "dance", "c1": "secondary",
                                                   "c2": "primary", "rate": 0.8}]}}
        d.effect(Effect("flag", 5), pal, pal, show=show, skip={"light.lamp"})
        time.sleep(1.0)   # (before it blends back)
        sent = [b["entity_id"] for s, b in self.fake.calls[n:]]
        self.assertEqual(sent, [["light.bulb"], ["light.strip"]] * 2)   # the lamp sits this one out
        d.release()

    def test_quiet_room_lights_go_back_and_come_back(self):
        d = self.driver({"light.lamp": "team", "light.strip": "team"})
        d.take_over()
        pal = {"hue": [(0, 34, 68), (105, 190, 40)]}
        d.team(pal)
        L = self.fake.lights
        self.assertEqual((L["light.strip"]["state"], L["light.lamp"]["attributes"]["color_mode"]), ("on", "rgb"))
        d.set_quiet({"light.lamp"})   # the lamp's room is quiet now: back to how it was
        self.assertEqual(L["light.lamp"]["attributes"]["color_temp_kelvin"], 2700)
        self.assertEqual(L["light.lamp"]["attributes"]["color_mode"], "color_temp")
        self.assertNotIn("light.lamp", self.state["saved"]["h"])
        n = len(self.fake.calls)
        d.team(pal)
        d.effect(Effect("touchdown", 5), pal, pal, show={"length": 0.6, "lanes": {"team": [
            {"start": 0, "dur": 0.6, "fx": "glow", "c1": "secondary"}]}})
        time.sleep(0.4)
        self.assertTrue(all("light.lamp" not in str(b["entity_id"]) for _, b in self.fake.calls[n:]))   # left alone
        L["light.lamp"]["attributes"]["brightness"] = 60   # someone dimmed it meanwhile
        d.set_quiet(set())   # quiet time's over: it joins in again
        self.assertEqual(L["light.lamp"]["attributes"]["color_mode"], "rgb")
        self.assertEqual(self.state["saved"]["h"]["light.lamp"]["bri"], 60)
        time.sleep(1.0)
        d.release()   # and goes back to how it was when it joined
        self.assertEqual((L["light.lamp"]["attributes"]["brightness"], L["light.strip"]["state"]), (60, "off"))

    def test_your_roles_play_their_own_lanes(self):
        d = ha.HomeAssistant({"id": "h", "type": "homeassistant", "host": self.fake.host, "key": TOKEN, "lights": {
            "light.lamp": "r_tree01", "light.strip": "team", "light.bulb": "r_accent", "light.white": "r_gone99"}}, self.state)
        d.roles = [dict(r) for r in shows.BUILTIN_ROLES] + [{"id": "r_tree01", "name": "Tree", "game": "team"},
                                                           {"id": "r_accent", "name": "Accents", "game": "asis"}]
        d.start()
        self.assertEqual(d.role_of, {"light.lamp": "r_tree01", "light.strip": "team", "light.bulb": "r_accent",
                                     "light.white": "flash"})   # a role that's gone: the built-in one of its kind
        self.assertEqual(sorted(d.team_ids), ["light.lamp", "light.strip"])
        pal = {"hue": [(0, 34, 68), (105, 190, 40)]}
        follow = shows.clean({"length": 1, "lanes": {"team": [{"start": 0, "dur": 1, "fx": "glow"}]}})
        self.assertEqual(sorted((lane, game, sorted(ids)) for lane, game, ids in d.groups(follow)),   # no map: any order
                         [("flash", "asis", ["light.bulb", "light.white"]), ("team", "team", ["light.lamp", "light.strip"])])
        own = shows.clean({"length": 0.6, "lanes": {
            "team": [{"start": 0, "dur": 0.6, "fx": "glow", "c1": "secondary", "ease": 0}],
            "r_tree01": [{"start": 0, "dur": 0.6, "fx": "glow", "c1": "#ff0000", "ease": 0}],
            "r_accent": [{"start": 0, "dur": 0.6, "fx": "glow", "c1": "#0000ff", "ease": 0}]}})
        d.take_over()
        d.effect(Effect("touchdown", 5), pal, pal, show=own)
        time.sleep(0.4)
        sent = {(json.dumps(b["entity_id"]), tuple(b.get("rgb_color") or ())) for s, b in self.fake.calls if s == "turn_on"}
        self.assertIn(('["light.lamp"]', (255, 0, 0)), sent)       # the Tree's own lane
        self.assertIn(('["light.strip"]', (105, 190, 40)), sent)   # team colours: the team lane
        self.assertIn(('["light.bulb"]', (0, 0, 255)), sent)      # Accents: its own lane, as it's on
        self.assertFalse(any("light.white" in str(b["entity_id"]) for _, b in self.fake.calls))   # the flash lane is empty
        time.sleep(1.2)
        L = self.fake.lights
        self.assertEqual(L["light.bulb"]["attributes"]["hs_color"], [30, 80])   # left as it was, afterwards
        d.release()

    def test_a_light_of_its_own_and_a_chase(self):
        d = ha.HomeAssistant({"id": "h", "type": "homeassistant", "host": self.fake.host, "key": TOKEN, "lights": {
            "light.lamp": "team", "light.strip": "team", "light.bulb": "team"}}, self.state)
        d.start()
        d.place = lambda: {"light.bulb": 0, "light.lamp": 1, "light.strip": 2}   # map order: bulb, lamp, strip
        pal = {"hue": [(0, 34, 68), (105, 190, 40)]}
        show = shows.clean({"length": 1.2, "lanes": {
            "team": [{"start": 0, "dur": 1.2, "fx": "chase", "rate": 0.9, "c1": "#ffffff", "c2": "primary", "b2": 0.2}],
            "light.lamp": [{"start": 0, "dur": 1.2, "fx": "glow", "c1": "#ff0000", "ease": 0}]}})
        self.assertEqual(sorted(d.groups(show)), [("light.lamp", "team", ["light.lamp"]),
                                                 ("team", "team", ["light.bulb", "light.strip"])])
        d.take_over()
        n = len(self.fake.calls)
        d.effect(Effect("touchdown", 5), pal, pal, show=show)
        time.sleep(1.0)
        sent = [(b["entity_id"], tuple(b.get("rgb_color") or ())) for s, b in self.fake.calls[n:] if s == "turn_on"]
        self.assertIn((["light.lamp"], (255, 0, 0)), sent)                      # its own lane
        heads = [ids for ids, rgb in sent if rgb == (255, 255, 255)]
        self.assertEqual(heads[:2], [["light.bulb"], ["light.strip"]])          # the chase, one light at a time
        self.assertFalse(any("light.lamp" in ids for ids in heads))             # it skips the light with its own lane
        d.release()

    def test_current_colour_and_a_slow_fade_back(self):
        d = self.driver({"light.lamp": "team", "light.bulb": "flash"})
        d.take_over()
        pal = {"hue": [(0, 34, 68), (105, 190, 40)]}
        d.team(pal)
        n = len(self.fake.calls)
        show = {"length": 1.2, "back": 6, "lanes": {
            "team": [{"start": 0, "dur": 1.2, "fx": "fade", "c1": "current", "c2": "#ff0000", "b2": 1, "ease": 0.3}],
            "flash": [{"start": 0, "dur": 1.2, "fx": "fade", "c1": "#00ff00", "b1": 1, "c2": "current", "ease": 0.3}]}}
        d.effect(Effect("touchdown", 15), pal, pal, show=show)
        time.sleep(2.0)
        lamp = [b for s, b in self.fake.calls[n:] if s == "turn_on" and b.get("entity_id") == ["light.lamp"]]
        self.assertEqual([(b["rgb_color"], b["transition"]) for b in lamp],
                         [([0, 34, 68], 0.3), ([255, 0, 0], 0.9), ([0, 34, 68], 6)])   # from the team look, back over 6 s
        bulb = [b for s, b in self.fake.calls[n:] if s == "turn_on" and "light.bulb" in json.dumps(b["entity_id"])]
        self.assertEqual(bulb[0]["rgb_color"], [0, 255, 0])
        self.assertEqual([(b.get("hs_color"), b.get("brightness"), b["transition"]) for b in bulb[1:]],
                         [([30, 80], 120, 0.9), ([30, 80], 120, 6)])   # drifts to how it was, and ends there
        d.release()

    def test_off_between_blocks(self):
        """gaps "dark": a light is lit only while a block is on its row, then back as it was when the show ends."""
        d = self.driver({"light.lamp": "team", "light.bulb": "flash"})
        d.take_over()
        pal = {"hue": [(0, 34, 68), (105, 190, 40)]}
        d.team(pal)
        n = len(self.fake.calls)
        show = {"length": 1.6, "back": 0.2, "gaps": "dark", "lanes": {"team": [],
                "flash": [], "light.bulb": [{"start": 0.4, "dur": 0.6, "fx": "glow", "c1": "#00ff00", "ease": 0}]}}
        d.effect(Effect("touchdown", 15), pal, pal, show=show)
        time.sleep(2.3)
        bulb = [(s, b.get("rgb_color") or b.get("hs_color")) for s, b in self.fake.calls[n:] if "light.bulb" in json.dumps(b.get("entity_id"))]
        self.assertEqual(bulb, [("turn_off", None), ("turn_on", [0, 255, 0]), ("turn_off", None), ("turn_on", [30, 80])])
        self.assertFalse([b for s, b in self.fake.calls[n:] if "light.lamp" in json.dumps(b.get("entity_id"))])   # no blocks: left alone
        d.release()

    def test_who_has_the_ball(self):
        d = ha.HomeAssistant({"id": "h", "type": "homeassistant", "host": self.fake.host, "key": TOKEN, "lights": {
            "light.lamp": "team", "light.bulb": "r_ball01", "light.white": "r_ball01"}}, self.state)
        d.roles = shows.roles({"roles": [{"id": "r_ball01", "name": "Ball", "game": "ball"}]})
        d.start()
        self.assertEqual((sorted(d.team_ids), d.ball_ids, d.flash_ids),
                         (["light.bulb", "light.lamp"], ["light.bulb"], ["light.white"]))   # a white light can't show it
        ours, theirs = {"hue": [(0, 34, 68), (105, 190, 40)]}, {"hue": [(200, 0, 0), (255, 255, 255)]}
        rgb = lambda i: self.fake.lights[i]["attributes"].get("rgb_color")
        d.take_over()
        d.team(ours)
        self.assertEqual((rgb("light.lamp"), rgb("light.bulb")), ([0, 34, 68], [0, 34, 68]))   # not known yet: ours
        n = len(self.fake.calls)
        d.possession(theirs)
        self.assertEqual([b["entity_id"] for s, b in self.fake.calls[n:]], [["light.bulb"]])   # only the ball light
        self.assertEqual((rgb("light.lamp"), rgb("light.bulb")), ([0, 34, 68], [200, 0, 0]))
        show = {"length": 0.6, "back": 0.5, "lanes": {"team": [{"start": 0, "dur": 0.6, "fx": "glow", "c1": "#ffffff", "ease": 0}]}}
        d.effect(Effect("touchdown", 5), ours, ours, show=show)
        time.sleep(1.2)
        self.assertEqual((rgb("light.lamp"), rgb("light.bulb")), ([0, 34, 68], [200, 0, 0]))   # back to whose ball it is
        d.possession(ours)
        self.assertEqual(rgb("light.bulb"), [0, 34, 68])
        d.release()
        self.assertIsNone(d.ball)

    def test_interrupt_stops_a_celebration(self):
        d = self.driver({"light.lamp": "team"})
        d.take_over()
        pal = {"hue": [(0, 34, 68), (105, 190, 40)]}
        d.effect(Effect("touchdown", 15), pal, pal, show=shows.find({}, "swell"))
        time.sleep(0.3)
        d.interrupt()
        n = len(self.fake.calls)
        time.sleep(1.5)
        self.assertEqual(len(self.fake.calls), n)
        d.release()


    def test_picks_changed_mid_game(self):
        """Picking or unpicking a light during a game: the rest stay exactly as they are, an unpicked light goes
        back to how it was, and a newly picked one is left alone until the next game."""
        pal = {"hue": [(0, 34, 68), (105, 190, 40)]}
        old = self.driver({"light.lamp": "team", "light.strip": "team"})
        old.take_over()
        old.team(pal)
        L = self.fake.lights
        self.assertEqual(L["light.strip"]["state"], "on")
        new = self.driver({"light.lamp": "team", "light.bulb": "team"})   # strip unpicked, bulb picked
        n = len(self.fake.calls)
        new.adopt(old)
        sent = self.fake.calls[n:]
        self.assertEqual(L["light.strip"]["state"], "off")                   # back to how it was
        self.assertTrue(all(b["entity_id"] == "light.strip" for _, b in sent))   # nothing else touched
        self.assertTrue(new.active)
        self.assertEqual(new.team_ids, ["light.lamp"])
        self.assertEqual(set(self.state["saved"]["h"]), {"light.lamp"})
        n = len(self.fake.calls)
        new.team(pal)
        new.effect(Effect("touchdown", 5), pal, pal, show={"length": 0.6, "lanes": {"team": [
            {"start": 0, "dur": 0.6, "fx": "glow", "c1": "secondary"}]}})
        time.sleep(0.4)
        self.assertTrue(all("light.bulb" not in str(b["entity_id"]) for _, b in self.fake.calls[n:]))   # not yet
        self.assertEqual(L["light.bulb"]["attributes"]["hs_color"], [30, 80])
        time.sleep(0.6)
        new.release()
        self.assertEqual(L["light.lamp"]["attributes"]["color_temp_kelvin"], 2700)   # the lamp as it was at the start
        self.assertEqual(sorted(new.team_ids), ["light.bulb", "light.lamp"])      # the bulb joins the next game

    def test_engine_reload_keeps_the_lights_as_they_are(self):
        from gamedaylights import engine as eng
        from gamedaylights.config import Config
        d = Path(tempfile.mkdtemp())
        cfg = Config(d / "config.json")
        ha_cfg = {"id": "h", "type": "homeassistant", "host": self.fake.host, "key": TOKEN,
                  "lights": {"light.lamp": "team", "light.strip": "team"}}
        cfg.update(devices=[{"id": "p", "type": "preview", "leds": 10}, ha_cfg])
        e = eng.Engine(cfg, self.state)
        e.load_devices()
        prev, h = e.pixels[0], e.scenes[0]
        h.take_over()
        h.team({"hue": [(0, 34, 68), (105, 190, 40)]})
        e.load_devices()   # nothing changed: same devices, not a single call
        self.assertIs(e.scenes[0], h)
        self.assertEqual(e.kept, {"p", "h"})
        n = len(self.fake.calls)
        ha_cfg["lights"] = {"light.lamp": "team", "light.strip": "team", "light.bulb": "team"}   # (as /api/devices/update does)
        e.load_devices()
        self.assertIs(e.pixels[0], prev)          # the preview carries on
        self.assertIsNot(e.scenes[0], h)          # Home Assistant is rebuilt, and takes over from the old one
        self.assertEqual(e.adopted, {"h"})
        self.assertEqual(self.fake.calls[n:], [])  # without touching a light
        self.assertTrue(e.scenes[0].active)
        e.release()
        self.assertEqual(self.fake.lights["light.strip"]["state"], "off")


class TestHomeAssistantSpeakers(unittest.TestCase):
    def setUp(self):
        self.fake = FakeHA()
        self.fake.lights["media_player.living_room"] = {"state": "playing", "attributes": {
            "friendly_name": "Living Room", "supported_features": ha.ANNOUNCE | 512}}
        self.fake.lights["media_player.kitchen_nest"] = {"state": "idle", "attributes": {
            "friendly_name": "Kitchen Nest", "supported_features": 512}}
        self.fake.lights["media_player.gone"] = {"state": "unavailable", "attributes": {}}

    def tearDown(self):
        self.fake.srv.shutdown()

    def test_list_and_play(self):
        sp = {s["id"]: s for s in ha.list_speakers(self.fake.host, TOKEN)}
        self.assertEqual(set(sp), {"media_player.living_room", "media_player.kitchen_nest"})
        self.assertTrue(sp["media_player.living_room"]["announce"])
        self.assertFalse(sp["media_player.kitchen_nest"]["announce"])
        state = State(Path(tempfile.mkdtemp()) / "state.json")
        d = ha.HomeAssistant({"id": "h", "type": "homeassistant", "host": self.fake.host, "key": TOKEN, "lights": {},
                              "speakers": ["media_player.living_room", "media_player.kitchen_nest", "media_player.old"],
                              "volume": 50}, state)
        d.start()
        self.assertTrue(d.plays_sound)
        self.assertEqual(d.speaker_ids, ["media_player.living_room", "media_player.kitchen_nest"])
        d._play("http://10.0.0.2:8080/sounds/horn.wav", None)
        plays = [b for s, b in self.fake.calls if s == "play_media"]
        over = next(b for b in plays if b.get("announce"))
        plain = next(b for b in plays if not b.get("announce"))
        self.assertEqual((over["entity_id"], over["extra"]["volume"]), (["media_player.living_room"], 0.5))
        self.assertEqual(plain["entity_id"], ["media_player.kitchen_nest"])
        self.assertEqual(plain["media_content_id"], "http://10.0.0.2:8080/sounds/horn.wav")


class TestLightPicker(unittest.TestCase):
    def setUp(self):
        self.fake = FakeHA()
        L = self.fake.lights
        L["switch.goal_lamp"] = {"state": "off", "attributes": {"friendly_name": "Goal lamp"}}
        L["light.downstairs"] = light("on", "hs", hs_color=[0, 100], brightness=255, name="Downstairs",
                                      entity_id=["light.lamp", "light.bulb"])
        L["light.dimmer"] = light("on", "brightness", modes=("brightness",), brightness=128, name="Dimmer")
        L["light.plug"] = light("on", "onoff", modes=("onoff",), name="Plug lamp")
        self.state = State(Path(tempfile.mkdtemp()) / "state.json")

    def tearDown(self):
        self.fake.srv.shutdown()

    def test_catalog(self):
        cat = ha.catalog(self.fake.host, TOKEN)
        self.assertTrue(cat["rich"])
        e = {x["id"]: x for x in cat["entities"]}
        self.assertIn("switch.goal_lamp", e)
        self.assertNotIn("sensor.t", e)
        lamp = e["light.lamp"]
        self.assertEqual((lamp["area"], lamp["labels"], lamp["integration"], lamp["manufacturer"]),
                         ("living_room", ["accent"], "hue", "Signify"))
        self.assertEqual((lamp["kind"], lamp["on"], lamp["bri"]), ("color", True, 0.78))
        self.assertEqual(lamp["rgb"], "#ffa657")   # 2700 K
        self.assertEqual(e["light.white"]["kind"], "white")
        self.assertEqual(e["light.dimmer"]["kind"], "white")
        self.assertEqual(e["light.plug"]["kind"], "onoff")
        self.assertEqual(e["switch.goal_lamp"]["kind"], "onoff")
        self.assertTrue(e["light.downstairs"]["group"])
        self.assertFalse(e["light.lamp"]["group"])
        self.assertEqual(e["light.downstairs"]["rgb"], "#ff0000")
        self.assertIsNone(e["light.strip"]["rgb"])   # off
        self.assertEqual(cat["floors"], [{"id": "ground", "name": "Ground floor"}])
        self.assertEqual(cat["areas"][0], {"id": "living_room", "name": "Living room", "floor": "ground"})
        self.assertEqual(cat["labels"], [{"id": "accent", "name": "Accent"}])
        self.assertEqual(ha.live_states(self.fake.host, TOKEN, ["light.lamp"])["light.lamp"]["on"], True)

    def test_catalog_on_an_older_home_assistant(self):
        self.fake.rich = False
        cat = ha.catalog(self.fake.host, TOKEN)
        self.assertFalse(cat["rich"])
        e = {x["id"]: x for x in cat["entities"]}
        self.assertEqual(cat["areas"], [{"id": "area:living room", "name": "Living room", "floor": None}])
        self.assertEqual(e["light.lamp"]["area"], "area:living room")
        self.assertIsNone(e["light.bulb"]["area"])
        self.assertEqual(ha.list_lights(self.fake.host, TOKEN)[0]["room"], "Living room")

    def test_flash_white_plain_and_switch(self):
        d = ha.HomeAssistant({"id": "h", "type": "homeassistant", "host": self.fake.host, "key": TOKEN,
                              "lights": {"light.dimmer": "flash", "light.plug": "flash", "switch.goal_lamp": "flash",
                                         "light.white": "team"}}, self.state)
        d.start()
        self.assertEqual(d.team_ids, [])   # a white light can't show team colours
        self.assertEqual(d.kinds, {"light.dimmer": "white", "light.plug": "onoff", "switch.goal_lamp": "onoff",
                                   "light.white": "white"})
        show = {"length": 2, "lanes": {"flash": [{"start": 0, "dur": 1.6, "fx": "flash", "c1": "secondary", "b1": 1,
                                                  "c2": "secondary", "b2": 0.2, "rate": 0.8}]}}
        d._flash(lambda sizes: shows.compile(show, {"hue": [(0, 34, 68), (105, 190, 40)]}, sizes=sizes), "flash",
                 [i for i in d.flash_ids if i != "light.white"])
        calls = self.fake.calls
        self.assertIn(("turn_on", {"entity_id": "switch.goal_lamp"}), calls)   # off switch blinks on...
        self.assertEqual(self.fake.lights["switch.goal_lamp"]["state"], "off")   # ...and ends as it was
        self.assertIn(("turn_off", {"entity_id": "light.plug"}), calls)
        self.assertEqual(self.fake.lights["light.plug"]["state"], "on")
        self.assertIn(51, [b.get("brightness") for _, b in calls if b.get("entity_id") == ["light.dimmer"]])
        self.assertEqual(self.fake.lights["light.dimmer"]["attributes"]["brightness"], 128)

    def test_identify_a_switch(self):
        ha.identify(self.fake.host, TOKEN, "switch.goal_lamp")
        self.assertEqual([c[0] for c in self.fake.calls], ["turn_on", "turn_off"])


if __name__ == "__main__":
    unittest.main()
