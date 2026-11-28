import { useMemo } from 'react'
import type { EChartsCoreOption } from 'echarts/core'
import { EChartBox } from './EChartBox'

interface RiskGaugeChartProps {
  score: number
  title?: string
  height?: number
}

export function RiskGaugeChart({
  score,
  title = '综合危险度指数',
  height = 220,
}: RiskGaugeChartProps) {
  const clamped = Math.max(0, Math.min(100, Number(score) || 0))

  const option = useMemo<EChartsCoreOption>(
    () => ({
      backgroundColor: 'transparent',
      series: [
        {
          type: 'gauge',
          startAngle: 195,
          endAngle: -15,
          min: 0,
          max: 100,
          splitNumber: 4,
          radius: '96%',
          center: ['50%', '64%'],
          axisLine: {
            lineStyle: {
              width: 18,
              color: [
                [0.25, '#10B981'],
                [0.5, '#F59E0B'],
                [0.75, '#F97316'],
                [1, '#EF4444'],
              ],
            },
          },
          pointer: {
            icon: 'path://M12.8,0.7l12,40.1H0.7L12.8,0.7z',
            length: '56%',
            width: 10,
            offsetCenter: [0, '-12%'],
            itemStyle: {
              color: 'auto',
            },
          },
          axisTick: {
            distance: -18,
            length: 5,
            lineStyle: { color: '#fff', width: 1.5 },
          },
          splitLine: {
            distance: -18,
            length: 18,
            lineStyle: { color: '#fff', width: 2.5 },
          },
          axisLabel: {
            color: '#64748B',
            distance: 24,
            fontSize: 11,
          },
          title: {
            offsetCenter: [0, '24%'],
            fontSize: 12,
            color: '#64748B',
          },
          detail: {
            valueAnimation: true,
            fontSize: 28,
            fontWeight: 700,
            offsetCenter: [0, '-4%'],
            formatter: '{value}',
            color: 'inherit',
          },
          data: [{ value: Number(clamped.toFixed(1)), name: title }],
        },
      ],
    }),
    [clamped, title],
  )

  return <EChartBox option={option} height={height} />
}
