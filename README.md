# King Gizzard watch-history analysis

Works out which King Gizzard & the Lizard Wizard albums you've actually played,
from a Google Takeout YouTube history export.

Pure standard-library Python 3.9+. No dependencies, no install step.

## Quick start

```bash
# End to end, straight from the Takeout file
python3 -m kglw.analyze ~/Downloads/Takeout/YouTube\ and\ YouTube\ Music/history/watch-history.html

# Or in stages
python3 -m kglw.parse_history watch-history.html -o all.jsonl
python3 -m kglw.analyze all.jsonl --json report.json --dump kglw.jsonl
```

Refresh the cached discography (needs network; ~5 min at MusicBrainz's
1 req/sec limit):

```bash
python3 -m kglw.discography
python3 -m kglw.discography --stats
```

## How it works

**`parse_history.py`** — Takeout ships watch history as one enormous HTML file
with no newlines (67 MB / ~70k records in the case this was built against), so
it can't be read line-by-line and shouldn't go near a DOM parser. This reads it
in fixed-size chunks, splits on the record delimiter, and keeps memory flat
regardless of file size. Handles removed/private videos, YouTube Music rows,
HTML entities, and the narrow no-break space Google puts before AM/PM.

**`discography.py`** — Pulls the track→album mapping from MusicBrainz rather
than hard-coding it. The band has 265 release groups and 3,300+ tracks, and
hand-maintaining that is how you get wrong answers. Cached to
`data/discography.json` so analysis runs are reproducible and offline.

For each release group it picks the *standard* edition, not the longest one:
deluxe reissues carry bonus discs and instrumentals that would overstate album
length and skew per-track normalisation. The standard edition is the one
pressed most often, so its track count is the modal one.

**`match.py`** — Two separate problems, kept separate:

1. *Is this the band at all?* Decided by channel name, an explicit mention in
   the title, or channel-ID fingerprinting (below). Bare track titles on
   unrelated channels are **not** claimed — several KGLW songs ("The River",
   "Work This Time") are generic enough to collide with other artists.

2. *Which album is it?* Matched against the MusicBrainz tracklists. A track
   like "Big Fig Wasp" appears on 16 different releases; studio albums win over
   live records, bootlegs and demos, so it resolves to *Nonagon Infinity*.

The channel-ID fingerprinting matters more than it sounds. Roughly half of all
listening happens on YouTube Music, where rows look like this:

    Watched  Big Fig Wasp
    Release - Topic
    Aug 11, 2026, 12:26:32 PM MDT

Nothing there names the artist. But those auto-generated channels are
*per-release*, so the channel ID is a reliable fingerprint: if enough of the
distinct titles played from a channel are known KGLW tracks, the whole channel
counts. Requiring a *share* of the channel's catalogue rather than a raw hit
count keeps big unrelated channels out when one song title happens to collide —
without it, Fleetwood Mac and Daft Punk get pulled in.

## Exporting an image

For embedding in a post or slide deck. The static render drops the tooltip and
carries direct value labels on its tallest columns instead, plus a caption
naming the sources and the counting rules, so the image stands alone:

```bash
# volume: minutes per period, stacked by album
python3 -m kglw.chart minutes.json --since 2023-01 --period quarter -o q.html

# totals: one series, no legend -- least busy
python3 -m kglw.chart minutes.json --since 2023-01 --totals -o totals.html

# share: 100% stacked -- composition rather than magnitude
python3 -m kglw.chart minutes.json --since 2023-01 --period quarter --share -o s.html

# line: each album's share as its own series
python3 -m kglw.chart minutes.json --since 2023-01 --period quarter --line --top 5 -o l.html

python3 tools/export_png.py q.html -o chart.png                 # light
python3 tools/export_png.py q.html -o chart-dark.png --theme dark
```

### Sizing

Renders are laid out at the width they will be **displayed** at (~716px, a
newsletter column) and exported at 2x for density — roughly 1430px of source.

This is the whole trick, and getting it backwards is the usual reason an
exported chart looks unreadable. Laying out at 1200px and letting the platform
downscale to 728px shrinks every label by the same 40%: 10px axis type lands at
6px on screen. The pixel count looks generous and the chart is still illegible.
Layout width governs legibility; export scale governs sharpness. Email clients
cap content near 600px, so the same render survives there too. PNG export is the only part of the
project with a dependency, kept in `tools/` so the analysis stays
standard-library only:

```bash
pip install playwright && playwright install chromium
```

## Embedding a table

Substack has no table control and strips table markup on publish, so tabular
data has to arrive some other way:

```bash
# image -- most reliable, matches the chart's colours
python3 -m kglw.chart minutes.json --table --rows 12 -o table.html
python3 tools/export_png.py table.html -o table.png

# plain-text list -- survives as real text, reads well on a phone
python3 -m kglw.chart minutes.json --list albums.txt -o /dev/null

# TSV -- for Datawrapper (Substack embeds it by URL) or a spreadsheet
python3 -m kglw.chart minutes.json --tsv albums.tsv -o /dev/null
```

