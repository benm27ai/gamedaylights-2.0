"""Celebrations (shows.py): clean, compile, moments, and the built-in shows."""
import tempfile
import unittest
from pathlib import Path

from gamedaylights import lightmap, shows
from gamedaylights.config import Config
from gamedaylights.leagues import LEAGUES

PAL = {"hue": [(0, 34, 68), (105, 190, 40)]}


def gaps(cmds, n=4):
    """Smallest time between two commands that hit the same light, for a lane of n lights."""
    out = []
    for i in range(n):
        ts = sorted(c["t"] for c in cmds if shows.hits(c["part"], i))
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
                g = gaps(plan["lanes"][lane])
                if g is not None:
                    self.assertGreaterEqual(g, shows.GAP - 1e-6, (s["id"], lane))
            if s["id"] == "classic":
                continue
            prev = {}
            for c in plan["lanes"]["team"]:   # an instant change only where nobody can see it: same look, or from dark
                p = prev.get(str(c["part"]))
                if p and c["tr"] == 0 and p["bri"] > 0.1:
                    self.assertEqual((c["rgb"], c["bri"]), (p["rgb"], p["bri"]), (s["id"], c))
                prev[str(c["part"])] = c

    def test_flash_is_capped(self):
        show = {"length": 4, "lanes": {"team": [{"start": 0, "dur": 4, "fx": "flash", "rate": 0.1}]}}
        cmds = shows.compile(show, PAL)["lanes"]["team"]
        self.assertLessEqual(len(cmds), 4 / shows.MIN_RATE["flash"] * 2)
        self.assertEqual(shows.clean(show)["lanes"]["team"][0]["rate"], shows.MIN_RATE["flash"])

    def test_colours_resolve(self):
        self.assertEqual(shows.resolve("primary", PAL), (0, 34, 68))
        self.assertEqual(shows.resolve("secondary", PAL), (105, 190, 40))
        self.assertEqual(shows.resolve("#ff8000", PAL), (255, 128, 0))
        self.assertEqual(shows.clean_clip({"c1": "red; drop"})["c1"], "secondary")

    def test_dance_trades_colours_between_neighbours(self):
        show = {"length": 2, "lanes": {"team": [{"start": 0, "dur": 2, "fx": "dance", "c1": "primary", "c2": "secondary", "rate": 0.8}]}}
        cmds = shows.compile(show, PAL)["lanes"]["team"]
        first = {c["part"][0]: c["rgb"] for c in cmds if c["t"] == 0}
        second = {c["part"][0]: c["rgb"] for c in cmds if c["t"] == 0.8}
        self.assertEqual(first, {0: (0, 34, 68), 1: (105, 190, 40)})
        self.assertEqual(second, {0: (105, 190, 40), 1: (0, 34, 68)})
        self.assertEqual({tuple(c["part"]) for c in cmds}, {(0, 2), (1, 2)})

    def test_chase_moves_from_light_to_light(self):
        def heads(d, n=4):
            show = {"length": 5, "lanes": {"team": [{"start": 0, "dur": 5, "fx": "chase", "rate": 1.2, "dir": d,
                                                     "c1": "white", "c2": "primary", "b2": 0.2}]}}
            cmds = shows.compile(show, PAL, sizes={"team": n})["lanes"]["team"]
            self.assertGreaterEqual(gaps(cmds, n), shows.GAP - 1e-6, d)
            return [c["part"][0] for c in cmds if c["rgb"] == shows.WHITE][:8]
        self.assertEqual(heads("fwd"), [0, 1, 2, 3, 0, 1, 2, 3])
        self.assertEqual(heads("back"), [3, 2, 1, 0, 3, 2, 1, 0])
        self.assertEqual(heads("bounce"), [0, 1, 2, 3, 2, 1, 0, 1])
        # each light it leaves settles to the colour behind it; a step is never quicker than GAP
        show = {"length": 2, "lanes": {"team": [{"start": 0, "dur": 2, "fx": "chase", "rate": 0.6, "c2": "primary", "b2": 0.2}]}}
        cmds = shows.compile(show, PAL, sizes={"team": 10})["lanes"]["team"]
        self.assertEqual(sorted({c["t"] for c in cmds})[:3], [0.0, 0.3, 0.6])
        self.assertTrue(all(c["bri"] == 0.2 for c in cmds if c["rgb"] == (0, 34, 68)))
        # one light: it pulses
        cmds = shows.compile(show, PAL, sizes={"team": 1})["lanes"]["team"]
        self.assertTrue(all(c["part"] is None for c in cmds))
        self.assertEqual([c["bri"] for c in cmds[:3]], [1.0, 0.2, 1.0])

    def test_sparkle_visits_every_light_each_round(self):
        show = {"length": 9, "lanes": {"team": [{"start": 1, "dur": 8, "fx": "sparkle", "rate": 0.4, "c1": "white"}]}}
        cmds = shows.compile(show, PAL, sizes={"team": 6})["lanes"]["team"]
        self.assertIsNone(cmds[0]["part"])   # everyone to the background first
        heads = [c["part"][0] for c in cmds if c["rgb"] == shows.WHITE]
        for k in range(0, 18, 6):
            self.assertEqual(sorted(heads[k:k + 6]), list(range(6)))
        self.assertTrue(all(a != b for a, b in zip(heads, heads[1:])))
        self.assertEqual(heads, [c["part"][0] for c in shows.compile(show, PAL, sizes={"team": 6})["lanes"]["team"]
                                 if c["rgb"] == shows.WHITE])   # the same every time
        self.assertGreaterEqual(gaps(cmds, 6), shows.GAP - 1e-6)

    def test_a_light_can_have_a_lane_of_its_own(self):
        show = shows.clean({"lanes": {"team": [], "light.tree_top": [{"start": 0, "dur": 2, "fx": "glow"}],
                                      "light.BAD": [{"start": 0}], "switch.goal": [], "sensor.x": []}})
        self.assertEqual(list(show["lanes"]), ["team", "flash", "light.tree_top", "switch.goal"])
        team = shows.BUILTIN_ROLES[0]
        self.assertEqual(shows.lane_for(show, "light.tree_top", team), "light.tree_top")
        self.assertEqual(shows.lane_for(show, "light.sofa", team), "team")

    def test_a_later_clip_cuts_the_one_before(self):
        show = {"length": 6, "lanes": {"team": [
            {"start": 0, "dur": 5, "fx": "breathe", "rate": 2},
            {"start": 2.1, "dur": 2, "fx": "glow", "c1": "white"}]}}
        cmds = shows.compile(show, PAL)["lanes"]["team"]
        self.assertEqual([c["t"] for c in cmds], [0, 1.0, 2.1])
        self.assertEqual(cmds[-1]["rgb"], shows.WHITE)

    def test_between_blocks(self):
        """gaps: a light holds the last look, goes off (a stage show: lit only while a block is on its row), or
        goes back to how it was. A lane with no blocks leaves its lights alone whichever."""
        lanes = {"team": [{"start": 1, "dur": 1, "fx": "glow", "ease": 0}, {"start": 2.2, "dur": 1, "fx": "glow"}],
                 "flash": [], "light.pendant_1": [{"start": 0.8, "dur": 0.8, "fx": "glow", "ease": 0}]}
        hold = shows.compile({"length": 5, "lanes": lanes}, PAL)
        self.assertEqual([c["t"] for c in hold["lanes"]["team"]], [1, 2.2])
        self.assertEqual(hold["ends"]["light.pendant_1"], 1.6)   # back as it was when its block ends
        self.assertEqual(shows.clean({"gaps": "bogus"})["gaps"], "hold")

        dark = shows.compile({"length": 5, "gaps": "dark", "lanes": lanes}, PAL)
        team = dark["lanes"]["team"]
        self.assertEqual([(c["t"], c["rgb"] is None) for c in team],
                         [(0, True), (1, False), (2.2, False), (3.2, True)])   # off, on, (too close to go off), on, off
        self.assertEqual(team[-1]["tr"], shows.TAIL)
        pend = dark["lanes"]["light.pendant_1"]
        self.assertEqual([(c["t"], c["sw"]) for c in pend], [(0, False), (0.8, True), (1.6, False)])
        self.assertEqual(dark["ends"]["light.pendant_1"], 5)   # off until the show ends, then back as it was
        self.assertEqual(dark["lanes"]["flash"], [])
        self.assertEqual(dark["ends"]["flash"], 0)
        for cmds in dark["lanes"].values():   # still gentle on Zigbee
            ts = [c["t"] for c in cmds]
            self.assertTrue(all(b - a >= shows.GAP - 1e-9 for a, b in zip(ts, ts[1:])), ts)

        back = shows.compile({"length": 5, "gaps": "current", "lanes": lanes}, PAL)
        self.assertEqual([(c["t"], c["rgb"]) for c in back["lanes"]["team"]][-1], (3.2, "current"))
        self.assertEqual(len(back["lanes"]["light.pendant_1"]), 1)   # its end sends it back (over `back`)
        self.assertEqual(back["ends"]["light.pendant_1"], 1.6)

    def test_looping_fills_the_event(self):
        v = shows.find({}, "victory")
        plan = shows.compile(v, PAL, shows.play_length(v, 120))
        self.assertEqual(plan["length"], 120)
        self.assertGreater(max(c["t"] for c in plan["lanes"]["team"]), 100)
        self.assertLess(max(c["t"] for c in plan["lanes"]["flash"]), v["length"])   # the room lights join in once
        nod = shows.find({}, "nod")
        self.assertEqual(shows.play_length(nod, 120), nod["length"])

    def test_your_roles_and_their_lanes(self):
        tree = {"id": "r_tree01", "name": "Tree", "game": "team"}
        accent = {"id": "r_accent", "name": "  Accent   lights ", "game": "asis"}
        rs = shows.clean_roles([tree, accent, {"id": "team", "name": "Sneaky"}, {"id": "bad id!", "game": "x"}, "junk"])
        self.assertEqual([r["id"] for r in rs[:2]], ["r_tree01", "r_accent"])
        self.assertEqual(rs[1]["name"], "Accent lights")
        self.assertTrue(all(shows.ROLE_ID.fullmatch(r["id"]) for r in rs[2:]))   # no taking a built-in id: a new one
        self.assertEqual(rs[3]["game"], "team")
        self.assertEqual(len(shows.clean_roles([{"name": str(i)} for i in range(20)])), shows.MAX_ROLES)
        show = shows.clean({"length": 4, "loop": True, "lanes": {"team": [{"start": 0, "dur": 2, "fx": "glow"}],
                                                               "r_accent": [{"start": 0, "dur": 1, "fx": "glow"}]}})
        self.assertEqual(shows.lane_of(show, tree), "team")         # no lane of its own: follows team colours
        self.assertEqual(shows.lane_of(show, accent), "r_accent")   # its own
        self.assertEqual(shows.lane_of(show, {"id": "r_zzzz", "game": "asis"}), "flash")
        self.assertEqual(shows.team_lanes(show, shows.BUILTIN_ROLES + (tree, accent)), {"team"})
        plan = shows.compile(show, PAL, 12, loop=shows.team_lanes(show, [tree, accent]))
        self.assertEqual((plan["ends"]["team"], plan["ends"]["r_accent"]), (12, 1))   # team repeats; accents once
        self.assertEqual(max(c["t"] for c in plan["lanes"]["r_accent"]), 0)
        ball = shows.clean_roles([{"id": "r_ball01", "name": "Ball", "game": "ball"}])[0]   # who has the ball:
        self.assertEqual(ball["game"], "ball")
        self.assertEqual(shows.lane_of(show, ball), "team")          # plays like team colours
        own = dict(show, lanes=dict(show["lanes"], r_ball01=[{"start": 0, "dur": 1, "fx": "glow"}]))
        self.assertEqual(shows.team_lanes(own, [ball]), {"team", "r_ball01"})

    def test_save_roles_moves_lights_out_of_a_deleted_role(self):
        with tempfile.TemporaryDirectory() as tmp:
            cfg = Config(Path(tmp) / "config.json")
            cfg.data["devices"] = [{"id": "h", "type": "homeassistant", "lights": {
                "light.a": "r_tree01", "light.b": "r_accent", "light.c": "team"}}]
            cfg.data["shows"] = [{"id": "my_1", "name": "Mine", "length": 2, "lanes": {"team": [], "flash": [],
                                                                                    "r_tree01": [], "r_accent": []}}]
            rs = shows.save_roles(cfg, [{"id": "r_tree01", "name": "Tree", "game": "team"},
                                        {"id": "r_accent", "name": "Accents", "game": "asis"}])
            self.assertEqual([r["id"] for r in rs], ["team", "flash", "r_tree01", "r_accent"])
            self.assertEqual([r["builtin"] for r in rs], [True, True, False, False])
            shows.save_roles(cfg, [{"id": "r_tree01", "name": "The tree", "game": "team"}])   # Accents deleted
            saved = Config(Path(tmp) / "config.json")
            self.assertEqual(saved["roles"], [{"id": "r_tree01", "name": "The tree", "game": "team"}])
            self.assertEqual(saved["devices"][0]["lights"], {"light.a": "r_tree01", "light.b": "flash", "light.c": "team"})
            self.assertEqual(sorted(saved["shows"][0]["lanes"]), ["flash", "r_tree01", "team"])   # (saved with sorted keys)

    def test_the_order_of_the_rows(self):
        """The timeline's rows, as you dragged them: kept safe, and nothing to do with the order lights play in."""
        self.assertEqual(shows.clean_rows(None), {"roles": [], "lights": []})
        self.assertEqual(shows.clean_rows({"roles": ["r_tree01", "team", "r_tree01", "../x", 5], "junk": 1,
                                           "lights": ["light.b", "light.a", "light.b", "media_player.x", None]}),
                         {"roles": ["r_tree01", "team"], "lights": ["light.b", "light.a"]})
        cfg = Config(Path(tempfile.mkdtemp()) / "config.json")
        cfg.update(map={"rooms": {}, "pins": {"light.a": {"x": 1, "y": 1, "f": ""}, "light.b": {"x": 2, "y": 1, "f": ""}}})
        self.assertEqual(shows.save_rows(cfg, {"roles": ["flash", "team"], "lights": ["light.b", "light.a"]}),
                         {"roles": ["flash", "team"], "lights": ["light.b", "light.a"]})
        self.assertEqual(Config(cfg.path)["rows"]["lights"], ["light.b", "light.a"])
        self.assertEqual([r["id"] for r in shows.roles(cfg)], ["team", "flash"])
        self.assertEqual(lightmap.arrange(["light.b", "light.a"], lightmap.order(cfg)), ["light.a", "light.b"])

    def test_switch_moments_on_and_off(self):
        with tempfile.TemporaryDirectory() as tmp:
            cfg = Config(Path(tmp) / "config.json")
            cfg.update(teams=["nfl:CIN"])
            on = lambda: {m["key"]: m["on"] for m in shows.moments(cfg)}
            self.assertTrue(on()["football:td"])
            self.assertFalse(on()["football:flag"])   # flags are off until you turn them on
            shows.set_on(cfg, "football:td", False)
            self.assertEqual(cfg["moments_off"], ["football:td"])
            self.assertFalse(on()["football:td"])
            shows.set_on(cfg, "football:td", True)
            self.assertEqual(cfg["moments_off"], [])
            # their scores: a switch per kind of score, like ours
            self.assertTrue(on()["football:opp_td"])
            shows.set_on(cfg, "football:opp_fg", False)
            self.assertEqual((on()["football:opp_td"], on()["football:opp_fg"]), (True, False))
            shows.set_on(cfg, "football:opp_fg", True)
            # who has the ball isn't a celebration, but has a switch all the same
            self.assertTrue(shows.is_on(cfg, shows.BALL_MOMENT))
            shows.set_on(cfg, shows.BALL_MOMENT, False)
            self.assertFalse(shows.is_on(cfg, shows.BALL_MOMENT))
            self.assertEqual(cfg["moments_off"], ["football:ball"])
            shows.set_on(cfg, shows.BALL_MOMENT, True)
            # a moment with a switch of its own sets it (Teams › Every game shows the same)
            shows.set_on(cfg, "football:first", False)
            self.assertFalse(cfg["first_downs"])
            # the two flags share one: turning one on leaves the other off, and the last one off turns it off
            shows.set_on(cfg, "football:flag", True)
            self.assertTrue(cfg["flags"])
            self.assertEqual((on()["football:flag"], on()["football:challenge"]), (True, False))
            shows.set_on(cfg, "football:challenge", True)
            self.assertEqual((on()["football:challenge"], cfg["moments_off"]), (True, []))
            shows.set_on(cfg, "football:flag", False)
            self.assertEqual((cfg["flags"], cfg["moments_off"]), (True, ["football:flag"]))
            shows.set_on(cfg, "football:challenge", False)
            self.assertEqual((cfg["flags"], cfg["moments_off"]), (False, []))
            self.assertEqual(Config(Path(tmp) / "config.json")["flags"], False)   # saved
            with self.assertRaises(ValueError):
                shows.set_on(cfg, "", True)

    def test_moments_and_defaults(self):
        nfl, nhl, mlb = LEAGUES["nfl"], LEAGUES["nhl"], LEAGUES["mlb"]
        self.assertEqual(shows.moment_key(nfl, "td"), "football:td")
        self.assertEqual(shows.moment_key(LEAGUES["ncaaf"], "td"), "football:td")
        self.assertEqual(shows.moment_key(nfl, "opp_td"), "football:opp_td")   # theirs: a moment per sport and kind
        self.assertEqual(shows.moment_key(LEAGUES["ncaaf"], "opp_fg"), "football:opp_fg")
        self.assertEqual(shows.default_for(nfl, "opp_td"), "glow")   # a glow for a big one of theirs, a nod for the rest
        self.assertEqual(shows.default_for(nfl, "opp_fg"), "nod")
        self.assertEqual(shows.default_for(nhl, "opp_goal"), "glow")
        self.assertEqual(LEAGUES["nba"].effect("opp_lead").label, "They take the lead")
        self.assertEqual(LEAGUES["nba"].effect("opp_run").label, "Their big run")
        self.assertEqual(shows.moment_key(nhl, "win_short"), "hockey:win")   # each sport's own win and loss
        self.assertEqual(shows.moment_key(nfl, "loss"), "football:loss")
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
            self.assertEqual(keys, ["hockey:puckdrop", "hockey:goal", "hockey:opp_goal", "hockey:win", "hockey:loss"])
            self.assertEqual([m["side"] for m in shows.moments(cfg)], ["game", "us", "them", "end", "end"])
            self.assertEqual([m["label"] for m in shows.moments(cfg)][-2:], ["Win", "Loss"])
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

    def test_football_moments_in_order(self):
        with tempfile.TemporaryDirectory() as tmp:
            cfg = Config(Path(tmp) / "config.json")
            cfg["teams"] = ["nfl:TEN", "ncaaf:333"]
            ms = [m for m in shows.moments(cfg) if m["group"] == "Football"]
            side = {s: [m["key"].split(":")[1] for m in ms if m["side"] == s] for s in ("game", "us", "them")}
            self.assertEqual(side, {"game": ["kickoff", "flag", "challenge"], "us": ["td", "fg", "pat", "two", "first"],
                                    "them": ["opp_td", "opp_fg", "opp_pat", "opp_two"]})
            self.assertEqual([m["key"] for m in ms if m["side"] == "end"], ["football:win", "football:loss"])
            td = next(m for m in ms if m["key"] == "football:opp_td")
            self.assertEqual((td["label"], td["try"]), ("Their touchdown", {"league": "nfl", "kind": "opp_td"}))

    def test_their_score_moved_to_each_sport(self):
        """Settings from before: the one "Their score" moment becomes one per sport and kind of score."""
        with tempfile.TemporaryDirectory() as tmp:
            cfg = Config(Path(tmp) / "config.json")
            cfg.data.update(teams=["nfl:TEN"], celebrations={"opp": "twinkle", "football:td": "lap", "hockey:opp_goal": "nod",
                                                             "win": "classic"},
                            left_out={"opp": ["light.porch"]}, moments_off=["opp", "football:fg", "loss"])
            self.assertTrue(shows.migrate(cfg))
            again = Config(Path(tmp) / "config.json")
            self.assertNotIn("opp", again["celebrations"])
            self.assertEqual(again["celebrations"]["football:opp_fg"], "twinkle")
            self.assertEqual(again["celebrations"]["basketball:opp_lead"], "twinkle")
            self.assertEqual(again["celebrations"]["hockey:opp_goal"], "nod")   # one you'd chosen already stays
            self.assertEqual(again["celebrations"]["football:td"], "lap")
            self.assertEqual(again["left_out"]["baseball:opp_hr"], ["light.porch"])
            self.assertEqual(again["celebrations"]["hockey:win"], "classic")   # the win and loss: each sport's
            self.assertEqual(again["moments_off"], ["football:fg"] + [f + ":loss" for f in shows.FAMILIES])
            self.assertEqual(shows.for_event(again, LEAGUES["nfl"], "opp_td")["id"], "twinkle")
            self.assertFalse(shows.migrate(again))   # once

    def test_sport_settings(self):
        with tempfile.TemporaryDirectory() as tmp:
            cfg = Config(Path(tmp) / "config.json")
            cfg.data["teams"] = ["nfl:TEN", "nfl:BUF", "nhl:NSH"]
            self.assertEqual(shows.sport(cfg, "football"), {"on": True, "look": True, "opp": True, "win": "full"})
            cfg.data.update(game_look=False, celebrate_opp=False)   # until you say: the old settings for every game
            self.assertEqual(shows.sport(cfg, LEAGUES["ncaaf"]), {"on": True, "look": False, "opp": False, "win": "full"})
            shows.set_sport(cfg, "football", on=False, opp=True, win="short", look="yes")   # (not a bool: ignored)
            again = Config(Path(tmp) / "config.json")
            self.assertEqual(shows.sport(again, "football"), {"on": False, "look": False, "opp": True, "win": "short"})
            self.assertEqual(shows.sport(again, "hockey")["on"], True)
            self.assertEqual([(x["key"], x["name"]) for x in shows.sports(again)], [("football", "Football"), ("hockey", "Hockey")])
            with self.assertRaises(ValueError):
                shows.set_sport(cfg, "curling", on=False)

    def test_team_settings_move_to_sports(self):
        """What each team did on game day (before 2.0.0b11) is set per sport now."""
        with tempfile.TemporaryDirectory() as tmp:
            cfg = Config(Path(tmp) / "config.json")
            cfg.data.update(teams=["nfl:TEN", "nfl:BUF", "nhl:NSH", "eng.1:ARS"], team_settings={
                "nfl:TEN": {"mode": "all", "win": "short", "opp": True, "watch": "antenna"},
                "nfl:BUF": {"mode": "wins", "opp": False},
                "nhl:NSH": {"mode": "wins", "win": "full", "devices": ["p"]}})
            self.assertTrue(shows.migrate(cfg))
            again = Config(Path(tmp) / "config.json")
            self.assertEqual(shows.sport(again, "football"), {"on": True, "look": True, "opp": True, "win": "short"})
            self.assertEqual(shows.sport(again, "hockey")["look"], False)   # every hockey team was just the win:
            ms = {m["key"]: m["on"] for m in shows.moments(again)}
            self.assertEqual([k for k, on in ms.items() if k.startswith("hockey:") and on], ["hockey:win"])   # so just that
            self.assertTrue(ms["football:td"] and ms["soccer:goal"])
            self.assertEqual(again["team_settings"], {"nfl:TEN": {"watch": "antenna"}, "nfl:BUF": {}, "nhl:NSH": {"devices": ["p"]}})
            self.assertEqual(again.team("nhl:NSH"), {"devices": ["p"], "watch": None})
            self.assertFalse(shows.migrate(again))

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
            "flash": [{"start": 1, "dur": 2, "fx": "breathe", "c1": "white", "rate": 1.6}]}},
            {"id": "roles", "length": 4, "loop": True, "lanes": {"team": [{"start": 0, "dur": 3, "fx": "breathe"}], "flash": [],
             "r_tree01": [{"start": 0, "dur": 4, "fx": "dance", "c1": "#ff0000", "rate": 1}],
             "r_accent": [{"start": 0.5, "dur": 2, "fx": "glow", "c1": "white"}], "bogus": [{"start": 0, "dur": 1}]}},
            {"id": "motion", "length": 9, "lanes": {"team": [{"start": 0, "dur": 3, "fx": "chase", "rate": 1.2, "c1": "white", "b2": 0.2},
             {"start": 3, "dur": 3, "fx": "chase", "dir": "bounce", "rate": 0.6},
             {"start": 6.2, "dur": 2.8, "fx": "sparkle", "rate": 0.5, "c2": "#101010", "b2": 0.1}],
             "flash": [{"start": 0.5, "dur": 4, "fx": "chase", "dir": "back", "rate": 2}],
             "light.tree_top": [{"start": 1, "dur": 3, "fx": "sparkle", "rate": 0.4}, {"start": 4, "dur": 2, "fx": "chase", "rate": 0.6}],
             "light.Bad": [{"start": 0, "dur": 1}], "switch.goal_lamp": []}},
            {"id": "as_was", "length": 6, "end": "hold", "back": 7.25, "lanes": {
             "team": [{"start": 0, "dur": 3, "fx": "fade", "c1": "current", "c2": "#ff0000", "b1": 0.2, "ease": 0.5},
                      {"start": 3, "dur": 3, "fx": "chase", "c2": "current", "rate": 1}],
             "flash": [{"start": 0, "dur": 4, "fx": "sparkle", "c2": "CURRENT", "rate": 0.5}, {"start": 4, "dur": 2, "fx": "dance", "c1": "current"}]}},
            {"id": "gaps_dark", "length": 6, "gaps": "dark", "lanes": {
             "team": [{"start": 1, "dur": 1.5, "fx": "glow", "ease": 0}, {"start": 2.7, "dur": 1, "fx": "fade"}],
             "flash": [{"start": 0.2, "dur": 1, "fx": "glow"}, {"start": 3, "dur": 0.8, "fx": "glow", "c1": "white"}],
             "light.pendant_1": [{"start": 0.8, "dur": 0.8, "fx": "glow", "ease": 0}, {"start": 2, "dur": 0.8, "fx": "glow", "ease": 0},
                                 {"start": 5.8, "dur": 1, "fx": "glow"}],
             "light.pendant_2": [{"start": 1.2, "dur": 0.8, "fx": "glow", "ease": 0.2}], "light.pendant_3": []}},
            {"id": "gaps_current", "length": 5, "loop": True, "gaps": "current", "lanes": {
             "team": [{"start": 0.5, "dur": 1, "fx": "glow"}, {"start": 3, "dur": 1.5, "fx": "breathe"}],
             "flash": [{"start": 1, "dur": 1, "fx": "dance"}, {"start": 2.5, "dur": 1, "fx": "glow"}],
             "r_tree01": [{"start": 0, "dur": 4.8, "fx": "glow"}]}}]
        sample = Config(Path(tempfile.mkdtemp()) / "config.json")
        sample.data["map"] = json.loads((here / "map_sample.json").read_text())
        rank = lightmap.order(sample)
        self.assertEqual(sorted(rank, key=rank.get), js.pop("__map_order__"))   # the same order lights play in
        norm = lambda cmds: [dict(c, rgb=list(c["rgb"]) if isinstance(c["rgb"], tuple) else c["rgb"]) for c in cmds]
        for s in cases:
            py = shows.compile(s, PAL, 40 if s.get("loop") else None, loop={"team", "r_tree01"},
                               sizes={"team": 5, "flash": 3, "r_tree01": 4, "light.tree_top": 1})
            want = js[s["id"]]
            self.assertEqual(list(py["lanes"]), list(want["lanes"]), s["id"])   # the same lanes kept
            for lane, cmds in py["lanes"].items():
                self.assertEqual(norm(cmds), want["lanes"][lane], (s["id"], lane))
            self.assertEqual(py["ends"], want["ends"], s["id"])
            for k in ("length", "end", "back"):
                self.assertEqual(py[k], want[k], (s["id"], k))


if __name__ == "__main__":
    unittest.main()
