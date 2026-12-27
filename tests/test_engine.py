"""End-to-end game loop with a scripted scoreboard and a preview device (no network, no real lights)."""
import tempfile
import threading
import time
import unittest
from pathlib import Path

from gamedaylights import engine as eng, shows
from gamedaylights.config import Config, State
from gamedaylights.leagues import LEAGUES, NFL
from gamedaylights.leagues.espn import Play


class ScriptedNFL(NFL):
    def __init__(self, script, plays):
        super().__init__()
        self.script, self._plays, self.t0 = script, plays, time.time()

    def teams(self):
        return [{"key": "nfl:SEA", "abbr": "SEA", "name": "Seattle", "logo": ""}]

    def scoreboard(self, wanted):
        el = time.time() - self.t0
        state, us, them, final, *won = [s for t, *s in self.script if t <= el][-1]
        return [{"won": won[0] if won else None, "id": "g1", "league": "nfl", "team": "nfl:SEA", "rank": 0, "abbr": "SEA", "opp_abbr": "DAL",
                 "opp": "nfl:DAL", "start": self.t0 + 60, "state": state, "final": final, "clock": "",
                 "clock_s": 900, "period": 1, "us": us, "them": them}]

    def plays(self, event_id):
        el = time.time() - self.t0
        return [p for posted, p in self._plays(self.t0) if posted <= el]


class TestGameLoop(unittest.TestCase):
    def test_scores_timed_to_tv(self):
        d = Path(tempfile.mkdtemp())
        cfg, state = Config(d / "config.json"), State(d / "state.json")
        cfg.update(teams=["nfl:SEA"], devices=[{"id": "p", "type": "preview", "leds": 30}], delay={"default": 1.0})
        state["feed_lag"]["nfl"] = 0.0
        script = [(0, "pre", 0, 0, False), (0.5, "in", 0, 0, False), (2.5, "in", 7, 0, False),
                  (4.0, "in", 7, 3, False), (5.5, "post", 7, 3, True)]
        # (posted on the feed at, play): our TD happened 9 s before the scoreboard showed it (at 2.5)
        plays = lambda t0: [(2.4, Play(t0 + 2.5 - 9, "1:00", 1, True, "SEA touchdown", "td"))]
        lg = ScriptedNFL(script, plays)
        old = LEAGUES["nfl"]
        LEAGUES["nfl"] = lg
        eng.POLL_LIVE = eng.POLL_IDLE = 0.2
        e = eng.Engine(cfg, state)
        played = []

        def fake_play(league, kind, pal, home, *a, **k):
            played.append((round(time.time() - lg.t0, 1), kind, pal["base"]))
        e.play = fake_play
        try:
            threading.Thread(target=e.run, daemon=True).start()
            time.sleep(13)
        finally:
            LEAGUES["nfl"] = old
        kinds = [k for _, k, _ in played]
        self.assertEqual(kinds, ["kickoff", "td", "opp_fg", "win"], played)
        at = {k: t for t, k, _ in played}
        self.assertAlmostEqual(at["kickoff"], 0.5 + 1.0, delta=0.4)   # seen at 0.5, on TV 1 s later
        # TD refined from the play-by-play: wallclock -6.5 + after_play 6 + delay 1 = 0.5, already due
        self.assertAlmostEqual(at["td"], 2.5, delta=0.4)
        # scoreboard was 2.5 - (-6.5 + 6) = 3 s late -> feed_lag EMA from 0 = 1.5
        self.assertAlmostEqual(state.feed_lag("nfl"), 1.5, delta=0.25)   # polls are 0.2 s apart
        # their FG (no play posted): 4.0 - 1.5 lag + 1 delay = 3.5 -> due at once
        self.assertAlmostEqual(at["opp_fg"], 4.0, delta=0.4)
        self.assertAlmostEqual(at["win"], 5.5 + 1.0 + 5, delta=0.6)
        opp_base = [p for _, k, p in played if k == "opp_fg"][0]
        self.assertNotEqual(opp_base, [p for _, k, p in played if k == "td"][0])
        self.assertTrue(e.pixels[0].active)


