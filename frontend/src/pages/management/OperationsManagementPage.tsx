import { useCallback, useEffect, useState, type ChangeEvent, type FormEvent } from 'react'
import { useSearchParams } from 'react-router-dom'
import {
  Briefcase,
  ImagePlus,
  Megaphone,
  Plus,
  Power,
  ShieldCheck,
  Store,
  Trash2,
  Wheat,
  XCircle,
} from 'lucide-react'
import {
  bulletinApi,
  fileApi,
  ingredientApi,
  jobPositionApi,
  stallApi,
} from '@/api'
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
import { RiskBadge } from '@/components/ui/risk-badge'
import { Select } from '@/components/ui/select'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Textarea } from '@/components/ui/textarea'
import { useAuth } from '@/context/AuthContext'
import { notify } from '@/lib/notify'
import { formatDateTime } from '@/lib/utils'
import type {
  CanteenStall,
  EarlyWarningBulletin,
  FileUploadResult,
  FoodIngredient,
  JobPosition,
} from '@/types'

const INGREDIENT_CATEGORIES = [
  '原料蔬菜',
  '水产海鲜',
  '肉禽蛋类',
  '豆制品',
  '食品添加剂',
  '坚果谷物',
  '乳制品',
]

export function OperationsManagementPage() {
  const { isAdmin, isStaffOrAdmin } = useAuth()
  const [searchParams, setSearchParams] = useSearchParams()
  const activeTab = searchParams.get('tab') || 'stalls'

  const [stalls, setStalls] = useState<CanteenStall[]>([])
  const [stallDomain, setStallDomain] = useState<DataDomainFilter>('CN')
  const [ingredients, setIngredients] = useState<FoodIngredient[]>([])
  const [ingCategory, setIngCategory] = useState('')
  const [bulletins, setBulletins] = useState<EarlyWarningBulletin[]>([])
  const [jobs, setJobs] = useState<JobPosition[]>([])
  const [jobsUnavailable, setJobsUnavailable] = useState(false)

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

  const loadAll = useCallback(async () => {
    const [sRes, iRes, bRes, jRes] = await Promise.allSettled([
      stallApi.list(),
      ingredientApi.list(ingCategory || undefined),
      bulletinApi.getActive(),
      jobPositionApi.list(true),
    ])
    if (sRes.status === 'fulfilled') setStalls(sRes.value)
    if (iRes.status === 'fulfilled') setIngredients(iRes.value)
    if (bRes.status === 'fulfilled') setBulletins(bRes.value)
    if (jRes.status === 'fulfilled') {
      setJobs(jRes.value)
      setJobsUnavailable(false)
    } else {
      setJobsUnavailable(true)
    }
  }, [ingCategory])

  useEffect(() => {
    void loadAll()
  }, [loadAll])

  const handleCreateStall = async (e: FormEvent) => {
    e.preventDefault()
    await stallApi.create(stallForm)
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
    await loadAll()
  }

  const handleCreateIngredient = async (e: FormEvent) => {
    e.preventDefault()
    await ingredientApi.create(ingForm)
    notify('食品成分添加成功', { variant: 'success' })
    setIngModal(false)
    setIngForm({
      name: '',
      category: '原料蔬菜',
      hazardLevel: 0,
      purineLevel: 'LOW',
      glycemicIndex: 'LOW',
      commonAllergen: 0,
      description: '',
    })
    await loadAll()
  }

  const handlePublishBulletin = async (e: FormEvent) => {
    e.preventDefault()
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
    await loadAll()
  }

  const handleCreateJob = async (e: FormEvent) => {
    e.preventDefault()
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
    await loadAll()
  }

  const handleDeleteJob = async (id: number) => {
    await jobPositionApi.remove(id)
    notify('岗位已删除', { variant: 'success' })
    await loadAll()
  }

  const handleToggleStallStatus = async (stall: CanteenStall) => {
    if (!stall.id) return
    const nextStatus = stall.status === 0 ? 1 : 0
    await stallApi.updateStatus(stall.id, nextStatus)
    notify(nextStatus === 1 ? '档口已恢复营业' : '档口已标记停业整顿', {
      description: stall.stallName,
      variant: nextStatus === 1 ? 'success' : 'warning',
    })
    await loadAll()
  }

  const handleRevokeBulletin = async (id: number) => {
    await bulletinApi.revoke(id)
    notify('预警通告已解除', { variant: 'success' })
    await loadAll()
  }

  const handleFileChange = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (!file) return
    setUploading(true)
    try {
      const res = await fileApi.uploadImage(file)
      setUploadedFile(res)
      notify('图片上传成功', { description: res.filename, variant: 'success' })
    } finally {
      setUploading(false)
      e.target.value = ''
    }
  }

  return (
    <Tabs
      value={activeTab}
      onValueChange={(next) => setSearchParams({ tab: next })}
      className="space-y-5"
    >
      <TabsList className="flex-wrap h-auto">
        <TabsTrigger value="stalls" className="gap-1.5">
          <Store className="h-4 w-4" />
          档口档案 ({stalls.length})
        </TabsTrigger>
        <TabsTrigger value="ingredients" className="gap-1.5">
          <Wheat className="h-4 w-4" />
          成分特征库 ({ingredients.length})
        </TabsTrigger>
        <TabsTrigger value="bulletins" className="gap-1.5">
          <Megaphone className="h-4 w-4" />
          预警通告 ({bulletins.length})
        </TabsTrigger>
        <TabsTrigger value="jobs" className="gap-1.5">
          <Briefcase className="h-4 w-4" />
          食安岗位 ({jobs.length})
        </TabsTrigger>
        <TabsTrigger value="uploads" className="gap-1.5">
          <ImagePlus className="h-4 w-4" />
          证照附件上传
        </TabsTrigger>
      </TabsList>

      {/* Stalls */}
      <TabsContent value="stalls" className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold">餐饮档口与进口专柜档案</h2>
            <p className="text-xs text-muted-foreground">分区管理现烹中餐档口与进口包装食品专柜，实时展示卫生评分与安全评级</p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <DomainFilterBar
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
      </TabsContent>

      {/* Ingredients */}
      <TabsContent value="ingredients" className="space-y-4">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-2">
            <Select
              className="w-48"
              value={ingCategory}
              onChange={(e) => setIngCategory(e.target.value)}
            >
              <option value="">全部成分大类</option>
              {INGREDIENT_CATEGORIES.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </Select>
          </div>
          {isStaffOrAdmin && (
            <Button type="button" onClick={() => setIngModal(true)}>
              <Plus className="h-4 w-4" />
              新增成分/添加剂
            </Button>
          )}
        </div>

        <Card>
          <CardContent className="overflow-x-auto pt-5">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-border text-muted-foreground">
                <tr>
                  <th className="py-2.5 pr-3 font-medium">成分名称</th>
                  <th className="py-2.5 pr-3 font-medium">分类</th>
                  <th className="py-2.5 pr-3 font-medium">隐患等级</th>
                  <th className="py-2.5 pr-3 font-medium">嘌呤 / 升糖</th>
                  <th className="py-2.5 pr-3 font-medium">致敏原</th>
                  <th className="py-2.5 font-medium">毒理与摄入参考</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {ingredients.map((ing) => (
                  <tr key={ing.id} className="hover:bg-muted/40">
                    <td className="py-2.5 pr-3 font-semibold text-foreground">{ing.name}</td>
                    <td className="py-2.5 pr-3 text-muted-foreground">{ing.category}</td>
                    <td className="py-2.5 pr-3">
                      <Badge variant={(ing.hazardLevel ?? 0) >= 2 ? 'danger' : 'outline'}>
                        Lv.{ing.hazardLevel ?? 0}
                      </Badge>
                    </td>
                    <td className="py-2.5 pr-3">
                      嘌呤:{ing.purineLevel || 'LOW'} · GI:{ing.glycemicIndex || 'LOW'}
                    </td>
                    <td className="py-2.5 pr-3">
                      {ing.commonAllergen === 1 ? (
                        <Badge variant="danger">常见致敏原</Badge>
                      ) : (
                        <span className="text-muted-foreground">否</span>
                      )}
                    </td>
                    <td className="max-w-md py-2.5 text-muted-foreground">
                      {ing.description || '--'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </CardContent>
        </Card>
      </TabsContent>

      {/* Bulletins */}
      <TabsContent value="bulletins" className="space-y-4">
        <div className="flex items-center justify-between">
          <div>
            <h2 className="text-base font-semibold">生效中的食品安全预警通告</h2>
            <p className="text-xs text-muted-foreground">支持面向全域或特定档口下发警示</p>
          </div>
          {isAdmin && (
            <Button type="button" onClick={() => setBulModal(true)}>
              <Megaphone className="h-4 w-4" />
              发布预警通告
            </Button>
          )}
        </div>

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
      </TabsContent>

      {/* Job Positions (JWT + ADMIN RBAC) */}
      <TabsContent value="jobs" className="space-y-4">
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

        {jobsUnavailable ? (
          <Card>
            <CardContent className="py-10 text-center text-xs text-muted-foreground">
              暂未从后端读取到岗位列表（请确认当前 MySQL 库中已创建 <code>job_position</code> 数据表后刷新重试）。
            </CardContent>
          </Card>
        ) : jobs.length === 0 ? (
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
      </TabsContent>

      {/* File Upload Demo */}
      <TabsContent value="uploads">
        <Card>
          <CardHeader>
            <CardTitle>监管图片与商户证照上传组件 (/files/upload)</CardTitle>
            <CardDescription>
              支持 JPG / JPEG / PNG / GIF，单文件最大 5MB，自动回传静态访问地址
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <label className="flex cursor-pointer flex-col items-center justify-center gap-2 rounded-2xl border-2 border-dashed border-border bg-muted/30 p-8 text-center transition hover:border-primary/60">
              <ImagePlus className="h-8 w-8 text-primary" />
              <span className="text-sm font-medium">
                {uploading ? '正在上传至本地服务目录...' : '点击选择图片上传（JPG / PNG / GIF ≤ 5MB）'}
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
                <img
                  src={uploadedFile.url}
                  alt={uploadedFile.filename}
                  className="max-h-56 w-full rounded-xl object-contain bg-muted/40"
                />
                <div className="space-y-2 text-xs">
                  <div>
                    <span className="font-semibold">访问 URL：</span>
                    <span className="font-mono text-primary">{uploadedFile.url}</span>
                  </div>
                  <div>
                    <span className="font-semibold">UUID 文件名：</span>
                    <span className="font-mono">{uploadedFile.filename}</span>
                  </div>
                  <div className="break-all text-muted-foreground">
                    <span className="font-semibold text-foreground">存储路径：</span>
                    {uploadedFile.storagePath}
                  </div>
                </div>
              </div>
            )}
          </CardContent>
        </Card>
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
                onChange={(e) =>
                  setIngForm({ ...ingForm, commonAllergen: Number(e.target.value) })
                }
              >
                <option value="0">非致敏原</option>
                <option value="1">常见致敏原</option>
              </Select>
            </div>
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
              <Button type="submit">立即发布</Button>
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
