// Live checks are read-only. Account creation is restricted to the disposable QA stack.
const { chromium } = require('playwright')
const assert = require('node:assert/strict')
const crypto = require('node:crypto')
const port = process.env.FS_QA_PORT
if (port) assert(/^[1-9][0-9]{3,4}$/.test(port) && +port <= 65535)
const origin = port ? 'http://127.0.0.1:' + port : 'https://web.gypsophilaowo.cn'
const root = origin + '/food'

// Fresh QA data has a separate, read-only demo history and zero formal inspections.
async function checkDiscovery(page) {
  const main = page.locator('main')
  await main.getByRole('search', { name: '查找食品' }).waitFor()
  await main.getByRole('button', {name:'进口包装食品'}).click()
  await main.locator('.preview-grid a').first().waitFor()
  assert.match(await main.locator('.preview-grid a').first().getAttribute('href'), /domain=US/)
  await main.getByRole('combobox', {name:'食品范围'}).selectOption('US')
  await main.getByRole('button', {name:'燕麦', exact:true}).click()
  await main.getByRole('article').first().waitFor()
  assert.equal(new URL(page.url()).searchParams.get('domain'), 'US')
  assert.equal(new URL(page.url()).searchParams.get('keyword'), '燕麦')
  await page.goto(root + '/')
  await main.getByRole('searchbox', {name:'食品关键词'}).fill('番茄炒鸡蛋')
  await main.getByRole('button', {name:'搜索', exact:true}).click()
  const tile = main.getByRole('article').filter({hasText:'番茄炒鸡蛋'}).first()
  await tile.getByRole('button', {name:'查看详情'}).click()
  const detail = page.getByRole('dialog')
  await detail.getByRole('button', {name:'按餐次查原料'}).waitFor()
  await page.keyboard.press('Escape')
  await detail.waitFor({state:'hidden'})
  await main.getByRole('button', {name:'完整配方'}).click()
  await main.getByRole('button', {name:'按餐次查原料'}).first().waitFor()
  await page.goto(root + '/')
  await main.getByRole('link', {name:'常见过敏原'}).click()
  await main.getByRole('article').first().waitFor()
  assert.equal(new URL(page.url()).searchParams.get('clinicalTag'), 'GB_ALLERGEN')
  const viewport = page.viewportSize()
  await page.setViewportSize({width:320,height:760})
  await page.goto(root + '/')
  await main.getByRole('link',{name:/点餐前查一查/}).click()
  const meal = main.getByRole('button',{name:/番茄炒鸡蛋/}).first()
  await meal.click()
  const tray = main.getByRole('button',{name:/查看餐盘 · 已选 1 项/})
  await tray.waitFor()
  assert(await tray.evaluate(el => el.getBoundingClientRect().bottom <= innerHeight - 60))
  await tray.click()
  const portion = main.getByRole('spinbutton', {name:/番茄炒鸡蛋 本餐份量/})
  await portion.fill('130')
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  await main.getByRole('button',{name:'继续选餐'}).click()
  assert.equal(await meal.getAttribute('aria-pressed'), 'true')
  await tray.click()
  assert.equal(await portion.inputValue(), '130')
  await main.getByRole('button',{name:'移除番茄炒鸡蛋'}).click()
  await tray.waitFor({state:'hidden'})
  await page.setViewportSize(viewport)
  await page.goto(root + '/')
  await main.getByRole('link',{name:/家庭饮食档案/}).click()
  await main.getByRole('tab',{name:'健康与致敏原档案', selected:true}).waitFor()
  await page.getByRole('button', {name:'打开导航'}).click()
  await page.getByRole('link', {name:'巡检与风险总览'}).click()
  await page.waitForURL(root + '/overview')
  console.log('Discovery, product details, filters and family profile passed')
}

