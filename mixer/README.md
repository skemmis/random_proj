# acid mixer

A timeline mixer for long psychedelic video playlists. Think of it as DJ software for
video: mark the interesting sections of your source videos as reusable clips, lay them out
on a timeline, overlap them to transition, run the audio of one piece under the picture of
another, and grade everything with looks that morph into each other.

It runs on your own computer: a small local server reads your video files in place, and the
interface opens in Chrome. Nothing is uploaded anywhere.

## Run it

**On a Mac, without the terminal:** double-click `Start Mixer.command` in the `mixer` folder. It starts
the mixer and opens it in Chrome, using `~/Documents/acid party/media` as the media folder if
it exists. Close its window to stop.

Otherwise: you need [Node.js](https://nodejs.org) 18+ and [ffmpeg](https://ffmpeg.org) (`brew install node ffmpeg`).
There is nothing to `npm install`.

```bash
cd mixer
npm start -- --media "~/Documents/acid party"
```

Then open <http://127.0.0.1:4777> in Chrome. `--media` is the folder holding your videos
(subfolders are included). Without it, the app looks in `mixer/media/`.

Other options: `--port 4777`, `--data <folder>` (where proxies, caches, saved projects and
recordings go; defaults to `mixer/data/`).

## Two views

**Set** (the default) is the simple one. Drop clips in a row as **bases**: they play one after
another with their full sound, crossfading into each other. Drop more clips onto a base to
stack **visuals** on it; their sound is not used. The mixer cuts the visuals into the base on
the beat and picks a transition for every cut from how long the neighbouring pieces are
(percussive ones for short overlaps, slow dissolves for long ones). On each base card:

- the bar shows what was built; click a diamond to open that transition in the timeline
- **re-roll** has the mixer pick different transitions
- the slider sets how much of the base is covered by visuals versus its own picture
- a base with no picture (an audio file) is covered entirely by its visuals, cycling

Every clip gets a **random effect** when you add it (shown as a chip on the card: click to roll
another, × to remove; turn this off in Project settings). Effects **drift**: their values glide
once, slowly, from one setting to another across the length of the clip, easing in and out.
In the timeline, each effect and look has a `drift` slider for how far it travels (0 = fixed).

If the project also has items you placed by hand in the timeline, the Set view says so and
offers to remove them, since their picture and sound play on top of the set.

**Timeline** (Tab switches) shows everything the mixer built and lets you adjust any of it:
swap a transition, change its length, move a cut. A base you adjust by hand is marked
*hand-tuned* and the mixer leaves it alone from then on, only sliding it along when the set
order changes. Anything you place yourself (looks, extra layers on V2, extra audio on A2) is
never touched by the mixer.

## The timeline workflow

1. **Sources** (left). Every video and audio file in the media folder. Each one is analyzed
   for a waveform and a beat grid the first time it is seen. Files Chrome can't play
   directly get a proxy automatically. For long YouTube rips, click **Proxy all** once:
   the 720p fast-seek copies make scrubbing and short loops much snappier.
2. **Mark clips.** Click a source to open it in the Source viewer. Drag on the waveform, or
   press `I` and `O` while it plays, to mark a section. Marks snap to detected beats (hold
   Alt to place them freely). Press `N` to save the section as a clip. `½` and `×2` halve or
   double the marked length, which is handy for finding a loop.
3. **Clips** are objects, not just ranges. Each has a speed, an end behavior (loop,
   ping-pong, hold last frame), reverse, and a pitch option. A clip can be used any number
   of times; changing the clip changes every use. **Make unique** forks it.
4. **Timeline.** Drag clips onto lanes. `V1` and `V2` are picture (V2 composites over V1
   with a blend mode), `A1` and `A2` are sound, `LOOK` grades the whole picture. Dropping a
   clip on a video lane also places its sound on the audio lane beneath; the two are linked
   and move together (Alt-drag to move one alone, or Unlink). Delete either half to run one
   piece's sound under another piece's picture.
5. **Transitions.** Overlap two items on the same lane. On video lanes the hatched overlap
   is a transition: click its top half to select it, then press `T` to step through the
   suite, `Shift+T` for a random one, or drag one from the Transitions tab. **Audition**
   loops it. The 1/2/4/8/16/32 buttons set the overlap length in beats. "Step on beats"
   makes the transition advance in steps on each beat instead of smoothly. On audio lanes an
   overlap is a crossfade (equal power, linear, cut, dip, slow in, slow out).
6. **Looks.** Drag a look onto the `LOOK` lane to grade everything under it. Overlap two
   looks and the overlap morphs between them using any transition (luma threshold and ink
   bleed are good ones). Drag a look onto a single video item to affect only that item;
   items can stack several.
7. **Output.** `P` or double-click the picture for full-screen playback. **Record** captures
   the program output with sound to a file in `data/renders/`, in real time, starting from
   the playhead; it also converts to MP4 when it finishes.
   **Export** renders the whole timeline to an MP4 frame by frame instead: every frame is
   exact, the sound is mixed straight from the original files, and the file lands in
   `data/renders/` with a "Show in Finder" button when it is done.

Everything snaps to beats and item edges while dragging; an item's own beats snap to the
beats already on the timeline, which is how you beat-match an incoming piece. Hold Cmd/Ctrl
while dragging to turn snapping off for that drag.

## Keys

| Key | Action |
| --- | --- |
| Space | play / pause (source viewer or program, whichever you clicked last) |
| I, O | mark in / out |
| N | make a clip from the marks |
| L | toggle looping of the marked section |
| S | split at the playhead |
| T, Shift+T, `,` | next / random / previous transition |
| Cmd/Ctrl+D | duplicate selection right after itself |
| Delete | delete selection |
| Cmd/Ctrl+Z, Shift+Cmd/Ctrl+Z | undo / redo |
| ←, → | step one frame (Shift: one second) |
| +, −, F | zoom the timeline / fit all |
| Scroll, Ctrl/Cmd+scroll | pan / zoom the timeline |
| P | full-screen playback |
| Tab | switch between Set and Timeline |

## What's in the box

**Looks** (20): Grade, Chroma Drift (perceptual hue rotation), Gradient Map (8 palettes, with
palette cycling), Infrared Film, Sabattier, Lightness Invert, Oil Film, Screenprint,
Topographic, Edge Bloom, Brightness Smear, Liquid Warp, Lens Fringe, Halftone CMY, Tape
Bleed, Film Gate, Kaleido, Phosphor Trails, Time-Split RGB.

**Transitions** (18): Hard Cut, Crossfade, Block Resolve (the pixel-block one), Datamosh
Bloom, Luma Threshold, Ink Bleed, Melt, Macroblock Slip, Channel Stagger, Overexposure,
Tile Cascade, Smear Whip, Tracking Roll, Dot Screen, Band Swap, Contour Reveal, Beat
Stutter, Ripple Ring.

Each is one small GLSL fragment shader with named parameters, in
`public/js/shaders/looks.js` and `transitions.js`. Adding one is adding an entry to the
list; the sliders are generated from its `params`.

## Matching one clip's color to another

For cutting your own footage into a film scene, or any two clips that should feel like one.

1. Put both clips on the timeline and select the one that should change.
2. In the right panel, **+ add effect… → Utility · Color Match**.
3. Choose the clip to **match to** and press **Match**. The mixer reads frames from both
   clips (ignoring black bars) and grades yours to the reference: its brightness curve, its
   color cast in shadows, midtones and highlights, and its palette.
4. Trim by eye: `tone` and `color` set how much of the reference's contrast and color to
   take, `palette` how strictly to stay inside the colors the reference uses (lower it to
   let a red apron stay red). `exposure`, `contrast`, `warmth`, `tint` and `saturation` are
   your own adjustments on top. Double-click a slider to reset it.

**Utility · Letterbox** adds black bars so full-frame footage sits next to widescreen film
(2.39 or 2.40 for most films). To keep one clip's sound under the other's picture, delete
or unlink the audio halves you don't want and stretch the one you do.

## Things to know

- **Record is real-time; Export is not.** Record captures what plays, as it plays, and the
  tab has to stay visible. Export draws each frame on its own and is the one to use for a
  finished file. In an export, effects that react to the sound level see silence, and
  reversed clips are silent.
- **Reverse and ping-pong** play from a reversed copy that ffmpeg prepares in the background
  the first time (a few seconds per clip). Until it is ready the clip plays forward.
- **Short loops** restart with a seek, so they are tightest on proxied sources.
- Projects autosave to `data/projects/<name>.json`, with the previous save kept as `.bak`.
- Works in Chrome or another Chromium browser. Safari is untested.

## Layout

```
server/server.js     local server: media streaming, ffprobe/ffmpeg jobs, projects, recordings
server/analysis.js   waveform, onset envelope, tempo and beat tracking
public/js/model.js   project model, undo, clip time mapping
public/js/automix.js builds the timeline from the set (bases + stacked visuals)
public/js/setview.js the Set view
public/js/engine.js  WebGL2 compositor
public/js/media.js   element pool, sync to the clock, audio crossfades
public/js/colormatch.js   color-match fit (shared math with the Color Match shader)
public/js/matchui.js      reads frames from clips for the fit
public/js/exportplan.js   the sound plan for an exact export
public/js/timeline.js, source.js, library.js, inspector.js, app.js   the interface
test/                node --test
```
