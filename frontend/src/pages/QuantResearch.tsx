import { useQuery } from '@tanstack/react-query'
import { type ReactNode, useMemo, useState } from 'react'
import { Link } from 'react-router'
import { type Dataset, quantResearchApi } from '@/api/quant-research'
import { CompareTab } from '@/components/quant-research/CompareTab'
import { type InstrumentOption, Notice } from '@/components/quant-research/Controls'
import { CorrelationTab } from '@/components/quant-research/CorrelationTab'
import { InventoryTab } from '@/components/quant-research/InventoryTab'
import { Methodology } from '@/components/quant-research/Methodology'
import { PairTab } from '@/components/quant-research/PairTab'
import { CandlesSection } from '@/components/quant-research/terminal/CandlesSection'
import { FilterBar } from '@/components/quant-research/terminal/FilterBar'
import { GapsSection } from '@/components/quant-research/terminal/GapsSection'
import { IntradaySection } from '@/components/quant-research/terminal/IntradaySection'
import { MetricReference } from '@/components/quant-research/terminal/MetricReference'
import { OverviewSection } from '@/components/quant-research/terminal/OverviewSection'
import { ReturnsSection } from '@/components/quant-research/terminal/ReturnsSection'
import { RiskSection } from '@/components/quant-research/terminal/RiskSection'
import { SeasonalitySection } from '@/components/quant-research/terminal/SeasonalitySection'
import { TimeSeriesSection } from '@/components/quant-research/terminal/TimeSeriesSection'
import type { StudyFilters } from '@/components/quant-research/terminal/types'
import { VolatilitySection } from '@/components/quant-research/terminal/VolatilitySection'
import { Card, CardContent } from '@/components/ui/card'
import { errorSentence, labelOf, parseKey } from '@/lib/quantResearch'

interface SectionEntry {
  id: string
  label: string
}

const GROUPS: { title: string; items: SectionEntry[] }[] = [
  {
    title: 'Single instrument',
    items: [
      { id: 'overview', label: 'Overview' },
      { id: 'candles', label: 'Price statistics' },
      { id: 'returns', label: 'Returns' },
      { id: 'volatility', label: 'Volatility' },
      { id: 'intraday', label: 'Intraday' },
      { id: 'seasonality', label: 'Seasonality' },
      { id: 'gaps', label: 'Gaps and ranges' },
      { id: 'timeseries', label: 'Time series' },
      { id: 'risk', label: 'Risk' },
    ],
  },
  {
    title: 'Several instruments',
    items: [
      { id: 'correlation', label: 'Correlation matrix' },
      { id: 'pair', label: 'Cross-asset pair' },
      { id: 'compare', label: 'Compare' },
    ],
  },
  {
    title: 'Data and reference',
    items: [
      { id: 'data', label: 'Data and quality' },
      { id: 'reference', label: 'Metric reference' },
    ],
  },
]

const LATER = [
  'Pattern research',
  'Monte Carlo',
  'Regime models',
  'Advanced quant',
  'Custom research',
  'Backtesting',
]

const SINGLE = new Set(GROUPS[0].items.map((i) => i.id))

function optionsFor(datasets: Dataset[], intervals: string[]): InstrumentOption[] {
  const wanted = new Set(intervals)
  const seen = new Map<string, InstrumentOption>()
  for (const d of datasets) {
    if (!wanted.has(d.interval)) continue
    const key = `${d.symbol}:${d.exchange}`
    if (!seen.has(key)) seen.set(key, { key, name: d.name, assetClass: d.asset_class })
  }
  return [...seen.values()]
}

function firstSymbol(options: InstrumentOption[]): string | null {
  const nifty = options.find((o) => o.key.startsWith('NIFTY:'))
  return (nifty ?? options[0])?.key ?? null
}

