"""The light map: a simple floor plan per floor, with your lights pinned on it.

Rooms are Home Assistant areas; the web page lays them out on a grid the first time and you move and resize
them from there. Lights are pinned where they are in the room. Kept in config.json under "map":
  {"rooms": {"living_room": {"x": 0, "y": 0, "w": 9, "h": 7}},
   "pins": {"light.sofa": {"x": 3.5, "y": 2.0, "f": "ground_floor"}}}
x / y / w / h are grid units on a W x H plan (one per floor, f = Home Assistant floor id, "" without floors).
The map is also the order lights play in: a dance trades colours between neighbours, left to right.
"""
W, H = 24, 16
MAX_ROOMS, MAX_PINS = 200, 500


def _num(v, lo, hi, default=None):
    try:
        v = float(v)
    except (TypeError, ValueError):
        return default
    return round(max(lo, min(hi, v)), 2) if v == v else default


def _key(k):
    return isinstance(k, str) and 0 < len(k) <= 120


def clean(m):
    """A map from the web page, made safe: known fields only, inside the plan."""
    m = m if isinstance(m, dict) else {}
    rooms, pins = {}, {}
    for k, r in list((m.get("rooms") or {}).items())[:MAX_ROOMS]:
        if not _key(k) or not isinstance(r, dict):
            continue
        w, h = _num(r.get("w"), 1, W, 4), _num(r.get("h"), 1, H, 4)
        rooms[k] = {"x": _num(r.get("x"), 0, W - w, 0), "y": _num(r.get("y"), 0, H - h, 0), "w": w, "h": h}
    for k, p in list((m.get("pins") or {}).items())[:MAX_PINS]:
        if not _key(k) or not isinstance(p, dict):
            continue
        x, y = _num(p.get("x"), 0, W), _num(p.get("y"), 0, H)
        if x is None or y is None:
            continue
        pins[k] = {"x": x, "y": y, "f": str(p.get("f") or "")[:120]}
    return {"rooms": rooms, "pins": pins}


def get(cfg):
    return clean(cfg.get("map"))


def save(cfg, m):
    m = clean(m)
    with cfg.lock:
        cfg.data["map"] = m
        cfg.save()
    return m


def order(cfg):
    """{light: rank} in map order (floor, then left to right, then top to bottom). Unpinned lights: not in it."""
    pins = get(cfg)["pins"]
    ids = sorted(pins, key=lambda i: (pins[i]["f"], pins[i]["x"], pins[i]["y"], i))
    return {i: n for n, i in enumerate(ids)}


def arrange(ids, rank):
    """ids in map order; ones not on the map keep their order, after the rest."""
    return sorted(ids, key=lambda i: rank.get(i, len(rank)))
