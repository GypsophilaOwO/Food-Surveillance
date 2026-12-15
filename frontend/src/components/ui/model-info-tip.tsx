import { useEffect, useRef, useState } from 'react'
import { HelpCircle, Sparkles } from 'lucide-react'
import { cn } from '@/lib/utils'

interface ModelInfoTipProps {
  label?: string
  modelArchitecture?: string
  calibrationTemperature?: number | null
  predictionSet?: string[] | null
  uncertaintyEntropy?: number | null
  className?: string
}

export function ModelInfoTip({
  label = 'AI 智能风险研判',
  modelArchitecture,
  calibrationTemperature,
  predictionSet,
  uncertaintyEntropy,
  className,
}: ModelInfoTipProps) {
  const [open, setOpen] = useState(false)
  const containerRef = useRef<HTMLDivElement | null>(null)

  useEffect(() => {
    if (!open) return
    const handleOutside = (event: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setOpen(false)
      }
    }
    document.addEventListener('mousedown', handleOutside)
    return () => document.removeEventListener('mousedown', handleOutside)
  }, [open])

  if (!modelArchitecture) return null

  return (
    <div ref={containerRef} className={cn('relative inline-flex items-center gap-1', className)}>
      <span className="inline-flex items-center gap-1 rounded-full border border-indigo-200/80 bg-[#EEF2FF]/80 px-2.5 py-0.5 text-[11px] font-medium text-[#3730A3] dark:border-indigo-800 dark:bg-indigo-950/60 dark:text-indigo-200">
        <Sparkles className="h-3 w-3 shrink-0" />
        <span>{label}</span>
        <button
          type="button"
          onClick={() => setOpen((prev) => !prev)}
          className="ml-0.5 inline-flex h-4 w-4 items-center justify-center rounded-full text-[#4338CA] transition hover:bg-indigo-200/70 dark:text-indigo-200 dark:hover:bg-indigo-900"
          title="查看底层 AI 模型详情与学术参数"
          aria-label="查看模型架构与参数详情"
          aria-expanded={open}
        >
          <HelpCircle className="h-3.5 w-3.5" />
        </button>
      </span>

      {open && (
        <div className="absolute right-0 top-full z-40 mt-1.5 w-80 rounded-2xl border border-border bg-card p-3.5 text-xs shadow-lg">
          <div className="font-semibold text-foreground">底层算法与可信参数</div>
          <div className="mt-1.5 break-all rounded-lg bg-muted/60 px-2.5 py-1.5 font-mono text-[11px] text-foreground">
            {modelArchitecture}
          </div>
          <div className="mt-2 space-y-1 text-[11px] text-muted-foreground">
            {calibrationTemperature != null && (
              <div className="flex justify-between">
                <span>温度校准系数 (Guo 2017)</span>
                <span className="font-mono text-foreground">T* = {calibrationTemperature}</span>
              </div>
            )}
            {(predictionSet?.length ?? 0) > 0 && (
              <div className="flex justify-between gap-2">
                <span>保形候选集 (Angelopoulos 2021)</span>
                <span className="font-mono text-foreground">[{predictionSet?.join(', ')}]</span>
              </div>
            )}
            {uncertaintyEntropy != null && (
              <div className="flex justify-between">
                <span>预测信息熵</span>
                <span className="font-mono text-foreground">H = {uncertaintyEntropy.toFixed(3)}</span>
              </div>
            )}
          </div>
          <div className="mt-2 border-t border-border pt-1.5 text-[10px] text-muted-foreground">
            可在工作台右上角「引擎精度与国标盲测」查看完整实验消融与评测报告
          </div>
        </div>
      )}
    </div>
  )
}
