import { useDemoReader } from '@/lib/publicSite'
import { useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { ArrowLeft, ArrowRight, Building2, ChartColumn, ClipboardList, CookingPot, FileUp, PackagePlus, Plus, Search } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { notify } from '@/lib/notify'
import { scenes, type Ledger, type LotRow, type LotTrace, type Options, type Page, type Run, type RunTrace, type Stats } from '@/api/trace'
import { type Action, TraceForm } from './TraceForm'
import { type Focus, LotPanel, RunPanel } from './TraceDetail'
import { control, muted, panel, RunLabel, State, Tag } from './shared'
import { useTrace } from './useTrace'
import { LedgerPage } from './LedgerPage'
import { SupplierDistribution } from './TraceFlow'
import baseline from './inspection-baseline.json'

const categories = {
  restaurant_general: '综合餐厅', restaurant_asian: '亚洲餐厅', fast_food_deli: '快餐 / 熟食',
  cafe_bakery_drinks: '咖啡 / 烘焙 / 饮品', grocery_market: '商超 / 生鲜',
  restaurant_latin_italian: '拉美 / 意式餐厅', school_canteen_institution: '学校及其他机构食堂', other: '其他',
}

const tabs = [
  ['lots', '批次台账', ClipboardList],
  ['runs', '供餐记录', CookingPot],
  ['suppliers', '供应商', Building2],
  ['coverage', '场景与复核', ChartColumn],
] as const
type Tab = typeof tabs[number][0]
type Filter = 'all'|'missing'|'paused'|'pending'

function Coverage({stats, demo, inspect}: {stats: Stats; demo: boolean; inspect: (scene:string)=>void}) {
  return <div className="space-y-3">
    <h2 className="font-semibold">供餐覆盖与现场复核</h2>
    <p className={muted}>{demo ? '模拟记录用于验证流程，不计入模型复核。' :
      '按供餐时选择的实际业态统计。关联现场模型巡检并完成人工复核后，才计入误报或漏报。'}</p>
    <div className="overflow-x-auto"><table className="w-full whitespace-nowrap text-left text-sm">
      <thead className="bg-muted text-muted-foreground"><tr>{['供餐场景','门店数','锅次','待核实',...(demo?['数据来源','演练入口']:['关联巡检','已复核','误报','漏报'])].map(t=><th key={t} className="p-3 font-medium">{t}</th>)}</tr></thead>
      <tbody>{stats.scenes.map(s=><tr key={s.scene} className="border-b tabular-nums">
        {[scenes[s.scene],s.sites,s.runs,s.pending,...(demo?[]:[s.linked,s.reviewed,s.reviewed?s.falsePositive:'—',s.reviewed?s.falseNegative:'—'])].map((v,i)=><td className="p-3" key={i}>{v}</td>)}
        {demo && <><td className="p-3"><Tag warn>模拟记录</Tag></td><td className="px-3">
          <Button variant="link" size="sm" className="px-0" onClick={()=>inspect(s.scene)}>
            {s.pending?'核对缺失投料':'查看供餐'}<ArrowRight size={14}/>
          </Button>
        </td></>}
      </tr>)}</tbody>
    </table></div>
    {!stats.scenes.length && <State empty="尚未登记供餐，暂无可评估的现场样本"/>}
    <p className={muted}>复核仅涵盖已关联样本，不能代表整类门店的准确率。巡检模型当前使用纽约、芝加哥数据训练，各地门店仍需独立验证。</p>
    <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-primary/25 bg-primary/5 p-4">
      <div>
        <h3 className="text-sm font-semibold">v2.5.0 复核排序实验</h3>
        <p className={muted}>切换复核名额，比较按时间、风险概率和不确定性排序的覆盖率。只回放公开巡检记录，当前工单顺序不变。</p>
      </div>
      <a href={import.meta.env.BASE_URL + 'review-priority-v2.5.html'} target="_blank" rel="noopener noreferrer"
        className="inline-flex items-center gap-2 text-sm font-medium text-primary underline underline-offset-4">
        查看复核排序实验 <ArrowRight className="size-4" aria-hidden="true"/>
      </a>
    </div>
    <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border p-4">
      <div>
        <h3 className="text-sm font-semibold">v2.3.1 巡检分级复评</h3>
        <p className={muted}>对照历史和近期两组独立样本，查看最高风险召回、漏判与误报。仅用于公开巡检研究。</p>
      </div>
      <div className="flex flex-wrap items-center gap-4">
        <a href={import.meta.env.BASE_URL + 'inspection-compat-v2.3.1.html'} target="_blank" rel="noopener noreferrer"
          className="inline-flex items-center gap-2 text-sm font-medium text-primary underline underline-offset-4">
          查看新旧模型对照 <ArrowRight className="size-4" aria-hidden="true" />
        </a>
        <a href={import.meta.env.BASE_URL + 'inspection-v2.3.1.html'} target="_blank" rel="noopener noreferrer"
          className="inline-flex items-center gap-2 text-sm text-muted-foreground underline underline-offset-4">
          查看三轮对比 <ArrowRight className="size-4" aria-hidden="true" />
        </a>
      </div>
    </div>
    <details className="rounded-xl border bg-muted/20 p-4">
      <summary className="cursor-pointer text-sm font-semibold">v2.1 巡检模型离线基准 · {baseline.overall.samples.toLocaleString()} 条测试记录 · 8 类业态</summary>
      <p className={muted+' my-3'}>原始数据来自纽约、芝加哥。此处按原数据集业态分组，与上方本地供餐场景分开统计。最高等级召回率表示标注为最高等级的记录中，有多少被模型识别为同一等级。</p>
      <div className="overflow-x-auto"><table className="w-full whitespace-nowrap text-left text-sm tabular-nums">
        <thead><tr>{['业态','测试样本','准确率','宏平均 F1','最高等级命中 / 总数','最高等级召回率'].map(k=><th key={k} className="p-2 font-medium">{k}</th>)}</tr></thead>
        <tbody>{(Object.keys(categories) as (keyof typeof categories)[]).map(k=>{
          const row = baseline.facilities[k]
          return <tr key={k} className="border-t">
            <td className="p-2">{categories[k]}</td><td className="p-2">{row.samples}</td>
            <td className="p-2">{(row.accuracy*100).toFixed(2)}%</td><td className="p-2">{row.macroF1}</td>
            <td className="p-2">{row.identified} / {row.highestClass}</td>
            <td className="p-2">{row.highestRecall == null ? '—' : (row.highestRecall*100).toFixed(2)+'%'}</td>
          </tr>
        })}</tbody>
      </table></div>
      <p className={muted+' mt-2'}>分类器权重摘要 {baseline.modelSha256.slice(0,12)} · 离线复评不含线上规则和人工复核，不能直接推算本地准确率。</p>
    </details>
  </div>
}

export function TracePage() {
  return <LedgerPage module="trace">{(source,admin)=><Workspace source={source} admin={admin}/>}</LedgerPage>
}

function Workspace({source, admin}: {source: Ledger; admin: boolean}) {
  const demoReader = useDemoReader()
  const [params] = useSearchParams()
  const initialPending = params.get('pending')==='1'
  const demo = source==='DEMO'
  const [version, update] = useState(0)
  const [tab, select] = useState<Tab>(initialPending || !(admin || demoReader) ? 'runs' : 'lots')
  const [filter, setFilter] = useState<Filter>(initialPending?'pending':'all')
  const [place, setPlace] = useState(0)
  const [scene, setScene] = useState('')
  const [day, setDay] = useState('')
  const [q, search] = useState('')
  const [page, go] = useState(1)
  const [action, edit] = useState<Action>()
  const [path, visit] = useState<Focus[]>(() => {
    if ((params.get('source')==='DEMO')!==demo) return []
    const lot=Number(params.get('lot')), run=Number(params.get('run'))
    return lot>0 ? [{type:'lots',id:lot}] : run>0 ? [{type:'runs',id:run}] : []
  })
  const focus = path.at(-1)
  const inspection = Number(params.get('inspection'))
  const candidate = !demo && admin && focus?.type==='runs' && focus.id===Number(params.get('run')) &&
    Number.isSafeInteger(inspection) && inspection>0 ? inspection : undefined
  const open = (item: Focus) => visit(history => [...history,item])
  const options = useTrace<Options>(source+'/options', version)
  const site = place || (admin ? 0 : options.data?.sites[0]?.id || 0)
  const stats = useTrace<Stats>(source+'/stats'+(place ? '?stallId='+place : ''),version)
  const query = new URLSearchParams({q:q.trim(),page:String(page)})
  if (place) query.set('stallId',String(place))
  if (tab==='runs') {
    if (scene) query.set('scene',scene)
    if (day) query.set('day',day)
    query.set('pending',String(filter==='pending'))
  } else query.set('status',filter)
  const list = useTrace<Page<LotRow | Run>>(!focus && (tab==='lots' || tab==='runs') ? `${source}/${tab}?${query}` : null, version, q.trim() ? 240 : 0)
  const detail = useTrace<LotTrace|RunTrace>(focus ? `${source}/${focus.type}/${focus.id}` : null, version)
  const totalRuns = stats.data?.scenes.reduce((n,s)=>n+s.runs,0)
  const pending = stats.data?.scenes.reduce((n,s)=>n+s.pending,0)
  const empty = !place && stats.data?.lots===0 && totalRuns===0
  function switchTab(next: Tab, status: Filter = 'all') {
    select(next); setFilter(status); visit([]); search(''); go(1); setDay(''); setScene('')
  }
  function saved(id: number) {
    const a = action!
    edit(undefined)
    update(n=>n+1)
    if (a.type==='serve') { switchTab('runs'); visit([{type:'runs',id}]) }
    if (a.type==='receive' || a.type==='import') switchTab('lots')
    if (a.type==='confirm') visit([{type:'lots',id}])
    if (a.type==='supplier') switchTab('suppliers')
    notify(demo?'已保存到模拟账本':'已保存到正式账本', {variant:'success',
      description: a.type==='import' ? `已处理 ${id} 行，重复记录不会重新入库` : `业务单号 #${id}`})
  }
  return <div className="min-w-0 space-y-4">
    {demo && <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-2 text-sm">
      <span><b>模拟演练</b> · {demoReader?'只读查阅，按批号或锅次核对投料和去向。':'仅影响模拟账本，不计入正式记录或评分。'}</span>
      <div className="flex flex-wrap gap-2">
        {(admin || demoReader) && <Button size="sm" variant="outline" onClick={()=>{switchTab('lots');setPlace(0);search('D21-EGG')}}>查看鸡蛋混批示例 <ArrowRight size={14}/></Button>}
        <Button size="sm" variant="outline" asChild><Link to="/incidents?source=DEMO">查看演练事件</Link></Button>
      </div>
    </div>}
    {options.error || stats.error ? <div className={panel}><State error={options.error || stats.error}/><Button variant="outline" onClick={()=>update(n=>n+1)}>重试</Button></div> :
      !options.data ? <State/> : <>
        {focus ? <>
          <div className="flex items-center gap-3 text-sm">
            <Button size="sm" variant="outline" onClick={()=>visit(prev=>prev.slice(0,-1))}><ArrowLeft size={14}/>返回</Button>
            <button onClick={()=>visit([])} className="text-muted-foreground hover:text-primary">返回列表</button>
            <span>{focus.type==='lots'?'批次去向':'供餐明细'}</span>
          </div>
          {!detail.data ? <State error={detail.error} retry={()=>update(n=>n+1)}/> : 'receipts' in detail.data
            ? <LotPanel key={detail.data.lotId} admin={admin} source={source} open={open} edit={edit} lot={detail.data}/>
            : <RunPanel admin={admin} open={open} edit={edit} run={detail.data} field={!demo} candidate={candidate}/>}
        </> : <>
          <div className="flex flex-wrap items-center justify-between gap-3">
            {(admin || demoReader) ? <select aria-label="按门店筛选" className={control+' sm:max-w-xs'} value={place}
              onChange={e=>{setPlace(Number(e.target.value));go(1)}}>
              <option value={0}>全部门店 / 档口</option>
              {options.data.sites.map(s=><option key={s.id} value={s.id}>{s.venue} · {s.name}</option>)}
            </select> : <strong>{options.data.sites[0]?.name}</strong>}
            {!demoReader && <div className="flex flex-wrap gap-2">
              <Button variant="outline" onClick={()=>edit({type:'import'})}><FileUp size={16}/>批量验收</Button>
              <Button variant="outline" onClick={()=>edit({type:'receive'})}><PackagePlus size={16}/>进货验收</Button>
              <Button onClick={()=>edit({type:'serve'})}><Plus size={16}/>登记供餐</Button>
            </div>}
          </div>
          {empty && !demo ? <section className={panel+' space-y-2'}>
            <h2 className="font-semibold">暂无正式记录，先从到货凭据开始</h2>
            <p className="text-sm text-muted-foreground">由监管员登记供应商，按票据验收原料，再登记供餐和每锅的实际用量。正式账本保留录入来源，真实性仍需核对原始凭据。</p>
            <div className="flex flex-wrap gap-2">
              {admin && <Button size="sm" variant="outline" onClick={()=>switchTab('suppliers')}>管理供应商</Button>}
              <Button size="sm" variant="outline" asChild><Link to="/trace?source=DEMO">进入模拟演练 <ArrowRight size={14}/></Link></Button>
            </div>
          </section> : <div className="grid grid-cols-2 gap-2 sm:gap-3 lg:grid-cols-5">
            {([
              ['原料批次',stats.data?.lots,'lots','all'],['缺外包装批号',stats.data?.unverified,'lots','missing'],
              ['暂停领用',stats.data?.paused,'lots','paused'],['供餐锅次',totalRuns,'runs','all'],['投料待核实',pending,'runs','pending'],
            ] as const).map(([title,value,t,f])=><button key={title} className={`rounded-xl border bg-card p-3 text-left transition-colors hover:border-primary sm:p-4 ${tab===t&&filter===f?'border-primary':''}`}
              onClick={()=>switchTab(t,f)}>
              <p className={muted}>{title}</p>
              <div className={`mt-1 text-2xl font-semibold tabular-nums ${f!=='all' && value?'text-amber-700 dark:text-amber-300':''}`}>{value?.toLocaleString() ?? '—'}</div>
            </button>)}
          </div>}
          <section className={panel+' min-w-0 space-y-4'}>
            <nav className="flex flex-wrap gap-1 border-b pb-3">
              {tabs.map(([k,label,Icon])=><Button size="sm" key={k} variant={tab===k?'secondary':'ghost'} aria-pressed={tab===k}
                onClick={()=>switchTab(k)}><Icon size={15}/>{label}</Button>)}
            </nav>
            {tab==='coverage' && (stats.data ? <Coverage stats={stats.data} demo={demo} inspect={scene=>{
              switchTab('runs',stats.data?.scenes.find(s=>s.scene===scene)?.pending?'pending':'all')
              setScene(scene)
            }}/> : <State/>)}
            {tab==='suppliers' && <div className="space-y-2">
              {stats.data && <SupplierDistribution stats={stats.data} suppliers={options.data.suppliers}
                search={name=>{switchTab('lots');search(name)}}/>}
              {admin && <Button size="sm" onClick={()=>edit({type:'supplier'})}><Plus size={14}/>新增供应商</Button>}
              {options.data.suppliers.length===0 && <State empty="尚无供应商，请先由监管管理员登记"/>}
              {options.data.suppliers.map(s=><div key={s.id} className="flex flex-wrap items-center gap-3 border-b py-3 text-sm">
                <span className="flex-1 break-all">{s.name} · {s.code}</span><Tag warn={!s.active}>{s.active?'在用':'已停用'}</Tag>
                {admin && <Button size="sm" variant="outline" onClick={()=>edit({type:'supplierState',supplier:s})}>{s.active?'停用':'启用'}</Button>}
              </div>)}
            </div>}
            {(tab==='lots'||tab==='runs') && <>
              <div className="flex flex-wrap items-center gap-2">
                <div className="relative min-w-0 flex-1 basis-60">
                  <Search className="absolute left-3 top-3 text-muted-foreground" size={16}/>
                  <input type="search" aria-label="搜索追溯记录" className={control+' pl-9'} value={q}
                    onChange={e=>{search(e.target.value);go(1)}} placeholder={tab==='lots'?'外包装批号、内部编号、供应商、原料':'菜品、门店、餐次、锅次'}/>
                </div>
                {tab==='runs' && <>
                  <input type="date" aria-label="供餐日期" className={control+' sm:w-auto'} value={day} onChange={e=>{setDay(e.target.value);go(1)}}/>
                  <select aria-label="按供餐场景筛选" className={control+' sm:w-auto'} value={scene} onChange={e=>{setScene(e.target.value);go(1)}}>
                    <option value="">全部场景</option>
                    {Object.entries(scenes).map(([k,v])=><option key={k} value={k}>{v}</option>)}
                  </select>
                </>}
                <select aria-label="按状态筛选" className={control+' sm:w-auto'} value={filter} onChange={e=>{setFilter(e.target.value as Filter);go(1)}}>
                  <option value="all">全部状态</option>
                  {tab==='lots' ? <><option value="paused">暂停领用</option><option value="missing">缺外包装批号</option></> : <option value="pending">投料待核实</option>}
                </select>
              </div>
              {!list.data ? <State error={list.error} retry={()=>update(n=>n+1)}/> : !list.data.rows.length
                ? <State empty={q || filter!=='all' || day || scene || page>1 ? '没有符合条件的记录' : demo ?
                  '该门店暂无模拟记录' : '暂无正式记录。可切换到模拟账本演练，或先登记供应商和进货验收。'}/>
                : <div className="divide-y">
                  {list.data.rows.map(row=>'lotId' in row ?
                    <button key={row.lotId} className="grid w-full items-center gap-2 rounded-xl px-2 py-4 text-left text-sm hover:bg-muted/60 md:grid-cols-[1.1fr_1fr_auto]" onClick={()=>open({type:'lots',id:row.lotId})}>
                      <div className="min-w-0 break-all">
                        <b>{row.ingredient} · {row.externalCode || '待补批号'}</b>
                        <div className={muted}>{row.code}</div>
                      </div>
                      <div className="min-w-0 break-words">{row.supplier}
                        <p className={muted}>{row.sites} · {String(row.lastReceived).slice(0,10)}</p>
                      </div>
                      <div className="flex flex-wrap items-center justify-between gap-3">
                        <div className="min-w-24"><b>余 {row.available} {row.unit}</b><div className={muted}>{row.deliveries} 张验收单</div></div>
                        <Tag warn={!!row.paused || !row.externalCode}>{row.paused?'已暂停':row.externalCode?'已登记':'待核实'}</Tag>
                        <ArrowRight size={16} className="text-muted-foreground"/>
                      </div>
                    </button>
                    : <button key={row.runId} className="flex w-full flex-wrap items-center justify-between gap-3 rounded-xl px-2 py-4 text-left text-sm hover:bg-muted/60" onClick={()=>open({type:'runs',id:row.runId})}>
                      <RunLabel run={row}/><div className="flex items-center gap-2"><Tag warn={!row.complete}>{row.complete?'已核实':'待核实'}</Tag><ArrowRight size={16}/></div>
                    </button>)}
                </div>}
              {list.data && <div className="flex flex-wrap items-center justify-end gap-2 text-xs">
                共 {list.data.total} 条 · 第 {page} 页
                <Button variant="outline" size="sm" disabled={page===1} onClick={()=>go(page-1)}>上一页</Button>
                <Button variant="outline" size="sm" disabled={page*12>=list.data.total} onClick={()=>go(page+1)}>下一页</Button>
              </div>}
            </>}
          </section>
        </>}
        {action && <TraceForm source={source} options={options.data} action={action} site={site} close={()=>edit(undefined)} saved={saved}/>}
      </>}
  </div>
}
