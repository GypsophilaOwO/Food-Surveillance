import { request } from './client'
import type {
  DishCheckDTO,
  DishSafetyReportVO,
  DlHealthStatus,
  HazardInspectionLog,
  InspectionDetailJoinItem,
  MlPredictionResultVO,
  ModelMetricsVO,
  PageResultVO,
  RectificationDTO,
  StallInspectionCheckDTO,
  StallInspectionProfileVO,
  StallInspectionWorkOrderDTO,
  StallWorkOrderCreateResultVO,
} from '@/types'

export interface InspectionDetailQuery {
  stallId?: number
  status?: string
  level?: string
  keyword?: string
  dataDomain?: string
}

export const mlInspectionApi = {
  run: (dto: DishCheckDTO) => request.post<DishSafetyReportVO>('/ml-inspection/run', dto),
  getModelMetrics: () => request.get<ModelMetricsVO>('/ml-inspection/model-metrics'),
  getDlHealth: (signal?: AbortSignal) => request.get<DlHealthStatus>('/ml-inspection/dl-health', { silentError: true, signal }),
  getOverviewStats: (dataDomain?: string, signal?: AbortSignal, silentError = false) =>
    request.get<import('@/types').OverviewStatsVO>('/ml-inspection/overview-stats', {
      signal, silentError,
      params: dataDomain ? { dataDomain } : undefined,
    }),
  evaluateStall: (dto: StallInspectionCheckDTO, signal?: AbortSignal) =>
    request.post<MlPredictionResultVO>('/ml-inspection/evaluate-stall', dto, {signal}),
  getStallProfile: (stallId: number) =>
    request.get<StallInspectionProfileVO>(`/ml-inspection/stall-profile/${stallId}`),
  createFromEvaluation: (dto: StallInspectionWorkOrderDTO) =>
    request.post<StallWorkOrderCreateResultVO>('/ml-inspection/create-from-evaluation', dto),
  getPendingList: () => request.get<HazardInspectionLog[]>('/ml-inspection/pending-list'),
  listDetails: (params?: InspectionDetailQuery) =>
    request.get<InspectionDetailJoinItem[]>('/ml-inspection/detail-list', { params }),
  pageDetails: (params?: InspectionDetailQuery & {
    page?: number; size?: number; demo?: boolean; inspectionId?: string
  }, signal?: AbortSignal, silentError = false) =>
    request.get<PageResultVO<InspectionDetailJoinItem>>('/ml-inspection/detail-page', { params, signal, silentError }),
  rectify: (dto: RectificationDTO) => request.post<boolean>('/ml-inspection/rectify', dto),
}
