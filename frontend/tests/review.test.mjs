import test, { before, after } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'vite'
import { JSDOM } from 'jsdom'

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
