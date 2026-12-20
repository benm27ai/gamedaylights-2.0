"""House rules (rules.py): checking them, against a fake Home Assistant with a websocket that answers the way
Limelight does, and what the game loop does with them."""
import tempfile
import threading
import time
import unittest
from pathlib import Path

from gamedaylights import engine as eng
from gamedaylights import rules
from gamedaylights.config import Config, State
from gamedaylights.drivers import ha_websocket
from gamedaylights.leagues import LEAGUES

from test_engine import ScriptedNFL
from test_homeassistant import TOKEN, FakeHA


class TestRules(unittest.TestCase):
    def test_clean(self):
        r = rules.clean({"bed": {"ids": ["binary_sensor.ben_bed", "binary_sensor.ben_bed", "light.lamp",
                                         'binary_sensor.x"]{{ 7*7 }}', "input_boolean.sleeping"], "need": "most"},
                         "vacation": "alarm_control_panel.house", "limelight": 0,
                         "quiet": {"bedroom": {"from": "22:00", "to": "07:00"}, "office": {"from": "25:00", "to": "07:00"},
                                   "{{ x }}": {"from": "22:00", "to": "07:00"}}})
        self.assertEqual(r["bed"], {"ids": ["binary_sensor.ben_bed", "input_boolean.sleeping"], "need": "all"})
        self.assertEqual(r["vacation"], "alarm_control_panel.house")
        self.assertTrue(r["limelight"])   # only an explicit false turns it off
        self.assertEqual(r["quiet"], {"bedroom": {"from": "22:00", "to": "07:00"}})
        self.assertIsNone(rules.clean({"vacation": "light.lamp"})["vacation"])
        self.assertEqual(rules.clean(None), rules.DEFAULT)

    def test_quiet_hours(self):
        self.assertTrue(rules.in_window("23:30", "22:00", "07:00"))   # over midnight
        self.assertTrue(rules.in_window("06:59", "22:00", "07:00"))
        self.assertFalse(rules.in_window("07:00", "22:00", "07:00"))
        self.assertFalse(rules.in_window("21:59", "22:00", "07:00"))
        self.assertTrue(rules.in_window("13:00", "13:00", "15:00"))
        self.assertFalse(rules.in_window("15:00", "13:00", "15:00"))
        self.assertTrue(rules.in_window("04:00", "09:00", "09:00"))   # equal: all day

    def test_evaluate(self):
        r = rules.clean({"bed": {"ids": ["binary_sensor.a", "binary_sensor.b"]}, "vacation": "alarm_control_panel.house",
                         "quiet": {"bedroom": {"from": "22:00", "to": "07:00"}}})
        areas = {"light.lamp": "living", "light.bulb": "bedroom", "light.strip": None}
        ev = lambda states, now="20:00", ll=None: rules.evaluate(r, states, now, areas, ll)
        self.assertIsNone(ev({"binary_sensor.a": "on", "binary_sensor.b": "off"})["hold"])
        self.assertEqual(ev({"binary_sensor.a": "on", "binary_sensor.b": "on"})["hold"], "Everyone’s in bed")
        self.assertIsNone(ev({"binary_sensor.a": "on", "binary_sensor.b": "unavailable"})["hold"])   # can't tell
        r["bed"]["need"] = "any"
        self.assertEqual(ev({"binary_sensor.a": "on", "binary_sensor.b": "off"})["hold"], "Someone’s in bed")
        self.assertTrue(ev({"alarm_control_panel.house": "armed_vacation"})["vacation"])
        self.assertFalse(ev({"alarm_control_panel.house": "armed_away"})["vacation"])
        self.assertEqual(ev({}, ll={"state": "running"})["hold"], "A Limelight show is playing")
        self.assertIsNone(ev({}, ll={"state": "idle"})["hold"])
        self.assertEqual(ev({}, "22:30")["quiet"], {"light.bulb"})
        self.assertEqual(ev({}, "12:00")["quiet"], set())


class TestChecker(unittest.TestCase):
    def setUp(self):
        self.fake = FakeHA()
        self.cfg = Config(Path(tempfile.mkdtemp()) / "config.json")
        self.dev = {"id": "h", "type": "homeassistant", "host": self.fake.host, "key": TOKEN,
                    "lights": {"light.lamp": "team", "light.bulb": "team"}}
        self.cfg.update(devices=[self.dev], rules={
            "bed": {"ids": ["binary_sensor.ben_bed", "binary_sensor.sam_bed"]}, "vacation": "input_boolean.vacation",
            "quiet": {"bedroom": {"from": "22:00", "to": "07:00"}}})
        self.fake.rules_answer = {"now": "23:15", "s": [["binary_sensor.ben_bed", "on", "Ben’s side"],
                                                        ["binary_sensor.sam_bed", "on", "Sam’s side"],
                                                        ["input_boolean.vacation", "off", "Vacation"]],
                                  "a": [["light.lamp", "living_room"], ["light.bulb", "bedroom"]],
                                  "n": [["bedroom", "Bedroom"]]}

    def tearDown(self):
        self.fake.srv.shutdown()

    def test_against_home_assistant_and_limelight(self):
        self.fake.limelight = {"state": "running", "show_id": "s1", "t": 12.5}
        c = rules.Checker(self.cfg, lambda: self.dev)
        res = c.check()
        self.assertEqual(res["hold"], "Everyone’s in bed")
        self.assertEqual((res["vacation"], res["quiet"], res["quiet_rooms"]), (False, {"light.bulb"}, ["bedroom"]))
        tpl = self.fake.templates[-1]
        self.assertIn('["binary_sensor.ben_bed", "binary_sensor.sam_bed", "input_boolean.vacation"]', tpl)
        self.assertEqual(c.detail["limelight"], {"state": "running", "show": "Holiday show"})
        self.assertEqual(c.detail["states"]["binary_sensor.sam_bed"], {"state": "on", "name": "Sam’s side", "yes": True})
        self.assertEqual(c.summary()["quiet"], ["Bedroom"])
        n = self.fake.ws_sessions
        c.check()   # answered from memory
        self.assertEqual(self.fake.ws_sessions, n)
        self.fake.rules_answer["s"][0][1] = "off"   # Ben's up: only Limelight holds now
        self.assertEqual(c.check(0)["hold"], "A Limelight show is playing")

    def test_no_limelight_and_no_home_assistant(self):
        c = rules.Checker(self.cfg, lambda: self.dev)
        c.check()
        self.assertEqual(c.detail["limelight"], {"state": "missing"})
        n = self.fake.ws_sessions
        c.check(0)
        self.assertEqual(self.fake.ws_sessions, n)   # not asked again for a while
        self.assertEqual(rules.Checker(self.cfg, lambda: None).check(), rules.EMPTY)

    def test_websocket_login(self):
        with self.assertRaises(ha_websocket.WSError):
            ha_websocket.call(self.fake.host, "wrong-token", [{"type": "limelight/engine/status"}])
        self.fake.limelight = {"state": "idle", "show_id": None}
        (ok, st), = ha_websocket.call(self.fake.host, TOKEN, [{"type": "limelight/engine/status"}])
        self.assertEqual((ok, st["state"]), (True, "idle"))
        self.assertEqual(ha_websocket.ws_url("http://supervisor/core"), "ws://supervisor/core/websocket")
        self.assertEqual(ha_websocket.ws_url("https://ha.example.com"), "wss://ha.example.com/api/websocket")