export default function QuantResearch() {
  const inventory = useQuery({
    queryKey: ['quant-research', 'inventory'],
    queryFn: quantResearchApi.inventory,
  })
  const [section, setSection] = useState('overview')
  const [pair, setPair] = useState<[string, string] | null>(null)
  const [chosen, setChosen] = useState<StudyFilters | null>(null)

  const datasets = useMemo(() => inventory.data?.datasets ?? [], [inventory.data])
  const anyOptions = useMemo(() => optionsFor(datasets, ['D', '1m']), [datasets])
  const daily = useMemo(() => optionsFor(datasets, ['D']), [datasets])
  const minute = useMemo(() => optionsFor(datasets, ['1m']), [datasets])

  const start = firstSymbol(daily.length ? daily : anyOptions)
  const filters: StudyFilters | null =
    chosen ??
    (start
      ? {
          ...parseKey(start),
          timeframe: daily.length ? 'D' : '1m',
          period: { preset: daily.length ? '5y' : '1y' },
          rolling: 20,
          kind: 'simple',
          risk_free: 6.5,
          gap_threshold: 0.25,
          benchmark: null,
        }
      : null)

  const openPair = (a: string, b: string) => {
    setPair([a, b])
    setSection('pair')
  }

  let body: ReactNode = null
  if (inventory.data && filters) {
    const choices = inventory.data.choices
    const views: Record<string, ReactNode> = {
      overview: <OverviewSection filters={filters} />,
      candles: <CandlesSection filters={filters} />,
      returns: <ReturnsSection filters={filters} />,
      volatility: <VolatilitySection filters={filters} />,
      intraday: <IntradaySection filters={filters} />,
      seasonality: <SeasonalitySection filters={filters} />,
      gaps: <GapsSection filters={filters} />,
      timeseries: <TimeSeriesSection filters={filters} />,
      risk: <RiskSection filters={filters} />,
      correlation: (
        <CorrelationTab
          dailyOptions={daily}
          minuteOptions={minute}
          timeframes={choices.timeframes}
          period={filters.period}
          onPair={openPair}
        />
      ),
      pair: (
        <PairTab
          key={pair ? pair.join('|') : 'default'}
          dailyOptions={daily}
          minuteOptions={minute}
          timeframes={choices.timeframes}
          period={filters.period}
          initial={pair}
        />
      ),
      compare: <CompareTab options={daily} period={filters.period} />,
      data: <InventoryTab inventory={inventory.data} />,
      reference: (
        <div className="space-y-3">
          <MetricReference />
          <Methodology />
        </div>
      ),
    }
    body = views[section]
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <h1 className="text-xl font-bold">Quant Research</h1>
          <p className="text-xs text-muted-foreground">
            Statistics on any symbol Historify holds. Calculated from your stored history only:
            nothing is filled in, and every figure shows its sample size.
          </p>
        </div>
        {filters && SINGLE.has(section) && (
          <span className="rounded-md border px-2 py-1 text-xs tabular-nums">
            {labelOf(`${filters.symbol}:${filters.exchange}`)}, {filters.timeframe}
          </span>
        )}
      </div>
      {inventory.isError && (
        <Notice>
          {errorSentence(
            inventory.error,
            'The list of datasets could not be loaded. Refresh the page.'
          )}
        </Notice>
      )}
      {inventory.isLoading && <p className="text-sm text-muted-foreground">Reading Historify</p>}
      {inventory.data && !filters && (
        <Notice>
          Historify holds no history yet. Download or import daily or 1-minute candles on the{' '}
          <Link className="underline" to="/historify">
            Historify
          </Link>{' '}
          page, then come back.
        </Notice>
      )}
      {inventory.data && filters && (
        <>
          {SINGLE.has(section) && (
            <Card className="py-3">
              <CardContent className="px-4">
                <FilterBar
                  filters={filters}
                  onChange={setChosen}
                  options={anyOptions}
                  timeframes={inventory.data.choices.timeframes}
                  presets={inventory.data.choices.presets}
                />
              </CardContent>
            </Card>
          )}
          <div className="grid gap-3 lg:grid-cols-[190px_1fr]">
            <nav
              aria-label="Quant Research sections"
              className="space-y-3 lg:sticky lg:top-4 lg:self-start"
            >
              {GROUPS.map((group) => (
                <div key={group.title}>
                  <div className="px-2 pb-1 text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
                    {group.title}
                  </div>
                  <ul className="flex flex-wrap gap-1 lg:flex-col">
                    {group.items.map((item) => (
                      <li key={item.id}>
                        <button
                          type="button"
                          aria-current={section === item.id ? 'page' : undefined}
                          onClick={() => setSection(item.id)}
                          className={`w-full rounded-md px-2 py-1.5 text-left text-sm ${
                            section === item.id
                              ? 'bg-primary text-primary-foreground'
                              : 'hover:bg-muted text-foreground'
                          }`}
                        >
                          {item.label}
                        </button>
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
              <div className="hidden lg:block">
                <div className="px-2 pb-1 text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
                  Next phases
                </div>
                <ul className="space-y-0.5 px-2 text-xs text-muted-foreground">
                  {LATER.map((name) => (
                    <li key={name}>{name}</li>
                  ))}
                </ul>
              </div>
            </nav>
            <div className="min-w-0">{body}</div>
          </div>
        </>
      )}
    </div>
  )
}
