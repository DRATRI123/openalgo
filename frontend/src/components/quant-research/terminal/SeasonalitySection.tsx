import { num } from '@/lib/quantResearch'
import { Chart } from '../Controls'
import {
  DataTable,
  Panel,
  PropCell,
  pValue,
  SectionState,
  signedPct,
  usePlotLayout,
  useSection,
  verdict,
} from './parts'
import type { GroupRow, SeasonalityData, StudyFilters } from './types'

function GroupPanel({
  title,
  note,
  rows,
  unit,
}: {
  title: string
  note: string
  rows: GroupRow[]
  unit: string
}) {
  const layout = usePlotLayout()
  return (
    <Panel title={title} note={note}>
      <Chart
        data={[
          {
            type: 'bar',
            name: 'Mean',
            x: rows.map((r) => r.label),
            y: rows.map((r) => r.mean),
            marker: { color: rows.map((r) => ((r.mean ?? 0) >= 0 ? '#16a34a' : '#dc2626')) },
          },
          {
            type: 'scatter',
            mode: 'markers',
            name: 'Median',
            x: rows.map((r) => r.label),
            y: rows.map((r) => r.median),
            marker: { color: '#2563eb', size: 7 },
          },
        ]}
        layout={layout(`${unit}, %`, { xaxis: { type: 'category' }, hovermode: 'closest' })}
        height={200}
      />
      <DataTable
        header={['', 'n', 'Mean', 'Median', 'Std', 'Up']}
        rows={rows.map((r) => [
          r.label,
          r.n,
          signedPct(r.mean, 3),
          signedPct(r.median, 3),
          num(r.std, 3),
          <PropCell key="u" p={r.up} />,
        ])}
      />
    </Panel>
  )
}

export function SeasonalitySection({ filters }: { filters: StudyFilters }) {
  const query = useSection<SeasonalityData>('seasonality', filters)
  return (
    <SectionState
      query={query}
      name="seasonality"
      csv={(d) => ({
        method: [
          'Session returns from daily candles. Months and quarters use period returns.',
          'p-values adjusted together with Benjamini-Hochberg.',
        ],
        header: ['Group', 'Label', 'n', 'Mean %', 'Median %', 'Std %', 'Up %'],
        rows: [
          ...d.weekday.map((r) => ['Weekday', r.label, r.n, r.mean, r.median, r.std, r.up.pct]),
          ...d.month.map((r) => ['Month', r.label, r.n, r.mean, r.median, r.std, r.up.pct]),
          ...d.quarter.map((r) => ['Quarter', r.label, r.n, r.mean, r.median, r.std, r.up.pct]),
        ],
      })}
    >
      {(d) => (
        <>
          <Panel
            title="Are the calendar differences real?"
            note={`${d.sessions.toLocaleString('en-IN')} sessions over ${d.years} years. Every comparison is one of many, so the adjusted p-value (Benjamini-Hochberg) is the one to read. A surviving effect describes this history; it needs testing on data it was not found in before it is traded.`}
          >
            <DataTable
              header={['Comparison', 'Kruskal-Wallis p', 'ANOVA p', 'Adjusted p', 'At 5%']}
              rows={d.group_tests.map((t) => [
                `${t.name} returns differ`,
                pValue(t.kruskal_p),
                pValue(t.anova_p),
                pValue(t.adjusted_p),
                verdict(t.adjusted_p),
              ])}
            />
            <div className="mt-3">
              <DataTable
                header={[
                  'Effect',
                  'Sessions',
                  'Mean',
                  'Rest mean',
                  'Up',
                  'Welch p',
                  'Mann-Whitney p',
                  'Adjusted p',
                  'At 5%',
                ]}
                rows={d.effects.map((e) => [
                  e.name,
                  e.n ?? '-',
                  signedPct(e.mean, 3),
                  signedPct(e.rest_mean, 3),
                  <PropCell key="u" p={e.up} />,
                  pValue(e.welch_p),
                  pValue(e.mann_whitney_p),
                  pValue(e.adjusted_p),
                  verdict(e.adjusted_p),
                ])}
              />
            </div>
          </Panel>
          <div className="grid gap-3 xl:grid-cols-2">
            <GroupPanel
              title="Day of week"
              note="Session returns by weekday."
              rows={d.weekday}
              unit="Session return"
            />
            <GroupPanel
              title="Quarter"
              note="Quarterly returns by quarter of the year."
              rows={d.quarter}
              unit="Quarter return"
            />
            <GroupPanel
              title="Calendar month"
              note="Monthly returns by month: n is the number of years."
              rows={d.month}
              unit="Month return"
            />
            <GroupPanel
              title="Session returns by month"
              note="Every session's return, grouped by its month."
              rows={d.month_daily}
              unit="Session return"
            />
          </div>
        </>
      )}
    </SectionState>
  )
}
