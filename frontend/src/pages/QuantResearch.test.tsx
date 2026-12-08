/**
 * What this pins.
 *
 * The API module and the chart are stubbed, the page is real. With nothing in
 * Historify the page sends the trader there. With history it lists the
 * datasets, sends the symbol and period the trader picked to each analysis,
 * shows a matrix cell's sample size, opens that pair in the pair tab, and
 * shows the server's own sentence when it refuses.
 */

import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { CorrelationResult, Inventory, Profile } from '@/api/quant-research'
import { toolsForEveryBroker } from '@/lib/tools'
import { renderWithQuery } from '@/test/queryRender'
import QuantResearch from './QuantResearch'

const harness = vi.hoisted(() => ({
  inventory: vi.fn(),
  quality: vi.fn(),
  profile: vi.fn(),
  compare: vi.fn(),
  correlation: vi.fn(),
  pair: vi.fn(),
}))

vi.mock('@/api/quant-research', async (original) => ({
  ...(await original<typeof import('@/api/quant-research')>()),
  quantResearchApi: harness,
}))
vi.mock('@/lib/Plot2D', () => ({ default: () => <div data-testid="plot" /> }))

const CHOICES: Inventory['choices'] = {
  presets: [
    { value: '1y', label: '1 year' },
    { value: 'all', label: 'All available history' },
  ],
  timeframes: [
    { value: 'D', label: 'Daily' },
    { value: 'W', label: 'Weekly' },
  ],
  methods: ['pearson', 'spearman', 'kendall'],
}

function dataset(symbol: string, exchange: string) {
  return {
    symbol,
    exchange,
    interval: 'D',
    name: null,
    instrument_type: null,
    asset_class: exchange.endsWith('INDEX') ? 'Index' : 'Equity',
    expiry: null,
    lot_size: null,
    tick_size: null,
    first: '2020-01-01T00:00:00+05:30',
    last: '2026-03-06T00:00:00+05:30',
    records: 1500,
  }
}

const INVENTORY: Inventory = {
  datasets: [
    dataset('NIFTY', 'NSE_INDEX'),
    dataset('BANKNIFTY', 'NSE_INDEX'),
    dataset('SBIN', 'NSE'),
  ],
  summary: {
    datasets: 3,
    instruments: 3,
    records: 4500,
    intervals: ['D'],
    exchanges: ['NSE', 'NSE_INDEX'],
    asset_classes: ['Equity', 'Index'],
  },
  choices: CHOICES,
}

const META = {
  start: '2025-03-06',
  end: '2026-03-06',
  preset: '1y',
  preset_label: '1 year',
  source: 'Historify',
}

const PROFILE = {
  coverage: { first: '2025-03-06', last: '2026-03-06', sessions: 248 },
  levels: {
    last_close: 22500,
    last_session: '2026-03-06',
    highest: 23000,
    highest_at: '2026-01-02',
    lowest: 20000,
    lowest_at: '2025-04-07',
    from_highest_pct: -2.17,
    from_lowest_pct: 12.5,
    high_252: 23000,
    low_252: 20000,
    sma_50: 22400,
    sma_200: 22000,
  },
  returns: {
    n: 247,
    mean: 0.0004,
    median: 0.0005,
    std: 0.009,
    percentiles: { '5': -0.014, '95': 0.015 },
  },
  performance: {
    period_return: 0.081,
    cagr: 0.081,
    risk_free: 0,
    volatility: 0.14,
    sharpe: 0.6,
    sortino: 0.9,
    max_drawdown: -0.12,
    peak_at: '2025-09-01',
    trough_at: '2025-11-01',
    recovered_at: null,
    current_drawdown: -0.02,
  },
  volatility: {
    window: 20,
    current: 0.12,
    average: 0.14,
    percentile: 30,
    state: 'Normal',
    atr: 250,
    atr_pct: 1.1,
    average_range_pct: 1.0,
    parkinson: 0.13,
    garman_klass: 0.13,
    rogers_satchell: 0.13,
  },
  gaps: {
    threshold_pct: 0.25,
    sessions: 247,
    gap_up_pct_of_sessions: 20,
    gap_down_pct_of_sessions: 15,
    up: { n: 0 },
    down: { n: 0 },
    distribution: { edges: [], counts: [] },
  },
  histogram: { edges: [-0.01, 0, 0.01], counts: [100, 147] },
  years: [{ year: 2026, return: 0.02, sessions: 45, partial: true }],
  month_grid: { '2026': [0.01, 0.01, null, null, null, null, null, null, null, null, null, null] },
  seasonality: { weekday: [], month: [] },
  series: {
    dates: ['2026-03-05', '2026-03-06'],
    close: [22400, 22500],
    drawdown: [0, 0],
    volatility: [null, 0.12],
  },
  meta: { ...META, symbol: 'NIFTY', exchange: 'NSE_INDEX' },
  quality: {},
} satisfies Profile

