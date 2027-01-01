import type {
  InspectionRiskLevel,
  PersonalWarningLevel,
  RectificationStatus,
  RuleHazardLevel,
} from './common'
import type {
  DishIngredientRelation,
  FoodAdditiveStandard,
  FoodDish,
  FoodHazardControlGuide,
  FoodIngredient,
  User,
} from './models'

export interface RegisterVO extends Pick<User, 'id' | 'username' | 'role'> {
  recoveryCode?: string
}

export interface LoginVO {
  token: string
  user: User
}

export interface TokenAttentionVO {
  token: string
  zhHint: string
  weight: number
}

export interface GrowthCurvePointVO {
  hour: number
  deltaLogCfu: number
  logCfu: number
}

export interface MicrobialKineticsVO {
  targetPathogen?: string
  targetPathogenZh?: string
  scenarioLabel?: string
  kineticBasis?: string
  envTempC?: number
  storageHours?: number
  matrixPh?: number
  matrixAw?: number
  muMaxPerHour?: number
  lagHours?: number | null
  exceededLagPhase?: boolean
  deltaLogCfu?: number
  initialLogCfu?: number
  predictedLogCfu?: number
  alertThresholdDeltaLog?: number
  dangerZoneFlag?: boolean
  riskIntensity?: number
  growthCurve?: GrowthCurvePointVO[]
}

export interface InspectionAdvice {
  chinese?: {
    version: string
    digest: string
    problem: number
    priority: number
    originalChinese: boolean
    context?: 'NEGATION' | 'DISPOSITION' | 'MIXED' | null
    exposure?: { policy: string, active?: string[], denied?: string[], contained?: string[], unresolved?: string[] } | null
    correction?: { version: string, digest: string, support: number, topics: string[] } | null
  } | null
  highRisk?: {
    policy: string
    ftHigh: number
    treeHigh: number
    floor: number
    topics: string[]
  } | null
  evidenceQuality: 'PRESENT' | 'LIMITED' | 'UNCERTAIN'
  truncated?: boolean | null
  ftLevel?: string | null
  ftConfidence?: number | null
  treeLevel?: string | null
  treeConfidence?: number | null
  ensembleLevel?: string | null
  ensembleConfidence?: number | null
  adjusted?: boolean | null
  margin?: number | null
  marginFloor?: number | null
  calibrationId?: string | null
  temperature?: number | null
  calibratedConfidence?: number | null
}

export interface ReviewReplay {
  samples: number
  misses: number
  alerts?: number | null
  captured?: number | null
}

export interface ReviewLearningVO {
  scanned: number
  excluded: number
  exclusions: Record<string, number>
  duplicates: number
  limited: boolean
  groups: {
    version: string
    usable: number
    raisedToHigh: number
    alreadyFlagged: number
    unflagged: number
    missed: number
    status: 'COLLECTING' | 'NO_CANDIDATE' | 'NEEDS_VALIDATION' | 'NOT_PASSED' | 'READY_FOR_REVIEW'
    candidate?: number | null
    training: ReviewReplay
    validation: ReviewReplay
  }[]
}

export interface MlPredictionResultVO {
  reviewAdvice?: InspectionAdvice | null
  reviewReasons?: string[] | null
  reviewThresholds?: Record<string, number> | null
  reviewConfidenceFloor?: number | null
  predictedLevel: InspectionRiskLevel
  levelDescription?: string | null
  confidence: number | null
  riskScore: number
  classProbabilities?: Record<string, number>
  featureVector?: Record<string, number>
  modelArchitecture?: string | null
  routedDomain?: 'CN' | 'US' | string | null
  featureAttentions?: Record<string, number>
  tokenAttentions?: TokenAttentionVO[]
  predictedAllergens?: Record<string, number>
  novaProcessingLevel?: number | null
  criticalProbability?: number | null
  rawConfidence?: number | null
  calibrationTemperature?: number | null
  uncertaintyEntropy?: number | null
  predictionSet?: string[]
  needsHumanReview?: boolean | null
  allergenCrcCutoff?: number | null
  negatedClaims?: string[]
  microbialKinetics?: MicrobialKineticsVO | null
  externalHazardProb?: number | null
  externalHazardCategory?: string | null
  externalHazardCategoryZh?: string | null
  ensembleAlphaFt?: number | null
  semanticEncoderUsed?: boolean | null
  matchedCcpGuides?: FoodHazardControlGuide[]
}

