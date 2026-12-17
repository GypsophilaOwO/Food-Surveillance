import type { ModelMetricsVO } from '@/types'
import { formatPercent } from '@/lib/utils'

export function domainReport(metrics: ModelMetricsVO | null | undefined, domain: 'CN' | 'US') {
  const report = metrics?.domainModels?.[domain]
  return report?.domainCode && report.domainCode !== domain ? undefined : report
}

export function ratio(value: unknown) {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 1 ? value : null
}

export function metricPercent(value: unknown, digits = 1) {
  const valid = ratio(value)
  return valid === null ? '暂无数据' : formatPercent(valid, digits)
}

export function caseCount(passed: number | undefined, total: number | undefined) {
  if (passed == null || total == null || !Number.isSafeInteger(passed) || !Number.isSafeInteger(total)
    || total <= 0 || passed < 0 || passed > total) return '暂无数据'
  return `${passed}/${total} 通过`
}

export function sampleLabel(count?: number | null) {
  return count && Number.isSafeInteger(count) && count > 0 ? `${count.toLocaleString('zh-CN')} 条测试样本` : '样本数未知'
}
