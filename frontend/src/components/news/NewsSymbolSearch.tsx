/**
 * Search box for the News tool's symbols.
 *
 * It searches OpenAlgo's master contract, so a trader picks an OpenAlgo symbol
 * (RELIANCE, not "RELIANCE INDUSTRIES" or an Upstox instrument key) and the
 * server maps it to Upstox. Unlike the portfolio search, typed text is never
 * added on its own: only a row from the list is, because a news request with
 * one unknown name in it used to refuse the whole list.
 */
import { useQuery } from '@tanstack/react-query'
import { useEffect, useId, useRef, useState } from 'react'
import { chartinkApi } from '@/api/chartink'
import { Input } from '@/components/ui/input'
import { cn } from '@/lib/utils'

const SEARCH_DELAY_MS = 250
const MAX_ROWS = 20

interface Props {
  exchange: 'NSE' | 'BSE'
  onPick(symbol: string): void
  disabled?: boolean
}

export function NewsSymbolSearch({ exchange, onPick, disabled = false }: Props) {
  const [query, setQuery] = useState('')
  const [searched, setSearched] = useState('')
  const [open, setOpen] = useState(false)
  const [active, setActive] = useState(0)
  const box = useRef<HTMLDivElement>(null)
  const listId = useId()

  // Wait for a pause in typing, so each keystroke is not a search.
  useEffect(() => {
    const timer = window.setTimeout(() => setSearched(query.trim()), SEARCH_DELAY_MS)
    return () => window.clearTimeout(timer)
  }, [query])

  useEffect(() => {
    if (!open) return
    const close = (e: MouseEvent) => {
      if (!box.current?.contains(e.target as Node)) setOpen(false)
    }
    window.addEventListener('mousedown', close)
    return () => window.removeEventListener('mousedown', close)
  }, [open])

  const { data = [], isFetching } = useQuery({
    queryKey: ['news', 'symsearch', exchange, searched],
    queryFn: () => chartinkApi.searchSymbols(searched, exchange),
    enabled: searched.length >= 2,
    staleTime: 60_000,
  })
  const rows = data.filter((row) => row.exchange === exchange).slice(0, MAX_ROWS)
  const showList = open && query.trim().length >= 2

  const pick = (symbol: string) => {
    onPick(symbol)
    setQuery('')
    setSearched('')
    setActive(0)
    setOpen(false)
  }

  const onKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault()
      setOpen(true)
      setActive((i) => Math.min(i + 1, Math.max(rows.length - 1, 0)))
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      setActive((i) => Math.max(i - 1, 0))
    } else if (e.key === 'Enter') {
      e.preventDefault()
      const typed = query.trim().toUpperCase()
      const row = rows.find((r) => r.symbol === typed) ?? rows[active]
      if (row) pick(row.symbol)
    } else if (e.key === 'Escape') {
      setOpen(false)
    }
  }

  return (
    <div ref={box} className="relative w-72">
      <Input
        value={query}
        disabled={disabled}
        placeholder={`Search ${exchange} symbol`}
        aria-label="Search symbol"
        role="combobox"
        aria-expanded={showList}
        aria-controls={listId}
        aria-autocomplete="list"
        onChange={(e) => {
          setQuery(e.target.value.toUpperCase())
          setActive(0)
          setOpen(true)
        }}
        onFocus={() => setOpen(true)}
        onKeyDown={onKeyDown}
      />
      {showList && (
        <div
          id={listId}
          role="listbox"
          className="absolute z-50 mt-1 max-h-64 w-full overflow-y-auto rounded-md border bg-popover shadow-lg"
        >
          {rows.length === 0 && (
            <div className="px-3 py-2 text-xs text-muted-foreground">
              {isFetching || searched !== query.trim()
                ? 'Searching...'
                : `Nothing on ${exchange} matches ${query.trim()}. Check the spelling, or download the master contract again.`}
            </div>
          )}
          {rows.map((row, index) => (
            <div
              key={`${row.symbol}-${row.exchange}`}
              role="option"
              tabIndex={-1}
              aria-selected={index === active}
              onMouseDown={(e) => {
                // mousedown, not click: focus leaving the input would close
                // the list before a click could land.
                e.preventDefault()
                pick(row.symbol)
              }}
              onMouseEnter={() => setActive(index)}
              className={cn(
                'flex w-full cursor-pointer items-baseline gap-2 px-3 py-1.5 text-left text-sm',
                index === active && 'bg-accent'
              )}
            >
              <span className="font-medium">{row.symbol}</span>
              <span className="truncate text-xs text-muted-foreground">{row.name}</span>
              <span className="ml-auto text-[10px] text-muted-foreground">{row.exchange}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
