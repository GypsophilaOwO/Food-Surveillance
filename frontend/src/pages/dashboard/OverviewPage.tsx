import { useEffect, useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import {
  AlertTriangle,
  ArrowRight,
  BrainCircuit,
  ClipboardCheck,
  FileBarChart2,
  FlaskConical,
  HeartPulse,
  Megaphone,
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
import { formatDateTime, formatPercent } from '@/lib/utils'
import type {
  AiBusinessAnalyticsVO,
  CanteenStall,
  DlHealthStatus,
  EarlyWarningBulletin,
  ModelMetricsVO,
  OverviewStatsVO,
} from '@/types'

const POLICY_MODE_LABELS: Record<string, string> = {
  CAMPUS_STRICT: '校园严管模式',
  BALANCED: '日常均衡模式',
  RELAXED_PILOT: '低打扰试运行',
  CUSTOM: '自定义风控策略',
}

export function OverviewPage() {
  const navigate = useNavigate()
  const [domainFilter, setDomainFilter] = useState<DataDomainFilter>('')
  const [stalls, setStalls] = useState<CanteenStall[]>([])
  const [bulletins, setBulletins] = useState<EarlyWarningBulletin[]>([])
  const [overviewStats, setOverviewStats] = useState<OverviewStatsVO | null>(null)
  const [metrics, setMetrics] = useState<ModelMetricsVO | null>(null)
  const [dlHealth, setDlHealth] = useState<DlHealthStatus | null>(null)
  const [analytics, setAnalytics] = useState<AiBusinessAnalyticsVO | null>(null)
  const [benchmarkOpen, setBenchmarkOpen] = useState(false)
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    setLoading(true)
    Promise.allSettled([
      stallApi.list(domainFilter || undefined),
      bulletinApi.getActive(),
      mlInspectionApi.getOverviewStats(domainFilter || undefined),
      mlInspectionApi.getModelMetrics(),
      mlInspectionApi.getDlHealth(),
      aiGovernanceApi.getAnalytics(domainFilter || undefined),
    ])
      .then(([sRes, bRes, oRes, mRes, hRes, aRes]) => {
        if (sRes.status === 'fulfilled') setStalls(sRes.value)
        if (bRes.status === 'fulfilled') setBulletins(bRes.value)
        if (oRes.status === 'fulfilled') setOverviewStats(oRes.value)
        if (mRes.status === 'fulfilled') setMetrics(mRes.value)
        if (hRes.status === 'fulfilled') setDlHealth(hRes.value)
        if (aRes.status === 'fulfilled') setAnalytics(aRes.value)
      })
      .finally(() => setLoading(false))
  }, [domainFilter])

  const totalStalls = overviewStats?.totalStalls ?? stalls.length
  const excellentStalls =
    overviewStats?.excellentStalls ?? stalls.filter((s) => s.safetyGrade === 'A').length
  const totalDishes = overviewStats?.totalDishes ?? 0
  const totalInspections = overviewStats?.totalInspections ?? 0
  const pendingCount = overviewStats?.pendingInspections ?? 0
  const recentPending = overviewStats?.recentPending ?? []

  const urgentBulletin = useMemo(() => {
    const order: Record<string, number> = { URGENT: 3, WARNING: 2, INFO: 1 }
    return [...bulletins].sort((a, b) => (order[b.level] ?? 0) - (order[a.level] ?? 0))[0]
  }, [bulletins])

  const levelPieOption = useMemo<EChartsCoreOption>(() => {
    const dist = overviewStats?.levelDistribution ?? {}
    const counts = {
      SAFE: Number(dist.SAFE ?? 0),
      LOW_RISK: Number(dist.LOW_RISK ?? 0),
      MEDIUM_RISK: Number(dist.MEDIUM_RISK ?? 0),
      HIGH_HAZARD: Number(dist.HIGH_HAZARD ?? 0),
    }

    return {
      tooltip: { trigger: 'item', formatter: '{b}: {c} 条 ({d}%)' },
      legend: { bottom: 0, itemGap: 10, textStyle: { fontSize: 11 } },
      series: [
        {
          type: 'pie',
          radius: ['42%', '66%'],
          center: ['50%', '39%'],
          itemStyle: { borderRadius: 6 },
          label: { show: false },
          data: [
            { value: counts.SAFE, name: '安全 (SAFE)', itemStyle: { color: '#10B981' } },
            { value: counts.LOW_RISK, name: '低关注', itemStyle: { color: '#F59E0B' } },
            { value: counts.MEDIUM_RISK, name: '中隐患', itemStyle: { color: '#F97316' } },
            { value: counts.HIGH_HAZARD, name: '高危', itemStyle: { color: '#EF4444' } },
          ],
        },
      ],
    }
  }, [overviewStats?.levelDistribution])

  const stallHygieneOption = useMemo<EChartsCoreOption>(() => {
    const seen = new Set<string>()
    const topStalls = stalls
      .filter((s) => {
        if (!s.stallName || seen.has(s.stallName)) return false
        seen.add(s.stallName)
        return true
      })
      .slice(0, 8)
    return {
      tooltip: { trigger: 'axis' },
      grid: { top: 18, right: 16, bottom: 54, left: 46, containLabel: true },
      xAxis: {
        type: 'category',
        data: topStalls.map((s) => s.stallName),
        axisLabel: {
          fontSize: 11,
          interval: 0,
          rotate: topStalls.length > 4 ? 18 : 0,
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
              Number(params.value) >= 92 ? '#059669' : '#F59E0B',
          },
          data: topStalls.map((s) => Number(s.hygieneScore ?? 90)),
        },
      ],
    }
  }, [stalls])

  return (
    <div className="space-y-6">
      {/* Dual-Domain View Isolation Bar + Active AI Governance Policy Strip */}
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
              title="点击前往后台调整全站 AI 预警分数线与风控策略"
            >
              <SlidersHorizontal className="h-3.5 w-3.5 text-primary" />
              <span>
                当前策略：{POLICY_MODE_LABELS[analytics.activePolicy.policyMode] || analytics.activePolicy.policyMode}
              </span>
              <span className="text-muted-foreground">
                (建档 &ge;{analytics.activePolicy.pendingOrderThreshold}分 · 通告 &ge;{analytics.activePolicy.autoBulletinThreshold}分)
              </span>
            </button>
          )}
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => setBenchmarkOpen(true)}
          >
            <FileBarChart2 className="h-3.5 w-3.5 text-[#6366F1]" />
            引擎精度与国标盲测报告
          </Button>
        </div>
      </div>

      {/* Urgent Global Bulletin Banner */}
      {urgentBulletin && (
        <div className="flex flex-col gap-3 rounded-2xl border border-[#FDE68A] bg-[#FFFBEB] p-4 dark:border-amber-800 dark:bg-amber-950/40 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-start gap-3">
            <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-amber-500/15 text-amber-700 dark:text-amber-300">
              <Megaphone className="h-4 w-4" />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <RiskBadge level={urgentBulletin.level} />
                <span className="text-sm font-semibold text-foreground">
                  {urgentBulletin.title}
                </span>
              </div>
              <p className="mt-1 line-clamp-2 text-xs text-muted-foreground">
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
            全部通告 ({bulletins.length})
          </Button>
        </div>
      )}

      {/* 4 KPI Cards (Nutrigo soft card feel + emerald/indigo indicators) */}
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Card>
          <CardHeader className="flex flex-row items-center justify-between pb-2">
            <CardDescription>纳管餐饮档口</CardDescription>
            <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-secondary text-secondary-foreground">
              <Store className="h-4 w-4" />
            </div>
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold tabular-nums">{loading ? '--' : totalStalls}</div>
            <p className="mt-1 text-xs text-muted-foreground">
              A 级优秀 {excellentStalls} 家
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="flex flex-row items-center justify-between pb-2">
            <CardDescription>配方溯源菜品</CardDescription>
            <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-secondary text-secondary-foreground">
              <UtensilsCrossed className="h-4 w-4" />
            </div>
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold tabular-nums">{loading ? '--' : totalDishes}</div>
            <p className="mt-1 text-xs text-muted-foreground">支持菜品原料与添加剂逐项追溯</p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="flex flex-row items-center justify-between pb-2">
            <CardDescription>待整改巡检隐患</CardDescription>
            <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-[#FFEDD5] text-[#9A3412]">
              <AlertTriangle className="h-4 w-4" />
            </div>
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold tabular-nums text-[#F97316]">
              {loading ? '--' : pendingCount}
            </div>
            <p className="mt-1 text-xs text-muted-foreground">
              累计巡检台账 {totalInspections} 条
            </p>
          </CardContent>
        </Card>

        <Card
          className="cursor-pointer transition hover:border-[#6366F1]/60"
          onClick={() => setBenchmarkOpen(true)}
          title="点击打开 AI 风险引擎精度验证与国标盲测报告"
        >
          <CardHeader className="flex flex-row items-center justify-between pb-2">
            <CardDescription>AI 引擎准确度与人机采纳</CardDescription>
            <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-[#EEF2FF] text-[#4338CA]">
              <BrainCircuit className="h-4 w-4" />
            </div>
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold tabular-nums text-[#6366F1]">
              {metrics?.accuracy ? formatPercent(metrics.accuracy, 2) : '--'}
            </div>
            <p className="mt-1 truncate text-xs text-muted-foreground">
              人工复核采纳率{' '}
              {analytics?.feedbackStats
                ? formatPercent(analytics.feedbackStats.acceptanceRate, 1)
                : '--'}{' '}
              · 点击查看基准报告
            </p>
          </CardContent>
        </Card>
      </div>

      {/* Quick Workspace Launchpad */}
      <div className="grid gap-4 md:grid-cols-3">
        <Card className="transition hover:border-primary/50">
          <CardHeader>
            <div className="flex items-center justify-between">
              <Badge variant="safe">膳食安全守护</Badge>
              <HeartPulse className="h-5 w-5 text-primary" />
            </div>
            <CardTitle className="pt-2">个人健康档案与点餐预警</CardTitle>
            <CardDescription>
              匹配致敏原、高嘌呤/痛风与低糖禁忌，计算 0–100 餐盘安全分
            </CardDescription>
          </CardHeader>
          <CardContent>
            <Button className="w-full" onClick={() => navigate('/personal-warning')}>
              立即测评今日餐盘
              <ArrowRight className="h-4 w-4" />
            </Button>
          </CardContent>
        </Card>

        <Card className="transition hover:border-[#6366F1]/50">
          <CardHeader>
            <div className="flex items-center justify-between">
              <Badge variant="ai">AI 智能检测</Badge>
              <FlaskConical className="h-5 w-5 text-[#6366F1]" />
            </div>
            <CardTitle className="pt-2">存放变质与配伍冲突评估</CardTitle>
            <CardDescription>
              调节温度与存放时长，预判食物变质风险与同餐搭配禁忌
            </CardDescription>
          </CardHeader>
          <CardContent>
            <Button variant="ai" className="w-full" onClick={() => navigate('/cross-hazard')}>
              打开检测工作台
              <ArrowRight className="h-4 w-4" />
            </Button>
          </CardContent>
        </Card>

        <Card className="transition hover:border-primary/50">
          <CardHeader>
            <div className="flex items-center justify-between">
              <Badge variant="warn">监管巡检闭环</Badge>
              <ClipboardCheck className="h-5 w-5 text-[#F97316]" />
            </div>
            <CardTitle className="pt-2">档口现场违规 AI 研判</CardTitle>
            <CardDescription>
              智能识别现场巡检描述中的卫生隐患，并跟踪完成整改闭环
            </CardDescription>
          </CardHeader>
          <CardContent>
            <Button variant="outline" className="w-full" onClick={() => navigate('/inspections')}>
              处理待整改工单 ({pendingCount})
              <ArrowRight className="h-4 w-4" />
            </Button>
          </CardContent>
        </Card>
      </div>

      {/* Charts Row */}
      <div className="grid gap-6 lg:grid-cols-5">
        <Card className="lg:col-span-2">
          <CardHeader>
            <CardTitle>AI 巡检风险分级分布</CardTitle>
            <CardDescription>实时统计历史与自动建档的巡检定级占比</CardDescription>
          </CardHeader>
          <CardContent>
            <EChartBox option={levelPieOption} height={260} />
          </CardContent>
        </Card>

        <Card className="lg:col-span-3">
          <CardHeader>
            <CardTitle>在营档口卫生信誉评分对比</CardTitle>
            <CardDescription>92 分及以上标注为翡翠优良档口，便于重点巡查追踪</CardDescription>
          </CardHeader>
          <CardContent>
            <EChartBox option={stallHygieneOption} height={260} />
          </CardContent>
        </Card>
      </div>

      {/* Real-Time Campus Risk Governance Analytics (Replaces Standalone Academic Lab) */}
      {analytics && (
        <div className="grid gap-6 lg:grid-cols-12">
          <Card className="lg:col-span-4">
            <CardHeader className="pb-3">
              <div className="flex items-center justify-between">
                <CardTitle className="text-base">在售菜单高发风险因子 TOP 榜</CardTitle>
                <Badge variant="warn">配方溯源统计</Badge>
              </div>
              <CardDescription>
                统计全校在售菜品中关联频次最高的致敏原、高嘌呤及限用添加剂
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-2 text-xs">
              {analytics.topRiskIngredients.length === 0 ? (
                <div className="py-6 text-center text-muted-foreground">暂无高发风险配料统计</div>
              ) : (
                analytics.topRiskIngredients.slice(0, 6).map((ing) => (
                  <div
                    key={ing.ingredientId}
                    onClick={() => navigate(`/dishes`)}
                    className="flex cursor-pointer items-center justify-between rounded-xl border border-border bg-background px-3 py-2 transition hover:border-primary/40"
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5 font-semibold text-foreground">
                        <span className="truncate">{ing.ingredientName}</span>
                        {Number(ing.hazardLevel) >= 2 && <Badge variant="danger">重点管控</Badge>}
                        {Number(ing.commonAllergen) === 1 && <Badge variant="warn">致敏原</Badge>}
                      </div>
                      <div className="text-[11px] text-muted-foreground">
                        {ing.category}
                        {Number(ing.rawUsageCount) > 0 ? ` · 生鲜冷食 ${ing.rawUsageCount} 道` : ''}
                      </div>
                    </div>
                    <span className="shrink-0 font-bold tabular-nums text-foreground">
                      关联 {ing.dishCount} 道菜
                    </span>
                  </div>
                ))
              )}
            </CardContent>
          </Card>

          <Card className="lg:col-span-4">
            <CardHeader className="pb-3">
              <div className="flex items-center justify-between">
                <CardTitle className="text-base">档口风险暴露与待办积压排行</CardTitle>
                <Badge variant="ai">巡检精准画像</Badge>
              </div>
              <CardDescription>
                综合高危检出次数、未销号工单与历史风险均分锁定重点督查窗口
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-2 text-xs">
              {analytics.stallRiskRanking.slice(0, 6).map((st) => (
                <div
                  key={st.stallId}
                  onClick={() => navigate('/inspections')}
                  className="flex cursor-pointer items-center justify-between rounded-xl border border-border bg-background px-3 py-2 transition hover:border-primary/40"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5 font-semibold text-foreground">
                      <DomainTag domain={st.dataDomain} />
                      <span className="truncate">{st.stallName}</span>
                    </div>
                    <div className="text-[11px] text-muted-foreground">
                      高危 {st.highHazardCount} 次 · 待闭环 {st.openOrderCount} 单
                    </div>
                  </div>
                  <div className="shrink-0 text-right">
                    <div className="font-bold tabular-nums text-[#F97316]">
                      均分 {st.avgRiskScore}
                    </div>
                    <div className="text-[10px] text-muted-foreground">
                      共 {st.totalInspections} 次抽检
                    </div>
                  </div>
                </div>
              ))}
            </CardContent>
          </Card>

          <Card className="lg:col-span-4">
            <CardHeader className="pb-3">
              <div className="flex items-center justify-between">
                <CardTitle className="text-base">整改闭环漏斗与 AI 复核质量</CardTitle>
                <Badge variant="safe">
                  <ShieldCheck className="h-3 w-3" />
                  闭环率 {formatPercent(analytics.rectificationFunnel.closureRate, 1)}
                </Badge>
              </div>
              <CardDescription>
                跟踪四态工单流转效率与监管员对 AI 预警结论的现场核验采纳率
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-3 text-xs">
              <div className="grid grid-cols-2 gap-2">
                <div className="rounded-xl border border-border bg-muted/20 p-2.5">
                  <div className="text-muted-foreground">待商户整改 (PENDING)</div>
                  <div className="mt-0.5 text-lg font-bold tabular-nums text-[#F97316]">
                    {analytics.rectificationFunnel.pendingCount}
                  </div>
                </div>
                <div className="rounded-xl border border-border bg-muted/20 p-2.5">
                  <div className="text-muted-foreground">待监管复核 (SUBMITTED)</div>
                  <div className="mt-0.5 text-lg font-bold tabular-nums text-[#6366F1]">
                    {analytics.rectificationFunnel.submittedCount}
                  </div>
                </div>
                <div className="rounded-xl border border-border bg-muted/20 p-2.5">
                  <div className="text-muted-foreground">已复核销号 (RECTIFIED)</div>
                  <div className="mt-0.5 text-lg font-bold tabular-nums text-[#059669]">
                    {analytics.rectificationFunnel.rectifiedCount}
                  </div>
                </div>
                <div className="rounded-xl border border-border bg-muted/20 p-2.5">
                  <div className="text-muted-foreground">驳回重改 (REJECTED)</div>
                  <div className="mt-0.5 text-lg font-bold tabular-nums text-[#EF4444]">
                    {analytics.rectificationFunnel.rejectedCount}
                  </div>
                </div>
              </div>

              <div className="rounded-xl border border-[#C7D2FE] bg-[#EEF2FF]/60 p-3 dark:border-indigo-900 dark:bg-indigo-950/30">
                <div className="flex items-center justify-between font-semibold text-foreground">
                  <span>AI 人机协同核验采纳率</span>
                  <span className="text-[#4338CA] dark:text-indigo-300">
                    {formatPercent(analytics.feedbackStats.acceptanceRate, 1)} ({analytics.feedbackStats.accurateCount}/{analytics.feedbackStats.totalReviewed})
                  </span>
                </div>
                <div className="mt-1 flex items-center justify-between text-[11px] text-muted-foreground">
                  <span>
                    误报纠偏 {analytics.feedbackStats.falsePositiveCount} 条 · 待核验队列 {analytics.feedbackStats.uncertainQueueCount} 条
                  </span>
                  <button
                    type="button"
                    onClick={() => navigate('/inspections?tab=review')}
                    className="font-semibold text-[#4338CA] hover:underline dark:text-indigo-300"
                  >
                    前往复核 &rarr;
                  </button>
                </div>
              </div>
            </CardContent>
          </Card>
        </div>
      )}

      {/* Clinical Risk Tags & Stall Kitchen CCP Redline Cockpit Row */}
      {analytics && (analytics.clinicalTagExposure || (analytics.stallCcpExposure?.length ?? 0) > 0) && (
        <div className="grid gap-6 lg:grid-cols-12">
          <Card className="lg:col-span-6">
            <CardHeader className="pb-3">
              <div className="flex items-center justify-between gap-2">
                <CardTitle className="flex items-center gap-1.5 text-base">
                  <HeartPulse className="h-4 w-4 text-primary" />
                  在售菜单临床与药食风险标签分布
                </CardTitle>
                <Badge variant="outline">222 成分特征库联动</Badge>
              </div>
              <CardDescription>
                统计全库在售菜品中涉及高钠、高嘌呤、含酒精/料酒、富钾及 GB 7718 八大类致敏原的菜品覆盖数
              </CardDescription>
            </CardHeader>
            <CardContent>
              <div className="grid grid-cols-2 gap-2.5 text-xs sm:grid-cols-4">
                {[
                  { label: '高钠控盐关注', count: analytics.clinicalTagExposure?.highSodiumDishes ?? 0, hint: '高血压/限钠', cls: 'text-[#F97316]' },
                  { label: '高嘌呤痛风', count: analytics.clinicalTagExposure?.highPurineDishes ?? 0, hint: '痛风/高尿酸', cls: 'text-rose-600 dark:text-rose-400' },
                  { label: '含酒/料酒双硫仑', count: analytics.clinicalTagExposure?.alcoholDishes ?? 0, hint: '头孢类严忌', cls: 'text-red-600 dark:text-red-400' },
                  { label: '富钾降压药关注', count: analytics.clinicalTagExposure?.highPotassiumDishes ?? 0, hint: '普利/沙坦类', cls: 'text-indigo-600 dark:text-indigo-300' },
                  { label: '高糖 / 高GI', count: analytics.clinicalTagExposure?.highSugarDishes ?? 0, hint: '控糖/糖尿病', cls: 'text-amber-600 dark:text-amber-300' },
                  { label: '含维生素K', count: analytics.clinicalTagExposure?.vitaminKDishes ?? 0, hint: '华法林平稳摄入', cls: 'text-emerald-600 dark:text-emerald-300' },
                  { label: '后厨 CCP 高危', count: analytics.clinicalTagExposure?.ccpHazardDishes ?? 0, hint: '毒素/冷链/组胺', cls: 'text-rose-600 dark:text-rose-400' },
                  { label: 'GB 7718 致敏原', count: analytics.clinicalTagExposure?.gbAllergenDishes ?? 0, hint: 'A01~A08 强制类', cls: 'text-[#6366F1]' },
                ].map((item) => (
                  <div
                    key={item.label}
                    onClick={() => navigate('/management?tab=ingredients')}
                    className="cursor-pointer rounded-xl border border-border bg-background/70 p-2.5 transition hover:border-primary/50"
                  >
                    <div className="truncate font-medium text-foreground">{item.label}</div>
                    <div className={`mt-1 text-lg font-bold tabular-nums ${item.cls}`}>
                      {item.count}
                      <span className="ml-0.5 text-[10px] font-normal text-muted-foreground">道</span>
                    </div>
                    <div className="mt-0.5 truncate text-[10px] text-muted-foreground">{item.hint}</div>
                  </div>
                ))}
              </div>
            </CardContent>
          </Card>

          <Card className="lg:col-span-6">
            <CardHeader className="pb-3">
              <div className="flex items-center justify-between gap-2">
                <CardTitle className="flex items-center gap-1.5 text-base">
                  <ShieldAlert className="h-4 w-4 text-rose-500" />
                  各档口后厨 CCP 红线与动态卫生评分
                </CardTitle>
                <Badge variant="safe">巡检整改自动联调</Badge>
              </div>
              <CardDescription>
                高危待整改工单自动扣减档口卫生分，复核销号后自动回分并实时刷新 A/B/C 评级
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-2 text-xs">
              {(analytics.stallCcpExposure ?? []).length === 0 ? (
                <div className="py-6 text-center text-muted-foreground">暂无档口 CCP 红线统计</div>
              ) : (
                (analytics.stallCcpExposure ?? []).slice(0, 5).map((st) => (
                  <div
                    key={st.stallId}
                    onClick={() => navigate('/dishes')}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border bg-background px-3 py-2 transition hover:border-primary/40 cursor-pointer"
                  >
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5 font-semibold text-foreground">
                        <DomainTag domain={st.dataDomain} />
                        <span className="truncate">{st.stallName}</span>
                        <RiskBadge level={st.safetyGrade} />
                      </div>
                      <div className="mt-1 flex flex-wrap gap-1.5 text-[10px] text-muted-foreground">
                        <span>天然毒素 {st.toxinDishes} 道</span>
                        <span>·</span>
                        <span>生鲜冷链 {st.coldChainDishes} 道</span>
                        <span>·</span>
                        <span>组胺/米酵 {st.amineBongkrekDishes} 道</span>
                        <span>·</span>
                        <span>含酒药食 {st.alcoholDrugDishes} 道</span>
                      </div>
                    </div>
                    <div className="shrink-0 text-right">
                      <div className="font-bold tabular-nums text-foreground">
                        {st.hygieneScore ?? '--'} 分
                      </div>
                      <div className="text-[10px] text-muted-foreground">
                        在售 {st.totalActiveDishes} 道
                      </div>
                    </div>
                  </div>
                ))
              )}
            </CardContent>
          </Card>
        </div>
      )}

      {/* Pending Inspections Quick Table */}
      <Card>
        <CardHeader className="flex flex-row items-center justify-between">
          <div>
            <CardTitle>高优先待整改隐患队列</CardTitle>
            <CardDescription>最新检出的中/高危状态记录，点击进入整改闭环流程</CardDescription>
          </div>
          <Button variant="outline" size="sm" onClick={() => navigate('/inspections')}>
            查看全部台账
          </Button>
        </CardHeader>
        <CardContent>
          {recentPending.length === 0 ? (
            <div className="rounded-xl bg-muted/50 py-8 text-center text-xs text-muted-foreground">
              当前暂无待整改隐患记录，各窗口运行平稳
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="border-b border-border text-xs text-muted-foreground">
                  <tr>
                    <th className="whitespace-nowrap py-2.5 pr-4 font-medium">菜品 / 档口</th>
                    <th className="whitespace-nowrap py-2.5 pr-4 font-medium">AI 定级</th>
                    <th className="whitespace-nowrap py-2.5 pr-4 font-medium">风险分</th>
                    <th className="whitespace-nowrap py-2.5 pr-4 font-medium">处理说明</th>
                    <th className="whitespace-nowrap py-2.5 font-medium">建档时间</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border text-xs">
                  {recentPending.slice(0, 6).map((item) => (
                    <tr key={item.inspectionId} className="hover:bg-muted/40">
                      <td className="py-3 pr-4">
                        <div className="flex items-center gap-1.5 font-semibold text-foreground">
                          <DomainTag domain={item.dataDomain ?? item.stallDomain} />
                          <span>{item.dishName || `菜品 #${item.dishId}`}</span>
                        </div>
                        <div className="text-muted-foreground">
                          {item.canteenName} · {item.stallName}
                        </div>
                      </td>
                      <td className="py-3 pr-4">
                        <RiskBadge level={item.mlPredictedLevel} />
                      </td>
                      <td className="py-3 pr-4 tabular-nums font-semibold">
                        {item.compositeRiskScore ?? '--'}
                      </td>
                      <td className="max-w-xs py-3 pr-4 truncate text-muted-foreground">
                        {item.rectificationRemark || '--'}
                      </td>
                      <td className="py-3 tabular-nums text-muted-foreground">
                        {formatDateTime(item.createTime)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>

      <EngineBenchmarkDialog
        open={benchmarkOpen}
        onOpenChange={setBenchmarkOpen}
        metrics={metrics}
        health={dlHealth}
      />
    </div>
  )
}
