import { useMemo, useState } from 'react'
import { Input } from '@/components/ui/input'
import { DataTable, Panel } from './parts'

interface Metric {
  name: string
  section: string
  formula: string
  inputs: string
  unit: string
  missing: string
  limits: string
}

const PREV = 'previous close; intraday: same session only'

/**
 * Every metric the terminal shows: what it is, how it is computed, what it
 * needs, its unit, how missing data is treated and what it cannot tell you.
 */
const METRICS: Metric[] = [
  {
    name: 'Simple return',
    section: 'Returns',
    formula: 'C(t) / C(t-1) - 1',
    inputs: `Close; ${PREV}`,
    unit: '% per candle',
    missing: 'A missing candle is skipped, never filled with zero',
    limits: 'Does not add across candles',
  },
  {
    name: 'Log return',
    section: 'Returns',
    formula: 'ln(C(t) / C(t-1))',
    inputs: `Close; ${PREV}`,
    unit: '% per candle',
    missing: 'As simple return',
    limits: 'Adds across time, not across instruments',
  },
  {
    name: 'Skew',
    section: 'Returns',
    formula: 'Adjusted Fisher-Pearson third standardised moment',
    inputs: 'Returns',
    unit: 'none',
    missing: 'NaN dropped',
    limits: 'Driven by a few extreme candles',
  },
  {
    name: 'Excess kurtosis',
    section: 'Returns',
    formula: 'Fourth standardised moment minus 3 (bias-corrected)',
    inputs: 'Returns',
    unit: 'none',
    missing: 'NaN dropped',
    limits: '0 for a normal; unstable on short samples',
  },
  {
    name: 'Jarque-Bera',
    section: 'Returns',
    formula: 'n/6 (S^2 + K^2/4)',
    inputs: 'Returns',
    unit: 'chi-square(2)',
    missing: 'NaN dropped',
    limits: 'Rejects almost always on long samples',
  },
  {
    name: 'Shapiro-Wilk',
    section: 'Returns',
    formula: 'W statistic',
    inputs: 'Returns',
    unit: 'p-value',
    missing: 'NaN dropped',
    limits: 'Not run above 5000 returns',
  },
  {
    name: 'Anderson-Darling',
    section: 'Returns',
    formula: 'Weighted squared EDF distance, normal',
    inputs: 'Returns',
    unit: 'p-value',
    missing: 'NaN dropped',
    limits: 'p-value interpolated, clipped to 0.01 to 0.15',
  },
  {
    name: 'Lilliefors',
    section: 'Returns',
    formula: 'Kolmogorov-Smirnov with fitted mean and std',
    inputs: 'Returns',
    unit: 'p-value',
    missing: 'NaN dropped',
    limits: 'Least powerful of the five',
  },
  {
    name: 'Student-t fit',
    section: 'Returns',
    formula: 'Maximum likelihood df, loc, scale; compared by AIC',
    inputs: 'Returns',
    unit: 'df',
    missing: 'NaN dropped',
    limits: 'Symmetric: ignores skew',
  },
  {
    name: 'Tail ratio',
    section: 'Returns',
    formula: 'Count beyond k std dev / n x 2 x P(Z > k)',
    inputs: 'Returns',
    unit: 'ratio',
    missing: 'NaN dropped',
    limits: 'Above 1 means fatter tails than normal',
  },
  {
    name: 'Body, wicks, range',
    section: 'Price statistics',
    formula: '|C-O|, H-max(O,C), min(O,C)-L, H-L',
    inputs: 'OHLC',
    unit: 'points or % of open',
    missing: 'Invalid candles removed first',
    limits: 'Within one candle only',
  },
  {
    name: 'True range',
    section: 'Price statistics',
    formula: 'max(H-L, |H-C(t-1)|, |L-C(t-1)|)',
    inputs: `OHLC; ${PREV}`,
    unit: 'points or % of previous close',
    missing: 'First candle of a session has none intraday',
    limits: '',
  },
  {
    name: 'Close location value',
    section: 'Price statistics',
    formula: '((C-L) - (H-C)) / (H-L)',
    inputs: 'OHLC',
    unit: '-1 to +1',
    missing: 'Undefined when H = L',
    limits: '',
  },
  {
    name: 'Doji',
    section: 'Price statistics',
    formula: '|C-O| <= 10% of (H-L)',
    inputs: 'OHLC',
    unit: 'share of candles',
    missing: '',
    limits: 'Threshold is a convention',
  },
  {
    name: 'Inside / outside bar',
    section: 'Price statistics',
    formula: 'H < H(t-1) and L > L(t-1) / H > H(t-1) and L < L(t-1)',
    inputs: 'High, low',
    unit: 'share of pairs',
    missing: 'Intraday pairs never span sessions',
    limits: 'Strict inequalities',
  },
  {
    name: 'Streak continuation',
    section: 'Price statistics',
    formula: 'Runs reaching k+1 / finished runs reaching k',
    inputs: 'Open, close',
    unit: '% with Wilson 95% interval',
    missing: 'The run still open is excluded',
    limits: 'Describes history only',
  },
  {
    name: 'Close-to-close volatility',
    section: 'Volatility',
    formula: 'std(ln C(t)/C(t-1)) x sqrt(periods a year)',
    inputs: 'Close',
    unit: '% a year',
    missing: 'Skips session breaks intraday',
    limits: 'Ignores the range inside a candle',
  },
  {
    name: 'Parkinson',
    section: 'Volatility',
    formula: 'sqrt(mean(ln(H/L)^2) / (4 ln 2)) x sqrt(P)',
    inputs: 'High, low',
    unit: '% a year',
    missing: '',
    limits: 'Assumes no drift and no gaps',
  },
  {
    name: 'Garman-Klass',
    section: 'Volatility',
    formula: 'sqrt(mean(0.5 ln(H/L)^2 - (2 ln 2 - 1) ln(C/O)^2)) x sqrt(P)',
    inputs: 'OHLC',
    unit: '% a year',
    missing: '',
    limits: 'Assumes no drift and no gaps',
  },
  {
    name: 'Rogers-Satchell',
    section: 'Volatility',
    formula: 'sqrt(mean(ln(H/C)ln(H/O) + ln(L/C)ln(L/O))) x sqrt(P)',
    inputs: 'OHLC',
    unit: '% a year',
    missing: '',
    limits: 'Allows drift, ignores gaps',
  },
  {
    name: 'Yang-Zhang',
    section: 'Volatility',
    formula:
      'sqrt(var(overnight) + k var(open-close) + (1-k) RS) x sqrt(P), k = 0.34 / (1.34 + (n+1)/(n-1))',
    inputs: `OHLC; ${PREV}`,
    unit: '% a year',
    missing: 'Needs the previous close',
    limits: 'Most efficient with gaps and drift',
  },
  {
    name: 'ATR',
    section: 'Volatility',
    formula: "Wilder's smoothing of true range, alpha = 1/14",
    inputs: 'OHLC',
    unit: 'points and % of close',
    missing: 'Starts after 14 candles',
    limits: '',
  },
  {
    name: 'Volatility regime',
    section: 'Volatility',
    formula:
      'Rolling vol percentile among values up to that candle: <33 Low, >67 High; short (5) / long ratio >1.2 expanding, <0.8 contracting',
    inputs: 'Returns',
    unit: 'state',
    missing: 'Needs one window of history',
    limits: 'Thresholds are conventions; no look-ahead',
  },
  {
    name: 'ARCH-LM, Ljung-Box on r^2',
    section: 'Volatility',
    formula: "Engle's LM test, 5 lags; Q statistic at lag 10",
    inputs: 'Returns',
    unit: 'p-value',
    missing: '',
    limits: 'Rejection means volatility clusters',
  },
  {
    name: 'GARCH family',
    section: 'Volatility',
    formula: 'ARCH(1), GARCH(1,1), GJR-GARCH(1,1,1), EGARCH(1,1,1), Student-t errors, MLE',
    inputs: 'Daily, weekly or monthly log returns, 250 or more',
    unit: 'parameters, AIC, BIC',
    missing: '',
    limits: 'Model output, not a forecast to trade',
  },
  {
    name: 'Persistence, half-life',
    section: 'Volatility',
    formula: 'alpha + beta (+ gamma/2 for GJR; beta for EGARCH); ln 0.5 / ln persistence',
    inputs: 'GARCH fit',
    unit: 'candles',
    missing: '',
    limits: 'Undefined at persistence 1 or more',
  },
  {
    name: 'Slot statistics',
    section: 'Intraday',
    formula: 'Per candle start time: close / open - 1 of that candle across sessions',
    inputs: 'Intraday OHLCV',
    unit: '%',
    missing: 'Slots printed by fewer than half the sessions are dropped',
    limits: 'Regular session only',
  },
  {
    name: 'Latest session z-score',
    section: 'Intraday',
    formula: '(today from open - mean of earlier sessions) / their std',
    inputs: 'Intraday close',
    unit: 'z',
    missing: 'Latest session excluded from its history',
    limits: '|z| > 2 flagged, not a signal',
  },
  {
    name: 'Opening range breakout',
    section: 'Intraday',
    formula: 'Later high above / low below the first N minutes range',
    inputs: 'Intraday OHLC',
    unit: '% of sessions',
    missing: 'Sessions with no later candle skipped',
    limits: '',
  },
  {
    name: 'Gap and fill',
    section: 'Gaps and ranges',
    formula: 'O / C(t-1) - 1; filled when L <= C(t-1) (gap up) or H >= C(t-1) (gap down)',
    inputs: 'Daily OHLC',
    unit: '% of sessions',
    missing: '',
    limits: 'Same session only; time to fill needs minute data',
  },
  {
    name: 'Range expansion',
    section: 'Gaps and ranges',
    formula: '(H-L) / mean of the previous N sessions (H-L)',
    inputs: 'Daily OHLC',
    unit: 'x',
    missing: 'Needs N earlier sessions',
    limits: '',
  },
  {
    name: 'ACF / PACF',
    section: 'Time series',
    formula: 'Sample autocorrelation; Yule-Walker partial autocorrelation',
    inputs: 'Log returns',
    unit: '-1 to 1',
    missing: '',
    limits: 'Bands are 95% for each lag, not jointly',
  },
  {
    name: 'ADF, Phillips-Perron, KPSS',
    section: 'Time series',
    formula: 'Unit-root (ADF, PP) and stationarity (KPSS) tests, constant trend',
    inputs: 'Log price, returns',
    unit: 'p-value',
    missing: '',
    limits: 'Read together; nulls are opposite',
  },
  {
    name: 'Variance ratio',
    section: 'Time series',
    formula: 'Lo-MacKinlay, heteroskedasticity-robust, overlapping',
    inputs: 'Log price',
    unit: 'ratio, p-value',
    missing: '',
    limits: '1 for a random walk',
  },
  {
    name: 'Hurst exponent',
    section: 'Time series',
    formula: 'Slope of log mean R/S on log window size, doubling windows from 8',
    inputs: 'Log returns',
    unit: 'none',
    missing: '',
    limits: 'Biased up on short samples; compare with DFA',
  },
  {
    name: 'Runs test',
    section: 'Time series',
    formula: 'Wald-Wolfowitz on return signs, zeros dropped',
    inputs: 'Returns',
    unit: 'z, p-value',
    missing: '',
    limits: 'Direction only, not size',
  },
  {
    name: 'Sharpe, Sortino',
    section: 'Risk',
    formula: '(mean - rf) x P / (std x sqrt(P)); downside uses min(excess, 0)',
    inputs: 'Simple returns, risk-free rate',
    unit: 'ratio',
    missing: '',
    limits: 'Assumes returns are comparable over time',
  },
  {
    name: 'Calmar, Omega, gain to pain',
    section: 'Risk',
    formula: 'CAGR / |max DD|; sum gains / sum losses over rf; sum r / sum |losses|',
    inputs: 'Close, returns',
    unit: 'ratio',
    missing: '',
    limits: 'Sensitive to the period chosen',
  },
  {
    name: 'VaR, expected shortfall',
    section: 'Risk',
    formula:
      'Historical quantile; normal mu + z sigma; Cornish-Fisher adds skew and kurtosis; ES = mean beyond VaR',
    inputs: 'Simple returns',
    unit: '% loss per candle',
    missing: '',
    limits: 'One candle, one unit held',
  },
  {
    name: 'Ulcer index, CDaR',
    section: 'Risk',
    formula: 'sqrt(mean(drawdown %^2)); mean of the worst 5% of drawdowns',
    inputs: 'Close',
    unit: '% ',
    missing: '',
    limits: '',
  },
  {
    name: 'Beta, alpha, capture',
    section: 'Risk',
    formula: 'cov / var of benchmark; Jensen alpha; mean return in up and down benchmark candles',
    inputs: 'Common candles of both',
    unit: 'ratio, % a year',
    missing: 'Only candles both printed',
    limits: 'Association, not causation',
  },
  {
    name: 'Seasonal tests',
    section: 'Seasonality',
    formula:
      'Kruskal-Wallis and ANOVA across groups; Welch t and Mann-Whitney for effects; Benjamini-Hochberg adjustment',
    inputs: 'Daily returns',
    unit: 'p-value',
    missing: 'Partial first and last months are not labelled',
    limits: 'Describes history; needs out-of-sample testing',
  },
]

