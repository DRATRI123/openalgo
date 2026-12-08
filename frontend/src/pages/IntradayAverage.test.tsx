/**
 * What this pins.
 *
 * The API module and the chart are stubbed, the page is real. With no
 * 1-minute history the page sends the trader to Historify instead of drawing
 * an empty chart; with history it asks for NIFTY against today over one year,
 * shows the server's figures, sends the periods and filters the trader picks,
 * and shows the server's own sentence when it refuses.
 */

import { fireEvent, screen, waitFor } from '@testing-library/react'
import type * as PlotlyTypes from 'plotly.js'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AnalysisData, IntradayOptions, MinuteStats } from '@/api/intraday-average'
import { ordinal } from '@/lib/intradayAverage'
import { toolsForEveryBroker } from '@/lib/tools'
import { renderWithQuery } from '@/test/queryRender'
import IntradayAverage from './IntradayAverage'

const harness = vi.hoisted(() => ({
  getOptions: vi.fn(),
  analyse: vi.fn(),
  session: vi.fn(),
  exportXlsx: vi.fn(),
  plot: null as { data: PlotlyTypes.Data[] } | null,
}))

vi.mock('@/api/intraday-average', () => ({ intradayAverageApi: harness }))
vi.mock('@/lib/Plot2D', () => ({
  default: (props: { data: PlotlyTypes.Data[] }) => {
    harness.plot = props
    return <div data-testid="intraday-plot" />
  },
}))

const OPTIONS: IntradayOptions = {
  symbols: [
    {
      symbol: 'NIFTY',
      exchange: 'NSE_INDEX',
      first_date: '2024-01-01',
      last_date: '2026-03-05',
      records: 200000,
    },
  ],
  default: { symbol: 'NIFTY', exchange: 'NSE_INDEX' },
  exchanges: ['NSE_INDEX'],
  presets: [
    { key: 'all', label: 'All sessions' },
    { key: '1y', label: 'Last 1 year' },
    { key: '3y', label: 'Last 3 years' },
  ],
  weekdays: ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday'],
  max_periods: 4,
  min_coverage: 0.9,
  today: '2026-03-06',
}

const LABELS = ['09:15', '09:16']
const series = (a: number, b: number) => [a, b]
const STATS: MinuteStats = {
  mean: series(1.5, 2.5),
  median: series(1, 2),
  min: series(-3, -4),
  max: series(5, 6),
  std: series(1, 1),
  p25: series(0, 1),
  p75: series(2, 3),
  p90: series(3, 4),
  count: series(240, 240),
  positive: series(130, 140),
  negative: series(110, 100),
  positive_pct: series(54.2, 58.3),
  negative_pct: series(45.8, 41.7),
}

const ANALYSIS: AnalysisData = {
  symbol: 'NIFTY',
  exchange: 'NSE_INDEX',
  compare_date: '2026-03-06',
  labels: LABELS,
  quality: {
    sessions: 250,
    usable: 240,
    first_date: '2025-03-06',
    last_date: '2026-03-05',
    quality_counts: { complete: 238, gaps: 2, partial: 10 },
    off_session_candles: 0,
    duplicate_candles: 0,
    invalid_candles: 0,
    min_coverage: 0.9,
    timezone: 'Asia/Kolkata (IST)',
    session: '09:15 to 15:30, 375 one-minute candles',
  },
  periods: [
    {
      key: '1y',
      label: 'Last 1 year',
      sessions: 240,
      first_date: '2025-03-06',
      last_date: '2026-03-05',
      points: STATS,
      percent: STATS,
      windows: [],
      day: { sessions: 240, high_time_mean: '12:31', low_time_mean: '11:02' },
      comparison: {
        minute: '09:16',
        value: 22123.45,
        open: 22100,
        high: 22130,
        low: 22090,
        points: 23.45,
        percent: 0.106,
        average_points: 2.5,
        average_percent: 0.011,
        median_points: 2,
        difference_points: 20.95,
        difference_percent: 0.095,
        percentile_points: 91,
        percentile_percent: 90,
        volatility_percent: 0.8,
        historical_volatility_percent: 0.6,
        volatility_ratio: 1.33,
        sessions_at_minute: 240,
      },
    },
  ],
  compared: {
    date: '2026-03-06',
    source: 'broker',
    live: true,
    last_minute: '09:16',
    open: [22100, 22110],
    high: [22112, 22130],
    low: [22095, 22105],
    close: [22110, 22123.45],
    points: [10, 23.45],
    percent: [0.045, 0.106],
  },
  compared_message: null,
  similar: [],
  generated_at: '2026-03-06T09:17:00+05:30',
}

