import type { InstrumentRef, Meta, Num, Period } from '@/api/quant-research'

/** The filters every terminal section shares. */
export interface StudyFilters extends InstrumentRef {
  timeframe: string
  period: Period
  rolling: number
  kind: 'simple' | 'log'
  risk_free: number
  gap_threshold: number
  benchmark: InstrumentRef | null
}

export interface Summary {
  n: number
  mean?: Num
  median?: Num
  std?: Num
  variance?: Num
  min?: Num
  max?: Num
  skew?: Num
  excess_kurtosis?: Num
  percentiles?: Record<string, Num>
}

export interface Proportion {
  count: number
  n: number
  pct: Num
  ci_low: Num
  ci_high: Num
}

export interface Line {
  x: string[]
  y: Num[]
}

export interface Histogram {
  centers: number[]
  counts: number[]
  width: Num
  normal?: number[]
  student_t?: number[]
}

export interface TestRow {
  name: string
  statistic: Num
  p_value: Num
  null: string
  rejected_at_5pct?: boolean | null
}

export interface SectionMeta extends Meta {
  symbol: string
  exchange: string
  timeframe: string
  timeframe_label: string
  candles: number
  first: string | null
  last: string | null
  periods_per_year: number
  rolling: number
  kind: string
  risk_free_pct: number
  benchmark: string | null
}

export interface SectionBase {
  meta: SectionMeta
  quality: Record<string, number>
}

export interface Ratios {
  annual_return: Num
  cagr: Num
  volatility: Num
  downside_deviation: Num
  sharpe: Num
  sortino: Num
  calmar: Num
  omega: Num
  gain_to_pain: Num
  ulcer_index: Num
  conditional_drawdown_95: Num
  max_drawdown: Num
  max_run_up: Num
  time_underwater: Proportion
  downside_frequency: Proportion
  best: Num
  worst: Num
}

export interface Estimators {
  close_to_close: Num
  parkinson: Num
  garman_klass: Num
  rogers_satchell: Num
  yang_zhang: Num
}

export interface RegimeNow {
  level: string
  trend: string
  percentile: Num
  short_over_long: Num
}

export interface OverviewData extends SectionBase {
  first: string
  last: string
  candles: number
  close: number
  change: Num
  change_pct: Num
  period_return: Num
  high: number
  low: number
  off_high_pct: Num
  skew: Num
  excess_kurtosis: Num
  up: Proportion
  ratios: Partial<Ratios>
  estimators: Estimators
  regime: RegimeNow | null
  trend: { length: number; value: number; distance_pct: number; above: boolean }[]
  price: Line
  averages: Record<string, Line>
  drawdown: Line
  returns_line: Line
}

export interface Feature {
  key: string
  label: string
  base: string
  points: Summary | null
  percent: Summary
}

export interface StreakSide {
  runs: number
  longest: number
  mean_length: Num
  current: number
  continuation: (Proportion & { length: number; runs: number })[]
}

export interface CandlesData extends SectionBase {
  features: Feature[]
  clv: Summary
  clv_histogram: Histogram
  range_histogram: Histogram
  types: {
    bullish: Proportion
    bearish: Proportion
    unchanged: Proportion
    doji: Proportion
    inside_bar: Proportion
    outside_bar: Proportion
    doji_body_share: number
  }
  streaks: { bullish: StreakSide; bearish: StreakSide }
  candles: number
}

export interface Following {
  condition: string
  n: number
  mean: Num
  median: Num
  up: Proportion
}

export interface ReturnsData extends SectionBase {
  n: number
  kind?: string
  summary?: Summary
  other_kind?: Summary
  probabilities?: { positive: Proportion; negative: Proportion; zero: Proportion }
  tests?: TestRow[]
  fits?: {
    normal: { mean: number; std: number; log_likelihood: number; aic: number }
    student_t: { df: number; loc: number; scale: number; log_likelihood: number; aic: number }
    better_fit: string
  }
  histogram?: Histogram
  qq?: { theoretical: number[]; sample: number[] }
  tails?: {
    sigma: number
    observed: number
    up: number
    down: number
    normal_expected: number
    ratio: Num
  }[]
  extremes?: { best: { at: string; value: number }[]; worst: { at: string; value: number }[] }
  conditional?: { rows: Following[]; test: TestRow | null }
}

export interface WindowRow {
  window: number
  current: number
  percentile: Num
  min: number
  median: number
  max: number
  observations: number
}

export interface Regimes {
  available: boolean
  current?: RegimeNow
  share?: Record<string, number>
  transitions?: { states: string[]; matrix: Num[][] }
  durations?: Record<string, Summary>
  percentile_line?: Line
}

export interface VolatilityData extends SectionBase {
  window: number
  full_sample: Estimators
  current: Partial<Estimators>
  current_percentile: Num
  lines: Record<keyof Estimators, Line>
  windows: WindowRow[]
  atr: {
    window: number
    current_points: Num
    current_pct: Num
    true_range_pct: Summary
    true_range_histogram: Histogram
    atr_pct_line: Line
  }
  clustering: {
    lags: number[] | number
    abs_acf?: number[]
    squared_acf?: number[]
    band?: number
    ljung_box_squared?: { lag: number; statistic: number; p_value: number; null: string }
    arch_lm?: { lags: number; statistic: number; p_value: number; null: string }
  }
  regimes: Regimes
  realized?: { summary: Summary; line: Line; sessions: number }
}