export interface StallInspectionProfileVO {
  stallId: number
  stallName: string
  canteenName?: string
  dataDomain?: string
  hygieneScore?: number
  safetyGrade?: string
  facilityCategory: string
  baselineRiskTier: number
  prevInspections: number
  prevHighRiskCount: number
  prevAvgRiskScore: number
  prevCriticalRate: number
  daysSinceLast: number
  openOrderCount: number
  activeDishCount: number
  sampleDishes?: Array<{
    id: number
    dishName: string
    category?: string
    storageTemp?: string
  }>
}

export interface StallWorkOrderCreateResultVO {
  deduplicated?: boolean
  inspectionId: number
  stallId: number
  stallName: string
  dishId: number
  dishName: string
  inspectionStatus: RectificationStatus
  mlPredictedLevel: InspectionRiskLevel
  compositeRiskScore: number
  updatedHygieneScore?: number
  updatedSafetyGrade?: string
}

export interface CrossHazardDetailVO {
  ruleName: string
  ingredientAName: string
  ingredientBName: string
  hazardLevel: RuleHazardLevel
  ruleCategory?: string | null
  toxicologyMechanism?: string | null
  symptoms?: string | null
  preventiveMeasure?: string | null
  sourceStandard?: string | null
}

export interface DrugConflictMatchVO {
  conflictCode: string
  drugName: string
  drugCategory?: string | null
  matchedFoodLabel: string
  mechanism: string
  severity: 'HIGH' | 'MEDIUM' | 'LOW' | string
  description: string
  recommendation: string
  sourceReference: string
}

export interface DishSafetyReportVO {
  effectiveLevel?: InspectionRiskLevel
  inspectionId?: number | null
  inspectionStatus?: RectificationStatus | null
  deduplicated?: boolean
  dishId: number
  dishName: string
  stallName?: string | null
  ingredientCount: number
  additiveCount: number
  containsRaw: boolean
  crossRuleHitCount: number
  crossHazardDetails: CrossHazardDetailVO[]
  matchedHazardGuides?: FoodHazardControlGuide[]
  mlPrediction?: MlPredictionResultVO | null
  overallSuggestion?: string | null
}

export interface MealNutritionSummaryVO {
  dishCount: number
  basis: string
  portionGrams: Record<number, number>
  totalKcal: number | null
  totalProteinG: number | null
  totalFatG: number | null
  totalSodiumMg: number | null
  totalSugarG: number | null
  sodiumNrvPercent: number | null
  nutritionAlerts?: string[]
}

export interface PersonalWarningResultVO {
  requestedDishCount: number
  checkedDishCount: number
  reviewReasons: string[]
  historySaved: boolean
  userId: number
  userName?: string | null
  profileLabel?: string | null
  warningLevel: PersonalWarningLevel
  warningBadge?: string | null
  matchedAllergens?: string[]
  matchedChronicRisks?: string[]
  crossDishHazards?: CrossHazardDetailVO[]
  matchedDrugConflicts?: DrugConflictMatchVO[]
  medicalDisclaimer?: string | null
  healthAdviceList?: string[]
  mealNutritionSummary?: MealNutritionSummaryVO | null
  mlEvaluation?: MlPredictionResultVO | null
}

export interface EpochMetricVO {
  epoch: number
  trainLoss: number
  valLoss: number
  valAccuracy: number
  valF1: number
}

export interface ModelBenchmarkVO {
  modelName: string
  datasetDomain: string
  accuracy: number
  macroF1: number
  rocAuc: number
  latencyMs: number
}

export interface CrossCityMetricStage {
  accuracy: number
  macroF1: number
  rocAuc: number
}

export interface CrossCityGeneralizationEntry {
  trainCity?: string
  testCity?: string
  train_city?: string
  test_city?: string
  accuracy?: number
  macroF1?: number
  macro_f1?: number
  rocAuc?: number
  roc_auc?: number
  testSamples?: number
  test_samples?: number
  zeroShot?: CrossCityMetricStage
  quantileCoralAligned?: CrossCityMetricStage
  fewShotCalibrated?: CrossCityMetricStage
  zero_shot?: CrossCityMetricStage
  quantile_coral_aligned?: CrossCityMetricStage
  few_shot_calibrated?: CrossCityMetricStage
}

