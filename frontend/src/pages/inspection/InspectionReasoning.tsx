import { ClipboardCheck, ScanSearch } from 'lucide-react'
import type { InspectionAdvice, MlPredictionResultVO } from '@/types/vo'
import { MODEL_GRADES } from './inspectionLabels'

const explanations: Record<string, string> = {
  LIMITED_EVIDENCE: '现场描述过于简略。请补充检查对象、观察结果和实测记录。',
  UNCERTAIN_TEXT: '描述含推测或待确认事项。请核对原始记录，区分已观察到的事实和推测。',
  TRUNCATED_TEXT: '输入超出 FT 文本窗口。请通读全文，特别核实末尾的补充和否定说明。',
  MODEL_DISAGREEMENT: '两个模型给出的首选等级不同。请优先核对支持较高等级的原始证据。',
  BRANCH_HIGH_TAIL: '两个模型首选一致，但有模型给高危档的概率达到复核线。请核对可能遗漏的高危证据。',
  COMPOUND_EVIDENCE: '原文同时出现多类风险线索。请分项核对现场事实和否定说明。',
  CN_DIRECT_EVIDENCE: '模型初判偏低，现场描述仍有具体风险线索。请对照原文核实对象、时间和整改情况，置信度不代表现场安全。',
  CN_SEMANTIC_EVIDENCE: '中文模型发现需核查的线索。请对照原文核实，尤其注意并列对象、否定和整改状态。',
  CN_GRADE_CORRECTION: '中文分级模型和初判有分歧，暂列中风险。请确认问题是否仍然存在，再决定如何处理。',
  CN_EXPOSURE_REVIEW: '请核实当前是否仍有风险。不同批次、地点或时间的记录需分别判断。',
  RESTRICTED_EVIDENCE: '原文涉及禁用物质。请核对原始记录、物质名称与检测依据。',
  CLOSE_GRADES: '前两档概率接近。请对照两个候选等级核实关键事实。',
  SAFETY_ADJUSTMENT: '风险保护规则调整了模型分布。请核对原文中的风险线索及否定表述。',
  CALIBRATION_UNAVAILABLE: '当前模型没有匹配的校准参数。请人工核实原始判断。',
  BRANCH_UNAVAILABLE: '缺少完整的模型对照信息。请结合原始记录核查。',
  ADVICE_UNAVAILABLE: '本次模型依据缺失或不一致。请核对原始记录。',
  LOW_CALIBRATED_CONFIDENCE: '校准后的置信度低于复核线',
  RULE_FALLBACK: '本地规则估分需人工核验', NO_CONFIDENCE: '缺少有效置信度',
  INVALID_CONFIDENCE: '置信度超出有效范围', LOW_CONFIDENCE: '置信度低于建档阈值',
  MULTIPLE_GRADES: '有多个候选风险等级', HIGH_ENTROPY: '预测不确定性达到阈值',
  HIGH_RISK_TAIL: '高危概率达到复核阈值', TEXT_REVIEW: '现场描述需要核实',
  NUT_DECLARATION: '树坚果声明不明确', INCOMPLETE_RECIPE: '配方信息不完整',
  PREVIEW_REVIEW: '预评估要求复核', PREVIEW_FALLBACK: '预评估使用了本地规则',
  LEVEL_CHANGED: '重新评估后等级变化', SCORE_CHANGED: '重新评估后风险分变化',
  ENGINE_REVIEW: '推理引擎要求人工核验',
}

type Props = {
  required?: boolean | null
  advice?: InspectionAdvice | null
  reasons?: string[] | null
  floor?: number | null
  confidence?: number | null
  candidates?: string[] | null
  entropy?: number | null
  thresholds?: Record<string, number> | null
  probabilities?: Record<string, number> | null
  fallback?: boolean | null
  archived?: boolean
  level?: string | null
  mode?: 'inspection' | 'food' | 'ocr'
}

const pct = (x?: number | null) => x == null ? '未记录' : Number((x * 100).toFixed(2)) + '%'
const grade = (key?: string | null) => key && Object.hasOwn(MODEL_GRADES, key) ? MODEL_GRADES[key] : '未记录'
const topicLabels: Record<string, string> = {
  TEMPERATURE: '温控', CONTAMINATION: '污染', PESTS: '虫鼠痕迹', SANITATION: '清洁消毒',
  SOURCE: '原料来源', CHEMICAL: '化学品', PROHIBITED: '禁用物质',
  CN_EXPIRED_FOOD: '食品保质期与在用状态', CN_RAW_READY: '生熟食品或用具是否分开',
  CN_TABLEWARE: '餐具清洗消毒与残留物', CN_EXPOSURE: '食品遮盖与周边污染源',
  CN_STORAGE: '开封状态、标签要求与实际贮存条件',
  CN_CONTACT: '原料与鞋底、非食品容器或手部的直接接触',
  CN_PROTECTION: '存放时的食品容器、密封与防护措施',
  CN_SOURCE: '食品来源、包装标签及查验凭据',
  CN_SPOILAGE: '食品霉变、腐烂或变质迹象',
  CN_CREDENTIAL: '从业人员健康证明及有效期',
  CN_FACILITY: '加工环境、设备运行与防虫防鼠设施',
  CN_MATERIAL: '原料的实际成分、用途及是否重复供餐',
}

