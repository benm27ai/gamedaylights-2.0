"""Celebrations (shows.py): clean, compile, moments, and the built-in shows."""
import tempfile
import unittest
from pathlib import Path

from gamedaylights import lightmap, shows
from gamedaylights.config import Config
from gamedaylights.leagues import LEAGUES

PAL = {"hue": [(0, 34, 68), (105, 190, 40)]}


def gaps(cmds):
    """Smallest time between two commands that hit the same lights."""
    out = []
    for part in (0, 1):
        ts = sorted(c["t"] for c in cmds if c["part"] in (None, part))
        out += [b - a for a, b in zip(ts, ts[1:])]
    return min(out) if out else None


class TestShows(unittest.TestCase):
    def test_presets_load_and_are_clean(self):
        ids = [s["id"] for s in shows.presets()]
        for want in ("swell", "glow", "nod", "sunrise", "victory", "fadeout", "flagwave", "classic", "none"):
            self.assertIn(want, ids)
        for s in shows.presets():
            self.assertEqual(shows.clean(s, keep_id=True)["lanes"], s["lanes"], s["id"])

    def test_every_preset_is_gentle_on_zigbee(self):
        """Commands to the same lights never closer than GAP, and no instant cuts outside a flash clip."""
        for s in shows.presets():
            plan = shows.compile(s, PAL, shows.play_length(s, 120))
            for lane in ("team", "flash"):
                g = gaps(plan[lane])
                if g is not None:
                    self.assertGreaterEqual(g, shows.GAP - 1e-6, (s["id"], lane))
            if s["id"] == "classic":
                continue
            prev = {}
            for c in plan["team"]:   # an instant change only where nobody can see it: same look, or from dark
                p = prev.get(c["part"])
                if p and c["tr"] == 0 and p["bri"] > 0.1:
                    self.assertEqual((c["rgb"], c["bri"]), (p["rgb"], p["bri"]), (s["id"], c))
                prev[c["part"]] = c

    def test_flash_is_capped(self):
        show = {"length": 4, "lanes": {"team": [{"start": 0, "dur": 4, "fx": "flash", "rate": 0.1}]}}
        cmds = shows.compile(show, PAL)["team"]
        self.assertLessEqual(len(cmds), 4 / shows.MIN_RATE["flash"] * 2)
        self.assertEqual(shows.clean(show)["lanes"]["team"][0]["rate"], shows.MIN_RATE["flash"])

    def test_colours_resolve(self):
        self.assertEqual(shows.resolve("primary", PAL), (0, 34, 68))
        self.assertEqual(shows.resolve("secondary", PAL), (105, 190, 40))
        self.assertEqual(shows.resolve("#ff8000", PAL), (255, 128, 0))
        self.assertEqual(shows.clean_clip({"c1": "red; drop"})["c1"], "secondary")

    def test_dance_trades_colours_between_neighbours(self):
        show = {"length": 2, "lanes": {"team": [{"start": 0, "dur": 2, "fx": "dance", "c1": "primary", "c2": "secondary", "rate": 0.8}]}}
        cmds = shows.compile(show, PAL)["team"]
        first = {c["part"]: c["rgb"] for c in cmds if c["t"] == 0}
        second = {c["part"]: c["rgb"] for c in cmds if c["t"] == 0.8}
        self.assertEqual(first, {0: (0, 34, 68), 1: (105, 190, 40)})
        self.assertEqual(second, {0: (105, 190, 40), 1: (0, 34, 68)})

    def test_a_later_clip_cuts_the_one_before(self):
        show = {"length": 6, "lanes": {"team": [
            {"start": 0, "dur": 5, "fx": "breathe", "rate": 2},
            {"start": 2.1, "dur": 2, "fx": "glow", "c1": "white"}]}}
        cmds = shows.compile(show, PAL)["team"]
        self.assertEqual([c["t"] for c in cmds], [0, 1.0, 2.1])
        self.assertEqual(cmds[-1]["rgb"], shows.WHITE)

    def test_looping_fills_the_event(self):
        v = shows.find({}, "victory")
        plan = shows.compile(v, PAL, shows.play_length(v, 120))
        self.assertEqual(plan["length"], 120)
        self.assertGreater(max(c["t"] for c in plan["team"]), 100)
        self.assertLess(max(c["t"] for c in plan["flash"]), v["length"])   # the room lights join in once
        nod = shows.find({}, "nod")
        self.assertEqual(shows.play_length(nod, 120), nod["length"])

    def test_moments_and_defaults(self):
        nfl, nhl, mlb = LEAGUES["nfl"], LEAGUES["nhl"], LEAGUES["mlb"]
        self.assertEqual(shows.moment_key(nfl, "td"), "football:td")
        self.assertEqual(shows.moment_key(LEAGUES["ncaaf"], "td"), "football:td")
        self.assertEqual(shows.moment_key(nfl, "opp_td"), "opp")
        self.assertEqual(shows.moment_key(nhl, "win_short"), "win")
        self.assertEqual(shows.default_for(nfl, "td"), "swell")
        self.assertEqual(shows.default_for(nfl, "fg"), "glow")
        self.assertEqual(shows.default_for(nfl, "pat"), "nod")
        self.assertEqual(shows.default_for(nfl, "kickoff"), "sunrise")
        self.assertEqual(shows.default_for(nfl, "flag"), "flagwave")
        self.assertEqual(shows.default_for(mlb, "grandslam"), "swell")
        self.assertEqual(shows.default_for(nhl, "loss"), "fadeout")
        self.assertNotEqual(shows.moment_key(mlb, "run"), shows.moment_key(LEAGUES["nba"], "run"))

    def test_choose_save_delete(self):
        with tempfile.TemporaryDirectory() as tmp:
            cfg = Config(Path(tmp) / "config.json")
            cfg["teams"] = ["nhl:SEA"]
            keys = [m["key"] for m in shows.moments(cfg)]
            self.assertEqual(keys, ["hockey:puckdrop", "hockey:goal", "opp", "win", "loss"])
            nhl = LEAGUES["nhl"]
            self.assertEqual(shows.for_event(cfg, nhl, "goal")["id"], "swell")
            mine = shows.save(cfg, dict(shows.find(cfg, "swell"), name="Kraken goal"))
            self.assertTrue(mine["id"].startswith("my_"))   # a built-in one is saved as a copy
            shows.choose(cfg, "hockey:goal", mine["id"])
            self.assertEqual(shows.for_event(cfg, nhl, "goal")["name"], "Kraken goal")
            again = Config(Path(tmp) / "config.json")
            self.assertEqual(shows.for_event(again, nhl, "goal")["name"], "Kraken goal")
            shows.delete(cfg, mine["id"])
            self.assertEqual(shows.for_event(cfg, nhl, "goal")["id"], "swell")
            with self.assertRaises(ValueError):
                shows.choose(cfg, "hockey:goal", "nope")

    def test_lights_can_sit_a_moment_out(self):
        with tempfile.TemporaryDirectory() as tmp:
            cfg = Config(Path(tmp) / "config.json")
            cfg["teams"] = ["nfl:CIN"]
            nfl = LEAGUES["nfl"]
            self.assertEqual(shows.left_out(cfg, nfl, "flag"), set())   # every light joins in until you choose
            shows.set_left_out(cfg, "football:flag", ["light.porch", "light.porch", "abc123", 7])
            self.assertEqual(shows.left_out(cfg, nfl, "flag"), {"light.porch", "abc123"})
            self.assertEqual(shows.left_out(cfg, nfl, "td"), set())
            self.assertEqual(shows.left_out(Config(Path(tmp) / "config.json"), LEAGUES["ncaaf"], "flag"),
                             {"light.porch", "abc123"})   # saved, and the same moment in college football
            flag = next(m for m in shows.moments(cfg) if m["key"] == "football:flag")
            self.assertEqual(flag["left_out"], ["light.porch", "abc123"])
            shows.set_left_out(cfg, "football:flag", [])
            self.assertNotIn("football:flag", cfg["left_out"])
            with self.assertRaises(ValueError):
                shows.set_left_out(cfg, "", ["light.porch"])


