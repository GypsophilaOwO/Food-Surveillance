import { useMemo, useState, useSyncExternalStore } from 'react'
import { BrainCircuit, CheckCircle2, Layers, ShieldCheck } from 'lucide-react'
import type { EChartsCoreOption } from 'echarts/core'
import { EChartBox } from '@/components/charts/EChartBox'
import { ProbabilityBars } from '@/components/charts/ProbabilityBars'
import { Badge } from '@/components/ui/badge'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { caseCount, domainReport, metricPercent, ratio, sampleLabel } from '@/lib/modelMetrics'
import type { DlHealthStatus, ModelBenchmarkVO, ModelMetricsVO } from '@/types'

const CLASS_LABELS = ['SAFE', 'LOW_RISK', 'MEDIUM_RISK', 'HIGH_HAZARD']
const CLASS_SHORT_LABELS = ['安全', '低关注', '中隐患', '高危']

const compactQuery = '(max-width: 639px)'
const isCompact = () => window.matchMedia(compactQuery).matches
function subscribeWidth(update: () => void) {
  const media = window.matchMedia(compactQuery)
  media.addEventListener('change', update)
  return () => media.removeEventListener('change', update)
}

interface EngineBenchmarkDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  metrics: ModelMetricsVO | null
  health?: DlHealthStatus | null
  initialDomain?: 'CN' | 'US'
}

