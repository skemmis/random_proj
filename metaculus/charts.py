"""Three views of how the Metaculus AGI forecasts moved, in a watercolour style.

    python3 -m metaculus.charts            # from data/metaculus/<post id>.zip
    python3 -m metaculus.charts --demo     # synthetic placeholder, watermarked

ridgeline  one curve per quarter, stacked (the Joy Division view)
heatmap    forecast date across, predicted date up, density as colour
animation  the two distributions morphing month by month (GIF + MP4)
"""
from __future__ import annotations

import argparse
import subprocess
from pathlib import Path

import matplotlib

matplotlib.use("Agg")
import matplotlib.pyplot as plt
import numpy as np
from matplotlib import font_manager
from matplotlib.animation import FFMpegWriter, FuncAnimation
from matplotlib.colors import LinearSegmentedColormap, PowerNorm, to_rgb
from matplotlib.path import Path as MplPath
from PIL import Image

from .data import Question, load_all

PAPER = "#f6f1e7"
INK = "#2f2a26"
MUTED = "#7a7065"
RULE = "#ddd5c4"
# Validated as a pair against PAPER (dataviz validate_palette.js, light mode)
COLOR = {"weak": "#00899c", "strong": "#c4572e"}
MONTHS = "Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec".split()

for _f in (Path(__file__).parent / "fonts").glob("*.ttf"):
    font_manager.fontManager.addfont(str(_f))
plt.rcParams.update({
    "figure.facecolor": PAPER, "axes.facecolor": "none", "savefig.facecolor": PAPER,
    "text.color": INK, "axes.labelcolor": MUTED, "xtick.color": MUTED, "ytick.color": MUTED,
    "axes.edgecolor": RULE, "font.family": ["Crimson Text", "DejaVu Serif"], "font.size": 13,
    "axes.spines.top": False, "axes.spines.right": False, "axes.spines.left": False,
})


# --- watercolour ------------------------------------------------------------

def _noise(rng, shape, cells):
    """Smooth noise in 0..1: a coarse random grid blown up with bicubic resampling."""
    small = Image.fromarray((rng.random(cells) * 255).astype(np.uint8))
    return np.asarray(small.resize(shape[::-1], Image.BICUBIC), dtype=float) / 255


def pigment(color: str, seed: int, strength: float = 0.5, shape=(360, 720)) -> np.ndarray:
    """An RGBA sheet of uneven wash: blotchy at large scale, granular at small."""
    rng = np.random.default_rng(seed)
    blot = 0.6 * _noise(rng, shape, (5, 9)) + 0.4 * _noise(rng, shape, (22, 40))
    grain = rng.random(shape)
    alpha = strength * (0.55 + 0.75 * blot) * (0.9 + 0.2 * grain)
    rgb = np.array(to_rgb(color))
    tone = 1 + 0.18 * (_noise(rng, shape, (7, 12)) - 0.5)        # slight shifts in pigment density
    out = np.empty(shape + (4,))
    out[..., :3] = np.clip(rgb * tone[..., None], 0, 1)
    out[..., 3] = np.clip(alpha, 0, 1)
    return out


def _outline(x, lo, hi) -> MplPath:
    lo = np.broadcast_to(lo, np.shape(x))
    return MplPath(np.concatenate([np.column_stack([x, hi]), np.column_stack([x[::-1], lo[::-1]])]), closed=False)


def wash(ax, x, lo, hi, sheet, color, zorder, cover=True):
    """Paint the area between lo and hi. Call after the axes limits are set."""
    xl, yl = ax.get_xlim(), ax.get_ylim()
    if cover:                                                     # hide whatever is behind, like wet paper
        ax.fill_between(x, lo, hi, color=PAPER, lw=0, zorder=zorder)
    im = ax.imshow(sheet, extent=(*xl, *yl), aspect="auto", zorder=zorder + 0.1, interpolation="bilinear")
    im.set_clip_path(_outline(x, lo, hi), ax.transData)
    ax.plot(x, hi, color=color, lw=4.5, alpha=0.13, zorder=zorder + 0.2, solid_capstyle="round")   # pooled edge
    ax.plot(x, hi, color=color, lw=1.2, alpha=0.9, zorder=zorder + 0.3)
    ax.set_xlim(xl)
    ax.set_ylim(yl)
    return im


