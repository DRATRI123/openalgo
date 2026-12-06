import { useCallback, useEffect, useRef, useState } from 'react'
import { Link } from 'react-router'
import {
  type NewsArticle,
  type NewsCategory,
  type NewsPage,
  type NewsSymbol,
  newsApi,
} from '@/api/news'
import { NewsSymbolSearch } from '@/components/news/NewsSymbolSearch'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { useBrokerStore } from '@/stores/brokerStore'

const PAGE_SIZE = 10
const MAX_SYMBOLS = 10
const NEWS_BROKER = 'upstox'

const VIEWS: { value: NewsCategory; label: string }[] = [
  { value: 'holdings', label: 'My Holdings' },
  { value: 'positions', label: 'My Positions' },
  { value: 'instrument_keys', label: 'Symbols' },
]

const EMPTY_SENTENCE: Record<NewsCategory, string> = {
  holdings: 'Upstox has no news for your holdings right now.',
  positions: 'Upstox has no news for your open positions right now.',
  instrument_keys: 'Upstox has no news for these symbols right now.',
}

/**
 * The sentence the news endpoint wrote for the trader. Every refusal it sends
 * is written for a person, so its message is shown whatever the status.
 */
function newsErrorSentence(error: unknown): string {
  const data = (error as { response?: { data?: { message?: unknown } } })?.response?.data
  const message = typeof data?.message === 'string' ? data.message.trim() : ''
  return message || 'The news could not be loaded. Check your connection and try again.'
}

const publishedFormat = new Intl.DateTimeFormat('en-IN', {
  day: 'numeric',
  month: 'short',
  year: 'numeric',
  hour: 'numeric',
  minute: '2-digit',
  timeZone: 'Asia/Kolkata',
})

export function formatPublished(value: string | null): string {
  if (!value) return ''
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? value : `${publishedFormat.format(date)} IST`
}

function ArticleCard({ article }: { article: NewsArticle }) {
  const published = formatPublished(article.published_time)
  return (
    <Card>
      <CardContent className="flex gap-4 py-4">
        {article.thumbnail && (
          <img
            src={article.thumbnail}
            alt=""
            loading="lazy"
            referrerPolicy="no-referrer"
            className="hidden sm:block h-20 w-28 shrink-0 rounded-md object-cover bg-muted"
          />
        )}
        <div className="min-w-0 space-y-1">
          <h2 className="font-semibold leading-snug">
            {article.article_link ? (
              <a
                href={article.article_link}
                target="_blank"
                rel="noopener noreferrer"
                className="hover:underline"
              >
                {article.heading}
              </a>
            ) : (
              article.heading
            )}
          </h2>
          {article.summary && (
            <p className="text-sm text-muted-foreground line-clamp-3">{article.summary}</p>
          )}
          {published && <p className="text-xs text-muted-foreground">{published}</p>}
        </div>
      </CardContent>
    </Card>
  )
}