export function EngineBenchmarkDialog({
  open,
  onOpenChange,
  metrics,
  health,
  initialDomain = 'CN',
}: EngineBenchmarkDialogProps) {
  const [activeDomain, setActiveDomain] = useState<'CN' | 'US'>(initialDomain)

  const compact = useSyncExternalStore(subscribeWidth, isCompact)
  const activeReport = domainReport(metrics, activeDomain)
  const confusionMatrix = useMemo(() => {
    const matrix = activeReport?.confusionMatrix
    return Array.isArray(matrix) && matrix.length === 4 && matrix.every((row) =>
      Array.isArray(row) && row.length === 4 && row.every((n) => Number.isSafeInteger(n) && n >= 0))
      ? matrix : []
  }, [activeReport])

  const confusionOption = useMemo<EChartsCoreOption>(() => {
    const cells: [number, number, number][] = []
    let maxVal = 1
    confusionMatrix.forEach((row, r) => {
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
          return `参考标签: ${CLASS_LABELS[actual] ?? actual}<br/>模型判定: ${CLASS_LABELS[pred] ?? pred}<br/>样本数: <b>${val}</b>`
        },
      },
      grid: { top: 14, right: compact ? 3 : 14, bottom: 32, left: compact ? 43 : 56 },
      xAxis: { type: 'category', data: CLASS_SHORT_LABELS, axisLabel: { fontSize: 11, interval: 0 } },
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
        inRange: { color: ['#F8FAFC', '#DCFCE7', '#34D399', '#059669'] },
      },
      series: [
        {
          type: 'heatmap',
          data: cells,
          label: { show: true, fontSize: 11, fontWeight: 600 },
        },
      ],
    }
  }, [confusionMatrix, compact])

  const domainBenchmarks = useMemo<ModelBenchmarkVO[]>(() =>
    (activeReport?.benchmarkComparisons ?? []).filter((b) =>
      b.modelName && ratio(b.accuracy) != null && ratio(b.macroF1) != null),
    [activeReport],
  )

  const benchmarkOption = useMemo<EChartsCoreOption>(() => {
    return {
      tooltip: { trigger: 'axis' },
      legend: { top: 0, textStyle: { fontSize: 11 } },
      grid: { top: 32, right: 16, bottom: 52, left: 46 },
      xAxis: {
        type: 'category',
        data: domainBenchmarks.map((b) => b.modelName.replace(/\s*\(.*?\)/g, '')),
        axisLabel: { fontSize: 10, interval: 0, rotate: 15 },
      },
      yAxis: {
        type: 'value',
        min: 0,
        max: 1.0,
        axisLabel: { formatter: (v: number) => `${(v * 100).toFixed(0)}%`, fontSize: 11 },
      },
      series: [
        {
          name: '识别准确率',
          type: 'bar',
          barMaxWidth: 22,
          itemStyle: { color: '#059669', borderRadius: [5, 5, 0, 0] },
          data: domainBenchmarks.map((b) => b.accuracy),
        },
        {
          name: '宏平均 F1',
          type: 'bar',
          barMaxWidth: 22,
          itemStyle: { color: '#6366F1', borderRadius: [5, 5, 0, 0] },
          data: domainBenchmarks.map((b) => b.macroF1),
        },
      ],
    }
  }, [domainBenchmarks])

  const extUpgraded = (metrics?.externalAudit?.upgraded ?? {}) as Record<string, any>
  const ocrE2e = ((metrics?.ocrKvMetrics as Record<string, any> | undefined)?.endToEndOcrMetrics ??
    {}) as Record<string, any>
  const gb28050Suite = (ocrE2e.gb28050SuiteChecks ?? {}) as Record<string, any>

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-5xl max-h-[88vh] grid-cols-1 overflow-y-auto p-3 sm:p-6">
        <DialogHeader>
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant="ai">
              <BrainCircuit className="h-3.5 w-3.5" />
              离线评测
            </Badge>
            {health?.forceRuleFallback && (
              <Badge variant="warn">当前已切换本地毒理规则容灾模式</Badge>
            )}
          </div>
          <DialogTitle className="pt-1">
            食品分级与巡检模型评测报告
          </DialogTitle>
          <DialogDescription>
            食品分级评测使用规则生成的标签，巡检评测使用纽约和芝加哥记录。以下为离线基准，实际档口表现需另行验证。
          </DialogDescription>
        </DialogHeader>

        {/* Domain Selector + Core KPIs */}
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-border bg-muted/25 p-2 sm:p-3.5">
          <div className="flex flex-wrap items-center gap-2">
            {(['CN', 'US'] as const).map((dom) => (
              <button
                key={dom}
                type="button"
                onClick={() => setActiveDomain(dom)}
                className={`rounded-xl border px-3 py-1.5 text-xs font-semibold transition ${
                  activeDomain === dom
                    ? dom === 'CN'
                      ? 'border-primary bg-[#DCFCE7] text-[#14532D]'
                      : 'border-[#6366F1] bg-[#EEF2FF] text-[#3730A3]'
                    : 'border-border bg-card text-muted-foreground hover:text-foreground'
                }`}
              >
                {dom === 'CN' ? '中餐配方' : '进口预包装'}
              </button>
            ))}
          </div>

          <div className="grid w-full grid-cols-3 gap-1.5 text-center text-xs sm:w-auto sm:gap-3">
            <div className="rounded-xl border border-border bg-card px-0.5 py-1.5 sm:px-3">
              <div className="text-sm font-bold tabular-nums sm:text-base text-[#059669]">
                {metricPercent(activeReport?.accuracy, 2)}
              </div>
              <div className="text-[11px] text-muted-foreground">测试准确率</div>
            </div>
            <div className="rounded-xl border border-border bg-card px-0.5 py-1.5 sm:px-3">
              <div className="text-sm font-bold tabular-nums sm:text-base text-[#059669]">
                {metricPercent(activeReport?.macroF1, 2)}
              </div>
              <div className="text-[11px] text-muted-foreground">宏平均 F1</div>
            </div>
            <div className="rounded-xl border border-border bg-card px-0.5 py-1.5 sm:px-3">
              <div className="text-sm font-bold tabular-nums sm:text-base text-[#6366F1]">
                {ratio(activeReport?.rocAuc)?.toFixed(4) ?? '暂无数据'}
              </div>
              <div className="text-[11px] text-muted-foreground">ROC-AUC</div>
            </div>
          </div>
        </div>

        {/* Benchmark Bar + Confusion Matrix */}
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
          <div className="rounded-2xl border border-border bg-background p-4 lg:col-span-7">
            <div className="mb-1 text-sm font-semibold text-foreground">
              多算法架构横向精度对比 ({activeDomain === 'CN' ? '中餐配方域' : '进口预包装域'})
            </div>
            <div className="mb-2 text-xs text-muted-foreground">
              所选分区内各算法的准确率与宏平均 F1
            </div>
            {!domainBenchmarks.length ? <p>暂无数据</p> : compact ? (
              <table className="w-full table-fixed text-right text-xs tabular-nums">
                <thead className="text-muted-foreground">
                  <tr>
                    <th className="w-1/2 py-2 text-left">模型</th>
                    <th>准确率</th>
                    <th>宏 F1</th>
                  </tr>
                </thead>
                <tbody>
                  {domainBenchmarks.map((row) => (
                    <tr key={row.modelName} className="border-t border-border">
                      <th className="break-words py-2 pr-1 text-left font-medium [overflow-wrap:anywhere]">
                        {row.modelName.replace(/\s*\(.*?\)/g, '')}
                      </th>
                      <td className="font-semibold text-emerald-700 dark:text-emerald-300">{metricPercent(row.accuracy, 2)}</td>
                      <td className="text-indigo-700 dark:text-indigo-300">{metricPercent(row.macroF1, 2)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : <EChartBox option={benchmarkOption} height={235} />}
          </div>

          <div className="rounded-2xl border border-border bg-background p-4 lg:col-span-5">
            <div className="mb-1 text-sm font-semibold text-foreground">
              四级风险混淆矩阵 ({sampleLabel(activeReport?.testSamples)})
            </div>
            <div className="mb-2 text-xs text-muted-foreground">
              行表示参考标签，列表示模型判定。对角线以外为两者不一致的样本。
            </div>
            {confusionMatrix.length ? <EChartBox option={confusionOption} height={235} /> : <p>暂无数据</p>}
          </div>
        </div>

        {/* External Regulatory Blind Audit + OCR GB 28050 + Feature Attribution */}
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
          <div className="space-y-3 rounded-2xl border border-border bg-background p-4 text-xs lg:col-span-7">
            <div className="flex items-center gap-1.5 text-sm font-semibold text-foreground">
              <ShieldCheck className="h-4 w-4 text-[#059669]" />
              跨分区历史评测 · 各项使用独立口径
            </div>
            <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
              <div className="rounded-xl border border-border bg-muted/20 p-3">
                <div className="text-muted-foreground">GB 2760 B/C 风险覆盖</div>
                <div className="mt-1 text-lg font-bold tabular-nums text-[#059669]">
                  {metricPercent(extUpgraded.gb2760AndIllegal?.gb2760ContextCoverage, 1)}
                </div>
                <div className="text-[11px] text-muted-foreground">限用与违禁物语境识别</div>
              </div>
              <div className="rounded-xl border border-border bg-muted/20 p-3">
                <div className="text-muted-foreground">SemEval 风险召回率</div>
                <div className="mt-1 text-lg font-bold tabular-nums text-[#6366F1]">
                  {metricPercent(extUpgraded.semeval2025?.overallAnyRiskRecall, 2)}
                </div>
                <div className="text-[11px] text-muted-foreground">{sampleLabel(extUpgraded.semeval2025?.testRows)}</div>
              </div>
              <div className="rounded-xl border border-border bg-muted/20 p-3">
                <div className="text-muted-foreground">全球事件双引擎检出率</div>
                <div className="mt-1 text-lg font-bold tabular-nums text-[#059669]">
                  {metricPercent(extUpgraded.globalIncidents?.overallDualEngineCatchRate, 2)}
                </div>
                <div className="text-[11px] text-muted-foreground">{sampleLabel(extUpgraded.globalIncidents?.auditedRows)}</div>
              </div>
              <div className="rounded-xl border border-border bg-muted/20 p-3">
                <div className="text-muted-foreground">GB 28050 营养表 OCR</div>
                <div className="mt-1 text-lg font-bold tabular-nums text-[#059669]">
                  {caseCount(gb28050Suite.passedCases, gb28050Suite.totalCases)}
                </div>
                <div className="text-[11px] text-muted-foreground">固定版式回归用例</div>
              </div>
              <div className="rounded-xl border border-border bg-muted/20 p-3">
                <div className="text-muted-foreground">历史巡检 · 融合准确率</div>
                <div className="mt-1 text-lg font-bold tabular-nums text-[#6366F1]">
                  {metricPercent(metrics?.inspectionEnsembleFusion?.accuracy, 2)}
                </div>
                <div className="text-[11px] text-muted-foreground">单模型 {metricPercent(metrics?.inspectionBaselineAccuracy, 2)} · {sampleLabel(metrics?.inspectionTestSamples)}</div>
              </div>
              <div className="rounded-xl border border-border bg-muted/20 p-3">
                <div className="text-muted-foreground">FoodGuard 中高风险检出率</div>
                <div className="mt-1 text-lg font-bold tabular-nums text-[#059669]">
                  {metricPercent(extUpgraded.foodGuardBench?.unsafeMedHighRate, 1)}
                </div>
                <div className="text-[11px] text-muted-foreground">
                  安全样本误报率 {metricPercent(extUpgraded.foodGuardBench?.safeFalseAlarmRate, 1)}
                </div>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2 rounded-xl border border-[#A7F3D0] bg-[#ECFDF5] px-3 py-2 text-[11px] text-[#065F46] dark:border-emerald-900 dark:bg-emerald-950/30 dark:text-emerald-200">
              <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
              <span>
                食品分级、巡检、外部测试和 OCR 的样本与任务各不相同。这些评测仅作历史参考，现场判断需结合原始材料和人工复核。
              </span>
            </div>
          </div>

          <div className="rounded-2xl border border-border bg-background p-4 lg:col-span-5">
            <div className="mb-1 flex items-center gap-1.5 text-sm font-semibold text-foreground">
              <Layers className="h-4 w-4 text-[#6366F1]" />
              食品分级 · 特征注意力
            </div>
            <div className="mb-3 text-xs text-muted-foreground">
              所选分区的全局统计，无法直接解释单个菜品的风险成因。
            </div>
            {activeReport?.featureImportances && Object.keys(activeReport.featureImportances).length
              ? <ProbabilityBars items={activeReport.featureImportances} accent="indigo" maxItems={7} />
              : <p>暂无数据</p>}
          </div>
        </div>
      </DialogContent>
    </Dialog>
  )
}
