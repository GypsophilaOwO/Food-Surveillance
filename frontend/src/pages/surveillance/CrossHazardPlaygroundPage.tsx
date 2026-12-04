import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import type { EChartsCoreOption } from 'echarts/core'
import {
  Activity,
  AlertTriangle,
  BookOpen,
  ClipboardPlus,
  Flame,
  ImagePlus,
  Play,
  RotateCcw,
  ScanSearch,
  Search,
  ShieldCheck,
  Sparkles,
  Thermometer,
  Timer,
} from 'lucide-react'
import { aiGovernanceApi, crossHazardApi, dishApi, mlInspectionApi } from '@/api'
import { EChartBox } from '@/components/charts/EChartBox'
import { ProbabilityBars } from '@/components/charts/ProbabilityBars'
import { RiskGaugeChart } from '@/components/charts/RiskGaugeChart'
import { TokenAttentionHighlighter } from '@/components/charts/TokenAttentionHighlighter'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { ModelInfoTip } from '@/components/ui/model-info-tip'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { DomainFilterBar, DomainTag, type DataDomainFilter } from '@/components/ui/domain-switcher'
import { Input } from '@/components/ui/input'
import { PaginationBar } from '@/components/ui/pagination'
import { RiskBadge } from '@/components/ui/risk-badge'
import { Select } from '@/components/ui/select'
import { Slider } from '@/components/ui/slider'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { useAuth } from '@/context/AuthContext'
import { notify } from '@/lib/notify'
import { cn } from '@/lib/utils'
import type {
  AiPolicyConfig,
  CrossHazardDetailVO,
  CrossHazardRule,
  DishSafetyReportVO,
  FoodDish,
  OcrScanResultVO,
} from '@/types'

const SCENARIO_PRESETS = [
  { label: '低温冷链合格 (1h · 4℃)', hours: 1, temp: 4 },
  { label: '常温出餐常规 (1.5h · 25℃)', hours: 1.5, temp: 25 },
  { label: '温控超时变质预警 (5h · 32℃)', hours: 5, temp: 32 },
]

