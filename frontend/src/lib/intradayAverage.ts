/**
 * Pure helpers for the Intraday Average page: the minute table's columns, its
 * sorting and CSV text, the chart's unit conversions and the live-hours check.
 *
 * Every number comes from the server's statistics. Nothing here averages or
 * fills a missing minute; a missing value stays null and shows as a dash.
 */

import type { AnalysisData, PeriodResult, Series, SessionPath } from '@/api/intraday-average'

export type ChartUnit = 'points' | 'percent' | 'price'

/** One colour per compared period, in the order the trader added them. */
export const PERIOD_COLORS = ['#2563eb', '#f59e0b', '#10b981', '#ec4899']

export interface TableContext {
  labels: string[]
  period: PeriodResult
  compared: SessionPath | null
}

export interface TableColumn {
  key: string
  label: string
  digits: number
  defaultOn: boolean
  value: (ctx: TableContext, i: number) => number | string | null
}

const at = (series: Series | undefined, i: number): number | null => series?.[i] ?? null

function difference(a: number | null, b: number | null): number | null {
  return a === null || b === null ? null : a - b
}

export const TABLE_COLUMNS: TableColumn[] = [
  { key: 'minute', label: 'Time', digits: 0, defaultOn: true, value: (c, i) => c.labels[i] },
  {
    key: 'avg_open',
    label: 'Avg open',
    digits: 2,
    defaultOn: false,
    value: (c, i) => at(c.period.price?.open, i),
  },
  {
    key: 'avg_high',
    label: 'Avg high',
    digits: 2,
    defaultOn: false,
    value: (c, i) => at(c.period.price?.high, i),
  },
  {
    key: 'avg_low',
    label: 'Avg low',
    digits: 2,
    defaultOn: false,
    value: (c, i) => at(c.period.price?.low, i),
  },
  {
    key: 'avg_close',
    label: 'Avg close',
    digits: 2,
    defaultOn: false,
    value: (c, i) => at(c.period.price?.close, i),
  },
  {
    key: 'mean_pts',
    label: 'Avg pts',
    digits: 2,
    defaultOn: true,
    value: (c, i) => at(c.period.points?.mean, i),
  },
  {
    key: 'median_pts',
    label: 'Median pts',
    digits: 2,
    defaultOn: true,
    value: (c, i) => at(c.period.points?.median, i),
  },
  {
    key: 'min_pts',
    label: 'Min pts',
    digits: 2,
    defaultOn: false,
    value: (c, i) => at(c.period.points?.min, i),
  },
  {
    key: 'max_pts',
    label: 'Max pts',
    digits: 2,
    defaultOn: false,
    value: (c, i) => at(c.period.points?.max, i),
  },
  {
    key: 'std_pts',
    label: 'Std dev pts',
    digits: 2,
    defaultOn: true,
    value: (c, i) => at(c.period.points?.std, i),
  },
  {
    key: 'p25_pts',
    label: 'P25 pts',
    digits: 2,
    defaultOn: false,
    value: (c, i) => at(c.period.points?.p25, i),
  },
  {
    key: 'p75_pts',
    label: 'P75 pts',
    digits: 2,
    defaultOn: false,
    value: (c, i) => at(c.period.points?.p75, i),
  },
  {
    key: 'p90_pts',
    label: 'P90 pts',
    digits: 2,
    defaultOn: false,
    value: (c, i) => at(c.period.points?.p90, i),
  },
  {
    key: 'mean_pct',
    label: 'Avg %',
    digits: 3,
    defaultOn: true,
    value: (c, i) => at(c.period.percent?.mean, i),
  },
  {
    key: 'median_pct',
    label: 'Median %',
    digits: 3,
    defaultOn: false,
    value: (c, i) => at(c.period.percent?.median, i),
  },
  {
    key: 'std_pct',
    label: 'Std dev %',
    digits: 3,
    defaultOn: false,
    value: (c, i) => at(c.period.percent?.std, i),
  },
  {
    key: 'sessions',
    label: 'Sessions',
    digits: 0,
    defaultOn: true,
    value: (c, i) => at(c.period.points?.count, i),
  },
  {
    key: 'up',
    label: 'Up',
    digits: 0,
    defaultOn: false,
    value: (c, i) => at(c.period.points?.positive, i),
  },
  {
    key: 'down',
    label: 'Down',
    digits: 0,
    defaultOn: false,
    value: (c, i) => at(c.period.points?.negative, i),
  },
  {
    key: 'up_pct',
    label: 'Up %',
    digits: 1,
    defaultOn: true,
    value: (c, i) => at(c.period.points?.positive_pct, i),
  },
  {
    key: 'down_pct',
    label: 'Down %',
    digits: 1,
    defaultOn: false,
    value: (c, i) => at(c.period.points?.negative_pct, i),
  },
  {
    key: 'session_pts',
    label: 'Session pts',
    digits: 2,
    defaultOn: true,
    value: (c, i) => at(c.compared?.points, i),
  },
  {
    key: 'session_pct',
    label: 'Session %',
    digits: 3,
    defaultOn: false,
    value: (c, i) => at(c.compared?.percent, i),
  },
  {
    key: 'diff_pts',
    label: 'Diff pts',
    digits: 2,
    defaultOn: true,
    value: (c, i) => difference(at(c.compared?.points, i), at(c.period.points?.mean, i)),
  },
  {
    key: 'diff_pct',
    label: 'Diff %',
    digits: 3,
    defaultOn: false,
    value: (c, i) => difference(at(c.compared?.percent, i), at(c.period.percent?.mean, i)),
  },
]

