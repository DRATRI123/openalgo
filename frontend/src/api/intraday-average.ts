import { webClient } from './client'

export type Series = (number | null)[]

export interface MinuteStats {
  mean: Series
  median: Series
  min: Series
  max: Series
  std: Series
  p25: Series
  p75: Series
  p90: Series
  count: Series
  positive: Series
  negative: Series
  positive_pct: Series
  negative_pct: Series
}

export interface WindowSummary {
  mean: number | null
  median: number | null
  positive_pct: number | null
  count: number | null
}

export interface WindowStat {
  window: string
  start: string
  end: string
  points: WindowSummary
  percent: WindowSummary
}

export interface DayStats {
  sessions: number
  high_time_mean?: string | null
  high_time_median?: string | null
  low_time_mean?: string | null
  low_time_median?: string | null
  range_points?: number | null
  range_percent?: number | null
  gap_points?: number | null
  gap_percent?: number | null
  gap_sessions?: number
  volatility_percent?: number | null
  closing_points?: number | null
  closing_percent?: number | null
  closing_positive_pct?: number | null
}

export interface Comparison {
  minute: string
  value: number | null
  open: number | null
  high: number | null
  low: number | null
  points: number | null
  percent: number | null
  average_points: number | null
  average_percent: number | null
  median_points: number | null
  difference_points: number | null
  difference_percent: number | null
  percentile_points: number | null
  percentile_percent: number | null
  volatility_percent: number | null
  historical_volatility_percent: number | null
  volatility_ratio: number | null
  sessions_at_minute: number
}

export interface PeriodResult {
  key: string
  label: string
  sessions: number
  first_date: string | null
  last_date: string | null
  points?: MinuteStats
  percent?: MinuteStats
  price?: { open: Series; high: Series; low: Series; close: Series }
  windows?: WindowStat[]
  day?: DayStats
  comparison?: Comparison | null
}

export interface SessionPath {
  date: string
  source: 'historify' | 'broker' | null
  live: boolean
  last_minute: string
  open: Series
  high: Series
  low: Series
  close: Series
  points: Series
  percent: Series
}

export interface SimilarSession {
  date: string
  weekday: string
  similarity: number | null
  correlation: number | null
  rmse_percent: number | null
  difference_points: number | null
  difference_percent: number | null
  close_points: number | null
  close_percent: number | null
  points: Series
  percent: Series
}

export interface DataQuality {
  sessions: number
  usable: number
  first_date: string | null
  last_date: string | null
  quality_counts: Record<string, number>
  off_session_candles: number
  duplicate_candles: number
  invalid_candles: number
  min_coverage: number
  timezone: string
  session: string
}

export interface AnalysisData {
  symbol: string
  exchange: string
  compare_date: string
  labels: string[]
  quality: DataQuality
  periods: PeriodResult[]
  compared: SessionPath | null
  compared_message: string | null
  similar: SimilarSession[]
  generated_at: string
}

export interface InstrumentChoice {
  symbol: string
  exchange: string
  first_date: string | null
  last_date: string | null
  records: number
}

export interface IntradayOptions {
  symbols: InstrumentChoice[]
  default: { symbol: string; exchange: string }
  exchanges: string[]
  presets: { key: string; label: string }[]
  weekdays: string[]
  max_periods: number
  min_coverage: number
  today: string
}

export interface PeriodChoice {
  preset: string
  start?: string
  end?: string
}

export interface SessionFilters {
  exclude_current_year: boolean
  exclude_current_month: boolean
  years: number[]
  months: number[]
  weekdays: number[]
}

export interface AnalysisRequest {
  symbol: string
  exchange: string
  compare_date: string
  periods: PeriodChoice[]
  filters: SessionFilters
  min_coverage: number
}

interface Envelope<T> {
  status: 'success' | 'error'
  message?: string
  data?: T
}

export const intradayAverageApi = {
  getOptions: async (): Promise<IntradayOptions> => {
    const response = await webClient.get<Envelope<IntradayOptions>>('/intraday-average/api/options')
    if (!response.data.data) throw new Error(response.data.message || 'No options')
    return response.data.data
  },

  analyse: async (params: AnalysisRequest): Promise<AnalysisData> => {
    const response = await webClient.post<Envelope<AnalysisData>>(
      '/intraday-average/api/analysis',
      params
    )
    if (!response.data.data) throw new Error(response.data.message || 'No analysis')
    return response.data.data
  },

  session: async (params: {
    symbol: string
    exchange: string
    date: string
  }): Promise<SessionPath> => {
    const response = await webClient.post<Envelope<SessionPath>>(
      '/intraday-average/api/session',
      params
    )
    if (!response.data.data) throw new Error(response.data.message || 'No session')
    return response.data.data
  },

  exportXlsx: async (params: {
    sheet: string
    header: string[]
    rows: (string | number | null)[][]
  }): Promise<Blob> => {
    const response = await webClient.post<Blob>('/intraday-average/api/export', params, {
      responseType: 'blob',
    })
    return response.data
  },
}