export interface GarchModel {
  model: string
  converged: boolean
  error?: string
  parameters?: { name: string; value: number; std_error: number; p_value: number }[]
  log_likelihood?: number
  aic?: number
  bic?: number
  persistence?: Num
  half_life?: Num
  unconditional_vol?: Num
  next_vol?: Num
  ljung_box_resid_p?: number
  ljung_box_sq_resid_p?: number
}

export interface GarchData extends SectionBase {
  available: boolean
  n: number
  minimum?: number
  distribution?: string
  models?: GarchModel[]
  best_by_aic?: string | null
  conditional_line?: (Line & { model: string }) | null
}

export interface SlotRow {
  time: string
  n: number
  mean_pct: number
  median_pct: number
  std_pct: Num
  mean_abs_pct: number
  mean_points: number
  mean_range_pct: number
  median_range_pct: number
  max_up_pct: number
  max_down_pct: number
  up: Proportion
  down_pct: number
  mean_volume?: number
  median_volume?: number
}

export interface LatestRow {
  time: string
  today: Num
  mean: Num
  median: Num
  p10: Num
  p90: Num
  z: Num
  percentile: Num
  anomaly: boolean
  mean_from_prev_close: Num
  n: number
}

export interface OpeningRange {
  minutes: number
  sessions: number
  range_points: Summary
  range_pct: Summary
  broke_above: Proportion
  broke_below: Proportion
  broke_both: Proportion
  held: Proportion
}

export interface IntradayData extends SectionBase {
  available: boolean
  sessions?: number
  session_known?: boolean
  clamped?: boolean
  slots?: SlotRow[]
  latest?: {
    available: boolean
    session?: string
    history_sessions?: number
    rows?: LatestRow[]
    anomalies?: number
  }
  opening_ranges?: OpeningRange[]
  formation?: {
    sessions: number
    bucket_minutes: number
    buckets: string[]
    high_pct: number[]
    low_pct: number[]
    high_first: Proportion
  }
  has_volume?: boolean
}

export interface GroupRow {
  label: string
  n: number
  mean: Num
  median: Num
  std: Num
  up: Proportion
}

export interface SeasonTest {
  name: string
  kruskal_p?: number
  anova_p?: number
  welch_p?: number
  mann_whitney_p?: number
  adjusted_p: Num
  null: string
  n?: number
  mean?: number
  rest_mean?: number
  up?: Proportion
}

export interface SeasonalityData extends SectionBase {
  weekday: GroupRow[]
  month: GroupRow[]
  month_daily: GroupRow[]
  quarter: GroupRow[]
  group_tests: SeasonTest[]
  effects: SeasonTest[]
  sessions: number
  years: number
}

export interface GapOutcomes {
  n: number
  filled: Proportion
  continued: Proportion
  reversed: Proportion
  mean_fill_pct: Num
  mean_gap_pct: Num
}

export interface GapSide extends GapOutcomes {
  frequency: Proportion
  size_pct: Summary
  by_size: (GapOutcomes & { from: number; to: Num })[]
  by_weekday: (GapOutcomes & { weekday: string })[]
  by_regime: (GapOutcomes & { regime: string })[]
}

export interface GapsData extends SectionBase {
  gaps: {
    threshold_pct: number
    sessions: number
    all_gaps_pct: Summary
    histogram: Histogram
    up: GapSide
    down: GapSide
    size_vs_range?: { spearman: number; p_value: number; n: number }
  }
  ranges: {
    window: number
    session_pct: Summary
    session_points: Summary
    weekly_pct: Summary
    monthly_pct: Summary
    histogram: Histogram
    current_pct: Num
    current_percentile: Num
    expansion: { summary: Summary; current: Num; expanded: Proportion; contracted: Proportion }
    exceed_pct: (Proportion & { threshold: number })[]
    exceed_points: (Proportion & { multiple: number; threshold: number })[]
    breakouts: {
      above_previous_high: Proportion
      below_previous_low: Proportion
      both: Proportion
      inside: Proportion
    }
  }
}

export interface UnitRootRow {
  series: string
  test: string
  statistic: number
  p_value: number
  lags: number
  critical_5pct: number
  null: string
}

export interface TimeSeriesData extends SectionBase {
  n: number
  minimum?: number
  correlogram?: {
    lags: number[]
    acf: number[]
    acf_band: number[]
    pacf: number[]
    pacf_band: number
  }
  ljung_box?: { series: string; lag: number; statistic: number; p_value: number; null: string }[]
  runs?: { runs: number; expected: number; z: number; p_value: number; null: string } | null
  variance_ratios?: {
    lag: number
    ratio: number
    statistic: number
    p_value: number
    null: string
  }[]
  unit_roots?: UnitRootRow[]
  hurst?: { hurst: number; windows: number[]; rs: number[]; fit: number[] } | null
  dfa?: Num
  rolling_autocorrelation?: Line & { window: number }
}

export interface VarRow {
  level: number
  historical_var: number
  normal_var: number
  cornish_fisher_var: number
  historical_es: number
  normal_es: number
}

export interface Episode {
  start: string
  trough: string
  recovered: string | null
  depth: number
  to_trough: number
  to_recover: number | null
  length: number
}

export interface RiskData extends SectionBase {
  n: number
  minimum?: number
  ratios?: Ratios
  var?: VarRow[]
  episodes?: Episode[]
  episode_count?: number
  mean_episode_length?: Num
  drawdown_line?: Line
  benchmark?: {
    available: boolean
    reason?: string
    n?: number
    beta?: number
    alpha?: number
    correlation?: number
    tracking_error?: number
    information_ratio?: Num
    up_capture?: Num
    down_capture?: Num
  } | null
}
