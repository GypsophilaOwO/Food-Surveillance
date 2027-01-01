import { request } from './client'
import type {
  CrossHazardDetailVO,
  CrossHazardRule,
  DishCheckDTO,
  DishSafetyReportVO,
  DrugCatalogCategoryVO,
  DrugFoodConflict,
  FoodAdditiveStandard,
  FoodHazardControlGuide,
  KnowledgeSummaryVO,
  MultiDishCrossCheckDTO,
  OcrScanResultVO,
  PageResultVO,
} from '@/types'

export const crossHazardApi = {
  listRules: () => request.get<CrossHazardRule[]>('/cross-hazard/rules'),
  getKnowledgeSummary: () => request.get<KnowledgeSummaryVO>('/cross-hazard/knowledge-summary'),
  getDrugCatalog: () => request.get<DrugCatalogCategoryVO[]>('/cross-hazard/drug-catalog'),
  pageAdditives: (params: {
    page?: number
    size?: number
    keyword?: string
    riskLevel?: string
    efsaOverexposure?: string
  }) => request.get<PageResultVO<FoodAdditiveStandard>>('/cross-hazard/additives', { params }),
  pageDrugConflicts: (params: {
    page?: number
    size?: number
    keyword?: string
    severity?: string
  }) => request.get<PageResultVO<DrugFoodConflict>>('/cross-hazard/drug-conflicts', { params }),
  pageHazardGuides: (params: {
    page?: number
    size?: number
    keyword?: string
    hazardCategory?: string
    severity?: string
  }) => request.get<PageResultVO<FoodHazardControlGuide>>('/cross-hazard/hazard-guides', { params }),
  matchHazardGuides: (dishId: number) =>
    request.get<FoodHazardControlGuide[]>('/cross-hazard/hazard-guides/match', {
      params: { dishId },
    }),
  inspectDish: (dto: DishCheckDTO, signal?: AbortSignal) =>
    request.post<DishSafetyReportVO>('/cross-hazard/inspect-dish', dto, { signal }),
  detectMultiDish: (dto: MultiDishCrossCheckDTO) =>
    request.post<CrossHazardDetailVO[]>('/cross-hazard/detect-multi-dish', dto),
  scanLabelText: (text: string) =>
    request.post<OcrScanResultVO>('/cross-hazard/scan-label-text', { text }, { timeout: 40000 }),
  scanLabelImage: (file: File) => {
    const formData = new FormData()
    formData.append('file', file)
    formData.append('includeGuidance', 'true')
    return request.post<OcrScanResultVO>('/cross-hazard/scan-label-image', formData, {
      headers: { 'Content-Type': 'multipart/form-data' },
      timeout: 40000,
    })
  },
}
