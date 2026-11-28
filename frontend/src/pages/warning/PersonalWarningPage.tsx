import { useEffect, useMemo, useState, type FormEvent } from 'react'
import {
  AlertOctagon,
  Check,
  History,
  HeartPulse,
  Phone,
  Plus,
  Printer,
  Save,
  Search,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Trash2,
  UserCheck,
} from 'lucide-react'
import { dishApi, healthProfileApi, stallApi, warningApi } from '@/api'
import { ProbabilityBars } from '@/components/charts/ProbabilityBars'
import { RiskGaugeChart } from '@/components/charts/RiskGaugeChart'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { DomainFilterBar, DomainTag, type DataDomainFilter } from '@/components/ui/domain-switcher'
import { Input } from '@/components/ui/input'
import { PaginationBar } from '@/components/ui/pagination'
import { RiskBadge } from '@/components/ui/risk-badge'
import { Select } from '@/components/ui/select'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { useAuth } from '@/context/AuthContext'
import { notify } from '@/lib/notify'
import { cn, formatDateTime, formatDishPrice } from '@/lib/utils'
import type {
  CanteenStall,
  FoodDish,
  PersonalWarningLog,
  PersonalWarningResultVO,
} from '@/types'

const ALLERGEN_PRESETS = ['海鲜', '花生', '大豆', '牛奶', '鸡蛋', '坚果', '小麦麸质', '芝麻']
const DISH_PAGE_SIZE = 10
const DISH_CATEGORIES = ['热炒', '凉拌菜', '汤煲', '面点主食', '饮品', '预制即食', '熟食肉禽', '乳制品', '烘烤零食', '酱料调味']

const TARGET_USER_PRESETS = [
  { id: 2, label: '张先生 · 过敏体质关注档案' },
  { id: 3, label: '李女士 · 高尿酸健康关注档案' },
]

