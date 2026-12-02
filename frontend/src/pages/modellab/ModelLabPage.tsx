import { useEffect, useMemo, useState } from 'react'
import { BrainCircuit, CheckCircle2, Cpu, FlaskConical, Gauge, Globe2, Layers, ShieldCheck, Sparkles } from 'lucide-react'
import type { EChartsCoreOption } from 'echarts/core'
import { mlInspectionApi } from '@/api'
import { EChartBox } from '@/components/charts/EChartBox'
import { ProbabilityBars } from '@/components/charts/ProbabilityBars'
import { Badge } from '@/components/ui/badge'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { formatPercent } from '@/lib/utils'
import type { DlHealthStatus, DomainModelReport, ModelBenchmarkVO, ModelMetricsVO } from '@/types'

const CLASS_LABELS = ['SAFE', 'LOW_RISK', 'MEDIUM_RISK', 'HIGH_HAZARD']
const CLASS_SHORT_LABELS = ['安全', '低关注', '中隐患', '高危']

export function ModelLabPage() {
  const [metrics, setMetrics] = useState<ModelMetricsVO | null>(null)
  const [health, setHealth] = useState<DlHealthStatus | null>(null)
  const [activeModelDomain, setActiveModelDomain] = useState<'US' | 'CN'>('US')
  const [domainFilter, setDomainFilter] = useState<string>('ALL')
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    Promise.allSettled([
      mlInspectionApi.getModelMetrics(),
      mlInspectionApi.getDlHealth(),
    ])
      .then(([mRes, hRes]) => {
        if (mRes.status === 'fulfilled') setMetrics(mRes.value)
        if (hRes.status === 'fulfilled') setHealth(hRes.value)
      })
      .finally(() => setLoading(false))
  }, [])

  const activeDomainReport: DomainModelReport | undefined = useMemo(() => {
    return metrics?.domainModels?.[activeModelDomain]
  }, [metrics?.domainModels, activeModelDomain])

  const displayAccuracy = activeDomainReport?.accuracy ?? metrics?.accuracy
  const displayMacroF1 = activeDomainReport?.macroF1 ?? metrics?.macroF1
  const displayRocAuc = activeDomainReport?.rocAuc ?? metrics?.rocAuc
  const displayAuxTasks =
    activeDomainReport?.auxTasks && Object.keys(activeDomainReport.auxTasks).length > 0
      ? activeDomainReport.auxTasks
      : metrics?.auxTasks
  const displayFeatureImportances =
    activeDomainReport?.featureImportances && Object.keys(activeDomainReport.featureImportances).length > 0
      ? activeDomainReport.featureImportances
      : metrics?.featureImportances
  const displayTestSamples =
    activeDomainReport?.testSamples ?? (activeModelDomain === 'CN' ? 12011 : 12000)

  const displayCalibration = activeDomainReport?.calibration ?? metrics?.calibration
  const displayConformal = activeDomainReport?.conformal ?? metrics?.conformal
  const displayAllergenCrc = activeDomainReport?.allergenCrc ?? metrics?.allergenCrc
  const displayExplainability =
    activeDomainReport?.explainabilityValidation ?? metrics?.explainabilityValidation
  const displaySemeval = activeDomainReport?.semevalHierarchical ?? metrics?.semevalHierarchical
  const displayNegStress = activeDomainReport?.negationStressTest ?? metrics?.negationStressTest
  const displayAblations = activeDomainReport?.ablationStudies ?? metrics?.ablationStudies
  const displaySemantic = activeDomainReport?.semanticEncoder ?? metrics?.semanticEncoder
  const displayEnsemble = activeDomainReport?.ensembleFusion ?? metrics?.ensembleFusion

  const displayHistory = useMemo(
    () =>
      activeDomainReport?.trainingHistory?.length
        ? activeDomainReport.trainingHistory
        : (metrics?.trainingHistory ?? []),
    [activeDomainReport, metrics],
  )

  const displayConfusionMatrix = useMemo(
    () =>
      activeDomainReport?.confusionMatrix?.length
        ? activeDomainReport.confusionMatrix
        : (metrics?.confusionMatrix ?? []),
    [activeDomainReport, metrics],
  )

  const trainingCurvesOption = useMemo<EChartsCoreOption>(() => {
    const history = displayHistory
    return {
      tooltip: { trigger: 'axis' },
      legend: { top: 0, textStyle: { fontSize: 11 } },
      grid: { top: 56, right: 56, bottom: 26, left: 48 },
      xAxis: {
        type: 'category',
        data: history.map((h) => `E${h.epoch}`),
        axisLabel: { fontSize: 11 },
      },
      yAxis: [
        { type: 'value', name: 'Loss', nameGap: 14, min: 0, axisLabel: { fontSize: 11 } },
        {
          type: 'value',
          name: 'Acc / F1',
          nameGap: 14,
          min: 0.75,
          max: 1.0,
          axisLabel: { fontSize: 11, formatter: (v: number) => `${(v * 100).toFixed(0)}%` },
        },
      ],
      series: [
        {
          name: 'Train Loss',
          type: 'line',
          smooth: true,
          itemStyle: { color: '#94A3B8' },
          data: history.map((h) => h.trainLoss),
        },
        {
          name: 'Val Loss',
          type: 'line',
          smooth: true,
          itemStyle: { color: '#F97316' },
          data: history.map((h) => h.valLoss),
        },
        {
          name: 'Val Accuracy',
          type: 'line',
          yAxisIndex: 1,
          smooth: true,
          itemStyle: { color: '#059669' },
          data: history.map((h) => h.valAccuracy),
        },
        {
          name: 'Val Macro-F1',
          type: 'line',
          yAxisIndex: 1,
          smooth: true,
          itemStyle: { color: '#6366F1' },
          data: history.map((h) => h.valF1),
        },
      ],
    }
  }, [displayHistory])

  const confusionOption = useMemo<EChartsCoreOption>(() => {
    const matrix = displayConfusionMatrix
    const cells: [number, number, number][] = []
    let maxVal = 1
    matrix.forEach((row, r) => {
      row.forEach((val, c) => {
        cells.push([c, r, val])
        if (val > maxVal) maxVal = val
      })
    })

    return {
      tooltip: {
        position: 'top',
        formatter: (p: { value: [number, number, number] }) => {
          const [pred, actual, val] = p.value
          return `真实: ${CLASS_LABELS[actual] ?? actual}<br/>预测: ${CLASS_LABELS[pred] ?? pred}<br/>样本数: <b>${val}</b>`
        },
      },
      grid: { top: 18, right: 18, bottom: 36, left: 64 },
      xAxis: {
        type: 'category',
        data: CLASS_SHORT_LABELS,
        axisLabel: { fontSize: 11, interval: 0 },
      },
      yAxis: {
        type: 'category',
        data: CLASS_SHORT_LABELS,
        inverse: true,
        axisLabel: { fontSize: 11, interval: 0 },
      },
      visualMap: {
        show: false,
        min: 0,
        max: maxVal,
        inRange: {
          color: ['#F8FAFC', '#DCFCE7', '#34D399', '#059669'],
        },
      },
      series: [
        {
          type: 'heatmap',
          data: cells,
          label: {
            show: true,
            fontSize: 11,
            fontWeight: 600,
          },
          emphasis: {
            itemStyle: { shadowBlur: 8, shadowColor: 'rgba(0,0,0,0.2)' },
          },
        },
      ],
    }
  }, [displayConfusionMatrix])

  const allBenchmarks = useMemo<ModelBenchmarkVO[]>(() => {
    const usList = metrics?.domainModels?.US?.benchmarkComparisons ?? []
    const cnList = metrics?.domainModels?.CN?.benchmarkComparisons ?? []
    const baseList = metrics?.benchmarkComparisons ?? []
    if (usList.length > 0 || cnList.length > 0) {
      const inspOnly = baseList.filter((b) => (b.datasetDomain || '').includes('NYC'))
      return [...usList, ...cnList, ...inspOnly]
    }
    return baseList
  }, [metrics?.domainModels, metrics?.benchmarkComparisons])

  const domains = useMemo(() => {
    const set = new Set(allBenchmarks.map((b) => b.datasetDomain))
    return ['ALL', ...Array.from(set)]
  }, [allBenchmarks])

  const filteredBenchmarks = useMemo(() => {
    if (domainFilter === 'ALL') return allBenchmarks
    return allBenchmarks.filter((b) => b.datasetDomain === domainFilter)
  }, [allBenchmarks, domainFilter])

  const benchmarkOption = useMemo<EChartsCoreOption>(() => {
    return {
      tooltip: { trigger: 'axis' },
      legend: { top: 0, textStyle: { fontSize: 11 } },
      grid: { top: 34, right: 20, bottom: 56, left: 48 },
      xAxis: {
        type: 'category',
        data: filteredBenchmarks.map((b) => b.modelName),
        axisLabel: { fontSize: 10, interval: 0, rotate: 18 },
      },
      yAxis: {
        type: 'value',
        min: 0.7,
        max: 1.0,
        axisLabel: { formatter: (v: number) => `${(v * 100).toFixed(0)}%`, fontSize: 11 },
      },
      series: [
        {
          name: 'Accuracy',
          type: 'bar',
          itemStyle: { color: '#059669', borderRadius: [6, 6, 0, 0] },
          data: filteredBenchmarks.map((b) => b.accuracy),
        },
        {
          name: 'Macro-F1',
          type: 'bar',
          itemStyle: { color: '#10B981', borderRadius: [6, 6, 0, 0] },
          data: filteredBenchmarks.map((b) => b.macroF1),
        },
        {
          name: 'ROC-AUC',
          type: 'bar',
          itemStyle: { color: '#6366F1', borderRadius: [6, 6, 0, 0] },
          data: filteredBenchmarks.map((b) => b.rocAuc),
        },
      ],
    }
  }, [filteredBenchmarks])

  const crossCityEntries = useMemo(() => {
    return Object.entries(metrics?.crossCityGeneralization ?? {}).map(([key, raw]) => {
      const zero = raw.zeroShot ?? raw.zero_shot
      const aligned = raw.quantileCoralAligned ?? raw.quantile_coral_aligned
      const few = raw.fewShotCalibrated ?? raw.few_shot_calibrated
      return {
        key,
        trainCity: String(raw.trainCity ?? raw.train_city ?? ''),
        testCity: String(raw.testCity ?? raw.test_city ?? ''),
        accuracy: Number(raw.accuracy ?? zero?.accuracy ?? 0),
        macroF1: Number(raw.macroF1 ?? raw.macro_f1 ?? zero?.macroF1 ?? 0),
        rocAuc: Number(raw.rocAuc ?? raw.roc_auc ?? zero?.rocAuc ?? 0),
        testSamples: Number(raw.testSamples ?? raw.test_samples ?? 0),
        zero,
        aligned,
        few,
      }
    })
  }, [metrics?.crossCityGeneralization])

  const crossCityAblationOption = useMemo<EChartsCoreOption>(() => {
    const categories = crossCityEntries.map((e) => `${e.trainCity} → ${e.testCity}`)
    return {
      tooltip: { trigger: 'axis' },
      legend: { top: 0, textStyle: { fontSize: 11 } },
      grid: { top: 40, right: 16, bottom: 26, left: 46 },
      xAxis: { type: 'category', data: categories, axisLabel: { fontSize: 11 } },
      yAxis: {
        type: 'value',
        min: 0,
        max: 1.0,
        axisLabel: { fontSize: 11, formatter: (v: number) => `${(v * 100).toFixed(0)}%` },
      },
      series: [
        {
          name: 'Zero-Shot Baseline',
          type: 'bar',
          barMaxWidth: 28,
          itemStyle: { color: '#94A3B8', borderRadius: [6, 6, 0, 0] },
          data: crossCityEntries.map((e) => e.zero?.accuracy ?? e.accuracy),
        },
        {
          name: 'Quantile + CORAL (0%标签对齐)',
          type: 'bar',
          barMaxWidth: 28,
          itemStyle: { color: '#6366F1', borderRadius: [6, 6, 0, 0] },
          data: crossCityEntries.map((e) => e.aligned?.accuracy ?? e.accuracy),
        },
        {
          name: 'Few-Shot 校准 (5%目标样本)',
          type: 'bar',
          barMaxWidth: 28,
          itemStyle: { color: '#059669', borderRadius: [6, 6, 0, 0] },
          data: crossCityEntries.map((e) => e.few?.accuracy ?? e.accuracy),
        },
      ],
    }
  }, [crossCityEntries])

  const reliabilityOption = useMemo<EChartsCoreOption>(() => {
    const rd = displayCalibration?.reliabilityDiagram
    const beforePts = (rd?.beforeBins ?? [])
      .filter((b) => b.avgAccuracy !== null)
      .map((b) => [b.avgConfidence, Number(b.avgAccuracy), b.count])
    const afterPts = (rd?.afterBins ?? [])
      .filter((b) => b.avgAccuracy !== null)
      .map((b) => [b.avgConfidence, Number(b.avgAccuracy), b.count])
    return {
      tooltip: {
        trigger: 'item',
        formatter: (p: { seriesName: string; value: [number, number, number?] }) => {
          if (p.seriesName === '理想完美校准线 (y=x)') return '理想对角线 (Accuracy = Confidence)'
          const [conf, acc, cnt] = p.value
          return `${p.seriesName}<br/>预测置信度: <b>${(conf * 100).toFixed(1)}%</b><br/>真实准确率: <b>${(acc * 100).toFixed(1)}%</b><br/>分箱样本数: ${cnt ?? '--'}`
        },
      },
      legend: { top: 0, textStyle: { fontSize: 11 } },
      grid: { top: 36, right: 20, bottom: 32, left: 48 },
      xAxis: {
        type: 'value',
        name: 'Confidence',
        min: 0.2,
        max: 1.0,
        axisLabel: { fontSize: 10, formatter: (v: number) => `${(v * 100).toFixed(0)}%` },
      },
      yAxis: {
        type: 'value',
        name: 'Accuracy',
        min: 0.2,
        max: 1.0,
        axisLabel: { fontSize: 10, formatter: (v: number) => `${(v * 100).toFixed(0)}%` },
      },
      series: [
        {
          name: '理想完美校准线 (y=x)',
          type: 'line',
          symbol: 'none',
          lineStyle: { color: '#94A3B8', type: 'dashed', width: 1.5 },
          data: [
            [0.2, 0.2],
            [1.0, 1.0],
          ],
        },
        {
          name: `校准前 Raw (ECE=${rd?.eceBefore?.toFixed(4) ?? '--'})`,
          type: 'line',
          smooth: false,
          symbolSize: 6,
          itemStyle: { color: '#F97316' },
          lineStyle: { type: 'dotted', width: 2 },
          data: beforePts,
        },
        {
          name: `Temperature Scaling 后 (ECE=${rd?.eceAfter?.toFixed(4) ?? '--'})`,
          type: 'line',
          smooth: false,
          symbolSize: 7,
          itemStyle: { color: '#059669' },
          lineStyle: { width: 2.5 },
          data: afterPts,
        },
      ],
    }
  }, [displayCalibration])

  const conformalPerClassOption = useMemo<EChartsCoreOption>(() => {
    const entries = Object.entries(displayConformal?.perClassCoverage ?? {})
    return {
      tooltip: { trigger: 'axis' },
      legend: { top: 0, textStyle: { fontSize: 11 } },
      grid: { top: 36, right: 16, bottom: 26, left: 48 },
      xAxis: {
        type: 'category',
        data: entries.map(([k]) => k),
        axisLabel: { fontSize: 10 },
      },
      yAxis: {
        type: 'value',
        min: 0.85,
        max: 1.0,
        axisLabel: { fontSize: 10, formatter: (v: number) => `${(v * 100).toFixed(0)}%` },
      },
      series: [
        {
          name: 'Marginal LAC 覆盖率',
          type: 'bar',
          barMaxWidth: 26,
          itemStyle: { color: '#94A3B8', borderRadius: [5, 5, 0, 0] },
          data: entries.map(([, v]) => v.marginalCov),
        },
        {
          name: 'Class-Conditional 保形覆盖 (Eq. 9)',
          type: 'bar',
          barMaxWidth: 26,
          itemStyle: { color: '#059669', borderRadius: [5, 5, 0, 0] },
          data: entries.map(([, v]) => v.classConditionalCov),
        },
        {
          name: 'Randomized APS 覆盖率 (Eq. 3)',
          type: 'bar',
          barMaxWidth: 26,
          itemStyle: { color: '#6366F1', borderRadius: [5, 5, 0, 0] },
          data: entries.map(([, v]) => v.apsClassConditionalCov ?? v.classConditionalCov),
        },
      ],
    }
  }, [displayConformal])

  if (loading) {
    return <div className="py-16 text-center text-sm text-muted-foreground">正在加载模型实验室指标...</div>
  }

  return (
    <div className="space-y-6">
      {/* Architecture Header Banner */}
      <Card className="border-[#C7D2FE] bg-gradient-to-r from-[#EEF2FF]/70 via-card to-[#DCFCE7]/50 dark:border-indigo-900 dark:from-indigo-950/40 dark:to-emerald-950/30">
        <CardContent className="flex flex-col gap-4 p-5 xl:flex-row xl:items-center xl:justify-between">
          <div className="min-w-0 flex-1 space-y-1.5">
            <div className="flex flex-wrap items-center gap-2">
              <Badge variant="ai">
                <BrainCircuit className="h-3.5 w-3.5" />
                {metrics?.version || '2.0.0-PyTorch'}
              </Badge>
              <Badge variant={health?.status === 'UP' ? 'safe' : 'care'}>
                <Cpu className="h-3 w-3" />
                {health?.status === 'UP'
                  ? `FastAPI UP · ${health.gpuName || health.device}`
                  : `推理服务状态: ${health?.status || 'OFFLINE'}`}
              </Badge>
            </div>
            <h2 className="text-lg font-bold tracking-tight text-foreground">
              {metrics?.modelName || 'MultimodalFTTransformer (CN + US Dual-Domain Router)'}
            </h2>
            <p className="text-xs text-muted-foreground">
              {metrics?.framework} · 数据集：{activeDomainReport?.datasetSource || metrics?.datasetSource}
            </p>
            {metrics?.domainModels && (metrics.domainModels.US || metrics.domainModels.CN) && (
              <div className="flex flex-wrap items-center gap-2 pt-1.5">
                {(['US', 'CN'] as const).map((dom) => {
                  const rep = metrics.domainModels?.[dom]
                  if (!rep) return null
                  const active = activeModelDomain === dom
                  return (
                    <button
                      key={dom}
                      type="button"
                      onClick={() => setActiveModelDomain(dom)}
                      className={`rounded-xl border px-3 py-1.5 text-xs font-semibold transition ${
                        active
                          ? dom === 'US'
                            ? 'border-[#6366F1] bg-[#EEF2FF] text-[#3730A3]'
                            : 'border-primary bg-[#DCFCE7] text-[#14532D]'
                          : 'border-border bg-card/80 text-muted-foreground hover:text-foreground'
                      }`}
                    >
                      {dom === 'US'
                        ? `美方独立模型 · US OFF (${rep.testSamples?.toLocaleString()} 测试)`
                        : `中方独立模型 · CN 中餐 (${rep.testSamples?.toLocaleString()} 测试)`}
                    </button>
                  )
                })}
              </div>
            )}
          </div>

          <div className="grid w-full grid-cols-1 gap-3 text-center sm:grid-cols-3 xl:w-auto xl:shrink-0">
            <div className="min-w-0 rounded-xl border border-border bg-card px-3.5 py-2.5">
              <div className="text-xl font-bold tabular-nums text-[#059669]">
                {formatPercent(displayAccuracy, 2)}
              </div>
              <div className="text-[11px] text-muted-foreground">
                {activeModelDomain} 独立测试准确率
              </div>
            </div>
            <div className="min-w-0 rounded-xl border border-border bg-card px-3.5 py-2.5">
              <div className="text-xl font-bold tabular-nums text-[#059669]">
                {formatPercent(displayMacroF1, 2)}
              </div>
              <div className="text-[11px] text-muted-foreground">Macro-F1</div>
            </div>
            <div className="min-w-0 rounded-xl border border-border bg-card px-3.5 py-2.5">
              <div className="text-xl font-bold tabular-nums text-[#6366F1]">
                {displayRocAuc?.toFixed(4) ?? '--'}
              </div>
              <div className="text-[11px] text-muted-foreground">Macro ROC-AUC</div>
            </div>
          </div>
        </CardContent>
      </Card>

      {/* Training History + Confusion Matrix */}
      <div className="grid gap-6 lg:grid-cols-12">
        <Card className="lg:col-span-7">
          <CardHeader>
            <CardTitle>{activeModelDomain} 独立域训练与验证收敛曲线 (16 Epochs)</CardTitle>
            <CardDescription>
              观察 Train/Val Loss 稳步下降与验证集 Accuracy / Macro-F1 收敛趋势
            </CardDescription>
          </CardHeader>
          <CardContent>
            <EChartBox option={trainingCurvesOption} height={300} />
          </CardContent>
        </Card>

        <Card className="lg:col-span-5">
          <CardHeader>
            <CardTitle>
              四分类测试集混淆矩阵 ({displayTestSamples.toLocaleString()} 样本)
            </CardTitle>
            <CardDescription>对角线越深表示各风险级别召回越精准</CardDescription>
          </CardHeader>
          <CardContent>
            <EChartBox option={confusionOption} height={300} />
          </CardContent>
        </Card>
      </div>

      {/* Benchmark Comparison */}
      <Card>
        <CardHeader className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <CardTitle>多模型横向基线消融对比</CardTitle>
            <CardDescription>
              对比 RandomForest / XGBoost / TabularTextMLP / TabularResNet (Gorishniy 2021) 与 MultimodalFTTransformer 实测表现
            </CardDescription>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {domains.map((dom) => (
              <button
                key={dom}
                type="button"
                onClick={() => setDomainFilter(dom)}
                className={`rounded-full border px-3 py-1 text-xs font-medium transition ${
                  domainFilter === dom
                    ? 'border-primary bg-[#DCFCE7] text-[#14532D]'
                    : 'border-border bg-card text-muted-foreground hover:border-primary/40'
                }`}
              >
                {dom === 'ALL' ? '全部基准对比' : dom}
              </button>
            ))}
          </div>
        </CardHeader>
        <CardContent className="space-y-4">
          <EChartBox option={benchmarkOption} height={300} />

          <div className="overflow-x-auto border-t border-border pt-3">
            <table className="w-full text-left text-xs">
              <thead className="text-muted-foreground">
                <tr>
                  <th className="py-2 pr-3 font-medium">模型架构</th>
                  <th className="py-2 pr-3 font-medium">数据集域</th>
                  <th className="py-2 pr-3 font-medium">Accuracy</th>
                  <th className="py-2 pr-3 font-medium">Macro-F1</th>
                  <th className="py-2 pr-3 font-medium">ROC-AUC</th>
                  <th className="py-2 text-right font-medium">单样本延迟</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {filteredBenchmarks.map((b, i) => (
                  <tr key={i} className="hover:bg-muted/40">
                    <td className="py-2.5 pr-3 font-semibold text-foreground">{b.modelName}</td>
                    <td className="py-2.5 pr-3 text-muted-foreground">{b.datasetDomain}</td>
                    <td className="py-2.5 pr-3 tabular-nums">{formatPercent(b.accuracy, 2)}</td>
                    <td className="py-2.5 pr-3 tabular-nums">{formatPercent(b.macroF1, 2)}</td>
                    <td className="py-2.5 pr-3 tabular-nums">{b.rocAuc.toFixed(4)}</td>
                    <td className="py-2.5 text-right font-mono">{b.latencyMs} ms</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </CardContent>
      </Card>

      {/* Bottom: Feature Importances + Aux Tasks + Cross-City */}
      <div className="grid gap-6 lg:grid-cols-12">
        <Card className="lg:col-span-5">
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base">
              <Layers className="h-4 w-4 text-[#6366F1]" />
              全局表格特征自注意力权重
            </CardTitle>
            <CardDescription>决定食品安全风险分级的关键特征贡献占比</CardDescription>
          </CardHeader>
          <CardContent>
            <ProbabilityBars items={displayFeatureImportances} accent="indigo" maxItems={10} />
          </CardContent>
        </Card>

        <div className="space-y-6 lg:col-span-7">
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-base">
                <Sparkles className="h-4 w-4 text-primary" />
                辅助多任务评估 ({activeModelDomain} 域：NOVA 分级 + 8 类致敏原)
              </CardTitle>
            </CardHeader>
            <CardContent className="grid gap-3 sm:grid-cols-3">
              <div className="rounded-xl border border-border bg-background p-3.5">
                <div className="text-xs text-muted-foreground">NOVA 加工分级准确率</div>
                <div className="mt-1 text-xl font-bold tabular-nums text-primary">
                  {formatPercent(Number(displayAuxTasks?.nova_processing_accuracy ?? 0), 2)}
                </div>
              </div>
              <div className="rounded-xl border border-border bg-background p-3.5">
                <div className="text-xs text-muted-foreground">致敏原多标签 Macro-F1</div>
                <div className="mt-1 text-xl font-bold tabular-nums text-primary">
                  {formatPercent(Number(displayAuxTasks?.allergen_multilabel_macro_f1 ?? 0), 2)}
                </div>
              </div>
              <div className="rounded-xl border border-border bg-background p-3.5">
                <div className="text-xs text-muted-foreground">致敏原多标签 Macro-AUC</div>
                <div className="mt-1 text-xl font-bold tabular-nums text-[#6366F1]">
                  {Number(displayAuxTasks?.allergen_multilabel_macro_auc ?? 0).toFixed(4)}
                </div>
              </div>
            </CardContent>
          </Card>

          {metrics?.domainBreakdown && Object.keys(metrics.domainBreakdown).length > 0 && (
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2 text-base">
                  <BrainCircuit className="h-4 w-4 text-primary" />
                  中美物理隔离双域专家模型对照 (US OFF ⊕ CN 中餐 · Domain Router)
                </CardTitle>
                <CardDescription>
                  两套独立训练集与独立模型权重（互不稀释），运行时按菜品/食品数据域动态路由推理
                </CardDescription>
              </CardHeader>
              <CardContent className="grid gap-3 md:grid-cols-2 lg:grid-cols-1 xl:grid-cols-2">
                {Object.entries(metrics.domainBreakdown).map(([domainKey, stat]) => {
                  const isChina = domainKey.toLowerCase().includes('cn') || domainKey.toLowerCase().includes('chinese')
                  const mf1 = Number(stat.macroF1 ?? stat.macro_f1 ?? 0)
                  const auc = Number(stat.rocAuc ?? stat.roc_auc ?? 0)
                  return (
                    <div
                      key={domainKey}
                      className="min-w-0 rounded-2xl border border-border bg-background p-4 text-xs"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-sm font-semibold text-foreground">
                          {isChina ? 'CN 中餐独立专家模型' : 'US OpenFoodFacts 独立专家模型'}
                        </span>
                        <Badge variant={isChina ? 'safe' : 'outline'}>
                          {Number(stat.samples ?? 0).toLocaleString()} 测试样本
                        </Badge>
                      </div>
                      <div className="mt-3 grid grid-cols-3 gap-2 tabular-nums">
                        <div>
                          <div className="text-[11px] text-muted-foreground">Accuracy</div>
                          <div className="font-bold text-primary">{formatPercent(Number(stat.accuracy ?? 0), 2)}</div>
                        </div>
                        <div>
                          <div className="text-[11px] text-muted-foreground">Macro-F1</div>
                          <div className="font-bold text-foreground">{formatPercent(mf1, 2)}</div>
                        </div>
                        <div>
                          <div className="text-[11px] text-muted-foreground">ROC-AUC</div>
                          <div className="font-bold text-[#6366F1]">{auc.toFixed(4)}</div>
                        </div>
                      </div>
                    </div>
                  )
                })}
              </CardContent>
            </Card>
          )}

          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-base">
                <Globe2 className="h-4 w-4 text-[#F97316]" />
                跨城市域迁移消融优化 (NYC ↔ Chicago)
              </CardTitle>
              <CardDescription>
                对比 Zero-Shot 基线、无监督 Quantile+Deep CORAL 域对齐，以及 5% Few-Shot 校准效果
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              {crossCityEntries.some((e) => Boolean(e.aligned || e.few)) && (
                <EChartBox option={crossCityAblationOption} height={220} />
              )}

              <div className="grid gap-3 md:grid-cols-2 lg:grid-cols-1 2xl:grid-cols-2">
                {crossCityEntries.map((item) => (
                  <div
                    key={item.key}
                    className="min-w-0 rounded-2xl border border-border bg-background p-4 text-xs"
                  >
                    <div className="text-sm font-semibold text-foreground">
                      {item.trainCity} → {item.testCity}
                    </div>
                    <div className="mt-1 text-muted-foreground">
                      未见测试集：{item.testSamples.toLocaleString()} 条
                    </div>
                    <div className="mt-3 space-y-2 tabular-nums">
                      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
                        <span className="text-muted-foreground">Zero-Shot Baseline</span>
                        <span className="font-semibold">
                          Acc {formatPercent(item.zero?.accuracy ?? item.accuracy, 1)} · AUC {(item.zero?.rocAuc ?? item.rocAuc).toFixed(3)}
                        </span>
                      </div>
                      {item.aligned && (
                        <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5 text-[#6366F1]">
                          <span>Quantile+CORAL (0%)</span>
                          <span className="font-semibold">
                            Acc {formatPercent(item.aligned.accuracy, 1)} · AUC {item.aligned.rocAuc.toFixed(3)}
                          </span>
                        </div>
                      )}
                      {item.few && (
                        <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5 text-[#059669]">
                          <span>Few-Shot (5%校准)</span>
                          <span className="font-bold">
                            Acc {formatPercent(item.few.accuracy, 1)} · AUC {item.few.rocAuc.toFixed(3)}
                          </span>
                        </div>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </CardContent>
          </Card>
        </div>
      </div>

      {/* Scientific Overhaul Section: Calibration (Guo 2017) + Conformal Prediction (Angelopoulos 2021) */}
      {(displayCalibration || displayConformal) && (
        <div className="grid gap-6 lg:grid-cols-12">
          {displayCalibration && (
            <Card className="lg:col-span-6">
              <CardHeader>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <CardTitle className="flex items-center gap-2 text-base">
                    <Gauge className="h-4 w-4 text-[#059669]" />
                    概率可靠性校准图 (Guo et al., 2017 · 15-Bin Reliability Diagram)
                  </CardTitle>
                  <Badge variant="ai">最优温度 T* = {displayCalibration.optimalTemperature}</Badge>
                </div>
                <CardDescription>
                  Temperature Scaling 在不降低精度的前提下收紧过自信分箱偏差（ECE:{' '}
                  {displayCalibration.reliabilityDiagram?.eceBefore?.toFixed(4)} →{' '}
                  {displayCalibration.reliabilityDiagram?.eceAfter?.toFixed(4)}）
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                <EChartBox option={reliabilityOption} height={240} />
                {(displayCalibration.testBenchmark?.length ?? 0) > 0 && (
                  <div className="overflow-x-auto border-t border-border pt-3">
                    <table className="w-full text-left text-xs">
                      <thead className="text-muted-foreground">
                        <tr>
                          <th className="py-1.5 pr-2 font-medium">校准方案</th>
                          <th className="py-1.5 pr-2 font-medium">ECE ↓</th>
                          <th className="py-1.5 pr-2 font-medium">MCE ↓</th>
                          <th className="py-1.5 pr-2 font-medium">NLL ↓</th>
                          <th className="py-1.5 text-right font-medium">Brier ↓</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-border tabular-nums">
                        {displayCalibration.testBenchmark?.map((row, idx) => (
                          <tr key={idx}>
                            <td className="py-1.5 pr-2 font-medium text-foreground">{row.method}</td>
                            <td className="py-1.5 pr-2 font-bold text-[#059669]">{row.ece.toFixed(5)}</td>
                            <td className="py-1.5 pr-2">{row.mce.toFixed(5)}</td>
                            <td className="py-1.5 pr-2">{row.nll.toFixed(5)}</td>
                            <td className="py-1.5 text-right">{row.brier.toFixed(5)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </CardContent>
            </Card>
          )}

          {displayConformal && (
            <Card className="lg:col-span-6">
              <CardHeader>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <CardTitle className="flex items-center gap-2 text-base">
                    <ShieldCheck className="h-4 w-4 text-[#6366F1]" />
                    类条件保形覆盖与过敏原 CRC 控制 (Angelopoulos &amp; Bates, 2021)
                  </CardTitle>
                  <Badge variant="safe">
                    目标覆盖 {(displayConformal.targetCoverage * 100).toFixed(1)}% (α={displayConformal.alpha})
                  </Badge>
                </div>
                <CardDescription>
                  零泄漏独立校准折保障每个危害等级（含高危少数类 HIGH_HAZARD）的有限样本覆盖下界
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="grid grid-cols-2 gap-2.5 text-xs sm:grid-cols-4">
                  <div className="rounded-xl border border-border bg-background p-2.5">
                    <div className="text-[11px] text-muted-foreground">全测试集类条件覆盖</div>
                    <div className="mt-0.5 text-base font-bold tabular-nums text-[#059669]">
                      {formatPercent(displayConformal.classConditionalEmpiricalCoverage, 2)}
                    </div>
                  </div>
                  <div className="rounded-xl border border-border bg-background p-2.5">
                    <div className="text-[11px] text-muted-foreground">高危类 HIGH_HAZARD 覆盖</div>
                    <div className="mt-0.5 text-base font-bold tabular-nums text-[#059669]">
                      {formatPercent(displayConformal.highHazardCoverage, 2)}
                    </div>
                  </div>
                  <div className="rounded-xl border border-border bg-background p-2.5">
                    <div className="text-[11px] text-muted-foreground">平均预测集大小</div>
                    <div className="mt-0.5 text-base font-bold tabular-nums text-foreground">
                      {displayConformal.avgSetSize.toFixed(3)} · 转复核{' '}
                      {formatPercent(displayConformal.deferralRate, 2)}
                    </div>
                  </div>
                  <div className="rounded-xl border border-border bg-background p-2.5">
                    <div className="text-[11px] text-muted-foreground">过敏原 CRC 召回 (≤10% FNR)</div>
                    <div className="mt-0.5 text-base font-bold tabular-nums text-[#6366F1]">
                      {displayAllergenCrc
                        ? `${formatPercent(displayAllergenCrc.testAllergenRecall, 2)} (p≥${displayAllergenCrc.probCutoff})`
                        : '--'}
                    </div>
                  </div>
                </div>
                <EChartBox option={conformalPerClassOption} height={225} />
              </CardContent>
            </Card>
          )}
        </div>
      )}

      {/* Scientific Overhaul Section 2: Explainability (Gorishniy), Negation Stress Test (Harkema), SemEval-2025 Ablations */}
      {(displayExplainability || displayNegStress || displayAblations || displaySemeval) && (
        <div className="grid gap-6 lg:grid-cols-12">
          {displayAblations && (
            <Card className="lg:col-span-5">
              <CardHeader>
                <CardTitle className="flex items-center gap-2 text-base">
                  <FlaskConical className="h-4 w-4 text-primary" />
                  Gorishniy &amp; SemEval-2025 结构消融实验
                </CardTitle>
                <CardDescription>
                  数值特征缩放策略（Standard vs Quantile）与主辅助头耦合防负迁移验证
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-3 text-xs">
                {[...(displayAblations.preprocessingComparison ?? []), ...(displayAblations.multitaskComparison ?? [])].map(
                  (ab, idx) => (
                    <div
                      key={idx}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border bg-background px-3 py-2"
                    >
                      <span className="font-semibold text-foreground">{ab.variant}</span>
                      <span className="font-mono tabular-nums text-muted-foreground">
                        Val F1 <strong className="text-[#059669]">{formatPercent(ab.valMacroF1, 2)}</strong> · ECE{' '}
                        {ab.valEce.toFixed(4)}
                      </span>
                    </div>
                  ),
                )}
                {displaySemeval && (
                  <div className="rounded-xl border border-[#C7D2FE] bg-[#EEF2FF]/60 p-3 dark:border-indigo-900 dark:bg-indigo-950/30">
                    <div className="font-semibold text-foreground">
                      SemEval-2025 分层条件食安指标 S_hier = {displaySemeval.hierarchicalScore.toFixed(4)}
                    </div>
                    <div className="mt-1 text-muted-foreground">
                      危害严重度 F1: {formatPercent(displaySemeval.severityMacroF1, 2)} · 条件致因归因 F1:{' '}
                      {formatPercent(displaySemeval.conditionalAttributionMacroF1, 2)}
                    </div>
                  </div>
                )}
              </CardContent>
            </Card>
          )}

          {displayExplainability && (
            <Card className="lg:col-span-3">
              <CardHeader>
                <CardTitle className="flex items-center gap-2 text-base">
                  <CheckCircle2 className="h-4 w-4 text-[#6366F1]" />
                  注意力真实性校验
                </CardTitle>
                <CardDescription>
                  {displayExplainability.method || 'Gorishniy (2021) Sec. 5.3 Centered Path-IG (NLL) vs Permutation Test'}
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-3 text-xs">
                <div className="rounded-xl border border-border bg-background p-3">
                  <div className="text-muted-foreground">Spearman 秩相关 ρ</div>
                  <div className="mt-1 text-2xl font-bold tabular-nums text-[#6366F1]">
                    {displayExplainability.spearmanRho.toFixed(4)}
                  </div>
                  <div className="mt-0.5 text-[11px] text-muted-foreground">
                    Pearson r={displayExplainability.pearsonR.toFixed(4)}
                    {typeof displayExplainability.spearmanPValue === 'number'
                      ? ` · p=${displayExplainability.spearmanPValue < 0.001 ? displayExplainability.spearmanPValue.toExponential(2) : displayExplainability.spearmanPValue.toFixed(4)}`
                      : ''}{' '}
                    · N={displayExplainability.sampleCount ?? 2000} 测试样本
                  </div>
                </div>
                {displayExplainability.permutationImportances && (
                  <ProbabilityBars
                    items={displayExplainability.permutationImportances}
                    accent="indigo"
                    maxItems={5}
                  />
                )}
              </CardContent>
            </Card>
          )}

          {displayNegStress && (
            <Card className="lg:col-span-4">
              <CardHeader>
                <CardTitle className="flex items-center gap-2 text-base">
                  <ShieldCheck className="h-4 w-4 text-[#059669]" />
                  ConText 双语否定压力测试 (Harkema 2009)
                </CardTitle>
                <CardDescription>
                  涵盖 Pre-Neg、Post-Neg、伪触发词与从句终止词 ({displayNegStress.suiteSize} 组对抗用例)
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-3 text-xs">
                <div className="rounded-xl border border-[#FED7AA] bg-[#FFF7ED] p-3 dark:border-orange-900 dark:bg-orange-950/30">
                  <div className="font-semibold text-foreground">改造前：关键词子串暴力匹配基线</div>
                  <div className="mt-1 flex justify-between tabular-nums">
                    <span>整句精准判定率：{formatPercent(displayNegStress.naiveKeywordBaseline.exactMatchAccuracy, 1)}</span>
                    <span className="font-bold text-[#DC2626]">
                      误报次数：{displayNegStress.naiveKeywordBaseline.falsePositivesCount}
                    </span>
                  </div>
                </div>
                <div className="rounded-xl border border-[#A7F3D0] bg-[#ECFDF5] p-3 dark:border-emerald-900 dark:bg-emerald-950/30">
                  <div className="font-semibold text-[#065F46] dark:text-emerald-300">
                    改造后：Harkema ConText 四态作用域状态机
                  </div>
                  <div className="mt-1 flex justify-between tabular-nums text-[#047857] dark:text-emerald-200">
                    <span>
                      整句精准判定率：
                      <strong>{formatPercent(displayNegStress.contextEngineUpgraded.exactMatchAccuracy, 1)}</strong>
                    </span>
                    <span className="font-bold">
                      误报：{displayNegStress.contextEngineUpgraded.falsePositivesCount}（↓
                      {displayNegStress.contextEngineUpgraded.falsePositiveReductionPct}%）
                    </span>
                  </div>
                </div>
              </CardContent>
            </Card>
          )}
        </div>
      )}

      {(displayEnsemble || metrics?.inspectionEnsembleFusion || metrics?.externalAudit || metrics?.ocrKvMetrics) && (
        <div className="grid gap-6 lg:grid-cols-12">
          {(displayEnsemble || metrics?.inspectionEnsembleFusion) && (
            <Card className="lg:col-span-6">
              <CardHeader>
                <CardTitle className="flex items-center gap-2 text-base">
                  <BrainCircuit className="h-4 w-4 text-[#6366F1]" />
                  双语 MiniLM 语义编码 + XGBoost/FT-Transformer 异构集成
                </CardTitle>
                <CardDescription>
                  {displaySemantic?.backbone || 'paraphrase-multilingual-MiniLM-L12-v2'} ({displaySemantic?.embeddingDim ?? 384}D) · 验证集温度校准堆叠权重融合
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-3 text-xs">
                {displayEnsemble && (
                  <div className="rounded-xl border border-[#C7D2FE] bg-[#EEF2FF]/60 p-3 dark:border-indigo-900 dark:bg-indigo-950/30">
                    <div className="flex flex-wrap items-center justify-between gap-2 font-semibold text-foreground">
                      <span>{displayEnsemble.modelName || `${activeModelDomain} 菜品双流异构集成`}</span>
                      <Badge variant="outline">
                        α_FT={displayEnsemble.alphaFt?.toFixed(2)} / α_XGB={displayEnsemble.alphaXgb?.toFixed(2)}
                      </Badge>
                    </div>
                    <div className="mt-2 grid grid-cols-4 gap-2 tabular-nums">
                      <div>Acc: <strong>{formatPercent(displayEnsemble.accuracy, 2)}</strong></div>
                      <div>F1: <strong>{formatPercent(displayEnsemble.macroF1, 2)}</strong></div>
                      <div>AUC: <strong>{displayEnsemble.rocAuc?.toFixed(4)}</strong></div>
                      <div>ECE: <strong>{displayEnsemble.ece?.toFixed(4)}</strong></div>
                    </div>
                    {typeof displaySemantic?.meanClsToSemanticAttnWeight === 'number' && (
                      <div className="mt-1.5 text-[11px] text-muted-foreground">
                        CLS→[SEM] 语义注意力占比：{formatPercent(displaySemantic.meanClsToSemanticAttnWeight, 2)} · 较单 FT 提升：
                        {(displayEnsemble.gainVsFtAcc ?? 0) >= 0 ? '+' : ''}
                        {((displayEnsemble.gainVsFtAcc ?? 0) * 100).toFixed(2)}%
                      </div>
                    )}
                  </div>
                )}

                {metrics?.inspectionEnsembleFusion && (
                  <div className="rounded-xl border border-[#A7F3D0] bg-[#ECFDF5]/80 p-3 dark:border-emerald-900 dark:bg-emerald-950/30">
                    <div className="flex flex-wrap items-center justify-between gap-2 font-semibold text-[#065F46] dark:text-emerald-300">
                      <span>{metrics.inspectionEnsembleFusion.modelName || 'NYC+Chicago 档口巡检异构集成'}</span>
                      <Badge variant="safe">
                        α_FT={metrics.inspectionEnsembleFusion.alphaFt?.toFixed(2)} / α_XGB={metrics.inspectionEnsembleFusion.alphaXgb?.toFixed(2)}
                      </Badge>
                    </div>
                    <div className="mt-2 grid grid-cols-4 gap-2 tabular-nums text-[#047857] dark:text-emerald-200">
                      <div>Acc: <strong>{formatPercent(metrics.inspectionEnsembleFusion.accuracy, 2)}</strong></div>
                      <div>F1: <strong>{formatPercent(metrics.inspectionEnsembleFusion.macroF1, 2)}</strong></div>
                      <div>AUC: <strong>{metrics.inspectionEnsembleFusion.rocAuc?.toFixed(4)}</strong></div>
                      <div>ECE: <strong>{metrics.inspectionEnsembleFusion.ece?.toFixed(4)}</strong></div>
                    </div>
                  </div>
                )}
              </CardContent>
            </Card>
          )}

          {(metrics?.externalAudit || metrics?.ocrKvMetrics) && (
            <Card className="lg:col-span-6">
              <CardHeader>
                <CardTitle className="flex items-center gap-2 text-base">
                  <ShieldCheck className="h-4 w-4 text-[#059669]" />
                  外部真实食安召回/国标 B2760 盲审 & OCR KV 实测表现
                </CardTitle>
                <CardDescription>
                  独立于内部基准的外部官方召回与 GB 2760-2024 覆盖校验（基线 vs 升级后）
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-3 text-xs">
                {metrics?.externalAudit?.upgraded && (
                  <div className="grid grid-cols-2 gap-2.5">
                    {(() => {
                      const base = (metrics.externalAudit?.baseline ?? {}) as Record<string, any>
                      const upg = (metrics.externalAudit?.upgraded ?? {}) as Record<string, any>
                      return (
                        <>
                          <div className="rounded-xl border border-border bg-background p-3">
                            <div className="text-muted-foreground">GB 2760 B/C 风险添加剂覆盖率</div>
                            <div className="mt-1 text-base font-bold tabular-nums text-[#059669]">
                              {formatPercent(Number(base.gb2760AndIllegal?.gb2760ContextCoverage ?? 0), 1)} →{' '}
                              {formatPercent(Number(upg.gb2760AndIllegal?.gb2760ContextCoverage ?? 0), 1)}
                            </div>
                          </div>
                          <div className="rounded-xl border border-border bg-background p-3">
                            <div className="text-muted-foreground">SemEval 真实召回总体识别率</div>
                            <div className="mt-1 text-base font-bold tabular-nums text-[#6366F1]">
                              {formatPercent(Number(base.semeval2025?.overallAnyRiskRecall ?? 0), 1)} →{' '}
                              {formatPercent(Number(upg.semeval2025?.overallAnyRiskRecall ?? 0), 1)}
                            </div>
                          </div>
                          <div className="rounded-xl border border-border bg-background p-3">
                            <div className="text-muted-foreground">RASFF 全球突发事件双引擎拦截</div>
                            <div className="mt-1 text-base font-bold tabular-nums text-[#059669]">
                              {formatPercent(Number(base.globalIncidents?.overallDualEngineCatchRate ?? 0), 1)} →{' '}
                              {formatPercent(Number(upg.globalIncidents?.overallDualEngineCatchRate ?? 0), 1)}
                            </div>
                          </div>
                          <div className="rounded-xl border border-border bg-background p-3">
                            <div className="text-muted-foreground">FoodGuardBench 护栏风险检出</div>
                            <div className="mt-1 text-base font-bold tabular-nums text-[#6366F1]">
                              {formatPercent(Number(base.foodGuardBench?.unsafeMedHighRate ?? 0), 1)} →{' '}
                              {formatPercent(Number(upg.foodGuardBench?.unsafeMedHighRate ?? 0), 1)}
                            </div>
                          </div>
                        </>
                      )
                    })()}
                  </div>
                )}

                {metrics?.ocrKvMetrics && (
                  <div className="rounded-xl border border-border bg-background p-3">
                    {(() => {
                      const lt = ((metrics.ocrKvMetrics as Record<string, any>).layoutTaggerMetrics ?? {}) as Record<string, any>
                      const e2e = ((metrics.ocrKvMetrics as Record<string, any>).endToEndOcrMetrics ?? {}) as Record<string, any>
                      return (
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span>
                            营养成分表 BiGRU 标注器 (N={lt.testSamples ?? '--'}):{' '}
                            <strong>TokenAcc {formatPercent(Number(lt.tokenAccuracy ?? 0), 1)}</strong> ·{' '}
                            <strong>Entity F1 {formatPercent(Number(lt.entityTokenF1 ?? 0), 1)}</strong>
                          </span>
                          <Badge variant="safe">
                            E2E 营养项命中 {e2e.imagesWithNutrientHit ?? '--'}/{e2e.offEndToEndTestedImages ?? '--'}
                          </Badge>
                        </div>
                      )
                    })()}
                  </div>
                )}
              </CardContent>
            </Card>
          )}
        </div>
      )}
    </div>
  )
}
