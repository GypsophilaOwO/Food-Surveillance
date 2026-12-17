import { useCallback, useEffect, useReducer, useState, type FormEvent } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import {
  AlertTriangle,
  ArrowUpRight,
  BookOpen,
  CheckCircle2,
  ClipboardCheck,
  FilePlus2,
  Flame,
  Play,
  Plus,
  Printer,
  Radar,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Store,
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
import { SmartSearchInput } from '@/components/ui/smart-search-input'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Textarea } from '@/components/ui/textarea'
import { useAuth } from '@/context/AuthContext'
import { useLatestQuery } from '@/hooks/useLatestQuery'
import { InspectionEvidenceDialog, ReviewEvidence } from './InspectionEvidence'
import { useInspectionEvidence } from './useInspectionEvidence'
import { notifyInspection, useInspectionWrite } from '@/lib/inspection'
import { ApiError } from '@/api/client'
import { notify } from '@/lib/notify'
import { formatDateTime, formatPercent } from '@/lib/utils'
import type {
  AiReviewQueueItemVO,
  BatchRiskScanItemVO,
  BatchRiskScanResultVO,
  CanteenStall,
  InspectionDetailJoinItem,
  InspectionRiskLevel,
  MlPredictionResultVO,
  StallInspectionCheckDTO,
  StallInspectionProfileVO,
  StallWorkOrderCreateResultVO,
} from '@/types'

const PAGE_SIZE = 8
const REVIEW_PAGE_SIZE = 10

const INSPECTION_STATUS_META: Record<
  string,
  { label: string; variant: 'warn' | 'ai' | 'danger' | 'safe' | 'outline' }
> = {
  REVIEW_REQUIRED: { label: '待人工核验', variant: 'warn' },
  PENDING: { label: '待整改', variant: 'warn' },
  SUBMITTED: { label: '待监管复核', variant: 'ai' },
  REJECTED: { label: '驳回重改', variant: 'danger' },
  RECTIFIED: { label: '已整改销号', variant: 'safe' },
  DISMISSED: { label: '已复核豁免', variant: 'outline' },
}

const RISK_LEVEL_ZH: Record<string, string> = {
  HIGH_HAZARD: '高危警报',
  MEDIUM_RISK: '中度隐患',
  LOW_RISK: '低度关注',
  SAFE: '安全正常',
}

type GradedReview = AiReviewQueueItemVO & { mlPredictedLevel: InspectionRiskLevel }

function hasOriginalGrade(item: AiReviewQueueItemVO): item is GradedReview {
  return typeof item.mlPredictedLevel === 'string' && Object.hasOwn(RISK_LEVEL_ZH, item.mlPredictedLevel)
}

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
    label: '严重虫害与四季豆未煮透',
    dishName: '干煸四季豆肉沫',
    storageTemp: '常温备餐台',
    text: '后厨操作间发现蟑螂鼠迹，扁豆四季豆未充分烧熟煮透且加工肉类防腐添加剂台账缺失',
    score: 72,
    highRiskCount: 4,
    critRate: 0.65,
  },
  {
    label: '湿米粉/木耳久泡米酵菌酸',
    dishName: '广式炒湿河粉',
    storageTemp: '常温隔夜浸泡',
    text: '鲜湿河粉与泡发木耳室温久泡超过12小时且未冷藏，现场有轻微酸败异味，存在米酵菌酸致命毒素风险',
    score: 76,
    highRiskCount: 3,
    critRate: 0.55,
  },
  {
    label: '留样不足与餐具洗涤剂超标',
    dishName: '食堂大锅窗口留样与复用铁盘抽检',
    storageTemp: '留样专柜2-6℃',
    text: '高校食堂未按规定留样，留样不足125g且未留存48小时；复用餐饮具抽检检出阴离子合成洗涤剂超标',
    score: 68,
    highRiskCount: 2,
    critRate: 0.45,
  },
  {
    label: '非法添加与防腐剂超范围',
    dishName: '广式腊味煲仔饭',
    storageTemp: '保温>60℃',
    text: '后厨调味区发现无标签工业硼砂与超范围使用脱氢乙酸钠防腐剂，腌腊肉亚硝酸盐台账缺失',
    score: 82,
    highRiskCount: 3,
    critRate: 0.6,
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
  ACCURATE: '确认原判',
  FALSE_POSITIVE: '原判偏高',
  FALSE_NEGATIVE: '原判偏低',
}

