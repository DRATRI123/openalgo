"""Volatility: five estimators, rolling windows, clustering, regimes and GARCH models.

Every volatility is annualised by the square root of the timeframe's periods
a year (252 sessions for daily candles, ceil(375 / length) candles a session
for intraday ones), and every regime is assigned from data up to that candle
only.
"""

from __future__ import annotations

import math
import warnings
from typing import Any

import numpy as np
import pandas as pd

from services.quant_research.measures import (
    Z_95,
    expanding_rank,
    histogram,
    line,
    percentile_rank,
    summary,
)

WINDOWS: tuple[int, ...] = (5, 10, 14, 20, 30, 50, 100, 200)
ATR_WINDOW = 14
CLUSTER_LAGS = 20
#: Regime boundaries on the expanding percentile of rolling volatility.
LOW_PCT, HIGH_PCT = 33.3, 66.7
#: Short-over-long volatility above or below these is expansion or contraction.
EXPANSION, CONTRACTION = 1.2, 0.8
SHORT_WINDOW = 5
GARCH_MIN = 250
LN2 = math.log(2.0)


def _linked(frame: pd.DataFrame, intraday: bool) -> pd.Series:
    if not intraday:
        return pd.Series(True, index=frame.index)
    day = pd.Series(frame.index.normalize(), index=frame.index)
    return day == day.shift(1)


def components(frame: pd.DataFrame, intraday: bool) -> pd.DataFrame:
    """Per-candle log terms every estimator is built from."""
    o, h, low, c = (np.log(frame[col].astype(float)) for col in ("open", "high", "low", "close"))
    linked = _linked(frame, intraday)
    prev_c = c.shift(1).where(linked)
    return pd.DataFrame(
        {
            "close_to_close": c - prev_c,
            "overnight": o - prev_c,
            "open_to_close": c - o,
            "hl": h - low,
            "rs": (h - c) * (h - o) + (low - c) * (low - o),
            "gk": 0.5 * (h - low) ** 2 - (2 * LN2 - 1) * (c - o) ** 2,
        },
        index=frame.index,
    )


def _yang_zhang_var(parts: pd.DataFrame) -> float | None:
    usable = parts.dropna(subset=["overnight"])
    n = len(usable)
    if n < 3:
        return None
    k = 0.34 / (1.34 + (n + 1) / (n - 1))
    overnight = float(usable["overnight"].var(ddof=1))
    open_close = float(usable["open_to_close"].var(ddof=1))
    rs = float(usable["rs"].mean())
    return overnight + k * open_close + (1 - k) * rs


def estimators(frame: pd.DataFrame, intraday: bool, periods: float) -> dict[str, float | None]:
    """Annualised volatility over the whole sample, by each estimator."""
    parts = components(frame, intraday)

    def annual(variance: float | None) -> float | None:
        if variance is None or not math.isfinite(variance) or variance < 0:
            return None
        return math.sqrt(variance * periods)

    cc = parts["close_to_close"].dropna()
    return {
        "close_to_close": annual(float(cc.var(ddof=1)) if len(cc) > 1 else None),
        "parkinson": annual(float((parts["hl"] ** 2).mean() / (4 * LN2))),
        "garman_klass": annual(float(parts["gk"].mean())),
        "rogers_satchell": annual(float(parts["rs"].mean())),
        "yang_zhang": annual(_yang_zhang_var(parts)),
    }


def rolling_estimators(parts: pd.DataFrame, window: int, periods: float) -> pd.DataFrame:
    """Each estimator over a rolling window of candles, annualised."""
    roll = parts.rolling(window, min_periods=window)
    k = 0.34 / (1.34 + (window + 1) / (window - 1))
    yz = (
        parts["overnight"].rolling(window, min_periods=window).var()
        + k * parts["open_to_close"].rolling(window, min_periods=window).var()
        + (1 - k) * roll["rs"].mean()
    )
    out = pd.DataFrame(
        {
            "close_to_close": parts["close_to_close"].rolling(window, min_periods=window).std(),
            "parkinson": np.sqrt(
                (parts["hl"] ** 2).rolling(window, min_periods=window).mean() / (4 * LN2)
            ),
            "garman_klass": np.sqrt(roll["gk"].mean().clip(lower=0)),
            "rogers_satchell": np.sqrt(roll["rs"].mean().clip(lower=0)),
            "yang_zhang": np.sqrt(yz.clip(lower=0)),
        }
    )
    return out * math.sqrt(periods)


