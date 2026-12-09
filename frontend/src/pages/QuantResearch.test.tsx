/**
 * What this pins.
 *
 * The API module and the chart are stubbed, the page is real. With nothing in
 * Historify the page sends the trader there. With history it opens on the
 * overview of NIFTY with the default filters, asks for each section the trader
 * opens, lists the datasets, explains every metric, shows a matrix cell's
 * sample size, opens that pair, and shows the server's own sentence when it
 * refuses.
 */

import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { CorrelationResult, Inventory } from '@/api/quant-research'
import type { OverviewData } from '@/components/quant-research/terminal/types'
import { toolsForEveryBroker } from '@/lib/tools'
import { renderWithQuery } from '@/test/queryRender'
import QuantResearch from './QuantResearch'

const harness = vi.hoisted(() => ({
  inventory: vi.fn(),
  quality: vi.fn(),
  section: vi.fn(),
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

const LINE = { x: ['2026-03-05', '2026-03-06'], y: [22400, 22500] }

const OVERVIEW = {
  first: '2021-03-08',
  last: '2026-03-06',
  candles: 1240,
  close: 22500,
  change: 100,
  change_pct: 0.45,
  period_return: 0.081,
  high: 23000,
  low: 20000,
  off_high_pct: -2.17,
  skew: -0.3,
  excess_kurtosis: 2.1,
  up: { count: 660, n: 1239, pct: 53.27, ci_low: 50.5, ci_high: 56.0 },
  ratios: {
    cagr: 0.081,
    volatility: 0.14,
    sharpe: 0.6,
    sortino: 0.9,
    max_drawdown: -0.12,
    calmar: 0.7,
    omega: 1.1,
  },
  estimators: {
    close_to_close: 0.14,
    parkinson: 0.13,
    garman_klass: 0.13,
    rogers_satchell: 0.13,
    yang_zhang: 0.14,
  },
  regime: { level: 'Normal', trend: 'Stable', percentile: 45, short_over_long: 1 },
  trend: [{ length: 50, value: 22400, distance_pct: 0.45, above: true }],
  price: LINE,
  averages: { '50': LINE },
  drawdown: LINE,
  returns_line: LINE,
  meta: {
    ...META,
    preset: '5y',
    preset_label: '5 years',
    symbol: 'NIFTY',
    exchange: 'NSE_INDEX',
    timeframe: 'D',
    timeframe_label: 'Daily',
    candles: 1240,
    first: '2021-03-08',
    last: '2026-03-06',
    periods_per_year: 252,
    rolling: 20,
    kind: 'simple',
    risk_free_pct: 6.5,
    benchmark: null,
  },
  quality: {},
} satisfies OverviewData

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
    harness.section.mockResolvedValue(OVERVIEW)
    renderWithQuery(<QuantResearch />)
    await userEvent.click(await screen.findByRole('button', { name: 'Data and quality' }))
    expect(await screen.findByText('Datasets (3)')).toBeInTheDocument()
    expect(screen.getByText('SBIN')).toBeInTheDocument()
  })

  it('opens on the overview of NIFTY with the default filters', async () => {
    harness.section.mockResolvedValue(OVERVIEW)
    renderWithQuery(<QuantResearch />)
    expect(await screen.findByText('Last close')).toBeInTheDocument()
    expect(harness.section.mock.calls[0][0]).toBe('overview')
    expect(harness.section.mock.calls[0][1]).toMatchObject({
      symbol: 'NIFTY',
      exchange: 'NSE_INDEX',
      timeframe: 'D',
      period: { preset: '5y' },
      rolling: 20,
      kind: 'simple',
      risk_free: 6.5,
    })
    expect(screen.getAllByText('+8.10%')).toHaveLength(2)
    expect(screen.getByText(/1,240 candles from Historify/)).toBeInTheDocument()
  })

  it('asks for the section the trader opens', async () => {
    harness.section.mockResolvedValue(OVERVIEW)
    renderWithQuery(<QuantResearch />)
    await screen.findByText('Last close')
    await userEvent.click(screen.getByRole('button', { name: 'Risk' }))
    await waitFor(() =>
      expect(harness.section.mock.calls.some(([name]) => name === 'risk')).toBe(true)
    )
    expect(screen.getByRole('button', { name: 'Risk' })).toHaveAttribute('aria-current', 'page')
  })

  it('shows the server sentence when it refuses', async () => {
    harness.section.mockRejectedValue({
      response: { data: { message: 'Historify has no daily history for NIFTY (NSE_INDEX).' } },
    })
    renderWithQuery(<QuantResearch />)
    expect(
      await screen.findByText('Historify has no daily history for NIFTY (NSE_INDEX).')
    ).toBeInTheDocument()
  })

  it('explains every metric in the reference', async () => {
    harness.section.mockResolvedValue(OVERVIEW)
    renderWithQuery(<QuantResearch />)
    await userEvent.click(await screen.findByRole('button', { name: 'Metric reference' }))
    expect(screen.getByText('Yang-Zhang')).toBeInTheDocument()
    await userEvent.type(screen.getByRole('textbox', { name: 'Search metrics' }), 'hurst')
    expect(screen.getByText('Hurst exponent')).toBeInTheDocument()
    expect(screen.queryByText('Yang-Zhang')).not.toBeInTheDocument()
  })

  it('shows a matrix cell with its sample size and opens the pair', async () => {
    harness.correlation.mockResolvedValue(MATRIX)
    harness.section.mockResolvedValue(OVERVIEW)
    renderWithQuery(<QuantResearch />)
    await userEvent.click(await screen.findByRole('button', { name: 'Correlation matrix' }))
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
    expect(screen.getByRole('button', { name: 'Cross-asset pair' })).toHaveAttribute(
      'aria-current',
      'page'
    )
    expect(screen.getByRole('button', { name: 'BANKNIFTY (NSE_INDEX)' })).toBeInTheDocument()
  })
})
