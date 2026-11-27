"""Load Metaculus community-forecast history for the two AGI timeline questions.

A snapshot is the community CDF at one moment, on Metaculus's fixed 201-point
grid. Everything downstream works on `Question` objects, so the source (a
Metaculus data export, or the synthetic placeholder) doesn't matter to charts.
"""
from __future__ import annotations

import csv
import io
import json
import math
import sys
import urllib.request
import zipfile
from dataclasses import dataclass, field
from datetime import datetime, timezone
from pathlib import Path

import numpy as np

DATA_DIR = Path(__file__).resolve().parent.parent / "data" / "metaculus"
API = "https://www.metaculus.com/api/posts/{id}/download-data/?aggregation_methods=recency_weighted"

# Scaling copied from /api/posts/<id>/ (question.scaling). Epoch seconds.
# zero_point set => the grid is logarithmic, as on the weak-AGI question.
QUESTIONS = {
    "weak": dict(
        post_id=3479,
        label="Weakly general AI",
        title="When will the first weakly general AI system be devised, tested, and publicly announced?",
        range_min=1585267200, range_max=7258377600, zero_point=1579248000,
    ),
    "strong": dict(
        post_id=5121,
        label="General AI (strong)",
        title="When will the first general AI system be devised, tested, and publicly announced?",
        range_min=1598313600, range_max=3471292800, zero_point=None,
    ),
}

YEAR_SECONDS = 365.2425 * 86400


def epoch_to_year(ts: float) -> float:
    return 1970.0 + ts / YEAR_SECONDS


def date_to_year(d: datetime) -> float:
    return epoch_to_year(d.replace(tzinfo=d.tzinfo or timezone.utc).timestamp())


def grid_years(range_min: float, range_max: float, zero_point: float | None, n: int = 201) -> np.ndarray:
    """The n dates (as fractional years) that a Metaculus CDF is sampled at."""
    u = np.linspace(0.0, 1.0, n)
    if zero_point is None:
        ts = range_min + (range_max - range_min) * u
    else:
        ratio = (range_max - zero_point) / (range_min - zero_point)
        ts = range_min + (range_max - range_min) * (ratio**u - 1) / (ratio - 1)
    return epoch_to_year(ts)


@dataclass
class Question:
    key: str
    label: str
    title: str
    grid: np.ndarray                      # 201 fractional years
    times: np.ndarray = field(default_factory=lambda: np.empty(0))   # snapshot times, fractional years
    cdfs: np.ndarray = field(default_factory=lambda: np.empty((0, 201)))
    synthetic: bool = False

    def at(self, t: float) -> np.ndarray:
        """CDF in force at time t (the latest snapshot at or before t)."""
        i = int(np.searchsorted(self.times, t, side="right")) - 1
        return self.cdfs[max(i, 0)]

    def density(self, t: float, years: np.ndarray, smooth: float = 0.6) -> np.ndarray:
        """Probability per calendar year on a regular `years` axis.

        The CDF is linear between grid points, which gives a stepped density,
        so it is smoothed with a Gaussian of `smooth` years.
        """
        step = years[1] - years[0]
        pad = int(math.ceil(3 * smooth / step)) if smooth > 0 else 0   # so smoothing has no edge droop
        edges = years[0] - step / 2 + step * np.arange(-pad, len(years) + pad + 1)
        cdf = self.at(t)
        c = np.interp(edges, self.grid, cdf, left=cdf[0])   # mass below the lower bound is off-chart, not a spike
        pdf = np.diff(c) / step
        if pad:
            k = np.exp(-0.5 * (np.arange(-pad, pad + 1) * step / smooth) ** 2)
            pdf = np.convolve(pdf, k / k.sum(), mode="valid")
        return pdf

    def quantile(self, t: float, p: float) -> float:
        """Year by which probability p has accumulated (nan if beyond the grid)."""
        c = self.at(t)
        if p > c[-1] or p < c[0]:
            return float("nan")
        return float(np.interp(p, c, self.grid))


