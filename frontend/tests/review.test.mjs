import test, { before, after } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'vite'
import { JSDOM } from 'jsdom'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

let server, filters, review, reports
before(async () => {
  server = await createServer({
    server: { middlewareMode: true, watch: null, hmr: false },
    appType: 'custom', optimizeDeps: { noDiscovery: true, include: [] },
  })
  const load = name => server.ssrLoadModule('/src/pages/inspection/' + name + '.ts')
  filters = await load('reviewFilters')
  review = await load('reviewModel')
  reports = await load('redactedReport')
})
after(async () => { await server?.close() })

test('复核队列兼容旧分页，拒绝丢行、重复工单和缺少编号的记录', async t => {
  const { request } = await server.ssrLoadModule('/src/api/client.ts')
  const { aiGovernanceApi: api } = await server.ssrLoadModule('/src/api/aiGovernance.ts')
  const page = { total: 1, current: 1, size: 10, records: [{ inspectionId: 42 }] }
  const get = t.mock.method(request, 'get', async () => page)
  assert.deepEqual(await api.getReviewQueuePage(), { ...page, page: 1, pages: 1 })
  for (const bad of [{ records: [] }, { records: [null] }, { records: [{}] }, { pages: 0 },
    { total: 2, records: [...page.records, ...page.records] }]) {
    get.mock.mockImplementation(async () => ({ ...page, ...bad }))
    await assert.rejects(api.getReviewQueuePage(), /复核队列不完整/)
  }
  get.mock.mockImplementation(async () => ({ total: 0, page: 1, size: 10, pages: 0, records: [] }))
  assert.equal((await api.getReviewQueuePage()).total, 0)
})

test('复核反馈区分有效空集、完整回放与缺失或冲突的计数', async t => {
  const { request } = await server.ssrLoadModule('/src/api/client.ts')
  const { aiGovernanceApi: api } = await server.ssrLoadModule('/src/api/aiGovernance.ts')
  const empty = { scanned: 0, duplicates: 0, excluded: 0, exclusions: {}, limited: false, groups: [] }
  const get = t.mock.method(request, 'get', async () => empty)
  assert.deepEqual(await api.getReviewLearning(), empty)
  const group = { version: 'sha256:' + 'a'.repeat(64), usable: 37, raisedToHigh: 7, alreadyFlagged: 2,
    unflagged: 35, missed: 5, status: 'READY_FOR_REVIEW', candidate: .25,
    training: { samples: 20, misses: 3, alerts: 3, captured: 3 },
    validation: { samples: 10, misses: 2, alerts: 2, captured: 2 } }
  const report = { ...empty, scanned: 40, duplicates: 1, excluded: 2, exclusions: { NO_NOTE: 2 }, groups: [group] }
  get.mock.mockImplementation(async () => report)
  assert.deepEqual(await api.getReviewLearning(), report)
  for (const bad of [{ scanned: 39 }, { exclusions: {} }, { groups: [] },
    { scanned: 77, groups: [group, group] }, { groups: [{ ...group, validation: null }] },
    { groups: [{ ...group, validation: { ...group.validation, captured: 3 } }] }]) {
    get.mock.mockImplementation(async () => ({ ...report, ...bad }))
    await assert.rejects(api.getReviewLearning(), /复核反馈统计不完整/)
  }
})

