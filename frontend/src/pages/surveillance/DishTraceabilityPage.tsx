import { useCallback, useEffect, useEffectEvent, useMemo, useRef, useState, type FormEvent } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Clock,
  Download,
  FileSpreadsheet,
  Filter,
  FlaskConical,
  Pencil,
  Plus,
  Power,
  ScanSearch,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Store,
  Trash2,
  Upload,
  X,
  XCircle,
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
import { takeOcrDraft } from '@/lib/ocrDishDraft'
import { useAuth } from '@/context/AuthContext'
import { useLatestQuery } from '@/hooks/useLatestQuery'
import { QueryFailure } from '@/components/ui/query-failure'
import { ServingSummary } from '@/pages/trace/TraceLinks'
import { FoodTile } from '@/pages/discover/FoodTile'
import { notify } from '@/lib/notify'
import { formatDishPrice } from '@/lib/utils'
import type {
  CanteenStall,
  CsvDishImportCommitResultVO,
  CsvDishImportPreviewVO,
  DishDetailJoinItem,
  DishIngredientItemDTO,
  FoodHazardControlGuide,
  FoodIngredient,
} from '@/types'

export interface GroupedDish {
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

const COOKING_METHOD_PRESETS = [
  '爆炒',
  '清炒',
  '蒸煮',
  '慢炖',
  '凉拌',
  '红烧',
  '酱卤',
  '油炸',
  '烘烤',
  '冲调',
  '预包装即食',
]

const STORAGE_TEMP_PRESETS = [
  '保温>60℃',
  '低温冷藏2-6℃',
  '冷冻≤-18℃',
  '常温避光',
  '常温现制现售',
]

const DISH_STATUS_META: Record<
  number,
  { label: string; variant: 'safe' | 'danger' | 'ai' }
> = {
  1: { label: '在售', variant: 'safe' },
  2: { label: '待监管审核', variant: 'ai' },
  0: { label: '已下架整顿', variant: 'danger' },
}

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

const loadStalls = (signal: AbortSignal) => stallApi.list(undefined, signal)
const loadIngredients = (signal: AbortSignal) => ingredientApi.list(undefined, signal)
const noStalls: CanteenStall[] = []
const noIngredients: FoodIngredient[] = []

export function DishTraceabilityPage() {
  const { user, isAdmin, isStaffOrAdmin } = useAuth()
  const isStallStaff = isStaffOrAdmin && !isAdmin
  const boundStallId = user?.stallId ?? null
  const navigate = useNavigate()
  const [searchParams, navigateSearch] = useSearchParams()
  const sites = useLatestQuery(loadStalls)
  const ingredients = useLatestQuery(isStaffOrAdmin ? loadIngredients : null)
  const stalls = sites.data ?? noStalls
  const allIngredients = ingredients.data ?? noIngredients
  const directoryLoading = sites.loading || ingredients.loading
  const missingSites = !sites.loading && !stalls.length
  const missingIngredients = isStaffOrAdmin && !ingredients.loading && !allIngredients.length
  const canEdit = isStaffOrAdmin && !directoryLoading && !missingSites && !missingIngredients &&
    (!isStallStaff || stalls.some(s => s.id === boundStallId))

  function preferredStallFor(domain: DataDomainFilter) {
    if (isStallStaff) return stalls.find(s => s.id === boundStallId)
    return stalls.find(s => (s.dataDomain || 'CN').toUpperCase() === domain) ?? stalls[0]
  }
  const [expanded, setExpanded] = useState<Record<number, boolean>>({})
  const [fullList, setFullList] = useState(false)
  const [showFilters, setShowFilters] = useState(false)
  const cards = !isStaffOrAdmin && !fullList
  // 缺省为待加载，null 为请求失败，只有空数组表示确认无匹配项。
  const [ccpGuidesByDish, setCcpGuidesByDish] = useState<Record<number, FoodHazardControlGuide[] | null>>({})
  const searchBoxWrapRef = useRef<HTMLDivElement | null>(null)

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
  const [statusFilter, setStatusFilter] = useState<string>(() => {
    const raw = searchParams.get('status')
    return raw === '0' || raw === '1' || raw === '2' ? raw : ''
  })
  const [page, setPage] = useState(1)
  const activeFilters = [stallFilter, categoryFilter, rawFilter, statusFilter].filter(Boolean).length
  const [reloadToken, setReloadToken] = useState(0)
  // Local filter changes already update the form. Apply external links and browser history before querying.
  const [lastSearch, setLastSearch] = useState(searchParams.toString())
  function setSearchParams(update: URLSearchParams | Record<string, string> | ((prev: URLSearchParams) => URLSearchParams)) {
    const next = typeof update === 'function' ? update(searchParams) : new URLSearchParams(update)
    setLastSearch(next.toString())
    navigateSearch(next)
  }
  if (lastSearch !== searchParams.toString()) {
    setLastSearch(searchParams.toString())
    const pDomain = searchParams.get('domain')
    const pStall = searchParams.get('stallId')
    const pKw = searchParams.get('keyword')
    const pCat = searchParams.get('category')
    const pIsRaw = searchParams.get('isRaw')
    const pIngId = searchParams.get('ingredientId')
    const pIngName = searchParams.get('ingredientName')
    const pTag = searchParams.get('clinicalTag')
    const pStatus = searchParams.get('status')
    const hasExplicitFilter = Boolean(pKw || pStall || pIngId || pTag)

    if (pDomain !== null) {
      setDataDomain(parseDomainParam(pDomain, 'CN'))
    } else {
      setDataDomain(hasExplicitFilter ? '' : 'CN')
    }
    setStallFilter(pStall ?? '')
    setKeyword(pKw ?? '')
    setCategoryFilter(pCat ?? '')
    setRawFilter(pIsRaw ?? '')
    setIngredientIdFilter(pIngId ?? '')
    setIngredientNameLabel(pIngName ?? '')
    setClinicalTagFilter((pTag ?? '').toUpperCase())
    setStatusFilter(pStatus === '0' || pStatus === '1' || pStatus === '2' ? pStatus : '')
    setPage(1)
  }

  const [createOpen, setCreateOpen] = useState(false)
  const [editingDishId, setEditingDishId] = useState<number | null>(null)
  const [editingDishStatus, setEditingDishStatus] = useState<number | null>(null)
  const [creating, setCreating] = useState(false)
  const [ingredientPickerKw, setIngredientPickerKw] = useState('')
  const [ocrImportBanner, setOcrImportBanner] = useState<{
    matchedCount: number
    unmatched: string[]
    mayContainClaims: string[]
  } | null>(null)

  // CSV Batch Import state
  const [csvOpen, setCsvOpen] = useState(false)
  const [csvLoading, setCsvLoading] = useState(false)
  const [csvCommitting, setCsvCommitting] = useState(false)
  const [csvPreview, setCsvPreview] = useState<CsvDishImportPreviewVO | null>(null)
  const [csvSelectedRows, setCsvSelectedRows] = useState<number[]>([])
  const [csvCommitResult, setCsvCommitResult] = useState<CsvDishImportCommitResultVO | null>(null)
  const [form, setForm] = useState({
    stallId: 0,
    dishName: '',
    category: '热炒',
    price: '12.00',
    cookingMethod: '爆炒',
    shelfLifeHours: '4',
    storageTemp: '保温>60℃',
    energyKcal: '',
    proteinG: '',
    fatG: '',
    sodiumMg: '',
    sugarG: '',
    resubmitForAudit: false,
  })
  const [recipeItems, setRecipeItems] = useState<DishIngredientItemDTO[]>([])

  const ingredientMap = useMemo(() => {
    const map = new Map<number, FoodIngredient>()
    for (const ing of allIngredients) {
      if (ing.id != null) map.set(ing.id, ing)
    }
    return map
  }, [allIngredients])

  const buildDraftPayload = useCallback(() => {
    const targetStall = stalls.find((s) => s.id === Number(form.stallId))
    const createDomain = (targetStall?.dataDomain || dataDomain || 'CN').toUpperCase()
    const parseOptNum = (v: string): number | undefined => {
      const t = v.trim()
      if (!t) return undefined
      const n = Number(t)
      return Number.isFinite(n) ? n : undefined
    }
    return {
      stallId: Number(form.stallId),
      dishName: form.dishName.trim(),
      category: form.category,
      price: parseOptNum(form.price) ?? 0,
      cookingMethod: form.cookingMethod,
      shelfLifeHours: Number(form.shelfLifeHours) || 4,
      storageTemp: form.storageTemp,
      dataDomain: createDomain,
      energyKcal: parseOptNum(form.energyKcal),
      proteinG: parseOptNum(form.proteinG),
      fatG: parseOptNum(form.fatG),
      sodiumMg: parseOptNum(form.sodiumMg),
      sugarG: parseOptNum(form.sugarG),
      resubmitForAudit: form.resubmitForAudit,
      ingredients: recipeItems,
    }
  }, [form, recipeItems, stalls, dataDomain])

  const validateDraft = useCallback((signal: AbortSignal) =>
    dishApi.validate(buildDraftPayload(), editingDishId, signal), [buildDraftPayload, editingDishId])
  const {data: validationResult, loading: validatingDraft, error: draftError, reload: retryDraft} = useLatestQuery(createOpen ? validateDraft : null, 320)
  const fetchDetails = useCallback((signal: AbortSignal) => dishApi.pageDetails({
    page,
    size: PAGE_SIZE,
    keyword: keyword.trim() || undefined,
    stallId: stallFilter ? Number(stallFilter) : undefined,
    category: categoryFilter || undefined,
    isRaw: rawFilter !== '' ? Number(rawFilter) : undefined,
    dataDomain: dataDomain || undefined,
    ingredientId: ingredientIdFilter ? Number(ingredientIdFilter) : undefined,
    clinicalTag: clinicalTagFilter || undefined,
    status: statusFilter !== '' ? Number(statusFilter) : undefined,
  }, signal), [page, keyword, stallFilter, categoryFilter, rawFilter, dataDomain, ingredientIdFilter, clinicalTagFilter, statusFilter])
  const {data: details, error: listError, loading} = useLatestQuery(fetchDetails, keyword.trim() ? 220 : 0, reloadToken)
  const rows = details?.records
  const totalDishes = details?.total ?? 0

  const fromOcr = searchParams.get('fromOcr') === '1'
  const importDraft = useEffectEvent(() => {
    const draft = takeOcrDraft(user)
    const next = new URLSearchParams(searchParams)
    next.delete('fromOcr')
    setLastSearch(next.toString())
    navigateSearch(next, { replace: true })
    const preferredStall = preferredStallFor('CN')
    if (!draft || !canEdit || !preferredStall?.id) {
      notify('识图草稿已失效或当前账号没有可用档口，请重新识别', { variant: 'warning' })
      return
    }
    try {
      setEditingDishId(null)
      setEditingDishStatus(null)
      setIngredientPickerKw('')
      setForm({
        stallId: preferredStall.id,
        dishName: draft.suggestedDishName || '',
        category: draft.suggestedCategory || '预制即食',
        price: preferredStall.dataDomain === 'US' ? '3.99' : '12.00',
        cookingMethod: draft.suggestedCookingMethod || '预包装即食',
        shelfLifeHours: String(draft.suggestedShelfLifeHours || 24),
        storageTemp: draft.suggestedStorageTemp || '常温避光',
        energyKcal:
          draft.extractedNutrition?.energyKcal != null
            ? String(draft.extractedNutrition.energyKcal)
            : '',
        proteinG:
          draft.extractedNutrition?.proteinG != null
            ? String(draft.extractedNutrition.proteinG)
            : '',
        fatG:
          draft.extractedNutrition?.fatG != null ? String(draft.extractedNutrition.fatG) : '',
        sodiumMg:
          draft.extractedNutrition?.sodiumMg != null
            ? String(draft.extractedNutrition.sodiumMg)
            : '',
        sugarG:
          draft.extractedNutrition?.sugarG != null ? String(draft.extractedNutrition.sugarG) : '',
        resubmitForAudit: false,
      })
      setRecipeItems(
        (draft.matched || []).map((m) => ({
          ingredientId: m.ingredientId,
          proportion: m.proportion || '配料',
          dosageMg: m.dosageMg ?? 50,
          isRaw: m.isRaw ?? 0,
        })),
      )
      setOcrImportBanner({
        matchedCount: draft.matchedCount ?? draft.matched?.length ?? 0,
        unmatched: draft.unmatched || [],
        mayContainClaims: draft.mayContainClaims || [],
      })
      setCreateOpen(true)
    } catch {
      notify('识图草稿无法读取，请重新识别', { variant: 'warning' })
    }
  })
  useEffect(() => {
    if (!fromOcr || directoryLoading || missingSites || missingIngredients) return
    // Consume the draft only once the destination has mounted and remains the current route.
    const frame = requestAnimationFrame(() => importDraft())
    return () => cancelAnimationFrame(frame)
  }, [fromOcr, directoryLoading, missingSites, missingIngredients])

  const handleCsvFileUpload = async (file: File) => {
    if (csvLoading || csvCommitting) return
    setCsvLoading(true)
    setCsvPreview(null)
    setCsvSelectedRows([])
    setCsvCommitResult(null)
    try {
      const preview = await dishApi.previewCsvImport(file)
      setCsvPreview(preview)
      setCsvSelectedRows(preview.rows.filter((r) => r.valid).map((r) => r.rowNumber))
      notify('CSV 逐行校验完成', {
        description: `共 ${preview.totalRows} 行，通过 ${preview.validRows} 行，拦截 ${preview.invalidRows} 行`,
        variant: preview.invalidRows > 0 ? 'warning' : 'success',
      })
    } catch {
      // 保持空预览，避免新文件解析失败后误导入上一个文件。
    } finally {
      setCsvLoading(false)
    }
  }

  const handleCommitCsvImport = async () => {
    if (!csvPreview || csvLoading || csvCommitting || csvCommitResult) return
    const selectedDtos = csvPreview.rows
      .filter((r) => r.valid && r.dto && csvSelectedRows.includes(r.rowNumber))
      .map((r) => r.dto!)
    if (selectedDtos.length === 0) {
      notify('请至少勾选 1 行通过质检的菜品记录', { variant: 'warning' })
      return
    }
    setCsvCommitting(true)
    try {
      const result = await dishApi.commitCsvImport(selectedDtos)
      setCsvCommitResult(result)
      notify(`CSV 批量导菜完成：成功 ${result.successCount} 道`, {
        description:
          result.targetStatusOnSave === 2
            ? '商户批量提交已进入「待监管审核」队列，待管理员核准上架'
            : '已直接建档上架并同步智能搜索索引',
        variant: result.failedCount > 0 ? 'warning' : 'success',
      })
      if (result.targetStatusOnSave === 2 && result.successCount > 0) {
        setStatusFilter('2')
      }
      setPage(1)
      setReloadToken((n) => n + 1)
    } catch {
      // 错误提示由全局拦截器统一展示
    } finally {
      setCsvCommitting(false)
    }
  }

  const groupedDishes = useMemo<GroupedDish[]>(() => {
    const map = new Map<number, GroupedDish>()
    for (const row of rows ?? []) {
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

  const failedGuides = groupedDishes.filter(d => ccpGuidesByDish[d.dishId] === null)
  const clearGuides = (ids: number[]) => setCcpGuidesByDish(prev => {
    const next = { ...prev }
    for (const id of ids) delete next[id]
    return next
  })

  useEffect(() => {
    const ids = groupedDishes.map(d => d.dishId).filter(id => ccpGuidesByDish[id] === undefined)
    if (!ids.length) return
    let cancelled = false
    Promise.allSettled(ids.map(id => crossHazardApi.matchHazardGuides(id))).then(results => {
      if (cancelled) return
      setCcpGuidesByDish(prev => {
        const next = { ...prev }
        results.forEach((result, index) => {
          next[ids[index]] = result.status === 'fulfilled' && Array.isArray(result.value) ? result.value : null
        })
        return next
      })
    })
    return () => { cancelled = true }
  }, [groupedDishes, ccpGuidesByDish])

  const handleUpdateStatus = async (dish: GroupedDish, nextStatus: number) => {
    await dishApi.updateStatus(dish.dishId, nextStatus)
    const msg =
      nextStatus === 1
        ? '菜品已批准上架在售'
        : nextStatus === 2
          ? '已提交监管审核，待管理员核准上架'
          : '菜品已下架整顿'
    notify(msg, {
      description: dish.dishName,
      variant: nextStatus === 1 ? 'success' : nextStatus === 2 ? 'default' : 'warning',
    })
    setReloadToken(n => n + 1)
  }

  const openCreateModal = () => {
    const preferredStall = preferredStallFor(dataDomain)
    if (!canEdit || !preferredStall?.id) return
    setEditingDishId(null)
    setEditingDishStatus(null)
    setOcrImportBanner(null)
    setIngredientPickerKw('')
    setForm({
      stallId: preferredStall.id,
      dishName: '',
      category: '热炒',
      price: preferredStall.dataDomain === 'US' ? '3.99' : '12.00',
      cookingMethod: preferredStall.dataDomain === 'US' ? '预包装即食' : '爆炒',
      shelfLifeHours: preferredStall.dataDomain === 'US' ? '720' : '4',
      storageTemp: preferredStall.dataDomain === 'US' ? '常温避光' : '保温>60℃',
      energyKcal: '',
      proteinG: '',
      fatG: '',
      sodiumMg: '',
      sugarG: '',
      resubmitForAudit: false,
    })
    setRecipeItems([])
    setCreateOpen(true)
  }

  const openEditModal = (dish: GroupedDish) => {
    setEditingDishId(dish.dishId)
    setEditingDishStatus(dish.dishStatus ?? 1)
    setOcrImportBanner(null)
    setIngredientPickerKw('')
    setForm({
      stallId: dish.stallId,
      dishName: dish.dishName,
      category: dish.dishCategory || '热炒',
      price: dish.price != null ? String(dish.price) : '12.00',
      cookingMethod: dish.cookingMethod || '爆炒',
      shelfLifeHours: dish.shelfLifeHours != null ? String(dish.shelfLifeHours) : '4',
      storageTemp: dish.storageTemp || '保温>60℃',
      energyKcal: dish.energyKcal != null ? String(dish.energyKcal) : '',
      proteinG: dish.proteinG != null ? String(dish.proteinG) : '',
      fatG: dish.fatG != null ? String(dish.fatG) : '',
      sodiumMg: dish.sodiumMg != null ? String(dish.sodiumMg) : '',
      sugarG: dish.sugarG != null ? String(dish.sugarG) : '',
      resubmitForAudit: isStallStaff && dish.dishStatus === 0,
    })
    setRecipeItems(
      dish.ingredients
        .filter((i) => i.ingredientId != null)
        .map((i) => ({
          ingredientId: i.ingredientId!,
          proportion: i.ingredientProportion || '配料',
          dosageMg: i.dosageMg ?? 50,
          isRaw: i.isRaw ?? 0,
        })),
    )
    setCreateOpen(true)
  }

  const addIngredientToRecipe = (ingredientId: number) => {
    if (recipeItems.some((r) => r.ingredientId === ingredientId)) {
      const existing = ingredientMap.get(ingredientId)
      notify('该原料已在配方列表中', {
        description: existing ? `${existing.name} 请勿重复添加` : undefined,
        variant: 'warning',
      })
      return
    }
    const ing = ingredientMap.get(ingredientId)
    const isSeasoning = ing?.category === '调味品与油脂' || ing?.category === '食品添加剂'
    setRecipeItems((prev) => [
      ...prev,
      {
        ingredientId,
        proportion: prev.length === 0 && !isSeasoning ? '主料(55%)' : isSeasoning ? '调味(5%)' : '辅料(25%)',
        dosageMg: isSeasoning ? 15 : 100,
        isRaw: 0,
      },
    ])
    setIngredientPickerKw('')
  }

  const handleSaveDish = async (e: FormEvent) => {
    e.preventDefault()
    if (!canEdit || !stalls.some(s => s.id === form.stallId) || (isStallStaff && form.stallId !== boundStallId)) {
      notify('请核对所属档口后再保存', { variant: 'warning' })
      return
    }
    const payload = buildDraftPayload()
    if (!payload.dishName || payload.ingredients.length === 0) {
      notify('请填写规范菜品名称并至少添加 1 项配方成分', { variant: 'warning' })
      return
    }
    if (!validationResult) return
    if (!validationResult.valid) {
      notify('请先修正红线拦截项后再提交', {
        description: validationResult.hardErrors[0],
        variant: 'warning',
      })
      return
    }
    setCreating(true)
    try {
      if (editingDishId != null) {
        const updated = await dishApi.update(editingDishId, payload)
        clearGuides([editingDishId])
        notify('菜品档案与配方已更新', {
          description: `#${updated.id} ${updated.dishName}${
            updated.status === 2 ? '（已提交监管审核）' : ''
          }`,
          variant: 'success',
        })
        if (updated.status === 2) {
          setStatusFilter('2')
        }
      } else {
        const created = await dishApi.create(payload)
        const pendingAudit = created.status === 2
        notify(pendingAudit ? '菜品已提交待监管审核' : '菜品及配方建档成功', {
          description: pendingAudit
            ? `[${payload.dataDomain}] #${created.id} ${created.dishName}，待监管管理员核验后正式上架`
            : `[${payload.dataDomain}] #${created.id} ${created.dishName}（营养参考值已同步写入）`,
          variant: 'success',
        })
        if (pendingAudit) {
          setStatusFilter('2')
        }
        if (payload.dataDomain === 'CN' || payload.dataDomain === 'US') {
          setDataDomain(payload.dataDomain)
        }
        setPage(1)
      }
      setCreateOpen(false)
      setEditingDishId(null)
      setReloadToken((n) => n + 1)
    } catch {
      // 错误提示由全局拦截器统一展示
    } finally {
      setCreating(false)
    }
  }

  return (
    <div className="space-y-5">
      <Card className="catalog-filters">
        <CardContent className="flex flex-col gap-3 p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <DomainFilterBar
              allowAll
              compact={!isStaffOrAdmin}
              value={dataDomain}
              onChange={(next) => {
                setDataDomain(next)
                setStallFilter('')
                setPage(1)
              }}
            />
            {isStaffOrAdmin
              ? <span className="text-xs text-muted-foreground">
                  当前共匹配 <b className="tabular-nums text-foreground">{details?.total ?? '—'}</b> 项在管菜品 / 食品档案
                </span>
              : <button type="button" className="reader-filter-toggle" aria-expanded={showFilters}
                  onClick={() => setShowFilters(v => !v)}>
                  <Filter size={15} />{showFilters ? '收起' : '筛选'}{activeFilters > 0 && ' (' + activeFilters + ')'}
                </button>}
          </div>

          {(clinicalTagFilter || ingredientIdFilter) && (
            <div className="focus-filter flex flex-wrap items-center justify-between gap-2 rounded-xl border border-primary/30 bg-primary/5 px-3 py-2 text-xs">
              <div className="flex flex-wrap items-center gap-2">
                <Filter className="h-3.5 w-3.5 text-primary" />
                {isStaffOrAdmin && <span className="font-semibold text-foreground">当前精准筛选：</span>}
                {clinicalTagFilter && (
                  <Badge variant="ai">
                    {CLINICAL_TAG_META[clinicalTagFilter]?.label || clinicalTagFilter}
                    {isStaffOrAdmin && CLINICAL_TAG_META[clinicalTagFilter]?.hint
                      ? ` · ${CLINICAL_TAG_META[clinicalTagFilter].hint}`
                      : ''}
                  </Badge>
                )}
                {ingredientIdFilter && (
                  <Badge variant="warn">
                    含指定配料：{ingredientNameLabel || `成分 #${ingredientIdFilter}`}
                  </Badge>
                )}
                {statusFilter !== '' && (
                  <Badge variant={DISH_STATUS_META[Number(statusFilter)]?.variant || 'outline'}>
                    状态：{DISH_STATUS_META[Number(statusFilter)]?.label || statusFilter}
                  </Badge>
                )}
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
                  setStatusFilter('')
                  setSearchParams({})
                  setPage(1)
                }}
              >
                <X className="h-3.5 w-3.5" />
                清除精准筛选
              </Button>
            </div>
          )}

          <div ref={searchBoxWrapRef} className={isStaffOrAdmin || showFilters ? 'grid gap-2.5 sm:grid-cols-2 lg:grid-cols-5' : ''}>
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
              placeholder={isStaffOrAdmin ? '搜菜品 / 原料 / 任意标签 / 拼音' : '搜索菜品、食品或配料'}
            />

            {(isStaffOrAdmin || showFilters) && <>
            <Select
              aria-label="按档口筛选"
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
              aria-label="按食品分类筛选"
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
              aria-label="按生熟筛选"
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

            <Select
              aria-label="按上架状态筛选"
              value={statusFilter}
              onChange={(e) => {
                setStatusFilter(e.target.value)
                setPage(1)
              }}
            >
              <option value="">全部上架状态</option>
              <option value="1">在售菜品</option>
              <option value="2">待监管审核</option>
              <option value="0">已下架整顿</option>
            </Select>
            </>}
          </div>

          {!isStaffOrAdmin && !showFilters && activeFilters > 0 && (
            <button type="button" onClick={() => setShowFilters(true)} className="text-left text-xs text-muted-foreground">
              {[stallFilter && (stalls.find(s => String(s.id) === stallFilter)?.stallName || '指定档口'), categoryFilter,
                rawFilter && (rawFilter === '1' ? '含生鲜原料' : '纯熟化加工'),
                statusFilter && DISH_STATUS_META[Number(statusFilter)]?.label].filter(Boolean).join(' · ')}　修改筛选
            </button>
          )}
          {(isStaffOrAdmin || showFilters) && (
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
                  setStatusFilter('')
                  setSearchParams({})
                  setPage(1)
                }}
              >
                重置筛选
              </Button>
              {isStaffOrAdmin && (
                <>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => navigate('/cross-hazard?tab=ocr')}
                  >
                    <ScanSearch className="h-4 w-4" />
                    OCR 识图建菜
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => {
                      setCsvPreview(null)
                      setCsvCommitResult(null)
                      setCsvSelectedRows([])
                      setCsvOpen(true)
                    }}
                  >
                    <FileSpreadsheet className="h-4 w-4" />
                    CSV 批量导菜
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    disabled={!canEdit}
                    onClick={openCreateModal}
                  >
                    <Plus className="h-4 w-4" />
                    录入新菜品与配方
                  </Button>
                </>
              )}
            </div>
          </div>)}
        </CardContent>
      </Card>

      {(missingSites || missingIngredients) && (
        <div role="alert" className="flex flex-wrap items-center gap-3 text-sm text-muted-foreground">
          <span>{missingSites ? '档口' : '原料'}目录暂不可用。{fromOcr && '已保留识图草稿，重试后继续。'}</span>
          <Button variant="outline" size="sm" onClick={() => {
            if (missingSites) sites.reload()
            if (missingIngredients) ingredients.reload()
          }}>重新加载目录</Button>
        </div>
      )}
      {isStallStaff && !directoryLoading && !missingSites && !missingIngredients && !canEdit &&
        <p role="status" className="text-sm text-muted-foreground">暂未绑定可用档口，无法录入或编辑菜品。</p>}

      {/* Traceability List */}
      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <CardTitle>{isStaffOrAdmin ? '菜品配料与风险溯源档案' : '找到 ' + (details?.total ?? '—') + ' 项食品'}</CardTitle>
            {!isStaffOrAdmin && <div role="group" aria-label="食品展示方式" className="catalog-mode">
              <button type="button" aria-pressed={cards} onClick={() => setFullList(false)}>食品卡片</button>
              <button type="button" aria-pressed={!cards} onClick={() => setFullList(true)}>完整配方</button>
            </div>}
          </div>
          <CardDescription>
            {isStaffOrAdmin ? '完整查看每道餐品的来源档口、加工工艺、存储温控与全部原料成分明细' : '配料以实际包装或门店信息为准。未标出过敏原不代表不含。'}
          </CardDescription>
        </CardHeader>
        <CardContent className={cards ? 'catalog-results' : 'space-y-3'}>
          {failedGuides.length > 0 && <QueryFailure name={`本页 ${failedGuides.length} 道菜品的防控指南`}
            retry={() => clearGuides(failedGuides.map(d => d.dishId))} />}
          {loading ? (
            <div className="py-12 text-center text-xs text-muted-foreground">正在加载全息档案...</div>
          ) : listError ? (
            <div role="alert" className="space-x-3 py-10 text-center text-sm">
              <span>菜品档案查询失败</span>
              <Button variant="outline" size="sm" onClick={() => setReloadToken(n=>n+1)}>重新查询</Button>
            </div>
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
              if (cards) return <FoodTile key={dish.dishId} dish={dish}
                status={DISH_STATUS_META[dish.dishStatus ?? -1]?.label}
                guides={ccpGuidesByDish[dish.dishId]} />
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
                          <Badge variant={DISH_STATUS_META[dish.dishStatus ?? 1]?.variant || 'safe'}>
                            {DISH_STATUS_META[dish.dishStatus ?? 1]?.label || '在售'}
                          </Badge>
                          {hasRaw && <Badge variant="warn">含生鲜原料</Badge>}
                        {ccpGuidesByDish[dish.dishId] === null && <Badge variant="warn">防控指南未加载</Badge>}
                        {ccpGuidesByDish[dish.dishId] === undefined && <Badge variant="outline">正在核对防控指南…</Badge>}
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
                            : '门店参考标价 (RMB)'
                        }
                      >
                        {formatDishPrice(dish.price, dish.dataDomain ?? dish.stallDomain)}
                      </span>
                      <ServingSummary dishId={dish.dishId} name={dish.dishName} />
                      {(isAdmin || (isStallStaff && boundStallId != null && dish.stallId === boundStallId)) && (
                        <>
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            disabled={!canEdit || !stalls.some(s => s.id === dish.stallId)}
                            onClick={() => openEditModal(dish)}
                          >
                            <Pencil className="h-3.5 w-3.5" />
                            编辑补录
                          </Button>

                          {dish.dishStatus === 2 ? (
                            isAdmin ? (
                              <>
                                <Button
                                  type="button"
                                  size="sm"
                                  onClick={() => void handleUpdateStatus(dish, 1)}
                                >
                                  <ShieldCheck className="h-3.5 w-3.5" />
                                  批准上架
                                </Button>
                                <Button
                                  type="button"
                                  variant="outline"
                                  size="sm"
                                  onClick={() => void handleUpdateStatus(dish, 0)}
                                >
                                  <XCircle className="h-3.5 w-3.5" />
                                  驳回
                                </Button>
                              </>
                            ) : (
                              <Badge variant="ai" className="gap-1">
                                <Clock className="h-3 w-3" />
                                待监管审核
                              </Badge>
                            )
                          ) : dish.dishStatus === 0 ? (
                            isAdmin ? (
                              <Button
                                type="button"
                                variant="outline"
                                size="sm"
                                onClick={() => void handleUpdateStatus(dish, 1)}
                              >
                                <Power className="h-3.5 w-3.5" />
                                恢复上架
                              </Button>
                            ) : (
                              <Button
                                type="button"
                                variant="outline"
                                size="sm"
                                onClick={() => void handleUpdateStatus(dish, 2)}
                              >
                                <Clock className="h-3.5 w-3.5" />
                                申请复审
                              </Button>
                            )
                          ) : (
                            <Button
                              type="button"
                              variant="outline"
                              size="sm"
                              onClick={() => void handleUpdateStatus(dish, 0)}
                            >
                              <Power className="h-3.5 w-3.5" />
                              下架
                            </Button>
                          )}
                        </>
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

          {details && <PaginationBar
            page={page}
            pageSize={PAGE_SIZE}
            total={totalDishes}
            onPageChange={setPage}
          />}
        </CardContent>
      </Card>

      {/* Unified Create / Edit Dish & Recipe Modal */}
      <Dialog
        open={createOpen}
        onOpenChange={(open) => {
          setCreateOpen(open)
          if (!open) setEditingDishId(null)
        }}
      >
        <DialogContent className="max-w-3xl">
          <DialogHeader>
            <DialogTitle className="flex flex-wrap items-center gap-2">
              <span>{editingDishId ? `编辑与补录菜品档案 #${editingDishId}` : '录入新食品与配方成分'}</span>
              {validationResult && (
                <Badge
                  variant={
                    !validationResult.valid
                      ? 'danger'
                      : validationResult.completenessScore >= 90
                        ? 'safe'
                        : 'warn'
                  }
                >
                  信息完整度 {validationResult.completenessScore} / 100
                </Badge>
              )}
            </DialogTitle>
            <DialogDescription>
              {isStallStaff
                ? '商户提交新菜品须通过防瞎填与致敏原语义校验，并自动进入「待监管审核」，经管理员核准后正式上架'
                : '内置反乱码/去重/菜名与配方致敏原语义核验，并自动估算补齐定量营养 5 项参考值'}
            </DialogDescription>
          </DialogHeader>

          <form onSubmit={handleSaveDish} className="space-y-4">
            {ocrImportBanner && (
              <div className="space-y-1 rounded-xl border border-primary/35 bg-primary/5 p-3 text-xs">
                <div className="flex items-center gap-1.5 font-semibold text-primary">
                  <ScanSearch className="h-4 w-4" />
                  已从配料表 OCR 自动对齐导入 {ocrImportBanner.matchedCount} 项成分库原料
                </div>
                <p className="text-[11px] text-muted-foreground">
                  自动匹配的配料、默认占比、用量和存放时限仅为草稿估值。请对照原包装修正后再保存。
                </p>
                {ocrImportBanner.mayContainClaims.length > 0 && (
                  <p className="text-amber-700 dark:text-amber-300">
                    下列包装声明未作为确定配料导入，请单独核对。{ocrImportBanner.mayContainClaims.join('、')}
                  </p>
                )}
                {ocrImportBanner.unmatched.length > 0 && (
                  <p className="text-[11px] text-amber-700 dark:text-amber-300">
                    未在成分库命中的包装原词（可手工搜索替代或先去成分库录入）：
                    {ocrImportBanner.unmatched.join('、')}
                  </p>
                )}
              </div>
            )}

            {/* 1. Basic Metadata */}
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1">
                <label className="text-xs font-medium">
                  所属商户档口 *
                  {isStallStaff
                    ? boundStallId != null
                      ? '（已锁定本人档口）'
                      : '（当前账号未绑定档口，请联系管理员）'
                    : ''}
                </label>
                <Select
                  value={String(form.stallId)}
                  disabled={isStallStaff}
                  onChange={(e) => {
                    const sid = Number(e.target.value)
                    const chosen = stalls.find((s) => s.id === sid)
                    setForm((prev) => ({
                      ...prev,
                      stallId: sid,
                      price: editingDishId
                        ? prev.price
                        : chosen?.dataDomain === 'US'
                          ? '3.99'
                          : '12.00',
                    }))
                  }}
                >
                  {(isStallStaff
                    ? boundStallId != null
                      ? stalls.filter((s) => s.id === boundStallId)
                      : []
                    : stalls
                  ).map((s) => (
                    <option key={s.id} value={String(s.id)}>
                      [{s.dataDomain || 'CN'}] {s.stallName}（{s.canteenName}）
                    </option>
                  ))}
                  {isStallStaff && boundStallId == null && (
                    <option value="">暂未绑定归属档口</option>
                  )}
                </Select>
              </div>
              <div className="space-y-1">
                <label className="text-xs font-medium">菜品 / 商品名称 *</label>
                <Input
                  value={form.dishName}
                  onChange={(e) => setForm({ ...form, dishName: e.target.value })}
                  placeholder="例如：番茄炒鸡蛋 / 秘制海虾烧豆腐"
                  required
                />
              </div>
            </div>

            <div className="grid gap-3 sm:grid-cols-4">
              <div className="space-y-1">
                <label className="text-xs font-medium">菜品分类 *</label>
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
                <label className="text-xs font-medium">烹饪工艺 / 加工分级 *</label>
                <Select
                  value={form.cookingMethod}
                  onChange={(e) => setForm({ ...form, cookingMethod: e.target.value })}
                >
                  {form.cookingMethod && !COOKING_METHOD_PRESETS.includes(form.cookingMethod) && (
                    <option value={form.cookingMethod}>{form.cookingMethod}</option>
                  )}
                  {COOKING_METHOD_PRESETS.map((m) => (
                    <option key={m} value={m}>
                      {m}
                    </option>
                  ))}
                </Select>
              </div>
              <div className="space-y-1">
                <label className="text-xs font-medium">保存环境温控 *</label>
                <Select
                  value={form.storageTemp}
                  onChange={(e) => setForm({ ...form, storageTemp: e.target.value })}
                >
                  {form.storageTemp && !STORAGE_TEMP_PRESETS.includes(form.storageTemp) && (
                    <option value={form.storageTemp}>{form.storageTemp}</option>
                  )}
                  {STORAGE_TEMP_PRESETS.map((t) => (
                    <option key={t} value={t}>
                      {t}
                    </option>
                  ))}
                </Select>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div className="space-y-1">
                  <label className="text-xs font-medium">
                    {(stalls.find((s) => s.id === Number(form.stallId))?.dataDomain || 'CN') === 'US'
                      ? '售价 ($)'
                      : '售价 (¥)'}
                  </label>
                  <Input
                    type="number"
                    step="0.01"
                    min="0.1"
                    value={form.price}
                    onChange={(e) => setForm({ ...form, price: e.target.value })}
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-xs font-medium">时限 (h)</label>
                  <Input
                    type="number"
                    min="1"
                    value={form.shelfLifeHours}
                    onChange={(e) => setForm({ ...form, shelfLifeHours: e.target.value })}
                  />
                </div>
              </div>
            </div>

            {/* 2. Searchable Recipe Ingredient Picker */}
            <div className="space-y-2.5 rounded-xl border border-border bg-muted/25 p-3.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <span className="text-xs font-semibold">
                    关联配方原料清单（已选 {recipeItems.length} 项）
                  </span>
                  <p className="text-[11px] text-muted-foreground">
                    直接搜索原料名、俗称（如西红柿/洋芋）、E 编码或拼音，点选即加入配方；现烹菜至少选 2 项且须含实质主材
                  </p>
                </div>
              </div>

              <SmartSearchInput
                scope="ingredient"
                value={ingredientPickerKw}
                onChange={setIngredientPickerKw}
                onSelectSuggestion={(item) => {
                  if (item.id) {
                    addIngredientToRecipe(item.id)
                  }
                }}
                placeholder="搜原料名 / 俗称 / E编码 / 拼音（点选加入配方）"
              />

              {recipeItems.length === 0 ? (
                <div className="rounded-lg border border-dashed border-border py-5 text-center text-xs text-muted-foreground">
                  暂未添加配方原料，请在上方搜索框中点选主料与辅料
                </div>
              ) : (
                <div className="space-y-2">
                  {recipeItems.map((item, idx) => {
                    const ing = ingredientMap.get(item.ingredientId)
                    return (
                      <div
                        key={`${item.ingredientId}-${idx}`}
                        className="grid items-center gap-2 rounded-lg border border-border bg-card p-2 sm:grid-cols-12"
                      >
                        <div className="sm:col-span-5">
                          <div className="flex flex-wrap items-center gap-1.5 text-xs font-semibold text-foreground">
                            <span>{ing ? ing.name : `成分 #${item.ingredientId}`}</span>
                            {ing?.additiveENumber && (
                              <Badge variant="outline" className="px-1 py-0 text-[10px]">
                                {ing.additiveENumber}
                              </Badge>
                            )}
                            {ing?.commonAllergen === 1 && (
                              <Badge variant="warn" className="px-1 py-0 text-[10px]">
                                致敏原
                              </Badge>
                            )}
                          </div>
                          <div className="text-[10px] text-muted-foreground">
                            {ing?.category || '成分库原料'}
                            {ing?.clinicalTags ? ` · ${ing.clinicalTags}` : ''}
                          </div>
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
                            placeholder="配比(如主料50%)"
                            className="h-8 text-xs"
                          />
                        </div>
                        <div className="sm:col-span-2">
                          <Input
                            type="number"
                            min="0"
                            value={String(item.dosageMg ?? 0)}
                            onChange={(e) =>
                              setRecipeItems((prev) =>
                                prev.map((row, i) =>
                                  i === idx ? { ...row, dosageMg: Number(e.target.value) } : row,
                                ),
                              )
                            }
                            placeholder="用量"
                            className="h-8 text-xs"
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
                            className="h-8 text-xs"
                          >
                            <option value="0">熟化</option>
                            <option value="1">生鲜</option>
                          </Select>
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
                        </div>
                      </div>
                    )
                  })}
                </div>
              )}
            </div>

            {/* 3. Quantitative Nutrition 5 Fields + Auto-Estimate */}
            <div className="space-y-2 rounded-xl border border-border bg-muted/20 p-3.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <span className="text-xs font-semibold">定量营养参考值（每 100g，留空保存时自动估算）</span>
                  <p className="text-[11px] text-muted-foreground">
                    支撑个人点餐单餐控钠、控糖与慢病定量汇总；如有实测或包装营养表可直接填精确值
                  </p>
                </div>
                {validationResult?.estimatedNutrition && (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className="h-7 text-[11px]"
                    onClick={() => {
                      const est = validationResult.estimatedNutrition
                      setForm((prev) => ({
                        ...prev,
                        energyKcal: est.energyKcal != null ? String(est.energyKcal) : prev.energyKcal,
                        proteinG: est.proteinG != null ? String(est.proteinG) : prev.proteinG,
                        fatG: est.fatG != null ? String(est.fatG) : prev.fatG,
                        sodiumMg: est.sodiumMg != null ? String(est.sodiumMg) : prev.sodiumMg,
                        sugarG: est.sugarG != null ? String(est.sugarG) : prev.sugarG,
                      }))
                    }}
                  >
                    <Sparkles className="h-3 w-3" />
                    一键填入估算值
                  </Button>
                )}
              </div>
              <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-5">
                <div className="space-y-1">
                  <label className="text-[11px] text-muted-foreground">热量 (kcal)</label>
                  <Input
                    type="number"
                    step="0.1"
                    min="0"
                    value={form.energyKcal}
                    onChange={(e) => setForm({ ...form, energyKcal: e.target.value })}
                    placeholder={
                      validationResult?.estimatedNutrition?.energyKcal != null
                        ? `估算 ${validationResult.estimatedNutrition.energyKcal}`
                        : '自动估算'
                    }
                    className="h-8 text-xs"
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-[11px] text-muted-foreground">蛋白质 (g)</label>
                  <Input
                    type="number"
                    step="0.1"
                    min="0"
                    value={form.proteinG}
                    onChange={(e) => setForm({ ...form, proteinG: e.target.value })}
                    placeholder={
                      validationResult?.estimatedNutrition?.proteinG != null
                        ? `估算 ${validationResult.estimatedNutrition.proteinG}`
                        : '自动估算'
                    }
                    className="h-8 text-xs"
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-[11px] text-muted-foreground">脂肪 (g)</label>
                  <Input
                    type="number"
                    step="0.1"
                    min="0"
                    value={form.fatG}
                    onChange={(e) => setForm({ ...form, fatG: e.target.value })}
                    placeholder={
                      validationResult?.estimatedNutrition?.fatG != null
                        ? `估算 ${validationResult.estimatedNutrition.fatG}`
                        : '自动估算'
                    }
                    className="h-8 text-xs"
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-[11px] text-muted-foreground">钠 (mg)</label>
                  <Input
                    type="number"
                    step="1"
                    min="0"
                    value={form.sodiumMg}
                    onChange={(e) => setForm({ ...form, sodiumMg: e.target.value })}
                    placeholder={
                      validationResult?.estimatedNutrition?.sodiumMg != null
                        ? `估算 ${validationResult.estimatedNutrition.sodiumMg}`
                        : '自动估算'
                    }
                    className="h-8 text-xs"
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-[11px] text-muted-foreground">糖 (g)</label>
                  <Input
                    type="number"
                    step="0.1"
                    min="0"
                    value={form.sugarG}
                    onChange={(e) => setForm({ ...form, sugarG: e.target.value })}
                    placeholder={
                      validationResult?.estimatedNutrition?.sugarG != null
                        ? `估算 ${validationResult.estimatedNutrition.sugarG}`
                        : '自动估算'
                    }
                    className="h-8 text-xs"
                  />
                </div>
              </div>
            </div>

            {/* 4. Live Completeness Checklist & Tiered Anti-Junk Validation Panel */}
              {draftError && <QueryFailure name="配方完整度核验" retry={retryDraft} />}
              {validatingDraft && <p role="status" className="text-xs">正在核验配方…</p>}
            {validationResult && (
              <div className="space-y-2.5 rounded-xl border border-border bg-card p-3.5 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 font-semibold text-foreground">
                    <ShieldCheck className="h-4 w-4 text-primary" />
                    <span>实时信息完整度与防瞎填体检</span>
                  </div>
                  <Badge variant={validationResult.targetStatusOnSave === 2 ? 'ai' : 'safe'}>
                    {validationResult.targetStatusLabel}
                  </Badge>
                </div>

                {/* Progress Bar */}
                <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted">
                  <div
                    className={`h-full transition-all duration-300 ${
                      !validationResult.valid
                        ? 'bg-rose-500'
                        : validationResult.completenessScore >= 90
                          ? 'bg-emerald-500'
                          : 'bg-amber-500'
                    }`}
                    style={{ width: `${Math.min(100, Math.max(0, validationResult.completenessScore))}%` }}
                  />
                </div>

                {/* 5-item Checklist */}
                <div className="grid gap-1.5 sm:grid-cols-2">
                  {validationResult.checklist.map((c) => (
                    <div
                      key={c.key}
                      className="flex items-start gap-1.5 rounded-lg bg-muted/35 px-2.5 py-1.5 text-[11px]"
                    >
                      {c.passed ? (
                        <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-500" />
                      ) : (
                        <XCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-rose-500" />
                      )}
                      <div>
                        <div className="font-medium text-foreground">{c.label}</div>
                        <div className="text-[10px] text-muted-foreground">{c.detail}</div>
                      </div>
                    </div>
                  ))}
                </div>

                {/* Red Hard Errors */}
                {validationResult.hardErrors.length > 0 && (
                  <div className="space-y-1 rounded-lg border border-rose-500/40 bg-rose-500/10 p-2.5 text-[11px] text-rose-700 dark:text-rose-300">
                    <div className="flex items-center gap-1.5 font-semibold">
                      <XCircle className="h-3.5 w-3.5" />
                      红线拦截项（请修正后提交）：
                    </div>
                    <ul className="list-disc space-y-0.5 pl-4">
                      {validationResult.hardErrors.map((err, i) => (
                        <li key={i}>{err}</li>
                      ))}
                    </ul>
                  </div>
                )}

                {/* Yellow Soft Warnings */}
                {validationResult.softWarnings.length > 0 && (
                  <div className="space-y-1 rounded-lg border border-amber-500/40 bg-amber-500/10 p-2.5 text-[11px] text-amber-800 dark:text-amber-300">
                    <div className="flex items-center gap-1.5 font-semibold">
                      <AlertTriangle className="h-3.5 w-3.5" />
                      黄线核对提醒（不影响提交，请确认非漏选）：
                    </div>
                    <ul className="list-disc space-y-0.5 pl-4">
                      {validationResult.softWarnings.map((w, i) => (
                        <li key={i}>{w}</li>
                      ))}
                    </ul>
                  </div>
                )}

                {/* Auto-derived Allergen / Clinical / CCP Preview */}
                {(validationResult.matchedAllergens.length > 0 ||
                  validationResult.matchedCcpGuides.length > 0) && (
                  <div className="flex flex-wrap items-center gap-1.5 border-t border-border/60 pt-2 text-[11px]">
                    {validationResult.matchedAllergens.map((alg) => (
                      <Badge key={alg} variant="warn" className="text-[10px]">
                        自动识别致敏原：{alg}
                      </Badge>
                    ))}
                    {validationResult.matchedCcpGuides.map((g) => (
                      <Badge key={g.hazardCode} variant="danger" className="text-[10px]">
                        命中 CCP 红线：{g.title}
                      </Badge>
                    ))}
                  </div>
                )}
              </div>
            )}

            {editingDishId && isStallStaff && editingDishStatus === 0 && (
              <label className="flex items-center gap-2 rounded-xl border border-border bg-muted/30 px-3 py-2 text-xs cursor-pointer">
                <input
                  type="checkbox"
                  checked={form.resubmitForAudit}
                  onChange={(e) => setForm({ ...form, resubmitForAudit: e.target.checked })}
                  className="h-4 w-4 accent-primary"
                />
                <span>保存整改补录后，同步重新提交监管管理员审核上架</span>
              </label>
            )}

            {ocrImportBanner && (
              <label className="flex items-center gap-2 text-xs font-medium">
                <input type="checkbox" required className="h-4 w-4 accent-primary" />
                我已对照原包装核实配方、用量、共线提示及存放条件
              </label>
            )}
            <div className="flex justify-end gap-2">
              <Button type="button" variant="outline" onClick={() => setCreateOpen(false)}>
                取消
              </Button>
              <Button
                type="submit"
                disabled={creating || !validationResult?.valid}
              >
                {creating
                  ? '保存中...'
                  : editingDishId
                    ? '保存修改与配方'
                    : isStallStaff
                      ? '提交监管审核'
                      : '确认建档上架'}
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>

      {/* CSV Batch Import Wizard Modal */}
      <Dialog open={csvOpen} onOpenChange={open => { if (!csvLoading && !csvCommitting) setCsvOpen(open) }}>
        <DialogContent className="max-w-4xl">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <FileSpreadsheet className="h-5 w-5 text-primary" />
              CSV 批量导入菜品与配方
            </DialogTitle>
            <DialogDescription>
              自动兼容 Excel UTF-8 / GBK 编码，原料列支持俗称与 E 编码（生鲜可加 <code className="rounded bg-muted px-1">:生鲜</code>），每行均经过与手动录入相同的防瞎填校验与营养自动估算
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-4">
            {/* Step 1 & 2 Toolbar */}
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="flex flex-col justify-between gap-2 rounded-xl border border-border bg-muted/25 p-3.5 text-xs">
                <div>
                  <div className="font-semibold text-foreground">第一步：下载标准导入模板</div>
                  <p className="mt-1 text-[11px] text-muted-foreground">
                    UTF-8 BOM 编码，Windows Excel 直接双击打开无中文乱码，内置 2 条完整示例行（含留空自动估算营养写法）。
                  </p>
                </div>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="w-fit"
                  onClick={() => void dishApi.downloadCsvTemplate()}
                >
                  <Download className="h-3.5 w-3.5" />
                  下载标准 CSV 模板
                </Button>
              </div>

              <label className="flex cursor-pointer flex-col items-center justify-center gap-1.5 rounded-xl border-2 border-dashed border-border bg-muted/25 p-4 text-center text-xs transition hover:border-primary/60">
                <Upload className="h-6 w-6 text-primary" />
                <div className="font-semibold text-foreground">
                  {csvLoading ? '正在解析并逐行校验…' : '第二步，选择填写好的 .csv 文件上传预检'}
                </div>
                <div className="text-[11px] text-muted-foreground">
                  单次最多 100 道菜品 · 上传仅预检不写库，确认后再提交
                </div>
                <input
                  type="file"
                  accept=".csv,.txt,text/csv"
                  className="hidden"
                  disabled={csvLoading || csvCommitting}
                  onChange={(e) => {
                    const f = e.target.files?.[0]
                    if (f) void handleCsvFileUpload(f)
                    e.target.value = ''
                  }}
                />
              </label>
            </div>

            {/* Preview Results */}
            {csvPreview && (
              <div className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border bg-card px-3.5 py-2.5 text-xs">
                  <div className="flex flex-wrap items-center gap-3 tabular-nums">
                    <span>
                      共解析 <strong>{csvPreview.totalRows}</strong> 行
                    </span>
                    <span className="text-emerald-600 dark:text-emerald-400">
                      通过质检 <strong>{csvPreview.validRows}</strong> 行
                    </span>
                    <span className="text-rose-600 dark:text-rose-400">
                      红线拦截 <strong>{csvPreview.invalidRows}</strong> 行
                    </span>
                    {csvPreview.warningRows > 0 && (
                      <span className="text-amber-600 dark:text-amber-400">
                        含黄线提醒 <strong>{csvPreview.warningRows}</strong> 行
                      </span>
                    )}
                  </div>
                  <Badge variant={csvPreview.targetStatusOnSave === 2 ? 'ai' : 'safe'}>
                    {csvPreview.targetStatusLabel}
                  </Badge>
                </div>

                <div className="max-h-72 overflow-auto rounded-xl border border-border">
                  <table className="w-full text-left text-xs">
                    <thead className="sticky top-0 border-b border-border bg-muted/90 text-muted-foreground backdrop-blur">
                      <tr>
                        <th className="w-10 px-2.5 py-2">选</th>
                        <th className="px-2.5 py-2">行/菜品</th>
                        <th className="px-2.5 py-2">档口/工艺温控</th>
                        <th className="px-2.5 py-2">智能对齐原料</th>
                        <th className="px-2.5 py-2">质检结论与完整度</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border">
                      {csvPreview.rows.map((row) => {
                        const checked = csvSelectedRows.includes(row.rowNumber)
                        return (
                          <tr
                            key={row.rowNumber}
                            className={row.valid ? 'hover:bg-muted/30' : 'bg-rose-500/5'}
                          >
                            <td className="px-2.5 py-2 align-top">
                              <input
                                type="checkbox"
                                disabled={!row.valid}
                                checked={checked}
                                onChange={(e) =>
                                  setCsvSelectedRows((prev) =>
                                    e.target.checked
                                      ? [...prev, row.rowNumber]
                                      : prev.filter((n) => n !== row.rowNumber),
                                  )
                                }
                                className="mt-0.5 h-3.5 w-3.5 accent-primary"
                              />
                            </td>
                            <td className="px-2.5 py-2 align-top">
                              <div className="font-semibold text-foreground">
                                <span className="mr-1 font-mono text-muted-foreground">
                                  L{row.rowNumber}
                                </span>
                                {row.dishName || '(空菜名)'}
                              </div>
                              <div className="text-[11px] text-muted-foreground">
                                {row.category || '--'} ·{' '}
                                {row.price != null ? formatDishPrice(row.price, row.dataDomain) : '--'}
                              </div>
                            </td>
                            <td className="px-2.5 py-2 align-top">
                              <div className="font-medium text-foreground">
                                {row.stallName || '(未匹配档口)'}
                              </div>
                              <div className="text-[11px] text-muted-foreground">
                                {row.cookingMethod} · {row.storageTemp}
                              </div>
                            </td>
                            <td className="max-w-[220px] px-2.5 py-2 align-top">
                              <div className="flex flex-wrap gap-1">
                                {row.resolvedIngredients.map((ing) => (
                                  <Badge
                                    key={ing.ingredientId}
                                    variant={ing.isRaw === 1 ? 'warn' : 'outline'}
                                    className="px-1.5 py-0 text-[10px]"
                                  >
                                    {ing.name}
                                    {ing.isRaw === 1 ? '·生鲜' : ''}
                                  </Badge>
                                ))}
                              </div>
                              {row.unmatchedIngredients.length > 0 && (
                                <div className="mt-1 text-[10px] text-amber-600 dark:text-amber-400">
                                  未收录：{row.unmatchedIngredients.join('、')}
                                </div>
                              )}
                            </td>
                            <td className="max-w-xs px-2.5 py-2 align-top">
                              {row.valid ? (
                                <div className="space-y-1">
                                  <div className="flex items-center gap-1.5">
                                    <Badge variant="safe" className="text-[10px]">
                                      ✓ 通过 ({row.completenessScore}分)
                                    </Badge>
                                    {row.estimatedNutrition?.energyKcal != null && (
                                      <span className="text-[10px] tabular-nums text-muted-foreground">
                                        {row.estimatedNutrition.energyKcal}kcal · 钠
                                        {row.estimatedNutrition.sodiumMg}mg
                                      </span>
                                    )}
                                  </div>
                                  {row.softWarnings.map((w, idx) => (
                                    <div
                                      key={idx}
                                      className="text-[10px] text-amber-700 dark:text-amber-300"
                                    >
                                      ⚠ {w}
                                    </div>
                                  ))}
                                </div>
                              ) : (
                                <div className="space-y-0.5 text-[10px] text-rose-600 dark:text-rose-300">
                                  <Badge variant="danger" className="mb-0.5 text-[10px]">
                                    ✗ 红线拦截
                                  </Badge>
                                  {row.hardErrors.map((err, idx) => (
                                    <div key={idx}>• {err}</div>
                                  ))}
                                </div>
                              )}
                            </td>
                          </tr>
                        )
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            {csvCommitResult && (
              <div className="rounded-xl border border-emerald-500/40 bg-emerald-500/10 p-3 text-xs">
                <div className="font-semibold text-emerald-700 dark:text-emerald-300">
                  导入完成：成功建档 {csvCommitResult.successCount} 道
                  {csvCommitResult.failedCount > 0 ? `，失败 ${csvCommitResult.failedCount} 道` : ''}
                  （{csvCommitResult.targetStatusOnSave === 2 ? '已进入待监管审核队列' : '已上架在售'}）
                </div>
                {csvCommitResult.errors.length > 0 && (
                  <ul className="mt-1 list-disc pl-4 text-[11px] text-rose-600 dark:text-rose-300">
                    {csvCommitResult.errors.map((e, idx) => (
                      <li key={idx}>
                        {e.dishName}：{e.reason}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}

            <div className="flex justify-end gap-2">
              <Button type="button" variant="outline" disabled={csvLoading || csvCommitting} onClick={() => setCsvOpen(false)}>
                关闭
              </Button>
              <Button
                type="button"
                disabled={csvLoading || csvCommitting || !!csvCommitResult || !csvPreview || csvSelectedRows.length === 0}
                onClick={() => void handleCommitCsvImport()}
              >
                <CheckCircle2 className="h-4 w-4" />
                {csvCommitting
                  ? '正在批量写入...'
                  : csvCommitResult ? '本次导入已完成' : `确认导入选中通过行 (${csvSelectedRows.length} 道)`}
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  )
}
