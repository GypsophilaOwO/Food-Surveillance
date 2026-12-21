import { useLatestQuery } from '@/hooks/useLatestQuery'
import { QueryFailure } from '@/components/ui/query-failure'
import { useCallback, useEffect, useState, type ChangeEvent, type FormEvent } from 'react'
import { useOutletContext, useSearchParams } from 'react-router-dom'
import {
  BrainCircuit,
  Briefcase,
  FileBarChart2,
  ImagePlus,
  Megaphone,
  Plus,
  Power,
  ShieldCheck,
  SlidersHorizontal,
  Store,
  Trash2,
  Wheat,
  XCircle,
} from 'lucide-react'
import {
  aiGovernanceApi,
  bulletinApi,
  fileApi,
  ingredientApi,
  jobPositionApi,
  mlInspectionApi,
  stallApi,
} from '@/api'
import { EngineBenchmarkDialog } from '@/components/charts/EngineBenchmarkDialog'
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
import { Slider } from '@/components/ui/slider'
import { SmartSearchInput } from '@/components/ui/smart-search-input'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Textarea } from '@/components/ui/textarea'
import { useAuth } from '@/context/AuthContext'
import { publicSite } from '@/lib/publicSite'
import { MerchantAccess } from './MerchantAccess'
import { SiteAdminPanel } from './SiteAdminPanel'
import { notify } from '@/lib/notify'
import { formatDateTime } from '@/lib/utils'
import type {
  AiPolicyUpdateDTO,
  CanteenStall,
  DlHealthStatus,
  EarlyWarningBulletin,
  FileUploadResult,
  FoodIngredient,
} from '@/types'

const POLICY_PRESETS: Array<{
  mode: string
  title: string
  desc: string
  bulletinThreshold: number
  pendingThreshold: number
  confFloor: number
  autoBulletin: number
  scanTemp: number
  scanHours: number
}> = [
  {
    mode: 'CAMPUS_STRICT',
    title: '校园严管模式（夏季高温 / 考试周）',
    desc: '下调高危通告与建档门槛，提高低置信度转人工复核标准，严防群体性食安风险',
    bulletinThreshold: 74,
    pendingThreshold: 48,
    confFloor: 0.85,
    autoBulletin: 1,
    scanTemp: 34,
    scanHours: 4,
  },
  {
    mode: 'BALANCED',
    title: '日常均衡模式（推荐标准配置）',
    desc: '兼顾高危检出灵敏度与日常运营效率，80 分以上自动签发紧急通告',
    bulletinThreshold: 80,
    pendingThreshold: 55,
    confFloor: 0.78,
    autoBulletin: 1,
    scanTemp: 32,
    scanHours: 4,
  },
  {
    mode: 'RELAXED_PILOT',
    title: '低打扰试运行模式（新档口接入期）',
    desc: '仅对极高危样本建档，暂停自动全局通告，全部走人工复核确认后发布',
    bulletinThreshold: 88,
    pendingThreshold: 65,
    confFloor: 0.70,
    autoBulletin: 0,
    scanTemp: 28,
    scanHours: 3,
  },
]

const INGREDIENT_CATEGORIES = [
  '原料蔬菜',
  '水果与饮品',
  '肉禽蛋类',
  '水产海鲜',
  '坚果谷物',
  '豆制品',
  '乳制品',
  '调味品与油脂',
  '食品添加剂',
]

const GB7718_ALLERGEN_OPTIONS = [
  { code: '', label: '无 / 非八大类强制致敏原' },
  { code: 'A01', label: 'A01 · 含麸质谷物' },
  { code: 'A02', label: 'A02 · 甲壳纲类 (虾/蟹)' },
  { code: 'A03', label: 'A03 · 蛋类及蛋制品' },
  { code: 'A04', label: 'A04 · 鱼类及鱼制品' },
  { code: 'A05', label: 'A05 · 花生及花生制品' },
  { code: 'A06', label: 'A06 · 大豆及大豆制品' },
  { code: 'A07', label: 'A07 · 乳及乳制品' },
  { code: 'A08', label: 'A08 · 坚果及其果仁' },
]

const ING_PAGE_SIZE = 15