class FakeRules:
    def __init__(self, **kw):
        self.result = dict(rules.EMPTY, **kw)
        self.at, self.detail = 0, {}

    def check(self, max_age=15):
        return self.result

    def summary(self):
        return {}


class TestGameWithRules(unittest.TestCase):
    def run_game(self, script, setup, secs=6):
        d = Path(tempfile.mkdtemp())
        cfg, state = Config(d / "config.json"), State(d / "state.json")
        cfg.update(teams=["nfl:SEA"], delay={"default": 1.0}, devices=[{"id": "p", "type": "preview", "leds": 30}])
        state["feed_lag"]["nfl"] = 0.0
        lg = ScriptedNFL(script, lambda t0: [])
        old, LEAGUES["nfl"] = LEAGUES["nfl"], lg
        eng.POLL_LIVE = eng.POLL_IDLE = 0.2
        e = eng.Engine(cfg, state)
        setup(e)
        played = []
        e.play = lambda league, kind, pal, home, *a, **k: played.append(kind)
        try:
            threading.Thread(target=e.run, daemon=True).start()
            time.sleep(secs)
        finally:
            LEAGUES["nfl"] = old
        return e, played

    def test_everyone_in_bed_holds_celebrations(self):
        script = [(0, "pre", 0, 0, False), (0.5, "in", 0, 0, False), (1.5, "in", 7, 0, False)]
        held = []

        def setup(e):
            e.rules = FakeRules(hold="Everyone’s in bed")
            threading.Timer(3.5, lambda: (held.append(dict(e.held)), e.request("play:nfl:fg"))).start()   # a test button
        e, played = self.run_game(script, setup, secs=5)
        self.assertEqual((held[0]["what"], held[0]["why"]), ("td", "Everyone’s in bed"))   # kickoff and the TD: held
        self.assertEqual(played, ["fg"])     # the test button still plays
        self.assertTrue(e.pixels[0].active)   # and team colours stayed on

    def test_vacation_in_home_assistant(self):
        script = [(0, "in", 0, 0, False), (1.0, "in", 7, 0, False)]
        e, played = self.run_game(script, lambda e: setattr(e, "rules", FakeRules(vacation=True)), secs=3)
        self.assertEqual(played, [])
        self.assertIsNone(e.status["game"])
        self.assertFalse(any(d.active for d in e.devices))

    def test_limelight_show_keeps_the_lights_until_its_over(self):
        ll = FakeRules(hold="A Limelight show is playing")
        script = [(0, "in", 0, 0, False), (1.0, "in", 7, 0, False), (4.0, "in", 14, 0, False)]

        def setup(e):
            e.rules = ll
            threading.Timer(2.5, lambda: ll.result.update(hold=None)).start()   # the show ends
        e, played = self.run_game(script, setup, secs=7)
        self.assertEqual(played, ["td"])      # the first one was held, the one after the show plays
        self.assertTrue(e.pixels[0].active)   # and the lights were taken once it finished

    def test_quiet_lights_sit_out(self):
        d = Path(tempfile.mkdtemp())
        cfg, state = Config(d / "config.json"), State(d / "state.json")
        e = eng.Engine(cfg, state)
        e.load_devices()
        e.rules = FakeRules(quiet={"light.bed"})
        got = []

        class Scene:
            ok = active = True
            quiet = set()
            def set_quiet(self, ids):
                got.append(set(ids))
            def effect(self, eff, pal, home, show, length, skip=()):
                got.append(sorted(skip))
        e.scenes = [Scene()]
        e.frames = lambda *a: True
        e.apply_quiet(0)
        e.apply_quiet(0)   # (unchanged: not sent again)
        pal = {"hue": [(0, 34, 68), (105, 190, 40)]}
        e.play(LEAGUES["nfl"], "td", dict(pal, base=(0, 0, 0, 0)), pal)
        self.assertEqual(got, [{"light.bed"}, ["light.bed"]])


if __name__ == "__main__":
    unittest.main()
