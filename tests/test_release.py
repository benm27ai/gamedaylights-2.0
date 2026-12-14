import re
import unittest
from pathlib import Path

from gamedaylights import __version__

ROOT = Path(__file__).resolve().parent.parent


class TestRelease(unittest.TestCase):
    def test_addon_version_matches(self):
        """The Home Assistant add-on pulls the image tagged with its version: keep them in step."""
        cfg = (ROOT / "homeassistant" / "gamedaylights" / "config.yaml").read_text()
        self.assertEqual(re.search(r'^version:\s*"([^"]+)"', cfg, re.M).group(1), __version__)

    def test_version_is_one_home_assistant_can_rank(self):
        """Home Assistant's update button compares versions with AwesomeVersion, which doesn't count 2.0.0-dev.2
        as newer than 2.0.0-dev: a hyphenated test build is never offered. Test builds are 2.0.0bN (2.0.0b1 <
        2.0.0b2 < 2.0.0), the release plain X.Y.Z."""
        self.assertRegex(__version__, r"^\d+\.\d+\.\d+(b\d+)?$")

    def test_only_one_addon_config(self):
        """The Supervisor treats every config.yaml/json in the repo as an add-on."""
        found = [p for p in ROOT.rglob("config.*") if p.suffix in (".yaml", ".yml", ".json")
                 and not any(part.startswith(".") or part in ("rootfs", "data") for part in p.relative_to(ROOT).parts)]
        self.assertEqual([p.relative_to(ROOT).as_posix() for p in found], ["homeassistant/gamedaylights/config.yaml"])


if __name__ == "__main__":
    unittest.main()
