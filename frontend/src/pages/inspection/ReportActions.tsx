import { Download, Presentation } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { reportDocument } from './redactedReport'

type Props = {
  build: () => Parameters<typeof reportDocument>[0]
  disabled?: boolean
  label?: string
}

export function ReportActions({ build, disabled, label = '脱敏展示' }: Props) {
  const open = (download: boolean) => {
    const report = build()
    const blob = new Blob([reportDocument(report)], { type: 'text/html;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const anchor = document.createElement('a')
    anchor.href = url
    anchor.rel = 'noopener noreferrer'
    if (download) anchor.download = 'FoodSurveillance-' + report.heading + '-脱敏.html'
    else anchor.target = '_blank'
    anchor.click()
    // 留出新标签读取文档的时间；不在源页面缓存任何报告或会话信息。
    window.setTimeout(() => URL.revokeObjectURL(url), 60000)
  }

  return <div className="no-print inline-flex items-center gap-1">
    <Button type="button" variant="outline" size="sm" disabled={disabled}
      onClick={() => open(false)} title="在独立标签页展示，可按 Ctrl + P 保存为 PDF">
      <Presentation size={15} />{label}
    </Button>
    <Button type="button" variant="ghost" size="icon" className="h-8 w-8" disabled={disabled}
      onClick={() => open(true)} aria-label="下载脱敏报告" title="下载可离线打开的脱敏 HTML">
      <Download size={15} />
    </Button>
  </div>
}
