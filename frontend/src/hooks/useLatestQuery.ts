import { useEffect, useReducer, useState } from 'react'

type Loader<T> = (signal: AbortSignal) => Promise<T>

// 调用方用 useCallback 固定查询条件。条件改变的首帧就隐藏旧结果，不等副作用清理。
export function useLatestQuery<T>(load: Loader<T> | null, delayMs = 0, revision = 0) {
  const [generation, reload] = useReducer((n: number) => n + 1, 0)
  const [result, set] = useState<{load: Loader<T>; revision: number; generation: number; data?: T; error?: string}>()
  if (!load && result) set(undefined)
  useEffect(() => {
    if (!load) return
    const controller = new AbortController()
    const {signal} = controller
    const timer = window.setTimeout(async () => {
      try {
        const data = await load(signal)
        if (!signal.aborted) set({load, revision, generation, data})
      } catch (error) {
        if (!signal.aborted) set({load, revision, generation, error: error instanceof Error && error.message || '加载失败'})
      }
    }, delayMs)
    return () => {
      window.clearTimeout(timer)
      controller.abort()
    }
  }, [load, delayMs, revision, generation])
  const current = result?.load === load && result.revision === revision && result.generation === generation ? result : undefined
  return {data: current?.data, error: current?.error, loading: Boolean(load && !current), reload}
}
