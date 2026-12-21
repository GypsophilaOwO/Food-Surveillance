import { publicSite } from '@/lib/publicSite'
import { Component, Suspense, useEffect, useRef, useState, type ReactNode } from 'react'
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom'
import {
  Activity,
  BellRing,
  ChevronDown,
  ClipboardCheck,
  Database,
  FlaskConical,
  HeartPulse,
  LayoutDashboard,
  LogOut,
  Menu,
  Moon,
  PanelLeftClose,
  PanelLeftOpen,
  PackageSearch,
  ShieldAlert,
  SlidersHorizontal,
  Sun,
  UtensilsCrossed,
  X,
} from 'lucide-react'
import { mlInspectionApi } from '@/api'
import { BrandSeal } from '@/components/brand/BrandLogo'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { useAuth } from '@/context/AuthContext'
import { useTheme } from '@/context/ThemeContext'
import { cn } from '@/lib/utils'
import type { DlHealthStatus } from '@/types'

interface NavItem {
  to: string
  label: string
  icon: typeof LayoutDashboard
  badge?: string
  staffOnly?: boolean
}

const NAV_ITEMS: NavItem[] = [
  { to: '/', label: '食安总览工作台', icon: LayoutDashboard },
  { to: '/personal-warning', label: '个人健康与点餐预警', icon: HeartPulse },
  { to: '/dishes', label: '菜品成分溯源档案', icon: UtensilsCrossed },
  { to: '/trace', label: '原料批次与供餐追溯', icon: PackageSearch, staffOnly: true },
  { to: '/incidents', label: '事件处置与召回', icon: ShieldAlert, staffOnly: true },
  { to: '/cross-hazard', label: '智能食安检测', icon: FlaskConical, badge: 'AI' },
  { to: '/inspections', label: '档口巡检与隐患台账', icon: ClipboardCheck },
  { to: '/management', label: '基础档案与风控策略', icon: Database },
]

const ROLE_LABELS: Record<string, string> = {
  ADMIN: '监管管理员',
  STALL_STAFF: '门店 / 档口负责人',
  STUDENT: '个人消费者',
  TEACHER: '居民 / 教职工',
}

// A failed lazy import stays rejected. Keep navigation available and let the
// user reload the document explicitly to fetch the current asset manifest.
class PageBoundary extends Component<{ children: ReactNode }> {
  state = { failed: false }
  static getDerivedStateFromError() {
    return { failed: true }
  }
  render() {
    if (!this.state.failed) return this.props.children
    return (
      <section role="alert" className="mx-auto mt-12 max-w-md rounded-2xl border bg-card p-6">
        <h2 className="font-semibold">页面未能加载</h2>
        <p className="my-3 text-sm text-muted-foreground">请检查网络后重新加载，或从菜单打开其他页面。</p>
        <Button onClick={() => window.location.reload()}>重新加载</Button>
      </section>
    )
  }
}

