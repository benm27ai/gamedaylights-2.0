"""The activity log: what the lights did (activity.py)."""
import tempfile
import unittest
from pathlib import Path
from unittest import mock

from gamedaylights import activity


class TestActivity(unittest.TestCase):
    def setUp(self):
        self.path = Path(tempfile.mkdtemp()) / "activity.json"

    def test_newest_first_and_after(self):
        a = activity.Activity(self.path)
        first = a.add("celebration", "Touchdown", "Classic \u00b7 12 s", score="SEA 7\u20130 DAL", test=None)
        a.add("held", "Field goal held back", "House rules: Everyone\u2019s in bed")
        a.add("back", "Lights back to how they were", "The game\u2019s over")
        self.assertEqual([e["text"] for e in a.list()][0], "Lights back to how they were")
        self.assertEqual(len(a.list(2)), 2)
        self.assertEqual([e["kind"] for e in a.list(after=first["id"])], ["back", "held"])
        self.assertEqual(first["score"], "SEA 7\u20130 DAL")
        self.assertNotIn("test", first)   # (extras that are None aren't kept)

    def test_kept_across_a_restart_and_trimmed(self):
        a = activity.Activity(self.path, keep=3)
        for i in range(5):
            a.add("ball", f"Ball {i}")
        a.update(a.list()[0], detail="cut short", cut=True)
        b = activity.Activity(self.path, keep=3)
        self.assertEqual([e["text"] for e in b.list()], ["Ball 4", "Ball 3", "Ball 2"])
        self.assertTrue(b.list()[0]["cut"])
        self.assertEqual(b.add("ball", "Ball 5")["id"], 6)   # ids carry on
        b.clear()
        self.assertEqual(activity.Activity(self.path).list(), [])

    def test_the_same_problem_once_in_ten_minutes(self):
        a = activity.Activity(self.path)
        with mock.patch("time.time", return_value=1000.0):
            self.assertIsNotNone(a.add("problem", "Tree didn't answer"))
            self.assertIsNone(a.add("problem", "Tree didn't answer"))
            self.assertIsNotNone(a.add("problem", "Porch didn't answer"))
        with mock.patch("time.time", return_value=1700.0):
            self.assertIsNotNone(a.add("problem", "Tree didn't answer"))
        self.assertEqual(len(a.list()), 3)

    def test_a_broken_file_starts_empty(self):
        self.path.write_text("{not json")
        self.assertEqual(activity.Activity(self.path).list(), [])


if __name__ == "__main__":
    unittest.main()