def atr(frame: pd.DataFrame, intraday: bool, window: int = ATR_WINDOW) -> pd.DataFrame:
    """True range and Wilder's average true range, in points and percent of close."""
    prev = frame["close"].shift(1).where(_linked(frame, intraday))
    true_range = pd.concat(
        [frame["high"] - frame["low"], (frame["high"] - prev).abs(), (frame["low"] - prev).abs()],
        axis=1,
    ).max(axis=1)
    average = true_range.ewm(alpha=1 / window, adjust=False, min_periods=window).mean()
    return pd.DataFrame(
        {
            "true_range": true_range,
            "true_range_pct": true_range / frame["close"] * 100.0,
            "atr": average,
            "atr_pct": average / frame["close"] * 100.0,
        }
    )


def window_table(returns: pd.Series, periods: float) -> list[dict[str, Any]]:
    """Close-to-close volatility at every standard window: now, and its own history."""
    rows = []
    for window in WINDOWS:
        rolling = returns.rolling(window, min_periods=window).std() * math.sqrt(periods)
        history = rolling.dropna()
        if history.empty:
            continue
        current = float(history.iloc[-1])
        rows.append(
            {
                "window": window,
                "current": current,
                "percentile": percentile_rank(history, current),
                "min": float(history.min()),
                "median": float(history.median()),
                "max": float(history.max()),
                "observations": len(history),
            }
        )
    return rows


