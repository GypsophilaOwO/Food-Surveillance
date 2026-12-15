import { useEffect, useMemo, useState } from 'react'
import {
  AlertTriangle,
  BookOpen,
  Database,
  FlaskConical,
  Pill,
  ShieldAlert,
  ShieldCheck,
} from 'lucide-react'
import { crossHazardApi } from '@/api'
import { Badge } from '@/components/ui/badge'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { PaginationBar } from '@/components/ui/pagination'
import { RiskBadge } from '@/components/ui/risk-badge'
import { Select } from '@/components/ui/select'
import { SmartSearchInput } from '@/components/ui/smart-search-input'
import { cn } from '@/lib/utils'
import type {
  CrossHazardRule,
  DrugFoodConflict,
  FoodAdditiveStandard,
  FoodHazardControlGuide,
  KnowledgeSummaryVO,
} from '@/types'

interface AuthorityKnowledgeBasePanelProps {
  rules: CrossHazardRule[]
  summary: KnowledgeSummaryVO | null
  initialSubTab?: string
  initialKeyword?: string
}

type KnowledgeSubTab = 'cross' | 'guides' | 'additives' | 'drugs'

function normalizeSubTab(raw?: string): KnowledgeSubTab {
  if (raw === 'cross' || raw === 'guides' || raw === 'additives' || raw === 'drugs') {
    return raw
  }
  return 'cross'
}

const GUIDE_SEVERITY_LABEL: Record<string, string> = {
  CRITICAL: '极危红线',
  HIGH: '高危防控',
  MEDIUM: '中度留意',
}

const DRUG_SEVERITY_LABEL: Record<string, string> = {
  HIGH: '高危冲突',
  MEDIUM: '中度关注',
  LOW: '轻度提示',
}

const RISK_LEVEL_BADGE: Record<string, { label: string; cls: string }> = {
  C: {
    label: 'C级 · 高危/非法禁用',
    cls: 'border-red-300 bg-red-50 text-red-700 dark:border-red-800 dark:bg-red-950/60 dark:text-red-300',
  },
  B: {
    label: 'B级 · 重点关注',
    cls: 'border-amber-300 bg-amber-50 text-amber-800 dark:border-amber-800 dark:bg-amber-950/60 dark:text-amber-300',
  },
  A: {
    label: 'A级 · 常规合规',
    cls: 'border-emerald-300 bg-emerald-50 text-emerald-800 dark:border-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300',
  },
}

const OVEREXPOSURE_LABEL: Record<string, { label: string; cls: string }> = {
  high: {
    label: 'EFSA 高过暴露风险',
    cls: 'border-rose-300 bg-rose-50 text-rose-700 dark:border-rose-800 dark:bg-rose-950/50 dark:text-rose-300',
  },
  moderate: {
    label: 'EFSA 中等过暴露风险',
    cls: 'border-amber-300 bg-amber-50 text-amber-700 dark:border-amber-800 dark:bg-amber-950/50 dark:text-amber-300',
  },
  no: {
    label: 'EFSA 无过暴露风险',
    cls: 'border-emerald-300 bg-emerald-50 text-emerald-700 dark:border-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-300',
  },
}

