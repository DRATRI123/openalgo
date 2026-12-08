import { useMutation } from '@tanstack/react-query'
import { useMemo, useState } from 'react'
import { Link } from 'react-router'
import {
  type Dataset,
  type Inventory,
  type QualityReport,
  quantResearchApi,
} from '@/api/quant-research'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import { type Cell, downloadCsv, errorSentence, num } from '@/lib/quantResearch'
import { Notice, Section, Stat } from './Controls'

const REMOVED_LABELS: Record<string, string> = {
  missing_price: 'Missing price',
  non_positive_price: 'Zero or negative price',
  outside_range: 'Open or close outside the high-low range',
  duplicate_session: 'Session stamped twice',
}

function csvOf(rows: Dataset[]): string {
  const header = [
    'Symbol',
    'Exchange',
    'Interval',
    'Asset class',
    'Name',
    'First',
    'Last',
    'Candles',
  ]
  const body: Cell[][] = rows.map((r) => [
    r.symbol,
    r.exchange,
    r.interval,
    r.asset_class,
    r.name,
    r.first,
    r.last,
    r.records,
  ])
  return [header, ...body].map((row) => row.map((c) => (c ?? '').toString()).join(',')).join('\n')
}

function QualityPanel({ report }: { report: QualityReport }) {
  const removed = Object.entries(report.removed).filter(([, v]) => v > 0)
  return (
    <div className="space-y-3 rounded-md border p-4">
      <div className="font-medium">
        Data quality: {report.symbol} ({report.exchange}), {report.interval}
      </div>
      <div className="grid grid-cols-2 gap-2 md:grid-cols-4">
        <Stat label="Candles stored" value={num(report.records, 0)} />
        <Stat label="Usable after checks" value={num(report.usable_records, 0)} />
        <Stat label="Sessions" value={num(report.sessions, 0)} />
        <Stat
          label="Zero-volume candles"
          value={num(report.zero_volume_records, 0)}
          hint="Normal for indices"
        />
        {report.calendar_checked && (
          <>
            <Stat label="Expected sessions" value={num(report.expected_sessions ?? 0, 0)} />
            <Stat label="Missing sessions" value={num(report.missing_sessions ?? 0, 0)} />
            <Stat
              label="Sessions on closed days"
              value={num(report.sessions_on_closed_days ?? 0, 0)}
            />
          </>
        )}
        {report.session_checked && (
          <>
            <Stat
              label="Candles outside the session"
              value={num(report.off_session_candles ?? 0, 0)}
              hint={report.session}
            />
            <Stat
              label="Sessions below 90% of candles"
              value={num(report.sessions_below_90pct ?? 0, 0)}
            />
          </>
        )}
      </div>
      <ul className="list-disc space-y-1 pl-5 text-sm text-muted-foreground">
        <li>
          {report.first} to {report.last}. {report.timezone}.
        </li>
        {removed.length === 0 ? (
          <li>No candle failed the price checks.</li>
        ) : (
          removed.map(([k, v]) => (
            <li key={k}>
              {REMOVED_LABELS[k] ?? k}: {v} left out of every calculation.
            </li>
          ))
        )}
        {report.calendar_checked === false && (
          <li>This exchange has no holiday calendar here, so missing sessions are not counted.</li>
        )}
        {(report.missing_examples?.length ?? 0) > 0 && (
          <li>Latest missing sessions: {report.missing_examples?.join(', ')}</li>
        )}
        {(report.closed_day_examples?.length ?? 0) > 0 && (
          <li>Latest sessions on closed days: {report.closed_day_examples?.join(', ')}</li>
        )}
        {(report.thin_session_examples?.length ?? 0) > 0 && (
          <li>Latest thin sessions: {report.thin_session_examples?.join(', ')}</li>
        )}
      </ul>
    </div>
  )
}

