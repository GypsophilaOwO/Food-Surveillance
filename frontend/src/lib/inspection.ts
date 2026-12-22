import { useCallback, useRef } from 'react'
import type { DishSafetyReportVO } from '@/types'
import { notify } from './notify'

export function notifyInspectionChanged() {
  window.dispatchEvent(new Event('foodsec:inspections-changed'))
}

// 同一次写入超时后，保留编号供原参数重试。改变参数或收到成功回执后使用新编号。
export function useInspectionWrite<T extends { requestId?: string }, R>(send: (data: T) => Promise<R>) {
  const last = useRef<{ key: string; id: string } | null>(null)
  return useCallback(async (data: T) => {
    const key = JSON.stringify(data)
    if (last.current?.key !== key) {
      const id = Array.from(crypto.getRandomValues(new Uint8Array(16)), b => b.toString(16).padStart(2, '0')).join('')
      last.current = { key, id }
    }
    const entry = last.current
    const response = await send({ ...data, requestId: entry.id })
    if (last.current === entry) last.current = null
    notifyInspectionChanged()
    return response
  }, [send])
}

export function notifyInspection(report: Pick<DishSafetyReportVO, 'inspectionId' | 'inspectionStatus' | 'deduplicated' | 'dishName'>) {
  if (!report.inspectionId || !report.inspectionStatus) {
    notify('未收到完整建档回执，请核对巡检台账', { variant: 'warning' })
    return false
  }
  const statusText: Record<string, string> = {
    REVIEW_REQUIRED: '待人工核验，尚未扣分或发布通告',
    PENDING: '待整改',
    SUBMITTED: '待监管复核',
    REJECTED: '驳回重改',
    RECTIFIED: '已整改销号',
    DISMISSED: '已归档，免整改',
  }
  notify(`${report.deduplicated ? '已复用巡检记录' : '巡检已建档'} #${report.inspectionId}`, {
    description: `${report.dishName} · ${statusText[report.inspectionStatus] || report.inspectionStatus}`,
    variant: report.inspectionStatus === 'REVIEW_REQUIRED' || report.inspectionStatus === 'PENDING' ? 'warning' : 'success',
  })
  return true
}
