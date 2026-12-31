import { useCallback, useContext, useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { LabelReturn } from '@/context/LabelReturn'
import { useLatestQuery } from '@/hooks/useLatestQuery'
import { QueryFailure } from '@/components/ui/query-failure'
import {
  AlertOctagon,
  ArrowDown,
  ArrowUp,
  Check,
  ChevronDown,
  History,
  HeartPulse,
  Info,
  Pill,
  Plus,
  Printer,
  Save,
  Search,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Trash2,
  UserCheck,
  UserPlus,
  Users,
} from 'lucide-react'
import { crossHazardApi, dishApi, healthProfileApi, stallApi, warningApi } from '@/api'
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
import { SmartSearchInput } from '@/components/ui/smart-search-input'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { useAuth } from '@/context/AuthContext'
import { notify } from '@/lib/notify'
import { cn, formatDateTime, formatDishPrice } from '@/lib/utils'
import type {
  CanteenStall,
  DrugConflictMatchVO,
  FoodDish,
  PersonalWarningResultVO,
  UserHealthMember,
} from '@/types'

const ALLERGEN_PRESETS = ['海鲜', '花生', '大豆', '牛奶', '鸡蛋', '坚果', '小麦麸质', '芝麻']
const DISH_PAGE_SIZE = 10
const DISH_CATEGORIES = ['热炒', '凉拌菜', '汤煲', '面点主食', '饮品', '预制即食', '熟食肉禽', '乳制品', '烘烤零食', '酱料调味']
const RELATION_OPTIONS = ['父母', '配偶', '子女', '本人', '关怀对象', '家庭成员']

const EMPTY_PROFILE_FORM = {
  allergens: '',
  chronicConditions: '',
  metabolicTraits: '',
  currentMedications: '',
  dietaryPreference: '',
  emergencyContact: '',
  emergencyPhone: '',
}

function nutrient(value: number | null, unit: string) {
  return value == null ? '未知' : `${value.toFixed(1)} ${unit}`
}

function parseDrugConflictsLog(raw?: string | null): DrugConflictMatchVO[] {
  if (!raw || raw === '无') return []
  try {
    const parsed = JSON.parse(raw)
    return Array.isArray(parsed) ? parsed : []
  } catch {
    return []
  }
}

export function PersonalWarningPage() {
  const { user } = useAuth()
  if (!user?.id) return null
  return <ProfileWorkspace key={user.id} targetUserId={user.id} />
}

function ProfileWorkspace({ targetUserId }: { targetUserId: number }) {
  const { user, isAdmin, isStaffOrAdmin } = useAuth()
  const returnToLabel = useContext(LabelReturn)
  const navigate = useNavigate()
  const [members, setMembers] = useState<UserHealthMember[]>([])
  // null: 当前用户本人主档案; >0: 选中家庭成员档案 ID; -1: 正在新建家庭成员档案
  const [activeMemberId, setActiveMemberId] = useState<number | null>(null)
  const [memberMeta, setMemberMeta] = useState({ memberName: '', relation: '父母' })
  const [hasSavedPrimaryProfile, setHasSavedPrimaryProfile] = useState(false)
  const [params, setParams] = useSearchParams()
  const [staffTab, setStaffTab] = useState(params.get('tab') === 'profile' ? 'profile' : 'evaluate')
  const tab = params.get('tab')
  const activeTab = isStaffOrAdmin ? staffTab : tab === 'profile' || tab === 'history' ? tab : 'evaluate'
  function setActiveTab(next: string) {
    if (isStaffOrAdmin) return setStaffTab(next)
    const updated = new URLSearchParams(params)
    if (next === 'evaluate') updated.delete('tab')
    else updated.set('tab', next)
    setParams(updated, { replace: true })
  }
  const [diseaseDetailOpen, setDiseaseDetailOpen] = useState(false)

  const [dishCache, setDishCache] = useState<Record<number, FoodDish>>({})
  const [dishPage, setDishPage] = useState(1)
  const [dishDomain, setDishDomain] = useState<DataDomainFilter>('CN')
  const [dishKeyword, setDishKeyword] = useState('')
  const [dishCategoryFilter, setDishCategoryFilter] = useState('')
  const [dishStallFilter, setDishStallFilter] = useState('')
  const [selectedDishIds, setSelectedDishIds] = useState<number[]>([])
  const picker = useRef<HTMLDivElement>(null)
  const tray = useRef<HTMLDivElement>(null)
  function jumpToSection(section: HTMLDivElement | null) {
    section?.focus({ preventScroll: true })
    section?.scrollIntoView({ block: 'start' })
  }
  const [portionInputs, setPortionInputs] = useState<Record<number, string>>({})
  const [evaluating, setEvaluating] = useState(false)
  const [report, setResult] = useState<PersonalWarningResultVO | null>(null)

  const [profileForm, setProfileForm] = useState({ ...EMPTY_PROFILE_FORM })
  const [primaryProfileSnapshot, setPrimaryProfileSnapshot] = useState({ ...EMPTY_PROFILE_FORM })
  const [drugPickerOpen, setDrugPickerOpen] = useState(false)
  const [chosenDrugCat, setActiveDrugCat] = useState('')
  const [drugSearch, setDrugSearch] = useState('')
  const [savingProfile, setSavingProfile] = useState(false)
  const [deletingProfile, setDeletingProfile] = useState(false)
  const [printedAt, setPrintedAt] = useState('')
  const loadSeqRef = useRef(0)
  const evaluationSeq = useRef(0)
  const [loadingProfile, setLoadingProfile] = useState(true)
  const [profileUnavailable, setProfileUnavailable] = useState(false)

  const invalidateReport = () => {
    evaluationSeq.current++
    setEvaluating(false)
    setResult(null)
  }

  const savedProfile = activeMemberId === null
    ? primaryProfileSnapshot
    : members.find((member) => member.id === activeMemberId)
  const hasUnsavedChanges = !savedProfile || (Object.keys(EMPTY_PROFILE_FORM) as (keyof typeof EMPTY_PROFILE_FORM)[])
    .some((field) => (savedProfile[field] ?? '') !== profileForm[field])
  const result = hasUnsavedChanges || report?.userId !== targetUserId ? null : report

  const handlePrintReport = () => {
    setPrintedAt(new Date().toLocaleString('zh-CN'))
    window.setTimeout(() => window.print(), 40)
  }

  const stallQuery = useLatestQuery(useCallback((signal: AbortSignal) => stallApi.list(undefined, signal), []))
  const stalls = useMemo(() => stallQuery.data ?? [], [stallQuery.data])
  const medicines = useLatestQuery(crossHazardApi.getDrugCatalog)
  const drugCatalog = useMemo(() => medicines.data ?? [], [medicines.data])
  const activeDrugCat = chosenDrugCat || drugCatalog[0]?.category || ''
  const allergens = useLatestQuery(useCallback(() =>
    crossHazardApi.pageHazardGuides({ hazardCategory: 'GB 7718 强制致敏原', size: 12 }), []))
  const allergenGuides = useMemo(() => allergens.data?.records ?? [], [allergens.data])
  const diseases = useLatestQuery(healthProfileApi.getDiseaseCatalog)
  const diseaseCatalog = diseases.data
  const historyQuery = useLatestQuery(useCallback(() => warningApi.getHistory(targetUserId), [targetUserId]))
  const history = historyQuery.data ?? []

  const loadDishes = useCallback((signal: AbortSignal) => dishApi.page({
    page: dishPage,
    size: DISH_PAGE_SIZE,
    status: 1,
    keyword: dishKeyword.trim() || undefined,
    category: dishCategoryFilter || undefined,
    stallId: dishStallFilter ? Number(dishStallFilter) : undefined,
    dataDomain: dishDomain || undefined,
  }, signal), [dishPage, dishKeyword, dishCategoryFilter, dishStallFilter, dishDomain])
  const dishQuery = useLatestQuery(loadDishes, dishKeyword.trim() ? 220 : 0)
  const dishes = dishQuery.data?.records ?? []

  const loadHealthProfiles = (uid: number, preserveMemberId?: number | null) => {
    const seq = ++loadSeqRef.current
    return Promise.allSettled([
      healthProfileApi.getByUserId(uid),
      healthProfileApi.listMembers(uid),
    ]).then(([pRes, mRes]) => {
      if (seq !== loadSeqRef.current) return
      setLoadingProfile(false)
      if (pRes.status === 'rejected' || mRes.status === 'rejected') {
        setProfileUnavailable(true)
        return
      }
      setProfileUnavailable(false)
      let loadedPrimary = { ...EMPTY_PROFILE_FORM }
      if (pRes.value) {
        const p = pRes.value
        loadedPrimary = {
          allergens: p.allergens || '',
          chronicConditions: p.chronicConditions || '',
          metabolicTraits: p.metabolicTraits || '',
          currentMedications: p.currentMedications || '',
          dietaryPreference: p.dietaryPreference || '',
          emergencyContact: p.emergencyContact || '',
          emergencyPhone: p.emergencyPhone || '',
        }
        setHasSavedPrimaryProfile(true)
      } else {
        setHasSavedPrimaryProfile(false)
      }
      setPrimaryProfileSnapshot(loadedPrimary)

      const loadedMembers = Array.isArray(mRes.value) ? mRes.value : []
      setMembers(loadedMembers)

      const targetMember =
        preserveMemberId && preserveMemberId > 0
          ? loadedMembers.find((m) => m.id === preserveMemberId)
          : undefined

      if (targetMember && targetMember.id) {
        setActiveMemberId(targetMember.id)
        setMemberMeta({
          memberName: targetMember.memberName || '',
          relation: targetMember.relation || '家庭成员',
        })
        const nextForm = {
          allergens: targetMember.allergens || '',
          chronicConditions: targetMember.chronicConditions || '',
          metabolicTraits: targetMember.metabolicTraits || '',
          currentMedications: targetMember.currentMedications || '',
          dietaryPreference: targetMember.dietaryPreference || '',
          emergencyContact: targetMember.emergencyContact || '',
          emergencyPhone: targetMember.emergencyPhone || '',
        }
        setProfileForm(nextForm)
        setDrugPickerOpen(Boolean(nextForm.currentMedications.trim()))
      } else {
        setActiveMemberId(null)
        setMemberMeta({ memberName: '', relation: '父母' })
        setProfileForm(loadedPrimary)
        setDrugPickerOpen(Boolean(loadedPrimary.currentMedications.trim()))
      }

    })
  }

  useEffect(() => {
    void loadHealthProfiles(targetUserId, null)
    // 序号用于识别用户切换后返回的旧请求，不持有 DOM 节点。
    const loadSequence = loadSeqRef
    const assessmentSequence = evaluationSeq
    return () => {
      loadSequence.current++
      assessmentSequence.current++
    }
  }, [targetUserId])

  const selectPrimaryProfile = () => {
    invalidateReport()
    setActiveMemberId(null)
    setMemberMeta({ memberName: '', relation: '父母' })
    setProfileForm({ ...primaryProfileSnapshot })
    setDrugPickerOpen(Boolean(primaryProfileSnapshot.currentMedications.trim()))
  }

  const selectMemberProfile = (m: UserHealthMember) => {
    if (!m.id) return
    invalidateReport()
    setActiveMemberId(m.id)
    setMemberMeta({ memberName: m.memberName, relation: m.relation || '家庭成员' })
    const nextForm = {
      allergens: m.allergens || '',
      chronicConditions: m.chronicConditions || '',
      metabolicTraits: m.metabolicTraits || '',
      currentMedications: m.currentMedications || '',
      dietaryPreference: m.dietaryPreference || '',
      emergencyContact: m.emergencyContact || '',
      emergencyPhone: m.emergencyPhone || '',
    }
    setProfileForm(nextForm)
    setDrugPickerOpen(Boolean(nextForm.currentMedications.trim()))
  }

  const MAX_NON_ADMIN_MEMBERS = 10

  const startNewMemberProfile = () => {
    if (!isAdmin && members.length >= MAX_NON_ADMIN_MEMBERS) {
      notify(`普通账号最多可维护 ${MAX_NON_ADMIN_MEMBERS} 份家庭成员档案，如需新增请先删除不再使用的档案`, {
        variant: 'warning',
      })
      return
    }
    invalidateReport()
    setActiveMemberId(-1)
    setMemberMeta({ memberName: '', relation: '父母' })
    setProfileForm({ ...EMPTY_PROFILE_FORM })
    setDrugPickerOpen(false)
    setActiveTab('profile')
  }

  const stallMap = useMemo(() => {
    const map = new Map<number, CanteenStall>()
    stalls.forEach((s) => {
      if (s.id) map.set(s.id, s)
    })
    return map
  }, [stalls])

  const toggleDish = (dishId: number) => {
    invalidateReport()
    const selected = dishes.find(d => d.id === dishId)
    if (selected) setDishCache(prev => ({ ...prev, [dishId]: selected }))
    setPortionInputs((prev) => ({ ...prev, [dishId]: '' }))
    setSelectedDishIds((prev) =>
      prev.includes(dishId) ? prev.filter((id) => id !== dishId) : [...prev, dishId],
    )
  }

  const handleEvaluate = async () => {
    if (hasUnsavedChanges) {
      notify('当前档案有未保存的修改，请先保存或重新选择已保存的档案', {
        variant: 'warning',
      })
      setActiveTab('profile')
      return
    }
    if (selectedDishIds.length === 0) {
      notify(isStaffOrAdmin ? '请先在左侧选择至少 1 道菜品' : '请先选择至少 1 道菜品', { variant: 'warning' })
      return
    }
    const portionGrams: Record<number, number> = {}
    for (const id of selectedDishIds) {
      const input = portionInputs[id]
      if (!input) continue
      const grams = Number(input)
      if (!Number.isFinite(grams) || grams < 0.1 || grams > 9999.9 || !Number.isInteger(grams * 10)) {
        notify('每道菜请填写 0.1 至 9999.9 克，最多一位小数，或留空使用默认份量', { variant: 'warning' })
        return
      }
      portionGrams[id] = grams
    }
    const seq = ++evaluationSeq.current
    setResult(null)
    setEvaluating(true)
    try {
      const vo = await warningApi.evaluate({
        userId: targetUserId,
        memberId: activeMemberId && activeMemberId > 0 ? activeMemberId : undefined,
        dishIds: selectedDishIds,
        portionGrams,
      })
      if (seq !== evaluationSeq.current) return
      setResult(vo)
      notify('餐盘个性化安全评估完成', {
        description: vo.warningBadge || vo.warningLevel,
        variant:
          vo.warningLevel === 'RED_DANGER'
            ? 'destructive'
            : vo.warningLevel === 'GREEN_SAFE'
              ? 'success'
              : 'warning',
      })
      if (vo.historySaved) historyQuery.reload()
    } catch {
      // 错误提示由全局拦截器统一展示
    } finally {
      if (seq === evaluationSeq.current) setEvaluating(false)
    }
  }

  const allergenTags = useMemo(
    () =>
      profileForm.allergens
        .split(/[,，、;；\s]+/)
        .map((s) => s.trim())
        .filter((s) => Boolean(s) && s !== '无'),
    [profileForm.allergens],
  )

  const medicationTags = useMemo(
    () =>
      profileForm.currentMedications
        .split(/[,，、;；\s]+/)
        .map((s) => s.trim())
        .filter((s) => Boolean(s) && s !== '无'),
    [profileForm.currentMedications],
  )

  const toggleMedicationTag = (drug: string) => {
    const exists = medicationTags.includes(drug)
    const next = exists
      ? medicationTags.filter((i) => i !== drug)
      : [...medicationTags, drug]
    setProfileForm((prev) => ({ ...prev, currentMedications: next.join(',') }))
  }

  const matchedAllergenCarrierHints = useMemo(() => {
    if (allergenTags.length === 0 || allergenGuides.length === 0) return []
    return allergenGuides.filter((g) => {
      const hay = `${g.title} ${g.riskAgent} ${g.triggerKeywords}`
      return allergenTags.some((tag) => {
        if (tag === '海鲜') return hay.includes('甲壳') || hay.includes('鱼类')
        if (tag === '小麦麸质') return hay.includes('麸质') || hay.includes('小麦')
        return hay.includes(tag)
      })
    })
  }, [allergenTags, allergenGuides])

  const filteredCatalogDrugs = useMemo(() => {
    const kw = drugSearch.trim().toLowerCase()
    if (kw) {
      return drugCatalog
        .flatMap((c) => c.drugs)
        .filter((d) => d.toLowerCase().includes(kw))
    }
    const found = drugCatalog.find((c) => c.category === activeDrugCat)
    return found ? found.drugs : []
  }, [drugCatalog, activeDrugCat, drugSearch])

  const chronicTags = useMemo(
    () =>
      profileForm.chronicConditions
        .split(/[,，、;；\s]+/)
        .map((s) => s.trim())
        .filter((s) => Boolean(s) && s !== '无'),
    [profileForm.chronicConditions],
  )

  const traitTags = useMemo(
    () =>
      profileForm.metabolicTraits
        .split(/[,，、;；\s]+/)
        .map((s) => s.trim())
        .filter((s) => Boolean(s) && s !== '无'),
    [profileForm.metabolicTraits],
  )

  const toggleChronicTag = (tag: string) => {
    const exists = chronicTags.includes(tag)
    const next = exists ? chronicTags.filter((i) => i !== tag) : [...chronicTags, tag]
    setProfileForm((prev) => ({ ...prev, chronicConditions: next.join(',') }))
  }

  const toggleTraitTag = (tag: string) => {
    const exists = traitTags.includes(tag)
    const next = exists ? traitTags.filter((i) => i !== tag) : [...traitTags, tag]
    setProfileForm((prev) => ({ ...prev, metabolicTraits: next.join(',') }))
  }

  const toggleAllergenTag = (tag: string) => {
    const exists = allergenTags.includes(tag)
    const next = exists ? allergenTags.filter((i) => i !== tag) : [...allergenTags, tag]
    setProfileForm((prev) => ({ ...prev, allergens: next.join(',') }))
  }

  const handleSaveProfile = async (e: FormEvent) => {
    e.preventDefault()
    const hasAnyField = Object.values(profileForm).some(
      (v) => v && v.trim() !== '' && v.trim() !== '无',
    )
    if (!hasAnyField) {
      notify('请至少勾选或填写一项过敏原、慢病、用药或饮食偏好后再保存', {
        variant: 'warning',
      })
      return
    }
    if (activeMemberId !== null && !memberMeta.memberName.trim()) {
      notify('请先填写家庭成员姓名或称呼（如：张爸爸、宝宝）', { variant: 'warning' })
      return
    }
    invalidateReport()
    setSavingProfile(true)
    try {
      if (activeMemberId === null) {
        await healthProfileApi.save({
          userId: targetUserId,
          ...profileForm,
        })
        notify('本人健康档案已保存', {
          description: '点餐预警与拍照识图将实时应用最新过敏原、慢病及用药规则',
          variant: 'success',
        })
        if (returnToLabel?.text && activeTab === 'profile') {
          navigate('/cross-hazard?tab=ocr', { replace: true })
          return
        }
        await loadHealthProfiles(targetUserId, null)
      } else {
        const savedMember = await healthProfileApi.saveMember({
          id: activeMemberId > 0 ? activeMemberId : undefined,
          ownerUserId: targetUserId,
          memberName: memberMeta.memberName.trim(),
          relation: memberMeta.relation || '家庭成员',
          ...profileForm,
        })
        notify(activeMemberId > 0 ? '家庭成员档案已更新' : '家庭成员档案创建成功', {
          description: `${savedMember.memberName} (${savedMember.relation}) 已加入顶部切换栏`,
          variant: 'success',
        })
        await loadHealthProfiles(targetUserId, savedMember.id ?? null)
      }
    } catch {
      // 错误提示由全局拦截器统一展示
    } finally {
      setSavingProfile(false)
    }
  }

  const handleDeleteCurrentProfile = async () => {
    if (deletingProfile) return
    const label =
      activeMemberId === null
        ? '本人主健康档案（含过敏原、慢病与用药配置）'
        : `家庭成员「${memberMeta.memberName || '该成员'}」的健康档案`
    if (!window.confirm(`确认清空/删除${label}吗？此操作不可撤销。`)) {
      return
    }
    invalidateReport()
    setDeletingProfile(true)
    try {
      if (activeMemberId === null) {
        await healthProfileApi.remove(targetUserId)
        notify('本人健康档案已清空', { variant: 'success' })
        await loadHealthProfiles(targetUserId, null)
      } else if (activeMemberId > 0) {
        await healthProfileApi.deleteMember(activeMemberId)
        notify('已删除该家庭成员档案', { variant: 'success' })
        await loadHealthProfiles(targetUserId, null)
      }
    } catch {
      // 错误提示由全局拦截器统一展示
    } finally {
      setDeletingProfile(false)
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
      case 'GREEN_SAFE':
        return 'border-[#A7F3D0] bg-[#DCFCE7] text-[#14532D] dark:border-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-100'
      default:
        return 'border-border bg-muted text-muted-foreground'
    }
  }, [result?.warningLevel])

  if (profileUnavailable && !loadingProfile) {
    return <div role="alert" className="flex flex-wrap items-center gap-3 p-6 text-sm">
      档案未能完整读取，请重试后再编辑。
      <Button type="button" size="sm" onClick={() => {
        setLoadingProfile(true)
        void loadHealthProfiles(targetUserId, activeMemberId)
      }}>重新读取档案</Button>
    </div>
  }

  if (loadingProfile) {
    return <p role="status" className="p-6 text-sm text-muted-foreground">正在读取健康档案…</p>
  }

  return (
    <div className="space-y-6">
      {stallQuery.error && <QueryFailure name="档口目录" retry={stallQuery.reload} />}
      {medicines.error && <QueryFailure name="药品目录" retry={medicines.reload} />}
      {allergens.error && <QueryFailure name="过敏原指南" retry={allergens.reload} />}
      {diseases.error && <QueryFailure name="疾病目录" retry={diseases.reload} />}
      {/* User Health Context Switcher + Same-Account Family Members Bar */}
      <Card className="no-print family-context">
        <CardContent className="space-y-3 p-4">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-center gap-3">
              <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-secondary text-secondary-foreground">
                <UserCheck className="h-5 w-5" />
              </div>
              <div>
                <div className="flex flex-wrap items-center gap-2 text-sm font-semibold">
                  <span>
                    {activeMemberId === -1
                      ? '正在新建家庭成员健康档案'
                      : activeMemberId && activeMemberId > 0
                        ? `当前成员档案 · ${memberMeta.memberName} (${memberMeta.relation})`
                        : isStaffOrAdmin ? `当前档案视角 · 用户 ID #${targetUserId} (本人主档案)` : '我的健康档案'}
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                  <span>过敏原：{profileForm.allergens || '暂未登记'}</span>
                  <span>·</span>
                  <span>
                    慢病/代谢：{profileForm.chronicConditions || '无'} / {profileForm.metabolicTraits || '无'}
                  </span>
                  {medicationTags.length > 0 && (
                    <>
                      <span>·</span>
                      <span className="font-medium text-indigo-600 dark:text-indigo-300">
                        常用药：{medicationTags.join('、')}
                      </span>
                    </>
                  )}
                </div>
              </div>
            </div>

            <div className="flex items-center gap-2">
              <Badge variant="safe">仅本人可见 · {user?.realName || user?.username}</Badge>
            </div>
          </div>

          {/* Multi-member switcher pills */}
          <div className="flex flex-wrap items-center gap-2 border-t border-border/70 pt-2.5 text-xs">
            <span className="inline-flex items-center gap-1 text-[11px] font-medium text-muted-foreground">
              <Users className="h-3.5 w-3.5" />
              名下健康档案切换：
            </span>
            <button
              type="button"
              onClick={selectPrimaryProfile}
              className={cn(
                'rounded-full border px-3 py-1 text-xs font-medium transition',
                activeMemberId === null
                  ? 'border-primary bg-primary text-primary-foreground shadow-sm'
                  : 'border-border bg-background text-muted-foreground hover:border-primary/50 hover:text-foreground',
              )}
            >
              本人主档案{hasSavedPrimaryProfile ? ' ✓' : ' (未填)'}
            </button>
            {members.map((m) => (
              <button
                key={m.id}
                type="button"
                onClick={() => selectMemberProfile(m)}
                className={cn(
                  'rounded-full border px-3 py-1 text-xs font-medium transition',
                  activeMemberId === m.id
                    ? 'border-indigo-500 bg-indigo-600 text-white shadow-sm'
                    : 'border-border bg-background text-muted-foreground hover:border-indigo-400 hover:text-foreground',
                )}
              >
                {m.memberName} · {m.relation}
              </button>
            ))}
            <button
              type="button"
              onClick={startNewMemberProfile}
              disabled={!isAdmin && members.length >= MAX_NON_ADMIN_MEMBERS}
              title={
                !isAdmin && members.length >= MAX_NON_ADMIN_MEMBERS
                  ? `普通账号已达 ${MAX_NON_ADMIN_MEMBERS} 份成员档案上限`
                  : '在当前账号下新增家庭成员或关怀对象健康档案'
              }
              className={cn(
                'inline-flex items-center gap-1 rounded-full border border-dashed px-3 py-1 text-xs font-medium transition',
                !isAdmin && members.length >= MAX_NON_ADMIN_MEMBERS
                  ? 'cursor-not-allowed border-border text-muted-foreground opacity-60'
                  : activeMemberId === -1
                    ? 'border-primary bg-primary/10 text-primary'
                    : 'border-primary/50 text-primary hover:bg-primary/10',
              )}
            >
              <UserPlus className="h-3.5 w-3.5" />
              新建成员档案{!isAdmin ? ` (${members.length}/${MAX_NON_ADMIN_MEMBERS})` : ''}
            </button>
          </div>
        </CardContent>
      </Card>

      <Tabs
        value={activeTab}
        onValueChange={setActiveTab}
      >
        <TabsList className="family-tabs flex-nowrap overflow-x-auto w-fit max-w-full no-print">
          <TabsTrigger value="evaluate" className="shrink-0 gap-1.5">
            <HeartPulse className="h-4 w-4" />
            点餐组合实时预警
          </TabsTrigger>
          <TabsTrigger value="profile" className="shrink-0 gap-1.5">
            <ShieldCheck className="h-4 w-4" />
            健康与致敏原档案
          </TabsTrigger>
          <TabsTrigger value="history" className="shrink-0 gap-1.5">
            <History className="h-4 w-4" />
            历史预警日志 ({historyQuery.data?.length ?? '—'})
          </TabsTrigger>
        </TabsList>

        {/* Tab 1: Nutrigo Dish Selection + Right Warning Gauge */}
        <TabsContent value="evaluate">
          <div className="grid gap-6 lg:grid-cols-12">
            {/* Dish Cards Picker (7 cols) */}
            <div ref={picker} tabIndex={isStaffOrAdmin ? undefined : -1} className="scroll-mt-20 space-y-4 lg:col-span-7 no-print">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-base font-semibold">今日备选餐品库</h2>
                  <p className="text-xs text-muted-foreground">
                    {isStaffOrAdmin ? '点击卡片加入右侧餐盘，自由搭配现烹中餐与进口包装食品' : '点选食品加入餐盘，再次点选即可移除。'}
                  </p>
                </div>
                <Badge variant="outline">已选 {selectedDishIds.length} 项</Badge>
              </div>

              <DomainFilterBar
                allowAll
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

              <div className="grid gap-2.5 sm:grid-cols-12">
                <SmartSearchInput
                  scope="dish"
                  dataDomain={dishDomain}
                  className="sm:col-span-5"
                  inputClassName="text-xs"
                  value={dishKeyword}
                  onChange={(next) => {
                    setDishKeyword(next)
                    setDishPage(1)
                  }}
                  onSelectSuggestion={(item) => {
                    if (
                      (item.dataDomain === 'CN' || item.dataDomain === 'US') &&
                      dishDomain &&
                      dishDomain !== item.dataDomain
                    ) {
                      setDishDomain(item.dataDomain)
                      setDishStallFilter('')
                    }
                    if (item.entityType === 'STALL' && item.id) {
                      setDishKeyword('')
                      setDishStallFilter(String(item.id))
                      setDishPage(1)
                    } else {
                      setDishKeyword(item.fillValue)
                      setDishPage(1)
                    }
                  }}
                  placeholder="搜菜名 / 俗称 / 跳字 / 拼音"
                />
                <Select
                  className="sm:col-span-3 text-xs"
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
                  className="sm:col-span-4 text-xs"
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

              {dishQuery.error ? <QueryFailure name="点餐列表" retry={dishQuery.reload} /> : dishQuery.loading ? (
                <div className="rounded-2xl border border-dashed border-border py-12 text-center text-xs text-muted-foreground">
                  正在检索备选菜品...
                </div>
              ) : dishes.length === 0 ? (
                <div className="space-y-3 rounded-2xl border border-dashed border-border py-12 text-center text-xs text-muted-foreground">
                  <div>
                    {dishDomain
                      ? `当前仅在「${dishDomain === 'US' ? '进口包装专柜' : '现烹中餐'}」中检索，未找到匹配餐品`
                      : '未找到匹配的菜品，请调整关键词或筛选条件'}
                  </div>
                  {dishDomain && (dishKeyword || dishCategoryFilter || dishStallFilter) && (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => {
                        setDishDomain('')
                        setDishStallFilter('')
                        setDishPage(1)
                      }}
                    >
                      切换到「全部餐饮与商超」继续查找
                    </Button>
                  )}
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
                      aria-pressed={selected}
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
                        <span className="truncate">
                          {dish.cookingMethod || '常规'} · {dish.storageTemp || '常温'}
                          {dish.energyKcal != null || dish.sodiumMg != null ? ' · 每100g' : ''}
                          {dish.energyKcal != null ? ` ${Math.round(dish.energyKcal)}kcal` : ''}
                          {dish.sodiumMg != null && dish.sodiumMg >= 400 ? ` · 钠${Math.round(dish.sodiumMg)}mg` : ''}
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

              {dishQuery.data && <PaginationBar
                page={dishPage}
                pageSize={DISH_PAGE_SIZE}
                total={dishQuery.data.total}
                onPageChange={setDishPage}
              />}
              {!isStaffOrAdmin && selectedDishIds.length > 0 && (
                <button type="button" onClick={() => jumpToSection(tray.current)}
                  className="sticky bottom-[calc(72px+env(safe-area-inset-bottom))] z-10 mx-auto flex items-center gap-2 rounded-full bg-emerald-800 px-5 py-3 text-sm font-semibold text-white shadow-lg lg:hidden">
                  查看餐盘 · 已选 {selectedDishIds.length} 项 <ArrowDown size={16} />
                </button>
              )}
            </div>

            {/* Sticky Nutrigo Result Panel (5 cols) */}
            <div ref={tray} tabIndex={isStaffOrAdmin ? undefined : -1} className="scroll-mt-20 space-y-4 lg:col-span-5 lg:col-start-8 print:col-span-12 print:space-y-2.5">
              {!isStaffOrAdmin && (
                <button type="button" onClick={() => jumpToSection(picker.current)}
                  className="no-print flex items-center gap-1.5 py-2 text-sm font-semibold text-primary lg:hidden">
                  <ArrowUp size={16} /> 继续选餐
                </button>
              )}
              <div className="hidden print-only-block mb-2 border-b border-gray-300 pb-2">
                <h1 className="text-lg font-bold">FoodSurveillance 个人餐饮安全与避雷评估报告</h1>
                <p className="text-xs text-gray-600">
                  评估对象：{result?.profileLabel || result?.userName || `用户 #${targetUserId}`} · 导出时间：{printedAt || '--'}
                  {profileForm.emergencyContact ? ` · 紧急联系人：${profileForm.emergencyContact} (${profileForm.emergencyPhone || '--'})` : ''}
                </p>
                <p className="mt-0.5 text-xs text-gray-600">
                  已登记过敏原：{profileForm.allergens || '未登记'} · 慢病/代谢特质：{profileForm.chronicConditions || '未登记'} / {profileForm.metabolicTraits || '未登记'} · 常用药：{profileForm.currentMedications || '未登记'}
                </p>
              </div>
              <Card className="sticky top-20 print-card print:static">
                <CardHeader className="pb-3 print:px-4 print:pt-3 print:pb-2">
                  <div className={cn('flex items-center justify-between', !isStaffOrAdmin && 'flex-wrap gap-2')}>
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
                          onClick={() => {
                            invalidateReport()
                            setSelectedDishIds([])
                            setPortionInputs({})
                          }}
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                          清空
                        </Button>
                      )}
                    </div>
                  </div>
                </CardHeader>

                <CardContent className="space-y-4 print:space-y-2.5 print:px-4 print:pb-4">
                  <div className="space-y-2 text-xs">
                    {selectedDishIds.length === 0 ? (
                      <span className="text-muted-foreground">暂未选择菜品</span>
                    ) : (
                      <>
                        <p className="text-muted-foreground no-print">
                          可填本餐食用克数，留空按预包装约 100 g、其他菜品约 200 g 估算。份量仅用于营养换算。
                        </p>
                        {selectedDishIds.map((id) => {
                          const name = dishCache[id]?.dishName || `菜品 #${id}`
                          const grams = result?.mealNutritionSummary?.portionGrams?.[id]
                          return (
                            <div key={id} className={cn('flex items-center gap-2', !isStaffOrAdmin && 'max-sm:flex-wrap')}>
                              <span className="min-w-0 flex-1 break-words font-medium">{name}</span>
                              <span className="text-muted-foreground">
                                {grams != null ? `${portionInputs[id] ? '已填' : '默认'} ${grams} g` : result ? '未核查' : ''}
                              </span>
                              <div className={cn('flex items-center gap-1 no-print', !isStaffOrAdmin && 'max-sm:basis-full')}>
                                <Input
                                  type="number"
                                  className="h-8 w-24 text-right text-xs"
                                  aria-label={`${name} 本餐份量（克）`}
                                  placeholder="默认"
                                  min={0.1}
                                  step={0.1}
                                  max={9999.9}
                                  value={portionInputs[id] ?? ''}
                                  onChange={(e) => {
                                    invalidateReport()
                                    setPortionInputs({ ...portionInputs, [id]: e.target.value })
                                  }}
                                />
                                <span>g</span>
                                <Button type="button" size="sm" variant="ghost" aria-label={`移除${name}`} onClick={() => toggleDish(id)}>
                                  <Trash2 className="h-3.5 w-3.5" />
                                </Button>
                              </div>
                            </div>
                          )
                        })}
                      </>
                    )}
                  </div>
                  {hasUnsavedChanges && (
                    <p className="text-xs text-amber-800 dark:text-amber-300">当前档案有未保存的修改。请先保存或重新选择档案。</p>
                  )}

                  <Button
                    type="button"
                    className="w-full no-print"
                    disabled={loadingProfile || evaluating || savingProfile || deletingProfile || selectedDishIds.length === 0}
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
                        {result.profileLabel && (
                          <div className="mt-1 text-[11px] font-medium opacity-85">
                            评估对象：{result.profileLabel}
                          </div>
                        )}
                        <p className="mt-1 text-xs">
                          已完整核查配方 {result.checkedDishCount} / {result.requestedDishCount} 道
                        </p>
                        {!!result.reviewReasons?.length && (
                          <ul className="mt-2 list-disc space-y-1 pl-4 text-xs">
                            {result.reviewReasons.map((reason, index) => <li key={index}>{reason}</li>)}
                          </ul>
                        )}
                      </div>
                      {result.historySaved === false && (
                        <div role="alert" className="rounded-xl border border-amber-400 p-3 text-xs text-amber-800 dark:text-amber-200">
                          本次评估未保存到历史记录。可先导出报告，再重新评估。
                        </div>
                      )}

                      {result.mlEvaluation && !result.reviewReasons?.length && (
                        <div className="rounded-2xl border border-border bg-background/60 p-4 text-xs print-avoid-break">
                          {result.mlEvaluation.riskScore > 25 ? (
                            <RiskGaugeChart score={result.mlEvaluation.riskScore} title="模型风险评分" height={216} />
                          ) : (
                            <span>模型风险评分 {result.mlEvaluation.riskScore} / 100</span>
                          )}
                          <p className="mt-1 text-muted-foreground">
                            模型评分仅供参考，个性化结论还包括档案匹配与配方核查。
                          </p>
                        </div>
                      )}

                      {/* [P0-1] Quantitative Single-Meal Nutrition & Sodium/Sugar NRV Summary */}
                      {result.mealNutritionSummary && (
                        <div className="space-y-2 rounded-xl border border-border bg-background p-3 text-xs print-avoid-break">
                          <div className="flex flex-wrap items-center justify-between gap-1">
                            <span className="font-semibold text-foreground">本餐定量营养与控钠/控糖参考</span>
                            <span className="text-[10px] text-muted-foreground">
                              {result.mealNutritionSummary.basis}
                            </span>
                          </div>
                          <div className="grid grid-cols-3 gap-2 sm:grid-cols-5">
                            <div className="rounded-lg border border-border/70 bg-muted/20 px-2 py-1.5">
                              <div className="text-[10px] text-muted-foreground">总热量</div>
                              <div className="font-bold tabular-nums text-foreground">
                                {nutrient(result.mealNutritionSummary.totalKcal, 'kcal')}
                              </div>
                            </div>
                            <div className="rounded-lg border border-border/70 bg-muted/20 px-2 py-1.5">
                              <div className="text-[10px] text-muted-foreground">蛋白质</div>
                              <div className="font-bold tabular-nums text-foreground">
                                {nutrient(result.mealNutritionSummary.totalProteinG, 'g')}
                              </div>
                            </div>
                            <div className="rounded-lg border border-border/70 bg-muted/20 px-2 py-1.5">
                              <div className="text-[10px] text-muted-foreground">脂肪</div>
                              <div className="font-bold tabular-nums text-foreground">
                                {nutrient(result.mealNutritionSummary.totalFatG, 'g')}
                              </div>
                            </div>
                            <div className={cn(
                              'rounded-lg border px-2 py-1.5',
                              (result.mealNutritionSummary.sodiumNrvPercent ?? 0) >= 60
                                ? 'border-orange-300 bg-orange-50/60 dark:border-orange-800 dark:bg-orange-950/35'
                                : 'border-border/70 bg-muted/20',
                            )}>
                              <div className="text-[10px] text-muted-foreground">
                                钠 {result.mealNutritionSummary.sodiumNrvPercent != null && `(${result.mealNutritionSummary.sodiumNrvPercent}% NRV)`}
                              </div>
                              <div className="font-bold tabular-nums text-foreground">
                                {nutrient(result.mealNutritionSummary.totalSodiumMg, 'mg')}
                              </div>
                            </div>
                            <div className={cn(
                              'rounded-lg border px-2 py-1.5',
                              (result.mealNutritionSummary.totalSugarG ?? 0) >= 25
                                ? 'border-amber-300 bg-amber-50/60 dark:border-amber-800 dark:bg-amber-950/35'
                                : 'border-border/70 bg-muted/20',
                            )}>
                              <div className="text-[10px] text-muted-foreground">总糖</div>
                              <div className="font-bold tabular-nums text-foreground">
                                {nutrient(result.mealNutritionSummary.totalSugarG, 'g')}
                              </div>
                            </div>
                          </div>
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

                      {/* NMPA Drug-Food Interaction Alerts */}
                      {(result.matchedDrugConflicts?.length ?? 0) > 0 && (
                        <div className="space-y-2 print-avoid-break">
                          <div className="flex items-center gap-1.5 text-xs font-semibold text-indigo-700 dark:text-indigo-300">
                            <Pill className="h-3.5 w-3.5" />
                            临床用药与本餐食材冲突 ({result.matchedDrugConflicts!.length})
                          </div>
                          {result.matchedDrugConflicts!.map((dc) => (
                            <div
                              key={dc.conflictCode}
                              className="rounded-xl border border-indigo-200 bg-indigo-50/70 p-3 text-xs dark:border-indigo-900 dark:bg-indigo-950/40"
                            >
                              <div className="flex flex-wrap items-center justify-between gap-2 font-semibold">
                                <span className="text-foreground">
                                  {dc.drugName} × {dc.matchedFoodLabel}
                                  <span className="ml-1.5 font-normal text-muted-foreground">
                                    ({dc.mechanism})
                                  </span>
                                </span>
                                <RiskBadge level={dc.severity} />
                              </div>
                              <p className="mt-1 text-muted-foreground">{dc.description}</p>
                              <p className="mt-1 font-medium text-[#14532D] dark:text-emerald-300">
                                膳食与服药建议：{dc.recommendation}
                              </p>
                              <p className="mt-1 text-[10px] text-muted-foreground">
                                出处：{dc.sourceReference}
                              </p>
                            </div>
                          ))}
                          {result.medicalDisclaimer && (
                            <div className="flex items-start gap-1.5 rounded-lg border border-border/80 bg-muted/40 px-2.5 py-2 text-[11px] text-muted-foreground">
                              <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                              <span>{result.medicalDisclaimer}</span>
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
                          <div className="font-semibold text-foreground">本次核查提示</div>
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
          {returnToLabel?.text && activeMemberId === null && (
            <p className="mb-3 rounded-xl bg-muted p-3 text-sm">
              已在本页暂存包装文字。保存本人档案后会带你返回核对，刷新页面将清除暂存内容。
            </p>
          )}
          <Card>
            <CardHeader>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <CardTitle>
                    {activeMemberId === -1
                      ? '新建家庭成员 / 关怀对象健康档案'
                      : activeMemberId && activeMemberId > 0
                        ? `编辑成员健康档案 · ${memberMeta.memberName}`
                        : '个性化健康与代谢档案配置 (本人主档案)'}
                  </CardTitle>
                  <CardDescription>
                    支持维护本人及多位家庭成员的致敏原、ICD-10 慢病指标、NMPA 常用药与紧急联系人
                  </CardDescription>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {activeMemberId !== null && (
                    <Button type="button" variant="outline" size="sm" onClick={selectPrimaryProfile}>
                      返回本人主档案
                    </Button>
                  )}
                  {((activeMemberId === null && hasSavedPrimaryProfile) ||
                    (activeMemberId !== null && activeMemberId > 0)) && (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={deletingProfile}
                      className="text-destructive hover:text-destructive"
                      onClick={() => void handleDeleteCurrentProfile()}
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                      {deletingProfile
                        ? '处理中...'
                        : activeMemberId === null
                          ? '清空当前档案'
                          : '删除此成员'}
                    </Button>
                  )}
                </div>
              </div>
            </CardHeader>
            <CardContent>
              <form onSubmit={handleSaveProfile} className="space-y-5">
                {activeMemberId !== null && (
                  <div className="grid gap-4 rounded-2xl border border-indigo-200/80 bg-indigo-50/40 p-4 dark:border-indigo-900/60 dark:bg-indigo-950/25 md:grid-cols-2">
                    <div className="space-y-1.5">
                      <label className="text-xs font-semibold">成员姓名 / 称呼 *</label>
                      <Input
                        required
                        value={memberMeta.memberName}
                        onChange={(e) =>
                          setMemberMeta((prev) => ({ ...prev, memberName: e.target.value }))
                        }
                        placeholder="例如：张爸爸、宝宝、王奶奶"
                      />
                    </div>
                    <div className="space-y-1.5">
                      <label className="text-xs font-semibold">与账号关系</label>
                      <Select
                        value={memberMeta.relation}
                        onChange={(e) =>
                          setMemberMeta((prev) => ({ ...prev, relation: e.target.value }))
                        }
                      >
                        {RELATION_OPTIONS.map((rel) => (
                          <option key={rel} value={rel}>
                            {rel}
                          </option>
                        ))}
                      </Select>
                    </div>
                  </div>
                )}

                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <label className="text-xs font-semibold text-foreground">
                      常见致敏原快捷勾选
                    </label>
                    {allergenTags.length > 0 && (
                      <button
                        type="button"
                        onClick={() => setProfileForm((prev) => ({ ...prev, allergens: '' }))}
                        className="text-[11px] text-muted-foreground transition hover:text-destructive"
                      >
                        清空已选 ({allergenTags.length})
                      </button>
                    )}
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {ALLERGEN_PRESETS.map((tag) => {
                      const active = allergenTags.includes(tag)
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
                    placeholder="逗号分隔自定义过敏原，如：芒果,猕猴桃,香菜,蚕豆"
                  />
                  {matchedAllergenCarrierHints.length > 0 && (
                    <div className="space-y-1.5 rounded-xl border border-amber-200/80 bg-amber-50/60 p-3 text-[11px] dark:border-amber-900/60 dark:bg-amber-950/30">
                      <div className="flex items-center gap-1.5 font-semibold text-amber-800 dark:text-amber-300">
                        <Info className="h-3.5 w-3.5 shrink-0" />
                        GB 7718-2025 隐形致敏载体提示（点餐请重点留意以下衍生食物）
                      </div>
                      <div className="space-y-1 text-muted-foreground">
                        {matchedAllergenCarrierHints.map((g) => (
                          <div key={g.hazardCode}>
                            <span className="font-medium text-foreground">{g.riskAgent}：</span>
                            <span>{g.hiddenCarriers || g.triggerKeywords}</span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>

                <div className="grid gap-4 md:grid-cols-2">
                  <div className="space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <label className="text-xs font-semibold">慢性代谢病指标 (ICD-10 快捷勾选)</label>
                      <div className="flex items-center gap-2 text-[11px]">
                        {(diseaseCatalog?.categories?.length ?? 0) > 0 && (
                          <button
                            type="button"
                            onClick={() => setDiseaseDetailOpen((v) => !v)}
                            className="text-primary hover:underline"
                          >
                            {diseaseDetailOpen ? '收起完整目录' : '展开全部慢病'}
                          </button>
                        )}
                        {chronicTags.length > 0 && (
                          <button
                            type="button"
                            onClick={() =>
                              setProfileForm((prev) => ({ ...prev, chronicConditions: '' }))
                            }
                            className="text-muted-foreground hover:text-destructive"
                          >
                            清空
                          </button>
                        )}
                      </div>
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {(
                        diseaseCatalog?.quickPresets ?? [
                          '高血压',
                          '2型糖尿病',
                          '痛风/高尿酸',
                          '高脂血症',
                          '慢性肾病',
                          '肾结石',
                          '脂肪肝',
                          '胃溃疡/慢性胃炎',
                          '甲亢',
                          '哮喘',
                        ]
                      ).map((tag) => {
                        const active = chronicTags.includes(tag)
                        return (
                          <button
                            key={tag}
                            type="button"
                            onClick={() => toggleChronicTag(tag)}
                            className={cn(
                              'rounded-full border px-2.5 py-0.5 text-[11px] font-medium transition',
                              active
                                ? 'border-orange-500 bg-orange-500/15 text-orange-800 dark:text-orange-200'
                                : 'border-border bg-card text-muted-foreground hover:border-orange-400',
                            )}
                          >
                            {active ? '✓ ' : '+ '}
                            {tag}
                          </button>
                        )
                      })}
                    </div>
                    {diseaseDetailOpen && diseaseCatalog?.categories && (
                      <div className="max-h-44 space-y-2 overflow-y-auto rounded-xl border border-border bg-muted/20 p-2.5 text-[11px]">
                        {diseaseCatalog.categories.map((cat) => (
                          <div key={cat.code} className="space-y-1">
                            <div className="font-semibold text-foreground">{cat.name}</div>
                            <div className="flex flex-wrap gap-1">
                              {cat.diseases.map((d) => {
                                const active = chronicTags.includes(d.name)
                                return (
                                  <button
                                    key={d.name}
                                    type="button"
                                    onClick={() => toggleChronicTag(d.name)}
                                    title={d.note || d.icd10}
                                    className={cn(
                                      'rounded-md border px-2 py-0.5 text-[11px] transition',
                                      active
                                        ? 'border-orange-500 bg-orange-500/15 text-orange-800 dark:text-orange-200'
                                        : 'border-border bg-background text-muted-foreground hover:border-orange-400',
                                    )}
                                  >
                                    {d.name}
                                  </button>
                                )
                              })}
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                    <Input
                      value={profileForm.chronicConditions}
                      onChange={(e) =>
                        setProfileForm({ ...profileForm, chronicConditions: e.target.value })
                      }
                      placeholder="如：高血压, 2型糖尿病, 痛风/高尿酸"
                    />
                  </div>
                  <div className="space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <label className="text-xs font-semibold">遗传与特异代谢特质</label>
                      {traitTags.length > 0 && (
                        <button
                          type="button"
                          onClick={() => setProfileForm((prev) => ({ ...prev, metabolicTraits: '' }))}
                          className="text-[11px] text-muted-foreground hover:text-destructive"
                        >
                          清空
                        </button>
                      )}
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {(
                        diseaseCatalog?.traitPresets ?? [
                          '乳糖不耐受',
                          '蚕豆病(G6PD缺乏症)',
                          '苯丙酮尿症(PKU)',
                          '麸质不耐受(乳糜泻)',
                        ]
                      ).map((tag) => {
                        const active = traitTags.includes(tag)
                        return (
                          <button
                            key={tag}
                            type="button"
                            onClick={() => toggleTraitTag(tag)}
                            className={cn(
                              'rounded-full border px-2.5 py-0.5 text-[11px] font-medium transition',
                              active
                                ? 'border-rose-500 bg-rose-500/15 text-rose-800 dark:text-rose-200'
                                : 'border-border bg-card text-muted-foreground hover:border-rose-400',
                            )}
                          >
                            {active ? '✓ ' : '+ '}
                            {tag}
                          </button>
                        )
                      })}
                    </div>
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
                  {returnToLabel?.text && activeMemberId === null && (
                    <p className="text-xs leading-relaxed text-muted-foreground">
                      包装核对会读取过敏原、慢病、代谢特质和常用药。请把过敏原填在对应栏目，仅填饮食偏好无法匹配。
                    </p>
                  )}
                </div>

                {/* Collapsible NMPA Current Medications Picker */}
                <div className="rounded-2xl border border-border bg-background/50">
                  <button
                    type="button"
                    onClick={() => setDrugPickerOpen((v) => !v)}
                    className="flex w-full items-center justify-between gap-2 px-4 py-3 text-left"
                  >
                    <div className="flex flex-wrap items-center gap-2">
                      <Pill className="h-4 w-4 text-indigo-500" />
                      <span className="text-xs font-semibold text-foreground">
                        近期 / 长期服用药物（选填 · 联动 NMPA 药食禁忌实时预警）
                      </span>
                      {medicationTags.length > 0 && (
                        <Badge variant="ai" className="text-[10px]">
                          已登记 {medicationTags.length} 种
                        </Badge>
                      )}
                    </div>
                    <ChevronDown
                      className={cn(
                        'h-4 w-4 text-muted-foreground transition-transform',
                        drugPickerOpen && 'rotate-180',
                      )}
                    />
                  </button>

                  {drugPickerOpen && (
                    <div className="space-y-3 border-t border-border px-4 py-3.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="relative min-w-[200px] flex-1">
                          <Search className="pointer-events-none absolute left-2.5 top-2.5 z-10 h-3.5 w-3.5 text-muted-foreground" />
                          <Input
                            value={drugSearch}
                            onChange={(e) => setDrugSearch(e.target.value)}
                            placeholder="搜索常用药名（如：左氧氟沙星、头孢克洛、卡托普利、华法林）..."
                            className="h-8 pl-8 text-xs"
                          />
                        </div>
                        {medicationTags.length > 0 && (
                          <button
                            type="button"
                            onClick={() =>
                              setProfileForm((prev) => ({ ...prev, currentMedications: '' }))
                            }
                            className="text-[11px] text-muted-foreground transition hover:text-destructive"
                          >
                            清空已选药物 ({medicationTags.length})
                          </button>
                        )}
                      </div>

                      {!drugSearch.trim() && drugCatalog.length > 0 && (
                        <div className="flex flex-wrap gap-1.5">
                          {drugCatalog.map((group) => (
                            <button
                              key={group.category}
                              type="button"
                              onClick={() => setActiveDrugCat(group.category)}
                              className={cn(
                                'rounded-lg px-2.5 py-1 text-[11px] font-medium transition',
                                activeDrugCat === group.category
                                  ? 'bg-primary text-primary-foreground'
                                  : 'bg-muted/70 text-muted-foreground hover:text-foreground',
                              )}
                            >
                              {group.category} ({group.drugs.length})
                            </button>
                          ))}
                        </div>
                      )}

                      <div className="flex flex-wrap gap-1.5">
                        {filteredCatalogDrugs.map((drug) => {
                          const active = medicationTags.includes(drug)
                          return (
                            <button
                              key={drug}
                              type="button"
                              onClick={() => toggleMedicationTag(drug)}
                              className={cn(
                                'rounded-full border px-2.5 py-1 text-xs font-medium transition',
                                active
                                  ? 'border-indigo-500 bg-indigo-500/15 text-indigo-700 dark:text-indigo-200'
                                  : 'border-border bg-card text-muted-foreground hover:border-indigo-400',
                              )}
                            >
                              {active ? '✓ ' : '+ '}
                              {drug}
                            </button>
                          )
                        })}
                        {filteredCatalogDrugs.length === 0 && (
                          <span className="text-[11px] text-muted-foreground">
                            未匹配到内置 NMPA 冲突库药品，也可直接在下方输入框手动填写
                          </span>
                        )}
                      </div>

                      <Input
                        value={profileForm.currentMedications}
                        onChange={(e) =>
                          setProfileForm({ ...profileForm, currentMedications: e.target.value })
                        }
                        placeholder="未服药请留空；多个药品用逗号隔开，如：左氧氟沙星,卡托普利"
                      />
                      <p className="text-[11px] text-muted-foreground">
                        依据 NMPA 药品说明书与中国临床药学共识建立，仅作膳食间隔与避雷参考，切勿自行停药。
                      </p>
                    </div>
                  )}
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
                    <label className="text-xs font-semibold">紧急联系电话</label>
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
                  {savingProfile
                    ? '正在保存...'
                    : activeMemberId === -1
                      ? '创建成员健康档案'
                      : activeMemberId && activeMemberId > 0
                        ? '保存成员健康档案'
                        : returnToLabel?.text ? '保存本人档案并返回核对' : '保存个人健康档案'}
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
              <CardDescription>显示当前账号最近 50 条已保存的预警记录</CardDescription>
            </CardHeader>
            <CardContent>
              {historyQuery.error ? <QueryFailure name="历史预警日志" retry={historyQuery.reload} /> :
              historyQuery.loading ? <p role="status">正在加载预警记录…</p> : history.length === 0 ? (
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
                      {log.matchedAllergens && log.matchedAllergens !== '无' && (
                        <div className="mt-2 text-xs text-[#991B1B] dark:text-red-300">
                          命中致敏原：{log.matchedAllergens}
                        </div>
                      )}
                      {(() => {
                        const dcList = parseDrugConflictsLog(log.matchedDrugConflicts)
                        if (dcList.length === 0) return null
                        return (
                          <div className="mt-2 flex flex-wrap items-center gap-1.5 text-xs">
                            <span className="inline-flex items-center gap-1 font-semibold text-indigo-700 dark:text-indigo-300">
                              <Pill className="h-3.5 w-3.5" />
                              命中临床药食冲突：
                            </span>
                            {dcList.map((dc) => (
                              <Badge key={dc.conflictCode} variant="ai">
                                {dc.drugName} × {dc.matchedFoodLabel} ({dc.mechanism})
                              </Badge>
                            ))}
                          </div>
                        )
                      })()}
                      {(() => {
                        if (!log.matchedCrossHazards || log.matchedCrossHazards === '无') return null
                        try {
                          const parsed = JSON.parse(log.matchedCrossHazards) as Array<{
                            ruleName?: string
                            ingredientAName?: string
                            ingredientBName?: string
                          }>
                          if (!Array.isArray(parsed) || parsed.length === 0) return null
                          return (
                            <div className="mt-2 flex flex-wrap items-center gap-1.5 text-xs">
                              <span className="font-semibold text-amber-700 dark:text-amber-300">
                                命中同餐交叉隐患：
                              </span>
                              {parsed.map((ch, idx) => (
                                <Badge key={`${log.id}-ch-${idx}`} variant="warn">
                                  {ch.ruleName || `${ch.ingredientAName ?? ''} × ${ch.ingredientBName ?? ''}`}
                                </Badge>
                              ))}
                            </div>
                          )
                        } catch {
                          return null
                        }
                      })()}
                      {log.healthAdvice && (
                        <p className="mt-1.5 whitespace-pre-line text-xs leading-relaxed text-muted-foreground">
                          {log.healthAdvice}
                        </p>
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