export function OperationsManagementPage() {
  const { isAdmin, isStaffOrAdmin } = useAuth()
  const [searchParams, setSearchParams] = useSearchParams()
  const rawTab = searchParams.get('tab') || 'stalls'
  const allowedTabs = isStaffOrAdmin
    ? ['stalls', 'ingredients', 'bulletins', 'jobs', 'uploads', 'ai-policy']
    : ['stalls', 'ingredients', 'bulletins', 'jobs', 'ai-policy']
  const canManageSite = publicSite && isAdmin
  const activeTab = allowedTabs.includes(rawTab) || (canManageSite && rawTab === 'site') ? rawTab : 'stalls'
  const [submittingAction, setSubmittingAction] = useState(false)

  const stallQuery = useLatestQuery(useCallback((signal: AbortSignal) => stallApi.list(undefined, signal), []))
  const stalls = stallQuery.data ?? []
  const [stallDomain, setStallDomain] = useState<DataDomainFilter>(() => {
    const raw = (searchParams.get('domain') || '').toUpperCase()
    if (raw === 'ALL') return ''
    if (raw === 'US' || raw === 'CN') return raw
    return 'CN'
  })
  const [ingPage, setIngPage] = useState(1)
  const [ingCategory, setIngCategory] = useState(() => searchParams.get('category') || '')
  const [ingKeyword, setIngKeyword] = useState(() => searchParams.get('keyword') || '')
  const [ingAllergenOnly, setIngAllergenOnly] = useState(() => searchParams.get('allergenOnly') === '1')
  const [ingMinHazard, setIngMinHazard] = useState(() => searchParams.get('minHazard') || '')

  const [lastSearch, setLastSearch] = useState(searchParams)
  if (lastSearch !== searchParams) {
    setLastSearch(searchParams)
    const pKw = searchParams.get('keyword')
    const pCat = searchParams.get('category')
    const pAlg = searchParams.get('allergenOnly')
    const pHaz = searchParams.get('minHazard')
    const pDom = (searchParams.get('domain') || '').toUpperCase()
    if (pDom === 'ALL') setStallDomain('')
    else if (pDom === 'CN' || pDom === 'US') setStallDomain(pDom)
    if (pKw !== null) {
      setIngKeyword(pKw)
      setIngPage(1)
    }
    if (pCat !== null) {
      setIngCategory(pCat)
      setIngPage(1)
    }
    if (pAlg !== null) {
      setIngAllergenOnly(pAlg === '1')
      setIngPage(1)
    }
    if (pHaz !== null) {
      setIngMinHazard(pHaz)
      setIngPage(1)
    }
  }
  const bulletinQuery = useLatestQuery(bulletinApi.getActive)
  const bulletins = bulletinQuery.data ?? []
  const jobQuery = useLatestQuery(useCallback(() => jobPositionApi.list(true), []))
  const jobs = jobQuery.data ?? []

  // Stall create
  const [stallModal, setStallModal] = useState(false)
  const [stallForm, setStallForm] = useState<CanteenStall>({
    canteenName: '',
    stallName: '',
    managerName: '',
    contactPhone: '',
    hygieneScore: 95,
    safetyGrade: 'A',
    status: 1,
    dataDomain: 'CN',
  })

  // Ingredient create
  const [ingModal, setIngModal] = useState(false)
  const [ingForm, setIngForm] = useState<FoodIngredient>({
    name: '',
    category: '原料蔬菜',
    hazardLevel: 0,
    purineLevel: 'LOW',
    glycemicIndex: 'LOW',
    commonAllergen: 0,
    allergenCode: '',
    clinicalTags: '',
    additiveENumber: '',
    description: '',
  })

  // Bulletin publish
  const [bulModal, setBulModal] = useState(false)
  const [bulForm, setBulForm] = useState<EarlyWarningBulletin>({
    title: '',
    level: 'WARNING',
    publisher: '食品安全质量监管部',
    content: '',
    targetStallId: undefined,
  })

  // Job position create
  const [jobModal, setJobModal] = useState(false)
  const [jobForm, setJobForm] = useState({
    title: '',
    department: '食品安全质量监管部',
    description: '',
    requirements: '',
    salaryRange: '面议',
    location: '中心美食街区',
  })

  // File upload
  const [uploading, setUploading] = useState(false)
  const [uploadedFile, setUploadedFile] = useState<FileUploadResult | null>(null)
  const [preview, setPreview] = useState('')
  useEffect(() => {
    if (!uploadedFile) return
    let current = true
    let url = ''
    fileApi.preview(uploadedFile.filename).then(({ data }) => {
      if (current) {
        url = URL.createObjectURL(data)
        setPreview(url)
      }
    }).catch(() => { /* The request client reports the failure. */ })
    return () => {
      current = false
      if (url) URL.revokeObjectURL(url)
    }
  }, [uploadedFile])

  // AI Policy & Engine Governance
  const policyQuery = useLatestQuery(aiGovernanceApi.getPolicy)
  const policyMeta = policyQuery.data
  const [draft, setDraft] = useState<AiPolicyUpdateDTO | null>(null)
  const policyForm = draft ?? (policyMeta && {
    policyMode: policyMeta.policyMode || 'BALANCED',
    autoBulletinThreshold: Number(policyMeta.autoBulletinThreshold ?? 80),
    pendingOrderThreshold: Number(policyMeta.pendingOrderThreshold ?? 55),
    reviewConfidenceFloor: Number(policyMeta.reviewConfidenceFloor ?? 0.78),
    autoBulletinEnabled: Number(policyMeta.autoBulletinEnabled ?? 1),
    forceRuleFallback: Number(policyMeta.forceRuleFallback ?? 0),
    defaultScanTemp: Number(policyMeta.defaultScanTemp ?? 32),
    defaultScanHours: Number(policyMeta.defaultScanHours ?? 4),
  })
  const setPolicyForm = (update: (current: AiPolicyUpdateDTO) => AiPolicyUpdateDTO) => {
    if (policyForm) setDraft(prev => update(prev ?? policyForm))
  }
  const [savingPolicy, setSavingPolicy] = useState(false)
  const dlHealth = useOutletContext<DlHealthStatus | null>()
  const metrics = useLatestQuery(mlInspectionApi.getModelMetrics)
  const [benchmarkOpen, setBenchmarkOpen] = useState(false)

  const queryIngredients = useCallback((signal: AbortSignal) => ingredientApi.page({
    page: ingPage, size: ING_PAGE_SIZE, category: ingCategory || undefined,
    keyword: ingKeyword.trim() || undefined, commonAllergen: ingAllergenOnly ? 1 : undefined,
    minHazardLevel: ingMinHazard !== '' ? Number(ingMinHazard) : undefined,
  }, signal), [ingPage, ingCategory, ingKeyword, ingAllergenOnly, ingMinHazard])
  const ingredientQuery = useLatestQuery(queryIngredients, ingKeyword.trim() ? 200 : 0)
  const ingredients = ingredientQuery.data?.records ?? []

  const handleCreateStall = async (e: FormEvent) => {
    e.preventDefault()
    if (submittingAction) return
    const trimmedPhone = (stallForm.contactPhone || '').trim()
    if (trimmedPhone && !/^1[3-9]\d{9}$/.test(trimmedPhone)) {
      notify('请输入有效的 11 位手机号码（或留空）', { variant: 'warning' })
      return
    }
    setSubmittingAction(true)
    try {
      await stallApi.create({ ...stallForm, contactPhone: trimmedPhone })
      notify('餐饮档口建档成功', { variant: 'success' })
      setStallModal(false)
      setStallForm({
        canteenName: '',
        stallName: '',
        managerName: '',
        contactPhone: '',
        hygieneScore: 95,
        safetyGrade: 'A',
        status: 1,
        dataDomain: 'CN',
      })
      stallQuery.reload()
    } catch {
      // 错误提示由全局拦截器统一展示
    } finally {
      setSubmittingAction(false)
    }
  }

  const handleCreateIngredient = async (e: FormEvent) => {
    e.preventDefault()
    if (submittingAction) return
    setSubmittingAction(true)
    try {
      const payload = {
        ...ingForm,
        allergenCode: ingForm.commonAllergen === 0 ? '' : ingForm.allergenCode,
      }
      await ingredientApi.create(payload)
      notify('食品成分添加成功', { variant: 'success' })
      setIngModal(false)
      setIngForm({
        name: '',
        category: '原料蔬菜',
        hazardLevel: 0,
        purineLevel: 'LOW',
        glycemicIndex: 'LOW',
        commonAllergen: 0,
        allergenCode: '',
        clinicalTags: '',
        additiveENumber: '',
        description: '',
      })
      ingredientQuery.reload()
    } catch {
      // 错误提示由全局拦截器统一展示
    } finally {
      setSubmittingAction(false)
    }
  }

  const handlePublishBulletin = async (e: FormEvent) => {
    e.preventDefault()
    if (submittingAction) return
    setSubmittingAction(true)
    try {
      await bulletinApi.publish(bulForm)
      notify('风险预警通告已发布生效', { variant: 'success' })
      setBulModal(false)
      setBulForm({
        title: '',
        level: 'WARNING',
        publisher: '食品安全质量监管部',
        content: '',
        targetStallId: undefined,
      })
      bulletinQuery.reload()
    } catch {
      // 错误提示由全局拦截器统一展示
    } finally {
      setSubmittingAction(false)
    }
  }

  const handleCreateJob = async (e: FormEvent) => {
    e.preventDefault()
    if (submittingAction) return
    setSubmittingAction(true)
    try {
      await jobPositionApi.create(jobForm)
      notify('岗位新增成功', { variant: 'success' })
      setJobModal(false)
      setJobForm({
        title: '',
        department: '食品安全质量监管部',
        description: '',
        requirements: '',
        salaryRange: '面议',
        location: '中心美食街区',
      })
      jobQuery.reload()
    } catch {
      // 错误提示由全局拦截器统一展示
    } finally {
      setSubmittingAction(false)
    }
  }

  const handleDeleteJob = async (id: number) => {
    if (submittingAction) return
    setSubmittingAction(true)
    try {
      await jobPositionApi.remove(id)
      notify('岗位已删除', { variant: 'success' })
      jobQuery.reload()
    } catch {
      // 错误提示由全局拦截器统一展示
    } finally {
      setSubmittingAction(false)
    }
  }

  const handleToggleStallStatus = async (stall: CanteenStall) => {
    if (!stall.id || submittingAction) return
    setSubmittingAction(true)
    try {
      const nextStatus = stall.status === 0 ? 1 : 0
      await stallApi.updateStatus(stall.id, nextStatus)
      notify(nextStatus === 1 ? '档口已恢复营业' : '档口已标记停业整顿', {
        description: stall.stallName,
        variant: nextStatus === 1 ? 'success' : 'warning',
      })
      stallQuery.reload()
    } catch {
      // 错误提示由全局拦截器统一展示
    } finally {
      setSubmittingAction(false)
    }
  }

  const handleRevokeBulletin = async (id: number) => {
    if (submittingAction) return
    setSubmittingAction(true)
    try {
      await bulletinApi.revoke(id)
      notify('预警通告已解除', { variant: 'success' })
      bulletinQuery.reload()
    } catch {
      // 错误提示由全局拦截器统一展示
    } finally {
      setSubmittingAction(false)
    }
  }

  const handleFileChange = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (!file) return
    setUploading(true)
    try {
      const res = await fileApi.uploadImage(file)
      setPreview('')
      setUploadedFile(res)
      notify('图片上传成功', { description: res.filename, variant: 'success' })
    } catch {
      // 错误提示由全局拦截器统一展示
    } finally {
      setUploading(false)
      e.target.value = ''
    }
  }

  const handleSavePolicy = async (e: FormEvent) => {
    e.preventDefault()
    if (!policyMeta || !policyForm || savingPolicy || !isAdmin) return
    setSavingPolicy(true)
    try {
      const saved = await aiGovernanceApi.updatePolicy(policyForm)
      setDraft(null)
      window.dispatchEvent(new CustomEvent('foodsec:policy-updated'))
      notify('全站 AI 风控策略已更新生效', {
        description: `模式: ${saved.policyMode} · 建档 ≥${saved.pendingOrderThreshold}分 · 通告 ≥${saved.autoBulletinThreshold}分`,
        variant: 'success',
      })
      policyQuery.reload()
    } catch {
      // 错误提示由全局拦截器统一展示
    } finally {
      setSavingPolicy(false)
    }
  }

  return (
    <Tabs
      value={activeTab}
      onValueChange={(next) => setSearchParams({ tab: next })}
      className="space-y-5"
    >
      <TabsList className="flex-nowrap overflow-x-auto w-fit max-w-full">
        <TabsTrigger value="stalls" className="shrink-0 gap-1.5 px-2.5 text-[13px]">
          <Store className="h-3.5 w-3.5" />
          档口档案 ({stallQuery.data?.length ?? '—'})
        </TabsTrigger>
        {canManageSite && <TabsTrigger value="site" className="shrink-0 gap-1.5 px-2.5 text-[13px]">
          <ShieldCheck className="h-3.5 w-3.5" />账号与审计
        </TabsTrigger>}
        <TabsTrigger value="ingredients" className="shrink-0 gap-1.5 px-2.5 text-[13px]">
          <Wheat className="h-3.5 w-3.5" />
          成分特征库 ({ingredientQuery.data?.total ?? '—'})
        </TabsTrigger>
        <TabsTrigger value="bulletins" className="shrink-0 gap-1.5 px-2.5 text-[13px]">
          <Megaphone className="h-3.5 w-3.5" />
          预警通告 ({bulletinQuery.data?.length ?? '—'})
        </TabsTrigger>
        <TabsTrigger value="jobs" className="shrink-0 gap-1.5 px-2.5 text-[13px]">
          <Briefcase className="h-3.5 w-3.5" />
          食安岗位 ({jobQuery.data?.length ?? '—'})
        </TabsTrigger>
        {isStaffOrAdmin && (
          <TabsTrigger value="uploads" className="shrink-0 gap-1.5 px-2.5 text-[13px]">
            <ImagePlus className="h-3.5 w-3.5" />
            证照上传
          </TabsTrigger>
        )}
        <TabsTrigger value="ai-policy" className="shrink-0 gap-1.5 px-2.5 text-[13px]">
          <SlidersHorizontal className="h-3.5 w-3.5" />
          AI 风控策略
        </TabsTrigger>
      </TabsList>

      {canManageSite && activeTab === 'site' && <TabsContent value="site">
        <SiteAdminPanel health={dlHealth} stalls={stallQuery.data} retryStalls={stallQuery.reload} />
      </TabsContent>}

      {/* Stalls */}
      <TabsContent value="stalls" className="space-y-4">
        {stallQuery.loading ? <p role="status">正在加载档口档案…</p> :
          !stallQuery.data ? <QueryFailure name="档口档案" retry={stallQuery.reload} /> : <>
        {publicSite && isAdmin && <MerchantAccess stalls={stalls} />}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold">餐饮档口与进口专柜档案</h2>
            <p className="text-xs text-muted-foreground">分区管理现烹中餐档口与进口包装食品专柜，实时展示卫生评分与安全评级</p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <DomainFilterBar
              allowAll
              compact
              value={stallDomain}
              onChange={setStallDomain}
              counts={{
                all: stalls.length,
                cn: stalls.filter((s) => (s.dataDomain || 'CN').toUpperCase() === 'CN').length,
                us: stalls.filter((s) => (s.dataDomain || 'CN').toUpperCase() === 'US').length,
              }}
              units={{ all: ' 家', cn: ' 家', us: ' 家' }}
            />
            {isAdmin && (
              <Button type="button" onClick={() => setStallModal(true)}>
                <Plus className="h-4 w-4" />
                录入新档口
              </Button>
            )}
          </div>
        </div>

        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {stalls
            .filter((s) => !stallDomain || (s.dataDomain || 'CN').toUpperCase() === stallDomain)
            .map((s) => (
            <Card key={s.id}>
              <CardHeader className="pb-3">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="mb-1">
                      <DomainTag domain={s.dataDomain} />
                    </div>
                    <CardTitle className="text-base">{s.stallName}</CardTitle>
                    <CardDescription>{s.canteenName}</CardDescription>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <Badge variant={s.status === 0 ? 'danger' : 'safe'}>
                      {s.status === 0 ? '整顿中' : '营业中'}
                    </Badge>
                    <RiskBadge level={s.safetyGrade} />
                  </div>
                </div>
              </CardHeader>
              <CardContent className="space-y-2 text-xs text-muted-foreground">
                <div className="flex justify-between">
                  <span>卫生综合评分</span>
                  <span className="font-bold tabular-nums text-foreground">
                    {s.hygieneScore ?? '--'} / 100
                  </span>
                </div>
                <div className="flex justify-between">
                  <span>负责人</span>
                  <span className="text-foreground">{s.managerName || '--'}</span>
                </div>
                <div className="flex justify-between">
                  <span>联系电话</span>
                  <span className="font-mono text-foreground">{s.contactPhone || '--'}</span>
                </div>
                {isAdmin && (
                  <div className="pt-2 border-t border-border flex justify-end">
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => void handleToggleStallStatus(s)}
                    >
                      <Power className="h-3.5 w-3.5" />
                      {s.status === 0 ? '恢复营业' : '停业整顿'}
                    </Button>
                  </div>
                )}
              </CardContent>
            </Card>
          ))}
        </div>
        </>}
      </TabsContent>

      {/* Ingredients */}
      <TabsContent value="ingredients" className="space-y-4">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex flex-wrap items-center gap-2">
            <SmartSearchInput
              scope="ingredient"
              compact
              className="min-w-[220px] flex-1 sm:w-72 sm:flex-none"
              value={ingKeyword}
              onChange={(next) => {
                setIngKeyword(next)
                setIngPage(1)
              }}
              placeholder="搜成分 / 俗称 / 拼音 / E编码"
            />
            <Select
              className="h-9 w-40 text-xs"
              value={ingCategory}
              onChange={(e) => {
                setIngCategory(e.target.value)
                setIngPage(1)
              }}
            >
              <option value="">全部成分大类 (9类)</option>
              {INGREDIENT_CATEGORIES.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </Select>
            <Select
              className="h-9 w-36 text-xs"
              value={ingMinHazard}
              onChange={(e) => {
                setIngMinHazard(e.target.value)
                setIngPage(1)
              }}
            >
              <option value="">全部隐患等级</option>
              <option value="1">Lv.1 及以上</option>
              <option value="2">Lv.2 需警惕+</option>
              <option value="3">Lv.3 高危毒理</option>
            </Select>
            <Button
              type="button"
              size="sm"
              variant={ingAllergenOnly ? 'default' : 'outline'}
              className="h-9 text-xs"
              onClick={() => {
                setIngAllergenOnly((prev) => !prev)
                setIngPage(1)
              }}
            >
              仅看常见致敏原
            </Button>
          </div>
          {isStaffOrAdmin && (
            <Button type="button" onClick={() => setIngModal(true)}>
              <Plus className="h-4 w-4" />
              新增成分/添加剂
            </Button>
          )}
        </div>

        <Card>
          <CardContent className="space-y-4 overflow-x-auto pt-5">
            {ingredientQuery.error ? (
              <div role="alert" className="py-8 text-center text-sm">成分库加载失败
                <Button variant="outline" className="ml-3" onClick={ingredientQuery.reload}>重新加载成分库</Button>
              </div>
            ) : ingredientQuery.loading ? (
              <div className="py-10 text-center text-xs text-muted-foreground">
                正在加载食品成分与添加剂特征库...
              </div>
            ) : (
              <table className="w-full text-left text-xs">
                <thead className="border-b border-border text-muted-foreground">
                  <tr>
                    <th className="py-2.5 pr-3 font-medium">成分 / E编码</th>
                    <th className="py-2.5 pr-3 font-medium">分类</th>
                    <th className="py-2.5 pr-3 font-medium">隐患等级</th>
                    <th className="py-2.5 pr-3 font-medium">嘌呤 / 升糖 / 临床风控标签</th>
                    <th className="py-2.5 pr-3 font-medium">GB 7718 致敏原</th>
                    <th className="py-2.5 font-medium">毒理与摄入参考</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {ingredients.map((ing) => (
                    <tr key={ing.id} className="hover:bg-muted/40">
                      <td className="py-2.5 pr-3">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="font-semibold text-foreground">{ing.name}</span>
                          {ing.additiveENumber && (
                            <span className="rounded bg-indigo-500/15 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-indigo-600 dark:text-indigo-300">
                              {ing.additiveENumber}
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="whitespace-nowrap py-2.5 pr-3">
                        <Badge variant="outline" className="text-[10px]">
                          {ing.category}
                        </Badge>
                      </td>
                      <td className="whitespace-nowrap py-2.5 pr-3">
                        <Badge
                          variant={
                            (ing.hazardLevel ?? 0) >= 2
                              ? 'danger'
                              : (ing.hazardLevel ?? 0) === 1
                                ? 'warn'
                                : 'outline'
                          }
                        >
                          Lv.{ing.hazardLevel ?? 0}
                        </Badge>
                      </td>
                      <td className="py-2.5 pr-3">
                        <div className="text-[11px] text-muted-foreground">
                          嘌呤:{ing.purineLevel || 'LOW'} · GI:{ing.glycemicIndex || 'LOW'}
                        </div>
                        {ing.clinicalTags && (
                          <div className="mt-1 flex flex-wrap gap-1">
                            {ing.clinicalTags
                              .split(/[,，、]/)
                              .filter(Boolean)
                              .slice(0, 4)
                              .map((tag) => (
                                <span
                                  key={tag}
                                  className="rounded-md border border-border/80 bg-muted/60 px-1.5 py-0.5 text-[10px] text-foreground/85"
                                >
                                  {tag.trim()}
                                </span>
                              ))}
                          </div>
                        )}
                      </td>
                      <td className="whitespace-nowrap py-2.5 pr-3">
                        {ing.commonAllergen === 1 ? (
                          <div className="flex flex-wrap items-center gap-1">
                            <Badge variant="danger">致敏原</Badge>
                            {ing.allergenCode && (
                              <Badge variant="outline" className="font-mono text-[10px]">
                                {ing.allergenCode}
                              </Badge>
                            )}
                          </div>
                        ) : (
                          <span className="text-muted-foreground">否</span>
                        )}
                      </td>
                      <td className="max-w-md py-2.5 text-muted-foreground">
                        {ing.description || '--'}
                      </td>
                    </tr>
                  ))}
                  {ingredients.length === 0 && (
                    <tr>
                      <td colSpan={6} className="py-10 text-center text-xs text-muted-foreground">
                        未检索到匹配的成分或添加剂记录
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            )}

            {ingredientQuery.data && <PaginationBar
              page={ingPage}
              pageSize={ING_PAGE_SIZE}
              total={ingredientQuery.data.total}
              onPageChange={setIngPage}
            />}
          </CardContent>
        </Card>
      </TabsContent>

      {/* Bulletins */}
      <TabsContent value="bulletins" className="space-y-4">
        {bulletinQuery.loading ? <p role="status">正在加载预警通告…</p> :
          !bulletinQuery.data ? <QueryFailure name="预警通告" retry={bulletinQuery.reload} /> : <>
        <div className="flex items-center justify-between">
          <div>
            <h2 className="text-base font-semibold">生效中的食品安全预警通告</h2>
            <p className="text-xs text-muted-foreground">支持面向全域或特定档口下发警示</p>
          </div>
          {isAdmin && (
            <Button type="button" disabled={!stallQuery.data} onClick={() => setBulModal(true)}>
              <Megaphone className="h-4 w-4" />
              发布预警通告
            </Button>
          )}
        </div>
        {isAdmin && stallQuery.error && <QueryFailure name="通告发布范围" retry={stallQuery.reload} />}
        {!bulletins.length && <p className="text-sm text-muted-foreground">暂无生效中的通告</p>}
        <div className="space-y-3">
          {bulletins.map((b) => (
            <Card key={b.id}>
              <CardHeader className="pb-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <RiskBadge level={b.level} />
                    <CardTitle className="text-base">{b.title}</CardTitle>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="text-xs tabular-nums text-muted-foreground">
                      {formatDateTime(b.createTime)}
                    </span>
                    {isAdmin && b.id && (
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        className="text-muted-foreground hover:text-destructive"
                        onClick={() => void handleRevokeBulletin(b.id!)}
                      >
                        <XCircle className="h-3.5 w-3.5" />
                        解除
                      </Button>
                    )}
                  </div>
                </div>
                <CardDescription>
                  发布单位：{b.publisher || '食品安全质量监管部'}
                  {b.targetStallId ? ` · 关联档口 ID #${b.targetStallId}` : ' · 全域通报'}
                </CardDescription>
              </CardHeader>
              <CardContent className="text-xs leading-relaxed text-foreground/90">
                {b.content}
              </CardContent>
            </Card>
          ))}
        </div>
        </>}
      </TabsContent>

      {/* Job Positions (JWT + ADMIN RBAC) */}
      <TabsContent value="jobs" className="space-y-4">
        {jobQuery.loading ? <p role="status">正在加载食安岗位…</p> :
          !jobQuery.data ? <QueryFailure name="食安岗位" retry={jobQuery.reload} /> : <>
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-2">
            <h2 className="text-base font-semibold">食品安全管理岗位中心</h2>
            <Badge variant={isAdmin ? 'safe' : 'outline'}>
              <ShieldCheck className="h-3 w-3" />
              {isAdmin ? 'ADMIN 可增删' : '非管理员仅查看（后端 @RequireRole("ADMIN")）'}
            </Badge>
          </div>
          {isAdmin && (
            <Button type="button" onClick={() => setJobModal(true)}>
              <Plus className="h-4 w-4" />
              新增岗位
            </Button>
          )}
        </div>

        {jobs.length === 0 ? (
          <Card>
            <CardContent className="py-10 text-center text-xs text-muted-foreground">
              当前暂无岗位记录，ADMIN 管理员可点击右上角“新增岗位”添加。
            </CardContent>
          </Card>
        ) : (
          <div className="grid gap-4 md:grid-cols-2">
            {jobs.map((job) => (
              <Card key={job.id}>
                <CardHeader className="pb-2">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <CardTitle className="text-base">{job.title}</CardTitle>
                      <CardDescription>
                        {job.department} · {job.location} · {job.salaryRange}
                      </CardDescription>
                    </div>
                    {isAdmin && (
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        className="text-destructive"
                        onClick={() => void handleDeleteJob(job.id)}
                      >
                        <Trash2 className="h-4 w-4" />
                      </Button>
                    )}
                  </div>
                </CardHeader>
                <CardContent className="space-y-1.5 text-xs text-muted-foreground">
                  <div>
                    <strong className="text-foreground">职责：</strong>
                    {job.description || '--'}
                  </div>
                  <div>
                    <strong className="text-foreground">要求：</strong>
                    {job.requirements || '--'}
                  </div>
                </CardContent>
              </Card>
            ))}
          </div>
        )}
        </>}
      </TabsContent>

      {/* File Upload Demo */}
      <TabsContent value="uploads">
        <Card>
          <CardHeader>
            <CardTitle>监管图片与商户证照</CardTitle>
            <CardDescription>
              支持 JPG / JPEG / PNG / GIF，单文件最大 5MB，请勿上传含个人隐私或真实证件的图片
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <label className="flex cursor-pointer flex-col items-center justify-center gap-2 rounded-2xl border-2 border-dashed border-border bg-muted/30 p-8 text-center transition hover:border-primary/60">
              <ImagePlus className="h-8 w-8 text-primary" />
              <span className="text-sm font-medium">
                {uploading ? '正在上传…' : '点击选择图片上传（JPG / PNG / GIF ≤ 5MB）'}
              </span>
              <input
                type="file"
                accept=".jpg,.jpeg,.png,.gif,image/*"
                className="hidden"
                disabled={uploading}
                onChange={handleFileChange}
              />
            </label>

            {uploadedFile && (
              <div className="grid gap-4 rounded-2xl border border-border bg-background p-4 sm:grid-cols-2">
                {preview && <img
                  src={preview}
                  alt={uploadedFile.filename}
                  className="max-h-56 w-full rounded-xl object-contain bg-muted/40"
                />}
                <div className="space-y-2 text-xs">
                  <div>
                    <span className="font-semibold">文件路径 </span>
                    <span className="font-mono text-primary">{import.meta.env.BASE_URL}api/uploads/{uploadedFile.filename}</span>
                  </div>
                  <div>
                    <span className="font-semibold">UUID 文件名：</span>
                    <span className="font-mono">{uploadedFile.filename}</span>
                  </div>
                  <div className="text-muted-foreground">
                    已通过文件头魔数与分辨率安全校验，登录后可预览。
                  </div>
                </div>
              </div>
            )}
          </CardContent>
        </Card>
      </TabsContent>

      {/* AI Risk Governance & Policy Configuration */}
      <TabsContent value="ai-policy" className="space-y-5">
        {policyQuery.loading ? <p role="status">正在加载AI 风控策略…</p> :
          !policyMeta || !policyForm ? <QueryFailure name="AI 风控策略" retry={policyQuery.reload} /> : <>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold">全站 AI 智能风控策略与容灾治理中心</h2>
            <p className="text-xs text-muted-foreground">
              可视化调节全站巡检建档线、紧急预警通告阈值、低置信度转人工复核标准及本地规则容灾模式，保存后全站实时生效
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {dlHealth?.forceRuleFallback && (
              <Badge variant="warn">本地毒理规则容灾模式运行中</Badge>
            )}
            <Button type="button" variant="outline" size="sm" disabled={!metrics.data} onClick={() => setBenchmarkOpen(true)}>
              <FileBarChart2 className="h-3.5 w-3.5 text-[#6366F1]" />
              查看引擎精度与国标盲测白皮书
            </Button>
          </div>
        </div>
        {metrics.error && <QueryFailure name="模型评测报告" retry={metrics.reload} />}
        {/* 3 Scenario Presets */}
        <div className="grid gap-4 md:grid-cols-3">
          {POLICY_PRESETS.map((preset) => {
            const active = policyForm.policyMode === preset.mode
            return (
              <Card
                key={preset.mode}
                onClick={() => {
                  if (!isAdmin) return
                  setPolicyForm((prev) => ({
                    ...prev,
                    policyMode: preset.mode,
                    autoBulletinThreshold: preset.bulletinThreshold,
                    pendingOrderThreshold: preset.pendingThreshold,
                    reviewConfidenceFloor: preset.confFloor,
                    autoBulletinEnabled: preset.autoBulletin,
                    defaultScanTemp: preset.scanTemp,
                    defaultScanHours: preset.scanHours,
                  }))
                }}
                className={`transition ${isAdmin ? 'cursor-pointer hover:border-primary/60' : ''} ${
                  active ? 'border-primary bg-[#DCFCE7]/35 dark:bg-emerald-950/25' : ''
                }`}
              >
                <CardHeader className="pb-2">
                  <div className="flex items-center justify-between gap-2">
                    <Badge variant={active ? 'safe' : 'outline'}>
                      {active ? '当前选中方案' : preset.mode}
                    </Badge>
                    <BrainCircuit className="h-4 w-4 text-primary" />
                  </div>
                  <CardTitle className="pt-1 text-sm">{preset.title}</CardTitle>
                  <CardDescription>{preset.desc}</CardDescription>
                </CardHeader>
                <CardContent className="grid grid-cols-3 gap-2 pt-1 text-xs tabular-nums">
                  <div className="rounded-lg border border-border bg-card px-2 py-1.5">
                    <div className="text-[10px] text-muted-foreground">待办建档线</div>
                    <div className="font-bold">&ge; {preset.pendingThreshold} 分</div>
                  </div>
                  <div className="rounded-lg border border-border bg-card px-2 py-1.5">
                    <div className="text-[10px] text-muted-foreground">紧急通告线</div>
                    <div className="font-bold text-[#DC2626]">&ge; {preset.bulletinThreshold} 分</div>
                  </div>
                  <div className="rounded-lg border border-border bg-card px-2 py-1.5">
                    <div className="text-[10px] text-muted-foreground">复核置信度</div>
                    <div className="font-bold text-[#6366F1]">&lt; {(preset.confFloor * 100).toFixed(0)}%</div>
                  </div>
                </CardContent>
              </Card>
            )
          })}
        </div>

        {/* Fine-Grained Sliders + Switches */}
        <Card>
          <CardHeader>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <CardTitle className="text-base">风控阈值细粒度校准与容灾开关</CardTitle>
                <CardDescription>
                  最近更新人：{policyMeta?.updatedBy || 'admin'} · 更新时间：
                  {policyMeta?.updateTime ? formatDateTime(policyMeta.updateTime) : '系统默认'}
                </CardDescription>
              </div>
              {!isAdmin && (
                <Badge variant="warn">当前角色仅可只读查看，修改需监管管理员 (ADMIN)</Badge>
              )}
            </div>
          </CardHeader>
          <CardContent>
            <form onSubmit={handleSavePolicy} className="space-y-6">
              <div className="grid gap-6 md:grid-cols-3">
                <div className="space-y-2 rounded-2xl border border-border bg-background p-4">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-semibold">待整改工单自动建档线</span>
                    <span className="font-bold tabular-nums text-[#F97316]">
                      &ge; {policyForm.pendingOrderThreshold} 分
                    </span>
                  </div>
                  <Slider
                    min={35}
                    max={85}
                    step={1}
                    disabled={!isAdmin}
                    value={[policyForm.pendingOrderThreshold]}
                    onValueChange={([val]) =>
                      setPolicyForm((prev) => ({
                        ...prev,
                        policyMode: 'CUSTOM',
                        pendingOrderThreshold: Math.min(val, prev.autoBulletinThreshold),
                      }))
                    }
                  />
                  <p className="text-[11px] text-muted-foreground">
                    菜品抽检或批量建档达到此阈值时生成整改任务。存疑或离线结果先进入人工核验。
                  </p>
                </div>

                <div className="space-y-2 rounded-2xl border border-border bg-background p-4">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-semibold">紧急通告自动签发线</span>
                    <span className="font-bold tabular-nums text-[#DC2626]">
                      &ge; {policyForm.autoBulletinThreshold} 分
                    </span>
                  </div>
                  <Slider
                    min={55}
                    max={95}
                    step={1}
                    disabled={!isAdmin}
                    value={[policyForm.autoBulletinThreshold]}
                    onValueChange={([val]) =>
                      setPolicyForm((prev) => ({
                        ...prev,
                        policyMode: 'CUSTOM',
                        autoBulletinThreshold: Math.max(val, prev.pendingOrderThreshold),
                      }))
                    }
                  />
                  <p className="text-[11px] text-muted-foreground">
                    已开启自动通告时，达到此分数线的有效工单将同步发布紧急通告。
                  </p>
                </div>

                <div className="space-y-2 rounded-2xl border border-border bg-background p-4">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-semibold">低置信度转人工复核线</span>
                    <span className="font-bold tabular-nums text-[#6366F1]">
                      &lt; {(policyForm.reviewConfidenceFloor * 100).toFixed(0)}%
                    </span>
                  </div>
                  <Slider
                    min={0.55}
                    max={0.92}
                    step={0.01}
                    disabled={!isAdmin}
                    value={[policyForm.reviewConfidenceFloor]}
                    onValueChange={([val]) =>
                      setPolicyForm((prev) => ({
                        ...prev,
                        policyMode: 'CUSTOM',
                        reviewConfidenceFloor: Number(val.toFixed(2)),
                      }))
                    }
                  />
                  <p className="text-[11px] text-muted-foreground">
                    模型预测置信度低于此比例时，自动推送至“档口巡检 &rarr; AI 存疑复核台”由人工核验。
                  </p>
                </div>
              </div>

              <div className="grid gap-4 md:grid-cols-2">
                <div className="flex items-center justify-between gap-3 rounded-2xl border border-border bg-background p-4">
                  <div className="space-y-0.5">
                    <div className="text-xs font-semibold text-foreground">
                      高危隐患自动签发全校紧急通告
                    </div>
                    <div className="text-[11px] text-muted-foreground">
                      开启后，高危工单与紧急通告一同保存。待核验记录暂不发布。
                    </div>
                  </div>
                  <Button
                    type="button"
                    size="sm"
                    disabled={!isAdmin}
                    variant={policyForm.autoBulletinEnabled === 1 ? 'default' : 'outline'}
                    onClick={() =>
                      setPolicyForm((prev) => ({
                        ...prev,
                        autoBulletinEnabled: prev.autoBulletinEnabled === 1 ? 0 : 1,
                      }))
                    }
                  >
                    {policyForm.autoBulletinEnabled === 1 ? '已开启自动通告' : '已暂停自动通告'}
                  </Button>
                </div>

                <div className="flex items-center justify-between gap-3 rounded-2xl border border-border bg-background p-4">
                  <div className="space-y-0.5">
                    <div className="text-xs font-semibold text-foreground">
                      引擎双模切换（AI 多模态优先 / 强制本地规则兜底）
                    </div>
                    <div className="text-[11px] text-muted-foreground">
                      可用于断网容灾演练，开启后全站推理立即切换至确定性本地毒理规则引擎
                    </div>
                  </div>
                  <Button
                    type="button"
                    size="sm"
                    disabled={!isAdmin}
                    variant={policyForm.forceRuleFallback === 1 ? 'destructive' : 'outline'}
                    onClick={() =>
                      setPolicyForm((prev) => ({
                        ...prev,
                        forceRuleFallback: prev.forceRuleFallback === 1 ? 0 : 1,
                      }))
                    }
                  >
                    {policyForm.forceRuleFallback === 1 ? '当前：强制本地规则模式' : '当前：AI 智算优先模式'}
                  </Button>
                </div>
              </div>

              {isAdmin && (
                <div className="flex justify-end">
                  <Button type="submit" disabled={savingPolicy}>
                    <ShieldCheck className="h-4 w-4" />
                    {savingPolicy ? '正在保存并同步全站缓存...' : '保存策略并立即全站生效'}
                  </Button>
                </div>
              )}
            </form>
          </CardContent>
        </Card>

        <EngineBenchmarkDialog
          open={benchmarkOpen}
          onOpenChange={setBenchmarkOpen}
          metrics={metrics.data ?? null}
          health={dlHealth}
        />
        </>}
      </TabsContent>

      {/* Dialogs */}
      <Dialog open={stallModal} onOpenChange={setStallModal}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>新增餐饮商户档口</DialogTitle>
            <DialogDescription>填写所属餐厅、档口名、负责人及卫生评级</DialogDescription>
          </DialogHeader>
          <form onSubmit={handleCreateStall} className="space-y-3">
            <Input
              required
              placeholder="所属美食区/食堂名称 *"
              value={stallForm.canteenName}
              onChange={(e) => setStallForm({ ...stallForm, canteenName: e.target.value })}
            />
            <Input
              required
              placeholder="档口名称 *"
              value={stallForm.stallName}
              onChange={(e) => setStallForm({ ...stallForm, stallName: e.target.value })}
            />
            <div className="grid grid-cols-2 gap-3">
              <Input
                placeholder="负责人姓名"
                value={stallForm.managerName || ''}
                onChange={(e) => setStallForm({ ...stallForm, managerName: e.target.value })}
              />
              <Input
                placeholder="联系电话 (11位手机号)"
                value={stallForm.contactPhone || ''}
                onChange={(e) => setStallForm({ ...stallForm, contactPhone: e.target.value })}
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <Input
                type="number"
                min={0}
                max={100}
                step="0.5"
                placeholder="卫生评分"
                value={stallForm.hygieneScore ?? 95}
                onChange={(e) =>
                  setStallForm({ ...stallForm, hygieneScore: Number(e.target.value) })
                }
              />
              <Select
                value={stallForm.safetyGrade || 'A'}
                onChange={(e) => setStallForm({ ...stallForm, safetyGrade: e.target.value })}
              >
                <option value="A">A 级</option>
                <option value="B">B 级</option>
                <option value="C">C 级</option>
              </Select>
            </div>
            <Select
              value={stallForm.dataDomain || 'CN'}
              onChange={(e) => setStallForm({ ...stallForm, dataDomain: e.target.value })}
            >
              <option value="CN">现烹中餐餐饮档口</option>
              <option value="US">进口包装食品专柜</option>
            </Select>
            <div className="flex justify-end gap-2 pt-2">
              <Button type="button" variant="outline" onClick={() => setStallModal(false)}>
                取消
              </Button>
              <Button type="submit">保存档口</Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog open={ingModal} onOpenChange={setIngModal}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>新增食品成分 / 添加剂</DialogTitle>
            <DialogDescription>完善成分大类、嘌呤/升糖与致敏原属性</DialogDescription>
          </DialogHeader>
          <form onSubmit={handleCreateIngredient} className="space-y-3">
            <Input
              required
              placeholder="成分或添加剂名称 *"
              value={ingForm.name}
              onChange={(e) => setIngForm({ ...ingForm, name: e.target.value })}
            />
            <div className="grid grid-cols-2 gap-3">
              <Select
                value={ingForm.category}
                onChange={(e) => setIngForm({ ...ingForm, category: e.target.value })}
              >
                {INGREDIENT_CATEGORIES.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </Select>
              <Select
                value={String(ingForm.hazardLevel ?? 0)}
                onChange={(e) =>
                  setIngForm({ ...ingForm, hazardLevel: Number(e.target.value) })
                }
              >
                <option value="0">Lv.0 安全</option>
                <option value="1">Lv.1 微敏关注</option>
                <option value="2">Lv.2 需警惕</option>
                <option value="3">Lv.3 高危毒理</option>
              </Select>
            </div>
            <div className="grid grid-cols-3 gap-3">
              <Select
                value={ingForm.purineLevel || 'LOW'}
                onChange={(e) => setIngForm({ ...ingForm, purineLevel: e.target.value })}
              >
                <option value="LOW">低嘌呤</option>
                <option value="MEDIUM">中嘌呤</option>
                <option value="HIGH">高嘌呤</option>
              </Select>
              <Select
                value={ingForm.glycemicIndex || 'LOW'}
                onChange={(e) => setIngForm({ ...ingForm, glycemicIndex: e.target.value })}
              >
                <option value="LOW">低升糖</option>
                <option value="MEDIUM">中升糖</option>
                <option value="HIGH">高升糖</option>
              </Select>
              <Select
                value={String(ingForm.commonAllergen ?? 0)}
                onChange={(e) => {
                  const val = Number(e.target.value)
                  setIngForm({
                    ...ingForm,
                    commonAllergen: val,
                    allergenCode: val === 0 ? '' : ingForm.allergenCode,
                  })
                }}
              >
                <option value="0">非致敏原</option>
                <option value="1">常见致敏原</option>
              </Select>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <Select
                value={ingForm.allergenCode || ''}
                onChange={(e) =>
                  setIngForm({
                    ...ingForm,
                    allergenCode: e.target.value,
                    commonAllergen: e.target.value ? 1 : ingForm.commonAllergen,
                  })
                }
              >
                {GB7718_ALLERGEN_OPTIONS.map((opt) => (
                  <option key={opt.code || 'none'} value={opt.code}>
                    {opt.label}
                  </option>
                ))}
              </Select>
              <Input
                placeholder="添加剂国际编码 (选填，如 E202)"
                value={ingForm.additiveENumber || ''}
                onChange={(e) => setIngForm({ ...ingForm, additiveENumber: e.target.value })}
              />
            </div>
            <Input
              placeholder="临床与代谢风控标签 (逗号分隔，如 高钠,高钾,含酒精)"
              value={ingForm.clinicalTags || ''}
              onChange={(e) => setIngForm({ ...ingForm, clinicalTags: e.target.value })}
            />
            <Textarea
              placeholder="毒理生化机制与摄入说明..."
              value={ingForm.description || ''}
              onChange={(e) => setIngForm({ ...ingForm, description: e.target.value })}
            />
            <div className="flex justify-end gap-2">
              <Button type="button" variant="outline" onClick={() => setIngModal(false)}>
                取消
              </Button>
              <Button type="submit">确认添加</Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog open={bulModal} onOpenChange={setBulModal}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>发布食品安全风险预警通告</DialogTitle>
            <DialogDescription>面向全网或指定档口立即生效</DialogDescription>
          </DialogHeader>
          <form onSubmit={handlePublishBulletin} className="space-y-3">
            <Input
              required
              placeholder="通告标题 *"
              value={bulForm.title}
              onChange={(e) => setBulForm({ ...bulForm, title: e.target.value })}
            />
            <div className="grid grid-cols-2 gap-3">
              <Select
                value={bulForm.level}
                onChange={(e) => setBulForm({ ...bulForm, level: e.target.value })}
              >
                <option value="INFO">INFO · 一般提示</option>
                <option value="WARNING">WARNING · 安全警示</option>
                <option value="URGENT">URGENT · 紧急通报</option>
              </Select>
              <Input
                placeholder="发布机构"
                value={bulForm.publisher || ''}
                onChange={(e) => setBulForm({ ...bulForm, publisher: e.target.value })}
              />
            </div>
            <Select
              value={bulForm.targetStallId ? String(bulForm.targetStallId) : ''}
              onChange={(e) =>
                setBulForm({
                  ...bulForm,
                  targetStallId: e.target.value ? Number(e.target.value) : undefined,
                })
              }
            >
              <option value="">面向全网通告（不限定特定档口）</option>
              {stalls.map((s) => (
                <option key={s.id} value={String(s.id)}>
                  定向档口：[{s.dataDomain || 'CN'}] {s.stallName}（{s.canteenName}）
                </option>
              ))}
            </Select>
            <Textarea
              required
              rows={4}
              placeholder="通告详细内容与整改要求 *"
              value={bulForm.content}
              onChange={(e) => setBulForm({ ...bulForm, content: e.target.value })}
            />
            <div className="flex justify-end gap-2">
              <Button type="button" variant="outline" onClick={() => setBulModal(false)}>
                取消
              </Button>
              <Button type="submit" disabled={submittingAction}>
                {submittingAction ? '发布中...' : '立即发布'}
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog open={jobModal} onOpenChange={setJobModal}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>新增食品安全岗位 (ADMIN)</DialogTitle>
          </DialogHeader>
          <form onSubmit={handleCreateJob} className="space-y-3">
            <Input
              required
              placeholder="岗位名称 *"
              value={jobForm.title}
              onChange={(e) => setJobForm({ ...jobForm, title: e.target.value })}
            />
            <div className="grid grid-cols-2 gap-3">
              <Input
                placeholder="所属部门"
                value={jobForm.department}
                onChange={(e) => setJobForm({ ...jobForm, department: e.target.value })}
              />
              <Input
                placeholder="工作地点"
                value={jobForm.location}
                onChange={(e) => setJobForm({ ...jobForm, location: e.target.value })}
              />
            </div>
            <Input
              placeholder="薪资范围"
              value={jobForm.salaryRange}
              onChange={(e) => setJobForm({ ...jobForm, salaryRange: e.target.value })}
            />
            <Textarea
              placeholder="岗位职责描述"
              value={jobForm.description}
              onChange={(e) => setJobForm({ ...jobForm, description: e.target.value })}
            />
            <Textarea
              placeholder="任职要求"
              value={jobForm.requirements}
              onChange={(e) => setJobForm({ ...jobForm, requirements: e.target.value })}
            />
            <div className="flex justify-end gap-2">
              <Button type="button" variant="outline" onClick={() => setJobModal(false)}>
                取消
              </Button>
              <Button type="submit">创建岗位</Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>
    </Tabs>
  )
}
