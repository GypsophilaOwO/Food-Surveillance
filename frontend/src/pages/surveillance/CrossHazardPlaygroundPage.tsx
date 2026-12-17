import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import type { EChartsCoreOption } from 'echarts/core'
import {
  Activity,
  AlertTriangle,
  ClipboardPlus,
  Flame,
  HeartPulse,
  ImagePlus,
  Pill,
  Play,
  Printer,
  RotateCcw,
  ScanSearch,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
} from 'lucide-react'
import { aiGovernanceApi, crossHazardApi, dishApi, mlInspectionApi } from '@/api'
import { AuthorityKnowledgeBasePanel } from './AuthorityKnowledgeBasePanel'
import { EChartBox } from '@/components/charts/EChartBox'
import { ProbabilityBars } from '@/components/charts/ProbabilityBars'
import { RiskGaugeChart } from '@/components/charts/RiskGaugeChart'
import { TokenAttentionHighlighter } from '@/components/charts/TokenAttentionHighlighter'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { ModelInfoTip } from '@/components/ui/model-info-tip'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { DomainFilterBar, DomainTag, type DataDomainFilter } from '@/components/ui/domain-switcher'
import { PaginationBar } from '@/components/ui/pagination'
import { RiskBadge } from '@/components/ui/risk-badge'
import { Select } from '@/components/ui/select'
import { StorageConditionSlider } from './StorageConditionSlider'
import { SmartSearchInput } from '@/components/ui/smart-search-input'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { saveOcrDraft } from '@/lib/ocrDishDraft'
import { useAuth } from '@/context/AuthContext'
import { notifyInspection, useInspectionWrite } from '@/lib/inspection'
import { notify } from '@/lib/notify'
import { cn } from '@/lib/utils'
import type {
  AiPolicyConfig,
  CrossHazardDetailVO,
  CrossHazardRule,
  DishSafetyReportVO,
  FoodDish,
  KnowledgeSummaryVO,
  OcrScanResultVO,
} from '@/types'

const SCENARIO_PRESETS = [
  { label: '低温冷链合格 (1h · 4℃)', hours: 1, temp: 4 },
  { label: '常温出餐常规 (1.5h · 25℃)', hours: 1.5, temp: 25 },
  { label: '温控超时变质预警 (5h · 32℃)', hours: 5, temp: 32 },
]

const RISK_LEVEL_ZH: Record<string, string> = {
  HIGH_HAZARD: '高危警报',
  MEDIUM_RISK: '中度隐患',
  LOW_RISK: '低度关注',
  SAFE: '安全正常',
}

function parseSingleDomainParam(raw: string | null): DataDomainFilter {
  if (!raw) return 'CN'
  const up = raw.toUpperCase()
  if (up === 'US' || up === 'CN') return up
  if (up === 'ALL') return ''
  return 'CN'
}