export function CrossHazardPlaygroundPage() {
  const { isStaffOrAdmin } = useAuth()
  const [searchParams] = useSearchParams()
  const initialDishId = Number(searchParams.get('dishId')) || 1

  const [dishes, setDishes] = useState<FoodDish[]>([])
  const [dishCache, setDishCache] = useState<Record<number, FoodDish>>({})
  const [singleDomain, setSingleDomain] = useState<DataDomainFilter>('CN')
  const [singleSearch, setSingleSearch] = useState('')
  const [multiDomain, setMultiDomain] = useState<DataDomainFilter>('CN')
  const [multiKeyword, setMultiKeyword] = useState('')
  const [multiPage, setMultiPage] = useState(1)
  const [multiDishes, setMultiDishes] = useState<FoodDish[]>([])
  const [multiTotal, setMultiTotal] = useState(0)
  const [rules, setRules] = useState<CrossHazardRule[]>([])
  const [selectedDishId, setSelectedDishId] = useState<number>(initialDishId)
  const [storageHours, setStorageHours] = useState<number>(1.5)
  const [envTemp, setEnvTemp] = useState<number>(25)
  const [runningSingle, setRunningSingle] = useState(false)
  const [singleReport, setSingleReport] = useState<DishSafetyReportVO | null>(null)

  const [multiIds, setMultiIds] = useState<number[]>([3, 4])
  const [runningMulti, setRunningMulti] = useState(false)
  const [multiHazards, setMultiHazards] = useState<CrossHazardDetailVO[] | null>(null)

  const [ocrScanning, setOcrScanning] = useState(false)
  const [ocrPreviewUrl, setOcrPreviewUrl] = useState<string | null>(null)
  const [ocrResult, setOcrResult] = useState<OcrScanResultVO | null>(null)
  const [activePolicy, setActivePolicy] = useState<AiPolicyConfig | null>(null)

  useEffect(() => {
    aiGovernanceApi
      .getPolicy()
      .then(setActivePolicy)
      .catch(() => {})
  }, [])

  const lastDispatchedRef = useRef<string>('')

  const runSingleInspect = useCallback(
    async (dishId: number, hours: number, temp: number, logToDb = false) => {
      lastDispatchedRef.current = `${dishId}:${hours}:${temp}`
      setRunningSingle(true)
      try {
        const report = logToDb
          ? await mlInspectionApi.run({
              dishId,
              currentStorageHours: hours,
              currentEnvTemp: temp,
            })
          : await crossHazardApi.inspectDish({
              dishId,
              currentStorageHours: hours,
              currentEnvTemp: temp,
            })
        setSingleReport(report)
        if (logToDb) {
          notify('已完成巡检并自动建档', {
            description: `${report.dishName} -> ${report.mlPrediction?.predictedLevel}`,
            variant: 'success',
          })
        }
      } finally {
        setRunningSingle(false)
      }
    },
    [],
  )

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
    if (searchParams.get('dishId')) {
      dishApi
        .getDetail(initialDishId)
        .then((det) => {
          const dom = (det.dish?.dataDomain || 'CN').toUpperCase()
          if (dom === 'US' || dom === 'CN') {
            setSingleDomain(dom)
          }
          if (det.dish) mergeDishCache([det.dish])
        })
        .catch(() => {})
    }
    void runSingleInspect(initialDishId, 1.5, 25, false)
  }, [initialDishId, runSingleInspect, searchParams, mergeDishCache])

  useEffect(() => {
    const sig = `${selectedDishId}:${storageHours}:${envTemp}`
    if (!lastDispatchedRef.current || lastDispatchedRef.current === sig) {
      return
    }
    const timer = window.setTimeout(() => {
      void runSingleInspect(selectedDishId, storageHours, envTemp, false)
    }, 220)
    return () => window.clearTimeout(timer)
  }, [storageHours, envTemp, selectedDishId, runSingleInspect])

  useEffect(() => {
    dishApi
      .page({
        page: 1,
        size: 50,
        status: 1,
        keyword: singleSearch.trim() || undefined,
        dataDomain: singleDomain || undefined,
      })
      .then((res) => {
        setDishes(res.records)
        mergeDishCache(res.records)
        if (res.records.length > 0 && !res.records.some((d) => d.id === selectedDishId)) {
          if (singleDomain && res.records[0].id && !singleSearch.trim()) {
            const firstId = res.records[0].id
            setSelectedDishId(firstId)
            void runSingleInspect(firstId, storageHours, envTemp, false)
          } else if (!singleSearch.trim()) {
            setSelectedDishId((prev) => prev || res.records[0].id!)
          }
        }
      })
      .catch(() => {})
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [singleSearch, singleDomain, mergeDishCache])

  useEffect(() => {
    dishApi
      .page({
        page: multiPage,
        size: 12,
        status: 1,
        keyword: multiKeyword.trim() || undefined,
        dataDomain: multiDomain || undefined,
      })
      .then((res) => {
        setMultiDishes(res.records)
        setMultiTotal(res.total)
        mergeDishCache(res.records)
      })
      .catch(() => {})
  }, [multiPage, multiKeyword, multiDomain, mergeDishCache])

  const handleMultiDetect = async () => {
    if (multiIds.length < 2) {
      notify('跨菜品检测至少需要勾选 2 道菜品', { variant: 'warning' })
      return
    }
    setRunningMulti(true)
    try {
      const res = await crossHazardApi.detectMultiDish({ dishIds: multiIds })
      setMultiHazards(res)
      notify(
        res.length > 0 ? `检出 ${res.length} 项同餐配伍禁忌` : '同餐配伍未见毒理冲突',
        { variant: res.length > 0 ? 'warning' : 'success' },
      )
    } finally {
      setRunningMulti(false)
    }
  }

  const runOcrFile = async (file: File) => {
    setOcrScanning(true)
    const localPreview = URL.createObjectURL(file)
    setOcrPreviewUrl(localPreview)
    try {
      const res = await crossHazardApi.scanLabelImage(file)
      setOcrResult(res)
      notify('配料表 OCR 识图评估完成', {
        description: `识别成分 ${res.detectedIngredients.length} 项 -> ${res.mlPrediction?.predictedLevel || '已研判'}`,
        variant: 'success',
      })
    } catch {
      // client interceptor already notifies the user on API errors
    } finally {
      setOcrScanning(false)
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
    const curHour = kin?.storageHours ?? storageHours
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
          name: 'Baranyi-Rosso 生长曲线',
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
  }, [singleReport?.mlPrediction?.microbialKinetics, storageHours])

  return (
    <Tabs defaultValue="single" className="space-y-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <TabsList>
          <TabsTrigger value="single">食材存放与变质推演</TabsTrigger>
          <TabsTrigger value="ocr" className="gap-1.5">
            <ScanSearch className="h-3.5 w-3.5" />
            配料表拍照识图
          </TabsTrigger>
          <TabsTrigger value="multi">同餐搭配禁忌排查</TabsTrigger>
          <TabsTrigger value="rules">食材相克知识库 ({rules.length})</TabsTrigger>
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
          <div className="space-y-5 lg:col-span-8">
            <Card>
              <CardHeader className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <CardTitle className="flex items-center gap-2">
                    <span>{singleReport?.dishName || '选择菜品开始检测'}</span>
                    {singleReport?.mlPrediction?.predictedLevel && (
                      <RiskBadge level={singleReport.mlPrediction.predictedLevel} />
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
                </div>

                {isStaffOrAdmin && (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={runningSingle}
                    onClick={() => runSingleInspect(selectedDishId, storageHours, envTemp, true)}
                  >
                    <ClipboardPlus className="h-4 w-4" />
                    写入巡检监管台账
                  </Button>
                )}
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
                        {singleReport.mlPrediction.riskScore >= activePolicy.autoBulletinThreshold
                          ? `当前风险分 (${singleReport.mlPrediction.riskScore}) 已达紧急通告线 (≥${activePolicy.autoBulletinThreshold}分)，建档后将自动触发全校警示`
                          : singleReport.mlPrediction.riskScore >= activePolicy.pendingOrderThreshold
                            ? `当前风险分 (${singleReport.mlPrediction.riskScore}) 已达待整改建档线 (≥${activePolicy.pendingOrderThreshold}分)，建议下发巡检单`
                            : `当前风险分 (${singleReport.mlPrediction.riskScore}) 低于自动建档线 (${activePolicy.pendingOrderThreshold}分)，处于常态可控区间`}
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
                        title={`AI 评估把握度 ${((singleReport.mlPrediction.confidence ?? 0) * 100).toFixed(1)}%`}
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
                              ? `系统认为该样本可能介于 ${singleReport.mlPrediction.predictionSet?.join(' / ')} 之间，建议管理员复检核实。`
                              : '风险边界清晰，可直接采信当前评级结果（点击右上角 ? 可查看科学量化指标）。'}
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
                      </div>
                    ))}
                  </div>
                )}
              </CardContent>
            </Card>
          </div>

          {/* Right Environment & Storage Parameter Sidebar (4 cols) */}
          <div className="lg:col-span-4">
            <Card className="sticky top-20">
              <CardHeader>
                <CardTitle className="text-base">储存条件与环境温度模拟</CardTitle>
                <CardDescription>
                  拖动温度与存放时间，实时查看变质趋势与食安风险等级变化
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-6">
                <div className="space-y-1.5">
                  <label className="text-xs font-semibold">选择待检测菜品 / 进口食品</label>
                  <DomainFilterBar
                    compact
                    className="w-full"
                    value={singleDomain}
                    onChange={(next) => {
                      setSingleSearch('')
                      setSingleDomain(next)
                    }}
                  />
                  <div className="relative">
                    <Search className="pointer-events-none absolute left-2.5 top-2.5 h-3.5 w-3.5 text-muted-foreground" />
                    <Input
                      value={singleSearch}
                      onChange={(e) => setSingleSearch(e.target.value)}
                      placeholder="按菜品名 / 英文品名搜索..."
                      className="h-8 pl-8 text-xs"
                    />
                  </div>
                  <Select
                    value={String(selectedDishId)}
                    onChange={(e) => {
                      const nextId = Number(e.target.value)
                      setSelectedDishId(nextId)
                      void runSingleInspect(nextId, storageHours, envTemp, false)
                    }}
                  >
                    {!dishes.some((d) => d.id === selectedDishId) && dishCache[selectedDishId] && (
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

                {/* Slider 1: Storage Hours */}
                <div className="space-y-2.5">
                  <div className="flex items-center justify-between text-xs">
                    <span className="flex items-center gap-1.5 font-semibold">
                      <Timer className="h-3.5 w-3.5 text-primary" />
                      出餐后存放时长
                    </span>
                    <span className="rounded-md bg-muted px-2 py-0.5 font-mono font-bold tabular-nums">
                      {storageHours.toFixed(1)} h
                    </span>
                  </div>
                  <Slider
                    min={0}
                    max={12}
                    step={0.5}
                    value={[storageHours]}
                    onValueChange={([v]) => setStorageHours(v)}
                  />
                  <div className="flex justify-between text-[10px] text-muted-foreground">
                    <span>0h 刚出锅</span>
                    <span>2h 临界线</span>
                    <span>12h 超时</span>
                  </div>
                </div>

                {/* Slider 2: Env Temp */}
                <div className="space-y-2.5">
                  <div className="flex items-center justify-between text-xs">
                    <span className="flex items-center gap-1.5 font-semibold">
                      <Thermometer className="h-3.5 w-3.5 text-[#F97316]" />
                      环境 / 备餐区温度
                    </span>
                    <span className="rounded-md bg-muted px-2 py-0.5 font-mono font-bold tabular-nums">
                      {envTemp.toFixed(0)} ℃
                    </span>
                  </div>
                  <Slider
                    min={-5}
                    max={45}
                    step={1}
                    value={[envTemp]}
                    onValueChange={([v]) => setEnvTemp(v)}
                  />
                  <div className="flex justify-between text-[10px] text-muted-foreground">
                    <span>-5℃ 冷冻</span>
                    <span>4℃ 冷藏</span>
                    <span>25℃ 常温</span>
                    <span>45℃ 高温</span>
                  </div>
                </div>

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
                          void runSingleInspect(selectedDishId, preset.hours, preset.temp, false)
                        }}
                        className="flex items-center justify-between rounded-xl border border-border bg-background px-3 py-2 text-left text-xs hover:border-primary/60 hover:bg-secondary/50"
                      >
                        <span className="font-medium">{preset.label}</span>
                        <Flame className="h-3.5 w-3.5 text-muted-foreground" />
                      </button>
                    ))}
                  </div>
                </div>

                <div className="flex gap-2 pt-1">
                  <Button
                    type="button"
                    variant="outline"
                    className="flex-1"
                    onClick={() => {
                      setStorageHours(1.5)
                      setEnvTemp(25)
                      void runSingleInspect(selectedDishId, 1.5, 25, false)
                    }}
                  >
                    <RotateCcw className="h-3.5 w-3.5" />
                    重置
                  </Button>
                  <Button
                    type="button"
                    className="flex-[2]"
                    disabled={runningSingle}
                    onClick={() => runSingleInspect(selectedDishId, storageHours, envTemp, false)}
                  >
                    <Play className="h-3.5 w-3.5" />
                    {runningSingle ? '分析评估中...' : '开始智能检测'}
                  </Button>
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
              勾选 2 道及以上同餐食用的菜品或食品（例如测试“海鲜基围虾砂锅粥”+“干煸四季豆肉沫”）
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <DomainFilterBar
              compact
              value={multiDomain}
              onChange={(next) => {
                setMultiKeyword('')
                setMultiDomain(next)
                setMultiPage(1)
              }}
            />

            <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
              <div className="relative flex-1 sm:max-w-xs">
                <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-muted-foreground" />
                <Input
                  value={multiKeyword}
                  onChange={(e) => {
                    setMultiKeyword(e.target.value)
                    setMultiPage(1)
                  }}
                  placeholder="搜索跨页菜品名 / 分类..."
                  className="pl-9 text-xs"
                />
              </div>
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
                    </div>
                  ))
                )}
              </div>
            )}
          </CardContent>
        </Card>
      </TabsContent>

      {/* Mode 3: Built-in Toxicology Knowledge Base */}
      <TabsContent value="rules">
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <BookOpen className="h-4 w-4 text-primary" />
              食品毒理交叉相克知识规则库
            </CardTitle>
            <CardDescription>系统内置全量成分相克机制、临床症状与烹调防控标准</CardDescription>
          </CardHeader>
          <CardContent className="grid gap-3 md:grid-cols-2">
            {rules.map((r) => (
              <div key={r.id} className="rounded-2xl border border-border bg-background p-4 text-xs">
                <div className="flex items-start justify-between gap-2">
                  <div className="font-semibold text-sm text-foreground">{r.ruleName}</div>
                  <RiskBadge level={r.hazardLevel} />
                </div>
                {r.toxicologyMechanism && (
                  <p className="mt-2 text-muted-foreground">{r.toxicologyMechanism}</p>
                )}
                {r.preventiveMeasure && (
                  <p className="mt-1.5 font-medium text-primary">防控：{r.preventiveMeasure}</p>
                )}
              </div>
            ))}
          </CardContent>
        </Card>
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
                    accept=".jpg,.jpeg,.png,.gif,image/*"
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
                          边界存疑 · 建议人工复核 ({ocrResult.mlPrediction.predictionSet?.join(' / ')})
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
              </CardHeader>
              <CardContent className="space-y-4">
                {!ocrResult ? (
                  <div className="rounded-2xl border border-dashed border-border bg-muted/20 py-14 text-center text-xs text-muted-foreground">
                    上传配料表照片或点击左侧示例按钮，即可快速识别成分风险与安全声明
                  </div>
                ) : (
                  <>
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
                        <span className="font-semibold text-foreground">无添加 / 不含成分确认：</span>
                        {(ocrResult.negatedClaims?.length ?? 0) === 0 ? (
                          <span className="text-muted-foreground">未检测到否定/零添加豁免声明</span>
                        ) : (
                          ocrResult.negatedClaims?.map((c, idx) => (
                            <Badge key={`${c}-${idx}`} variant="safe">
                              {c} · 已确认豁免（不误报）
                            </Badge>
                          ))
                        )}
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5 pt-1">
                        <span className="font-semibold text-foreground">识别配料项：</span>
                        {ocrResult.detectedIngredients.map((item, idx) => (
                          <Badge key={`${item}-${idx}`} variant="outline">
                            {item}
                          </Badge>
                        ))}
                      </div>
                    </div>

                    {ocrResult.extractedNutrition && (
                      <div className="space-y-2.5 rounded-xl border border-border bg-background p-3.5 text-xs">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="font-semibold text-foreground">
                            GB 28050 营养成分表结构化解析 ({ocrResult.extractedNutrition.nutritionBasis || '每 100g/100mL'})
                          </span>
                          <div className="flex flex-wrap items-center gap-1.5">
                            {ocrResult.extractedNutrition.servingSizeRaw && (
                              <Badge variant="ai">
                                原包装基准: 每份 {ocrResult.extractedNutrition.servingSizeRaw}
                              </Badge>
                            )}
                            <Badge variant={ocrResult.extractedNutrition.parseMethod?.includes('实测') ? 'safe' : 'outline'}>
                              {ocrResult.extractedNutrition.parseMethod || '表格坐标 + BiGRU 联合抽取'}
                            </Badge>
                          </div>
                        </div>
                        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                          {[
                            { label: '能量', val: ocrResult.extractedNutrition.energyKcal100g, unit: 'kcal' },
                            { label: '蛋白质', val: ocrResult.extractedNutrition.proteins100g, unit: 'g' },
                            { label: '脂肪', val: ocrResult.extractedNutrition.fat100g, unit: 'g' },
                            { label: '饱和脂肪', val: ocrResult.extractedNutrition.saturatedFat100g, unit: 'g' },
                            { label: '碳水化合物', val: ocrResult.extractedNutrition.carbohydrates100g, unit: 'g' },
                            { label: '糖', val: ocrResult.extractedNutrition.sugars100g, unit: 'g' },
                            { label: '钠', val: ocrResult.extractedNutrition.sodium100g, unit: 'g' },
                            { label: '等效食盐', val: ocrResult.extractedNutrition.salt100g, unit: 'g' },
                          ]
                            .filter((item) => item.val != null)
                            .map((item) => (
                              <div key={item.label} className="rounded-lg border border-border/80 bg-muted/20 px-2.5 py-1.5">
                                <div className="text-[11px] text-muted-foreground">{item.label}</div>
                                <div className="font-bold tabular-nums text-foreground">
                                  {Number(item.val).toFixed(item.label === '钠' ? 3 : 1)} {item.unit}
                                </div>
                              </div>
                            ))}
                        </div>
                      </div>
                    )}

                    {ocrResult.mlPrediction && (
                      <>
                        <div className="grid gap-4 md:grid-cols-2">
                          <div className="rounded-2xl border border-border bg-background/60 p-3">
                            <RiskGaugeChart
                              score={ocrResult.mlPrediction.riskScore}
                              title={`置信度 ${((ocrResult.mlPrediction.confidence ?? 0) * 100).toFixed(1)}%`}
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
