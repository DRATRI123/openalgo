import { num } from '@/lib/quantResearch'
import {
  DataTable,
  HistogramChart,
  Kpi,
  KpiGrid,
  Panel,
  PropCell,
  propText,
  pValue,
  SectionState,
  SummaryTable,
  signedPct,
  useSection,
} from './parts'
import type { GapOutcomes, GapSide, GapsData, StudyFilters } from './types'

function outcomeCells(o: GapOutcomes) {
  return [
    o.n,
    propText(o.filled),
    propText(o.continued),
    propText(o.reversed),
    o.mean_fill_pct === null ? '-' : `${num(o.mean_fill_pct, 0)}%`,
  ]
}

function SidePanel({ side, label }: { side: GapSide; label: string }) {
  return (
    <Panel
      title={`Gaps ${label}`}
      note={`${propText(side.frequency)} of sessions. Mean gap ${signedPct(side.mean_gap_pct, 2)}.`}
    >
      <DataTable
        header={['', 'Share']}
        rows={[
          ['Filled the same session', <PropCell key="f" p={side.filled} />],
          ['Continued (closed beyond the open)', <PropCell key="c" p={side.continued} />],
          [
            'Reversed (closed back past the previous close)',
            <PropCell key="r" p={side.reversed} />,
          ],
        ]}
      />
      <div className="mt-3 space-y-3">
        <DataTable
          header={['Size', 'n', 'Filled', 'Continued', 'Reversed', 'Mean fill']}
          rows={side.by_size.map((b) => [
            `${num(b.from, 1)}% to ${b.to === null ? 'more' : `${num(b.to, 1)}%`}`,
            ...outcomeCells(b),
          ])}
        />
        <DataTable
          header={['Weekday', 'n', 'Filled', 'Continued', 'Reversed', 'Mean fill']}
          rows={side.by_weekday.map((b) => [b.weekday, ...outcomeCells(b)])}
        />
        <DataTable
          header={['Volatility regime', 'n', 'Filled', 'Continued', 'Reversed', 'Mean fill']}
          rows={side.by_regime.map((b) => [b.regime, ...outcomeCells(b)])}
        />
      </div>
    </Panel>
  )
}

export function GapsSection({ filters }: { filters: StudyFilters }) {
  const query = useSection<GapsData>('gaps', filters)
  return (
    <SectionState
      query={query}
      name="gaps-ranges"
      csv={(d) => ({
        method: [
          `Gap: open against the previous session close, counted at ${d.gaps.threshold_pct}% or more.`,
          'Filled: the session low (gap up) or high (gap down) reached the previous close.',
        ],
        header: ['Side', 'Bucket', 'n', 'Filled %', 'Continued %', 'Reversed %', 'Mean fill %'],
        rows: (['up', 'down'] as const).flatMap((s) =>
          d.gaps[s].by_size.map((b) => [
            s,
            `${b.from}-${b.to ?? 'more'}`,
            b.n,
            b.filled.pct,
            b.continued.pct,
            b.reversed.pct,
            b.mean_fill_pct,
          ])
        ),
      })}
    >
      {(d) => (
        <>
          <KpiGrid>
            <Kpi
              label="Gap up"
              value={propText(d.gaps.up.frequency)}
              hint={`at ${d.gaps.threshold_pct}% or more`}
            />
            <Kpi label="Gap up filled" value={propText(d.gaps.up.filled)} />
            <Kpi label="Gap down" value={propText(d.gaps.down.frequency)} />
            <Kpi label="Gap down filled" value={propText(d.gaps.down.filled)} />
            <Kpi
              label="Range today"
              value={`${num(d.ranges.current_pct, 2)}%`}
              hint={`${num(d.ranges.current_percentile, 0)}th percentile`}
            />
            <Kpi
              label="Range vs recent"
              value={`${num(d.ranges.expansion.current, 2)}x`}
              hint={`of the last ${d.ranges.window} sessions' mean`}
            />
          </KpiGrid>
          <Panel
            title="How gaps are judged"
            note="A gap is the open against the previous close. Filled: the session reached the previous close. Partial fill: how much of the gap it took back, capped at 100%. The regime is judged on volatility up to the previous close. Time to fill needs minute candles and is not measured here."
          >
            <HistogramChart hist={d.gaps.histogram} name="Sessions" xTitle="Gap, %" height={220} />
            {d.gaps.size_vs_range && (
              <p className="text-xs text-muted-foreground">
                Larger gaps and the session's range: Spearman{' '}
                {num(d.gaps.size_vs_range.spearman, 3)} (p {pValue(d.gaps.size_vs_range.p_value)},
                n={d.gaps.size_vs_range.n}).
              </p>
            )}
          </Panel>
          <div className="grid gap-3 xl:grid-cols-2">
            <SidePanel side={d.gaps.up} label="up" />
            <SidePanel side={d.gaps.down} label="down" />
          </div>
          <Panel
            title="Ranges"
            note="High minus low as a percent of the open; weekly and monthly ranges from the week's and month's own high and low."
          >
            <SummaryTable
              rows={[
                { label: 'Session range, %', summary: d.ranges.session_pct },
                { label: 'Session range, points', summary: d.ranges.session_points },
                { label: 'Weekly range, %', summary: d.ranges.weekly_pct },
                { label: 'Monthly range, %', summary: d.ranges.monthly_pct },
                {
                  label: `Range over prior ${d.ranges.window}-session mean`,
                  summary: d.ranges.expansion.summary,
                },
              ]}
            />
          </Panel>
          <div className="grid gap-3 xl:grid-cols-3">
            <Panel title="Chance the range exceeds">
              <DataTable
                header={['Threshold', 'Sessions above']}
                rows={d.ranges.exceed_pct.map((r) => [
                  `${r.threshold}%`,
                  <PropCell key="p" p={r} />,
                ])}
              />
              <div className="mt-2">
                <DataTable
                  header={['Points', 'Sessions above']}
                  rows={d.ranges.exceed_points.map((r) => [
                    `${num(r.threshold, 1)} (${r.multiple}x median)`,
                    <PropCell key="p" p={r} />,
                  ])}
                />
              </div>
            </Panel>
            <Panel title="Against the previous session">
              <DataTable
                header={['', 'Share']}
                rows={[
                  [
                    'High above the previous high',
                    <PropCell key="a" p={d.ranges.breakouts.above_previous_high} />,
                  ],
                  [
                    'Low below the previous low',
                    <PropCell key="b" p={d.ranges.breakouts.below_previous_low} />,
                  ],
                  ['Both (outside session)', <PropCell key="c" p={d.ranges.breakouts.both} />],
                  ['Neither (inside session)', <PropCell key="d" p={d.ranges.breakouts.inside} />],
                  ['Range above 1.5x recent', <PropCell key="e" p={d.ranges.expansion.expanded} />],
                  [
                    'Range below 0.5x recent',
                    <PropCell key="f" p={d.ranges.expansion.contracted} />,
                  ],
                ]}
              />
            </Panel>
            <Panel title="Session range distribution">
              <HistogramChart
                hist={d.ranges.histogram}
                name="Sessions"
                xTitle="Range, %"
                height={220}
              />
            </Panel>
          </div>
        </>
      )}
    </SectionState>
  )
}