class DownsNFL(ScriptedNFL):
    """The scripted game, with who has the ball and the down and distance: [(t, pos, down, distance, yard, last play)]."""
    def __init__(self, script, downs):
        super().__init__(script, lambda t0: [])
        self.downs = downs

    def scoreboard(self, wanted):
        g = super().scoreboard(wanted)[0]
        el = time.time() - self.t0
        now = [d for d in self.downs if d[0] <= el]
        if now:
            _, pos, down, dist, yard, last = now[-1]
            g.update(situation={"pos": pos, "down": down, "distance": dist, "yard": yard, "text": f"{down} & {dist}"},
                     last_play=last)
        return [g]


class TestPossessionAndFirstDowns(unittest.TestCase):
    def test_timed_to_tv(self):
        d = Path(tempfile.mkdtemp())
        cfg, state = Config(d / "config.json"), State(d / "state.json")
        cfg.update(teams=["nfl:SEA"], devices=[{"id": "p", "type": "preview", "leds": 30}], delay={"default": 1.0})
        state["feed_lag"]["nfl"] = 0.0
        script = [(0, "pre", 0, 0, False), (0.5, "in", 0, 0, False), (6.0, "post", 0, 0, True)]
        downs = [(0.5, "them", 1, 10, 25, ""), (1.5, "them", 3, 2, 40, ""), (2.5, "us", 1, 10, 20, "X punts 40 yards"),
                 (3.5, "us", 3, 1, 29, ""), (4.5, "us", 1, 10, 32, "Y run for 3 yards")]
        lg = DownsNFL(script, downs)
        old, LEAGUES["nfl"] = LEAGUES["nfl"], lg
        eng.POLL_LIVE = eng.POLL_IDLE = 0.2
        e = eng.Engine(cfg, state)
        played, ball = [], []
        e.play = lambda league, kind, pal, home, *a, **k: played.append((round(time.time() - lg.t0, 1), kind))
        e.possession = lambda side, pal: ball.append((round(time.time() - lg.t0, 1), side))
        try:
            threading.Thread(target=e.run, daemon=True).start()
            time.sleep(7.5)
        finally:
            LEAGUES["nfl"] = old
        changes = [(t, s) for t, s in ball if s]
        self.assertEqual([s for _, s in changes], ["them", "us"], ball)
        self.assertAlmostEqual(changes[0][0], 0.5 + 1.0, delta=0.4)   # seen at 0.5, on TV 1 s later
        self.assertAlmostEqual(changes[1][0], 2.5 + 1.0, delta=0.4)   # the punt
        self.assertEqual([k for _, k in played if k != "kickoff"][:1], ["first"], played)   # 3rd & 1, converted
        self.assertAlmostEqual(dict((k, t) for t, k in played)["first"], 4.5 + 1.0, delta=0.4)
        self.assertEqual(ball[0][1], None)   # not known when the game starts


