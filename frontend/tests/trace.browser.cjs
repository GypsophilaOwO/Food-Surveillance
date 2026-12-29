// Run via python -m scripts.test_trace_ui. Accounts and the database are disposable.
const { chromium } = require('playwright')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { inspectReport, checkReviewScope, changeRole, enterReviewFromSecondPage } = require('./review.browser.cjs')
const { checkRehearsals, rejectedInstall } = require('./rehearsal.browser.cjs')

async function run() {
  const { preview } = await import('vite')
  const port = Number(process.env.TRACE_HTTP_PORT)
  assert.ok(port && process.env.TRACE_UI_PASSWORD, 'Use the isolated test harness')
  const server = await preview({configFile: false, preview: {
    host: '127.0.0.1', port: 0, proxy: { '/api': `http://127.0.0.1:${port}` },
  }})
  const base = 'http://127.0.0.1:' + server.httpServer.address().port
  const directory = path.resolve('../target/trace-browser')
  fs.mkdirSync(directory, {recursive:true})
  const browser = await chromium.launch({channel:'chrome', headless:true})
  const errors = []
  let page
  const btn = name => page.getByRole('button',{name, exact: typeof name==='string'})
  const visible = text => page.getByText(text,{exact:false}).first().waitFor()
  const snap = name => page.screenshot({path:path.join(directory,name+'.png')})
  const choose = async (selector, match) => {
    const sel = page.locator(selector)
    const value = await sel.locator('option').filter({hasText:match}).first().getAttribute('value')
    await sel.selectOption(value)
  }
  const checkWidth = async () => assert.ok(await page.evaluate(() =>
    document.documentElement.scrollWidth <= window.innerWidth && [...document.querySelectorAll('[role=dialog]')].every(d=>d.scrollWidth<=d.clientWidth+1)
  ),'意外水平溢出')
  async function login(user) {
    const ctx = await browser.newContext({viewport:{width:1400,height:950}})
    page = await ctx.newPage()
    page.setDefaultTimeout(12000)
    page.on('pageerror',error=>errors.push(error.message))
    page.on('response',r=>{
      if (/\/api\/(trace|incidents)\//.test(r.url()) && r.status()>=400) errors.push(r.status()+' '+r.url())
    })
    await page.goto(base+'/login')
    await page.locator('[autocomplete=username]:visible').first().fill(user)
    await page.locator('[autocomplete=current-password]:visible').first().fill(process.env.TRACE_UI_PASSWORD)
    await page.locator('button[type=submit]:visible').first().click()
    await page.waitForURL(base+'/')
  }
  async function command(name,fill) {
    await btn(name).click()
    const dialog=page.getByRole('dialog')
    await dialog.locator('textarea[name=reason]').fill('隔离环境回归记录')
    if(fill) await fill(dialog)
    const saved=page.waitForResponse(r=>r.url().endsWith('/actions')&&r.request().method()==='POST')
    await dialog.locator('button[type=submit]').click()
    const result=await saved
    assert.equal(result.status(),200, '操作失败 '+name)
    await dialog.waitFor({state:'hidden'})
    await btn('门店任务').waitFor()
  }
  async function registerCase(title) {
    await page.locator('input[name=title]').fill(title)
    await page.locator('input[name=owner]').fill('流程核对组')
    await page.locator('textarea[name=clue]').fill('模拟交接票据需要核对')
    await btn('保存立案').click()
    await btn('确认暂停并派发').waitFor()
  }
  try {
    await login('trace_tester')
    await page.getByRole('heading', {name:'食品安全监管中心'}).waitFor()
    await page.getByRole('link', {name:'详细分析'}).click()
    await page.locator('canvas').first().waitFor()
    // 主页面使用本机报告。缺失分区测试只替换报告响应，保留真实登录和其他数据。
    await btn('模型评测报告').click()
    const benchmarkDialog = page.getByRole('dialog')
    await benchmarkDialog.getByText('12,011 条测试样本',{exact:false}).waitFor()
    await benchmarkDialog.getByRole('button',{name:'进口预包装',exact:true}).click()
    await benchmarkDialog.getByText('12,000 条测试样本',{exact:false}).waitFor()
    await benchmarkDialog.getByText('单模型 90.15%',{exact:false}).waitFor()
    await benchmarkDialog.getByText('92.38%',{exact:true}).waitFor()
    await checkWidth()
    await page.setViewportSize({width:390,height:844})
    await benchmarkDialog.getByRole('table').waitFor()
    // 图表在 ResizeObserver 的下一帧重绘，等待实际宽度恢复，而非固定延时。
    await page.waitForFunction(() => document.documentElement.scrollWidth <= window.innerWidth)
    await checkWidth()
    await page.keyboard.press('Escape')
    await benchmarkDialog.waitFor({state:'hidden'})
    await checkWidth()
    await btn('模型评测报告').click()
    await benchmarkDialog.getByRole('table').waitFor()
    await page.setViewportSize({width:1400,height:950})
    await benchmarkDialog.getByRole('table').waitFor({state:'hidden'})
    await page.keyboard.press('Escape')
    const metricsPath = '**/api/ml-inspection/model-metrics'
    await page.route(metricsPath, r=>r.fulfill({json:{code:200,data:{
      accuracy:0.91,domainModels:{US:{domainCode:'US',accuracy:0,testSamples:12}}
    }}}))
    await page.reload()
    await page.getByText('0.00%',{exact:true}).first().waitFor()
    await btn('模型评测报告').click()
    await benchmarkDialog.getByText('样本数未知',{exact:false}).first().waitFor()
    const absentScores = await benchmarkDialog.innerText()
    assert.ok(absentScores.includes('暂无数据') && !/91\.00%|92\.38%|6\/6 通过|12,011/.test(absentScores))
    await benchmarkDialog.getByRole('button',{name:'进口预包装',exact:true}).click()
    await benchmarkDialog.getByText('0.00%',{exact:true}).waitFor()
    await page.keyboard.press('Escape')
    await page.unroute(metricsPath)
    // Both the admin sidebar and dashboard read this URL. Fail both until
    // their independent retry controls render, regardless of request order.
    const overviewPath = '**/api/ml-inspection/overview-stats'
    const failOverview = route => route.abort()
    await page.route(overviewPath, failOverview)
    await page.reload()
    const overviewError = page.getByRole('alert').filter({hasText:'总览统计加载失败'})
    const retryTasks = btn('待办数暂不可用，点击重试')
    await Promise.all([overviewError.waitFor(), retryTasks.waitFor()])
    await page.unroute(overviewPath, failOverview)
    await overviewError.getByRole('button', {name:'重新加载', exact:true}).click()
    await overviewError.waitFor({state:'hidden'})
    await retryTasks.click()
    await retryTasks.waitFor({state:'hidden'})
    await page.locator('canvas').first().waitFor()
    // Switching between sites must not carry a description or apply late history to another site.
    await page.goto(base+'/inspections?tab=evaluate')
    const siteSelect=page.getByLabel('目标核查档口')
    await visible('已读取库内指标')
    const firstSite=await siteSelect.inputValue()
    const otherSite=await siteSelect.evaluate(el=>[...el.options].find(o=>o.value!==el.value)?.value)
    assert.ok(firstSite && otherSite)
    const note=page.getByPlaceholder(/描述后厨温控/)
    await note.fill('仅属于初始档口的描述')
    await page.route('**/api/ml-inspection/stall-profile/'+otherSite,r=>r.abort(),{times:1})
    await siteSelect.selectOption(otherSite)
    await visible('历史指标加载失败')
    assert.equal(await note.inputValue(),'')
    assert.ok(await btn('运行智能巡检评估').isDisabled())
    await btn('重新读取历史指标').click()
    await visible('已读取库内指标')
    const staleUrl='/api/ml-inspection/stall-profile/'+firstSite
    let releaseHistory
    const hold=new Promise(resolve=>{releaseHistory=resolve})
    await page.route('**'+staleUrl,async route=>{
      const response=await route.fetch()
      await hold
      await route.fulfill({response})
    },{times:1})
    const delayed=page.waitForRequest(r=>r.url().endsWith(staleUrl))
    await siteSelect.selectOption(firstSite)
    await delayed
    await siteSelect.selectOption(otherSite)
    await visible('已读取库内指标')
    const completed=page.waitForResponse(r=>r.url().endsWith(staleUrl))
    releaseHistory()
    await (await completed).finished()
    await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))))
    assert.equal(await siteSelect.inputValue(),otherSite)

    // A late assessment for an edited record must not announce or enable the stale result.
    const assessmentPath='**/api/ml-inspection/evaluate-stall'
    let finishAssessment
    const stalled=new Promise(resolve=>{finishAssessment=resolve})
    const oldRequest=page.waitForRequest(assessmentPath)
    await page.route(assessmentPath,async route=>{
      await stalled
      await route.fulfill({json:{code:200,data:{modelArchitecture:'FT-Transformer',confidence:.9,
        predictedLevel:'SAFE',riskScore:12,needsHumanReview:false}}})
    },{times:1})
    await page.getByPlaceholder(/建档需选择档口在售菜品/).fill('回执归属测试菜品')
    await note.fill('隔离测试，修改前的描述')
    await btn('运行智能巡检评估').click()
    await oldRequest
    await note.fill('隔离测试，冷藏设备记录缺失')
    finishAssessment()
    await page.getByRole('button',{name:'运行智能巡检评估',exact:true,disabled:false}).waitFor()
    assert.equal(await page.getByText('档口现场巡检 AI 研判完成',{exact:true}).count(),0)
    // A high-confidence lowest grade must keep its disagreement and manual action visible.
    await page.route(assessmentPath,r=>r.fulfill({json:{code:200,data:{
      predictedLevel:'SAFE',riskScore:21,confidence:.8226,reviewConfidenceFloor:.78,
      needsHumanReview:true,reviewReasons:['MODEL_DISAGREEMENT'],predictionSet:['SAFE'],
      classProbabilities:{SAFE:.8226,LOW_RISK:.1765,MEDIUM_RISK:.0008,HIGH_HAZARD:.0001},
      reviewAdvice:{ftLevel:'LOW_RISK',ftConfidence:.9923,treeLevel:'SAFE',treeConfidence:.9934,
        ensembleLevel:'SAFE',ensembleConfidence:.8226,temperature:.844388,calibratedConfidence:.8607,
        adjusted:false,margin:.6461,marginFloor:.15,truncated:false,evidenceQuality:'PRESENT'},
    }}}),{times:1})
    await btn('运行智能巡检评估').click()
    await visible('两个模型给出的首选等级不同')
    await visible('校准参考 86.07%')
    await btn('提交人工核验').waitFor()
    await page.getByText('触发人工复核的原因').scrollIntoViewIfNeeded()
    await checkWidth()
    await snap('inspection-disagreement')
    await page.setViewportSize({width:390,height:844})
    await checkWidth()
    await note.fill('隔离测试，后厨生熟混放，另有鼠迹')
    await page.route(assessmentPath,r=>r.fulfill({json:{code:200,data:{
      predictedLevel:'LOW_RISK',riskScore:37,confidence:.91,reviewConfidenceFloor:.78,
      needsHumanReview:true,reviewReasons:['BRANCH_HIGH_TAIL','COMPOUND_EVIDENCE'],predictionSet:['LOW_RISK'],
      classProbabilities:{SAFE:.01,LOW_RISK:.91,MEDIUM_RISK:.01,HIGH_HAZARD:.07},
      reviewAdvice:{ftLevel:'LOW_RISK',ftConfidence:.65,treeLevel:'LOW_RISK',treeConfidence:.95,
        ensembleLevel:'LOW_RISK',ensembleConfidence:.91,temperature:.844388,calibratedConfidence:.94,
        adjusted:false,margin:.84,marginFloor:.15,truncated:false,evidenceQuality:'PRESENT',
        highRisk:{policy:'inspection-guard-v1',ftHigh:.31,treeHigh:.04,floor:.22,topics:['CONTAMINATION','PESTS']}},
    }}}),{times:1})
    await btn('运行智能巡检评估').click()
    await visible('两个模型首选一致')
    await visible('污染、虫鼠痕迹')
    await visible('FT 31%')
    await btn('提交人工核验').waitFor()
    await page.getByText('触发人工复核的原因').scrollIntoViewIfNeeded()
    await checkWidth()
    await snap('inspection-guard-mobile')
    await page.setViewportSize({width:1400,height:950})
    await note.fill('隔离测试，修改后需要重新评估')
    assert.equal(await page.getByText('校准参考 86.07%').count(),0)
    // The fixture launches with local rules or stops inference after seeding its model case.
    await btn('运行智能巡检评估').click()
    await visible('本地规则估分完成')
    await visible('离线规则估分')
    assert.equal(await page.getByText('档口现场巡检 AI 研判完成',{exact:true}).count(),0)

    // Only delay a synthetic acknowledgement here, with no extra write to the test ledger.
    let releaseReceipt
    const receiptPending=new Promise(resolve=>{releaseReceipt=resolve})
    const savePath='**/api/ml-inspection/create-from-evaluation'
    await page.route(savePath,async route=>{
      await receiptPending
      await route.fulfill({json:{code:200,data:{inspectionId:812345,inspectionStatus:'REVIEW_REQUIRED',
        mlPredictedLevel:'LOW_RISK',dishName:'回执归属测试菜品',compositeRiskScore:25}}})
    },{times:1})
    const saving=page.waitForRequest(savePath)
    await btn('提交人工核验').click()
    await saving
    await note.fill('隔离测试，第二份独立记录')
    await btn('运行智能巡检评估').click()
    await visible('离线规则估分')
    releaseReceipt()
    await visible('巡检已建档 #812345')
    assert.equal(await btn('已建档 #812345').count(),0)
    assert.ok(await btn('提交人工核验').isEnabled())

    await page.route('**/api/health-profile/members*',r=>r.abort(),{times:1})
    await page.goto(base+'/personal-warning')
    await btn('重新读取档案').click()
    await page.getByText(/仅本人可见 · /).waitFor()
    assert.equal(await page.getByLabel('选择健康档案用户').count(),0)
    assert.equal(await page.locator('main').getByText(/当前档案视角/).count(),1)

    // An old photo's late ingredient match must not navigate away from the current photo.
    assert.equal(await page.evaluate(()=>localStorage.getItem('foodsec_user')),null)
    const draftKey='foodsurveillance:ocr_dish_draft'
    const draftInTab=()=>page.evaluate(key=>sessionStorage.getItem(key),draftKey)
    await page.goto(base+'/cross-hazard?tab=ocr')
    let scanIndex=0
    await page.route('**/api/cross-hazard/scan-label-image',route=>route.fulfill({json:{code:200,data:{
      hasIngredientList:true,extractedText:'识图样本'+(++scanIndex),detectedIngredients:['鸡蛋'],
      matchedAllergenHints:[],highConcernAdditives:[],presentIllegalSubstances:[],
    }}}))
    const uploadPhoto=()=>page.locator('input[type=file]').first().setInputFiles({name:'ocr.png',mimeType:'image/png',
      buffer:Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=','base64')})
    await uploadPhoto()
    await visible('识图样本1')
    const importPhoto=btn('一键导入为新菜品 / 商品')
    const matchUrl='**/api/dish/match-ingredients'
    let releaseMatch
    const waitingForPhoto=new Promise(resolve=>{releaseMatch=resolve})
    await page.route(matchUrl,async route=>{
      const response=await route.fetch()
      await waitingForPhoto
      await route.fulfill({response})
    },{times:1})
    const oldMatch=page.waitForRequest(matchUrl)
    await importPhoto.click()
    await oldMatch
    await uploadPhoto()
    await visible('识图样本2')
    const lateMatch=page.waitForResponse(matchUrl)
    releaseMatch()
    await (await lateMatch).finished()
    await importPhoto.waitFor()
    assert.equal(await draftInTab(),null)
    await page.route('**/api/ingredient/list*',r=>r.abort(),{times:1})
    const freshMatch=page.waitForResponse(matchUrl)
    await importPhoto.click()
    const suggestion=(await (await freshMatch).json()).data
    assert.ok(suggestion.matchedCount>0)
    await btn('重新加载目录').waitFor()
    assert.ok(await btn('录入新菜品与配方').isDisabled())
    const storedDraft=JSON.parse(await draftInTab())
    assert.equal(storedDraft.draft.suggestedDishName,suggestion.suggestedDishName)
    await btn('重新加载目录').click()
    await page.getByRole('dialog').getByText(/已从配料表 OCR/).first().waitFor()
    await page.waitForURL(base+'/dishes')
    assert.ok(await page.getByRole('dialog').locator('input').evaluateAll(
      (inputs,name)=>inputs.some(el=>el.value===name),suggestion.suggestedDishName))
    assert.equal(await draftInTab(),null)
    await page.evaluate(({key,record})=>sessionStorage.setItem(key,JSON.stringify({...record,ownerId:-1})),
      {key:draftKey,record:storedDraft})
    await page.goto(base+'/dishes?fromOcr=1')
    await page.waitForURL(base+'/dishes')
    assert.equal(await draftInTab(),null)
    assert.equal(await page.getByRole('dialog').count(),0)
    await checkRehearsals({page,base,btn,visible,snap,checkWidth})
    await page.goto(base+'/trace?source=FIELD')
    await visible('暂无正式记录')
    await btn('模拟账本').click()
    await btn('场景与复核').click()
    const [experiment] = await Promise.all([
      page.waitForEvent('popup'),
      page.getByRole('link', {name:'查看复核排序实验'}).click()
    ])
    await experiment.waitForURL(base + '/review-priority-v2.5.html')
    await experiment.setViewportSize({width:390,height:844})
    await experiment.getByText('82 / 115',{exact:true}).waitFor()
    await experiment.getByRole('button',{name:'10%',exact:true}).click()
    await experiment.getByText('58 / 115',{exact:true}).waitFor()
    await experiment.getByRole('button',{name:'按业态'}).click()
    await experiment.getByText('商超零售',{exact:true}).first().waitFor()
    assert.ok(await experiment.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
    await experiment.close()
    const [report] = await Promise.all([
      page.waitForEvent('popup'),
      page.getByRole('link', { name: '查看新旧模型对照' }).click()
    ])
    await report.waitForURL(base + '/inspection-compat-v2.3.1.html')
    const truth = JSON.parse(fs.readFileSync('../docs/inspection-compat-v2.3.1/results.json', 'utf8'))
    for (const key of ['recent', 'historical', 'original', 'third', 'fourth']) {
      await report.locator('[data-id=' + key + ']').click()
      const group = truth[key].compatible.overall
      assert.equal(await report.locator('#accuracy').textContent(), (100 * group.accuracy).toFixed(2) + '%')
      assert.equal(await report.locator('#recall').textContent(), (100 * group.highest_recall).toFixed(2) + '%')
    }
    await report.close()
    await page.locator('summary').filter({hasText:'离线基准'}).click()
    await visible('42 / 67')
    await snap('coverage')
    for (const scene of ['社会餐厅','外卖 / 快餐','社区助餐','企业团餐','中央厨房','商超熟食','校园餐饮']) {
      const row=page.getByRole('row').filter({has:page.getByText(scene,{exact:true})})
      await row.getByText('模拟记录',{exact:true}).waitFor()
      await row.getByRole('button',{name:'核对缺失投料'}).click()
      await page.getByRole('button').filter({hasText:scene}).filter({hasText:'待核实'}).first().waitFor()
      await btn('场景与复核').click()
    }
    await btn('查看鸡蛋混批示例').click()
    await btn(/D21-EGG-A/).waitFor()
    const searches = []
    const recordSearch = request => {
      const url = new URL(request.url())
      if (url.pathname === '/api/trace/DEMO/lots') searches.push(url.searchParams.get('q'))
    }
    page.on('request', recordSearch)
    const search = page.getByRole('searchbox',{name:'搜索追溯记录'})
    for (const value of ['D21','D21-E','D21-EGG-A']) await search.fill(value)
    await btn(/D21-EGG-A/).waitFor()
    assert.deepEqual(searches, ['D21-EGG-A'])
    page.off('request', recordSearch)
    await page.route('**/api/trace/DEMO/lots/*', route => route.abort(), {times:1})
    await btn(/D21-EGG-A/).click()
    await btn('重试').click()
    await visible('共 25 枚')
    await checkWidth()
    await snap('lot')
    const flow=page.getByRole('region',{name:'批次流向图'})
    await flow.getByRole('button',{name:/待核实/}).click()
    await flow.getByText(/D21-EGG-4/).waitFor()
    assert.equal(await flow.getByText(/D21-EGG-2/).count(),0)
    await flow.getByRole('button',{name:/已确认/}).click()
    await flow.getByRole('button',{name:/D21-EGG-2/}).click()
    await visible('EG-1215-B')
    await visible('EG-1215-A')
    await page.setViewportSize({width:390,height:844})
    await checkWidth()
    await snap('meal-mobile')
    await btn('补录 / 更正').click()
    await visible('操作原因与核实依据')
    await checkWidth()
    await btn('取消').click()
    await page.setViewportSize({width:1400,height:950})
    await btn('正式账本').click()
    await btn('供应商').click()
    await btn('新增供应商').click()
    await page.locator('input[name=code]').fill('UI-01')
    await page.locator('input[name=name]').fill('浏览器联调')
    await btn('确认写入正式账本').click()
    await visible('浏览器联调 · UI-01')
    await btn('批量验收').click()
    const csv = '账本,外部行号,门店ID,供应商编号,原料名称,外包装批号,凭证编号,到货时间,验收结果,数量,单位\n'
    const upload = line=>page.locator('input[type=file]').setInputFiles({
      name:'test.csv',mimeType:'text/csv',buffer:Buffer.from(csv+line),
    })
    await upload('DEMO,row1,1,UI-01,鸡蛋,X1,单据,2025-01-01 12:00,通过,7,枚')
    await visible('所属账本与页面不一致')
    await upload('FIELD,row1,1,UI-01,鸡蛋,X1,"单据,1",2025-01-01 12:00,通过,7,枚\nFIELD,row2,1,UI-01,鸡蛋,,单据2,2025-01-01 12:00,拒收,3,枚')
    await visible('共 2 行')
    await page.locator('input[type=checkbox]:visible').check()
    await btn('确认写入正式账本').click()
    await visible('鸡蛋 · X1')
    await btn('进货验收').click()
    await choose('#trace-write label:has-text("门店 / 档口") select','川湘家常')
    await choose('select[name=supplier]','浏览器联调')
    await choose('#trace-write label:has-text("原料") select',/^鸡蛋$/)
    assert.equal(await page.locator('#trace-write label:has-text("计量单位") select').inputValue(),'枚')
    await page.locator('input[name=quantity]').fill('30')
    await page.locator('[name=accepted]').selectOption('yes')
    await page.locator('input[name=external]').fill('UI-BATCH')
    await page.locator('input[name=ticket]').fill('UI-R1')
    await btn('确认写入正式账本').click()
    await visible('鸡蛋 · UI-BATCH')
    await btn('登记供餐').click()
    await choose('#trace-write label:has-text("门店 / 档口") select','川湘家常')
    await page.locator('select[name=scene]').selectOption('RESTAURANT')
    await choose('#trace-write label:has-text("菜品") select','番茄炒鸡蛋')
    await page.locator('input[name=pot]').fill('UI-01')
    await btn(/＋ 鸡蛋/).click()
    await choose('#trace-write select:has(option:text("UI-BATCH"))','UI-BATCH')
    const amount = page.locator('#trace-write input[type=number]')
    await amount.fill('1.5')
    assert.ok(await amount.evaluate(input => input.validity.stepMismatch))
    await amount.fill('5')
    const verified = page.locator('#trace-write input[type=checkbox]')
    await verified.check()
    const time = page.locator('#trace-write input[type=datetime-local]').first()
    const initialTime = await time.inputValue()
    const batch = page.locator('#trace-write select:has(option:text("UI-BATCH"))')
    const original = await batch.inputValue()
    await time.fill('2024-01-01T10:00')
    assert.equal(await amount.inputValue(),'5')
    assert.ok(!await verified.isChecked())
    assert.ok(await page.locator('#trace-write select:has(option:text("原批次在此时不可用"))').evaluate(el => el.validity.valueMissing))
    await time.fill(initialTime)
    assert.equal(await batch.inputValue(),original)
    assert.equal(await amount.inputValue(),'5')
    await btn('确认写入正式账本').click()
    await visible('实际投料 · 1 笔')
    await btn(/UI-BATCH/).click()
    await visible('共 5 枚')
    await visible('可用 25')
    await btn('暂停领用').click()
    await page.locator('textarea[name=reason]').fill('待核验')
    await btn('确认写入正式账本').click()
    await visible('已暂停')
    await btn('恢复领用').click()
    await page.locator('textarea[name=reason]').fill('复核通过')
    await btn('确认写入正式账本').click()
    await btn('暂停领用').waitFor()

    const liveId=process.env.TRACE_UI_INSPECTION
    if(liveId) {
      await page.goto(base+'/inspections')
      await page.getByRole('row').filter({has:page.getByText('#'+liveId,{exact:true})})
        .getByRole('button',{name:'证据详情'}).click()
      await visible('隔离演练，已人工核对温控异常记录')
      await visible('XGBoost')
      await visible('融合首选')
      assert.equal(await page.getByRole('link',{name:'核查批次影响范围'}).count(),0)
      await btn('核对同日供餐').click()
      await page.getByRole('link',{name:/UI-01/}).click()
      await btn('核对并关联巡检 #'+liveId).click()
      assert.equal(await page.locator('input[name=inspection]').inputValue(),liveId)
      await page.locator('textarea[name=reason]').fill('隔离演练，人工核实同一餐厅、菜品和锅次的供餐单')
      await btn('确认写入正式账本').click()
      await btn('查看巡检证据 #'+liveId).click()
      await page.getByRole('link',{name:'核查批次影响范围'}).click()
      await visible('选择需核查的投料批次')
      assert.ok(await btn('保存立案').isDisabled())
      assert.equal(await page.locator('input[type=checkbox]').count(),1)
      await page.locator('input[type=checkbox]').check()
      await visible('账面结余 25 枚')
      await checkWidth()
      await snap('inspection-scope')
      await page.setViewportSize({width:390,height:844})
      await checkWidth()
      await page.setViewportSize({width:1400,height:950})
    } else {
      await page.getByRole('link',{name:'发起事件核查'}).click()
    }
    await visible('账面结余 25 枚')
    await registerCase('正式账本流程联调')
    if(liveId) {
      await visible('立案时人工结论')
      await btn('查看巡检证据 #'+liveId).click()
      await visible('隔离演练，已人工核对温控异常记录')
      await page.keyboard.press('Escape')
      await page.getByRole('dialog').waitFor({state:'hidden'})
    }
    await command('确认暂停并派发')
    await visible('等待该门店负责人')
    const regulator=page
    await login('trace_shop')
    await rejectedInstall(page,base,'DEMO')
    await page.goto(base+'/incidents')
    await btn(/正式账本流程联调/).click()
    await btn('签收任务').waitFor()
    assert.equal(await page.getByText('立案时人工结论').count(),0)
    await command('签收任务')
    await page.setViewportSize({width:390,height:844})
    await btn('提交回执').click()
    await checkWidth()
    await snap('task-mobile')
    await btn('取消').click()
    await command('提交回执',async dialog=>{
      await dialog.locator('input[name^=count]').fill('25')
      await dialog.locator('input[name^=iso]').fill('25')
      await dialog.locator('input[type=file]').setInputFiles({name:'test.png',mimeType:'image/png',
        buffer:Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=','base64')})
    })
    await visible('待复核')
    page=regulator
    await btn('刷新最新状态').click()
    await btn('查看凭据图片').click()
    await page.getByAltText('门店处置凭据').waitFor()
    await command('复核通过')
    await btn('餐次公告').click()
    await command('起草公告',async dialog=>{
      await dialog.locator('[name=content]').fill('演练餐次核对通知')
      await dialog.locator('[name=contact]').fill('现场服务台')
    })
    await command('审核并发布')
    await command('复核结案')
    await command('解除本事件限制')
    await visible('本事件已解除')
    await btn('操作记录').click()
    await snap('event-log')
    await btn('模拟账本').click()
    await btn('新建事件').click()
    await btn('查找鸡蛋混批示例').click()
    await btn(/鸡蛋 · D21-EGG-A/).click()
    await btn(/鸡蛋 · D21-EGG-B/).click()
    await visible('已投料 53 枚')
    await page.getByText('确认使用',{exact:true}).locator('..').getByText('3',{exact:true}).waitFor()
    await page.getByText('待核实',{exact:true}).locator('..').getByText('1',{exact:true}).first().waitFor()
    await visible('账面结余 95 枚')
    await checkWidth()
    await snap('mixed-scope')
    const download=page.waitForEvent('download')
    await btn('导出核对清单').click()
    const exportFile=await download
    const review=fs.readFileSync(await exportFile.path(),'utf8')
    assert.equal((review.match(/D21-EGG-2/g)||[]).length,2)
    assert.equal((review.match(/D21-EGG-4/g)||[]).length,2)
    await registerCase('混批演练')
    await command('确认暂停并派发')
    await command('签收任务')
    await command('提交回执',async dialog=>{
      const counts=await dialog.locator('input[name^=count]').all()
      const isolations=await dialog.locator('input[name^=iso]').all()
      for (const [i,n] of ['50','45'].entries()){
        await counts[i].fill(n)
        await isolations[i].fill(n)
      }
      await dialog.locator('textarea[name^=basis]').fill('已核领料单，第四锅另批供货')
    })
    await command('复核通过')
    await command('复核结案')
    await visible('本事件限制中')
    await page.setViewportSize({width:390,height:844})
    await checkWidth()
    await snap('closed-mobile')
    await command('重新立案')
    await btn('影响范围').click()
    await command('补录历史用量',async dialog=>{
      await choose('select[name=receipt]','D21-EGG-A')
      await dialog.locator('input[name=quantity]').fill('2')
      await checkWidth()
    })
    await visible('最新台账与当前快照的差异')
    await visible('已投料 55 枚')
    await command('确认更新范围')
    await btn('签收任务').waitFor()
    await btn('影响范围').click()
    await visible('账面结余 93 枚')
    await visible('范围快照 V3')
    await page.setViewportSize({width:1400,height:950})

    // Old imports can have missing or invalid original grades. Never offer AI adjudication for them.
    await page.route('**/api/ai-governance/review-queue-page?*', route => route.fulfill({
      json: {code:200, data:{total:3, current:1, size:10, records:[null, 'UNKNOWN', 'HIGH_HAZARD'].map((grade,i)=>({
        inspectionId:90001+i, stallId:1, dishId:1, stallName:'复核测试', dishName:'等级检查'+i,
        inspectionStatus:'REVIEW_REQUIRED', mlPredictedLevel:grade, compositeRiskScore:80, dataDomain:'CN'
      }))}}
    }), {times:1})
    await page.goto(base+'/inspections?tab=review')
    const missingGrade = page.getByText('原始等级缺失或无效，请核对原工单', {exact:true})
    await missingGrade.first().waitFor()
    assert.equal(await missingGrade.count(),2)
    assert.equal(await btn('终审核验').count(),1)
    await btn('终审核验').click()
    await page.getByRole('dialog').getByText(/90003/).first().waitFor()
    await btn('重新加载证据').waitFor()
    assert.ok(await btn('保存终审核验记录').isDisabled())
    await page.keyboard.press('Escape')

    // An unavailable query must not display the previous rows or a false "empty" result.
    for (const [url, endpoint, name] of [
      ['/management?tab=ingredients', '/ingredient/page', '重新加载成分库'],
      ['/inspections?tab=review', '/ai-governance/review-queue-page', '重新加载队列'],
      ['/inspections', '/ml-inspection/detail-page', '重新加载台账'],
    ]) {
      await page.route('**/api'+endpoint+'?*', route=>route.abort(), {times:1})
      await page.goto(base+url)
      const received = page.waitForResponse(r=>new URL(r.url()).pathname==='/api'+endpoint && r.ok())
      await btn(name).click()
      await received
      await btn(name).waitFor({state:'hidden'})
    }
    await enterReviewFromSecondPage(page, base)
    await btn('发起抽检并建档').click()
    const inspect = btn('运行巡检并建档')
    const dishSelect = page.getByLabel('在售抽检菜品')
    const keyword = page.getByRole('dialog').getByPlaceholder('搜菜品 / 俗称 / 拼音快速定位')
    await dishSelect.locator('option:not([value=""])').first().waitFor({state:'attached'})
    assert.ok(await inspect.isEnabled())
    await keyword.fill('无此抽检菜品zz99172')
    assert.ok(await inspect.isDisabled())
    await dishSelect.locator('option').filter({hasText:'暂无可抽检'}).waitFor({state:'attached'})
    assert.equal(await dishSelect.inputValue(), '')
    assert.ok(await inspect.isDisabled())
    await page.route(/\/api\/dish\/page\?/, route=>route.abort(), {times:1})
    await keyword.fill('番茄炒鸡蛋')
    await btn('重试查询').waitFor()
    assert.ok(await inspect.isDisabled())
    await btn('重试查询').click()
    await dishSelect.locator('option').filter({hasText:'番茄炒鸡蛋'}).first().waitFor({state:'attached'})
    assert.ok(await inspect.isEnabled())
    // Real dish inspection in the disposable database, with the Python engine deliberately disabled.
    await choose('[role=dialog] select[aria-label="在售抽检菜品"]', '番茄炒鸡蛋')
    // 令本次隔离演练产生可下调的原判，真实走误报改判、断线重试、仅记录意见。
    await page.getByRole('dialog').locator('input[type=number]').first().fill('12')
    const created = page.waitForResponse(r => r.url().endsWith('/api/ml-inspection/run') && r.ok())
    await inspect.click()
    const order = (await (await created).json()).data
    assert.equal(order.inspectionStatus, 'REVIEW_REQUIRED')
    const evidenceUrl = '/api/ai-governance/inspections/' + order.inspectionId + '/evidence'
    const dialog = page.getByRole('dialog')
    const detailRow = () => page.getByRole('row').filter({has:page.getByText('#'+order.inspectionId,{exact:true})})
    const openEvidence = () => detailRow().getByRole('button',{name:'证据详情'}).click()
    const waitDetail = () => page.waitForResponse(r => r.url().endsWith(evidenceUrl) && r.ok())
    const closeDetail = async () => {
      await page.keyboard.press('Escape')
      await page.getByRole('dialog').waitFor({state:'hidden'})
    }
    await dialog.waitFor({state:'hidden'})
    await detailRow().getByRole('button',{name:'终审核验'}).waitFor()
    await page.getByRole('tab',{name:/隐患排查台账/}).click()
    await detailRow().waitFor()
    await page.route('**'+evidenceUrl,route=>route.abort(),{times:1})
    await openEvidence()
    await btn('重新加载证据').waitFor()
    assert.equal(await dialog.getByText('暂无人工复核记录').count(),0)
    const retried = waitDetail()
    await btn('重新加载证据').click()
    const before = (await (await retried).json()).data
    assert.equal(before.original.ruleFallback,true)
    assert.equal(before.original.level, order.mlPrediction.predictedLevel)
    assert.equal(before.decision.modelVersion,'dish-rules/1')
    assert.equal(before.decision.initialStatus, 'REVIEW_REQUIRED')
    assert.ok(before.decision.reviewReasons.includes('RULE_FALLBACK'))
    assert.match(before.reviewVersion,/^[a-f0-9]{64}$/)
    await visible('触发人工复核的原因')
    await visible('置信度复核线')
    assert.ok(before.observation.recipeInput.ingredients.includes('鸡蛋'))
    await dialog.locator('summary').filter({hasText:'建档时的配方输入'}).click()
    await visible('实际投料请核对关联供餐与批次')
    await dialog.locator('summary').filter({hasText:'建档时的配方输入'}).click()
    await dialog.locator('summary').filter({hasText:'查看版本与模型输出'}).click()
    await visible('未记录模型等级概率')
    await checkWidth()
    await dialog.locator('summary').filter({hasText:'查看版本与模型输出'}).click()
    await visible('暂无人工复核记录')
    await visible('使用本地规则估分')
    await closeDetail()
    const queue = page.waitForResponse(r=>r.url().includes('/api/ai-governance/review-queue-page?') && r.ok())
    await page.goto(base+'/inspections?tab=review')
    const summaryRow=(await (await queue).json()).data.records.find(row=>row.inspectionId===order.inspectionId)
    assert.ok(summaryRow && !('inspectionEvidence' in summaryRow) && !('rectificationRemark' in summaryRow))
    // A newer order state may arrive after this page of the queue was fetched.
    await page.route('**'+evidenceUrl, route => route.fulfill({
      json:{code:200,data:{...before,status:'DISMISSED'}}
    }),{times:1})
    await detailRow().getByRole('button',{name:'终审核验'}).click()
    await btn('刷新复核队列').waitFor()
    assert.ok(await btn('保存终审核验记录').isDisabled())
    const reloadQueue = page.waitForResponse(r=>r.url().includes('/review-queue-page?') && r.ok())
    await btn('刷新复核队列').click()
    await reloadQueue
    await dialog.waitFor({state:'hidden'})
    assert.notEqual(before.original.level, 'SAFE')
    const grades = ['SAFE', before.original.level === 'MEDIUM_RISK' ? 'LOW_RISK' : 'MEDIUM_RISK']
    await checkReviewScope(page, detailRow, checkWidth, snap)
    const stale = await page.context().newPage()
    stale.setDefaultTimeout(12000)
    await stale.goto(base+'/inspections?tab=review')
    await stale.getByRole('row').filter({has:stale.getByText('#'+order.inspectionId,{exact:true})})
      .getByRole('button',{name:'终审核验'}).click()
    await stale.getByRole('dialog').locator('summary').filter({hasText:'查看完整证据'}).waitFor()
    const submitted = []
    page.on('request',r=>{if (r.url().endsWith('/review-feedback')) submitted.push(r.postDataJSON())})
    for (const [i, note] of ['模拟留样及温度复查，调整工单等级','补录现场复核意见，保留当前工单'].entries()) {
      await detailRow().getByRole('button',{name:i?'重新定案':'终审核验'}).click()
      await dialog.locator('summary').filter({hasText:'查看完整证据'}).waitFor()
      assert.equal(await dialog.locator('textarea').inputValue(),'')
      if (i) {
        await dialog.locator('summary').filter({hasText:'查看完整证据'}).click()
        await dialog.getByText('第 1 次复核').waitFor()
        await checkWidth()
        await dialog.locator('summary').filter({hasText:'查看完整证据'}).click()
      }
      await dialog.locator('select').last().selectOption(grades[i])
      if (i) await dialog.getByRole('checkbox').uncheck()
      await dialog.locator('textarea').fill(note)
      let firstResponse
      if (!i) {
        // Forward a real write, then drop only the response as if the client lost connectivity.
        await page.route('**/api/ai-governance/review-feedback',async route=>{
          const result = await route.fetch()
          firstResponse = await result.json()
          await route.abort()
        },{times:1})
        await btn('保存终审核验记录').click()
        await visible('保存结果尚未确认')
        assert.equal(firstResponse.code,200)
        assert.equal(submitted[0].humanVerdict,'FALSE_POSITIVE')
        assert.ok(await dialog.locator('textarea').isDisabled())
        assert.ok(await dialog.locator('#review-grade').isDisabled())
        assert.equal(await dialog.locator('textarea').inputValue(),note)
      }
      const saved = page.waitForResponse(r=>r.url().endsWith('/review-feedback') && r.ok())
      const refreshed = page.waitForResponse(r=>r.url().includes('/review-queue-page?') && r.ok())
      await btn('保存终审核验记录').click()
      const result = await (await saved).json()
      if (!i) {
        assert.deepEqual(submitted[0],submitted[1])
        assert.equal(submitted[0].expectedVersion,before.reviewVersion)
        assert.deepEqual(result.data,firstResponse.data)
        const conflict = stale.waitForResponse(r=>r.url().endsWith('/review-feedback'))
        await stale.getByRole('dialog').locator('textarea').fill('旧版本操作，不应进入复核记录')
        await stale.getByRole('button',{name:'保存终审核验记录'}).click()
        assert.equal((await conflict).status(),409)
        await stale.getByRole('button',{name:'刷新复核队列'}).waitFor()
        assert.ok(await stale.getByRole('button',{name:'保存终审核验记录'}).isDisabled())
        await stale.close()
      } else {
        assert.notEqual(submitted[0].requestId,submitted[2].requestId)
        assert.notEqual(submitted[0].expectedVersion,submitted[2].expectedVersion)
      }
      await refreshed
      await dialog.waitFor({state:'hidden'})
    }
    const current = waitDetail()
    await openEvidence()
    const after = (await (await current).json()).data
    assert.deepEqual(after.original,before.original)
    assert.deepEqual(after.decision,before.decision)
    assert.notEqual(after.reviewVersion,submitted[2].expectedVersion)
    assert.equal(after.effectiveLevel,grades[0])
    assert.deepEqual(after.reviews.map(r=>[r.correctedLevel,r.synced]),[[grades[0],true],[grades[1],false]])
    assert.equal(after.reviews[0].reviewer,'验收监管员')
    await visible('第 2 次复核')
    await visible('仅记录意见，未同步工单')
    await visible('最近一次复核仅记录意见，工单等级未随之变更。')
    await visible('补录现场复核意见，保留当前工单')
    await page.getByText('AI 复核定案与纠偏已归档',{exact:true}).first().waitFor({state:'hidden'})
    await checkWidth()
    await snap('inspection-evidence')
    const privateFields = [after.reviewVersion,after.dishName,after.stallName,'验收监管员','trace_tester','模拟留样及温度复查','补录现场复核意见',
      'dish-rules/1','#'+order.inspectionId,'D21-EGG-', 'UI-R1', 'UI-BATCH']
    await inspectReport(page,directory,'人工复核时间线',btn('脱敏时间线'),dialog,privateFields,2,'timeline-report')
    await page.setViewportSize({width:390,height:844})
    await checkWidth()
    await dialog.getByText('第 2 次复核').scrollIntoViewIfNeeded()
    assert.ok(await dialog.getByRole('button',{name:'关闭'}).evaluate(el=>el.getBoundingClientRect().top>0))
    assert.ok(await dialog.getByRole('region',{name:'巡检证据内容'}).evaluate(el=>el.scrollWidth<=el.clientWidth+1))
    await snap('inspection-evidence-mobile')
    await closeDetail()
    await page.setViewportSize({width:1400,height:950})
    const visibleRows = await page.getByRole('table',{name:'复核工单'}).locator('tbody tr').count()
    await inspectReport(page,directory,'巡检复核报告',btn('本页脱敏展示'),page,privateFields,visibleRows,'review-report')
    await page.goto(base+'/inspections')
    await detailRow().waitFor()
    await inspectReport(page,directory,'巡检台账报告',btn('脱敏展示'),page,privateFields,
      await page.locator('tbody tr').count(),'ledger-report')
    await page.goto(base+'/dishes')
    await btn('CSV 批量导菜').click()
    const csvFile = page.getByRole('dialog').locator('input[type=file]')
    const dishCsv = '菜品名称,所属档口名或ID,菜品分类,烹饪工艺,保存温控,存放时限(小时),售价,配方原料\r\n番茄滑蛋时蔬,1,热炒,爆炒,保温>60℃,4,12.00,番茄;鸡蛋;食用盐\r\n'
    const uploadDish = text => csvFile.setInputFiles({name:'dish.csv',mimeType:'text/csv',buffer:Buffer.from(text)})
    await uploadDish(dishCsv)
    await btn(/确认导入选中通过行.*1 道/).waitFor()
    const invalid = page.waitForResponse(r => r.url().endsWith('/dish/import-csv/preview'))
    await uploadDish('没有数据行')
    await invalid
    assert.ok(await btn(/确认导入选中通过行/).isDisabled())
    await uploadDish(dishCsv)
    await btn(/确认导入选中通过行.*1 道/).click()
    await btn('本次导入已完成').waitFor()
    assert.ok(await btn('本次导入已完成').isDisabled())

    await login('trace_shop')
    await page.goto(base+'/inspections?tab=review')
    await page.getByRole('table', {name: '复核工单'}).waitFor()
    assert.equal(await btn('复核反馈学习').count(),0)
    assert.equal(await btn('抽查未提醒工单').count(),0)
    const shopEvidence = waitDetail()
    await openEvidence()
    await visible('第 2 次复核')
    assert.equal(await page.getByRole('dialog').getByText(/复核人/).count(),0)
    const scoped = (await (await shopEvidence).json()).data
    assert.ok(!JSON.stringify(scoped).includes('验收监管员'))
    assert.ok(!scoped.reviewVersion)
    await changeRole(page,base)
    assert.equal(await btn('重新定案').count(),0)
    await login('trace_other_shop')
    await page.goto(base+'/inspections')
    await detailRow().waitFor()
    assert.equal(await detailRow().getByText('证据详情').count(),0)
    assert.ok(!(await detailRow().innerText()).includes('模拟留样及温度复查'))
    await login('trace_consumer')
    await page.goto(base+'/inspections')
    await detailRow().waitFor()
    assert.equal(await btn('证据详情').count(),0)
    assert.ok(!(await detailRow().innerText()).includes('模拟留样及温度复查'))
    await page.goto(base+'/incidents')
    await page.waitForURL(base+'/dishes')
    assert.equal(await page.locator('a[href="/incidents"]').count(),0)
    await page.goto(base+'/trace')
    await page.waitForURL(base+'/dishes')
    assert.equal(await page.locator('a[href="/trace"]').count(),0)
    await page.goto(base+'/dishes?domain=CN&stallId=1&keyword='+encodeURIComponent('番茄炒鸡蛋'))
    await visible('番茄炒鸡蛋')
    await btn('按餐次查原料').first().click()
    await page.locator('[role=dialog] select').selectOption({label:'早餐'})
    await page.locator('[role=dialog]').getByText(/已登记 1 个批次.*鸡蛋/).waitFor()
    const summary = await page.locator('[role=dialog]').innerText()
    assert.ok(summary.includes('UI-01') && summary.includes('记录未齐'))
    assert.ok(summary.includes('演练餐次核对通知')&&summary.includes('现场服务台'))
    assert.ok(!/UI-R1|UI-BATCH|浏览器联调|D21-EGG/.test(summary))
    await snap('consumer')
    await page.locator('[role=dialog] select').selectOption({label:'晚餐'})
    await visible('暂无正式供餐记录')
    const other = await page.context().newPage()
    other.setDefaultTimeout(12000)
    await other.route('**/api/auth/info', route=>route.abort(), {times:1})
    await other.goto(base + '/dishes')
    await other.getByRole('button',{name:'重新核验'}).click()
    await other.getByRole('button',{name:'按餐次查原料'}).first().waitFor()
    await page.evaluate(k=>sessionStorage.setItem(k,'obsolete'),draftKey)
    await other.evaluate(()=>localStorage.removeItem('foodsec_token'))
    await page.waitForURL(base+'/login')
    assert.equal(await page.locator('[role=dialog]').count(),0)
    assert.equal(await draftInTab(),null)
    await other.close()
    assert.deepEqual(errors,[])
    console.log('浏览器联调通过，含双账本、三角色、图片回执、事件结案、餐次公告、移动端、投料、巡检证据、两轮复核和 CSV')
  } catch (error) {
    if (page && !page.isClosed()) {
      await snap('failure')
      console.error('页面提示', (await page.locator('[role=alert]').allTextContents()).slice(0,3),errors.slice(0,3))
    }
    throw error
  } finally {
    await browser.close()
    await server.close()
  }
}
run().catch(e=>{console.error(e);process.exit(1)})
