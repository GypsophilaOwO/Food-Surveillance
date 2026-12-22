import type { AiReviewQueueItemVO, AiReviewSubmitDTO, InspectionEvidenceVO } from '@/types'
import { RISK_LEVEL_ZH } from './inspectionLabels'

export const reviewLabels = {
  REVIEW_REQUIRED: '待人工核验（未扣分）',
  UNREVIEWED: '尚未复核',
  REVIEWED: '已复核',
  CORRECTED: '已纠偏（误报或漏报）',
  ACCURATE: '与原判一致',
  FALSE_POSITIVE: '原判偏高',
  FALSE_NEGATIVE: '原判偏低',
  SPOT_CHECK: '抽查未提醒的现场单',
} as const

export type ReviewStatus = keyof typeof reviewLabels | ''
export type Verdict = AiReviewSubmitDTO['humanVerdict']
export const grades = ['SAFE', 'LOW_RISK', 'MEDIUM_RISK', 'HIGH_HAZARD'] as const
export type Grade = typeof grades[number]
export type GradedReview = AiReviewQueueItemVO & { mlPredictedLevel: Grade }

export function hasOriginalGrade(item: AiReviewQueueItemVO): item is GradedReview {
  return grades.some(level => level === item.mlPredictedLevel)
}

export function isReviewStatus(value: string): value is ReviewStatus {
  return !value || Object.hasOwn(reviewLabels, value)
}

export function verdictFor(original: Grade, corrected: string): Verdict {
  const change = grades.findIndex(g => g === corrected) - grades.indexOf(original)
  return change === 0 ? 'ACCURATE' : change > 0 ? 'FALSE_NEGATIVE' : 'FALSE_POSITIVE'
}

export function defaultGrade(original: Grade, verdict: Verdict): Grade {
  if (verdict === 'FALSE_POSITIVE' && original !== 'SAFE') return original === 'LOW_RISK' ? 'SAFE' : 'LOW_RISK'
  if (verdict === 'FALSE_NEGATIVE') return 'HIGH_HAZARD'
  return original
}

export function isCurrentEvidence(item: GradedReview, evidence: InspectionEvidenceVO) {
  const last = evidence.reviews.at(-1) ?? evidence.legacyFeedback
  return !!evidence.reviewVersion && item.inspectionId === evidence.inspectionId
    && (last?.verdict ?? null) === (item.humanVerdict ?? null)
    && (last?.correctedLevel ?? null) === (item.correctedLevel ?? null)
    && evidence.original.level === item.mlPredictedLevel
    && evidence.status === item.inspectionStatus
}

export const gradeOptions = [...grades].reverse().map(level => ({ level, label: RISK_LEVEL_ZH[level] }))
