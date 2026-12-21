import { useState } from 'react'
import { Link } from 'react-router-dom'
import { ArrowRight, PackageSearch } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { QueryFailure } from '@/components/ui/query-failure'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { localTime, meals, scenes, type Stats, type Summary } from '@/api/trace'
import { control, Field, muted, State, Tag } from './shared'
import { useTrace } from './useTrace'
import { useAuth } from '@/context/AuthContext'
import type { Ledger } from '@/api/trace'

export function TraceOverview() {
  const { isAdmin } = useAuth()
  const landing = useTrace<Ledger>(isAdmin ? 'landing' : null)
  const source = isAdmin ? landing.data : 'FIELD'
  const stats = useTrace<Stats>(source ? source+'/stats' : null)
  const { data } = stats
  if (landing.error || stats.error) return <QueryFailure name="追溯统计" retry={landing.error ? landing.reload : stats.reload}/>
  const pending = data?.scenes.reduce((count, scene)=>count+scene.pending,0)
  const path = source ? '/trace?source='+source+(pending?'&pending=1':'') : '/trace'
  return <Link to={path} className="flex flex-wrap items-center gap-3 rounded-xl border bg-card px-4 py-3 text-sm hover:border-primary">
    <PackageSearch size={18} className="text-primary"/><strong>原料批次与供餐</strong>
    <span className={muted}>{data ?
      `${source==='DEMO'?'模拟账本':'正式账本'} · ${data.lots} 个批次 · ${pending} 锅投料待核实 · ${data.paused} 批暂停领用`:'正在汇总追溯记录…'}</span>
    <ArrowRight className="ml-auto text-primary" size={16}/>
  </Link>
}

export function ServingSummary({dishId, name}: {dishId: number; name: string}) {
  const [open, toggle] = useState(false)
  const [day, setDay] = useState(localTime().slice(0,10))
  const [meal, setMeal] = useState('')
  const { data, error, reload } = useTrace<Summary[]>(open && meal && day ?
    'summary?'+new URLSearchParams({dishId:String(dishId),day,meal}) : null)
  return <>
    <Button variant="outline" size="sm" onClick={()=>toggle(true)}><PackageSearch size={14}/>按餐次查原料</Button>
    <Dialog open={open} onOpenChange={toggle}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{name} · 供餐来源</DialogTitle>
          <DialogDescription>只展示正式登记的投料与核实进度。请核对门店与供餐时段，记录不能证明个人实际食用情况。</DialogDescription>
        </DialogHeader>
        <div className="grid grid-cols-2 gap-3">
          <Field label="供餐日期"><input className={control} type="date" value={day} onChange={e=>setDay(e.target.value)}/></Field>
          <Field label="餐次"><select className={control} value={meal} onChange={e=>setMeal(e.target.value)}>
            <option value="">请选择餐次</option>{meals.map(m=><option key={m}>{m}</option>)}
          </select></Field>
        </div>
        {!!meal && !!day && (!data ? <State error={error} retry={reload}/> : data.length===0
          ? <State empty="该日期和餐次暂无正式供餐记录，无法确认实际原料。"/>
          : data.map(row=><section key={row.stallName+row.pot} className="space-y-2 rounded-xl border p-3 text-sm">
            <div className="flex flex-wrap items-center gap-2"><strong>{row.stallName} · {row.pot}</strong>
              <Tag warn={!row.complete || !!row.paused}>{row.paused?'有批次暂停领用，请向门店核实':row.complete?'投料已核实':'记录未齐'}</Tag>
            </div>
            <div className={muted}>{scenes[row.scene]} · {row.startsAt} 至 {row.endsAt}</div>
            <div>已登记 {row.lots} 个批次　{row.ingredients || '暂无投料明细'}</div>
            {row.notices?.map((n,i)=><div key={i} className="space-y-1 break-words rounded-xl border border-amber-500/40 bg-amber-500/10 p-3">
              <b>本餐次食安公告</b>
              <div className="whitespace-pre-wrap">{n.content}</div>
              <div className={muted}>咨询渠道　{n.contact} · 发布于 {n.publishedAt}</div>
            </div>)}
          </section>))}
      </DialogContent>
    </Dialog>
  </>
}