export function StallInspectionPage() {
  const { user, isAdmin, isStaffOrAdmin } = useAuth()
  const saveInspection = useInspectionWrite(mlInspectionApi.run)
  const saveEvaluation = useInspectionWrite(mlInspectionApi.createFromEvaluation)
  const runBatch = useInspectionWrite(aiGovernanceApi.runBatchScan)
  const saveReview = useInspectionWrite(aiGovernanceApi.submitReviewFeedback)
  const navigate = useNavigate()
  const [searchParams, setSearchParams] = useSearchParams()
  const rawTab = searchParams.get('tab') || 'ledger'
  const activeTab =
    isStaffOrAdmin && (rawTab === 'batch-scan' || rawTab === 'review' || rawTab === 'evaluate')
      ? rawTab
      : 'ledger'
  const [policyThreshold, setPolicyThreshold] = useState<number>(55)

  const [stalls, setStalls] = useState<CanteenStall[]>([])
  const [directoryFailed, setDirectoryFailed] = useState(false)
  const lockedId = user?.role === 'STALL_STAFF' ? user.stallId : undefined
  const boundStall = lockedId ? stalls.find(s => s.id === lockedId) : undefined
  const boundDomain = boundStall ? (boundStall.dataDomain === 'US' ? 'US' : 'CN') : undefined

  const parseDomain = (raw: string | null, fallback: DataDomainFilter = 'CN'): DataDomainFilter => {
    if (!raw) return fallback
    const up = raw.toUpperCase()
    if (up === 'ALL') return ''
    if (up === 'CN' || up === 'US') return up
    return fallback
  }

  const [dataDomain, setDataDomain] = useState<DataDomainFilter>(() => {
    const pDomain = searchParams.get('domain')
    if (pDomain !== null) return parseDomain(pDomain, 'CN')
    const hasFilter = Boolean(searchParams.get('keyword') || searchParams.get('stallId'))
    return hasFilter ? '' : 'CN'
  })
  const [stallFilter, setStallFilter] = useState(() => searchParams.get('stallId') || '')
  const [statusFilter, setStatusFilter] = useState(() => searchParams.get('status') || '')
  const [levelFilter, setLevelFilter] = useState(() => searchParams.get('level') || '')
  const [keyword, setKeyword] = useState(() => searchParams.get('keyword') || '')
  const [page, setPage] = useState(1)
  const [requestedReviewDomain, setReviewDomain] = useState<DataDomainFilter>(() =>
    searchParams.get('tab') === 'review' ? parseDomain(searchParams.get('domain'), '') : '',
  )
  const [reviewStatusFilter, setReviewStatusFilter] = useState<string>(
    () => searchParams.get('reviewStatus') || '',
  )
  const [reviewPage, setReviewPage] = useState<number>(1)

  const [lastSearch, setLastSearch] = useState(searchParams)
  if (lastSearch !== searchParams) {
    setLastSearch(searchParams)
    const pDomain = searchParams.get('domain')
    const pTab = searchParams.get('tab')
    const pStall = searchParams.get('stallId')
    const pStatus = searchParams.get('status')
    const pLevel = searchParams.get('level')
    const pKw = searchParams.get('keyword')
    const pReviewStatus = searchParams.get('reviewStatus')
    if (pDomain !== null) {
      const parsed = parseDomain(pDomain, 'CN')
      setDataDomain(parsed)
      if (pTab === 'review') {
        setReviewDomain(parseDomain(pDomain, ''))
        setReviewPage(1)
      }
    } else if (pKw || pStall) {
      setDataDomain('')
    }
    if (pStall !== null) setStallFilter(pStall)
    if (pStatus !== null) setStatusFilter(pStatus)
    if (pLevel !== null) setLevelFilter(pLevel)
    if (pKw !== null) setKeyword(pKw)
    if (pReviewStatus !== null) {
      setReviewStatusFilter(pReviewStatus)
      setReviewPage(1)
    }
    if (pDomain || pStall || pStatus || pLevel || pKw) setPage(1)
  }

  const [rectifyItem, setRectifyItem] = useState<InspectionDetailJoinItem | null>(null)
  const [rectifyStatus, setRectifyStatus] = useState<'SUBMITTED' | 'RECTIFIED' | 'REJECTED' | 'DISMISSED'>('SUBMITTED')
  const [rectifyRemark, setRectifyRemark] = useState('已完成配方整改与温控设备校准，请监管复核')
  const [rectifying, setRectifying] = useState(false)

  const [runOpen, setRunOpen] = useState(false)
  const [preferredDishId, setRunDishId] = useState<number>()
  const [runRetry, setRunRetry] = useState(0)
  const [requestedDishDomain, setRunDishDomain] = useState<DataDomainFilter>('CN')
  const runDishDomain = boundDomain ?? requestedDishDomain
  const [runDishKw, setRunDishKw] = useState('')
  const [runHours, setRunHours] = useState<number>(1)
  const [runTemp, setRunTemp] = useState<number>(24)
  const [runningAuto, setRunningAuto] = useState(false)

  const [evalDto, setEvalDto] = useState<StallInspectionCheckDTO>({
    stallId: user?.role === 'STALL_STAFF' && user?.stallId ? user.stallId : 1,
    dishName: '',
    storageTemp: '',
    facilityCategory: 'other',
    inspectionCategory: 'routine_cycle',
    baselineRiskTier: 2,
    prevInspections: 3,
    prevHighRiskCount: 1,
    prevAvgRiskScore: 36,
    prevCriticalRate: 0.25,
    daysSinceLast: 60,
    violationText: '',
  })
  const [evalDishId, setEvalDishId] = useState<number | undefined>(undefined)
  const [evalStallProfile, setEvalStallProfile] = useState<StallInspectionProfileVO | null>(null)
  const [profileRequest, requestProfile] = useState({ revision: 0, chooseDish: false })
  const [profileFailure, setProfileFailure] = useState(false)
  const loadingStallProfile = !evalStallProfile && !profileFailure
  const [profileSynced, setProfileSynced] = useState(false)
  const [evaluatingStall, setEvaluatingStall] = useState(false)
  const [assessment, setAssessment] = useState<{
    input: StallInspectionCheckDTO
    dishId?: number
    prediction: MlPredictionResultVO
  } | null>(null)
  // 表单有改动就隐藏旧结论，即使旧请求恰好在此时返回，也不能把它转成新工单。
  const stallPrediction = assessment?.input === evalDto && assessment.dishId === evalDishId
    ? assessment.prediction : null
  const [creatingWorkOrder, setCreatingWorkOrder] = useState(false)
  const [createdWorkOrder, setCreatedWorkOrder] = useState<StallWorkOrderCreateResultVO | null>(null)
  const [printedAt, setPrintedAt] = useState('')

  // Scenario Batch Scan state
  const [requestedScanDomain, setScanDomain] = useState<DataDomainFilter>('CN')
  const [requestedScanStall, setScanStallId] = useState('')
  const scanDomain = boundDomain ?? requestedScanDomain
  const scanStallId = lockedId ? String(lockedId) : requestedScanStall
  const [scanTemp, setScanTemp] = useState<number>(34)
  const [scanHours, setScanHours] = useState<number>(4)
  const [scanMaxDishes, setScanMaxDishes] = useState<number>(24)
  const [scanAutoOrder, setScanAutoOrder] = useState<boolean>(false)
  const [scanningBatch, setScanningBatch] = useState(false)
  const [batchResult, setBatchResult] = useState<BatchRiskScanResultVO | null>(null)
  const [dispatchingDishId, setDispatchingDishId] = useState<number | null>(null)

  // Human-in-the-Loop AI Review state
  const [requestedReviewStall, setReviewStallId] = useState('')
  const reviewDomain = boundDomain ?? requestedReviewDomain
  const reviewStallId = lockedId ? String(lockedId) : requestedReviewStall
  const [reviewKeyword, setReviewKeyword] = useState<string>('')
  const [reviewTarget, setReviewTarget] = useState<GradedReview | null>(null)
  const [evidenceId, setEvidenceId] = useState<number | null>(null)
  const reviewEvidence = useInspectionEvidence(reviewTarget?.inspectionId ?? null)
  const [reviewConflict, setReviewConflict] = useState('')
  const [reviewUnconfirmed, setReviewUnconfirmed] = useState(false)
  const latestDecision = reviewEvidence.data?.reviews.at(-1) ?? reviewEvidence.data?.legacyFeedback
  const evidenceOutdated = reviewTarget && reviewEvidence.data && (
    !reviewEvidence.data.reviewVersion || !!reviewConflict ||
    (latestDecision?.verdict ?? null) !== (reviewTarget.humanVerdict ?? null) ||
    (latestDecision?.correctedLevel ?? null) !== (reviewTarget.correctedLevel ?? null) ||
    reviewEvidence.data.original.level !== reviewTarget.mlPredictedLevel ||
    reviewEvidence.data.status !== reviewTarget.inspectionStatus
  )
  const [reviewVerdict, setReviewVerdict] = useState<'ACCURATE' | 'FALSE_POSITIVE' | 'FALSE_NEGATIVE'>('ACCURATE')
  const [reviewCorrectedLevel, setReviewCorrectedLevel] = useState<InspectionRiskLevel>('HIGH_HAZARD')
  const [reviewNote, setReviewNote] = useState('')
  const [reviewSyncWorkOrder, setReviewSyncWorkOrder] = useState<boolean>(true)
  const [submittingReview, setSubmittingReview] = useState(false)

  const handlePrintReport = () => {
    setPrintedAt(new Date().toLocaleString('zh-CN'))
    window.setTimeout(() => window.print(), 40)
  }

  const queryList = useCallback((signal: AbortSignal) => mlInspectionApi.pageDetails({
    page, size: PAGE_SIZE, stallId: stallFilter ? Number(stallFilter) : undefined,
    status: statusFilter || undefined, level: levelFilter || undefined,
    keyword: keyword.trim() || undefined, dataDomain: dataDomain || undefined,
  }, signal), [page, stallFilter, statusFilter, levelFilter, keyword, dataDomain])
  const list = useLatestQuery(queryList, keyword.trim() ? 200 : 0)
  const rows = list.data?.records ?? []
  const totalCount = list.data?.total ?? 0

  useEffect(() => {
    const loadPolicy = () => {
      aiGovernanceApi
        .getPolicy()
        .then((p) => {
          if (p?.pendingOrderThreshold != null) {
            setPolicyThreshold(Number(p.pendingOrderThreshold))
          }
          if (p?.defaultScanTemp != null) setScanTemp(Number(p.defaultScanTemp))
          if (p?.defaultScanHours != null) setScanHours(Number(p.defaultScanHours))
        })
        .catch(() => {})
    }
    loadPolicy()
    window.addEventListener('foodsec:policy-updated', loadPolicy)
    return () => window.removeEventListener('foodsec:policy-updated', loadPolicy)
  }, [])

  const [stallRevision, refreshStalls] = useReducer((revision: number) => revision + 1, 0)
  useEffect(() => {
    let active = true
    stallApi.list().then(items => {
      if (!active) return
      setStalls(items)
      setDirectoryFailed(false)
    }).catch(() => { if (active) setDirectoryFailed(true) })
    return () => { active = false }
  }, [stallRevision])

  const selectedStallId = lockedId ?? evalDto.stallId
  const targetStallId = stalls.find(s => s.id === selectedStallId)?.id ?? (lockedId ? undefined : stalls[0]?.id)
  const profileTarget = activeTab === 'evaluate' && isStaffOrAdmin ? targetStallId : undefined
  useEffect(() => {
    if (!profileTarget || evalStallProfile?.stallId === profileTarget) return
    let current = true
    mlInspectionApi.getStallProfile(profileTarget).then(profile => {
      if (!current) return
      if (profile.stallId !== profileTarget) throw new Error('档口编号不符')
      const dish = profileRequest.chooseDish ? profile.sampleDishes?.[0] : undefined
      setEvalStallProfile(profile)
      setProfileFailure(false)
      setProfileSynced(true)
      setEvalDto(prev => ({
        ...prev,
        stallId: profileTarget,
        facilityCategory: profile.facilityCategory || 'other',
        baselineRiskTier: profile.baselineRiskTier,
        prevInspections: profile.prevInspections,
        prevHighRiskCount: profile.prevHighRiskCount,
        prevAvgRiskScore: profile.prevAvgRiskScore,
        prevCriticalRate: profile.prevCriticalRate,
        daysSinceLast: profile.daysSinceLast,
        ...(dish ? { dishName: dish.dishName, storageTemp: dish.storageTemp || '' } : {}),
      }))
      if (dish) setEvalDishId(dish.id)
    }).catch(() => {
      if (current) setProfileFailure(true)
    })
    return () => { current = false }
  }, [profileTarget, profileRequest, evalStallProfile?.stallId])

  function reloadProfile(chooseDish: boolean) {
    setEvalStallProfile(null)
    setProfileFailure(false)
    setProfileSynced(false)
    requestProfile(prev => ({revision: prev.revision + 1, chooseDish}))
  }

  const queryReview = useCallback((signal: AbortSignal) => aiGovernanceApi.getReviewQueuePage({
    page: reviewPage, size: REVIEW_PAGE_SIZE, dataDomain: reviewDomain || undefined,
    stallId: reviewStallId ? Number(reviewStallId) : undefined,
    reviewStatus: reviewStatusFilter || undefined, keyword: reviewKeyword.trim() || undefined,
  }, signal), [reviewPage, reviewDomain, reviewStallId, reviewStatusFilter, reviewKeyword])
  const queryStats = useCallback((signal: AbortSignal) =>
    aiGovernanceApi.getAnalytics(reviewDomain || undefined, signal), [reviewDomain])
  const reviews = useLatestQuery(activeTab === 'review' ? queryReview : null, reviewKeyword.trim() ? 200 : 0)
  const stats = useLatestQuery(activeTab === 'review' ? queryStats : null)
  const reviewQueue = reviews.data?.records ?? []
  const reviewTotal = reviews.data?.total ?? 0
  const reviewAnalytics = stats.data

  const refreshQueues = () => {
    list.reload()
    reviews.reload()
    stats.reload()
    refreshStalls()
  }

  const canQueryDishes = runOpen && isStaffOrAdmin && (isAdmin || !!user?.stallId)
  const loadRunDishes = useCallback((signal: AbortSignal) => dishApi.page({
    page: 1,
    size: 50,
    status: 1,
    stallId: isAdmin ? undefined : user?.stallId ?? undefined,
    keyword: runDishKw.trim() || undefined,
    dataDomain: runDishDomain || undefined,
    latest: true,
  }, signal), [isAdmin, user?.stallId, runDishKw, runDishDomain])
  const runQuery = useLatestQuery(canQueryDishes ? loadRunDishes : null, runDishKw.trim() ? 220 : 0, runRetry)
  const dishes = runQuery.data?.records ?? []
  // 只允许使用当前这次查询实际返回的在售记录。
  const runDishId = dishes.find(d => d.id === preferredDishId)?.id ?? dishes[0]?.id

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
      refreshQueues()
    } catch {
      // 错误提示由全局拦截器统一展示
    } finally {
      setRectifying(false)
    }
  }

  const handleRunAutoInspection = async (e: FormEvent) => {
    e.preventDefault()
    if (runningAuto) return
    if (!runDishId) {
      notify('当前暂无可抽检的在售菜品', { variant: 'warning' })
      return
    }
    setRunningAuto(true)
    try {
      const report = await saveInspection({
        dishId: runDishId,
        currentStorageHours: runHours,
        currentEnvTemp: runTemp,
      })
      if (!notifyInspection(report)) return
      setRunOpen(false)
      if (page === 1) {
        refreshQueues()
      } else {
        setPage(1)
        refreshStalls()
      }
    } catch {
      // 错误提示由全局拦截器统一展示
    } finally {
      setRunningAuto(false)
    }
  }

  const handleEvaluateStall = async (e?: FormEvent) => {
    e?.preventDefault()
    if (!evalStallProfile || evalStallProfile.stallId !== evalDto.stallId) return
    if (!evalDto.violationText?.trim()) {
      notify('请填写现场检查描述', { variant: 'warning' })
      return
    }
    setAssessment(null)
    setEvaluatingStall(true)
    setCreatedWorkOrder(null)
    try {
      const res = await mlInspectionApi.evaluateStall(evalDto)
      setAssessment({ input: evalDto, dishId: evalDishId, prediction: res })
      notify('档口现场巡检 AI 研判完成', {
        description: res.needsHumanReview && res.predictedLevel === 'SAFE'
          ? '现有信息不足以确认安全，请核对原始记录并提交人工核验。'
          : `预测定级：${RISK_LEVEL_ZH[res.predictedLevel] || res.predictedLevel}（风险分 ${res.riskScore}）`,
        variant: res.needsHumanReview || res.predictedLevel === 'HIGH_HAZARD' ? 'warning' : 'success',
      })
    } catch {
      // 错误提示由全局拦截器统一展示
    } finally {
      setEvaluatingStall(false)
    }
  }

  const handleCreateWorkOrderFromEval = async () => {
    if (!stallPrediction || !evalDto.stallId || createdWorkOrder || creatingWorkOrder) return
    if (!evalDishId && !evalDto.dishName?.trim()) {
      notify('建档前请选择该档口的在售菜品并重新研判', { variant: 'warning' })
      return
    }
    setCreatingWorkOrder(true)
    try {
      const isRisky =
        stallPrediction.predictedLevel === 'HIGH_HAZARD' ||
        stallPrediction.predictedLevel === 'MEDIUM_RISK' ||
        stallPrediction.riskScore >= policyThreshold
      const created = await saveEvaluation({
        stallId: evalDto.stallId,
        evaluation: evalDto,
        needsHumanReview: stallPrediction.needsHumanReview ?? undefined,
        modelArchitecture: stallPrediction.modelArchitecture ?? undefined,
        dishId: evalDishId,
        dishName: evalDto.dishName,
        storageTemp: evalDto.storageTemp,
        violationText: evalDto.violationText,
        predictedLevel: stallPrediction.predictedLevel,
        riskScore: stallPrediction.riskScore,
        confidence: stallPrediction.confidence ?? undefined,
        externalHazardCategoryZh: stallPrediction.externalHazardCategoryZh || undefined,
        matchedGuideCodes: stallPrediction.matchedCcpGuides?.map((g) => g.hazardCode),
        forcePending: isRisky,
      })
      if (!notifyInspection(created)) return
      setCreatedWorkOrder(created)
      if (page === 1) {
        refreshQueues()
      } else {
        setPage(1)
        refreshStalls()
      }
    } catch {
      // 错误提示由全局拦截器统一展示
    } finally {
      setCreatingWorkOrder(false)
    }
  }

  const handleRunBatchScan = async (e: FormEvent) => {
    e.preventDefault()
    setScanningBatch(true)
    try {
      const res = await runBatch({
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
        }${res.reviewRequiredRecords ? `，待人工核验 ${res.reviewRequiredRecords} 条` : ''}${res.failedWorkOrders ? `，建档失败 ${res.failedWorkOrders} 条` : ''}`,
        variant: res.failedWorkOrders || res.reviewRequiredRecords || res.highHazardCount > 0 ? 'warning' : 'success',
      })
      if (res.createdWorkOrders > 0 || res.reviewRequiredRecords > 0) {
        if (page === 1) {
          refreshQueues()
        } else {
          setPage(1)
          refreshStalls()
        }
      }
    } catch {
      // 错误提示由全局拦截器统一展示
    } finally {
      setScanningBatch(false)
    }
  }

  const handleDispatchSingleFromScan = async (item: BatchRiskScanItemVO) => {
    if (!batchResult) return
    setDispatchingDishId(item.dishId)
    try {
      const report = await saveInspection({
        dishId: item.dishId,
        currentEnvTemp: batchResult.envTemp,
        currentStorageHours: batchResult.storageHours,
      })
      if (!notifyInspection(report)) return
      const created = !report.deduplicated && report.inspectionStatus === 'PENDING'
      const waiting = !report.deduplicated && report.inspectionStatus === 'REVIEW_REQUIRED'
      setBatchResult((prev) =>
        prev === batchResult
          ? {
              ...prev,
              createdWorkOrders: prev.createdWorkOrders + Number(created),
              reviewRequiredRecords: prev.reviewRequiredRecords + Number(waiting),
              failedWorkOrders: prev.failedWorkOrders - Number(Boolean(item.workOrderError)),
              items: prev.items.map((it) =>
                it.dishId === item.dishId ? {
                  ...it,
                  workOrderCreated: created,
                  workOrderError: undefined,
                  inspectionId: report.inspectionId,
                  inspectionStatus: report.inspectionStatus ?? undefined,
                  effectiveLevel: report.effectiveLevel,
                  predictedLevel: report.mlPrediction?.predictedLevel ?? it.predictedLevel,
                  riskScore: report.mlPrediction?.riskScore ?? it.riskScore,
                  confidence: report.mlPrediction ? report.mlPrediction.confidence : it.confidence,
                  needsHumanReview: report.inspectionStatus === 'REVIEW_REQUIRED',
                  deduplicated: report.deduplicated,
                } : it,
              ),
            }
          : prev,
      )
      if (page === 1) {
        refreshQueues()
      } else {
        setPage(1)
        refreshStalls()
      }
    } catch {
      // 错误提示由全局拦截器统一展示
    } finally {
      setDispatchingDishId(null)
    }
  }

  const handleSubmitReview = async (e: FormEvent) => {
    e.preventDefault()
    if (!reviewTarget || !reviewEvidence.data?.reviewVersion || evidenceOutdated || submittingReview) return
    if (reviewTarget.inspectionStatus === 'REVIEW_REQUIRED' && !reviewNote.trim()) {
      notify('请填写人工核验依据', { variant: 'warning' })
      return
    }
    setSubmittingReview(true)
    try {
      await saveReview({
        inspectionId: reviewTarget.inspectionId,
        expectedVersion: reviewEvidence.data.reviewVersion,
        humanVerdict: reviewVerdict,
        correctedLevel: reviewCorrectedLevel,
        reviewNote: reviewNote.trim(),
        syncWorkOrder: reviewTarget.inspectionStatus === 'REVIEW_REQUIRED' || reviewVerdict === 'ACCURATE' || reviewSyncWorkOrder,
      })
      notify('AI 复核定案与纠偏已归档', {
        description: `工单 #${reviewTarget.inspectionId} · ${VERDICT_LABELS[reviewVerdict]}${
          reviewTarget.inspectionStatus === 'REVIEW_REQUIRED' ? '（已同步巡检状态）' : ''
        }`,
        variant: 'success',
      })
      setReviewTarget(null)
      refreshQueues()
    } catch (err) {
      if (err instanceof ApiError && err.code === 409) {
        setReviewConflict(err.message)
      } else if (!(err instanceof ApiError) || err.code >= 500) {
        setReviewUnconfirmed(true)
      }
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
      <div className="flex flex-col gap-3 xl:flex-row xl:items-center xl:justify-between no-print">
        <TabsList className="flex-nowrap overflow-x-auto w-fit max-w-full shrink-0">
          <TabsTrigger value="ledger" className="shrink-0 gap-1.5">
            <ClipboardCheck className="h-4 w-4" />
            <span>
              隐患排查台账 (<span className="tabular-nums">{totalCount}</span>)
            </span>
          </TabsTrigger>
          {isStaffOrAdmin && (
            <>
              <TabsTrigger value="batch-scan" className="shrink-0 gap-1.5">
                <Radar className="h-4 w-4" />
                情景批量排雷
              </TabsTrigger>
              <TabsTrigger value="review" className="shrink-0 gap-1.5">
                <UserCheck className="h-4 w-4" />
                AI 存疑复核台
              </TabsTrigger>
              <TabsTrigger value="evaluate" className="shrink-0 gap-1.5">
                <Sparkles className="h-4 w-4" />
                现场语义研判
              </TabsTrigger>
            </>
          )}
        </TabsList>

        <div className="flex shrink-0 items-center gap-2">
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
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-12">
            <SmartSearchInput
              scope="inspection"
              dataDomain={dataDomain}
              className="lg:col-span-3"
              value={keyword}
              onChange={(next) => {
                setKeyword(next)
                setPage(1)
              }}
              onSelectSuggestion={(item) => {
                if (
                  (item.dataDomain === 'CN' || item.dataDomain === 'US') &&
                  dataDomain &&
                  dataDomain !== item.dataDomain
                ) {
                  setDataDomain(item.dataDomain)
                  setStallFilter('')
                }
                if (item.entityType === 'STALL' && item.id) {
                  setKeyword('')
                  setStallFilter(String(item.id))
                  setPage(1)
                } else {
                  setKeyword(item.fillValue)
                  setPage(1)
                }
              }}
              placeholder="搜菜品 / 档口 / 拼音"
            />

            <Select
              className="lg:col-span-3"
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
              className="lg:col-span-2"
              value={statusFilter}
              onChange={(e) => {
                setStatusFilter(e.target.value)
                setPage(1)
              }}
            >
              <option value="">全部状态</option>
              <option value="OPEN">未闭环待办（待整改/复核/驳回）</option>
              <option value="REVIEW_REQUIRED">待人工核验（未扣分）</option>
              <option value="DEMO">演示记录（仅查看）</option>
              <option value="PENDING">待整改</option>
              <option value="SUBMITTED">待监管复核</option>
              <option value="RECTIFIED">复核已整改</option>
              <option value="REJECTED">复核驳回重改</option>
              <option value="DISMISSED">已复核安全</option>
            </Select>

            <Select
              className="lg:col-span-2"
              value={levelFilter}
              onChange={(e) => {
                setLevelFilter(e.target.value)
                setPage(1)
              }}
            >
              <option value="">全部定级</option>
              <option value="HIGH_HAZARD">高危警报</option>
              <option value="MEDIUM_RISK">中度隐患</option>
              <option value="LOW_RISK">低度关注</option>
              <option value="SAFE">安全正常</option>
            </Select>

            <Button
              type="button"
              variant="outline"
              className="lg:col-span-2"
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
            {list.error ? (
              <div role="alert" className="py-8 text-center text-sm">巡检台账加载失败
                <Button variant="outline" className="ml-3" onClick={list.reload}>重新加载台账</Button>
              </div>
            ) : list.loading ? (
              <div className="py-10 text-center text-xs text-muted-foreground">正在查询台账...</div>
            ) : rows.length === 0 ? (
              <div className="space-y-3 rounded-xl bg-muted/50 py-10 text-center text-xs text-muted-foreground">
                <div>
                  {dataDomain
                    ? `当前仅在「${dataDomain === 'US' ? '进口包装专柜' : '现烹中餐窗口'}」分区中检索，暂无符合条件的巡检记录`
                    : '暂无符合条件的巡检记录'}
                </div>
                {dataDomain && (keyword || stallFilter || statusFilter || levelFilter) && (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      setDataDomain('')
                      setStallFilter('')
                      setPage(1)
                    }}
                  >
                    切换到「全部餐饮与商超」继续查找
                  </Button>
                )}
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-border text-muted-foreground">
                    <tr>
                      <th className="py-2.5 pr-3 font-medium">工单</th>
                      <th className="py-2.5 pr-3 font-medium">菜品 / 温控要求</th>
                      <th className="py-2.5 pr-3 font-medium">责任档口</th>
                      <th className="py-2.5 pr-3 font-medium">当前等级 / 建档置信度</th>
                      <th className="whitespace-nowrap py-2.5 pr-3 font-medium">风险分</th>
                      <th className="py-2.5 pr-3 font-medium">状态 / 建档时间</th>
                      <th className="py-2.5 text-right font-medium no-print">操作</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {rows.map((row) => (
                      <tr key={row.inspectionId} className="hover:bg-muted/40">
                        <td className="py-3 pr-3 font-mono text-muted-foreground">
                          #{row.inspectionId}
                          {row.inspectionSource === 'DEMO' && <Badge variant="outline">演示</Badge>}
                          {row.inspectionSource === 'BATCH' && <Badge variant="outline">情景扫描</Badge>}
                          {(!row.inspectionSource || row.inspectionSource === 'LEGACY') && <Badge variant="outline">历史来源未核实</Badge>}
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
                          <div className="mt-0.5 text-[10px] tabular-nums text-muted-foreground">
                            {formatDateTime(row.createTime)}
                          </div>
                        </td>
                        <td className="py-3 text-right no-print">
                          {(isAdmin || (isStaffOrAdmin && user?.stallId != null && user.stallId === row.stallId)) && row.inspectionSource !== 'DEMO' && (
                            <Button type="button" size="sm" variant="ghost" className="mb-1 ml-auto flex"
                              onClick={() => setEvidenceId(row.inspectionId)}>
                              <BookOpen className="h-3.5 w-3.5" />证据详情
                            </Button>
                          )}
                          {row.inspectionSource === 'DEMO' ? (
                            <span className="text-xs text-muted-foreground">演示数据 · 不计分</span>
                          ) : row.inspectionStatus === 'REVIEW_REQUIRED' ? (
                            isAdmin ? (
                              <Button type="button" size="sm" variant="outline" onClick={() => {
                                setReviewStallId(String(row.stallId ?? ''))
                                setReviewKeyword(row.dishName || '')
                                setReviewDomain('')
                                setReviewStatusFilter('REVIEW_REQUIRED')
                                setReviewPage(1)
                                setSearchParams({ tab: 'review', reviewStatus: 'REVIEW_REQUIRED' })
                              }}>
                                去人工核验
                              </Button>
                            ) : <span className="text-xs text-muted-foreground">等待监管核验</span>
                          ) : row.inspectionStatus === 'RECTIFIED' || row.inspectionStatus === 'DISMISSED' ? (
                            <span className="text-xs text-muted-foreground">已结案</span>
                          ) : isAdmin ? (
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
                      disabled={user?.role === 'STALL_STAFF'}
                      onChange={(e) => {
                        setScanDomain(e.target.value as DataDomainFilter)
                        if (isAdmin) setScanStallId('')
                      }}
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
                      对达到建档条件的菜品<strong>写入巡检台账</strong>。存疑结果先核验，其余风险工单将联动扣分和通告。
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
                    {batchResult.failedWorkOrders > 0 && <Badge variant="danger">建档失败 {batchResult.failedWorkOrders} 条</Badge>}
                    {batchResult.reviewRequiredRecords > 0 && <Badge variant="warn">待核验 {batchResult.reviewRequiredRecords} 条</Badge>}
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
                              {it.effectiveLevel && it.effectiveLevel !== it.predictedLevel && (
                                <Badge variant="outline">复核后 {RISK_LEVEL_ZH[it.effectiveLevel]}</Badge>
                              )}
                              {it.needsHumanReview && <Badge variant="warn">建议复核</Badge>}
                            </div>
                          </td>
                          <td className="py-2.5 pr-3 tabular-nums">
                            <span className="font-bold text-foreground">{it.riskScore}</span> 分 ·{' '}
                            <span className="text-muted-foreground">
                              {it.confidence == null ? '规则估分' : `${(it.confidence * 100).toFixed(0)}%`}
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
                            {it.workOrderError && <p className="mb-1 text-xs text-destructive">{it.workOrderError}</p>}
                            {it.inspectionId ? (
                              <Badge variant={it.inspectionStatus === 'REVIEW_REQUIRED' ? 'warn' : 'outline'}>
                                {it.deduplicated && '复用 '}#{it.inspectionId} · {INSPECTION_STATUS_META[it.inspectionStatus || '']?.label || '已建档'}
                              </Badge>
                            ) : it.workOrderError || it.needsHumanReview || it.riskScore >= policyThreshold || it.predictedLevel === 'HIGH_HAZARD' || it.predictedLevel === 'MEDIUM_RISK' ? (
                              <Button
                                type="button"
                                size="sm"
                                variant="outline"
                                disabled={dispatchingDishId != null || scanningBatch}
                                onClick={() => void handleDispatchSingleFromScan(it)}
                              >
                                <Plus className="h-3.5 w-3.5" />
                                {dispatchingDishId === it.dishId ? '建档中...' : it.workOrderError ? '重试建档' : it.needsHumanReview ? '提交核验' : '下发整改单'}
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
        {reviewAnalytics && (
          <div className="space-y-1 rounded-xl border border-border bg-muted/30 px-4 py-3 text-sm">
            <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1">
              <strong>模型与人工复核一致率</strong>
              <span className="font-semibold tabular-nums text-primary">
                {reviewAnalytics.feedbackStats.modelAgreementRate == null
                  ? '暂无可比样本'
                  : formatPercent(reviewAnalytics.feedbackStats.modelAgreementRate, 1)}
              </span>
              <span>一致 {reviewAnalytics.feedbackStats.modelAgreementCount} / 可比 {reviewAnalytics.feedbackStats.modelReviewedCount} 单</span>
              <span>规则 {reviewAnalytics.feedbackStats.ruleReviewedCount} 单 · 依据不足 {reviewAnalytics.feedbackStats.unverifiedReviewedCount} 单</span>
            </div>
            <p className="text-xs text-muted-foreground">
              同一工单按最新复核计一次。一致率仅统计能核对模型版本和原判的已复核工单，不能推算整体准确率。下方筛选包含规则和历史记录。
            </p>
          </div>
        )}
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <Card
            role="button"
            tabIndex={0}
            onClick={() => {
              setReviewStatusFilter((prev) => (prev === 'ACCURATE' ? '' : 'ACCURATE'))
              setReviewPage(1)
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                setReviewStatusFilter((prev) => (prev === 'ACCURATE' ? '' : 'ACCURATE'))
                setReviewPage(1)
              }
            }}
            className={`cursor-pointer transition-colors hover:border-[#059669]/50 ${
              reviewStatusFilter === 'ACCURATE' ? 'border-[#059669] ring-1 ring-[#059669]/30' : ''
            }`}
          >
            <CardHeader className="pb-2">
              <CardDescription>与原判一致（含规则）</CardDescription>
            </CardHeader>
            <CardContent>
              <div className="text-2xl font-bold tabular-nums text-[#059669]">
                {reviewAnalytics?.feedbackStats.accurateCount ?? '—'}
              </div>
              <p className="mt-1 text-xs text-muted-foreground">
                已核验{' '}
                {reviewAnalytics?.feedbackStats.totalReviewed ?? '—'} 单 · 点击筛选
              </p>
            </CardContent>
          </Card>

          <Card
            role="button"
            tabIndex={0}
            onClick={() => {
              setReviewStatusFilter((prev) => (prev === 'UNREVIEWED' ? '' : 'UNREVIEWED'))
              setReviewPage(1)
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                setReviewStatusFilter((prev) => (prev === 'UNREVIEWED' ? '' : 'UNREVIEWED'))
                setReviewPage(1)
              }
            }}
            className={`cursor-pointer transition-colors hover:border-[#6366F1]/50 ${
              reviewStatusFilter === 'UNREVIEWED' ? 'border-[#6366F1] ring-1 ring-[#6366F1]/30' : ''
            }`}
          >
            <CardHeader className="pb-2">
              <CardDescription>待人工核验高关注队列</CardDescription>
            </CardHeader>
            <CardContent>
              <div className="text-2xl font-bold tabular-nums text-[#6366F1]">
                {reviewAnalytics?.feedbackStats.uncertainQueueCount ?? '—'}
              </div>
              <p className="mt-1 text-xs text-muted-foreground">
                含低置信边界样本与未复核高危记录 · 点击仅看未核验
              </p>
            </CardContent>
          </Card>

          <Card
            role="button"
            tabIndex={0}
            onClick={() => {
              setReviewStatusFilter((prev) => (prev === 'FALSE_POSITIVE' ? '' : 'FALSE_POSITIVE'))
              setReviewPage(1)
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                setReviewStatusFilter((prev) => (prev === 'FALSE_POSITIVE' ? '' : 'FALSE_POSITIVE'))
                setReviewPage(1)
              }
            }}
            className={`cursor-pointer transition-colors hover:border-[#F97316]/50 ${
              reviewStatusFilter === 'FALSE_POSITIVE' ? 'border-[#F97316] ring-1 ring-[#F97316]/30' : ''
            }`}
          >
            <CardHeader className="pb-2">
              <CardDescription>误报偏严人工纠偏</CardDescription>
            </CardHeader>
            <CardContent>
              <div className="text-2xl font-bold tabular-nums text-[#F97316]">
                {reviewAnalytics?.feedbackStats.falsePositiveCount ?? '—'}
              </div>
              <p className="mt-1 text-xs text-muted-foreground">
                豁免时按该单实际扣分回补，历史无扣分凭证的记录需人工核对
              </p>
            </CardContent>
          </Card>

          <Card
            role="button"
            tabIndex={0}
            onClick={() => {
              setReviewStatusFilter((prev) => (prev === 'FALSE_NEGATIVE' ? '' : 'FALSE_NEGATIVE'))
              setReviewPage(1)
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                setReviewStatusFilter((prev) => (prev === 'FALSE_NEGATIVE' ? '' : 'FALSE_NEGATIVE'))
                setReviewPage(1)
              }
            }}
            className={`cursor-pointer transition-colors hover:border-[#EF4444]/50 ${
              reviewStatusFilter === 'FALSE_NEGATIVE' ? 'border-[#EF4444] ring-1 ring-[#EF4444]/30' : ''
            }`}
          >
            <CardHeader className="pb-2">
              <CardDescription>漏报偏松人工补录</CardDescription>
            </CardHeader>
            <CardContent>
              <div className="text-2xl font-bold tabular-nums text-[#EF4444]">
                {reviewAnalytics?.feedbackStats.falseNegativeCount ?? '—'}
              </div>
              <p className="mt-1 text-xs text-muted-foreground">
                支持一键重开待整改工单并联动扣分与通告
              </p>
            </CardContent>
          </Card>
        </div>

        <Card>
          <CardHeader className="space-y-3">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <CardTitle className="text-base">
                  AI 预警人机协同核验与纠偏台账 ({reviewTotal})
                </CardTitle>
                <CardDescription>
                  仅监管管理员终审定案；支持智能检索、真分页翻阅，并可将误报/漏报结论直接联动原整改工单与档口动态卫生分
                </CardDescription>
              </div>
              <DomainFilterBar
                allowAll
                compact
                value={reviewDomain}
                onChange={(next) => {
                  setReviewDomain(next)
                  setReviewPage(1)
                }}
              />
            </div>

            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-12">
              <SmartSearchInput
                scope="inspection"
                dataDomain={reviewDomain}
                className="lg:col-span-4"
                value={reviewKeyword}
                onChange={(next) => {
                  setReviewKeyword(next)
                  setReviewPage(1)
                }}
                onSelectSuggestion={(item) => {
                  if (
                    (item.dataDomain === 'CN' || item.dataDomain === 'US') &&
                    reviewDomain &&
                    reviewDomain !== item.dataDomain
                  ) {
                    setReviewDomain(item.dataDomain)
                    if (isAdmin) setReviewStallId('')
                  }
                  if (item.entityType === 'STALL' && item.id && isAdmin) {
                    setReviewKeyword('')
                    setReviewStallId(String(item.id))
                  } else {
                    setReviewKeyword(item.fillValue)
                  }
                  setReviewPage(1)
                }}
                placeholder="搜菜品 / 俗称 / 档口 / 拼音"
              />

              <Select
                className="lg:col-span-3"
                value={reviewStallId}
                disabled={user?.role === 'STALL_STAFF'}
                onChange={(e) => {
                  setReviewStallId(e.target.value)
                  setReviewPage(1)
                }}
              >
                <option value="">全部档口 / 专柜</option>
                {stalls
                  .filter(
                    (s) =>
                      !reviewDomain || (s.dataDomain || 'CN').toUpperCase() === reviewDomain,
                  )
                  .map((s) => (
                    <option key={s.id} value={String(s.id)}>
                      {s.stallName}
                    </option>
                  ))}
              </Select>

              <Select
                className="lg:col-span-3"
                value={reviewStatusFilter}
                onChange={(e) => {
                  setReviewStatusFilter(e.target.value)
                  setReviewPage(1)
                }}
              >
                <option value="">全部复核状态</option>
                <option value="REVIEW_REQUIRED">待人工核验（未扣分）</option>
                <option value="UNREVIEWED">仅看未核验</option>
                <option value="REVIEWED">仅看已核验</option>
                <option value="CORRECTED">仅看已纠偏（误报/漏报）</option>
                <option value="ACCURATE">仅看确认判准</option>
                <option value="FALSE_POSITIVE">仅看误报偏严</option>
                <option value="FALSE_NEGATIVE">仅看漏报偏松</option>
              </Select>

              <Button
                type="button"
                variant="outline"
                className="lg:col-span-2"
                onClick={() => {
                  setReviewKeyword('')
                  if (isAdmin) setReviewStallId('')
                  setReviewStatusFilter('')
                  setReviewDomain('')
                  setReviewPage(1)
                }}
              >
                清空筛选
              </Button>
            </div>
          </CardHeader>
          <CardContent className="space-y-4">
            {stats.error && <div role="alert" className="text-sm">复核统计暂不可用
              <Button variant="outline" className="ml-3" onClick={stats.reload}>重新加载统计</Button>
            </div>}
            {reviews.error ? (
              <div role="alert" className="py-8 text-center text-sm">复核队列加载失败
                <Button variant="outline" className="ml-3" onClick={reviews.reload}>重新加载队列</Button>
              </div>
            ) : reviews.loading ? (
              <div className="py-10 text-center text-xs text-muted-foreground">正在加载复核队列...</div>
            ) : reviewQueue.length === 0 ? (
              <div className="space-y-3 rounded-xl bg-muted/40 py-10 text-center text-xs text-muted-foreground">
                <div>
                  {reviewDomain
                    ? `当前仅在「${reviewDomain === 'US' ? '进口包装专柜' : '现烹中餐窗口'}」分区中检索，暂无待复核记录`
                    : '当前筛选条件下暂无待复核记录'}
                </div>
                {reviewDomain && (reviewKeyword || reviewStallId || reviewStatusFilter) && (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      setReviewDomain('')
                      if (isAdmin) setReviewStallId('')
                      setReviewPage(1)
                    }}
                  >
                    切换到「全部餐饮与商超」继续查找
                  </Button>
                )}
              </div>
            ) : (
              <>
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="border-b border-border text-muted-foreground">
                      <tr>
                        <th className="py-2 pr-3 font-medium">工单 / 菜品</th>
                        <th className="py-2 pr-3 font-medium">所属档口</th>
                        <th className="py-2 pr-3 font-medium">建档原判 / 置信度</th>
                        <th className="py-2 pr-3 font-medium">最近人工结论</th>
                        <th className="py-2 text-right font-medium">快捷联动 &amp; 核验</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border">
                      {reviewQueue.map((item) => {
                        const graded = hasOriginalGrade(item)
                        const statusMeta = INSPECTION_STATUS_META[item.inspectionStatus] || {
                          label: item.inspectionStatus,
                          variant: 'outline' as const,
                        }
                        return (
                          <tr key={item.inspectionId} className="hover:bg-muted/40">
                            <td className="py-3 pr-3">
                              <div className="flex flex-wrap items-center gap-1.5 font-semibold text-foreground">
                                <span className="font-mono text-muted-foreground">#{item.inspectionId}</span>
                                <DomainTag domain={item.dataDomain} />
                                <span>{item.dishName}</span>
                              </div>
                              <div className="mt-1 flex flex-wrap items-center gap-1.5 text-muted-foreground">
                                <span className="tabular-nums">风险分 {item.compositeRiskScore ?? '未记录'}</span>
                                <span>·</span>
                                <Badge variant={statusMeta.variant} className="px-1.5 py-0 text-[10px]">
                                  {statusMeta.label}
                                </Badge>
                              </div>
                            </td>
                            <td className="py-3 pr-3">
                              <div className="font-medium text-foreground">{item.stallName}</div>
                              <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-muted-foreground">
                                <span>{item.canteenName}</span>
                                {item.hygieneScore != null && (
                                  <span className="rounded bg-muted px-1.5 py-0.5 font-mono text-[10px] text-foreground">
                                    {item.hygieneScore}分{item.safetyGrade && '·' + item.safetyGrade + '级'}
                                  </span>
                                )}
                              </div>
                            </td>
                            <td className="py-3 pr-3">
                              <div className="flex items-center gap-1.5">
                                <RiskBadge level={graded ? item.mlPredictedLevel : null} />
                                <span className="tabular-nums text-muted-foreground">
                                  {item.mlConfidence == null ? '无置信度' : `${(item.mlConfidence * 100).toFixed(0)}%`}
                                </span>
                              </div>
                            </td>
                            <td className="max-w-xs py-3 pr-3">
                              {item.humanVerdict ? (
                                <div className="space-y-1">
                                  <div className="flex flex-wrap items-center gap-1.5">
                                    <Badge
                                      variant={item.humanVerdict === 'ACCURATE' ? 'safe' : 'warn'}
                                    >
                                      {VERDICT_LABELS[item.humanVerdict] || item.humanVerdict}
                                    </Badge>
                                    {item.correctedLevel && item.correctedLevel !== item.mlPredictedLevel && (
                                      <span className="inline-flex items-center gap-1">
                                        <span className="text-muted-foreground">&rarr;</span>
                                        <RiskBadge level={item.correctedLevel} />
                                      </span>
                                    )}
                                  </div>
                                  <div className="text-muted-foreground">{formatDateTime(item.reviewedTime)}</div>
                                </div>
                              ) : (
                                <Badge variant="outline">待监管终审</Badge>
                              )}
                            </td>
                            <td className="py-3 text-right">
                              <div className="flex flex-wrap items-center justify-end gap-1.5">
                                <Button type="button" size="sm" variant="outline" className="h-7 px-2 text-[11px]"
                                  onClick={() => setEvidenceId(item.inspectionId)}>
                                  <BookOpen className="h-3.5 w-3.5" />证据详情
                                </Button>
                                <Button
                                  type="button"
                                  size="sm"
                                  variant="ghost"
                                  className="h-7 px-2 text-[11px]"
                                  onClick={() => {
                                    const nextDom =
                                      item.dataDomain === 'US'
                                        ? 'US'
                                        : item.dataDomain === 'CN'
                                          ? 'CN'
                                          : 'ALL'
                                    setKeyword(item.dishName)
                                    setStallFilter(String(item.stallId))
                                    setDataDomain(nextDom === 'ALL' ? '' : nextDom)
                                    setStatusFilter('')
                                    setLevelFilter('')
                                    setPage(1)
                                    setSearchParams({
                                      tab: 'ledger',
                                      domain: nextDom,
                                      stallId: String(item.stallId),
                                      keyword: item.dishName,
                                    })
                                  }}
                                >
                                  看工单
                                </Button>
                                <Button
                                  type="button"
                                  size="sm"
                                  variant="ghost"
                                  className="h-7 px-2 text-[11px]"
                                  onClick={() => {
                                    const dom =
                                      item.dataDomain === 'US'
                                        ? 'US'
                                        : item.dataDomain === 'CN'
                                          ? 'CN'
                                          : 'ALL'
                                    navigate(
                                      `/dishes?keyword=${encodeURIComponent(item.dishName)}&domain=${dom}`,
                                    )
                                  }}
                                >
                                  查配方
                                  <ArrowUpRight className="h-3 w-3" />
                                </Button>
                                {!graded ? (
                                  <span className="text-muted-foreground">原始等级缺失或无效，请核对原工单</span>
                                ) : isAdmin ? (
                                  <Button
                                    type="button"
                                    size="sm"
                                    variant={item.humanVerdict ? 'outline' : 'default'}
                                    onClick={() => {
                                      setReviewTarget(item)
                                      setReviewConflict('')
                                      setReviewUnconfirmed(false)
                                      setReviewVerdict(item.humanVerdict || 'ACCURATE')
                                      setReviewCorrectedLevel(
                                        item.correctedLevel || item.mlPredictedLevel,
                                      )
                                      setReviewNote('')
                                      setReviewSyncWorkOrder(true)
                                    }}
                                  >
                                    <ShieldCheck className="h-3.5 w-3.5" />
                                    {item.humanVerdict ? '重新定案' : '终审核验'}
                                  </Button>
                                ) : (
                                  <Badge variant="outline" className="text-[10px]">
                                    仅监管员终审
                                  </Badge>
                                )}
                              </div>
                            </td>
                          </tr>
                        )
                      })}
                    </tbody>
                  </table>
                </div>

                <PaginationBar
                  page={reviewPage}
                  pageSize={REVIEW_PAGE_SIZE}
                  total={reviewTotal}
                  onPageChange={(nextPage) => setReviewPage(nextPage)}
                />
              </>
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
                      根据档口历史指标和本次描述提示潜在风险。请核对记录来源和人工调整项，再决定是否建档。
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
                      选择目标档口并填写右侧现场违规描述（或点选典型场景预设），点击“运行智能巡检评估”
                    </div>
                    <Button type="button" disabled={evaluatingStall || !evalStallProfile} onClick={() => void handleEvaluateStall()}>
                      <Play className="h-4 w-4" />
                      立即试跑当前参数
                    </Button>
                  </div>
                ) : (
                  <>
                    <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-border bg-background p-4">
                      <div className="space-y-1.5">
                        <div className="flex flex-wrap items-center gap-2">
                          <RiskBadge level={stallPrediction.needsHumanReview && stallPrediction.predictedLevel === 'SAFE'
                            ? 'REVIEW_REQUIRED' : stallPrediction.predictedLevel} />
                          {stallPrediction.needsHumanReview && (
                            <Badge variant="warn">
                              {stallPrediction.modelArchitecture?.includes('Fallback') ? '离线规则估分' : '结果存疑'} · 建档后待人工核验
                            </Badge>
                          )}
                          {!stallPrediction.needsHumanReview &&
                            (stallPrediction.predictionSet?.length ?? 0) > 0 && (
                              <Badge variant="safe">AI 结论明确</Badge>
                            )}
                          {stallPrediction.criticalProbability != null && <span className="text-sm font-semibold">
                            关键高危违规概率：
                            <span className="ml-1 font-mono text-[#6366F1]">
                              {((stallPrediction.criticalProbability ?? 0) * 100).toFixed(1)}%
                            </span>
                          </span>}
                        </div>
                        {stallPrediction.levelDescription && (
                          <p className="text-xs text-muted-foreground">
                            {stallPrediction.levelDescription}
                          </p>
                        )}
                      </div>

                      {isStaffOrAdmin && evalDto.stallId && (
                        <div className="flex flex-wrap items-center gap-2">
                          <Button
                            type="button"
                            size="sm"
                            variant={
                              stallPrediction.predictedLevel === 'HIGH_HAZARD' ||
                              stallPrediction.predictedLevel === 'MEDIUM_RISK'
                                ? 'default'
                                : 'outline'
                            }
                            disabled={creatingWorkOrder || Boolean(createdWorkOrder)}
                            onClick={() => void handleCreateWorkOrderFromEval()}
                          >
                            <FilePlus2 className="h-3.5 w-3.5" />
                            {createdWorkOrder
                              ? `${createdWorkOrder.deduplicated ? '已复用' : '已建档'} #${createdWorkOrder.inspectionId}`
                              : creatingWorkOrder
                                ? '正在转派工单...'
                                : stallPrediction.needsHumanReview ? '提交人工核验'
                                : stallPrediction.predictedLevel === 'HIGH_HAZARD' ||
                                    stallPrediction.predictedLevel === 'MEDIUM_RISK'
                                  ? '一键转派待整改工单'
                                  : '归档本次巡检记录'}
                          </Button>
                        </div>
                      )}
                    </div>

                    {createdWorkOrder && (
                      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-emerald-500/40 bg-emerald-500/10 p-3.5 text-xs">
                        <div className="space-y-0.5">
                          <div className="flex flex-wrap items-center gap-2 font-semibold text-emerald-700 dark:text-emerald-300">
                            <CheckCircle2 className="h-4 w-4" />
                            <span>
                              {createdWorkOrder.deduplicated ? '已复用巡检记录' : '已建档'} #{createdWorkOrder.inspectionId}（
                              {INSPECTION_STATUS_META[createdWorkOrder.inspectionStatus]?.label ||
                                createdWorkOrder.inspectionStatus}
                              ）
                            </span>
                          </div>
                          <div className="text-muted-foreground">
                            {createdWorkOrder.stallName} · {createdWorkOrder.dishName} · 当前等级 {RISK_LEVEL_ZH[createdWorkOrder.mlPredictedLevel]} · 原评估 {createdWorkOrder.compositeRiskScore} 分
                            {createdWorkOrder.inspectionStatus === 'REVIEW_REQUIRED' && ' · 未扣分，未发布通告'}
                            {createdWorkOrder.updatedHygieneScore != null && (
                              <>
                                {' '}
                                · 档口当前动态卫生分：
                                <strong className="ml-1 text-foreground">
                                  {createdWorkOrder.updatedHygieneScore} 分 ({createdWorkOrder.updatedSafetyGrade || 'B'}级)
                                </strong>
                              </>
                            )}
                          </div>
                        </div>
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          onClick={() => {
                            const nextDom =
                              evalStallProfile?.dataDomain === 'US'
                                ? 'US'
                                : evalStallProfile?.dataDomain === 'CN'
                                  ? 'CN'
                                  : 'ALL'
                            setDataDomain(nextDom === 'ALL' ? '' : nextDom)
                            setStallFilter(String(createdWorkOrder.stallId))
                            setKeyword(createdWorkOrder.dishName)
                            setStatusFilter('')
                            setLevelFilter('')
                            setPage(1)
                            setSearchParams({
                              tab: 'ledger',
                              domain: nextDom,
                              stallId: String(createdWorkOrder.stallId),
                              keyword: createdWorkOrder.dishName,
                            })
                          }}
                        >
                          前往台账查看
                          <ArrowUpRight className="h-3.5 w-3.5" />
                        </Button>
                      </div>
                    )}

                    {/* MiniLM 跨语种外部危害语义探针 + ConText 否定豁免 */}
                    {((stallPrediction.externalHazardProb ?? 0) >= 0.35 ||
                      (stallPrediction.negatedClaims && stallPrediction.negatedClaims.length > 0)) && (
                      <div className="grid gap-3 md:grid-cols-2">
                        {(stallPrediction.externalHazardProb ?? 0) >= 0.35 && (
                          <div
                            className={`rounded-2xl border p-3.5 text-xs ${
                              (stallPrediction.externalHazardProb ?? 0) >= 0.72
                                ? 'border-rose-500/40 bg-rose-500/10'
                                : 'border-amber-500/40 bg-amber-500/10'
                            }`}
                          >
                            <div className="flex items-center justify-between gap-2 font-semibold">
                              <span className="inline-flex items-center gap-1.5">
                                <ShieldAlert className="h-4 w-4 text-rose-500" />
                                跨语种风险语义探针召回
                              </span>
                              <span className="font-mono">
                                {((stallPrediction.externalHazardProb ?? 0) * 100).toFixed(1)}%
                              </span>
                            </div>
                            <p className="mt-1 text-muted-foreground">
                              识别类别：
                              <strong className="text-foreground">
                                {stallPrediction.externalHazardCategoryZh ||
                                  stallPrediction.externalHazardCategory ||
                                  '高关注食安风险'}
                              </strong>
                            </p>
                          </div>
                        )}

                        {stallPrediction.negatedClaims && stallPrediction.negatedClaims.length > 0 && (
                          <div className="rounded-2xl border border-emerald-500/35 bg-emerald-500/10 p-3.5 text-xs">
                            <div className="flex items-center gap-1.5 font-semibold text-emerald-700 dark:text-emerald-300">
                              <ShieldCheck className="h-4 w-4" />
                              ConText 语义否定豁免声明
                            </div>
                            <div className="mt-1.5 flex flex-wrap gap-1.5">
                              {stallPrediction.negatedClaims.map((claim, idx) => (
                                <Badge key={`${claim}-${idx}`} variant="safe" className="text-[11px]">
                                  {claim}
                                </Badge>
                              ))}
                            </div>
                          </div>
                        )}
                      </div>
                    )}

                    <div className="grid gap-4 md:grid-cols-2">
                      <div className="rounded-2xl border border-border bg-background/60 p-3">
                        <RiskGaugeChart
                          score={stallPrediction.riskScore}
                          needsReview={stallPrediction.needsHumanReview === true}
                          title={stallPrediction.confidence == null ? '离线规则估分' : `置信度 ${(stallPrediction.confidence * 100).toFixed(1)}%`}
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

                    {/* 命中的后厨 CCP 防控红线指南 */}
                    {stallPrediction.matchedCcpGuides && stallPrediction.matchedCcpGuides.length > 0 && (
                      <Card className="border-amber-500/35 bg-amber-500/5 shadow-none">
                        <CardHeader className="pb-2">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <CardTitle className="flex items-center gap-1.5 text-sm">
                              <AlertTriangle className="h-4 w-4 text-amber-500" />
                              命中的后厨 CCP 防控红线 ({stallPrediction.matchedCcpGuides.length})
                            </CardTitle>
                            <Button
                              type="button"
                              size="sm"
                              variant="ghost"
                              className="h-7 px-2 text-xs"
                              onClick={() =>
                                navigate(
                                  `/cross-hazard?tab=rules&subtab=guides&keyword=${encodeURIComponent(
                                    stallPrediction.matchedCcpGuides?.[0]?.riskAgent ||
                                      evalDto.dishName ||
                                      '',
                                  )}`,
                                )
                              }
                            >
                              <BookOpen className="h-3.5 w-3.5" />
                              查看权威红线库
                              <ArrowUpRight className="h-3 w-3" />
                            </Button>
                          </div>
                        </CardHeader>
                        <CardContent className="space-y-2.5 text-xs">
                          {stallPrediction.matchedCcpGuides.map((g) => (
                            <div
                              key={g.id || g.hazardCode}
                              className="rounded-xl border border-border bg-background/80 p-3"
                            >
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <div className="flex flex-wrap items-center gap-1.5 font-semibold text-foreground">
                                  <Badge
                                    variant={
                                      g.severity === 'CRITICAL'
                                        ? 'danger'
                                        : g.severity === 'HIGH'
                                          ? 'warn'
                                          : 'care'
                                    }
                                  >
                                    {g.hazardCode}
                                  </Badge>
                                  <span>{g.title}</span>
                                </div>
                                <span className="text-[11px] text-muted-foreground">
                                  致病因子：{g.riskAgent}
                                </span>
                              </div>
                              <p className="mt-1.5 leading-relaxed text-foreground/90">
                                <strong className="text-amber-600 dark:text-amber-400">CCP 整改红线：</strong>
                                {g.ccpControlMeasure}
                              </p>
                              <p className="mt-1 text-[11px] text-muted-foreground">
                                依据标准：{g.sourceStandard}
                              </p>
                            </div>
                          ))}
                        </CardContent>
                      </Card>
                    )}

                    <TokenAttentionHighlighter
                      tokens={stallPrediction.tokenAttentions}
                      title="现场描述高危词元归因权重（中英双语对照）"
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
                <CardTitle className="text-base">巡检对象与历史指标参数</CardTitle>
                <CardDescription>
                  选择档口后读取库内巡检指标。演练可手动调整，实际巡检请先核对原始记录。
                </CardDescription>
              </CardHeader>
              <CardContent>
                <form onSubmit={handleEvaluateStall} className="space-y-4">
                  {/* Stall selector and stored history */}
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <label className="inline-flex items-center gap-1.5 text-xs font-semibold">
                        <Store className="h-3.5 w-3.5 text-primary" />
                        目标核查档口
                      </label>
                      {evalDto.stallId && (
                        <button
                          type="button"
                          onClick={() => reloadProfile(false)}
                          className="inline-flex items-center gap-1 text-[11px] font-medium text-primary hover:underline"
                          disabled={loadingStallProfile}
                        >
                          <RefreshCw
                            className={`h-3 w-3 ${loadingStallProfile ? 'animate-spin' : ''}`}
                          />
                          重新读取历史指标
                        </button>
                      )}
                    </div>
                    <Select
                      aria-label="目标核查档口"
                      value={String(evalDto.stallId ?? '')}
                      disabled={user?.role === 'STALL_STAFF'}
                      onChange={(e) => {
                        const nextId = Number(e.target.value)
                        setEvalDto(prev => ({ ...prev, stallId: nextId, dishName: '', storageTemp: '', violationText: '' }))
                        setEvalDishId(undefined)
                        setCreatedWorkOrder(null)
                        reloadProfile(true)
                      }}
                    >
                      {stalls.map((s) => (
                        <option key={s.id} value={String(s.id)}>
                          [{s.dataDomain || 'CN'}] {s.stallName} · {s.hygieneScore ?? 90}分({s.safetyGrade || 'A'}级)
                        </option>
                      ))}
                    </Select>

                    {directoryFailed && <Button variant="outline" size="sm" type="button" onClick={refreshStalls}>重新加载档口</Button>}
                    {profileFailure && <p className="text-xs text-destructive" role="alert">历史指标加载失败，请重新读取后再研判。</p>}
                    {evalStallProfile && (
                      <div className="rounded-xl border border-border bg-muted/40 px-3 py-2 text-[11px] text-muted-foreground">
                        <div className="flex flex-wrap items-center justify-between gap-1">
                          <span className="font-medium text-foreground">
                            {evalStallProfile.canteenName} · 当前 {evalStallProfile.hygieneScore ?? 90} 分（
                            {evalStallProfile.safetyGrade || 'A'}级）
                          </span>
                          {profileSynced && (
                            <Badge variant="safe" className="px-1.5 py-0 text-[10px]">
                              已读取库内指标
                            </Badge>
                          )}
                        </div>
                        <div className="mt-1 flex flex-wrap gap-x-3 gap-y-0.5 tabular-nums">
                          <span>历史巡检 {evalStallProfile.prevInspections} 次</span>
                          <span>高危 {evalStallProfile.prevHighRiskCount} 次</span>
                          <span>未闭环工单 {evalStallProfile.openOrderCount} 单</span>
                          <span>在售菜品 {evalStallProfile.activeDishCount} 道</span>
                        </div>
                      </div>
                    )}
                  </div>

                  {/* Smart Dish Search & Storage Temp */}
                  <div className="grid gap-3 sm:grid-cols-2">
                    <div className="space-y-1">
                      <label className="text-xs font-medium">涉及菜品 / 场景（支持拼音俗称）</label>
                      <SmartSearchInput
                        scope="dish"
                        dataDomain={evalStallProfile?.dataDomain || ''}
                        value={evalDto.dishName || ''}
                        onChange={(next) => {
                          setEvalDto((prev) => ({ ...prev, dishName: next }))
                          setEvalDishId(undefined)
                        }}
                        onSelectSuggestion={(item) => {
                          setEvalDto((prev) => ({
                            ...prev,
                            dishName: item.fillValue,
                          }))
                          if (item.entityType === 'DISH' && item.id) {
                            setEvalDishId(item.id)
                          } else {
                            setEvalDishId(undefined)
                          }
                        }}
                        placeholder="建档需选择档口在售菜品或输入准确菜名"
                      />
                    </div>
                    <div className="space-y-1">
                      <label className="text-xs font-medium">现场温控 / 贮存环境</label>
                      <Input
                        value={evalDto.storageTemp || ''}
                        onChange={(e) =>
                          setEvalDto((prev) => ({ ...prev, storageTemp: e.target.value }))
                        }
                        placeholder="如 低温冷藏2-6℃ / 保温>60℃"
                      />
                    </div>
                  </div>

                  {evalStallProfile?.sampleDishes && evalStallProfile.sampleDishes.length > 0 && (
                    <div className="space-y-1">
                      <div className="text-[11px] text-muted-foreground">快速点选该档口在售菜品：</div>
                      <div className="flex flex-wrap gap-1.5">
                        {evalStallProfile.sampleDishes.slice(0, 6).map((d) => (
                          <button
                            key={d.id}
                            type="button"
                            onClick={() => {
                              setEvalDishId(d.id)
                              setEvalDto((prev) => ({
                                ...prev,
                                dishName: d.dishName,
                                storageTemp: d.storageTemp || prev.storageTemp,
                              }))
                            }}
                            className={`rounded-full border px-2 py-0.5 text-[11px] transition-colors ${
                              evalDishId === d.id
                                ? 'border-primary bg-primary/10 font-semibold text-primary'
                                : 'border-border bg-background hover:border-primary/50'
                            }`}
                          >
                            {d.dishName}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                  <div className="space-y-1.5">
                    <label className="text-xs font-semibold">现场检查与违规描述（支持中英文）</label>
                    <Textarea
                      rows={3}
                      value={evalDto.violationText || ''}
                      onChange={(e) =>
                        setEvalDto({ ...evalDto, violationText: e.target.value })
                      }
                      placeholder="描述后厨温控、生熟分离、留样规范、虫害隐患或合规复查情况..."
                    />
                    <div className="flex flex-wrap gap-1.5 pt-1">
                      {VIOLATION_PRESETS.map((p) => (
                        <button
                          key={p.label}
                          type="button"
                          onClick={() => {
                            setProfileSynced(false)
                            setEvalDishId(undefined)
                            setEvalDto((prev) => ({
                              ...prev,
                              dishName: p.dishName,
                              storageTemp: p.storageTemp,
                              violationText: p.text,
                              prevAvgRiskScore: p.score,
                              prevHighRiskCount: p.highRiskCount,
                              prevCriticalRate: p.critRate,
                            }))
                          }}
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
                        <option value="other">其他 / 业态待确认</option>
                        <option value="school_canteen_institution">集体食堂 / 校园档口</option>
                        <option value="grocery_market">商超 / 生鲜零售</option>
                        <option value="restaurant_latin_italian">西式餐厅 / 拉美餐厅</option>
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
                      onValueChange={([v]) => {
                        setProfileSynced(false)
                        setEvalDto({ ...evalDto, prevAvgRiskScore: v })
                      }}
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
                      onValueChange={([v]) => {
                        setProfileSynced(false)
                        setEvalDto({ ...evalDto, prevCriticalRate: v })
                      }}
                    />
                  </div>

                  <div className="grid grid-cols-3 gap-2">
                    <div className="space-y-1">
                      <label className="text-[11px] font-medium">基础等级(1高-3低)</label>
                      <Input
                        type="number"
                        min={1}
                        max={3}
                        value={evalDto.baselineRiskTier ?? 2}
                        onChange={(e) => {
                          setProfileSynced(false)
                          setEvalDto({
                            ...evalDto,
                            baselineRiskTier: Number(e.target.value),
                          })
                        }}
                      />
                    </div>
                    <div className="space-y-1">
                      <label className="text-[11px] font-medium">历史高危次数</label>
                      <Input
                        type="number"
                        min={0}
                        value={evalDto.prevHighRiskCount ?? 0}
                        onChange={(e) => {
                          setProfileSynced(false)
                          setEvalDto({
                            ...evalDto,
                            prevHighRiskCount: Number(e.target.value),
                          })
                        }}
                      />
                    </div>
                    <div className="space-y-1">
                      <label className="text-[11px] font-medium">距上次(天)</label>
                      <Input
                        type="number"
                        min={0}
                        value={evalDto.daysSinceLast ?? 60}
                        onChange={(e) => {
                          setProfileSynced(false)
                          setEvalDto({
                            ...evalDto,
                            daysSinceLast: Number(e.target.value),
                          })
                        }}
                      />
                    </div>
                  </div>

                  <Button type="submit" variant="ai" className="w-full" disabled={evaluatingStall || !evalStallProfile}>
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
              存疑或离线结果先由监管人员核验。其余符合条件的记录将生成整改工单。
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleRunAutoInspection} className="space-y-4">
            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <label className="text-xs font-semibold">选择抽检菜品 / 商品</label>
                {runQuery.error && <Button type="button" size="sm" variant="outline" onClick={() => setRunRetry(n=>n+1)}>重试查询</Button>}
              </div>
              <DomainFilterBar
                compact
                value={runDishDomain}
                onChange={(next) => {
                  setRunDishKw('')
                  setRunDishDomain(next)
                }}
              />
              <SmartSearchInput
                scope="dish"
                dataDomain={runDishDomain}
                value={runDishKw}
                onChange={(next) => setRunDishKw(next)}
                onSelectSuggestion={(item) => {
                  setRunDishKw(item.fillValue)
                  if (item.entityType === 'DISH' && item.id) {
                    setRunDishId(item.id)
                  }
                }}
                placeholder="搜菜品 / 俗称 / 拼音快速定位"
              />
              <Select
                value={runDishId ? String(runDishId) : ''}
                disabled={!runDishId || runningAuto}
                aria-label="在售抽检菜品"
                onChange={(e) => setRunDishId(Number(e.target.value))}
              >
                {!runDishId && <option value="">{runQuery.loading ? '查询中…' : runQuery.error ? '查询失败' : '暂无可抽检的在售菜品'}</option>}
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
              <Button type="submit" disabled={runningAuto || !runDishId}>
                <Play className="h-4 w-4" />
                {runningAuto ? '执行中...' : '运行巡检并建档'}
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>

      {isStaffOrAdmin && evidenceId != null && (
        <InspectionEvidenceDialog id={evidenceId} onClose={() => setEvidenceId(null)} />
      )}

      {/* Human-in-the-Loop AI Review Feedback Modal */}
      <Dialog open={Boolean(reviewTarget)} onOpenChange={(o) => !o && !submittingReview && setReviewTarget(null)}>
        <DialogContent className="grid-cols-[minmax(0,1fr)]">
          <DialogHeader>
            <DialogTitle>
              AI 巡检预警监管终审与纠偏 · #{reviewTarget?.inspectionId}
            </DialogTitle>
            <DialogDescription>
              {reviewTarget?.stallName} · {reviewTarget?.dishName}（建档原判
              {reviewTarget ? RISK_LEVEL_ZH[reviewTarget.mlPredictedLevel] || reviewTarget.mlPredictedLevel : '--'}
              ，风险分 {reviewTarget?.compositeRiskScore ?? '未记录'}，当前状态
              {reviewTarget
                ? INSPECTION_STATUS_META[reviewTarget.inspectionStatus]?.label ||
                  reviewTarget.inspectionStatus
                : '--'}
              ）
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleSubmitReview} className="space-y-4">
            {reviewTarget && <ReviewEvidence query={reviewEvidence} />}
            {evidenceOutdated && <div role="alert" className="rounded-xl bg-amber-500/10 p-3 text-sm">
              {reviewConflict || '复核版本缺失或最新证据与队列不一致，请刷新后核对。'}
              <Button type="button" size="sm" variant="outline" onClick={() => { setReviewTarget(null); reviews.reload() }}>
                刷新复核队列
              </Button>
            </div>}
            <div className="space-y-1.5">
              <label className="text-xs font-semibold">人工终审核验结论</label>
              <Select
                value={reviewVerdict}
                onChange={(e) => {
                  const v = e.target.value as 'ACCURATE' | 'FALSE_POSITIVE' | 'FALSE_NEGATIVE'
                  setReviewVerdict(v)
                  if (v === 'ACCURATE' && reviewTarget) {
                    setReviewCorrectedLevel(reviewTarget.mlPredictedLevel)
                  } else if (v === 'FALSE_POSITIVE') {
                    setReviewCorrectedLevel(reviewTarget?.mlPredictedLevel === 'LOW_RISK' ? 'SAFE' : 'LOW_RISK')
                    setReviewSyncWorkOrder(true)
                  } else if (v === 'FALSE_NEGATIVE') {
                    setReviewCorrectedLevel('HIGH_HAZARD')
                    setReviewSyncWorkOrder(true)
                  }
                }}
              >
                <option value="ACCURATE">确认原判（现场核查一致）</option>
                <option value="FALSE_POSITIVE" disabled={reviewTarget?.mlPredictedLevel === 'SAFE'}>原判偏高，调低等级</option>
                <option value="FALSE_NEGATIVE" disabled={reviewTarget?.mlPredictedLevel === 'HIGH_HAZARD'}>原判偏低，调高等级</option>
              </Select>
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-semibold">人工确认的实际风险等级</label>
              <Select
                value={reviewCorrectedLevel}
                onChange={(e) => {
                  const next = e.target.value
                  setReviewCorrectedLevel(next)
                  const levels = ['SAFE', 'LOW_RISK', 'MEDIUM_RISK', 'HIGH_HAZARD']
                  const change = levels.indexOf(next) - levels.indexOf(reviewTarget?.mlPredictedLevel || '')
                  setReviewVerdict(change === 0 ? 'ACCURATE' : change > 0 ? 'FALSE_NEGATIVE' : 'FALSE_POSITIVE')
                }}
              >
                <option value="HIGH_HAZARD">高危警报</option>
                <option value="MEDIUM_RISK">中度隐患</option>
                <option value="LOW_RISK">低度关注</option>
                <option value="SAFE">安全正常</option>
              </Select>
            </div>

            {reviewTarget?.inspectionStatus === 'REVIEW_REQUIRED' ? (
              <p className="rounded-xl border border-amber-400/40 bg-amber-500/5 p-3 text-xs">
                当前记录尚未扣分。确认中高危将生成整改任务并联动评分，高危按策略发布通告。低风险或未发现风险则归档。
              </p>
            ) : reviewVerdict !== 'ACCURATE' && (
              <label className="flex items-start gap-2.5 rounded-xl border border-border bg-muted/40 p-3 text-xs cursor-pointer">
                <input
                  type="checkbox"
                  checked={reviewSyncWorkOrder}
                  onChange={(e) => setReviewSyncWorkOrder(e.target.checked)}
                  className="mt-0.5 h-4 w-4 rounded border-border accent-primary"
                />
                <div className="space-y-0.5">
                  <div className="font-semibold text-foreground">
                    同步联动原整改工单状态与档口动态卫生分
                  </div>
                  <p className="text-[11px] text-muted-foreground">
                    {reviewVerdict === 'FALSE_POSITIVE' &&
                    (reviewCorrectedLevel === 'SAFE' || reviewCorrectedLevel === 'LOW_RISK')
                      ? '勾选后，将按实际登记的扣分回补。旧记录没有扣分凭证时只更新工单状态。'
                      : reviewVerdict === 'FALSE_NEGATIVE' &&
                          (reviewCorrectedLevel === 'HIGH_HAZARD' ||
                            reviewCorrectedLevel === 'MEDIUM_RISK')
                        ? '勾选后，若原工单此前已豁免，将自动重新派发为“待整改”并扣减该档口卫生分（高危同时触发通告）。'
                        : '若待整改工单的风险等级改变，将按新旧等级的扣分差额调整档口评分。'}
                  </p>
                </div>
              </label>
            )}

            <div className="space-y-1.5">
              <label className="text-xs font-semibold">现场复核依据与备注说明</label>
              <Textarea
                rows={3}
                value={reviewNote}
                maxLength={500}
                required={reviewTarget?.inspectionStatus === 'REVIEW_REQUIRED'}
                onChange={(e) => setReviewNote(e.target.value)}
                placeholder="记录现场快检、留样核查或工艺豁免依据..."
              />
            </div>

            {reviewUnconfirmed && !evidenceOutdated && <p role="status" className="text-xs text-amber-700 dark:text-amber-300">
              保存结果尚未确认。保持内容不变再次提交，会核对首次回执。修改意见前请刷新并查看时间线。
            </p>}
            <div className="flex justify-end gap-2">
              <Button type="button" variant="outline" disabled={submittingReview} onClick={() => setReviewTarget(null)}>
                取消
              </Button>
              <Button type="submit" disabled={submittingReview || !reviewEvidence.data || Boolean(evidenceOutdated)}>
                <CheckCircle2 className="h-4 w-4" />
                {submittingReview ? '保存中...' : '保存终审核验记录'}
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>
    </Tabs>
  )
}
