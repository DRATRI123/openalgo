"""How two instruments move together: correlation, regression and lead-lag.

Every function takes returns that are already aligned (see ``data``) and
reports the number of paired observations it used, because a correlation of
0.6 from 12 pairs and one from 2,400 are different claims.

Correlation describes co-movement; it is not cointegration and it is not
cause. Lead-lag correlation says one series' past moves were associated with
the other's later ones, nothing about why.
"""

from __future__ import annotations

import math
from dataclasses import dataclass
from typing import Literal

import numpy as np
import pandas as pd
from scipy import stats

Method = Literal["pearson", "spearman", "kendall"]
METHODS: tuple[Method, ...] = ("pearson", "spearman", "kendall")
Z_95 = 1.959963984540054
MIN_PAIRS = 10

#: Correlation bands, strongest first, used for labels and regimes.
REGIMES: tuple[tuple[float, str], ...] = (
    (0.7, "Strong positive"),
    (0.3, "Moderate positive"),
    (-0.3, "Weak or none"),
    (-0.7, "Moderate negative"),
    (-1.01, "Strong negative"),
)


@dataclass(frozen=True)
class Correlation:
    """One correlation with its sample size, p-value and 95% interval."""

    r: float | None
    n: int
    p_value: float | None
    ci_low: float | None
    ci_high: float | None


def regime(r: float | None) -> str | None:
    """The band a correlation falls in."""
    if r is None or not math.isfinite(r):
        return None
    for floor, label in REGIMES:
        if r >= floor:
            return label
    return REGIMES[-1][1]


def _fisher_interval(r: float, n: int, method: Method) -> tuple[float | None, float | None]:
    # Standard errors of the Fisher z transform: 1/sqrt(n-3) for Pearson, and
    # the Fieller, Hartley and Pearson (1957) approximations for the rank methods.
    if method == "pearson":
        spread = 1.0 / math.sqrt(n - 3) if n > 3 else math.inf
    elif method == "spearman":
        spread = math.sqrt(1.06 / (n - 3)) if n > 3 else math.inf
    else:
        spread = math.sqrt(0.437 / (n - 4)) if n > 4 else math.inf
    if not math.isfinite(spread) or abs(r) >= 1.0:
        return None, None
    centre = math.atanh(r)
    return math.tanh(centre - Z_95 * spread), math.tanh(centre + Z_95 * spread)


def correlate(x: np.ndarray, y: np.ndarray, method: Method) -> Correlation:
    """Correlation of two aligned samples; None when it cannot be measured."""
    n = int(len(x))
    if n < MIN_PAIRS or np.std(x) == 0 or np.std(y) == 0:
        return Correlation(None, n, None, None, None)
    if method == "pearson":
        result = stats.pearsonr(x, y)
    elif method == "spearman":
        result = stats.spearmanr(x, y)
    else:
        result = stats.kendalltau(x, y)
    r, p_value = float(result.statistic), float(result.pvalue)
    low, high = _fisher_interval(r, n, method)
    return Correlation(r, n, p_value, low, high)


def benjamini_hochberg(p_values: list[float | None]) -> list[float | None]:
    """False-discovery-rate adjusted p-values for a family of tests."""
    present = [(i, p) for i, p in enumerate(p_values) if p is not None]
    adjusted: list[float | None] = [None] * len(p_values)
    if not present:
        return adjusted
    ordered = sorted(present, key=lambda item: item[1])
    total = len(ordered)
    running = 1.0
    for rank in range(total, 0, -1):
        index, p_value = ordered[rank - 1]
        running = min(running, p_value * total / rank)
        adjusted[index] = min(running, 1.0)
    return adjusted


@dataclass(frozen=True)
class Matrix:
    """A correlation matrix with every cell's sample size and tests."""

    labels: list[str]
    r: list[list[float | None]]
    n: list[list[int]]
    p_value: list[list[float | None]]
    p_adjusted: list[list[float | None]]
    ci_low: list[list[float | None]]
    ci_high: list[list[float | None]]


def correlation_matrix(
    pairs: dict[tuple[int, int], pd.DataFrame], labels: list[str], method: Method
) -> Matrix:
    """A matrix from per-pair aligned returns, keyed by (row, column) with row < column."""
    size = len(labels)
    cells: dict[tuple[int, int], Correlation] = {}
    for (row, col), frame in pairs.items():
        values = frame.to_numpy(dtype=float)
        cells[(row, col)] = correlate(values[:, 0], values[:, 1], method)
    order = sorted(cells)
    adjusted = dict(zip(order, benjamini_hochberg([cells[k].p_value for k in order]), strict=True))

    def grid(pick: str) -> list[list]:
        out: list[list] = [[None] * size for _ in range(size)]
        for (row, col), cell in cells.items():
            value = adjusted[(row, col)] if pick == "p_adjusted" else getattr(cell, pick)
            out[row][col] = out[col][row] = value
        return out

    r_grid, n_grid = grid("r"), grid("n")
    for i in range(size):
        r_grid[i][i] = 1.0
        n_grid[i][i] = 0
    return Matrix(
        labels=list(labels),
        r=r_grid,
        n=[[int(v or 0) for v in row] for row in n_grid],
        p_value=grid("p_value"),
        p_adjusted=grid("p_adjusted"),
        ci_low=grid("ci_low"),
        ci_high=grid("ci_high"),
    )


