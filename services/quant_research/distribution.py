"""Return distribution: shape, normality tests, fitted curves, tails and what follows.

Nothing here assumes returns are normal. The normal curve is drawn only to
show how far the data departs from it, beside a Student-t fitted by maximum
likelihood, and every test states its null hypothesis so a small p-value is
read the right way round.
"""

from __future__ import annotations

import math
import warnings
from typing import Any

import numpy as np
import pandas as pd
from scipy import stats

from services.quant_research.measures import finite, histogram, proportion, stamps, summary

#: Shapiro-Wilk's p-value is only accurate up to this many observations.
SHAPIRO_MAX = 5000
QQ_POINTS = 300
TAIL_SIGMAS = (2.0, 3.0, 4.0)
EXTREMES = 5


def _test(name: str, statistic: float, p_value: float | None, null: str) -> dict[str, Any]:
    return {
        "name": name,
        "statistic": float(statistic),
        "p_value": None if p_value is None else float(p_value),
        "null": null,
        "rejected_at_5pct": None if p_value is None else bool(p_value < 0.05),
    }


def normality_tests(data: np.ndarray) -> list[dict[str, Any]]:
    """Jarque-Bera, D'Agostino-Pearson, Shapiro-Wilk, Anderson-Darling and Lilliefors."""
    from statsmodels.stats.diagnostic import lilliefors

    null = "Returns are normally distributed"
    n = data.size
    out = []
    jb = stats.jarque_bera(data)
    out.append(_test("Jarque-Bera", jb.statistic, jb.pvalue, null))
    if n >= 20:
        k2 = stats.normaltest(data)
        out.append(_test("D'Agostino-Pearson K2", k2.statistic, k2.pvalue, null))
    if 3 <= n <= SHAPIRO_MAX:
        sw = stats.shapiro(data)
        out.append(_test("Shapiro-Wilk", sw.statistic, sw.pvalue, null))
    # Interpolated from tabulated critical values, so it is clipped to 0.01-0.15.
    ad = stats.anderson(data, dist="norm", method="interpolate")
    out.append(_test("Anderson-Darling", ad.statistic, ad.pvalue, null))
    if n >= 5:
        ks_stat, ks_p = lilliefors(data, dist="norm", pvalmethod="table")
        out.append(_test("Lilliefors (Kolmogorov-Smirnov, fitted normal)", ks_stat, ks_p, null))
    return out


def fits(data: np.ndarray) -> dict[str, Any]:
    """Normal and Student-t fitted by maximum likelihood, compared by AIC."""
    mu, sigma = float(data.mean()), float(data.std(ddof=0))
    normal_ll = float(stats.norm.logpdf(data, mu, sigma).sum())
    with warnings.catch_warnings():
        warnings.simplefilter("ignore", RuntimeWarning)
        df, loc, scale = stats.t.fit(data)
    t_ll = float(stats.t.logpdf(data, df, loc, scale).sum())
    normal_aic = 4 - 2 * normal_ll
    t_aic = 6 - 2 * t_ll
    return {
        "normal": {"mean": mu, "std": sigma, "log_likelihood": normal_ll, "aic": normal_aic},
        "student_t": {
            "df": float(df),
            "loc": float(loc),
            "scale": float(scale),
            "log_likelihood": t_ll,
            "aic": t_aic,
        },
        "better_fit": "Student-t" if t_aic < normal_aic else "Normal",
    }


def curves(data: np.ndarray, fitted: dict[str, Any], bins: int = 60) -> dict[str, Any]:
    """The histogram, with both fitted densities scaled to its counts."""
    hist = histogram(data, bins)
    centers = np.asarray(hist["centers"], dtype=float)
    width = hist["width"] or 0.0
    normal = fitted["normal"]
    t_fit = fitted["student_t"]
    scale = data.size * width
    hist["normal"] = (stats.norm.pdf(centers, normal["mean"], normal["std"]) * scale).tolist()
    hist["student_t"] = (
        stats.t.pdf(centers, t_fit["df"], t_fit["loc"], t_fit["scale"]) * scale
    ).tolist()
    return hist


