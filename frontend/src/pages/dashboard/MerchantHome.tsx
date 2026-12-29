import { useCallback, useEffect, useReducer, useState } from 'react'
import { Link } from 'react-router-dom'
import {
  ArrowRight, ChefHat, ChevronRight, CircleCheck, ClipboardList, Clock3, CookingPot,
  PackageCheck, RefreshCw, RotateCcw, Store,
} from 'lucide-react'
import { dishApi, mlInspectionApi, stallApi } from '@/api'
import { useLatestQuery } from '@/hooks/useLatestQuery'
import { formatDateTime, formatDishPrice } from '@/lib/utils'
import './merchant.css'

const states = [
  { code: 'PENDING', label: '待整改', icon: ClipboardList },
  { code: 'REJECTED', label: '驳回重改', icon: RotateCcw },
  { code: 'SUBMITTED', label: '待监管复核', icon: Clock3 },
] as const

type Task = typeof states[number]['code']

function useOrders(stallId: number, status: Task, revision: number) {
  return useLatestQuery(useCallback(async (signal: AbortSignal) => {
    const result = await mlInspectionApi.pageDetails({ page: 1, size: 5, demo: false, stallId, status }, signal, true)
    if (result.records.some(row => row.stallId !== stallId || row.inspectionSource === 'DEMO' || row.inspectionStatus !== status)) {
      throw new Error('巡检范围不符')
    }
    return result
  }, [stallId, status]), 0, revision)
}

export default function MerchantHome({ stallId }: { stallId?: number | null }) {
  if (!stallId || !Number.isSafeInteger(stallId) || stallId < 1) {
    return <section className="mx-auto mt-12 max-w-lg rounded-2xl border bg-card p-8 text-center">
      <Store className="mx-auto mb-4 text-primary" size={36} />
      <h2 className="text-xl font-semibold">尚未绑定门店</h2>
      <p className="mt-3 text-sm text-muted-foreground">请联系管理员绑定档口，重新登录后即可查看本店菜品和整改任务。</p>
      <Link className="mt-5 inline-flex items-center gap-2 text-primary" to="/cross-hazard">使用智能检测 <ArrowRight size={16} /></Link>
    </section>
  }
  return <Shop key={stallId} stallId={stallId} />
}

