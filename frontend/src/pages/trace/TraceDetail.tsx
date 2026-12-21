import { useDemoReader } from '@/lib/publicSite'
import { useState } from 'react'
import { ArrowRight, ArrowRightLeft, CirclePause, History, PackageCheck, PencilLine, ShieldCheck, Undo2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Link } from 'react-router-dom'
import { InspectionLink } from '@/pages/inspection/InspectionEvidence'
import { scenes, type HistoryRow, type Ledger, type LotTrace, type Run, type RunTrace } from '@/api/trace'
import { muted, panel, RunLabel, Tag } from './shared'
import type { Action } from './TraceForm'
import { TraceFlow } from './TraceFlow'

const actions: Record<string,string> = {
  RECEIVE: '进货验收', TRANSFER: '调拨', RETURN: '退货', CONFIRM: '补证', PAUSE: '暂停领用',
  RESUME: '恢复领用', SERVE: '登记供餐', REVISE: '更正投料', LINK: '调整巡检关联', RECONCILE: '事件历史补证',
}
export type Focus = {type: 'runs'|'lots'; id: number}
type Props = { admin: boolean; open: (v: Focus) => void; edit: (action: Action) => void }

function Events({history}: {history: HistoryRow[]}) {
  return <details className={panel}>
    <summary className="cursor-pointer text-sm font-medium"><History className="mr-2 inline" size={16}/>操作记录 · {history.length}</summary>
    <div className="mt-3 max-h-72 divide-y overflow-y-auto">
      {history.map((e,i) => <div key={i} className="grid gap-1 py-2 text-sm">
        <div>{actions[e.action] || e.action} {e.ticket} {e.quantity && ' · '+ e.quantity} {e.reason && ' · '+e.reason}</div>
        {e.occurredAt && <div className={muted}>原验收单 #{e.targetId} · 实际发生 {e.occurredAt.replace('T',' ')}</div>}
        {e.action==='CONFIRM' && e.targetId!==e.resultId && <div className={muted}>原批次 #{e.targetId} 已按凭证合并</div>}
        {e.items && <div className={muted}>{(JSON.parse(e.items) as {receiptId:number;quantity:number}[]).map(item=>`验收单 #${item.receiptId} 用量 ${item.quantity}`).join('，')}</div>}
        <div className={muted}>{e.createdAt} · {e.operatorId ? '操作员 #'+e.operatorId : '模拟生成'}</div>
      </div>)}
    </div>
  </details>
}

const incidentStates={DRAFT:'待核实',ACTIVE:'处置中',CLOSED:'已结案',CANCELLED:'已撤销'}
export function LotPanel({lot:batch, open, edit, admin, source}: Props & {lot: LotTrace; source: Ledger}) {
  const demoReader = useDemoReader()
  const [site,pick]=useState(0)
  const inSite=(row:{stallId:number})=>row.stallId===site
  const lot=site?{...batch,receipts:batch.receipts.filter(inSite),hits:batch.hits.filter(inSite),pending:batch.pending.filter(inSite)}:batch
  const sites=new Map(batch.receipts.map(r=>[r.stallId,r.stallName]))
  const pauseAction=lot.manualPaused ? (lot.held?'解除手动暂停':'恢复领用') : (lot.held?'另设手动暂停':'暂停领用')
  const total = lot.hits.reduce((sum,row) => sum + Math.round(Number(row.used)*1000),0) / 1000
  const partial = lot.hits.filter(h=>!h.complete).length
  function row(run: Run) {
    return <button type="button" key={run.runId} className="flex w-full flex-wrap items-center justify-between gap-3 rounded-lg p-2 text-left text-sm hover:bg-muted" onClick={()=>open({type:'runs',id:run.runId})}>
      <RunLabel run={run}/>
      <div className="flex items-center gap-2">
        {run.used != null && <b>{run.used} {lot.unit}</b>}
        {!run.complete && <Tag warn>记录未齐</Tag>}
        <ArrowRight size={16}/>
      </div>
    </button>
  }
  return <div className="grid min-w-0 grid-cols-1 gap-4">
    <div className={panel+' space-y-3'}>
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="break-all text-xl font-semibold">{lot.ingredient} · {lot.externalCode || '缺外包装批号'}</h2>
        <Tag warn={!lot.externalCode || !!lot.paused}>{lot.paused?'已暂停':lot.externalCode?'批号已登记':'待核实'}</Tag>
      </div>
      <p className={muted+' break-all'}>{lot.supplier} · {lot.supplierCode}　内部编号 {lot.code}</p>
      {admin && <div className="flex flex-wrap gap-2">
        {!lot.externalCode && <Button size="sm" onClick={()=>edit({type:'confirm',lot})}><ShieldCheck size={14}/>补录批号</Button>}
        <Button size="sm" variant="outline" onClick={()=>edit({type:'lotState',lot})}><CirclePause size={14}/>{pauseAction}</Button>
        {lot.externalCode && lot.receipts.some(r=>r.accepted) && <Button size="sm" asChild>
          <Link to={`/incidents?source=${source}&new=1&lot=${lot.lotId}`}>发起事件核查 <ArrowRight size={14}/></Link>
        </Button>}
      </div>}
      {!!lot.held && <p className="text-sm text-amber-700 dark:text-amber-300">该批次受事件限制，账面结余暂停领用。手动暂停与事件限制分别解除。</p>}
      {!!lot.incidents?.length && <div className="max-h-32 space-y-1 overflow-auto border-t pt-2">
        {lot.incidents.map(row=><Link key={row.id} to={'/incidents?source='+source+'&id='+row.id}
          className="flex items-center gap-2 rounded-lg p-1 text-sm hover:bg-muted">
          <span className="shrink-0 text-muted-foreground">{incidentStates[row.state]}</span>
          <span className="min-w-0 break-words font-medium text-primary">关联事件 #{row.id} · {row.title}</span>
          <ArrowRight size={15} className="shrink-0"/>
        </Link>)}
      </div>}
    </div>
    <TraceFlow lot={lot} site={site} sites={sites} pick={pick} open={run=>open({type:'runs',id:run.runId})}/>
    <div className="grid grid-cols-1 items-start gap-4 xl:grid-cols-[1fr_1.3fr]">
      <section className={panel+' min-w-0'}>
        <h3 className="flex items-center gap-2 font-semibold"><PackageCheck size={18} className="text-primary"/>到货与流转 · {lot.receipts.length} 单</h3>
        <div className="mt-3 max-h-[550px] divide-y overflow-y-auto">
          {lot.receipts.map(r=><div key={r.receiptId} className="space-y-2 py-3 text-sm">
            <div className="flex flex-wrap items-center justify-between gap-2"><strong>{r.stallName}</strong><Tag warn={!r.accepted}>{r.accepted ? r.parentId?'已调入':'通过' : '拒收'}</Tag></div>
            <div className={muted+' break-all'}>验收单 #{r.receiptId} · {r.ticket} {r.parentId && ' · 原单 #'+r.parentId}<br/>{r.receivedAt}</div>
            <div>收货 {r.quantity} · {lot.paused || !lot.externalCode || !r.accepted ? '账面结余' : '可用'} {r.available} · 退回 {r.returned} {lot.unit}</div>
            {!demoReader && r.available>0 && <div className="flex flex-wrap gap-2">
              {admin && !!lot.externalCode && !lot.paused && <Button size="sm" variant="outline" onClick={()=>edit({type:'transfer',receipt:r,lot})}><ArrowRightLeft size={14}/>调拨</Button>}
              <Button size="sm" variant="outline" onClick={()=>edit({type:'return',receipt:r,lot})}><Undo2 size={14}/>退货</Button>
            </div>}
          </div>)}
        </div>
      </section>
      <section className={panel+' min-w-0 space-y-4'}>
        <h3 className="font-semibold">确认使用 · {lot.hits.length} 锅 · 共 {total} {lot.unit}</h3>
        {partial>0 && <p className={muted}>其中 {partial} 锅已确认用到本批，但其他投料还未核对完。</p>}
        <div className="max-h-96 divide-y overflow-y-auto">{lot.hits.map(row)}</div>
        {!lot.hits.length && <p className={muted}>没有找到明确的投料记录，无法据此排除使用。</p>}
        <div className="border-t pt-4">
          <h3 className="font-semibold">另有 {lot.pending.length} 锅待核实</h3>
          <p className={muted}>同一门店到货后，配方包含该原料且未核对完整的供餐记录。未登记的供餐不在查询范围内。</p>
          <div className="mt-2 max-h-80 divide-y overflow-y-auto">{lot.pending.map(row)}</div>
        </div>
      </section>
    </div>
    <Events history={lot.history}/>
  </div>
}

export function RunPanel({run, edit, open, admin, field, candidate}: Props & {run: RunTrace; field: boolean; candidate?: number}) {
  const demoReader = useDemoReader()
  const recipe = JSON.parse(run.recipe) as {id:number; name:string; proportion?:string}[]
  return <div className="grid min-w-0 gap-4">
    <section className={panel+' space-y-4'}>
      <div className="flex flex-wrap items-start justify-between gap-4">
        <RunLabel run={run}/>
        <Tag warn={!run.complete}>{run.complete?'投料已核实':'待核实'} · 第 {run.revision} 版</Tag>
      </div>
      <div className="flex flex-wrap gap-2">
        {!demoReader && <Button size="sm" onClick={()=>edit({type:'revise',run})}><PencilLine size={14}/>补录 / 更正</Button>}
        {field && run.inspectionId != null && <InspectionLink id={run.inspectionId}/>}
        {field && admin && <Button size="sm" variant="outline" onClick={()=>edit({type:'review',run,candidate})}>
          {run.inspectionId?'调整巡检关联':candidate?'核对并关联巡检 #'+candidate:'关联现场巡检'}
        </Button>}
      </div>
      <div className="space-y-2 border-t pt-3">
        <div className="text-sm font-semibold">登记时的配方 · {scenes[run.scene]}</div>
        <div className="flex flex-wrap gap-2">{recipe.map(r=>
          <Tag key={r.id} warn={!run.items.some(item=>item.ingredientId===r.id)}>{r.name} {r.proportion}</Tag>)}</div>
        <p className={muted}>配方仅供核对，未登记的原料以琥珀色标记。实际批次与用量见下方投料单。</p>
      </div>
    </section>
    <section className={panel}>
      <h3 className="mb-3 font-semibold">实际投料 · {run.items.length} 笔</h3>
      {!run.items.length && <p className={muted}>还没有投料凭据，请联系门店核实。</p>}
      <div className="divide-y">{run.items.map(i=><button type="button" key={i.receiptId} onClick={()=>open({type:'lots',id:i.lotId})}
        className="flex w-full flex-wrap items-center justify-between gap-3 rounded-lg p-3 text-left text-sm hover:bg-muted">
        <div className="min-w-0 break-all">
          <div className="font-semibold">{i.ingredient} · {i.externalCode} {!!i.paused && <Tag warn>已暂停</Tag>}</div>
          <p className={muted}>{i.supplier} · 验收单 #{i.receiptId} · {i.ticket} · {i.receivedAt}</p>
        </div>
        <div className="flex items-center gap-3"><b>{i.used} {i.unit}</b><ArrowRight size={16}/></div>
      </button>)}</div>
    </section>
    <Events history={run.history}/>
  </div>
}