def paper_grain(fig, seed=7):
    ax = fig.add_axes([0, 0, 1, 1], zorder=90)
    ax.axis("off")
    rng = np.random.default_rng(seed)
    g = 0.5 * rng.random((500, 800)) + 0.5 * _noise(rng, (500, 800), (60, 96))
    rgba = np.zeros(g.shape + (4,))
    rgba[..., :3] = np.array(to_rgb("#5a4a35"))
    rgba[..., 3] = 0.07 * g
    ax.imshow(rgba, aspect="auto", interpolation="bilinear")


# --- shared furniture -------------------------------------------------------

def month_label(t: float) -> str:
    return f"{MONTHS[min(int((t % 1) * 12), 11)]} {int(t)}"


def window(questions: list[Question], years_back: float) -> tuple[float, float]:
    end = min(q.times[-1] for q in questions)
    start = max(end - years_back, max(q.times[0] for q in questions))
    return start, end


def watermark(fig, questions):
    if any(q.synthetic for q in questions):
        fig.text(0.5, 0.5, "SYNTHETIC PLACEHOLDER\nnot Metaculus data", ha="center", va="center",
                 fontsize=48, color=INK, alpha=0.13, rotation=18, weight="semibold", zorder=100)


def header(fig, title: str, subtitle: str, y: float = 0.955):
    fig.text(0.04, y, title, fontsize=25, weight="semibold", va="top")
    fig.text(0.04, y - 0.058, subtitle, fontsize=13.5, color=MUTED, va="top", style="italic")
    fig.text(0.96, y - 0.012, "Data: Metaculus community prediction\n(recency-weighted)", fontsize=10.5,
             color=MUTED, ha="right", va="top", linespacing=1.3)


def panel_title(ax, q, right: str = ""):
    ax.set_title(q.label, loc="left", fontsize=16, weight="semibold", color=INK, pad=10)
    ax.plot([0, 0.035], [1.035, 1.035], transform=ax.transAxes, color=COLOR[q.key], lw=5, alpha=0.75,
            clip_on=False, solid_capstyle="round")
    ax.title.set_position((0, 1))
    ax._left_title.set_x(0.05)
    if right:
        ax.set_title(right, loc="right", fontsize=13.5, color=INK, pad=10)


# --- charts -----------------------------------------------------------------

def ridgeline(questions: list[Question], out: Path, years_back: float = 5, x_max: float = 2060):
    start, end = window(questions, years_back)
    times = np.arange(end, start - 1e-9, -0.25)[::-1]          # quarterly, ending at the latest
    years = np.arange(2020, x_max + 0.05, 0.1)
    fig, axes = plt.subplots(1, len(questions), figsize=(13, 9.4), sharey=True)
    fig.subplots_adjust(left=0.09, right=0.96, top=0.81, bottom=0.085, wspace=0.11)
    overlap = 3.4
    for ax, q in zip(np.atleast_1d(axes), questions):
        dens = np.array([q.density(t, years) for t in times])
        scale = overlap / dens.max()
        ax.set_xlim(2020, x_max)
        ax.set_ylim(-len(times) + 0.6, overlap + 0.3)
        sheet = pigment(COLOR[q.key], seed=q.grid.size + len(q.key), strength=0.36)
        for row, (t, d) in enumerate(zip(times, dens)):
            base = -row                                            # oldest at the top
            y = base + d * scale
            z = 2 + 2 * row
            wash(ax, years, base, y, sheet, COLOR[q.key], z)
            med = q.quantile(t, 0.5)
            if med == med and med <= x_max:
                ax.plot(med, base + np.interp(med, years, d) * scale, "o", ms=5, color=INK,
                        mec=PAPER, mew=1.2, zorder=z + 0.5)
            ax.plot([t, t], [base, base + 0.24], color=INK, lw=1.1, zorder=z + 0.5)   # "today" on that row
        panel_title(ax, q)
        ax.set_yticks([-r for r in range(len(times))])
        ax.set_yticklabels([month_label(t) for t in times], fontsize=11)
        ax.tick_params(axis="y", length=0)
        ax.xaxis.set_major_locator(plt.MultipleLocator(10))
        ax.grid(axis="x", color=RULE, lw=0.8, zorder=0)
        ax.set_xlabel("Predicted arrival year")
    header(fig, "The AGI forecast, quarter by quarter",
           "Metaculus community distribution each quarter, oldest at top.  "
           "Dot = median.  Small tick = the date the forecast was made.")
    watermark(fig, questions)
    paper_grain(fig)
    fig.savefig(out, dpi=140)
    plt.close(fig)


