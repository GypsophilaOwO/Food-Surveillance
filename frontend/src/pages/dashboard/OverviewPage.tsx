import { useLatestQuery } from '@/hooks/useLatestQuery'
import { publicSite } from '@/lib/publicSite'
import { useCallback, useMemo, useState } from 'react'
import { Link, useNavigate, useOutletContext, useSearchParams } from 'react-router-dom'
import { RegulatorBoard } from './RegulatorBoard'
import {
  AlertTriangle,
  ArrowRight,
  ArrowUpRight,
  BookOpen,
  BrainCircuit,
  ClipboardCheck,
  FileBarChart2,
  FlaskConical,
  HeartPulse,
  Megaphone,
  Pill,
  ScanSearch,
  ShieldAlert,
  ShieldCheck,
  SlidersHorizontal,
  Store,
  UtensilsCrossed,
} from 'lucide-react'
import type { EChartsCoreOption } from 'echarts/core'
import {
  aiGovernanceApi,
  bulletinApi,
  mlInspectionApi,
  stallApi,
} from '@/api'
import { EChartBox } from '@/components/charts/EChartBox'
import { EngineBenchmarkDialog } from '@/components/charts/EngineBenchmarkDialog'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { DomainFilterBar, DomainTag, type DataDomainFilter } from '@/components/ui/domain-switcher'
import { RiskBadge } from '@/components/ui/risk-badge'
import { useAuth } from '@/context/AuthContext'
import { TraceOverview } from '@/pages/trace/TraceLinks'
import { InspectionSourceSwitch } from '@/pages/inspection/InspectionSourceSwitch'
import { domainReport, metricPercent } from '@/lib/modelMetrics'
import { cn, formatDateTime, formatPercent } from '@/lib/utils'
import type { DlHealthStatus } from '@/types'

const POLICY_MODE_LABELS: Record<string, string> = {
  CAMPUS_STRICT: '严管巡查模式',
  BALANCED: '日常均衡模式',
  RELAXED_PILOT: '低打扰试运行',
  CUSTOM: '自定义风控策略',
}

interface ClinicalCardMeta {
  key: string
  tagCode: string
  label: string
  audience: string
  count: number
  accentText: string
  accentBar: string
  secondaryLabel: string
  secondaryKind: 'drug' | 'rule' | 'guide' | 'ingredient' | 'warning'
  secondaryPath: string
}