export interface DomainBreakdownMetrics {
  samples: number
  accuracy: number
  macroF1?: number
  macro_f1?: number
  rocAuc?: number
  roc_auc?: number
}

export interface ReliabilityBinVO {
  binIndex: number
  binLower: number
  binUpper: number
  count: number
  avgConfidence: number
  avgAccuracy: number | null
  gap: number
}

export interface CalibrationBenchmarkRow {
  method: string
  accuracy: number
  ece: number
  mce: number
  nll: number
  brier: number
}

export interface CalibrationReportVO {
  optimalTemperature: number
  testBenchmark?: CalibrationBenchmarkRow[]
  reliabilityDiagram?: {
    beforeBins?: ReliabilityBinVO[]
    afterBins?: ReliabilityBinVO[]
    eceBefore: number
    eceAfter: number
    mceBefore: number
    mceAfter: number
    nllBefore: number
    nllAfter: number
    brierBefore: number
    brierAfter: number
  }
}

export interface ConformalAlphaSweepRow {
  alpha: number
  targetCoverage: number
  empiricalCoverage: number
  avgSetSize: number
  deferralRate: number
}

export interface ConformalReportVO {
  targetCoverage: number
  alpha: number
  scoreMethod?: string
  qHatMarginal?: number
  qHatPerClass?: number[]
  marginalEmpiricalCoverage: number
  classConditionalEmpiricalCoverage: number
  apsClassConditionalCoverage?: number
  highHazardCoverage?: number | null
  avgSetSize: number
  apsAvgSetSize?: number
  deferralRate: number
  setSizeHistogram?: Record<string, number>
  perClassCoverage?: Record<
    string,
    {
      marginalCov: number
      classConditionalCov: number
      apsClassConditionalCov?: number
      avgSetSize: number
      support: number
    }
  >
  alphaSweep?: ConformalAlphaSweepRow[]
}

export interface AllergenCrcReportVO {
  targetFnr: number
  lambdaHat?: number
  probCutoff: number
  calEmpiricalFnr?: number
  testEmpiricalFnr: number
  testAllergenRecall: number
  testAvgPredictedAllergens?: number
}

export interface ExplainabilityValidationVO {
  method?: string
  sampleCount?: number
  spearmanRho: number
  spearmanPValue?: number
  pearsonR: number
  permutationImportances?: Record<string, number>
}

export interface SemEvalHierarchicalVO {
  metricCitation?: string
  severityMacroF1: number
  conditionalAttributionMacroF1: number
  hierarchicalScore: number
}

export interface NegationStressTestVO {
  domainCode?: string
  suiteSize: number
  naiveKeywordBaseline: {
    exactMatchAccuracy: number
    falsePositivesCount: number
  }
  contextEngineUpgraded: {
    exactMatchAccuracy: number
    falsePositivesCount: number
    falsePositiveReductionPct: number
  }
}

export interface AblationVariantRow {
  variant: string
  valAccuracy: number
  valMacroF1: number
  valEce: number
  valNll: number
}

export interface AblationStudiesVO {
  preprocessingComparison?: AblationVariantRow[]
  multitaskComparison?: AblationVariantRow[]
}

export interface DomainModelReport {
  domainCode: string
  modelName?: string | null
  datasetSource?: string | null
  trainSamples?: number
  valSamples?: number
  testSamples?: number | null
  accuracy?: number | null
  macroF1?: number | null
  rocAuc?: number | null
  confusionMatrix?: number[][]
  trainingHistory?: EpochMetricVO[]
  benchmarkComparisons?: ModelBenchmarkVO[]
  featureImportances?: Record<string, number>
  auxTasks?: Record<string, number | string>
  calibration?: CalibrationReportVO | null
  conformal?: ConformalReportVO | null
  allergenCrc?: AllergenCrcReportVO | null
  explainabilityValidation?: ExplainabilityValidationVO | null
  semevalHierarchical?: SemEvalHierarchicalVO | null
  negationStressTest?: NegationStressTestVO | null
  ablationStudies?: AblationStudiesVO | null
  semanticEncoder?: {
    backbone?: string
    embeddingDim?: number
    meanClsToSemanticAttnWeight?: number
    xgbSvdComponents?: number
  } | null
  ensembleFusion?: {
    modelName?: string
    alphaFt?: number
    alphaXgb?: number
    accuracy?: number
    macroF1?: number
    rocAuc?: number
    ece?: number
    gainVsFtAcc?: number
    gainVsXgbAcc?: number
  } | null
}

