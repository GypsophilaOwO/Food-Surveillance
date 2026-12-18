import { useRef, useState, type FormEvent } from 'react'
import { LoaderCircle, Plus, Trash2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { localTime, meals, scenes, traceApi, units, type Ledger, type Kitchen, type LotTrace, type Options,
  type Receipt, type RunTrace, type Stock, type Supplier } from '@/api/trace'
import { control, Field, muted, RunLabel, State, Tag } from './shared'
import { useTrace } from './useTrace'
import { ReceiptImport } from './ReceiptImport'

export type Action = { type: 'receive' | 'supplier' | 'serve' | 'import' }
  | { type: 'supplierState'; supplier: Supplier }
  | { type: 'lotState' | 'confirm'; lot: LotTrace }
  | { type: 'transfer' | 'return'; receipt: Receipt; lot: LotTrace }
  | { type: 'revise'; run: RunTrace }
  | { type: 'review'; run: RunTrace; candidate?: number }
type Send = (path: string, body: object) => void
const titles = { receive: '进货验收', import: '批量验收', supplier: '新增供应商', serve: '登记供餐', supplierState: '调整供应商状态',
  lotState: '调整批次状态', confirm: '核实外包装批号', transfer: '调拨至其他门店', return: '退回原料',
  revise: '补录与更正投料', review: '关联现场巡检' }

function Place({options, site, select, except}: {options: Options; site: number; select: (v: number) => void; except?: number}) {
  return <Field label={except ? '调入门店 / 档口' : '门店 / 档口'}>
    <select required className={control} value={site || ''} onChange={e => select(Number(e.target.value))}>
      <option value="">请选择</option>
      {options.sites.filter(s => s.status === 1 && s.id !== except).map(s =>
        <option key={s.id} value={s.id}>{s.venue} · {s.name}</option>)}
    </select>
  </Field>
}

function Reason() {
  return <Field label="操作原因与核实依据"><textarea required maxLength={300} name="reason" rows={2} className={control} placeholder="填写单据依据或更正原因，保留在操作记录中" /></Field>
}

function quantityStep(unit?: string) {
  return unit && ['枚','件','袋'].includes(unit) ? 1 : 0.001
}

function Amount({unit, max}: {unit: string; max?: number}) {
  const step = quantityStep(unit)
  return <Field label={`数量（${unit}）`}><input className={control} type="number" required name="quantity" min={step} step={step} max={max ?? 999999999999} /></Field>
}

function BasicForm({action, options, site, send}: {action: Action; options: Options; site: number; send: Send}) {
  const [place, choose] = useState(action.type === 'transfer' ? 0 : site)
  const [material, setMaterial] = useState(0)
  const preset = options.materials.find(m => m.id === material)?.unit
  const [chosen, chooseUnit] = useState('克')
  const unit = preset || chosen
  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const data = new FormData(e.currentTarget)
    const field = (name: string) => String(data.get(name) ?? '').trim()
    const reason = field('reason')
    const quantity = Number(field('quantity'))
    const ticket = field('ticket')
    switch (action.type) {
      case 'supplier': return send('suppliers', {code: field('code'), name: field('name')})
      case 'receive': return send('receipts', {stallId: place, supplierId: Number(field('supplier')), ingredientId: material,
        unit, externalCode: field('external'), receivedAt: field('time'), ticket, accepted: field('accepted') === 'yes', quantity})
      case 'supplierState': return send(`suppliers/${action.supplier.id}/state`, {enabled: !action.supplier.active, reason})
      case 'lotState': return send(`lots/${action.lot.lotId}/state`, {enabled: !!action.lot.manualPaused, reason})
      case 'confirm': return send(`lots/${action.lot.lotId}/confirm`, {externalCode: field('external'), reason})
      case 'review': return send(`runs/${action.run.runId}/review`, {inspectionId: Number(field('inspection')) || null, reason})
      case 'transfer': case 'return':
        return send(`receipts/${action.receipt.receiptId}/${action.type}`, {
          destination: action.type === 'transfer' ? place : null, ticket, occurredAt: field('time'), quantity, reason,
        })
    }
  }
  const isMove = action.type === 'transfer' || action.type === 'return'
  return <form id="trace-write" className="grid gap-4" onSubmit={submit}>
    {action.type === 'supplier' && <>
      <Field label="供应商编号"><input className={control} required name="code" maxLength={48} /></Field>
      <Field label="供应商名称"><input className={control} required name="name" maxLength={120} /></Field>
    </>}
    {action.type === 'supplierState' && <p>将{action.supplier.active ? '停用' : '启用'} {action.supplier.name}。历史单据会保留。</p>}
    {action.type === 'lotState' && <p>将为 {action.lot.ingredient} 批次 {action.lot.externalCode || action.lot.code} {action.lot.manualPaused ? '解除手动暂停' : '设置手动暂停'}。对全部接收门店生效，已有事件限制独立保留。</p>}
    {action.type === 'review' && <>
      <RunLabel run={action.run}/>
      <Field label="现场巡检单号"><input className={control} type="number" name="inspection" min={1} defaultValue={action.run.inspectionId ?? action.candidate} required={!action.run.inspectionId}/></Field>
      <p className={muted}>仅关联同门店、同菜品、同日的现场模型记录，每张巡检单只关联一锅。更换关联前请先清空原单号，填写依据并保存解除。</p>
    </>}
    {action.type === 'receive' && <>
      <Place site={place} options={options} select={choose}/>
      <Field label="供应商"><select required name="supplier" className={control} defaultValue="">
        <option value="">选择在用供应商</option>
        {options.suppliers.filter(s => s.active).map(s => <option key={s.id} value={s.id}>{s.name} · {s.code}</option>)}
      </select></Field>
      <Field label="原料"><select required className={control} value={material || ''} onChange={e => setMaterial(Number(e.target.value))}>
        <option value="">选择标准原料</option>
        {options.materials.map(i => <option key={i.id} value={i.id}>{i.name}</option>)}
      </select></Field>
      <div className="grid grid-cols-2 gap-3">
        <Field label={preset ? '固定计量单位' : '首次登记后固定单位'}>
          <select className={control} value={unit} disabled={!!preset} onChange={e => chooseUnit(e.target.value)}>
            {units.map(u => <option key={u}>{u}</option>)}
          </select>
        </Field>
        <Amount unit={unit}/>
      </div>
      <Field label="验收结果"><select required className={control} name="accepted" defaultValue="">
        <option value="">选择验收结果</option><option value="yes">验收通过</option><option value="no">拒收</option>
      </select></Field>
    </>}
    {(action.type==='receive' || action.type==='confirm') &&
      <Field label="外包装批号"><input required={action.type==='confirm'} name="external" className={control} maxLength={100} placeholder="缺少批号的到货单将待核实，暂不可领用" /></Field>}
    {action.type==='confirm' && <p className={muted}>请核对 {action.lot.supplier} 供应的 {action.lot.ingredient}。若供应商、原料和批号与已有批次相同，这张验收单会归入已有批次，保留原内部编号和操作记录。</p>}
    {isMove && <>
      <div>{action.receipt.stallName} · {action.lot.ingredient} · {action.type==='return'?'账面结余':'可调拨'} {action.receipt.available} {action.lot.unit}</div>
      {action.type==='transfer' && <Place options={options} site={place} except={action.receipt.stallId} select={choose}/>}
      <Amount unit={action.lot.unit} max={action.receipt.available}/>
      {action.type==='return' && <p className={muted}>同一验收单的每张退货凭证只能登记一次。分次退货请使用各自的凭证编号。</p>}
    </>}
    {(isMove || action.type==='receive') && <div className="grid gap-3 sm:grid-cols-2">
      <Field label="凭证 / 单据编号"><input required className={control} name="ticket" maxLength={120}/></Field>
      <Field label={isMove ? '实际操作时间' : '到货时间'}><input type="datetime-local" required className={control} name="time" defaultValue={localTime()} /></Field>
    </div>}
    {action.type!=='receive' && action.type!=='supplier' && <Reason/>}
  </form>
}