describe('Intraday Average page', () => {
  beforeEach(() => {
    harness.getOptions.mockResolvedValue(OPTIONS)
    harness.analyse.mockResolvedValue(ANALYSIS)
    harness.plot = null
  })
  afterEach(() => vi.clearAllMocks())

  it('writes the percentile as an ordinal', () => {
    expect([1, 2, 3, 4, 11, 12, 13, 21, 91, 100].map(ordinal)).toEqual([
      '1st',
      '2nd',
      '3rd',
      '4th',
      '11th',
      '12th',
      '13th',
      '21st',
      '91st',
      '100th',
    ])
  })

  it('explains how to read the page and how each number is calculated', async () => {
    renderWithQuery(<IntradayAverage />)
    expect(await screen.findByText(/as high as or higher than in 91%/)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'How each number is calculated' }))
    expect(
      await screen.findByText(/sum of moves \/ number of sessions/)
    ).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'How to read this page' }))
    expect(await screen.findByText(/middle half of past sessions/)).toBeInTheDocument()
  })

  it('shows the method even before any history is downloaded', async () => {
    harness.getOptions.mockResolvedValue({ ...OPTIONS, symbols: [] })
    renderWithQuery(<IntradayAverage />)
    expect(await screen.findByText('No 1-minute history yet')).toBeInTheDocument()
    expect(
      screen.getByRole('button', { name: 'Which sessions and candles are used' })
    ).toBeInTheDocument()
  })

  it('is listed among the tools for every broker', () => {
    expect(toolsForEveryBroker.some((t) => t.href === '/intraday-average')).toBe(true)
  })

  it('sends the trader to Historify when there is no 1-minute history', async () => {
    harness.getOptions.mockResolvedValue({ ...OPTIONS, symbols: [] })
    renderWithQuery(<IntradayAverage />)
    expect(await screen.findByText('No 1-minute history yet')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Open Historify' })).toHaveAttribute(
      'href',
      '/historify'
    )
    expect(harness.analyse).not.toHaveBeenCalled()
  })

  it('asks for NIFTY against today over one year and shows the figures', async () => {
    renderWithQuery(<IntradayAverage />)
    expect(await screen.findByText('Difference from average')).toBeInTheDocument()
    expect(harness.analyse).toHaveBeenCalledWith({
      symbol: 'NIFTY',
      exchange: 'NSE_INDEX',
      compare_date: '2026-03-06',
      periods: [{ preset: '1y' }],
      filters: {
        exclude_current_year: false,
        exclude_current_month: false,
        years: [],
        months: [],
        weekdays: [],
      },
      min_coverage: 0.9,
    })
    expect(screen.getByText('+20.95')).toBeInTheDocument()
    expect(screen.getByText('91st')).toBeInTheDocument()
    expect(screen.getByTestId('intraday-plot')).toBeInTheDocument()
    const names = (harness.plot?.data ?? []).map((t) => (t as { name?: string }).name)
    expect(names).toEqual(
      expect.arrayContaining(['P25 to P75', 'Average', 'Median', 'Today (2026-03-06)'])
    )
  })

  it('sends the filters and the added period the trader picks', async () => {
    renderWithQuery(<IntradayAverage />)
    await screen.findByText('Difference from average')
    fireEvent.click(screen.getByRole('button', { name: 'Add a period to compare' }))
    fireEvent.click(screen.getByRole('checkbox', { name: 'Leave out the current year' }))
    fireEvent.click(screen.getByRole('checkbox', { name: 'Mon' }))
    fireEvent.click(screen.getByRole('button', { name: 'Calculate' }))
    await waitFor(() => expect(harness.analyse).toHaveBeenCalledTimes(2))
    const sent = harness.analyse.mock.calls[1][0]
    expect(sent.periods).toEqual([{ preset: '1y' }, { preset: '3y' }])
    expect(sent.filters.exclude_current_year).toBe(true)
    expect(sent.filters.weekdays).toEqual([0])
  })

  it("shows the server's own sentence when it refuses", async () => {
    harness.analyse.mockRejectedValue({
      response: { status: 404, data: { message: 'Historify has no 1-minute candles for NIFTY.' } },
    })
    renderWithQuery(<IntradayAverage />)
    expect(
      await screen.findByText('Historify has no 1-minute candles for NIFTY.')
    ).toBeInTheDocument()
  })
})