class TestTeamSettings(unittest.TestCase):
    def run_game(self, cfg, state, script, secs=9):
        lg = ScriptedNFL(script, lambda t0: [])
        old, LEAGUES["nfl"] = LEAGUES["nfl"], lg
        eng.POLL_LIVE = eng.POLL_IDLE = 0.2
        e = eng.Engine(cfg, state)
        played, active = [], []

        def fake_play(league, kind, pal, home, *a, **k):
            played.append((round(time.time() - lg.t0, 1), kind))
            active.append(sorted(d.id for d in e.devices if d.active))
        e.play = fake_play
        try:
            threading.Thread(target=e.run, daemon=True).start()
            time.sleep(secs)
        finally:
            LEAGUES["nfl"] = old
        return e, played, active

    def setup_cfg(self, sport=None, **team):
        d = Path(tempfile.mkdtemp())
        cfg, state = Config(d / "config.json"), State(d / "state.json")
        cfg.update(teams=["nfl:SEA"], delay={"default": 1.0},
                   devices=[{"id": "p", "type": "preview", "leds": 30}, {"id": "q", "type": "preview", "leds": 30}])
        cfg.set_team("nfl:SEA", **team)
        shows.set_sport(cfg, "football", **(sport or {}))
        state["feed_lag"]["nfl"] = 0.0
        return cfg, state

    def just_the_win(self, cfg):
        """The lights as they are during the game, and every football moment but the win off."""
        for m in shows.moments(cfg):
            if m["key"].startswith("football:") and m["key"] != "football:win":
                shows.set_on(cfg, m["key"], False)

    def test_wins_only_short_on_chosen_lights(self):
        cfg, state = self.setup_cfg(sport={"look": False, "win": "short"}, devices=["q"])
        self.just_the_win(cfg)
        script = [(0, "pre", 0, 0, False), (0.5, "in", 0, 0, False), (1.5, "in", 7, 0, False),
                  (2.0, "in", 7, 3, False), (2.5, "post", 7, 3, True)]
        e, played, active = self.run_game(cfg, state, script)
        self.assertEqual([k for _, k in played], ["win_short"], played)   # no kickoff, no scores
        self.assertEqual(active, [["q"]])                                  # only the lights picked
        self.assertFalse(any(d.active for d in e.devices))                 # handed back afterwards

    def test_wins_only_loss_does_nothing(self):
        cfg, state = self.setup_cfg(sport={"look": False})
        self.just_the_win(cfg)
        script = [(0, "pre", 0, 0, False), (0.5, "in", 0, 7, False), (1.0, "post", 0, 7, True)]
        e, played, _ = self.run_game(cfg, state, script, secs=5)
        self.assertEqual(played, [])
        self.assertFalse(any(d.active for d in e.devices))

    def test_team_delay(self):
        cfg, state = self.setup_cfg(watch="antenna")   # antenna preset is 6 s, the default here is 1 s
        self.assertEqual(cfg.delay("nfl:SEA"), 6.0)
        self.assertEqual(cfg.delay("nfl:DAL"), 1.0)
        cfg.apply_preset("streaming")                    # a new default keeps the antenna team's own delay
        self.assertEqual(cfg.delay("nfl:SEA"), 6.0)
        cfg.set_team("nfl:SEA", watch=None)
        self.assertEqual(cfg.delay("nfl:SEA"), cfg.delay("nfl:DAL"))

    def test_shootout_win(self):
        cfg, state = self.setup_cfg()
        # level after extra time, but ESPN marks us the winner (penalties)
        script = [(0, "pre", 0, 0, False), (0.5, "in", 0, 0, False), (1.0, "post", 1, 1, True, True)]
        _, played, _ = self.run_game(cfg, state, script, secs=8)
        self.assertEqual([k for _, k in played][-1:], ["win"], played)
    def test_switched_off_moments_dont_play(self):
        cfg, state = self.setup_cfg()
        shows.set_on(cfg, "football:kickoff", False)
        shows.set_on(cfg, "football:win", False)
        script = [(0, "pre", 0, 0, False), (0.5, "in", 0, 0, False), (1.5, "in", 7, 0, False),
                  (2.5, "post", 7, 0, True)]
        e, played, _ = self.run_game(cfg, state, script, secs=6)
        self.assertEqual([k for _, k in played], ["td"], played)   # no kickoff, no win: the touchdown still plays

    def test_their_scores_per_team_and_kind(self):
        """Their scores play only in the games of a team you've switched them on for, and only the kinds on."""
        script = [(0, "pre", 0, 0, False), (0.5, "in", 0, 0, False), (1.5, "in", 0, 7, False),
                  (2.0, "in", 0, 10, False), (2.5, "post", 0, 10, True)]
        cfg, state = self.setup_cfg()
        shows.set_on(cfg, "football:opp_fg", False)
        _, played, _ = self.run_game(cfg, state, script, secs=10)
        self.assertEqual([k for _, k in played], ["kickoff", "opp_td", "loss"], played)
        cfg, state = self.setup_cfg(sport={"opp": False})
        _, played, _ = self.run_game(cfg, state, script, secs=10)
        self.assertEqual([k for _, k in played], ["kickoff", "loss"], played)

    def test_sport_off(self):
        """Football switched off: nothing plays and no light is touched, start to finish."""
        cfg, state = self.setup_cfg(sport={"on": False})
        script = [(0, "pre", 0, 0, False), (0.5, "in", 0, 0, False), (1.5, "in", 7, 0, False),
                  (2.0, "in", 7, 3, False), (2.5, "post", 7, 3, True)]
        e, played, _ = self.run_game(cfg, state, script, secs=5)
        self.assertEqual(played, [])
        self.assertFalse(any(d.active for d in e.devices))
        self.assertIsNone(e.status["game"])   # over for the lights at the final

    def test_sport_switched_off_mid_game(self):
        cfg, state = self.setup_cfg()
        script = [(0, "pre", 0, 0, False), (0.5, "in", 0, 0, False), (3.5, "in", 7, 0, False), (6.0, "post", 7, 0, True)]
        seen, e_ref = [], []
        orig = eng.Engine.__init__

        def init(self, *a, **k):
            orig(self, *a, **k)
            e_ref.append(self)
        eng.Engine.__init__ = init
        snap = lambda: seen.append(sorted(d.id for d in e_ref[0].devices if d.active))
        threading.Timer(2.2, snap).start()
        threading.Timer(2.5, lambda: shows.set_sport(cfg, "football", on=False)).start()
        threading.Timer(3.2, snap).start()
        try:
            _, played, _ = self.run_game(cfg, state, script, secs=8)
        finally:
            eng.Engine.__init__ = orig
        self.assertEqual(seen, [["p", "q"], []])                  # team colours, then back to how they were
        self.assertEqual([k for _, k in played], ["kickoff"])    # and the touchdown after it doesn't play

    def test_who_has_the_ball_switch(self):
        cfg, state = self.setup_cfg()
        e, got = eng.Engine(cfg, state), []

        class Scene:
            def possession(self, pal):
                got.append(pal)
        e.scenes = [Scene()]
        theirs, ours = {"base": 1}, {"base": 2}
        e.possession("them", theirs)
        shows.set_on(cfg, shows.BALL_MOMENT, False)   # switched off mid-game: back to team colours now
        e.ball_switched()
        e.possession("us", ours)                       # off: the lights stay in team colours
        e.possession("us", ours, force=True)           # a test button shows it either way
        e.ball_switched()                              # (and the switch takes it back)
        shows.set_on(cfg, shows.BALL_MOMENT, True)
        e.ball_switched()
        self.assertEqual(got, [theirs, None, None, ours, None, ours])
        self.assertEqual(e.status["ball"], "us")       # the Game page says who has it either way

    def test_team_look_off(self):
        """"During the game" off: every moment still plays, but the lights are only taken while one does."""
        cfg, state = self.setup_cfg()
        cfg.update(game_look=False)
        script = [(0, "pre", 0, 0, False), (0.5, "in", 0, 0, False), (2.5, "in", 7, 0, False),
                  (3.0, "post", 7, 0, True)]
        seen = []
        threading.Timer(1.2, lambda: seen.append(sorted(d.id for d in e_ref[0].devices if d.active))).start()
        e_ref = []
        orig = eng.Engine.__init__

        def init(self, *a, **k):
            orig(self, *a, **k)
            e_ref.append(self)
        eng.Engine.__init__ = init
        try:
            e, played, active = self.run_game(cfg, state, script, secs=10)
        finally:
            eng.Engine.__init__ = orig
        self.assertEqual([k for _, k in played], ["kickoff", "td", "win"], played)
        self.assertEqual(seen, [[]])                          # between moments: nothing taken
        self.assertEqual(active, [["p", "q"]] * 3)            # each moment: taken while it plays
        self.assertFalse(any(d.active for d in e.devices))   # and handed back

    def test_team_look_switched_off_mid_game(self):
        cfg, state = self.setup_cfg()
        script = [(0, "pre", 0, 0, False), (0.5, "in", 0, 0, False), (5.0, "post", 0, 0, True)]
        seen, e_ref = [], []
        orig = eng.Engine.__init__

        def init(self, *a, **k):
            orig(self, *a, **k)
            e_ref.append(self)
        eng.Engine.__init__ = init
        snap = lambda: seen.append(sorted(d.id for d in e_ref[0].devices if d.active))
        threading.Timer(2.2, snap).start()
        threading.Timer(2.5, lambda: cfg.update(game_look=False)).start()
        threading.Timer(3.2, snap).start()
        try:
            self.run_game(cfg, state, script, secs=4)
        finally:
            eng.Engine.__init__ = orig
        self.assertEqual(seen, [["p", "q"], []])   # team colours, then back to how they were

    def test_skip_next_game_and_pause(self):
        cfg, state = self.setup_cfg()
        script = [(0, "pre", 0, 0, False), (0.5, "in", 0, 0, False), (1.5, "in", 7, 0, False),
                  (2.5, "post", 7, 0, True)]
        state.update(muted="g1")            # skipped from the phone before it started
        e, played, _ = self.run_game(cfg, state, script, secs=4)
        self.assertEqual(played, [])
        self.assertFalse(any(d.active for d in e.devices))

    def test_pause_runs_out(self):
        cfg, state = self.setup_cfg()
        e = eng.Engine(cfg, state)
        state.update(paused_until=-1)
        self.assertTrue(e.paused())
        state.update(paused_until=time.time() - 1)   # a 1-day pause that has ended
        self.assertFalse(e.paused())
        self.assertIsNone(state["paused_until"])
        state.update(paused_until=-1)                 # paused: a live game is ignored
        self.assertIsNone(e.pick([{"id": "x", "state": "in", "rank": 0, "start": 0}], time.time(), None))