const MATRIX: CorrelationResult = {
  matrix: {
    labels: ['NIFTY:NSE_INDEX', 'BANKNIFTY:NSE_INDEX'],
    r: [
      [1, 0.86],
      [0.86, 1],
    ],
    n: [
      [0, 247],
      [247, 0],
    ],
    p_value: [
      [null, 0.0001],
      [0.0001, null],
    ],
    p_adjusted: [
      [null, 0.0001],
      [0.0001, null],
    ],
    ci_low: [
      [null, 0.82],
      [0.82, null],
    ],
    ci_high: [
      [null, 0.89],
      [0.89, null],
    ],
  },
  strongest: [],
  weakest: [],
  near_zero: [],
  meta: META,
  quality: {},
}

beforeEach(() => {
  for (const fn of Object.values(harness)) fn.mockReset()
  harness.inventory.mockResolvedValue(INVENTORY)
})

describe('Quant Research page', () => {
  it('is on the tools page for every broker', () => {
    expect(toolsForEveryBroker.some((tool) => tool.href === '/quant-research')).toBe(true)
  })

  it('sends the trader to Historify when nothing is stored', async () => {
    harness.inventory.mockResolvedValue({
      ...INVENTORY,
      datasets: [],
      summary: { ...INVENTORY.summary, datasets: 0 },
    })
    renderWithQuery(<QuantResearch />)
    expect(await screen.findByText(/holds no history yet/)).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Historify' })).toHaveAttribute('href', '/historify')
  })

  it('lists the datasets Historify holds', async () => {
    renderWithQuery(<QuantResearch />)
    expect(await screen.findByText('Datasets (3)')).toBeInTheDocument()
    expect(screen.getByText('SBIN')).toBeInTheDocument()
  })

  it('profiles the picked symbol over the chosen period', async () => {
    harness.profile.mockResolvedValue(PROFILE)
    renderWithQuery(<QuantResearch />)
    await userEvent.click(await screen.findByRole('tab', { name: 'Single symbol' }))
    await userEvent.click(screen.getByRole('button', { name: 'Calculate' }))
    await waitFor(() => expect(harness.profile).toHaveBeenCalled())
    expect(harness.profile.mock.calls[0][0]).toMatchObject({
      symbol: 'NIFTY',
      exchange: 'NSE_INDEX',
      period: { preset: '1y' },
      risk_free: 0,
      gap_threshold: 0.25,
    })
    expect(await screen.findByText('Return over the period')).toBeInTheDocument()
    expect(screen.getAllByText('+8.10%')).toHaveLength(2)
  })

  it('shows the server sentence when it refuses', async () => {
    harness.profile.mockRejectedValue({
      response: { data: { message: 'Historify has no daily history for NIFTY (NSE_INDEX).' } },
    })
    renderWithQuery(<QuantResearch />)
    await userEvent.click(await screen.findByRole('tab', { name: 'Single symbol' }))
    await userEvent.click(screen.getByRole('button', { name: 'Calculate' }))
    expect(
      await screen.findByText('Historify has no daily history for NIFTY (NSE_INDEX).')
    ).toBeInTheDocument()
  })

  it('shows a matrix cell with its sample size and opens the pair', async () => {
    harness.correlation.mockResolvedValue(MATRIX)
    renderWithQuery(<QuantResearch />)
    await userEvent.click(await screen.findByRole('tab', { name: 'Correlation matrix' }))
    await userEvent.click(screen.getByRole('button', { name: 'Calculate' }))
    await waitFor(() => expect(harness.correlation).toHaveBeenCalled())
    expect(harness.correlation.mock.calls[0][0]).toMatchObject({
      timeframe: 'D',
      method: 'pearson',
      returns: 'simple',
    })
    const cells = await screen.findAllByRole('button', { name: '0.86' })
    await userEvent.click(cells[0])
    expect(screen.getByText(/From 247 paired returns/)).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Open in pair analysis' }))
    expect(screen.getByRole('tab', { name: 'Pair analysis' })).toHaveAttribute(
      'aria-selected',
      'true'
    )
    expect(screen.getByRole('button', { name: 'BANKNIFTY (NSE_INDEX)' })).toBeInTheDocument()
  })
})
