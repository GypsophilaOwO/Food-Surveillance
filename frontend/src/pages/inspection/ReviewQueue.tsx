import { useState } from 'react'
import { ArrowUpRight, BookOpen, ShieldCheck } from 'lucide-react'
import { Link } from 'react-router-dom'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { DomainTag } from '@/components/ui/domain-switcher'
import { RiskBadge } from '@/components/ui/risk-badge'
import { formatDateTime, formatPercent } from '@/lib/utils'
import type { AiReviewQueueItemVO } from '@/types'
import { InspectionEvidenceDialog } from './InspectionEvidence'
import { ReviewDecisionDialog } from './ReviewDecisionDialog'
import { hasOriginalGrade, type GradedReview } from './reviewModel'
import { INSPECTION_STATUS_META, VERDICT_LABELS } from './inspectionLabels'

type Props = {
  records: AiReviewQueueItemVO[]
  admin: boolean
  openLedger: (item: AiReviewQueueItemVO) => void
  refresh: () => void
}

export function ReviewQueue({ records, admin, openLedger, refresh }: Props) {
  const [detail, setDetail] = useState<number | null>(null)
  const [target, setTarget] = useState<GradedReview | null>(null)
  return <>
    <table aria-label="复核工单" className="block w-full text-left text-xs lg:table">
      <thead className="hidden border-b border-border text-muted-foreground lg:table-header-group">
        <tr>{['巡检工单', '建档原判', '最近人工结论', '处理'].map((heading, i) => (
          <th key={heading} className={i === 3 ? 'py-2 text-right font-medium' : 'py-2 pr-3 font-medium'}>{heading}</th>
        ))}</tr>
      </thead>
      <tbody className="block space-y-3 lg:table-row-group lg:space-y-0 lg:divide-y lg:divide-border">
        {records.map(item => {
          const status = INSPECTION_STATUS_META[item.inspectionStatus]
          const domain = item.dataDomain === 'US' || item.dataDomain === 'CN' ? item.dataDomain : 'ALL'
          return <tr key={item.inspectionId}
            className="grid grid-cols-2 gap-3 rounded-xl border border-border p-3 [overflow-wrap:anywhere] hover:bg-muted/25 lg:table-row lg:rounded-none lg:border-0">
            <td className="col-span-2 lg:max-w-64 lg:py-4 lg:pr-3">
              <div className="flex flex-wrap items-center gap-1.5 font-semibold">
                <span className="font-mono text-muted-foreground">#{item.inspectionId}</span>
                <DomainTag domain={item.dataDomain} />{item.dishName}
              </div>
              <div className="mt-1.5 text-muted-foreground">{item.stallName} · {formatDateTime(item.createTime)}</div>
              <div className="mt-1.5 flex flex-wrap items-center gap-2">
                <Badge variant={status?.variant ?? 'outline'} className="px-1.5 py-0 text-[11px]">{status?.label || '状态未知'}</Badge>
                {item.hygieneScore != null && <span className="text-muted-foreground">档口 {item.hygieneScore} 分{item.safetyGrade && ' · ' + item.safetyGrade + ' 级'}</span>}
              </div>
            </td>
            <td className="min-w-0 lg:py-3 lg:pr-3">
              <div className="mb-1.5 text-muted-foreground lg:hidden">建档原判</div>
              <RiskBadge level={hasOriginalGrade(item) ? item.mlPredictedLevel : null} />
              <div className="mt-1.5 tabular-nums text-muted-foreground">风险分 {item.compositeRiskScore ?? '未记录'}</div>
              <div className="mt-1 tabular-nums text-muted-foreground">
                {item.mlConfidence == null ? '无置信度' : '置信度 ' + formatPercent(item.mlConfidence, 1)}
              </div>
            </td>
            <td className="min-w-0 lg:py-3 lg:pr-3">
              <div className="mb-1.5 text-muted-foreground lg:hidden">最近人工结论</div>
              {item.humanVerdict ? <>
                <div className="flex flex-wrap items-center gap-1.5 font-medium">
                  {VERDICT_LABELS[item.humanVerdict] || '未记录'}
                  {item.correctedLevel && <RiskBadge level={item.correctedLevel} />}
                </div>
                <div className="mt-1.5 text-muted-foreground">{formatDateTime(item.reviewedTime)}</div>
              </> : <Badge variant="outline">待监管终审</Badge>}
            </td>
            <td className="col-span-2 border-t border-border pt-2 lg:w-56 lg:border-0 lg:py-3">
              <div className="flex flex-wrap items-center justify-end gap-1.5">
                <Button type="button" size="sm" variant="outline" onClick={() => setDetail(item.inspectionId)}>
                  <BookOpen size={14} />证据详情
                </Button>
                {!hasOriginalGrade(item)
                  ? <span className="text-muted-foreground">原始等级缺失或无效，请核对原工单</span>
                  : admin ? <Button type="button" size="sm" variant={item.humanVerdict ? 'secondary' : 'default'}
                    onClick={() => setTarget(item)}>
                    <ShieldCheck size={14} />{item.humanVerdict ? '重新定案' : '终审核验'}
                  </Button> : <span className="text-muted-foreground">仅监管员终审</span>}
              </div>
              <div className="mt-1 flex flex-wrap justify-end gap-1">
                <Button type="button" size="sm" variant="ghost" onClick={() => openLedger(item)}>看工单</Button>
                <Button asChild size="sm" variant="ghost">
                  <Link to={`/dishes?keyword=${encodeURIComponent(item.dishName)}&domain=${domain}`}>查配方<ArrowUpRight size={13} /></Link>
                </Button>
              </div>
            </td>
          </tr>
        })}
      </tbody>
    </table>
    {detail != null && <InspectionEvidenceDialog id={detail} onClose={() => setDetail(null)} />}
    {admin && target && <ReviewDecisionDialog key={target.inspectionId} item={target}
      onClose={() => setTarget(null)} onRefresh={refresh} />}
  </>
}