class TwoGames(NFL):
    """Two of your teams on at once: SEA (g1, your first team) and BAL (g2). scripts: {game id: [(t, state,
    us, them, final, won)]}."""
    GAMES = {"g1": ("nfl:SEA", "SEA", "nfl:DAL", "DAL", 0), "g2": ("nfl:BAL", "BAL", "nfl:PIT", "PIT", 1)}

    def __init__(self, scripts):
        super().__init__()
        self.scripts, self.t0 = scripts, time.time()

    def teams(self):
        return [{"key": k, "abbr": k[4:], "name": k[4:], "logo": ""} for k in ("nfl:SEA", "nfl:BAL", "nfl:DAL", "nfl:PIT")]

    def scoreboard(self, wanted):
        el, out = time.time() - self.t0, []
        for gid, script in self.scripts.items():
            team, abbr, opp, opp_abbr, rank = self.GAMES[gid]
            state, us, them, final, won = [s for t, *s in script if t <= el][-1]
            out.append({"won": won, "id": gid, "league": "nfl", "team": team, "rank": rank, "abbr": abbr,
                        "opp_abbr": opp_abbr, "opp": opp, "start": self.t0 - 600, "state": state, "final": final,
                        "clock": "", "clock_s": 900, "period": 4, "us": us, "them": them})
        return out

    def plays(self, event_id):
        return []


