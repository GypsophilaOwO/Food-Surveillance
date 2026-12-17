import { ArrowDownRight, ArrowUpRight, CheckCheck, Clock3 } from 'lucide-react'
import { cn, formatPercent } from '@/lib/utils'
import type { ReviewQueuePageVO } from '@/types'
import type { ReviewStatus } from './reviewModel'

type Props = {
  summary: ReviewQueuePageVO['summary']
  selected: ReviewStatus
  onSelect: (value: ReviewStatus) => void
  loading: boolean
}

export function ReviewSummary({ summary, selected, onSelect, loading }: Props) {
  const categories = [
    { value: 'UNREVIEWED', label: '尚未复核', count: summary?.uncertainQueueCount, icon: Clock3, color: 'text-amber-600 dark:text-amber-400' },
    { value: 'ACCURATE', label: '与原判一致', count: summary?.accurateCount, icon: CheckCheck, color: 'text-primary' },
    { value: 'FALSE_POSITIVE', label: '原判偏高', count: summary?.falsePositiveCount, icon: ArrowDownRight, color: 'text-indigo-600 dark:text-indigo-300' },
    { value: 'FALSE_NEGATIVE', label: '原判偏低', count: summary?.falseNegativeCount, icon: ArrowUpRight, color: 'text-rose-600 dark:text-rose-400' },
  ] as const
  return <section aria-label="复核统计" aria-busy={loading} className="space-y-3">
    <div className="grid grid-cols-2 gap-2 lg:grid-cols-4">
      {categories.map(({ value, label, count, icon: Icon, color }) => (
        <button key={value} type="button" aria-pressed={selected === value}
          onClick={() => onSelect(selected === value ? '' : value)}
          className={cn('flex min-w-0 flex-wrap items-center justify-between gap-2 rounded-xl border px-3 py-2 sm:py-3 text-left transition-colors hover:border-primary/60 sm:px-4',
            selected === value ? 'border-primary bg-primary/5 ring-1 ring-primary/20' : 'border-border bg-card')}>
          <span className="flex items-center gap-2 text-xs font-medium sm:text-sm">
            <Icon className={color} size={17} />{label}
          </span>
          <strong className="text-xl tabular-nums">{count ?? '—'}</strong>
        </button>
      ))}
    </div>
    <div className="space-y-1 rounded-xl border border-border bg-muted/30 px-4 py-3 text-xs text-muted-foreground">
      {summary ? <>
        <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1 tabular-nums">
          <span className="font-medium text-foreground">模型与人工复核一致率
            <strong className="ml-2 text-base text-primary">{summary.modelAgreementRate == null
              ? '暂无可比样本' : formatPercent(summary.modelAgreementRate, 1)}</strong>
          </span>
          <span>一致 {summary.modelAgreementCount} / 可比 {summary.modelReviewedCount} 单</span>
          <span>规则 {summary.ruleReviewedCount} 单 · 依据不足 {summary.unverifiedReviewedCount} 单</span>
        </div>
        <p className="hidden sm:block">统计覆盖当前档口、分区及搜索范围的全部 {summary.scopeTotal} 单。每单仅计最新结论，一致率只统计有模型依据的已复核工单。</p>
      </> : <p role="status">{loading ? '正在加载复核统计…' : '当前队列未提供统计数据。'}</p>}
    </div>
  </section>
}
