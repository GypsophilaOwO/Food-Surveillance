import { request } from './client'
import type { SearchSuggestionVO } from '@/types'

export type SearchScope =
  | 'dish'
  | 'ingredient'
  | 'inspection'
  | 'knowledge'
  | 'additive'
  | 'drug'
  | 'guide'
  | 'rule'

export const searchApi = {
  suggest: (params: {
    scope: SearchScope
    q: string
    dataDomain?: string
    limit?: number
  }, signal?: AbortSignal) =>
    request.get<SearchSuggestionVO[]>('/search/suggest', {
      signal,
      silentError: true,
      params: {
        scope: params.scope,
        q: params.q,
        ...(params.dataDomain ? { dataDomain: params.dataDomain } : {}),
        limit: params.limit ?? 8,
      },
    }),
}
