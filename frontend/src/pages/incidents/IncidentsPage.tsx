import { useDemoReader } from '@/lib/publicSite'
import { useCallback, useState, type FormEvent } from 'react'
import { ArrowLeft, ArrowRight, Check, ClipboardCheck, Plus, RefreshCw, Search, X } from 'lucide-react'
import { Link, useSearchParams } from 'react-router-dom'
import { Button } from '@/components/ui/button'
import { LedgerPage } from '@/pages/trace/LedgerPage'
import { PrepareRehearsal, TaskHint } from './Rehearsal'
import { useLatestQuery } from '@/hooks/useLatestQuery'
import { incidentApi } from '@/api/incidents'
import { scenes, type Ledger, type LotRow, type LotTrace, type Page, type Scene } from '@/api/trace'
import { InspectionLink } from '@/pages/inspection/InspectionEvidence'
import { useInspectionEvidence } from '@/pages/inspection/useInspectionEvidence'
import type { InspectionEvidenceVO } from '@/types'
import { RiskBadge } from '@/components/ui/risk-badge'
import { useTrace } from '@/pages/trace/useTrace'
import { control, Field, muted, panel, State, Tag } from '@/pages/trace/shared'
import { ScopePanel } from './ScopePanel'
import { useSave } from './useSave'
import { IncidentDetail } from './IncidentDetail'

const status={DRAFT:'待核实',ACTIVE:'处置中',CLOSED:'已结案',CANCELLED:'已撤销'}
type BoardProps={source:Ledger;admin:boolean;go:(id?:number|'new')=>void}

function Board({source,admin,go}:BoardProps) {
  const demoReader = useDemoReader()
  const [revision,reload]=useState(0)
  const [filter,choose]=useState('')
  const [scene,selectScene]=useState('')
  const [keyword,search]=useState('')
  const fetch=useCallback((s:AbortSignal)=>incidentApi.list(source,s),[source])
  const {data:rows,error}=useLatestQuery(fetch,0,revision)
  const retry=()=>reload(n=>n+1)
  const rehearsals=rows?.flatMap(r=>r.rehearsalScene?[r.rehearsalScene]:[])??[]
  const filtered=rows?.filter(r=>(!scene || scene===r.rehearsalScene) && (!filter || r.state===filter) && (r.title+' #'+r.id).includes(keyword.trim()))
  const active=rows?.filter(r=>r.state==='ACTIVE')??[]
  return <div className="space-y-4">
    {admin && source==='DEMO' && rows && rehearsals.length<7 && <PrepareRehearsal refresh={retry}/>}
    <section className={panel+' space-y-4'}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold">{(admin||demoReader)?'事件台账':'门店处置任务'}</h2>
          <p className={muted}>{(admin||demoReader)?'核对批次去向，跟进门店签收、处置和复核。':'仅显示分配给当前门店的任务，清点后请逐单提交凭证。'}</p>
        </div>
        <div className="flex gap-2">
          <Button size="sm" variant="outline" onClick={retry}><RefreshCw size={14}/>刷新</Button>
          {admin && <Button size="sm" onClick={()=>go('new')}><Plus size={16}/>新建事件</Button>}
        </div>
      </div>
      {!!rows?.length && <><div className="grid grid-cols-3 gap-2">
        {([['处置中事件',active.length],['待完成任务',active.reduce((n,r)=>n+r.tasks-r.approved,0)],['超时任务',active.reduce((n,r)=>n+r.overdue,0)]] as const).map(([label,n],i)=>
          <div key={label} className={'rounded-xl p-3 '+(i===2&&n?'bg-amber-500/10 text-amber-700 dark:text-amber-300':'bg-muted/60')}>
            <div className="text-xs">{label}</div><b className="text-2xl tabular-nums">{rows?n:'—'}</b>
          </div>)}
      </div>
      <div className="flex flex-wrap gap-2">
        <label className="relative min-w-0 flex-1"><Search size={15} className="absolute left-3 top-3 text-muted-foreground"/><input type="search" aria-label="搜索事件" placeholder="事件名称或编号" className={control+' pl-9'} value={keyword} onChange={e=>search(e.target.value)}/></label>
        {source==='DEMO' && !!rehearsals.length && <select aria-label="演练场景" className={control+' sm:w-auto'} value={scene} onChange={e=>selectScene(e.target.value)}>
          <option value="">全部场景</option>
          {rehearsals.map(s=><option key={s} value={s}>{scenes[s]}</option>)}
        </select>}
        <select aria-label="事件状态" className={control+' sm:w-auto'} value={filter} onChange={e=>choose(e.target.value)}>
          <option value="">全部状态</option>{Object.entries(status).map(([k,v])=><option key={k} value={k}>{v}</option>)}
        </select>
      </div></>}
      {!rows ? <State error={error} retry={retry}/> : !filtered?.length ?
        <div className="space-y-2 rounded-2xl border border-dashed px-3 py-10 text-center">
          <ClipboardCheck className="mx-auto text-primary" size={32}/>
          <p className="text-sm font-medium">{rows.length?'未找到匹配的事件':'当前账本暂无'+(admin?'事件':'处置任务')}</p>
          {!rows.length && <p className={muted}>{admin ?
            source==='DEMO'?'可以准备整组演练，也可以选择已验收的模拟批次单独立案。':'先按正式验收凭证核查批次，再由监管员立案。预览不会生成事件。':
            '只显示本店收到的任务，监管员派发后即可签收。'}</p>}
          {rows.length?<Button variant="link" onClick={()=>{choose('');search('');selectScene('')}}>清空筛选</Button>:<>
            <Button asChild variant="link"><Link to={'/trace?source='+source}>查看原料追溯 <ArrowRight size={14}/></Link></Button>
            {source==='FIELD' && <Button asChild size="sm" variant="outline"><Link to="/incidents?source=DEMO">进入模拟演练</Link></Button>}
          </>}
        </div> :
        <div className="divide-y">{filtered.map(r=><button key={r.id} className="flex w-full flex-wrap items-center gap-3 rounded-xl px-2 py-4 text-left hover:bg-muted/60" onClick={()=>go(r.id)}>
          <div className="min-w-0 flex-1">
            <div className="mb-1 flex flex-wrap items-center gap-2"><span className={muted}>#{r.id}</span><Tag warn={['DRAFT','ACTIVE'].includes(r.state)}>{status[r.state]}</Tag>
              <span className="text-xs font-medium"><TaskHint row={r}/></span>{r.overdue>0&&<Tag warn>{r.overdue} 家超时</Tag>}</div>
            <h3 className="break-all text-sm font-semibold">{r.title}</h3>
            <span className={muted}>范围 V{r.revision} · {r.updatedAt} 更新</span>
          </div>
          {r.tasks>0&&<div className="w-24 space-y-1 text-xs">复核 {r.approved} / {r.tasks} 家<div className="h-1.5 overflow-hidden rounded-full bg-muted"><div className="h-full bg-primary" style={{width:100*r.approved/r.tasks+'%'}}/></div></div>}
          <ArrowRight size={16} className="text-muted-foreground"/>
        </button>)}</div>}
    </section>
  </div>
}

