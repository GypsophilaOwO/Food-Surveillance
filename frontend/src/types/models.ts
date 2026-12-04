import type {
  BulletinLevel,
  InspectionRiskLevel,
  PersonalWarningLevel,
  RectificationStatus,
  RuleHazardLevel,
  UserRole,
} from './common'

export interface User {
  id: number
  username: string
  password?: string | null
  realName?: string | null
  role: UserRole
  email?: string | null
  phone?: string | null
  department?: string | null
  stallId?: number | null
  createTime?: string | null
  token?: string | null
}

export interface UserHealthProfile {
  id?: number
  userId: number
  allergens?: string | null
  chronicConditions?: string | null
  metabolicTraits?: string | null
  dietaryPreference?: string | null
  emergencyContact?: string | null
  emergencyPhone?: string | null
  updateTime?: string | null
}

export interface CanteenStall {
  id?: number
  canteenName: string
  stallName: string
  managerName?: string | null
  contactPhone?: string | null
  hygieneScore?: number | null
  safetyGrade?: 'A' | 'B' | 'C' | string | null
  status?: number | null
  dataDomain?: 'CN' | 'US' | string | null
  createTime?: string | null
}

export interface FoodIngredient {
  id?: number
  name: string
  category: string
  hazardLevel?: number | null
  purineLevel?: 'LOW' | 'MEDIUM' | 'HIGH' | string | null
  glycemicIndex?: 'LOW' | 'MEDIUM' | 'HIGH' | string | null
  commonAllergen?: number | null
  description?: string | null
}

export interface FoodDish {
  id?: number
  stallId: number
  dishName: string
  category?: string | null
  price?: number | null
  cookingMethod?: string | null
  shelfLifeHours?: number | null
  storageTemp?: string | null
  status?: number | null
  dataDomain?: 'CN' | 'US' | string | null
  createTime?: string | null
}

export interface DishIngredientRelation {
  id?: number
  dishId: number
  ingredientId: number
  proportion?: string | null
  dosageMg?: number | null
  isRaw?: number | null
}

export interface CrossHazardRule {
  id: number
  ruleName: string
  ingredientAId: number
  ingredientBId: number
  hazardLevel: RuleHazardLevel
  toxicologyMechanism?: string | null
  symptoms?: string | null
  preventiveMeasure?: string | null
}

export interface HazardInspectionLog {
  id: number
  dishId: number
  stallId: number
  detectedRules?: string | null
  compositeRiskScore?: number | null
  mlPredictedLevel?: InspectionRiskLevel | null
  mlConfidence?: number | null
  inspectionStatus: RectificationStatus
  rectificationRemark?: string | null
  createTime?: string | null
}

export interface PersonalWarningLog {
  id: number
  userId: number
  dishIds?: string | null
  dishNames?: string | null
  warningLevel: PersonalWarningLevel
  matchedAllergens?: string | null
  matchedCrossHazards?: string | null
  healthAdvice?: string | null
  createTime?: string | null
}

export interface EarlyWarningBulletin {
  id?: number
  title: string
  level: BulletinLevel
  publisher?: string | null
  content: string
  targetStallId?: number | null
  status?: number | null
  createTime?: string | null
}

export interface JobPosition {
  id: number
  title: string
  department?: string | null
  description?: string | null
  requirements?: string | null
  salaryRange?: string | null
  location?: string | null
  createTime?: string | null
}

export type AiPolicyMode = 'CAMPUS_STRICT' | 'BALANCED' | 'RELAXED_PILOT' | 'CUSTOM'

export interface AiPolicyConfig {
  id: number
  policyMode: AiPolicyMode | string
  autoBulletinThreshold: number
  pendingOrderThreshold: number
  reviewConfidenceFloor: number
  autoBulletinEnabled: number
  forceRuleFallback: number
  defaultScanTemp?: number
  defaultScanHours?: number
  updatedBy?: string | null
  updateTime?: string | null
}

export type HumanReviewVerdict = 'ACCURATE' | 'FALSE_POSITIVE' | 'FALSE_NEGATIVE'

export interface AiReviewFeedback {
  id: number
  inspectionId: number
  dishId?: number | null
  stallId?: number | null
  aiPredictedLevel: InspectionRiskLevel
  aiRiskScore?: number | null
  humanVerdict: HumanReviewVerdict
  correctedLevel: InspectionRiskLevel
  reviewNote?: string | null
  reviewerId?: number | null
  reviewerName?: string | null
  createTime?: string | null
}
