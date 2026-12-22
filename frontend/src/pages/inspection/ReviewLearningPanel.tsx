import { useState } from 'react'
import { ChevronDown, RefreshCw, ScanSearch } from 'lucide-react'
import { aiGovernanceApi } from '@/api'
import { Button } from '@/components/ui/button'
import { useLatestQuery } from '@/hooks/useLatestQuery'
import type { ReviewLearningVO, ReviewReplay } from '@/types'

const statusLabel = {
  COLLECTING: '继续收集样本',
  NO_CANDIDATE: '暂无符合复核量要求的候选',
  NEEDS_VALIDATION: '等待更多验证样本',
  NOT_PASSED: '未通过分组验证',
  READY_FOR_REVIEW: '通过内部回放，待独立验证',
}

const excludedLabel: Record<string, string> = {
  OPINION_ONLY: '仅记录意见',
  NO_NOTE: '缺核验备注',
  ALREADY_HIGH: '原判已是高危',
  INELIGIBLE_EVIDENCE: '证据不适用或快照不完整',
  CONFLICT: '同一描述的后续高危结论冲突',
}

function Replay({ name, stats }: { name: string; stats: ReviewReplay }) {
  return <div className="rounded-lg border border-border/70 px-3 py-2">
    <p className="font-medium">{name} · {stats.samples} 单</p>
    <p className="text-muted-foreground">其中 {stats.misses} 单被人工调为高危</p>
    {stats.alerts != null && stats.captured != null && <p>
      候选线会提示 {stats.alerts} 单，覆盖其中 {stats.captured} 单高危
    </p>}
  </div>
}

export function LearningResult({ data }: { data: ReviewLearningVO }) {
  return <div className="space-y-3 tabular-nums">
    <p className="text-muted-foreground">
      全站正式现场巡检 · {data.limited ? '最近 ' : ''}{data.scanned} 单有复核历史，排除 {data.excluded} 单，去重 {data.duplicates} 单。
      仅使用有依据的最新同步定案，按模型版本分开计算。
    </p>
    {data.excluded > 0 && <ul className="flex flex-wrap gap-1.5" aria-label="排除原因">
      {Object.entries(data.exclusions).map(([code, count]) => <li key={code} className="rounded-md bg-muted px-2 py-1">
        {Object.hasOwn(excludedLabel, code) ? excludedLabel[code] : '其他原因'} · {count} 单
      </li>)}
    </ul>}
    {!data.groups.length && <p className="font-medium">暂无可学习的现场定案。可以先抽查未触发提醒的工单。</p>}
    {data.groups.map(group => <section key={group.version} className="space-y-2 rounded-xl bg-background/80 p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="font-medium">模型 {group.version.slice(7, 19)} · {group.usable} 单可用</span>
        <span className="rounded-full bg-muted px-2 py-1">{statusLabel[group.status] ?? '状态待核实'}</span>
      </div>
      <p>人工调为高危 {group.raisedToHigh} 单，原流程已提醒 {group.alreadyFlagged} 单。
        未提醒的 {group.unflagged} 单中，<strong>漏判高危 {group.missed} 单</strong>。</p>
      {group.candidate != null && <p className="font-semibold text-primary">
        单模型高危档候选复核线 {Math.round(group.candidate * 100)}% · 仅回放
      </p>}
      <div className="grid gap-2 sm:grid-cols-2">
        <Replay name="早期学习" stats={group.training} />
        <Replay name="后期跨档口验证" stats={group.validation} />
      </div>
    </section>)}
    <p className="text-muted-foreground">只在未提醒的记录中学习。按时间和档口隔离后，早期至少需要 20 单，后期至少需要 10 单。
      人工选单存在偏差，结果仅供评估，不自动改级或调整全站策略。</p>
  </div>
}

type Props = { revision: number; sampling: boolean; onSample: () => void }

export function ReviewLearningPanel({ revision, sampling, onSample }: Props) {
  const [open, setOpen] = useState(false)
  const { data, error, loading, reload } = useLatestQuery(open ? aiGovernanceApi.getReviewLearning : null, 0, revision)
  return <section aria-label="现场巡检反馈" className="rounded-xl border border-border bg-muted/20 px-3 py-2 text-xs leading-relaxed">
    <div className="flex flex-wrap items-center justify-between gap-1">
      <button type="button" className="flex items-center gap-1.5 py-2 font-medium" aria-expanded={open}
        aria-controls="learning-result" onClick={() => setOpen(!open)}>
        <ChevronDown size={15} className={open ? 'rotate-180' : ''} />复核反馈学习
      </button>
      <div className="flex flex-wrap items-center gap-1">
        {open && <Button size="sm" variant="ghost" type="button" onClick={reload} disabled={loading} aria-label="重新计算反馈">
          <RefreshCw size={14} />重新计算
        </Button>}
        <Button size="sm" variant="outline" type="button" aria-pressed={sampling} onClick={onSample}>
          <ScanSearch size={14} />{sampling ? '返回常规队列' : '抽查未提醒工单'}
        </Button>
      </div>
    </div>
    <div id="learning-result" hidden={!open} className="mt-2 border-t border-border py-3">
      {loading && <p role="status">正在核对定案与建档快照…</p>}
      {error && <p role="alert">反馈学习加载失败，请重新计算。</p>}
      {data && <LearningResult data={data} />}
    </div>
  </section>
}
