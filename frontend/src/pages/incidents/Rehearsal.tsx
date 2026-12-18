import { useRef, useState } from 'react'
import { ArrowRight, CheckCircle2, FlaskConical } from 'lucide-react'
import { Link } from 'react-router-dom'
import { incidentApi, type BoardRow, type Detail } from '@/api/incidents'
import { Button } from '@/components/ui/button'
import { muted, panel } from '@/pages/trace/shared'

export function PrepareRehearsal({refresh}:{refresh:()=>void}) {
  const [confirm, ask] = useState(false)
  const [busy, loading] = useState(false)
  const [error, fail] = useState('')
  const lock=useRef(false)
  async function install() {
    if (lock.current) return
    lock.current=true
    loading(true)
    fail('')
    try {
      await incidentApi.installRehearsal()
      refresh()
    } catch(e) {
      fail(e instanceof Error?e.message:'未收到初始化结果，可刷新台账核对或重试。')
    } finally {
      lock.current=false
      loading(false)
    }
  }
  return <section className={panel+' space-y-3 border-amber-500/30'}>
    <h2 className="flex items-center gap-2 font-semibold"><FlaskConical size={18} className="text-amber-600"/>七组事件演练</h2>
    <p className="text-sm leading-relaxed">从餐厅混批、配送交接到跨门店核查，选择一条线索，跟进签收、补证、复核和结案。</p>
    {confirm && <p className={muted}>将沿用现有模拟验收单，在模拟账本创建七组事件。四个处置中的模拟批次暂停领用。进度长期保留，重复操作不会覆盖已有演练。正式账本不变。</p>}
    <div className="flex flex-wrap gap-2">
      {confirm?<><Button size="sm" onClick={install} disabled={busy}>{busy?'正在初始化…':'确认写入模拟账本'}</Button>
        <Button variant="outline" size="sm" onClick={()=>ask(false)} disabled={busy}>取消</Button></>:
        <Button size="sm" onClick={()=>ask(true)}>准备七组演练</Button>}
      <Button size="sm" variant="link" asChild><Link to="/trace?source=DEMO">先看模拟批次 <ArrowRight size={14}/></Link></Button>
    </div>
    {error && <p className="text-sm text-destructive" role="alert">{error}</p>}
  </section>
}

export function TaskHint({row}:{row:BoardRow}) {
  if (row.state!=='ACTIVE') return ''
  const labels: Record<string,string>={OPEN:'待签收',SIGNED:'待交回执',SUBMITTED:'待复核',RETURNED:'待补证'}
  if (row.approved===row.tasks && row.tasks) return '复核已通过'
  return row.taskStates?.split(',').map(s=>labels[s]).filter(Boolean).join(' · ')
}

export function RehearsalGuide({info,show}:{info:Detail;show:(tab:'tasks'|'scope'|'log')=>void}) {
  const cancelled=info.state==='CANCELLED'
  const closed=info.state==='CLOSED'
  const draft=info.state==='DRAFT'
  const has=(state:string)=>info.tasks.some(t=>t.state===state)
  const step=cancelled || closed ? 3 : draft || info.stale ? 0 :
    has('OPEN')||has('SIGNED')||has('RETURNED') ? 1 : 2
  const held=info.holds?.some(lot=>lot.held)
  const tab=cancelled?'log':closed&&held?'scope':closed?'log':info.stale||draft?'scope':step===2&&!has('SUBMITTED')?'scope':'tasks'
  const hint=cancelled?'已撤销，查看派发前排除线索的依据。':
    info.stale?'核对快照与现有台账的差异，先处理范围变更。':
    closed?held?'已结案，仍有批次受本事件限制。按复核结果逐批处理。':'查看复核与解除限制的记录，复盘处置过程。':
    draft?'对照验收单和锅次，确认使用与待核实要分开核对。':
    has('RETURNED')?'阅读退回原因，核对历史回执并补交凭据。':
    has('OPEN')?'查看各店的签收进度，逐店处理未完成的任务。':
    has('SIGNED')?'按验收单清点结余，并逐锅核对待查记录。':
    has('SUBMITTED')?'核对门店回执和隔离数量，再决定通过或退回。':'各店已通过复核，核对影响范围后可结案。'
  return <div className="space-y-3 border-t pt-3">
    <ol aria-label="模拟处置进度" className="grid grid-cols-4 gap-2 text-xs">
      {['核实范围','门店处置','监管复核',cancelled?'已撤销':'结案归档'].map((label,index)=>
        <li key={label} aria-current={index===step?'step':undefined}
          className={'border-t-2 pt-2 '+(index===step?'border-primary font-semibold text-foreground':
            index<step&&(!cancelled||index===0)?'border-primary/50 text-muted-foreground':'border-muted text-muted-foreground')}>
          {index<step&&(!cancelled||index===0)?<CheckCircle2 size={13} className="mr-1 inline text-primary"/>:null}{label}
        </li>)}
    </ol>
    <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-muted/60 px-3 py-2 text-sm">
      <span>{hint}</span><Button variant="outline" size="sm" onClick={()=>show(tab)}>
        {tab==='tasks'?'查看门店任务':tab==='log'?'查看操作记录':'核对范围'} <ArrowRight size={14}/>
      </Button>
    </div>
  </div>
}