type Line = { id: number; receiptId: number; qty: string }

function ServingForm({source, options, site, run, send}: {
  source: Ledger; options: Options; site: number; run?: RunTrace; send: Send
}) {
  const [place, choose] = useState(run?.stallId || site)
  const kitchen = useTrace<Kitchen>(place ? `${source}/kitchen?stallId=${place}` : null)
  const [dish, setDish] = useState(run?.dishId || 0)
  const [time, setTime] = useState(run?.startsAt.replace(' ', 'T') || localTime())
  const [defaultEnd] = useState(() => localTime(new Date(Date.now()+3600000)))
  const [lines, setLines] = useState<Line[]>(() => run?.items.map(i => ({id: i.ingredientId, receiptId: i.receiptId, qty: String(i.used)})) || [])
  const [complete, setComplete] = useState(!!run?.complete)
  const recipe: {id: number; name: string}[] = run ? JSON.parse(run.recipe) :
    (kitchen.data?.recipes || []).filter(r => r.dishId === dish && r.id).map(r => ({id: r.id!, name: r.name!}))
  const available = new Map<number, Stock>()
  run?.items.forEach(i => available.set(i.receiptId,i))
  kitchen.data?.stock.forEach(i => {
    if (i.receivedAt.replace(' ','T') <= (time.length===16 ? time+':00' : time)) available.set(i.receiptId,i)
  })
  const stocks = Array.from(available.values())
  const covered = recipe.filter(r => lines.some(l => l.id===r.id && available.has(l.receiptId) && Number(l.qty)>0)).length
  function change(i: number, patch: Partial<Line>) {
    setComplete(false)
    setLines(current => current.map((l,index) => index===i ? {...l,...patch} : l))
  }
  function add(id: number) {
    setComplete(false)
    setLines(current => [...current,{id, receiptId: 0, qty: ''}])
  }
  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const data = new FormData(e.currentTarget)
    const items = lines.map(l => ({receiptId: l.receiptId, quantity: Number(l.qty)}))
    if (run) send(`runs/${run.runId}/revise`, {revision: run.revision, reason: data.get('reason'), items, complete})
    else send('runs',{stallId: place, dishId: dish, startsAt: time, endsAt: data.get('end'), pot: data.get('pot'),
      scene: data.get('scene'), meal: data.get('meal'), items, complete})
  }
  return <form className="grid gap-4" id="trace-write" onSubmit={submit}>
    {run ? <RunLabel run={run}/> : <div className="grid gap-3 sm:grid-cols-2">
      <Place site={place} options={options} select={id => { choose(id); setDish(0); setLines([]); setComplete(false) }} />
      <Field label="供餐场景"><select required name="scene" className={control} defaultValue="">
        <option value="">请选择实际业态</option>
        {Object.entries(scenes).map(([k,v]) => <option key={k} value={k}>{v}</option>)}
      </select></Field>
      <Field label="菜品"><select required value={dish || ''} className={control} onChange={e => { setDish(Number(e.target.value)); setLines([]); setComplete(false) }}>
        <option value="">选择在售菜品</option>
        {Array.from(new Map(kitchen.data?.recipes.map(r => [r.dishId,r.dishName]))).map(([k,v]) => <option key={k} value={k}>{v}</option>)}
      </select></Field>
      <div className="grid grid-cols-2 gap-2">
        <Field label="餐次"><select name="meal" className={control}>{meals.map(m => <option key={m}>{m}</option>)}</select></Field>
        <Field label="锅次 / 出品编号"><input required className={control} maxLength={32} name="pot" placeholder="如 01"/></Field>
      </div>
      <Field label="开始供餐"><input type="datetime-local" required className={control} value={time}
        onChange={e => {setTime(e.target.value); setComplete(false)}}/></Field>
      <Field label="结束供餐"><input type="datetime-local" required className={control} name="end" min={time}
        defaultValue={defaultEnd}/></Field>
    </div>}
    {place > 0 && !kitchen.data && <State error={kitchen.error}/>}
    {dish > 0 && <div className="space-y-3 rounded-xl bg-muted/45 p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <strong className="text-sm">投料明细 · 配方已登记 {covered}/{recipe.length}</strong>
        <Button size="sm" type="button" variant="outline" onClick={() => add(0)}><Plus size={14}/>添加投料</Button>
      </div>
      <p className={muted}>点选原料后指定实际验收单。一锅混用多批时，重复添加这项原料。仅列出供餐开始前已验收的可用库存。</p>
      <div className="flex flex-wrap gap-2">
        {recipe.map(r => <button type="button" key={r.id} className="rounded-lg border bg-card px-2 py-1 text-xs hover:border-primary" onClick={() => add(r.id)}>
          {lines.some(l => l.id===r.id && available.has(l.receiptId)) ? '✓ ' : '＋ '}{r.name}
        </button>)}
      </div>
      {lines.map((line,i) => {
        const stock = available.get(line.receiptId)
        const previous = run?.items.find(x => x.receiptId===line.receiptId)?.used ?? 0
        const limit = stock && Math.round(((stock.paused ? 0 : Number(stock.available)) + Number(previous)) * 1000) / 1000
        const step = quantityStep(stock?.unit)
        const choices = stocks.filter(s => !line.id || s.ingredientId===line.id)
        return <div key={i} className="grid items-end gap-2 border-t pt-3 sm:grid-cols-[1fr_120px_auto]">
          <Field label={line.id ? options.materials.find(m => m.id===line.id)?.name || stock?.ingredient || '原料' : '实际投料'}>
            <select className={control} required value={stock ? line.receiptId : ''} onChange={e=>{
              const receiptId = Number(e.target.value)
              change(i,{receiptId,id: available.get(receiptId)?.ingredientId || line.id,qty:''})
            }}>
              <option value="">{line.receiptId && !stock ? '原批次在此时不可用，请重选或调整时间' : choices.length ? '选择验收单和批次' : '暂无可用批次，请先验收'}</option>
              {choices.map(x => <option key={x.receiptId} value={x.receiptId}
                disabled={lines.some((l,k) => k!==i && l.receiptId===x.receiptId)}>
                {x.ingredient} · {x.externalCode} · {x.ticket} · {x.paused ? '已暂停' : '余 '+x.available+x.unit}
              </option>)}
            </select>
          </Field>
          <div className="flex items-end gap-2 sm:contents">
            <Field label={`用量 ${stock?.unit || ''}`}><input required className={control} type="number"
              min={step} step={step} max={limit} value={line.qty} onChange={e=>change(i,{qty:e.target.value})}/></Field>
            <Button type="button" variant="ghost" size="icon" aria-label="移除这笔投料" onClick={() => {
              setComplete(false)
              setLines(v=>v.filter((_,k)=>i!==k))
            }}><Trash2 size={16}/></Button>
          </div>
        </div>
      })}
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={complete} onChange={e=>setComplete(e.target.checked)}/>
        已核实全部实际投料 <Tag warn={!complete}>{complete?'确认完整':'保存为待核实'}</Tag></label>
    </div>}
    {run && <Reason/>}
  </form>
}

