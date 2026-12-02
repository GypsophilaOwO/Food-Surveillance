import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react'
import { useNavigate } from 'react-router-dom'
import {
  ChevronDown,
  ChevronRight,
  FlaskConical,
  Plus,
  Power,
  Search,
  Store,
  Trash2,
} from 'lucide-react'
import { dishApi, ingredientApi, stallApi } from '@/api'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { DomainFilterBar, DomainTag, type DataDomainFilter } from '@/components/ui/domain-switcher'
import { Input } from '@/components/ui/input'
import { PaginationBar } from '@/components/ui/pagination'
import { RiskBadge } from '@/components/ui/risk-badge'
import { Select } from '@/components/ui/select'
import { useAuth } from '@/context/AuthContext'
import { notify } from '@/lib/notify'
import { formatDishPrice } from '@/lib/utils'
import type {
  CanteenStall,
  DishDetailJoinItem,
  DishIngredientItemDTO,
  FoodIngredient,
} from '@/types'

interface GroupedDish {
  dishId: number
  dishName: string
  dishCategory?: string | null
  price?: number | null
  cookingMethod?: string | null
  shelfLifeHours?: number | null
  storageTemp?: string | null
  dishStatus?: number | null
  dataDomain?: string | null
  stallId: number
  stallName?: string | null
  stallDomain?: string | null
  canteenName?: string | null
  managerName?: string | null
  contactPhone?: string | null
  hygieneScore?: number | null
  safetyGrade?: string | null
  ingredients: DishDetailJoinItem[]
}

const PAGE_SIZE = 6