async function checkInspectionDashboard(page) {
  const button = name => page.getByRole('button', {name})
  const source = page.getByRole('group', {name: '巡检数据来源'})
  const samples = source.getByRole('button', {name: /模拟巡检/})
  const formal = source.getByRole('button', {name: /正式巡检/})
  const high = button(/^高危\s*173$/)
  const open = button(/查看 44 条待办/)
  const review = page.getByRole('row').filter({has: button(/^查看$/)})
  const tableCount = n => page.getByRole('tab', {name: new RegExp('隐患排查台账.*\\(' + n + '\\)')}).waitFor()
  const checkList = async (target, expected, param, value) => {
    await target.click()
    await tableCount(expected)
    const search = new URL(page.url()).searchParams
    assert.equal(search.get('source'), 'DEMO')
    assert.equal(search.get(param), value)
    await page.getByText('演示数据 · 不计分').first().waitFor()
    assert.equal(await page.getByRole('button', {name:/提交整改|提交人工核验|批准|驳回/}).count(), 0)
  }
  await open.waitFor()
  assert.equal(await samples.getAttribute('aria-pressed'), 'true')
  assert.equal(await review.count(), 5)
  const scores = await review.locator('td:nth-child(3)').allTextContents()
  assert(scores.every((s,i) => Number.isFinite(+s) && (!i || +s <= +scores[i-1])))
  await page.getByText(/模拟闭环率 89.3% · 368\/412/).waitFor()
  const ranked = button(/^模拟巡检 · .+ · 查看待办$/).first()
  await ranked.waitFor()
  assert.equal(await page.getByText(/^\(0 次抽检\)$/).count(), 0)
  const openForStall = Number((await page.getByText(/^待闭环 \d+ 单$/).first().innerText()).match(/\d+/)[0])
  assert(openForStall > 0)
  await checkList(ranked, openForStall, 'status', 'OPEN')
  assert.match(new URL(page.url()).searchParams.get('stallId'), /^\d+$/)
  await page.goBack()
  await open.waitFor()
  await formal.click()
  await page.getByText('当前分区暂无正式巡检待办').waitFor()
  await page.getByText('当前分区暂无已核定的正式巡检记录').waitFor()
  assert.equal(await review.count(), 0)
  assert.equal(await high.count(), 0)
  await samples.click()
  const totals = []
  for (const name of [/现烹中餐窗口/, /进口包装专柜/]) {
    await button(name).first().click()
    await page.getByText('已分级', {exact:true}).waitFor()
    totals.push(Number((await samples.innerText()).replace(/\D/g,'')))
  }
  assert(totals.every(n => n > 0))
  assert.equal(totals[0]+totals[1], 2400)
  await button(/全部餐饮与商超/).first().click()
  await checkList(high, 173, 'level', 'HIGH_HAZARD')
  await button('清空筛选').click()
  await tableCount(2400)
  await formal.click()
  await page.getByText('暂无符合条件的巡检记录', {exact:true}).waitFor()
  assert.equal(await page.getByText('演示数据 · 不计分').count(), 0)
  await page.goto(root + '/overview')
  await checkList(button(/待商户整改\s*31/), 31, 'status', 'PENDING')
  await page.goBack()
  await checkList(open, 44, 'status', 'OPEN')
  await page.goBack()
  await page.setViewportSize({width:390,height:860})
  await review.first().getByRole('button', {name:'查看'}).click()
  await tableCount(1)
  const id = new URL(page.url()).searchParams.get('inspectionId')
  assert.match(id, /^\d+$/)
  await page.getByText('已定位巡检单 #' + id).waitFor()
  assert.equal(await page.getByText('演示数据 · 不计分').count(), 1)
  assert(await page.evaluate(()=>document.documentElement.scrollWidth-innerWidth) <= 1)
  await button('查看全部模拟巡检').click()
  await tableCount(2400)
  await page.setViewportSize({width:1440,height:940})
  console.log('Dashboard, domain totals, read-only drill-downs, priority queue and formal isolation passed')
}