class TestTwoGamesAtOnce(unittest.TestCase):
    def run_games(self, scripts, secs, at=None):
        d = Path(tempfile.mkdtemp())
        cfg, state = Config(d / "config.json"), State(d / "state.json")
        cfg.update(teams=["nfl:SEA", "nfl:BAL"], delay={"default": 0.0},
                   devices=[{"id": "p", "type": "preview", "leds": 30}])
        state["feed_lag"]["nfl"] = 0.0
        lg = TwoGames(scripts)
        old, LEAGUES["nfl"] = LEAGUES["nfl"], lg
        eng.POLL_LIVE = eng.POLL_IDLE = 0.2
        e = eng.Engine(cfg, state)
        played, released = [], []
        e.play = lambda league, kind, pal, home, *a, **k: played.append(
            (round(time.time() - lg.t0, 1), kind, (e.status["game"] or {}).get("abbr")))
        rel = e.release
        e.release = lambda *a, **k: (released.append(round(time.time() - lg.t0, 1)), rel(*a, **k))
        try:
            threading.Thread(target=e.run, daemon=True).start()
            for t, r in at or []:
                time.sleep(max(0.0, lg.t0 + t - time.time()))
                e.request(r)
            time.sleep(max(0.0, lg.t0 + secs - time.time()))
        finally:
            LEAGUES["nfl"] = old
        return e, played, released

    def test_moves_to_your_other_game_once_the_win_has_played(self):
        scripts = {"g1": [(0, "in", 7, 3, False, None), (1.0, "post", 7, 3, True, True)],
                   "g2": [(0, "in", 0, 0, False, None), (0.5, "in", 0, 3, False, None), (7.5, "in", 7, 3, False, None)]}
        e, played, released = self.run_games(scripts, secs=9)
        # SEA's win (final at 1.0, shown 5 s later), then BAL's game: its touchdown, not PIT's earlier field goal
        self.assertEqual([(k, who) for _, k, who in played], [("win", "SEA"), ("td", "BAL")], played)
        self.assertEqual(e.status["game"]["id"], "g2")
        self.assertEqual(released, [])            # straight from one team's colours to the other's
        self.assertTrue(e.pixels[0].active)
        self.assertEqual(e.status["others"], [])  # SEA's game is over: nothing else on
        moved = [a for a in e.activity.list() if a["text"] == "Now following BAL vs PIT"]
        self.assertEqual(len(moved), 1)
        self.assertIn("SEA\u2019s game is over", moved[0]["detail"])

    def test_switch_from_the_game_page(self):
        scripts = {"g1": [(0, "in", 0, 0, False, None), (2.0, "in", 7, 0, False, None)],
                   "g2": [(0, "in", 0, 0, False, None), (3.0, "in", 3, 0, False, None)]}
        e, played, released = self.run_games(scripts, secs=4.5, at=[(1.0, "switch:g2")])
        self.assertEqual([(k, who) for _, k, who in played], [("fg", "BAL")], played)   # not SEA's TD at 2.0
        self.assertEqual(e.status["game"]["id"], "g2")
        self.assertEqual([x["id"] for x in e.status["others"]], ["g1"])   # still on: you can switch back
        self.assertEqual(released, [])
        self.assertTrue(e.pixels[0].active)


