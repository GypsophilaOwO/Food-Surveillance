import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { useSearchParams } from 'react-router-dom'
import {
  CheckCircle2,
  ClipboardCheck,
  Flame,
  Play,
  Plus,
  Printer,
  Radar,
  Search,
  ShieldCheck,
  Sparkles,
  UserCheck,
  Wrench,
} from 'lucide-react'
import { aiGovernanceApi, dishApi, mlInspectionApi, stallApi } from '@/api'
import { ProbabilityBars } from '@/components/charts/ProbabilityBars'
import { RiskGaugeChart } from '@/components/charts/RiskGaugeChart'
import { TokenAttentionHighlighter } from '@/components/charts/TokenAttentionHighlighter'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { DomainFilterBar, DomainTag, type DataDomainFilter } from '@/components/ui/domain-switcher'
import { Input } from '@/components/ui/input'
import { ModelInfoTip } from '@/components/ui/model-info-tip'
import { PaginationBar } from '@/components/ui/pagination'
import { RiskBadge } from '@/components/ui/risk-badge'
import { Select } from '@/components/ui/select'
import { Slider } from '@/components/ui/slider'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Textarea } from '@/components/ui/textarea'
import { useAuth } from '@/context/AuthContext'
import { notify } from '@/lib/notify'
import { formatDateTime } from '@/lib/utils'
import type {
  AiBusinessAnalyticsVO,
  AiReviewQueueItemVO,
  BatchRiskScanItemVO,
  BatchRiskScanResultVO,
  CanteenStall,
  FoodDish,
  InspectionDetailJoinItem,
  InspectionRiskLevel,
  MlPredictionResultVO,
  StallInspectionCheckDTO,
} from '@/types'

const PAGE_SIZE = 8

const VIOLATION_PRESETS = [
  {
    label: '冷链超时与交叉污染风险',
    dishName: '泰式生鲜三文鱼轻食沙拉',
    storageTemp: '低温冷藏2-6℃',
    text: '生鲜三文鱼未按要求低温冷藏，室温放置超时且生熟砧板未严格区分，存在温控超时与交叉污染风险',
    score: 48,
    highRiskCount: 2,
    critRate: 0.35,
  },
  {
    label: '严重虫害与未彻底加热',
    dishName: '干煸四季豆肉沫',
    storageTemp: '常温备餐台',
    text: '后厨操作间发现蟑螂鼠迹，扁豆四季豆未充分烧熟煮透且加工肉类防腐添加剂台账缺失',
    score: 72,
    highRiskCount: 4,
    critRate: 0.65,
  },
  {
    label: '高校食堂留样与餐具洗涤剂违规',
    dishName: '食堂大锅窗口留样与复用铁盘抽检',
    storageTemp: '留样专柜2-6℃',
    text: '高校食堂未按规定留样，留样不足125g且未留存48小时；复用餐饮具抽检检出阴离子合成洗涤剂超标',
    score: 68,
    highRiskCount: 2,
    critRate: 0.45,
  },
  {
    label: '合规复查优秀场景',
    dishName: '清炒时蔬营养餐',
    storageTemp: '保温>60℃',
    text: '后厨明厨亮灶规范运行，食品留样满125g留存48小时，冷藏温度4℃，未发现异物，无变质无鼠迹',
    score: 12,
    highRiskCount: 0,
    critRate: 0.0,
  },
]

const BATCH_SCENARIOS = [
  { label: '夏季高温断链预警 (34℃ · 4h)', temp: 34, hours: 4 },
  { label: '梅雨常温备餐暴露 (28℃ · 3h)', temp: 28, hours: 3 },
  { label: '冷链冰柜回温故障 (16℃ · 6h)', temp: 16, hours: 6 },
]

const VERDICT_LABELS: Record<string, string> = {
  ACCURATE: '已确认AI判准',
  FALSE_POSITIVE: '已纠偏(误报偏严)',
  FALSE_NEGATIVE: '已补录(漏报偏松)',
}