export const DEFAULT_COLUMNS = TABLE_COLUMNS.filter((c) => c.defaultOn).map((c) => c.key)

export interface TableRow {
  index: number
  cells: (number | string | null)[]
}

export interface RowOptions {
  step: number
  from: string
  to: string
}

/** The rows shown: every ``step`` minutes from 09:15, inside the from-to window. */
export function buildRows(ctx: TableContext, columns: TableColumn[], opts: RowOptions): TableRow[] {
  const rows: TableRow[] = []
  ctx.labels.forEach((label, index) => {
    if (index % opts.step !== 0 && index !== ctx.labels.length - 1) return
    if ((opts.from && label < opts.from) || (opts.to && label > opts.to)) return
    rows.push({ index, cells: columns.map((col) => col.value(ctx, index)) })
  })
  return rows
}

/** Sort by one column; blank cells always sink to the bottom. */
export function sortRows(rows: TableRow[], column: number, ascending: boolean): TableRow[] {
  const sign = ascending ? 1 : -1
  return [...rows].sort((a, b) => {
    const x = a.cells[column]
    const y = b.cells[column]
    if (x === null && y === null) return a.index - b.index
    if (x === null) return 1
    if (y === null) return -1
    if (typeof x === 'number' && typeof y === 'number') return (x - y) * sign || a.index - b.index
    return String(x).localeCompare(String(y)) * sign || a.index - b.index
  })
}

export function formatValue(value: number | string | null, digits: number): string {
  if (value === null || value === undefined) return '-'
  if (typeof value === 'string') return value
  return value.toLocaleString('en-IN', {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  })
}

function csvCell(value: number | string | null): string {
  if (value === null) return ''
  const text = String(value)
  return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text
}

export function toCsv(header: string[], rows: (number | string | null)[][]): string {
  return [header, ...rows].map((row) => row.map(csvCell).join(',')).join('\n')
}

/** Round each number to its column's digits, as the table shows it. */
export function exportCells(
  columns: TableColumn[],
  rows: TableRow[]
): (number | string | null)[][] {
  return rows.map((row) =>
    row.cells.map((cell, i) =>
      typeof cell === 'number' ? Number(cell.toFixed(columns[i].digits)) : cell
    )
  )
}

/**
 * A movement series in the chart's unit. Price anchors the movement to the
 * compared session's own open, so the historical average reads as "where the
 * index would be had it moved like the average"; with no compared session it
 * has no anchor, and the caller shows the average close instead.
 */
export function inUnit(
  points: Series | undefined,
  percent: Series | undefined,
  unit: ChartUnit,
  anchor: number | null
): Series {
  if (unit === 'percent') return percent ?? []
  if (unit === 'points') return points ?? []
  if (anchor === null || !points) return []
  return points.map((p) => (p === null ? null : anchor + p))
}