export function InventoryTab({ inventory }: { inventory: Inventory }) {
  const [search, setSearch] = useState('')
  const quality = useMutation({ mutationFn: quantResearchApi.quality })
  const rows = useMemo(() => {
    const term = search.trim().toUpperCase()
    if (!term) return inventory.datasets
    return inventory.datasets.filter((d) =>
      `${d.symbol} ${d.exchange} ${d.name ?? ''} ${d.asset_class}`.toUpperCase().includes(term)
    )
  }, [inventory.datasets, search])
  const s = inventory.summary

  if (inventory.datasets.length === 0) {
    return (
      <Notice>
        Historify holds no history yet, so there is nothing to analyse. Download daily (D) candles
        for the symbols you want on the{' '}
        <Link className="underline" to="/historify">
          Historify
        </Link>{' '}
        page, or import them from CSV or Parquet there, then come back.
      </Notice>
    )
  }

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-2 md:grid-cols-5">
        <Stat
          label="Datasets"
          value={num(s.datasets, 0)}
          hint="One per symbol, exchange and interval"
        />
        <Stat label="Instruments" value={num(s.instruments, 0)} />
        <Stat label="Candles" value={num(s.records, 0)} />
        <Stat label="Intervals" value={s.intervals.join(', ')} />
        <Stat
          label="Asset classes"
          value={s.asset_classes.join(', ')}
          hint={s.exchanges.join(', ')}
        />
      </div>
      <p className="text-sm text-muted-foreground">
        Daily (D) candles feed the single-symbol, comparison, correlation and pair tabs; 1-minute
        candles feed the intraday timeframes. Check a dataset before trusting results from it. To
        check every dataset at once, run{' '}
        <code className="rounded bg-muted px-1">
          uv run python scripts/historify_inventory.py --quality
        </code>{' '}
        in the OpenAlgo folder.
      </p>
      {quality.isError && (
        <Notice>{errorSentence(quality.error, 'The check could not run. Try again.')}</Notice>
      )}
      {quality.data && <QualityPanel report={quality.data} />}
      <Section
        title={`Datasets (${rows.length})`}
        actions={
          <div className="flex gap-2">
            <Input
              className="w-56"
              placeholder="Filter by symbol, exchange or class"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
            <Button
              variant="outline"
              onClick={() => downloadCsv(csvOf(rows), 'historify-inventory')}
            >
              Export CSV
            </Button>
          </div>
        }
      >
        <div className="max-h-[480px] overflow-auto rounded-md border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Symbol</TableHead>
                <TableHead>Exchange</TableHead>
                <TableHead>Class</TableHead>
                <TableHead>Interval</TableHead>
                <TableHead>First</TableHead>
                <TableHead>Last</TableHead>
                <TableHead className="text-right">Candles</TableHead>
                <TableHead />
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((d) => (
                <TableRow key={`${d.symbol}:${d.exchange}:${d.interval}`}>
                  <TableCell className="font-medium">
                    {d.symbol}
                    {d.name && <div className="text-xs text-muted-foreground">{d.name}</div>}
                  </TableCell>
                  <TableCell>{d.exchange}</TableCell>
                  <TableCell>{d.asset_class}</TableCell>
                  <TableCell>{d.interval}</TableCell>
                  <TableCell>{d.first?.slice(0, 10)}</TableCell>
                  <TableCell>{d.last?.slice(0, 10)}</TableCell>
                  <TableCell className="text-right tabular-nums">{num(d.records, 0)}</TableCell>
                  <TableCell>
                    {(d.interval === 'D' || d.interval === '1m') && (
                      <Button
                        size="sm"
                        variant="ghost"
                        disabled={quality.isPending}
                        onClick={() =>
                          quality.mutate({
                            symbol: d.symbol,
                            exchange: d.exchange,
                            interval: d.interval,
                          })
                        }
                      >
                        Check quality
                      </Button>
                    )}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      </Section>
    </div>
  )
}
