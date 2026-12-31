import { Link } from 'react-router-dom'
import { ArrowUpRight, ChevronRight, CookingPot, Package, Store } from 'lucide-react'
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogTitle, DialogTrigger } from '@/components/ui/dialog'
import { ServingSummary } from '@/pages/trace/TraceLinks'
import type { GroupedDish } from '@/pages/surveillance/DishTraceabilityPage'
import type { FoodHazardControlGuide } from '@/types'
import { FoodEmblem } from './FoodEmblem'

interface Props {
  dish: GroupedDish
  status?: string
  guides?: FoodHazardControlGuide[] | null
}

function Nutrition({ dish }: { dish: GroupedDish }) {
  const values = [
    ['能量', dish.energyKcal, 'kcal'], ['蛋白质', dish.proteinG, 'g'], ['脂肪', dish.fatG, 'g'],
    ['钠', dish.sodiumMg, 'mg'], ['糖', dish.sugarG, 'g'],
  ] as const
  return <section>
    <h3 className="mb-2 font-semibold">营养参考 <small className="font-normal text-muted-foreground">每 100 g</small></h3>
    <dl className="grid grid-cols-3 gap-1.5 sm:grid-cols-5">
      {values.map(([key, value, unit]) => <div key={key} className="rounded-xl bg-muted px-1 py-3 text-center text-xs">
        <dt className="mb-1 text-muted-foreground">{key}</dt><dd className="font-bold">{value == null ? '—' : value + ' ' + unit}</dd>
      </div>)}
    </dl>
  </section>
}

export function FoodTile({ dish, status, guides }: Props) {
  const packaged = (dish.dataDomain ?? dish.stallDomain) === 'US'
  const Icon = packaged ? Package : CookingPot
  const names = dish.ingredients.map(item => item.ingredientName).filter(Boolean)
  const allergens = dish.ingredients.filter(item => item.commonAllergen === 1 || item.allergenCode)
    .map(item => item.ingredientName).filter(Boolean)
  const checkUrl = '/cross-hazard?tab=single&domain=' + (packaged ? 'US' : 'CN') + '&dishId=' + dish.dishId
  const warning = guides === null ? '防控指南未加载' : guides === undefined
    ? '正在核对防控指南…' : guides.length ? '防控红线 ' + guides.length : ''
  return <article className="food-tile">
    <div className="food-tile-info">
      <div className="food-tile-meta"><Icon size={18} />{dish.dishCategory || (packaged ? '进口包装' : '现烹中餐')}
        <span>{status ?? '状态待核实'}</span>
      </div>
      <div className="food-tile-heading">
        <FoodEmblem kind={packaged ? 'carton' : 'bowl'} />
        <div>
          <h3>{dish.dishName}</h3>
          <small><Store size={14} />{dish.stallName || '档口未注明'}</small>
        </div>
      </div>
      <div className="food-facts">
        {dish.energyKcal != null || dish.sodiumMg != null ? <>
          <span>每 100 g</span>
          {dish.energyKcal != null && <b>{dish.energyKcal} kcal</b>}
          {dish.sodiumMg != null && <b>钠 {dish.sodiumMg} mg</b>}
        </> : <span>暂无能量和钠含量数据</span>}
      </div>
      <p>{names.length ? names.slice(0, 4).join('、') + (names.length > 4 ? ' 等' + names.length + ' 种配料' : '') : '暂无已登记配料'}</p>
      {allergens.length > 0 ? <strong>留意过敏原 · {allergens.join('、')}</strong> :
        <small className="mt-3">未标出过敏原，请核对实际配料。</small>}
      {warning && <strong>{warning}</strong>}
    </div>
    <footer>
      <Dialog>
        <DialogTrigger>查看详情<ChevronRight size={16} /></DialogTrigger>
        <DialogContent className="max-w-2xl grid-cols-[minmax(0,1fr)] gap-5 break-words p-4 sm:p-7">
          <div>
            <DialogTitle className="pr-9 text-xl leading-snug">{dish.dishName}</DialogTitle>
            <DialogDescription className="mt-1 leading-relaxed">
              {[dish.canteenName, dish.stallName, dish.dishCategory, status].filter(Boolean).join(' · ')}
            </DialogDescription>
          </div>
          <div className="space-y-2 rounded-xl bg-secondary p-4 text-sm leading-relaxed text-secondary-foreground">
            <p>{[dish.cookingMethod, dish.storageTemp, dish.shelfLifeHours != null && ('存放时限 ' + dish.shelfLifeHours + ' 小时')].filter(Boolean).join(' · ') || '暂无加工和储存信息'}</p>
            <p className="font-semibold">{allergens.length ? '留意过敏原 · ' + allergens.join('、') : '未标出过敏原，请核对实际配料。'}</p>
          </div>
          <Nutrition dish={dish} />
          <section>
            <h3 className="font-semibold">配料明细</h3>
            <p className="mb-2 mt-1 text-xs text-muted-foreground">{names.length ? '点击配料名称可查找含有它的其他食品。' : '暂无已登记配料'}</p>
            <ul className="divide-y">
              {dish.ingredients.map(ing => <li key={ing.relationId ?? ing.ingredientId} className="space-y-1 py-3 text-sm">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <DialogClose asChild>
                    <Link className="inline-flex items-center gap-1 font-semibold text-primary hover:underline"
                      to={'/dishes?domain=ALL&ingredientId=' + ing.ingredientId + '&ingredientName=' + encodeURIComponent(ing.ingredientName || '')}>
                      {ing.ingredientName} {ing.additiveENumber}<ArrowUpRight size={14} />
                    </Link>
                  </DialogClose>
                  <small>{[ing.ingredientProportion, ing.dosageMg != null && ing.dosageMg + ' mg'].filter(Boolean).join(' · ')}</small>
                </div>
                <p className="text-xs leading-relaxed text-muted-foreground">{[ing.ingredientCategory, ing.isRaw === 1 && '生鲜', ing.clinicalTags].filter(Boolean).join(' · ')}</p>
                {ing.ingredientDescription && <p className="text-xs leading-relaxed">{ing.ingredientDescription}</p>}
              </li>)}
            </ul>
          </section>
          {warning && <section className="space-y-2 rounded-xl border border-amber-500/40 bg-amber-500/10 p-4 text-sm">
            <h3 className="font-semibold">{warning}</h3>
            {guides?.map(guide => <div key={guide.id ?? guide.hazardCode}>
              <b>{guide.title}</b>
              <p className="mt-1 leading-relaxed">{guide.ccpControlMeasure}</p>
              <small className="text-muted-foreground">{guide.sourceStandard}</small>
            </div>)}
          </section>}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <ServingSummary dishId={dish.dishId} name={dish.dishName} />
            <Link className="rounded-full bg-emerald-800 px-4 py-2 text-sm text-white" to={checkUrl}>安全检测</Link>
          </div>
        </DialogContent>
      </Dialog>
      <ServingSummary dishId={dish.dishId} name={dish.dishName} />
      <Link to={checkUrl}>
        安全检测<ArrowUpRight size={15} />
      </Link>
    </footer>
  </article>
}
