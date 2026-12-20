"""What the lights did: a short history for the Activity page and the Game page.

Each entry is {"id", "t" (unix time), "kind", "text", "detail", ...}. Kinds:
  celebration  a moment played in a game (its show; "test": from a test button)
  test         a test button with no game on
  try          Play on my lights, from the timeline editor
  held         a moment held back by a house rule (everyone's in bed, a Limelight show)
  off          a moment switched off on the Celebrations page (it didn't play)
  game         game day starting (what the lights do), the final
  look         team colours on (or off) for the game
  back         the lights back to how they were (and why)
  ball         who has the ball (football): the lights showing it changed colour
  quiet        a quiet room starting or ending (house rules)
  theme        a between-games theme starting or stopping
  colours      a team's colours changed
  away         vacation mode, a skipped game, lights off for this game
  problem      a light or device that didn't answer
Kept in activity.json beside the config: the newest KEEP entries, so it survives a restart.
"""
import collections
import json
import threading
import time

from .config import data_dir
from .util import log, write_json_private

KEEP = 400


class Activity:
    def __init__(self, path=None, keep=KEEP):
        self.path = path or data_dir() / "activity.json"
        self.lock = threading.RLock()
        self.items = collections.deque(maxlen=keep)
        self.next_id = 1
        self.recent_problems = {}   # text -> when it was last noted (the same problem is noted once in 10 min)
        try:
            with open(self.path) as f:
                for e in json.load(f).get("items") or []:
                    if isinstance(e, dict) and "t" in e and "text" in e:
                        self.items.append(e)
            self.next_id = max((int(e.get("id") or 0) for e in self.items), default=0) + 1
        except FileNotFoundError:
            pass
        except Exception as e:
            log(f"activity: couldn't read {self.path}: {e}")

    def add(self, kind, text, detail="", **extra):
        """Note something the lights did; returns the entry (update() changes it, e.g. a celebration cut short)."""
        if kind == "problem":
            now = time.time()
            if now - self.recent_problems.get(text, 0) < 600:
                return None
            self.recent_problems[text] = now
        with self.lock:
            e = {"id": self.next_id, "t": round(time.time(), 1), "kind": kind, "text": text, "detail": detail or ""}
            e.update({k: v for k, v in extra.items() if v is not None})
            self.next_id += 1
            self.items.append(e)
            self.save()
            return e

    def update(self, entry, **kw):
        """Change an entry (the one add() returned, or a copy from list()): matched by its id."""
        if not entry:
            return
        with self.lock:
            for e in self.items:
                if e.get("id") == entry.get("id"):
                    e.update(kw)
                    break
            entry.update(kw)
            self.save()

    def list(self, limit=None, after=0):
        """Newest first. after: only entries with a higher id."""
        with self.lock:
            out = [dict(e) for e in reversed(self.items) if int(e.get("id") or 0) > after]
        return out[:limit] if limit else out

    def clear(self):
        with self.lock:
            self.items.clear()
            self.save()

    def save(self):
        with self.lock:
            try:
                write_json_private(self.path, {"items": list(self.items)})
            except Exception as e:
                log(f"activity: couldn't save {self.path}: {e}")
