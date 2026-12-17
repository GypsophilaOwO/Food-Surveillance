import { useCallback } from 'react'
import { useLatestQuery } from '@/hooks/useLatestQuery'
import { traceApi } from '@/api/trace'

export function useTrace<T>(url: string | null, version = 0, delayMs = 0): { data?: T; error?: string } {
  const load = useCallback((signal: AbortSignal) => traceApi.query<T>(url!, signal), [url])
  return useLatestQuery(url ? load : null, delayMs, version)
}