class TestLightMap(unittest.TestCase):
    def test_clean_and_order(self):
        with tempfile.TemporaryDirectory() as tmp:
            cfg = Config(Path(tmp) / "config.json")
            m = lightmap.save(cfg, {"rooms": {"kitchen": {"x": 30, "y": -2, "w": 6, "h": 99, "junk": 1}, "": {}},
                                    "pins": {"light.c": {"x": 9, "y": 1, "f": "up"}, "light.a": {"x": 2, "y": 5, "f": ""},
                                             "light.b": {"x": 7, "y": 3, "f": ""}, "light.bad": {"x": "?"}}})
            self.assertEqual(m["rooms"], {"kitchen": {"x": 18.0, "y": 0.0, "w": 6.0, "h": 16.0}})   # kept on the plan
            self.assertNotIn("light.bad", m["pins"])
            self.assertEqual(Config(Path(tmp) / "config.json")["map"], m)
            rank = lightmap.order(cfg)
            self.assertEqual(sorted(rank, key=rank.get), ["light.a", "light.b", "light.c"])   # each floor, left to right
            self.assertEqual(lightmap.arrange(["light.x", "light.c", "light.y", "light.a"], rank),
                             ["light.a", "light.c", "light.x", "light.y"])   # lights not on the map go last


class TestBrowserCopy(unittest.TestCase):
    """app/shows.js (the editor's preview) has to compile exactly like shows.py (what the lights do)."""

    def test_same_commands(self):
        import json
        import shutil
        import subprocess
        node = shutil.which("node")
        if not node:
            self.skipTest("node isn't installed")
        here = Path(__file__).parent
        out = None
        for flags in ([], ["--experimental-default-type=module"]):   # older Node needs telling that app/*.js are modules
            r = subprocess.run([node, *flags, str(here / "shows_parity.mjs")], capture_output=True, text=True)
            if r.returncode == 0:
                out = r.stdout
                break
        if out is None:
            self.skipTest("this Node can't load the app's modules: " + r.stderr.strip()[-200:])
        js = json.loads(out)
        cases = list(shows.presets()) + [{"id": "edge", "length": 5, "lanes": {"team": [
            {"start": 0, "dur": 0.2, "fx": "glow"}, {"start": 0.4, "dur": 1, "fx": "flash", "rate": 0.1},
            {"start": 1.3, "dur": 9, "fx": "dance", "rate": 3}, {"start": 4.9, "dur": 2, "fx": "fade", "c1": "#ff8000", "ease": 3}],
            "flash": [{"start": 1, "dur": 2, "fx": "breathe", "c1": "white", "rate": 1.6}]}}]
        sample = Config(Path(tempfile.mkdtemp()) / "config.json")
        sample.data["map"] = json.loads((here / "map_sample.json").read_text())
        rank = lightmap.order(sample)
        self.assertEqual(sorted(rank, key=rank.get), js.pop("__map_order__"))   # the same order lights play in
        norm = lambda cmds: [dict(c, rgb=list(c["rgb"]) if c["rgb"] else None) for c in cmds]
        for s in cases:
            py = shows.compile(s, PAL, 40 if s.get("loop") else None)
            want = js[s["id"]]
            self.assertEqual(norm(py["team"]), want["team"], s["id"])
            self.assertEqual(norm(py["flash"]), want["flash"], s["id"])
            for k in ("length", "team_end", "flash_end", "end"):
                self.assertEqual(py[k], want[k], (s["id"], k))


if __name__ == "__main__":
    unittest.main()