class TestFade(unittest.TestCase):
    def test_effect_end_blends_into_what_comes_next(self):
        d = Path(tempfile.mkdtemp())
        cfg, state = Config(d / "config.json"), State(d / "state.json")
        cfg.update(devices=[{"id": "p", "type": "preview", "leds": 10}])
        e = eng.Engine(cfg, state)
        e.load_devices()
        dev = e.pixels[0]
        dev.take_over()
        white, red = [(255, 255, 255, 0)] * 10, [(255, 0, 0, 0)] * 10
        e.last_frame["p"] = white
        e.fade_out()
        e.shows["p"].solid = lambda s, length: red
        e.draw("solid", 0)
        self.assertGreater(int(dev.last[2:4], 16), 200)            # starts at what was showing
        e.fade["t0"] -= eng.FADE / 2
        e.draw("solid", 0)
        self.assertTrue(60 < int(dev.last[2:4], 16) < 200)          # halfway
        e.fade["t0"] -= eng.FADE
        e.draw("solid", 0)
        self.assertEqual(int(dev.last[2:4], 16), 0)                 # then just the new picture


class TestCelebrations(unittest.TestCase):
    def test_each_moment_plays_its_show(self):
        d = Path(tempfile.mkdtemp())
        cfg, state = Config(d / "config.json"), State(d / "state.json")
        cfg.update(teams=["nfl:SEA"], celebrations={"football:fg": "nod"},
                   left_out={"football:fg": ["light.porch", "tree1"]})
        e = eng.Engine(cfg, state)
        calls = []

        class Scene:
            ok = active = True
            def effect(self, eff, pal, home, show, length, skip=()):
                calls.append((eff.label, show["id"], length, sorted(skip)))
            def interrupt(self):
                pass
        e.load_devices()
        e.scenes = [Scene()]
        e.frames = lambda *a: True   # no pixel devices to draw
        nfl = LEAGUES["nfl"]
        pal = {"hue": [(0, 34, 68), (105, 190, 40)]}
        for kind in ("td", "fg", "win"):
            e.play(nfl, kind, dict(pal, base=(0, 0, 0, 0)), pal)
        self.assertEqual(calls, [("Touchdown", "swell", 13.0, []), ("Field goal", "nod", 3.0, ["light.porch", "tree1"]),
                                 ("Win", "victory", 120.0, [])])



