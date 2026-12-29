import { useEffect, useState, type MouseEvent, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import {
  Activity, ArrowUpRight, ChartNoAxesCombined, ChevronRight, CircleGauge, ClipboardList,
  Maximize, Megaphone, Minimize, RefreshCw, ScanSearch, ShieldCheck, Store, Utensils, Wheat,
} from 'lucide-react'
import { InspectionSourceSwitch } from '@/pages/inspection/InspectionSourceSwitch'
import { TraceOverview } from '@/pages/trace/TraceLinks'
import type { DataDomainFilter } from '@/components/ui/domain-switcher'
import { formatPercent } from '@/lib/utils'
import type { AiBusinessAnalyticsVO, EarlyWarningBulletin, InspectionDetailJoinItem } from '@/types'
import './board.css'

type Funnel = AiBusinessAnalyticsVO['rectificationFunnel']
type Level = { levelKey: string; name: string; value: number }

interface Props {
  domain: DataDomainFilter
  setDomain: (domain: DataDomainFilter) => void
  demo: boolean
  setDemo: (demo: boolean) => void
  ledger: string
  funnel?: Funnel
  classified: number
  levels?: Level[]
  formalCount?: number
  demoCount?: number
  totalStalls?: number
  excellentStalls?: number
  totalDishes?: number
  rankings?: AiBusinessAnalyticsVO['stallRiskRanking']
  pending?: InspectionDetailJoinItem[]
  ingredients?: AiBusinessAnalyticsVO['topRiskIngredients']
  notice?: EarlyWarningBulletin
  loading: boolean
  failed: string[]
  reload: () => void
}

const colors = ['#26e2bd', '#43a6ff', '#ffbf53', '#ff7082']
const format = (n?: number) => n == null ? '—' : n.toLocaleString('zh-CN')

function BoardPanel({ title, caption, children, className = '' }: {
  title: string; caption: string; children: ReactNode; className?: string
}) {
  return <section className={'board-panel ' + className}>
    <h3>{title}<small>{caption}</small></h3>
    {children}
  </section>
}

function Ring({ levels, total }: { levels: Level[]; total: number }) {
  const arcs = levels.map(({ value }, i) => {
    const offset = levels.slice(0, i).reduce((sum, level) => sum + level.value, 0)
    return <circle key={i} cx="60" cy="60" r="47" stroke={colors[i]} pathLength="100"
      strokeDasharray={String(100 * value / total) + ' 100'} strokeDashoffset={-100 * offset / total} />
  })
  return <div className="board-ring">
    <svg viewBox="0 0 120 120" aria-hidden fill="none" strokeWidth="12">
      <circle cx="60" cy="60" r="57" stroke="#4caada" strokeWidth="1" strokeDasharray="1 3" />
      {arcs}
    </svg>
    <b>{format(total)}<small>已分级</small></b>
  </div>
}

function Gauge({ funnel, ledger }: { funnel: Funnel; ledger: string }) {
  const open = funnel.pendingCount + funnel.rejectedCount + funnel.submittedCount
  const ratio = funnel.closureRate
  return <div className="board-gauge">
    <svg viewBox="0 0 300 178" aria-hidden fill="none">
      <path d="M30 160a120 120 0 1 1 240 0" stroke="#1f769b" strokeWidth="6" pathLength="180" strokeDasharray="1 2" />
      <path d="M46 160a104 104 0 1 1 208 0" stroke="#183d60" strokeWidth="15" />
      {ratio != null && <path d="M46 160a104 104 0 1 1 208 0" pathLength="100" stroke="url(#closure-color)"
        strokeWidth="15" strokeDasharray={String(Math.max(0, Math.min(100, ratio * 100))) + ' 100'} />}
      <path d="M60 160a90 90 0 1 1 180 0" stroke="#4f9ab3" strokeDasharray="1 4" />
      <path d="M0 161h84l6-5h12l6 5h84l6-5h12l6 5h84" stroke="#328eb5" opacity=".8" />
      <defs><linearGradient id="closure-color"><stop stopColor="#377bff" /><stop offset=".55" stopColor="#37dcff" /><stop offset="1" stopColor="#43f2c3" /></linearGradient></defs>
    </svg>
    <div><b>{ratio == null ? '—' : formatPercent(ratio)}</b><span>整改闭环率</span></div>
    <footer>
      <Link to={ledger + '&status=RECTIFIED'}><b>{format(funnel.rectifiedCount)}</b>已整改</Link>
      <Link to={ledger + '&status=OPEN'}><b>{format(open)}</b>待闭环</Link>
    </footer>
  </div>
}

function BoardTools({ loading, reload, detail }: Pick<Props, 'loading' | 'reload'> & { detail: string }) {
  const [full, setFull] = useState(false)
  const [unsupported, setUnsupported] = useState(false)
  useEffect(() => {
    function onChange() { setFull(!!document.fullscreenElement) }
    document.addEventListener('fullscreenchange', onChange)
    return () => document.removeEventListener('fullscreenchange', onChange)
  }, [])
  async function toggle(event: MouseEvent<HTMLButtonElement>) {
    try {
      if (document.fullscreenElement) await document.exitFullscreen()
      else await event.currentTarget.closest<HTMLElement>('.data-board')?.requestFullscreen()
    } catch { setUnsupported(true) }
  }
  return <div className="board-tools">
    <Link to={detail}>详细分析<ArrowUpRight size={15} /></Link>
    <button onClick={reload} disabled={loading} title="刷新大屏" aria-label="刷新大屏"><RefreshCw size={15} className={loading ? 'animate-spin' : ''}/></button>
      {unsupported && <span role="status">全屏不可用</span>}
      {document.fullscreenEnabled && !unsupported &&
      <button onClick={toggle} title={full ? '退出全屏' : '全屏显示'} aria-label={full ? '退出全屏' : '全屏显示'}>
        {full ? <Minimize size={15}/> : <Maximize size={15}/>}
      </button>}
  </div>
}

export function RegulatorBoard({
  domain, setDomain, demo, setDemo, ledger, funnel, classified, levels, formalCount, demoCount,
  totalStalls, excellentStalls, totalDishes, rankings, pending, ingredients, notice, loading, failed, reload,
}: Props) {
  const query = '?domain=' + (domain || 'ALL')
  const tag = demo ? '模拟巡检' : '正式巡检'
  const detail = '/overview' + query + '&source=' + (demo ? 'DEMO' : 'FIELD')
  const missing = loading ? '正在读取…' : '统计暂不可用'
  const stats = [
    { icon: Store, label: '在管档口', count: totalStalls, to: '/management' + query + '&tab=stalls' },
    { icon: ShieldCheck, label: 'A级档口', count: excellentStalls, to: '/management' + query + '&tab=stalls' },
    { icon: Utensils, label: '食品档案', count: totalDishes, to: '/dishes' + query },
    { icon: ClipboardList, label: tag, count: demo ? demoCount : formalCount, to: ledger },
    { icon: ScanSearch, label: '待人工核验', count: funnel?.reviewRequiredCount, to: ledger + '&status=REVIEW_REQUIRED' },
    { icon: CircleGauge, label: '待监管复核', count: funnel?.submittedCount, to: ledger + '&status=SUBMITTED' },
  ]
  const workflow = [
    ['PENDING', '待商户整改', funnel?.pendingCount],
    ['REJECTED', '驳回重改', funnel?.rejectedCount],
    ['SUBMITTED', '待监管复核', funnel?.submittedCount],
    ['RECTIFIED', '已整改', funnel?.rectifiedCount],
    ['DISMISSED', '无需整改', funnel?.dismissedCount],
  ] as const
  const maxStage = Math.max(1, ...workflow.map(item => item[2] ?? 0))
  const maxFood = Math.max(1, ...ingredients?.slice(0, 5).map(item => item.dishCount) ?? [])
  return <div className="data-board">
    <div className="board-top">
      <div className="board-caption"><Activity size={18}/> 食安溯源 <span>/</span> 全站监管</div>
      <h2>食品安全监管中心</h2>
      <BoardTools detail={detail} loading={loading} reload={reload} />
    </div>
    <div className="board-controls">
      <div role="group" aria-label="监管分区">
        {(['', 'CN', 'US'] as const).map((id, i) =>
          <button key={id} aria-pressed={domain === id} onClick={() => setDomain(id)}>
            {['全部分区', '现烹中餐', '进口包装'][i]}
          </button>)}
      </div>
      <span className={demo ? 'is-demo' : ''}>{demo ? '当前巡检为模拟数据，不计入正式台账' : '当前巡检仅含正式记录'}</span>
      <InspectionSourceSwitch demo={demo} onChange={setDemo} formalCount={formalCount} demoCount={demoCount}/>
    </div>
    {failed.length > 0 && <p className="board-failure" role="alert">
      {failed.join('、')}加载失败，部分数据不可用。<button onClick={reload}>重新加载</button>
    </p>}
    <div className="board-stats">
      {stats.map(({ icon: Icon, label, count, to }) => <Link to={to} key={label}>
        <Icon size={22} /><div><span>{label}</span><b>{format(count)}</b></div>
      </Link>)}
    </div>
    <div className="board-panels">
      <BoardPanel title="巡检风险分布" caption={tag}>
        {levels && classified > 0 ? <div className="board-levels">
          <Ring levels={levels} total={classified} />
          <div>{levels.map((level, i) => <Link key={level.levelKey} to={ledger + '&level=' + level.levelKey}>
            <i style={{ background: colors[i] }}/>{level.name}<b>{format(level.value)}</b>
          </Link>)}</div>
        </div> : <p>{levels ? '暂无已分级的' + tag + '记录' : missing}</p>}
      </BoardPanel>
      <BoardPanel title="整改闭环" caption={tag} className="board-core">
        {funnel ? <Gauge funnel={funnel} ledger={ledger} /> : <p>{missing}</p>}
      </BoardPanel>
      <BoardPanel title="档口风险排行" caption={tag + ' · 高危条数'}>
        {rankings?.length ? <ol>{rankings.slice(0, 5).map((row, i) => (
          <li key={row.stallId}><Link to={ledger + '&stallId=' + row.stallId + '&level=HIGH_HAZARD'}>
            <em>0{i + 1}</em><span title={row.stallName}>{row.stallName}</span><b>{format(row.highHazardCount)}</b><ChevronRight size={14}/>
          </Link></li>
        ))}</ol> : <p>{rankings ? '暂无已核定的' + tag + '记录' : missing}</p>}
      </BoardPanel>
      <BoardPanel title="整改流程" caption={tag + ' · 单'}>
        {funnel ? <div className="board-bars">{workflow.map(([status, label, count]) =>
          <Link key={status} to={ledger + '&status=' + status}>
            <span>{label}</span><i><u style={{ width: 100 * (count ?? 0) / maxStage + '%' }}/></i><b>{format(count)}</b>
          </Link>)}</div> : <p>{missing}</p>}
      </BoardPanel>
      <BoardPanel title="巡检待办" caption={tag + ' · 风险分'}>
        {pending?.length ? <ol className="board-queue">{pending.slice(0, 5).map(item => (
          <li key={item.inspectionId}><Link to={ledger + '&inspectionId=' + item.inspectionId}>
            <span>{item.dishName || '巡检单 #' + item.inspectionId}</span><small>{item.stallName}</small>
            <b>{item.compositeRiskScore ?? '—'}</b><ChevronRight size={14}/>
          </Link></li>
        ))}</ol> : <p>{pending ? '暂无' + tag + '待办' : missing}</p>}
      </BoardPanel>
      <BoardPanel title="重点配料" caption="食品档案 · 关联数">
        {ingredients?.length ? <div className="board-bars board-food">{ingredients.slice(0, 5).map(item =>
          <Link key={item.ingredientId} to={'/dishes' + query + '&status=1&ingredientId=' + item.ingredientId + '&ingredientName=' + encodeURIComponent(item.ingredientName)}>
            <span title={item.ingredientName}>{item.ingredientName}</span>
            <i><u style={{ width: 100 * item.dishCount / maxFood + '%' }}/></i><b>{format(item.dishCount)}</b>
          </Link>)}</div> : <p>{ingredients ? '暂无重点配料' : missing}</p>}
      </BoardPanel>
    </div>
    <div className="board-bottom">
      <Link to="/management?tab=bulletins"><Megaphone size={17}/>预警通告
        <span>{notice?.title || (failed.includes('预警通告') ? '暂不可用' : loading ? '读取中…' : '暂无生效通告')}</span></Link>
      <Link to="/management?tab=ingredients"><Wheat size={17}/>成分特征库</Link>
      <Link to={detail}><ChartNoAxesCombined size={17}/>工作台与模型评测<ArrowUpRight size={14}/></Link>
    </div>
    <TraceOverview />
  </div>
}