def rolling_correlation(frame: pd.DataFrame, window: int) -> pd.Series:
    """Pearson correlation over each trailing window of aligned returns."""
    first, second = frame.columns[0], frame.columns[1]
    return frame[first].rolling(window).corr(frame[second]).dropna()


def rolling_summary(series: pd.Series, window: int) -> dict[str, object]:
    """Where the rolling correlation is now, where it has been, and how it moves."""
    if series.empty:
        return {"window": window, "observations": 0}
    values = series.to_numpy(dtype=float)
    current = float(values[-1])
    before = float(values[-1 - window]) if len(values) > window else None
    labels = pd.Series([regime(float(v)) for v in values])
    return {
        "window": window,
        "observations": int(len(values)),
        "current": current,
        "current_regime": regime(current),
        "change_over_window": None if before is None else current - before,
        "mean": float(values.mean()),
        "median": float(np.median(values)),
        "min": float(values.min()),
        "min_at": series.idxmin().isoformat(),
        "max": float(values.max()),
        "max_at": series.idxmax().isoformat(),
        "instability": float(values.std(ddof=1)) if len(values) > 1 else None,
        "time_in_regime": {
            str(k): float(v) * 100.0 for k, v in labels.value_counts(normalize=True).items()
        },
    }


def breakdowns(
    series: pd.Series, baseline: float, drop: float, min_length: int
) -> list[dict[str, object]]:
    """Episodes when the rolling correlation fell at least ``drop`` below its baseline.

    An episode starts on the first observation below ``baseline - drop`` and
    ends on the last one before the correlation is back above that line. It
    counts as recovered when, after the episode, the correlation came back to
    within half of ``drop`` of the baseline.
    """
    below = (series < baseline - drop).to_numpy()
    episodes: list[dict[str, object]] = []
    start: int | None = None
    for i, flag in enumerate([*below, False]):
        if flag and start is None:
            start = i
        elif not flag and start is not None:
            if i - start >= min_length:
                episodes.append(_episode(series, start, i - 1, baseline, drop))
            start = None
    return episodes


def _episode(
    series: pd.Series, start: int, end: int, baseline: float, drop: float
) -> dict[str, object]:
    part = series.iloc[start : end + 1]
    after = series.iloc[end + 1 :]
    back = after[after >= baseline - drop / 2.0]
    return {
        "start": series.index[start].isoformat(),
        "end": series.index[end].isoformat(),
        "observations": int(end - start + 1),
        "lowest": float(part.min()),
        "lowest_at": part.idxmin().isoformat(),
        "change": float(part.min() - baseline),
        "recovered": not back.empty,
        "recovered_at": back.index[0].isoformat() if not back.empty else None,
        "observations_to_recover": int(series.index.get_loc(back.index[0]) - end)
        if not back.empty
        else None,
    }


def regression(
    y: np.ndarray, x: np.ndarray, periods_per_year: float
) -> dict[str, float | int | None]:
    """Ordinary least squares of ``y`` on ``x``: beta, alpha, fit and their errors."""
    n = int(len(x))
    if n < MIN_PAIRS or np.var(x) == 0:
        return {"n": n}
    result = stats.linregress(x, y)
    fitted = result.intercept + result.slope * x
    residuals = y - fitted
    residual_std = float(np.std(residuals, ddof=2))
    alpha_t = result.intercept / result.intercept_stderr if result.intercept_stderr else None
    return {
        "n": n,
        "beta": float(result.slope),
        "beta_se": float(result.stderr),
        "beta_ci_low": float(result.slope - Z_95 * result.stderr),
        "beta_ci_high": float(result.slope + Z_95 * result.stderr),
        "beta_p_value": float(result.pvalue),
        "alpha": float(result.intercept),
        "alpha_se": float(result.intercept_stderr),
        "alpha_t": None if alpha_t is None else float(alpha_t),
        "alpha_annual": float(result.intercept * periods_per_year),
        "r_squared": float(result.rvalue**2),
        "correlation": float(result.rvalue),
        "residual_std": residual_std,
        "residual_vol_annual": residual_std * math.sqrt(periods_per_year),
    }


def rolling_beta(y: pd.Series, x: pd.Series, window: int) -> pd.DataFrame:
    """Beta and alpha over each trailing window."""
    covariance = y.rolling(window).cov(x)
    variance = x.rolling(window).var()
    beta = covariance / variance.replace(0.0, np.nan)
    alpha = y.rolling(window).mean() - beta * x.rolling(window).mean()
    return pd.DataFrame({"beta": beta, "alpha": alpha}).dropna()


def lead_lag(
    leader: pd.Series, follower: pd.Series, max_lag: int, sessions: pd.Series | None
) -> list[dict[str, float | int | None]]:
    """Correlation of the leader's return with the follower's ``lag`` steps later.

    A positive lag pairs the leader at t with the follower at t + lag; a
    negative one, the follower first. With ``sessions`` given (intraday
    returns), a shift never reaches into another session.
    """
    rows: list[dict[str, float | int | None]] = []
    for lag in range(-max_lag, max_lag + 1):
        if sessions is None:
            later = follower.shift(-lag)
        else:
            later = follower.groupby(sessions).shift(-lag)
        pair = pd.concat([leader, later], axis=1).dropna().to_numpy(dtype=float)
        cell = correlate(pair[:, 0], pair[:, 1], "pearson")
        band = Z_95 / math.sqrt(cell.n) if cell.n else None
        rows.append({"lag": lag, "r": cell.r, "n": cell.n, "p_value": cell.p_value, "band": band})
    return rows