test('复核解释区分模型分歧、保护规则和历史证据，不向标签用户承诺派单', async () => {
  const { PredictionReasoning, InspectionReasoning } = await server.ssrLoadModule('/src/pages/inspection/InspectionReasoning.tsx')
  const text = (component, props) =>
    new JSDOM(renderToStaticMarkup(createElement(component, props))).window.document.body.textContent
  const prediction = {predictedLevel:'LOW_RISK',needsHumanReview:true,confidence:.81,reviewConfidenceFloor:.78,
    reviewReasons:['MODEL_DISAGREEMENT','TRUNCATED_TEXT','MODEL_DISAGREEMENT'],
    reviewAdvice:{ftLevel:'HIGH_HAZARD',ftConfidence:.91, treeLevel:'LOW_RISK',treeConfidence:.92,
      ensembleLevel:'LOW_RISK',ensembleConfidence:.81, calibratedConfidence:.86,temperature:.844388}}
  const preview = text(PredictionReasoning,{prediction,mode:'inspection'})
  assert.equal(preview.match(/首选等级不同/g).length,1)
  for (const value of ['高危警报','低度关注','校准参考 86%','超出 FT 文本窗口','核验前不扣分']) assert.ok(preview.includes(value))
  const archive = text(InspectionReasoning,{required:true,archived:true,reasons:['UNKNOWN']})
  assert.match(archive,/请核对原单/)
  assert.doesNotMatch(archive,/提交后|校准参考|XGBoost/)
  const food = {...prediction, predictedLevel:'HIGH_HAZARD',reviewAdvice:{
    ...prediction.reviewAdvice,adjusted:true,calibratedConfidence:null,calibrationId:'food-ensemble-v1',temperature:.8071}}
  const label = text(PredictionReasoning,{prediction:food,mode:'ocr'})
  assert.match(label,/调整前/)
  assert.match(label,/请人工核对包装原文/)
  assert.doesNotMatch(label,/纽约|提交后|校准参考/)
  const plain = {prediction:{needsHumanReview:false,confidence:.67},mode:'food',floor:.78}
  assert.match(text(PredictionReasoning,plain),/67% < 78%/)
})

test('同向判低提示显示分支高危档概率与原文核查项，脱离阈值的历史单不补造数值', async () => {
  const { InspectionReasoning } = await server.ssrLoadModule('/src/pages/inspection/InspectionReasoning.tsx')
  const text = props => new JSDOM(renderToStaticMarkup(createElement(InspectionReasoning, props))).window.document.body.textContent
  const prior = {archived:true,required:true,reasons:['BRANCH_HIGH_TAIL','COMPOUND_EVIDENCE']}
  const advice = {ftLevel:'LOW_RISK',ftConfidence:.66,treeLevel:'LOW_RISK',treeConfidence:.94,
    highRisk:{ftHigh:.31, treeHigh:.03, floor:.22,topics:['PESTS','TEMPERATURE']}}
  const html = text({...prior,advice})
  for (const term of ['首选一致','FT 31%','XGBoost 3%','复核线 22%','虫鼠痕迹、温控']) assert.ok(html.includes(term))
  const direct = text({required:true, reasons:['CN_DIRECT_EVIDENCE'],advice:{...advice,
    highRisk:{ftHigh:.01,treeHigh:.01,floor:.22,topics:['CN_RAW_READY','CN_EXPIRED_FOOD','CN_EXPOSURE','CN_TABLEWARE','CN_STORAGE',
      'CN_CONTACT','CN_PROTECTION','CN_SOURCE','CN_SPOILAGE','CN_MATERIAL']}}})
  assert.match(direct,/重复供餐/)
  for (const term of ['置信度不代表现场安全','生熟食品','食品保质期','食品遮盖','餐具清洗','实际贮存条件',
    '直接接触','密封与防护','包装标签','变质迹象']) assert.ok(direct.includes(term))
  assert.doesNotMatch(direct,/其他线索|同时出现多类风险线索|CN_/)
  const native = text({required:true, reasons:['CN_SEMANTIC_EVIDENCE'], advice:{...advice,
    chinese:{version:'cn-evidence-v1',digest:'a'.repeat(64),problem:.93,priority:.41,originalChinese:false}}})
  for (const label of ['中文模型','问题线索 93%','优先核查 41%','不代表食品安全概率']) assert.ok(native.includes(label))
  assert.doesNotMatch(native,/CN_SEMANTIC|aaaaaa|省略英文关键词/)
  const corrected = text({required:true, reasons:['CN_GRADE_CORRECTION'],level:'MEDIUM_RISK',advice:{...advice,
    adjusted:true,chinese:{problem:.93,priority:.41,originalChinese:false,context:'MIXED',
      correction:{digest:'b'.repeat(64),support:.96,topics:['CONTACT','DATE']}}}})
  for (const label of ['暂列中风险','食品接触与容器材质','食品效期','调整前的投票']) assert.ok(corrected.includes(label))
  assert.doesNotMatch(corrected,/CN_GRADE|bbbbbb|风险保护规则介入后/)
  assert.match(corrected,/当前状态/)
  const scope = exposure => text({required:true, reasons:['CN_EXPOSURE_REVIEW'], advice:{...advice,
    chinese:{problem:.86,priority:.41,context:'MIXED',exposure:{policy:'cn-exposure-v1',...exposure}}}})
  const mixed = scope({active:['REUSE'],denied:['DATE'],contained:['PESTS'],unresolved:['CONTACT']})
  for (const term of ['优先核实当前异常','原文否定','处置描述','去向或证据','重新供餐','食品效期','虫鼠活动','容器材质'])
    assert.ok(mixed.includes(term))
  assert.doesNotMatch(mixed,/CN_EXPOSURE|其他原因|cn-exposure|原文同时有/)
  const disposed = scope({contained:['REUSE']})
  assert.match(disposed,/模型分级保留供核查/)
  assert.doesNotMatch(disposed,/优先核实当前异常/)
  for (const [context,word] of [['NEGATION','否定表述'],['DISPOSITION','不会自动销案']])
    assert.ok(text({required:true,advice:{...advice,chinese:{problem:.1,priority:.08,context}}}).includes(word))
  assert.doesNotMatch(text(prior),/31%|22%|温控/)
})