export interface ModelMetricsVO {
  modelName?: string | null
  version?: string | null
  framework?: string | null
  accuracy?: number | null
  macroF1?: number | null
  rocAuc?: number | null
  nEstimators?: number | null
  datasetSource?: string | null
  featureImportances?: Record<string, number>
  confusionMatrix?: number[][]
  trainingHistory?: EpochMetricVO[]
  benchmarkComparisons?: ModelBenchmarkVO[]
  auxTasks?: Record<string, number | string>
  crossCityGeneralization?: Record<string, CrossCityGeneralizationEntry>
  domainBreakdown?: Record<string, DomainBreakdownMetrics>
  domainModels?: Record<string, DomainModelReport>
  calibration?: CalibrationReportVO | null
  conformal?: ConformalReportVO | null
  allergenCrc?: AllergenCrcReportVO | null
  explainabilityValidation?: ExplainabilityValidationVO | null
  semevalHierarchical?: SemEvalHierarchicalVO | null
  negationStressTest?: NegationStressTestVO | null
  ablationStudies?: AblationStudiesVO | null
  inspectionCalibration?: CalibrationReportVO | null
  inspectionConformal?: ConformalReportVO | null
  semanticEncoder?: DomainModelReport['semanticEncoder']
  ensembleFusion?: DomainModelReport['ensembleFusion']
  inspectionBaselineAccuracy?: number | null
  inspectionTestSamples?: number | null
  inspectionEnsembleFusion?: DomainModelReport['ensembleFusion']
  ocrKvMetrics?: Record<string, unknown> | null
  externalAudit?: {
    baseline?: Record<string, unknown>
    upgraded?: Record<string, unknown>
  } | null
}

export interface PageResultVO<T> {
  records: T[]
  total: number
  page: number
  size: number
  pages: number
}

export interface ExtractedNutritionVO {
  parseMethod?: string
  nutritionBasis?: string
  servingSizeRaw?: string
  energyKcal100g?: number | null
  energyKj100g?: number | null
  fat100g?: number | null
  saturatedFat100g?: number | null
  carbohydrates100g?: number | null
  sugars100g?: number | null
  proteins100g?: number | null
  sodium100g?: number | null
  sodiumMg100g?: number | null
  salt100g?: number | null
  fieldsMatched?: string[]
  nrvPercent?: Record<string, number>
  kvEvidence?: Array<{ field: string; value: number; unit: string; line: string }>
}

export interface OcrPersonalHealthCheckVO {
  hasProfile: boolean
  verdict: 'SAFE' | 'CAUTION' | 'AVOID' | 'NO_PROFILE' | 'NO_RISK_ITEMS' | string
  summary: string
  matchedUserAllergens?: string[]
  matchedMayContainAllergens?: string[]
  matchedUserChronicRisks?: string[]
  matchedUserDrugConflicts?: DrugConflictMatchVO[]
  medicalDisclaimer?: string | null
}

export interface PackageVision {
  version: string
  view: 'front' | 'label'
  category?: string | null
  review: boolean
  markers: { kind: 'ingredients' | 'nutrition' | 'warning' | 'zoom', source: 'ocr' | 'visual', x: number, y: number }[]
  guidance: string[]
}

export interface OcrScanResultVO {
  packageVision?: PackageVision | null
  hasIngredientList?: boolean
  imageUrl?: string | null
  ocrLines: string[]
  extractedText: string
  detectedIngredients: string[]
  highConcernAdditives: string[]
  matchedAllergenHints: string[]
  negatedClaims?: string[]
  negatedAllergens?: string[]
  negatedAdditives?: string[]
  mayContainAllergens?: string[]
  mayContainClaims?: string[]
  presentIllegalSubstances?: string[]
  extractedNutrition?: ExtractedNutritionVO | null
  matchedAdditiveStandards?: FoodAdditiveStandard[]
  matchedHazardGuides?: FoodHazardControlGuide[]
  personalHealthCheck?: OcrPersonalHealthCheckVO | null
  mlPrediction?: MlPredictionResultVO | null
}