export function OverviewPage({ board = false }: { board?: boolean }) {
  const navigate = useNavigate()
  const { isAdmin, isStaffOrAdmin } = useAuth()
  const [params, setParams] = useSearchParams()
  const domain = params.get('domain')
  const domainFilter: DataDomainFilter = domain === 'CN' || domain === 'US' ? domain : ''
  const source = params.get('source')
  const demoChoice = source === 'FIELD' ? false : source === 'DEMO' ? true : null
  function setFilter(key: string, value: string) {
    const next = new URLSearchParams(params)
    next.set(key, value)
    setParams(next, { replace: true })
  }
  const setDomainFilter = (value: DataDomainFilter) => setFilter('domain', value || 'ALL')
  const setDemoChoice = (value: boolean) => setFilter('source', value ? 'DEMO' : 'FIELD')
  const [stallPanelTab, setStallPanelTab] = useState<'risk' | 'ccp'>('risk')
  const notices = useLatestQuery(bulletinApi.getActive)
  const benchmarks = useLatestQuery(board ? null : mlInspectionApi.getModelMetrics)
  const bulletins = notices.data
  const metrics = benchmarks.data ?? null
  const dlHealth = useOutletContext<DlHealthStatus | null>()
  const [benchmarkOpen, setBenchmarkOpen] = useState(false)

  const domainQuery = domainFilter || 'ALL'

  const directory = useLatestQuery(useCallback((signal: AbortSignal) =>
    stallApi.list(domainFilter || undefined, signal), [domainFilter]))
  const overview = useLatestQuery(useCallback((signal: AbortSignal) =>
    mlInspectionApi.getOverviewStats(domainFilter || undefined, signal), [domainFilter]))
  const report = useLatestQuery(useCallback((signal: AbortSignal) =>
    aiGovernanceApi.getAnalytics(domainFilter || undefined, signal), [domainFilter]))
  const queries = [
    { name: '档口目录', query: directory }, { name: '总览统计', query: overview },
    { name: '风险分析', query: report }, { name: '预警通告', query: notices },
    { name: '模型评测', query: benchmarks },
  ]
  const partial = queries.filter(item => item.query.error)
  const overviewStats = overview.data
  const analytics = report.data
  const stalls = useMemo(() => directory.data ?? [], [directory.data])
  const totalStalls = overviewStats?.totalStalls ?? directory.data?.length
  const excellentStalls = overviewStats?.excellentStalls ?? directory.data?.filter(s => s.safetyGrade === 'A').length
  const totalDishes = overviewStats?.totalDishes ?? 0
  const totalInspections = overviewStats?.totalInspections ?? analytics?.rectificationFunnel.totalInspections
  const pendingCount = overviewStats?.pendingInspections ?? 0
  const sample = analytics?.demoInspections
  const demoCount = sample?.rectificationFunnel.totalInspections ?? 0
  // Only the public site starts with samples when its formal ledger is empty.
  const demo = demoChoice ?? (publicSite && totalInspections === 0 && demoCount > 0)
  const funnel = demo ? sample?.rectificationFunnel : analytics?.rectificationFunnel
  const distribution = demo ? sample?.levelDistribution : overviewStats?.levelDistribution
  const recentPending = (demo ? sample?.priorityRows : overviewStats?.recentPending) ?? []
  const openOrders = funnel ? funnel.pendingCount + funnel.submittedCount + funnel.rejectedCount : 0
  const ledger = `/inspections?domain=${domainQuery}&source=${demo ? 'DEMO' : 'FIELD'}`
  const scope = demo ? '模拟巡检' : '正式巡检'
  const rankings = (demo ? sample?.stallRiskRanking : analytics?.stallRiskRanking) ?? []
  const unavailable = report.loading || (!demo && overview.loading) ? '正在加载巡检统计…'
    : !funnel || !distribution ? '巡检统计暂不可用' : null

  const urgentBulletin = useMemo(() => {
    const order: Record<string, number> = { URGENT: 3, WARNING: 2, INFO: 1 }
    return [...(bulletins ?? [])].sort((a, b) => (order[b.level] ?? 0) - (order[a.level] ?? 0))[0]
  }, [bulletins])

  const topChartStalls = useMemo(() => {
    const seen = new Set<string>()
    return stalls
      .filter((s) => {
        if (!s.stallName || seen.has(s.stallName)) return false
        seen.add(s.stallName)
        return true
      })
      .slice(0, 8)
  }, [stalls])

  const riskItems = useMemo(() => [
    { levelKey: 'SAFE', name: '安全', itemStyle: { color: '#10B981' } },
    { levelKey: 'LOW_RISK', name: '低关注', itemStyle: { color: '#F59E0B' } },
    { levelKey: 'MEDIUM_RISK', name: '中隐患', itemStyle: { color: '#F97316' } },
    { levelKey: 'HIGH_HAZARD', name: '高危', itemStyle: { color: '#EF4444' } },
  ].map(item => ({ ...item, value: Number(distribution?.[item.levelKey] ?? 0) })), [distribution])
  const classified = riskItems.reduce((sum, item) => sum + item.value, 0)
  const levelPieOption = useMemo<EChartsCoreOption>(() => ({
    animationDuration: 350,
    tooltip: { trigger: 'item', formatter: '{b} {c} 条 ({d}%)' },
    series: [{
      type: 'pie', radius: ['66%', '90%'], stillShowZeroSum: false,
      itemStyle: { borderRadius: 5 }, label: { show: false }, data: riskItems,
    }],
  }), [riskItems])

  const stallHygieneOption = useMemo<EChartsCoreOption>(() => {
    return {
      animationDuration: 350,
      tooltip: {
        trigger: 'axis',
        formatter: (params: unknown) => {
          const arr = Array.isArray(params) ? params : [params]
          const first = arr[0] as { name?: string; value?: number } | undefined
          if (!first) return ''
          return `${first.name ?? ''}<br/>卫生综合评分：<b>${first.value ?? '--'}</b> 分<br/>点击进入该档口巡检台账`
        },
      },
      grid: { top: 18, right: 16, bottom: 54, left: 46, containLabel: true },
      xAxis: {
        type: 'category',
        data: topChartStalls.map((s) => s.stallName),
        axisLabel: {
          fontSize: 11,
          interval: 'auto',
          hideOverlap: true,
          rotate: topChartStalls.length > 4 ? 18 : 0,
          formatter: (val: string) => (val.length > 8 ? `${val.slice(0, 8)}…` : val),
        },
      },
      yAxis: { type: 'value', min: 60, max: 100 },
      series: [
        {
          name: '卫生综合评分',
          type: 'bar',
          barMaxWidth: 34,
          itemStyle: {
            borderRadius: [8, 8, 0, 0],
            color: (params: { value: number }) =>
              Number(params.value) >= 90 ? '#059669' : '#F59E0B',
          },
          data: topChartStalls.map((s) => s.hygieneScore == null ? null : Number(s.hygieneScore)),
        },
      ],
    }
  }, [topChartStalls])

  const clinicalCards = useMemo<ClinicalCardMeta[]>(() => {
    const exp = analytics?.clinicalTagExposure
    return [
      {
        key: 'highSodium',
        tagCode: 'HIGH_SODIUM',
        label: '高钠控盐关注',
        audience: '高血压 / 限钠人群',
        count: exp?.highSodiumDishes ?? 0,
        accentText: 'text-[#F97316]',
        accentBar: 'bg-[#F97316]',
        secondaryLabel: '筛高钠配料',
        secondaryKind: 'ingredient',
        secondaryPath: '/management?tab=ingredients&keyword=%E9%AB%98%E9%92%A0',
      },
      {
        key: 'highPurine',
        tagCode: 'HIGH_PURINE',
        label: '高嘌呤痛风风险',
        audience: '痛风 / 高尿酸血症',
        count: exp?.highPurineDishes ?? 0,
        accentText: 'text-rose-600 dark:text-rose-400',
        accentBar: 'bg-rose-500',
        secondaryLabel: '痛风配伍禁忌',
        secondaryKind: 'rule',
        secondaryPath: '/cross-hazard?tab=rules&subtab=cross&keyword=%E5%98%8C%E5%91%A4',
      },
      {
        key: 'alcohol',
        tagCode: 'ALCOHOL',
        label: '含酒精 / 料酒双硫仑',
        audience: '头孢类 / 甲硝唑严忌',
        count: exp?.alcoholDishes ?? 0,
        accentText: 'text-red-600 dark:text-red-400',
        accentBar: 'bg-red-500',
        secondaryLabel: '头孢药食冲突',
        secondaryKind: 'drug',
        secondaryPath: '/cross-hazard?tab=rules&subtab=drugs&keyword=%E9%85%92%E7%B2%BE',
      },
      {
        key: 'highPotassium',
        tagCode: 'HIGH_POTASSIUM',
        label: '富钾降压药关注',
        audience: '普利 / 沙坦类用药',
        count: exp?.highPotassiumDishes ?? 0,
        accentText: 'text-indigo-600 dark:text-indigo-300',
        accentBar: 'bg-indigo-500',
        secondaryLabel: '降压药食冲突',
        secondaryKind: 'drug',
        secondaryPath: '/cross-hazard?tab=rules&subtab=drugs&keyword=%E9%92%BE',
      },
      {
        key: 'highSugar',
        tagCode: 'HIGH_SUGAR',
        label: '高糖 / 高升糖指数',
        audience: '控糖 / 糖尿病群体',
        count: exp?.highSugarDishes ?? 0,
        accentText: 'text-amber-600 dark:text-amber-300',
        accentBar: 'bg-amber-500',
        secondaryLabel: '餐盘控糖测评',
        secondaryKind: 'warning',
        secondaryPath: '/personal-warning',
      },
      {
        key: 'vitaminK',
        tagCode: 'VITAMIN_K',
        label: '含维生素 K 蔬菜',
        audience: '华法林抗凝平稳摄入',
        count: exp?.vitaminKDishes ?? 0,
        accentText: 'text-emerald-600 dark:text-emerald-300',
        accentBar: 'bg-emerald-500',
        secondaryLabel: '华法林冲突',
        secondaryKind: 'drug',
        secondaryPath: '/cross-hazard?tab=rules&subtab=drugs&keyword=%E5%8D%8E%E6%B3%95%E6%9E%97',
      },
      {
        key: 'ccpHazard',
        tagCode: 'CCP_HAZARD',
        label: '后厨 CCP 高危红线',
        audience: '天然毒素 / 冷链 / 组胺',
        count: exp?.ccpHazardDishes ?? 0,
        accentText: 'text-rose-600 dark:text-rose-400',
        accentBar: 'bg-rose-500',
        secondaryLabel: exp?.guideCount == null ? '查看防控指引' : `${exp.guideCount} 条防控指引`,
        secondaryKind: 'guide',
        secondaryPath: '/cross-hazard?tab=rules&subtab=guides',
      },
      {
        key: 'gbAllergen',
        tagCode: 'GB_ALLERGEN',
        label: 'GB 7718 强制致敏原',
        audience: 'A01~A08 八大类致敏',
        count: exp?.gbAllergenDishes ?? 0,
        accentText: 'text-[#6366F1]',
        accentBar: 'bg-[#6366F1]',
        secondaryLabel: '筛致敏成分',
        secondaryKind: 'ingredient',
        secondaryPath: '/management?tab=ingredients&allergenOnly=1',
      },
    ]
  }, [analytics?.clinicalTagExposure])

  const maxIngredientDishCount = useMemo(() => {
    const items = analytics?.topRiskIngredients ?? []
    return Math.max(1, ...items.slice(0, 6).map((i) => Number(i.dishCount ?? 0)))
  }, [analytics?.topRiskIngredients])

  if (board && isAdmin) {
    return <RegulatorBoard
      domain={domainFilter} setDomain={setDomainFilter} demo={demo} setDemo={setDemoChoice}
      ledger={ledger} funnel={funnel} classified={classified} levels={distribution ? riskItems : undefined}
      totalStalls={totalStalls} excellentStalls={excellentStalls} totalDishes={overviewStats?.totalDishes}
      formalCount={totalInspections} demoCount={sample?.rectificationFunnel.totalInspections}
      rankings={funnel ? rankings : undefined} pending={demo ? sample?.priorityRows : overviewStats?.recentPending}
      ingredients={analytics?.topRiskIngredients} notice={urgentBulletin}
      loading={queries.some(item => item.query.loading)}
      failed={partial.map(item => item.name)}
      reload={() => queries.forEach(item => item.query.reload())}
    />
  }
  return (
    <div className="space-y-5">
      {isStaffOrAdmin && <Link className="inline-flex items-center gap-2 text-sm font-semibold text-primary"
        to={isAdmin ? '/?' + params : '/'}>← 返回{isAdmin ? '监管大屏' : '本店经营看板'}</Link>}
      {isStaffOrAdmin && <TraceOverview/>}
      {publicSite && !isStaffOrAdmin && (
        <section className="flex flex-wrap items-center gap-3 rounded-2xl border border-border bg-card px-5 py-4">
          <div className="min-w-0 flex-1 basis-64">
            <h1 className="font-semibold">食安智能溯源与 AI 预警</h1>
            <p className="mt-1 text-sm text-muted-foreground">检测菜品、管理个人饮食档案，或在模拟账本中查看批次去向和事件处置。</p>
          </div>
          <Button onClick={() => navigate('/cross-hazard')}><FlaskConical size={16}/>智能检测</Button>
          <Button variant="outline" onClick={() => navigate('/trace')} >批次追溯<ArrowRight size={16}/></Button>
        </section>
      )}
      {partial.length > 0 && <div role="alert" className="flex flex-wrap items-center gap-3 rounded-lg border p-4">
        {partial.map(item => item.name).join('、')}加载失败，其余数据仍可查看。
        <Button variant="outline" onClick={() => partial.forEach(item => item.query.reload())}>重新加载</Button>
      </div>}
      {/* 1. Dual-Domain View Isolation Bar + Active AI Policy Strip */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <DomainFilterBar
          allowAll
          value={domainFilter}
          onChange={setDomainFilter}
          counts={{
            all:
              overviewStats?.domainCounts
                ? overviewStats.domainCounts.cnDishes + overviewStats.domainCounts.usDishes
                : undefined,
            cn: overviewStats?.domainCounts?.cnDishes,
            us: overviewStats?.domainCounts?.usDishes,
          }}
        />
        <div className="flex flex-wrap items-center gap-2">
          {analytics?.activePolicy && (
            <button
              type="button"
              onClick={() => navigate('/management?tab=ai-policy')}
              className="inline-flex items-center gap-1.5 rounded-xl border border-border bg-card px-3 py-1.5 text-xs font-medium text-foreground transition hover:border-primary/50"
              title={
                isAdmin
                  ? '点击前往后台调整全站 AI 预警分数线与风控策略'
                  : '点击查看全站当前生效的 AI 预警阈值策略（仅监管管理员可调整）'
              }
            >
              <SlidersHorizontal className="h-3.5 w-3.5 text-primary" />
              <span>
                策略：{POLICY_MODE_LABELS[analytics.activePolicy.policyMode] || analytics.activePolicy.policyMode}
              </span>
              <span className="hidden text-muted-foreground sm:inline">
                (建档 &ge;{analytics.activePolicy.pendingOrderThreshold} · 通告 &ge;{analytics.activePolicy.autoBulletinThreshold})
              </span>
            </button>
          )}
          <Button
            type="button"
            variant="outline"
            size="sm"
              disabled={!metrics}
            onClick={() => setBenchmarkOpen(true)}
          >
            <FileBarChart2 className="h-3.5 w-3.5 text-[#6366F1]" />
            模型评测报告
          </Button>
        </div>
      </div>

      {/* Urgent Global Bulletin Banner */}
      {urgentBulletin && (
        <div className="flex flex-col gap-3 rounded-2xl border border-[#FDE68A] bg-[#FFFBEB] px-4 py-3 dark:border-amber-800 dark:bg-amber-950/40 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-start gap-3">
            <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-amber-500/15 text-amber-700 dark:text-amber-300">
              <Megaphone className="h-4 w-4" />
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <RiskBadge level={urgentBulletin.level} />
                <span className="text-sm font-semibold text-foreground">
                  {urgentBulletin.title}
                </span>
              </div>
              <p className="mt-0.5 line-clamp-1 text-xs text-muted-foreground">
                {urgentBulletin.content}
              </p>
            </div>
          </div>
          <Button
            variant="outline"
            size="sm"
            className="shrink-0"
            onClick={() => navigate('/management?tab=bulletins')}
          >
            全部通告 ({bulletins?.length})
          </Button>
        </div>
      )}

      {/* 2. 4 Interactive KPI Cards + Compact Quick-Action Launch Strip */}
      <div className="space-y-3">
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          <Card
            className="group cursor-pointer transition hover:border-primary/50"
            onClick={() => navigate(`/management?tab=stalls&domain=${domainQuery}`)}
          >
            <CardHeader className="flex flex-row items-center justify-between pb-2">
              <CardDescription>纳管餐饮档口</CardDescription>
              <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-secondary text-secondary-foreground">
                <Store className="h-4 w-4" />
              </div>
            </CardHeader>
            <CardContent>
              <div className="text-2xl font-bold tabular-nums">{totalStalls ?? '--'}</div>
              <div className="mt-1 flex items-center justify-between text-xs text-muted-foreground">
                <span>A 级优秀 {excellentStalls ?? '—'} 家</span>
                <span className="inline-flex items-center gap-0.5 font-medium text-primary opacity-75 transition group-hover:opacity-100">
                  档口管理 <ArrowUpRight className="h-3 w-3" />
                </span>
              </div>
            </CardContent>
          </Card>

          <Card
            className="group cursor-pointer transition hover:border-primary/50"
            onClick={() => navigate(`/dishes?domain=${domainQuery}`)}
          >
            <CardHeader className="flex flex-row items-center justify-between pb-2">
              <CardDescription>配方溯源菜品</CardDescription>
              <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-secondary text-secondary-foreground">
                <UtensilsCrossed className="h-4 w-4" />
              </div>
            </CardHeader>
            <CardContent>
              <div className="text-2xl font-bold tabular-nums">{overviewStats ? totalDishes : '--'}</div>
              <div className="mt-1 flex items-center justify-between text-xs text-muted-foreground">
                <span>原料、营养与 CCP 逐项追溯</span>
                <span className="inline-flex items-center gap-0.5 font-medium text-primary opacity-75 transition group-hover:opacity-100">
                  全部菜品 <ArrowUpRight className="h-3 w-3" />
                </span>
              </div>
            </CardContent>
          </Card>

          <Card
            className="group cursor-pointer transition hover:border-[#F97316]/60"
            onClick={() => navigate(`/inspections?status=PENDING&domain=${domainQuery}`)}
          >
            <CardHeader className="flex flex-row items-center justify-between pb-2">
              <CardDescription>正式巡检 · 待整改</CardDescription>
              <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-[#FFEDD5] text-[#9A3412]">
                <AlertTriangle className="h-4 w-4" />
              </div>
            </CardHeader>
            <CardContent>
              <div className="text-2xl font-bold tabular-nums text-[#F97316]">
                {overviewStats ? pendingCount : '--'}
              </div>
              <div className="mt-1 flex items-center justify-between text-xs text-muted-foreground">
                <span>累计巡检台账 {overviewStats ? totalInspections : '—'} 条</span>
                <span className="inline-flex items-center gap-0.5 font-medium text-[#F97316] opacity-80 transition group-hover:opacity-100">
                  查看台账 <ArrowUpRight className="h-3 w-3" />
                </span>
              </div>
            </CardContent>
          </Card>

          <Card
            className={cn('group transition', (metrics || benchmarks.error) && 'cursor-pointer hover:border-[#6366F1]/60')}
            onClick={() => metrics ? setBenchmarkOpen(true) : benchmarks.error && benchmarks.reload()}
            title={metrics ? '点击查看食品分级与巡检模型的历史评测' : undefined}
          >
            <CardHeader className="flex flex-row items-center justify-between pb-2">
              <CardDescription>食品分级 · 离线准确率</CardDescription>
              <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-[#EEF2FF] text-[#4338CA]">
                <BrainCircuit className="h-4 w-4" />
              </div>
            </CardHeader>
            <CardContent>
              <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1">
                {(['CN', 'US'] as const).filter((code) => !domainFilter || code === domainFilter).map((code) => (
                  <span key={code} className="text-xs text-muted-foreground">
                    {code === 'CN' ? '中餐' : '进口'}{' '}
                    <strong className="text-lg tabular-nums text-[#6366F1]">
                      {metrics ? metricPercent(domainReport(metrics, code)?.accuracy, 2) : '—'}
                    </strong>
                  </span>
                ))}
              </div>
              <div className="mt-1 flex items-center justify-between text-xs text-muted-foreground">
                <span>规则标签 · 历史测试集</span>
                <span className="inline-flex items-center gap-0.5 font-medium text-[#6366F1] opacity-80 transition group-hover:opacity-100">
                  {benchmarks.loading ? '加载中…' : benchmarks.error ? '重试' : '精度报告'} <ArrowUpRight className="h-3 w-3" />
                </span>
              </div>
            </CardContent>
          </Card>
        </div>

        {/* Compact Quick Action Strip (Replaces 3 bulky launchpad cards) */}
        <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
          <button
            type="button"
            onClick={() => navigate('/personal-warning')}
            className="flex items-center justify-between gap-2.5 rounded-2xl border border-border bg-card px-3.5 py-2.5 text-left transition hover:border-primary/50 hover:bg-muted/30"
          >
            <div className="flex items-center gap-2.5">
              <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-emerald-500/10 text-primary">
                <HeartPulse className="h-4 w-4" />
              </span>
              <div>
                <div className="text-xs font-semibold text-foreground">个人餐盘避雷测评</div>
                <div className="text-[11px] text-muted-foreground">多成员档案 · 致敏/药食/营养</div>
              </div>
            </div>
            <ArrowRight className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
          </button>

          <button
            type="button"
            onClick={() => navigate('/cross-hazard?tab=ocr')}
            className="flex items-center justify-between gap-2.5 rounded-2xl border border-border bg-card px-3.5 py-2.5 text-left transition hover:border-[#6366F1]/50 hover:bg-muted/30"
          >
            <div className="flex items-center gap-2.5">
              <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-indigo-500/10 text-[#6366F1]">
                <ScanSearch className="h-4 w-4" />
              </span>
              <div>
                <div className="text-xs font-semibold text-foreground">包装配料表拍照识图</div>
                <div className="text-[11px] text-muted-foreground">OCR 反查国标库 · 一键判能不能吃</div>
              </div>
            </div>
            <ArrowRight className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
          </button>

          <button
            type="button"
            onClick={() => navigate('/cross-hazard?tab=single')}
            className="flex items-center justify-between gap-2.5 rounded-2xl border border-border bg-card px-3.5 py-2.5 text-left transition hover:border-[#6366F1]/50 hover:bg-muted/30"
          >
            <div className="flex items-center gap-2.5">
              <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-violet-500/10 text-violet-600 dark:text-violet-300">
                <FlaskConical className="h-4 w-4" />
              </span>
              <div>
                <div className="text-xs font-semibold text-foreground">存放变质与配伍冲突</div>
                <div className="text-[11px] text-muted-foreground">温时推演 · 同餐配伍 · 风险知识库</div>
              </div>
            </div>
            <ArrowRight className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
          </button>

          <button
            type="button"
            onClick={() => navigate(isStaffOrAdmin ? '/inspections?tab=evaluate' : ledger)}
            className="flex items-center justify-between gap-2.5 rounded-2xl border border-border bg-card px-3.5 py-2.5 text-left transition hover:border-[#F97316]/50 hover:bg-muted/30"
          >
            <div className="flex items-center gap-2.5">
              <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-orange-500/10 text-[#F97316]">
                <ClipboardCheck className="h-4 w-4" />
              </span>
              <div>
                <div className="text-xs font-semibold text-foreground">
                  {isStaffOrAdmin ? '档口现场违规 AI 研判' : '档口巡检公开台账'}
                </div>
                <div className="text-[11px] text-muted-foreground">
                  {isStaffOrAdmin ? '现场描述快检 · 情景批量排雷' : `${scope} · 风险分级与整改进展`}
                </div>
              </div>
            </div>
            <ArrowRight className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
          </button>
        </div>
      </div>

      {/* 3. Full-Width Clinical & Drug-Food Risk Matrix (Zero Truncation + Contextual Dual-Action Routing) */}
      {analytics?.clinicalTagExposure && (
        <Card>
          <CardHeader className="pb-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <CardTitle className="flex items-center gap-2 text-base">
                  <HeartPulse className="h-4 w-4 text-primary" />
                  在售菜单临床与药食风险标签分布
                </CardTitle>
                <CardDescription className="mt-1">
                  点击卡片主区域直接筛选出对应受影响菜品清单；点击右下角快捷链接直达关联药食冲突、CCP 防控红线或成分特征库
                </CardDescription>
              </div>
              <Badge variant="outline">成分特征库 · {analytics.clinicalTagExposure.ingredientCount ?? '—'} 种</Badge>
            </div>
          </CardHeader>
          <CardContent>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
              {clinicalCards.map((item) => {
                const activeDishes = analytics.clinicalTagExposure?.activeDishes ?? totalDishes
                const ratio = activeDishes > 0 ? Math.round((item.count / activeDishes) * 100) : 0
                return (
                  <div
                    key={item.key}
                    className="group flex flex-col justify-between rounded-2xl border border-border bg-background/70 p-3.5 transition hover:border-primary/50 hover:bg-card"
                  >
                    <button
                      type="button"
                      onClick={() =>
                        navigate(
                          `/dishes?clinicalTag=${item.tagCode}&status=1&domain=${domainQuery}`,
                        )
                      }
                      className="w-full text-left"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="text-sm font-semibold text-foreground transition group-hover:text-primary">
                            {item.label}
                          </div>
                          <div className="mt-0.5 text-[11px] text-muted-foreground">
                            {item.audience}
                          </div>
                        </div>
                        <div className="shrink-0 text-right">
                          <div className={cn('text-xl font-bold leading-none tabular-nums', item.accentText)}>
                            {item.count}
                            <span className="ml-0.5 text-[11px] font-normal text-muted-foreground">道</span>
                          </div>
                          <div className="mt-1 text-[10px] tabular-nums text-muted-foreground">
                            占比 {ratio}%
                          </div>
                        </div>
                      </div>
                      <div className="mt-2.5 h-1.5 w-full overflow-hidden rounded-full bg-muted">
                        <div
                          className={cn('h-full rounded-full opacity-80 transition-all', item.accentBar)}
                          style={{ width: `${Math.max(ratio, item.count > 0 ? 4 : 0)}%` }}
                        />
                      </div>
                    </button>

                    <div className="mt-3 flex items-center justify-between gap-2 border-t border-border/70 pt-2 text-[11px]">
                      <button
                        type="button"
                        onClick={() =>
                          navigate(
                            `/dishes?clinicalTag=${item.tagCode}&status=1&domain=${domainQuery}`,
                          )
                        }
                        className="inline-flex items-center gap-0.5 font-medium text-foreground transition hover:text-primary"
                      >
                        筛这 {item.count} 道菜
                        <ArrowRight className="h-3 w-3" />
                      </button>

                      <button
                        type="button"
                        onClick={() => navigate(item.secondaryPath)}
                        className="inline-flex items-center gap-1 rounded-md bg-muted/60 px-2 py-0.5 font-medium text-muted-foreground transition hover:bg-primary/10 hover:text-primary"
                      >
                        {item.secondaryKind === 'drug' && <Pill className="h-3 w-3" />}
                        {item.secondaryKind === 'guide' && <ShieldAlert className="h-3 w-3" />}
                        {item.secondaryKind === 'rule' && <BookOpen className="h-3 w-3" />}
                        {item.secondaryKind === 'warning' && <HeartPulse className="h-3 w-3" />}
                        <span>{item.secondaryLabel}</span>
                      </button>
                    </div>
                  </div>
                )
              })}
            </div>
          </CardContent>
        </Card>
      )}

      {/* 4. Wide 2-Column Risk Intelligence Row (6 + 6 cols, Zero Truncation, Merged Stall Cockpit) */}
      {analytics && (
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
          {/* Left 6 cols: Top Risk Ingredients with Exact Ingredient Drill-down + Smart Knowledge Link */}
          <Card className="lg:col-span-6">
            <CardHeader className="pb-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <CardTitle className="text-base">在售菜单高发风险因子 TOP 榜</CardTitle>
                  <CardDescription className="mt-0.5">
                    统计全库在售菜品中关联频次最高的致敏原、高嘌呤及限用添加剂
                  </CardDescription>
                </div>
                <Badge variant="warn">配方溯源统计</Badge>
              </div>
            </CardHeader>
            <CardContent className="space-y-2.5 text-xs">
              {analytics.topRiskIngredients.length === 0 ? (
                <div className="py-8 text-center text-muted-foreground">暂无高发风险配料统计</div>
              ) : (
                analytics.topRiskIngredients.slice(0, 6).map((ing, idx) => {
                  const pct = Math.min(
                    100,
                    Math.round((Number(ing.dishCount ?? 0) / maxIngredientDishCount) * 100),
                  )
                  const isAdditive = ing.category === '食品添加剂'
                  const isAllergen = Number(ing.commonAllergen) === 1
                  const encodedName = encodeURIComponent(ing.ingredientName)
                  const additiveSearchKey = encodeURIComponent(
                    ing.additiveENumber?.trim() ||
                      ing.ingredientName.replace(/[（(][^）)]*[）)]/g, '').trim() ||
                      ing.ingredientName,
                  )
                  const secondaryTarget = isAdditive
                    ? {
                        label: '查国标限量',
                        path: `/cross-hazard?tab=rules&subtab=additives&keyword=${additiveSearchKey}`,
                      }
                    : isAllergen
                      ? {
                          label: '致敏特征',
                          path: `/management?tab=ingredients&keyword=${encodedName}`,
                        }
                      : {
                          label: '成分详情',
                          path: `/management?tab=ingredients&keyword=${encodedName}`,
                        }

                  return (
                    <div
                      key={ing.ingredientId}
                      onClick={() =>
                        navigate(
                          `/dishes?ingredientId=${ing.ingredientId}&ingredientName=${encodedName}&status=1&domain=${domainQuery}`,
                        )
                      }
                      className="group cursor-pointer rounded-xl border border-border bg-background/70 px-3.5 py-2.5 transition hover:border-primary/50 hover:bg-card"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex min-w-0 items-center gap-2">
                          <span
                            className={cn(
                              'flex h-5 w-5 shrink-0 items-center justify-center rounded-md text-[11px] font-bold tabular-nums',
                              idx < 3
                                ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
                                : 'bg-muted text-muted-foreground',
                            )}
                          >
                            {idx + 1}
                          </span>
                          <span className="font-semibold text-foreground transition group-hover:text-primary">
                            {ing.ingredientName}
                          </span>
                          {Number(ing.hazardLevel) >= 2 && <Badge variant="danger">重点管控</Badge>}
                          {isAllergen && <Badge variant="warn">致敏原</Badge>}
                          {isAdditive && <Badge variant="ai">添加剂</Badge>}
                        </div>

                        <div className="flex shrink-0 items-center gap-2">
                          <span className="font-bold tabular-nums text-foreground">
                            关联 {ing.dishCount} 道菜
                          </span>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation()
                              navigate(secondaryTarget.path)
                            }}
                            className="inline-flex items-center gap-0.5 rounded-md border border-border bg-card px-2 py-0.5 text-[11px] font-medium text-muted-foreground transition hover:border-primary/50 hover:text-primary"
                          >
                            {secondaryTarget.label}
                            <ArrowUpRight className="h-3 w-3" />
                          </button>
                        </div>
                      </div>

                      <div className="mt-1.5 flex items-center justify-between gap-3">
                        <div className="text-[11px] text-muted-foreground">
                          {ing.category}
                          {Number(ing.rawUsageCount) > 0 ? ` · 生鲜冷食 ${ing.rawUsageCount} 道` : ''}
                          {' · '}
                          <span className="text-primary/80 group-hover:underline">点击查看关联菜品</span>
                        </div>
                        <div className="h-1.5 w-24 shrink-0 overflow-hidden rounded-full bg-muted">
                          <div
                            className="h-full rounded-full bg-amber-500/80"
                            style={{ width: `${Math.max(pct, 6)}%` }}
                          />
                        </div>
                      </div>
                    </div>
                  )
                })
              )}
            </CardContent>
          </Card>

          {/* Right 6 cols: Unified Stall Risk & Kitchen CCP Cockpit (Switches cleanly between 2 views) */}
          <Card className="lg:col-span-6">
            <CardHeader className="pb-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <CardTitle className="flex items-center gap-1.5 text-base">
                    {stallPanelTab === 'ccp' ? (
                      <ShieldAlert className="h-4 w-4 text-rose-500" />
                    ) : (
                      <Store className="h-4 w-4 text-[#6366F1]" />
                    )}
                    档口综合风险与后厨 CCP 画像
                  </CardTitle>
                  <CardDescription className="mt-0.5">
                    {stallPanelTab === 'risk'
                      ? `${scope} · 仅列有已核定记录的档口，按高危次数和待办数排序`
                      : '展示各档口毒素/冷链/组胺/含酒红线分布与巡检联调动态卫生分'}
                  </CardDescription>
                </div>

                <div className="inline-flex shrink-0 rounded-xl border border-border bg-muted/50 p-0.5 text-[11px]">
                  <button
                    type="button"
                    onClick={() => setStallPanelTab('risk')}
                    className={cn(
                      'rounded-lg px-2.5 py-1 font-medium transition whitespace-nowrap',
                      stallPanelTab === 'risk'
                        ? 'bg-card text-foreground shadow-sm'
                        : 'text-muted-foreground hover:text-foreground',
                    )}
                  >
                    巡检暴露排行
                  </button>
                  <button
                    type="button"
                    onClick={() => setStallPanelTab('ccp')}
                    className={cn(
                      'rounded-lg px-2.5 py-1 font-medium transition whitespace-nowrap',
                      stallPanelTab === 'ccp'
                        ? 'bg-card text-foreground shadow-sm'
                        : 'text-muted-foreground hover:text-foreground',
                    )}
                  >
                    后厨 CCP 红线
                  </button>
                </div>
              </div>
            </CardHeader>

            <CardContent className="space-y-2.5 text-xs">
              {stallPanelTab === 'risk' ? (
                rankings.length === 0 ? (
                  <div className="py-8 text-center text-muted-foreground">当前分区暂无已核定的{scope}记录</div>
                ) : (
                  rankings.slice(0, 6).map((st) => {
                    const hasOpen = Number(st.openOrderCount ?? 0) > 0
                    const stDomain = st.dataDomain || domainQuery
                    const inspectionTarget = `${ledger}&stallId=${st.stallId}${hasOpen ? '&status=OPEN' : ''}`
                    return (
                      <div
                        key={st.stallId}
                        onClick={() => navigate(inspectionTarget)}
                        className="group cursor-pointer rounded-xl border border-border bg-background/70 px-3.5 py-2.5 transition hover:border-primary/50 hover:bg-card"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex min-w-0 items-center gap-2">
                            <DomainTag domain={st.dataDomain} />
                            <span className="font-semibold text-foreground transition group-hover:text-primary">
                              {st.stallName}
                            </span>
                            {st.safetyGrade && <RiskBadge level={st.safetyGrade} />}
                          </div>
                          <div className="flex shrink-0 items-center gap-2 tabular-nums">
                            <span className="font-bold text-[#F97316]">均分 {st.avgRiskScore}</span>
                            <span className="text-[11px] text-muted-foreground">
                              ({st.totalInspections} 次抽检)
                            </span>
                          </div>
                        </div>

                        <div className="mt-1.5 flex flex-wrap items-center justify-between gap-2 text-[11px]">
                          <div className="flex flex-wrap items-center gap-2 whitespace-nowrap text-muted-foreground">
                            <span>
                              高危 <b className="text-foreground">{st.highHazardCount}</b> 次
                            </span>
                            <span>·</span>
                            <span className={hasOpen ? 'font-semibold text-[#F97316]' : ''}>
                              待闭环 {st.openOrderCount} 单
                            </span>
                          </div>

                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation()
                                navigate(`/dishes?stallId=${st.stallId}&status=1&domain=${stDomain}`)
                              }}
                              className="rounded-md border border-border bg-card px-2 py-0.5 font-medium text-muted-foreground transition hover:border-primary/50 hover:text-primary"
                            >
                              看在售菜品
                            </button>
                            <button
                            type="button"
                            aria-label={`${scope} · ${st.stallName} · ${hasOpen ? '查看待办' : '查巡检记录'}`}
                            onClick={(e) => { e.stopPropagation(); navigate(inspectionTarget) }}
                              className={cn(
                                'inline-flex items-center gap-0.5 rounded-md px-2 py-0.5 font-medium',
                                hasOpen
                                  ? 'bg-[#FFEDD5] text-[#9A3412] dark:bg-orange-950/60 dark:text-orange-300'
                                  : 'bg-muted/60 text-foreground',
                              )}
                            >
                              {hasOpen ? '查看待办' : '查巡检记录'}
                              <ArrowRight className="h-3 w-3" />
                            </button>
                          </div>
                        </div>
                      </div>
                    )
                  })
                )
              ) : (analytics.stallCcpExposure ?? []).length === 0 ? (
                <div className="py-8 text-center text-muted-foreground">暂无档口 CCP 红线统计</div>
              ) : (
                (analytics.stallCcpExposure ?? []).slice(0, 6).map((st) => {
                  const stDomain = st.dataDomain || domainQuery
                  const ccpSum =
                    Number(st.toxinDishes ?? 0) +
                    Number(st.coldChainDishes ?? 0) +
                    Number(st.amineBongkrekDishes ?? 0)
                  const dishTarget =
                    ccpSum > 0
                      ? `/dishes?stallId=${st.stallId}&clinicalTag=CCP_HAZARD&status=1&domain=${stDomain}`
                      : `/dishes?stallId=${st.stallId}&status=1&domain=${stDomain}`
                  return (
                    <div
                      key={st.stallId}
                      onClick={() => navigate(dishTarget)}
                      className="group cursor-pointer rounded-xl border border-border bg-background/70 px-3.5 py-2.5 transition hover:border-primary/50 hover:bg-card"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex min-w-0 items-center gap-2">
                          <DomainTag domain={st.dataDomain} />
                          <span className="font-semibold text-foreground transition group-hover:text-primary">
                            {st.stallName}
                          </span>
                          <RiskBadge level={st.safetyGrade} />
                        </div>
                        <div className="flex shrink-0 items-center gap-2 tabular-nums">
                          <span className="font-bold text-foreground">{st.hygieneScore ?? '--'} 分</span>
                          <span className="text-[11px] text-muted-foreground">
                            在售 {st.totalActiveDishes} 道
                          </span>
                        </div>
                      </div>

                      <div className="mt-1.5 flex flex-wrap items-center justify-between gap-2 text-[11px]">
                        <div className="flex flex-wrap items-center gap-1.5 text-muted-foreground">
                          <span>毒素 {st.toxinDishes}</span>
                          <span>·</span>
                          <span>冷链 {st.coldChainDishes}</span>
                          <span>·</span>
                          <span>组胺/米酵 {st.amineBongkrekDishes}</span>
                          <span>·</span>
                          <span>含酒 {st.alcoholDrugDishes}</span>
                        </div>

                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation()
                              navigate(`${ledger}&stallId=${st.stallId}`)
                            }}
                            className="rounded-md border border-border bg-card px-2 py-0.5 font-medium text-muted-foreground transition hover:border-primary/50 hover:text-primary"
                          >
                            档口巡检
                          </button>
                          <span className="inline-flex items-center gap-0.5 rounded-md bg-rose-500/10 px-2 py-0.5 font-medium text-rose-600 dark:text-rose-300">
                            {ccpSum > 0 ? '查 CCP 菜品' : '查在售菜品'}
                            <ArrowRight className="h-3 w-3" />
                          </span>
                        </div>
                      </div>
                    </div>
                  )
                })
              )}
            </CardContent>
          </Card>
        </div>
      )}

      {/* 5. Interactive Charts Row */}
      <section className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="font-semibold">巡检风险与整改进度</h2>
          <p className="mt-1 text-xs text-muted-foreground">
            {demo ? '模拟记录仅供查看，不计入正式统计、档口评分或人工复核。'
              : '风险分布和整改队列只统计正式巡检，模拟记录单独展示。'}
          </p>
        </div>
        <InspectionSourceSwitch demo={demo} onChange={setDemoChoice}
          formalCount={overviewStats?.totalInspections} demoCount={sample?.rectificationFunnel.totalInspections} />
      </section>
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        <Card className="min-w-0 lg:col-span-5">
          <CardHeader className="pb-2">
            <CardTitle className="flex flex-wrap items-center gap-2 text-base">
              AI 巡检风险分级分布 <Badge variant="outline">{scope}</Badge>
            </CardTitle>
            <CardDescription>选择风险等级，查看对应的巡检记录</CardDescription>
          </CardHeader>
          <CardContent>
            {!classified || unavailable ? (
              <div role="status" className="flex min-h-60 flex-col items-center justify-center gap-3 text-sm text-muted-foreground">
                {unavailable ?? `当前分区暂无已分级的${scope}记录`}
                {!unavailable && !demo && demoCount > 0 && (
                  <Button variant="outline" size="sm" onClick={() => setDemoChoice(true)}>查看模拟巡检</Button>
                )}
              </div>
            ) : <>
              <div className="relative">
                <EChartBox option={levelPieOption} height={166} onChartClick={params => {
                  const item = riskItems[Number(params.dataIndex)]
                  if (item?.value) navigate(`${ledger}&level=${item.levelKey}`)
                }} />
                <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center">
                  <strong className="text-xl tabular-nums">{classified.toLocaleString('zh-CN')}</strong>
                  <span className="text-xs text-muted-foreground">已分级</span>
                </div>
              </div>
              <div className="mt-1 grid grid-cols-2 gap-x-3 gap-y-1">
                {riskItems.map(item => (
                  <button type="button" key={item.levelKey} disabled={!item.value}
                    onClick={() => navigate(`${ledger}&level=${item.levelKey}`)}
                    className="flex items-center gap-2 rounded-lg px-2 py-1.5 text-xs hover:bg-muted disabled:opacity-60">
                    <span className="h-2 w-2 rounded-full" style={{ background: item.itemStyle.color }} />
                    {item.name}<strong className="ml-auto tabular-nums">{item.value.toLocaleString('zh-CN')}</strong>
                  </button>
                ))}
              </div>
            </>}
          </CardContent>
        </Card>

        <Card className="lg:col-span-7">
          <CardHeader className="pb-2">
            <CardTitle className="text-base">在营档口卫生信誉评分对比</CardTitle>
            <CardDescription>点击柱条查看该档口的{scope}记录。模拟巡检不影响评分。</CardDescription>
          </CardHeader>
          <CardContent>
            {topChartStalls.length === 0 ? (
              <p className="py-12 text-center text-sm text-muted-foreground">
                {directory.loading ? '正在加载档口…' : directory.error ? '档口目录暂不可用' : '当前分区暂无档口'}
              </p>
            ) : <EChartBox
              option={stallHygieneOption}
              height={240}
              onChartClick={(params) => {
                const idx = typeof params.dataIndex === 'number' ? params.dataIndex : -1
                const target = idx >= 0 ? topChartStalls[idx] : undefined
                if (target?.id) {
                  navigate(
                    `${ledger}&stallId=${target.id}`,
                  )
                }
              }}
            />}
          </CardContent>
        </Card>
      </div>

      {/* 6. Unified Rectification Funnel + High-Priority Pending Queue */}
      <Card>
        <CardHeader className="pb-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <CardTitle className="flex flex-wrap items-center gap-2 text-base">
                整改闭环漏斗与高优先待办队列 <Badge variant="outline">{demo ? '模拟 · 只读' : scope}</Badge>
              </CardTitle>
              <CardDescription className="mt-0.5">
                {demo ? '点击状态查看对应模拟记录。队列按风险分从高到低展示前 5 条待办。'
                  : '选择工单状态或待办记录，查看对应的正式巡检台账。'}
              </CardDescription>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {funnel && (
                <Badge variant={demo ? 'outline' : 'safe'}>
                  <ShieldCheck className="h-3 w-3" />
                  {funnel.closureRate == null
                    ? '暂无整改工单'
                    : `${demo ? '模拟' : ''}闭环率 ${formatPercent(funnel.closureRate, 1)} · ${funnel.rectifiedCount}/${openOrders + funnel.rectifiedCount}`}
                </Badge>
              )}
              {analytics && !demo && isStaffOrAdmin && (
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() =>
                    navigate(`/inspections?tab=review&reviewStatus=UNREVIEWED&domain=${domainQuery}`)
                  }
                >
                  AI 复核队列 ({analytics.feedbackStats.uncertainQueueCount})
                </Button>
              )}
              {openOrders > 0 && (
                <Button variant="outline" size="sm" onClick={() => navigate(`${ledger}&status=OPEN`)}>
                  查看 {openOrders} 条待办
                </Button>
              )}
              <Button variant="outline" size="sm" onClick={() => navigate(ledger)}>
                全部{scope}
              </Button>
            </div>
          </div>
        </CardHeader>

        <CardContent className="space-y-4">
          {analytics && funnel && (
            <div className="grid grid-cols-2 gap-2.5 text-xs lg:grid-cols-6">
              {[
                {
                  status: 'REVIEW_REQUIRED',
                  label: '待人工核验',
                  count: funnel.reviewRequiredCount ?? 0,
                  cls: 'text-amber-600 dark:text-amber-400',
                },
                {
                  status: 'PENDING',
                  label: '待商户整改',
                  count: funnel.pendingCount,
                  cls: 'text-[#F97316]',
                },
                {
                  status: 'SUBMITTED',
                  label: '待监管复核',
                  count: funnel.submittedCount,
                  cls: 'text-[#6366F1]',
                },
                {
                  status: 'RECTIFIED',
                  label: '已复核销号',
                  count: funnel.rectifiedCount,
                  cls: 'text-[#059669]',
                },
                {
                  status: 'REJECTED',
                  label: '驳回重改',
                  count: funnel.rejectedCount,
                  cls: 'text-[#EF4444]',
                },
                ...(demo ? [{
                  status: 'DISMISSED', label: '无需整改', count: funnel.dismissedCount, cls: 'text-muted-foreground',
                }] : []),
              ].map((st) => (
                <button
                  key={st.status}
                  type="button"
                  onClick={() => navigate(`${ledger}&status=${st.status}`)}
                  className="group rounded-xl border border-border bg-muted/20 p-3 text-left transition hover:border-primary/50 hover:bg-card"
                >
                  <div className="flex items-center justify-between text-muted-foreground">
                    <span>{st.label}</span>
                    <ArrowUpRight className="h-3 w-3 opacity-0 transition group-hover:opacity-100" />
                  </div>
                  <div className={cn('mt-1 text-xl font-bold tabular-nums', st.cls)}>
                    {st.count}
                  </div>
                </button>
              ))}

              {!demo && <button
                type="button"
                disabled={!isStaffOrAdmin}
                title="同一工单按最新复核计一次，仅统计能核对模型版本与原判的记录"
                onClick={() => navigate(`/inspections?tab=review&domain=${domainQuery}`)}
                className="col-span-2 rounded-xl border border-[#C7D2FE] bg-[#EEF2FF]/60 p-3 text-left transition hover:border-[#6366F1] dark:border-indigo-900 dark:bg-indigo-950/30 lg:col-span-1"
              >
                <div className="text-muted-foreground">模型与人工复核一致率</div>
                <div className="mt-1 text-xl font-bold tabular-nums text-[#4338CA] dark:text-indigo-300">
                  {analytics.feedbackStats.modelAgreementRate == null
                    ? '暂无可比样本'
                    : formatPercent(analytics.feedbackStats.modelAgreementRate, 1)}
                </div>
                <div className="mt-0.5 text-[10px] text-muted-foreground">
                  一致 {analytics.feedbackStats.modelAgreementCount}/{analytics.feedbackStats.modelReviewedCount} ·
                  规则 {analytics.feedbackStats.ruleReviewedCount} · 依据不足 {analytics.feedbackStats.unverifiedReviewedCount}
                </div>
              </button>}
            </div>
          )}

          {recentPending.length === 0 ? (
            <div className="rounded-xl bg-muted/50 py-8 text-center text-xs text-muted-foreground">
              {unavailable ?? `当前分区暂无${scope}待办`}
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[760px] text-left text-sm">
                <thead className="border-b border-border text-xs text-muted-foreground">
                  <tr>
                    <th className="whitespace-nowrap py-2.5 pr-4 font-medium">菜品 / 档口</th>
                    <th className="whitespace-nowrap py-2.5 pr-3 font-medium">当前等级</th>
                    <th className="whitespace-nowrap py-2.5 pr-3 font-medium">风险分</th>
                    <th className="whitespace-nowrap py-2.5 pr-4 font-medium">处理状态</th>
                    <th className="whitespace-nowrap py-2.5 pr-3 font-medium">建档时间</th>
                    <th className="whitespace-nowrap py-2.5 text-right font-medium">操作</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border text-xs">
                  {recentPending.slice(0, 5).map((item) => {
                    const rowDomain = item.dataDomain ?? item.stallDomain ?? domainQuery
                    const rowStatus = item.inspectionStatus || 'PENDING'
                    const rowTarget = `${ledger}&inspectionId=${item.inspectionId}`
                    return (
                      <tr
                        key={item.inspectionId}
                        onClick={() => navigate(rowTarget)}
                        className="cursor-pointer transition hover:bg-muted/40"
                      >
                        <td className="min-w-[210px] py-2.5 pr-4">
                          <div className="flex items-center gap-1.5 whitespace-nowrap font-semibold text-foreground">
                            <DomainTag domain={item.dataDomain ?? item.stallDomain} />
                            <span>{item.dishName || `菜品 #${item.dishId}`}</span>
                          </div>
                          <div className="mt-0.5 max-w-[260px] truncate text-muted-foreground">
                            {item.canteenName} · {item.stallName}
                          </div>
                        </td>
                        <td className="whitespace-nowrap py-2.5 pr-3">
                          <RiskBadge level={item.mlPredictedLevel} />
                        </td>
                        <td className="whitespace-nowrap py-2.5 pr-3 font-semibold tabular-nums">
                          {item.compositeRiskScore ?? '--'}
                        </td>
                        <td className="py-2.5 pr-4">
                          <RiskBadge level={rowStatus} />
                        </td>
                        <td className="whitespace-nowrap py-2.5 pr-3 tabular-nums text-muted-foreground">
                          {formatDateTime(item.createTime)}
                        </td>
                        <td className="whitespace-nowrap py-2.5 text-right">
                          <div className="inline-flex items-center gap-1.5">
                            {!demo && <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation()
                                navigate(`/cross-hazard?dishId=${item.dishId}&domain=${rowDomain}`)
                              }}
                              className="rounded-md border border-border bg-card px-2 py-1 text-[11px] font-medium text-muted-foreground transition hover:border-[#6366F1] hover:text-[#6366F1]"
                            >
                              复检
                            </button>}
                            <button type="button" onClick={event => { event.stopPropagation(); navigate(rowTarget) }}
                              className="inline-flex items-center gap-0.5 rounded-md bg-primary/10 px-2 py-1 text-[11px] font-medium text-primary">
                              {demo || !isStaffOrAdmin ? '查看' : rowStatus === 'SUBMITTED' ? '复核' : '处置'}
                              <ArrowRight className="h-3 w-3" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>

      <EngineBenchmarkDialog
        key={domainQuery}
        initialDomain={domainFilter || 'CN'}
        open={benchmarkOpen}
        onOpenChange={setBenchmarkOpen}
        metrics={metrics}
        health={dlHealth}
      />
    </div>
  )
}