export function AppShell() {
  const { user, logout, isStaffOrAdmin } = useAuth()
  const { theme, toggleTheme } = useTheme()
  const location = useLocation()
  const navigate = useNavigate()
  const [collapsed, setCollapsed] = useState(false)
  const [mobileOpen, setMobileOpen] = useState(false)
  const [userMenuOpen, setUserMenuOpen] = useState(false)
  const [dlHealth, setDlHealth] = useState<DlHealthStatus | null>(null)
  const userMenuRef = useRef<HTMLDivElement | null>(null)

  useEffect(() => {
    window.scrollTo({ top: 0, left: 0, behavior: 'auto' })
  }, [location.pathname, location.search])

  useEffect(() => {
    let pending: AbortController | undefined
    const refreshHealth = async () => {
      pending?.abort()
      if (document.hidden) return
      const controller = new AbortController()
      pending = controller
      const state = await mlInspectionApi.getDlHealth(controller.signal).catch(() => ({ status: 'UNKNOWN' }))
      if (!controller.signal.aborted) setDlHealth(state)
    }
    const initial = window.setTimeout(refreshHealth, 0)
    const interval = window.setInterval(refreshHealth, 30000)
    document.addEventListener('visibilitychange', refreshHealth)
    window.addEventListener('foodsec:policy-updated', refreshHealth)
    return () => {
      pending?.abort()
      window.clearTimeout(initial)
      window.clearInterval(interval)
      document.removeEventListener('visibilitychange', refreshHealth)
      window.removeEventListener('foodsec:policy-updated', refreshHealth)
    }
  }, [])

  useEffect(() => {
    if (!userMenuOpen) return
    const handlePointerDown = (e: MouseEvent) => {
      if (userMenuRef.current && !userMenuRef.current.contains(e.target as Node)) {
        setUserMenuOpen(false)
      }
    }
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setUserMenuOpen(false)
    }
    document.addEventListener('mousedown', handlePointerDown)
    document.addEventListener('keydown', handleKeyDown)
    return () => {
      document.removeEventListener('mousedown', handlePointerDown)
      document.removeEventListener('keydown', handleKeyDown)
    }
  }, [userMenuOpen])

  const currentNav = NAV_ITEMS.find((item) =>
    item.to === '/' ? location.pathname === '/' : location.pathname.startsWith(item.to),
  )
  const ledgerView = ['/trace','/incidents'].includes(location.pathname)
    ? new URLSearchParams(location.search).get('source') : null

  const handleLogout = () => {
    setUserMenuOpen(false)
    logout()
    navigate('/login')
  }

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

  const SidebarInner = (
    <div className="flex h-full flex-col justify-between bg-card px-3 py-4">
      <div className="space-y-5">
        {/* Brand Header */}
        <div className="flex items-center justify-between px-2">
          <div className="flex items-center gap-2.5 overflow-hidden">
            <BrandSeal className="h-9 w-9 shrink-0 drop-shadow-sm" />
            {!collapsed && (
              <div className="min-w-0">
                <div className="truncate text-sm font-bold tracking-tight text-foreground">
                  FoodSurveillance
                </div>
                <div className="truncate text-[11px] text-muted-foreground">
                  {'食安溯源 · v2.5.0-rc.1'}
                </div>
              </div>
            )}
          </div>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="hidden lg:inline-flex h-8 w-8"
            onClick={() => setCollapsed((c) => !c)}
            title={collapsed ? '展开侧边栏' : '收起侧边栏'}
          >
            {collapsed ? (
              <PanelLeftOpen className="h-4 w-4 text-muted-foreground" />
            ) : (
              <PanelLeftClose className="h-4 w-4 text-muted-foreground" />
            )}
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="lg:hidden h-8 w-8"
            onClick={() => setMobileOpen(false)}
          >
            <X className="h-4 w-4" />
          </Button>
        </div>

        {/* Navigation Links (Nutrigo mint/lime active pill) */}
        <nav className="space-y-1">
          {NAV_ITEMS.filter(item => !item.staffOnly || publicSite || isStaffOrAdmin).map((item) => {
            const Icon = item.icon
            return (
              <NavLink
                key={item.to}
                to={ledgerView && ['FIELD','DEMO','PUBLIC'].includes(ledgerView) && ['/trace','/incidents'].includes(item.to)
                  ? item.to+'?source='+ledgerView : item.to}
                end={item.to === '/'}
                onClick={() => setMobileOpen(false)}
                className={({ isActive }) =>
                  cn(
                    'flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium transition-all',
                    isActive
                      ? 'bg-[#DCFCE7] text-[#14532D] shadow-sm dark:bg-emerald-950/80 dark:text-emerald-200'
                      : 'text-muted-foreground hover:bg-muted/80 hover:text-foreground',
                    collapsed && 'justify-center px-2',
                  )
                }
                title={collapsed ? item.label : undefined}
              >
                <Icon className="h-4 w-4 shrink-0" />
                {!collapsed && (
                  <>
                    <span className="flex-1 truncate">{item.label}</span>
                    {item.badge && (
                      <Badge variant="ai" className="px-1.5 py-0 text-[10px]">
                        {item.badge}
                      </Badge>
                    )}
                  </>
                )}
              </NavLink>
            )
          })}
        </nav>
      </div>

      {/* Bottom Engine Card */}
      <div className="space-y-2 border-t border-border pt-3">
        {!collapsed ? (
          <div className="rounded-xl bg-[#F8F8F5] p-3 text-xs dark:bg-muted/50">
            <div className="flex items-center justify-between font-medium">
              <span className="flex items-center gap-1.5 text-foreground">
                <Activity
                  className={cn(
                    'h-3.5 w-3.5',
                    dlOnline ? 'text-[#10B981]' : 'text-[#F59E0B]',
                  )}
                />
                智能风控引擎
              </span>
              <span
                className={cn(
                  'rounded-full px-1.5 py-0.5 text-[10px] font-semibold',
                  dlOnline
                    ? 'bg-[#DCFCE7] text-[#14532D]'
                    : 'bg-[#FEF3C7] text-[#92400E]',
                )}
              >
                {engineLabel}
              </span>
            </div>
            <div
              className="mt-1 truncate text-[11px] text-muted-foreground"
              title={runtimeModeLabel}
            >
              {dlOnline
                ? hardwareLabel
                : '请以每次检测标注的引擎为准'}
            </div>
          </div>
        ) : (
          <div
            className="flex justify-center"
            title={runtimeModeLabel}
          >
            <span className="relative flex h-2.5 w-2.5">
              {dlOnline && (
                <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-75" />
              )}
              <span
                className={cn(
                  'relative inline-flex h-2.5 w-2.5 rounded-full',
                  dlOnline ? 'bg-emerald-500' : 'bg-amber-500',
                )}
              />
            </span>
          </div>
        )}
      </div>
    </div>
  )

  return (
    <div className="flex min-h-screen bg-background text-foreground">
      {/* Desktop Sidebar */}
      <aside
        className={cn(
          'hidden lg:block shrink-0 border-r border-border bg-card transition-all duration-200',
          collapsed ? 'w-[72px]' : 'w-[264px]',
        )}
      >
        <div className="sticky top-0 h-screen">{SidebarInner}</div>
      </aside>

      {/* Mobile Drawer */}
      {mobileOpen && (
        <div className="fixed inset-0 z-50 flex lg:hidden">
          <div
            className="fixed inset-0 bg-black/40"
            onClick={() => setMobileOpen(false)}
          />
          <div className="relative z-10 w-64 border-r border-border bg-card">
            {SidebarInner}
          </div>
        </div>
      )}

      {/* Main Column */}
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 flex h-14 items-center justify-between border-b border-border bg-card/85 px-4 backdrop-blur-md lg:px-6">
          <div className="flex items-center gap-3">
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className="lg:hidden"
              onClick={() => setMobileOpen(true)}
            >
              <Menu className="h-5 w-5" />
            </Button>
            <div>
              <h1 className="text-sm font-semibold text-foreground sm:text-base">
                {currentNav?.label ?? '食安智能监控台'}
              </h1>
            </div>
          </div>

          <div className="flex items-center gap-2 sm:gap-3">
            <div className="group relative hidden sm:inline-flex">
              <div
                className={cn(
                  'inline-flex cursor-default items-center gap-2 rounded-full border px-3 py-1 text-xs font-medium transition',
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
                <span>{engineLabel}</span>
              </div>

              <div className="pointer-events-none invisible absolute right-0 top-full z-40 mt-2 w-72 translate-y-1 rounded-xl border border-border bg-card p-3 text-[11px] opacity-0 shadow-lg transition-all group-hover:visible group-hover:translate-y-0 group-hover:opacity-100">
                <div className="font-semibold text-foreground">实时计算引擎详情</div>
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

            <Button
              type="button"
              variant="ghost"
              size="icon"
              onClick={() => navigate('/management?tab=bulletins')}
              title="查看预警通告"
            >
              <BellRing className="h-4 w-4 text-muted-foreground" />
            </Button>

            <Button
              type="button"
              variant="ghost"
              size="icon"
              onClick={toggleTheme}
              title={theme === 'dark' ? '切换暖象牙亮色主题' : '切换深色护眼主题'}
            >
              {theme === 'dark' ? (
                <Sun className="h-4 w-4 text-amber-400" />
              ) : (
                <Moon className="h-4 w-4 text-muted-foreground" />
              )}
            </Button>

            {user ? (
              <div ref={userMenuRef} className="relative">
                <button
                  type="button"
                  onClick={() => setUserMenuOpen((prev) => !prev)}
                  aria-expanded={userMenuOpen}
                  aria-haspopup="menu"
                  className="flex items-center gap-2 rounded-full border border-border bg-background px-2.5 py-1 text-left transition hover:border-primary/50 hover:bg-muted/50"
                >
                  <div className="flex h-6 w-6 items-center justify-center rounded-full bg-secondary text-xs font-bold text-secondary-foreground">
                    {(user.realName || user.username || 'U').slice(0, 1).toUpperCase()}
                  </div>
                  <div className="hidden md:block leading-tight">
                    <div className="text-xs font-semibold">
                      {user.realName || user.username}
                    </div>
                    <div className="text-[10px] text-muted-foreground">
                      {ROLE_LABELS[user.role] || user.role}
                    </div>
                  </div>
                  <ChevronDown
                    className={cn(
                      'h-3.5 w-3.5 text-muted-foreground transition-transform duration-150',
                      userMenuOpen && 'rotate-180',
                    )}
                  />
                </button>

                {userMenuOpen && (
                  <div
                    role="menu"
                    className="absolute right-0 top-full z-50 mt-2 w-56 rounded-2xl border border-border bg-card p-1.5 shadow-xl"
                  >
                    <div className="border-b border-border px-3 py-2">
                      <div className="truncate text-xs font-semibold text-foreground">
                        {user.realName || user.username}
                      </div>
                      <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[11px] text-muted-foreground">
                        <span className="font-mono">@{user.username}</span>
                        <span>·</span>
                        <span>{ROLE_LABELS[user.role] || user.role}</span>
                      </div>
                    </div>

                    <div className="py-1">
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          setUserMenuOpen(false)
                          navigate('/personal-warning')
                        }}
                        className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-xs text-foreground transition hover:bg-muted/70"
                      >
                        <HeartPulse className="h-3.5 w-3.5 text-primary" />
                        <span>个人健康与点餐档案</span>
                      </button>

                      {user.role === 'ADMIN' && (
                        <button
                          type="button"
                          role="menuitem"
                          onClick={() => {
                            setUserMenuOpen(false)
                            navigate('/management?tab=ai-policy')
                          }}
                          className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-xs text-foreground transition hover:bg-muted/70"
                        >
                          <SlidersHorizontal className="h-3.5 w-3.5 text-indigo-500" />
                          <span>AI 风控策略设置</span>
                        </button>
                      )}
                    </div>

                    <div className="border-t border-border pt-1">
                      <button
                        type="button"
                        role="menuitem"
                        onClick={handleLogout}
                        className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-xs font-medium text-destructive transition hover:bg-destructive/10"
                      >
                        <LogOut className="h-3.5 w-3.5" />
                        <span>退出登录</span>
                      </button>
                    </div>
                  </div>
                )}
              </div>
            ) : (
              <Button size="sm" onClick={() => navigate('/login')}>
                登录账号
              </Button>
            )}
          </div>
        </header>

        <main className="mx-auto w-full max-w-[1440px] flex-1 p-4 sm:p-6">
          <PageBoundary key={location.pathname}>
            <Suspense fallback={<p role="status" className="p-6 text-sm text-muted-foreground">正在加载页面…</p>}>
              <Outlet context={dlHealth} />
            </Suspense>
          </PageBoundary>
        </main>
      </div>
    </div>
  )
}
