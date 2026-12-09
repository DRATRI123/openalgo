import { webClient } from './client'

export type Num = number | null

export interface InstrumentRef {
  symbol: string
  exchange: string
}

export interface Dataset {
  symbol: string
  exchange: string
  interval: string
  name: string | null
  instrument_type: string | null
  asset_class: string
  expiry: string | null
  lot_size: Num
  tick_size: Num
  first: string | null
  last: string | null
  records: number
}

export interface Choice {
  value: string
  label: string
}

export interface Inventory {
  datasets: Dataset[]
  summary: {
    datasets: number
    instruments: number
    records: number
    intervals: string[]
    exchanges: string[]
    asset_classes: string[]
  }
  choices: { presets: Choice[]; timeframes: Choice[]; methods: string[] }
}

export interface Period {
  preset: string
  start?: string
  end?: string
}

export interface Meta {
  start: string
  end: string
  preset: string
  preset_label: string
  source: string
  [key: string]: unknown
}

export type Removed = Record<string, number>

export interface QualityReport {
  symbol: string
  exchange: string
  interval: string
  records: number
  first: string
  last: string
  usable_records: number
  removed: Removed
  zero_volume_records: number
  timezone: string
  sessions: number
  calendar_checked?: boolean
  expected_sessions?: number
  missing_sessions?: number
  missing_examples?: string[]
  sessions_on_closed_days?: number
  closed_day_examples?: string[]
  session_checked?: boolean
  session?: string
  off_session_candles?: number
  candles_per_full_session?: number
  sessions_below_90pct?: number
  thin_session_examples?: string[]
}

export interface Distribution {
  n: number
  mean?: Num
  median?: Num
  std?: Num
  skew?: Num
  excess_kurtosis?: Num
  min?: Num
  min_at?: string
  max?: Num
  max_at?: string
  positive_pct?: Num
  negative_pct?: Num
  percentiles?: Record<string, number>
  var_95?: Num
  cvar_95?: Num
  var_99?: Num
  cvar_99?: Num
}

export interface Bucket {
  label: string
  n: number
  mean: Num
  median: Num
  std: Num
  positive_pct: Num
}

export interface GapSide {
  n: number
  average_gap_pct?: Num
  filled_same_session_pct?: Num
  continued_pct?: Num
  closed_beyond_previous_close_pct?: Num
  closed_positive_pct?: Num
  open_to_close_mean_pct?: Num
  open_to_close_median_pct?: Num
  max_favourable_pct?: Num
  max_adverse_pct?: Num
}

export interface Histogram {
  edges: number[]
  counts: number[]
}

export interface Profile {
  coverage: { first: string; last: string; sessions: number }
  levels: {
    last_close: number
    last_session: string
    highest: number
    highest_at: string
    lowest: number
    lowest_at: string
    from_highest_pct: number
    from_lowest_pct: number
    high_252: number
    low_252: number
    sma_50: Num
    sma_200: Num
  }
  returns: Distribution
  performance: {
    period_return: number
    cagr: Num
    risk_free: number
    volatility: Num
    sharpe: Num
    sortino: Num
    max_drawdown: number
    peak_at: string
    trough_at: string
    recovered_at: string | null
    current_drawdown: number
  }
  volatility: {
    window: number
    current: Num
    average: Num
    percentile: Num
    state: string | null
    atr: Num
    atr_pct: Num
    average_range_pct: Num
    parkinson: Num
    garman_klass: Num
    rogers_satchell: Num
  }
  gaps: {
    threshold_pct: number
    sessions: number
    gap_up_pct_of_sessions: Num
    gap_down_pct_of_sessions: Num
    up: GapSide
    down: GapSide
    distribution: Histogram
  }
  histogram: Histogram
  years: { year: number; return: number; sessions: number; partial: boolean }[]
  month_grid: Record<string, Num[]>
  seasonality: { weekday: Bucket[]; month: Bucket[] }
  series: { dates: string[]; close: Num[]; drawdown: Num[]; volatility: Num[] }
  meta: Meta
  quality: Removed
}

export interface CompareRow {
  key: string
  symbol: string
  exchange: string
  first: string
  last: string
  sessions: number
  last_close: number
  period_return: number
  cagr: Num
  max_drawdown: number
  average_range_pct: Num
  volatility_percentile: Num
  volatility: Num
  sharpe: Num
  sortino: Num
  benchmark_sessions?: number
  beta?: Num
  correlation?: Num
  r_squared?: Num
  relative_return?: Num
  relative_strength?: Num
}

export interface CompareLine {
  dates: string[]
  close: number[]
  volatility: Num
}

export interface Comparison {
  rows: CompareRow[]
  chart: { start: string; lines: Record<string, CompareLine> }
  drawdowns: Record<string, number[]>
  rankings: Record<string, string[]>
  benchmark: string | null
  meta: Meta
  quality: Record<string, Removed>
}

