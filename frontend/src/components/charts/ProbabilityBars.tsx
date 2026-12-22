import { cn } from '@/lib/utils'

interface ProbabilityBarsProps {
  items?: Record<string, number> | null
  accent?: 'emerald' | 'indigo' | 'amber'
  maxItems?: number
  emptyText?: string
  labels?: Record<string, string>
}

export function ProbabilityBars({
  items,
  accent = 'emerald',
  maxItems = 8,
  emptyText = '暂无概率输出',
  labels,
}: ProbabilityBarsProps) {
  const entries = Object.entries(items ?? {})
    .sort((a, b) => b[1] - a[1])
    .slice(0, maxItems)

  if (entries.length === 0) {
    return <p className="text-xs text-muted-foreground">{emptyText}</p>
  }

  return (
    <div className="space-y-2.5">
      {entries.map(([name, prob]) => {
        const pct = Math.max(0, Math.min(100, (Number(prob) || 0) * 100))
        const barColor =
          accent === 'indigo'
            ? 'bg-[#6366F1]'
            : pct >= 55
              ? 'bg-[#EF4444]'
              : pct >= 30
                ? 'bg-[#F59E0B]'
                : 'bg-[#10B981]'

        return (
          <div key={name} className="space-y-1">
            <div className="flex items-center justify-between text-xs">
              <span className="font-medium text-foreground">{labels && Object.hasOwn(labels, name) ? labels[name] : name}</span>
              <span className="tabular-nums font-semibold text-muted-foreground">
                {pct.toFixed(1)}%
              </span>
            </div>
            <div className="h-2 w-full overflow-hidden rounded-full bg-muted">
              <div
                className={cn('h-full rounded-full transition-all duration-500', barColor)}
                style={{ width: `${pct}%` }}
              />
            </div>
          </div>
        )
      })}
    </div>
  )
}
