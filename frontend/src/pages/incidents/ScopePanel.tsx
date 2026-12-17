import { useState } from 'react'
import { Link } from 'react-router-dom'
import { ArrowUpRight, Download, PackageSearch } from 'lucide-react'
import { Button } from '@/components/ui/button'
import type { Ledger } from '@/api/trace'
import { scenes } from '@/api/trace'
import type { Scope, Detail } from '@/api/incidents'
import { incidentApi } from '@/api/incidents'
import { muted, panel, Tag } from '@/pages/trace/shared'

function download(name:string, data:string, type:string) {
  const link=document.createElement('a')
  link.href=URL.createObjectURL(new Blob([data],{type}))
  link.download=name
  link.click()
  window.setTimeout(()=>URL.revokeObjectURL(link.href),1000)
}

function exportList(source:Ledger, scope:Scope) {
  const lots=new Map(scope.receipts.map(r=>[r.lotId,r]))
  const rows:unknown[][]=[['账本','门店','类别','内部批次','原料','验收单ID','原单ID','凭证','入库或调入','结余','已退','锅次ID','锅次','供餐开始','菜品','实际投料','单位']]
  for(const r of scope.receipts) rows.push([source,r.stallName,r.parentId?'调入':'验收',r.code,r.ingredient,r.receiptId,
    r.parentId,r.ticket,r.quantity,r.available,r.returned,'','','','','',r.unit])
  for (const run of scope.runs) for (const m of run.matches) {
    const r=lots.get(m.lotId)!
    rows.push([source,run.stallName,m.receiptId?'已登记':'待核实',r.code,r.ingredient,m.receiptId,'','','','','',
      run.runId,run.pot,run.startsAt,run.dishName,m.used,r.unit])
  }
  function quote(value:unknown) {
    const s=String(value??'')
    return '"'+(/^[\s]*[=+@-]/.test(s)?"'":'')+s.replaceAll('"','""')+'"'
  }
  download('内部核对清单-'+source+'.csv','\uFEFF'+rows.map(r=>r.map(quote).join(',')).join('\r\n'),'text/csv;charset=utf-8')
}

export function ExportCase({source,info}:{source:Ledger;info:Detail}) {
  const [busy,setBusy]=useState(false)
  const [failed,setFailed]=useState(false)
  async function save() {
    setBusy(true);setFailed(false)
    try {
      const history=[]
      for(let n=1;n<info.revision;n++) {
        const {scope,tasks,evidence,savedAt}=await incidentApi.detail(source,info.id,n)
        history.push({revision:n,savedAt,scope,tasks,evidence})
      }
      const current=await incidentApi.detail(source,info.id)
      if(current.version!==info.version) throw Error()
      download('事件复盘-'+source+'-'+info.id+'.json',JSON.stringify({source,history,current},null,2),'application/json')
    } catch { setFailed(true) } finally { setBusy(false) }
  }
  return <><Button variant="outline" size="sm" disabled={busy} onClick={save}><Download size={14}/>{busy?'正在导出…':'导出内部复盘'}</Button>
    {failed && <span className="text-xs text-destructive">导出失败，请刷新后重试</span>}</>
}

