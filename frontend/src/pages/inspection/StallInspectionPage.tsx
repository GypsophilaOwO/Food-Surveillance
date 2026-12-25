import { useCallback, useEffect, useReducer, useRef, useState, type FormEvent } from 'react'
import { Navigate, useNavigate, useSearchParams } from 'react-router-dom'
import { publicSite } from '@/lib/publicSite'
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
import { QueryFailure } from '@/components/ui/query-failure'
import { InspectionEvidenceDialog } from './InspectionEvidence'
import { ReviewWorkbench } from './ReviewWorkbench'
import { InspectionSourceSwitch } from './InspectionSourceSwitch'
import { INSPECTION_STATUS_META, MODEL_GRADES, RISK_LEVEL_ZH } from './inspectionLabels'
import { PredictionReasoning } from './InspectionReasoning'
import { ReportActions } from './ReportActions'
import { ledgerReport } from './redactedReport'
import { notifyInspection, notifyInspectionChanged, useInspectionWrite } from '@/lib/inspection'
import { notify } from '@/lib/notify'
import { formatDateTime } from '@/lib/utils'
import type {
  BatchRiskScanItemVO,
  BatchRiskScanResultVO,
  InspectionDetailJoinItem,
  MlPredictionResultVO,
  StallInspectionCheckDTO,
  StallInspectionProfileVO,
  StallWorkOrderCreateResultVO,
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

const loadDirectory = (signal: AbortSignal) => stallApi.list(undefined, signal)
const inspectionCounts = (signal: AbortSignal) => mlInspectionApi.getOverviewStats(undefined, signal)

export function StallInspectionPage() {
  const { user } = useAuth()
  const [params] = useSearchParams()
  // Only an unfiltered public entry can switch to read-only samples automatically.
  const landing = useLatestQuery(publicSite && user && !params.toString() ? inspectionCounts : null)
  if (!user) return null
  if (landing.loading) return <p role="status">正在核对巡检数据来源…</p>
  if (landing.error) return <QueryFailure name="巡检数据来源" retry={landing.reload} />
  if (landing.data?.totalInspections === 0 && (landing.data.demoInspectionCount ?? 0) > 0) {
    return <Navigate replace to="?source=DEMO&domain=ALL" />
  }
  return <InspectionWorkspace key={JSON.stringify([user.id, user.role, user.stallId])} />
}

function InspectionWorkspace() {
  const { user, isAdmin, isStaffOrAdmin } = useAuth()
  const saveInspection = useInspectionWrite(mlInspectionApi.run)
  const saveEvaluation = useInspectionWrite(mlInspectionApi.createFromEvaluation)
  const runBatch = useInspectionWrite(aiGovernanceApi.runBatchScan)
  const navigate = useNavigate()
  const [searchParams, setSearchParams] = useSearchParams()
  const demoLedger = searchParams.get('source') === 'DEMO' || searchParams.get('status') === 'DEMO'
  const focusId = searchParams.get('inspectionId') || undefined
  const rawTab = searchParams.get('tab') || 'ledger'
  const activeTab =
    isStaffOrAdmin && (rawTab === 'batch-scan' || rawTab === 'review' || rawTab === 'evaluate')
      ? rawTab
      : 'ledger'
  const policy = useLatestQuery(isStaffOrAdmin ? aiGovernanceApi.getPolicy : null)
  const policyThreshold = policy.data?.pendingOrderThreshold

  const directory = useLatestQuery(loadDirectory)
  const stalls = directory.data ?? []
  const directoryFailed = Boolean(directory.error)
  const refreshStalls = directory.reload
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
  const [statusFilter, setStatusFilter] = useState(() => searchParams.get('status') === 'DEMO' ? '' : searchParams.get('status') || '')
  const [levelFilter, setLevelFilter] = useState(() => searchParams.get('level') || '')
  const [keyword, setKeyword] = useState(() => searchParams.get('keyword') || '')
  const [page, setPage] = useState(1)
  const [evidenceId, setEvidenceId] = useState<number | null>(null)
  const [lastSearch, setLastSearch] = useState(searchParams)
  if (lastSearch !== searchParams) {
    setLastSearch(searchParams)
    setEvidenceId(null)
    const pDomain = searchParams.get('domain')
    const pTab = searchParams.get('tab')
    const pStall = searchParams.get('stallId')
    const pStatus = searchParams.get('status')
    const pLevel = searchParams.get('level')
    const pKw = searchParams.get('keyword')
    if (pTab !== 'review') {
      if (pDomain !== null) setDataDomain(parseDomain(pDomain, 'CN'))
      else if (pKw || pStall) setDataDomain('')
      setStallFilter(pStall ?? '')
      setStatusFilter(pStatus === 'DEMO' ? '' : pStatus ?? '')
      setLevelFilter(pLevel ?? '')
      setKeyword(pKw ?? '')
      setPage(1)
    }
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
  const evaluationRequest = useRef<AbortController | null>(null)
  // Only cancel the read-only assessment. Saving an order has its own idempotency key.
  useEffect(() => () => evaluationRequest.current?.abort(), [evalDto, evalDishId])
  const [assessment, setAssessment] = useState<{
    input: StallInspectionCheckDTO
    dishId?: number
    prediction: MlPredictionResultVO
  } | null>(null)
  // 表单有改动就隐藏旧结论，即使旧请求恰好在此时返回，也不能把它转成新工单。
  const stallPrediction = assessment?.input === evalDto && assessment.dishId === evalDishId
    ? assessment.prediction : null
  const [creatingWorkOrder, setCreatingWorkOrder] = useState(false)
  const [savedAssessment, setSavedAssessment] = useState<{
    assessment: typeof assessment
    order: StallWorkOrderCreateResultVO
  } | null>(null)
  const createdWorkOrder = savedAssessment?.assessment === assessment ? savedAssessment.order : null
  const [printedAt, setPrintedAt] = useState('')

  // Scenario Batch Scan state
  const [requestedScanDomain, setScanDomain] = useState<DataDomainFilter>('CN')
  const [requestedScanStall, setScanStallId] = useState('')
  const scanDomain = boundDomain ?? requestedScanDomain
  const scanStallId = lockedId ? String(lockedId) : requestedScanStall
  const [chosenTemp, setScanTemp] = useState<number>()
  const [chosenHours, setScanHours] = useState<number>()
  const scanTemp = chosenTemp ?? Number(policy.data?.defaultScanTemp ?? 34)
  const scanHours = chosenHours ?? Number(policy.data?.defaultScanHours ?? 4)
  const [scanMaxDishes, setScanMaxDishes] = useState<number>(24)
  const [scanAutoOrder, setScanAutoOrder] = useState<boolean>(false)
  const [scanningBatch, setScanningBatch] = useState(false)
  const [batchResult, setBatchResult] = useState<BatchRiskScanResultVO | null>(null)
  const [dispatchingDishId, setDispatchingDishId] = useState<number | null>(null)

  const [reviewRevision, refreshReview] = useReducer((revision: number) => revision + 1, 0)

  const handlePrintReport = () => {
    setPrintedAt(new Date().toLocaleString('zh-CN'))
    window.setTimeout(() => window.print(), 40)
  }

  const openLedger = (sample: boolean) => setSearchParams({
    tab: 'ledger', domain: dataDomain || 'ALL', source: sample ? 'DEMO' : 'FIELD',
  })
  const queryList = useCallback(async (signal: AbortSignal) => {
    const result = await mlInspectionApi.pageDetails({
      page, size: PAGE_SIZE, stallId: stallFilter ? Number(stallFilter) : undefined,
      status: statusFilter || undefined, level: levelFilter || undefined,
      keyword: keyword.trim() || undefined, dataDomain: dataDomain || undefined,
      demo: demoLedger || undefined, inspectionId: focusId,
    }, signal)
    if (result.records.some(row => (row.inspectionSource === 'DEMO') !== demoLedger)) {
      throw new Error('巡检数据来源不一致')
    }
    return result
  }, [page, stallFilter, statusFilter, levelFilter, keyword, dataDomain, demoLedger, focusId])
  const list = useLatestQuery(queryList, keyword.trim() ? 200 : 0)
  const rows = list.data?.records ?? []
  const totalCount = list.data?.total ?? 0

  const refreshPolicy = policy.reload
  useEffect(() => {
    window.addEventListener('foodsec:policy-updated', refreshPolicy)
    return () => window.removeEventListener('foodsec:policy-updated', refreshPolicy)
  }, [refreshPolicy])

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

  const refreshQueues = () => {
    list.reload()
    refreshReview()
    refreshStalls()
  }

  const refreshAfterCreate = () => {
    setPage(1)
    refreshQueues()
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
      notifyInspectionChanged()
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
      refreshAfterCreate()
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
    setSavedAssessment(null)
    evaluationRequest.current?.abort()
    const controller = new AbortController()
    evaluationRequest.current = controller
    try {
      const res = await mlInspectionApi.evaluateStall(evalDto, controller.signal)
      if (controller.signal.aborted) return
      setAssessment({ input: evalDto, dishId: evalDishId, prediction: res })
      if (res.modelArchitecture?.includes('Fallback')) {
        notify('本地规则估分完成', {
          description: '本次使用规则估分，建档后需人工核验。',
          variant: 'warning',
        })
        return
      }
      notify('档口现场巡检 AI 研判完成', {
        description: res.needsHumanReview
          ? '请查看复核原因，核对原始记录后提交人工核验。'
          : `预测定级：${RISK_LEVEL_ZH[res.predictedLevel] || res.predictedLevel}（风险分 ${res.riskScore}）`,
        variant: res.needsHumanReview || res.predictedLevel === 'HIGH_HAZARD' ? 'warning' : 'success',
      })
    } catch {
      // 错误提示由全局拦截器统一展示
    } finally {
      if (evaluationRequest.current === controller) {
        evaluationRequest.current = null
        setEvaluatingStall(false)
      }
    }
  }

  const handleCreateWorkOrderFromEval = async () => {
    if (policyThreshold == null || !stallPrediction || !evalDto.stallId || createdWorkOrder || creatingWorkOrder) return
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
      setSavedAssessment({ assessment, order: created })
      refreshAfterCreate()
    } catch {
      // 错误提示由全局拦截器统一展示
    } finally {
      setCreatingWorkOrder(false)
    }
  }

  const handleRunBatchScan = async (e: FormEvent) => {
    e.preventDefault()
    if (!policy.data) return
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
        refreshAfterCreate()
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
      refreshAfterCreate()
    } catch {
      // 错误提示由全局拦截器统一展示
    } finally {
      setDispatchingDishId(null)
    }
  }

  return (
    <Tabs
      value={activeTab}
      onValueChange={(next) => setSearchParams({ tab: next })}
      className="space-y-5"
    >
      <div className="flex flex-col gap-3 xl:flex-row xl:items-center xl:justify-between no-print">
        <TabsList className="grid w-full max-w-full shrink-0 grid-cols-2 sm:inline-flex sm:w-fit sm:flex-nowrap sm:overflow-x-auto">
          <TabsTrigger value="ledger" className="shrink-0 gap-1.5">
            <ClipboardCheck className="h-4 w-4" />
            <span>
              隐患排查台账 (<span className="tabular-nums">{list.data?.total ?? '—'}</span>)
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

        <div className="flex shrink-0 flex-wrap items-center gap-2">
          {activeTab === 'ledger' && isStaffOrAdmin &&
            <ReportActions disabled={!rows.length} build={() => ledgerReport(rows)} />}
          {activeTab !== 'review' && <Button type="button" variant="outline" onClick={handlePrintReport}
            title="原始巡检报告包含业务信息，演示请使用脱敏展示">
            <Printer className="h-4 w-4" />
            导出巡检报告 (PDF)
          </Button>}
          {isStaffOrAdmin && (
            <Button type="button" onClick={() => setRunOpen(true)}>
              <Plus className="h-4 w-4" />
              发起抽检并建档
            </Button>
          )}
        </div>
      </div>

      {policy.error && (activeTab === 'evaluate' || activeTab === 'batch-scan') &&
        <QueryFailure name="建档策略" retry={policy.reload} />}
      {directoryFailed && activeTab !== 'review' && <QueryFailure name="档口目录" retry={refreshStalls} />}
      {/* Tab 1: Inspection Ledger */}
      <TabsContent value="ledger" className="space-y-4">
        <div className="hidden print-only-block mb-3 border-b border-gray-300 pb-2">
          <h1 className="text-lg font-bold">FoodSurveillance 食品安全隐患巡检与整改台账报告 · {demoLedger ? '模拟巡检' : '正式巡检'}</h1>
          <p className="text-xs text-gray-600">
            打印时间：{printedAt || '--'} · 当前页记录数：{list.data ? rows.length : '—'} / 总计：{list.data?.total ?? '—'}
          </p>
        </div>

        <Card className="no-print">
          <CardContent className="space-y-3 p-4">
            <InspectionSourceSwitch demo={demoLedger} onChange={next => {
              if (next !== demoLedger) openLedger(next)
            }} />
            {focusId ? (
              <div className="flex flex-wrap items-center gap-3 text-sm">
                <span className="break-all">已定位巡检单 #{focusId}</span>
                <Button variant="outline" size="sm" onClick={() => openLedger(demoLedger)}>
                  查看全部{demoLedger ? '模拟巡检' : '正式巡检'}
                </Button>
              </div>
            ) : (<>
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
                setPage(1)
                openLedger(demoLedger)
              }}
            >
              清空筛选
            </Button>
            </div>
            </>)}
          </CardContent>
        </Card>

        <Card className="print-card">
          <CardHeader>
            <CardTitle>巡检排查与隐患整改闭环队列</CardTitle>
            <CardDescription>
              {demoLedger ? '模拟巡检仅供查看，不计入正式统计、档口评分或人工复核。'
                : '正式巡检按餐品汇总风险检测结果、责任档口与整改进度。'}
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
                {!demoLedger && !focusId && !keyword && !stallFilter && !statusFilter && !levelFilter && (
                  <Button size="sm" variant="outline" onClick={() => openLedger(true)}>查看模拟巡检</Button>
                )}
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
                                setSearchParams({
                                  tab: 'review', reviewStatus: 'REVIEW_REQUIRED', stallId: String(row.stallId),
                                  domain: row.dataDomain || 'ALL', keyword: row.dishName || '',
                                })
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
              {list.data && <PaginationBar
                page={page}
                pageSize={PAGE_SIZE}
                total={totalCount}
                onPageChange={setPage}
              />}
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

                  <Button type="submit" variant="ai" disabled={scanningBatch || !policy.data}>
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
                        <th className="py-2 pr-3 font-medium">风险定级</th>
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
                            ) : it.workOrderError || it.needsHumanReview || (policyThreshold != null && it.riskScore >= policyThreshold) || it.predictedLevel === 'HIGH_HAZARD' || it.predictedLevel === 'MEDIUM_RISK' ? (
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

      {activeTab === 'review' && isStaffOrAdmin && (
        <TabsContent value="review">
          <ReviewWorkbench key={searchParams.toString()} stalls={stalls} directoryFailed={directoryFailed}
            directoryLoading={directory.loading} reloadDirectory={refreshStalls} revision={reviewRevision} refresh={refreshQueues}
            openLedger={item => setSearchParams({
              tab: 'ledger', domain: item.dataDomain || 'ALL', stallId: String(item.stallId),
              keyword: item.dishName, status: '', level: '',
            })} />
        </TabsContent>
      )}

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
                          {stallPrediction.reviewAdvice?.chinese?.exposure && stallPrediction.needsHumanReview && (
                            <Badge variant="warn">{stallPrediction.reviewAdvice.chinese.exposure.active?.length
                              ? '优先核查当前异常' : '当前风险待核实'}</Badge>
                          )}
                          {stallPrediction.reviewAdvice?.chinese?.exposure && <span>模型初评</span>}
                          <RiskBadge level={stallPrediction.needsHumanReview && stallPrediction.predictedLevel === 'SAFE'
                            ? 'REVIEW_REQUIRED' : stallPrediction.predictedLevel} />
                          {stallPrediction.needsHumanReview && (
                            <Badge variant="warn">
                              {stallPrediction.modelArchitecture?.includes('Fallback') ? '离线规则估分' : '结果存疑'} · 建档后待人工核验
                            </Badge>
                          )}
                          {!stallPrediction.needsHumanReview &&
                            (stallPrediction.predictionSet?.length ?? 0) > 0 && (
                            <Badge variant="outline">未触发复核条件</Badge>
                            )}
                          {stallPrediction.criticalProbability != null && <span className="text-sm font-semibold">
                            模型高危信号：
                            <span className="ml-1 font-mono text-[#6366F1]">
                              {((stallPrediction.criticalProbability ?? 0) * 100).toFixed(1)}%
                            </span>
                          </span>}
                        </div>
                        {!stallPrediction.needsHumanReview && stallPrediction.levelDescription && (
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
                            disabled={policyThreshold == null || creatingWorkOrder || Boolean(createdWorkOrder)}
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

                    <PredictionReasoning prediction={stallPrediction} mode="inspection" />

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
                              原文中的否定表述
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
                          labels={MODEL_GRADES}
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
                      title="模型关注的现场描述用词（中英对照）"
                    />

                    {Object.keys(stallPrediction.featureAttentions ?? {}).length > 0 && <Card className="shadow-none">
                      <CardHeader className="pb-2">
                        <CardTitle className="text-sm">模型关注的档口特征</CardTitle>
                        <CardDescription>权重仅反映模型的关注程度，不能证明某项特征导致了风险。</CardDescription>
                      </CardHeader>
                      <CardContent>
                        <ProbabilityBars
                          items={stallPrediction.featureAttentions}
                          accent="indigo"
                          maxItems={8}
                        />
                      </CardContent>
                    </Card>}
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
                        setSavedAssessment(null)
                        reloadProfile(true)
                      }}
                    >
                      {stalls.map((s) => (
                        <option key={s.id} value={String(s.id)}>
                          [{s.dataDomain || 'CN'}] {s.stallName} · {s.hygieneScore ?? 90}分({s.safetyGrade || 'A'}级)
                        </option>
                      ))}
                    </Select>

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
                    <label htmlFor="inspection-description" className="text-xs font-semibold">现场检查与违规描述（支持中英文）</label>
                    <Textarea
                      id="inspection-description"
                      aria-describedby="inspection-description-help"
                      rows={3}
                      value={evalDto.violationText || ''}
                      onChange={(e) =>
                        setEvalDto({ ...evalDto, violationText: e.target.value })
                      }
                      placeholder="描述后厨温控、生熟分离、留样规范、虫害隐患或合规复查情况..."
                    />
                    <p id="inspection-description-help" className="text-xs leading-relaxed text-muted-foreground">
                      请写明检查对象、观察结果和实测值。描述缺失时需人工核实并补充，无法自动定级。
                    </p>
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

      {activeTab === 'ledger' && isStaffOrAdmin && evidenceId != null && (
        <InspectionEvidenceDialog id={evidenceId} onClose={() => setEvidenceId(null)} />
      )}

    </Tabs>
  )
}