export function PersonalWarningPage() {
  const { user, isAdmin } = useAuth()
  const [targetUserId, setTargetUserId] = useState<number>(() => {
    if (user && user.role !== 'ADMIN') return user.id
    return 2
  })

  const [dishes, setDishes] = useState<FoodDish[]>([])
  const [dishCache, setDishCache] = useState<Record<number, FoodDish>>({})
  const [dishPage, setDishPage] = useState(1)
  const [dishTotal, setDishTotal] = useState(0)
  const [dishDomain, setDishDomain] = useState<DataDomainFilter>('CN')
  const [dishKeyword, setDishKeyword] = useState('')
  const [dishCategoryFilter, setDishCategoryFilter] = useState('')
  const [dishStallFilter, setDishStallFilter] = useState('')
  const [dishLoading, setDishLoading] = useState(false)
  const [stalls, setStalls] = useState<CanteenStall[]>([])
  const [selectedDishIds, setSelectedDishIds] = useState<number[]>([3, 1])
  const [evaluating, setEvaluating] = useState(false)
  const [result, setResult] = useState<PersonalWarningResultVO | null>(null)
  const [history, setHistory] = useState<PersonalWarningLog[]>([])

  const [profileForm, setProfileForm] = useState({
    allergens: '',
    chronicConditions: '',
    metabolicTraits: '',
    dietaryPreference: '',
    emergencyContact: '',
    emergencyPhone: '',
  })
  const [savingProfile, setSavingProfile] = useState(false)
  const [printedAt, setPrintedAt] = useState('')

  const handlePrintReport = () => {
    setPrintedAt(new Date().toLocaleString('zh-CN'))
    window.setTimeout(() => window.print(), 40)
  }

  useEffect(() => {
    stallApi
      .list()
      .then((sList) => setStalls(sList))
      .catch(() => {})
  }, [])

  useEffect(() => {
    setDishLoading(true)
    dishApi
      .page({
        page: dishPage,
        size: DISH_PAGE_SIZE,
        status: 1,
        keyword: dishKeyword.trim() || undefined,
        category: dishCategoryFilter || undefined,
        stallId: dishStallFilter ? Number(dishStallFilter) : undefined,
        dataDomain: dishDomain || undefined,
      })
      .then((res) => {
        const dList = res.records || []
        setDishes(dList)
        setDishTotal(res.total ?? dList.length)
        setDishCache((prev) => {
          const next = { ...prev }
          for (const d of dList) {
            if (d.id) next[d.id] = d
          }
          return next
        })
      })
      .catch(() => {})
      .finally(() => setDishLoading(false))
  }, [dishPage, dishKeyword, dishCategoryFilter, dishStallFilter, dishDomain])

  const loadUserHealthAndHistory = async (uid: number) => {
    const [pRes, hRes] = await Promise.allSettled([
      healthProfileApi.getByUserId(uid),
      warningApi.getHistory(uid),
    ])
    if (pRes.status === 'fulfilled' && pRes.value) {
      const p = pRes.value
      setProfileForm({
        allergens: p.allergens || '',
        chronicConditions: p.chronicConditions || '',
        metabolicTraits: p.metabolicTraits || '',
        dietaryPreference: p.dietaryPreference || '',
        emergencyContact: p.emergencyContact || '',
        emergencyPhone: p.emergencyPhone || '',
      })
    } else {
      setProfileForm({
        allergens: '',
        chronicConditions: '',
        metabolicTraits: '',
        dietaryPreference: '',
        emergencyContact: '',
        emergencyPhone: '',
      })
    }
    if (hRes.status === 'fulfilled') {
      setHistory(hRes.value)
    }
  }

  useEffect(() => {
    void loadUserHealthAndHistory(targetUserId)
  }, [targetUserId])

  const stallMap = useMemo(() => {
    const map = new Map<number, CanteenStall>()
    stalls.forEach((s) => {
      if (s.id) map.set(s.id, s)
    })
    return map
  }, [stalls])

  const toggleDish = (dishId: number) => {
    setSelectedDishIds((prev) =>
      prev.includes(dishId) ? prev.filter((id) => id !== dishId) : [...prev, dishId],
    )
  }

  const handleEvaluate = async () => {
    if (selectedDishIds.length === 0) {
      notify('请先在左侧选择至少 1 道菜品', { variant: 'warning' })
      return
    }
    setEvaluating(true)
    try {
      const vo = await warningApi.evaluate({
        userId: targetUserId,
        dishIds: selectedDishIds,
      })
      setResult(vo)
      const latestHist = await warningApi.getHistory(targetUserId)
      setHistory(latestHist)
      notify('餐盘个性化安全评估完成', {
        description: vo.warningBadge || vo.warningLevel,
        variant:
          vo.warningLevel === 'RED_DANGER'
            ? 'destructive'
            : vo.warningLevel === 'GREEN_SAFE'
              ? 'success'
              : 'warning',
      })
    } finally {
      setEvaluating(false)
    }
  }

  const toggleAllergenTag = (tag: string) => {
    const list = profileForm.allergens
      .split(/[,，\s]+/)
      .map((s) => s.trim())
      .filter(Boolean)
    const exists = list.includes(tag)
    const next = exists ? list.filter((i) => i !== tag) : [...list, tag]
    setProfileForm((prev) => ({ ...prev, allergens: next.join(',') }))
  }

  const handleSaveProfile = async (e: FormEvent) => {
    e.preventDefault()
    setSavingProfile(true)
    try {
      await healthProfileApi.save({
        userId: targetUserId,
        ...profileForm,
      })
      notify('健康档案已保存', {
        description: '点餐预警评估将实时应用最新代谢与过敏原规则',
        variant: 'success',
      })
    } finally {
      setSavingProfile(false)
    }
  }

  const bannerTheme = useMemo(() => {
    switch (result?.warningLevel) {
      case 'RED_DANGER':
        return 'border-[#FECACA] bg-[#FEE2E2] text-[#991B1B] dark:border-red-800 dark:bg-red-950/60 dark:text-red-100'
      case 'ORANGE_WARN':
        return 'border-[#FED7AA] bg-[#FFEDD5] text-[#9A3412] dark:border-orange-800 dark:bg-orange-950/60 dark:text-orange-100'
      case 'YELLOW_CARE':
        return 'border-[#FDE68A] bg-[#FEF3C7] text-[#92400E] dark:border-amber-800 dark:bg-amber-950/60 dark:text-amber-100'
      default:
        return 'border-[#A7F3D0] bg-[#DCFCE7] text-[#14532D] dark:border-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-100'
    }
  }, [result?.warningLevel])

  return (
    <div className="space-y-6">
      {/* User Health Context Switcher */}
      <Card className="no-print">
        <CardContent className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-secondary text-secondary-foreground">
              <UserCheck className="h-5 w-5" />
            </div>
            <div>
              <div className="text-sm font-semibold">
                当前档案视角 · 用户 ID #{targetUserId}
              </div>
              <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                <span>过敏原：{profileForm.allergens || '暂未登记'}</span>
                <span>·</span>
                <span>慢病/代谢：{profileForm.chronicConditions || '无'} / {profileForm.metabolicTraits || '无'}</span>
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {(isAdmin || !user) ? (
              <Select
                className="w-full sm:w-80"
                value={String(targetUserId)}
                onChange={(e) => setTargetUserId(Number(e.target.value))}
              >
                {user && (
                  <option value={String(user.id)}>
                    当前登录 ({user.realName || user.username} · #{user.id})
                  </option>
                )}
                {TARGET_USER_PRESETS.filter((u) => u.id !== user?.id).map((u) => (
                  <option key={u.id} value={String(u.id)}>
                    {u.label}
                  </option>
                ))}
              </Select>
            ) : (
              <Badge variant="safe">已绑定本人档案 ({user.realName || user.username})</Badge>
            )}
          </div>
        </CardContent>
      </Card>

      <Tabs defaultValue="evaluate">
        <TabsList className="no-print">
          <TabsTrigger value="evaluate" className="gap-1.5">
            <HeartPulse className="h-4 w-4" />
            点餐组合实时预警
          </TabsTrigger>
          <TabsTrigger value="profile" className="gap-1.5">
            <ShieldCheck className="h-4 w-4" />
            健康与致敏原档案
          </TabsTrigger>
          <TabsTrigger value="history" className="gap-1.5">
            <History className="h-4 w-4" />
            历史预警日志 ({history.length})
          </TabsTrigger>
        </TabsList>

        {/* Tab 1: Nutrigo Dish Selection + Right Warning Gauge */}
        <TabsContent value="evaluate">
          <div className="grid gap-6 lg:grid-cols-12">
            {/* Dish Cards Picker (7 cols) */}
            <div className="space-y-4 lg:col-span-7 no-print">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-base font-semibold">今日备选餐品库</h2>
                  <p className="text-xs text-muted-foreground">
                    点击卡片加入右侧餐盘，自由搭配现烹中餐与进口包装食品
                  </p>
                </div>
                <Badge variant="outline">已选 {selectedDishIds.length} 项</Badge>
              </div>

              <DomainFilterBar
                compact
                value={dishDomain}
                onChange={(next) => {
                  setDishDomain(next)
                  setDishKeyword('')
                  setDishCategoryFilter('')
                  setDishStallFilter('')
                  setDishPage(1)
                }}
              />

              <div className="grid gap-2.5 sm:grid-cols-4">
                <div className="relative sm:col-span-2">
                  <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-muted-foreground" />
                  <Input
                    value={dishKeyword}
                    onChange={(e) => {
                      setDishKeyword(e.target.value)
                      setDishPage(1)
                    }}
                    placeholder="搜索菜品名称 / 分类..."
                    className="pl-9 text-xs"
                  />
                </div>
                <Select
                  value={dishCategoryFilter}
                  onChange={(e) => {
                    setDishCategoryFilter(e.target.value)
                    setDishPage(1)
                  }}
                >
                  <option value="">全部分类</option>
                  {DISH_CATEGORIES.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </Select>
                <Select
                  value={dishStallFilter}
                  onChange={(e) => {
                    setDishStallFilter(e.target.value)
                    setDishPage(1)
                  }}
                >
                  <option value="">全部档口/专柜</option>
                  {stalls
                    .filter((s) => !dishDomain || (s.dataDomain || 'CN').toUpperCase() === dishDomain)
                    .map((s) => (
                      <option key={s.id} value={String(s.id)}>
                        {s.stallName}
                      </option>
                    ))}
                </Select>
              </div>

              {dishLoading ? (
                <div className="rounded-2xl border border-dashed border-border py-12 text-center text-xs text-muted-foreground">
                  正在检索备选菜品...
                </div>
              ) : dishes.length === 0 ? (
                <div className="rounded-2xl border border-dashed border-border py-12 text-center text-xs text-muted-foreground">
                  未找到匹配的菜品，请调整关键词或筛选条件
                </div>
              ) : (
                <div className="grid gap-3 sm:grid-cols-2">
                {dishes.map((dish) => {
                  const id = dish.id!
                  const selected = selectedDishIds.includes(id)
                  const stall = stallMap.get(dish.stallId)

                  return (
                    <button
                      key={id}
                      type="button"
                      onClick={() => toggleDish(id)}
                      className={cn(
                        'group relative flex flex-col justify-between rounded-2xl border p-4 text-left transition-all',
                        selected
                          ? 'border-primary bg-[#ECFCCB]/60 shadow-soft dark:bg-emerald-950/50'
                          : 'border-border bg-card hover:border-primary/40 hover:shadow-card',
                      )}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <div className="flex flex-wrap items-center gap-1.5">
                            <DomainTag domain={dish.dataDomain ?? stall?.dataDomain} />
                            <Badge variant={selected ? 'safe' : 'outline'}>
                              {dish.category || '精选菜品'}
                            </Badge>
                            {stall && (
                              <span className="text-[11px] text-muted-foreground">
                                {stall.stallName}
                              </span>
                            )}
                          </div>
                          <div className="mt-2 text-sm font-semibold text-foreground">
                            {dish.dishName}
                          </div>
                        </div>

                        <div
                          className={cn(
                            'flex h-6 w-6 shrink-0 items-center justify-center rounded-full border transition-colors',
                            selected
                              ? 'border-primary bg-primary text-white'
                              : 'border-border bg-background text-muted-foreground group-hover:border-primary',
                          )}
                        >
                          {selected ? <Check className="h-3.5 w-3.5" /> : <Plus className="h-3.5 w-3.5" />}
                        </div>
                      </div>

                      <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-border/60 pt-2.5 text-[11px] text-muted-foreground">
                        <span>
                          {dish.cookingMethod || '常规'} · {dish.storageTemp || '常温'}
                        </span>
                        <span
                          className="tabular-nums font-semibold text-foreground"
                          title={
                            (dish.dataDomain ?? stall?.dataDomain) === 'US'
                              ? '北美商超参考美元标价 (USD)'
                              : '食堂参考标价 (RMB)'
                          }
                        >
                          {formatDishPrice(dish.price, dish.dataDomain ?? stall?.dataDomain)}
                        </span>
                      </div>
                    </button>
                  )
                })}
              </div>
              )}

              <PaginationBar
                page={dishPage}
                pageSize={DISH_PAGE_SIZE}
                total={dishTotal}
                onPageChange={setDishPage}
              />
            </div>

            {/* Sticky Nutrigo Result Panel (5 cols) */}
            <div className="space-y-4 lg:col-span-5 lg:col-start-8 print:col-span-12 print:space-y-2.5">
              <div className="hidden print-only-block mb-2 border-b border-gray-300 pb-2">
                <h1 className="text-lg font-bold">FoodSurveillance 个人餐饮安全与避雷评估报告</h1>
                <p className="text-xs text-gray-600">
                  评估对象：{result?.userName || `用户 #${targetUserId}`} · 导出时间：{printedAt || '--'}
                  {profileForm.emergencyContact ? ` · 紧急联系人：${profileForm.emergencyContact} (${profileForm.emergencyPhone || '--'})` : ''}
                </p>
                <p className="mt-0.5 text-xs text-gray-600">
                  已登记过敏原：{profileForm.allergens || '无'} · 慢病/代谢特质：{profileForm.chronicConditions || '无'} / {profileForm.metabolicTraits || '无'}
                </p>
              </div>
              <Card className="sticky top-20 print-card print:static">
                <CardHeader className="pb-3 print:px-4 print:pt-3 print:pb-2">
                  <div className="flex items-center justify-between">
                    <div>
                      <CardTitle>今日待测餐盘</CardTitle>
                      <CardDescription>红 / 橙 / 黄 / 绿四级食安即时响应</CardDescription>
                    </div>
                    <div className="flex items-center gap-1 no-print">
                      {result && (
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          onClick={handlePrintReport}
                        >
                          <Printer className="h-3.5 w-3.5" />
                          导出报告 (PDF)
                        </Button>
                      )}
                      {selectedDishIds.length > 0 && (
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          onClick={() => setSelectedDishIds([])}
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                          清空
                        </Button>
                      )}
                    </div>
                  </div>
                </CardHeader>

                <CardContent className="space-y-4 print:space-y-2.5 print:px-4 print:pb-4">
                  <div className="flex flex-wrap gap-1.5">
                    {selectedDishIds.length === 0 ? (
                      <span className="text-xs text-muted-foreground">暂未选择菜品</span>
                    ) : (
                      selectedDishIds.map((id) => {
                        const d = dishCache[id] ?? dishes.find((x) => x.id === id)
                        return (
                          <Badge
                            key={id}
                            variant="secondary"
                            className="cursor-pointer"
                            onClick={() => toggleDish(id)}
                          >
                            {d?.dishName || `菜品 #${id}`} ×
                          </Badge>
                        )
                      })
                    )}
                  </div>

                  <Button
                    type="button"
                    className="w-full no-print"
                    disabled={evaluating || selectedDishIds.length === 0}
                    onClick={handleEvaluate}
                  >
                    <Sparkles className="h-4 w-4" />
                    {evaluating ? '正在为您核查餐盘风险...' : '立即评估餐盘安全性'}
                  </Button>

                  {result && (
                    <div className="space-y-4 border-t border-border pt-4 print:space-y-2.5 print:pt-2.5">
                      {/* 4-Level Traffic Light Banner */}
                      <div className={cn('rounded-xl border p-3.5 print-avoid-break print:p-2.5', bannerTheme)}>
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-2 font-semibold text-sm">
                            <ShieldAlert className="h-4 w-4 shrink-0" />
                            <span>{result.warningBadge || result.warningLevel}</span>
                          </div>
                          <RiskBadge level={result.warningLevel} />
                        </div>
                        {result.mlEvaluation?.levelDescription && (
                          <p className="mt-1 text-xs opacity-90">
                            {result.mlEvaluation.levelDescription}
                          </p>
                        )}
                      </div>

                      {/* Semi-circle Gauge */}
                      {result.mlEvaluation && (
                        <div className="print-avoid-break">
                          <RiskGaugeChart
                            score={result.mlEvaluation.riskScore}
                            title={`模型置信度 ${((result.mlEvaluation.confidence ?? 0) * 100).toFixed(1)}%`}
                            height={175}
                          />
                        </div>
                      )}

                      {/* Matched Allergens & Chronic Risks */}
                      {((result.matchedAllergens?.length ?? 0) > 0 ||
                        (result.matchedChronicRisks?.length ?? 0) > 0) && (
                        <div className="space-y-2 rounded-xl border border-border bg-background p-3 print-avoid-break print:p-2.5">
                          {(result.matchedAllergens?.length ?? 0) > 0 && (
                            <div className="flex flex-wrap items-center gap-1.5 text-xs">
                              <span className="font-semibold text-[#EF4444]">命中致敏原：</span>
                              {result.matchedAllergens!.map((a) => (
                                <Badge key={a} variant="danger">
                                  {a}
                                </Badge>
                              ))}
                            </div>
                          )}
                          {(result.matchedChronicRisks?.length ?? 0) > 0 && (
                            <div className="flex flex-wrap items-center gap-1.5 text-xs">
                              <span className="font-semibold text-[#F97316]">代谢禁忌：</span>
                              {result.matchedChronicRisks!.map((c) => (
                                <Badge key={c} variant="warn">
                                  {c}
                                </Badge>
                              ))}
                            </div>
                          )}
                        </div>
                      )}

                      {/* Cross-Dish Conflicts */}
                      {(result.crossDishHazards?.length ?? 0) > 0 && (
                        <div className="space-y-2">
                          <div className="flex items-center gap-1.5 text-xs font-semibold text-[#9A3412]">
                            <AlertOctagon className="h-3.5 w-3.5" />
                            跨菜品相克冲突 ({result.crossDishHazards!.length})
                          </div>
                          {result.crossDishHazards!.map((hz, i) => (
                            <div
                              key={i}
                              className="rounded-xl border border-[#FED7AA] bg-[#FFF7ED] p-3 text-xs dark:border-orange-900 dark:bg-orange-950/40"
                            >
                              <div className="flex items-center justify-between gap-2 font-semibold">
                                <span>
                                  {hz.ingredientAName} + {hz.ingredientBName} · {hz.ruleName}
                                </span>
                                <RiskBadge level={hz.hazardLevel} />
                              </div>
                              {hz.toxicologyMechanism && (
                                <p className="mt-1 text-muted-foreground">
                                  {hz.toxicologyMechanism}
                                </p>
                              )}
                            </div>
                          ))}
                        </div>
                      )}

                      {/* Allergen Probability Horizontal Bars (Nutrigo nutrition bars style) */}
                      {result.mlEvaluation?.predictedAllergens && (
                        <div className="rounded-xl border border-border bg-background p-3.5 print-avoid-break print:p-2.5">
                          <div className="mb-2.5 text-xs font-semibold text-foreground print:mb-1.5">
                            8 大常见致敏原风险预警分布
                          </div>
                          <ProbabilityBars
                            items={result.mlEvaluation.predictedAllergens}
                            maxItems={8}
                          />
                        </div>
                      )}

                      {/* Health Advice List */}
                      {(result.healthAdviceList?.length ?? 0) > 0 && (
                        <div className="space-y-1.5 rounded-xl bg-muted/60 p-3 text-xs print-avoid-break print:p-2.5">
                          <div className="font-semibold text-foreground">专属防护与急救建议</div>
                          <ul className="list-disc space-y-1 pl-4 text-muted-foreground">
                            {result.healthAdviceList!.map((tip, idx) => (
                              <li key={idx}>{tip}</li>
                            ))}
                          </ul>
                        </div>
                      )}
                    </div>
                  )}
                </CardContent>
              </Card>
            </div>
          </div>
        </TabsContent>

        {/* Tab 2: Health Profile Editor */}
        <TabsContent value="profile">
          <Card>
            <CardHeader>
              <CardTitle>个性化健康与代谢档案配置</CardTitle>
              <CardDescription>
                维护消费者致敏原清单、高尿酸/血糖等慢病特质与紧急联系人信息
              </CardDescription>
            </CardHeader>
            <CardContent>
              <form onSubmit={handleSaveProfile} className="space-y-5">
                <div className="space-y-2">
                  <label className="text-xs font-semibold text-foreground">
                    常见致敏原快捷勾选
                  </label>
                  <div className="flex flex-wrap gap-2">
                    {ALLERGEN_PRESETS.map((tag) => {
                      const active = profileForm.allergens.includes(tag)
                      return (
                        <button
                          key={tag}
                          type="button"
                          onClick={() => toggleAllergenTag(tag)}
                          className={cn(
                            'rounded-full border px-3 py-1 text-xs font-medium transition',
                            active
                              ? 'border-primary bg-[#DCFCE7] text-[#14532D]'
                              : 'border-border bg-card text-muted-foreground hover:border-primary/50',
                          )}
                        >
                          {active ? '✓ ' : '+ '}
                          {tag}
                        </button>
                      )
                    })}
                  </div>
                  <Input
                    value={profileForm.allergens}
                    onChange={(e) =>
                      setProfileForm({ ...profileForm, allergens: e.target.value })
                    }
                    placeholder="多个致敏原请以逗号隔开，如：海鲜,花生,大豆"
                  />
                </div>

                <div className="grid gap-4 md:grid-cols-2">
                  <div className="space-y-1.5">
                    <label className="text-xs font-semibold">慢性代谢病指标</label>
                    <Input
                      value={profileForm.chronicConditions}
                      onChange={(e) =>
                        setProfileForm({ ...profileForm, chronicConditions: e.target.value })
                      }
                      placeholder="如：高尿酸/痛风, 高血糖/糖尿病, 高血压"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <label className="text-xs font-semibold">遗传与特异代谢特质</label>
                    <Input
                      value={profileForm.metabolicTraits}
                      onChange={(e) =>
                        setProfileForm({ ...profileForm, metabolicTraits: e.target.value })
                      }
                      placeholder="如：乳糖不耐受, 蚕豆病(G6PD缺乏症)"
                    />
                  </div>
                </div>

                <div className="space-y-1.5">
                  <label className="text-xs font-semibold">饮食偏好与禁忌要求</label>
                  <Input
                    value={profileForm.dietaryPreference}
                    onChange={(e) =>
                      setProfileForm({ ...profileForm, dietaryPreference: e.target.value })
                    }
                    placeholder="如：低嘌呤, 低盐, 避开生鲜冷食"
                  />
                </div>

                <div className="grid gap-4 md:grid-cols-2">
                  <div className="space-y-1.5">
                    <label className="text-xs font-semibold">紧急联系人姓名</label>
                    <Input
                      value={profileForm.emergencyContact}
                      onChange={(e) =>
                        setProfileForm({ ...profileForm, emergencyContact: e.target.value })
                      }
                      placeholder="例如：张先生(父亲)"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <label className="flex items-center gap-1 text-xs font-semibold">
                      <Phone className="h-3.5 w-3.5" />
                      紧急联系电话
                    </label>
                    <Input
                      value={profileForm.emergencyPhone}
                      onChange={(e) =>
                        setProfileForm({ ...profileForm, emergencyPhone: e.target.value })
                      }
                      placeholder="例如：13811112222"
                    />
                  </div>
                </div>

                <Button type="submit" disabled={savingProfile}>
                  <Save className="h-4 w-4" />
                  {savingProfile ? '正在保存...' : '保存个人健康档案'}
                </Button>
              </form>
            </CardContent>
          </Card>
        </TabsContent>

        {/* Tab 3: History Timeline */}
        <TabsContent value="history">
          <Card>
            <CardHeader>
              <CardTitle>消费者历史食安预警流水</CardTitle>
              <CardDescription>每次点餐风险评估结果自动归档留痕，便于过敏溯源</CardDescription>
            </CardHeader>
            <CardContent>
              {history.length === 0 ? (
                <div className="rounded-xl bg-muted/50 py-10 text-center text-xs text-muted-foreground">
                  该用户暂无历史预警记录，前往“点餐组合实时预警”完成一次评估即可生成日志
                </div>
              ) : (
                <div className="space-y-3">
                  {history.map((log) => (
                    <div
                      key={log.id}
                      className="rounded-2xl border border-border bg-background p-4"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-2">
                          <RiskBadge level={log.warningLevel} />
                          <span className="text-sm font-semibold text-foreground">
                            {log.dishNames || `菜品ID: ${log.dishIds}`}
                          </span>
                        </div>
                        <span className="text-xs tabular-nums text-muted-foreground">
                          {formatDateTime(log.createTime)}
                        </span>
                      </div>
                      {log.matchedAllergens && (
                        <div className="mt-2 text-xs text-[#991B1B] dark:text-red-300">
                          命中致敏原：{log.matchedAllergens}
                        </div>
                      )}
                      {log.healthAdvice && (
                        <p className="mt-1.5 text-xs text-muted-foreground">{log.healthAdvice}</p>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>
    </div>
  )
}