def _question(key: str, **extra) -> Question:
    q = QUESTIONS[key]
    return Question(key=key, label=q["label"], title=q["title"],
                    grid=grid_years(q["range_min"], q["range_max"], q["zero_point"]), **extra)


# --- Metaculus export -------------------------------------------------------

def fetch(key: str, token: str | None = None) -> Path:
    """Download the question's data export zip. Needs API access to that endpoint."""
    q = QUESTIONS[key]
    req = urllib.request.Request(API.format(id=q["post_id"]))
    if token:
        req.add_header("Authorization", f"Token {token}")
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    out = DATA_DIR / f"{q['post_id']}.zip"
    with urllib.request.urlopen(req, timeout=180) as r:
        out.write_bytes(r.read())
    return out


def _parse_time(s: str) -> float:
    return date_to_year(datetime.fromisoformat(s.strip().replace("Z", "+00:00").replace(" ", "T", 1)))


def load_export(key: str, path: Path | None = None) -> Question:
    """Read community-aggregate CDF history out of a Metaculus data export zip.

    The export's forecast_data.csv holds one row per forecast; aggregate rows
    carry the aggregation method where a forecaster's username would be.
    """
    path = path or DATA_DIR / f"{QUESTIONS[key]['post_id']}.zip"
    with zipfile.ZipFile(path) as z:
        name = next(n for n in z.namelist() if "forecast" in n.lower() and n.endswith(".csv"))
        rows = list(csv.DictReader(io.TextIOWrapper(z.open(name), encoding="utf-8")))
    if not rows:
        raise ValueError(f"{path}: {name} has no rows")
    cols = list(rows[0].keys())
    cdf_col = next(c for c in cols if "cdf" in c.lower())
    time_col = next(c for c in cols if "start" in c.lower())
    who_col = next((c for c in cols if "username" in c.lower()), None)
    snaps = []
    for r in rows:
        if who_col and "recency_weighted" not in (r[who_col] or ""):
            continue
        raw = (r[cdf_col] or "").strip()
        if not raw:
            continue
        cdf = json.loads(raw)
        if len(cdf) == 201:
            snaps.append((_parse_time(r[time_col]), cdf))
    if not snaps:
        raise ValueError(f"{path}: no community-aggregate CDF rows found in {name} (columns: {cols})")
    snaps.sort(key=lambda s: s[0])
    return _question(key, times=np.array([s[0] for s in snaps]), cdfs=np.array([s[1] for s in snaps]))


# --- Synthetic placeholder ---------------------------------------------------

def synthetic(key: str, start: float = 2021.9, end: float = 2026.9) -> Question:
    """Made-up history with the right shape, for developing charts without data.

    NOT Metaculus data. Charts watermark anything with synthetic=True.
    """
    rng = np.random.default_rng(3479 if key == "weak" else 5121)
    q = _question(key, synthetic=True)
    times = np.arange(start, end + 1e-9, 1 / 12)
    far, near = (22.0, 4.0) if key == "weak" else (38.0, 9.0)
    frac = (times - start) / (end - start)
    ahead = far + (near - far) * (1 - np.exp(-3.2 * frac)) / (1 - math.exp(-3.2))
    ahead *= np.exp(np.cumsum(rng.normal(0, 0.03, len(times))))
    sigma = 0.95 - 0.25 * frac
    cdfs = []
    for t, m, s in zip(times, ahead, sigma):
        z = (np.log(np.clip(q.grid - t, 1e-6, None)) - math.log(m)) / s
        cdfs.append(0.5 * (1 + np.vectorize(math.erf)(z / math.sqrt(2))))
    q.times, q.cdfs = times, np.array(cdfs)
    return q


def load_all(demo: bool = False) -> list[Question]:
    return [synthetic(k) if demo else load_export(k) for k in QUESTIONS]


if __name__ == "__main__":
    import os
    for k in QUESTIONS:
        try:
            print("saved", fetch(k, os.environ.get("METACULUS_TOKEN")))
        except Exception as e:  # report and carry on to the next question
            print(f"{k}: {e}", file=sys.stderr)
