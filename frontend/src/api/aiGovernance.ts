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
  ReviewQueuePageVO,
  ReviewLearningVO,
  ReviewReplay,
} from '@/types'

const count = (n: number) => Number.isSafeInteger(n) && n >= 0

function validReplay(stats: ReviewReplay, candidate: boolean) {
  if (!stats || !count(stats.samples) || !count(stats.misses) || stats.misses > stats.samples) return false
  const { alerts, captured } = stats
  return candidate
    ? alerts != null && captured != null && count(alerts) && count(captured) &&
      captured <= stats.misses && captured <= alerts && alerts <= stats.samples
    : alerts == null && captured == null
}

// A partial response must surface as a failed read, never as an empty or inflated report.
function validateLearning(data: ReviewLearningVO) {
  const message = '复核反馈统计不完整，请重新计算'
  if (!data || ![data.scanned, data.excluded, data.duplicates].every(count) ||
      typeof data.limited !== 'boolean' || !Array.isArray(data.groups) ||
      !data.exclusions || typeof data.exclusions !== 'object' || Array.isArray(data.exclusions)) throw new Error(message)
  const reasons = Object.values(data.exclusions)
  if (!reasons.every(count) || reasons.reduce((sum, n) => sum + n, 0) !== data.excluded) throw new Error(message)
  let total = data.duplicates + data.excluded
  const versions = new Set<string>()
  for (const group of data.groups) {
    if (!group || typeof group.version !== 'string' || !/^sha256:[0-9a-f]{64}$/.test(group.version) ||
        versions.has(group.version) || !group.usable ||
        ![group.usable, group.raisedToHigh, group.alreadyFlagged, group.unflagged, group.missed].every(count) ||
        group.raisedToHigh !== group.alreadyFlagged + group.missed || group.missed > group.unflagged ||
        group.alreadyFlagged + group.unflagged > group.usable ||
        (group.candidate != null && !(Number.isFinite(group.candidate) && group.candidate > 0 && group.candidate <= 1)) ||
        !validReplay(group.training, group.candidate != null) || !validReplay(group.validation, group.candidate != null) ||
        group.training.samples + group.validation.samples > group.unflagged ||
        group.training.misses + group.validation.misses > group.missed) throw new Error(message)
    versions.add(group.version)
    total += group.usable
  }
  if (total !== data.scanned) throw new Error(message)
  return data
}

export const aiGovernanceApi = {
  async getReviewLearning(signal: AbortSignal) {
    const report = await request.get<ReviewLearningVO>('/ai-governance/review-learning', { signal })
    return validateLearning(report)
  },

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

  async getReviewQueuePage(params?: {
    page?: number
    size?: number
    dataDomain?: string
    stallId?: number
    reviewStatus?: string
    keyword?: string
  }, signal?: AbortSignal) {
    const result = await request.get<ReviewQueuePageVO & { current?: number }>('/ai-governance/review-queue-page', {
      params, signal,
    })
    // Older imports used MyBatis's "current" field without "pages". Keep the server's total.
    const page = result?.page ?? result?.current
    const message = '复核队列不完整，请重新加载'
    if (!result || !Array.isArray(result.records) || !page || !result.size ||
        ![result.total, page, result.size].every(count)) throw new Error(message)
    const pages = Math.ceil(result.total / result.size)
    const ids = result.records.map(row => row?.inspectionId)
    if ((result.pages != null && result.pages !== pages) || page > Math.max(1, pages) ||
        ids.length !== Math.min(result.size, result.total - (page - 1) * result.size) ||
        ids.some(id => !count(id) || id === 0) || new Set(ids).size !== ids.length) throw new Error(message)
    return { ...result, page, pages }
  },

  submitReviewFeedback(dto: AiReviewSubmitDTO) {
    return request.post<AiReviewFeedback>('/ai-governance/review-feedback', dto)
  },
}