export interface DishDetailJoinItem {
  dishId: number
  dishName: string
  dishCategory?: string | null
  price?: number | null
  cookingMethod?: string | null
  shelfLifeHours?: number | null
  storageTemp?: string | null
  dishStatus?: number | null
  dataDomain?: 'CN' | 'US' | string | null
  energyKcal?: number | null
  proteinG?: number | null
  fatG?: number | null
  sodiumMg?: number | null
  sugarG?: number | null
  stallId: number
  stallName?: string | null
  stallDomain?: 'CN' | 'US' | string | null
  canteenName?: string | null
  managerName?: string | null
  contactPhone?: string | null
  hygieneScore?: number | null
  safetyGrade?: string | null
  relationId?: number | null
  ingredientId?: number | null
  ingredientName?: string | null
  ingredientCategory?: string | null
  ingredientProportion?: string | null
  dosageMg?: number | null
  isRaw?: number | null
  hazardLevel?: number | null
  purineLevel?: string | null
  glycemicIndex?: string | null
  commonAllergen?: number | null
  allergenCode?: string | null
  clinicalTags?: string | null
  additiveENumber?: string | null
  ingredientDescription?: string | null
}

export interface DishSingleDetailVO {
  dish: FoodDish
  relations: DishIngredientRelation[]
  ingredients: FoodIngredient[]
}

export interface InspectionDetailJoinItem {
  inspectionSource?: string | null
  inspectionId: number
  dishId: number
  dishName?: string | null
  dishCategory?: string | null
  dishPrice?: number | null
  cookingMethod?: string | null
  storageTemp?: string | null
  shelfLifeHours?: number | null
  dataDomain?: 'CN' | 'US' | string | null
  stallId: number
  stallName?: string | null
  stallDomain?: 'CN' | 'US' | string | null
  canteenName?: string | null
  hygieneScore?: number | null
  safetyGrade?: string | null
  compositeRiskScore?: number | null
  mlPredictedLevel?: InspectionRiskLevel | null
  mlConfidence?: number | null
  inspectionStatus: RectificationStatus
  createTime?: string | null
}

export interface DlHealthStatus {
  status: string
  device?: string
  cudaAvailable?: boolean
  gpuName?: string
  foodModelLoaded?: boolean
  usFoodModelLoaded?: boolean
  cnFoodModelLoaded?: boolean
  inspectionModelLoaded?: boolean
  forceRuleFallback?: boolean
  baseUrl?: string
  reason?: string
}

export interface OverviewStatsVO {
  demoExcluded?: boolean
  demoInspectionCount?: number
  reviewRequiredCount?: number
  dataDomain?: string
  totalStalls: number
  excellentStalls: number
  totalDishes: number
  totalInspections: number
  pendingInspections: number
  submittedCount?: number
  rejectedCount?: number
  rectifiedCount: number
  dismissedCount: number
  levelDistribution: Record<string, number>
  recentPending: InspectionDetailJoinItem[]
  domainCounts?: {
    cnStalls: number
    usStalls: number
    cnDishes: number
    usDishes: number
    cnInspections: number
    usInspections: number
  }
}

export interface FileUploadResult {
  url: string
  filename: string
}

export interface TopRiskIngredientItem {
  ingredientId: number
  ingredientName: string
  category: string
  hazardLevel: number
  commonAllergen: number
  purineLevel?: string
  additiveENumber?: string | null
  dishCount: number
  rawUsageCount: number
}

export interface StallRiskRankItem {
  stallId: number
  stallName: string
  canteenName: string
  dataDomain?: string
  hygieneScore?: number
  safetyGrade?: string
  totalInspections: number
  highHazardCount: number
  mediumRiskCount: number
  openOrderCount: number
  rectifiedCount: number
  avgRiskScore: number
}

