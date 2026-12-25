// Only used by the disposable trace harness. Never visit the user's own browser profile.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')

async function inspectReport(page, directory, title, opener, source, forbidden, expectedRows, name) {
  const download = page.waitForEvent('download')
  await source.getByRole('button', { name: '下载脱敏报告' }).click()
  const saved = await download
  const html = fs.readFileSync(await saved.path(), 'utf8')
  assert.equal(saved.suggestedFilename(), 'FoodSurveillance-' + title + '-脱敏.html')
  for (const value of forbidden) if (value) assert.ok(!html.includes(value), '脱敏文件泄露受限字段')
  assert.doesNotMatch(html, /<script|foodsec_token|reviewVersion|reviewerId|inspectionId|sha256:|<iframe/)
  const tab = page.context().waitForEvent('page')
  await opener.click()
  const presentation = await tab
  try {
    await presentation.getByRole('heading', { name: title, exact: true }).waitFor()
    assert.equal(await presentation.evaluate(() => window.opener === null), true)
    assert.equal(await presentation.locator('tbody tr').count(), expectedRows)
    assert.ok(await presentation.getByText('脱敏展示 · 仅供演练').isVisible())
    for (const value of forbidden) if (value) assert.ok(!(await presentation.content()).includes(value))
    await presentation.screenshot({ path: path.join(directory, name + '.png') })
    await presentation.setViewportSize({ width: 390, height: 844 })
    assert.ok(await presentation.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth))
    await presentation.emulateMedia({ media: 'print' })
    assert.ok(await presentation.locator('.hint').isHidden())
    const bytes = await presentation.pdf({ format: 'A4', printBackground: true })
    assert.equal(bytes.subarray(0, 5).toString(), '%PDF-')
    fs.writeFileSync(path.join(directory, name + '.pdf'), bytes)
    fs.writeFileSync(path.join(directory, name + '.html'), html)
  } finally {
    await presentation.close()
    await saved.delete()
  }
}

// 只扩展分页控件的总数，在隔离库中仍走真实建档、查询和保存，不为翻页写入占位工单。
async function enterReviewFromSecondPage(page, base) {
  const ledger = '**/api/ml-inspection/detail-page?*'
  await page.route(ledger, async route => {
    const response = await route.fetch()
    const json = await response.json()
    json.data.total = 16
    await route.fulfill({response, json})
  }, {times:1})
  await page.goto(base + '/inspections')
  const second = page.waitForResponse(r => r.url().includes('/ml-inspection/detail-page?')
    && new URL(r.url()).searchParams.get('page') === '2' && r.ok())
  await page.getByRole('button',{name:'下一页',exact:true}).click()
  await second
  const queue = page.waitForResponse(r => r.url().includes('/review-queue-page?') && r.ok())
  await page.getByRole('tab',{name:'AI 存疑复核台'}).click()
  await queue
  await page.getByRole('heading',{name:/全部复核工单/}).waitFor()
}

