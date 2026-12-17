import type { DataDomainFilter } from '@/components/ui/domain-switcher'
import type { SearchSuggestionVO } from '@/types'
import { isReviewStatus, type ReviewStatus } from './reviewModel'

type Filters = {
  domain: DataDomainFilter
  stall: string
  keyword: string
  status: ReviewStatus
  page: number
}

const cleared: Filters = { domain: '', stall: '', keyword: '', status: '', page: 1 }

export function initialFilters(params: URLSearchParams): Filters {
  const domain = params.get('domain')?.toUpperCase()
  const status = params.get('reviewStatus')?.toUpperCase() || ''
  const stall = params.get('stallId') ?? ''
  return {
    domain: domain === 'CN' || domain === 'US' ? domain : '',
    stall: /^[1-9]\d*$/.test(stall) && Number.isSafeInteger(Number(stall)) ? stall : '',
    keyword: params.get('keyword') ?? '',
    status: isReviewStatus(status) ? status : '',
    page: 1,
  }
}

type Action =
  | { type: 'domain'; value: DataDomainFilter }
  | { type: 'status'; value: ReviewStatus }
  | { type: 'keyword' | 'stall'; value: string }
  | { type: 'page'; value: number }
  | { type: 'suggest'; item: SearchSuggestionVO; locked: boolean }
  | { type: 'reset' }

export function changeFilters(state: Filters, action: Action): Filters {
  switch (action.type) {
    case 'reset': return cleared
    case 'page': return { ...state, page: action.value }
    case 'domain':
      return state.domain === action.value ? state : { ...cleared, domain: action.value, status: state.status }
    case 'suggest': {
      const { item, locked } = action
      const next = item.dataDomain
      const domain = !locked && state.domain && (next === 'US' || next === 'CN') ? next : state.domain
      const chooseStall = !locked && item.entityType === 'STALL' && !!item.id
      return { ...state, domain, keyword: chooseStall ? '' : item.fillValue,
        stall: chooseStall ? String(item.id) : domain === state.domain ? state.stall : '', page: 1 }
    }
    default: return { ...state, [action.type]: action.value, page: 1 }
  }
}
