"""Three views of how the Metaculus AGI forecasts moved.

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
import matplotlib.patheffects as pe
import matplotlib.pyplot as plt
import numpy as np
from matplotlib.animation import FFMpegWriter, FuncAnimation
from matplotlib.colors import LinearSegmentedColormap

from .data import Question, load_all

SURFACE = "#191919"
TEXT = "#efefef"
MUTED = "#9c9c9c"
GRID = "#333333"
COLOR = {"weak": "#338ced", "strong": "#e76624"}
MONTHS = "Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec".split()

plt.rcParams.update({
    "figure.facecolor": SURFACE, "axes.facecolor": SURFACE, "savefig.facecolor": SURFACE,
    "text.color": TEXT, "axes.labelcolor": MUTED, "xtick.color": MUTED, "ytick.color": MUTED,
    "axes.edgecolor": GRID, "font.family": "DejaVu Sans", "font.size": 10,
    "axes.spines.top": False, "axes.spines.right": False, "axes.spines.left": False,
})


def month_label(t: float) -> str:
    return f"{MONTHS[min(int((t % 1) * 12), 11)]} {int(t)}"


def window(questions: list[Question], years_back: float) -> tuple[float, float]:
    end = min(q.times[-1] for q in questions)
    start = max(end - years_back, max(q.times[0] for q in questions))
    return start, end


def watermark(fig, questions):
    if any(q.synthetic for q in questions):
        fig.text(0.5, 0.5, "SYNTHETIC PLACEHOLDER\nnot Metaculus data", ha="center", va="center",
                 fontsize=44, color=TEXT, alpha=0.13, rotation=18, weight="bold", zorder=100)


def header(fig, title: str, subtitle: str):
    fig.text(0.04, 0.955, title, fontsize=17, weight="bold", va="top")
    fig.text(0.04, 0.905, subtitle, fontsize=10.5, color=MUTED, va="top")


def ridgeline(questions: list[Question], out: Path, years_back: float = 5, x_max: float = 2075):
    start, end = window(questions, years_back)
    times = np.arange(end, start - 1e-9, -0.25)[::-1]          # quarterly, ending at the latest
    years = np.arange(2020, x_max + 0.05, 0.1)
    fig, axes = plt.subplots(1, len(questions), figsize=(13, 9), sharey=True)
    fig.subplots_adjust(left=0.09, right=0.97, top=0.82, bottom=0.07, wspace=0.06)
    overlap = 3.2
    for ax, q in zip(np.atleast_1d(axes), questions):
        dens = np.array([q.density(t, years) for t in times])
        scale = overlap / dens.max()
        for row, (t, d) in enumerate(zip(times, dens)):
            base = -row                                            # oldest at the top
            y = base + d * scale
            z = 2 * row
            ax.fill_between(years, base, y, color=SURFACE, zorder=z, lw=0)
            ax.plot(years, y, color=COLOR[q.key], lw=1.3, zorder=z + 1)
            med = q.quantile(t, 0.5)
            if med == med and med <= x_max:
                ax.plot(med, base + np.interp(med, years, d) * scale, "o", ms=4.5, color=TEXT,
                        mec=SURFACE, mew=1, zorder=z + 1)
            ax.plot([t, t], [base, base + 0.22], color=MUTED, lw=1, zorder=z + 1)   # "today" on that row
        ax.set_title(q.label, loc="left", fontsize=12, weight="bold", color=COLOR[q.key], pad=8)
        ax.set_xlim(2020, x_max)
        ax.set_ylim(-len(times) + 0.6, overlap + 0.3)
        ax.set_yticks([-r for r in range(len(times))])
        ax.set_yticklabels([month_label(t) for t in times], fontsize=8.5)
        ax.tick_params(axis="y", length=0)
        ax.xaxis.set_major_locator(plt.MultipleLocator(10))
        ax.grid(axis="x", color=GRID, lw=0.6, zorder=0)
        ax.set_xlabel("Predicted arrival year")
    header(fig, "The AGI forecast, quarter by quarter",
           "Metaculus community distribution at the end of each quarter, oldest at top.  "
           "White dot = median.  Grey tick = the date the forecast was made.")
    watermark(fig, questions)
    fig.savefig(out, dpi=170)
    plt.close(fig)


def heatmap(questions: list[Question], out: Path, years_back: float = 5, y_max: float = 2075):
    start, end = window(questions, years_back)
    times = np.arange(start, end + 1e-9, 1 / 24)
    years = np.arange(2020, y_max + 0.05, 0.1)
    fig, axes = plt.subplots(1, len(questions), figsize=(13, 7.2), sharey=True)
    fig.subplots_adjust(left=0.07, right=0.97, top=0.80, bottom=0.09, wspace=0.06)
    for ax, q in zip(np.atleast_1d(axes), questions):
        dens = np.array([q.density(t, years) for t in times]).T
        cmap = LinearSegmentedColormap.from_list(q.key, [SURFACE, COLOR[q.key], "#ffffff"])
        ax.pcolormesh(times, years, dens, cmap=cmap, vmin=0, vmax=dens.max(), shading="auto", rasterized=True)
        qs = {p: np.array([q.quantile(t, p) for t in times]) for p in (0.25, 0.5, 0.75)}
        ax.plot(times, qs[0.5], color=TEXT, lw=2)
        for p in (0.25, 0.75):
            ax.plot(times, qs[p], color=TEXT, lw=1, ls=(0, (4, 3)), alpha=0.8)
        ax.plot([start, end], [start, end], color=MUTED, lw=1)
        ax.fill_between([start, end], 2020, [start, end], color=SURFACE, zorder=3, lw=0)
        ax.text(end, end - 0.8, "today ", ha="right", va="top", color=MUTED, fontsize=9, zorder=4)
        last = qs[0.5][-1]
        if last == last:
            ax.annotate(f"median {last:.0f}", (end, last), xytext=(-6, 8), textcoords="offset points",
                        ha="right", fontsize=10, weight="bold", zorder=6,
                        path_effects=[pe.withStroke(linewidth=3, foreground=SURFACE)])
        ax.set_title(q.label, loc="left", fontsize=12, weight="bold", color=COLOR[q.key], pad=8)
        ax.set_xlim(start, end)
        ax.set_ylim(2020, y_max)
        ax.xaxis.set_major_locator(plt.MultipleLocator(1))
        ax.xaxis.set_major_formatter(plt.FuncFormatter(lambda v, _: f"{v:.0f}"))
        ax.set_xlabel("When the forecast was made")
    np.atleast_1d(axes)[0].set_ylabel("Predicted arrival year")
    header(fig, "Where the probability sat, and how it slid",
           "Brighter = more probability on that arrival year.  Solid line = median, dashed = middle 50%.  "
           "The diagonal is the present catching up.")
    watermark(fig, questions)
    fig.savefig(out, dpi=170)
    plt.close(fig)


def animation(questions: list[Question], out_stem: Path, years_back: float = 5, x_max: float = 2075,
              fps: int = 24, seconds: float = 14):
    start, end = window(questions, years_back)
    years = np.arange(2020, x_max + 0.05, 0.1)
    months = np.arange(start, end + 1e-9, 1 / 12)
    dens = {q.key: np.array([q.density(t, years) for t in months]) for q in questions}
    meds = {q.key: np.array([q.quantile(t, 0.5) for t in months]) for q in questions}
    top = max(d.max() for d in dens.values()) * 1.12
    n = int(fps * seconds)
    hold = fps * 2                                                 # linger on the final frame

    fig, ax = plt.subplots(figsize=(11, 6.2))
    fig.subplots_adjust(left=0.05, right=0.97, top=0.80, bottom=0.11)
    header(fig, "Metaculus community forecast: when does AGI arrive?",
           "Faint outlines are each January's distribution, left behind as the forecast moves.")
    ax.set_xlim(2020, x_max)
    ax.set_ylim(0, top)
    ax.set_yticks([])
    ax.xaxis.set_major_locator(plt.MultipleLocator(10))
    ax.grid(axis="x", color=GRID, lw=0.6)
    ax.set_xlabel("Predicted arrival year")
    stamp = ax.text(0.985, 0.93, "", transform=ax.transAxes, ha="right", va="top", fontsize=30, weight="bold")
    now = ax.axvline(start, color=MUTED, lw=1)
    now_label = ax.text(start, top * 0.985, " today", color=MUTED, fontsize=9, va="top")
    lines, med_lines, med_labels, fills = {}, {}, {}, {}
    for q in questions:
        lines[q.key], = ax.plot([], [], color=COLOR[q.key], lw=2, label=q.label, zorder=5)
        med_lines[q.key], = ax.plot([], [], color=COLOR[q.key], lw=1, ls=(0, (3, 3)), zorder=4)
        med_labels[q.key] = ax.text(0, 0, "", fontsize=10, weight="bold", ha="left", va="bottom", zorder=6)
    ax.legend(loc="upper right", bbox_to_anchor=(0.985, 0.80), frameon=False, labelcolor=TEXT)
    watermark(fig, questions)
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
            if q.key in fills:
                fills[q.key].remove()
            fills[q.key] = ax.fill_between(years, 0, d, color=COLOR[q.key], alpha=0.16, lw=0, zorder=3)
            m = (1 - w) * meds[q.key][lo] + w * meds[q.key][hi]
            if m == m and m <= x_max:
                peak = np.interp(m, years, d)
                med_lines[q.key].set_data([m, m], [0, peak])
                med_labels[q.key].set_position((m + 0.4, peak + top * 0.015))
                med_labels[q.key].set_text(f"median {m:.0f}")
            else:
                med_lines[q.key].set_data([], [])
                med_labels[q.key].set_text(f"median after {x_max:.0f}")
                med_labels[q.key].set_position((x_max - 9, top * 0.05))
        year = round(months[lo])
        if abs(months[lo] - year) < 1 / 24 and year not in ghosts_drawn and lo > 0:
            ghosts_drawn.add(year)
            for q in questions:
                ax.plot(years, dens[q.key][lo], color=COLOR[q.key], lw=0.8, alpha=0.35, zorder=2)
        stamp.set_text(month_label(t + 1e-6))
        now.set_xdata([t, t])
        now_label.set_x(t)
        return []

    anim = FuncAnimation(fig, frame, frames=list(range(n)) + [n - 1] * hold, blit=False)
    anim.save(out_stem.with_suffix(".mp4"), writer=FFMpegWriter(fps=fps, bitrate=2400), dpi=130)
    plt.close(fig)
    # GIF from the MP4 with a fitted palette: far smaller than re-rendering every frame
    subprocess.run(["ffmpeg", "-loglevel", "error", "-y", "-i", str(out_stem.with_suffix(".mp4")), "-vf",
                    "fps=12,scale=900:-1:flags=lanczos,split[a][b];[a]palettegen=max_colors=64[p];[b][p]paletteuse",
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