const correctionLabels: Record<string, string> = {
  DATE: '食品效期', CONTACT: '食品接触与容器材质', SEPARATION: '生熟隔离', SPOILAGE: '腐败变质',
  PESTS: '虫鼠活动', HYGIENE: '待用餐具卫生', REUSE: '原料用途与重复供餐', MATERIAL: '原料成分、替代与用途',
}

const states = [
  ['active', '优先核实当前异常'],
  ['contained', '有处置描述，待核实范围和凭据'],
  ['denied', '原文否定或未观察到'],
  ['unresolved', '时间、去向或证据待确认'],
] as const

function ExposureSummary({ scope }: { scope: NonNullable<NonNullable<InspectionAdvice['chinese']>['exposure']> }) {
  const reuse = states.some(([key]) => scope[key]?.includes('REUSE'))
  return <div className="space-y-1 rounded-lg bg-background/60 p-2">
    {states.map(([key, label]) => scope[key]?.length ? <p key={key}>
      <strong>{label}</strong>　{scope[key].map(t => Object.hasOwn(correctionLabels, t)
        ? correctionLabels[t] : '其他线索').join('、')}
    </p> : null)}
    {reuse && <p>核对回收物来源、交接记录和最终用途，区分交给废弃物处理单位与重新供餐。</p>}
    {!scope.active?.length && <p>模型分级保留供核查，以上描述不能单独证明风险仍在或已经消除。</p>}
  </div>
}

function explain(code: string, p: Props) {
  const text = Object.hasOwn(explanations, code) ? explanations[code] : '其他原因，请核对原单'
  if (code === 'MULTIPLE_GRADES' && p.candidates?.length) return text + ' · ' + p.candidates.map(grade).join('、')
  if (code === 'LOW_CONFIDENCE' && p.confidence != null && p.floor != null)
    return text + ' · ' + pct(p.confidence) + ' < ' + pct(p.floor)
  if (code === 'LOW_CALIBRATED_CONFIDENCE' && p.advice?.calibratedConfidence != null && p.floor != null)
    return text + ' · ' + pct(p.advice.calibratedConfidence) + ' < ' + pct(p.floor)
  if (code === 'HIGH_ENTROPY' && p.entropy != null && p.thresholds?.entropy != null)
    return text + ' · ' + p.entropy + ' ≥ ' + p.thresholds.entropy
  if (code === 'HIGH_RISK_TAIL' && p.probabilities?.HIGH_HAZARD != null && p.thresholds?.highRiskTail != null)
    return text + ' · ' + pct(p.probabilities.HIGH_HAZARD) + ' ≥ ' + pct(p.thresholds.highRiskTail)
  return text
}

export function PredictionReasoning({ prediction, mode, floor }: {
  prediction: MlPredictionResultVO
  mode: 'inspection' | 'food' | 'ocr'
  floor?: number | null
}) {
  const line = prediction.reviewConfidenceFloor ?? floor
  const low = prediction.confidence != null && line != null && prediction.confidence < line
  const reasons = [...(prediction.reviewReasons || [])]
  if (low) reasons.push('LOW_CONFIDENCE')
  return <InspectionReasoning required={prediction.needsHumanReview || low} mode={mode} level={prediction.predictedLevel}
    advice={prediction.reviewAdvice} reasons={reasons} confidence={prediction.confidence} floor={line}
    candidates={prediction.predictionSet} entropy={prediction.uncertaintyEntropy}
    thresholds={prediction.reviewThresholds} probabilities={prediction.classProbabilities}
    fallback={prediction.modelArchitecture?.includes('Fallback')} />
}