export function AuthorityKnowledgeBasePanel({
  rules,
  summary,
  initialSubTab,
  initialKeyword,
}: AuthorityKnowledgeBasePanelProps) {
  const [subTab, setSubTab] = useState<KnowledgeSubTab>(() => normalizeSubTab(initialSubTab))

  // Sub-tab 1: Cross-hazard rules filters
  const [ruleSearch, setRuleSearch] = useState(() =>
    normalizeSubTab(initialSubTab) === 'cross' && initialKeyword ? initialKeyword : '',
  )
  const [ruleCategory, setRuleCategory] = useState('')

  // Sub-tab 2: Single-ingredient natural toxins, pathogens & GB 7718 allergen guides
  const [guidePage, setGuidePage] = useState(1)
  const [guideKeyword, setGuideKeyword] = useState(() =>
    normalizeSubTab(initialSubTab) === 'guides' && initialKeyword ? initialKeyword : '',
  )
  const [guideCategory, setGuideCategory] = useState('')
  const [guideSeverity, setGuideSeverity] = useState('')
  const [guides, setGuides] = useState<FoodHazardControlGuide[]>([])
  const [guideTotal, setGuideTotal] = useState(0)
  const [guideLoading, setGuideLoading] = useState(false)

  // Sub-tab 3: Additives state
  const [addPage, setAddPage] = useState(1)
  const [addKeyword, setAddKeyword] = useState(() =>
    normalizeSubTab(initialSubTab) === 'additives' && initialKeyword ? initialKeyword : '',
  )
  const [addRiskLevel, setAddRiskLevel] = useState('')
  const [addOverexposure, setAddOverexposure] = useState('')
  const [additives, setAdditives] = useState<FoodAdditiveStandard[]>([])
  const [addTotal, setAddTotal] = useState(0)
  const [addLoading, setAddLoading] = useState(false)

  // Sub-tab 4: Drug-food conflicts state
  const [drugPage, setDrugPage] = useState(1)
  const [drugKeyword, setDrugKeyword] = useState(() =>
    normalizeSubTab(initialSubTab) === 'drugs' && initialKeyword ? initialKeyword : '',
  )
  const [drugSeverity, setDrugSeverity] = useState('')
  const [drugConflicts, setDrugConflicts] = useState<DrugFoodConflict[]>([])
  const [drugTotal, setDrugTotal] = useState(0)
  const [drugLoading, setDrugLoading] = useState(false)

  useEffect(() => {
    if (!initialSubTab && !initialKeyword) return
    const next = normalizeSubTab(initialSubTab)
    setSubTab(next)
    if (initialKeyword) {
      if (next === 'cross') setRuleSearch(initialKeyword)
      else if (next === 'guides') {
        setGuideKeyword(initialKeyword)
        setGuidePage(1)
      } else if (next === 'additives') {
        setAddKeyword(initialKeyword)
        setAddPage(1)
      } else if (next === 'drugs') {
        setDrugKeyword(initialKeyword)
        setDrugPage(1)
      }
    }
  }, [initialSubTab, initialKeyword])

  const filteredRules = useMemo(() => {
    const kw = ruleSearch.trim().toLowerCase()
    return rules.filter((r) => {
      if (ruleCategory && (r.ruleCategory || '') !== ruleCategory) return false
      if (!kw) return true
      const hay = [
        r.ruleName,
        r.ingredientAName,
        r.ingredientBName,
        r.toxicologyMechanism,
        r.sourceStandard,
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase()
      return hay.includes(kw)
    })
  }, [rules, ruleSearch, ruleCategory])

  useEffect(() => {
    if (subTab !== 'guides') return
    let cancelled = false
    const timer = window.setTimeout(() => {
      setGuideLoading(true)
      crossHazardApi
        .pageHazardGuides({
          page: guidePage,
          size: 12,
          keyword: guideKeyword.trim() || undefined,
          hazardCategory: guideCategory || undefined,
          severity: guideSeverity || undefined,
        })
        .then((res) => {
          if (cancelled) return
          setGuides(res.records || [])
          setGuideTotal(res.total || 0)
        })
        .catch(() => {})
        .finally(() => {
          if (!cancelled) setGuideLoading(false)
        })
    }, guideKeyword.trim() ? 220 : 0)
    return () => {
      cancelled = true
      window.clearTimeout(timer)
    }
  }, [subTab, guidePage, guideKeyword, guideCategory, guideSeverity])

  useEffect(() => {
    if (subTab !== 'additives') return
    let cancelled = false
    const timer = window.setTimeout(() => {
      setAddLoading(true)
      crossHazardApi
        .pageAdditives({
          page: addPage,
          size: 12,
          keyword: addKeyword.trim() || undefined,
          riskLevel: addRiskLevel || undefined,
          efsaOverexposure: addOverexposure || undefined,
        })
        .then((res) => {
          if (cancelled) return
          setAdditives(res.records || [])
          setAddTotal(res.total || 0)
        })
        .catch(() => {})
        .finally(() => {
          if (!cancelled) setAddLoading(false)
        })
    }, addKeyword.trim() ? 220 : 0)
    return () => {
      cancelled = true
      window.clearTimeout(timer)
    }
  }, [subTab, addPage, addKeyword, addRiskLevel, addOverexposure])

  useEffect(() => {
    if (subTab !== 'drugs') return
    let cancelled = false
    const timer = window.setTimeout(() => {
      setDrugLoading(true)
      crossHazardApi
        .pageDrugConflicts({
          page: drugPage,
          size: 12,
          keyword: drugKeyword.trim() || undefined,
          severity: drugSeverity || undefined,
        })
        .then((res) => {
          if (cancelled) return
          setDrugConflicts(res.records || [])
          setDrugTotal(res.total || 0)
        })
        .catch(() => {})
        .finally(() => {
          if (!cancelled) setDrugLoading(false)
        })
    }, drugKeyword.trim() ? 220 : 0)
    return () => {
      cancelled = true
      window.clearTimeout(timer)
    }
  }, [subTab, drugPage, drugKeyword, drugSeverity])

  return (
    <div className="space-y-4">
      {/* Authoritative Data Source Summary Strip */}
      <Card>
        <CardHeader className="pb-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <CardTitle className="flex items-center gap-2 text-base">
                <Database className="h-4 w-4 text-primary" />
                多维权威食安毒理与法规知识库
              </CardTitle>
              <CardDescription className="mt-1">
                数据全部来源于国内外公开权威法规与毒理数据库，支持交叉排查、高危食材与致病菌防控、国标限量检索及临床药食禁忌查询
              </CardDescription>
            </div>
            <div className="flex flex-wrap gap-2 text-xs">
              <Badge variant="outline" className="gap-1">
                交叉法规 {summary?.crossRuleCount ?? rules.length} 条
              </Badge>
              <Badge variant="outline" className="gap-1">
                高危防控指南 {summary?.hazardGuideCount ?? 0} 条
              </Badge>
              <Badge variant="outline" className="gap-1">
                国标/EFSA 添加剂 {summary?.additiveCount ?? 0} 种
              </Badge>
              <Badge variant="outline" className="gap-1">
                EFSA ADI 毒理值 {summary?.efsaAdiCount ?? 0} 项
              </Badge>
              <Badge variant="outline" className="gap-1">
                NMPA 药食冲突 {summary?.drugConflictCount ?? 0} 条
              </Badge>
            </div>
          </div>
          {summary?.sources && summary.sources.length > 0 && (
            <div className="mt-2.5 flex flex-wrap items-center gap-1.5 text-[11px] text-muted-foreground">
              <ShieldCheck className="h-3.5 w-3.5 text-emerald-500" />
              <span>权威数据源：</span>
              {summary.sources.map((src) => (
                <span
                  key={src}
                  className="rounded-md border border-border bg-muted/40 px-2 py-0.5 text-[11px] text-foreground/85"
                >
                  {src}
                </span>
              ))}
            </div>
          )}
        </CardHeader>

        <CardContent className="space-y-4 pt-0">
          {/* Sub-tab Pill Switcher */}
          <div className="flex flex-wrap gap-2 border-b border-border pb-3">
            <button
              type="button"
              onClick={() => setSubTab('cross')}
              className={cn(
                'inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-medium transition',
                subTab === 'cross'
                  ? 'bg-primary text-primary-foreground shadow-sm'
                  : 'border border-border bg-background text-muted-foreground hover:border-primary/45 hover:bg-muted/70 hover:text-foreground dark:hover:bg-white/[0.07] dark:hover:text-emerald-200',
              )}
            >
              <BookOpen className="h-3.5 w-3.5" />
              成分交叉毒理与法规规则 ({summary?.crossRuleCount ?? rules.length})
            </button>
            <button
              type="button"
              onClick={() => setSubTab('guides')}
              className={cn(
                'inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-medium transition',
                subTab === 'guides'
                  ? 'bg-primary text-primary-foreground shadow-sm'
                  : 'border border-border bg-background text-muted-foreground hover:border-primary/45 hover:bg-muted/70 hover:text-foreground dark:hover:bg-white/[0.07] dark:hover:text-emerald-200',
              )}
            >
              <ShieldAlert className="h-3.5 w-3.5" />
              高危食材与致病菌防控库 ({summary?.hazardGuideCount ?? 0})
            </button>
            <button
              type="button"
              onClick={() => setSubTab('additives')}
              className={cn(
                'inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-medium transition',
                subTab === 'additives'
                  ? 'bg-primary text-primary-foreground shadow-sm'
                  : 'border border-border bg-background text-muted-foreground hover:border-primary/45 hover:bg-muted/70 hover:text-foreground dark:hover:bg-white/[0.07] dark:hover:text-emerald-200',
              )}
            >
              <FlaskConical className="h-3.5 w-3.5" />
              GB 2760 &amp; EFSA 添加剂毒理限量库 ({summary?.additiveCount ?? 0})
            </button>
            <button
              type="button"
              onClick={() => setSubTab('drugs')}
              className={cn(
                'inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-medium transition',
                subTab === 'drugs'
                  ? 'bg-primary text-primary-foreground shadow-sm'
                  : 'border border-border bg-background text-muted-foreground hover:border-primary/45 hover:bg-muted/70 hover:text-foreground dark:hover:bg-white/[0.07] dark:hover:text-emerald-200',
              )}
            >
              <Pill className="h-3.5 w-3.5" />
              NMPA 临床药食相互作用库 ({summary?.drugConflictCount ?? 0})
            </button>
          </div>

          {/* Sub-tab 1: Cross-ingredient Toxicology & Regulatory Rules */}
          {subTab === 'cross' && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center gap-2.5">
                <SmartSearchInput
                  scope="rule"
                  compact
                  className="min-w-[220px] flex-1"
                  value={ruleSearch}
                  onChange={setRuleSearch}
                  placeholder="搜成分 / 俗称 / 拼音 / 标准号"
                />
                <Select
                  value={ruleCategory}
                  onChange={(e) => setRuleCategory(e.target.value)}
                  className="h-9 w-40 text-xs"
                >
                  <option value="">全部分类</option>
                  <option value="化学毒理">化学毒理</option>
                  <option value="国标叠加">国标叠加</option>
                  <option value="法规警示">法规警示</option>
                  <option value="膳食代谢">膳食代谢</option>
                </Select>
              </div>

              <div className="grid gap-3 md:grid-cols-2">
                {filteredRules.map((rule) => (
                  <div
                    key={rule.id}
                    className="flex flex-col justify-between rounded-2xl border border-border bg-background/60 p-4 text-xs"
                  >
                    <div>
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div className="space-y-1">
                          <div className="flex flex-wrap items-center gap-1.5">
                            {rule.ingredientAName && rule.ingredientBName && (
                              <span className="rounded-md bg-primary/10 px-2 py-0.5 text-[11px] font-semibold text-primary">
                                {rule.ingredientAName} × {rule.ingredientBName}
                              </span>
                            )}
                            {rule.ruleCategory && (
                              <Badge variant="outline" className="text-[10px]">
                                {rule.ruleCategory}
                              </Badge>
                            )}
                          </div>
                          <h4 className="text-sm font-semibold text-foreground">
                            {rule.ruleName}
                          </h4>
                        </div>
                        <RiskBadge level={rule.hazardLevel} />
                      </div>
                      <p className="mt-2 leading-relaxed text-muted-foreground">
                        {rule.toxicologyMechanism}
                      </p>
                      {rule.symptoms && (
                        <p className="mt-1.5 text-muted-foreground">
                          <span className="font-semibold text-foreground">风险表现：</span>
                          {rule.symptoms}
                        </p>
                      )}
                      {rule.preventiveMeasure && (
                        <p className="mt-1.5 text-[#14532D] dark:text-emerald-300">
                          <span className="font-semibold">防控建议：</span>
                          {rule.preventiveMeasure}
                        </p>
                      )}
                    </div>
                    {rule.sourceStandard && (
                      <div className="mt-3 border-t border-border/70 pt-2 text-[11px] text-muted-foreground">
                        <span className="font-medium text-foreground/80">权威出处：</span>
                        {rule.sourceStandard}
                      </div>
                    )}
                  </div>
                ))}
                {filteredRules.length === 0 && (
                  <div className="col-span-full py-10 text-center text-xs text-muted-foreground">
                    未检索到匹配的成分交叉毒理规则
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Sub-tab 2: Single-ingredient Natural Toxins, Foodborne Pathogens & GB 7718 Allergens */}
          {subTab === 'guides' && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center gap-2.5">
                <SmartSearchInput
                  scope="guide"
                  compact
                  className="min-w-[220px] flex-1"
                  value={guideKeyword}
                  onChange={(next) => {
                    setGuideKeyword(next)
                    setGuidePage(1)
                  }}
                  placeholder="搜食材 / 俗称 / 毒素 / 致病菌 / 拼音"
                />
                <Select
                  value={guideCategory}
                  onChange={(e) => {
                    setGuideCategory(e.target.value)
                    setGuidePage(1)
                  }}
                  className="h-9 w-44 text-xs"
                >
                  <option value="">全部分类</option>
                  <option value="天然毒素">天然毒素</option>
                  <option value="食源性致病菌">食源性致病菌</option>
                  <option value="生物胺与腐败">生物胺与腐败</option>
                  <option value="GB 7718 强制致敏原">GB 7718 强制致敏原</option>
                </Select>
                <Select
                  value={guideSeverity}
                  onChange={(e) => {
                    setGuideSeverity(e.target.value)
                    setGuidePage(1)
                  }}
                  className="h-9 w-40 text-xs"
                >
                  <option value="">全部防控等级</option>
                  <option value="CRITICAL">极危红线 (CRITICAL)</option>
                  <option value="HIGH">高危防控 (HIGH)</option>
                  <option value="MEDIUM">中度留意 (MEDIUM)</option>
                </Select>
              </div>

              {guideLoading ? (
                <div className="py-10 text-center text-xs text-muted-foreground">
                  正在加载高危食材与致病菌防控指南...
                </div>
              ) : (
                <div className="grid gap-3 md:grid-cols-2">
                  {guides.map((item) => (
                    <div
                      key={item.id}
                      className="flex flex-col justify-between rounded-2xl border border-border bg-background/60 p-4 text-xs"
                    >
                      <div className="space-y-2">
                        <div className="flex flex-wrap items-start justify-between gap-2">
                          <div className="space-y-1">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <Badge variant="outline" className="font-mono text-[10px]">
                                {item.hazardCode}
                              </Badge>
                              <Badge variant="outline" className="text-[10px]">
                                {item.hazardCategory}
                              </Badge>
                            </div>
                            <h4 className="text-sm font-semibold text-foreground">
                              {item.title}
                            </h4>
                          </div>
                          <RiskBadge
                            level={item.severity}
                            labelOverride={GUIDE_SEVERITY_LABEL[item.severity] || item.severity}
                          />
                        </div>

                        <div className="rounded-lg border border-rose-200/70 bg-rose-50/50 px-2.5 py-1.5 text-[11px] font-medium text-rose-900 dark:border-rose-900/70 dark:bg-rose-950/35 dark:text-rose-200">
                          风险因子：{item.riskAgent}
                        </div>

                        {item.triggerKeywords && (
                          <div className="flex flex-wrap items-center gap-1">
                            <span className="text-[11px] font-medium text-muted-foreground">
                              关联食材：
                            </span>
                            {item.triggerKeywords
                              .split(/[、,，]/)
                              .filter(Boolean)
                              .slice(0, 10)
                              .map((kw) => (
                                <span
                                  key={kw}
                                  className="rounded-md bg-muted px-1.5 py-0.5 text-[11px] text-foreground/90"
                                >
                                  {kw.trim()}
                                </span>
                              ))}
                          </div>
                        )}

                        <p className="leading-relaxed text-muted-foreground">
                          <span className="font-semibold text-foreground">触发条件：</span>
                          {item.triggerCondition}
                        </p>
                        <p className="leading-relaxed text-muted-foreground">
                          <span className="font-semibold text-foreground">风险表现：</span>
                          {item.clinicalSymptoms}
                        </p>
                        <div className="rounded-xl border border-emerald-500/25 bg-emerald-500/10 px-2.5 py-2 text-[#14532D] dark:text-emerald-300">
                          <span className="font-semibold">后厨关键控制点 (CCP)：</span>
                          {item.ccpControlMeasure}
                        </div>
                        {item.hiddenCarriers && (
                          <p className="flex items-start gap-1 text-[11px] text-amber-700 dark:text-amber-300">
                            <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                            <span>
                              <strong>隐性载体与易漏标食品：</strong>
                              {item.hiddenCarriers}
                            </span>
                          </p>
                        )}
                      </div>

                      <div className="mt-3 border-t border-border/70 pt-2 text-[10px] text-muted-foreground">
                        权威标准来源：{item.sourceStandard}
                      </div>
                    </div>
                  ))}
                  {guides.length === 0 && (
                    <div className="col-span-full py-10 text-center text-xs text-muted-foreground">
                      未检索到匹配的高危食材与致病菌防控记录
                    </div>
                  )}
                </div>
              )}

              <PaginationBar
                page={guidePage}
                pageSize={12}
                total={guideTotal}
                onPageChange={setGuidePage}
              />
            </div>
          )}

          {/* Sub-tab 3: GB 2760 + Open Food Facts + EFSA OpenFoodTox 3.0 Additives */}
          {subTab === 'additives' && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center gap-2.5">
                <SmartSearchInput
                  scope="additive"
                  compact
                  className="min-w-[220px] flex-1"
                  value={addKeyword}
                  onChange={(next) => {
                    setAddKeyword(next)
                    setAddPage(1)
                  }}
                  placeholder="搜添加剂 / 俗称(味精/防腐剂) / 拼音 / E编码"
                />
                <Select
                  value={addRiskLevel}
                  onChange={(e) => {
                    setAddRiskLevel(e.target.value)
                    setAddPage(1)
                  }}
                  className="h-9 w-40 text-xs"
                >
                  <option value="">全部 GB 2760 级别</option>
                  <option value="C">C级 · 高危/禁用</option>
                  <option value="B">B级 · 重点关注</option>
                  <option value="A">A级 · 常规合规</option>
                </Select>
                <Select
                  value={addOverexposure}
                  onChange={(e) => {
                    setAddOverexposure(e.target.value)
                    setAddPage(1)
                  }}
                  className="h-9 w-44 text-xs"
                >
                  <option value="">全部 EFSA 过暴露</option>
                  <option value="high">EFSA 高过暴露风险</option>
                  <option value="moderate">EFSA 中等过暴露</option>
                  <option value="no">EFSA 无过暴露风险</option>
                </Select>
              </div>

              {addLoading ? (
                <div className="py-10 text-center text-xs text-muted-foreground">
                  正在加载权威添加剂毒理标准数据...
                </div>
              ) : (
                <div className="grid gap-3 md:grid-cols-2">
                  {additives.map((item) => {
                    const rk = RISK_LEVEL_BADGE[item.riskLevel] || RISK_LEVEL_BADGE.A
                    const ov = OVEREXPOSURE_LABEL[item.efsaOverexposure]
                    return (
                      <div
                        key={item.id}
                        className="flex flex-col justify-between rounded-2xl border border-border bg-background/60 p-4 text-xs"
                      >
                        <div className="space-y-2">
                          <div className="flex flex-wrap items-start justify-between gap-2">
                            <div>
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span className="text-sm font-semibold text-foreground">
                                  {item.cnName}
                                </span>
                                {item.eNumber && (
                                  <span className="rounded bg-indigo-500/15 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-indigo-600 dark:text-indigo-300">
                                    {item.eNumber}
                                  </span>
                                )}
                              </div>
                              {item.enName && (
                                <div className="mt-0.5 text-[11px] text-muted-foreground">
                                  {item.enName}
                                </div>
                              )}
                            </div>
                            <span className={cn('rounded-full border px-2 py-0.5 text-[10px] font-semibold', rk.cls)}>
                              {rk.label}
                            </span>
                          </div>

                          <div className="flex flex-wrap gap-1.5 text-[11px]">
                            <span className="rounded-md bg-muted px-2 py-0.5 text-foreground/85">
                              功能：{item.functionalClass}
                            </span>
                            {item.cnsCode && (
                              <span className="rounded-md border border-border px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground">
                                CNS {item.cnsCode}
                              </span>
                            )}
                            {item.casNumber && (
                              <span className="rounded-md border border-border px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground">
                                CAS {item.casNumber}
                              </span>
                            )}
                            {ov && (
                              <span className={cn('rounded-md border px-2 py-0.5 text-[10px] font-medium', ov.cls)}>
                                {ov.label}
                              </span>
                            )}
                          </div>

                          {item.efsaAdi && (
                            <div className="rounded-lg border border-indigo-200/70 bg-indigo-50/60 px-2.5 py-1.5 text-[11px] font-medium text-indigo-900 dark:border-indigo-900 dark:bg-indigo-950/40 dark:text-indigo-200">
                              EFSA OpenFoodTox 毒理基准：{item.efsaAdi}
                            </div>
                          )}

                          {item.gb2760MaxSummary && (
                            <p className="leading-relaxed text-muted-foreground">
                              <span className="font-semibold text-foreground">
                                GB 2760-2024 适用限量
                                {item.gb2760ScopeCount > 0 ? `（共 ${item.gb2760ScopeCount} 类食品）` : ''}：
                              </span>
                              {item.gb2760MaxSummary}
                            </p>
                          )}

                          {item.healthWarnings && (
                            <p className="flex items-center gap-1 text-amber-700 dark:text-amber-300">
                              <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                              <span>重点警示人群：{item.healthWarnings}</span>
                            </p>
                          )}
                        </div>

                        <div className="mt-3 border-t border-border/70 pt-2 text-[10px] text-muted-foreground">
                          数据融合来源：{item.dataSources}
                        </div>
                      </div>
                    )
                  })}
                  {additives.length === 0 && (
                    <div className="col-span-full py-10 text-center text-xs text-muted-foreground">
                      未找到符合条件的添加剂标准记录
                    </div>
                  )}
                </div>
              )}

              <PaginationBar
                page={addPage}
                pageSize={12}
                total={addTotal}
                onPageChange={setAddPage}
              />
            </div>
          )}

          {/* Sub-tab 3: NMPA Clinical Drug-Food Conflicts */}
          {subTab === 'drugs' && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center gap-2.5">
                <SmartSearchInput
                  scope="drug"
                  compact
                  className="min-w-[220px] flex-1"
                  value={drugKeyword}
                  onChange={(next) => {
                    setDrugKeyword(next)
                    setDrugPage(1)
                  }}
                  placeholder="搜药品名 / 食物俗称 / 拼音 (如 hfl / 西柚)"
                />
                <Select
                  value={drugSeverity}
                  onChange={(e) => {
                    setDrugSeverity(e.target.value)
                    setDrugPage(1)
                  }}
                  className="h-9 w-40 text-xs"
                >
                  <option value="">全部风险等级</option>
                  <option value="HIGH">高危冲突 (HIGH)</option>
                  <option value="MEDIUM">中度关注 (MEDIUM)</option>
                  <option value="LOW">轻度提示 (LOW)</option>
                </Select>
              </div>

              {drugLoading ? (
                <div className="py-10 text-center text-xs text-muted-foreground">
                  正在加载 NMPA 临床药食冲突数据...
                </div>
              ) : (
                <div className="grid gap-3 md:grid-cols-2">
                  {drugConflicts.map((item) => (
                    <div
                      key={item.id}
                      className="flex flex-col justify-between rounded-2xl border border-border bg-background/60 p-4 text-xs"
                    >
                      <div className="space-y-2">
                        <div className="flex items-start justify-between gap-2">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="text-sm font-semibold text-foreground">
                              {item.drugName}
                            </span>
                            {item.drugCategory && (
                              <Badge variant="outline" className="text-[10px]">
                                {item.drugCategory}
                              </Badge>
                            )}
                            <Badge variant="outline" className="font-mono text-[10px]">
                              {item.conflictCode}
                            </Badge>
                            <Badge variant="ai" className="text-[10px]">
                              {item.mechanism}
                            </Badge>
                          </div>
                          <RiskBadge
                            level={item.severity}
                            labelOverride={DRUG_SEVERITY_LABEL[item.severity] || item.severity}
                          />
                        </div>

                        <div className="flex flex-wrap items-center gap-1">
                          <span className="text-[11px] font-medium text-muted-foreground">
                            关联食物：
                          </span>
                          {item.foodKeywords.split('、').map((kw) => (
                            <span
                              key={kw}
                              className="rounded-md bg-muted px-1.5 py-0.5 text-[11px] text-foreground/90"
                            >
                              {kw}
                            </span>
                          ))}
                        </div>

                        <p className="leading-relaxed text-muted-foreground">
                          {item.description}
                        </p>
                        <p className="text-[#14532D] dark:text-emerald-300">
                          <span className="font-semibold">临床膳食建议：</span>
                          {item.recommendation}
                        </p>
                      </div>

                      <div className="mt-3 border-t border-border/70 pt-2 text-[10px] text-muted-foreground">
                        权威来源：{item.sourceReference}
                      </div>
                    </div>
                  ))}
                  {drugConflicts.length === 0 && (
                    <div className="col-span-full py-10 text-center text-xs text-muted-foreground">
                      未检索到匹配的药食相互作用记录
                    </div>
                  )}
                </div>
              )}

              <PaginationBar
                page={drugPage}
                pageSize={12}
                total={drugTotal}
                onPageChange={setDrugPage}
              />
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  )
}
