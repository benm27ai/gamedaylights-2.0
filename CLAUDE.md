# Notes for Claude sessions

- **Versions must always increase in a way HA understands (2.0.0b1 < 2.0.0b2 < 2.0.0).** Bump the version
  on every change you want to install, because HA only offers an update when the version number goes up.
  - Change it in both `gamedaylights/__init__.py` (`__version__`) and `homeassistant/gamedaylights/config.yaml`
    (`version:`), plus the demo's copy in `gamedaylights/web/app/mock.js`. `tests/test_release.py` checks the
    first two match and the format.
  - Test builds are `2.0.0bN`; the release is plain `2.0.0`. No hyphenated suffixes (`-dev`, `-dev.2`,
    `-alpha.4`): Home Assistant's update button doesn't count `2.0.0-dev.2` as newer than `2.0.0-dev`.
  - A push to the test branch in `.github/workflows/docker.yml` publishes `ghcr.io/benm27ai/gamedaylights-2.0:<version>`,
    the image the add-on installs.
- Tests: `python3 -m unittest discover -s tests` (the tests import each other by name, so run them this way).