test('复核学习区区分无样本、继续收集和候选验证，只显示聚合结果', async () => {
  const { LearningResult } = await server.ssrLoadModule('/src/pages/inspection/ReviewLearningPanel.tsx')
  const text = groups => new JSDOM(renderToStaticMarkup(createElement(LearningResult,
    {data:{scanned:31,excluded:1,exclusions:{OPINION_ONLY:1},duplicates:0,groups}}))).window.document.body.textContent
  const sample = {version:'sha256:'+'a'.repeat(64), status:'COLLECTING', usable:30, raisedToHigh:5,
    alreadyFlagged:0,unflagged:30,missed:5, training:{samples:20,misses:3},validation:{samples:10,misses:2}, note:'私密内容'}
  assert.match(text([]),/暂无可学习/)
  assert.match(text([]),/仅记录意见 · 1 单/)
  assert.match(text([sample]),/继续收集/)
  assert.doesNotMatch(text([sample]),/私密内容|候选线会提示|候选复核线/)
  const result = text([{...sample,status:'NOT_PASSED',candidate:.15,validation:{samples:10,misses:2,alerts:1,captured:0}}])
  for (const term of ['未通过分组验证','15%','仅回放','覆盖其中 0 单高危']) assert.ok(result.includes(term))
})

test('复核分区切换一次清空档口、关键字和页码，保留状态', () => {
  const { changeFilters, initialFilters } = filters
  let state = initialFilters(new URLSearchParams('domain=cn&stallId=1&keyword=番茄&reviewStatus=REVIEW_REQUIRED'))
  assert.deepEqual(state, {domain:'CN',stall:'1',keyword:'番茄',status:'REVIEW_REQUIRED',page:1})
  state = changeFilters(state, {type:'page',value:6})
  state = changeFilters(state, {type:'domain',value:'US'})
  assert.deepEqual(state,{domain:'US',stall:'',keyword:'',status:'REVIEW_REQUIRED',page:1})
  state = changeFilters(state,{type:'suggest',item:{dataDomain:'CN',entityType:'STALL',id:2},locked:false})
  assert.equal(state.domain,'CN')
  assert.equal(state.stall,'2')
  const reset = initialFilters(new URLSearchParams('stallId=-1&domain=XX&reviewStatus=invalid'))
  assert.deepEqual(changeFilters(state,{type:'reset'}),reset)
})