export default function News() {
  const { capabilities, isLoaded, fetchCapabilities } = useBrokerStore()
  const isUpstox = capabilities?.broker_name === NEWS_BROKER

  const [view, setView] = useState<NewsCategory>('holdings')
  const [symbols, setSymbols] = useState<NewsSymbol[]>([])
  const [exchange, setExchange] = useState<NewsSymbol['exchange']>('NSE')
  const [pageNumber, setPageNumber] = useState(1)
  const [articles, setArticles] = useState<NewsArticle[]>([])
  const [page, setPage] = useState<NewsPage | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [notFound, setNotFound] = useState<string[]>([])
  const [isLoading, setIsLoading] = useState(false)
  const requestIdRef = useRef(0)

  useEffect(() => {
    if (!isLoaded) fetchCapabilities()
  }, [isLoaded, fetchCapabilities])

  const loadNews = useCallback(async () => {
    const requestId = ++requestIdRef.current
    if (view === 'instrument_keys' && symbols.length === 0) {
      setArticles([])
      setPage(null)
      setError(null)
      setIsLoading(false)
      return
    }
    setIsLoading(true)
    setError(null)
    try {
      const response = await newsApi.getNews({
        category: view,
        symbols: view === 'instrument_keys' ? symbols : undefined,
        page_number: pageNumber,
        page_size: PAGE_SIZE,
      })
      if (requestIdRef.current !== requestId) return
      setArticles(response.data ?? [])
      setPage(response.page ?? null)
      setNotFound(response.not_found ?? [])
    } catch (err) {
      if (requestIdRef.current !== requestId) return
      setArticles([])
      setPage(null)
      setNotFound([])
      setError(newsErrorSentence(err))
    } finally {
      if (requestIdRef.current === requestId) setIsLoading(false)
    }
  }, [view, symbols, pageNumber])

  useEffect(() => {
    if (isUpstox) loadNews()
  }, [isUpstox, loadNews])

  const chooseView = (next: NewsCategory) => {
    setView(next)
    setPageNumber(1)
  }

  const addSymbol = (symbol: string) => {
    setError(null)
    if (symbols.length >= MAX_SYMBOLS) {
      setError(`Add at most ${MAX_SYMBOLS} symbols at a time. Remove one to add another.`)
      return
    }
    if (!symbols.some((s) => s.symbol === symbol && s.exchange === exchange)) {
      setSymbols([...symbols, { symbol, exchange }])
      setPageNumber(1)
    }
  }

  const removeSymbol = (target: NewsSymbol) => {
    setSymbols(
      symbols.filter((s) => !(s.symbol === target.symbol && s.exchange === target.exchange))
    )
    setPageNumber(1)
  }

  const totalPages = page?.total_pages ?? 0

  return (
    <div className="py-6 space-y-6">
      <div>
        <h1 className="text-2xl font-bold">News</h1>
        <p className="text-muted-foreground mt-1">
          Market news from Upstox for your holdings, your open positions or the symbols you choose
        </p>
      </div>

      {isLoaded && !isUpstox ? (
        <Card>
          <CardContent className="py-8 space-y-3">
            <p className="font-medium">
              News is available only while you are logged in with Upstox.
            </p>
            <p className="text-sm text-muted-foreground">
              Upstox is the one supported broker that publishes a news feed. Log in with Upstox on
              Select Broker to see news here.
            </p>
            <Button asChild variant="outline">
              <Link to="/broker">Go to Select Broker</Link>
            </Button>
          </CardContent>
        </Card>
      ) : (
        <>
          <fieldset className="flex flex-wrap gap-2">
            <legend className="sr-only">News for</legend>
            {VIEWS.map((item) => (
              <Button
                key={item.value}
                variant={view === item.value ? 'default' : 'outline'}
                aria-pressed={view === item.value}
                onClick={() => chooseView(item.value)}
              >
                {item.label}
              </Button>
            ))}
            <Button variant="ghost" onClick={loadNews} disabled={isLoading || !isUpstox}>
              Refresh
            </Button>
          </fieldset>

          {view === 'instrument_keys' && (
            <Card>
              <CardContent className="py-4 space-y-3">
                <div className="flex flex-wrap gap-2">
                  <Select
                    value={exchange}
                    onValueChange={(value) => setExchange(value as NewsSymbol['exchange'])}
                  >
                    <SelectTrigger className="w-28" aria-label="Exchange">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="NSE">NSE</SelectItem>
                      <SelectItem value="BSE">BSE</SelectItem>
                    </SelectContent>
                  </Select>
                  <NewsSymbolSearch exchange={exchange} onPick={addSymbol} />
                </div>
                {symbols.length > 0 ? (
                  <div className="flex flex-wrap gap-2">
                    {symbols.map((s) => (
                      <Badge
                        key={`${s.exchange}:${s.symbol}`}
                        variant="secondary"
                        className="gap-2"
                      >
                        {s.symbol} {s.exchange}
                        <button
                          type="button"
                          onClick={() => removeSymbol(s)}
                          aria-label={`Remove ${s.symbol}`}
                          className="text-muted-foreground hover:text-foreground"
                        >
                          Remove
                        </button>
                      </Badge>
                    ))}
                  </div>
                ) : (
                  <p className="text-sm text-muted-foreground">
                    Search and pick up to {MAX_SYMBOLS} NSE or BSE symbols to see their news.
                  </p>
                )}
              </CardContent>
            </Card>
          )}

          {view === 'instrument_keys' && notFound.length > 0 && !error && (
            <p className="text-sm text-muted-foreground">
              Not found in the master contract, so left out: {notFound.join(', ')}. Remove them, or
              download the master contract again.
            </p>
          )}

          {error && (
            <Card className="border-destructive/50">
              <CardContent className="py-4 text-sm" role="alert">
                {error}
              </CardContent>
            </Card>
          )}

          {isLoading ? (
            <p className="text-sm text-muted-foreground">Loading news...</p>
          ) : (
            !error &&
            (view !== 'instrument_keys' || symbols.length > 0) &&
            (articles.length > 0 ? (
              <div className="space-y-3">
                {articles.map((article, index) => (
                  <ArticleCard
                    key={`${article.article_link ?? article.heading}-${index}`}
                    article={article}
                  />
                ))}
              </div>
            ) : (
              isUpstox && <p className="text-sm text-muted-foreground">{EMPTY_SENTENCE[view]}</p>
            ))
          )}

          {totalPages > 1 && (
            <div className="flex items-center gap-3">
              <Button
                variant="outline"
                disabled={isLoading || pageNumber <= 1}
                onClick={() => setPageNumber(pageNumber - 1)}
              >
                Previous
              </Button>
              <span className="text-sm text-muted-foreground">
                Page {pageNumber} of {totalPages}
              </span>
              <Button
                variant="outline"
                disabled={isLoading || pageNumber >= totalPages}
                onClick={() => setPageNumber(pageNumber + 1)}
              >
                Next
              </Button>
            </div>
          )}
        </>
      )}
    </div>
  )
}