function Shop({ stallId }: { stallId: number }) {
  const [revision, refresh] = useReducer((n: number) => n + 1, 0)
  const [selected, setSelected] = useState<Task | null>(null)
  useEffect(() => {
    const update = () => { if (!document.hidden) refresh() }
    document.addEventListener('visibilitychange', update)
    window.addEventListener('foodsec:inspections-changed', update)
    return () => {
      document.removeEventListener('visibilitychange', update)
      window.removeEventListener('foodsec:inspections-changed', update)
    }
  }, [])
  const stall = useLatestQuery(useCallback(async () => {
    const result = await stallApi.getById(stallId)
    if (result?.id !== stallId) throw new Error('门店信息不符')
    return result
  }, [stallId]), 0, revision)
  const menu = useLatestQuery(useCallback(async (signal: AbortSignal) => {
    const result = await dishApi.page({ page: 1, size: 5, stallId, status: 1, latest: true }, signal)
    if (result.records.some(dish => dish.stallId !== stallId || dish.status !== 1)) throw new Error('菜品范围不符')
    return result
  }, [stallId]), 0, revision)
  const orders = {
    PENDING: useOrders(stallId, 'PENDING', revision),
    REJECTED: useOrders(stallId, 'REJECTED', revision),
    SUBMITTED: useOrders(stallId, 'SUBMITTED', revision),
  }
  const current = selected ?? states.find(({ code }) => orders[code].data?.total)?.code ?? 'PENDING'
  const tasks = orders[current]
  const taskTitle = states.find(item => item.code === current)?.label
  const ledger = '/inspections?source=FIELD&domain=ALL&stallId=' + stallId
  const catalog = '/dishes?domain=ALL&stallId=' + stallId
  const info = stall.data
  const loading = [stall, menu, ...Object.values(orders)].some(q => q.loading)
  return <div className="shop-home">
    <section className="shop-sign">
      <div>
        <span><Store size={17} /> {info?.canteenName || '本店经营'} {info?.status != null &&
          <b>{info.status === 0 ? '整顿中' : '营业中'}</b>}</span>
        <h2>{info?.stallName || (stall.loading ? '正在读取门店…' : '本店档案暂不可用')}</h2>
        <p>卫生综合评分　{info?.hygieneScore ?? '—'} / 100　 ·　 安全等级　{info?.safetyGrade ?? '—'}</p>
      </div>
      <ChefHat aria-hidden className="shop-mark" />
      <div className="shop-actions">
        <Link to={catalog}><CookingPot size={17} />管理菜品</Link>
        <Link to="/trace?source=FIELD"><PackageCheck size={17} />供餐追溯</Link>
      </div>
    </section>
    <div className="shop-heading">
      <h2>本店概况 <small>仅统计正式台账</small></h2>
      <button onClick={refresh} disabled={loading}><RefreshCw size={15} className={loading ? 'animate-spin' : ''}/>刷新</button>
    </div>
    {stall.error && <p role="alert">门店信息暂时无法读取，请刷新重试。</p>}
    <div className="shop-counters">
      <Link to={catalog + '&status=1'}><span><CookingPot size={17} />在售食品</span><b>{menu.data?.total ?? '—'}</b><ChevronRight size={18}/></Link>
      {states.map(({ code, label, icon: Icon }) =>
        <Link key={code} to={ledger + '&status=' + code}><span><Icon size={17} />{label}</span>
          <b>{orders[code].data?.total ?? '—'}</b><ChevronRight size={18}/></Link>)}
    </div>
    <div className="shop-lists">
      <section>
        <div className="shop-heading"><h2>整改任务</h2><Link to={ledger + '&status=' + current}>查看全部<ArrowRight size={15}/></Link></div>
        <div role="group" aria-label="整改状态">
          {states.map(({code, label}) => <button key={code} aria-pressed={current === code} onClick={() => setSelected(code)}>{label}</button>)}
        </div>
        {tasks.error ? <p role="alert">未能读取该组任务。<button onClick={tasks.reload}>重试</button></p>
          : tasks.loading ? <p role="status">正在加载…</p> : !tasks.data?.records.length
            ? <p role="status"><CircleCheck size={32} className="mx-auto mb-3 text-primary" />暂无{taskTitle}任务</p>
            : tasks.data.records.map(row =>
              <Link key={row.inspectionId} to={ledger + '&inspectionId=' + row.inspectionId}>
                <div><b>{row.dishName || '巡检单 #' + row.inspectionId}</b><small>{formatDateTime(row.createTime)}</small></div>
                <span>{taskTitle}</span><ChevronRight size={16}/>
              </Link>)}
      </section>
      <section>
        <div className="shop-heading"><h2>在售食品</h2><Link to={catalog + '&status=1'}>查看全部<ArrowRight size={15}/></Link></div>
        {menu.error ? <p role="alert">菜品暂时无法读取。<button onClick={menu.reload}>重试</button></p>
          : menu.loading ? <p role="status">正在加载…</p> : !menu.data?.records.length ? <p>暂无在售食品</p>
            : menu.data.records.map(dish =>
              <Link key={dish.id} to={catalog + '&status=1&keyword=' + encodeURIComponent(dish.dishName)}>
                <div><b>{dish.dishName}</b><small>{dish.category}</small></div>
                <span>{dish.price == null ? '—' : formatDishPrice(dish.price, dish.dataDomain)}</span><ChevronRight size={16}/>
              </Link>)}
      </section>
    </div>
  </div>
}
