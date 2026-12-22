import { useCallback, useReducer } from 'react'
import { useSearchParams } from 'react-router-dom'
import { aiGovernanceApi } from '@/api'
import { useLatestQuery } from '@/hooks/useLatestQuery'
import type { CanteenStall } from '@/types'
import { initialFilters, changeFilters } from './reviewFilters'

export const REVIEW_PAGE_SIZE = 10

export function useReviewQueue(stalls: CanteenStall[], locked: boolean, stallId: number | null | undefined, revision: number) {
  const [params] = useSearchParams()
  const [filters, dispatch] = useReducer(changeFilters, params, initialFilters)
  const ownStall = locked ? stalls.find(s => s.id === stallId) : undefined
  const domain = locked ? (ownStall?.dataDomain === 'US' ? 'US' : 'CN') : filters.domain
  const stall = locked ? String(stallId ?? '') : filters.stall
  const { page, keyword } = filters
  const status = locked && filters.status === 'SPOT_CHECK' ? '' : filters.status
  const query = useCallback(async (signal: AbortSignal) => {
    const response = await aiGovernanceApi.getReviewQueuePage({
      page, size: REVIEW_PAGE_SIZE, dataDomain: domain || undefined,
      stallId: stall ? Number(stall) : undefined,
      reviewStatus: status || undefined, keyword: keyword.trim() || undefined,
    }, signal)
    // 不在浏览器端重算统计，错域的响应和统计一起作废。
    if (response.records.some(row => (domain && row.dataDomain !== domain)
      || (stall && String(row.stallId) !== stall))) throw new Error('复核队列范围不符')
    return response
  }, [page, domain, stall, status, keyword])
  const blocked = locked && !ownStall
  const result = useLatestQuery(blocked ? null : query, keyword.trim() ? 200 : 0, revision)
  return { ...result, blocked, dispatch, domain, stall, status, keyword, page: result.data?.page ?? page }
}