export function ScopePanel({source,scope,heading='影响范围',canExport=true,onProof}:{
  source:Ledger;scope:Scope;heading?:string;canExport?:boolean;onProof?:(id:number)=>void
}) {
  const [filter,setFilter]=useState<'all'|'pending'>('all')
  const lots=new Map(scope.receipts.map(r=>[r.lotId,r]))
  const runs=scope.runs.filter(r=>filter==='all'||r.matches.some(m=>!m.receiptId))
  return <section className={panel+' min-w-0 space-y-4'} aria-label={heading}>
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h2 className="flex items-center gap-2 text-base font-semibold"><PackageSearch size={18} className="text-primary"/>{heading}</h2>
      {canExport && <Button size="sm" variant="outline" onClick={()=>exportList(source,scope)}><Download size={14}/>导出核对清单</Button>}
    </div>
    <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
      {([['关联批次',lots.size],['涉及门店',scope.siteCount],['确认使用',scope.confirmed],['待核实',scope.pending]] as const).map(([label,value],idx)=>
        <div key={label} className={'rounded-xl px-3 py-2.5 '+(idx===3 && value?'bg-amber-500/10 text-amber-700 dark:text-amber-300':'bg-muted/60')}>
          <div className="text-xs">{label}</div><b className="mt-1 inline-block text-2xl tabular-nums">{value}</b>
          <span className="ml-1 text-xs">{['批','家','锅','锅'][idx]}</span>
        </div>)}
    </div>
    <div className="space-y-2 rounded-xl border border-primary/20 bg-primary/5 p-3">
      {Object.entries(scope.totals).map(([unit,t])=><div key={unit} className="grid grid-cols-2 gap-2 text-sm tabular-nums sm:grid-cols-4">
        <span>原始收货 {t.incoming} {unit}</span><b>已投料 {t.used} {unit}</b><b>账面结余 {t.available} {unit}</b><span>已退货 {t.returned} {unit}</span>
      </div>)}
      <p className={muted}>调拨不重复计算进货。已退量含事件前退货，结余须现场清点。投料记录无法推断实际就餐人数。</p>
      {scope.pending>0 && <p className="text-xs text-amber-700 dark:text-amber-300">
        每栏按锅次去重。同一锅可能已确认使用一批原料，另有一批待核实，两栏不能直接相加。
      </p>}
    </div>
    <details open className="group">
      <summary className="cursor-pointer text-sm font-semibold">验收与流转 · {scope.receipts.length} 单</summary>
      <div className="mt-2 max-h-72 divide-y overflow-y-auto">
        {scope.receipts.map(r=><div key={r.receiptId} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
          <div className="min-w-0 break-all">
            <Link to={`/trace?source=${source}&lot=${r.lotId}`} className="font-medium text-primary hover:underline">{r.ingredient} · {r.code} <ArrowUpRight size={14} className="inline"/></Link>
            <div className={muted}>{r.supplier} · 包装 {r.externalCode} · {r.stallName} · 验收单 #{r.receiptId}　{r.ticket}</div>
            <div className={muted}>{r.receivedAt} {r.parentId && ' · 由验收单 #'+r.parentId+' 调入'}</div>
          </div>
          <div className="text-xs tabular-nums">收 {r.quantity} · 余 {r.available} · 退 {r.returned} {r.unit}</div>
        </div>)}
      </div>
      {scope.returns.map(r=><p key={r.eventId} className={muted+' break-all'}>退货流水 #{r.eventId} · 验收单 #{r.receiptId} · 凭证 {r.ticket} · 数量 {r.quantity} · {r.occurredAt}</p>)}
    </details>
    <div className="border-t pt-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-semibold">供餐去向 · 按锅次去重</h3>
        <button type="button" className="text-xs text-primary hover:underline" onClick={()=>setFilter(filter==='all'?'pending':'all')}>{filter==='all'?'只看待核实':'查看全部锅次'}</button>
      </div>
      <p className={muted}>候选批次来自到货时间和当时配方，未计入已用量。一锅可能已确认一个批次，另一个仍待核实。缺少配送或销售记录的下游去向需另查。</p>
      <div className="max-h-80 divide-y overflow-y-auto">
        {runs.map(r=><div key={r.runId} className="space-y-1 py-3 text-sm">
          <Link to={`/trace?source=${source}&run=${r.runId}`} className="break-all font-semibold hover:text-primary">{r.pot} · {r.dishName} <ArrowUpRight className="inline" size={14}/></Link>
          <p className={muted}>{r.stallName} · {scenes[r.scene]} · {r.meal} · {r.startsAt} 至 {r.endsAt} · 投料版本 {r.revision}{r.inspectionId?' · 现场巡检 #'+r.inspectionId:''}</p>
          <div className="flex flex-wrap gap-1">
            {r.matches.map(m=><Tag key={m.lotId+'-'+m.receiptId} warn={!m.receiptId}>{lots.get(m.lotId)?.code} {m.receiptId?m.used+' '+lots.get(m.lotId)?.unit+' · 单 #'+m.receiptId:'待核实'}</Tag>)}
            {onProof && r.matches.some(m=>!m.receiptId) && <Button variant="outline" size="sm" onClick={()=>onProof(r.runId)}>补录历史用量</Button>}
          </div>
        </div>)}
        {!runs.length && <div className={muted+' py-3'}>当前范围没有匹配的锅次。</div>}
      </div>
    </div>
  </section>
}