function FromInspection({id,go}:{id:number;go:BoardProps['go']}) {
  const {data,error,reload}=useInspectionEvidence(id)
  if(!data) return <State error={error} retry={reload}/>
  if(data.source!=='ON_SITE'||!data.serving?.lots.length) return <section className={panel+' space-y-3'}>
    <h2 className="font-semibold">待人工核查</h2>
    <p className={muted}>未找到有效的现场巡检关联或实际投料，请先核对原始凭据。</p>
    <InspectionLink id={id}/>
  </section>
  return <CreateCase source="FIELD" initial={0} inspection={data} go={go}/>
}

function CreateCase({source,initial,go,inspection}:{source:Ledger;initial:number;go:BoardProps['go'];inspection?:InspectionEvidenceVO}) {
  const [selected,select]=useState<number[]>(initial?[initial]:[])
  const [query,search]=useState('')
  const [page,goto]=useState(1)
  const [rev,reload]=useState(0)
  const retry=()=>reload(n=>n+1)
  const demo=source==='DEMO'
  const inspectionId=inspection?.inspectionId
  const serving=inspection?.serving
  const lots=useTrace<Page<LotRow>>(inspection?null:source+'/lots?'+new URLSearchParams({q:query.trim(),page:String(page)}),rev,query.trim()?220:0)
  const initialLot=useTrace<LotTrace>(initial?source+'/lots/'+initial:null,rev)
  const fetch=useCallback(async(s:AbortSignal)=>{
    const result=await incidentApi.preview(source,selected,s,inspectionId)
    if(inspection && (!result.inspection || result.inspection.inspectionId!==inspectionId ||
        result.inspection.runId!==serving?.runId || result.inspection.level!==inspection.effectiveLevel ||
        result.inspection.reviewId!==inspection.reviews.at(-1)?.reviewId)) {
      throw new Error('巡检结论或供餐关联已变化，请重新打开巡检证据核对。')
    }
    return result
  },[selected,source,inspectionId,inspection,serving])
  const preview=useLatestQuery(selected.length?fetch:null,100,rev)
  const {busy,error,save}=useSave(source,go)
  function toggle(id:number) {
    select(ids=>ids.includes(id)?ids.filter(i=>i!==id):[...ids,id])
  }
  function submit(e:FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const form=new FormData(e.currentTarget)
    if(!preview.data) return
    void save(undefined,async()=>({...Object.fromEntries(form),lotIds:selected,digest:preview.data!.digest,inspectionId}))
  }
  return <div className="min-w-0 space-y-3">
    <Button size="sm" variant="ghost" disabled={busy} onClick={()=>go()}><ArrowLeft size={14}/>返回事件列表</Button>
    <div className="grid min-w-0 items-start gap-4 xl:grid-cols-[minmax(310px,0.82fr)_minmax(0,1.4fr)]">
      <fieldset disabled={busy} className={panel+' min-w-0 space-y-3'}>
        {inspection && serving ? <>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="font-semibold">现场巡检 #{inspectionId}</h2><RiskBadge level={inspection.effectiveLevel}/>
          </div>
          <div className="space-y-1 break-words text-sm">
            <b>{inspection.stallName} · {inspection.dishName}</b>
            <p>{scenes[serving.scene as Scene]} · {serving.meal} · {serving.pot}</p>
            <p className={muted}>{serving.startsAt.replace('T',' ')} 开始供餐</p>
          </div>
          <InspectionLink id={inspection.inspectionId}/>
          <h3 className="border-t pt-3 text-sm font-semibold">选择需核查的投料批次 · 已选 {selected.length} 批</h3>
          <p className={muted}>按现场凭证选择。实际投料不能证明原料就是风险成因。</p>
          {!serving.complete && <p className="text-xs text-amber-700 dark:text-amber-300">本锅投料尚未全部核实，以下仅列已登记的批次。</p>}
          {serving.lots.map(l=><label key={l.lotId} className="flex cursor-pointer items-center gap-3 rounded-xl border p-3 text-sm hover:bg-muted">
            <input type="checkbox" className="size-4 accent-primary" checked={selected.includes(l.lotId)}
              disabled={selected.length>=30 && !selected.includes(l.lotId)} onChange={()=>toggle(l.lotId)}/>
            <span className="min-w-0 flex-1 break-all"><b>{l.ingredient}</b><span className={'block '+muted}>{l.code}</span></span>
            <b>{l.quantity} {l.unit}</b>
          </label>)}
        </> : <>
        <h2 className="font-semibold">选择涉事批次 · {selected.length} / 30</h2>
        <p className={muted}>按内部编号或供应商核对。不同供应商可能使用同一包装批号，拒收和缺批号的记录需先核查。</p>
        {demo && <Button size="sm" variant="outline" onClick={()=>{search('D21-EGG');goto(1)}}>查找鸡蛋混批示例</Button>}
        <input type="search" className={control} aria-label="检索涉事批次" value={query} placeholder="内部编号、包装批号或供应商" onChange={e=>{search(e.target.value);goto(1)}}/>
        <div className="flex flex-wrap gap-1">
          {selected.map(id=><button type="button" key={id} className="inline-flex items-center gap-1 rounded-lg bg-primary/10 px-2 py-1 text-xs text-primary" onClick={()=>toggle(id)}>
            {preview.data?.scope.receipts.find(r=>r.lotId===id)?.code || lots.data?.rows.find(l=>l.lotId===id)?.code || (initial===id&&initialLot.data?.code) || '#'+id}<X size={12}/>
          </button>)}
        </div>
        {!lots.data?<State error={lots.error} retry={retry}/>:<>
          <div className="max-h-[26rem] divide-y overflow-y-auto">
            {lots.data.rows.map(l=>{
              const checked=selected.includes(l.lotId)
              return <button key={l.lotId} type="button" aria-pressed={checked}
                disabled={!l.externalCode||!l.acceptedDeliveries||(!checked&&selected.length>=30)} onClick={()=>toggle(l.lotId)}
                className={'flex w-full items-center gap-2 rounded-xl p-2 text-left disabled:opacity-50 '+(checked?'bg-primary/10':'hover:bg-muted')}>
                <span className={'flex h-4 w-4 shrink-0 items-center justify-center rounded border '+(checked?'border-primary bg-primary text-primary-foreground':'border-input')}>{checked&&<Check size={14}/>}</span>
                <span className="min-w-0 break-all"><b className="block text-sm">{l.ingredient} · {l.code}</b>
                  <span className={muted}>{l.supplier} · {l.externalCode||'未补证'} · {l.acceptedDeliveries?'余 '+l.available+' '+l.unit:'仅有拒收记录'}</span>
                </span>
              </button>
            })}
            {!lots.data.rows.length && <State empty="没有可选批次，请先在追溯页登记验收"/>}
          </div>
          <div className="flex items-center justify-between gap-2">
            <Button size="sm" variant="outline" disabled={page===1} onClick={()=>goto(page-1)}>上一页</Button>
            <span className={muted}>第 {page} 页 / 共 {lots.data.total} 批</span>
            <Button size="sm" variant="outline" disabled={page*12>=lots.data.total} onClick={()=>goto(page+1)}>下一页</Button>
          </div>
        </>}
        </>}
      </fieldset>
      <div className="grid min-w-0 gap-4">
        <form className={panel+' space-y-3'} onSubmit={submit}>
          <div className="flex flex-wrap items-center justify-between gap-2"><h2 className="font-semibold">事件登记</h2><Tag warn={demo}>{demo?'内部演练':'正式账本'}</Tag></div>
          <Field label="事件名称"><input name="title" className={control} required maxLength={120} placeholder="例如 鸡蛋供应批次复查"/></Field>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="线索来源">{inspection?<input name="origin" readOnly value="现场巡检" className={control}/>:
              <select name="origin" className={control}>{['供应商通知','门店自查','现场线索（手工登记）','消费者反馈','监管核查','其他'].map(x=><option key={x}>{x}</option>)}</select>}</Field>
            <Field label="负责人"><input name="owner" className={control} maxLength={80} required placeholder="负责人或处置小组"/></Field>
          </div>
          <Field label="线索与核实依据"><textarea rows={3} name="clue" required className={control} maxLength={600} placeholder="填写来源凭证、发现时间和需核查的问题"/></Field>
          <p className={muted}>登记时留存下方范围快照。确认派发后才限制领用，公告须另行审核。</p>
          {error && <div role="alert" className="text-sm text-destructive">{error}</div>}
          <div className="flex flex-wrap gap-2">
            <Button type="submit" disabled={!preview.data||busy}>{busy?'正在登记…':'保存立案'}</Button>
            <Button type="button" disabled={!selected.length||busy} variant="outline" onClick={retry}>刷新范围</Button>
          </div>
        </form>
        {preview.data?<ScopePanel source={source} scope={preview.data.scope}/>:<div className={panel}><State error={preview.error} retry={retry} empty={selected.length?undefined:'选择批次后，在此预览影响范围'}/></div>}
      </div>
    </div>
  </div>
}

