import { useState, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { ArrowRight, BookOpenCheck, ClipboardList, History, PackageCheck, RefreshCw, ShieldCheck } from 'lucide-react'
import { scenes, type Scene, type Run } from '@/api/trace'
import { useTrace } from '@/pages/trace/useTrace'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { RiskBadge } from '@/components/ui/risk-badge'
import { useAuth } from '@/context/AuthContext'
import { useInspectionEvidence } from './useInspectionEvidence'
import type { InspectionEvidenceVO } from '@/types'

const sources = { ON_SITE: '现场研判', DISH: '单菜巡检', BATCH: '情景扫描', LEGACY: '历史记录 · 来源未核实' }
const basis = { EVIDENCE: '建档证据', REPORT: '首次报告', FEEDBACK: '复核留存', LEDGER: '原始台账' }
const verdicts: Record<string, string> = {
  ACCURATE: '确认原判', FALSE_POSITIVE: '原判偏高', FALSE_NEGATIVE: '原判偏低',
}
const statuses: Record<string, string> = {
  REVIEW_REQUIRED: '待人工核验', PENDING: '待整改', SUBMITTED: '待监管复核',
  REJECTED: '驳回重改', RECTIFIED: '已整改销号', DISMISSED: '已豁免',
}

function time(value?: string | null) {
  // MySQL DATETIME is already the local business time. Preserve seconds and the server's ordering.
  return value ? value.replace('T', ' ').slice(0, 19) : '时间未记录'
}

type Query = ReturnType<typeof useInspectionEvidence>

function SectionTitle({ icon, children }: { icon: ReactNode; children: ReactNode }) {
  return <h3 className="mb-3 flex items-center gap-2 text-sm font-semibold">
    <span className="text-primary">{icon}</span>{children}
  </h3>
}

const reviewReasons: Record<string, string> = {
  RULE_FALLBACK: '本地规则估分需人工核验', NO_CONFIDENCE: '缺少有效置信度',
  INVALID_CONFIDENCE: '置信度超出有效范围', LOW_CONFIDENCE: '置信度低于建档阈值',
  MULTIPLE_GRADES: '有多个候选风险等级', HIGH_ENTROPY: '预测不确定性达到阈值',
  HIGH_RISK_TAIL: '高危概率达到复核阈值', TEXT_REVIEW: '现场描述需要核实',
  NUT_DECLARATION: '树坚果声明不明确', INCOMPLETE_RECIPE: '配方信息不完整',
  PREVIEW_REVIEW: '预评估要求复核', PREVIEW_FALLBACK: '预评估使用了本地规则',
  LEVEL_CHANGED: '重新评估后等级变化', SCORE_CHANGED: '重新评估后风险分变化',
  ENGINE_REVIEW: '推理引擎要求人工核验',
}
const orderReasons: Record<string, string> = {
  REVIEW: '等待人工核验', LEVEL: '风险等级触发整改', SCORE: '风险分达到整改线',
  FORCED: '现场指定整改', NONE: '未触发整改',
}
const policyNames: Record<string, string> = {
  BALANCED: '均衡', CAMPUS_STRICT: '校园严格', RELAXED_PILOT: '宽松试点', CUSTOM: '自定义',
}
const percent = (n?: number | null) => n == null ? '未记录' : Number((n * 100).toFixed(4)) + '%'

function ReasonList({ data }: { data: InspectionEvidenceVO }) {
  if (!data.original.reviewRequired) return null
  const reasons = data.decision?.reviewReasons
  return <div className="mt-2 rounded-lg bg-amber-500/10 p-2 text-amber-800 dark:text-amber-200">
    <div className="font-semibold">触发人工复核的原因</div>
    {reasons?.length ? <ul className="mt-1 list-disc space-y-0.5 pl-4">
      {reasons.map((code, i) => <li key={i}>{reviewReasons[code] || '其他原因，请核对原单'}</li>)}
    </ul> : data.original.ruleFallback ? '本地规则估分需人工核验。' : '未留存具体触发原因，请结合原始记录核查。'}
  </div>
}

function DecisionDetails({ data }: { data: InspectionEvidenceVO }) {
  const d = data.decision
  if (!d) return <p className="mt-2 text-muted-foreground">缺少可读取的建档策略快照。</p>
  const policy = d.policy
  const threshold = d.reviewThresholds
  return <div className="mt-3 space-y-2 rounded-xl border bg-muted/20 p-3">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h4 className="font-semibold">建档策略</h4>
      <Badge variant="secondary">{policy.mode ? policyNames[policy.mode] || policy.mode : '模式未记录'}</Badge>
    </div>
    <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1 tabular-nums">
      <dt className="text-muted-foreground">置信度复核线</dt><dd>{percent(policy.reviewConfidenceFloor)}</dd>
      <dt className="text-muted-foreground">待整改分数线</dt><dd>{policy.pendingOrderThreshold == null ? '未记录' : policy.pendingOrderThreshold + ' 分'}</dd>
      <dt className="text-muted-foreground">自动通告</dt><dd>{policy.autoBulletinEnabled == null ? '未记录' :
        policy.autoBulletinEnabled ? '已开启' : '已关闭'}{policy.autoBulletinThreshold != null && ' · 分数线 ' + policy.autoBulletinThreshold + ' 分'}</dd>
      <dt className="text-muted-foreground">初始处理</dt><dd>{orderReasons[d.orderReason || ''] || statuses[d.initialStatus || ''] || '未记录'}</dd>
      <dt className="text-muted-foreground">引擎版本</dt><dd className="font-mono">{d.modelVersion?.startsWith('sha256:') ? d.modelVersion.slice(0, 19) + '…' : d.modelVersion || '未记录'}</dd>
    </dl>
    <details className="border-t pt-2">
      <summary className="cursor-pointer font-medium text-primary">查看版本与模型输出</summary>
      <div className="mt-2 space-y-2">
        <p>依据格式 v{d.schemaVersion}{d.routedDomain && ' · ' + d.routedDomain} · {policy.forceRuleFallback == null ? '引擎策略未记录' : policy.forceRuleFallback ? '指定本地规则' : '优先使用模型'}</p>
        {d.modelVersion?.startsWith('sha256:') && <p>分类模型文件指纹 <code className="select-all">{d.modelVersion}</code></p>}
        {!!d.predictionSet.length && <div className="flex flex-wrap items-center gap-1">候选等级
          {d.predictionSet.map(level => <RiskBadge key={level} level={level} />)}
        </div>}
        {!!Object.keys(d.classProbabilities).length && <table className="w-full text-left tabular-nums">
          <thead className="text-muted-foreground"><tr><th>等级</th><th>概率</th><th>保形阈值</th></tr></thead>
          <tbody>{Object.entries(d.classProbabilities).map(([level, value]) =>
            <tr key={level}><td className="py-1"><RiskBadge level={level} /></td>
              <td>{percent(value)}</td><td>{threshold[level] ?? '未记录'}</td></tr>)}</tbody>
        </table>}
        {d.uncertaintyEntropy != null && <p>归一化熵 {d.uncertaintyEntropy} · 阈值 {threshold.entropy ?? '未记录'}</p>}
        {threshold.highRiskTail != null && <p>高危概率复核线 {percent(threshold.highRiskTail)}</p>}
        {d.criticalProbability != null && <p>关键违规概率 {percent(d.criticalProbability)}</p>}
        {!Object.keys(d.classProbabilities).length && <p>未记录模型等级概率。</p>}
      </div>
    </details>
  </div>
}

function Facts({ data }: { data: InspectionEvidenceVO }) {
  const { observation: o, original, rules, warnings } = data
  return (
    <div className="min-w-0 space-y-5">
      {warnings.map(w => <p key={w} className="rounded-lg bg-amber-500/10 p-2 text-amber-800 dark:text-amber-200">{w}</p>)}
      <section>
        <SectionTitle icon={<ClipboardList size={16} />}>建档记录</SectionTitle>
        <p className="text-muted-foreground">{sources[data.source]} · {time(data.createdAt)}</p>
        <div className="mt-2 whitespace-pre-wrap rounded-xl bg-muted/60 p-3 text-[13px] leading-relaxed">
          {o.description || '未记录现场描述'}
        </div>
        <dl className="mt-3 grid grid-cols-2 gap-3">
          <div><dt className="text-muted-foreground">环境温度</dt><dd className="font-medium">{o.envTemp != null ? o.envTemp + ' ℃' : '未采集'}</dd></div>
          <div><dt className="text-muted-foreground">存放时长</dt><dd className="font-medium">{o.storageHours != null ? o.storageHours + ' 小时' : '未采集'}</dd></div>
          {o.storageTemp && <div className="col-span-2"><dt className="text-muted-foreground">保存条件</dt><dd>{o.storageTemp}</dd></div>}
        </dl>
        {o.recipeInput && <details className="mt-3">
          <summary className="cursor-pointer font-medium text-primary">建档时的配方输入</summary>
          <div className="mt-2 space-y-1">
            <p>{[o.recipeInput.category, o.recipeInput.context].filter(Boolean).join(' · ')}</p>
            <p>{o.recipeInput.ingredients.join('、') || '缺少原料清单'}</p>
            {o.recipeInput.containsRaw != null && <p>{o.recipeInput.containsRaw ? '含生食原料' : '配方未标记生食原料'}</p>}
            <p className="text-muted-foreground">以上为检测采用的配方，实际投料请核对关联供餐与批次。</p>
          </div>
        </details>}
      </section>
      <section className="border-t border-border pt-4">
        <SectionTitle icon={<BookOpenCheck size={16} />}>系统判断依据</SectionTitle>
        <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-2">
          <dt className="text-muted-foreground">判断来源</dt><dd>{original.model || '未记录引擎'}</dd>
          <dt className="text-muted-foreground">风险分</dt><dd>{original.riskScore != null ? original.riskScore + ' / 100' : '未记录'}</dd>
          <dt className="text-muted-foreground">置信度</dt><dd>{percent(original.confidence)}</dd>
          <dt className="text-muted-foreground">规则降级</dt><dd>{original.ruleFallback == null ? '未记录' : original.ruleFallback ? '使用本地规则估分' : '未使用'}</dd>
          <dt className="text-muted-foreground">建档时复核</dt><dd>{original.reviewRequired == null ? '未记录' :
            original.reviewRequired ? '要求人工核验' : '未要求人工核验'}</dd>
        </dl>
        <ReasonList data={data} />
        <DecisionDetails data={data} />
        <h4 className="mt-4 font-medium">命中规则与研判记录</h4>
        {rules.length === 0 && <p className="mt-1 text-muted-foreground">{data.rulesRecorded ? '未命中规则' : '无可核实的规则记录'}</p>}
        {rules.map((r, i) => <div key={i} className="mt-2 space-y-1 border-l-2 border-primary/50 pl-3">
          <p className="font-medium">{r.name}</p>
          {(r.category || r.hazardLevel) && <p className="text-muted-foreground">{[r.category, r.hazardLevel].filter(Boolean).join(' · ')}</p>}
          {(r.ingredientA || r.ingredientB) && <p>{[r.ingredientA, r.ingredientB].filter(Boolean).join(' + ')}</p>}
          {r.prevention && <p>{r.prevention}</p>}
          {r.standard && <p className="text-muted-foreground">依据　{r.standard}</p>}
          {r.guideCodes.length > 0 && <p>控制点　{r.guideCodes.join('、')}</p>}
        </div>)}
      </section>
    </div>
  )
}

function CandidateRuns({ id }: { id: number }) {
  const [show, setShow] = useState(false)
  const result = useTrace<Run[]>(show ? 'FIELD/inspection-candidates/' + id : null)
  return <div className="mt-2 space-y-2">
    <Button size="sm" variant="outline" type="button" aria-expanded={show} onClick={() => setShow(!show)}>
      {show ? '收起候选锅次' : '核对同日供餐'}
    </Button>
    {show && <>
      <p className="text-muted-foreground">仅列同门店、同菜品、同日的未关联正式锅次。请核实原始凭证后再关联。</p>
      {result.error ? <p role="alert">查询失败，请收起后重试。</p> : !result.data ? <p>查询中…</p> :
        !result.data.length ? <p>没有符合条件的锅次，待人工核查。</p> :
        <div className="max-h-48 divide-y overflow-auto rounded-lg border">
          {result.data.map(r => <Link className="flex items-center justify-between gap-2 p-2 hover:bg-muted" key={r.runId}
            to={'/trace?source=FIELD&run=' + r.runId + '&inspection=' + id}>
            <span>{scenes[r.scene]} · {r.meal} · {r.pot}<br />{r.startsAt} 至 {r.endsAt}</span>
            <ArrowRight size={14} className="shrink-0 text-primary" />
          </Link>)}
        </div>}
    </>}
  </div>
}

function ServingActions({ data }: { data: InspectionEvidenceVO }) {
  const { isAdmin } = useAuth()
  const { serving, original, inspectionId } = data
  const last = data.reviews.at(-1)
  if (!serving) return <>
    <p className="mt-1 text-muted-foreground">缺少有效供餐绑定，须人工核查，无法据此判断影响范围。</p>
    {isAdmin && data.source === 'ON_SITE' && original.confidence != null && original.model &&
      !original.ruleFallback && <CandidateRuns id={inspectionId} />}
  </>
  const eligible = last?.synced && last.correctedLevel === data.effectiveLevel &&
    ['LOW_RISK','MEDIUM_RISK','HIGH_HAZARD'].includes(data.effectiveLevel ?? '') &&
    ['PENDING','SUBMITTED','REJECTED'].includes(data.status)
  return <>
    <div className="mt-3 flex flex-wrap gap-2">
      <Button size="sm" variant="outline" asChild><Link to={'/trace?source=FIELD&run=' + serving.runId}>查看供餐凭据</Link></Button>
      {isAdmin && eligible && serving.lots.length > 0 && <Button size="sm" asChild>
        <Link to={'/incidents?source=FIELD&new=1&inspection=' + inspectionId}>核查批次影响范围 <ArrowRight size={14} /></Link>
      </Button>}
    </div>
    {isAdmin && <p className="mt-2 text-muted-foreground">{!serving.lots.length ? '请先核实投料凭据。' :
      eligible ? '已登记投料仅说明原料去向，仍需人工核实风险原因。' :
      '从巡检发起核查需有同步到工单的人工风险结论，且工单仍待处理。'}</p>}
  </>
}

function Decisions({ data, navigate }: { data: InspectionEvidenceVO; navigate: boolean }) {
  const { reviews, legacyFeedback, debits, serving } = data
  const { isAdmin } = useAuth()
  return <div className="min-w-0 space-y-5">
    <section aria-label="人工复核时间线">
      <SectionTitle icon={<History size={16} />}>人工复核时间线
        {!!reviews.length && <Badge variant="secondary">{reviews.length} 次</Badge>}
      </SectionTitle>
      {reviews.length === 0 && (legacyFeedback ?
        <div className="space-y-2 rounded-xl bg-muted/60 p-3">
          <p>仅保留最后一次复核结果，未留存逐次历史</p>
          <p className="text-muted-foreground">{time(legacyFeedback.recordedAt)}</p>
          <div className="flex flex-wrap items-center gap-2">{verdicts[legacyFeedback.verdict] || '复核结论未记录'}<RiskBadge level={legacyFeedback.correctedLevel} /></div>
          <p>{legacyFeedback.note || '未记录复核依据'}</p>
        </div> : <p className="text-muted-foreground">暂无人工复核记录</p>)}
      <ol className="ml-1.5">
        {reviews.map((r, i) => <li key={i} className="relative border-l border-border pb-5 pl-5 last:border-transparent last:pb-0">
          <span className="absolute -left-1.5 top-1 h-3 w-3 rounded-full border-2 border-card bg-primary ring-1 ring-primary/40" />
          <div className="flex flex-wrap items-baseline gap-x-2">
            <strong>第 {i + 1} 次复核</strong>
            {isAdmin && r.reviewId && <span className="font-mono text-muted-foreground">#{r.reviewId}</span>}
            <span className="text-muted-foreground">{time(r.reviewedAt)}</span>
          </div>
          {isAdmin && <p className="text-muted-foreground">复核人　{r.reviewer || '姓名不可用'}</p>}
          <div className="my-2 flex flex-wrap items-center gap-2">
            <span className="font-semibold">{verdicts[r.verdict] || '结论未记录'}</span>
            <RiskBadge level={r.correctedLevel} />
          </div>
          <p className="whitespace-pre-wrap">{r.note || '未记录复核依据'}</p>
          <div className="mt-2 flex flex-wrap items-center gap-x-2 text-muted-foreground">
            <span className={r.synced ? 'text-primary' : 'text-amber-700 dark:text-amber-300'}>
              {r.synced ? '已同步工单' : '仅记录意见，未同步工单'}
            </span>
            <span>{statuses[r.previousStatus] || '未知状态'}</span>
            <ArrowRight size={12} aria-label="变更为" />
            <span>{statuses[r.resultingStatus] || '未知状态'}</span>
          </div>
        </li>)}
      </ol>
    </section>
    <section className="border-t border-border pt-4">
      <SectionTitle icon={<ShieldCheck size={16} />}>当前工单与扣分</SectionTitle>
      {debits ? <div className="flex flex-wrap gap-x-5 gap-y-1 font-medium tabular-nums">
        <span>风险扣分 {debits.risk} 分</span><span>驳回扣分 {debits.rejection} 分</span>
      </div> : <p>未留存扣分账目</p>}
      <p className="mt-1 text-muted-foreground">仅显示本单当前未退回的分值。</p>
      {data.workOrderRemark && <div className="mt-3 rounded-xl bg-muted/60 p-3">
        <div className="mb-1 font-medium text-muted-foreground">工单备注</div>
        <p className="whitespace-pre-wrap">{data.workOrderRemark}</p>
      </div>}
    </section>
    <section className="border-t border-border pt-4">
      <SectionTitle icon={<PackageCheck size={16} />}>关联供餐与批次</SectionTitle>
      {serving ? <>
        <p className="font-semibold">{scenes[serving.scene as Scene] || serving.scene} · {serving.meal} · {serving.pot}</p>
        <p className="mt-1 text-muted-foreground">{time(serving.startsAt)} 开始供餐</p>
        {!serving.complete && <p className="my-2 text-amber-700 dark:text-amber-300">投料记录待核实，仅列已登记的用量。</p>}
        {!serving.lots.length && <p>暂无已登记批次</p>}
        {serving.lots.map(l => <div key={l.code} className="mt-2 flex flex-wrap justify-between gap-2 rounded-lg bg-muted/60 p-2">
          <span>{l.ingredient} · <span className="font-mono">{l.code}</span></span>
          <strong>{l.quantity} {l.unit}</strong>
        </div>)}
      </> : <p className="text-muted-foreground">未关联供餐记录</p>}
      {navigate && <ServingActions data={data} />}
    </section>
  </div>
}

function Panel({ data, navigate = false }: { data: InspectionEvidenceVO; navigate?: boolean }) {
  const last = data.reviews.at(-1) ?? data.legacyFeedback
  return <div className="min-w-0 space-y-5 text-xs leading-relaxed [overflow-wrap:anywhere]">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h2 className="text-base font-semibold">{data.dishName || '未记录菜品'} · {data.stallName || '未记录门店'}</h2>
      <RiskBadge level={data.status} />
    </div>
    <div className="grid gap-3 rounded-xl border border-border bg-muted/30 p-4 sm:grid-cols-3">
      <div className="space-y-1"><div className="text-muted-foreground">建档原判{data.original.basis && ' · ' + basis[data.original.basis]}</div>
        <RiskBadge level={data.original.level} /></div>
      <div className="space-y-1"><div className="text-muted-foreground">最近人工结论</div>
        {last ? <RiskBadge level={last.correctedLevel} /> : <span>暂无记录</span>}</div>
      <div className="space-y-1"><div className="text-muted-foreground">工单当前等级</div>
        <RiskBadge level={data.effectiveLevel} /></div>
      {last && 'synced' in last && !last.synced && (
        <p className="text-amber-700 sm:col-span-3 dark:text-amber-300">最近一次复核仅记录意见，工单等级未随之变更。</p>
      )}
    </div>
    <div className="grid min-w-0 gap-6 md:grid-cols-2">
      <Facts data={data} />
      <Decisions data={data} navigate={navigate} />
    </div>
  </div>
}

function QueryState({ query }: { query: Query }) {
  if (query.error) return <div className="flex flex-wrap items-center justify-between gap-2 text-sm" role="alert">
    证据加载失败，请核对访问权限或稍后重试。
    <Button type="button" variant="outline" size="sm" onClick={query.reload}><RefreshCw size={14} />重新加载证据</Button>
  </div>
  return <p role="status" className="py-4 text-sm text-muted-foreground">正在读取巡检证据…</p>
}

export function ReviewEvidence({ query }: { query: Query }) {
  const d = query.data
  if (!d) return <QueryState query={query} />
  return <div className="min-w-0 space-y-2 rounded-xl border bg-muted/30 p-3 text-xs [overflow-wrap:anywhere]">
    <div className="font-semibold">{sources[d.source]} · {d.original.model || '未记录引擎'}</div>
    <ReasonList data={d} />
    <p className="whitespace-pre-wrap">{d.observation.description || '未记录现场描述'}</p>
    {d.observation.storageTemp && <p>保存条件　{d.observation.storageTemp}</p>}
    {(d.observation.envTemp != null || d.observation.storageHours != null) &&
      <p>环境温度 {d.observation.envTemp ?? '--'} ℃ · 存放时长 {d.observation.storageHours ?? '--'} 小时</p>}
    <details>
      <summary className="cursor-pointer font-medium text-primary">查看完整证据与人工复核时间线</summary>
      <div className="mt-3"><Panel data={d} /></div>
    </details>
  </div>
}

export function InspectionEvidenceDialog({ id, onClose }: { id: number; onClose: () => void }) {
  const query = useInspectionEvidence(id)
  return <Dialog open onOpenChange={open => { if (!open) onClose() }}>
    <DialogContent className="grid-cols-[minmax(0,1fr)] grid-rows-[auto_minmax(0,1fr)] max-w-4xl gap-0 overflow-hidden p-0">
      <DialogHeader className="border-b border-border px-4 py-4 pr-12 sm:pl-6">
        <DialogTitle>巡检证据详情 <span className="ml-1 font-mono text-sm text-muted-foreground">#{id}</span></DialogTitle>
        <DialogDescription>建档依据与人工复核时间线 · 只读</DialogDescription>
      </DialogHeader>
      <div className="min-h-0 overflow-y-auto overscroll-contain p-4 sm:px-6 sm:py-5" tabIndex={0} role="region" aria-label="巡检证据内容">
        {query.data ? <Panel data={query.data} navigate /> : <QueryState query={query} />}
      </div>
    </DialogContent>
  </Dialog>
}

export function InspectionLink({ id }: { id: number }) {
  const [show, setShow] = useState(false)
  return <>
    <Button variant="outline" type="button" size="sm" onClick={() => setShow(true)}>
      <ClipboardList size={14} />查看巡检证据 #{id}
    </Button>
    {show && <InspectionEvidenceDialog id={id} onClose={() => setShow(false)} />}
  </>
}