export function MetricReference() {
  const [query, setQuery] = useState('')
  const rows = useMemo(() => {
    const q = query.trim().toLowerCase()
    return q
      ? METRICS.filter((m) => `${m.name} ${m.section} ${m.formula}`.toLowerCase().includes(q))
      : METRICS
  }, [query])
  return (
    <Panel
      title="Metric reference"
      note="Every metric the terminal shows, with its formula, inputs, unit, how missing data is handled and what it cannot tell you. P is periods a year: 252 sessions, 52 weeks, 12 months, or 252 x ceil(375 / minutes) intraday candles."
      actions={
        <Input
          className="h-8 w-56"
          placeholder="Search metrics"
          aria-label="Search metrics"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
      }
    >
      <DataTable
        header={['Metric', 'Section', 'Definition', 'Inputs', 'Unit', 'Missing data', 'Limits']}
        rows={rows.map((m) => [
          <span key="n" className="font-medium">
            {m.name}
          </span>,
          m.section,
          <span key="f" className="block min-w-64 whitespace-normal font-mono text-[11px]">
            {m.formula}
          </span>,
          <span key="i" className="block min-w-40 whitespace-normal">
            {m.inputs}
          </span>,
          m.unit,
          <span key="m" className="block min-w-40 whitespace-normal">
            {m.missing || '-'}
          </span>,
          <span key="l" className="block min-w-40 whitespace-normal">
            {m.limits || '-'}
          </span>,
        ])}
      />
    </Panel>
  )
}
