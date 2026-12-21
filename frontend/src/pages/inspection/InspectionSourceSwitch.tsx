import { cn } from '@/lib/utils'

interface Props {
  demo: boolean
  onChange: (demo: boolean) => void
  formalCount?: number
  demoCount?: number
}

export function InspectionSourceSwitch({ demo, onChange, formalCount, demoCount }: Props) {
  return (
    <div role="group" aria-label="巡检数据来源"
      className="inline-flex max-w-full flex-wrap gap-1 rounded-xl border bg-muted/50 p-1 text-xs font-medium">
      {[false, true].map(sample => {
        const count = sample ? demoCount : formalCount
        return (
          <button type="button" key={String(sample)} aria-pressed={sample === demo}
            onClick={() => onChange(sample)}
            className={cn('rounded-lg px-3 py-2 tabular-nums transition-colors',
              sample !== demo ? 'text-muted-foreground hover:text-foreground'
                : sample ? 'bg-indigo-100 text-indigo-800 dark:bg-indigo-950 dark:text-indigo-200'
                : 'bg-emerald-100 text-emerald-900 dark:bg-emerald-950 dark:text-emerald-200')}>
            {sample ? '模拟巡检' : '正式巡检'}
            {count != null && <span className="ml-1.5">{count.toLocaleString('zh-CN')}</span>}
          </button>
        )
      })}
    </div>
  )
}
