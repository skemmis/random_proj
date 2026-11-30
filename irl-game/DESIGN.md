# SKELETON CREW — design doc

*Working title. An in‑person social deduction game played across a large house,
built on a reusable platform for escape rooms and other party games.*

Status: **draft for discussion**. Nothing here is built yet.

---

## 1. The pitch

Four to ten people are the crew of a failing deep‑space vessel. The house is the
ship. Ten rooms become ten ship sections, each with a job that needs doing:
reroute power, recalibrate the nav computer, carry a coolant canister from one
deck to another. Audio calls out alarms and emergencies over the whole ship. A
big screen in the main room is the bridge: it shows how close the crew is to
getting home, which systems are failing, and grainy camera feeds from around
the ship.

One or two of the crew are **Infiltrators**. They look busy, they sabotage
systems, and they quietly take people out. The crew wins by finishing the
repairs or by voting the Infiltrators off the ship. The Infiltrators win by
thinning the crew or letting a critical system fail.

The genre is familiar (hidden traitor, real‑time tasks, emergency meetings), but
the names, art, rooms and rules here are our own.

## 2. Design principles

1. **Heads up, not heads down.** No phones and no per‑player screens. Players
   should be looking at each other and running through hallways. Screens live
   in rooms, not in hands.
2. **Social rules first, technology second.** Anything people can referee
   themselves (kills, bodies, reporting, voting) stays social. The system only
   handles what people can't: shared progress, timers, sabotages and
   atmosphere.
3. **One source of truth.** A single game server owns the state. Every other
   device is a dumb client that sends events and renders what it's told.
4. **Generic platform, specific rulesets.** The server knows about *devices*
   and *events*. The game rules are a plug‑in. Escape rooms and other party
   games are different plug‑ins on the same hardware.
5. **Use what's in the closet.** Old laptops, tablets, webcams and speakers
   first. Buy only what the game can't work without.
6. **Fail soft.** If a station's Wi‑Fi drops, the game keeps going. A game
   master (GM) can always override anything from a control panel.

## 3. How a round plays

| Phase | What happens | What the system does |
|---|---|---|
| **Muster** | Everyone gathers at the bridge. Roles are dealt with sealed physical cards. Each player takes a printed task card listing 4–6 stations. | GM presses *Start*. Bridge screen shows the mission briefing; audio plays the launch sequence. |
| **Shift** | Players scatter and do tasks. Infiltrators fake tasks, sabotage, and tag victims. | Stations report task completions; ship‑wide progress bar rises. Sabotages trigger alarms and countdowns. |
| **Tagged** | A tagged player sits down where they are and stays silent until found. | Nothing. This is social. |
| **Emergency meeting** | Someone finds a body or hits the big red button. Everyone returns to the bridge, talks, and votes by show of hands or tokens. | Audio calls the meeting. Bridge screen shows a discussion timer, then a voting timer. GM enters the result. |
| **Resolution** | Repeat Shift ↔ Meeting until a win condition. | Server checks win conditions; bridge plays the ending sequence and a timeline replay. |

**Ghosts.** Tagged players keep doing tasks (honour system), so being out early
isn't boring. They can't talk to the living.

**Kill cooldown.** Social: an Infiltrator must wait for an audio "shift chime"
(every ~90s) between tags. Optional later: the Infiltrator carries a small
device that lights up when their cooldown is over.

**The tag itself.** Options, in order of effort:
1. Two‑finger tap on the shoulder and a whispered "you're out." Zero hardware.
2. A flashlight or UV torch: shine it on the victim within arm's reach. Pure
   theatre, still refereed socially.
3. Later, IR tag gun plus a receiver clip per player that reports to the
   server. A real hardware project; only if the game sticks.

## 4. Tasks

Every task belongs to a **station** (a room). Two kinds, deliberately mixed so
players have to both stand still and move:

**Screen tasks** run as a web page on a laptop or tablet in the room. 30–90
seconds each. Examples:
- *Power routing:* drag cables to match coloured terminals.
- *Nav alignment:* rotate dials until a star chart lines up.
- *Signal decode:* repeat a sequence of tones or lights (Simon‑style).
- *Coolant pressure:* hold a button and release inside a moving band.
- *Manifest check:* enter a code found on a physical object somewhere else in
  the room.

