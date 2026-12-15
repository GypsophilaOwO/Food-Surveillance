import { useEffect, useState } from 'react'
import { traceApi } from '@/api/trace'

export function useTrace<T>(url: string | null, version = 0): { data?: T; error?: string } {
  const key = url + ':' + version
  const [result, set] = useState<{key: string; data?: T; error?: string}>()
  useEffect(() => {
    if (!url) return
    const controller = new AbortController()
    traceApi.query<T>(url, controller.signal).then(
      data => { if (!controller.signal.aborted) set({key, data}) },
      error => { if (!controller.signal.aborted) set({key, error: error.message || '加载失败'}) },
    )
    return () => controller.abort()
  }, [key, url])
  return result?.key === key ? result : {}
}
