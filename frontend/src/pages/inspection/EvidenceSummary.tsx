import { RiskBadge } from '@/components/ui/risk-badge'
import type { InspectionEvidenceVO } from '@/types'
import { VERDICT_LABELS } from './inspectionLabels'

const basis = { EVIDENCE: '建档证据', REPORT: '首次报告', FEEDBACK: '复核留存', LEDGER: '原始台账' }

/** 不用当前工单等级回填原判。仅记录意见时，后两列可以不同。 */
export function EvidenceSummary({ data }: { data: InspectionEvidenceVO }) {
  const last = data.reviews.at(-1) ?? data.legacyFeedback
  return <section aria-label="判定对照" className="grid grid-cols-1 gap-3 rounded-xl border border-border bg-muted/30 p-3 text-xs sm:grid-cols-3">
    <div className="flex flex-wrap items-center justify-between gap-1.5 sm:block sm:space-y-1.5">
      <div className="text-muted-foreground">建档原判{data.original.basis && ' · ' + basis[data.original.basis]}</div>
      <RiskBadge level={data.original.level} />
    </div>
    <div className="flex flex-wrap items-center justify-between gap-1.5 sm:block sm:space-y-1.5">
      <div className="text-muted-foreground">最近人工结论</div>
      {last ? <div className="flex flex-wrap items-center gap-1.5">
        <RiskBadge level={last.correctedLevel} />
        <span>{VERDICT_LABELS[last.verdict] || '未记录'}</span>
      </div> : <span>暂无记录</span>}
    </div>
    <div className="flex flex-wrap items-center justify-between gap-1.5 sm:block sm:space-y-1.5">
      <div className="text-muted-foreground">工单当前等级</div>
      <RiskBadge level={data.effectiveLevel} />
    </div>
    {last && 'synced' in last && !last.synced && (
      <p className="text-amber-700 sm:col-span-3 dark:text-amber-300">最近一次复核仅记录意见，工单等级未随之变更。</p>
    )}
  </section>
}