export interface AiBusinessAnalyticsVO {
  dataDomain: string
  demoInspections?: {
    source: 'DEMO'
    levelDistribution: Record<string, number>
    rectificationFunnel: AiBusinessAnalyticsVO['rectificationFunnel']
    priorityRows: InspectionDetailJoinItem[]
    stallRiskRanking: StallRiskRankItem[]
  }
  activePolicy: import('./models').AiPolicyConfig
  topRiskIngredients: TopRiskIngredientItem[]
  stallRiskRanking: StallRiskRankItem[]
  rectificationFunnel: {
    reviewRequiredCount?: number
    totalInspections: number
    pendingCount: number
    submittedCount: number
    rejectedCount: number
    rectifiedCount: number
    dismissedCount: number
    closureRate?: number | null
  }
  feedbackStats: {
    totalReviewed: number
    accurateCount: number
    falsePositiveCount: number
    falseNegativeCount: number
    acceptanceRate?: number | null
    modelReviewedCount: number
    modelAgreementCount: number
    ruleReviewedCount: number
    unverifiedReviewedCount: number
    modelAgreementRate?: number | null
    uncertainQueueCount: number
  }
  clinicalTagExposure?: {
    activeDishes?: number
    ingredientCount?: number
    guideCount?: number
    highSodiumDishes?: number
    highPurineDishes?: number
    alcoholDishes?: number
    highPotassiumDishes?: number
    highSugarDishes?: number
    vitaminKDishes?: number
    ccpHazardDishes?: number
    gbAllergenDishes?: number
  }
  stallCcpExposure?: Array<{
    stallId: number
    stallName: string
    dataDomain?: string
    hygieneScore?: number
    safetyGrade?: string
    toxinDishes: number
    coldChainDishes: number
    amineBongkrekDishes: number
    alcoholDrugDishes: number
    totalActiveDishes: number
  }>
}

export interface BatchRiskScanItemVO {
  effectiveLevel?: InspectionRiskLevel
  dishId: number
  dishName: string
  category?: string
  storageTemp?: string
  dataDomain?: string
  stallId: number
  stallName: string
  canteenName?: string
  predictedLevel: InspectionRiskLevel
  riskScore: number
  confidence: number | null
  needsHumanReview: boolean
  deltaLogCfu?: number | null
  dangerZoneFlag?: boolean | null
  crossRuleCount: number
  workOrderCreated: boolean
  workOrderError?: string
  inspectionStatus?: RectificationStatus
  deduplicated?: boolean
  inspectionId?: number | null
}

export interface BatchRiskScanResultVO {
  reviewRequiredRecords: number
  failedWorkOrders: number
  scannedCount: number
  highHazardCount: number
  mediumRiskCount: number
  safeOrLowCount: number
  needsReviewCount: number
  createdWorkOrders: number
  envTemp: number
  storageHours: number
  appliedPolicyMode: string
  items: BatchRiskScanItemVO[]
}

export interface ReviewQueuePageVO extends PageResultVO<AiReviewQueueItemVO> {
  // v2.4.x 后端只有分页列表，未升级时不回退到全站统计。
  summary?: AiBusinessAnalyticsVO['feedbackStats'] & {
    scopeTotal: number
    reviewRequiredCount: number
  }
}

export interface AiReviewQueueItemVO {
  inspectionSource?: string | null
  inspectionId: number
  dishId: number
  dishName: string
  dishCategory?: string
  storageTemp?: string
  dataDomain?: string
  stallId: number
  stallName: string
  canteenName?: string
  hygieneScore?: number
  safetyGrade?: string
  compositeRiskScore: number
  mlPredictedLevel?: InspectionRiskLevel | null
  mlConfidence?: number | null
  inspectionStatus: RectificationStatus
  createTime?: string
  humanVerdict?: 'ACCURATE' | 'FALSE_POSITIVE' | 'FALSE_NEGATIVE' | null
  correctedLevel?: InspectionRiskLevel | null
  reviewedTime?: string | null
}

interface ReviewDecision {
  verdict: string
  correctedLevel?: string | null
  note?: string | null
}

