import { Sparkles } from 'lucide-react'
import type { TokenAttentionVO } from '@/types'
import { cn } from '@/lib/utils'

const FALLBACK_ZH_MAP: Record<string, string> = {
  salad: '沙拉',
  fresh: '生鲜',
  green: '青菜/四季豆',
  beans: '豆类',
  kitchen: '后厨',
  holding: '贮存保温',
  temperature: '温度',
  cold: '冷藏',
  seafood: '海鲜',
  salmon: '三文鱼',
  raw: '生食',
  fish: '鱼类水产',
}

interface TokenAttentionHighlighterProps {
  tokens?: TokenAttentionVO[] | null
  title?: string
}

export function TokenAttentionHighlighter({
  tokens,
  title = '关键配料与描述词风险关注度',
}: TokenAttentionHighlighterProps) {
  if (!tokens || tokens.length === 0) {
    return null
  }

  const maxWeight = Math.max(...tokens.map((t) => Number(t.weight) || 0), 0.01)

  return (
    <div className="rounded-xl border border-[#C7D2FE]/80 bg-[#EEF2FF]/60 p-3.5 dark:border-indigo-800/50 dark:bg-indigo-950/30">
      <div className="mb-2.5 flex items-center gap-1.5 text-xs font-semibold text-[#4338CA] dark:text-indigo-300">
        <Sparkles className="h-3.5 w-3.5" />
        <span>{title}</span>
      </div>
      <div className="flex flex-wrap gap-2">
        {tokens.map((item, idx) => {
          const weight = Number(item.weight) || 0
          const ratio = weight / maxWeight
          const strong = ratio >= 0.65
          const medium = ratio >= 0.35 && ratio < 0.65

          return (
            <div
              key={`${item.token}-${idx}`}
              className={cn(
                'inline-flex items-center gap-1.5 rounded-xl border px-2.5 py-1 text-xs transition-transform',
                strong
                  ? 'border-[#6366F1] bg-[#6366F1] text-white shadow-sm'
                  : medium
                    ? 'border-[#A5B4FC] bg-[#E0E7FF] text-[#3730A3] dark:border-indigo-700 dark:bg-indigo-900/60 dark:text-indigo-200'
                    : 'border-[#E0E7FF] bg-white text-slate-700 dark:border-indigo-900 dark:bg-slate-900 dark:text-slate-300',
              )}
            >
              <span className="font-mono font-semibold">{item.token}</span>
              {(() => {
                const rawHint = item.zhHint?.trim()
                const cleanHint =
                  rawHint && rawHint.toLowerCase() !== item.token.toLowerCase()
                    ? rawHint
                    : FALLBACK_ZH_MAP[item.token.toLowerCase()]
                return cleanHint ? (
                  <span className={cn('text-[11px]', strong ? 'text-indigo-100' : 'opacity-80')}>
                    {cleanHint}
                  </span>
                ) : null
              })()}
              <span
                className={cn(
                  'rounded-full px-1.5 py-0.2 text-[10px] tabular-nums font-semibold',
                  strong
                    ? 'bg-white/20 text-white'
                    : 'bg-indigo-100/80 text-indigo-700 dark:bg-indigo-900 dark:text-indigo-200',
                )}
              >
                {(weight * 100).toFixed(1)}%
              </span>
            </div>
          )
        })}
      </div>
    </div>
  )
}
