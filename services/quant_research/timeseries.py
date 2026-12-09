"""Time-series diagnostics: dependence, randomness, stationarity and memory.

Each test names its null hypothesis. ADF and Phillips-Perron assume a unit
root and KPSS assumes stationarity, so the three are read together: a price
that ADF cannot reject and KPSS rejects is non-stationary, and its returns,
the first difference of log price, are what the other sections analyse.
"""

from __future__ import annotations

import math
import warnings
from typing import Any

import numpy as np
import pandas as pd

from services.quant_research.measures import Z_95, line

MAX_LAGS = 40
LJUNG_LAGS = (5, 10, 20)
VR_LAGS = (2, 4, 8, 16)
MIN_HURST_WINDOW = 8
#: Past this many observations the ADF lag search is capped, or minute data
#: spends seconds choosing among lags that barely change the answer.
LONG_SERIES = 5000
LONG_SERIES_LAGS = 20


def _lags(n: int) -> int:
    return max(1, min(MAX_LAGS, n // 4))


def correlogram(returns: np.ndarray) -> dict[str, Any]:
    """ACF with Bartlett bands and PACF with +-1.96/sqrt(n) bands."""
    from statsmodels.tsa.stattools import acf, pacf

    lags = _lags(returns.size)
    values, bounds = acf(returns, nlags=lags, alpha=0.05, fft=True)
    acf_band = (bounds[:, 1] - values)[1:]
    partial = pacf(returns, nlags=lags, method="ywadjusted")
    return {
        "lags": list(range(1, lags + 1)),
        "acf": values[1:].tolist(),
        "acf_band": acf_band.tolist(),
        "pacf": partial[1:].tolist(),
        "pacf_band": Z_95 / math.sqrt(returns.size),
    }


def ljung_box(returns: np.ndarray) -> list[dict[str, Any]]:
    """Ljung-Box on returns and on squared returns at several lags."""
    from statsmodels.stats.diagnostic import acorr_ljungbox

    usable = [lag for lag in LJUNG_LAGS if lag < returns.size // 2]
    if not usable:
        return []
    rows = []
    for series, label in ((returns, "Returns"), (returns**2, "Squared returns")):
        table = acorr_ljungbox(series, lags=usable, return_df=True)
        for lag, row in table.iterrows():
            rows.append(
                {
                    "series": label,
                    "lag": int(lag),
                    "statistic": float(row["lb_stat"]),
                    "p_value": float(row["lb_pvalue"]),
                    "null": f"{label} are not autocorrelated up to lag {int(lag)}",
                }
            )
    return rows


def runs_test(returns: np.ndarray) -> dict[str, Any] | None:
    """Wald-Wolfowitz runs test on the signs of returns, zero returns left out."""
    from scipy import stats

    signs = np.sign(returns[returns != 0])
    n_up = int((signs > 0).sum())
    n_down = int((signs < 0).sum())
    n = n_up + n_down
    if n_up == 0 or n_down == 0:
        return None
    runs = int(1 + (signs[1:] != signs[:-1]).sum())
    expected = 2 * n_up * n_down / n + 1
    variance = 2 * n_up * n_down * (2 * n_up * n_down - n) / (n * n * (n - 1))
    z = (runs - expected) / math.sqrt(variance)
    return {
        "runs": runs,
        "expected": expected,
        "z": z,
        "p_value": float(2 * stats.norm.sf(abs(z))),
        "null": "Up and down moves come in a random order",
    }


def variance_ratios(log_price: np.ndarray) -> list[dict[str, Any]]:
    """Lo-MacKinlay variance ratios with heteroskedasticity-robust statistics."""
    from arch.unitroot import VarianceRatio

    rows = []
    for lag in VR_LAGS:
        if log_price.size < lag * 10:
            continue
        test = VarianceRatio(log_price, lags=lag, robust=True)
        rows.append(
            {
                "lag": lag,
                "ratio": float(test.vr),
                "statistic": float(test.stat),
                "p_value": float(test.pvalue),
                "null": "Log price is a random walk (variance ratio 1)",
            }
        )
    return rows


def unit_roots(series: np.ndarray, label: str) -> list[dict[str, Any]]:
    """ADF, Phillips-Perron and KPSS on one series."""
    from arch.unitroot import ADF, KPSS, PhillipsPerron

    rows = []
    for name, test_class, null in (
        ("Augmented Dickey-Fuller", ADF, "Has a unit root (not stationary)"),
        ("Phillips-Perron", PhillipsPerron, "Has a unit root (not stationary)"),
        ("KPSS", KPSS, "Is stationary"),
    ):
        with warnings.catch_warnings():
            warnings.simplefilter("ignore")
            test = (
                test_class(series, max_lags=LONG_SERIES_LAGS)
                if series.size > LONG_SERIES and test_class is ADF
                else test_class(series)
            )
            rows.append(
                {
                    "series": label,
                    "test": name,
                    "statistic": float(test.stat),
                    "p_value": float(test.pvalue),
                    "lags": int(test.lags),
                    "critical_5pct": float(test.critical_values["5%"]),
                    "null": null,
                }
            )
    return rows


def hurst_rs(returns: np.ndarray) -> dict[str, Any] | None:
    """Hurst exponent by rescaled range over doubling window sizes.

    Classical R/S is biased upward in short samples, so a value a little
    above 0.5 is not by itself evidence of memory.
    """
    n = returns.size
    sizes = []
    size = MIN_HURST_WINDOW
    while size <= n // 4:
        sizes.append(size)
        size *= 2
    if len(sizes) < 3:
        return None
    points = []
    for size in sizes:
        chunks = returns[: n - n % size].reshape(-1, size)
        centred = chunks - chunks.mean(axis=1, keepdims=True)
        walk = centred.cumsum(axis=1)
        spread = walk.max(axis=1) - walk.min(axis=1)
        scale = chunks.std(axis=1, ddof=0)
        valid = scale > 0
        if valid.sum() == 0:
            continue
        points.append((size, float((spread[valid] / scale[valid]).mean())))
    if len(points) < 3:
        return None
    x = np.log([p[0] for p in points])
    y = np.log([p[1] for p in points])
    slope, intercept = np.polyfit(x, y, 1)
    return {
        "hurst": float(slope),
        "windows": [p[0] for p in points],
        "rs": [p[1] for p in points],
        "fit": (intercept + slope * x).tolist(),
    }


def dfa(returns: np.ndarray) -> float | None:
    """Detrended fluctuation analysis exponent (about 0.5 for no memory)."""
    profile = np.cumsum(returns - returns.mean())
    n = profile.size
    sizes = np.unique(np.logspace(math.log10(10), math.log10(max(11, n // 4)), 12).astype(int))
    xs, ys = [], []
    for size in sizes:
        count = n // size
        if count < 4:
            continue
        segments = profile[: count * size].reshape(count, size)
        t = np.arange(size)
        coeffs = np.polyfit(t, segments.T, 1)
        trend = np.outer(coeffs[0], t) + coeffs[1][:, None]
        fluctuation = math.sqrt(float(((segments - trend) ** 2).mean()))
        if fluctuation > 0:
            xs.append(math.log(size))
            ys.append(math.log(fluctuation))
    if len(xs) < 3:
        return None
    return float(np.polyfit(xs, ys, 1)[0])


def report(close: pd.Series, returns: pd.Series, window: int) -> dict[str, Any]:
    """The time-series section."""
    data = returns.dropna().to_numpy(dtype=float)
    if data.size < 30:
        return {"n": int(data.size), "minimum": 30}
    log_price = np.log(close.dropna().to_numpy(dtype=float))
    clean = returns.dropna()
    rolling_ac = clean.rolling(window, min_periods=window).corr(clean.shift(1))
    return {
        "n": int(data.size),
        "correlogram": correlogram(data),
        "ljung_box": ljung_box(data),
        "runs": runs_test(data),
        "variance_ratios": variance_ratios(log_price),
        "unit_roots": unit_roots(log_price, "Log price") + unit_roots(data, "Returns"),
        "hurst": hurst_rs(data),
        "dfa": dfa(data),
        "rolling_autocorrelation": {"window": window, **line(rolling_ac)},
    }