// Simulate failed reads only in the disposable local stack. The successful retry
// must go to the real QA endpoint, with the current session and filters intact.
async function checkReadRecovery(context) {
  assert(port && origin.startsWith('http://127.0.0.1:'))
  const page = await context.newPage()
  page.setDefaultTimeout(9000)
  const main = page.locator('main')
  const errors = []
  page.on('pageerror', e => errors.push(e.message))
  let blocked
  await page.route('**/food/api/**', route => {
    const url = new URL(route.request().url())
    return route.request().method() === 'GET' && blocked?.(url)
      ? route.fulfill({status:503, json:{code:503,message:'QA 暂时不可用'}})
      : route.continue()
  })
  const fail = path => { blocked = url => url.pathname === '/food/api/'+path }
  const recover = async (name, expected, retry = '重试') => {
    const alert = main.getByRole('alert').filter({hasText:name})
    await alert.waitFor()
    blocked = undefined
    await alert.getByRole('button',{name:retry}).click()
    await alert.waitFor({state:'hidden'})
    await main.getByText(expected).first().waitFor()
  }
  try {
    fail('ai-governance/analytics')
    await page.goto(root+'/overview')
    await main.getByText(/风险分析加载失败/).waitFor()
    await main.getByText(/240 项/).first().waitFor()
    assert.equal(await main.getByText(/暂无正式巡检待办/).count(),0)
    await recover('风险分析', /查看 44 条待办/, '重新加载')

    blocked = url => url.pathname.includes('/api/warning/history/')
    await page.goto(root+'/personal-warning')
    await page.getByRole('tab',{name:/历史预警日志.*—/}).click()
    assert.equal(await main.getByText(/暂无历史预警记录/).count(),0)
    await recover('历史预警日志', /暂无历史预警记录/)

    fail('cross-hazard/hazard-guides/match')
    await page.goto(root+'/dishes')
    await main.getByText('防控指南未加载').first().waitFor()
    await recover('道菜品的防控指南', /防控红线 \d+/)

    await page.goto(root+'/cross-hazard?tab=multi')
    await main.getByText('番茄炒鸡蛋',{exact:true}).first().waitFor()
    blocked = url => url.pathname.endsWith('/dish/page') && url.searchParams.get('dataDomain') === 'US'
    await main.getByRole('button',{name:'进口专柜', exact:true}).click()
    await main.getByText(/多菜品列表加载失败/).waitFor()
    assert.equal(await main.getByText('番茄炒鸡蛋',{exact:true}).count(),0)
    await recover('多菜品列表', /共 120 条/)

    fail('cross-hazard/additives')
    await page.goto(root+'/cross-hazard?tab=rules&subtab=additives')
    await recover('添加剂列表', /共 309 条/)
    fail('ml-inspection/detail-page')
    await page.goto(root+'/inspections')
    await recover('巡检台账加载失败', /隐患排查台账.*2400/, '重新加载台账')
    fail('ai-governance/policy')
    await page.goto(root+'/management?tab=ai-policy')
    await recover('AI 风控策略', /全站 AI 智能风控策略/)
    for (const [path,api,ready] of [
      ['trace', 'trace/DEMO/stats', /共 528 条/],
      ['incidents', 'incidents/DEMO', /同批原料分送两店/],
    ]) {
      fail(api)
      await page.goto(root+'/'+path+'?source=DEMO')
      const retry = main.getByRole('button',{name:'重试'})
      await retry.waitFor()
      blocked = undefined
      await retry.click()
      await main.getByText(ready).first().waitFor()
    }
    assert.deepEqual(errors,[])
    console.log('All eight modules recovered from interrupted reads without stale or fabricated zeros')
  } finally {
    await page.close()
  }
}

