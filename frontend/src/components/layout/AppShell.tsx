import { EngineStatus } from './EngineStatus'
import { LabelReturn } from '@/context/LabelReturn'
import { ReaderNavigation, ReaderTitle } from './ReaderNavigation'
import './reader.css'
import { SidebarActions } from './SidebarActions'
import { OwnerSecurity } from './OwnerSecurity'
import { usePasswords } from '@/context/PasswordContext'
import { publicSite } from '@/lib/publicSite'
import { Component, Suspense, useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react'
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom'
import {
  BellRing,
  ChevronDown,
  ClipboardCheck,
  Database,
  FlaskConical,
  HeartPulse,
  KeyRound,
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

const desktopQuery = '(min-width: 1024px)'
const isDesktop = () => window.matchMedia(desktopQuery).matches
function subscribeWidth(update: () => void) {
  const media = window.matchMedia(desktopQuery)
  media.addEventListener('change', update)
  return () => media.removeEventListener('change', update)
}

function LabelReturnProvider({ children }: { children: ReactNode }) {
  const [text, keep] = useState('')
  const { pathname, search } = useLocation()
  const tab = new URLSearchParams(search).get('tab')
  const reviewing = (pathname === '/personal-warning' && tab === 'profile')
    || (pathname === '/cross-hazard' && tab === 'ocr')
  if (text && !reviewing) keep('')
  return <LabelReturn.Provider value={{ text, keep }}>{children}</LabelReturn.Provider>
}

export function AppShell() {
  const passwords = usePasswords()
  const { user, logout, isAdmin, isStaffOrAdmin } = useAuth()
  const { theme, toggleTheme } = useTheme()
  const location = useLocation()
  const navigate = useNavigate()
  const desktop = useSyncExternalStore(subscribeWidth, isDesktop)
  const personal = !isStaffOrAdmin
  const home = location.pathname === '/'
  const board = home && isAdmin
  const [desktopCollapsed, setCollapsed] = useState(false)
  const [boardExpanded, setBoardExpanded] = useState(false)
  const collapsed = !personal && desktop && (board ? !boardExpanded : desktopCollapsed)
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

  useEffect(() => {
    if (!mobileOpen) return
    const escape = (e: KeyboardEvent) => { if (e.key === 'Escape') setMobileOpen(false) }
    document.addEventListener('keydown', escape)
    return () => document.removeEventListener('keydown', escape)
  }, [mobileOpen])

  const navItems = NAV_ITEMS.filter(item => !item.staffOnly || publicSite || isStaffOrAdmin)
    .map(item => item.to !== '/' || isAdmin ? item : { ...item, label: personal ? '食品发现' : '本店经营看板' })
  if (personal) navItems.push({ to: '/overview', label: '巡检与风险总览', icon: LayoutDashboard })
  const currentNav = navItems.find((item) =>
    item.to === '/' ? location.pathname === '/' : location.pathname.startsWith(item.to),
  )
  const ledgerView = ['/trace','/incidents'].includes(location.pathname)
    ? new URLSearchParams(location.search).get('source') : null

  const handleLogout = () => {
    setUserMenuOpen(false)
    logout()
    navigate('/login')
  }

  const SidebarInner = (
    <div className="flex h-full flex-col justify-between overflow-y-auto overscroll-contain bg-card px-3 py-4">
      <div className="space-y-5">
        {/* Brand Header */}
        <div className={cn('flex items-center justify-between px-2', collapsed && 'flex-col gap-2 px-0')}>
          <div className="flex items-center gap-2.5 overflow-hidden">
            <BrandSeal className="h-9 w-9 shrink-0 drop-shadow-sm" />
            {!collapsed && (
              <div className="min-w-0">
                <div className="truncate text-sm font-bold tracking-tight text-foreground">
                  FoodSurveillance
                </div>
                <div className="truncate text-[11px] text-muted-foreground">
                  {'食安溯源 · v2.6.1'}
                </div>
              </div>
            )}
          </div>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className={cn('hidden h-8 w-8', !personal && 'lg:inline-flex')}
            onClick={() => board ? setBoardExpanded(!boardExpanded) : setCollapsed(!desktopCollapsed)}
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
            className={cn('h-8 w-8', !personal && 'lg:hidden')}
            aria-label="关闭导航"
            onClick={() => setMobileOpen(false)}
          >
            <X className="h-4 w-4" />
          </Button>
        </div>

        {/* Navigation Links (Nutrigo mint/lime active pill) */}
        <nav className="space-y-1">
          {navItems.map((item) => {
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
                aria-label={collapsed ? item.label : undefined}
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

      {user && <SidebarActions key={user.id} user={user} collapsed={collapsed} onNavigate={() => setMobileOpen(false)} />}
    </div>
  )

  return (
    <div className={cn('flex min-h-screen bg-background text-foreground', personal && 'reader', board && 'supervisor')}>
      {desktop && !personal ? <aside
        className={cn(
          'hidden lg:block shrink-0 border-r border-border bg-card transition-all duration-200',
          collapsed ? 'w-[72px]' : 'w-[264px]',
        )}
      >
        <div className="sticky top-0 h-screen">{SidebarInner}</div>
      </aside> : mobileOpen && (
        <div className="fixed inset-0 z-50 flex">
          <div
            className="fixed inset-0 bg-black/40"
            onClick={() => setMobileOpen(false)}
          />
          <aside className="relative z-10 w-64 max-w-full border-r border-border bg-card">
            {SidebarInner}
          </aside>
        </div>
      )}

      {/* Main Column */}
      <div className="flex min-w-0 flex-1 flex-col">
        <header className={cn('sticky top-0 z-30 flex items-center justify-between', personal
          ? 'reader-bar' : 'h-14 border-b border-border bg-card/85 px-2 backdrop-blur-md sm:px-4 lg:px-6')}>
          {personal ? <ReaderNavigation openMenu={() => setMobileOpen(true)} /> :
          <div className="flex min-w-0 items-center gap-1 sm:gap-3">
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className="shrink-0 lg:hidden"
              aria-label="打开导航"
              onClick={() => setMobileOpen(true)}
            >
              <Menu className="h-5 w-5" />
            </Button>
            <div className="min-w-0">
              <h1 className="text-[13px] font-semibold leading-tight text-foreground sm:text-base">
                {location.pathname === '/overview' ? '食安总览工作台' : currentNav?.label ?? '食安智能监控台'}
              </h1>
            </div>
          </div>}

          <div className="flex shrink-0 items-center gap-0.5 sm:gap-3">
            <EngineStatus dlHealth={dlHealth} />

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
                  aria-label={'账号菜单 · ' + (user.realName || user.username)}
                  aria-expanded={userMenuOpen}
                  aria-haspopup="menu"
                  className="flex items-center gap-2 rounded-full border border-border bg-background px-1.5 py-1 text-left sm:px-2.5 transition hover:border-primary/50 hover:bg-muted/50"
                >
                  <div className="flex h-6 w-6 items-center justify-center rounded-full bg-secondary text-xs font-bold text-secondary-foreground">
                    {(user.realName || user.username || 'U').slice(0, 1).toUpperCase()}
                  </div>
                  <div className="hidden max-w-[12rem] truncate text-xs leading-tight md:block">
                    <div className="truncate text-xs font-semibold">
                      {user.realName || user.username}
                    </div>
                    <div className="text-[10px] text-muted-foreground">
                      {ROLE_LABELS[user.role] || user.role}
                    </div>
                  </div>
                  <ChevronDown
                    className={cn(
                      'hidden h-3.5 w-3.5 text-muted-foreground transition-transform duration-150 sm:block',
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

                      {publicSite && user.id > 6 && ['STUDENT', 'TEACHER', 'STALL_STAFF'].includes(user.role) && (
                        <button type="button" role="menuitem"
                          className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-xs text-foreground transition hover:bg-muted/70"
                          onClick={() => {
                            setUserMenuOpen(false)
                            passwords('change', user.username)
                          }}>
                          <KeyRound className="size-3.5 text-primary" />
                          <span>密码与恢复码</span>
                        </button>
                      )}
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
        {publicSite && user?.role === 'ADMIN' && <OwnerSecurity />}

        <main className={cn('mx-auto w-full flex-1', board ? 'board-main' : personal && home
          ? 'reader-home' : 'max-w-[1440px] p-4 sm:p-6')}>
          {personal && !home && <ReaderTitle title={currentNav?.label} />}
          <LabelReturnProvider key={user?.id}>
            <PageBoundary key={location.pathname}>
              <Suspense fallback={<p role="status" className="p-6 text-sm text-muted-foreground">正在加载页面…</p>}>
                <Outlet context={dlHealth} />
              </Suspense>
            </PageBoundary>
          </LabelReturnProvider>
        </main>
      </div>
    </div>
  )
}