export function CrossHazardPlaygroundPage() {
  const { user, isAdmin, isStaffOrAdmin } = useAuth()
  const isStallStaff = user?.role === 'STALL_STAFF'
  const navigate = useNavigate()
  const [searchParams, setSearchParams] = useSearchParams()
  const urlDishIdParam = searchParams.get('dishId')
  const initialDishId = Number(urlDishIdParam) || 1
  const urlTab = searchParams.get('tab')
  const activeTab =
    urlTab === 'single' || urlTab === 'ocr' || urlTab === 'multi' || urlTab === 'rules'
      ? urlTab
      : 'single'
  const urlSubTab = searchParams.get('subtab') || undefined
  const urlKnowledgeKeyword = searchParams.get('keyword') || undefined

  const [menu, setMenu] = useState<{ key: string; records: FoodDish[]; failed?: boolean } | null>(null)
  const [reloadMenu, setReloadMenu] = useState(0)
  const detailRequest = useRef<AbortController | null>(null)
  const [dishCache, setDishCache] = useState<Record<number, FoodDish>>({})
  const [singleDomain, setSingleDomain] = useState<DataDomainFilter>(() =>
    parseSingleDomainParam(searchParams.get('domain')),
  )
  const [singleSearch, setSingleSearch] = useState('')
  const menuKey = JSON.stringify([singleDomain, singleSearch.trim(), reloadMenu])
  const menuReady = menu?.key === menuKey
  const dishes = menuReady ? menu.records : []
  const [multiDomain, setMultiDomain] = useState<DataDomainFilter>('CN')
  const [multiKeyword, setMultiKeyword] = useState('')
  const [multiPage, setMultiPage] = useState(1)
  const [multiDishes, setMultiDishes] = useState<FoodDish[]>([])
  const [multiTotal, setMultiTotal] = useState(0)
  const [rules, setRules] = useState<CrossHazardRule[]>([])
  const [knowledgeSummary, setKnowledgeSummary] = useState<KnowledgeSummaryVO | null>(null)
  const [selectedDishId, setSelectedDishId] = useState<number>(initialDishId)
  const pinnedDishIdRef = useRef<number | null>(urlDishIdParam ? initialDishId : null)
  const [linkedDish, setLinkedDish] = useState(urlDishIdParam)
  if (linkedDish !== urlDishIdParam) {
    setLinkedDish(urlDishIdParam)
    if (urlDishIdParam) setSelectedDishId(initialDishId)
  }
  const selectedDish = dishes.find(d => d.id === selectedDishId) ?? dishCache[selectedDishId]
  const activeDish = menuReady && !menu.failed && selectedDish &&
    (!singleDomain || (selectedDish.dataDomain ?? 'CN') === singleDomain) &&
    (selectedDish.status == null || selectedDish.status === 1) ? selectedDish : null
  const [storageHours, setStorageHours] = useState<number>(1.5)
  const [envTemp, setEnvTemp] = useState<number>(25)
  const [dragging, setDragging] = useState(false)
  const [savingSingle, setSavingSingle] = useState(false)
  const [failedPreview, setFailedPreview] = useState<string | null>(null)
  const [lastSingle, setLastSingle] = useState<{ report: DishSafetyReportVO; hours: number; temp: number } | null>(null)
  // 同菜品重算时保留报告，避免左栏收起后改变右侧 sticky 滑杆的位置。
  const displayed = activeDish && lastSingle?.report.dishId === selectedDishId ? lastSingle : null
  const singleReport = displayed?.report
  const previewKey = `${selectedDishId}:${storageHours}:${envTemp}`
  const matchesInputs = displayed?.hours === storageHours && displayed.temp === envTemp
  const previewFailed = Boolean(activeDish) && !matchesInputs && failedPreview === previewKey
  const reportReady = matchesInputs && !dragging && !savingSingle

  const [multiIds, setMultiIds] = useState<number[]>([])
  const [runningMulti, setRunningMulti] = useState(false)
  const [lastMulti, setLastMulti] = useState<{ ids: number[]; hazards: CrossHazardDetailVO[] } | null>(null)
  const multiHazards = lastMulti?.ids === multiIds ? lastMulti.hazards : null

  const [ocrScanning, setOcrScanning] = useState(false)
  const [ocrPreviewUrl, setOcrPreviewUrl] = useState<string | null>(null)
  const [ocrResult, setOcrResult] = useState<OcrScanResultVO | null>(null)
  const [importingFromOcr, setImportingFromOcr] = useState(false)
  const saveInspection = useInspectionWrite(mlInspectionApi.run)
  const ocrSeq = useRef(0)
  const [activePolicy, setActivePolicy] = useState<AiPolicyConfig | null>(null)

  const matchSeq = useRef(0)
  useEffect(() => () => { matchSeq.current++ }, [activeTab])
  useEffect(() => () => { ocrSeq.current++ }, [])

  const handleImportOcrToDish = async () => {
    if (!ocrResult?.hasIngredientList || !user || !isStaffOrAdmin || importingFromOcr) return
    const seq = ++matchSeq.current
    const terms = Array.from(
      new Set([
        ...(ocrResult.detectedIngredients || []),
        ...(ocrResult.highConcernAdditives || []),
      ]),
    )
    if (terms.length === 0) {
      notify('当前识图未提取出配料关键词，请先上传清晰的配料表照片', { variant: 'warning' })
      return
    }
    setImportingFromOcr(true)
    try {
      const matched = await dishApi.matchIngredientsFromOcr({
        ingredientNames: terms,
        extractedText: ocrResult.extractedText || undefined,
        extractedNutrition: (ocrResult.extractedNutrition as Record<string, unknown>) || undefined,
      })
      if (seq !== matchSeq.current) return
      saveOcrDraft(user, {
        ...matched,
        mayContainClaims: ocrResult.mayContainClaims || ocrResult.mayContainAllergens,
      })
      notify('已自动对齐成分库配料，正在跳转建菜表单', {
        description: `成功对齐 ${matched.matchedCount} 项原料${
          matched.unmatchedCount > 0 ? `，另有 ${matched.unmatchedCount} 项待人工核对` : ''
        }`,
        variant: 'success',
      })
      navigate('/dishes?fromOcr=1')
    } catch {
      // The API client reports failed requests. Keep the current photo available for retry.
    } finally {
      setImportingFromOcr(false)
    }
  }

  useEffect(() => {
    aiGovernanceApi
      .getPolicy()
      .then(setActivePolicy)
      .catch(() => {})
  }, [])

  const saveCurrentInspection = async () => {
    if (!reportReady || !singleReport || singleReport.inspectionId) return
    setSavingSingle(true)
    try {
      const report = await saveInspection({
        dishId: selectedDishId,
        currentStorageHours: storageHours,
        currentEnvTemp: envTemp,
      })
      if (notifyInspection(report)) {
        setLastSingle(prev => prev === displayed ? { report, hours: storageHours, temp: envTemp } : prev)
      }
    } catch {
      // 建档失败保留原报告，可用同一请求编号重试。
    } finally {
      setSavingSingle(false)
    }
  }

  const mergeDishCache = useCallback((items: FoodDish[]) => {
    setDishCache((prev) => {
      const next = { ...prev }
      for (const item of items) {
        if (item.id) next[item.id] = item
      }
      return next
    })
  }, [])

  useEffect(() => {
    crossHazardApi
      .listRules()
      .then((res) => setRules(res))
      .catch(() => {})
    crossHazardApi
      .getKnowledgeSummary()
      .then((res) => setKnowledgeSummary(res))
      .catch(() => {})
  }, [])

  const loadPinnedDish = useCallback((id: number, followDomain: boolean) => {
    detailRequest.current?.abort()
    const request = new AbortController()
    detailRequest.current = request
    dishApi.getDetail(id, request.signal).then(({ dish }) => {
      if (request.signal.aborted || pinnedDishIdRef.current !== id || dish?.id !== id) return
      const domain = (dish.dataDomain || 'CN').toUpperCase()
      if (followDomain && (domain === 'US' || domain === 'CN')) setSingleDomain(domain)
      mergeDishCache([dish])
    }).catch(() => {
      if (!request.signal.aborted) pinnedDishIdRef.current = null
    })
  }, [mergeDishCache])

  useEffect(() => {
    if (urlDishIdParam) {
      pinnedDishIdRef.current = initialDishId
      loadPinnedDish(initialDishId, true)
    }
    return () => {
      detailRequest.current?.abort()
      pinnedDishIdRef.current = null
    }
  }, [initialDishId, urlDishIdParam, loadPinnedDish])

  useEffect(() => {
    if (activeTab !== 'single' || !activeDish || dragging || matchesInputs || previewFailed) return
    // 所有预览共用这一处调度。拖动时取消旧预览，键盘连按也只推演最后一组参数。
    const controller = new AbortController()
    const { signal } = controller
    const timer = window.setTimeout(() => {
      crossHazardApi.inspectDish({
        dishId: selectedDishId,
        currentStorageHours: storageHours,
        currentEnvTemp: envTemp,
      }, signal).then(report => {
        if (signal.aborted) return
        if (report.dishId !== selectedDishId || (report.mlPrediction?.routedDomain && singleDomain &&
          report.mlPrediction.routedDomain !== singleDomain)) {
          setFailedPreview(previewKey)
          return
        }
        setFailedPreview(null)
        setLastSingle({ report, hours: storageHours, temp: envTemp })
      }).catch(() => {
        if (!signal.aborted) setFailedPreview(previewKey)
      })
    }, displayed ? 120 : 0)
    return () => {
      window.clearTimeout(timer)
      controller.abort()
    }
  }, [activeTab, activeDish, singleDomain, dragging, matchesInputs, previewFailed, previewKey, selectedDishId, storageHours, envTemp, displayed])

  useEffect(() => {
    const controller = new AbortController()
    const { signal } = controller
    dishApi.page({
      page: 1, size: 50, status: 1,
      keyword: singleSearch.trim() || undefined,
      dataDomain: singleDomain || undefined,
    }, signal).then(({ records }) => {
      if (signal.aborted) return
      const visible = records.filter(d => !singleDomain || (d.dataDomain ?? 'CN') === singleDomain)
      setMenu({ key: menuKey, records: visible })
      mergeDishCache(visible)
      if (pinnedDishIdRef.current == null) {
        setSelectedDishId(id => visible.some(d => d.id === id) ? id : visible[0]?.id ?? 0)
      }
    }).catch(() => {
      if (!signal.aborted) setMenu({ key: menuKey, records: [], failed: true })
    })
    return () => controller.abort()
  }, [singleSearch, singleDomain, menuKey, mergeDishCache])

  useEffect(() => {
    const controller = new AbortController()
    dishApi.page({
      page: multiPage, size: 12, status: 1,
      keyword: multiKeyword.trim() || undefined,
      dataDomain: multiDomain || undefined,
    }, controller.signal).then((res) => {
      if (controller.signal.aborted) return
      setMultiDishes(res.records)
      setMultiTotal(res.total)
      mergeDishCache(res.records)
    }).catch(() => {})
    return () => controller.abort()
  }, [multiPage, multiKeyword, multiDomain, mergeDishCache])

  const handleMultiDetect = async () => {
    if (multiIds.length < 2) {
      notify('跨菜品检测至少需要勾选 2 道菜品', { variant: 'warning' })
      return
    }
    setRunningMulti(true)
    try {
      const res = await crossHazardApi.detectMultiDish({ dishIds: multiIds })
      setLastMulti({ ids: multiIds, hazards: res })
      notify(
        res.length > 0 ? `检出 ${res.length} 项同餐配伍禁忌` : '同餐配伍未见毒理冲突',
        { variant: res.length > 0 ? 'warning' : 'success' },
      )
    } finally {
      setRunningMulti(false)
    }
  }

  useEffect(() => {
    return () => {
      if (ocrPreviewUrl) {
        URL.revokeObjectURL(ocrPreviewUrl)
      }
    }
  }, [ocrPreviewUrl])

  const runOcrFile = async (file: File) => {
    if (file.size > 5 * 1024 * 1024) {
      notify('图片体积超过 5MB 上限，请压缩或裁剪配料表区域后重试', { variant: 'warning' })
      return
    }
    const seq = ++ocrSeq.current
    matchSeq.current++
    setOcrResult(null)
    setOcrScanning(true)
    const localPreview = URL.createObjectURL(file)
    setOcrPreviewUrl(localPreview)
    try {
      const res = await crossHazardApi.scanLabelImage(file)
      if (seq !== ocrSeq.current) return
      if (!res.hasIngredientList || !res.detectedIngredients?.length) {
        notify('未识别到完整配料表，请补拍配料区域', { variant: 'warning' })
        return
      }
      setOcrResult(res)
      notify('配料表 OCR 识图评估完成', {
        description: `识别成分 ${res.detectedIngredients.length} 项 -> ${res.mlPrediction?.predictedLevel || '已研判'}`,
        variant: 'success',
      })
    } catch {
      // client interceptor already notifies the user on API errors
    } finally {
      if (seq === ocrSeq.current) setOcrScanning(false)
    }
  }

  const runDemoLabelScan = async (variant: 'hazard' | 'negated' = 'hazard') => {
    const canvas = document.createElement('canvas')
    canvas.width = 780
    canvas.height = 310
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    ctx.fillStyle = '#FFFFFF'
    ctx.fillRect(0, 0, canvas.width, canvas.height)
    ctx.strokeStyle = variant === 'negated' ? '#10B981' : '#E5E7EB'
    ctx.lineWidth = 3
    ctx.strokeRect(12, 12, canvas.width - 24, canvas.height - 24)
    ctx.fillStyle = '#111827'
    ctx.font = 'bold 26px "Microsoft YaHei", sans-serif'
    if (variant === 'negated') {
      ctx.fillText('低敏纯净高钙纯牛奶（配料豁免声明示例）', 36, 62)
      ctx.font = '21px "Microsoft YaHei", sans-serif'
      ctx.fillText('配料表：鲜牛奶，水，不含花生，零添加苯甲酸钠，', 36, 118)
      ctx.fillText('无蔗糖，未检出亚硝酸钠，但含有少量大豆卵磷脂。', 36, 162)
      ctx.fillStyle = '#059669'
      ctx.font = '18px "Microsoft YaHei", sans-serif'
      ctx.fillText('声明：花生-free · 无人工合成色素 · 仅大豆卵磷脂微量辅助乳化。', 36, 232)
    } else {
      ctx.fillText('风味香辣烤肠（高加工添加剂示例）', 36, 62)
      ctx.font = '22px "Microsoft YaHei", sans-serif'
      ctx.fillText('配料表：猪肉，鸡肉，水，食用淀粉，大豆分离蛋白，', 36, 118)
      ctx.fillText('白砂糖，食用盐，亚硝酸钠，山梨酸钾，卡拉胶，', 36, 162)
      ctx.fillText('日落黄，三聚磷酸钠，食用香精。', 36, 206)
      ctx.fillStyle = '#4B5563'
      ctx.font = '18px "Microsoft YaHei", sans-serif'
      ctx.fillText('致敏物质提示：本产品含有大豆制品，可能含有花生与牛奶成分。', 36, 256)
    }

    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'))
    if (!blob) return
    const demoFile = new File([blob], `demo_${variant}_label.png`, { type: 'image/png' })
    await runOcrFile(demoFile)
  }

  const microbialCurveOption = useMemo<EChartsCoreOption>(() => {
    const kin = singleReport?.mlPrediction?.microbialKinetics
    const pts = kin?.growthCurve ?? []
    const curHour = kin?.storageHours ?? displayed?.hours ?? 0
    const curDelta = kin?.deltaLogCfu ?? 0
    return {
      tooltip: {
        trigger: 'axis',
        formatter: (params: Array<{ dataIndex: number }>) => {
          const idx = params?.[0]?.dataIndex ?? 0
          const pt = pts[idx]
          if (!pt) return ''
          return `存放时长: <b>${pt.hour} h</b><br/>理论增殖量 Δlog10(CFU/g): <b>+${pt.deltaLogCfu.toFixed(3)}</b><br/>预测菌落数 log10: <b>${pt.logCfu.toFixed(2)}</b>`
        },
      },
      grid: { top: 28, right: 20, bottom: 26, left: 48 },
      xAxis: {
        type: 'category',
        data: pts.map((p) => `${p.hour}h`),
        axisLabel: { fontSize: 10 },
      },
      yAxis: {
        type: 'value',
        name: 'Δlog10(CFU/g)',
        min: 0,
        max: (val: { max: number }) => Math.max(2.6, Number((val.max + 0.4).toFixed(1))),
        axisLabel: { fontSize: 10 },
      },
      series: [
        {
          name: '细菌滋生预测趋势',
          type: 'line',
          smooth: true,
          showSymbol: false,
          lineStyle: { width: 2.5, color: kin?.dangerZoneFlag ? '#EF4444' : '#059669' },
          areaStyle: {
            color: kin?.dangerZoneFlag ? 'rgba(239,68,68,0.12)' : 'rgba(5,150,105,0.10)',
          },
          data: pts.map((p) => p.deltaLogCfu),
          markLine: {
            silent: true,
            symbol: 'none',
            data: [
              {
                yAxis: kin?.alertThresholdDeltaLog ?? 2.0,
                lineStyle: { color: '#F97316', type: 'dashed', width: 1.5 },
                label: { formatter: '食安腐败警戒线 (+2.0 log)', position: 'insideEndTop', fontSize: 10 },
              },
            ],
          },
          markPoint: {
            data: [
              {
                name: '当前工况',
                coord: [`${Number(curHour.toFixed(2))}h`, curDelta],
                value: `+${curDelta.toFixed(2)}`,
                itemStyle: { color: '#6366F1' },
              },
            ],
          },
        },
      ],
    }
  }, [singleReport?.mlPrediction?.microbialKinetics, displayed?.hours])

  return (
    <Tabs
      value={activeTab}
      onValueChange={(next) => {
        setDragging(false)
        setSearchParams((prev) => {
          const p = new URLSearchParams(prev)
          p.set('tab', next)
          return p
        })
      }}
      className="space-y-5"
    >
      <div className="flex flex-col gap-3 xl:flex-row xl:items-center xl:justify-between">
        <TabsList className="flex-nowrap overflow-x-auto w-fit max-w-full shrink-0">
          <TabsTrigger value="single" className="shrink-0 gap-1.5">
            <Activity className="h-3.5 w-3.5" />
            食材存放与变质推演
          </TabsTrigger>
          <TabsTrigger value="ocr" className="shrink-0 gap-1.5">
            <ScanSearch className="h-3.5 w-3.5" />
            配料表拍照识图
          </TabsTrigger>
          <TabsTrigger value="multi" className="shrink-0 gap-1.5">
            <Flame className="h-3.5 w-3.5" />
            同餐搭配禁忌排查
          </TabsTrigger>
          <TabsTrigger value="rules" className="shrink-0 gap-1.5">
            <ShieldCheck className="h-3.5 w-3.5" />
            权威食安知识库 (
            <span className="tabular-nums">
              {(knowledgeSummary?.crossRuleCount ?? rules.length) +
                (knowledgeSummary?.hazardGuideCount ?? 0) +
                (knowledgeSummary?.additiveCount ?? 0) +
                (knowledgeSummary?.drugConflictCount ?? 0)}
            </span>
            )
          </TabsTrigger>
        </TabsList>
        <div className="flex flex-wrap items-center gap-2">
          {singleReport?.mlPrediction?.routedDomain && (
            <DomainTag domain={singleReport.mlPrediction.routedDomain} />
          )}
          {singleReport?.mlPrediction?.modelArchitecture && (
            <ModelInfoTip
              label={
                singleReport.mlPrediction.routedDomain === 'US'
                  ? '进口食品风控评估'
                  : '现烹中餐风控评估'
              }
              modelArchitecture={singleReport.mlPrediction.modelArchitecture}
              calibrationTemperature={singleReport.mlPrediction.calibrationTemperature}
              predictionSet={singleReport.mlPrediction.predictionSet}
              uncertaintyEntropy={singleReport.mlPrediction.uncertaintyEntropy}
            />
          )}
        </div>
      </div>

      {/* Mode 1: Single Dish Storage & Spoilage Assessment */}
      <TabsContent value="single">
        <div className="grid gap-6 lg:grid-cols-12">
          {/* Left Viewport (8 cols) */}
          <div
            aria-busy={!menuReady || dragging || Boolean(activeDish && !matchesInputs && !previewFailed)}
            className={cn('min-w-0 space-y-5 lg:col-span-8', displayed && (!matchesInputs || dragging) && 'opacity-60')}
          >
            <Card>
              <CardHeader className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <CardTitle className="flex flex-wrap items-center gap-2">
                    <span>{singleReport?.dishName || '选择菜品开始检测'}</span>
                    {singleReport?.mlPrediction?.predictedLevel && (
                      <RiskBadge level={singleReport.mlPrediction.needsHumanReview && singleReport.mlPrediction.predictedLevel === 'SAFE'
                        ? 'REVIEW_REQUIRED' : singleReport.mlPrediction.predictedLevel} />
                    )}
                    {singleReport?.inspectionId && (
                      <Badge variant="outline">{singleReport.deduplicated ? '复用' : '台账'} #{singleReport.inspectionId}</Badge>
                    )}
                    {singleReport?.effectiveLevel && singleReport.effectiveLevel !== singleReport.mlPrediction?.predictedLevel && (
                      <Badge variant="outline">复核后 {RISK_LEVEL_ZH[singleReport.effectiveLevel]}</Badge>
                    )}
                    {singleReport?.mlPrediction?.novaProcessingLevel && (
                      <Badge variant="outline">
                        加工度 Lv.{singleReport.mlPrediction.novaProcessingLevel}
                      </Badge>
                    )}
                  </CardTitle>
                  <CardDescription>
                    窗口/专柜：{singleReport?.stallName || '--'} · 原料 {singleReport?.ingredientCount ?? 0} 种 · 添加剂 {singleReport?.additiveCount ?? 0} 种
                    {singleReport?.containsRaw ? ' · 含生鲜冷食成分' : ''}
                  </CardDescription>
                  {displayed && (
                    <div className="mt-1 text-xs tabular-nums text-muted-foreground">
                      {matchesInputs && !dragging ? '本次推演' : '上次推演'} · {displayed.hours.toFixed(1)} h · {displayed.temp} ℃
                    </div>
                  )}
                </div>
              </CardHeader>

              <CardContent className="space-y-5">
                {singleReport?.overallSuggestion && (
                  <div className="rounded-xl border border-border bg-background p-3.5 text-sm">
                    <span className="font-semibold text-foreground">综合安全建议：</span>
                    <span className="text-muted-foreground">{singleReport.overallSuggestion}</span>
                  </div>
                )}

                {singleReport?.mlPrediction && activePolicy && (
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#C7D2FE] bg-[#EEF2FF]/55 px-3.5 py-2.5 text-xs dark:border-indigo-900 dark:bg-indigo-950/30">
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge variant="ai">生效策略: {activePolicy.policyMode}</Badge>
                      <span className="text-foreground">
                        {singleReport.mlPrediction.needsHumanReview ||
                         singleReport.mlPrediction.confidence == null ||
                         singleReport.mlPrediction.confidence < activePolicy.reviewConfidenceFloor
                          ? '建档后需先人工核验，核验前不扣分、不发通告'
                          : singleReport.mlPrediction.riskScore >= activePolicy.autoBulletinThreshold
                          ? `当前风险分 ${singleReport.mlPrediction.riskScore}，已达紧急通告线，处置以建档回执为准`
                          : singleReport.mlPrediction.riskScore >= activePolicy.pendingOrderThreshold
                            ? `当前风险分 (${singleReport.mlPrediction.riskScore}) 已达待整改建档线 (≥${activePolicy.pendingOrderThreshold}分)，建议下发巡检单`
                            : `当前风险分 ${singleReport.mlPrediction.riskScore}，低于分数阈值，建档时还将核对风险等级`}
                      </span>
                    </div>
                    {(singleReport.mlPrediction.confidence ?? 1) < activePolicy.reviewConfidenceFloor && (
                      <Badge variant="warn">
                        低于复核置信线 ({(activePolicy.reviewConfidenceFloor * 100).toFixed(0)}%) · 建议人工复核
                      </Badge>
                    )}
                  </div>
                )}

                {singleReport?.mlPrediction && (
                  <div className="grid gap-4 md:grid-cols-2">
                    <div className="rounded-2xl border border-border bg-background/60 p-4">
                      <RiskGaugeChart
                        score={singleReport.mlPrediction.riskScore}
                        needsReview={singleReport.mlPrediction.needsHumanReview === true}
                        title={singleReport.mlPrediction.confidence == null ? '离线规则估分 · 待核验' : `模型置信度 ${(singleReport.mlPrediction.confidence * 100).toFixed(1)}%`}
                        height={210}
                      />
                    </div>
                    <div className="space-y-4 rounded-2xl border border-border bg-background/60 p-4">
                      <div>
                        <div className="mb-2 text-xs font-semibold text-foreground">
                          各风险等级评估概率
                        </div>
                        <ProbabilityBars
                          items={singleReport.mlPrediction.classProbabilities}
                          accent="indigo"
                          maxItems={4}
                        />
                      </div>
                      {(singleReport.mlPrediction.predictionSet?.length ?? 0) > 0 && (
                        <div className="space-y-1.5 border-t border-border pt-2.5 text-xs">
                          <div className="flex flex-wrap items-center justify-between gap-1.5">
                            <span className="font-semibold text-foreground">AI 结论可信程度</span>
                            {singleReport.mlPrediction.needsHumanReview ? (
                              <Badge variant="warn">处于边界区间 · 建议人工二次复核</Badge>
                            ) : (
                              <Badge variant="safe">
                                <ShieldCheck className="h-3 w-3" />
                                AI 结论明确（高置信）
                              </Badge>
                            )}
                          </div>
                          <div className="text-[11px] text-muted-foreground">
                            {singleReport.mlPrediction.needsHumanReview
                              ? `系统认为该样本可能介于 ${singleReport.mlPrediction.predictionSet
                                  ?.map((lvl) => RISK_LEVEL_ZH[lvl] || lvl)
                                  .join(' / ')} 之间，建议管理员复检核实。`
                              : '当前仅有一个候选等级，请结合配方和现场信息核对。'}
                          </div>
                        </div>
                      )}
                    </div>
                  </div>
                )}

                {/* Microbial Spoilage Trend Card */}
                {singleReport?.mlPrediction?.microbialKinetics && (
                  <Card className="border-[#E0E7FF] shadow-none dark:border-indigo-900/60">
                    <CardHeader className="pb-2">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <CardTitle className="flex items-center gap-2 text-sm">
                          <Activity className="h-4 w-4 text-[#059669]" />
                          食物存放变质趋势模拟 · {singleReport.mlPrediction.microbialKinetics.targetPathogenZh}
                        </CardTitle>
                        <Badge
                          variant={
                            singleReport.mlPrediction.microbialKinetics.dangerZoneFlag ? 'danger' : 'safe'
                          }
                        >
                          {singleReport.mlPrediction.microbialKinetics.dangerZoneFlag
                            ? '易加速变质 · 建议尽快冷藏'
                            : '当前温控条件稳定'}
                        </Badge>
                      </div>
                      <CardDescription className="text-[11px]">
                        科学依据：{singleReport.mlPrediction.microbialKinetics.kineticBasis}
                      </CardDescription>
                    </CardHeader>
                    <CardContent className="space-y-3">
                      <div className="rounded-xl border border-border bg-muted/20 px-3 py-2 text-xs text-foreground">
                        {singleReport.mlPrediction.microbialKinetics.dangerZoneFlag
                          ? `当前 ${singleReport.mlPrediction.microbialKinetics.envTempC}℃ 存放 ${singleReport.mlPrediction.microbialKinetics.storageHours} 小时已处于微生物活跃增殖温区，继续常温放置易加速腐败，建议尽快冷链储存或停止售卖。`
                          : singleReport.mlPrediction.microbialKinetics.lagHours == null
                            ? `当前温度 (${singleReport.mlPrediction.microbialKinetics.envTempC}℃) 或食材水分活度有效抑制了菌落繁殖，变质速度极慢。`
                            : `当前环境下食材预计尚有约 ${singleReport.mlPrediction.microbialKinetics.lagHours.toFixed(1)} 小时安全缓冲期，建议在规定时限内食用或保持低温。`}
                      </div>
                      <div className="grid grid-cols-2 gap-2.5 text-xs sm:grid-cols-4">
                        <div className="rounded-xl border border-border bg-muted/20 p-2.5">
                          <div className="text-[11px] text-muted-foreground">预测菌落增长量</div>
                          <div className="mt-0.5 text-base font-bold tabular-nums text-foreground">
                            +{singleReport.mlPrediction.microbialKinetics.deltaLogCfu?.toFixed(3) ?? '0.000'} log
                          </div>
                        </div>
                        <div className="rounded-xl border border-border bg-muted/20 p-2.5">
                          <div className="text-[11px] text-muted-foreground">菌群繁殖速率</div>
                          <div className="mt-0.5 text-base font-bold tabular-nums text-primary">
                            {singleReport.mlPrediction.microbialKinetics.muMaxPerHour?.toFixed(3) ?? '0.000'} /h
                          </div>
                        </div>
                        <div className="rounded-xl border border-border bg-muted/20 p-2.5">
                          <div className="text-[11px] text-muted-foreground">安全抑制缓冲期</div>
                          <div className="mt-0.5 text-base font-bold tabular-nums text-[#6366F1]">
                            {singleReport.mlPrediction.microbialKinetics.lagHours != null
                              ? `${singleReport.mlPrediction.microbialKinetics.lagHours.toFixed(1)} h`
                              : '完全抑制'}
                          </div>
                        </div>
                        <div className="rounded-xl border border-border bg-muted/20 p-2.5">
                          <div className="text-[11px] text-muted-foreground">食材酸碱 / 水活度</div>
                          <div className="mt-0.5 text-sm font-semibold tabular-nums">
                            pH {singleReport.mlPrediction.microbialKinetics.matrixPh} /{' '}
                            aw {singleReport.mlPrediction.microbialKinetics.matrixAw}
                          </div>
                        </div>
                      </div>
                      {(singleReport.mlPrediction.microbialKinetics.growthCurve?.length ?? 0) > 0 && (
                        <EChartBox option={microbialCurveOption} height={210} />
                      )}
                    </CardContent>
                  </Card>
                )}

                {/* PyTorch Token Attention Tags */}
                <TokenAttentionHighlighter
                  tokens={singleReport?.mlPrediction?.tokenAttentions}
                />

                {/* Feature Attentions + Allergens */}
                {singleReport?.mlPrediction && (
                  <div className="grid gap-4 md:grid-cols-2">
                    <Card className="shadow-none">
                      <CardHeader className="pb-2">
                        <CardTitle className="text-sm">特征自注意力归因权重</CardTitle>
                      </CardHeader>
                      <CardContent>
                        <ProbabilityBars
                          items={singleReport.mlPrediction.featureAttentions}
                          accent="indigo"
                          maxItems={6}
                        />
                      </CardContent>
                    </Card>
                    <Card className="shadow-none">
                      <CardHeader className="pb-2">
                        <CardTitle className="text-sm">8 类致敏原预测分布</CardTitle>
                      </CardHeader>
                      <CardContent>
                        <ProbabilityBars
                          items={singleReport.mlPrediction.predictedAllergens}
                          maxItems={6}
                        />
                      </CardContent>
                    </Card>
                  </div>
                )}

                {/* Hit Toxicology Rules */}
                {(singleReport?.crossHazardDetails?.length ?? 0) > 0 && (
                  <div className="space-y-2.5">
                    <div className="flex items-center gap-1.5 text-sm font-semibold text-foreground">
                      <AlertTriangle className="h-4 w-4 text-[#F97316]" />
                      命中的成分交叉相克毒理规则 ({singleReport!.crossHazardDetails.length})
                    </div>
                    {singleReport!.crossHazardDetails.map((rule, i) => (
                      <div
                        key={i}
                        className="rounded-2xl border border-[#FED7AA] bg-[#FFF7ED] p-4 text-xs dark:border-orange-900 dark:bg-orange-950/30"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="text-sm font-semibold text-foreground">
                            {rule.ingredientAName} × {rule.ingredientBName}：{rule.ruleName}
                          </span>
                          <RiskBadge level={rule.hazardLevel} />
                        </div>
                        {rule.toxicologyMechanism && (
                          <p className="mt-2 text-muted-foreground">
                            <strong>毒理机制：</strong>
                            {rule.toxicologyMechanism}
                          </p>
                        )}
                        {rule.symptoms && (
                          <p className="mt-1 text-muted-foreground">
                            <strong>临床症状：</strong>
                            {rule.symptoms}
                          </p>
                        )}
                        {rule.preventiveMeasure && (
                          <p className="mt-1 font-medium text-[#14532D] dark:text-emerald-300">
                            <strong>烹饪防控建议：</strong>
                            {rule.preventiveMeasure}
                          </p>
                        )}
                        {rule.sourceStandard && (
                          <p className="mt-1 text-[11px] text-muted-foreground">
                            <strong>权威出处：</strong>
                            {rule.sourceStandard}
                          </p>
                        )}
                      </div>
                    ))}
                  </div>
                )}

                {/* Matched Single-Ingredient Natural Toxins, Pathogens & Kitchen CCP Redlines */}
                {(singleReport?.matchedHazardGuides?.length ?? 0) > 0 && (
                  <div className="space-y-2.5">
                    <div className="flex items-center gap-1.5 text-sm font-semibold text-foreground">
                      <ShieldAlert className="h-4 w-4 text-rose-500" />
                      后厨加工与储存控制红线 · 高危食材防控指引 (
                      {singleReport!.matchedHazardGuides!.length})
                    </div>
                    <div className="grid gap-2.5 md:grid-cols-2">
                      {singleReport!.matchedHazardGuides!.map((guide) => (
                        <div
                          key={guide.id ?? guide.hazardCode}
                          className="flex flex-col justify-between rounded-2xl border border-rose-200/80 bg-rose-50/45 p-3.5 text-xs dark:border-rose-900/70 dark:bg-rose-950/20"
                        >
                          <div className="space-y-1.5">
                            <div className="flex flex-wrap items-start justify-between gap-2">
                              <div className="space-y-1">
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <Badge variant="outline" className="text-[10px]">
                                    {guide.hazardCategory}
                                  </Badge>
                                  <span className="font-mono text-[10px] text-muted-foreground">
                                    {guide.hazardCode}
                                  </span>
                                </div>
                                <div className="text-sm font-semibold text-foreground">
                                  {guide.title}
                                </div>
                              </div>
                              <RiskBadge
                                level={guide.severity}
                                labelOverride={
                                  guide.severity === 'CRITICAL'
                                    ? '极危红线'
                                    : guide.severity === 'HIGH'
                                      ? '高危防控'
                                      : '中度留意'
                                }
                              />
                            </div>
                            <p className="text-muted-foreground">
                              <strong className="text-foreground">风险因子：</strong>
                              {guide.riskAgent}
                            </p>
                            <p className="text-muted-foreground">
                              <strong className="text-foreground">触发条件：</strong>
                              {guide.triggerCondition}
                            </p>
                            <p className="rounded-xl border border-emerald-500/25 bg-emerald-500/10 px-2.5 py-1.5 font-medium text-[#14532D] dark:text-emerald-300">
                              <strong>关键控制点 (CCP)：</strong>
                              {guide.ccpControlMeasure}
                            </p>
                            {guide.hiddenCarriers && (
                              <p className="text-[11px] text-amber-700 dark:text-amber-300">
                                <strong>隐性载体提示：</strong>
                                {guide.hiddenCarriers}
                              </p>
                            )}
                          </div>
                          <p className="mt-2 border-t border-border/60 pt-1.5 text-[10px] text-muted-foreground">
                            权威出处：{guide.sourceStandard}
                          </p>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </CardContent>
            </Card>
          </div>

          {/* Right Environment & Storage Parameter Sidebar (4 cols) */}
          <div className="min-w-0 lg:col-span-4">
            <Card className="sticky top-20">
              <CardHeader>
                <CardTitle className="flex flex-wrap items-center justify-between gap-2 text-base">
                  <span>储存条件与环境温度模拟</span>
                  <span
                    role="status"
                    className={cn(
                      'inline-flex h-5 w-20 shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-full border text-[10px] font-medium',
                      previewFailed && !dragging
                        ? 'border-destructive/30 bg-destructive/10 text-destructive'
                        : 'border-emerald-500/25 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300',
                    )}
                  >
                    <span className="h-1.5 w-1.5 rounded-full bg-current" />
                    {dragging ? '调整中' : !menuReady ? '加载中' : !activeDish ? '待选菜品' : previewFailed ? '推演失败' : !matchesInputs ? '推演中' : '实时联动'}
                  </span>
                </CardTitle>
                <CardDescription>
                  拖动时显示所选数值，松开后自动更新检测结果。
                  <span className="mt-1 block truncate font-medium tabular-nums">
                    {displayed
                      ? `${matchesInputs && !dragging ? '当前报告' : '上次报告'} · ${displayed.hours.toFixed(1)} h · ${displayed.temp} ℃`
                      : '暂无当前菜品的检测报告'}
                  </span>
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-6">
                <div className="space-y-1.5">
                  <label className="text-xs font-semibold">选择待检测菜品 / 进口食品</label>
                  <DomainFilterBar
                    allowAll
                    compact
                    className="w-full"
                    value={singleDomain}
                    onChange={(next) => {
                      if (next === singleDomain && !singleSearch) return
                      detailRequest.current?.abort()
                      pinnedDishIdRef.current = null
                      setMenu(null)
                      setFailedPreview(null)
                      setSingleSearch('')
                      setSingleDomain(next)
                    }}
                  />
                  <SmartSearchInput
                    scope="dish"
                    dataDomain={singleDomain}
                    inputClassName="h-8 text-xs"
                    value={singleSearch}
                    onChange={(next) => {
                      detailRequest.current?.abort()
                      pinnedDishIdRef.current = null
                      setSingleSearch(next)
                    }}
                    onSelectSuggestion={(item) => {
                      setSingleSearch(item.fillValue)
                      if (
                        (item.dataDomain === 'CN' || item.dataDomain === 'US') &&
                        singleDomain &&
                        singleDomain !== item.dataDomain
                      ) {
                        setSingleDomain(item.dataDomain)
                      }
                      if (item.entityType === 'DISH' && item.id) {
                        pinnedDishIdRef.current = item.id
                        setSelectedDishId(item.id)
                        loadPinnedDish(item.id, !item.dataDomain)
                      } else {
                        pinnedDishIdRef.current = null
                      }
                    }}
                    placeholder="搜菜名 / 俗称 / 英文品名 / 拼音"
                  />
                  <Select
                    aria-label="待检测菜品"
                    disabled={!menuReady || menu?.failed}
                    value={activeDish ? String(selectedDishId) : ''}
                    onChange={(e) => {
                      const nextId = Number(e.target.value)
                      detailRequest.current?.abort()
                      pinnedDishIdRef.current = nextId
                      setSelectedDishId(nextId)
                    }}
                  >
                    {!activeDish && <option value="" disabled>{!menuReady ? '正在加载菜品…' : menu?.failed ? '菜品加载失败' : '请选择当前分区菜品'}</option>}
                    {activeDish && !dishes.some((d) => d.id === selectedDishId) && dishCache[selectedDishId] && (
                      <option value={String(selectedDishId)}>
                        {dishCache[selectedDishId].dishName} ({dishCache[selectedDishId].category} ·{' '}
                        {dishCache[selectedDishId].storageTemp})
                      </option>
                    )}
                    {dishes.map((d) => (
                      <option key={d.id} value={String(d.id)}>
                        {d.dishName} ({d.category} · {d.storageTemp})
                      </option>
                    ))}
                  </Select>
                </div>

                <StorageConditionSlider
                  kind="hours"
                  value={storageHours}
                  onCommit={setStorageHours}
                  onDraggingChange={setDragging}
                />
                <StorageConditionSlider
                  kind="temperature"
                  value={envTemp}
                  onCommit={setEnvTemp}
                  onDraggingChange={setDragging}
                />

                {/* Scenario Presets */}
                <div className="space-y-2">
                  <div className="text-xs font-semibold text-muted-foreground">快捷场景预设</div>
                  <div className="flex flex-col gap-1.5">
                    {SCENARIO_PRESETS.map((preset) => (
                      <button
                        key={preset.label}
                        type="button"
                        onClick={() => {
                          setStorageHours(preset.hours)
                          setEnvTemp(preset.temp)
                          setFailedPreview(null)
                        }}
                        className="flex items-center justify-between rounded-xl border border-border bg-background px-3 py-2 text-left text-xs hover:border-primary/60 hover:bg-secondary/50"
                      >
                        <span className="font-medium">{preset.label}</span>
                        <Flame className="h-3.5 w-3.5 text-muted-foreground" />
                      </button>
                    ))}
                  </div>
                </div>

                <div className="flex flex-wrap gap-2 pt-1">
                  <Button
                    type="button"
                    variant="outline"
                    className="shrink-0 px-3.5 text-xs"
                    onClick={() => {
                      setStorageHours(1.5)
                      setEnvTemp(25)
                      setFailedPreview(null)
                    }}
                  >
                    <RotateCcw className="h-3.5 w-3.5" />
                    重置
                  </Button>
                  {(() => {
                    if (menuReady && menu?.failed) {
                      return <Button type="button" className="flex-1 text-xs" onClick={() => setReloadMenu(n => n + 1)}>重载菜品</Button>
                    }
                    if (previewFailed) {
                      return (
                        <Button type="button" className="min-w-0 flex-1 text-xs" disabled={dragging} onClick={() => setFailedPreview(null)}>
                          重新推演
                        </Button>
                      )
                    }
                    const canLogCurrentDish =
                      isAdmin ||
                      (isStallStaff && user?.stallId != null && activeDish?.stallId === user.stallId)
                    return canLogCurrentDish ? (
                      <Button
                        type="button"
                        className="min-w-0 flex-1 px-3 text-xs"
                        disabled={!reportReady || Boolean(singleReport?.inspectionId)}
                        onClick={saveCurrentInspection}
                      >
                        <ClipboardPlus className="h-3.5 w-3.5 shrink-0" />
                        <span className="truncate">{savingSingle ? '建档中...' : reportReady && singleReport?.inspectionId ? '已建档' : '写入巡检台账'}</span>
                      </Button>
                    ) : (
                      <Button
                        type="button"
                        className="min-w-0 flex-1 px-3 text-xs"
                        disabled={!reportReady}
                        onClick={() => window.print()}
                      >
                        <Printer className="h-3.5 w-3.5 shrink-0" />
                        <span className="truncate">打印 / 导出评估单</span>
                      </Button>
                    )
                  })()}
                </div>
              </CardContent>
            </Card>
          </div>
        </div>
      </TabsContent>

      {/* Mode 2: Multi-Dish Combination Conflict Scanner */}
      <TabsContent value="multi">
        <Card>
          <CardHeader>
            <CardTitle>同餐搭配禁忌排查</CardTitle>
            <CardDescription>
              勾选 2 道及以上同餐食用的菜品或食品，系统将两两交叉比对全部原料并匹配权威毒理与国标法规
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <DomainFilterBar
              allowAll
              compact
              value={multiDomain}
              onChange={(next) => {
                setMultiKeyword('')
                setMultiDomain(next)
                setMultiPage(1)
              }}
            />

            <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
              <SmartSearchInput
                scope="dish"
                dataDomain={multiDomain}
                className="flex-1 sm:max-w-xs"
                inputClassName="text-xs"
                value={multiKeyword}
                onChange={(next) => {
                  setMultiKeyword(next)
                  setMultiPage(1)
                }}
                onSelectSuggestion={(item) => {
                  setMultiKeyword(item.fillValue)
                  if (
                    (item.dataDomain === 'CN' || item.dataDomain === 'US') &&
                    multiDomain &&
                    multiDomain !== item.dataDomain
                  ) {
                    setMultiDomain(item.dataDomain)
                  }
                  setMultiPage(1)
                }}
                placeholder="搜菜名 / 俗称 / 英文品名 / 拼音"
              />
              <div className="flex flex-wrap items-center gap-1.5">
                {multiIds.map((id) => (
                  <Badge
                    key={id}
                    variant="secondary"
                    className="cursor-pointer"
                    onClick={() => setMultiIds((prev) => prev.filter((x) => x !== id))}
                  >
                    {dishCache[id]?.dishName || `菜品 #${id}`} ×
                  </Badge>
                ))}
              </div>
            </div>

            {multiDishes.length === 0 ? (
              <div className="space-y-2.5 rounded-xl bg-muted/40 py-8 text-center text-xs text-muted-foreground">
                <div>
                  {multiDomain
                    ? `当前仅在「${multiDomain === 'US' ? '进口包装专柜' : '现烹中餐窗口'}」分区内检索，暂未找到匹配餐品`
                    : '未找到匹配的餐品，请调整关键词'}
                </div>
                {multiDomain && multiKeyword && (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      setMultiDomain('')
                      setMultiPage(1)
                    }}
                  >
                    切换到「全部餐饮与商超」继续查找
                  </Button>
                )}
              </div>
            ) : (
            <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
              {multiDishes.map((d) => {
                const active = multiIds.includes(d.id!)
                return (
                  <button
                    key={d.id}
                    type="button"
                    onClick={() =>
                      setMultiIds((prev) =>
                        prev.includes(d.id!) ? prev.filter((x) => x !== d.id) : [...prev, d.id!],
                      )
                    }
                    className={cn(
                      'flex items-center justify-between rounded-xl border p-3 text-left text-xs transition',
                      active
                        ? 'border-primary bg-[#DCFCE7] text-[#14532D]'
                        : 'border-border bg-card hover:border-primary/40',
                    )}
                  >
                    <div>
                      <div className="flex items-center gap-1.5">
                        <DomainTag domain={d.dataDomain} />
                        <span className="font-semibold">{d.dishName}</span>
                      </div>
                      <div className="mt-0.5 text-[11px] opacity-75">
                        {d.category} · {d.cookingMethod}
                      </div>
                    </div>
                    <Badge variant={active ? 'safe' : 'outline'}>
                      {active ? '已选' : '选择'}
                    </Badge>
                  </button>
                )
              })}
            </div>
            )}

            <PaginationBar
              page={multiPage}
              pageSize={12}
              total={multiTotal}
              onPageChange={setMultiPage}
            />

            <Button type="button" disabled={runningMulti} onClick={handleMultiDetect}>
              <Play className="h-4 w-4" />
              {runningMulti ? '正在跨菜品扫描...' : `执行跨菜品碰撞扫描 (${multiIds.length} 道菜)`}
            </Button>

            {multiHazards !== null && (
              <div className="space-y-3 border-t border-border pt-4">
                {multiHazards.length === 0 ? (
                  <div className="rounded-xl bg-[#DCFCE7] p-4 text-xs font-medium text-[#14532D]">
                    当前选中的菜品组合暂未命中成分配伍冲突规则。
                  </div>
                ) : (
                  multiHazards.map((hz, i) => (
                    <div key={i} className="rounded-2xl border border-[#FECACA] bg-[#FEF2F2] p-4 text-xs">
                      <div className="flex items-center justify-between">
                        <span className="text-sm font-semibold text-[#991B1B]">
                          {hz.ingredientAName} + {hz.ingredientBName} · {hz.ruleName}
                        </span>
                        <RiskBadge level={hz.hazardLevel} />
                      </div>
                      <p className="mt-1.5 text-muted-foreground">{hz.toxicologyMechanism}</p>
                      {hz.preventiveMeasure && (
                        <p className="mt-1 font-medium text-foreground">建议：{hz.preventiveMeasure}</p>
                      )}
                      {hz.sourceStandard && (
                        <p className="mt-1 text-[11px] text-muted-foreground">
                          权威出处：{hz.sourceStandard}
                        </p>
                      )}
                    </div>
                  ))
                )}
              </div>
            )}
          </CardContent>
        </Card>
      </TabsContent>

      {/* Mode 3: Multi-Dimensional Authoritative Knowledge Base */}
      <TabsContent value="rules">
        <AuthorityKnowledgeBasePanel
          key={JSON.stringify([urlSubTab, urlKnowledgeKeyword])}
          rules={rules}
          summary={knowledgeSummary}
          initialSubTab={urlSubTab}
          initialKeyword={urlKnowledgeKeyword}
        />
      </TabsContent>

      {/* Mode 4: Packaging Label RapidOCR + PyTorch Scanner */}
      <TabsContent value="ocr">
        <div className="grid gap-6 lg:grid-cols-12">
          <div className="space-y-4 lg:col-span-5">
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2 text-base">
                  <ScanSearch className="h-4 w-4 text-primary" />
                  上传包装配料表图片
                </CardTitle>
                <CardDescription>
                  离线识别中英文包装文字，自动排查食品添加剂、致敏原与高加工风险
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                <label className="flex cursor-pointer flex-col items-center justify-center gap-2 rounded-2xl border-2 border-dashed border-border bg-muted/30 p-6 text-center transition hover:border-primary/60">
                  <ImagePlus className="h-7 w-7 text-primary" />
                  <span className="text-xs font-medium text-foreground">
                    {ocrScanning ? '正在智能识图分析中...' : '点击选择食品包装配料表照片 (JPG / PNG ≤ 5MB)'}
                  </span>
                  <input
                    type="file"
                    accept=".jpg,.jpeg,.png,.gif,image/jpeg,image/png,image/gif"
                    className="hidden"
                    disabled={ocrScanning}
                    onChange={(e) => {
                      const f = e.target.files?.[0]
                      if (f) void runOcrFile(f)
                      e.target.value = ''
                    }}
                  />
                </label>

                <div className="grid gap-2 sm:grid-cols-2">
                  <Button
                    type="button"
                    variant="outline"
                    className="w-full text-xs"
                    disabled={ocrScanning}
                    onClick={() => void runDemoLabelScan('hazard')}
                  >
                    <Sparkles className="h-3.5 w-3.5 text-[#6366F1]" />
                    示例 1：加工烤肠配料表
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    className="w-full text-xs"
                    disabled={ocrScanning}
                    onClick={() => void runDemoLabelScan('negated')}
                  >
                    <ShieldCheck className="h-3.5 w-3.5 text-[#059669]" />
                    示例 2：“不含花生”豁免测试
                  </Button>
                </div>

                {ocrPreviewUrl && (
                  <div className="overflow-hidden rounded-xl border border-border bg-background p-2">
                    <img
                      src={ocrPreviewUrl}
                      alt="配料表预览"
                      className="max-h-56 w-full object-contain"
                    />
                  </div>
                )}

                {ocrResult?.extractedText && (
                  <div className="space-y-1.5 rounded-xl border border-border bg-background p-3 text-xs">
                    <div className="font-semibold text-foreground">识别出的包装文字原文</div>
                    <pre className="whitespace-pre-wrap font-sans text-muted-foreground">
                      {ocrResult.extractedText}
                    </pre>
                  </div>
                )}
              </CardContent>
            </Card>
          </div>

          <div className="space-y-4 lg:col-span-7">
            <Card>
              <CardHeader>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <CardTitle>配料表智能解析与风险报告</CardTitle>
                    <CardDescription>无需手动录入，拍照即可自动核查高关注成分与致敏原</CardDescription>
                  </div>
                  {ocrResult?.mlPrediction?.predictedLevel && (
                    <div className="flex flex-wrap items-center gap-2">
                      <RiskBadge level={ocrResult.mlPrediction.predictedLevel} />
                      {ocrResult.mlPrediction.novaProcessingLevel && (
                        <Badge variant="outline">
                          加工度 Lv.{ocrResult.mlPrediction.novaProcessingLevel}
                        </Badge>
                      )}
                      {ocrResult.mlPrediction.externalHazardProb != null && ocrResult.mlPrediction.externalHazardProb >= 0.6 && (
                        <Badge variant="danger">
                          跨语种语义召回相似: {ocrResult.mlPrediction.externalHazardCategoryZh || ocrResult.mlPrediction.externalHazardCategory} (
                          {(ocrResult.mlPrediction.externalHazardProb * 100).toFixed(0)}%)
                        </Badge>
                      )}
                      {ocrResult.mlPrediction.needsHumanReview ? (
                        <Badge variant="warn">
                          边界存疑 · 建议人工复核 (
                          {ocrResult.mlPrediction.predictionSet
                            ?.map((lvl) => RISK_LEVEL_ZH[lvl] || lvl)
                            .join(' / ')}
                          )
                        </Badge>
                      ) : (
                        (ocrResult.mlPrediction.predictionSet?.length ?? 0) > 0 && (
                          <Badge variant="safe">
                            <ShieldCheck className="h-3 w-3" />
                            AI 结论明确
                          </Badge>
                        )
                      )}
                    </div>
                  )}
                </div>
                {ocrResult?.hasIngredientList && isStaffOrAdmin && (
                  <div className="mt-2 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-primary/30 bg-primary/5 px-3 py-2 text-xs">
                    <span className="text-muted-foreground">
                      已识别 <strong className="text-foreground">{ocrResult.detectedIngredients?.length ?? 0}</strong> 项配料，可直接自动对齐成分库并预填建菜表单（走防瞎填质检）
                    </span>
                    <Button
                      type="button"
                      size="sm"
                      disabled={importingFromOcr}
                      onClick={() => void handleImportOcrToDish()}
                    >
                      <ClipboardPlus className="h-3.5 w-3.5" />
                      {importingFromOcr ? '正在对齐成分库...' : '一键导入为新菜品 / 商品'}
                    </Button>
                  </div>
                )}
              </CardHeader>
              <CardContent className="space-y-4">
                {!ocrResult ? (
                  <div className="rounded-2xl border border-dashed border-border bg-muted/20 py-14 text-center text-xs text-muted-foreground">
                    上传配料表照片或点击左侧示例按钮，即可快速识别成分风险与安全声明
                  </div>
                ) : (
                  <>
                    {/* [P0-2] Personal Health Profile Verdict Banner */}
                    {ocrResult.personalHealthCheck && (
                      <div
                        className={cn(
                          'space-y-2 rounded-2xl border p-3.5 text-xs',
                          ocrResult.personalHealthCheck.verdict === 'AVOID'
                            ? 'border-red-300 bg-red-50/80 text-red-900 dark:border-red-800 dark:bg-red-950/50 dark:text-red-100'
                            : ocrResult.personalHealthCheck.verdict === 'CAUTION'
                              ? 'border-amber-300 bg-amber-50/80 text-amber-900 dark:border-amber-800 dark:bg-amber-950/45 dark:text-amber-100'
                              : ocrResult.personalHealthCheck.verdict === 'SAFE'
                                ? 'border-emerald-300 bg-emerald-50/75 text-emerald-900 dark:border-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-100'
                                : 'border-border bg-muted/40 text-muted-foreground',
                        )}
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="flex items-center gap-1.5 font-semibold">
                            <HeartPulse className="h-4 w-4" />
                            个人健康档案实时避雷核查
                          </span>
                          <Badge
                            variant={
                              ocrResult.personalHealthCheck.verdict === 'AVOID'
                                ? 'danger'
                                : ocrResult.personalHealthCheck.verdict === 'CAUTION'
                                  ? 'warn'
                                  : ocrResult.personalHealthCheck.verdict === 'SAFE'
                                    ? 'safe'
                                    : 'outline'
                            }
                          >
                            {ocrResult.personalHealthCheck.verdict === 'AVOID'
                              ? '不建议食用'
                              : ocrResult.personalHealthCheck.verdict === 'CAUTION'
                                  ? '请核对风险提示'
                                : ocrResult.personalHealthCheck.verdict === 'SAFE'
                                  ? '未发现已登记的直接冲突'
                                  : '尚未建档'}
                          </Badge>
                        </div>
                        <p>{ocrResult.personalHealthCheck.summary}</p>
                        {!ocrResult.personalHealthCheck.hasProfile && (
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            className="h-7 text-xs"
                            onClick={() => navigate('/personal-warning')}
                          >
                            前往建立个人健康档案 &rarr;
                          </Button>
                        )}
                        {(ocrResult.personalHealthCheck.matchedUserAllergens?.length ?? 0) > 0 && (
                          <div className="flex flex-wrap gap-1.5">
                            {ocrResult.personalHealthCheck.matchedUserAllergens!.map((item, idx) => (
                              <Badge key={idx} variant="danger">
                                {item}
                              </Badge>
                            ))}
                          </div>
                        )}
                        {(ocrResult.personalHealthCheck.matchedMayContainAllergens?.length ?? 0) > 0 && (
                          <div className="flex flex-wrap gap-1.5">
                            {ocrResult.personalHealthCheck.matchedMayContainAllergens!.map((item, idx) => (
                              <Badge key={idx} variant="warn">
                                {item}
                              </Badge>
                            ))}
                          </div>
                        )}
                        {(ocrResult.personalHealthCheck.matchedUserChronicRisks?.length ?? 0) > 0 && (
                          <div className="flex flex-wrap gap-1.5">
                            {ocrResult.personalHealthCheck.matchedUserChronicRisks!.map((item, idx) => (
                              <Badge key={idx} variant="warn">
                                {item}
                              </Badge>
                            ))}
                          </div>
                        )}
                        {(ocrResult.personalHealthCheck.matchedUserDrugConflicts?.length ?? 0) > 0 && (
                          <div className="space-y-1.5 pt-1">
                            {ocrResult.personalHealthCheck.matchedUserDrugConflicts!.map((dc) => (
                              <div
                                key={dc.conflictCode}
                                className="rounded-xl border border-indigo-300/70 bg-indigo-50/70 px-2.5 py-2 text-foreground dark:border-indigo-800 dark:bg-indigo-950/50"
                              >
                                <div className="flex flex-wrap items-center justify-between gap-1 font-semibold">
                                  <span className="flex items-center gap-1">
                                    <Pill className="h-3.5 w-3.5 text-indigo-500" />
                                    {dc.drugName} × {dc.matchedFoodLabel} ({dc.mechanism})
                                  </span>
                                  <RiskBadge level={dc.severity} labelOverride={dc.severity === 'HIGH' ? '高危冲突' : '中度关注'} />
                                </div>
                                <p className="mt-0.5 text-[11px] text-muted-foreground">{dc.recommendation}</p>
                              </div>
                            ))}
                            {ocrResult.personalHealthCheck.medicalDisclaimer && (
                              <p className="text-[10px] opacity-80">
                                {ocrResult.personalHealthCheck.medicalDisclaimer}
                              </p>
                            )}
                          </div>
                        )}
                      </div>
                    )}

                    <div className="space-y-2 rounded-xl border border-border bg-background p-3.5 text-xs">
                      {(ocrResult.presentIllegalSubstances?.length ?? 0) > 0 && (
                        <div className="flex flex-wrap items-center gap-1.5 rounded-lg border border-destructive/40 bg-destructive/10 px-2.5 py-1.5">
                          <span className="font-bold text-destructive">禁用/非法添加物告警：</span>
                          {ocrResult.presentIllegalSubstances?.map((sub) => (
                            <Badge key={sub} variant="danger">
                              {sub}
                            </Badge>
                          ))}
                        </div>
                      )}
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="font-semibold text-foreground">高关注添加剂：</span>
                        {ocrResult.highConcernAdditives.length === 0 ? (
                          <span className="text-muted-foreground">未检出高关注合成添加剂</span>
                        ) : (
                          ocrResult.highConcernAdditives.map((a) => (
                            <Badge key={a} variant="danger">
                              {a}
                            </Badge>
                          ))
                        )}
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="font-semibold text-foreground">致敏物质提示：</span>
                        {ocrResult.matchedAllergenHints.length === 0 ? (
                          <span className="text-muted-foreground">无常见致敏提示</span>
                        ) : (
                          ocrResult.matchedAllergenHints.map((h) => (
                            <Badge key={h} variant="warn">
                              {h}
                            </Badge>
                          ))
                        )}
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5 pt-1">
                        <span className="font-semibold text-foreground">包装否定声明</span>
                        {(ocrResult.negatedClaims?.length ?? 0) === 0 ? (
                          <span className="text-muted-foreground">未检测到否定/零添加豁免声明</span>
                        ) : (
                          ocrResult.negatedClaims?.map((c, idx) => (
                            <Badge key={`${c}-${idx}`} variant="safe">
                              {c}
                            </Badge>
                          ))
                        )}
                      </div>
                      {Boolean(ocrResult.mayContainClaims?.length || ocrResult.mayContainAllergens?.length) && (
                        <div className="space-y-1.5 rounded-lg bg-amber-50 p-3 text-amber-900 dark:bg-amber-950/40 dark:text-amber-100">
                          <p className="font-semibold">可能含有或共用产线 · 请核对原包装</p>
                          <p>{(ocrResult.mayContainClaims?.length ? ocrResult.mayContainClaims : ocrResult.mayContainAllergens)?.join('、')}</p>
                          <p>这些提示单独保留，不自动作为配方导入。</p>
                        </div>
                      )}
                      <div className="flex flex-wrap items-center gap-1.5 pt-1">
                        <span className="font-semibold text-foreground">识别配料项：</span>
                        {ocrResult.detectedIngredients.map((item, idx) => (
                          <Badge key={`${item}-${idx}`} variant="outline">
                            {item}
                          </Badge>
                        ))}
                      </div>
                    </div>

                    {/* [P0-2] GB 2760 & EFSA Additive Standards Reverse-Lookup */}
                    {(ocrResult.matchedAdditiveStandards?.length ?? 0) > 0 && (
                      <div className="space-y-2 rounded-xl border border-border bg-background p-3.5 text-xs">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="font-semibold text-foreground">
                            GB 2760 &amp; EFSA 权威添加剂毒理限量反查 ({ocrResult.matchedAdditiveStandards!.length})
                          </span>
                          <Badge variant="ai">关联 309 种国标/EFSA 库</Badge>
                        </div>
                        <div className="grid gap-2 sm:grid-cols-2">
                          {ocrResult.matchedAdditiveStandards!.map((std) => (
                            <div
                              key={std.id}
                              className="rounded-xl border border-border/80 bg-muted/20 p-2.5 space-y-1"
                            >
                              <div className="flex flex-wrap items-center justify-between gap-1">
                                <div className="flex items-center gap-1.5 font-semibold text-foreground">
                                  <span>{std.cnName}</span>
                                  {std.eNumber && (
                                    <span className="rounded bg-indigo-500/15 px-1.5 py-0.5 font-mono text-[10px] text-indigo-600 dark:text-indigo-300">
                                      {std.eNumber}
                                    </span>
                                  )}
                                </div>
                                <Badge
                                  variant={
                                    std.riskLevel === 'C'
                                      ? 'danger'
                                      : std.riskLevel === 'B'
                                        ? 'warn'
                                        : 'safe'
                                  }
                                >
                                  GB {std.riskLevel}级
                                </Badge>
                              </div>
                              <div className="text-[11px] text-muted-foreground">
                                功能：{std.functionalClass}
                                {std.efsaOverexposure === 'high' ? ' · EFSA 高过暴露' : std.efsaOverexposure === 'moderate' ? ' · EFSA 中等过暴露' : ''}
                              </div>
                              {std.efsaAdi && (
                                <div className="text-[11px] font-medium text-indigo-700 dark:text-indigo-300">
                                  毒理基准：{std.efsaAdi}
                                </div>
                              )}
                              {std.gb2760MaxSummary && (
                                <div className="line-clamp-2 text-[10px] text-muted-foreground">
                                  国标限量：{std.gb2760MaxSummary}
                                </div>
                              )}
                            </div>
                          ))}
                        </div>
                      </div>
                    )}

                    {/* [P0-2] Matched CCP & GB 7718 Allergen Guides */}
                    {(ocrResult.matchedHazardGuides?.length ?? 0) > 0 && (
                      <div className="space-y-2 rounded-xl border border-rose-200/70 bg-rose-50/35 p-3.5 text-xs dark:border-rose-900/60 dark:bg-rose-950/20">
                        <div className="flex items-center gap-1.5 font-semibold text-foreground">
                          <ShieldAlert className="h-4 w-4 text-rose-500" />
                          命中高危成分与 GB 7718 致敏防控提示 ({ocrResult.matchedHazardGuides!.length})
                        </div>
                        <div className="grid gap-2 sm:grid-cols-2">
                          {ocrResult.matchedHazardGuides!.map((g) => (
                            <div key={g.id ?? g.hazardCode} className="rounded-xl border border-border/70 bg-background/80 p-2.5 space-y-1">
                              <div className="flex items-center justify-between gap-1">
                                <span className="font-semibold text-foreground">{g.title}</span>
                                <Badge variant="outline" className="text-[10px]">{g.hazardCategory}</Badge>
                              </div>
                              <p className="text-[11px] text-[#14532D] dark:text-emerald-300">
                                防控要点：{g.ccpControlMeasure}
                              </p>
                              {g.hiddenCarriers && (
                                <p className="text-[10px] text-amber-700 dark:text-amber-300">
                                  隐性载体：{g.hiddenCarriers}
                                </p>
                              )}
                            </div>
                          ))}
                        </div>
                      </div>
                    )}

                    {(() => {
                      const nut = ocrResult.extractedNutrition
                      if (!nut) return null
                      const sodiumMgVal =
                        nut.sodiumMg100g != null
                          ? Number(nut.sodiumMg100g)
                          : nut.sodium100g != null
                            ? Number(nut.sodium100g) * 1000
                            : null
                      const cells = [
                        { label: '能量', val: nut.energyKcal100g, unit: 'kcal', digits: 1 },
                        { label: '蛋白质', val: nut.proteins100g, unit: 'g', digits: 1 },
                        { label: '脂肪', val: nut.fat100g, unit: 'g', digits: 1 },
                        { label: '饱和脂肪', val: nut.saturatedFat100g, unit: 'g', digits: 1 },
                        { label: '碳水化合物', val: nut.carbohydrates100g, unit: 'g', digits: 1 },
                        { label: '糖', val: nut.sugars100g, unit: 'g', digits: 1 },
                        { label: '钠', val: sodiumMgVal, unit: 'mg', digits: 0 },
                        { label: '等效食盐', val: nut.salt100g, unit: 'g', digits: 2 },
                      ].filter((item) => item.val != null)
                      if (cells.length === 0) return null
                      return (
                        <div className="space-y-2.5 rounded-xl border border-border bg-background p-3.5 text-xs">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="font-semibold text-foreground">
                              GB 28050 营养成分表结构化解析 ({nut.nutritionBasis || '每 100g/100mL'})
                            </span>
                            <div className="flex flex-wrap items-center gap-1.5">
                              {nut.servingSizeRaw && (
                                <Badge variant="ai">
                                  原包装基准: 每份 {nut.servingSizeRaw}
                                </Badge>
                              )}
                              <Badge variant={nut.parseMethod?.includes('实测') ? 'safe' : 'outline'}>
                                {nut.parseMethod || '智能营养表结构化解析'}
                              </Badge>
                            </div>
                          </div>
                          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                            {cells.map((item) => (
                              <div key={item.label} className="rounded-lg border border-border/80 bg-muted/20 px-2.5 py-1.5">
                                <div className="text-[11px] text-muted-foreground">{item.label}</div>
                                <div className="font-bold tabular-nums text-foreground">
                                  {Number(item.val).toFixed(item.digits)} {item.unit}
                                </div>
                              </div>
                            ))}
                          </div>
                        </div>
                      )
                    })()}

                    {ocrResult.mlPrediction && (
                      <>
                        <div className="grid gap-4 md:grid-cols-2">
                          <div className="rounded-2xl border border-border bg-background/60 p-3">
                            <RiskGaugeChart
                              score={ocrResult.mlPrediction.riskScore}
                              title={`评估参考把握度 ${((ocrResult.mlPrediction.confidence ?? 0) * 100).toFixed(1)}%`}
                              height={200}
                            />
                          </div>
                          <div className="rounded-2xl border border-border bg-background/60 p-4">
                            <div className="mb-2 text-xs font-semibold">四分类概率</div>
                            <ProbabilityBars
                              items={ocrResult.mlPrediction.classProbabilities}
                              accent="indigo"
                              maxItems={4}
                            />
                          </div>
                        </div>

                        <TokenAttentionHighlighter tokens={ocrResult.mlPrediction.tokenAttentions} />

                        <div className="rounded-2xl border border-border bg-background/60 p-4">
                          <div className="mb-2 text-xs font-semibold">8 类潜在致敏原预测分布</div>
                          <ProbabilityBars items={ocrResult.mlPrediction.predictedAllergens} maxItems={6} />
                        </div>
                      </>
                    )}
                  </>
                )}
              </CardContent>
            </Card>
          </div>
        </div>
      </TabsContent>
    </Tabs>
  )
}
