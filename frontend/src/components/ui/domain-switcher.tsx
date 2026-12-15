import { cn } from '@/lib/utils'

export type DataDomainFilter = '' | 'CN' | 'US'

interface DomainFilterBarProps {
  value: DataDomainFilter
  onChange: (next: DataDomainFilter) => void
  allowAll?: boolean
  counts?: {
    all?: number
    cn?: number
    us?: number
  }
  units?: {
    all?: string
    cn?: string
    us?: string
  }
  className?: string
  compact?: boolean
}

export function DomainFilterBar({
  value,
  onChange,
  allowAll = false,
  counts,
  units,
  className,
  compact = false,
}: DomainFilterBarProps) {
  const options: { value: DataDomainFilter; label: string; shortLabel: string; defaultUnit: string }[] = allowAll
    ? [
        { value: '', label: '全部餐饮与商超', shortLabel: '全部', defaultUnit: ' 项' },
        { value: 'CN', label: '现烹中餐窗口', shortLabel: '现烹中餐', defaultUnit: ' 道' },
        { value: 'US', label: '进口包装专柜', shortLabel: '进口专柜', defaultUnit: ' 款' },
      ]
    : [
        { value: 'CN', label: '现烹中餐窗口', shortLabel: '现烹中餐', defaultUnit: ' 道' },
        { value: 'US', label: '进口包装专柜', shortLabel: '进口专柜', defaultUnit: ' 款' },
      ]

  return (
    <div
      className={cn(
        allowAll
          ? 'inline-flex max-w-full shrink-0 flex-wrap items-center gap-1 rounded-xl border border-border bg-muted/50 p-1 sm:flex-nowrap'
          : 'inline-grid shrink-0 grid-cols-2 items-center gap-1 rounded-xl border border-border bg-muted/50 p-1',
        className,
      )}
    >
      {options.map((opt) => {
        const active = value === opt.value
        const count =
          opt.value === ''
            ? counts?.all
            : opt.value === 'CN'
              ? counts?.cn
              : counts?.us
        return (
          <button
            key={opt.value || 'ALL'}
            type="button"
            aria-pressed={active}
            onClick={() => onChange(opt.value)}
            className={cn(
              'cursor-pointer rounded-lg px-3 py-1.5 text-center text-xs font-medium transition-all duration-150 whitespace-nowrap',
              compact && 'px-2.5 py-1 text-[11px]',
              active
                ? opt.value === 'US'
                  ? 'bg-[#EEF2FF] text-[#3730A3] shadow-sm dark:bg-indigo-950 dark:text-indigo-200'
                  : opt.value === 'CN'
                    ? 'bg-[#DCFCE7] text-[#14532D] shadow-sm dark:bg-emerald-950 dark:text-emerald-200'
                    : 'bg-card text-foreground shadow-sm'
                : 'text-muted-foreground hover:bg-card/70 hover:text-foreground dark:hover:bg-white/[0.07] dark:hover:text-emerald-200',
            )}
          >
            {compact ? opt.shortLabel : opt.label}
            {typeof count === 'number' && (
              <span className="ml-1.5 tabular-nums opacity-75">
                ({count}
                {opt.value === ''
                  ? (units?.all ?? opt.defaultUnit)
                  : opt.value === 'CN'
                    ? (units?.cn ?? opt.defaultUnit)
                    : (units?.us ?? opt.defaultUnit)}
                )
              </span>
            )}
          </button>
        )
      })}
    </div>
  )
}

export function DomainTag({ domain }: { domain?: string | null }) {
  const norm = (domain || 'CN').toUpperCase()
  const isUs = norm === 'US'
  return (
    <span
      className={cn(
        'inline-flex items-center rounded-md border px-1.5 py-0.5 text-[10px] font-semibold whitespace-nowrap',
        isUs
          ? 'border-[#C7D2FE] bg-[#EEF2FF] text-[#4338CA] dark:border-indigo-800 dark:bg-indigo-950/70 dark:text-indigo-300'
          : 'border-[#BBF7D0] bg-[#ECFDF5] text-[#047857] dark:border-emerald-800 dark:bg-emerald-950/70 dark:text-emerald-300',
      )}
    >
      {isUs ? '进口预包装' : '中餐现制'}
    </span>
  )
}