export function DishTraceabilityPage() {
  const { user, isAdmin, isStaffOrAdmin } = useAuth()
  const isStallStaff = isStaffOrAdmin && !isAdmin
  const boundStallId = user?.stallId ?? null
  const navigate = useNavigate()
  const [rows, setRows] = useState<DishDetailJoinItem[]>([])
  const [totalDishes, setTotalDishes] = useState(0)
  const [stalls, setStalls] = useState<CanteenStall[]>([])
  const [allIngredients, setAllIngredients] = useState<FoodIngredient[]>([])
  const [expanded, setExpanded] = useState<Record<number, boolean>>({})
  const [loading, setLoading] = useState(true)

  const [dataDomain, setDataDomain] = useState<DataDomainFilter>('CN')
  const [keyword, setKeyword] = useState('')
  const [stallFilter, setStallFilter] = useState('')
  const [categoryFilter, setCategoryFilter] = useState('')
  const [rawFilter, setRawFilter] = useState('')
  const [page, setPage] = useState(1)

  const [createOpen, setCreateOpen] = useState(false)
  const [creating, setCreating] = useState(false)
  const [form, setForm] = useState({
    stallId: 1,
    dishName: '',
    category: '热炒',
    price: '12.00',
    cookingMethod: '爆炒',
    shelfLifeHours: '4',
    storageTemp: '保温>60℃',
  })
  const [recipeItems, setRecipeItems] = useState<DishIngredientItemDTO[]>([
    { ingredientId: 1, proportion: '主料(60%)', dosageMg: 150, isRaw: 0 },
  ])

  const fetchDetails = useCallback(async (targetPage: number) => {
    setLoading(true)
    try {
      const res = await dishApi.pageDetails({
        page: targetPage,
        size: PAGE_SIZE,
        keyword: keyword.trim() || undefined,
        stallId: stallFilter ? Number(stallFilter) : undefined,
        category: categoryFilter || undefined,
        isRaw: rawFilter !== '' ? Number(rawFilter) : undefined,
        dataDomain: dataDomain || undefined,
      })
      setRows(res.records)
      setTotalDishes(res.total)
    } finally {
      setLoading(false)
    }
  }, [keyword, stallFilter, categoryFilter, rawFilter, dataDomain])

  useEffect(() => {
    void fetchDetails(page)
  }, [fetchDetails, page])

  useEffect(() => {
    Promise.allSettled([stallApi.list(), ingredientApi.list()]).then(([sRes, iRes]) => {
      if (sRes.status === 'fulfilled') {
        setStalls(sRes.value)
        if (sRes.value[0]?.id) {
          setForm((prev) => ({ ...prev, stallId: sRes.value[0].id! }))
        }
      }
      if (iRes.status === 'fulfilled') {
        setAllIngredients(iRes.value)
        if (iRes.value[0]?.id) {
          setRecipeItems([{ ingredientId: iRes.value[0].id!, proportion: '主料(60%)', dosageMg: 150, isRaw: 0 }])
        }
      }
    })
  }, [])

  const groupedDishes = useMemo<GroupedDish[]>(() => {
    const map = new Map<number, GroupedDish>()
    for (const row of rows) {
      let entry = map.get(row.dishId)
      if (!entry) {
        entry = {
          dishId: row.dishId,
          dishName: row.dishName,
          dishCategory: row.dishCategory,
          price: row.price,
          cookingMethod: row.cookingMethod,
          shelfLifeHours: row.shelfLifeHours,
          storageTemp: row.storageTemp,
          dishStatus: row.dishStatus,
          dataDomain: row.dataDomain,
          stallId: row.stallId,
          stallName: row.stallName,
          stallDomain: row.stallDomain,
          canteenName: row.canteenName,
          managerName: row.managerName,
          contactPhone: row.contactPhone,
          hygieneScore: row.hygieneScore,
          safetyGrade: row.safetyGrade,
          ingredients: [],
        }
        map.set(row.dishId, entry)
      }
      if (row.ingredientId) {
        entry.ingredients.push(row)
      }
    }
    return Array.from(map.values())
  }, [rows])

  const handleToggleStatus = async (dish: GroupedDish) => {
    const nextStatus = dish.dishStatus === 0 ? 1 : 0
    await dishApi.updateStatus(dish.dishId, nextStatus)
    notify(nextStatus === 1 ? '菜品已恢复在售' : '菜品已下架整顿', {
      description: dish.dishName,
      variant: nextStatus === 1 ? 'success' : 'warning',
    })
    await fetchDetails(page)
  }

  const handleCreateDish = async (e: FormEvent) => {
    e.preventDefault()
    if (!form.dishName.trim() || recipeItems.length === 0) {
      notify('请填写菜品名称并至少添加 1 项配方成分', { variant: 'warning' })
      return
    }
    const targetStall = stalls.find((s) => s.id === Number(form.stallId))
    const createDomain = (targetStall?.dataDomain || dataDomain || 'CN').toUpperCase()
    setCreating(true)
    try {
      const created = await dishApi.create({
        stallId: Number(form.stallId),
        dishName: form.dishName.trim(),
        category: form.category,
        price: Number(form.price) || 0,
        cookingMethod: form.cookingMethod,
        shelfLifeHours: Number(form.shelfLifeHours) || 4,
        storageTemp: form.storageTemp,
        dataDomain: createDomain,
        ingredients: recipeItems,
      })
      notify('菜品及配方建档成功', {
        description: `[${createDomain}] #${created.id} ${created.dishName}，可在巡检或搜菜名中实时抽检`,
        variant: 'success',
      })
      setCreateOpen(false)
      setForm((prev) => ({ ...prev, dishName: '' }))
      if (createDomain === 'CN' || createDomain === 'US') {
        setDataDomain(createDomain)
      }
      await fetchDetails(page)
    } finally {
      setCreating(false)
    }
  }

  return (
    <div className="space-y-5">
      {/* Filter Toolbar (Shadcn Admin style) */}
      <Card>
        <CardContent className="flex flex-col gap-3 p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <DomainFilterBar
              value={dataDomain}
              onChange={(next) => {
                setDataDomain(next)
                setKeyword('')
                setStallFilter('')
                setCategoryFilter('')
                setRawFilter('')
                setPage(1)
              }}
            />
            <span className="text-xs text-muted-foreground">
              当前共匹配 <b className="tabular-nums text-foreground">{totalDishes}</b> 项在管菜品 / 食品档案
            </span>
          </div>

          <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
            <div className="relative">
              <Search className="absolute left-3 top-2.5 h-4 w-4 text-muted-foreground" />
              <Input
                className="pl-9"
                value={keyword}
                onChange={(e) => {
                  setKeyword(e.target.value)
                  setPage(1)
                }}
                placeholder="检索菜品 / 原料 / 档口..."
              />
            </div>

            <Select
              value={stallFilter}
              onChange={(e) => {
                setStallFilter(e.target.value)
                setPage(1)
              }}
            >
              <option value="">{dataDomain === 'US' ? '全部进口专柜' : dataDomain === 'CN' ? '全部中餐档口' : '全部档口 / 专柜'}</option>
              {stalls
                .filter((s) => !dataDomain || (s.dataDomain || 'CN').toUpperCase() === dataDomain)
                .map((s) => (
                  <option key={s.id} value={String(s.id)}>
                    {s.stallName}
                  </option>
                ))}
            </Select>

            <Select
              value={categoryFilter}
              onChange={(e) => {
                setCategoryFilter(e.target.value)
                setPage(1)
              }}
            >
              <option value="">全部菜品分类</option>
              {['热炒', '凉拌菜', '汤煲', '面点主食', '饮品', '预制即食', '熟食肉禽', '乳制品', '烘烤零食', '酱料调味'].map((cat) => (
                <option key={cat} value={cat}>
                  {cat}
                </option>
              ))}
            </Select>

            <Select
              value={rawFilter}
              onChange={(e) => {
                setRawFilter(e.target.value)
                setPage(1)
              }}
            >
              <option value="">生熟原料不限</option>
              <option value="1">仅含生鲜冷拌原料</option>
              <option value="0">纯熟化加工成分</option>
            </Select>
          </div>

          <div className="flex flex-wrap items-center justify-end gap-2">
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                setKeyword('')
                setStallFilter('')
                setCategoryFilter('')
                setRawFilter('')
                setPage(1)
              }}
            >
              重置筛选
            </Button>
            {isStaffOrAdmin && (
              <Button
                type="button"
                onClick={() => {
                  const preferredStall =
                    (isStallStaff && boundStallId != null
                      ? stalls.find((s) => s.id === boundStallId)
                      : undefined) ??
                    stalls.find((s) => (s.dataDomain || 'CN').toUpperCase() === dataDomain) ??
                    stalls[0]
                  if (preferredStall?.id) {
                    setForm((prev) => ({
                      ...prev,
                      stallId: preferredStall.id!,
                      price: preferredStall.dataDomain === 'US' ? '3.99' : '12.00',
                    }))
                  }
                  setCreateOpen(true)
                }}
              >
                <Plus className="h-4 w-4" />
                录入新菜品与配方
              </Button>
            )}
          </div>
        </CardContent>
      </Card>

      {/* Traceability List */}
      <Card>
        <CardHeader>
          <CardTitle>菜品配料与风险溯源档案</CardTitle>
          <CardDescription>
            完整查看每道餐品的来源档口、加工工艺、存储温控与全部原料成分明细
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          {loading ? (
            <div className="py-12 text-center text-xs text-muted-foreground">正在加载全息档案...</div>
          ) : groupedDishes.length === 0 ? (
            <div className="rounded-xl bg-muted/50 py-10 text-center text-xs text-muted-foreground">
              暂无匹配的菜品溯源记录
            </div>
          ) : (
            groupedDishes.map((dish) => {
              const isOpen = expanded[dish.dishId] ?? true
              const hasRaw = dish.ingredients.some((i) => i.isRaw === 1)
              return (
                <div
                  key={dish.dishId}
                  className="overflow-hidden rounded-2xl border border-border bg-background/60"
                >
                  <div className="flex flex-col gap-3 bg-card p-4 sm:flex-row sm:items-center sm:justify-between">
                    <button
                      type="button"
                      onClick={() =>
                        setExpanded((prev) => ({ ...prev, [dish.dishId]: !isOpen }))
                      }
                      className="flex flex-1 items-start gap-3 text-left"
                    >
                      <span className="mt-1 rounded-lg bg-muted p-1 text-muted-foreground">
                        {isOpen ? (
                          <ChevronDown className="h-4 w-4" />
                        ) : (
                          <ChevronRight className="h-4 w-4" />
                        )}
                      </span>
                      <div>
                        <div className="flex flex-wrap items-center gap-2">
                          <DomainTag domain={dish.dataDomain ?? dish.stallDomain} />
                          <span className="text-base font-semibold text-foreground">
                            {dish.dishName}
                          </span>
                          <Badge variant="outline">{dish.dishCategory || '其他'}</Badge>
                          <Badge variant={dish.dishStatus === 0 ? 'danger' : 'safe'}>
                            {dish.dishStatus === 0 ? '已下架整顿' : '在售'}
                          </Badge>
                          {hasRaw && <Badge variant="warn">含生鲜原料</Badge>}
                          <RiskBadge level={dish.safetyGrade} />
                        </div>
                        <div className="mt-1 flex flex-wrap items-center gap-3 text-xs text-muted-foreground">
                          <span className="inline-flex items-center gap-1">
                            <Store className="h-3.5 w-3.5" />
                            {dish.canteenName} · {dish.stallName}（负责人：{dish.managerName || '--'} / 卫生分 {dish.hygieneScore ?? '--'}）
                          </span>
                          <span>
                            工艺：{dish.cookingMethod || '--'} · 存放：{dish.storageTemp || '--'}（限 {dish.shelfLifeHours ?? '--'}h）
                          </span>
                        </div>
                      </div>
                    </button>

                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className="text-sm font-bold tabular-nums text-foreground"
                        title={
                          (dish.dataDomain ?? dish.stallDomain) === 'US'
                            ? '进口商品参考美元标价 (USD)'
                            : '食堂参考标价 (RMB)'
                        }
                      >
                        {formatDishPrice(dish.price, dish.dataDomain ?? dish.stallDomain)}
                      </span>
                      {(isAdmin || (isStallStaff && boundStallId != null && dish.stallId === boundStallId)) && (
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          onClick={() => void handleToggleStatus(dish)}
                        >
                          <Power className="h-3.5 w-3.5" />
                          {dish.dishStatus === 0 ? '恢复上架' : '下架'}
                        </Button>
                      )}
                      <Button
                        type="button"
                        variant="ai"
                        size="sm"
                        onClick={() => navigate(`/cross-hazard?dishId=${dish.dishId}`)}
                      >
                        <FlaskConical className="h-3.5 w-3.5" />
                        安全检测
                      </Button>
                    </div>
                  </div>

                  {isOpen && (
                    <div className="border-t border-border px-4 py-3">
                      {dish.ingredients.length === 0 ? (
                        <p className="text-xs text-muted-foreground">暂无关联配方成分</p>
                      ) : (
                        <div className="overflow-x-auto">
                          <table className="w-full text-left text-xs">
                            <thead className="text-muted-foreground">
                              <tr>
                                <th className="py-1.5 pr-3 font-medium">成分/添加剂</th>
                                <th className="py-1.5 pr-3 font-medium">分类</th>
                                <th className="py-1.5 pr-3 font-medium">投料配比 / 剂量</th>
                                <th className="py-1.5 pr-3 font-medium">生熟 / 隐患</th>
                                <th className="py-1.5 pr-3 font-medium">嘌呤 · GI · 致敏</th>
                                <th className="py-1.5 font-medium">毒理生化说明</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-border/70">
                              {dish.ingredients.map((ing, idx) => (
                                <tr key={`${dish.dishId}-${ing.ingredientId}-${idx}`}>
                                  <td className="py-2 pr-3 font-semibold text-foreground">
                                    {ing.ingredientName}
                                  </td>
                                  <td className="py-2 pr-3 text-muted-foreground">
                                    {ing.ingredientCategory}
                                  </td>
                                  <td className="py-2 pr-3 tabular-nums">
                                    {ing.ingredientProportion || '--'} · {ing.dosageMg ?? '--'}mg
                                  </td>
                                  <td className="py-2 pr-3">
                                    <div className="flex items-center gap-1.5">
                                      <Badge variant={ing.isRaw === 1 ? 'warn' : 'safe'}>
                                        {ing.isRaw === 1 ? '生鲜' : '熟化'}
                                      </Badge>
                                      <Badge variant={(ing.hazardLevel ?? 0) >= 2 ? 'danger' : 'outline'}>
                                        Lv.{ing.hazardLevel ?? 0}
                                      </Badge>
                                    </div>
                                  </td>
                                  <td className="py-2 pr-3 text-muted-foreground">
                                    嘌呤:{ing.purineLevel || 'LOW'} · GI:{ing.glycemicIndex || 'LOW'}
                                    {ing.commonAllergen === 1 && (
                                      <Badge variant="danger" className="ml-1.5 px-1.5 py-0 text-[10px]">
                                        致敏原
                                      </Badge>
                                    )}
                                  </td>
                                  <td className="max-w-md py-2 text-muted-foreground">
                                    {ing.ingredientDescription || '--'}
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )
            })
          )}

          <PaginationBar
            page={page}
            pageSize={PAGE_SIZE}
            total={totalDishes}
            onPageChange={setPage}
          />
        </CardContent>
      </Card>

      {/* Create Dish Modal */}
      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>录入新食品与配方成分</DialogTitle>
            <DialogDescription>
              创建食品档案并同步写入配方投料比例与生鲜状态
            </DialogDescription>
          </DialogHeader>

          <form onSubmit={handleCreateDish} className="space-y-4">
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1">
                <label className="text-xs font-medium">
                  所属商户档口 *{isStallStaff ? '（已锁定本人档口）' : ''}
                </label>
                <Select
                  value={String(form.stallId)}
                  disabled={isStallStaff && boundStallId != null}
                  onChange={(e) => {
                    const sid = Number(e.target.value)
                    const chosen = stalls.find((s) => s.id === sid)
                    setForm({
                      ...form,
                      stallId: sid,
                      price: chosen?.dataDomain === 'US' ? '3.99' : '12.00',
                    })
                  }}
                >
                  {(isStallStaff && boundStallId != null
                    ? stalls.filter((s) => s.id === boundStallId)
                    : stalls
                  ).map((s) => (
                    <option key={s.id} value={String(s.id)}>
                      {s.stallName}（{s.canteenName}）
                    </option>
                  ))}
                </Select>
              </div>
              <div className="space-y-1">
                <label className="text-xs font-medium">菜品名称 *</label>
                <Input
                  value={form.dishName}
                  onChange={(e) => setForm({ ...form, dishName: e.target.value })}
                  placeholder="例如：秘制海虾烧豆腐"
                  required
                />
              </div>
            </div>

            <div className="grid gap-3 sm:grid-cols-3">
              <div className="space-y-1">
                <label className="text-xs font-medium">分类</label>
                <Select
                  value={form.category}
                  onChange={(e) => setForm({ ...form, category: e.target.value })}
                >
                  {['热炒', '凉拌菜', '汤煲', '面点主食', '饮品', '预制即食', '熟食肉禽', '乳制品', '烘烤零食', '酱料调味'].map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </Select>
              </div>
              <div className="space-y-1">
                <label className="text-xs font-medium">烹饪工艺 / 加工分级</label>
                <Input
                  value={form.cookingMethod}
                  onChange={(e) => setForm({ ...form, cookingMethod: e.target.value })}
                />
              </div>
              <div className="space-y-1">
                <label className="text-xs font-medium">
                  {(stalls.find((s) => s.id === Number(form.stallId))?.dataDomain || 'CN') === 'US'
                    ? '参考售价 (美元 $)'
                    : '售价 (人民币 ¥)'}
                </label>
                <Input
                  type="number"
                  step="0.01"
                  min="0"
                  value={form.price}
                  onChange={(e) => setForm({ ...form, price: e.target.value })}
                />
              </div>
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1">
                <label className="text-xs font-medium">建议存放时限 (小时)</label>
                <Input
                  type="number"
                  min="1"
                  value={form.shelfLifeHours}
                  onChange={(e) => setForm({ ...form, shelfLifeHours: e.target.value })}
                />
              </div>
              <div className="space-y-1">
                <label className="text-xs font-medium">保存环境要求</label>
                <Input
                  value={form.storageTemp}
                  onChange={(e) => setForm({ ...form, storageTemp: e.target.value })}
                />
              </div>
            </div>

            <div className="space-y-2 rounded-xl border border-border bg-muted/30 p-3">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold">关联配方原料列表</span>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() =>
                    setRecipeItems((prev) => [
                      ...prev,
                      {
                        ingredientId: allIngredients[0]?.id ?? 1,
                        proportion: '辅料(20%)',
                        dosageMg: 50,
                        isRaw: 0,
                      },
                    ])
                  }
                >
                  <Plus className="h-3.5 w-3.5" />
                  添加原料
                </Button>
              </div>

              <div className="space-y-2">
                {recipeItems.map((item, idx) => (
                  <div key={idx} className="grid items-center gap-2 sm:grid-cols-12">
                    <div className="sm:col-span-5">
                      <Select
                        value={String(item.ingredientId)}
                        onChange={(e) =>
                          setRecipeItems((prev) =>
                            prev.map((row, i) =>
                              i === idx ? { ...row, ingredientId: Number(e.target.value) } : row,
                            ),
                          )
                        }
                      >
                        {allIngredients.map((ing) => (
                          <option key={ing.id} value={String(ing.id)}>
                            {ing.name} ({ing.category})
                          </option>
                        ))}
                      </Select>
                    </div>
                    <div className="sm:col-span-3">
                      <Input
                        value={item.proportion || ''}
                        onChange={(e) =>
                          setRecipeItems((prev) =>
                            prev.map((row, i) =>
                              i === idx ? { ...row, proportion: e.target.value } : row,
                            ),
                          )
                        }
                        placeholder="配比"
                      />
                    </div>
                    <div className="sm:col-span-2">
                      <Input
                        type="number"
                        value={String(item.dosageMg ?? 0)}
                        onChange={(e) =>
                          setRecipeItems((prev) =>
                            prev.map((row, i) =>
                              i === idx ? { ...row, dosageMg: Number(e.target.value) } : row,
                            ),
                          )
                        }
                        placeholder="mg"
                      />
                    </div>
                    <div className="flex items-center gap-1 sm:col-span-2">
                      <Select
                        value={String(item.isRaw ?? 0)}
                        onChange={(e) =>
                          setRecipeItems((prev) =>
                            prev.map((row, i) =>
                              i === idx ? { ...row, isRaw: Number(e.target.value) } : row,
                            ),
                          )
                        }
                      >
                        <option value="0">熟化</option>
                        <option value="1">生鲜</option>
                      </Select>
                      {recipeItems.length > 1 && (
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          className="h-8 w-8 shrink-0 text-destructive"
                          onClick={() =>
                            setRecipeItems((prev) => prev.filter((_, i) => i !== idx))
                          }
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </Button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </div>

            <div className="flex justify-end gap-2">
              <Button type="button" variant="outline" onClick={() => setCreateOpen(false)}>
                取消
              </Button>
              <Button type="submit" disabled={creating}>
                {creating ? '保存中...' : '确认建档'}
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  )
}