export function StallInspectionPage() {
  const { user, isAdmin, isStaffOrAdmin } = useAuth()
  const [searchParams, setSearchParams] = useSearchParams()
  const activeTab = searchParams.get('tab') || 'ledger'

  const [rows, setRows] = useState<InspectionDetailJoinItem[]>([])
  const [totalCount, setTotalCount] = useState(0)
  const [stalls, setStalls] = useState<CanteenStall[]>([])
  const [dishes, setDishes] = useState<FoodDish[]>([])
  const [loading, setLoading] = useState(true)

  const parseDomain = (raw: string | null): DataDomainFilter => {
    if (!raw) return 'CN'
    const up = raw.toUpperCase()
    if (up === 'ALL') return ''
    if (up === 'CN' || up === 'US') return up
    return 'CN'
  }

  const [dataDomain, setDataDomain] = useState<DataDomainFilter>(() =>
    parseDomain(searchParams.get('domain')),
  )
  const [stallFilter, setStallFilter] = useState(() => searchParams.get('stallId') || '')
  const [statusFilter, setStatusFilter] = useState(() => searchParams.get('status') || '')
  const [levelFilter, setLevelFilter] = useState(() => searchParams.get('level') || '')
  const [keyword, setKeyword] = useState(() => searchParams.get('keyword') || '')
  const [page, setPage] = useState(1)

  useEffect(() => {
    const pDomain = searchParams.get('domain')
    const pStall = searchParams.get('stallId')
    const pStatus = searchParams.get('status')
    const pLevel = searchParams.get('level')
    const pKw = searchParams.get('keyword')
    if (pDomain !== null) setDataDomain(parseDomain(pDomain))
    if (pStall !== null) setStallFilter(pStall)
    if (pStatus !== null) setStatusFilter(pStatus)
    if (pLevel !== null) setLevelFilter(pLevel)
    if (pKw !== null) setKeyword(pKw)
    if (pDomain || pStall || pStatus || pLevel || pKw) setPage(1)
  }, [searchParams])

  const [rectifyItem, setRectifyItem] = useState<InspectionDetailJoinItem | null>(null)
  const [rectifyStatus, setRectifyStatus] = useState<'SUBMITTED' | 'RECTIFIED' | 'REJECTED' | 'DISMISSED'>('SUBMITTED')
  const [rectifyRemark, setRectifyRemark] = useState('已完成配方整改与温控设备校准，请监管复核')
  const [rectifying, setRectifying] = useState(false)

  const [runOpen, setRunOpen] = useState(false)
  const [runDishId, setRunDishId] = useState<number>(1)
  const [runDishDomain, setRunDishDomain] = useState<DataDomainFilter>('CN')
  const [runDishKw, setRunDishKw] = useState('')
  const [runHours, setRunHours] = useState<number>(1)
  const [runTemp, setRunTemp] = useState<number>(24)
  const [runningAuto, setRunningAuto] = useState(false)

  const [evalDto, setEvalDto] = useState<StallInspectionCheckDTO>({
    stallId: 1,
    dishName: '泰式生鲜三文鱼轻食沙拉',
    storageTemp: '低温冷藏2-6℃',
    facilityCategory: 'school_canteen_institution',
    inspectionCategory: 'routine_cycle',
    baselineRiskTier: 2,
    prevInspections: 3,
    prevHighRiskCount: 1,
    prevAvgRiskScore: 36,
    prevCriticalRate: 0.25,
    daysSinceLast: 60,
    violationText: VIOLATION_PRESETS[0].text,
  })
  const [evaluatingStall, setEvaluatingStall] = useState(false)
  const [stallPrediction, setStallPrediction] = useState<MlPredictionResultVO | null>(null)
  const [printedAt, setPrintedAt] = useState('')

  // Scenario Batch Scan state
  const [scanDomain, setScanDomain] = useState<DataDomainFilter>('CN')
  const [scanStallId, setScanStallId] = useState<string>(
    user?.role === 'STALL_STAFF' && user?.stallId ? String(user.stallId) : '',
  )
  const [scanTemp, setScanTemp] = useState<number>(34)
  const [scanHours, setScanHours] = useState<number>(4)
  const [scanMaxDishes, setScanMaxDishes] = useState<number>(24)
  const [scanAutoOrder, setScanAutoOrder] = useState<boolean>(false)
  const [scanningBatch, setScanningBatch] = useState(false)
  const [batchResult, setBatchResult] = useState<BatchRiskScanResultVO | null>(null)
  const [dispatchingDishId, setDispatchingDishId] = useState<number | null>(null)

  // Human-in-the-Loop AI Review state
  const [reviewDomain, setReviewDomain] = useState<DataDomainFilter>('')
  const [reviewQueue, setReviewQueue] = useState<AiReviewQueueItemVO[]>([])
  const [reviewAnalytics, setReviewAnalytics] = useState<AiBusinessAnalyticsVO | null>(null)
  const [loadingReview, setLoadingReview] = useState(false)
  const [reviewTarget, setReviewTarget] = useState<AiReviewQueueItemVO | null>(null)
  const [reviewVerdict, setReviewVerdict] = useState<'ACCURATE' | 'FALSE_POSITIVE' | 'FALSE_NEGATIVE'>('ACCURATE')
  const [reviewCorrectedLevel, setReviewCorrectedLevel] = useState<InspectionRiskLevel>('HIGH_HAZARD')
  const [reviewNote, setReviewNote] = useState('现场温控与留样核查一致，确认AI分级准确')
  const [submittingReview, setSubmittingReview] = useState(false)

  const handlePrintReport = () => {
    setPrintedAt(new Date().toLocaleString('zh-CN'))
    window.setTimeout(() => window.print(), 40)
  }

  const loadList = useCallback(async (targetPage: number) => {
    setLoading(true)
    try {
      const res = await mlInspectionApi.pageDetails({
        page: targetPage,
        size: PAGE_SIZE,
        stallId: stallFilter ? Number(stallFilter) : undefined,
        status: statusFilter || undefined,
        level: levelFilter || undefined,
        keyword: keyword.trim() || undefined,
        dataDomain: dataDomain || undefined,
      })
      setRows(res.records)
      setTotalCount(res.total)
    } finally {
      setLoading(false)
    }
  }, [stallFilter, statusFilter, levelFilter, keyword, dataDomain])

  useEffect(() => {
    void loadList(page)
  }, [loadList, page])

  const loadReviewWorkspace = useCallback(async () => {
    setLoadingReview(true)
    try {
      const [qRes, aRes] = await Promise.allSettled([
        aiGovernanceApi.getReviewQueue({
          dataDomain: reviewDomain || undefined,
          limit: 25,
        }),
        aiGovernanceApi.getAnalytics(reviewDomain || undefined),
      ])
      if (qRes.status === 'fulfilled') setReviewQueue(qRes.value)
      if (aRes.status === 'fulfilled') setReviewAnalytics(aRes.value)
    } finally {
      setLoadingReview(false)
    }
  }, [reviewDomain])

  useEffect(() => {
    if (activeTab === 'review') {
      void loadReviewWorkspace()
    }
  }, [activeTab, loadReviewWorkspace])

  useEffect(() => {
    stallApi
      .list()
      .then((res) => setStalls(res))
      .catch(() => {})
  }, [])

  useEffect(() => {
    dishApi
      .page({
        page: 1,
        size: 50,
        status: 1,
        keyword: runDishKw.trim() || undefined,
        dataDomain: runDishDomain || undefined,
        latest: true,
      })
      .then((res) => {
        setDishes(res.records)
        if (res.records[0]?.id && (!runOpen || !res.records.some((d) => d.id === runDishId))) {
          setRunDishId(res.records[0].id!)
        }
      })
      .catch(() => {})
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [runDishKw, runDishDomain, runOpen])

  const handleRectifySubmit = async (e: FormEvent) => {
    e.preventDefault()
    if (!rectifyItem) return
    setRectifying(true)
    try {
      await mlInspectionApi.rectify({
        inspectionId: rectifyItem.inspectionId,
        status: rectifyStatus,
        remark: rectifyRemark.trim() || '已完成整改与复核',
      })
      notify('巡检整改状态已更新', { variant: 'success' })
      setRectifyItem(null)
      await loadList(page)
    } finally {
      setRectifying(false)
    }
  }

  const handleRunAutoInspection = async (e: FormEvent) => {
    e.preventDefault()
    setRunningAuto(true)
    try {
      const report = await mlInspectionApi.run({
        dishId: runDishId,
        currentStorageHours: runHours,
        currentEnvTemp: runTemp,
      })
      notify('智能巡检已完成并写入台账', {
        description: `${report.dishName} -> ${report.mlPrediction?.predictedLevel}`,
        variant: 'success',
      })
      setRunOpen(false)
      await loadList(1)
      setPage(1)
    } finally {
      setRunningAuto(false)
    }
  }

  const handleEvaluateStall = async (e?: FormEvent) => {
    e?.preventDefault()
    setEvaluatingStall(true)
    try {
      const res = await mlInspectionApi.evaluateStall(evalDto)
      setStallPrediction(res)
      notify('档口现场巡检 AI 研判完成', {
        description: `预测定级：${res.predictedLevel}`,
        variant: 'success',
      })
    } finally {
      setEvaluatingStall(false)
    }
  }

  const handleRunBatchScan = async (e: FormEvent) => {
    e.preventDefault()
    setScanningBatch(true)
    try {
      const res = await aiGovernanceApi.runBatchScan({
        dataDomain: scanDomain || undefined,
        stallId: scanStallId ? Number(scanStallId) : undefined,
        envTemp: scanTemp,
        storageHours: scanHours,
        maxDishes: scanMaxDishes,
        autoCreateWorkOrders: scanAutoOrder,
      })
      setBatchResult(res)
      notify('情景批量风险排雷完成', {
        description: `共扫描 ${res.scannedCount} 道在售菜品，检出高危 ${res.highHazardCount} 道、中隐患 ${res.mediumRiskCount} 道${
          res.createdWorkOrders > 0 ? `，已自动派发 ${res.createdWorkOrders} 张整改单` : ''
        }`,
        variant: res.highHazardCount > 0 ? 'warning' : 'success',
      })
      if (res.createdWorkOrders > 0) {
        await loadList(1)
      }
    } finally {
      setScanningBatch(false)
    }
  }

  const handleDispatchSingleFromScan = async (item: BatchRiskScanItemVO) => {
    if (!batchResult) return
    setDispatchingDishId(item.dishId)
    try {
      await mlInspectionApi.run({
        dishId: item.dishId,
        currentEnvTemp: batchResult.envTemp,
        currentStorageHours: batchResult.storageHours,
      })
      setBatchResult((prev) =>
        prev
          ? {
              ...prev,
              createdWorkOrders: prev.createdWorkOrders + 1,
              items: prev.items.map((it) =>
                it.dishId === item.dishId ? { ...it, workOrderCreated: true } : it,
              ),
            }
          : prev,
      )
      notify('已对该风险菜品下发巡检工单', { description: item.dishName, variant: 'success' })
      await loadList(1)
    } finally {
      setDispatchingDishId(null)
    }
  }

  const handleSubmitReview = async (e: FormEvent) => {
    e.preventDefault()
    if (!reviewTarget) return
    setSubmittingReview(true)
    try {
      await aiGovernanceApi.submitReviewFeedback({
        inspectionId: reviewTarget.inspectionId,
        humanVerdict: reviewVerdict,
        correctedLevel: reviewCorrectedLevel,
        reviewNote: reviewNote.trim() || '已完成人工复核备案',
      })
      notify('AI 复核与纠偏意见已归档', {
        description: `工单 #${reviewTarget.inspectionId} · ${VERDICT_LABELS[reviewVerdict]}`,
        variant: 'success',
      })
      setReviewTarget(null)
      await loadReviewWorkspace()
    } finally {
      setSubmittingReview(false)
    }
  }

  return (
    <Tabs
      value={activeTab}
      onValueChange={(next) => setSearchParams({ tab: next })}
      className="space-y-5"
    >
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between no-print">
        <TabsList className="flex-wrap h-auto">
          <TabsTrigger value="ledger" className="gap-1.5">
            <ClipboardCheck className="h-4 w-4" />
            隐患排查台账 ({totalCount})
          </TabsTrigger>
          {isStaffOrAdmin && (
            <TabsTrigger value="batch-scan" className="gap-1.5">
              <Radar className="h-4 w-4" />
              情景批量排雷
            </TabsTrigger>
          )}
          <TabsTrigger value="review" className="gap-1.5">
            <UserCheck className="h-4 w-4" />
            AI 存疑复核台
          </TabsTrigger>
          <TabsTrigger value="evaluate" className="gap-1.5">
            <Sparkles className="h-4 w-4" />
            现场语义研判
          </TabsTrigger>
        </TabsList>

        <div className="flex items-center gap-2">
          <Button type="button" variant="outline" onClick={handlePrintReport}>
            <Printer className="h-4 w-4" />
            导出巡检报告 (PDF)
          </Button>
          {isStaffOrAdmin && (
            <Button type="button" onClick={() => setRunOpen(true)}>
              <Plus className="h-4 w-4" />
              发起抽检并建档
            </Button>
          )}
        </div>
      </div>

      {/* Tab 1: Inspection Ledger */}
      <TabsContent value="ledger" className="space-y-4">
        <div className="hidden print-only-block mb-3 border-b border-gray-300 pb-2">
          <h1 className="text-lg font-bold">FoodSurveillance 食品安全隐患巡检与整改台账报告</h1>
          <p className="text-xs text-gray-600">
            打印时间：{printedAt || '--'} · 当前页记录数：{rows.length} / 总计：{totalCount}
          </p>
        </div>

        <Card className="no-print">
          <CardContent className="space-y-3 p-4">
            <DomainFilterBar
              allowAll
              value={dataDomain}
              onChange={(next) => {
                setDataDomain(next)
                setStallFilter('')
                setPage(1)
              }}
            />
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
            <div className="relative">
              <Search className="absolute left-3 top-2.5 h-4 w-4 text-muted-foreground" />
              <Input
                className="pl-9"
                value={keyword}
                onChange={(e) => {
                  setKeyword(e.target.value)
                  setPage(1)
                }}
                placeholder="搜菜品 / 档口名..."
              />
            </div>

            <Select
              value={stallFilter}
              onChange={(e) => {
                setStallFilter(e.target.value)
                setPage(1)
              }}
            >
              <option value="">{dataDomain === 'US' ? '全部进口专柜' : dataDomain === 'CN' ? '全部中餐档口' : '全部档口 / 专柜'}</option>
              {stalls
                .filter((s) => !dataDomain || (s.dataDomain || 'CN').toUpperCase() === dataDomain)
                .map((s) => (
                  <option key={s.id} value={String(s.id)}>
                    {s.stallName}
                  </option>
                ))}
            </Select>

            <Select
              value={statusFilter}
              onChange={(e) => {
                setStatusFilter(e.target.value)
                setPage(1)
              }}
            >
              <option value="">全部整改状态</option>
              <option value="PENDING">待整改</option>
              <option value="SUBMITTED">待监管复核</option>
              <option value="RECTIFIED">复核已整改</option>
              <option value="REJECTED">复核驳回重改</option>
              <option value="DISMISSED">已复核安全</option>
            </Select>

            <Select
              value={levelFilter}
              onChange={(e) => {
                setLevelFilter(e.target.value)
                setPage(1)
              }}
            >
              <option value="">全部风险定级</option>
              <option value="HIGH_HAZARD">高危警报</option>
              <option value="MEDIUM_RISK">中度隐患</option>
              <option value="LOW_RISK">低度关注</option>
              <option value="SAFE">安全正常</option>
            </Select>

            <Button
              type="button"
              variant="outline"
              onClick={() => {
                setKeyword('')
                setStallFilter('')
                setStatusFilter('')
                setLevelFilter('')
                setSearchParams((prev) => {
                  const next = new URLSearchParams()
                  const t = prev.get('tab')
                  if (t) next.set('tab', t)
                  return next
                })
                setPage(1)
              }}
            >
              清空筛选
            </Button>
            </div>
          </CardContent>
        </Card>

        <Card className="print-card">
          <CardHeader>
            <CardTitle>巡检排查与隐患整改闭环队列</CardTitle>
            <CardDescription>
              汇总每道餐品的风险检测结果、责任档口与整改进度，确保食安隐患全程追踪与闭环落实
            </CardDescription>
          </CardHeader>
          <CardContent>
            {loading ? (
              <div className="py-10 text-center text-xs text-muted-foreground">正在查询台账...</div>
            ) : rows.length === 0 ? (
              <div className="rounded-xl bg-muted/50 py-10 text-center text-xs text-muted-foreground">
                暂无符合条件的巡检记录
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-border text-muted-foreground">
                    <tr>
                      <th className="py-2.5 pr-3 font-medium">工单</th>
                      <th className="py-2.5 pr-3 font-medium">菜品 / 温控要求</th>
                      <th className="py-2.5 pr-3 font-medium">责任档口与主管</th>
                      <th className="py-2.5 pr-3 font-medium">AI 分级 & 置信度</th>
                      <th className="whitespace-nowrap py-2.5 pr-3 font-medium">风险分</th>
                      <th className="py-2.5 pr-3 font-medium">状态 & 整改说明</th>
                      <th className="py-2.5 text-right font-medium no-print">操作</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {rows.map((row) => (
                      <tr key={row.inspectionId} className="hover:bg-muted/40">
                        <td className="py-3 pr-3 font-mono text-muted-foreground">
                          #{row.inspectionId}
                        </td>
                        <td className="min-w-[170px] py-3 pr-3">
                          <div className="flex flex-wrap items-center gap-1.5 font-semibold text-foreground">
                            <DomainTag domain={row.dataDomain ?? row.stallDomain} />
                            <span className="break-words">{row.dishName || `菜品 #${row.dishId}`}</span>
                          </div>
                          <div className="text-muted-foreground">
                            {row.dishCategory || '--'} · {row.storageTemp || '常温'}
                          </div>
                        </td>
                        <td className="py-3 pr-3">
                          <div className="font-medium text-foreground">
                            {row.canteenName} · {row.stallName}
                          </div>
                          <div className="text-muted-foreground">
                            {row.managerName || '--'} ({row.contactPhone || '--'})
                          </div>
                        </td>
                        <td className="py-3 pr-3">
                          <div className="flex items-center gap-1.5">
                            <RiskBadge level={row.mlPredictedLevel} />
                            <span className="tabular-nums text-muted-foreground">
                              {row.mlConfidence != null
                                ? `${(Number(row.mlConfidence) * 100).toFixed(0)}%`
                                : ''}
                            </span>
                          </div>
                        </td>
                        <td className="py-3 pr-3 tabular-nums font-bold">
                          {row.compositeRiskScore ?? '--'}
                        </td>
                        <td className="max-w-xs py-3 pr-3">
                          <div className="mb-1">
                            <RiskBadge level={row.inspectionStatus} />
                          </div>
                          <div className="truncate text-muted-foreground" title={row.rectificationRemark || ''}>
                            {row.rectificationRemark || '--'}
                          </div>
                          <div className="mt-0.5 text-[10px] tabular-nums text-muted-foreground">
                            {formatDateTime(row.createTime)}
                          </div>
                        </td>
                        <td className="py-3 text-right no-print">
                          {isAdmin ? (
                            <Button
                              type="button"
                              size="sm"
                              variant={
                                row.inspectionStatus === 'SUBMITTED' || row.inspectionStatus === 'PENDING'
                                  ? 'default'
                                  : 'outline'
                              }
                              onClick={() => {
                                setRectifyItem(row)
                                setRectifyStatus('RECTIFIED')
                                setRectifyRemark(
                                  row.inspectionStatus === 'SUBMITTED'
                                    ? '监管现场复核通过，整改落实到位，同意销号'
                                    : '监管抽查复核已整改落实'
                                )
                              }}
                            >
                              <Wrench className="h-3.5 w-3.5" />
                              {row.inspectionStatus === 'SUBMITTED'
                                ? '监管复核'
                                : row.inspectionStatus === 'PENDING' || row.inspectionStatus === 'REJECTED'
                                  ? '直接核销'
                                  : '复核调整'}
                            </Button>
                          ) : isStaffOrAdmin ? (
                            user?.stallId != null && user.stallId === row.stallId ? (
                              row.inspectionStatus === 'RECTIFIED' || row.inspectionStatus === 'DISMISSED' ? (
                                <span className="text-[11px] text-emerald-600 dark:text-emerald-400">已复核结案</span>
                              ) : (
                                <Button
                                  type="button"
                                  size="sm"
                                  variant={row.inspectionStatus === 'PENDING' || row.inspectionStatus === 'REJECTED' ? 'default' : 'outline'}
                                  onClick={() => {
                                    setRectifyItem(row)
                                    setRectifyStatus('SUBMITTED')
                                    setRectifyRemark('已完成配方调整与冷链温控校准，现提交监管复核')
                                  }}
                                >
                                  <Wrench className="h-3.5 w-3.5" />
                                  {row.inspectionStatus === 'REJECTED'
                                    ? '重新提交整改'
                                    : row.inspectionStatus === 'SUBMITTED'
                                      ? '补充整改说明'
                                      : '提交整改待复核'}
                                </Button>
                              )
                            ) : (
                              <span className="text-[11px] text-muted-foreground">其他档口只读</span>
                            )
                          ) : (
                            <span className="text-[11px] text-muted-foreground">只读公示</span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            <div className="no-print">
              <PaginationBar
                page={page}
                pageSize={PAGE_SIZE}
                total={totalCount}
                onPageChange={setPage}
              />
            </div>
          </CardContent>
        </Card>
      </TabsContent>

      {/* Tab 1b: Scenario Batch Risk Scan */}
      {isStaffOrAdmin && (
        <TabsContent value="batch-scan" className="space-y-5">
          <Card>
            <CardHeader>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <CardTitle className="flex items-center gap-2 text-base">
                    <Flame className="h-4 w-4 text-[#F97316]" />
                    高温断链与极端环境全库在售菜品批量排雷
                  </CardTitle>
                  <CardDescription>
                    融合微生物增殖动力学与双域多模态模型，一键扫描在售菜品在指定温度与暴露时长下的变质与配伍隐患，支持自动批量派发整改单
                  </CardDescription>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {BATCH_SCENARIOS.map((sc) => (
                    <Button
                      key={sc.label}
                      type="button"
                      size="sm"
                      variant={scanTemp === sc.temp && scanHours === sc.hours ? 'default' : 'outline'}
                      onClick={() => {
                        setScanTemp(sc.temp)
                        setScanHours(sc.hours)
                      }}
                    >
                      {sc.label}
                    </Button>
                  ))}
                </div>
              </div>
            </CardHeader>
            <CardContent>
              <form onSubmit={handleRunBatchScan} className="space-y-4">
                <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
                  <div className="space-y-1">
                    <label className="text-xs font-medium">扫描数据域</label>
                    <Select
                      value={scanDomain}
                      onChange={(e) => setScanDomain(e.target.value as DataDomainFilter)}
                    >
                      <option value="CN">中方现烹餐饮域 (CN)</option>
                      <option value="US">进口包装食品域 (US)</option>
                      <option value="">全域联合扫描</option>
                    </Select>
                  </div>

                  <div className="space-y-1">
                    <label className="text-xs font-medium">指定档口范围</label>
                    <Select
                      value={scanStallId}
                      disabled={user?.role === 'STALL_STAFF'}
                      onChange={(e) => setScanStallId(e.target.value)}
                    >
                      {isAdmin && <option value="">全部在营档口</option>}
                      {stalls
                        .filter((s) => !scanDomain || (s.dataDomain || 'CN').toUpperCase() === scanDomain)
                        .filter((s) => isAdmin || s.id === user?.stallId)
                        .map((s) => (
                          <option key={s.id} value={String(s.id)}>
                            {s.stallName}
                          </option>
                        ))}
                    </Select>
                  </div>

                  <div className="space-y-1">
                    <label className="text-xs font-medium">模拟环境温度 (℃)</label>
                    <Input
                      type="number"
                      min={-20}
                      max={65}
                      step={1}
                      value={scanTemp}
                      onChange={(e) => setScanTemp(Number(e.target.value))}
                    />
                  </div>

                  <div className="space-y-1">
                    <label className="text-xs font-medium">暴露存放时长 (h)</label>
                    <Input
                      type="number"
                      min={0}
                      max={48}
                      step={0.5}
                      value={scanHours}
                      onChange={(e) => setScanHours(Number(e.target.value))}
                    />
                  </div>

                  <div className="space-y-1">
                    <label className="text-xs font-medium">扫描菜品上限</label>
                    <Input
                      type="number"
                      min={5}
                      max={60}
                      value={scanMaxDishes}
                      onChange={(e) => setScanMaxDishes(Number(e.target.value))}
                    />
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-muted/20 px-3.5 py-2.5">
                  <label className="flex cursor-pointer items-center gap-2 text-xs font-medium">
                    <input
                      type="checkbox"
                      checked={scanAutoOrder}
                      onChange={(e) => setScanAutoOrder(e.target.checked)}
                      className="h-4 w-4 accent-emerald-600"
                    />
                    <span>
                      对达到当前风控策略建档线的中/高危菜品<strong>自动生成待整改工单 (PENDING)</strong>
                    </span>
                  </label>

                  <Button type="submit" variant="ai" disabled={scanningBatch}>
                    <Radar className="h-4 w-4" />
                    {scanningBatch ? '正在全库智算排雷中...' : '启动批量风险扫描'}
                  </Button>
                </div>
              </form>
            </CardContent>
          </Card>

          {batchResult && (
            <Card>
              <CardHeader>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <CardTitle className="text-base">
                      批量排雷扫描结果 ({batchResult.envTemp}℃ · {batchResult.storageHours}h · 生效策略:{' '}
                      {batchResult.appliedPolicyMode})
                    </CardTitle>
                    <CardDescription>
                      按综合风险评分由高到低排序，高危及冷链敏感菜品可一键单独派单或批量督办
                    </CardDescription>
                  </div>
                  <div className="flex flex-wrap gap-2 text-xs">
                    <Badge variant="danger">高危 {batchResult.highHazardCount} 道</Badge>
                    <Badge variant="warn">中隐患 {batchResult.mediumRiskCount} 道</Badge>
                    <Badge variant="safe">低关注/安全 {batchResult.safeOrLowCount} 道</Badge>
                    <Badge variant="ai">需复核 {batchResult.needsReviewCount} 道</Badge>
                    {batchResult.createdWorkOrders > 0 && (
                      <Badge variant="safe">已派单 {batchResult.createdWorkOrders} 张</Badge>
                    )}
                  </div>
                </div>
              </CardHeader>
              <CardContent>
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="border-b border-border text-muted-foreground">
                      <tr>
                        <th className="py-2 pr-3 font-medium">菜品 / 档口</th>
                        <th className="py-2 pr-3 font-medium">AI 风险定级</th>
                        <th className="py-2 pr-3 font-medium">风险分 &amp; 置信度</th>
                        <th className="py-2 pr-3 font-medium">预测菌落增殖</th>
                        <th className="py-2 pr-3 font-medium">配伍冲突数</th>
                        <th className="py-2 text-right font-medium">工单处置</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border">
                      {batchResult.items.map((it) => (
                        <tr key={it.dishId} className="hover:bg-muted/40">
                          <td className="py-2.5 pr-3">
                            <div className="flex items-center gap-1.5 font-semibold text-foreground">
                              <DomainTag domain={it.dataDomain} />
                              <span>{it.dishName}</span>
                            </div>
                            <div className="text-muted-foreground">
                              {it.stallName} · 要求 {it.storageTemp || '常温'}
                            </div>
                          </td>
                          <td className="py-2.5 pr-3">
                            <div className="flex flex-wrap items-center gap-1">
                              <RiskBadge level={it.predictedLevel} />
                              {it.needsHumanReview && <Badge variant="warn">建议复核</Badge>}
                            </div>
                          </td>
                          <td className="py-2.5 pr-3 tabular-nums">
                            <span className="font-bold text-foreground">{it.riskScore}</span> 分 ·{' '}
                            <span className="text-muted-foreground">
                              {(it.confidence * 100).toFixed(0)}%
                            </span>
                          </td>
                          <td className="py-2.5 pr-3 tabular-nums">
                            {it.deltaLogCfu != null ? (
                              <span
                                className={
                                  it.dangerZoneFlag ? 'font-semibold text-[#DC2626]' : 'text-muted-foreground'
                                }
                              >
                                +{it.deltaLogCfu.toFixed(2)} log CFU
                              </span>
                            ) : (
                              '--'
                            )}
                          </td>
                          <td className="py-2.5 pr-3 tabular-nums">{it.crossRuleCount} 项</td>
                          <td className="py-2.5 text-right">
                            {it.workOrderCreated ? (
                              <Badge variant="safe">已派发工单</Badge>
                            ) : it.predictedLevel === 'HIGH_HAZARD' || it.predictedLevel === 'MEDIUM_RISK' ? (
                              <Button
                                type="button"
                                size="sm"
                                variant="outline"
                                disabled={dispatchingDishId === it.dishId}
                                onClick={() => void handleDispatchSingleFromScan(it)}
                              >
                                <Plus className="h-3.5 w-3.5" />
                                {dispatchingDishId === it.dishId ? '派单中...' : '下发整改单'}
                              </Button>
                            ) : (
                              <span className="text-muted-foreground">无需派单</span>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </CardContent>
            </Card>
          )}
        </TabsContent>
      )}

      {/* Tab 1c: Human-in-the-Loop AI Review & Calibration Desk */}
      <TabsContent value="review" className="space-y-5">
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <Card>
            <CardHeader className="pb-2">
              <CardDescription>AI 判准人工采纳率</CardDescription>
            </CardHeader>
            <CardContent>
              <div className="text-2xl font-bold tabular-nums text-[#059669]">
                {reviewAnalytics
                  ? `${(reviewAnalytics.feedbackStats.acceptanceRate * 100).toFixed(1)}%`
                  : '--'}
              </div>
              <p className="mt-1 text-xs text-muted-foreground">
                确认判准 {reviewAnalytics?.feedbackStats.accurateCount ?? 0} / 已核验{' '}
                {reviewAnalytics?.feedbackStats.totalReviewed ?? 0} 单
              </p>
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="pb-2">
              <CardDescription>待人工核验高关注队列</CardDescription>
            </CardHeader>
            <CardContent>
              <div className="text-2xl font-bold tabular-nums text-[#6366F1]">
                {reviewAnalytics?.feedbackStats.uncertainQueueCount ?? 0}
              </div>
              <p className="mt-1 text-xs text-muted-foreground">
                含低置信边界样本与未复核高危记录
              </p>
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="pb-2">
              <CardDescription>误报偏严人工纠偏</CardDescription>
            </CardHeader>
            <CardContent>
              <div className="text-2xl font-bold tabular-nums text-[#F97316]">
                {reviewAnalytics?.feedbackStats.falsePositiveCount ?? 0}
              </div>
              <p className="mt-1 text-xs text-muted-foreground">
                如已焯水去草酸等工艺豁免场景备案
              </p>
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="pb-2">
              <CardDescription>漏报偏松人工补录</CardDescription>
            </CardHeader>
            <CardContent>
              <div className="text-2xl font-bold tabular-nums text-[#EF4444]">
                {reviewAnalytics?.feedbackStats.falseNegativeCount ?? 0}
              </div>
              <p className="mt-1 text-xs text-muted-foreground">
                持续沉淀真实监管样本反哺规则阈值
              </p>
            </CardContent>
          </Card>
        </div>

        <Card>
          <CardHeader className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <CardTitle className="text-base">AI 预警人机协同核验与纠偏台账</CardTitle>
              <CardDescription>
                对低置信度边界记录及中高危预警执行人工复核确认或纠偏标注，形成“AI 初筛 &rarr; 人工定案”闭环
              </CardDescription>
            </div>
            <DomainFilterBar
              allowAll
              compact
              value={reviewDomain}
              onChange={setReviewDomain}
            />
          </CardHeader>
          <CardContent>
            {loadingReview ? (
              <div className="py-10 text-center text-xs text-muted-foreground">正在加载复核队列...</div>
            ) : reviewQueue.length === 0 ? (
              <div className="rounded-xl bg-muted/40 py-10 text-center text-xs text-muted-foreground">
                当前暂无待复核记录
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-border text-muted-foreground">
                    <tr>
                      <th className="py-2 pr-3 font-medium">工单 / 菜品</th>
                      <th className="py-2 pr-3 font-medium">所属档口</th>
                      <th className="py-2 pr-3 font-medium">AI 原始判定 &amp; 把握度</th>
                      <th className="py-2 pr-3 font-medium">人工复核结论</th>
                      <th className="py-2 text-right font-medium">复核操作</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {reviewQueue.map((item) => (
                      <tr key={item.inspectionId} className="hover:bg-muted/40">
                        <td className="py-3 pr-3">
                          <div className="flex items-center gap-1.5 font-semibold text-foreground">
                            <span className="font-mono text-muted-foreground">#{item.inspectionId}</span>
                            <DomainTag domain={item.dataDomain} />
                            <span>{item.dishName}</span>
                          </div>
                          <div className="text-muted-foreground">
                            风险分 {item.compositeRiskScore} · 工单状态 {item.inspectionStatus}
                          </div>
                        </td>
                        <td className="py-3 pr-3">
                          <div className="font-medium text-foreground">{item.stallName}</div>
                          <div className="text-muted-foreground">{item.canteenName}</div>
                        </td>
                        <td className="py-3 pr-3">
                          <div className="flex items-center gap-1.5">
                            <RiskBadge level={item.mlPredictedLevel} />
                            <span className="tabular-nums text-muted-foreground">
                              {((item.mlConfidence ?? 0) * 100).toFixed(0)}%
                            </span>
                          </div>
                        </td>
                        <td className="max-w-xs py-3 pr-3">
                          {item.humanVerdict ? (
                            <div className="space-y-0.5">
                              <div className="flex items-center gap-1.5">
                                <Badge
                                  variant={item.humanVerdict === 'ACCURATE' ? 'safe' : 'warn'}
                                >
                                  {VERDICT_LABELS[item.humanVerdict] || item.humanVerdict}
                                </Badge>
                                {item.correctedLevel && item.correctedLevel !== item.mlPredictedLevel && (
                                  <span className="text-[11px] font-semibold">
                                    &rarr; {item.correctedLevel}
                                  </span>
                                )}
                              </div>
                              <div className="truncate text-muted-foreground" title={item.reviewNote || ''}>
                                {item.reviewNote || '--'} ({item.reviewerName || 'admin'})
                              </div>
                            </div>
                          ) : (
                            <Badge variant="outline">待人工核验</Badge>
                          )}
                        </td>
                        <td className="py-3 text-right">
                          {isStaffOrAdmin ? (
                            <Button
                              type="button"
                              size="sm"
                              variant={item.humanVerdict ? 'outline' : 'default'}
                              onClick={() => {
                                setReviewTarget(item)
                                setReviewVerdict(item.humanVerdict || 'ACCURATE')
                                setReviewCorrectedLevel(item.correctedLevel || item.mlPredictedLevel)
                                setReviewNote(
                                  item.reviewNote || '现场温控与留样台账核验一致，确认AI风险分级准确',
                                )
                              }}
                            >
                              <ShieldCheck className="h-3.5 w-3.5" />
                              {item.humanVerdict ? '重新核验' : '提交核验'}
                            </Button>
                          ) : (
                            <span className="text-muted-foreground">只读</span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </CardContent>
        </Card>
      </TabsContent>

      {/* Tab 2: Live Multimodal Inspection Playground */}
      <TabsContent value="evaluate">
        <div className="grid gap-6 lg:grid-cols-12">
          {/* Output Viewport */}
          <div className="space-y-5 lg:col-span-7">
            <Card>
              <CardHeader>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <CardTitle>现场巡检记录智能研判结果</CardTitle>
                    <CardDescription>
                      输入现场检查情况与过往卫生表现，自动识别潜在风险点与整改进建议
                    </CardDescription>
                  </div>
                  {stallPrediction?.modelArchitecture && (
                    <ModelInfoTip
                      label="巡检风险评估模型"
                      modelArchitecture={stallPrediction.modelArchitecture}
                      calibrationTemperature={stallPrediction.calibrationTemperature}
                      predictionSet={stallPrediction.predictionSet}
                      uncertaintyEntropy={stallPrediction.uncertaintyEntropy}
                    />
                  )}
                </div>
              </CardHeader>

              <CardContent className="space-y-5">
                {!stallPrediction ? (
                  <div className="flex flex-col items-center justify-center gap-3 rounded-2xl border border-dashed border-border bg-muted/30 py-14 text-center">
                    <Sparkles className="h-8 w-8 text-[#6366F1]" />
                    <div className="text-sm font-medium">
                      填写右侧现场违规描述或选择场景预设，点击“运行智能巡检评估”
                    </div>
                    <Button type="button" onClick={() => void handleEvaluateStall()}>
                      <Play className="h-4 w-4" />
                      立即试跑当前参数
                    </Button>
                  </div>
                ) : (
                  <>
                    <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-border bg-background p-4">
                      <div className="space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <RiskBadge level={stallPrediction.predictedLevel} />
                          {stallPrediction.needsHumanReview && (
                            <Badge variant="warn">
                              边界存疑 · 建议二次复核 ({stallPrediction.predictionSet?.join(' / ')})
                            </Badge>
                          )}
                          {!stallPrediction.needsHumanReview &&
                            (stallPrediction.predictionSet?.length ?? 0) > 0 && (
                              <Badge variant="safe">AI 结论明确</Badge>
                            )}
                          <span className="text-sm font-semibold">
                            关键高危违规概率：
                            <span className="ml-1 font-mono text-[#6366F1]">
                              {((stallPrediction.criticalProbability ?? 0) * 100).toFixed(1)}%
                            </span>
                          </span>
                        </div>
                        {stallPrediction.levelDescription && (
                          <p className="text-xs text-muted-foreground">
                            {stallPrediction.levelDescription}
                          </p>
                        )}
                      </div>
                    </div>

                    <div className="grid gap-4 md:grid-cols-2">
                      <div className="rounded-2xl border border-border bg-background/60 p-3">
                        <RiskGaugeChart
                          score={stallPrediction.riskScore}
                          title={`置信度 ${((stallPrediction.confidence ?? 0) * 100).toFixed(1)}%`}
                          height={200}
                        />
                      </div>
                      <div className="rounded-2xl border border-border bg-background/60 p-4">
                        <div className="mb-2 text-xs font-semibold">四级风险分布概率</div>
                        <ProbabilityBars
                          items={stallPrediction.classProbabilities}
                          accent="indigo"
                          maxItems={4}
                        />
                      </div>
                    </div>

                    <TokenAttentionHighlighter
                      tokens={stallPrediction.tokenAttentions}
                      title="现场巡检高危关键词元注意力权重 (中英对照)"
                    />

                    <Card className="shadow-none">
                      <CardHeader className="pb-2">
                        <CardTitle className="text-sm">档口多维特征自注意力贡献</CardTitle>
                      </CardHeader>
                      <CardContent>
                        <ProbabilityBars
                          items={stallPrediction.featureAttentions}
                          accent="indigo"
                          maxItems={8}
                        />
                      </CardContent>
                    </Card>
                  </>
                )}
              </CardContent>
            </Card>
          </div>

          {/* Right Form Sidebar */}
          <div className="lg:col-span-5">
            <Card className="sticky top-20">
              <CardHeader>
                <CardTitle className="text-base">巡检输入与历史指标参数</CardTitle>
                <CardDescription>支持一键切换典型隐患文本快速对比模型响应</CardDescription>
              </CardHeader>
              <CardContent>
                <form onSubmit={handleEvaluateStall} className="space-y-4">
                  <div className="space-y-1.5">
                    <label className="text-xs font-semibold">现场检查与违规描述（支持中英文）</label>
                    <Textarea
                      rows={3}
                      value={evalDto.violationText || ''}
                      onChange={(e) =>
                        setEvalDto({ ...evalDto, violationText: e.target.value })
                      }
                      placeholder="描述后厨温控、生熟分离、虫害隐患或合规情况..."
                    />
                    <div className="flex flex-wrap gap-1.5 pt-1">
                      {VIOLATION_PRESETS.map((p) => (
                        <button
                          key={p.label}
                          type="button"
                          onClick={() =>
                            setEvalDto((prev) => ({
                              ...prev,
                              dishName: p.dishName,
                              storageTemp: p.storageTemp,
                              violationText: p.text,
                              prevAvgRiskScore: p.score,
                              prevHighRiskCount: p.highRiskCount,
                              prevCriticalRate: p.critRate,
                            }))
                          }
                          className="rounded-full border border-border bg-background px-2.5 py-1 text-[11px] font-medium hover:border-primary/60 hover:bg-secondary/50"
                        >
                          {p.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="grid gap-3 sm:grid-cols-2">
                    <div className="space-y-1">
                      <label className="text-xs font-medium">业态类型</label>
                      <Select
                        value={evalDto.facilityCategory}
                        onChange={(e) =>
                          setEvalDto({ ...evalDto, facilityCategory: e.target.value })
                        }
                      >
                        <option value="school_canteen_institution">集体食堂 / 校园档口</option>
                        <option value="restaurant_asian">中式热炒 / 亚洲餐饮</option>
                        <option value="cafe_bakery_drinks">饮品 / 烘焙甜点</option>
                        <option value="fast_food_deli">快餐 / 熟食轻食</option>
                        <option value="restaurant_general">综合社会餐厅</option>
                      </Select>
                    </div>
                    <div className="space-y-1">
                      <label className="text-xs font-medium">巡检业务类型</label>
                      <Select
                        value={evalDto.inspectionCategory}
                        onChange={(e) =>
                          setEvalDto({ ...evalDto, inspectionCategory: e.target.value })
                        }
                      >
                        <option value="routine_cycle">例行周期检查</option>
                        <option value="re_inspection">隐患复检</option>
                        <option value="complaint">投诉举报核查</option>
                        <option value="license_pre_open">开业许可前核验</option>
                      </Select>
                    </div>
                  </div>

                  <div className="space-y-2">
                    <div className="flex justify-between text-xs">
                      <span className="font-medium">历史平均风险分 (0-100)</span>
                      <span className="font-mono font-bold">
                        {evalDto.prevAvgRiskScore ?? 20}
                      </span>
                    </div>
                    <Slider
                      min={0}
                      max={100}
                      step={2}
                      value={[evalDto.prevAvgRiskScore ?? 20]}
                      onValueChange={([v]) =>
                        setEvalDto({ ...evalDto, prevAvgRiskScore: v })
                      }
                    />
                  </div>

                  <div className="space-y-2">
                    <div className="flex justify-between text-xs">
                      <span className="font-medium">历史关键违规率</span>
                      <span className="font-mono font-bold">
                        {((evalDto.prevCriticalRate ?? 0) * 100).toFixed(0)}%
                      </span>
                    </div>
                    <Slider
                      min={0}
                      max={1}
                      step={0.05}
                      value={[evalDto.prevCriticalRate ?? 0]}
                      onValueChange={([v]) =>
                        setEvalDto({ ...evalDto, prevCriticalRate: v })
                      }
                    />
                  </div>

                  <div className="grid grid-cols-3 gap-2">
                    <div className="space-y-1">
                      <label className="text-[11px] font-medium">基础等级(1-3)</label>
                      <Input
                        type="number"
                        min={1}
                        max={3}
                        value={evalDto.baselineRiskTier ?? 2}
                        onChange={(e) =>
                          setEvalDto({
                            ...evalDto,
                            baselineRiskTier: Number(e.target.value),
                          })
                        }
                      />
                    </div>
                    <div className="space-y-1">
                      <label className="text-[11px] font-medium">历史违规次数</label>
                      <Input
                        type="number"
                        min={0}
                        value={evalDto.prevHighRiskCount ?? 0}
                        onChange={(e) =>
                          setEvalDto({
                            ...evalDto,
                            prevHighRiskCount: Number(e.target.value),
                          })
                        }
                      />
                    </div>
                    <div className="space-y-1">
                      <label className="text-[11px] font-medium">距上次(天)</label>
                      <Input
                        type="number"
                        min={0}
                        value={evalDto.daysSinceLast ?? 60}
                        onChange={(e) =>
                          setEvalDto({
                            ...evalDto,
                            daysSinceLast: Number(e.target.value),
                          })
                        }
                      />
                    </div>
                  </div>

                  <Button type="submit" variant="ai" className="w-full" disabled={evaluatingStall}>
                    <Sparkles className="h-4 w-4" />
                    {evaluatingStall ? '正在智能研判中...' : '运行智能巡检评估'}
                  </Button>
                </form>
              </CardContent>
            </Card>
          </div>
        </div>
      </TabsContent>

      {/* Rectification Modal */}
      <Dialog open={Boolean(rectifyItem)} onOpenChange={(o) => !o && setRectifyItem(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {isAdmin ? '监管复核与隐患结案' : '商户提交整改反馈'} · #{rectifyItem?.inspectionId}
            </DialogTitle>
            <DialogDescription>
              {rectifyItem?.stallName} · {rectifyItem?.dishName}
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleRectifySubmit} className="space-y-4">
            <div className="space-y-1.5">
              <label className="text-xs font-semibold">
                {isAdmin ? '监管复核结论状态' : '流转状态（商户仅可提交待复核）'}
              </label>
              <Select
                value={rectifyStatus}
                disabled={!isAdmin}
                onChange={(e) =>
                  setRectifyStatus(
                    e.target.value as 'SUBMITTED' | 'RECTIFIED' | 'REJECTED' | 'DISMISSED'
                  )
                }
              >
                {isAdmin ? (
                  <>
                    <option value="RECTIFIED">RECTIFIED · 复核通过，已整改销号</option>
                    <option value="REJECTED">REJECTED · 复核不通过，驳回档口重改</option>
                    <option value="DISMISSED">DISMISSED · 复核安全豁免</option>
                  </>
                ) : (
                  <option value="SUBMITTED">SUBMITTED · 提交整改说明，等待监管员复核</option>
                )}
              </Select>
            </div>
            <div className="space-y-1.5">
              <label className="text-xs font-semibold">
                {isAdmin ? '监管复核意见与验收依据' : '档口整改措施与落实说明'}
              </label>
              <Textarea
                rows={3}
                value={rectifyRemark}
                onChange={(e) => setRectifyRemark(e.target.value)}
                placeholder={
                  isAdmin ? '填写现场复查结果、通过或驳回原因...' : '填写配方更换、温控校准或消杀整改落实情况...'
                }
              />
            </div>
            <div className="flex justify-end gap-2">
              <Button type="button" variant="outline" onClick={() => setRectifyItem(null)}>
                取消
              </Button>
              <Button type="submit" disabled={rectifying}>
                <CheckCircle2 className="h-4 w-4" />
                {rectifying ? '提交中...' : isAdmin ? '确认复核结论' : '提交整改待复核'}
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>

      {/* Run Auto Inspection Modal */}
      <Dialog open={runOpen} onOpenChange={setRunOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>发起菜品智能巡检并自动建档</DialogTitle>
            <DialogDescription>
              调用 /ml-inspection/run，检出中高危隐患将自动下发 PENDING 整改工单
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleRunAutoInspection} className="space-y-4">
            <div className="space-y-1.5">
              <label className="text-xs font-semibold">选择抽检菜品 / 商品</label>
              <DomainFilterBar
                compact
                value={runDishDomain}
                onChange={(next) => {
                  setRunDishKw('')
                  setRunDishDomain(next)
                }}
              />
              <div className="relative">
                <Search className="pointer-events-none absolute left-2.5 top-2.5 h-3.5 w-3.5 text-muted-foreground" />
                <Input
                  value={runDishKw}
                  onChange={(e) => setRunDishKw(e.target.value)}
                  placeholder="输入菜品或OFF商品关键词快速筛选..."
                  className="h-8 pl-8 text-xs"
                />
              </div>
              <Select
                value={String(runDishId)}
                onChange={(e) => setRunDishId(Number(e.target.value))}
              >
                {dishes.map((d) => (
                  <option key={d.id} value={String(d.id)}>
                    [{d.dataDomain || 'CN'}] {d.dishName} ({d.category} · {d.storageTemp})
                  </option>
                ))}
              </Select>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1">
                <label className="text-xs font-medium">现场存放时长 (小时)</label>
                <Input
                  type="number"
                  min={0}
                  step={0.5}
                  value={runHours}
                  onChange={(e) => setRunHours(Number(e.target.value))}
                />
              </div>
              <div className="space-y-1">
                <label className="text-xs font-medium">环境温度 (℃)</label>
                <Input
                  type="number"
                  value={runTemp}
                  onChange={(e) => setRunTemp(Number(e.target.value))}
                />
              </div>
            </div>

            <div className="flex justify-end gap-2">
              <Button type="button" variant="outline" onClick={() => setRunOpen(false)}>
                取消
              </Button>
              <Button type="submit" disabled={runningAuto}>
                <Play className="h-4 w-4" />
                {runningAuto ? '执行中...' : '运行巡检并建档'}
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>

      {/* Human-in-the-Loop AI Review Feedback Modal */}
      <Dialog open={Boolean(reviewTarget)} onOpenChange={(o) => !o && setReviewTarget(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              AI 巡检预警人工核验与纠偏 · #{reviewTarget?.inspectionId}
            </DialogTitle>
            <DialogDescription>
              {reviewTarget?.stallName} · {reviewTarget?.dishName}（AI 原判定：{reviewTarget?.mlPredictedLevel}，风险分 {reviewTarget?.compositeRiskScore}）
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleSubmitReview} className="space-y-4">
            <div className="space-y-1.5">
              <label className="text-xs font-semibold">人工核验结论</label>
              <Select
                value={reviewVerdict}
                onChange={(e) => {
                  const v = e.target.value as 'ACCURATE' | 'FALSE_POSITIVE' | 'FALSE_NEGATIVE'
                  setReviewVerdict(v)
                  if (v === 'ACCURATE' && reviewTarget) {
                    setReviewCorrectedLevel(reviewTarget.mlPredictedLevel)
                  } else if (v === 'FALSE_POSITIVE') {
                    setReviewCorrectedLevel('LOW_RISK')
                  } else if (v === 'FALSE_NEGATIVE') {
                    setReviewCorrectedLevel('HIGH_HAZARD')
                  }
                }}
              >
                <option value="ACCURATE">ACCURATE · 确认 AI 判准（现场核查一致）</option>
                <option value="FALSE_POSITIVE">FALSE_POSITIVE · 标记误报偏严（工艺已消除隐患）</option>
                <option value="FALSE_NEGATIVE">FALSE_NEGATIVE · 标记漏报偏松（现场发现隐蔽风险）</option>
              </Select>
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-semibold">人工确认的实际风险等级</label>
              <Select
                value={reviewCorrectedLevel}
                onChange={(e) => setReviewCorrectedLevel(e.target.value as InspectionRiskLevel)}
              >
                <option value="HIGH_HAZARD">HIGH_HAZARD · 高危警报</option>
                <option value="MEDIUM_RISK">MEDIUM_RISK · 中度隐患</option>
                <option value="LOW_RISK">LOW_RISK · 低度关注</option>
                <option value="SAFE">SAFE · 安全正常</option>
              </Select>
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-semibold">现场复核依据与备注说明</label>
              <Textarea
                rows={3}
                value={reviewNote}
                onChange={(e) => setReviewNote(e.target.value)}
                placeholder="记录现场快检、留样核查或工艺豁免依据..."
              />
            </div>

            <div className="flex justify-end gap-2">
              <Button type="button" variant="outline" onClick={() => setReviewTarget(null)}>
                取消
              </Button>
              <Button type="submit" disabled={submittingReview}>
                <CheckCircle2 className="h-4 w-4" />
                {submittingReview ? '保存中...' : '保存人工核验记录'}
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>
    </Tabs>
  )
}
