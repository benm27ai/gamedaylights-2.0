import socket
import struct
import tempfile
import unittest
from pathlib import Path

from gamedaylights import colors, discovery
from gamedaylights.config import Config, State
from gamedaylights.drivers.base import spiral_layout
from gamedaylights.drivers.twinkly import Twinkly
from gamedaylights.effects import THEMES, Show
from gamedaylights.engine import BALL
from gamedaylights.leagues import LEAGUES


class FakeSock:
    def __init__(self):
        self.sent = []

    def sendto(self, data, addr):
        self.sent.append((data, addr))


class Layout:
    def __init__(self, n):
        self.n = n
        self.y, self.a = spiral_layout(n, 5)


class TestColors(unittest.TestCase):
    def test_tuned_wins(self):
        colors.learn("nfl:SEA", "002244", "69be28")
        self.assertEqual(colors.palette("nfl:SEA")["accent"], (50, 255, 0, 0))

    def test_learned_lifted(self):
        colors.learn("nhl:XYZ", "002654", "ce1126")
        p = colors.palette("nhl:XYZ")
        self.assertEqual(max(p["base"][:3]), 160)
        self.assertFalse(p["blend"])   # blue + red: fade through dark, never pink
        colors.learn("nhl:SEA2", "001628", "99d9d9")
        self.assertTrue(colors.palette("nhl:SEA2")["blend"])   # navy + teal mix fine

    def test_black_base_swaps(self):
        colors.learn("nhl:BLK", "000000", "fcb514")   # black and gold
        p = colors.palette("nhl:BLK")
        self.assertGreater(p["base"][0], 100)   # gold base, not black

    def test_white_accent_uses_white_channel(self):
        colors.learn("nhl:WHT", "c8102e", "ffffff")
        self.assertEqual(colors.palette("nhl:WHT")["accent"], (0, 0, 0, 220))

    def test_your_own_colours(self):
        colors.learn("nhl:OWN", "c8102e", "ffffff")   # red and white
        mine = {}
        colors.custom_from(lambda: mine)
        try:
            colors.set_custom(mine, "nhl:OWN", primary="#00287f")   # a dark blue: lights show it at full brightness
            p = colors.palette("nhl:OWN")
            self.assertEqual(p["hue"], ((0, 80, 255), (255, 255, 255)))   # the secondary is still its own
            self.assertEqual((p["base"], p["accent"]), ((0, 50, 160, 0), (0, 0, 0, 220)))
            self.assertEqual(colors.own("nhl:OWN")["hue"][0], (255, 20, 58))   # its own, as ESPN has it
            self.assertEqual(colors.hexes(p), {"primary": "#0050ff", "secondary": "#ffffff"})
            colors.set_custom(mine, "nhl:OWN", secondary="#ffd000")
            self.assertEqual(mine["nhl:OWN"], {"primary": "#00287f", "secondary": "#ffd000"})   # (one at a time)
            colors.set_custom(mine, "nhl:OWN", primary=None, secondary="#FFFFFF")   # both back to its own
            self.assertNotIn("nhl:OWN", mine)
            with self.assertRaises(ValueError):
                colors.set_custom(mine, "nhl:OWN", primary="#0a0a0a")   # would look off
            colors.set_custom(mine, "nfl:SEA", secondary="#ff8000")
            self.assertEqual(colors.palette("nfl:SEA")["hue"], ((0, 40, 255), (255, 128, 0)))   # yours win over tuned
        finally:
            colors.custom_from(dict)

    def test_xy(self):
        xy = colors.srgb_to_xy((255, 0, 0))
        self.assertAlmostEqual(xy["x"], 0.64, places=2)