def qq(data: np.ndarray) -> dict[str, list[float]]:
    """Standardised sample quantiles against normal ones, thinned evenly by rank."""
    ordered = np.sort((data - data.mean()) / data.std(ddof=1))
    n = ordered.size
    probs = (np.arange(1, n + 1) - 0.5) / n
    theory = stats.norm.ppf(probs)
    pick = np.unique(np.linspace(0, n - 1, min(QQ_POINTS, n)).round().astype(int))
    return {"theoretical": theory[pick].tolist(), "sample": ordered[pick].tolist()}


def tails(data: np.ndarray) -> list[dict[str, Any]]:
    """Moves beyond k standard deviations, counted against what a normal predicts."""
    z = (data - data.mean()) / data.std(ddof=1)
    rows = []
    for k in TAIL_SIGMAS:
        observed = int((np.abs(z) > k).sum())
        expected = data.size * 2 * stats.norm.sf(k)
        rows.append(
            {
                "sigma": k,
                "observed": observed,
                "up": int((z > k).sum()),
                "down": int((z < -k).sum()),
                "normal_expected": float(expected),
                "ratio": observed / expected if expected > 0 else None,
            }
        )
    return rows


def extremes(values: pd.Series) -> dict[str, list[dict[str, Any]]]:
    """The largest moves each way, with the candle they printed on."""
    ordered = values.sort_values()
    worst, best = ordered.iloc[:EXTREMES], ordered.iloc[::-1].iloc[:EXTREMES]
    return {
        "best": [
            {"at": at, "value": float(v)} for at, v in zip(stamps(best.index), best, strict=True)
        ],
        "worst": [
            {"at": at, "value": float(v)} for at, v in zip(stamps(worst.index), worst, strict=True)
        ],
    }


def _following(nxt: pd.Series, mask: pd.Series, label: str) -> dict[str, Any]:
    picked = finite(nxt[mask])
    return {
        "condition": label,
        "n": int(picked.size),
        "mean": float(picked.mean()) if picked.size else None,
        "median": float(np.median(picked)) if picked.size else None,
        "up": proportion(int((picked > 0).sum()), int(picked.size)),
    }


def conditional(values: pd.Series) -> dict[str, Any]:
    """The next return after up, down and large moves.

    Large means beyond two standard deviations of the whole sample, which uses
    the full period's spread: this describes the history, it is not a signal
    that could have been traded as it happened.
    """
    nxt = values.shift(-1)
    sigma = float(values.std(ddof=1))
    rows = [
        _following(nxt, values > 0, "After an up candle"),
        _following(nxt, values < 0, "After a down candle"),
        _following(nxt, values > 2 * sigma, "After a rise beyond 2 standard deviations"),
        _following(nxt, values < -2 * sigma, "After a fall beyond 2 standard deviations"),
        _following(nxt, pd.Series(True, index=values.index), "After any candle"),
    ]
    after_up, after_down = finite(nxt[values > 0]), finite(nxt[values < 0])
    test = None
    if after_up.size > 2 and after_down.size > 2:
        welch = stats.ttest_ind(after_up, after_down, equal_var=False)
        test = _test(
            "Welch t-test, after up against after down",
            welch.statistic,
            welch.pvalue,
            "The next return has the same mean after up and down candles",
        )
    return {"rows": rows, "test": test}


def report(values: pd.Series, other_kind: pd.Series) -> dict[str, Any]:
    """The returns section, for returns of the chosen kind and of the other kind."""
    data = finite(values)
    if data.size < 8:
        return {"n": int(data.size)}
    fitted = fits(data)
    zero = int((data == 0).sum())
    std = float(data.std(ddof=1))
    return {
        "n": int(data.size),
        "summary": summary(data),
        "other_kind": summary(other_kind),
        "probabilities": {
            "positive": proportion(int((data > 0).sum()), data.size),
            "negative": proportion(int((data < 0).sum()), data.size),
            "zero": proportion(zero, data.size),
        },
        "tests": normality_tests(data),
        "fits": fitted,
        "histogram": curves(data, fitted),
        "qq": qq(data),
        "tails": tails(data),
        "extremes": extremes(values.dropna()),
        "conditional": conditional(values.dropna()),
        "std": std,
        "mean_over_std": float(data.mean()) / std if std > 0 and math.isfinite(std) else None,
    }