async function checkReviewScope(page, detailRow, checkWidth, snap) {
  const queue = page.getByRole('table', {name: '复核工单'})
  const controls = page.getByRole('tabpanel')
  await queue.waitFor()
  await page.setViewportSize({width:390, height:844})
  await checkWidth()
  await snap('review-mobile')
  // A truncated response must not turn the last page into an empty queue.
  const incompleteQueue = '**/api/ai-governance/review-queue-page*'
  await page.route(incompleteQueue, route => route.fulfill({json:{code:200,data:{
    page:1, size:10, pages:1, total:3, records:[],
  }}}), {times:1})
  await controls.getByRole('button',{name:'抽查未提醒工单'}).click()
  await controls.getByText(/复核队列加载失败/).waitFor()
  await controls.getByRole('button',{name:'返回常规队列'}).click()
  await queue.waitFor()
  await page.route('**/api/ai-governance/review-learning', route => route.fulfill({json:{code:200,data:{
    scanned:8,excluded:1,duplicates:0,limited:false,exclusions:{NO_NOTE:1},groups:[],
  }}}), {times:1})
  await controls.getByRole('button',{name:'复核反馈学习'}).click()
  await controls.getByText(/反馈学习加载失败/).waitFor()
  assert.equal(await controls.getByText(/暂无可学习/).count(),0)
  const learning = page.waitForResponse(r => r.url().endsWith('/ai-governance/review-learning') && r.ok())
  await controls.getByRole('button',{name:'重新计算反馈'}).click()
  const learningResponse = await learning
  assert.match(learningResponse.headers()['cache-control'],/no-store/)
  assert.doesNotMatch(await learningResponse.text(),/inspectionId|descriptionHash|reviewer|dishName|stallId|reviewNote/)
  await controls.getByText('全站正式现场巡检',{exact:false}).waitFor()
  await checkWidth()
  await snap('review-learning-mobile')
  await controls.getByRole('button',{name:'复核反馈学习'}).click()
  const sampling = page.waitForResponse(r => r.url().includes('reviewStatus=SPOT_CHECK') && r.ok())
  await controls.getByRole('button',{name:'抽查未提醒工单'}).click()
  assert.ok((await (await sampling).json()).data.summary == null)
  await controls.getByText(/抽查顺序与模型分数无关/).waitFor()
  await checkWidth()
  await controls.getByRole('button',{name:'返回常规队列'}).click()
  await queue.waitFor()
  await controls.getByRole('button',{name:'筛选条件'}).click()
  await controls.getByLabel('复核档口').waitFor()
  await checkWidth()
  await controls.getByRole('button',{name:'筛选条件'}).click()
  await page.setViewportSize({width:1400, height:950})
  await snap('review-workbench')
  const stall = controls.getByLabel('复核档口')
  const state = controls.getByLabel('复核状态')
  await stall.selectOption('1')
  await detailRow().waitFor()
  await state.selectOption('REVIEW_REQUIRED')
  await detailRow().waitFor()
  const ready = page.waitForRequest(r => r.url().includes('/review-queue-page?') && r.url().includes('keyword='))
  let release
  const held = new Promise(resolve => {release=resolve})
  const match = '**/api/ai-governance/review-queue-page?*keyword=*'
  await page.route(match, async route => {
    await held
    await route.fulfill({ json:{code:200,data:{records:[{inspectionId:998877,dishName:'错误分区的旧结果',dataDomain:'CN'}],total:1}} }).catch(()=>{})
  },{times:1})
  const search = controls.getByPlaceholder('搜菜品 / 俗称 / 档口 / 拼音')
  await search.fill('番茄')
  await ready
  const response = page.waitForResponse(r=>r.url().includes('review-queue-page?') && r.url().includes('dataDomain=US'))
  await controls.getByRole('button',{name:'进口专柜'}).click()
  const us = await response
  const params = new URL(us.url()).searchParams
  assert.equal(params.get('page'),'1')
  assert.equal(params.get('reviewStatus'),'REVIEW_REQUIRED')
  assert.equal(params.has('keyword')||params.has('stallId'),false)
  assert.equal(await stall.inputValue(),'')
  assert.equal(await search.inputValue(),'')
  release()
  await page.unroute(match)
  assert.equal(await detailRow().count(),0)
  assert.equal(await page.getByText('错误分区的旧结果').count(),0)
  const original = page.waitForResponse(r=>r.url().includes('review-queue-page?') && !r.url().includes('reviewStatus='))
  await controls.getByRole('button',{name:'清空筛选'}).click()
  const data = (await (await original).json()).data
  assert.equal(data.total, data.summary.scopeTotal)
  await detailRow().waitFor()
  await controls.getByRole('button',{name:/尚未复核/}).click()
  await detailRow().waitFor()
  assert.equal(await state.inputValue(),'UNREVIEWED')
  await controls.getByRole('button',{name:'清空筛选'}).click()
  await detailRow().waitFor()
}

async function changeRole(page, base) {
  const other = await page.context().newPage()
  try {
    other.setDefaultTimeout(12000)
    await other.goto(base + '/')
    // 同一个上下文已登录，登录页会自动跳转。在临时实例中用另一角色的真实会话触发 storage 事件。
    await other.evaluate(async password => {
      const response = await fetch('/api/auth/login', {method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({ username:'trace_consumer',password })})
      const session = (await response.json()).data
      if (!session?.token || session.user.role !== 'STUDENT') throw new Error('测试账号登录失败')
      localStorage.setItem('foodsec_token',session.token)
    }, process.env.TRACE_UI_PASSWORD)
    await page.getByRole('dialog').waitFor({state:'hidden'})
    await page.getByRole('tab',{name:/隐患排查台账/}).waitFor()
    assert.equal(await page.getByText(/补录现场复核意见|模拟留样及温度复查|复核工作台/).count(),0)
    assert.equal(await page.getByRole('button',{name:'证据详情'}).count(),0)
    assert.equal(await page.getByRole('button',{name:'复核反馈学习'}).count(),0)
  } finally {
    await other.close()
  }
}

module.exports = { inspectReport, checkReviewScope, changeRole, enterReviewFromSecondPage }