class TestTryShow(unittest.TestCase):
    def test_play_on_my_lights_says_where_the_lights_go_back_to(self):
        """They always go back to how they were just before it. No game, or a game with team colours off: the
        lights are taken for this one, from team colours. A game with team colours on: they're ours already, and
        only borrowed from how they are now (if they couldn't be read: back to team colours). The page is told
        which, as the lights start."""
        d = Path(tempfile.mkdtemp())
        cfg, state = Config(d / "config.json"), State(d / "state.json")
        cfg.update(teams=["nfl:SEA"])
        e = eng.Engine(cfg, state)
        e.load_devices()
        log = []

        class Scene:
            ok, active, brief, saved, id, readable = True, False, False, None, "h", True
            def take_over(self): self.active = True; log.append("take")
            def lend(self): log.append("lend"); return self.readable
            def end_loan(self, transition=1): log.append("end loan")
            def team(self, pal): log.append("team")
            def effect(self, *a, **k): log.append(("effect", self.brief))
            def interrupt(self): pass
            def release(self): self.active = self.brief = False; log.append("release")
        sc = Scene()
        e.scenes = [sc]
        show = {"name": "T", "length": 0.2, "back": 0, "lanes": {"team": [{"start": 0, "dur": 0.2, "fx": "glow"}]}}
        for game_id, active, readable, back, expect in (
                (None, False, True, ("was", "team"), ["take", "team", ("effect", True), "release"]),
                ("401", True, True, ("was", "now"), ["lend", ("effect", False), "end loan"]),
                ("401", True, False, ("team", "now"), ["lend", ("effect", False), "end loan"]),
                ("401", False, True, ("was", "team"), ["take", "team", ("effect", True), "release"])):
            sc.active, sc.readable, log[:] = active, readable, []
            reply = {"back": None, "started": threading.Event()}
            e.try_show(show, "nfl:SEA", game_id, reply)
            self.assertTrue(reply["started"].is_set())
            self.assertEqual(((reply["back"], reply["start"]), log), (back, expect))
            self.assertEqual(sc.active, active)   # (a game's team colours stay on)
        # each one is in the activity log, with where the lights went after it
        tries = [a for a in e.activity.list() if a["kind"] == "try"]
        self.assertEqual([a["text"] for a in tries], ["Play on my lights: T"] * 4)
        self.assertEqual([a["detail"].split(" \u00b7 ")[-1] for a in tries],
                         ["then back to how they were", "then back to team colours", "then back to how they were",
                          "then back to how they were"])   # (newest first)

    def test_test_buttons_borrow_the_lights_mid_game_and_real_scores_dont(self):
        d = Path(tempfile.mkdtemp())
        cfg, state = Config(d / "config.json"), State(d / "state.json")
        cfg.update(teams=["nfl:SEA"])
        e = eng.Engine(cfg, state)
        e.load_devices()
        log = []

        class Scene:
            ok = active = True
            def lend(self): log.append("lend"); return True
            def effect(self, *a, **k): log.append("effect")
            def interrupt(self): log.append("interrupt")
            def end_loan(self, transition=1): log.append(("end loan", transition))
        e.scenes = [Scene()]
        pal = {"hue": [(0, 34, 68), (105, 190, 40)]}
        for source, back, done, expect in (("test", False, True, ["lend", "effect", ("end loan", 1.5)]),
                                           ("test", False, False, ["lend", "effect", "interrupt", ("end loan", 1.5)]),
                                           ("test", True, True, ["effect"]),      # (taken for this one: release() does it)
                                           ("game", False, True, ["effect"])):
            log[:] = []
            e.frames = lambda *a, done=done: done
            e.play(LEAGUES["nfl"], "td", dict(pal, base=(0, 0, 0, 0)), pal, source, back=back)
            self.assertEqual(log, expect)

    def test_held_and_switched_off_moments_are_logged(self):
        d = Path(tempfile.mkdtemp())
        cfg, state = Config(d / "config.json"), State(d / "state.json")
        e = eng.Engine(cfg, state)
        e.rules.check = lambda max_age=0: {"hold": "Everyone\u2019s in bed", "quiet": [], "vacation": None}
        e.status["game"] = {"abbr": "SEA", "opp_abbr": "DAL", "us": 7, "them": 3}
        self.assertTrue(e.hold("td", league=LEAGUES["nfl"]))
        cfg.update(moments_off=[shows.moment_key(LEAGUES["nfl"], "opp_fg")])
        self.assertTrue(e.switched_off(LEAGUES["nfl"], "opp_fg"))
        off, held = e.activity.list()
        self.assertEqual((held["kind"], held["text"], held["detail"], held["score"]),
                         ("held", "Touchdown held back", "House rules: Everyone\u2019s in bed", "SEA 7\u20133 DAL"))
        self.assertEqual((off["kind"], off["text"]), ("off", "Their field goal didn't play"))

if __name__ == "__main__":
    unittest.main()
