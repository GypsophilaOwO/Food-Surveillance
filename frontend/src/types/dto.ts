export interface LoginDTO {
  username: string
  password: string
}

export interface RegisterDTO {
  username: string
  password: string
  realName?: string
  role?: string
  email?: string
  phone?: string
  department?: string
}

export interface HealthProfileDTO {
  userId: number
  allergens?: string
  chronicConditions?: string
  metabolicTraits?: string
  currentMedications?: string
  dietaryPreference?: string
  emergencyContact?: string
  emergencyPhone?: string
}

export interface HealthMemberDTO {
  id?: number
  ownerUserId?: number
  memberName: string
  relation?: string
  allergens?: string
  chronicConditions?: string
  metabolicTraits?: string
  currentMedications?: string
  dietaryPreference?: string
  emergencyContact?: string
  emergencyPhone?: string
}

export interface PersonalCheckDTO {
  userId: number
  memberId?: number
  dishIds: number[]
  portionGrams?: Record<number, number>
}

export interface DishCheckDTO {
  requestId?: string
  dishId: number
  currentStorageHours?: number
  currentEnvTemp?: number
}

export interface MultiDishCrossCheckDTO {
  dishIds: number[]
}

export interface DishIngredientItemDTO {
  ingredientId: number
  proportion?: string
  dosageMg?: number
  isRaw?: number
}

export interface DishCreateDTO {
  stallId: number
  dishName: string
  category?: string
  price?: number
  cookingMethod?: string
  shelfLifeHours?: number
  storageTemp?: string
  dataDomain?: string
  energyKcal?: number
  proteinG?: number
  fatG?: number
  sodiumMg?: number
  sugarG?: number
  resubmitForAudit?: boolean
  ingredients: DishIngredientItemDTO[]
}

export interface RectificationDTO {
  inspectionId: number
  status: 'SUBMITTED' | 'RECTIFIED' | 'REJECTED' | 'DISMISSED'
  remark: string
}

export interface JobPositionCreateDTO {
  title: string
  department?: string
  description?: string
  requirements?: string
  salaryRange?: string
  location?: string
}

export interface StallInspectionCheckDTO {
  stallId?: number
  dishName?: string
  storageTemp?: string
  facilityCategory?: string
  inspectionCategory?: string
  baselineRiskTier?: number
  prevInspections?: number
  prevHighRiskCount?: number
  prevAvgRiskScore?: number
  prevCriticalRate?: number
  daysSinceLast?: number
  violationText?: string
}

export interface StallInspectionWorkOrderDTO {
  requestId?: string
  evaluation?: StallInspectionCheckDTO
  needsHumanReview?: boolean
  modelArchitecture?: string
  stallId: number
  dishId?: number
  dishName?: string
  storageTemp?: string
  violationText?: string
  predictedLevel?: string
  riskScore?: number
  confidence?: number
  externalHazardCategoryZh?: string
  matchedGuideCodes?: string[]
  forcePending?: boolean
}

export interface AiPolicyUpdateDTO {
  policyMode: string
  autoBulletinThreshold: number
  pendingOrderThreshold: number
  reviewConfidenceFloor: number
  autoBulletinEnabled: number
  forceRuleFallback: number
  defaultScanTemp?: number
  defaultScanHours?: number
}

export interface BatchRiskScanDTO {
  requestId?: string
  dataDomain?: string
  stallId?: number
  envTemp: number
  storageHours: number
  maxDishes?: number
  autoCreateWorkOrders?: boolean
}

export interface AiReviewSubmitDTO {
  requestId?: string
  expectedVersion: string
  inspectionId: number
  humanVerdict: 'ACCURATE' | 'FALSE_POSITIVE' | 'FALSE_NEGATIVE'
  correctedLevel: string
  reviewNote?: string
  syncWorkOrder?: boolean
}
