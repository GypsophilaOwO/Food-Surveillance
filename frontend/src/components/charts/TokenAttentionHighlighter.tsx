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
  stir: '爆炒工艺',
  fried: '炒制',
  cooked: '熟制',
  eggs: '鸡蛋',
  egg: '鸡蛋',
  tomato: '西红柿',
}

const NOISE_TOKEN_RE = /^[\d.,%°℃+\-<>~/:]+$/

interface TokenAttentionHighlighterProps {
  tokens?: TokenAttentionVO[] | null
  title?: string
}

export function TokenAttentionHighlighter({
  tokens,
  title = 'AI 重点关注的风险因子与配料词',
}: TokenAttentionHighlighterProps) {
  const cleaned = (tokens || []).filter((t) => {
    const raw = (t.token || '').trim()
    return raw.length > 1 && !NOISE_TOKEN_RE.test(raw)
  })

  if (cleaned.length === 0) {
    return null
  }

  const totalWeight = cleaned.reduce((acc, t) => acc + (Number(t.weight) || 0), 0) || 1
  const normalized = cleaned.map((t) => ({
    ...t,
    normWeight: (Number(t.weight) || 0) / totalWeight,
  }))
  const maxWeight = Math.max(...normalized.map((t) => t.normWeight), 0.01)

  return (
    <div className="rounded-xl border border-[#C7D2FE]/80 bg-[#EEF2FF]/60 p-3.5 dark:border-indigo-800/50 dark:bg-indigo-950/30">
      <div className="mb-2.5 flex items-center gap-1.5 text-xs font-semibold text-[#4338CA] dark:text-indigo-300">
        <Sparkles className="h-3.5 w-3.5" />
        <span>{title}</span>
      </div>
      <div className="flex flex-wrap gap-2">
        {normalized.map((item, idx) => {
          const ratio = item.normWeight / maxWeight
          const strong = ratio >= 0.65
          const medium = ratio >= 0.35 && ratio < 0.65
          const rawHint = item.zhHint?.trim()
          const cleanHint =
            rawHint && rawHint.toLowerCase() !== item.token.toLowerCase()
              ? rawHint
              : !/[\u4e00-\u9fff]/.test(item.token)
                ? FALLBACK_ZH_MAP[item.token.toLowerCase()]
                : undefined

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
              <span className="font-semibold">{item.token}</span>
              {cleanHint && (
                <span className={cn('text-[11px]', strong ? 'text-indigo-100' : 'opacity-80')}>
                  {cleanHint}
                </span>
              )}
              <span
                className={cn(
                  'rounded-full px-1.5 py-0.5 text-[10px] tabular-nums font-semibold',
                  strong
                    ? 'bg-white/20 text-white'
                    : 'bg-indigo-100/80 text-indigo-700 dark:bg-indigo-900 dark:text-indigo-200',
                )}
              >
                {(item.normWeight * 100).toFixed(1)}%
              </span>
            </div>
          )
        })}
      </div>
    </div>
  )
}
