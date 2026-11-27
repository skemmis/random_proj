import csv
import io
import json
import tempfile
import unittest
import zipfile
from pathlib import Path

import numpy as np

from metaculus import data


class GridTest(unittest.TestCase):
    def test_grid_endpoints_match_question_ranges(self):
        weak = data.grid_years(**{k: data.QUESTIONS["weak"][k] for k in ("range_min", "range_max", "zero_point")})
        strong = data.grid_years(**{k: data.QUESTIONS["strong"][k] for k in ("range_min", "range_max", "zero_point")})
        self.assertEqual(len(weak), 201)
        self.assertAlmostEqual(weak[0], 2020.23, places=1)
        self.assertAlmostEqual(weak[-1], 2200.0, places=1)
        self.assertAlmostEqual(strong[-1], 2080.0, places=1)
        # log grid: early steps are days, late steps are years
        self.assertLess(weak[1] - weak[0], 0.01)
        self.assertGreater(weak[-1] - weak[-2], 5)


class ExportTest(unittest.TestCase):
    def test_reads_aggregate_rows_only(self):
        cdf = list(np.linspace(0.01, 0.9, 201))
        buf = io.StringIO()
        w = csv.writer(buf)
        w.writerow(["Question ID", "Forecaster Username", "Start Time", "End Time", "Continuous CDF"])
        w.writerow([3479, "someone", "2024-01-01 00:00:00+00:00", "", json.dumps([0.5] * 201)])
        w.writerow([3479, "recency_weighted", "2025-06-01 00:00:00+00:00", "", json.dumps(cdf)])
        w.writerow([3479, "recency_weighted", "2023-06-01T00:00:00Z", "", json.dumps(cdf)])
        with tempfile.TemporaryDirectory() as d:
            path = Path(d) / "x.zip"
            with zipfile.ZipFile(path, "w") as z:
                z.writestr("forecast_data.csv", buf.getvalue())
            q = data.load_export("weak", path)
        self.assertEqual(q.cdfs.shape, (2, 201))
        self.assertLess(q.times[0], q.times[1])
        self.assertAlmostEqual(q.times[0], 2023.41, places=1)


class DensityTest(unittest.TestCase):
    def test_density_integrates_to_cdf_mass(self):
        q = data.synthetic("strong")
        years = np.arange(2020, 2080.05, 0.1)
        t = q.times[-1]
        self.assertAlmostEqual(q.density(t, years).sum() * 0.1, q.at(t)[-1], places=2)
        self.assertAlmostEqual(q.at(t)[np.searchsorted(q.grid, q.quantile(t, 0.5))], 0.5, delta=0.02)


if __name__ == "__main__":
    unittest.main()
