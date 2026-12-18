import { useState } from 'react'
import { ArrowDown, ArrowRight, Boxes, Building2, CookingPot, GitFork, Store } from 'lucide-react'
import type { LotTrace, Run, Stats, Supplier } from '@/api/trace'
import { control, muted, panel } from './shared'

export function SupplierDistribution({suppliers,stats,search}:{
  suppliers: Supplier[]; stats: Stats; search: (name:string)=>void
}) {
  const byId = new Map(suppliers.map(s=>[s.id,s]))
  const rows = stats.distribution
  if (!rows?.length) return null
  return <section className="space-y-3 border-b pb-4">
    <div className="flex flex-wrap items-baseline justify-between gap-2">
      <h2 className="font-semibold">供应商分布</h2>
      <p className={muted}>当前范围 · {rows.length} 家有到货记录 · {stats.receipts} 张单据</p>
    </div>
    <p className={muted}>按内部批次数排序，含拒收批次。每个批次只计一次，调拨单不增加批次数。点击供应商按名称检索。</p>
    <div className="max-h-72 space-y-1 overflow-auto">
      {rows.map(row=>{
        const supplier = byId.get(row.supplierId)
        return supplier && <button key={row.supplierId} onClick={()=>search(supplier.name)}
          className="grid w-full items-center gap-2 rounded-lg p-2 text-left text-sm hover:bg-muted md:grid-cols-[minmax(10rem,1fr)_1.4fr_minmax(12rem,auto)]">
          <span className="break-all">{supplier.name}</span>
          <span className="flex items-center gap-2">
            <span className="h-2 flex-1 overflow-hidden rounded-full bg-muted">
              <span className="block h-full rounded-full bg-primary" style={{width:100*row.lots/rows[0].lots+'%'}}/>
            </span>
            <b className="min-w-14 text-right tabular-nums">{row.lots} 批</b>
          </span>
          <span className={muted+' flex items-center justify-end gap-1'}>{row.sites} 店 · {row.receipts} 单 · 缺批号 {row.missing} 批 <ArrowRight size={14}/></span>
        </button>
      })}
    </div>
  </section>
}

function Connector() {
  return <span aria-hidden className="self-center justify-self-center text-primary">
    <ArrowRight className="hidden md:block" size={18}/><ArrowDown className="md:hidden" size={16}/>
  </span>
}

export function TraceFlow({lot,open,site,sites,pick}: {
  lot:LotTrace;open:(run:Run)=>void;site:number;sites:Map<number,string>;pick:(site:number)=>void
}) {
  const [pending,select]=useState(false)
  const {receipts,hits,pending:candidates}=lot
  const rows=pending?candidates:hits
  const total=hits.reduce((sum,r)=>sum+Math.round(Number(r.used)*1000),0)/1000
  const node='min-w-0 space-y-2 rounded-xl border bg-background/70 p-3 text-sm'
  return <section className={panel+' min-w-0 space-y-3'} aria-label="批次流向图">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h3 className="flex items-center gap-2 font-semibold"><GitFork size={17} className="text-primary"/>批次流向图</h3>
      <span className={muted}>选择门店同步筛选下方收货与投料明细 · 选择锅次反查投料</span>
    </div>
    <div className="grid grid-cols-1 gap-1 md:grid-cols-[1fr_auto_1.2fr_auto_1.4fr] md:gap-2">
      <div className={node}>
        <p className={muted+' flex items-center gap-2'}><Building2 size={15}/>供应商与批次</p>
        <div className="break-all font-semibold">{lot.supplier}</div>
        <div className="flex items-center gap-2 break-all text-xs"><Boxes size={14} className="shrink-0 text-primary"/>{lot.code}</div>
      </div>
      <Connector/>
      <div className={node}>
        <label className={muted+' flex items-center gap-2'} htmlFor="flow-site"><Store size={15}/>到货门店</label>
        <select className={control+' px-2 py-1.5'} id="flow-site" value={site} onChange={e=>pick(Number(e.target.value))}>
          <option value={0}>全部 {sites.size} 家</option>
          {Array.from(sites,([id,name])=><option key={id} value={id}>{name}</option>)}
        </select>
        <div className={muted}>收货通过 {receipts.filter(r=>r.accepted&&!r.parentId).length} 单 · 调入 {receipts.filter(r=>r.parentId).length} 单 · 拒收 {receipts.filter(r=>!r.accepted).length} 单</div>
      </div>
      <Connector/>
      <div className={node}>
        <p className={muted+' flex items-center gap-2'}><CookingPot size={15}/>供餐记录</p>
        <div className="grid grid-cols-2 gap-1">
          {[false,true].map(candidate=><button key={String(candidate)} aria-pressed={pending===candidate}
            onClick={()=>select(candidate)} className={'rounded-lg border px-1 py-2 text-xs '+(pending!==candidate?'hover:bg-muted':
              candidate?'border-amber-500 bg-amber-500/10':'border-primary bg-primary/10')}>
            {candidate?'待核实':'已确认'} <b className="text-base">{candidate?candidates.length:hits.length}</b> 锅
          </button>)}
        </div>
        <p className={muted}>确认投料 {total} {lot.unit} · 不含候选锅次</p>
      </div>
    </div>
    <div className="flex max-h-28 flex-wrap gap-2 overflow-auto" aria-live="polite">
      {!rows.length && <span className={muted}>{pending?'当前范围没有待核实锅次':'暂无已登记的投料，不能据此排除使用。'}</span>}
      {rows.map(row=><button key={row.runId} onClick={()=>open(row)}
        className={'flex max-w-full items-center gap-2 rounded-lg border px-2.5 py-1.5 text-xs hover:bg-muted '+(pending?'border-dashed border-amber-500':'border-primary/30')}>
        <span className="truncate">{row.pot} · {row.dishName}</span>
        <span className="shrink-0 tabular-nums">{pending?'待查':row.used+' '+lot.unit}</span><ArrowRight className="shrink-0" size={13}/>
      </button>)}
    </div>
  </section>
}