def heatmap(questions: list[Question], out: Path, years_back: float = 5, y_max: float = 2060):
    start, end = window(questions, years_back)
    times = np.arange(start, end + 1e-9, 1 / 24)
    years = np.arange(2020, y_max + 0.05, 0.1)
    fig, axes = plt.subplots(1, len(questions), figsize=(13, 7.6), sharey=True)
    fig.subplots_adjust(left=0.07, right=0.96, top=0.78, bottom=0.12, wspace=0.09)
    for ax, q in zip(np.atleast_1d(axes), questions):
        dens = np.array([q.density(t, years) for t in times]).T
        deep = tuple(0.45 * c for c in to_rgb(COLOR[q.key]))
        cmap = LinearSegmentedColormap.from_list(q.key, [PAPER, COLOR[q.key], deep])
        ax.pcolormesh(times, years, dens, cmap=cmap, norm=PowerNorm(0.6, vmin=0, vmax=dens.max()),
                      shading="gouraud", rasterized=True)
        qs = {p: np.array([q.quantile(t, p) for t in times]) for p in (0.25, 0.5, 0.75)}
        for p in (0.25, 0.5, 0.75):                               # paper halo keeps ink legible on dark pigment
            ax.plot(times, qs[p], color=PAPER, lw=4 if p == 0.5 else 2.6, alpha=0.75, zorder=3)
        ax.plot(times, qs[0.5], color=INK, lw=2, zorder=4)
        for p in (0.25, 0.75):
            ax.plot(times, qs[p], color=INK, lw=1, ls=(0, (4, 3)), zorder=4)
        ax.fill_between([start, end], 2020, [start, end], color=PAPER, alpha=0.6, zorder=5, lw=0)
        ax.plot([start, end], [start, end], color=INK, lw=1, zorder=6)
        ax.text(end - 0.05, end - 0.9, "already past", ha="right", va="top", color=MUTED, fontsize=11,
                style="italic", zorder=6)
        last = qs[0.5][-1]
        panel_title(ax, q, f"median now: {month_label(last)}" if last == last else "")
        ax.set_xlim(start, end)
        ax.set_ylim(2020, y_max)
        ax.xaxis.set_major_locator(plt.MultipleLocator(1))
        ax.xaxis.set_major_formatter(plt.FuncFormatter(lambda v, _: f"{v:.0f}"))
        ax.set_xlabel("When the forecast was made")
    np.atleast_1d(axes)[0].set_ylabel("Predicted arrival year")
    header(fig, "Where the probability sat, and how it slid",
           "Deeper pigment = more probability on that arrival year.  Solid line = median, dashed = middle 50%.  "
           "The diagonal is the present catching up.")
    watermark(fig, questions)
    paper_grain(fig)
    fig.savefig(out, dpi=140)
    plt.close(fig)


