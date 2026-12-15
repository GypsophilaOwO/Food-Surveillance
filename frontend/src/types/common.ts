export interface ApiResult<T = unknown> {
  code: number
  message: string
  data: T
}

export type UserRole = 'ADMIN' | 'STUDENT' | 'TEACHER' | 'STALL_STAFF' | string

export type PersonalWarningLevel = 'GREEN_SAFE' | 'YELLOW_CARE' | 'ORANGE_WARN' | 'RED_DANGER' | string

export type InspectionRiskLevel = 'SAFE' | 'LOW_RISK' | 'MEDIUM_RISK' | 'HIGH_HAZARD' | string

export type RuleHazardLevel = 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL' | string

export type BulletinLevel = 'INFO' | 'WARNING' | 'URGENT' | string

export type RectificationStatus = 'REVIEW_REQUIRED' | 'PENDING' | 'SUBMITTED' | 'RECTIFIED' | 'REJECTED' | 'DISMISSED' | string
