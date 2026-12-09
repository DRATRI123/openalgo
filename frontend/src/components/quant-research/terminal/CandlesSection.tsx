import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { num } from '@/lib/quantResearch'
import {
  DataTable,
  HistogramChart,
  Panel,
  PropCell,
  SectionState,
  SUMMARY_HEADER,
  SummaryTable,
  summaryCells,
  useSection,
} from './parts'
import type { CandlesData, StudyFilters } from './types'

const TYPE_LABELS: [keyof Omit<CandlesData['types'], 'doji_body_share'>, string][] = [
  ['bullish', 'Bullish (close above open)'],
  ['bearish', 'Bearish (close below open)'],
  ['unchanged', 'Unchanged (close equals open)'],
  ['doji', 'Doji'],
  ['inside_bar', 'Inside bar'],
  ['outside_bar', 'Outside bar'],
]

export function CandlesSection({ filters }: { filters: StudyFilters }) {
  const query = useSection<CandlesData>('candles', filters)
  const [unit, setUnit] = useState<'percent' | 'points'>('percent')
  return (
    <SectionState
      query={query}
      name="price-statistics"
      csv={(d) => ({
        method: [
          'Measures inside a candle are divided by its open; measures between candles by the previous close.',
          'Intraday: the previous candle must be in the same session; only a session first candle has a gap.',
        ],
        header: [...SUMMARY_HEADER, 'Unit'],
        rows: d.features.flatMap((f) => [
          [...summaryCells(f.label, f.percent, 6), 'percent'],
          ...(f.points ? [[...summaryCells(f.label, f.points, 6), 'points']] : []),
        ]),
      })}
    >
      {(d) => (
        <>
          <Panel
            title="Candle anatomy"
            note="Each candle's measures across the period. Body, wicks, range and the open-to moves are a share of that candle's open; change, gap and true range of the previous close."
            actions={
              <div className="flex gap-1">
                {(['percent', 'points'] as const).map((u) => (
                  <Button
                    key={u}
                    size="sm"
                    variant={unit === u ? 'default' : 'outline'}
                    className="h-7 text-xs"
                    onClick={() => setUnit(u)}
                  >
                    {u === 'percent' ? 'Percent' : 'Points'}
                  </Button>
                ))}
              </div>
            }
          >
            <SummaryTable
              digits={unit === 'percent' ? 3 : 2}
              rows={d.features
                .filter((f) => unit === 'percent' || f.points)
                .map((f) => ({
                  label: f.label,
                  summary: unit === 'percent' ? f.percent : f.points,
                }))}
            />
          </Panel>
          <div className="grid gap-3 xl:grid-cols-2">
            <Panel
              title="Candle types"
              note={`Share of candles with a 95% interval. A doji's body is at most ${num(
                d.types.doji_body_share * 100,
                0
              )}% of its range; inside and outside bars compare with the previous candle.`}
            >
              <DataTable
                header={['Type', 'Share', 'Count']}
                rows={TYPE_LABELS.map(([key, label]) => [
                  label,
                  <PropCell key={key} p={d.types[key]} />,
                  d.types[key].count.toLocaleString('en-IN'),
                ])}
              />
            </Panel>
            <Panel
              title="Close location value"
              note="Where the close sits in the candle's range: +1 at the high, -1 at the low."
            >
              <HistogramChart
                hist={d.clv_histogram}
                name="Candles"
                xTitle="Close location value"
                height={220}
              />
              <SummaryTable rows={[{ label: 'Close location', summary: d.clv }]} />
            </Panel>
          </div>
          <div className="grid gap-3 xl:grid-cols-2">
            {(['bullish', 'bearish'] as const).map((side) => {
              const s = d.streaks[side]
              return (
                <Panel
                  key={side}
                  title={`Consecutive ${side} candles`}
                  note={`${s.runs.toLocaleString('en-IN')} runs, longest ${s.longest}, mean ${num(
                    s.mean_length
                  )}, current ${s.current}. Odds a run of this length goes on one more candle; the run still open is left out.`}
                >
                  <DataTable
                    header={['Run length', 'Runs reaching it', 'Went on']}
                    rows={s.continuation.map((r) => [r.length, r.runs, <PropCell key="p" p={r} />])}
                  />
                </Panel>
              )
            })}
          </div>
          <Panel title="Range distribution" note="Candle range as a percent of its open.">
            <HistogramChart hist={d.range_histogram} name="Candles" xTitle="Range, % of open" />
          </Panel>
        </>
      )}
    </SectionState>
  )
}
