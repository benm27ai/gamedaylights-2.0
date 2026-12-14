"""Device types. A device in config.json looks like:

  {"id": "d1", "type": "twinkly", "host": "192.168.x.x", "name": "Tree", "brightness": 1.0}
  {"id": "d4", "type": "preview", "leds": 100}
  {"id": "d7", "type": "homeassistant", "host": "supervisor" | "http://...:8123", "key": "<long-lived token>",
   "lights": {"light.kitchen": "team" | "flash" | one of your roles, "r_..."}}
  {"id": "d8", "type": "sonos", "host": "...", "player": "RINCON_...", "volume": 40}   (a speaker for sounds)

Every light except Twinkly goes through Home Assistant. Twinkly stays a direct driver because pixel
effects stream a frame per LED, which Home Assistant can't carry.

layout (pixel devices): turns = how many times the string winds round (a tree), 1 for a straight strip.
"""
from . import homeassistant, preview, sonos, twinkly

TYPES = {"twinkly": twinkly.Twinkly, "homeassistant": homeassistant.HomeAssistant,
         "preview": preview.Preview, "sonos": sonos.Sonos}
PROBES = {"twinkly": twinkly.probe, "homeassistant": homeassistant.probe, "sonos": sonos.probe}


def build(cfg, state):
    out = []
    for d in cfg["devices"]:
        if d.get("enabled", True) and d.get("type") in TYPES:
            out.append(TYPES[d["type"]](d, state))
    return out