def animation(questions: list[Question], out_stem: Path, years_back: float = 5, x_max: float = 2060,
              fps: int = 24, seconds: float = 14):
    start, end = window(questions, years_back)
    years = np.arange(2020, x_max + 0.05, 0.1)
    months = np.arange(start, end + 1e-9, 1 / 12)
    dens = {q.key: np.array([q.density(t, years) for t in months]) for q in questions}
    meds = {q.key: np.array([q.quantile(t, 0.5) for t in months]) for q in questions}
    top = max(d.max() for d in dens.values()) * 1.12
    n = int(fps * seconds)
    hold = fps * 2                                                 # linger on the final frame

    fig, ax = plt.subplots(figsize=(11, 6.4))
    fig.subplots_adjust(left=0.05, right=0.97, top=0.79, bottom=0.13)
    header(fig, "When does AGI arrive?",
           "Faint outlines are each January's distribution, left behind as the forecast moves.")
    ax.set_xlim(2020, x_max)
    ax.set_ylim(0, top)
    ax.set_yticks([])
    ax.xaxis.set_major_locator(plt.MultipleLocator(10))
    ax.grid(axis="x", color=RULE, lw=0.8)
    ax.set_xlabel("Predicted arrival year")
    stamp = ax.text(0.985, 0.95, "", transform=ax.transAxes, ha="right", va="top", fontsize=38, weight="semibold")
    now = ax.axvline(start, color=INK, lw=1)
    now_label = ax.text(start, top * 0.985, " today", color=MUTED, fontsize=11, va="top", style="italic")
    sheets, lines, pools, med_lines, med_labels = {}, {}, {}, {}, {}
    for i, q in enumerate(questions):
        c = COLOR[q.key]
        sheets[q.key] = ax.imshow(pigment(c, seed=11 + i, strength=0.5), extent=(2020, x_max, 0, top),
                                  aspect="auto", zorder=3 + i, interpolation="bilinear")
        pools[q.key], = ax.plot([], [], color=c, lw=4.5, alpha=0.13, zorder=5, solid_capstyle="round")
        lines[q.key], = ax.plot([], [], color=c, lw=1.6, label=q.label, zorder=6)
        med_lines[q.key], = ax.plot([], [], color=INK, lw=1, ls=(0, (3, 3)), zorder=6)
        med_labels[q.key] = ax.text(0, 0, "", fontsize=13, weight="semibold", ha="left", va="bottom", zorder=7)
    ax.set_xlim(2020, x_max)
    ax.set_ylim(0, top)
    ax.legend(loc="upper right", bbox_to_anchor=(0.985, 0.78), frameon=False, labelcolor=INK, fontsize=12.5)
    watermark(fig, questions)
    paper_grain(fig)
    ghosts_drawn: set[int] = set()

    def frame(i):
        pos = min(i / max(n - 1, 1), 1.0) * (len(months) - 1)
        lo = int(np.floor(pos))
        hi = min(lo + 1, len(months) - 1)
        w = pos - lo
        t = months[lo] + w * (months[hi] - months[lo])
        for q in questions:
            d = (1 - w) * dens[q.key][lo] + w * dens[q.key][hi]
            lines[q.key].set_data(years, d)
            pools[q.key].set_data(years, d)
            sheets[q.key].set_clip_path(_outline(years, 0.0, d), ax.transData)
            m = (1 - w) * meds[q.key][lo] + w * meds[q.key][hi]
            if m == m and m <= x_max:
                peak = np.interp(m, years, d)
                med_lines[q.key].set_data([m, m], [0, peak])
                med_labels[q.key].set_position((m + 0.3, peak + top * 0.015))
                med_labels[q.key].set_text(f"median {int(m)}")
            else:
                med_lines[q.key].set_data([], [])
                med_labels[q.key].set_text("")
        year = round(months[lo])
        if abs(months[lo] - year) < 1 / 24 and year not in ghosts_drawn and lo > 0:
            ghosts_drawn.add(year)
            for q in questions:
                ax.plot(years, dens[q.key][lo], color=COLOR[q.key], lw=0.9, alpha=0.4, zorder=2)
        stamp.set_text(month_label(t + 1e-6))
        now.set_xdata([t, t])
        now_label.set_x(t)
        return []

    anim = FuncAnimation(fig, frame, frames=list(range(n)) + [n - 1] * hold, blit=False)
    anim.save(out_stem.with_suffix(".mp4"), writer=FFMpegWriter(fps=fps, bitrate=3000), dpi=130)
    plt.close(fig)
    # GIF from the MP4 with a fitted palette: far smaller than re-rendering every frame
    subprocess.run(["ffmpeg", "-loglevel", "error", "-y", "-i", str(out_stem.with_suffix(".mp4")), "-vf",
                    "fps=12,scale=900:-1:flags=lanczos,split[a][b];[a]palettegen=max_colors=96[p];[b][p]paletteuse",
                    str(out_stem.with_suffix(".gif"))], check=True)


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--demo", action="store_true", help="use synthetic placeholder data (watermarked)")
    ap.add_argument("--out", type=Path, default=Path("metaculus/out"))
    ap.add_argument("--years", type=float, default=5)
    ap.add_argument("--no-animation", action="store_true")
    a = ap.parse_args()
    qs = load_all(demo=a.demo)
    a.out.mkdir(parents=True, exist_ok=True)
    ridgeline(qs, a.out / "ridgeline.png", a.years)
    heatmap(qs, a.out / "heatmap.png", a.years)
    if not a.no_animation:
        animation(qs, a.out / "animation", a.years)
    print("wrote", *sorted(p.name for p in a.out.iterdir()))


if __name__ == "__main__":
    main()
