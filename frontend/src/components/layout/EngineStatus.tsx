import { useState } from 'react'
import { publicSite } from '@/lib/publicSite'
import { cn } from '@/lib/utils'
import type { DlHealthStatus } from '@/types'

export function EngineStatus({ dlHealth }: { dlHealth: DlHealthStatus | null }) {
  const [detail, setDetail] = useState<'hover' | 'open' | null>(null)
  const hasCuda = Boolean(dlHealth?.cudaAvailable && dlHealth.device?.startsWith('cuda'))
  const dlOnline = (!publicSite || hasCuda) && dlHealth?.status === 'UP' && !dlHealth.forceRuleFallback
    && Boolean(dlHealth.cnFoodModelLoaded && dlHealth.usFoodModelLoaded && dlHealth.inspectionModelLoaded)
  const engineLabel = !dlHealth ? '正在检查引擎'
    : dlHealth.status === 'UNKNOWN' ? '引擎状态未知'
    : dlOnline ? 'AI 引擎在线'
    : ['UP', 'DEGRADED'].includes(dlHealth.status) && !dlHealth.forceRuleFallback ? '部分模型未就绪'
    : dlHealth.status === 'DISABLED' ? '本地规则模式' : '规则引擎备援中'
  const hardwareLabel = hasCuda
    ? publicSite ? '服务器 GPU · ' + (dlHealth?.gpuName?.replace(/^NVIDIA GeForce | Laptop GPU$/g, '') || 'CUDA') : dlHealth?.gpuName || 'CUDA GPU'
    : '服务器 CPU'
  const runtimeModeLabel = !dlOnline
    ? dlHealth?.forceRuleFallback ? '管理员已启用规则模式' : engineLabel
    : hasCuda
      ? '服务端 GPU 加速实时推理'
      : '服务端 CPU 实时推理'

  return (
    <div className="inline-flex sm:relative"
      onPointerEnter={e => { if (e.pointerType === 'mouse' && !detail) setDetail('hover') }}
      onPointerLeave={() => { if (detail === 'hover') setDetail(null) }}>
      <button type="button" aria-label={engineLabel} aria-expanded={!!detail} aria-controls="engine-detail"
        onClick={() => setDetail(detail === 'open' ? null : 'open')}
        onBlur={() => setDetail(null)}
        onKeyDown={e => { if (e.key === 'Escape') setDetail(null) }}
        className={cn(
          'inline-flex min-h-8 items-center gap-1.5 rounded-full border px-2 text-xs font-medium transition focus-visible:ring-2 focus-visible:ring-ring sm:gap-2 sm:px-3',
          dlOnline
            ? 'border-emerald-200 bg-emerald-50/90 text-emerald-800 dark:border-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-200'
            : 'border-amber-200 bg-amber-50/90 text-amber-800 dark:border-amber-800 dark:bg-amber-950/60 dark:text-amber-200',
        )}
      >
        <span className="relative flex h-2 w-2">
          {dlOnline && (
            <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-75" />
          )}
          <span
            className={cn(
              'relative inline-flex h-2 w-2 rounded-full',
              dlOnline ? 'bg-emerald-500' : 'bg-amber-500',
            )}
          />
        </span>
        <span className="hidden sm:inline">{engineLabel}</span>
        <span className="sm:hidden">AI</span>
      </button>
      <div id="engine-detail" hidden={!detail}
        className="absolute right-2 top-full z-40 mt-2 w-72 max-w-[calc(100vw-1rem)] rounded-xl border border-border bg-card p-3 text-xs shadow-lg sm:right-0">
        <div className="font-semibold text-foreground">实时计算引擎详情</div>
        <div className="mt-1.5 font-medium sm:hidden">{engineLabel}</div>
        <div className="mt-1.5 space-y-1 text-muted-foreground">
          <div>
            运行状态：
            <span className={dlOnline ? 'font-medium text-emerald-600 dark:text-emerald-400' : 'font-medium text-amber-600 dark:text-amber-400'}>
              {runtimeModeLabel}
            </span>
          </div>
          {dlOnline && (
            <div>
              服务端算力：
              <span className="font-mono text-foreground">{hardwareLabel}</span>
            </div>
          )}
          <div>{dlOnline ? '中餐、进口食品及现场巡检模型已加载' : '模型不可用时，风险评估使用服务端规则。图片识别需要推理服务。'}</div>
          <div className="pt-0.5 text-[10px] opacity-80">
            每 30 秒刷新，实际使用的引擎以检测结果为准。
          </div>
        </div>
      </div>
    </div>
  )
}
