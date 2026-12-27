# Changelog

Docker tags for each version are on the [releases page](https://github.com/benm27ai/gamedaylights-2.0/releases).

## 2.0.0 (in progress): Home Assistant at the centre, and a new interface

GamedayLights 2.0 is a fork of [roundmango/gamedaylights](https://github.com/roundmango/gamedaylights).
Versions before 2.0 are the original project's.

- **Test builds are now numbered 2.0.0b3, 2.0.0b4 and so on; the release will be 2.0.0.** Home
  Assistant's update button didn't count the earlier hyphenated builds (2.0.0-dev.2, 2.0.0-dev.3) as newer
  than 2.0.0-dev, so it showed "Up-to-date". 2.0.0b3 is newer than every earlier test build, and has
  everything from them.
- **A new interface, built from scratch:**
  - A sidebar on computers, an icon rail on tablets and a tab bar on phones.
  - The interface takes on the colour of the team that's playing.
  - A broadcast-style scoreboard on the Game page.
  - New type (Archivo and JetBrains Mono, served with the app), a new icon set and a new logo.
- **Light picker for Home Assistant:**
  - Search, and filter by floor, room, label, brand, what a light can do (colour, white, on/off), what's
    on now and what's picked.
  - Pick a whole room at once, and see your picks in a tray beside the list.
  - Each light shows its colour live. **Blink** finds one in the house.
  - Groups are hidden by default, so no bulb is driven twice; a toggle shows them.
  - Switches are optional: a plug with a goal lamp on it can flash on scores.
  - Picks save as you go.
- **Smooth celebrations on Home Assistant lights** (2.0.0b3): the hard colour cuts every 0.6 s are
  gone. Each moment plays a celebration made of blocks that fade on the bulb itself (glow, breathe,
  dance, fade, flash, dark), with commands at least 0.3 s apart and flashes capped at about one a second.
  New defaults: Swell for big scores, Glow for smaller ones, Nod for extra points, Sunrise for kickoff,
  Flag wave, Victory (repeats through the win) and Fade out. Classic keeps the old style, slowed down.
- **Celebrations page and timeline editor** (2.0.0b3): choose the celebration for each moment, try it
  on your lights, or make your own on a Limelight-style timeline: a lane per light role, blocks you drag
  and stretch, colours from the team (or any colour), a live preview of your lights, undo, and
  **Play on my lights**.
- **Light map** (2.0.0b3): **Lights › Map** shows a floor plan for each floor. Rooms come from your Home
  Assistant areas and are laid out for you; drag them into place, drag a corner to resize, and drag each
  light to where it is. The map shows what every light is doing now, and plays any celebration in the
  page. Lights play in map order, so neighbours alternate in the team look and a dance moves from one
  light to the next.
- **Choose the lights for each moment** (2.0.0b3): on the Celebrations page every moment has its own
  set of lights, so a penalty flag can light just the basement while a touchdown lights the whole house.
  Tap lights on the map or tick them room by room. A light that sits a moment out keeps doing what it was
  doing. Twinkly lights can sit out too.
- **House rules** (2.0.0b3): a new page for when the lights hold back.
  - **Bedtime:** pick bed or sleep sensors from Home Assistant (a bed sensor, a "goodnight" helper, a
    sleep-mode switch). Once everyone's in bed (or anyone, if you choose), scores don't set off
    celebrations or sounds; team colours stay as they are.
  - **Vacation mode:** turn it on for a day, three days, a week or until you turn it off, or follow a
    Home Assistant switch or helper, or an alarm panel armed for vacation. No game lights and no themes
    until it's off.
  - **Limelight shows:** while a [Limelight](https://github.com/benm27ai/limelight) show plays,
    scores don't interrupt it. A game that starts mid-show takes the lights when the show ends.
  - **Quiet rooms:** give any room quiet hours (the bedroom from 10 PM, say) or make it quiet all day.
    Its lights sit games out and go back to how they were; when quiet time ends mid-game they come back
    in team colours. Quiet rooms are hatched on the light map.
  - The Game page says when a rule is holding the lights back, and when it last did. The test buttons
    always play.
- **Play on my lights really puts your lights back, even during a game** (2.0.0b17):
  - In a game with team colours on, trying a celebration out used to end in team colours at full brightness,
    even if you had dimmed the room. Now each light goes back to how it was just before you pressed the
    button: dimmed, off, or in team colours. The test buttons do the same. A real score still ends in team
    colours, and the end of the game still goes back to how the lights were before it.
  - It starts from how the lights are, without a stop in team colours first, and the preview plays along.
  - Stopping it half way, or a celebration that stays as it ends, goes back too.
- **Put the timeline's rows in your own order** (2.0.0b17): drag a row by its name, a light within its group
  or a whole group with its lights (on a touch screen, press and hold the name first; with the keyboard, the
  handle takes the up and down arrows). The order is the same in every celebration, and **Reset rows** puts
  the usual one back. It only changes how the timeline looks: a dance or a chase still goes through your
  lights in map order.
- **Lights left as they are really go back after a celebration** (2.0.0b16):
  - RGBW lights in their white mode (many kitchen and ceiling lights) went back to the right brightness but
    stayed in the celebration's colour. They now go back to white.
  - Every light that goes back to how it was (left as they are, team lights, quiet rooms, the end of a
    game) is checked once its fade back has ended. If Home Assistant still shows it differently, it's sent
    again, the colour and the brightness one at a time, up to three times. That covers commands lost on a
    busy Zigbee network just after a celebration went to every light, and bulbs that drop the colour when
    it fades together with the brightness.
  - One miss no longer carries on: the next celebration saves the light as it should be, not as it was
    left half way.
  - A light you switch off, or that the next celebration takes, during the check is left alone.
  - **Activity** says when a light needed telling twice ("Kitchen pendant back to how it was"), and shows
    a problem if one still didn't go back after three tries.
- **Two games at once: switch, or let the lights move on** (2.0.0b15):
  - When a game ends, the lights move to the next of your games that's on as soon as its result has played.
    Before, after a win they stayed in the winner's colours for a couple of hours and ignored your other
    games (so when the Titans won and the Ravens were in overtime, the Ravens never got the lights).
  - The **Game** page lists your other games on now, with the score and clock. **Switch the lights** moves
    the lights to one, straight from one team's colours to the other's. The game you left stays in the list,
    to switch back.
- **Activity: what the lights did** (2.0.0b15):
  - A new **Activity** page (in the sidebar; on a phone, **All activity** on the Game page): each
    celebration and the moment that set it off, with the celebration, how long it played, how many lights
    sat it out and the score; test buttons and **Play on my lights**; team colours going on and off; the
    lights going back to how they were, and why; who has the ball; quiet rooms; themes; team colours
    changed; vacation mode, skipped games and **Lights off for this game**; and a light that didn't answer.
  - Anything that didn't play says why: held back by a house rule (everyone's in bed, a Limelight show) or
    switched off on the Celebrations page. A celebration cut short says so.
  - By day, newest first, with filters (Celebrations, Held back, The lights). The Game page shows the latest
    few under **What the lights did**. The last 400 are kept, across restarts; **Clear** empties it.
- **Team colours you can see and change** (2.0.0b14):
  - Each team on the **Teams** page shows its two colours as your lights wear them (primary and secondary,
    every other light). **Change** picks another for either one, from colours that read well on lights or
    any colour you like. You can also swap the two, or go back to the team's own.
  - The **Game** page shows both teams of this game (or the next one) side by side, in their colours on your
    lights, and says when they look alike (two blues, red and orange-red, orange and gold). **Team colours**
    there changes either team's, opponents included.
  - Your choice is used everywhere the team's colours are: the team look, celebrations, who has the ball,
    their scores, the Twinkly tree and the previews. Changed during a game, the lights take the new colours
    straight away.
  - Lights show colours at full brightness, so a dark shade comes out brighter. One too dark to show (the
    lights would just look off) isn't taken.
- **"Back to how they were" now means it, on your lights and in the preview** (2.0.0b13):
  - **Play on my lights** (with no game on, or in a game with team colours off), the test buttons with no
    game on, and celebrations in a game with team colours off take the lights for that one celebration. As
    it ends, every light now fades straight back to exactly how it was, over the celebration's **Fade back
    over** time. Before, team lights faded to team colours first and then jumped back over 1 s.
    A light that was off fades out.
  - In a game with team colours on, team lights still blend back to team colours, as before.
  - The editor's preview plays along with **Play on my lights**: it starts when your lights do (the button
    says **Getting ready…** while they go into team colours), and ends with each light back as it was
    (lights left as they are join in only if they're on, as for real). If a game's on with team colours, it
    says so and ends in team colours. The **Preview** button still shows a celebration in a game.
- **Select several blocks and move them together; duplicate a celebration** (2.0.0b12):
  - **Select several blocks on the timeline, across rows:** Shift-click them (Ctrl or ⌘ too), or drag a box
    round them on empty timeline. On a phone or tablet, turn on **Select** above the timeline, then tap
    them or draw the box with your finger. Ctrl/⌘+A selects them all.
  - **Drag any of them and they all move:** left or right in time, or up and down onto other rows, keeping
    their places relative to each other. Dragged straight up or down, they keep their timing.
  - **Move or copy onto another row:** a new switch above the timeline sets which one dragging does; Alt
    (Option on a Mac) does the other while you drag. Dragging onto another row now **moves** blocks by
    default; before, it copied them (and there was no way to move them on a phone).
  - With several selected, the side panel shows where they are and gives them all one effect or colour; the
    arrow keys nudge them, or move them a row up or down; Delete removes them.
  - **Duplicate a celebration** to start a new one from it: on each card in the Library, and in the editor's
    settings (with any changes you haven't saved; the original stays as it was).
- **Celebrations are set sport by sport, all in one place** (2.0.0b11):
  - **The Teams page no longer has celebration settings.** It's who you follow, in what order, how you
    watch each team and which lights its games use. "On game day", "Win celebration" and the Every game
    panel are gone; a line per sport links to its tab on the Celebrations page instead.
  - **Each sport's tab has a switch of its own.** Off, the lights do nothing in that sport's games (the
    Game page still follows the score), and the tab shows "Off".
  - **Team colours during the game** is now the first row of each sport's tab, so football can wear the
    colours all game while hockey leaves the lights alone until something happens.
  - **One switch for their scores, for the whole sport**, at the top of Their team. It replaces the switch
    for each of your teams.
  - **The result** is a new part of each sport's tab: the win (with Full, 2 min or Short, 10 s) and the
    loss. Each sport has its own, so the Every game tab is gone.
  - Your settings move over: a team set to "Just the win" makes its sport leave the lights alone during the
    game with only the win on (if all your teams in that sport were set that way); their scores stay on for
    a sport if they were on for any of its teams; a short win stays short; and the celebration and lights
    you chose for the win and the loss carry over to every sport.
- **Your team and their team, each with their own celebrations** (2.0.0b10):
  - Each sport's tab on the Celebrations page now has three parts: **The game** (the kickoff, flags and, in
    football, who has the ball), **Your team** (each kind of score, first downs) and **Their team**.
  - **Their scores are no longer one shared "Their score" moment.** Their touchdown, field goal, extra point
    and two-point each have their own celebration, lights and switch, as do their goal (hockey, soccer),
    their run, home run and grand slam (baseball) and their lead, run and buzzer-beater (basketball). By
    default a big one of theirs gets Glow and the rest Nod, in their colours. Whatever you had chosen for
    "Their score" carries over to each of them.
  - **Choose whose games their scores play in.** Their team has a switch for each of your teams in that
    sport: with the Titans and Bills both followed, their scores can play in Titans games and not in Bills
    games. This replaces the one "Their scores too" setting on the Teams page; until you choose, each team
    follows what that setting was.
  - **Who has the ball** is a row at the top of the Football tab: tick the lights that show it (no roles to
    set up) and switch it on or off. Off, those lights stay in your team's colours. Try shows their ball for
    a few seconds.
  - **Which lights join in** reads in words on every moment ("All lights", "5 of 18", "None"), so it's
    clear a moment can use just some of your lights.
- **Picking a light never changes it; what each light does is set on the Celebrations page** (2.0.0b9):
  - The **Lights** page only picks which lights GamedayLights may use. The role menus and the Roles button
    moved to a new **Lights** tab on the Celebrations page ("Who does what"), with each role's lights and a
    menu on each light to move it. A new pick starts in Team colours (colour lights) or Flash on scores.
  - **Picking or unpicking a light during a game no longer makes every light blink.** Before, each change
    put all your lights back to how they were and then into team colours again, and a light you had just
    ticked changed colour straight away. Now the lights still in the team look aren't touched, an unpicked
    light goes back to how it was, and a newly picked light waits for the next game. Twinkly lights carry on
    untouched too.
  - **During the game**, a new switch at the top of Celebrations > Every game: on (as before), team-colour
    lights wear your team's colours from an hour before the start to the end; off, every light stays as it
    is during the game, and a celebration takes the lights only while it plays. The Game page and sidebar say
    "As they are" when it's off.
- **A tidier Celebrations page, with an on/off switch for every moment** (2.0.0b8):
  - **A tab for each sport** you follow (Football, Hockey, Soccer ...), then **Every game** (win, loss)
    and the **Library** of celebrations. The page opens on the tab you last used.
  - **Switch a moment off** and nothing plays for it: the lights carry on as they were. Their score, first
    downs and flags still follow their switches on the Teams page too, so the two always agree.
  - Each moment is one clean row: its switch, what plays (with a small preview of it), which lights join
    in, a pencil to open it on the timeline, and Try.
  - The Library lists your own celebrations first, with a card to start a new one, then the built-in
    ones. A card shows which moments use it.
- **Lights off between blocks, a timeline you can zoom, drag to copy, and who has the ball** (2.0.0b7):
  - **Between blocks**, a new setting for each celebration: **Off** (a light is lit only while a block is
    on its row, like a stage show, so light can hop from one pendant to the next), **Hold the look** (as
    before: a light keeps the last block's look until its next one) or **As they were**. A row with no
    blocks at all leaves its lights alone either way. New celebrations start with Off; built-in and saved
    ones keep Hold the look.
  - **Leave a light out** of a celebration from its row on the timeline (the crossed-out eye): it stays as
    it is. The link button brings it back.
  - **Zoom**: pinch on a trackpad or a touch screen, Ctrl/⌘ + scroll, the − and + in the timeline's corner,
    or the + and − keys (0 fits it all again). The moment under your fingers stays put, the row names stay
    on screen while the lanes scroll, blocks snap to 0.05 s when you're in close, and grid lines run down
    the lanes. A tip shows a block's times while you drag it.
  - **Drag a block onto another row** to copy it there, or hold Alt (Option on a Mac) to move it. It goes
    exactly where you drop it, over what's there (blocks it overlaps are cut back). A light or role that
    was following its role gets blocks of its own first. Escape cancels a drag; Undo takes a drop back.
  - **Who has the ball** (football): a new kind of light role. Its lights show your team's colours while
    your team has the ball and the other team's while they do, timed to your TV like a score. Make one on
    **Lights › Roles** and put a light in it. In a celebration it plays like a team-colour role. The Game
    page marks who has the ball and shows the down and distance; **Our ball** and **Their ball** test
    buttons try it.
  - A sheet (like Roles) now closes when you go to another page, Back included.
- **First downs, a "Current" colour, and a slow fade back** (2.0.0b6):
  - **First downs** (NFL and college football): a short, calm celebration each time your team moves the
    chains, read from ESPN's down and distance. It starts with **Chains**, a new built-in: the room dims
    softly, one light runs across it, and everything goes back as it was. Pick another for the **First
    down** moment on the Celebrations page, or turn first downs off in **Teams > Every game**. Penalties
    that keep the same set of downs, new drives and turnovers don't count. There's a test button for it on
    the Game page.
  - **Current**, a new colour for any block: each light as it was when the celebration began, with its own
    brightness (blue at 40% stays blue at 40%). A fade can start from how the lights are, and a chase or
    a sparkle can leave each light as it found it (new Chase and Sparkle blocks start that way). Team
    lights' "current" is the team look.
  - **Fade back over**: each celebration sets how long the lights take to go back to how they were at the
    end, from at once to 30 seconds. "When it ends" now reads **Back to how they were**, and the preview
    plays through the fade.
- **A row for every light on the timeline, and motion through the room** (2.0.0b5): under each role's
  row the editor now has a row per light, in map order, with a fold to hide them. A light plays its role's
  blocks (shown faintly, as that light sees them) until you give it **Own blocks**. Two new blocks move
  through the room: **Chase** sends a light from one light to the next in map order (forwards, backwards
  or back and forth) and **Sparkle** lights them one at a time all over the house. New built-in
  celebrations use them: **Lap of honour** and **Twinkle**. Clicking a lane picks where **Add** puts the
  next block. Fixed: the **Own lane** button sometimes missed a click.
- **Light roles of your own** (2.0.0b4): put lights into roles like Tree, TV strip or Ceiling, from the
  role menu on each light or the **Roles** sheet on the Lights page (up to eight). Each role is either
  team colours all game or left as it is. On the timeline every role has its own lane: a role plays the
  Team colours or Flash lane until you give it one of its own, and an empty lane of its own leaves those
  lights as they are. Delete a role and its lights go back to Team colours or Flash on scores. The Game
  page counts lights by role.
- **Flash on scores works on any light:** colour lights follow the celebration's flash lane, white-only
  lights follow its brightness, and on/off lights and switches switch with it.
- **Teams page:**
  - Reorder your teams, and change each team's settings in place.
  - A logo grid for each league, with search.
- **Settings in one page:**
  - TV delay, game-day timing, sounds and speakers.
  - Connections: Home Assistant (a token outside the add-on), Twinkly found on the network or added by
    address, and the on-screen preview.
- **First-run setup in five steps,** with a picture of how the TV delay works.
- **Demo mode:** add `?demo` to the address to try the interface with a made-up house and a live game,
  with no lights or Home Assistant.
- **Removed:**
  - The direct drivers for Philips Hue, Govee, Nanoleaf, WLED and the Hue Sync Box. Use their Home
    Assistant integrations instead.
  - The Windows and Mac tray app, and the compose file.
  - Hue-only extras went with the Hue driver: theme colours on Hue lights, Hue lights joining the music,
    and the TV backlight role.
  - Twinkly stays a direct driver, for pixel-by-pixel effects.

## 0.6.0: Music visualizer, sounds, and more Hue

- **Music visualizer** between games ([music guide](https://github.com/roundmango/gamedaylights/blob/main/docs/music.md)):
  - **From AirPlay:** run the free shairport-sync receiver next to GamedayLights (the compose file has it
    as an option) and it shows up as a speaker called "Tree". Play to it along with your real speakers and
    the tree follows the actual song, in step.
  - **Colours from the album cover:** each song's cover sets the colours, and the game page shows what's
    playing.
  - **From your phone's microphone:** **Dance to music** on the game page (over https), for TV audio or
    anything else you can hear.
  - **Eight styles:** Glow and Colour waves (smooth), Spectrum, Level meter, Beat rings, Glitter, Rainbow
    swirl, and Your look, dancing.
  - **Hue lights join in:** team lights, or team lights plus the flash-on-score lights that are on. They
    fade slowly to the music's colours, and go back to how they were when it stops.
- **Sounds** (off by default; Settings › Sounds):
  - Sonos speakers play a sound with each effect, over whatever's on: a goal horn, whistle, fanfare,
    crowd and more (built in), or your own uploads.
  - Pick sounds per team: your team's own touchdown song, for example.
  - Speakers in Home Assistant (Google Cast, HomePod, Echo and more) work too, playing over the TV where
    they support it.
- **Hue:**
  - Team lights can **match the tree's theme** between games. Each theme has a Hue look, with Festavia
    colours scattered bulb by bulb.
  - A **TV backlight** role for a lightstrip behind the TV: the full celebration on scores. If a
    **Hue Sync Box** is syncing it, the box pauses syncing for the celebration and then carries on (big
    scores and wins, or every score).
  - A **brightness slider** caps how bright games, scores and the music make Hue lights.
- **Football:** optional penalty-flag (yellow) and coach's-challenge (red) effects.

## 0.5.0: New logo and a nicer game page

- **New logo**: lights draped over a TV that's celebrating. Used for the browser tab, the page header,
  the desktop apps' icons and the Home Assistant add-on.
- **Add to your home screen**: the page has a proper icon and opens full screen, like an app
  (iPhone: Share, Add to Home Screen).
- **Restyled game page**: a scoreboard card with both teams' logos and the score, a big Snap! button,
  "I saw the score" next to a compact delay control, and the clock slider tucked under
  "Fine-tune with the game clock". Warm amber buttons.
- A gear icon opens Settings; an X closes it.

## 0.4.2: Smooth fades

- Lights **fade back** after an effect, a style preview or a device test, instead of jumping straight
  back to team colours or the theme. Theme shuffle and the theme demo fade from one style to the next.
- Starting a game while a theme is on no longer flashes the tree back to its own mode for a moment.
- Hue and Home Assistant lights blend back to team colours more slowly after an effect.

## 0.4.1: WNBA, more soccer, pause when you're away, settings page

- **More soccer:** Eredivisie, Primeira Liga, Scottish Premiership, Belgian Pro League, Süper Lig,
  Championship, Liga MX, Brasileirão, Argentina's Liga Profesional, Europa League, Conference League, and
  cups (FA Cup, Carabao Cup, Copa del Rey, DFB-Pokal, U.S. Open Cup).
- **WNBA**, with the same basketball rules as the NBA: lead changes, big runs and buzzer-beaters, not every
  basket.
- **Skip a game or pause everything** from the phone page, for when you're away or not watching: skip the
  next game, or pause for 1 day, 3 days, a week, or until you turn it back on. While paused, the app
  leaves every light alone, themes included.
- Once set up, the setup page becomes **Settings**: tabs for Lights, Teams, TV delay and More, and one
  **Done** button. "Change teams" goes straight to your teams.
- Stopping the app (Docker, the Home Assistant add-on, Ctrl-C) now puts every light back before it exits.
- Test buttons no longer make the tree blink back to its own mode for a second while a theme is on.

## 0.4.0: Home Assistant lights

- **Any light Home Assistant controls** can now celebrate: Zigbee (ZHA or Zigbee2MQTT), Z-Wave, Matter,
  LIFX and anything else with a light entity. No Hue bridge needed.
  - **In the add-on** it's found automatically and needs no token: add **Home Assistant (this one)** in
    the lights step. After updating, the add-on asks for Home Assistant API access; that's what lets it
    control your lights.
  - **Docker, desktop apps, Python:** it's found on your network (or add `homeassistant.local:8123`);
    paste a long-lived access token from your Home Assistant profile.
- Each light gets a role, grouped by area: **Team colours** or **Flash on scores**. **Blink** shows which
  light is which.
- Lights go back exactly how they were afterwards: on/off, brightness and colour in their own colour mode.
- Commands go through Home Assistant and the Zigbee/Z-Wave radio, so these lights get colour swaps and
  flashes, not animations.

## 0.3.0: Per-team settings, international soccer

Ideas from the first users.

- **Per-team settings** (in setup, under each team):
  - **Whole game or wins only.** A wins-only team leaves your lights or theme alone during the game and
    just celebrates if they win.
  - **Full or 10-second** win celebration.
  - **Which lights** each team uses.
  - **How you watch them:** each team can have its own TV delay (antenna for one, a stream for another).
    Calibration taps tune the delay of the team that's playing.
- **International soccer:** men's and women's World Cups and qualifying (Concacaf, UEFA, CONMEBOL), Euros
  and Women's Euros, Copa América, Gold Cup and W Gold Cup, Concacaf and UEFA Nations Leagues, Olympics,
  friendlies. Also **NWSL**.
- **Penalty-shootout wins** count as wins.
- Tip: for your lights to go back to how they were between games, pick no theme.

## 0.2.0: More leagues, more lights, more ways to run it

- **Leagues:** college football (FBS, with team search); NBA (lead changes, 8-0 runs and buzzer-beaters,
  not every basket); MLB (runs, home runs, grand slams); soccer (Premier League, MLS, LaLiga, Bundesliga,
  Serie A, Ligue 1, Champions League).
- Each sport has its own calibration tap: **Snap!**, **Puck drop!**, **Basket!**, **Pitch!** or **Kick-off!**
- **Lights:** Nanoleaf (per-panel effects) and Govee (LAN Control).
- **Home Assistant add-on**, and **Windows and Mac tray apps**.
- Docker images for amd64, arm64 and armv7.

## 0.1.0: First release

- Lights: Twinkly, WLED, Philips Hue (team-colour and flash-on-score roles, gradients), on-screen
  virtual tree.
- Leagues: NFL, NHL.
- Effects timed to your TV: pick how you watch, then tap during a game to calibrate to the second.
- Phone setup with network discovery and Hue pairing. Every light is restored exactly after the game.
