import { webClient } from './client'

export type NewsCategory = 'holdings' | 'positions' | 'instrument_keys'

export interface NewsSymbol {
  symbol: string
  exchange: 'NSE' | 'BSE'
}

export interface NewsArticle {
  heading: string
  summary: string
  thumbnail: string | null
  article_link: string | null
  published_time: string | null
}

export interface NewsPage {
  page_number: number
  page_size: number
  total_records: number
  total_pages: number
}

export interface NewsResponse {
  status: 'success' | 'error'
  message?: string
  data?: NewsArticle[]
  page?: NewsPage
  /** Symbols the server could not find in the master contract and left out. */
  not_found?: string[]
}

export const newsApi = {
  getNews: async (params: {
    category: NewsCategory
    symbols?: NewsSymbol[]
    page_number: number
    page_size: number
  }): Promise<NewsResponse> => {
    const response = await webClient.post<NewsResponse>('/news/api/news', params)
    return response.data
  },
}