export function InspectionReasoning(p: Props) {
  const { required, advice: a, reasons, archived } = p
  if (!required && !a) return null
  const Icon = required ? ClipboardCheck : ScanSearch
  return <section role={archived ? undefined : 'status'} className={'mt-2 min-w-0 space-y-3 rounded-xl border p-3 text-xs leading-relaxed ' +
    (required ? 'border-amber-500/30 bg-amber-500/5' : 'border-border bg-muted/20')}>
    <h4 className={'flex items-center gap-1.5 text-sm font-semibold ' + (required ? 'text-amber-800 dark:text-amber-200' : '')}>
      <Icon size={16} />{required ? '触发人工复核的原因' : '模型判断依据'}
    </h4>
    {a?.chinese?.exposure && <ExposureSummary scope={a.chinese.exposure} />}
    {required && (reasons?.length ? <ul className="list-disc space-y-1 pl-4">
      {[...new Set(reasons)].map(code => <li key={code}>{explain(code, p)}</li>)}
    </ul> : <p>{p.fallback ? '本地规则估分需人工核验。' : '未留存具体触发原因，请结合原始记录核查。'}</p>)}
    {a && <>
      {a.chinese && <p>中文现场描述 · 问题线索 {pct(a.chinese.problem)} · 优先核查 {pct(a.chinese.priority)}
        {a.chinese.originalChinese && ' · 采用中文原文，省略英文关键词'}。两项估计仅供分流，不代表食品安全概率。</p>}
      {!a.chinese?.exposure && a.chinese?.context === 'NEGATION' && <p>原文有否定表述。请核对哪些现象未发现、哪些问题仍存在。</p>}
      {!a.chinese?.exposure && a.chinese?.context === 'DISPOSITION' && <p>原文涉及处置或使用状态。请核对处理范围、时间和复查凭据，系统不会自动销案。</p>}
      {!a.chinese?.exposure && a.chinese?.context === 'MIXED' && <p>原文同时有否定或处置说明和异常线索。请逐项核对涉及的对象和当前状态。</p>}
      {a.chinese?.correction && <p>待核对的现场事实　{a.chinese.correction.topics.map(t =>
        Object.hasOwn(correctionLabels, t) ? correctionLabels[t] : '其他线索').join('、')}。下方保留调整前的投票，最终等级由人工核实。</p>}
      {a.adjusted && !a.chinese?.correction && <p>下方展示调整前的模型输出。{a.calibrationId === 'food-ensemble-v1'
        ? '系统综合配方与储存等风险后' : '风险保护规则介入后'}，本次评估为<strong>{grade(p.level)}</strong>。</p>}
      <dl className="grid grid-cols-2 gap-2 tabular-nums">
        {([['FT', a.ftLevel, a.ftConfidence], ['XGBoost', a.treeLevel, a.treeConfidence]] as const)
          .map(([name, level, score]) => <div key={name} className="rounded-lg bg-background/75 p-2.5">
            <dt className="text-muted-foreground">{name}</dt>
            <dd className="mt-0.5 flex flex-wrap items-baseline justify-between gap-x-2 font-medium">
              {grade(level)}{score != null && <span>{pct(score)}</span>}
            </dd>
          </div>)}
      </dl>
      {a.highRisk && (reasons?.some(code => ['BRANCH_HIGH_TAIL', 'COMPOUND_EVIDENCE', 'RESTRICTED_EVIDENCE', 'CN_DIRECT_EVIDENCE'].includes(code))) &&
        <div className="space-y-1 rounded-lg bg-background/70 p-2.5 tabular-nums">
          <p className="font-medium">高危档概率　FT {pct(a.highRisk.ftHigh)} · XGBoost {pct(a.highRisk.treeHigh)}</p>
          <p className="text-muted-foreground">单模型复核线 {pct(a.highRisk.floor)}。高危档概率与上方首选等级置信度分别计算。</p>
          {a.highRisk.topics.length > 0 && <p>原文待核对　{a.highRisk.topics.map(t =>
            Object.hasOwn(topicLabels, t) ? topicLabels[t] : '其他线索').join('、')}</p>}
        </div>}
      {a.ensembleLevel && <div className="space-y-1 tabular-nums">
        <p>融合首选 {grade(a.ensembleLevel)} · {pct(a.ensembleConfidence)}
          {a.calibratedConfidence != null && <strong>　校准参考 {pct(a.calibratedConfidence)}</strong>}</p>
        {a.margin != null && <p className="text-muted-foreground">前两档相差 {Number((a.margin * 100).toFixed(2))} 个百分点
          {a.marginFloor != null && ' · 低于 ' + Number((a.marginFloor * 100).toFixed(2)) + ' 个百分点需核验'}</p>}
        {a.calibrationId === 'food-ensemble-v1' ?
          <p className="text-muted-foreground">配方模型已做温度校准 · T = {a.temperature}。请以原始配料与实际储存条件为准。</p> :
          a.adjusted ? <p>调整结果不适用历史校准。</p> :
          a.calibratedConfidence != null && <p className="text-muted-foreground">纽约历史巡检校准 · T = {a.temperature}
            {p.floor != null && ' · 复核线 ' + pct(p.floor)}。置信度表示对等级的支持程度，不能作为食品安全保证。</p>}
      </div>}
    </>}
    {required && !archived && <p className="border-t border-amber-500/20 pt-2 font-medium">
      {p.mode === 'ocr' ? '请人工核对包装原文，尤其是配料、过敏原和共线生产说明。' :
        p.mode === 'food' ? '请核对配方、实际用量和储存记录，再由人工定级。' :
          '请先核对现场记录。提交后进入人工复核队列，核验前不扣分、不发通告。'}
    </p>}
  </section>
}