**Carry tasks** are physical objects with a QR code (fuse, coolant canister,
data cartridge, sample jar). Pick it up in one room, carry it to another, and
scan it at that station's webcam. They force people across the house and into
each other's paths, which is where suspicion comes from.

**Task cards.** Each player gets a printed card at Muster: "Power Core:
routing. Hydroponics: carry sample jar to Lab." Infiltrators get a card too, so
they have an alibi. Because there's no player identity, the server only counts
completions per station; a station can be set to accept *N* completions per
round (one per player whose card lists it).

**Sabotages** are ship‑wide emergencies the Infiltrators trigger from a hidden
control (a station screen behind a secret gesture, or a physical switch).
- *Reactor surge:* two players must hold buttons at two separate stations at
  the same time within 45s, or the Infiltrators win.
- *Lights out:* a smart plug cuts a lamp; a fuse must be carried back to a
  breaker station.
- *Comms down:* bridge camera feeds go to static and task progress is hidden
  until someone fixes the Comms station.
- *Door lock:* a station shows "SEALED" for 30s.

## 5. Ship layout (example for ~10 rooms)

Names are placeholders; map them to whatever the actual house has.

| Room in house | Ship section | Device | Tasks |
|---|---|---|---|
| Living room | **Bridge** | TV + speaker + big red button | Meetings, nav alignment |
| Kitchen | **Galley / Hydroponics** | Tablet | Sample carry start, coolant |
| Garage | **Power Core** | Laptop + webcam | Power routing, reactor surge A |
| Basement | **Engineering** | Laptop + webcam | Fuse carry end, reactor surge B |
| Office | **Comms Array** | Laptop | Signal decode, fix comms |
| Bedroom 1 | **Crew Quarters** | Tablet | Manifest check |
| Bedroom 2 | **Infirmary** | Tablet | Scan sample jar |
| Bathroom | **Life Support** | Tablet | Pressure task |
| Hallway | **Corridor** | Webcam only | Camera feed |
| Laundry | **Cargo Hold** | Laptop + webcam | Carry task drop‑off |

## 6. System architecture

```
                         HOUSE WI‑FI
   ┌──────────────────────────┼───────────────────────────────┐
   │                          │                               │
┌──┴─────────┐      ┌─────────┴─────────┐          ┌──────────┴─────────┐
│  STATIONS  │◄────►│    GAME SERVER    │◄────────►│  BRIDGE (TV)       │
│ browser    │  WS  │  laptop           │   WS     │ browser, cam grid  │
│ minigames  │      │  ─ event bus      │          └────────────────────┘
│ + webcam   │      │  ─ state store    │          ┌────────────────────┐
└────────────┘      │  ─ ruleset plugin │◄────────►│  AUDIO             │
┌────────────┐      │  ─ device registry│          │ TTS + SFX → speaker│
│ GM PANEL   │◄────►│  ─ event log      │          │ (later: disco TX)  │
│ any browser│      └─────────┬─────────┘          └────────────────────┘
└────────────┘                │
                    ┌─────────┴─────────┐
                    │ PHYSICAL I/O      │
                    │ Pi / ESP32: red   │
                    │ button, switches, │
                    │ smart plugs       │
                    └───────────────────┘
```

### 6.1 Game server
- Runs on one laptop. Serves every web client and holds the WebSocket hub.
- Suggested stack: **Node + TypeScript** (one language for server and all
  browser clients, good WebSocket support). Python would also work; the
  deciding factor is that the minigames are browser code either way.
- State is in memory, with every event appended to a log file. Restarting the
  server replays the log, so a crash mid‑game doesn't lose the round.
- Discovery: stations open `http://<server>.local:8080/station/<id>`. No
  installs on client devices; any browser works.

### 6.2 The device + event model (the reusable core)

Everything is a **device** with a role and a set of capabilities:

```jsonc
{ "id": "power-core-1", "kind": "station", "room": "garage",
  "caps": ["screen", "camera", "qr"] }
{ "id": "red-button",   "kind": "input",   "room": "living",
  "caps": ["button"] }
{ "id": "bridge-tv",    "kind": "display", "room": "living",
  "caps": ["screen"] }
```

Devices send **events** in; the server sends **commands** out.

