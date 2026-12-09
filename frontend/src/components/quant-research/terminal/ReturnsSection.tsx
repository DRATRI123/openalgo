import { num } from '@/lib/quantResearch'
import { Chart, Notice } from '../Controls'
import {
  DataTable,
  HistogramChart,
  Kpi,
  KpiGrid,
  Panel,
  PropCell,
  pValue,
  SectionState,
  SUMMARY_HEADER,
  SummaryTable,
  signedPct,
  summaryCells,
  TestTable,
  usePlotLayout,
  useSection,
  verdict,
} from './parts'
import type { ReturnsData, StudyFilters } from './types'

export function ReturnsSection({ filters }: { filters: StudyFilters }) {
  const query = useSection<ReturnsData>('returns', filters)
  const layout = usePlotLayout()
  return (
    <SectionState
      query={query}
      name="returns"
      csv={(d) => ({
        method: [
          'Returns in percent between consecutive closes; intraday returns never span two sessions.',
        ],
        header: SUMMARY_HEADER,
        rows: [
          summaryCells(`${d.kind ?? ''} returns`, d.summary, 6),
          summaryCells('Other return type', d.other_kind, 6),
        ],
      })}
    >
      {(d) =>
        !d.summary ? (
          <Notice>
            Too few returns in this period to describe a distribution. Pick a longer period.
          </Notice>
        ) : (
          <>
            <KpiGrid>
              <Kpi label="Mean" value={signedPct(d.summary.mean, 4)} signed={d.summary.mean} />
              <Kpi label="Median" value={signedPct(d.summary.median, 4)} />
              <Kpi label="Std dev" value={`${num(d.summary.std, 4)}%`} />
              <Kpi label="Skew" value={num(d.summary.skew, 3)} hint="0 for a symmetric shape" />
              <Kpi
                label="Excess kurtosis"
                value={num(d.summary.excess_kurtosis, 3)}
                hint="0 for a normal"
              />
              <Kpi
                label="Better fit"
                value={d.fits?.better_fit ?? '-'}
                hint={`Student-t df ${num(d.fits?.student_t.df, 2)}`}
              />
            </KpiGrid>
            <div className="grid gap-3 xl:grid-cols-3">
              <Panel
                title="Return distribution"
                note="Histogram with a normal and a Student-t fitted by maximum likelihood. Fat tails show as bars outside the dashed curve."
                className="xl:col-span-2"
              >
                {d.histogram && (
                  <HistogramChart
                    hist={d.histogram}
                    name="Returns"
                    xTitle="Return, %"
                    height={300}
                  />
                )}
              </Panel>
              <Panel
                title="Quantile-quantile against the normal"
                note="Points off the line are where the data departs from normal."
              >
                {d.qq && (
                  <Chart
                    data={[
                      {
                        type: 'scatter',
                        mode: 'markers',
                        name: 'Sample',
                        x: d.qq.theoretical,
                        y: d.qq.sample,
                        marker: { size: 4, color: '#2563eb' },
                      },
                      {
                        type: 'scatter',
                        mode: 'lines',
                        name: 'Normal',
                        x: [d.qq.theoretical[0], d.qq.theoretical[d.qq.theoretical.length - 1]],
                        y: [d.qq.theoretical[0], d.qq.theoretical[d.qq.theoretical.length - 1]],
                        line: { color: '#dc2626', dash: 'dash', width: 1 },
                      },
                    ]}
                    layout={layout('Sample z', {
                      xaxis: { title: { text: 'Normal z' } },
                      hovermode: 'closest',
                      showlegend: false,
                    })}
                    height={300}
                  />
                )}
              </Panel>
            </div>
            <Panel title="Descriptive statistics" note="Percent per candle.">
              <SummaryTable
                digits={4}
                rows={[
                  {
                    label: d.kind === 'log' ? 'Log returns' : 'Simple returns',
                    summary: d.summary,
                  },
                  {
                    label: d.kind === 'log' ? 'Simple returns' : 'Log returns',
                    summary: d.other_kind,
                  },
                ]}
              />
            </Panel>
            <div className="grid gap-3 xl:grid-cols-2">
              <Panel
                title="Normality tests"
                note="Each assumes returns are normal; a rejection means they are not."
              >
                {d.tests && <TestTable tests={d.tests} />}
              </Panel>
              <Panel title="Direction" note="Share of candles with a 95% interval.">
                {d.probabilities && (
                  <DataTable
                    header={['Outcome', 'Share']}
                    rows={[
                      ['Up', <PropCell key="u" p={d.probabilities.positive} />],
                      ['Down', <PropCell key="d" p={d.probabilities.negative} />],
                      ['Unchanged', <PropCell key="z" p={d.probabilities.zero} />],
                    ]}
                  />
                )}
                {d.tails && (
                  <div className="mt-3">
                    <DataTable
                      header={['Beyond', 'Observed', 'Up', 'Down', 'Normal expects', 'Ratio']}
                      rows={d.tails.map((t) => [
                        `${t.sigma} std dev`,
                        t.observed,
                        t.up,
                        t.down,
                        num(t.normal_expected, 1),
                        num(t.ratio, 2),
                      ])}
                    />
                  </div>
                )}
              </Panel>
            </div>
            <div className="grid gap-3 xl:grid-cols-2">
              <Panel
                title="What came next"
                note="The next candle's return after each kind of candle. Large moves are judged on the whole period's spread, so this describes the history; it is not a tradable signal."
              >
                {d.conditional && (
                  <>
                    <DataTable
                      header={['After', 'n', 'Mean', 'Median', 'Next up']}
                      rows={d.conditional.rows.map((r) => [
                        r.condition,
                        r.n,
                        signedPct(r.mean, 4),
                        signedPct(r.median, 4),
                        <PropCell key="p" p={r.up} />,
                      ])}
                    />
                    {d.conditional.test && (
                      <p className="mt-2 text-xs text-muted-foreground">
                        {d.conditional.test.name}: p = {pValue(d.conditional.test.p_value)} (
                        {verdict(d.conditional.test.p_value)}). Null: {d.conditional.test.null}.
                      </p>
                    )}
                  </>
                )}
              </Panel>
              <Panel title="Largest moves">
                {d.extremes && (
                  <DataTable
                    header={['Best', 'Return', 'Worst', 'Return']}
                    rows={d.extremes.best.map((b, i) => [
                      b.at,
                      signedPct(b.value, 3),
                      d.extremes?.worst[i]?.at ?? '-',
                      signedPct(d.extremes?.worst[i]?.value, 3),
                    ])}
                  />
                )}
              </Panel>
            </div>
          </>
        )
      }
    </SectionState>
  )
}