export default function IncidentsPage() {
  return <LedgerPage module="incidents">{(source,admin)=><IncidentWorkspace source={source} isAdmin={admin}/>}</LedgerPage>
}

function IncidentWorkspace({source,isAdmin}:{source:Ledger;isAdmin:boolean}) {
  const demoReader = useDemoReader()
  const [params,set]=useSearchParams()
  const id=Number(params.get('id'))
  const create=isAdmin && params.get('new')==='1'
  const inspection=Number(params.get('inspection'))
  const go=(next?:number|'new')=>set(next==='new'?{source,new:'1'}:next?{source,id:String(next)}:{source})
  return <div className="min-w-0 space-y-4" key={source}>
    {source==='DEMO'&&<p className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-2 text-sm text-amber-700 dark:text-amber-300">{demoReader?'模拟演练 · 可查阅影响范围、门店回执和处置进度。':'模拟演练 · 数据与正式账本隔离，监管员可代演门店操作，公告仅供预览。'}</p>}
    {create && params.has('inspection') ? (
      source==='FIELD' && Number.isSafeInteger(inspection) && inspection>0 ?
        <FromInspection key={inspection} id={inspection} go={go}/> : <State error="请从正式账本的现场巡检进入核查"/>
    ) : create?<CreateCase source={source} key={params.get('lot')} initial={Number(params.get('lot'))} go={go}/>:id>0?
      <IncidentDetail key={id} source={source} admin={isAdmin} id={id} back={()=>go()}/>:<Board source={source} admin={isAdmin} go={go}/>}
  </div>
}
