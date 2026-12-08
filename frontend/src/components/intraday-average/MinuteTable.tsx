import { useMemo, useState } from 'react'
import { type AnalysisData, intradayAverageApi } from '@/api/intraday-average'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import {
  buildRows,
  DEFAULT_COLUMNS,
  exportCells,
  formatValue,
  sortRows,
  TABLE_COLUMNS,
  toCsv,
} from '@/lib/intradayAverage'
import { showToast } from '@/utils/toast'

const STEPS = [1, 5, 15, 30, 60]

function download(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  link.click()
  URL.revokeObjectURL(url)
}

export function MinuteTable({ data }: { data: AnalysisData }) {
  const [periodIndex, setPeriodIndex] = useState(0)
  const [chosen, setChosen] = useState<string[]>(DEFAULT_COLUMNS)
  const [step, setStep] = useState(5)
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const [sortBy, setSortBy] = useState<{ column: number; ascending: boolean } | null>(null)
  const [exporting, setExporting] = useState(false)

  const period = data.periods[Math.min(periodIndex, data.periods.length - 1)]
  const columns = useMemo(() => TABLE_COLUMNS.filter((c) => chosen.includes(c.key)), [chosen])
  const rows = useMemo(() => {
    const built = buildRows({ labels: data.labels, period, compared: data.compared }, columns, {
      step,
      from,
      to,
    })
    return sortBy ? sortRows(built, sortBy.column, sortBy.ascending) : built
  }, [data, period, columns, step, from, to, sortBy])

  const header = columns.map((c) => c.label)
  const filename = `intraday-average-${data.symbol}-${data.compare_date}`

  const toggleColumn = (key: string, on: boolean) => {
    setSortBy(null)
    setChosen((current) =>
      on
        ? TABLE_COLUMNS.filter((c) => c.key === key || current.includes(c.key)).map((c) => c.key)
        : current.filter((k) => k !== key || k === 'minute')
    )
  }

  const sortOn = (column: number) =>
    setSortBy((current) =>
      current?.column === column
        ? { column, ascending: !current.ascending }
        : { column, ascending: column === 0 }
    )

  const exportCsv = () => {
    const csv = toCsv(header, exportCells(columns, rows))
    download(new Blob([csv], { type: 'text/csv;charset=utf-8' }), `${filename}.csv`)
  }

  const exportExcel = async () => {
    setExporting(true)
    try {
      const blob = await intradayAverageApi.exportXlsx({
        sheet: `${data.symbol} ${period.label}`,
        header,
        rows: exportCells(columns, rows),
      })
      download(blob, `${filename}.xlsx`)
    } catch {
      showToast.error('The Excel file could not be made. Try the CSV export instead.')
    } finally {
      setExporting(false)
    }
  }

  if (!period.points) {
    return null
  }

  return (
    <Card>
      <CardContent className="space-y-3 pt-6">
        <div className="flex flex-wrap items-end gap-3">
          <h2 className="mr-auto text-lg font-semibold">Minute by minute</h2>
          {data.periods.length > 1 && (
            <Select value={String(periodIndex)} onValueChange={(v) => setPeriodIndex(Number(v))}>
              <SelectTrigger className="w-[190px]" aria-label="Period shown in the table">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {data.periods.map((p, i) => (
                  <SelectItem key={p.key} value={String(i)}>
                    {p.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
          <Select value={String(step)} onValueChange={(v) => setStep(Number(v))}>
            <SelectTrigger className="w-[130px]" aria-label="Rows every">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {STEPS.map((s) => (
                <SelectItem key={s} value={String(s)}>
                  Every {s} min
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Input
            className="w-[110px]"
            type="time"
            min="09:15"
            max="15:29"
            value={from}
            onChange={(e) => setFrom(e.target.value)}
            aria-label="From time"
          />
          <Input
            className="w-[110px]"
            type="time"
            min="09:15"
            max="15:29"
            value={to}
            onChange={(e) => setTo(e.target.value)}
            aria-label="To time"
          />
          <Popover>
            <PopoverTrigger asChild>
              <Button variant="outline">Columns</Button>
            </PopoverTrigger>
            <PopoverContent className="w-64">
              <fieldset className="grid grid-cols-2 gap-2">
                <legend className="mb-2 text-sm font-medium">Columns shown</legend>
                {TABLE_COLUMNS.filter((c) => c.key !== 'minute').map((c) => (
                  <label key={c.key} className="flex items-center gap-2 text-sm">
                    <Checkbox
                      checked={chosen.includes(c.key)}
                      onCheckedChange={(on) => toggleColumn(c.key, on === true)}
                    />
                    {c.label}
                  </label>
                ))}
              </fieldset>
            </PopoverContent>
          </Popover>
          <Button variant="outline" onClick={exportCsv}>
            CSV
          </Button>
          <Button variant="outline" onClick={exportExcel} disabled={exporting}>
            {exporting ? 'Exporting' : 'Excel'}
          </Button>
        </div>
        <div className="max-h-[480px] overflow-auto rounded border">
          <table className="w-full text-sm">
            <thead className="sticky top-0 bg-muted">
              <tr>
                {columns.map((c, i) => (
                  <th key={c.key} className="px-2 py-1 text-right first:text-left">
                    <button
                      type="button"
                      className="font-medium hover:underline"
                      onClick={() => sortOn(i)}
                    >
                      {c.label}
                      {sortBy?.column === i ? (sortBy.ascending ? ' (asc)' : ' (desc)') : ''}
                    </button>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.index} className="border-t">
                  {row.cells.map((cell, i) => (
                    <td
                      key={columns[i].key}
                      className={`px-2 py-1 text-right tabular-nums first:text-left ${
                        typeof cell === 'number' && columns[i].key.startsWith('diff')
                          ? cell >= 0
                            ? 'text-green-600'
                            : 'text-red-600'
                          : ''
                      }`}
                    >
                      {formatValue(cell, columns[i].digits)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="text-xs text-muted-foreground">
          {rows.length} rows. Points and percent are measured from each session's own 09:15 open.
          Sessions is how many had a candle at that minute; a missing candle is skipped, never
          counted as zero.
        </p>
      </CardContent>
    </Card>
  )
}
