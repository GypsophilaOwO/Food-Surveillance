import { useCallback, useEffect } from 'react'
import { Link } from 'react-router-dom'
import {
  ArrowRight, ClipboardCheck, ClipboardList, HeartPulse, Leaf, ListChecks,
  RotateCcw, ScanSearch, Wheat,
} from 'lucide-react'
import { mlInspectionApi } from '@/api'
import { useLatestQuery } from '@/hooks/useLatestQuery'
import { cn } from '@/lib/utils'
import type { User } from '@/types'

const reviews = [
  { label: '待人工核验', status: 'REVIEW_REQUIRED', icon: ScanSearch },
  { label: '待监管复核', status: 'SUBMITTED', icon: ClipboardCheck },
]
const corrections = [
  { label: '待整改', status: 'PENDING', icon: ClipboardList },
  { label: '驳回重改', status: 'REJECTED', icon: RotateCcw },
]

// Only use the all-stall overview for administrators. A merchant's count and
// destination must use the same stall, status and formal ledger filter.
async function loadCounts(stallId: number | undefined, signal: AbortSignal) {
  if (stallId === undefined) {
    const stats = await mlInspectionApi.getOverviewStats(undefined, signal, true)
    if (!stats.demoExcluded) throw new Error('未能核对台账来源')
    return [stats.reviewRequiredCount, stats.submittedCount].map(checkedTotal)
  }
  return Promise.all(corrections.map(async ({ status }) => {
    const page = await mlInspectionApi.pageDetails({ stallId, status, demo: false, page: 1, size: 1 }, signal, true)
    if (page.records.some(row => row.inspectionSource === 'DEMO' || row.stallId !== stallId || row.inspectionStatus !== status)) {
      throw new Error('台账范围不符')
    }
    return checkedTotal(page.total)
  }))
}

function checkedTotal(value?: number) {
  if (value == null || !Number.isSafeInteger(value) || value < 0) throw new Error('未能读取待办数')
  return value
}

export function SidebarActions({ user, collapsed, onNavigate }: {
  user: User
  collapsed: boolean
  onNavigate: () => void
}) {
  const admin = user.role === 'ADMIN'
  const staff = user.role === 'STALL_STAFF'
  const stallId = staff ? user.stallId : undefined
  const showTasks = admin || (staff && !!stallId)
  const load = useCallback((signal: AbortSignal) => {
    if (!admin && !stallId) throw new Error('未绑定门店')
    return loadCounts(stallId ?? undefined, signal)
  }, [admin, stallId])
  const { data, error, reload } = useLatestQuery(showTasks ? load : null, 200)
  useEffect(() => {
    if (!showTasks) return
    const refresh = () => { if (!document.hidden) reload() }
    const timer = window.setInterval(refresh, 60000)
    document.addEventListener('visibilitychange', refresh)
    window.addEventListener('foodsec:inspections-changed', refresh)
    return () => {
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange', refresh)
      window.removeEventListener('foodsec:inspections-changed', refresh)
    }
  }, [showTasks, reload])

  const title = showTasks ? '食安待办' : '饮食助手'
  const HeadingIcon = showTasks ? ListChecks : Leaf
  const items = showTasks
    ? (admin ? reviews : corrections).map(item => ({
      ...item, to: '/inspections?source=FIELD&domain=ALL&status=' + item.status + (stallId ? '&stallId=' + stallId : ''),
    }))
    : [
      { label: '个人健康档案', to: '/personal-warning', icon: HeartPulse },
      { label: '查询食材成分', to: '/management?tab=ingredients', icon: Wheat },
    ]
  return (
    <section aria-label={title} className="mt-3 shrink-0 border-t border-border pt-3">
      <div className={cn('rounded-xl', !collapsed && 'bg-muted/60 p-2')}>
        {!collapsed && <div className="mb-1 flex items-center gap-1.5 px-1.5 py-0.5 text-xs font-semibold">
          <HeadingIcon className="size-4 text-primary" aria-hidden />{title}
          {showTasks && <span className="ml-auto text-[11px] font-normal text-muted-foreground">
            {admin ? '正式台账' : '本店 · 正式台账'}
          </span>}
        </div>}
        {items.map(({ label, icon: Icon, to }, i) => (
          <Link key={to} to={to} onClick={onNavigate} title={collapsed ? label : undefined}
            className={cn('group flex min-h-8 items-center gap-2 rounded-lg px-1.5 text-xs hover:bg-card focus-visible:ring-2 focus-visible:ring-ring',
              collapsed && 'min-h-10 justify-center')}>
            {collapsed && <Icon aria-hidden className="size-4 text-muted-foreground group-hover:text-primary" />}
            <span className={collapsed ? 'sr-only' : 'flex-1'}>{label}</span>
            {showTasks && <span className={cn('tabular-nums', collapsed ? 'sr-only' : data?.[i]
              ? 'font-bold text-amber-700 dark:text-amber-300' : 'text-muted-foreground')}>
              {data?.[i] ?? (error ? '—' : '…')}
            </span>}
            {!collapsed && <ArrowRight aria-hidden className="size-3.5 text-muted-foreground group-hover:text-primary" />}
          </Link>
        ))}
        {!collapsed && error && <button type="button" onClick={reload} className="px-1.5 py-1 text-xs text-muted-foreground underline">
          待办数暂不可用，点击重试
        </button>}
      </div>
    </section>
  )
}