class TestEffects(unittest.TestCase):
    def test_every_effect_renders(self):
        show = Show(Layout(60), colors.palette("nfl:SEA"))
        names = ["touchdown", "kickoff", "field_goal", "pulse", "victory", "fade", "goal"] + list(THEMES)
        for name in names:
            for s in (0.0, 1.0, 3.5, 8.0):
                frame = getattr(show, name)(s, 15)
                self.assertEqual(len(frame), 60, name)
                for c in frame:
                    self.assertEqual(len(c), 4, name)
        self.assertEqual(len(show.team(12345.6)), 60)

    def test_league_effects_exist(self):
        for lg in LEAGUES.values():
            for k in list(lg.events) + ["opp_" + k for k in lg.opp_length] + ["win", "loss"]:
                e = lg.effect(k)
                self.assertTrue(hasattr(Show, e.pixels), k)
            for k, _ in lg.test_buttons:
                if k not in BALL:   # (who has the ball isn't a celebration: the engine shows it without one)
                    lg.effect(k)

    def test_classify(self):
        nfl = LEAGUES["nfl"]
        self.assertEqual([nfl.classify(d) for d in (1, 2, 3, 6, 7, 8)], ["pat", "two", "fg", "td", "td", "td"])
        self.assertEqual(LEAGUES["nhl"].classify(1), "goal")


class TestPackets(unittest.TestCase):
    def state(self):
        d = tempfile.mkdtemp()
        return State(Path(d) / "s.json")

    def test_twinkly_v3_fragments(self):
        t = Twinkly({"id": "t", "type": "twinkly", "host": "10.0.0.2"}, self.state())
        t.sock, t.raw, t.n = FakeSock(), b"12345678", 250
        t.send([(1, 2, 3, 4)] * 250)
        self.assertEqual(len(t.sock.sent), 2)   # 1000 bytes -> 900 + 100
        p0, addr = t.sock.sent[0]
        self.assertEqual(addr, ("10.0.0.2", 7777))
        self.assertEqual(p0[:12], b"\x0312345678\x00\x00\x00")
        self.assertEqual(p0[12:16], bytes((4, 1, 2, 3)))   # W R G B
        self.assertEqual(t.sock.sent[1][0][11], 1)


class TestMdns(unittest.TestCase):
    def test_parse_response(self):
        def name(s):
            return b"".join(bytes((len(p),)) + p.encode() for p in s.split(".")) + b"\x00"
        svc = name("_home-assistant._tcp.local")
        ptr_rdata = b"\x07kitchen" + b"\xc0\x0c"   # pointer back to the question name
        a_name = name("kitchen.local")
        pkt = struct.pack(">HHHHHH", 0, 0x8400, 1, 1, 0, 1) + svc + struct.pack(">HH", 12, 1)
        pkt += b"\xc0\x0c" + struct.pack(">HHIH", 12, 1, 120, len(ptr_rdata)) + ptr_rdata
        pkt += a_name + struct.pack(">HHIH", 1, 0x8001, 120, 4) + socket.inet_aton("192.168.9.9")
        recs = discovery.parse_mdns(pkt)
        self.assertIn((12, "_home-assistant._tcp.local", "kitchen._home-assistant._tcp.local"), recs)
        self.assertIn((1, "kitchen.local", "192.168.9.9"), recs)

    def test_query_packet(self):
        q = discovery.mdns_query_packet("_sonos._tcp.local")
        self.assertTrue(q.endswith(b"\x06_sonos\x04_tcp\x05local\x00\x00\x0c\x00\x01"))


class TestConfig(unittest.TestCase):
    def test_roundtrip_and_secrets(self):
        d = Path(tempfile.mkdtemp())
        c = Config(d / "config.json")
        c["devices"].append({"id": "h", "type": "hue", "host": "x", "key": "SECRET"})
        c.apply_preset("cable")
        c.set_delay("nhl", 33.33)
        c2 = Config(d / "config.json")
        self.assertEqual(c2.delay("nhl"), 33.3)
        self.assertEqual(c2.delay("nfl"), 10.0)
        self.assertNotIn("SECRET", str(c2.public()))
        self.assertTrue(c2.public()["devices"][0]["paired"])
        self.assertEqual((d / "config.json").stat().st_mode & 0o777, 0o600)


if __name__ == "__main__":
    unittest.main()