async function check() {
  const browser = await chromium.launch({ channel: 'chrome', headless: true,
    args: process.env.FS_DIRECT ? ['--no-proxy-server'] : [],
    proxy: !port && !process.env.FS_DIRECT && process.env.FS_BROWSER_PROXY ? {server: process.env.FS_BROWSER_PROXY} : undefined })
  const errors = []
  try {
    const context = await browser.newContext({viewport: {width: 1440, height: 940}})
    const page = await context.newPage()
    const start = Date.now()
    page.on('requestfailed', r => {
      if (process.env.FS_DEBUG) console.log('failed', new URL(r.url()).pathname, r.failure()?.errorText)
    })
    page.on('pageerror', e => errors.push(e.message))
    page.on('response', r => {
      const url = new URL(r.url())
      if (process.env.FS_DEBUG) console.log(Date.now() - start, url.pathname, r.status())
      if (r.status() >= 400 || (url.origin === origin && url.pathname !== '/' && !url.pathname.startsWith('/food/'))) {
        errors.push(r.status() + ' ' + url.pathname)
      }
    })
    page.setDefaultTimeout(port ? 14000 : 85000)
    const [engine] = await Promise.all([
      page.waitForResponse(r => r.url().endsWith('/api/ml-inspection/dl-health')).then(r => r.json()),
      page.goto(origin, {waitUntil:'domcontentloaded'}),
    ])
    await page.waitForURL(root + '/login', { waitUntil: 'domcontentloaded' })
    await page.getByPlaceholder('请输入用户名或账号').waitFor()
    assert.equal(await page.getByText(/快捷体验角色|访客 · 模拟数据/).count(), 0)
    const state = engine.data
    assert.equal(state.status, 'UP')
    assert(state.cudaAvailable && state.device.startsWith('cuda'))
    await page.getByRole('button',{name:'注册食安档案'}).click()
    await page.getByPlaceholder('3-50位字符').waitFor()
    console.log('Login, registration and GPU status passed', state.gpuName)
    if (port) {
      const user = 'qa_' + crypto.randomBytes(6).toString('hex')
      const password = crypto.randomBytes(5).toString('hex')
      await page.setViewportSize({width:390, height:844})
      await page.getByPlaceholder('3-50位字符').fill(user)
      const secret = page.locator('#reg-password')
      await secret.fill(password.slice(0, 9))
      await page.locator('#reg-phone').fill('1390000000')
      await page.locator('form button[type=submit]').click()
      await page.getByText(/还没有创建账号/).waitFor()
      await page.getByText(/还差 1 个/).waitFor()
      await page.getByText(/11 位手机号，或留空/).waitFor()
      await page.locator('#reg-phone').fill('')
      await secret.fill(password)
      await page.locator('form button[type=submit]').click()
      const receipt = page.getByRole('dialog')
      await receipt.getByText('注册成功，请保存恢复码').waitFor()
      assert.ok((await receipt.locator('code').innerText()).split('-').length === 8)
      await receipt.getByRole('button', { name: '已保存，返回登录' }).click()
      await page.waitForURL(root + '/login', { waitUntil: 'domcontentloaded' })
      await page.getByText(/注册成功，账号已填好/).waitFor()
      assert.equal(await page.locator('#auth-username').inputValue(), user)
      assert.equal(await page.getByPlaceholder('请输入登录密码').inputValue(), '')
      await page.getByPlaceholder('请输入登录密码').fill(password)
      await page.locator('form button[type=submit]').click()
      await page.waitForURL(root + '/')
      await page.setViewportSize({width:1440, height:900})
      console.log('Registered and logged in')
      await checkDiscovery(page)
      await checkInspectionDashboard(page)
      for (const path of ['/', '/personal-warning', '/dishes', '/cross-hazard', '/inspections', '/management',
                          '/trace', '/incidents']) {
        await page.goto(root + path)
        await page.waitForLoadState('networkidle')
        assert.equal(new URL(page.url()).pathname, '/food'+path)
        const main = await page.locator('main').innerText()
        assert(main.length > 20, path+' has no content')
      if (path === '/inspections') {
        assert.match(main, /隐患排查台账.*2400/)
        assert.equal(new URL(page.url()).searchParams.get('source'), 'DEMO')
      }
        assert(!/提交人工核验|管理店家账号|进货验收|新建事件/.test(main), path+' unexpected action')
        for (const width of [390,1440]) {
          await page.setViewportSize({width,height:900})
          await page.waitForTimeout(200)
          assert(await page.evaluate(()=>document.documentElement.scrollWidth-innerWidth) <= 1, path+' overflow')
        }
        console.log(path,'ok')
        if (path === '/trace') {
        const pending = page.getByRole('button', {name:/投料待核实\s*\d+/})
        const expected = Number((await pending.innerText()).replace(/\D/g,''))
        assert(expected > 0)
        await page.goto(root+'/trace?source=DEMO&pending=1')
        await page.getByText(new RegExp('共 '+expected+' 条')).waitFor()
        assert.equal(await page.getByLabel('按状态筛选').inputValue(),'pending')
          await page.getByRole('button',{name:/查看鸡蛋混批示例/}).first().click()
          await page.getByText(/D21-EGG-A/).first().waitFor()
          await page.getByRole('button',{name:/公开案例/}).click()
          await page.getByText(/历史资料/).first().waitFor()
        }
        if (path === '/incidents') {
          await page.getByRole('button',{name:/同批原料分送两店/}).first().click()
          await page.getByText(/返回事件列表/).waitFor()
          await page.reload()
          await page.getByText(/返回事件列表/).waitFor()
          await page.getByRole('button',{name:/门店任务/}).click()
          assert.equal(await page.getByRole('button',{name:/签收|提交回执|批准|退回/}).count(),0)
        }
      }
    await checkReadRecovery(context)
    await page.goto(root+'/review-priority-v2.5.html')
      await page.locator('#summary').getByText(/209/).first().waitFor()
    }
    assert.deepEqual(errors,[])
  } finally {
    if (errors.length) console.log(errors.slice(0,20))
    await browser.close()
  }
}
check().catch(error=>{console.error(error);process.exitCode=1})
