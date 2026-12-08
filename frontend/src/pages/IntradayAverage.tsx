import { useQuery } from '@tanstack/react-query'
import { useMemo, useRef, useState } from 'react'
import { Link } from 'react-router'
import {
  type AnalysisRequest,
  type InstrumentChoice,
  type IntradayOptions,
  intradayAverageApi,
  type PeriodChoice,
  type SessionFilters,
} from '@/api/intraday-average'
import {
  type ChartLines,
  ComparisonChart,
  type Overlay,
} from '@/components/intraday-average/ComparisonChart'
import { Methodology } from '@/components/intraday-average/Methodology'
import { MinuteTable } from '@/components/intraday-average/MinuteTable'
import { SimilarTable, SummaryCards, WindowTable } from '@/components/intraday-average/StatsPanels'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import {
  type ChartUnit,
  errorSentence,
  PERIOD_COLORS,
  readingSentences,
  sessionOpenNow,
} from '@/lib/intradayAverage'
import { useThemeStore } from '@/stores/themeStore'

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const COVERAGE = [
  { value: '0.9', label: '90% of candles' },
  { value: '0.95', label: '95% of candles' },
  { value: '0.8', label: '80% of candles' },
  { value: '1', label: 'Every candle' },
]
const NO_FILTERS: SessionFilters = {
  exclude_current_year: false,
  exclude_current_month: false,
  years: [],
  months: [],
  weekdays: [],
}
const LINE_LABELS: [keyof ChartLines, string][] = [
  ['average', 'Average'],
  ['median', 'Median'],
  ['band', 'P25 to P75 band'],
  ['range', 'Lowest and highest'],
  ['session', 'Compared session'],
  ['overlays', 'Overlaid sessions'],
]

type PeriodRowState = PeriodChoice & { id: number }

const instrumentKey = (i: { symbol: string; exchange: string }) => `${i.symbol}|${i.exchange}`

function defaultInstrument(options: IntradayOptions): InstrumentChoice | undefined {
  return (
    options.symbols.find((s) => instrumentKey(s) === instrumentKey(options.default)) ??
    options.symbols[0]
  )
}

function toggled<T>(list: T[], value: T, on: boolean): T[] {
  return on ? [...list.filter((v) => v !== value), value] : list.filter((v) => v !== value)
}

function yearsOf(choice: InstrumentChoice | undefined): number[] {
  if (!choice?.first_date || !choice.last_date) return []
  const first = Number(choice.first_date.slice(0, 4))
  const last = Number(choice.last_date.slice(0, 4))
  return Array.from({ length: last - first + 1 }, (_, i) => last - i)
}

function EmptyState() {
  return (
    <Card>
      <CardContent className="space-y-3 pt-6">
        <h2 className="text-lg font-semibold">No 1-minute history yet</h2>
        <p className="text-sm text-muted-foreground">
          This tool averages real 1-minute candles that Historify holds. Open Historify, add NIFTY
          on NSE_INDEX (or any NSE or BSE instrument) to the watchlist and download the 1 minute
          interval, or import a CSV or Parquet file of 1-minute candles. Most brokers serve only a
          few years of 1-minute history, so for 5 or 10 years import a file.
        </p>
        <Button asChild>
          <Link to="/historify">Open Historify</Link>
        </Button>
      </CardContent>
    </Card>
  )
}