/** A session's candles in the chart's unit, measured from its own 09:15 open. */
export function candlesInUnit(
  path: SessionPath,
  unit: ChartUnit
): { open: Series; high: Series; low: Series; close: Series } {
  const base = path.open[0]
  const convert = (series: Series): Series =>
    series.map((v) => {
      if (v === null || base === null) return null
      if (unit === 'points') return v - base
      if (unit === 'percent') return (v / base - 1) * 100
      return v
    })
  return {
    open: convert(path.open),
    high: convert(path.high),
    low: convert(path.low),
    close: convert(path.close),
  }
}

/** The compared session's own move over a window, once the session has reached its end. */
export function sessionWindowMove(
  path: SessionPath | null,
  labels: string[],
  start: string,
  end: string
): { points: number; percent: number } | null {
  if (!path) return null
  const first = labels.indexOf(start)
  const last = labels.indexOf(end)
  if (first < 0 || last < 0 || path.last_minute < end) return null
  const open = path.open[first]
  const close = path.close[last]
  if (open === null || close === null) return null
  return { points: close - open, percent: ((close - open) / open) * 100 }
}

const IST_CLOCK = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Asia/Kolkata',
  weekday: 'short',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
})

/** Whether the NSE session is open now (Monday to Friday, 09:15 to 15:30 IST). */
export function sessionOpenNow(now: Date = new Date()): boolean {
  const parts = IST_CLOCK.formatToParts(now)
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? ''
  const weekday = get('weekday')
  if (weekday === 'Sat' || weekday === 'Sun') return false
  const minutes = Number(get('hour')) * 60 + Number(get('minute'))
  return minutes >= 9 * 60 + 15 && minutes <= 15 * 60 + 31
}

/** 91 as "91st", 12 as "12th": the share of sessions at or below this one. */
export function ordinal(value: number): string {
  const n = Math.round(value)
  const teen = n % 100 >= 11 && n % 100 <= 13
  const suffix = teen
    ? 'th'
    : (({ 1: 'st', 2: 'nd', 3: 'rd' } as Record<number, string>)[n % 10] ?? 'th')
  return `${n}${suffix}`
}

/** Every refusal this tool's server sends is a sentence written for the trader. */
export function errorSentence(error: unknown, fallback: string): string {
  const data = (error as { response?: { data?: unknown } })?.response?.data
  const message = (data as { message?: unknown } | undefined)?.message
  return typeof message === 'string' && message.trim() ? message.trim() : fallback
}

function signedText(value: number, digits: number, suffix = ''): string {
  const sign = value > 0 ? '+' : value < 0 ? '-' : ''
  return `${sign}${formatValue(Math.abs(value), digits)}${suffix}`
}

/**
 * The first period's figures at the compared session's latest minute, said in
 * words, so the cards can be read without knowing the method first.
 */
export function readingSentences(data: AnalysisData): string[] {
  const period = data.periods[0]
  const c = period?.comparison
  if (!period || period.sessions === 0) {
    return ['No past session matches the period and filters, so there is nothing to compare with.']
  }
  if (!c || c.points === null || c.average_points === null) {
    return [
      `There is no compared session yet, so only the averages of ${period.sessions} past sessions are shown.`,
    ]
  }
  const who = data.compared?.live
    ? `Today ${data.symbol}`
    : `On ${data.compare_date} ${data.symbol}`
  const sentences = [
    `${who} is ${signedText(c.points, 2, ' points')} (${signedText(c.percent ?? 0, 2, '%')}) from its 09:15 open at ${c.minute}.`,
    `Across ${c.sessions_at_minute} past sessions in ${period.label}, the average move by ${c.minute} was ${signedText(c.average_points, 2, ' points')} and the median ${signedText(c.median_points ?? 0, 2, ' points')}, so this session is ${signedText(c.difference_points ?? 0, 2, ' points')} away from the average.`,
  ]
  if (c.percentile_points !== null) {
    sentences.push(
      `Its move is as high as or higher than in ${formatValue(c.percentile_points, 0)}% of those sessions at this minute (the ${ordinal(c.percentile_points)} percentile).`
    )
  }
  if (c.volatility_ratio !== null) {
    const pace =
      c.volatility_ratio >= 1.2
        ? 'busier than'
        : c.volatility_ratio <= 0.8
          ? 'quieter than'
          : 'close to'
    sentences.push(
      `Minute-to-minute movement so far is ${formatValue(c.volatility_ratio, 2)} times the usual, ${pace} a typical session by this time.`
    )
  }
  return sentences
}
