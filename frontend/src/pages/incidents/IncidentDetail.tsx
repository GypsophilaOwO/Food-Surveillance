import { useDemoReader } from '@/lib/publicSite'
import { useCallback, useState } from 'react'
import { ArrowLeft, CheckCircle2, ClipboardList, History, Megaphone, RefreshCw, ShieldAlert } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Link } from 'react-router-dom'
import { RiskBadge } from '@/components/ui/risk-badge'
import { InspectionLink } from '@/pages/inspection/InspectionEvidence'
import { actionLabels, incidentApi, type Change, type Detail, type Evidence, type Proof, type Scope } from '@/api/incidents'
import type { Ledger } from '@/api/trace'
import { useLatestQuery } from '@/hooks/useLatestQuery'
import { muted, panel, State, Tag, control } from '@/pages/trace/shared'
import { ScopePanel, ExportCase } from './ScopePanel'
import { ActionDialog } from './ActionDialog'
import { RehearsalGuide } from './Rehearsal'

const taskLabels={OPEN:'待签收',SIGNED:'已签收',SUBMITTED:'待复核',RETURNED:'待补证',APPROVED:'已通过'}
const notices={DRAFT:'草稿',PUBLISHED:'已发布',WITHDRAWN:'已撤回',SUPERSEDED:'已替换'}
const states={DRAFT:'待核实',ACTIVE:'处置中',CLOSED:'已结案',CANCELLED:'已撤销'}
const actor=(id:number)=>id===0?'模拟生成':'#'+id