function PeriodRow({
  period,
  index,
  presets,
  onChange,
  onRemove,
}: {
  period: PeriodChoice
  index: number
  presets: IntradayOptions['presets']
  onChange: (p: PeriodChoice) => void
  onRemove?: () => void
}) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      <span
        className="inline-block h-3 w-3 rounded-full"
        style={{ backgroundColor: PERIOD_COLORS[index % PERIOD_COLORS.length] }}
      />
      <Select value={period.preset} onValueChange={(preset) => onChange({ ...period, preset })}>
        <SelectTrigger className="w-[170px]" aria-label={`Period ${index + 1}`}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {presets.map((p) => (
            <SelectItem key={p.key} value={p.key}>
              {p.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      {period.preset === 'custom' && (
        <>
          <Input
            type="date"
            className="w-[150px]"
            aria-label={`Period ${index + 1} start`}
            value={period.start ?? ''}
            onChange={(e) => onChange({ ...period, start: e.target.value })}
          />
          <Input
            type="date"
            className="w-[150px]"
            aria-label={`Period ${index + 1} end`}
            value={period.end ?? ''}
            onChange={(e) => onChange({ ...period, end: e.target.value })}
          />
        </>
      )}
      {onRemove && (
        <Button variant="ghost" size="sm" onClick={onRemove}>
          Remove
        </Button>
      )}
    </div>
  )
}

function Analysis({ options }: { options: IntradayOptions }) {
  const { mode, appMode } = useThemeStore()
  const isAnalyzer = appMode === 'analyzer'
  const isDark = mode === 'dark' || isAnalyzer
  const first = defaultInstrument(options)

  const [instrument, setInstrument] = useState(first ? instrumentKey(first) : '')
  // Empty means today, so a page left open overnight compares with the new day.
  const [pickedDate, setPickedDate] = useState('')
  const compareDate = pickedDate || options.today
  const nextPeriodId = useRef(1)
  const [periods, setPeriods] = useState<PeriodRowState[]>([{ id: 0, preset: '1y' }])
  const [filters, setFilters] = useState<SessionFilters>(NO_FILTERS)
  const [coverage, setCoverage] = useState(String(options.min_coverage))
  const [request, setRequest] = useState<AnalysisRequest | null>(() =>
    first
      ? {
          symbol: first.symbol,
          exchange: first.exchange,
          compare_date: options.today,
          periods: [{ preset: '1y' }],
          filters: NO_FILTERS,
          min_coverage: options.min_coverage,
        }
      : null
  )
  const [unit, setUnit] = useState<ChartUnit>('points')
  const [candles, setCandles] = useState(false)
  const [lines, setLines] = useState<ChartLines>({
    average: true,
    median: true,
    band: true,
    range: false,
    session: true,
    overlays: true,
  })
  const [shownSimilar, setShownSimilar] = useState<string[]>([])
  const [opened, setOpened] = useState<Overlay[]>([])
  const [openDate, setOpenDate] = useState('')
  const [openError, setOpenError] = useState<string | null>(null)

  const choice = options.symbols.find((s) => instrumentKey(s) === instrument)
  const live = request?.compare_date === options.today

  const analysis = useQuery({
    queryKey: ['intraday-average', 'analysis', request],
    queryFn: () => intradayAverageApi.analyse(request as AnalysisRequest),
    enabled: request !== null,
    refetchInterval: () => (live && sessionOpenNow() ? 60_000 : false),
  })
  const data = analysis.data

  const overlays = useMemo(() => {
    const similar = (data?.similar ?? [])
      .filter((s) => shownSimilar.includes(s.date))
      .map((s) => ({ date: s.date, points: s.points, percent: s.percent }))
    return [...similar, ...opened.filter((o) => !shownSimilar.includes(o.date))]
  }, [data, shownSimilar, opened])

  const calculate = () => {
    if (!choice) return
    setShownSimilar([])
    setOpened([])
    setRequest({
      symbol: choice.symbol,
      exchange: choice.exchange,
      compare_date: compareDate,
      periods: periods.map(({ id: _id, ...period }) => period),
      filters,
      min_coverage: Number(coverage),
    })
  }

  const openSession = async () => {
    if (!request || !openDate) return
    setOpenError(null)
    try {
      const path = await intradayAverageApi.session({
        symbol: request.symbol,
        exchange: request.exchange,
        date: openDate,
      })
      setOpened((list) => [
        ...list.filter((o) => o.date !== path.date),
        { date: path.date, points: path.points, percent: path.percent },
      ])
    } catch (error) {
      setOpenError(errorSentence(error, 'The session could not be loaded. Try again.'))
    }
  }

  const setFilter = <K extends keyof SessionFilters>(key: K, value: SessionFilters[K]) =>
    setFilters((f) => ({ ...f, [key]: value }))

  return (
    <div className="space-y-4">
      <Card>
        <CardContent className="space-y-4 pt-6">
          <div className="flex flex-wrap items-end gap-3">
            <div className="space-y-1">
              <div className="text-xs text-muted-foreground">Instrument</div>
              <Select value={instrument} onValueChange={setInstrument}>
                <SelectTrigger className="w-[220px]" aria-label="Instrument">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {options.symbols.map((s) => (
                    <SelectItem key={instrumentKey(s)} value={instrumentKey(s)}>
                      {s.symbol} ({s.exchange})
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1">
              <div className="text-xs text-muted-foreground">Compare with</div>
              <Input
                type="date"
                className="w-[160px]"
                aria-label="Comparison date"
                max={options.today}
                value={compareDate}
                onChange={(e) => setPickedDate(e.target.value)}
              />
            </div>
            <div className="space-y-1">
              <div className="text-xs text-muted-foreground">A session counts with</div>
              <Select value={coverage} onValueChange={setCoverage}>
                <SelectTrigger className="w-[160px]" aria-label="Minimum session coverage">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {COVERAGE.map((c) => (
                    <SelectItem key={c.value} value={c.value}>
                      {c.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <Button onClick={calculate} disabled={!choice || analysis.isFetching}>
              {analysis.isFetching ? 'Calculating' : 'Calculate'}
            </Button>
          </div>
          {choice && (
            <p className="text-xs text-muted-foreground">
              Historify holds {choice.records.toLocaleString('en-IN')} candles for {choice.symbol},{' '}
              {choice.first_date} to {choice.last_date}.
            </p>
          )}

          <fieldset className="space-y-2">
            <legend className="text-sm font-medium">Periods</legend>
            {periods.map((p, i) => (
              <PeriodRow
                key={p.id}
                period={p}
                index={i}
                presets={options.presets}
                onChange={(next) =>
                  setPeriods((list) => list.map((q) => (q.id === p.id ? { ...next, id: p.id } : q)))
                }
                onRemove={
                  periods.length > 1
                    ? () => setPeriods((list) => list.filter((q) => q.id !== p.id))
                    : undefined
                }
              />
            ))}
            {periods.length < options.max_periods && (
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  const id = nextPeriodId.current++
                  setPeriods((list) => [...list, { id, preset: '3y' }])
                }}
              >
                Add a period to compare
              </Button>
            )}
          </fieldset>

          <fieldset className="space-y-2">
            <legend className="text-sm font-medium">Filters</legend>
            <div className="flex flex-wrap gap-4 text-sm">
              <label className="flex items-center gap-2">
                <Checkbox
                  checked={filters.exclude_current_year}
                  onCheckedChange={(on) => setFilter('exclude_current_year', on === true)}
                />
                Leave out the current year
              </label>
              <label className="flex items-center gap-2">
                <Checkbox
                  checked={filters.exclude_current_month}
                  onCheckedChange={(on) => setFilter('exclude_current_month', on === true)}
                />
                Leave out the current month
              </label>
            </div>
            <div className="flex flex-wrap items-center gap-3 text-sm">
              <span className="text-muted-foreground">Only weekdays:</span>
              {options.weekdays.map((name, day) => (
                <label key={name} className="flex items-center gap-1">
                  <Checkbox
                    checked={filters.weekdays.includes(day)}
                    onCheckedChange={(on) =>
                      setFilter('weekdays', toggled(filters.weekdays, day, on === true))
                    }
                  />
                  {name.slice(0, 3)}
                </label>
              ))}
            </div>
            <div className="flex flex-wrap items-center gap-3 text-sm">
              <span className="text-muted-foreground">Only months:</span>
              {MONTHS.map((name, i) => (
                <label key={name} className="flex items-center gap-1">
                  <Checkbox
                    checked={filters.months.includes(i + 1)}
                    onCheckedChange={(on) =>
                      setFilter('months', toggled(filters.months, i + 1, on === true))
                    }
                  />
                  {name}
                </label>
              ))}
            </div>
            {yearsOf(choice).length > 0 && (
              <div className="flex flex-wrap items-center gap-3 text-sm">
                <span className="text-muted-foreground">Only years:</span>
                {yearsOf(choice).map((year) => (
                  <label key={year} className="flex items-center gap-1">
                    <Checkbox
                      checked={filters.years.includes(year)}
                      onCheckedChange={(on) =>
                        setFilter('years', toggled(filters.years, year, on === true))
                      }
                    />
                    {year}
                  </label>
                ))}
              </div>
            )}
            <p className="text-xs text-muted-foreground">
              Nothing ticked means no restriction. Only sessions before the comparison date are
              used, so the compared session never feeds its own average.
            </p>
          </fieldset>
        </CardContent>
      </Card>

      {analysis.isError && (
        <Card>
          <CardContent className="pt-6 text-sm text-red-600">
            {errorSentence(analysis.error, 'The averages could not be calculated. Try again.')}
          </CardContent>
        </Card>
      )}

      {data && (
        <>
          {data.compared_message && (
            <p className="text-sm text-muted-foreground">{data.compared_message}</p>
          )}
          {data.periods.some((p) => p.sessions === 0) && (
            <p className="text-sm text-amber-600">
              {data.periods
                .filter((p) => p.sessions === 0)
                .map((p) => p.label)
                .join(', ')}{' '}
              has no sessions after the filters. Widen the period or clear a filter.
            </p>
          )}
          <Card>
            <CardContent className="space-y-1 pt-6 text-sm">
              <h2 className="text-base font-semibold">Reading the numbers</h2>
              {readingSentences(data).map((sentence) => (
                <p key={sentence}>{sentence}</p>
              ))}
            </CardContent>
          </Card>
          <SummaryCards data={data} />

          <Card>
            <CardContent className="space-y-3 pt-6">
              <div className="flex flex-wrap items-center gap-3">
                <h2 className="mr-auto text-lg font-semibold">
                  {data.symbol}: {data.compared?.live ? 'today' : data.compare_date} against history
                </h2>
                <Select value={unit} onValueChange={(v) => setUnit(v as ChartUnit)}>
                  <SelectTrigger className="w-[150px]" aria-label="Chart unit">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="points">Points</SelectItem>
                    <SelectItem value="percent">Percent</SelectItem>
                    <SelectItem value="price">Price</SelectItem>
                  </SelectContent>
                </Select>
                <Select
                  value={candles ? 'candles' : 'line'}
                  onValueChange={(v) => setCandles(v === 'candles')}
                >
                  <SelectTrigger className="w-[150px]" aria-label="Compared session as">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="line">Session as a line</SelectItem>
                    <SelectItem value="candles">Session as candles</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="flex flex-wrap gap-4 text-sm">
                {LINE_LABELS.map(([key, label]) => (
                  <label key={key} className="flex items-center gap-2">
                    <Checkbox
                      checked={lines[key]}
                      onCheckedChange={(on) => setLines((l) => ({ ...l, [key]: on === true }))}
                    />
                    {label}
                  </label>
                ))}
              </div>
              <ComparisonChart
                data={data}
                unit={unit}
                lines={lines}
                candles={candles}
                overlays={overlays}
                isDark={isDark}
                isAnalyzer={isAnalyzer}
              />
              <div className="flex flex-wrap items-center gap-2 text-sm">
                <span className="text-muted-foreground">Lay a past session over the chart:</span>
                <Input
                  type="date"
                  className="w-[160px]"
                  aria-label="Past session to add"
                  max={data.compare_date}
                  value={openDate}
                  onChange={(e) => setOpenDate(e.target.value)}
                />
                <Button variant="outline" size="sm" onClick={openSession} disabled={!openDate}>
                  Add to chart
                </Button>
                {opened.length > 0 && (
                  <Button variant="ghost" size="sm" onClick={() => setOpened([])}>
                    Clear added sessions
                  </Button>
                )}
                {openError && <span className="text-red-600">{openError}</span>}
              </div>
              <p className="text-xs text-muted-foreground">
                {unit === 'price'
                  ? data.compared
                    ? "Price places the historical movement on the compared session's own 09:15 open. "
                    : 'With no compared session, Price shows the average close per minute. '
                  : ''}
                {live && sessionOpenNow() ? 'Today updates every minute. ' : ''}
                Drag to zoom, double-click to reset, scroll to zoom, and use the camera button to
                save a PNG.
              </p>
            </CardContent>
          </Card>

          <SimilarTable
            sessions={data.similar}
            shown={shownSimilar}
            onToggle={(date, on) => setShownSimilar((list) => toggled(list, date, on))}
            periodLabel={data.periods[0]?.label ?? ''}
            upto={data.compared?.last_minute ?? null}
          />
          {data.periods[0] && <WindowTable data={data} period={data.periods[0]} />}
          <MinuteTable data={data} />

          <Card>
            <CardContent className="space-y-1 pt-6 text-xs text-muted-foreground">
              <div>
                Data: {data.quality.usable} of {data.quality.sessions} sessions usable (
                {data.quality.first_date} to {data.quality.last_date}). {data.quality.session},{' '}
                {data.quality.timezone}.
              </div>
              <div>
                Session quality:{' '}
                {Object.entries(data.quality.quality_counts)
                  .map(([k, v]) => `${k.replace('_', ' ')} ${v}`)
                  .join(', ')}
                . Left out: {data.quality.off_session_candles} candles outside 09:15 to 15:29,{' '}
                {data.quality.duplicate_candles} duplicates, {data.quality.invalid_candles} with
                impossible prices.
              </div>
              <div>
                Compared session from{' '}
                {data.compared?.source === 'broker'
                  ? 'the broker'
                  : data.compared
                    ? 'Historify'
                    : 'nowhere'}
                . Calculated {data.generated_at}. These figures describe how the market moved in the
                past. They are not a forecast.
              </div>
            </CardContent>
          </Card>
        </>
      )}
    </div>
  )
}

export default function IntradayAverage() {
  const options = useQuery({
    queryKey: ['intraday-average', 'options'],
    queryFn: intradayAverageApi.getOptions,
  })

  return (
    <div className="container mx-auto space-y-4 px-4 py-6">
      <div>
        <h1 className="text-2xl font-bold">Intraday Average</h1>
        <p className="text-sm text-muted-foreground">
          How an index has moved, minute by minute from its 09:15 open, across the sessions you
          choose, against today or any past session.
        </p>
      </div>
      <Methodology />
      {options.isLoading && <p className="text-sm text-muted-foreground">Loading instruments</p>}
      {options.isError && (
        <p className="text-sm text-red-600">
          {errorSentence(options.error, 'The list of instruments could not be loaded. Try again.')}
        </p>
      )}
      {options.data &&
        (options.data.symbols.length === 0 ? <EmptyState /> : <Analysis options={options.data} />)}
    </div>
  )
}
