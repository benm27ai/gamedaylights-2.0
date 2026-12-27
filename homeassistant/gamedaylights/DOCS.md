# GamedayLights

Your lights celebrate when your team scores, at the moment you see it on your TV.

## Setup

1. Start the add-on and open **Game-day lights** in the sidebar. Inside the add-on, Home Assistant is
   connected already: there's no token to paste.
2. Follow the five setup steps:
   - **Lights:** search or filter Home Assistant's lights by floor, room, label, brand or what they can
     do, and tick them, or a whole room at once. Colour lights show **team colours**; any light (or
     switch) can **flash on scores**. Blink one to find it.
   - **Teams:** pick your teams from any league ESPN covers. The top of the list wins when two play at once.
   - **Your TV:** antenna, cable, a live TV app or streaming sets a starting delay.
3. On your phone, open `http://<your Home Assistant address>:8471` (for example
   `http://homeassistant.local:8471`). During a game, tap **Snap!** / **Puck drop!** / **Basket!** on the
   Game page when you see it on TV: that sets the delay to the second.

The add-on uses the host network so it can find Twinkly lights and stream to them. It serves its own page
on port **8471**; make sure nothing else on the host uses that port.

Picking a light on the **Lights** page only lets GamedayLights use it: it never changes the light, even
during a game (a light picked mid-game joins in from the next one). What each light does is set on the
**Celebrations** page. Under its **Lights** tab, each picked light has a **role**. **Team colours** and
**Flash on scores** are built in; the **Roles** button adds your own, like Tree or TV strip, and each one
gets its own lane on the
Celebrations timeline. Each light has a row there too, so one lamp can do something different, and the
**Chase** and **Sparkle** blocks move from light to light in the order they sit on your map. A block's
colour can be **Current** (each light as it was when the celebration began), and each celebration sets
how long the lights take to fade back at the end. **Play on my lights** puts every light back exactly as it
was just before, during a game too, and the preview plays along with it. Drag a row by its name to put the
rows in the order you like (on a phone, press and hold it first). **Between blocks: Off** makes a light go dark wherever
its row has no block, so light can hop from lamp to lamp; a row with no blocks at all leaves its light
alone. Select several blocks with Shift-click or by dragging a box round them (on a phone, turn on
**Select**), across rows, and drag them together: in time, or up and down onto other rows (moved or copied,
as you choose above the timeline). Pinch, or Ctrl/⌘ + scroll, to zoom the timeline. **Duplicate**, on any
celebration in the Library or in the editor, starts a new one as a copy of it.

**Who has the ball** (football) shows your colours while your team has the ball and the other team's while
they do: tick the lights that show it in the row at the top of the Celebrations page's Football tab.

The **Celebrations** page is where you set what the lights do, sport by sport: a tab for each sport you
follow, then **Lights** and the **Library**. Whatever you set on a sport's tab goes for every team you
follow in it. The tab has a switch of its own (off, the lights do nothing in that sport's games), then
**The game** (team colours during the game, kickoff, flags, who has the ball), **Your team**, **Their
team** (each kind of score of theirs has its own celebration, lights and switch, with one switch for their
scores in the whole sport) and **The result** (the win, full or short, and the loss). Each moment has a
switch: off, nothing plays for it and the lights carry on as they were, and its **Lights** button picks
which lights join in.
**Team colours during the game**, the first row of each sport's tab, is the game-long look: on,
team-colour lights wear your team's colours from an hour before the start to the end; off, every light
stays as it is until a celebration plays. So football can be colours all game while hockey only lights up
for goals and the win.

When two of your games are on at once, the lights follow the team higher on the **Teams** page. The **Game**
page lists your other games on now: **Switch the lights** moves the lights to one of them. When a game ends,
the lights move to your next game that's on by themselves, as soon as its win (or loss) has played.

The **Activity** page (in the sidebar; on a phone, **All activity** at the bottom of the Game page) is a log
of what the lights did: each celebration and what set it off, test buttons and **Play on my lights**, team
colours on and off, the lights going back to how they were, and anything a house rule held back or that's
switched off. After a celebration each light is checked once it has faded back, and sent it again if it
missed it (a busy Zigbee network can lose a command): Activity says when a light needed telling twice, and
shows a problem if one still didn't go back.

The **Teams** page is who you follow, in what order (when two play at once, the higher one wins), how you
watch each one (its TV delay) and, if you have more than one device, which of them its games use. Each team
shows its two colours as your lights wear them: **Change** picks another for either one (or swaps them), for
when two teams look alike on your lights. The **Game** page shows both teams of this game side by side and says
when they look alike; **Team colours** there changes either one, the opponent's too.

Football teams get a short, calm celebration on each of their first downs (**Chains**). Change it on the
Celebrations page, or switch first downs off there.

Groups are hidden in the light picker by default, so no bulb is driven twice (once on its own and once
through a group); turn on **Groups** to pick them. Switches (a plug with a goal lamp on it, say) are
hidden until you turn on **Switches**. Light commands go through Home Assistant and its radios (Zigbee,
Z-Wave, Matter, Wi-Fi), so these lights get team colours and flashes rather than animations.

Settings are stored in the add-on's private data folder and are included in Home Assistant backups.

The lights GamedayLights controls should not be changed by Home Assistant automations during a game:
GamedayLights saves each light's state before the game and puts it back afterwards.

## House rules

The **House rules** page holds the lights back when they'd be unwelcome:

- **Bedtime:** pick your bed or sleep sensors (a bed sensor, a "goodnight" helper, a sleep-mode switch).
  Once everyone's in bed (or anyone, if you choose), scores don't set off celebrations or sounds.
- **Vacation mode:** turn it on for a while, or follow a switch, helper or alarm panel (armed for
  vacation) that your own vacation routine already sets.
- **Limelight shows:** while a Limelight show plays, scores don't interrupt it.
- **Quiet rooms:** quiet hours for any area, such as the bedroom from 10 PM to 7 AM. Its lights sit games
  out; quiet hours use Home Assistant's clock.

## Sounds and music

**Sounds** (off until you turn them on in Settings › Sounds): speakers in Home Assistant (Sonos, Google
Cast, HomePod, Echo ...) play a goal horn or your team's own song with the lights.

**Music visualizer:** between games, **Dance to music** on the Game page listens through your phone's
microphone; open the page over https for that (browsers only allow the microphone on secure pages). The
AirPlay version needs a separate AirPlay receiver; see the
[music guide](https://github.com/benm27ai/gamedaylights-2.0/blob/main/docs/music.md).

## More

See the [project page](https://github.com/benm27ai/gamedaylights-2.0) and
[how it works](https://github.com/benm27ai/gamedaylights-2.0/blob/main/docs/how-it-works.md).