function EvidenceRow({source,info,row}:{source:Ledger;info:Detail;row:Proof}) {
  const [open,toggle]=useState(false)
  const load=useCallback((signal:AbortSignal)=>incidentApi.picture(source,info.id,row.id,signal),[source,info.id,row.id])
  const {data,error}=useLatestQuery(open?load:null)
  const proof=JSON.parse(row.details) as Evidence
  return <div className="space-y-1 rounded-lg bg-muted/50 p-3 text-xs leading-5">
    <div className="font-medium">回执 #{row.id}　经办人 {actor(row.operatorId)}　{row.createdAt}</div>
    <p className="whitespace-pre-wrap break-all">{row.evidence}</p>
    {proof.lines.map(l=><p key={l.receiptId} className="break-all">单 #{l.receiptId} · 清点 {l.counted} · 隔离 {l.isolated}　{l.difference}</p>)}
    {proof.excluded.map(c=><p key={c.runId} className="break-all">锅次 #{c.runId} · 排除依据　{c.basis}</p>)}
    {row.mediaType && <button className="text-primary underline" onClick={()=>toggle(!open)}>{open?'收起图片':'查看凭据图片'}</button>}
    {open && (data?<img className="max-h-72 max-w-full rounded-lg object-contain" alt="门店处置凭据" src={'data:'+data.mediaType+';base64,'+data.image}/>:<State error={error}/>)}
  </div>
}

function Differences({before,after,source}:{before:Scope;after:Scope;source:Ledger}) {
  const prior=new Map(before.runs.map(r=>[r.runId,r]))
  const next=new Map(after.runs.map(r=>[r.runId,r]))
  const receipts=new Map(before.receipts.map(r=>[r.receiptId,r]))
  const changes=[
    ...before.runs.filter(r=>!next.has(r.runId)).map(r=>'移出锅次 '+r.pot),
    ...after.runs.filter(r=>!prior.has(r.runId)).map(r=>'新增锅次 '+r.pot),
    ...after.runs.filter(r=>prior.has(r.runId) && JSON.stringify(r)!==JSON.stringify(prior.get(r.runId))).map(r=>'锅次变动 '+r.pot),
    ...after.receipts.filter(r=>receipts.get(r.receiptId)?.available!==r.available).map(r=>r.stallName+' · 验收单 #'+r.receiptId+' 结余 '+(receipts.get(r.receiptId)?.available??'新单')+' → '+r.available+r.unit),
  ]
  return <div className="space-y-2 rounded-2xl border border-amber-500/40 bg-amber-500/5 p-3">
    <b className="text-sm">最新台账与当前快照的差异</b>
    <div className="max-h-40 overflow-y-auto text-sm">{changes.map((c,i)=><p key={i}>{c}</p>)}</div>
    <ScopePanel source={source} scope={after} heading="最新台账预览"/>
  </div>
}

export function IncidentDetail({id,source,admin,back}:{id:number;source:Ledger;admin:boolean;back:()=>void}) {
  const demoReader = useDemoReader()
  const [revision,view]=useState<number>()
  const [refresh,reload]=useState(0)
  const [change,act]=useState<Change>()
  const [confirmation,confirm]=useState('')
  const [tab,select]=useState<'scope'|'tasks'|'notice'|'log'>((admin||demoReader)?'scope':'tasks')
  const load=useCallback((s:AbortSignal)=>incidentApi.detail(source,id,revision,s),[id,source,revision])
  const {data:info,error}=useLatestQuery(load,0,refresh)
  const retry=()=>{confirm('');view(undefined);reload(n=>n+1)}
  const top=<div className="flex flex-wrap justify-between gap-2">
    <Button size="sm" variant="ghost" onClick={back}><ArrowLeft size={15}/>返回事件列表</Button>
    <Button size="sm" variant="outline" onClick={retry}><RefreshCw size={14}/>刷新最新状态</Button>
  </div>
  if(!info) return <>{top}<State error={error} retry={retry}/></>
  const history=info.viewRevision!==info.revision
  const writable=!demoReader && !history && !info.stale
  const active=info.state==='ACTIVE', draft=info.state==='DRAFT', closed=info.state==='CLOSED'
  const approved=info.tasks.filter(t=>t.state==='APPROVED').length
  const done=!!info.tasks.length && approved===info.tasks.length
  const op=(c:Change, label=actionLabels[c.action], primary=false)=><Button size="sm" variant={primary?'default':'outline'} onClick={()=>act(c)}>{label}</Button>
  const tabs=[['scope','影响范围'],['tasks','门店任务'],['notice','餐次公告'],['log','操作记录']] as const
  return <div className="min-w-0 space-y-4">
    {top}
    <section className={panel+' space-y-3'}>
      <div className="flex flex-wrap items-center gap-2">
        <span className={muted}>事件 #{id}</span><Tag warn={draft||active}>{states[info.state]}</Tag>
        <span className={muted}>{info.createdAt} 登记</span>
        {admin && <div className="ml-auto flex flex-wrap items-center gap-2">
          <select aria-label="范围版本" className={control+' w-auto py-1.5'} value={revision??''} onChange={e=>{confirm('');view(Number(e.target.value)||undefined)}}>
            <option value="">最新范围 V{info.revision}</option>
            {Array.from({length:info.revision-1},(_,i)=><option value={i+1} key={i}>历史范围 V{i+1}</option>)}
          </select>
          {!history && <ExportCase info={info} source={source}/>}
        </div>}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="break-all text-xl font-semibold">{info.title}</h2>
        {confirmation && <span role="status" className="inline-flex items-center gap-1 text-xs text-primary"><CheckCircle2 size={14}/>{confirmation}</span>}
      </div>
      {admin && <div className="space-y-1 break-all text-sm"><p className={muted}>来源　{info.origin}　·　负责人　{info.owner}　·　立案人 {info.openedBy==null?'未记录':actor(info.openedBy)}</p><p>{info.clue}</p></div>}
      {source==='DEMO' && admin && !history && <RehearsalGuide info={info} show={select}/>}
      {admin && source==='FIELD' && info.inspection && <div className="flex flex-wrap items-center gap-2 rounded-xl bg-muted/50 p-3 text-sm">
        <span>立案时人工结论 · 复核 #{info.inspection.reviewId}</span><RiskBadge level={info.inspection.level}/>
        <InspectionLink id={info.inspection.inspectionId}/>
        <Button size="sm" variant="outline" asChild>
          <Link to={'/trace?source=FIELD&run='+info.inspection.runId}>查看关联锅次</Link>
        </Button>
      </div>}
      <div className="flex flex-wrap items-center gap-2 border-t pt-3">
        <span className={muted}>范围 V{info.viewRevision} · {info.savedAt}　{info.tasks.length>0 && `已复核 ${approved} / ${info.tasks.length} 家`}</span>
        {admin && !history && <div className="ml-auto flex flex-wrap gap-2">
          {draft && op({action:'CANCEL'})}
          {draft && writable && op({action:'DISPATCH'},undefined,true)}
          {(active||draft) && info.stale && op({action:'REFRESH'},undefined,true)}
          {active && writable && done && op({action:'CLOSE'},undefined,true)}
          {closed && op({action:'REOPEN'})}
        </div>}
      </div>
      {history && <p className="text-sm text-amber-700 dark:text-amber-300">历史快照只读，事件状态和操作记录显示最新进展。</p>}
      {info.stale && (active||draft||closed) && <div className="rounded-xl bg-amber-500/10 p-3 text-sm text-amber-700 dark:text-amber-300">
        台账范围已变化。{!admin?'请联系监管员重新核对范围。':closed?'如需重新处置，请核对差异后重新立案。':'请在影响范围页核对差异，再确认更新。'}
      </div>}
    </section>
    <nav className="flex flex-wrap gap-1 rounded-xl border bg-muted/50 p-1" aria-label="事件详情">
      {tabs.map(([k,name])=>(admin||k!=='notice')&&<button key={k} onClick={()=>select(k)} aria-pressed={k===tab}
        className={'flex-1 whitespace-nowrap rounded-lg px-3 py-2 text-sm '+(k===tab?'bg-card font-semibold text-primary shadow-sm':'text-muted-foreground hover:text-foreground')}>{name}</button>)}
    </nav>
    {tab==='scope' && <>
      {info.current && <Differences before={info.scope} after={info.current} source={source}/>}
      {info.holds && !history && (active||closed) && <section className={panel+' space-y-2'}>
        <h3 className="flex items-center gap-2 font-semibold"><ShieldAlert size={16} className="text-amber-600"/>批次限制</h3>
        <p className={muted}>结案后逐批解除。手动暂停和其他事件限制独立保留。</p>
        {info.holds.map(h=><div key={h.lotId} className="flex flex-wrap items-center gap-2 text-sm">
          <b className="break-all">{h.code}</b><Tag warn={!!h.held}>{h.held?'本事件限制中':'本事件已解除'}</Tag>
          {!!h.manualPaused && <Tag warn>手动暂停</Tag>}{h.otherHolds>0 && <Tag warn>另有 {h.otherHolds} 件限制</Tag>}
          {!demoReader && closed && (!h.held||writable) && op({action:h.held?'RELEASE':'HOLD',lotId:h.lotId})}
        </div>)}
      </section>}
      <ScopePanel source={source} scope={info.scope} canExport={admin} heading={'范围快照 V'+info.viewRevision}
        onProof={admin && writable && active ? runId=>act({action:'RECONCILE',runId}) : undefined}/>
    </>}
    {tab==='tasks' && <section className="space-y-3">
      {!info.tasks.length && <State empty="核实范围并派发后，此处将显示各门店任务。"/>}
      {info.tasks.map(t=>{
        const evidence=info.evidence.filter(e=>e.taskId===t.id)
        const reason=info.events.find(e=>e.action==='RETURN'&&e.stallId===t.stallId&&e.revision===info.viewRevision)
        return <article key={t.id} className={panel+' space-y-3'}>
          <div className="flex flex-wrap items-center gap-2">
            <ClipboardList size={18} className="text-primary"/><h3 className="font-semibold">{t.stallName}</h3>
            <Tag warn={t.state!=='APPROVED'}>{taskLabels[t.state]}</Tag>{!!t.overdue&&<Tag warn>已超时</Tag>}
          </div>
          <p className={muted}>任务 #{t.id} · 截止 {t.dueAt}　{t.signedBy!=null && '签收人 '+actor(t.signedBy)+' · '+t.signedAt}</p>
          {t.state==='RETURNED' && <p className="break-all text-sm text-amber-700 dark:text-amber-300">补证要求　{reason?.reason}</p>}
          {evidence.map(p=><EvidenceRow key={p.id} source={source} info={info} row={p}/>)}
          {writable && active && <div className="flex flex-wrap gap-2">
            {(!admin||source==='DEMO') && <>
              {t.state==='OPEN' && op({action:'SIGN',stallId:t.stallId},undefined,true)}
              {['SIGNED','RETURNED'].includes(t.state) && op({action:'SUBMIT',stallId:t.stallId},undefined,true)}
            </>}
            {admin && source==='FIELD' && ['OPEN','SIGNED','RETURNED'].includes(t.state) && <p className={muted}>等待该门店负责人签收并提交回执。</p>}
            {admin && t.state==='SUBMITTED' && <>
              {op({action:'RETURN',stallId:t.stallId})}
              {op({action:'APPROVE',stallId:t.stallId},undefined,true)}
            </>}
          </div>}
        </article>
      })}
      {active && done && <p className="flex items-center gap-2 text-sm text-primary"><CheckCircle2 size={16}/>门店任务均已复核，等待监管结案。</p>}
    </section>}
    {tab==='notice' && admin && <section className={panel+' space-y-3'}>
      <h3 className="flex items-center gap-2 font-semibold"><Megaphone size={18} className="text-primary"/>餐次公告</h3>
      <p className={muted}>{source==='DEMO'?'模拟文稿只供内部演练，不能发布。':'仅在经审核的正式餐次展示。更正时先保存新文稿，再审核替换。没有订单送达或实际消费统计。'}</p>
      {!active&&!closed && <p className={muted}>派发任务后可编辑公告。</p>}
      {writable && (active||closed) && op({action:'NOTICE'},info.notices?.length?'编辑新版本':'起草公告',true)}
      {info.notices?.map(n=><div className="space-y-2 rounded-xl border p-3 text-sm" key={n.id}>
        <Tag warn={n.state!=='PUBLISHED'}>{source==='DEMO'?'模拟预览 · ':''}{notices[n.state]} · 范围 V{n.revision}</Tag>
        <p className="whitespace-pre-wrap break-all">{n.content}</p><p className="break-all">咨询渠道　{n.contact}</p>
        <p className={muted}>起草人 #{n.authorId} {n.publishedAt && ' · 审核人 #'+n.approvedBy+' · '+n.publishedAt}</p>
        {source==='FIELD' && writable && n.state==='DRAFT' && n.revision===info.revision && info.scope.confirmed>0 && op({action:'PUBLISH',noticeId:n.id})}
        {source==='FIELD' && !history && n.state==='PUBLISHED' && op({action:'WITHDRAW',noticeId:n.id})}
      </div>)}
    </section>}
    {tab==='log' && <section className={panel+' space-y-3'}>
      <h3 className="flex items-center gap-2 font-semibold"><History size={18}/>操作记录</h3>
      {info.events.map(e=><div key={e.version} className="space-y-1 border-l-2 border-primary/40 pl-3 text-sm">
        <b>{actionLabels[e.action]}</b><div className={muted}>{e.createdAt} · 操作员 {actor(e.operatorId)} · 范围 V{e.revision} {e.stallId && ' · 门店 #'+e.stallId}{e.lotId && ' · 批次 #'+e.lotId}</div>
        <p className="break-all">{e.reason}</p>
      </div>)}
      {!info.events.length && <State empty="尚无本门店的处置记录"/>}
    </section>}
    {change && <ActionDialog source={source} info={info} change={change} close={()=>act(undefined)} saved={()=>{
      act(undefined);retry()
      if(['DISPATCH','REFRESH','REOPEN'].includes(change.action))select('tasks')
      if(change.action==='CLOSE') select('scope')
      confirm('已记录 · '+actionLabels[change.action])
    }}/>}
  </div>
}