## Heavy vs light

`heaviness.py` scores each album on a heavy↔light axis from its MusicBrainz
genre tags, weighted by how many users voted for each tag. The judgement lives
once in the keyword tables rather than album by album, so every result is
derived the same way and disagreeing means editing a weight.

```bash
python3 -m kglw.heaviness          # the scored discography, with tags
```

Two guards worth knowing about. Genre votes for this artist are nearly all 1,
so a single mistaken tag can carry an album: one user filed the techno EP
*Made in Timeland* under heavy metal, which was enough to score it heavy off
two matching tags. Albums now need at least three matching tags to be scored
at all, and those that fall short are reported as untagged rather than
guessed. Most of the band's vocabulary (psychedelic rock, krautrock,
progressive rock) is genuinely neutral on this axis and carries no weight.

## Reading the output

Four chart views, because they answer different questions. `volume` is
magnitude ("how much did I listen"), `share` is composition ("of what I did
listen to, what was it"), `totals` is volume with the breakdown dropped, and
`line` follows each album's share as its own series over time.

A share is a ratio, and a ratio on a tiny base is noise — three quarters here
carry 5-11 minutes total, where a single play swings a series by tens of
percent. The line view leaves those periods as shaded gaps rather than
plotting a confident-looking 0%.

Quarters (`--period quarter`) exist for legibility: 15 wide columns survive
being scaled down on a phone where 44 thin ones do not.

A share chart hides its own denominator — a quarter with 8 minutes renders
exactly as tall as one with 1,500 — so each column carries its real total
above it.

Two rankings, because "listened to most" is genuinely ambiguous:

- **Total plays** — raw count of play events. Biased toward long albums, since
  a 22-track record accumulates more events per listen than a 7-track one.
- **Estimated times played through** — track plays divided by album length,
  plus full-album uploads counted as one listen each. Length-neutral. Restricted
  to studio albums of 5+ tracks; dividing a few plays by a 2-track single
  produces meaningless numbers.

Watch history records *that* something was played, never *how much* of it, so a
30-second skip and a full listen are indistinguishable. Both metrics inherit
that limit.

The report ends with unattributed titles so coverage is auditable rather than
taken on trust.

## Known limitations

- Live concert footage, interviews, drum-cams and reaction videos are counted
  as KGLW plays but attributed to no album — correctly, since they aren't album
  listens. This is the bulk of what stays unmatched.
- Medleys and mashups ("Gaia/Motor Spirit Live at Red Rocks", "Murder of the
  Nonagon Fuzz") name several tracks at once and are left unattributed.
- A single video matching a huge release group (the "Live at Red Rocks '22"
  box is 8.5 hours) is scaled down to a 2-hour ceiling and flagged, since no
  upload runs that long and watch history carries no duration to check against.
- Timezone abbreviations are mapped through a fixed table; an export from a
  zone outside that table keeps its local wall-clock time but gets no UTC
  instant.

## Tests

```bash
python3 -m unittest discover -s tests -v
```

Covers entity decoding, timezone conversion, removed videos, records split
across read boundaries, studio-over-live album preference, album-vs-single name
collisions, and the false-positive rejection above.

---

# Metaculus AGI forecast charts

How the Metaculus community distribution moved over the last five years on the
two AGI timeline questions: [weakly general AI](https://www.metaculus.com/questions/3479/)
and [general AI](https://www.metaculus.com/questions/5121/).

```bash
pip install numpy matplotlib          # ffmpeg needed for the animation
python3 -m metaculus.charts --demo    # synthetic placeholder data, watermarked
python3 -m metaculus.charts           # real data, from data/metaculus/3479.zip and 5121.zip
```

Writes to `metaculus/out/`:

- `ridgeline.png` — one curve per quarter, stacked (the Joy Division view).
- `heatmap.png` — forecast date across, predicted date up, density as colour,
  with the median and middle-50% lines. Best single view of the drift.
- `animation.mp4` / `.gif` — both distributions morphing month by month, each
  January's outline left behind as a ghost.

Styled after LessWrong's watercolour art: cream paper, Crimson Text (bundled,
OFL), and pigment washes built from layered noise in `charts.py`.

**Data.** The charts read each question's data export: on the question page,
logged in, use "Download data", and save the zips as
`data/metaculus/3479.zip` and `data/metaculus/5121.zip` (git-ignored). The API
route (`python3 -m metaculus.data` with `METACULUS_TOKEN`) only works for
tokens Metaculus has granted export access; ordinary tokens get a 403.

**Reading them.** A chunk of each distribution sits on dates already past
(about 31% for weak AGI and 12% for strong, as of Nov 2026). That is in the
source data, not a rendering artefact. Probability beyond the chart's right
edge, or outside the question's own date range, is not drawn.
