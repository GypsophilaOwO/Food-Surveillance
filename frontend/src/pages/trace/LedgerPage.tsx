import { useDemoReader } from '@/lib/publicSite'
import type { ReactNode } from 'react'
import { Navigate, useSearchParams } from 'react-router-dom'
import { BookOpen, FlaskConical, NotebookPen, ShieldAlert, Truck } from 'lucide-react'
import type { Ledger } from '@/api/trace'
import { useAuth } from '@/context/AuthContext'
import { useTrace } from './useTrace'
import { PublicCases } from './PublicCases'
import { muted, State } from './shared'

const views = [
  ['FIELD', '正式账本', NotebookPen, 'bg-card text-primary'],
  ['DEMO', '模拟账本', FlaskConical, 'bg-amber-500/15 text-amber-900 dark:text-amber-300'],
  ['PUBLIC', '公开案例', BookOpen, 'bg-sky-500/15 text-sky-800 dark:text-sky-300'],
] as const

// PUBLIC is a separate, static view. It is never passed to either ledger API.
export function LedgerPage({module, children}: {
  module: 'trace' | 'incidents'
  children: (source: Ledger, admin: boolean) => ReactNode
}) {
  const demoReader = useDemoReader()
  const {user, isAdmin, isStaffOrAdmin} = useAuth()
  const [params, set] = useSearchParams()
  const landing = isAdmin && !params.toString()
  const recommended = useTrace<Ledger>(landing ? 'landing' : null)
  if (!demoReader && !isStaffOrAdmin) return <Navigate to="/dishes" replace/>
  if (landing && recommended.data) return <Navigate replace to={'?source='+recommended.data}/>
  if (demoReader && !['DEMO','PUBLIC'].includes(params.get('source') ?? '')) {
    const next = new URLSearchParams(params)
    next.set('source','DEMO')
    return <Navigate replace to={'?'+next}/>
  }
  const view = landing ? null : params.get('source') ?? 'FIELD'
  const trace = module==='trace'
  const Icon = trace ? Truck : ShieldAlert
  return <div className="min-w-0 space-y-4" key={user?.id+'-'+user?.role+'-'+params.toString()}>
    <header className="flex flex-wrap items-center justify-between gap-3">
      <div className="min-w-0">
        <h1 className="flex items-center gap-2 text-xl font-bold">
          <Icon className="shrink-0 text-primary" size={23}/>{trace?'原料批次与供餐追溯':'事件处置与召回'}
        </h1>
        <p className={muted+' mt-1'}>{view==='PUBLIC'?'公开通报摘编 · 只读查阅，不关联本地门店。':
          trace?'按批号查供餐去向，按锅次核对实际投料、到货与供应商。':'核对影响范围，跟进门店处置、回执与复核。'}</p>
      </div>
      <nav aria-label="选择资料来源" className={`grid w-full ${demoReader?'grid-cols-2':'grid-cols-3'} gap-1 rounded-xl border bg-muted/50 p-1 sm:w-auto`}>
        {views.filter(([key])=>!demoReader || key!=='FIELD').map(([key,title,Symbol,color])=><button type="button" key={key} aria-pressed={view===key}
          onClick={()=>{if(view!==key)set({source:key})}}
          className={'flex items-center justify-center gap-1.5 rounded-lg px-1 py-2 text-xs font-medium transition-colors sm:px-3 sm:text-sm '+
            (view===key?color+' shadow-sm':'text-muted-foreground hover:bg-card/75 hover:text-foreground')}>
          <Symbol size={15} className="hidden sm:block"/>{title}
        </button>)}
      </nav>
    </header>
    {view==='PUBLIC' ? <PublicCases/> : view==='FIELD'||view==='DEMO' ? children(view,isAdmin) :
      <State error={landing?recommended.error:'无法识别来源，请重新选择账本'} retry={landing?recommended.reload:undefined}/>}
  </div>
}