export function TraceForm({action, source, options, site, close, saved}: {
  action: Action; source: Ledger; options: Options; site: number; close: () => void; saved: (id: number) => void
}) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const prior = useRef({signature: '', key: ''})
  const inFlight = useRef(false)
  const send: Send = async (path, body) => {
    if (inFlight.current) return
    const signature = JSON.stringify([source,path,body])
    if (prior.current.signature !== signature) {
      prior.current = {signature, key: crypto.randomUUID?.() ?? Array.from(crypto.getRandomValues(new Uint32Array(4))).join('-')}
    }
    inFlight.current = true
    setBusy(true)
    setError('')
    try {
      const id = await traceApi.submit(source,path,body,prior.current.key)
      saved(id)
    } catch (e) {
      inFlight.current = false
      setError(e instanceof Error ? e.message : '提交失败，请核对后重试')
      setBusy(false)
    }
  }
  return <Dialog open onOpenChange={v=>{if (!v && !busy) close()}}>
    <DialogContent className="max-w-2xl">
      <DialogHeader>
        <DialogTitle>{titles[action.type]}　<Tag warn={source==='DEMO'}>{source==='DEMO'?'模拟账本':'正式账本'}</Tag></DialogTitle>
        <DialogDescription>{source==='DEMO' ? '仅写入模拟记录，不参与正式追溯、评分或模型评估。' : '按实际凭证填写。记录提交后会留下操作历史。'}</DialogDescription>
      </DialogHeader>
      <fieldset disabled={busy} className="min-w-0">
        {action.type==='import' ? <ReceiptImport source={source} options={options} send={send}/> :
         action.type==='serve' || action.type==='revise'
          ? <ServingForm source={source} options={options} site={site} run={action.type==='revise'?action.run:undefined} send={send}/>
          : <BasicForm action={action} options={options} site={site} send={send}/>}
      </fieldset>
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      <div className="flex justify-end gap-2">
        <Button variant="outline" disabled={busy} onClick={close}>取消</Button>
        <Button type="submit" form="trace-write" disabled={busy}>{busy && <LoaderCircle size={15} className="animate-spin"/>}
          {source==='DEMO'?'保存模拟记录':'确认写入正式账本'}
        </Button>
      </div>
    </DialogContent>
  </Dialog>
}