```jsonc
// in
{ "type": "task.completed", "device": "power-core-1", "task": "routing",
  "player": null, "t": 1733000000 }
{ "type": "qr.scanned", "device": "cargo-1", "code": "FUSE-02" }
{ "type": "button.pressed", "device": "red-button" }

// out
{ "type": "station.load", "device": "power-core-1", "app": "routing" }
{ "type": "audio.say", "text": "Reactor surge. Forty‑five seconds." }
{ "type": "display.set", "device": "bridge-tv", "view": "meeting", "timer": 120 }
```

Note `player: null`. Events always carry an optional player id, so adding
badges or NFC readers later is a new input device, not a redesign.

### 6.3 Rulesets
A ruleset is a module with three hooks:

```ts
interface Ruleset {
  setup(config, devices): State
  onEvent(state, event): { state: State, commands: Command[] }
  onTick(state, now):   { state: State, commands: Command[] }
}
```

- `skeleton-crew` is the first ruleset.
- An escape room is another: devices are the same, events are "code entered",
  "item scanned", "button held", and the rules are a puzzle dependency graph
  with a countdown.
- Ruleset config (rooms, tasks per station, timers, sabotages) lives in a YAML
  file so a game night can be tuned without code changes.

### 6.4 Station client
- One generic page that loads a minigame by name when the server tells it to.
- Minigames are small self‑contained web components with a common contract:
  `start(params)`, emits `complete` or `fail`.
- Idle screen shows the room's ship section name and status in the house
  style (see §8). During sabotages it shows the alarm.
- QR scanning uses the station's webcam in the browser (a JS QR library), so a
  laptop with a built‑in camera is a complete carry‑task drop point.

### 6.5 Bridge display (TV)
- Fixed layout, no interaction: mission progress, ship‑section status map,
  active sabotage countdown, meeting/vote timer, and a 2×2 or 3×3 camera grid.
- Cameras: old webcams on station laptops stream over **WebRTC** to the bridge
  page (the server brokers the connection). Cheap IP cams are an alternative if
  a room has no laptop.
- *Comms down* sabotage replaces the grid with static.
- Post‑game: replay the event log as an animated timeline on the ship map.

### 6.6 Audio
- **Phase 1:** server generates speech (OS text‑to‑speech, or pre‑rendered
  clips) and sound effects, played through one good speaker at the bridge,
  loud enough to carry. Optionally a second cheap speaker per floor.
- **Phase 2:** silent‑disco headsets. Their transmitters are usually line‑in,
  so the server laptop's audio out feeds the transmitter. Three channels open
  up neat options: channel A ship‑wide, channel B ambient music, channel C a
  "ghost channel" for the dead.
- Audio is also the **clock**: shift chimes (kill cooldown), countdown beeps,
  and an ambient engine hum that rises as systems fail.

### 6.7 GM panel
A browser page for the host: start/pause/end, force a meeting, trigger or
clear any sabotage, mark a station complete, record the vote result, and see
every device's connection status. The game must be runnable by hand if a
device dies.

### 6.8 Physical I/O
- **Big red button:** arcade button on a Raspberry Pi or ESP32, posting
  `button.pressed` to the server.
- **Lights:** smart plugs or a relay on a Pi for *lights out* and for a red
  alarm lamp during sabotages.
- Each is just another device in the registry.

## 7. Hardware

| Need | Phase | Likely source |
|---|---|---|
| Server laptop | 1 | Sam's old hardware |
| Station laptops/tablets (6–10) | 1 | Sam's old hardware |
| Webcams (3–5) | 1 | Built‑in, or old USB cams |
| TV for the bridge | 1 | Existing TV + any laptop/stick PC |
| Speaker | 1 | Existing |
| Printed task cards, role cards, QR props | 1 | Printer |
| Arcade button + Pi/ESP32 | 2 | ~$15 |
| Smart plugs / red lamp | 2 | ~$20 |
| Silent‑disco headsets + transmitter | 3 | Buy or rent |
| IR tag gear | 4 (maybe) | Hardware project |

## 8. Visual direction

**The idea:** 1960s–70s optimistic space‑age sci‑fi (bridge consoles, colour‑coded
uniforms, sunken lounges, domed cities) drawn with the restraint of modern
aerospace mission graphics: black field, thin white lines, almost nothing
else. The retro supplies the warmth and colour; the modern minimalism keeps it
legible from across a room.

### From the aerospace reference
The mission‑profile graphic Sam shared sets the base layer:
- **Pure black background.** Everything else is light on dark.
- **Thin white strokes** (1–2 px) for paths, rings and outlines; no fills
  except small solid glyphs.
