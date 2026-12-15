import { useMemo } from 'react'
import type { EChartsCoreOption } from 'echarts/core'
import { EChartBox } from './EChartBox'

interface RiskGaugeChartProps {
  score: number
  title?: string
  height?: number
  needsReview?: boolean
}

function resolveRiskVisual(score: number, needsReview: boolean) {
  if (score <= 25 && !needsReview) {
    return {
      label: '安全可控',
      primary: '#10B981',
      start: '#34D399',
      end: '#059669',
      glow: 'rgba(16, 185, 129, 0.34)',
      pillCls:
        'border-emerald-500/25 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300',
    }
  }
  if (score <= 50) {
    return {
      label: needsReview ? '待核验' : '低度关注',
      primary: '#F59E0B',
      start: '#FBBF24',
      end: '#D97706',
      glow: 'rgba(245, 158, 11, 0.34)',
      pillCls:
        'border-amber-500/25 bg-amber-500/10 text-amber-700 dark:text-amber-300',
    }
  }
  if (score <= 75) {
    return {
      label: '中度隐患',
      primary: '#F97316',
      start: '#FB923C',
      end: '#EA580C',
      glow: 'rgba(249, 115, 22, 0.34)',
      pillCls:
        'border-orange-500/25 bg-orange-500/10 text-orange-700 dark:text-orange-300',
    }
  }
  return {
    label: '高危警报',
    primary: '#EF4444',
    start: '#F87171',
    end: '#DC2626',
    glow: 'rgba(239, 68, 68, 0.38)',
    pillCls: 'border-red-500/25 bg-red-500/10 text-red-700 dark:text-red-300',
  }
}

export function RiskGaugeChart({
  score,
  title = '综合危险度指数',
  height = 220,
  needsReview = false,
}: RiskGaugeChartProps) {
  const clamped = Math.max(0, Math.min(100, Number(score) || 0))
  const visual = useMemo(() => resolveRiskVisual(clamped, needsReview), [clamped, needsReview])
  const chartHeight = Math.max(176, height - 30)

  const option = useMemo<EChartsCoreOption>(
    () => ({
      backgroundColor: 'transparent',
      series: [
        // Outer precision scale halo (ticks & 0/25/50/75/100 cleanly outside the progress arc)
        {
          type: 'gauge',
          startAngle: 210,
          endAngle: -30,
          min: 0,
          max: 100,
          splitNumber: 4,
          radius: '78%',
          center: ['50%', '58%'],
          axisLine: { show: false },
          pointer: { show: false },
          axisTick: {
            distance: -10,
            splitNumber: 5,
            length: 4,
            lineStyle: { color: 'rgba(148, 163, 184, 0.32)', width: 1.2 },
          },
          splitLine: {
            distance: -12,
            length: 7,
            lineStyle: { color: 'rgba(148, 163, 184, 0.55)', width: 1.6 },
          },
          axisLabel: {
            distance: -24,
            color: '#94A3B8',
            fontSize: 10,
            fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
          },
          detail: { show: false },
        },
        // Primary rounded gradient progress arc
        {
          type: 'gauge',
          startAngle: 210,
          endAngle: -30,
          min: 0,
          max: 100,
          radius: '74%',
          center: ['50%', '58%'],
          progress: {
            show: true,
            width: 12,
            roundCap: true,
            itemStyle: {
              color: {
                type: 'linear',
                x: 0,
                y: 1,
                x2: 1,
                y2: 0,
                colorStops: [
                  { offset: 0, color: visual.start },
                  { offset: 1, color: visual.end },
                ],
              },
              shadowBlur: 12,
              shadowColor: visual.glow,
            },
          },
          axisLine: {
            roundCap: true,
            lineStyle: {
              width: 12,
              color: [[1, 'rgba(148, 163, 184, 0.16)']],
            },
          },
          pointer: { show: false },
          axisTick: { show: false },
          splitLine: { show: false },
          axisLabel: { show: false },
          title: {
            show: true,
            offsetCenter: [0, '38%'],
            fontSize: 12,
            fontWeight: 600,
            color: visual.primary,
          },
          detail: {
            valueAnimation: true,
            offsetCenter: [0, '-4%'],
            formatter: (val: number) => `{num|${Math.round(val * 10) / 10}}{unit|/100}`,
            rich: {
              num: {
                fontSize: 25,
                fontWeight: 800,
                color: visual.primary,
                fontFamily: 'ui-sans-serif, system-ui, -apple-system, sans-serif',
              },
              unit: {
                fontSize: 11,
                fontWeight: 500,
                color: '#94A3B8',
                padding: [0, 0, -5, 2],
                fontFamily: 'ui-sans-serif, system-ui, -apple-system, sans-serif',
              },
            },
          },
          data: [{ value: Number(clamped.toFixed(1)), name: visual.label }],
        },
      ],
    }),
    [clamped, visual],
  )

  return (
    <div className="flex flex-col items-center justify-center">
      <div className="w-full">
        <EChartBox option={option} height={chartHeight} />
      </div>
      {title && (
        <div
          className={`mt-1 inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-[11px] font-medium tracking-wide ${visual.pillCls}`}
        >
          <span
            className="h-1.5 w-1.5 rounded-full"
            style={{ backgroundColor: visual.primary }}
          />
          <span>{title}</span>
        </div>
      )}
    </div>
  )
}
