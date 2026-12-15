import { Badge, type BadgeProps } from './badge'

const LEVEL_MAP: Record<
  string,
  { label: string; variant: BadgeProps['variant'] }
> = {
  GREEN_SAFE: { label: '未发现已知冲突', variant: 'safe' },
  YELLOW_CARE: { label: '黄灯留意', variant: 'care' },
  ORANGE_WARN: { label: '橙色警惕', variant: 'warn' },
  RED_DANGER: { label: '红色高危', variant: 'danger' },

  SAFE: { label: '安全 (SAFE)', variant: 'safe' },
  LOW_RISK: { label: '低度关注', variant: 'care' },
  MEDIUM_RISK: { label: '中度隐患', variant: 'warn' },
  HIGH_HAZARD: { label: '高危警报', variant: 'danger' },

  LOW: { label: '低风险', variant: 'safe' },
  MEDIUM: { label: '中等相克', variant: 'care' },
  HIGH: { label: '高度相克', variant: 'warn' },
  CRITICAL: { label: '极危毒理', variant: 'danger' },

  REVIEW_REQUIRED: { label: '待人工核验', variant: 'warn' },
  PENDING: { label: '待整改', variant: 'warn' },
  SUBMITTED: { label: '待监管复核', variant: 'care' },
  RECTIFIED: { label: '复核已整改', variant: 'safe' },
  REJECTED: { label: '复核驳回重改', variant: 'danger' },
  DISMISSED: { label: '已复核安全', variant: 'secondary' },

  INFO: { label: '一般提示', variant: 'outline' },
  WARNING: { label: '安全警示', variant: 'warn' },
  URGENT: { label: '紧急通报', variant: 'danger' },

  A: { label: 'A 级优秀', variant: 'safe' },
  B: { label: 'B 级良好', variant: 'care' },
  C: { label: 'C 级需提升', variant: 'danger' },
}

export function RiskBadge({
  level,
  labelOverride,
  className,
}: {
  level?: string | null
  labelOverride?: string
  className?: string
}) {
  const key = (level || '').toUpperCase()
  const config = LEVEL_MAP[key] ?? { label: level || '未知', variant: 'outline' as const }
  return (
    <Badge variant={config.variant} className={className}>
      {labelOverride ?? config.label}
    </Badge>
  )
}
