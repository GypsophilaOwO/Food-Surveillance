import { request } from './client'
import type {
  CrossHazardDetailVO,
  CrossHazardRule,
  DishCheckDTO,
  DishSafetyReportVO,
  MultiDishCrossCheckDTO,
  OcrScanResultVO,
} from '@/types'

export const crossHazardApi = {
  listRules: () => request.get<CrossHazardRule[]>('/cross-hazard/rules'),
  inspectDish: (dto: DishCheckDTO) =>
    request.post<DishSafetyReportVO>('/cross-hazard/inspect-dish', dto),
  detectMultiDish: (dto: MultiDishCrossCheckDTO) =>
    request.post<CrossHazardDetailVO[]>('/cross-hazard/detect-multi-dish', dto),
  scanLabelImage: (file: File) => {
    const formData = new FormData()
    formData.append('file', file)
    return request.post<OcrScanResultVO>('/cross-hazard/scan-label-image', formData, {
      headers: { 'Content-Type': 'multipart/form-data' },
      timeout: 30000,
    })
  },
}