export interface CorrelationMatrix {
  labels: string[]
  r: Num[][]
  n: number[][]
  p_value: Num[][]
  p_adjusted: Num[][]
  ci_low: Num[][]
  ci_high: Num[][]
}

export interface PairCell {
  a: string
  b: string
  r: number
  n: number
  p_adjusted: Num
  regime: string
}

export interface CorrelationResult {
  matrix: CorrelationMatrix
  strongest: PairCell[]
  weakest: PairCell[]
  near_zero: PairCell[]
  meta: Meta
  quality: Record<string, Removed>
}

export interface CorrelationCell {
  r: Num
  n: number
  p_value: Num
  ci_low: Num
  ci_high: Num
}

export interface Episode {
  start: string
  end: string
  observations: number
  lowest: number
  lowest_at: string
  change: number
  recovered: boolean
  recovered_at: string | null
  observations_to_recover: number | null
  return_a: number
  return_b: number
}

export interface LagRow {
  lag: number
  r: Num
  n: number
  p_value: Num
  band: Num
}

export interface Regression {
  n: number
  beta?: number
  beta_se?: number
  beta_ci_low?: number
  beta_ci_high?: number
  beta_p_value?: number
  alpha?: number
  alpha_se?: number
  alpha_t?: Num
  alpha_annual?: number
  r_squared?: number
  correlation?: number
  residual_std?: number
  residual_vol_annual?: number
}

export interface PairResult {
  a: string
  b: string
  observations: number
  correlation: Record<'pearson' | 'spearman' | 'kendall', CorrelationCell>
  rolling: {
    dates: string[]
    values: number[]
    summary: {
      window: number
      observations: number
      current?: number
      current_regime?: string | null
      change_over_window?: Num
      mean?: number
      median?: number
      min?: number
      min_at?: string
      max?: number
      max_at?: string
      instability?: Num
      time_in_regime?: Record<string, number>
    }
  }
  breakdowns: { baseline: number; drop: number; episodes: Episode[] }
  regression: Regression
  rolling_beta: {
    dates: string[]
    beta: number[]
    summary: { current: Num; mean: Num; instability: Num }
  }
  lead_lag: LagRow[]
  prices: { dates: string[]; a: number[]; b: number[] }
  scatter: { a: number[]; b: number[] }
  meta: Meta
  quality: Record<string, Removed>
}

interface Envelope<T> {
  status: 'success' | 'error'
  message?: string
  data?: T
}

/**
 * The server answered, but not with data this page can read: a server started
 * before Quant Research was added answers its address with the app's own page.
 */
export class UnreadableReply extends Error {
  constructor() {
    super(
      'OpenAlgo has not loaded Quant Research yet. Stop OpenAlgo, start it again, and refresh this page.'
    )
    this.name = 'UnreadableReply'
  }
}

function unwrap<T>(reply: unknown, what: string): T {
  if (typeof reply !== 'object' || reply === null) throw new UnreadableReply()
  const envelope = reply as Envelope<T>
  if (!envelope.data) throw new Error(envelope.message || `No ${what}`)
  return envelope.data
}

async function post<T>(path: string, body: unknown, what: string): Promise<T> {
  const response = await webClient.post<unknown>(path, body)
  return unwrap<T>(response.data, what)
}

export const quantResearchApi = {
  section: <T>(name: string, body: unknown) =>
    post<T>(`/quant-research/api/section/${name}`, body, name),
  inventory: async (): Promise<Inventory> => {
    const response = await webClient.get<unknown>('/quant-research/api/inventory')
    return unwrap<Inventory>(response.data, 'inventory')
  },
  quality: (body: InstrumentRef & { interval: string }) =>
    post<QualityReport>('/quant-research/api/quality', body, 'quality report'),
  profile: (body: InstrumentRef & { period: Period; risk_free: number; gap_threshold: number }) =>
    post<Profile>('/quant-research/api/profile', body, 'profile'),
  compare: (body: {
    instruments: InstrumentRef[]
    benchmark: InstrumentRef | null
    period: Period
    risk_free: number
  }) => post<Comparison>('/quant-research/api/compare', body, 'comparison'),
  correlation: (body: {
    instruments: InstrumentRef[]
    period: Period
    timeframe: string
    method: string
    returns: string
  }) => post<CorrelationResult>('/quant-research/api/correlation', body, 'correlation'),
  pair: (body: {
    a: InstrumentRef
    b: InstrumentRef
    period: Period
    timeframe: string
    returns: string
    window: number
    max_lag: number
    drop: number
  }) => post<PairResult>('/quant-research/api/pair', body, 'pair analysis'),
}
