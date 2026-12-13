# GamedayLights 2.0 — Spec v0.3

A personal fork of [roundmango/gamedaylights](https://github.com/roundmango/gamedaylights) (MIT; keep the original LICENSE and credit in the README).

## Keep from the original
- ESPN live scores and per-sport events (TD, FG, goal, run, HR, lead change, win).
- **TV-delay sync** with "Snap!" / "Puck drop!" taps: the core feature, unchanged.
- Lights restored exactly to how they were after the game, even after a restart.
- Runs as a Home Assistant app (sidebar page, ingress, `homeassistant_api`).

## Trim
- Tray/desktop app, Docker packaging, Nanoleaf, WLED, Sync Box, direct Hue/Govee drivers.
- Light control goes through Home Assistant (keep a direct Twinkly driver only if pixel effects need it).

## 1. Light picker (pull straight from Home Assistant)
- Lists every `light.*` (and optionally `switch.*`) from HA with its area, floor, labels and capabilities (color / white only / on-off).
- **Search** by name; **filter** by floor, area, label, capability, on/off, Hue/Govee/Twinkly/etc.
- Bulk select ("all color lights in Living Room"), with a "Selected" tray showing the picks.
- Shows each light's current color/brightness live; tap to "identify" (quick blink).
- Skips HA groups/zones by default (avoids double-driving bulbs), with a toggle to include them.

## 2. Light map
- A simple floor plan per floor: rooms come from HA areas; drag each selected light onto the map.
- The map is the preview: effects play on it in real time, so you can design without the real lights.
- Reuse the room-preview work from Limelight where it fits.

## 3. Light roles and behaviors
- Put lights into **roles** (example: "Accents", "Tree", "TV strip", "Ceiling").
- For each **event × role**, pick a behavior:
  - Smooth pulse (breathe in team colors)
  - Dance (alternating colors / chase across the role, in map order)
  - Flash / strobe (short, capped for comfort)
  - Solid color hold
  - Ignore (role stays as is)
- Settings per behavior: colors (team primary/secondary/custom), speed, brightness, duration.
- Events: TD, FG, safety, goal, run, HR, grand slam, lead change, big run, win, loss, kickoff/game start, halftime.

## 4. Timeline editor (from Limelight)
- Optional "Custom show" behavior: open an event in the Limelight-style timeline editor and lay out what each role/light does second by second.
- Shows can include a Sonos sound (goal horn, team song) synced to the lights.
- Saved shows are reusable across teams/events.

## 5. House rules
- No celebrations while both of you are in bed; skip in Vacation Mode; pause during Limelight shows.
- Per-room "quiet" toggle (example: bedroom off after 10 PM).

## 6. Kitchen tablet
- Game card: live score, clock, TV-delay "Snap!" button, mute-lights toggle.

## Later / maybe
- Fantasy mode (ESPN fantasy league: your players' scores trigger mini celebrations).

## How we build it
- Decision: GamedayLights 2.0 stays a **separate app** from Limelight. Reuse Limelight's timeline editor and room preview code by copying or sharing it, not by merging the apps.
1. Create a new GitHub repo under your account and copy the original code in, keeping LICENSE and attribution.
2. Work in a Claude Code session attached to that repo (and to `limelight`, so the timeline editor can be reused).
3. Build in this order: light picker, then map, then roles/behaviors, then timeline editor, then house rules, then tablet card.
4. Ship it as a Home Assistant app from your repo, like Limelight, and remove the original GamedayLights app once yours works.
