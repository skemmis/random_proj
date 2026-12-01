# Skeleton Crew: milestone 1

The first playable loop of the house game in [DESIGN.md](DESIGN.md): a game
server, station minigames with the Infiltrators' secret botch moves, the bridge
TV, a GM panel, and ship-wide voice announcements.

No installs on the tablets or laptops. One laptop runs the server; every other
device just opens a web page.

## Run it

Needs Node 22.18 or newer (it runs the TypeScript directly).

```bash
cd irl-game
npm install          # one small dependency: the QR reader for browsers without one built in
npm run playtest     # 3 stations: Power Core, Engineering, Galley
npm run house        # all 9 stations from the design doc
```

The server prints its address on the house Wi-Fi, e.g. `http://192.168.1.20:8080/`.
Open that on any device to get a list of links:

| Device | Page |
|---|---|
| TV (living room) | `/bridge`, then press F11 for full screen |
| Each station | `/station/<id>`, e.g. `/station/power-core` |
| Host | `/gm`, on any laptop or tablet |

Every screen asks for one tap first. That turns on sound and keeps the screen awake.

**Speakers.** Plug the five speakers into the bridge laptop and the four
station laptops. Announcements play on those devices only (the ones with
`speaker` in their `caps` in the config). Tablets still beep for their own tasks.

**Emergency button.** The bridge has an on-screen EMERGENCY button, and Space or
Enter does the same thing, so a cheap USB arcade button that types a key works
until the Pi button lands in milestone 2.

**Camera scanning** needs `https` on most browsers when the page isn't on
`localhost`. Without it the scan task falls back to typing the code printed
under the QR. To turn the camera on, make a self-signed certificate once and
accept the warning on each device:

```bash
mkdir -p logs && openssl req -x509 -newkey rsa:2048 -nodes -days 365 -subj /CN=ship \
  -keyout logs/key.pem -out logs/cert.pem
npm run playtest -- --cert logs/cert.pem --key logs/key.pem
```

## How a round runs

1. Deal role cards. Tell crew counts on the GM panel (Crew / Infiltrators, Set).
2. **Start mission** on the GM panel. The bridge plays the launch.
3. Players work stations. Each completion moves the ship progress line.
4. A body or a suspicion: press EMERGENCY on the bridge (or **Call meeting**).
   Discussion and voting timers run on the TV. Vote by show of hands, then the
   GM taps **Infiltrator ejected**, **Crew ejected** or **No one**.
5. When a body is found, the GM takes one off **Crew alive**.

Crew win at 100% repairs or when every Infiltrator is ejected. Infiltrators win
when they equal the crew, or when a critical sabotage runs out.

## For the Infiltrator role card

Every failure shows the same "CALIBRATION FAILED" screen. Only these moves
cause a sabotage, and only once the ship-wide cooldown (60s, 45s in playtest)
has passed:

| Task | Secret botch move |
|---|---|
| Power routing | Connect the **red** cable to the **blue** terminal as your **first** connection |
| Signal decode | Get the first two signals right, then press a **wrong** pad on the **third** |

What a botch does depends on the station (see the config): at Power Core,
Engineering or Airlock it starts a **reactor surge** (hold the stabilisers at
Power Core and Engineering together for 2 seconds within 45 seconds, or the
ship is lost); elsewhere it **seals** a station for 30 seconds. Life Support
starts an **oxygen leak**, fixed by holding at Life Support.

## Carry-task props

Print QR codes (any generator) whose text starts with the prefix the station
expects, and write the same text under each: `FUSE-01`, `FUSE-02` for
Engineering, `SAMPLE-01`… for Infirmary, `CARGO-01`… for Airlock, `SEED-01`…
for Hydroponics.

## Crash recovery

Every event is appended to `logs/game.jsonl`. Restart the server and it
replays the log and comes back **paused**, with timers frozen at the last
known moment. Resume from the GM panel. **Reset** or **New game** moves the
old log aside. `--fresh` starts over and deletes the log.

## Layout

```
server/types.ts        Device, GameEvent, Command, Ruleset: the reusable platform model
server/platform.ts     Device registry, event bus, event log + replay, per-device views
server/main.ts         HTTP: static pages, SSE stream out, POST events in
server/rulesets/       skeleton-crew.ts (the game); an escape room would go next to it
config/                playtest.json (3 stations), house.json (all 9, from DESIGN.md §5)
public/station/        Generic station page + minigames (routing, decode, scan)
public/bridge/         TV display
public/gm/             Host control panel
public/shared/         Style, device client, synthesised sound + speech
test/                  Ruleset and replay tests: npm test
```

Differences from the design doc, on purpose:

- **Server-Sent Events + POST instead of WebSockets.** No server dependency,
  and browsers reconnect by themselves when a tablet's Wi-Fi drops.
- **`onTick` returns events instead of changing state**, so timer-driven things
  (sabotage expiry, meeting stages) go through the log and replay exactly.
- **Config is JSON**, not YAML, to keep the server dependency-free.
- **Lights out** and **comms down** need the smart plug and cameras from
  milestones 2–3, so in milestone 1 those stations' botches cause a reactor
  surge or a door seal instead.
