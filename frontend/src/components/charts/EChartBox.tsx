import { useEffect, useRef } from 'react'
import * as echarts from 'echarts/core'
import type { EChartsCoreOption } from 'echarts/core'
import { BarChart, GaugeChart, HeatmapChart, LineChart, PieChart } from 'echarts/charts'
import {
  GridComponent,
  LegendComponent,
  MarkLineComponent,
  MarkPointComponent,
  TooltipComponent,
  VisualMapComponent,
} from 'echarts/components'
import { CanvasRenderer } from 'echarts/renderers'
import { useTheme } from '@/context/ThemeContext'
import { cn } from '@/lib/utils'

echarts.use([
  LineChart,
  BarChart,
  HeatmapChart,
  GaugeChart,
  PieChart,
  GridComponent,
  LegendComponent,
  MarkLineComponent,
  MarkPointComponent,
  TooltipComponent,
  VisualMapComponent,
  CanvasRenderer,
])

interface EChartClickParams {
  name?: string
  dataIndex?: number
  data?: unknown
}

interface EChartBoxProps {
  option: EChartsCoreOption
  className?: string
  height?: number | string
  onChartClick?: (params: EChartClickParams) => void
}

export function EChartBox({ option, className, height = 280, onChartClick }: EChartBoxProps) {
  const containerRef = useRef<HTMLDivElement | null>(null)
  const chartRef = useRef<echarts.ECharts | null>(null)
  const clickHandlerRef = useRef(onChartClick)
  const { theme } = useTheme()

  useEffect(() => {
    clickHandlerRef.current = onChartClick
  }, [onChartClick])

  useEffect(() => {
    const el = containerRef.current
    if (!el) return

    const instance = echarts.init(el, theme === 'dark' ? 'dark' : undefined)
    chartRef.current = instance

    instance.on('click', (params: unknown) => {
      if (clickHandlerRef.current && params && typeof params === 'object') {
        const p = params as EChartClickParams
        clickHandlerRef.current(p)
      }
    })

    let frame = 0
    const observer = new ResizeObserver(() => {
      if (frame) return
      frame = window.requestAnimationFrame(() => {
        frame = 0
        const width = el.clientWidth
        const height = el.clientHeight
        if (width && height && (width !== instance.getWidth() || height !== instance.getHeight())) {
          instance.resize()
        }
      })
    })
    observer.observe(el)

    return () => {
      observer.disconnect()
      window.cancelAnimationFrame(frame)
      instance.dispose()
      chartRef.current = null
    }
  }, [theme])

  useEffect(() => {
    const instance = chartRef.current
    if (!instance) return
    instance.setOption({ backgroundColor: 'transparent', ...option }, { notMerge: true })
  }, [option, theme])

  return (
    <div
      ref={containerRef}
      style={{ height: typeof height === 'number' ? `${height}px` : height }}
      className={cn('w-full', onChartClick && 'cursor-pointer', className)}
    />
  )
}
