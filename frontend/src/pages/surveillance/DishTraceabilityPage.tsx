import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import {
  ChevronDown,
  ChevronRight,
  Filter,
  FlaskConical,
  Plus,
  Power,
  ShieldAlert,
  Store,
  Trash2,
  X,
} from 'lucide-react'
import { crossHazardApi, dishApi, ingredientApi, stallApi } from '@/api'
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
import { SmartSearchInput } from '@/components/ui/smart-search-input'
import { useAuth } from '@/context/AuthContext'
import { notify } from '@/lib/notify'
import { formatDishPrice } from '@/lib/utils'
import type {
  CanteenStall,
  DishDetailJoinItem,
  DishIngredientItemDTO,
  FoodHazardControlGuide,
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
  energyKcal?: number | null
  proteinG?: number | null
  fatG?: number | null
  sodiumMg?: number | null
  sugarG?: number | null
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

const CLINICAL_TAG_OPTIONS: Array<{
  code: string
  shortLabel: string
  label: string
  hint: string
}> = [
  { code: 'HIGH_SODIUM', shortLabel: '高钠控盐', label: '高钠控盐关注', hint: '高血压 / 限钠人群重点留意' },
  { code: 'HIGH_PURINE', shortLabel: '高嘌呤痛风', label: '高嘌呤痛风风险', hint: '痛风 / 高尿酸血症严控' },
  { code: 'ALCOHOL', shortLabel: '含酒精双硫仑', label: '含酒精 / 料酒双硫仑', hint: '头孢类 / 甲硝唑用药期严忌' },
  { code: 'HIGH_POTASSIUM', shortLabel: '富钾降压药', label: '富钾降压药关注', hint: '普利 / 沙坦类降压药留意血钾' },
  { code: 'HIGH_SUGAR', shortLabel: '高糖 / 高GI', label: '高糖 / 高升糖指数', hint: '控糖 / 糖尿病饮食关注' },
  { code: 'VITAMIN_K', shortLabel: '含维生素K', label: '含维生素 K 蔬菜', hint: '华法林抗凝需保持平稳摄入' },
  { code: 'CCP_HAZARD', shortLabel: '后厨 CCP 高危', label: '后厨 CCP 高危红线', hint: '天然毒素 / 生鲜冷链 / 组胺 / 米酵菌酸' },
  { code: 'GB_ALLERGEN', shortLabel: 'GB 7718 致敏原', label: 'GB 7718 八大类致敏原', hint: 'A01~A08 强制标注致敏成分' },
]

const CLINICAL_TAG_META: Record<string, { label: string; hint: string }> = Object.fromEntries(
  CLINICAL_TAG_OPTIONS.map((item) => [item.code, { label: item.label, hint: item.hint }]),
)

function parseDomainParam(raw: string | null, fallback: DataDomainFilter): DataDomainFilter {
  if (!raw) return fallback
  const up = raw.toUpperCase()
  if (up === 'ALL') return ''
  if (up === 'CN' || up === 'US') return up
  return fallback
}

export function DishTraceabilityPage() {
  const { user, isAdmin, isStaffOrAdmin } = useAuth()
  const isStallStaff = isStaffOrAdmin && !isAdmin
  const boundStallId = user?.stallId ?? null
  const navigate = useNavigate()
  const [searchParams, setSearchParams] = useSearchParams()
  const [rows, setRows] = useState<DishDetailJoinItem[]>([])
  const [totalDishes, setTotalDishes] = useState(0)
  const [stalls, setStalls] = useState<CanteenStall[]>([])
  const [allIngredients, setAllIngredients] = useState<FoodIngredient[]>([])
  const [expanded, setExpanded] = useState<Record<number, boolean>>({})
  const [ccpGuidesByDish, setCcpGuidesByDish] = useState<Record<number, FoodHazardControlGuide[]>>({})
  const fetchedCcpRef = useRef<Set<number>>(new Set())
  const searchBoxWrapRef = useRef<HTMLDivElement | null>(null)
  const [loading, setLoading] = useState(true)

  const [dataDomain, setDataDomain] = useState<DataDomainFilter>(() => {
    const pDomain = searchParams.get('domain')
    if (pDomain !== null) return parseDomainParam(pDomain, 'CN')
    const hasExplicitFilter = Boolean(
      searchParams.get('keyword') ||
        searchParams.get('stallId') ||
        searchParams.get('ingredientId') ||
        searchParams.get('clinicalTag'),
    )
    return hasExplicitFilter ? '' : 'CN'
  })
  const [keyword, setKeyword] = useState(() => searchParams.get('keyword') || '')
  const [stallFilter, setStallFilter] = useState(() => searchParams.get('stallId') || '')
  const [categoryFilter, setCategoryFilter] = useState(() => searchParams.get('category') || '')
  const [rawFilter, setRawFilter] = useState(() => searchParams.get('isRaw') || '')
  const [ingredientIdFilter, setIngredientIdFilter] = useState(() => searchParams.get('ingredientId') || '')
  const [ingredientNameLabel, setIngredientNameLabel] = useState(() => searchParams.get('ingredientName') || '')
  const [clinicalTagFilter, setClinicalTagFilter] = useState(() => (searchParams.get('clinicalTag') || '').toUpperCase())
  const [activeOnlyFilter, setActiveOnlyFilter] = useState(() => searchParams.get('status') === '1')
  const [page, setPage] = useState(1)

  useEffect(() => {
    const pDomain = searchParams.get('domain')
    const pStall = searchParams.get('stallId')
    const pKw = searchParams.get('keyword')
    const pIngId = searchParams.get('ingredientId')
    const pIngName = searchParams.get('ingredientName')
    const pTag = searchParams.get('clinicalTag')
    const pStatus = searchParams.get('status')
    if (pDomain !== null) {
      setDataDomain(parseDomainParam(pDomain, 'CN'))
    } else if (pKw || pStall || pIngId || pTag) {
      setDataDomain('')
    }
    if (pStall !== null) setStallFilter(pStall)
    if (pKw !== null) setKeyword(pKw)
    if (pIngId !== null) setIngredientIdFilter(pIngId)
    if (pIngName !== null) setIngredientNameLabel(pIngName)
    if (pTag !== null) setClinicalTagFilter(pTag.toUpperCase())
    if (pStatus !== null) setActiveOnlyFilter(pStatus === '1')
    if (pDomain || pStall || pKw || pIngId || pTag) setPage(1)
  }, [searchParams])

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
        ingredientId: ingredientIdFilter ? Number(ingredientIdFilter) : undefined,
        clinicalTag: clinicalTagFilter || undefined,
        status: activeOnlyFilter ? 1 : undefined,
      })
      setRows(res.records)
      setTotalDishes(res.total)
    } finally {
      setLoading(false)
    }
  }, [keyword, stallFilter, categoryFilter, rawFilter, dataDomain, ingredientIdFilter, clinicalTagFilter, activeOnlyFilter])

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
          energyKcal: row.energyKcal,
          proteinG: row.proteinG,
          fatG: row.fatG,
          sodiumMg: row.sodiumMg,
          sugarG: row.sugarG,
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

  useEffect(() => {
    const pendingIds = groupedDishes
      .map((d) => d.dishId)
      .filter((id) => !fetchedCcpRef.current.has(id))
    if (pendingIds.length === 0) return
    pendingIds.forEach((id) => fetchedCcpRef.current.add(id))
    let cancelled = false
    Promise.allSettled(
      pendingIds.map(async (id) => ({
        dishId: id,
        guides: await crossHazardApi.matchHazardGuides(id),
      })),
    ).then((results) => {
      if (cancelled) return
      const updates: Record<number, FoodHazardControlGuide[]> = {}
      for (const res of results) {
        if (res.status === 'fulfilled') {
          updates[res.value.dishId] = res.value.guides || []
        }
      }
      if (Object.keys(updates).length > 0) {
        setCcpGuidesByDish((prev) => ({ ...prev, ...updates }))
      }
    })
    return () => {
      cancelled = true
    }
  }, [groupedDishes])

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
              allowAll
              value={dataDomain}
              onChange={(next) => {
                setDataDomain(next)
                setStallFilter('')
                setPage(1)
              }}
            />
            <span className="text-xs text-muted-foreground">
              当前共匹配 <b className="tabular-nums text-foreground">{totalDishes}</b> 项在管菜品 / 食品档案
            </span>
          </div>

          {(clinicalTagFilter || ingredientIdFilter) && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-primary/30 bg-primary/5 px-3 py-2 text-xs">
              <div className="flex flex-wrap items-center gap-2">
                <Filter className="h-3.5 w-3.5 text-primary" />
                <span className="font-semibold text-foreground">当前精准筛选：</span>
                {clinicalTagFilter && (
                  <Badge variant="ai">
                    {CLINICAL_TAG_META[clinicalTagFilter]?.label || clinicalTagFilter}
                    {CLINICAL_TAG_META[clinicalTagFilter]?.hint
                      ? ` · ${CLINICAL_TAG_META[clinicalTagFilter].hint}`
                      : ''}
                  </Badge>
                )}
                {ingredientIdFilter && (
                  <Badge variant="warn">
                    含指定配料：{ingredientNameLabel || `成分 #${ingredientIdFilter}`}
                  </Badge>
                )}
                {activeOnlyFilter && <Badge variant="safe">仅在售</Badge>}
              </div>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="h-7 px-2 text-xs"
                onClick={() => {
                  setClinicalTagFilter('')
                  setIngredientIdFilter('')
                  setIngredientNameLabel('')
                  setActiveOnlyFilter(false)
                  setSearchParams({})
                  setPage(1)
                }}
              >
                <X className="h-3.5 w-3.5" />
                清除精准筛选
              </Button>
            </div>
          )}

          <div ref={searchBoxWrapRef} className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
            <SmartSearchInput
              scope="dish"
              dataDomain={dataDomain}
              value={keyword}
              onChange={(next) => {
                setKeyword(next)
                setPage(1)
              }}
              onSelectSuggestion={(item) => {
                if (item.entityType === 'INGREDIENT' && item.id) {
                  setKeyword('')
                  setIngredientIdFilter(String(item.id))
                  setIngredientNameLabel(item.label)
                  setSearchParams((prev) => {
                    const p = new URLSearchParams(prev)
                    p.set('ingredientId', String(item.id))
                    p.set('ingredientName', item.label)
                    return p
                  })
                  setPage(1)
                } else if (item.entityType === 'STALL' && item.id) {
                  setKeyword('')
                  setStallFilter(String(item.id))
                  if (item.dataDomain === 'CN' || item.dataDomain === 'US') {
                    setDataDomain(item.dataDomain)
                  }
                  setPage(1)
                } else {
                  setKeyword(item.fillValue)
                  if (
                    (item.dataDomain === 'CN' || item.dataDomain === 'US') &&
                    dataDomain &&
                    dataDomain !== item.dataDomain
                  ) {
                    setDataDomain(item.dataDomain)
                    setStallFilter('')
                  }
                  setPage(1)
                }
              }}
              placeholder="搜菜品 / 原料 / 任意标签 / 拼音"
            />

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

          <div className="flex flex-col gap-2.5 border-t border-border/60 pt-2.5 lg:flex-row lg:items-center lg:justify-between">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="mr-0.5 inline-flex items-center gap-1 text-[11px] font-medium text-muted-foreground">
                <Filter className="h-3 w-3" />
                常用风险快筛：
              </span>
              {CLINICAL_TAG_OPTIONS.map((tag) => {
                const active = clinicalTagFilter === tag.code
                return (
                  <button
                    key={tag.code}
                    type="button"
                    title={tag.hint}
                    onClick={() => {
                      const next = active ? '' : tag.code
                      setClinicalTagFilter(next)
                      setSearchParams((prev) => {
                        const p = new URLSearchParams(prev)
                        if (next) p.set('clinicalTag', next)
                        else p.delete('clinicalTag')
                        return p
                      })
                      setPage(1)
                    }}
                    className={
                      active
                        ? 'inline-flex items-center gap-1 rounded-full border border-primary bg-primary/15 px-2.5 py-1 text-[11px] font-semibold text-primary transition'
                        : 'inline-flex items-center gap-1 rounded-full border border-border bg-background/70 px-2.5 py-1 text-[11px] text-muted-foreground transition hover:border-primary/40 hover:text-foreground'
                    }
                  >
                    {active && <span>✓</span>}
                    {tag.shortLabel}
                  </button>
                )
              })}
              <button
                type="button"
                title="点击聚焦上方搜索框，可检索任意临床标签（如高草酸、含乳糖、含咖啡因）、添加剂 E 编码、配料俗称或拼音"
                onClick={() => {
                  const inputEl = searchBoxWrapRef.current?.querySelector('input')
                  inputEl?.focus()
                }}
                className="inline-flex items-center gap-1 rounded-full border border-dashed border-primary/40 bg-primary/5 px-2.5 py-1 text-[11px] font-medium text-primary/90 transition hover:border-primary hover:bg-primary/10"
              >
                + 搜其他标签/配料 ↑
              </button>
            </div>

            <div className="flex shrink-0 flex-wrap items-center justify-end gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => {
                  setKeyword('')
                  setStallFilter('')
                  setCategoryFilter('')
                  setRawFilter('')
                  setClinicalTagFilter('')
                  setIngredientIdFilter('')
                  setIngredientNameLabel('')
                  setActiveOnlyFilter(false)
                  setSearchParams({})
                  setPage(1)
                }}
              >
                重置筛选
              </Button>
              {isStaffOrAdmin && (
                <Button
                  type="button"
                  size="sm"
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
            <div className="space-y-3 rounded-xl bg-muted/50 py-10 text-center text-xs text-muted-foreground">
              <div>
                {dataDomain
                  ? `当前仅在「${dataDomain === 'US' ? '进口包装专柜' : '现烹中餐窗口'}」分区中检索，暂未找到匹配的菜品溯源记录`
                  : '暂无匹配的菜品溯源记录'}
              </div>
              {dataDomain && (keyword || stallFilter || ingredientIdFilter || clinicalTagFilter) && (
                <div>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      setDataDomain('')
                      setStallFilter('')
                      setPage(1)
                    }}
                  >
                    切换到「全部餐饮与商超」继续查找
                  </Button>
                </div>
              )}
            </div>
          ) : (
            groupedDishes.map((dish) => {
              const isOpen = expanded[dish.dishId] ?? true
              const hasRaw = dish.ingredients.some((i) => i.isRaw === 1)
              const dishGuides = ccpGuidesByDish[dish.dishId] || []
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
                          {dishGuides.length > 0 && (
                            <Badge variant="danger" className="gap-1">
                              <ShieldAlert className="h-3 w-3" />
                              防控红线 {dishGuides.length}
                            </Badge>
                          )}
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
                          {dish.energyKcal != null && (
                            <span className="tabular-nums text-foreground/80">
                              每100g参考：{Math.round(dish.energyKcal)} kcal · 蛋白 {dish.proteinG ?? 0}g · 钠 {Math.round(dish.sodiumMg ?? 0)}mg · 糖 {dish.sugarG ?? 0}g
                            </span>
                          )}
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
                        onClick={() => {
                          const dom = (dish.dataDomain ?? dish.stallDomain ?? 'CN').toUpperCase()
                          navigate(`/cross-hazard?dishId=${dish.dishId}&domain=${dom}`)
                        }}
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
                              {dish.ingredients.map((ing, idx) => {
                                const isFilteredIng =
                                  ing.ingredientId != null &&
                                  ingredientIdFilter === String(ing.ingredientId)
                                return (
                                <tr
                                  key={`${dish.dishId}-${ing.ingredientId}-${idx}`}
                                  className={isFilteredIng ? 'bg-primary/5' : undefined}
                                >
                                  <td className="py-2 pr-3 font-semibold text-foreground">
                                    <div className="flex flex-wrap items-center gap-1">
                                      {ing.ingredientId != null ? (
                                        <button
                                          type="button"
                                          title={`点击反查所有含「${ing.ingredientName}」的菜品`}
                                          onClick={() => {
                                            const nextId = String(ing.ingredientId)
                                            const nextName = ing.ingredientName || ''
                                            setIngredientIdFilter(nextId)
                                            setIngredientNameLabel(nextName)
                                            setSearchParams((prev) => {
                                              const p = new URLSearchParams(prev)
                                              p.set('ingredientId', nextId)
                                              if (nextName) p.set('ingredientName', nextName)
                                              return p
                                            })
                                            setPage(1)
                                            window.scrollTo({ top: 0, left: 0, behavior: 'smooth' })
                                          }}
                                          className={
                                            isFilteredIng
                                              ? 'inline-flex items-center gap-1 text-left font-semibold text-primary underline decoration-primary/60 underline-offset-2'
                                              : 'inline-flex items-center gap-1 text-left font-semibold text-foreground transition hover:text-primary hover:underline underline-offset-2'
                                          }
                                        >
                                          <span>{ing.ingredientName}</span>
                                        </button>
                                      ) : (
                                        <span>{ing.ingredientName}</span>
                                      )}
                                      {ing.additiveENumber && (
                                        <span className="rounded bg-indigo-500/15 px-1 py-0.5 font-mono text-[10px] font-medium text-indigo-600 dark:text-indigo-300">
                                          {ing.additiveENumber}
                                        </span>
                                      )}
                                      {isFilteredIng && (
                                        <span className="rounded bg-primary/15 px-1 py-0.5 text-[10px] font-medium text-primary">
                                          已筛选
                                        </span>
                                      )}
                                    </div>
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
                                    <div>
                                      嘌呤:{ing.purineLevel || 'LOW'} · GI:{ing.glycemicIndex || 'LOW'}
                                      {ing.commonAllergen === 1 && (
                                        <Badge variant="danger" className="ml-1.5 px-1.5 py-0 text-[10px]">
                                          致敏原{ing.allergenCode ? `·${ing.allergenCode}` : ''}
                                        </Badge>
                                      )}
                                    </div>
                                    {ing.clinicalTags && (
                                      <div className="mt-1 flex flex-wrap gap-1">
                                        {ing.clinicalTags
                                          .split(/[,，、]/)
                                          .filter(Boolean)
                                          .slice(0, 3)
                                          .map((tag) => (
                                            <span
                                              key={tag}
                                              className="rounded border border-border/80 bg-muted/60 px-1 py-0 text-[10px] text-foreground/80"
                                            >
                                              {tag.trim()}
                                            </span>
                                          ))}
                                      </div>
                                    )}
                                  </td>
                                  <td className="max-w-md py-2 text-muted-foreground">
                                    {ing.ingredientDescription || '--'}
                                  </td>
                                </tr>
                                )
                              })}
                            </tbody>
                          </table>
                        </div>
                      )}

                      {dishGuides.length > 0 && (
                        <div className="mt-3 space-y-2 border-t border-border/70 pt-3">
                          <div className="flex items-center gap-1.5 text-xs font-semibold text-foreground">
                            <ShieldAlert className="h-3.5 w-3.5 text-rose-500" />
                            关联后厨加工与致病菌防控红线 (CCP · {dishGuides.length})
                          </div>
                          <div className="grid gap-2 md:grid-cols-2">
                            {dishGuides.map((guide) => (
                              <div
                                key={guide.id ?? guide.hazardCode}
                                className="rounded-xl border border-rose-200/70 bg-rose-50/40 px-3 py-2 text-xs dark:border-rose-900/60 dark:bg-rose-950/20"
                              >
                                <div className="flex flex-wrap items-center justify-between gap-1.5">
                                  <div className="flex flex-wrap items-center gap-1.5">
                                    <span className="font-semibold text-foreground">
                                      {guide.title}
                                    </span>
                                    <Badge variant="outline" className="text-[10px]">
                                      {guide.hazardCategory}
                                    </Badge>
                                  </div>
                                  <RiskBadge
                                    level={guide.severity}
                                    labelOverride={
                                      guide.severity === 'CRITICAL'
                                        ? '极危红线'
                                        : guide.severity === 'HIGH'
                                          ? '高危防控'
                                          : '中度留意'
                                    }
                                  />
                                </div>
                                <p className="mt-1 leading-relaxed text-[#14532D] dark:text-emerald-300">
                                  <strong>关键控制点 (CCP)：</strong>
                                  {guide.ccpControlMeasure}
                                </p>
                                <p className="mt-1 text-[10px] text-muted-foreground">
                                  标准依据：{guide.sourceStandard}
                                </p>
                              </div>
                            ))}
                          </div>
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
                            [{ing.category}] {ing.name}
                            {ing.additiveENumber ? ` (${ing.additiveENumber})` : ''}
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