def clustering(returns: pd.Series) -> dict[str, Any]:
    """Whether large moves bunch together: autocorrelation of |r| and r^2, and ARCH tests."""
    from statsmodels.stats.diagnostic import acorr_ljungbox, het_arch
    from statsmodels.tsa.stattools import acf

    data = returns.dropna().to_numpy(dtype=float)
    lags = min(CLUSTER_LAGS, data.size // 4)
    if lags < 2:
        return {"lags": 0}
    band = Z_95 / math.sqrt(data.size)
    squared = data**2
    lb = acorr_ljungbox(squared, lags=[min(10, lags)], return_df=True)
    lm_stat, lm_p, _, _ = het_arch(data - data.mean(), nlags=min(5, lags))
    return {
        "lags": list(range(1, lags + 1)),
        "abs_acf": acf(np.abs(data), nlags=lags, fft=True)[1:].tolist(),
        "squared_acf": acf(squared, nlags=lags, fft=True)[1:].tolist(),
        "band": band,
        "ljung_box_squared": {
            "lag": int(lb.index[0]),
            "statistic": float(lb["lb_stat"].iloc[0]),
            "p_value": float(lb["lb_pvalue"].iloc[0]),
            "null": "Squared returns are not autocorrelated",
        },
        "arch_lm": {
            "lags": min(5, lags),
            "statistic": float(lm_stat),
            "p_value": float(lm_p),
            "null": "No ARCH effect: variance does not depend on past shocks",
        },
    }


def _state(rank: float, ratio: float) -> tuple[str, str]:
    level = "Low" if rank < LOW_PCT else "High" if rank > HIGH_PCT else "Normal"
    trend = "Expanding" if ratio > EXPANSION else "Contracting" if ratio < CONTRACTION else "Steady"
    return level, trend


def regimes(returns: pd.Series, window: int, periods: float) -> dict[str, Any]:
    """Low, normal and high volatility, each candle judged on data up to it."""
    rolling = returns.rolling(window, min_periods=window).std() * math.sqrt(periods)
    short = returns.rolling(SHORT_WINDOW, min_periods=SHORT_WINDOW).std() * math.sqrt(periods)
    rank = expanding_rank(rolling, min_periods=window)
    frame = pd.DataFrame({"rank": rank, "ratio": short / rolling}).dropna()
    if frame.empty:
        return {"available": False}
    levels = pd.Series(
        np.where(
            frame["rank"] < LOW_PCT, "Low", np.where(frame["rank"] > HIGH_PCT, "High", "Normal")
        ),
        index=frame.index,
    )
    names = ["Low", "Normal", "High"]
    nxt = levels.shift(-1)
    matrix = []
    for name in names:
        here = levels[(levels == name) & nxt.notna()]
        total = len(here)
        matrix.append(
            [
                (int((nxt[here.index] == other).sum()) / total * 100.0) if total else None
                for other in names
            ]
        )
    spells = (levels != levels.shift(1)).cumsum()
    durations = levels.groupby(spells).agg(["first", "size"])
    level, trend = _state(float(frame["rank"].iloc[-1]), float(frame["ratio"].iloc[-1]))
    return {
        "available": True,
        "current": {
            "level": level,
            "trend": trend,
            "percentile": float(frame["rank"].iloc[-1]),
            "short_over_long": float(frame["ratio"].iloc[-1]),
        },
        "share": {name: float((levels == name).mean() * 100.0) for name in names},
        "transitions": {"states": names, "matrix": matrix},
        "durations": {
            name: summary(durations.loc[durations["first"] == name, "size"]) for name in names
        },
        "percentile_line": line(frame["rank"]),
    }


def report(frame: pd.DataFrame, intraday: bool, periods: float, window: int) -> dict[str, Any]:
    """The volatility section."""
    parts = components(frame, intraday)
    returns = parts["close_to_close"].dropna()
    rolling = rolling_estimators(parts, window, periods)
    ranges = atr(frame, intraday)
    current = rolling.dropna(how="all")
    latest = current.iloc[-1] if not current.empty else pd.Series(dtype=float)
    selected = rolling["close_to_close"].dropna()
    return {
        "window": window,
        "periods_per_year": periods,
        "full_sample": estimators(frame, intraday, periods),
        "current": {k: (float(v) if pd.notna(v) else None) for k, v in latest.items()},
        "current_percentile": (
            percentile_rank(selected, float(selected.iloc[-1])) if len(selected) else None
        ),
        "lines": {name: line(rolling[name]) for name in rolling.columns},
        "windows": window_table(returns, periods),
        "atr": {
            "window": ATR_WINDOW,
            "current_points": _last(ranges["atr"]),
            "current_pct": _last(ranges["atr_pct"]),
            "true_range_pct": summary(ranges["true_range_pct"]),
            "true_range_histogram": histogram(ranges["true_range_pct"], 40),
            "atr_pct_line": line(ranges["atr_pct"]),
        },
        "clustering": clustering(returns),
        "regimes": regimes(returns, window, periods),
    }


def _last(series: pd.Series) -> float | None:
    clean = series.dropna()
    return float(clean.iloc[-1]) if len(clean) else None


def realized_by_session(frame: pd.DataFrame) -> dict[str, Any]:
    """Each session's realised volatility from its intraday returns, annualised by 252."""
    parts = components(frame, intraday=True)
    squared = parts["close_to_close"].dropna() ** 2
    per_day = np.sqrt(squared.groupby(squared.index.normalize()).sum() * 252.0)
    return {"summary": summary(per_day), "line": line(per_day), "sessions": len(per_day)}


# GARCH family ------------------------------------------------------------------

_MODELS: tuple[tuple[str, dict[str, Any]], ...] = (
    ("ARCH(1)", {"vol": "ARCH", "p": 1}),
    ("GARCH(1,1)", {"vol": "GARCH", "p": 1, "q": 1}),
    ("GJR-GARCH(1,1,1)", {"vol": "GARCH", "p": 1, "o": 1, "q": 1}),
    ("EGARCH(1,1,1)", {"vol": "EGARCH", "p": 1, "o": 1, "q": 1}),
)


def _persistence(name: str, params: pd.Series) -> float | None:
    alpha = float(params.get("alpha[1]", 0.0))
    beta = float(params.get("beta[1]", 0.0))
    gamma = float(params.get("gamma[1]", 0.0))
    if name.startswith("EGARCH"):
        return beta
    if name.startswith("GJR"):
        return alpha + beta + gamma / 2
    return alpha + beta


def _fit(name: str, spec: dict[str, Any], scaled: np.ndarray, periods: float) -> dict[str, Any]:
    from arch import arch_model
    from statsmodels.stats.diagnostic import acorr_ljungbox

    model = arch_model(scaled, mean="constant", dist="t", **spec)
    with warnings.catch_warnings():
        warnings.simplefilter("ignore")
        result = model.fit(disp="off", show_warning=False)
    params = result.params
    persistence = _persistence(name, params)
    half_life = (
        math.log(0.5) / math.log(persistence)
        if persistence is not None and 0 < persistence < 1
        else None
    )
    unconditional = None
    if not name.startswith("EGARCH") and persistence is not None and persistence < 1:
        unconditional = (
            math.sqrt(float(params["omega"]) / (1 - persistence)) / 100 * math.sqrt(periods)
        )
    std_resid = pd.Series(result.std_resid).dropna().to_numpy()
    lb = acorr_ljungbox(std_resid, lags=[10], return_df=True)
    lb_sq = acorr_ljungbox(std_resid**2, lags=[10], return_df=True)
    forecast = result.forecast(horizon=1, reindex=False).variance.iloc[-1, 0]
    return {
        "model": name,
        "converged": bool(result.convergence_flag == 0),
        "parameters": [
            {
                "name": key,
                "value": float(params[key]),
                "std_error": float(result.std_err[key]),
                "p_value": float(result.pvalues[key]),
            }
            for key in params.index
        ],
        "log_likelihood": float(result.loglikelihood),
        "aic": float(result.aic),
        "bic": float(result.bic),
        "persistence": persistence,
        "half_life": half_life,
        "unconditional_vol": unconditional,
        "next_vol": math.sqrt(float(forecast)) / 100 * math.sqrt(periods),
        "ljung_box_resid_p": float(lb["lb_pvalue"].iloc[0]),
        "ljung_box_sq_resid_p": float(lb_sq["lb_pvalue"].iloc[0]),
        "conditional_vol": result.conditional_volatility / 100 * math.sqrt(periods),
    }


def garch(returns: pd.Series, periods: float) -> dict[str, Any]:
    """ARCH, GARCH, GJR-GARCH and EGARCH with Student-t errors, on percent returns."""
    clean = returns.dropna()
    if len(clean) < GARCH_MIN:
        return {"available": False, "n": len(clean), "minimum": GARCH_MIN}
    scaled = clean.to_numpy(dtype=float) * 100.0
    models = []
    best_vol = None
    best_aic = math.inf
    for name, spec in _MODELS:
        try:
            fitted = _fit(name, spec, scaled, periods)
        except (ValueError, np.linalg.LinAlgError, RuntimeError) as exc:
            models.append({"model": name, "converged": False, "error": type(exc).__name__})
            continue
        vol = fitted.pop("conditional_vol")
        if fitted["converged"] and fitted["aic"] < best_aic:
            best_aic, best_vol = fitted["aic"], (fitted["model"], vol)
        models.append(fitted)
    chart = None
    if best_vol is not None:
        chart = {
            "model": best_vol[0],
            **line(pd.Series(np.asarray(best_vol[1]), index=clean.index)),
        }
    return {
        "available": True,
        "n": len(clean),
        "distribution": "Student-t",
        "models": models,
        "best_by_aic": None if best_vol is None else best_vol[0],
        "conditional_line": chart,
    }