test('四个建档等级与四个人工等级的 16 种组合都能推导出正确结论', () => {
  const { grades, verdictFor, defaultGrade, hasOriginalGrade } = review
  for (const [i, original] of grades.entries()) {
    for (const [j, picked] of grades.entries()) {
      const verdict = i === j ? 'ACCURATE' : i < j ? 'FALSE_NEGATIVE' : 'FALSE_POSITIVE'
      assert.equal(verdictFor(original,picked),verdict)
      assert.equal(verdictFor(original,defaultGrade(original,verdict)),verdict)
    }
  }
  for (const grade of [null,'UNKNOWN','constructor','__proto__']) assert.equal(hasOriginalGrade({mlPredictedLevel:grade}),false)
})

test('旧证据、空版本、工单错位和改判冲突阻止提交，保留历史反馈兼容', () => {
  const row={inspectionId:19,mlPredictedLevel:'MEDIUM_RISK',inspectionStatus:'PENDING',
    humanVerdict:'FALSE_POSITIVE', correctedLevel:'LOW_RISK'}
  const old={inspectionId:19,reviewVersion:'a',status:'PENDING',original:{level:'MEDIUM_RISK'},reviews:[],
    legacyFeedback:{verdict:'FALSE_POSITIVE',correctedLevel:'LOW_RISK'}}
  assert.ok(review.isCurrentEvidence(row,old))
  for (const change of [{inspectionId:20},{reviewVersion:''},{status:'REJECTED'},{original:{level:'HIGH_HAZARD'}},
    {reviews:[{verdict:'ACCURATE',correctedLevel:'MEDIUM_RISK'}]}]) {
    assert.equal(review.isCurrentEvidence(row,{...old,...change}),false)
  }
})

test('脱敏台账、复核报告和新旧时间线只输出许可字段，不夹带账号、健康信息、备注或未知枚举', () => {
  const privateText='隐藏样本XYZ<svg onload=alert(1)>'
  const privateId=907783312
  const item={dishName:privateText,stallName:privateText,inspectionId:privateId,stallId:privateId,
    reviewerId:privateId,reviewer:privateText,reviewVersion:privateText,reviewedAt:privateText,
    note:privateText,health:{allergens:privateText},workOrderRemark:privateText,
    observation:{description:privateText},decision:{modelVersion:privateText},original:{level:'MEDIUM_RISK',model:privateText},
    verdict:'FALSE_POSITIVE',humanVerdict:'FALSE_POSITIVE',mlPredictedLevel:'MEDIUM_RISK',correctedLevel:'SAFE',
    inspectionStatus:'DISMISSED',synced:false,previousStatus:'PENDING',resultingStatus:'DISMISSED'}
  const bad={...item,verdict:privateText,humanVerdict:privateText,inspectionStatus:privateText,
    correctedLevel:privateText,inspectionSource:privateText,mlPredictedLevel:'constructor',previousStatus:privateText}
  const docs=[
    reports.queueReport([item,bad]), reports.ledgerReport([item,bad]),
    reports.timelineReport({...item,reviews:[item,bad]}),
    reports.timelineReport({...item,reviews:[],legacyFeedback:item}),
    reports.timelineReport({...item,reviews:[]}),
  ]
  for (const data of docs) {
    const html = reports.reportDocument(data)
    assert.doesNotMatch(html,/隐藏样本XYZ|907783312|constructor|<script|onload|foodsec_token/)
    assert.doesNotMatch(JSON.stringify(data), /隐藏样本XYZ|907783312/)
    const dom = new JSDOM(html)
    assert.equal(dom.window.document.querySelectorAll('script,iframe,form,[src],[href]').length,0)
    assert.ok(dom.window.document.querySelector('meta[http-equiv="Content-Security-Policy"]'))
    dom.window.close()
  }
  assert.match(reports.reportDocument(docs[2]),/仅记录意见/)
  assert.match(reports.reportDocument(docs[3]),/仅留存最后一次/)
  assert.match(reports.reportDocument(docs[4]),/暂无人工复核记录/)
})
