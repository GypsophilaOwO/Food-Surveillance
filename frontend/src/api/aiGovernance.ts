import { request } from './client'
import type {
  AiBusinessAnalyticsVO,
  AiPolicyConfig,
  AiPolicyUpdateDTO,
  AiReviewFeedback,
  AiReviewQueueItemVO,
  AiReviewSubmitDTO,
  BatchRiskScanDTO,
  BatchRiskScanResultVO,
  InspectionEvidenceVO,
  PageResultVO,
} from '@/types'

export const aiGovernanceApi = {
  getInspectionEvidence(id: number, signal: AbortSignal) {
    return request.get<InspectionEvidenceVO>(`/ai-governance/inspections/${id}/evidence`, { signal })
  },

  getPolicy() {
    return request.get<AiPolicyConfig>('/ai-governance/policy')
  },

  updatePolicy(dto: AiPolicyUpdateDTO) {
    return request.post<AiPolicyConfig>('/ai-governance/policy', dto)
  },

  getAnalytics(dataDomain?: string, signal?: AbortSignal) {
    return request.get<AiBusinessAnalyticsVO>('/ai-governance/analytics', {
      signal,
      params: dataDomain ? { dataDomain } : undefined,
    })
  },

  runBatchScan(dto: BatchRiskScanDTO) {
    return request.post<BatchRiskScanResultVO>('/ai-governance/batch-scan', dto, {
      timeout: 60000,
    })
  },

  getReviewQueue(params?: { dataDomain?: string; stallId?: number; limit?: number }) {
    return request.get<AiReviewQueueItemVO[]>('/ai-governance/review-queue', { params })
  },

  getReviewQueuePage(params?: {
    page?: number
    size?: number
    dataDomain?: string
    stallId?: number
    reviewStatus?: string
    keyword?: string
  }, signal?: AbortSignal) {
    return request.get<PageResultVO<AiReviewQueueItemVO>>('/ai-governance/review-queue-page', {
      params, signal,
    })
  },

  submitReviewFeedback(dto: AiReviewSubmitDTO) {
    return request.post<AiReviewFeedback>('/ai-governance/review-feedback', dto)
  },
}
