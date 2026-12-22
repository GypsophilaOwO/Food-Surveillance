export const INSPECTION_STATUS_META: Record<
  string,
  { label: string; variant: 'warn' | 'ai' | 'danger' | 'safe' | 'outline' }
> = {
  REVIEW_REQUIRED: { label: '待人工核验', variant: 'warn' },
  PENDING: { label: '待整改', variant: 'warn' },
  SUBMITTED: { label: '待监管复核', variant: 'ai' },
  REJECTED: { label: '驳回重改', variant: 'danger' },
  RECTIFIED: { label: '已整改销号', variant: 'safe' },
  DISMISSED: { label: '已复核豁免', variant: 'outline' },
}

export const RISK_LEVEL_ZH: Record<string, string> = {
  HIGH_HAZARD: '高危警报',
  MEDIUM_RISK: '中度隐患',
  LOW_RISK: '低度关注',
  SAFE: '安全正常',
}

export const VERDICT_LABELS: Record<string, string> = {
  ACCURATE: '确认原判',
  FALSE_POSITIVE: '原判偏高',
  FALSE_NEGATIVE: '原判偏低',
}

export const MODEL_GRADES: Record<string, string> = { ...RISK_LEVEL_ZH, SAFE: '最低风险档' }
