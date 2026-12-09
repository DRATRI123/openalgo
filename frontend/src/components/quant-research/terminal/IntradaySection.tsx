import { useMemo, useState } from 'react'
import { Button } from '@/components/ui/button'
import { num } from '@/lib/quantResearch'
import { Chart, Notice } from '../Controls'
import {
  DataTable,
  Kpi,
  KpiGrid,
  Panel,
  PropCell,
  propText,
  SectionState,
  SummaryTable,
  signedPct,
  usePlotLayout,
  useSection,
} from './parts'
import type { IntradayData, StudyFilters } from './types'

type SlotView = 'all' | 'anomalies'

export function IntradaySection({ filters }: { filters: StudyFilters }) {
  const query = useSection<IntradayData>('intraday', filters)
  const layout = usePlotLayout()
  const [view, setView] = useState<SlotView>('all')
  const latestByTime = useMemo(
    () => new Map((query.data?.latest?.rows ?? []).map((r) => [r.time, r])),
    [query.data]
  )
  return (
    <SectionState
      query={query}
      name="intraday"
      csv={(d) => ({
        method: [
          'Slot = candle start time. Move = close over open of that candle. Only sessions that printed the slot count.',
          'Latest session compared with every earlier session; z = (today - mean) / std of the cumulative move from the open.',
        ],
        header: [
          'Time',
          'Sessions',
          'Mean %',
          'Median %',
          'Std %',
          'Mean |move| %',
          'Mean range %',
          'Up %',
          'Max up %',
          'Max down %',
          'Today from open %',
          'Hist mean from open %',
          'z',
          'Percentile',
        ],
        rows: (d.slots ?? []).map((s) => {
          const t = latestByTime.get(s.time)
          return [
            s.time,
            s.n,
            s.mean_pct,
            s.median_pct,
            s.std_pct,
            s.mean_abs_pct,
            s.mean_range_pct,
            s.up.pct,
            s.max_up_pct,
            s.max_down_pct,
            t?.today ?? null,
            t?.mean ?? null,
            t?.z ?? null,
            t?.percentile ?? null,
          ]
        }),
      })}
    >
      {(d) => {
        if (!d.available || !d.slots)
          return <Notice>No candles inside the regular session for this period.</Notice>
        const latest = d.latest
        const rows = latest?.rows ?? []
        const slots =
          view === 'anomalies' ? d.slots.filter((s) => latestByTime.get(s.time)?.anomaly) : d.slots
        return (
          <>
            {d.clamped && (
              <Notice>
                Intraday analysis reads at most the last two years of minute candles, so this
                section covers {d.meta.start} to {d.meta.end}.
              </Notice>
            )}
            <KpiGrid>
              <Kpi
                label="Sessions"
                value={d.sessions?.toLocaleString('en-IN')}
                hint={d.meta.timeframe_label}
              />
              <Kpi
                label="Latest session"
                value={latest?.session ?? '-'}
                hint={`vs ${latest?.history_sessions ?? 0} earlier`}
              />
              <Kpi
                label="Latest from open"
                value={signedPct(rows[rows.length - 1]?.today)}
                signed={rows[rows.length - 1]?.today}
                hint={`z ${num(rows[rows.length - 1]?.z, 2)}`}
              />
              <Kpi label="Unusual slots" value={latest?.anomalies ?? 0} hint="|z| above 2" />
              <Kpi
                label="High before low"
                value={propText(d.formation?.high_first)}
                hint="share of sessions"
              />
              <Kpi
                label="Slots"
                value={d.slots.length}
                hint={d.session_known ? 'Regular session only' : 'Session not known'}
              />
            </KpiGrid>
            {latest?.available && (
              <Panel
                title={`Latest session against history: ${latest.session}`}
                note="Cumulative move from the session's open at each time, against the mean and 10th to 90th percentile band of every earlier session."
              >
                <Chart
                  data={[
                    {
                      type: 'scatter',
                      mode: 'lines',
                      name: '90th percentile',
                      x: rows.map((r) => r.time),
                      y: rows.map((r) => r.p90),
                      line: { width: 0 },
                      showlegend: false,
                    },
                    {
                      type: 'scatter',
                      mode: 'lines',
                      name: '10th to 90th',
                      x: rows.map((r) => r.time),
                      y: rows.map((r) => r.p10),
                      fill: 'tonexty',
                      fillcolor: 'rgba(37,99,235,0.12)',
                      line: { width: 0 },
                    },
                    {
                      type: 'scatter',
                      mode: 'lines',
                      name: 'Historical mean',
                      x: rows.map((r) => r.time),
                      y: rows.map((r) => r.mean),
                      line: { color: '#2563eb', width: 1.4 },
                    },
                    {
                      type: 'scatter',
                      mode: 'lines',
                      name: 'Historical median',
                      x: rows.map((r) => r.time),
                      y: rows.map((r) => r.median),
                      line: { color: '#64748b', width: 1, dash: 'dot' },
                    },
                    {
                      type: 'scatter',
                      mode: 'lines',
                      name: 'Latest',
                      x: rows.map((r) => r.time),
                      y: rows.map((r) => r.today),
                      line: { color: '#dc2626', width: 2 },
                    },
                  ]}
                  layout={layout('% from open', { xaxis: { type: 'category', nticks: 14 } })}
                  height={320}
                />
                <Chart
                  data={[
                    {
                      type: 'bar',
                      name: 'z-score',
                      x: rows.map((r) => r.time),
                      y: rows.map((r) => r.z),
                      marker: { color: rows.map((r) => (r.anomaly ? '#dc2626' : '#94a3b8')) },
                    },
                  ]}
                  layout={layout('z', { xaxis: { type: 'category', nticks: 14 } })}
                  height={160}
                />
              </Panel>
            )}
            <Panel
              title="Time-of-day statistics"
              note="Each slot's own candle across the sessions that printed it. Move is close over open of that candle."
              actions={
                <div className="flex gap-1">
                  {(['all', 'anomalies'] as const).map((v) => (
                    <Button
                      key={v}
                      size="sm"
                      variant={view === v ? 'default' : 'outline'}
                      className="h-7 text-xs"
                      onClick={() => setView(v)}
                    >
                      {v === 'all' ? 'All slots' : 'Unusual today'}
                    </Button>
                  ))}
                </div>
              }
            >
              <Chart
                data={[
                  {
                    type: 'bar',
                    name: 'Mean move %',
                    x: d.slots.map((s) => s.time),
                    y: d.slots.map((s) => s.mean_pct),
                    marker: { color: '#2563eb' },
                  },
                  {
                    type: 'scatter',
                    mode: 'lines',
                    name: 'Mean range %',
                    x: d.slots.map((s) => s.time),
                    y: d.slots.map((s) => s.mean_range_pct),
                    yaxis: 'y2',
                    line: { color: '#d97706', width: 1.2 },
                  },
                ]}
                layout={layout('Mean move %', {
                  xaxis: { type: 'category', nticks: 14 },
                  yaxis2: {
                    overlaying: 'y',
                    side: 'right',
                    title: { text: 'Mean range %' },
                    showgrid: false,
                  },
                })}
                height={240}
              />
              <div className="max-h-96 overflow-y-auto">
                <DataTable
                  header={[
                    'Time',
                    'n',
                    'Mean',
                    'Median',
                    'Std',
                    'Mean |move|',
                    'Mean range',
                    'Up',
                    'Max up',
                    'Max down',
                    ...(d.has_volume ? ['Mean volume'] : []),
                    'Today',
                    'z',
                    'Pctile',
                  ]}
                  rows={slots.map((s) => {
                    const t = latestByTime.get(s.time)
                    return [
                      s.time,
                      s.n,
                      signedPct(s.mean_pct, 4),
                      signedPct(s.median_pct, 4),
                      num(s.std_pct, 4),
                      num(s.mean_abs_pct, 4),
                      num(s.mean_range_pct, 4),
                      <PropCell key="u" p={s.up} />,
                      signedPct(s.max_up_pct, 3),
                      signedPct(s.max_down_pct, 3),
                      ...(d.has_volume ? [num(s.mean_volume, 0)] : []),
                      signedPct(t?.today, 3),
                      <span
                        key="z"
                        className={t?.anomaly ? 'font-semibold text-red-600 dark:text-red-400' : ''}
                      >
                        {num(t?.z, 2)}
                      </span>,
                      num(t?.percentile, 0),
                    ]
                  })}
                />
              </div>
            </Panel>
            <div className="grid gap-3 xl:grid-cols-2">
              <Panel
                title="Opening ranges"
                note="The first N minutes' high-low range, and how often the rest of the session broke out of it."
              >
                <DataTable
                  header={[
                    'First',
                    'Sessions',
                    'Median range',
                    'Broke above',
                    'Broke below',
                    'Both',
                    'Held',
                  ]}
                  rows={(d.opening_ranges ?? []).map((o) => [
                    `${o.minutes} min`,
                    o.sessions,
                    `${num(o.range_pct.median, 3)}%`,
                    <PropCell key="a" p={o.broke_above} />,
                    <PropCell key="b" p={o.broke_below} />,
                    propText(o.broke_both),
                    propText(o.held),
                  ])}
                />
                <div className="mt-3">
                  <SummaryTable
                    rows={(d.opening_ranges ?? []).map((o) => ({
                      label: `First ${o.minutes} min range, %`,
                      summary: o.range_pct,
                    }))}
                  />
                </div>
              </Panel>
              {d.formation && (
                <Panel
                  title="When the session's high and low print"
                  note={`Share of sessions whose high or low formed in each ${d.formation.bucket_minutes}-minute bucket.`}
                >
                  <Chart
                    data={[
                      {
                        type: 'bar',
                        name: 'High',
                        x: d.formation.buckets,
                        y: d.formation.high_pct,
                        marker: { color: '#16a34a' },
                      },
                      {
                        type: 'bar',
                        name: 'Low',
                        x: d.formation.buckets,
                        y: d.formation.low_pct,
                        marker: { color: '#dc2626' },
                      },
                    ]}
                    layout={layout('% of sessions', { xaxis: { type: 'category' } })}
                    height={260}
                  />
                </Panel>
              )}
            </div>
          </>
        )
      }}
    </SectionState>
  )
}