- **Dotted leader lines** connecting labels to the thing they describe, ending
  in a short horizontal rule under the label.
- **Bold, uppercase, condensed sans labels** in white (e.g. `ENTRY BURN`),
  with **small, regular‑weight grey sentence‑case descriptions** underneath.
- Concentric dotted ellipses to mark a location ("landing zone").
- Generous negative space; composition carries the drama, not decoration.

### From 60s/70s sci‑fi
- **A small, saturated accent palette** used sparingly against the black:
  command gold, science blue, engineering red, plus a warm amber for alarms.
  Each ship section gets one colour, and that colour appears on its station
  idle screen, its printed sign and its task cards.
- **Rounded‑rectangle "pill" buttons and segmented bars**, like old console
  panels; chunky blinking indicator lights for status.
- **Retro‑computer voice and sound:** calm, slightly synthetic announcer;
  chirps, warbles and teletype clicks rather than modern UI sounds.
- **Analog touches in the physical props:** dot‑matrix task cards, label‑maker
  tape on QR items, colour‑coded lanyards or armbands per crew division.

### Type
- Labels: a condensed geometric sans in bold caps with slight letter spacing
  (candidates: *Barlow Condensed*, *Saira Condensed*, *Oswald*).
- Body/descriptions: the same family at regular weight, or *IBM Plex Sans*.
- Numbers and countdowns: a monospaced or segmented‑display face
  (*IBM Plex Mono*, *Share Tech Mono*).

### Applying it
- **Bridge TV:** the ship drawn as a thin‑line floor plan of the house, rooms
  labelled in the leader‑line style; healthy rooms white, sabotaged rooms
  pulse in amber with a dotted ring. Progress is a single thin line that fills
  left to right, labelled like a mission milestone (`ORBIT INSERTION 64%`).
- **Stations:** idle screen is the section name in big caps, a one‑line grey
  description, and a slow animated orbit ring. Minigames use the same strokes
  and the section's accent colour.
- **Meetings:** full‑screen black, `EMERGENCY ASSEMBLY` in caps, a large mono
  countdown, a thin ring depleting around it.
- **Print:** task cards and room signs use the same type and layout so the
  physical and digital feel like one system.

A one‑page style tile (palette, type, sample station screen, sample bridge
layout) is a good next step before building any UI.

## 9. Build plan

**Milestone 1: prove the loop** (one evening of play‑testing)
- Server with event bus, device registry, event log, GM panel.
- `skeleton-crew` ruleset: task progress, one sabotage, meeting timer, win
  conditions.
- One station on a laptop with two screen tasks and webcam QR scanning.
- Bridge TV page: progress, sabotage alarm, meeting timer (no cameras yet).
- Audio: TTS announcements and a few sound effects through one speaker.

**Milestone 2: fill the ship**
- 6–8 more minigames; all stations deployed; carry tasks with printed props.
- Two‑station reactor sabotage; lights‑out via smart plug.
- Big red button on a Pi.
- Visual style applied across station, bridge and print.

**Milestone 3: the bridge comes alive**
- WebRTC camera grid on the TV; *comms down* sabotage.
- Post‑game timeline replay.
- Silent‑disco headsets with multi‑channel audio.

**Milestone 4: the platform**
- Second ruleset (a short escape room) to prove reuse.
- Optional player identity (NFC readers at stations) behind a config flag.
- Optional IR tag hardware.

## 10. Open questions

1. **Hardware inventory.** How many laptops and tablets, how old (which
   browsers they run), how many webcams, and is there a Raspberry Pi or two?
   This decides how many stations Milestone 1 can have.
2. **The house.** Which rooms are in play, how many floors, and where is the
   TV? Is Wi‑Fi solid in the garage and basement?
3. **Infiltrator count and balance.** One for 4–6 players, two for 7–10 is the
   usual starting point; worth play‑testing.
4. **Sabotage control.** How does an Infiltrator trigger sabotage without a
   phone and without being seen? (Secret gesture on any station screen? A
   hidden switch? A small remote?)
5. **Who runs it.** Does a GM sit out to run the panel, or should the game run
   itself with the GM playing?
6. **Name.** "Skeleton Crew" is a placeholder.
7. **Stack.** Node/TypeScript is the recommendation; any strong preference?
