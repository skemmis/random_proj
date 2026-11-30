# Cold Plunge Cartel

A playful open-world-crime-game parody set in a friend's real house. Walk
around the house in 3D, take the cold plunge, organize the supplement stack,
and complete the daily protocol. Original branding and art; no assets from
any real game.

Two parts:

- **Layout editor** (`editor.html`): a top-down floor-plan editor. Draw walls
  and rooms, add doors and windows, place furniture, and switch between
  floors. You can load a floor plan or photo as a background and trace over it.
- **The game** (`game.html`): a Three.js third-person walkaround that builds
  the house from the editor's layout.

## Run it

It's plain HTML and JavaScript modules, so there's no build step. It does need
a local web server, because browsers won't load modules from `file://`.

```bash
cd house_game
python3 -m http.server 8000
# open http://localhost:8000
```

Three.js comes from the jsDelivr CDN, so the game needs an internet connection.

## Graphics

The sky and lighting come from a photographed HDRI, and the floors, grass and
water use photo textures. The character is an animated model, and so is the
car. Post-processing adds ambient occlusion, a little bloom, and a warm color
grade. Press `G` in the game to switch between Pretty, Balanced and Fast. The
game drops to Balanced by itself if the frame rate struggles. Asset sources
and licenses are in `assets/CREDITS.md`.

## How the editor and the game share a layout

The editor autosaves to your browser's local storage. The game reads that
first and falls back to `layouts/default.json`. If the game is open in another
tab, it rebuilds itself when the editor saves, so you can edit and look at
the result side by side.

**Export JSON** downloads the layout. To make an exported layout the default
for everyone, replace `layouts/default.json` with it.

`layouts/default.json` is a rough first draft of the house, guessed from the
listing photos: two stories, the entry with the stairs and bridge, the living
room with the fireplace, the double-height dining room, the kitchen and nook,
the family room, the pergola deck, the pool, the fire pit, and the garden
beds. The room sizes are guesses, so fix them in the editor.
`tools/make_draft_layout.py` regenerates that draft. Once you start editing
in the editor, you don't need the script.

### Editor basics

| Key | Tool |
| --- | --- |
| `V` | Select / move (drag the handles to reshape walls and rooms) |
| `W` | Walls: click each corner, then double-click or press Esc to finish |
| `B` | Box room: drag a rectangle (adds walls when "Auto walls" is on) |
| `P` | Polygon room |
| `D` / `N` | Door / window: click on a wall, then drag the opening along it |
| `S` | Player start |
| `Q` / `E` / `R` | Rotate by -15° / +15° / 90° |
| `Ctrl+Z`, `Ctrl+D`, `Del` | Undo, duplicate, delete |
| Space-drag, right-drag, wheel | Pan and zoom |

Each item has a **Press E to** setting and a **Note / inside joke** field.
The note shows up in the game when someone uses that item, so any object
can carry a personal joke without code changes.

For stairs, use the "Stairs (up one floor)" item. It climbs in the direction
of its pink arrow. Put the top end inside a room on the floor above.

## Personalizing

All the jokes, interaction captions, and the supplement list are in
`src/content.js`.

## Code map

| File | What it does |
| --- | --- |
| `src/layout.js` | Layout data model, normalization, geometry, collision (no DOM, unit-tested) |
| `src/catalog.js` | Furniture/prop catalog and floor materials |
| `src/editor.js` | The 2D editor |
| `src/world.js` | Builds Three.js meshes from a layout (walls, floors, roofs, props, models) |
| `src/textures.js` | Procedural textures and photo texture loading |
| `src/game.js` | Player, camera, HUD, minimap, interactions |
| `src/minigames.js` | Cold plunge, supplement sorting, activity cutscenes |
| `src/content.js` | All the jokes |

## Tests

```bash
node --test house_game/tests/*.test.mjs
```
