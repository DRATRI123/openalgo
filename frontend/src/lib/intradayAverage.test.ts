import { describe, expect, it } from 'vitest'
import type { AnalysisData, PeriodResult, SessionPath } from '@/api/intraday-average'
import {
  buildRows,
  candlesInUnit,
  exportCells,
  formatValue,
  inUnit,
  readingSentences,
  sessionOpenNow,
  sessionWindowMove,
  sortRows,
  TABLE_COLUMNS,
  toCsv,
} from './intradayAverage'

const LABELS = ['09:15', '09:16', '09:17', '09:18']

function stats(values: (number | null)[]) {
  return {
    mean: values,
    median: values,
    min: values,
    max: values,
    std: values,
    p25: values,
    p75: values,
    p90: values,
    count: [3, 3, 2, 3],
    positive: values,
    negative: values,
    positive_pct: values,
    negative_pct: values,
  }
}

const PERIOD: PeriodResult = {
  key: '1y',
  label: 'Last 1 year',
  sessions: 3,
  first_date: '2025-03-06',
  last_date: '2026-03-05',
  points: stats([1, 2, null, 4]),
  percent: stats([0.01, 0.02, null, 0.04]),
}

const SESSION: SessionPath = {
  date: '2026-03-06',
  source: 'broker',
  live: true,
  last_minute: '09:17',
  open: [100, 101, 103, null],
  high: [102, 104, 105, null],
  low: [99, 100, 102, null],
  close: [101, 103, 104, null],
  points: [1, 3, 4, null],
  percent: [1, 3, 4, null],
}

const columns = TABLE_COLUMNS.filter((c) =>
  ['minute', 'mean_pts', 'sessions', 'diff_pts'].includes(c.key)
)

describe('minute table', () => {
  it('builds every step and keeps the last minute', () => {
    const rows = buildRows({ labels: LABELS, period: PERIOD, compared: SESSION }, columns, {
      step: 2,
      from: '',
      to: '',
    })
    expect(rows.map((r) => r.cells[0])).toEqual(['09:15', '09:17', '09:18'])
  })

  it('leaves a missing average blank instead of zero, and the difference with it', () => {
    const rows = buildRows({ labels: LABELS, period: PERIOD, compared: SESSION }, columns, {
      step: 1,
      from: '09:17',
      to: '09:17',
    })
    expect(rows).toEqual([{ index: 2, cells: ['09:17', null, 2, null] }])
  })

  it('takes the difference from the session minus the average', () => {
    const rows = buildRows({ labels: LABELS, period: PERIOD, compared: SESSION }, columns, {
      step: 1,
      from: '',
      to: '09:16',
    })
    expect(rows.map((r) => r.cells[3])).toEqual([0, 1])
  })

  it('sorts with blanks last in either direction', () => {
    const rows = buildRows({ labels: LABELS, period: PERIOD, compared: null }, columns, {
      step: 1,
      from: '',
      to: '',
    })
    expect(sortRows(rows, 1, false).map((r) => r.cells[1])).toEqual([4, 2, 1, null])
    expect(sortRows(rows, 1, true).map((r) => r.cells[1])).toEqual([1, 2, 4, null])
  })

  it('writes CSV with blanks empty and quotes where needed', () => {
    expect(
      toCsv(
        ['Time', 'Note'],
        [
          ['09:15', null],
          ['09:16', 'a, "b"'],
        ]
      )
    ).toBe('Time,Note\n09:15,\n09:16,"a, ""b"""')
  })

  it('rounds exported numbers to the digits shown', () => {
    const rows = [{ index: 0, cells: ['09:15', 1.23456, 3, -0.006] }]
    expect(exportCells(columns, rows)).toEqual([['09:15', 1.23, 3, -0.01]])
  })

  it('shows a dash for a blank', () => {
    expect(formatValue(null, 2)).toBe('-')
    expect(formatValue(1234.5, 2)).toBe('1,234.50')
  })
})

describe('chart units', () => {
  it('anchors price to the compared session open', () => {
    expect(inUnit([1, null], [0.1, null], 'price', 100)).toEqual([101, null])
    expect(inUnit([1], [0.1], 'price', null)).toEqual([])
    expect(inUnit([1], [0.1], 'percent', 100)).toEqual([0.1])
  })

  it('measures candles from the session open', () => {
    const points = candlesInUnit(SESSION, 'points')
    expect(points.open[0]).toBe(0)
    expect(points.high[1]).toBe(4)
    expect(points.close[3]).toBeNull()
    expect(candlesInUnit(SESSION, 'percent').close[1]).toBeCloseTo(3)
  })

  it('gives a window move only once the session has reached its end', () => {
    expect(sessionWindowMove(SESSION, LABELS, '09:15', '09:16')).toEqual({ points: 3, percent: 3 })
    expect(sessionWindowMove(SESSION, LABELS, '09:15', '09:18')).toBeNull()
  })
})

describe('live hours', () => {
  it('is open on a weekday between 09:15 and 15:31 IST', () => {
    expect(sessionOpenNow(new Date('2026-03-06T05:30:00Z'))).toBe(true) // 11:00 IST Friday
    expect(sessionOpenNow(new Date('2026-03-06T03:30:00Z'))).toBe(false) // 09:00 IST
    expect(sessionOpenNow(new Date('2026-03-07T05:30:00Z'))).toBe(false) // Saturday
  })
})

describe('reading sentences', () => {
  const comparison = {
    minute: '10:59',
    value: 22052.5,
    open: 22000,
    high: 22060,
    low: 21990,
    points: 52.5,
    percent: 0.2386,
    average_points: 3.2,
    average_percent: 0.015,
    median_points: 2,
    difference_points: 49.3,
    difference_percent: 0.22,
    percentile_points: 90.8,
    percentile_percent: 90,
    volatility_percent: 0.8,
    historical_volatility_percent: 0.6,
    volatility_ratio: 1.33,
    sessions_at_minute: 240,
  }
  const data = (overrides: Partial<PeriodResult>, live = true) =>
    ({
      symbol: 'NIFTY',
      compare_date: '2026-03-06',
      periods: [{ ...PERIOD, sessions: 240, comparison, ...overrides }],
      compared: { ...SESSION, live },
    }) as unknown as AnalysisData

  it('says where the session stands, against what, and how unusual it is', () => {
    expect(readingSentences(data({}))).toEqual([
      'Today NIFTY is +52.50 points (+0.24%) from its 09:15 open at 10:59.',
      'Across 240 past sessions in Last 1 year, the average move by 10:59 was +3.20 points and the median +2.00 points, so this session is +49.30 points away from the average.',
      'Its move is as high as or higher than in 91% of those sessions at this minute (the 91st percentile).',
      'Minute-to-minute movement so far is 1.33 times the usual, busier than a typical session by this time.',
    ])
  })

  it('names a past session by its date', () => {
    expect(readingSentences(data({}, false))[0]).toMatch(/^On 2026-03-06 NIFTY is/)
  })

  it('says so when there is no compared session or no past session', () => {
    expect(readingSentences(data({ comparison: null }))[0]).toMatch(/no compared session yet/)
    expect(readingSentences(data({ sessions: 0 }))[0]).toMatch(/No past session matches/)
  })
})
