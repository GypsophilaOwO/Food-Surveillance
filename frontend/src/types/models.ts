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
  currentMedications?: string | null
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
  energyKcal?: number | null
  proteinG?: number | null
  fatG?: number | null
  sodiumMg?: number | null
  sugarG?: number | null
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
  allergenCode?: string | null
  clinicalTags?: string | null
  additiveENumber?: string | null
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
  energyKcal?: number | null
  proteinG?: number | null
  fatG?: number | null
  sodiumMg?: number | null
  sugarG?: number | null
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
  ingredientAName?: string | null
  ingredientBName?: string | null
  hazardLevel: RuleHazardLevel
  ruleCategory?: string | null
  toxicologyMechanism?: string | null
  symptoms?: string | null
  preventiveMeasure?: string | null
  sourceStandard?: string | null
}

export interface FoodAdditiveStandard {
  id: number
  cnName: string
  enName?: string | null
  cnsCode?: string | null
  insCode?: string | null
  eNumber?: string | null
  casNumber?: string | null
  functionalClass: string
  riskLevel: 'A' | 'B' | 'C' | string
  efsaOverexposure: 'high' | 'moderate' | 'no' | 'unknown' | string
  efsaAdi?: string | null
  gb2760ScopeCount: number
  gb2760MaxSummary?: string | null
  healthWarnings?: string | null
  dataSources: string
}

export interface DrugFoodConflict {
  id: number
  conflictCode: string
  drugName: string
  drugCategory?: string | null
  foodKeywords: string
  mechanism: string
  severity: 'HIGH' | 'MEDIUM' | 'LOW' | string
  description: string
  recommendation: string
  sourceReference: string
}

export interface FoodHazardControlGuide {
  id: number
  hazardCode: string
  title: string
  hazardCategory: string
  riskAgent: string
  triggerKeywords: string
  severity: 'CRITICAL' | 'HIGH' | 'MEDIUM' | string
  triggerCondition: string
  clinicalSymptoms: string
  ccpControlMeasure: string
  hiddenCarriers?: string | null
  sourceStandard: string
}

export interface DrugCatalogCategoryVO {
  category: string
  drugs: string[]
}

export interface KnowledgeSummaryVO {
  crossRuleCount: number
  additiveCount: number
  efsaAdiCount: number
  highExposureCount: number
  drugConflictCount: number
  hazardGuideCount?: number
  sources: string[]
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
  matchedDrugConflicts?: string | null
  healthAdvice?: string | null
  createTime?: string | null
}

export interface UserHealthMember {
  id?: number
  ownerUserId?: number
  memberName: string
  relation: string
  allergens?: string | null
  chronicConditions?: string | null
  metabolicTraits?: string | null
  currentMedications?: string | null
  dietaryPreference?: string | null
  emergencyContact?: string | null
  emergencyPhone?: string | null
  updateTime?: string | null
}

export interface AdminUserProfileSummary {
  id: number
  username: string
  realName?: string | null
  role: string
  hasProfile: boolean
  allergens?: string | null
  chronicConditions?: string | null
  currentMedications?: string | null
  memberCount: number
}

export interface DiseaseCatalogVO {
  quickPresets: string[]
  traitPresets: string[]
  categories?: Array<{
    code: string
    name: string
    diseases: Array<{ id?: string; name: string; icd10?: string; note?: string; common?: boolean }>
  }>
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
