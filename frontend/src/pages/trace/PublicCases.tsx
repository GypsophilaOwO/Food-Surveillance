import { useState } from 'react'
import { ArrowUpRight, BookOpen, ChevronRight, FileSearch, ScanLine } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { muted, panel } from './shared'

const records = [
  {
    source: '武汉市青山区市场监督管理局', date: '2025-12-09', title: '月饼抽检与贮存整改', type: '抽检处置',
    product: '低糖流心奶黄月饼（精装）', lot: '通报所列 8 月 20 日批次', ref: '2025 年第 23 期',
    finding: '该批次的菌落总数检验不合格。通报将原因指向贮存条件不当。',
    action: '通报记载涉事单位排查门店、张贴召回公告并改进贮存管理。',
    limit: '通报未列出各店追回数量，也没有提供可与本平台关联的验收单。',
    url: 'https://www.qingshan.gov.cn/sy/gsgg/202512/t20251209_2692495.shtml',
  },
  {
    source: '香港食物安全中心', date: '2025-12-05', title: '进口芝士双批次预警', type: '风险通报',
    product: 'Raclette Sapin Vert 6.5kg', lot: '155121504、1551222', ref: '食物警报 2025_609',
    finding: '两批芝士可能受到李斯特菌污染。警报描述的是潜在风险，未逐批给出阳性检验结果。',
    action: '中心根据欧盟通报联系进口商，确认曾进口涉及批次，并通知业界跟进。',
    limit: '两批产品须按各自批号核对。原文没有提供餐次、实际投料或最终追回量。',
    url: 'https://www.cfs.gov.hk/sc_chi/whatsnew/whatsnew_fa/2025_609.html',
  },
  {
    source: '美国 FDA 转发企业公告', date: '2025-01-30', title: '巧克力脆饼过敏原召回', type: '主动召回',
    product: 'Fresh Direct Dark Chocolate Covered Pretzels', lot: '24353', ref: 'UPC 811102026276',
    finding: '企业公告称，这批巧克力脆饼含有标签未标示的牛奶过敏原。',
    action: 'United Natural Trading LLC 宣布自愿召回该批产品，公告列明批号和退款凭证要求。',
    limit: '日期采用 FDA 刊发日期。公告没有给出本平台门店的采购、售出或退款记录。',
    url: 'https://www.fda.gov/safety/recalls-market-withdrawals-safety-alerts/united-natural-trading-llc-announces-allergy-alert-undeclared-milk-fresh-direct-dark-chocolate',
  },
]

export function PublicCases() {
  const [active, choose] = useState(0)
  const item = records[active]
  return <div className="space-y-4">
    <div className="flex items-start gap-3 rounded-xl border border-sky-500/30 bg-sky-500/5 p-4 text-sm">
      <BookOpen className="mt-0.5 shrink-0 text-sky-700 dark:text-sky-300" size={18}/>
      <div><strong>真实公开案例 · 历史资料</strong>
        <p className={muted+' mt-1'}>仅摘录公开事实，可离线阅读。未披露的内部记录不推算，不计入账本、任务或模型评测。原文链接需联网。</p>
      </div>
    </div>
    <div className="grid items-start gap-4 lg:grid-cols-[minmax(245px,0.8fr)_minmax(0,1.6fr)]">
      <nav aria-label="公开通报" className="grid gap-2">
        {records.map((row,index)=><button key={row.url} aria-pressed={active===index} onClick={()=>choose(index)}
          className={'rounded-2xl border p-4 text-left transition-colors '+(active===index?'border-sky-500/60 bg-sky-500/10':'bg-card hover:bg-muted')}>
          <div className={muted+' flex items-center justify-between'}>{row.type} <time>{row.date}</time></div>
          <div className="my-1 flex items-center justify-between gap-2 text-sm font-semibold">{row.title}<ChevronRight size={15}/></div>
          <p className={muted}>{row.source}</p>
        </button>)}
      </nav>
      <article aria-live="polite" className={panel+' min-w-0 space-y-5'}>
        <header>
          <p className={muted}>{item.source} · {item.date}</p>
          <h2 className="mt-1 break-words text-xl font-semibold">{item.product}</h2>
        </header>
        <div className="flex items-center gap-3 rounded-xl bg-muted/60 p-3">
          <ScanLine className="shrink-0 text-muted-foreground" size={22}/>
          <div><p className={muted}>批次识别 · {item.ref}</p><strong className="text-sm tabular-nums">{item.lot}</strong></div>
        </div>
        <dl className="space-y-4 text-sm leading-relaxed">
          {[['公开线索', item.finding], ['已披露的处置', item.action], ['资料边界', item.limit]].map(([label,text])=>
            <div key={label}><dt className="font-semibold">{label}</dt><dd className="mt-1 text-muted-foreground">{text}</dd></div>)}
        </dl>
        <Button asChild variant="outline" size="sm">
          <a href={item.url} rel="noopener noreferrer" target="_blank"><FileSearch size={15}/>核对原文<ArrowUpRight size={15}/></a>
        </Button>
      </article>
    </div>
  </div>
}