export interface InspectionEvidenceVO {
  inspectionId: number
  reviewVersion?: string | null
  decision?: {
    schemaVersion: number
    modelVersion?: string | null
    routedDomain?: string | null
    policy: {
      mode?: string | null
      reviewConfidenceFloor?: number | null
      pendingOrderThreshold?: number | null
      autoBulletinThreshold?: number | null
      autoBulletinEnabled?: boolean | null
      forceRuleFallback?: boolean | null
    }
    reviewReasons: string[]
    initialStatus?: string | null
    reviewAdvice?: InspectionAdvice | null
    orderReason?: string | null
    predictionSet: string[]
    classProbabilities: Record<string, number>
    reviewThresholds: Record<string, number>
    uncertaintyEntropy?: number | null
    criticalProbability?: number | null
    units: Record<string, string>
  } | null
  source: 'ON_SITE' | 'DISH' | 'BATCH' | 'LEGACY'
  createdAt?: string | null
  stallName?: string | null
  dishName?: string | null
  status: string
  effectiveLevel?: string | null
  workOrderRemark?: string | null
  observation: {
    recipeInput?: {
      category?: string | null
      context?: string | null
      ingredients: string[]
      containsRaw?: boolean | null
    } | null
    description?: string | null
    storageTemp?: string | null
    envTemp?: number | null
    storageHours?: number | null
  }
  original: {
    level?: string | null
    basis?: 'EVIDENCE' | 'REPORT' | 'FEEDBACK' | 'LEDGER' | null
    model?: string | null
    riskScore?: number | null
    confidence?: number | null
    ruleFallback?: boolean | null
    reviewRequired?: boolean | null
  }
  rulesRecorded: boolean
  rules: {
    name: string
    category?: string | null
    hazardLevel?: string | null
    ingredientA?: string | null
    ingredientB?: string | null
    standard?: string | null
    prevention?: string | null
    guideCodes: string[]
  }[]
  reviews: (ReviewDecision & {
    reviewId?: number | null
    reviewedAt: string
    reviewer?: string | null
    synced: boolean
    previousStatus: string
    resultingStatus: string
  })[]
  legacyFeedback?: (ReviewDecision & { recordedAt?: string | null }) | null
  debits?: { risk: number; rejection: number } | null
  serving?: {
    runId: number
    scene: string
    meal: string
    pot: string
    startsAt: string
    complete: boolean
    lots: { lotId: number; code: string; ingredient: string; quantity: number; unit: string }[]
  } | null
  warnings: string[]
}

export interface SearchSuggestionVO {
  id?: number
  entityType: 'DISH' | 'INGREDIENT' | 'STALL' | 'ADDITIVE' | 'DRUG' | 'GUIDE' | 'RULE' | string
  label: string
  subLabel?: string
  matchTag?: string
  fillValue: string
  extraBadge?: string
  dataDomain?: string
}

export interface DishValidationChecklistItem {
  key: string
  label: string
  passed: boolean
  detail: string
}

export interface DishValidationResultVO {
  valid: boolean
  hardErrors: string[]
  softWarnings: string[]
  completenessScore: number
  checklist: DishValidationChecklistItem[]
  estimatedNutrition: {
    energyKcal?: number
    proteinG?: number
    fatG?: number
    sodiumMg?: number
    sugarG?: number
    autoEstimated?: boolean
  }
  matchedAllergens: string[]
  matchedClinicalTags: string[]
  matchedCcpGuides: FoodHazardControlGuide[]
  targetStatusOnSave: number
  targetStatusLabel: string
}

export interface OcrMatchedIngredientItem {
  inputName: string
  ingredientId: number
  ingredientName: string
  category?: string
  additiveENumber?: string | null
  commonAllergen?: number
  clinicalTags?: string | null
  proportion: string
  dosageMg: number
  isRaw: number
  matchReason: string
}

export interface OcrIngredientMatchResultVO {
  mayContainClaims?: string[]
  matchedCount: number
  unmatchedCount: number
  matched: OcrMatchedIngredientItem[]
  unmatched: string[]
  suggestedDishName: string
  suggestedCategory: string
  suggestedCookingMethod: string
  suggestedStorageTemp: string
  suggestedShelfLifeHours: number
  extractedNutrition: {
    energyKcal?: number
    proteinG?: number
    fatG?: number
    sodiumMg?: number
    sugarG?: number
  }
}

export interface CsvDishImportRowVO {
  rowNumber: number
  dishName: string
  stallId?: number | null
  stallName?: string
  dataDomain?: string
  category?: string
  cookingMethod?: string
  storageTemp?: string
  price?: number
  resolvedIngredients: Array<{
    ingredientId: number
    name: string
    isRaw: number
    inputName: string
  }>
  unmatchedIngredients: string[]
  valid: boolean
  hardErrors: string[]
  softWarnings: string[]
  completenessScore: number
  estimatedNutrition?: {
    energyKcal?: number
    proteinG?: number
    fatG?: number
    sodiumMg?: number
    sugarG?: number
  }
  dto?: import('./dto').DishCreateDTO | null
}

export interface CsvDishImportPreviewVO {
  totalRows: number
  validRows: number
  invalidRows: number
  warningRows: number
  targetStatusOnSave: number
  targetStatusLabel: string
  rows: CsvDishImportRowVO[]
}

export interface CsvDishImportCommitResultVO {
  totalRequested: number
  successCount: number
  failedCount: number
  targetStatusOnSave: number
  createdDishes: FoodDish[]
  errors: Array<{
    index: number
    dishName: string
    reason: string
  }>
}
