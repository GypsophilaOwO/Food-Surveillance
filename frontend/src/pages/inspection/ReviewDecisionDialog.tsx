import { useEffect, useRef, useState, type FormEvent } from 'react'
import { CheckCircle2 } from 'lucide-react'
import { aiGovernanceApi } from '@/api'
import { ApiError } from '@/api/client'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Select } from '@/components/ui/select'
import { Textarea } from '@/components/ui/textarea'
import { useInspectionWrite } from '@/lib/inspection'
import { notify } from '@/lib/notify'
import { ReviewEvidence } from './InspectionEvidence'
import { useInspectionEvidence } from './useInspectionEvidence'
import { INSPECTION_STATUS_META, VERDICT_LABELS } from './inspectionLabels'
import { defaultGrade, gradeOptions, isCurrentEvidence, verdictFor, type GradedReview, type Verdict } from './reviewModel'

interface Props {
  item: GradedReview
  onClose: () => void
  onRefresh: () => void
}

export function ReviewDecisionDialog({ item, onClose, onRefresh }: Props) {
  const query = useInspectionEvidence(item.inspectionId)
  const save = useInspectionWrite(aiGovernanceApi.submitReviewFeedback)
  const original = item.mlPredictedLevel
  const [grade, setGrade] = useState<string>(() =>
    gradeOptions.some(option => option.level === item.correctedLevel) ? item.correctedLevel! : original)
  const verdict = verdictFor(original, grade)
  const [sync, setSync] = useState(true)
  const [note, setNote] = useState('')
  const [saving, setSaving] = useState(false)
  const [conflict, setConflict] = useState('')
  const [unconfirmed, setUnconfirmed] = useState(false)
  const pending = useRef(false)
  const active = useRef(true)
  useEffect(() => {
    active.current = true
    return () => { active.current = false }
  }, [])

  const required = item.inspectionStatus === 'REVIEW_REQUIRED'
  const mustSync = required || verdict === 'ACCURATE'
  const outdated = Boolean(conflict || (query.data && !isCurrentEvidence(item, query.data)))
  const canSubmit = !!query.data?.reviewVersion && !outdated && !saving
  const close = () => {
    if (pending.current) return
    if (unconfirmed || outdated) onRefresh()
    onClose()
  }

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (!canSubmit || pending.current || !query.data?.reviewVersion) return
    if (required && !note.trim()) {
      notify('请填写人工核验依据', { variant: 'warning' })
      return
    }
    pending.current = true
    setSaving(true)
    try {
      await save({
        inspectionId: item.inspectionId,
        expectedVersion: query.data.reviewVersion,
        humanVerdict: verdict,
        correctedLevel: grade,
        reviewNote: note.trim(),
        syncWorkOrder: mustSync || sync,
      })
      if (!active.current) return
      notify('AI 复核定案与纠偏已归档', {
        description: `工单 #${item.inspectionId} · ${VERDICT_LABELS[verdict]}${required ? '（已同步巡检状态）' : ''}`,
        variant: 'success',
      })
      onClose()
      onRefresh()
    } catch (error) {
      if (!active.current) return
      if (error instanceof ApiError && error.code === 409) {
        setConflict(error.message || '工单已更新，请重新核对。')
      } else if (!(error instanceof ApiError) || error.code >= 500) {
        setUnconfirmed(true)
      }
    } finally {
      pending.current = false
      if (active.current) setSaving(false)
    }
  }

  return <Dialog open onOpenChange={open => { if (!open) close() }}>
    <DialogContent className="no-print grid-cols-1 gap-3 p-4 sm:max-w-3xl sm:p-6">
      <DialogHeader className="pr-7">
        <DialogTitle>巡检终审 · #{item.inspectionId}</DialogTitle>
        <DialogDescription className="[overflow-wrap:anywhere]">
          {item.stallName} · {item.dishName}　风险分 {item.compositeRiskScore ?? '未记录'} ·
          {INSPECTION_STATUS_META[item.inspectionStatus]?.label || '状态未知'}
        </DialogDescription>
      </DialogHeader>
      <ReviewEvidence query={query} />
      {outdated && <div role="alert" className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-amber-500/10 p-3 text-sm">
        {conflict || '复核版本缺失或最新证据与队列不一致，请刷新后核对。'}
        <Button type="button" size="sm" variant="outline" onClick={close}>刷新复核队列</Button>
      </div>}
      <form onSubmit={submit} className="min-w-0 space-y-3">
        <fieldset disabled={!canSubmit || unconfirmed} className="min-w-0 space-y-3">
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1.5">
              <label htmlFor="review-verdict" className="text-xs font-semibold">人工终审核验结论</label>
              <Select id="review-verdict" value={verdict} onChange={event => {
                setGrade(defaultGrade(original, event.target.value as Verdict))
                setSync(true)
              }}>
                <option value="ACCURATE">确认原判（现场核查一致）</option>
                <option value="FALSE_POSITIVE" disabled={original === 'SAFE'}>原判偏高，调低等级</option>
                <option value="FALSE_NEGATIVE" disabled={original === 'HIGH_HAZARD'}>原判偏低，调高等级</option>
              </Select>
            </div>
            <div className="space-y-1.5">
              <label htmlFor="review-grade" className="text-xs font-semibold">人工确认的实际风险等级</label>
              <Select id="review-grade" value={grade} onChange={event => setGrade(event.target.value)}>
                {gradeOptions.map(option => <option key={option.level} value={option.level}>{option.label}</option>)}
              </Select>
            </div>
          </div>
          <div className="rounded-xl border border-border bg-muted/40 p-3 text-xs leading-relaxed">
            {!mustSync && <label className="mb-1 flex cursor-pointer items-center gap-2 font-medium">
              <input type="checkbox" checked={sync} onChange={event => setSync(event.target.checked)}
                className="h-4 w-4 rounded accent-primary" />
              同步联动原整改工单状态与档口动态卫生分
            </label>}
            <p aria-live="polite" className="text-muted-foreground">
              {required && '本单尚未扣分，首次核验会同步工单。'}
              {!mustSync && !sync ? '仅保留本轮意见，工单等级、状态与已记分值保持不变。'
                : grade === 'SAFE' || grade === 'LOW_RISK'
                  ? '按归档流程处理，已有扣分按实际凭据核对回补。'
                  : '按整改流程处理，依据原工单状态和已记分值核对扣分。高危通告按策略执行。'}
            </p>
          </div>
          <div className="space-y-1.5">
            <div className="flex justify-between gap-2 text-xs">
              <label htmlFor="review-note" className="font-semibold">现场复核依据与备注说明{required && '（必填）'}</label>
              <span className="tabular-nums text-muted-foreground">{note.length}/500</span>
            </div>
            <Textarea id="review-note" rows={3} value={note} maxLength={500} required={required}
              onChange={event => setNote(event.target.value)} placeholder="记录现场快检、留样核查或工艺豁免依据..." />
            {item.inspectionSource === 'ON_SITE' && <p className="text-xs text-muted-foreground">
              反馈学习仅考虑已同步且有核验依据的定案。备注内容不会用作模型输入。
            </p>}
          </div>
        </fieldset>
        {unconfirmed && !outdated && <p role="status" className="text-xs text-amber-700 dark:text-amber-300">
          保存结果尚未确认。已保留原操作号和提交内容，再次提交可核对首次回执。修改前请取消并重新查看时间线。
        </p>}
        <div className="flex flex-wrap justify-end gap-2">
          <Button type="button" variant="outline" disabled={saving} onClick={close}>取消</Button>
          <Button type="submit" disabled={!canSubmit}>
            <CheckCircle2 className="h-4 w-4" />{saving ? '保存中...' : '保存终审核验记录'}
          </Button>
        </div>
      </form>
    </DialogContent>
  </Dialog>
}
