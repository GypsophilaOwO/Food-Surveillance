// Run against a VITE_FOOD_PUBLIC=true build. All traffic, including forms, is intercepted.
const { chromium } = require('playwright')
const assert = require('node:assert/strict')
const path = require('node:path')
const fs = require('node:fs')

const dist = path.resolve(process.argv[2] || path.join(__dirname, '../dist'))
const origin = 'https://food.test'
const root = origin + '/food/'
const index = path.join(dist, 'index.html')
assert.match(fs.readFileSync(index, 'utf8'), /src="\/food\/assets\//, 'Public build required')
const ok = (route, data) => route.fulfill({json: {code: 200, data}})
const health = {status: 'UP', device: 'cuda:0', cudaAvailable: true,
  cnFoodModelLoaded: true, usFoodModelLoaded: true, inspectionModelLoaded: true}

async function check(browser) {
  const page = await browser.newPage({viewport: {width: 1440, height: 900}, reducedMotion: 'reduce'})
  page.setDefaultTimeout(5000)
  const css = Promise.withResolvers()
  const knowledge = Promise.withResolvers()
  const calls = {}
  const errors = []
  page.on('pageerror', e => errors.push(e.message))
  await page.route('**/*', async route => {
    const url = new URL(route.request().url())
    if (url.origin !== origin || !url.pathname.startsWith('/food/')) return route.abort()
    const file = url.pathname.slice('/food/'.length)
    if (file.endsWith('.css')) await css.promise
    if (file.endsWith('.jpg')) return route.abort()
    if (file.startsWith('assets/DiscoverPage-') && file.endsWith('.js')) return route.abort()
    if (!file.startsWith('api/')) {
      return route.fulfill({path: file.startsWith('assets/') ? path.join(dist, file) : index})
    }
    const api = file.slice(4)
    calls[api] = (calls[api] || 0) + 1
    switch (api) {
      case 'ml-inspection/overview-stats': return ok(route, {totalDishes: 240})
      case 'ml-inspection/dl-health':
        return calls[api] === 1 ? route.abort() : ok(route, health)
      case 'cross-hazard/knowledge-summary':
        await knowledge.promise
        return ok(route, {crossRuleCount: 81, additiveCount: 5})
      case 'bulletin/active': return route.fulfill({status: 429})
      case 'auth/password/reset': return ok(route, { username: 'network-test' }) // missing receipt
      case 'auth/login': return route.abort()
      case 'auth/register': return route.fulfill({contentType: 'application/json', body: '{"code":200,'})
      case 'auth/info':
        if (calls[api] === 1) return route.fulfill({status: 503})
        return ok(route, {username: 'network-test', role: 'STUDENT', id: 41})
      default: return ok(route, [])
    }
  })

  await page.goto(root, {waitUntil: 'commit'})
  await page.locator('#site-start').waitFor()
  await page.waitForFunction(() => performance.getEntriesByName('first-contentful-paint').length > 0)
  const retry = page.locator('#site-start a')
  assert.equal(await retry.isVisible(), false)
  await retry.waitFor({timeout: 10000})
  css.resolve()
  const username = page.getByPlaceholder('请输入用户名或账号')
  await username.waitFor()
  assert.equal(await page.locator('#site-start').count(), 0)
  console.log('Painted before CSS, offered reload, then opened the form without the photo')

  await page.getByText('240 道', {exact: true}).waitFor()
  await page.getByText('智能护航在线').waitFor()
  await page.getByText('— 条', {exact: true}).waitFor()
  knowledge.resolve()
  await page.getByText('86 条', {exact: true}).waitFor()
  assert.equal(calls['ml-inspection/dl-health'], 2)
  assert.equal(calls['bulletin/active'], 1)
  console.log('Independent stats, one read retry, no retry on throttling')

  const submit = page.locator('form button[type=submit]')
  await username.fill('network-test')
  await page.getByPlaceholder('请输入登录密码').fill('test-only-input')
  await submit.click()
  await page.getByText(/未收到登录结果/).waitFor()
  await page.setViewportSize({width: 390, height: 844})
  const checkWidth = async () => assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  await checkWidth()
  await page.getByRole('button', {name: '切换暮光深色主题'}).click()
  await page.getByRole('button', {name: '切换晨光浅色主题'}).click()
  await page.getByRole('button', {name: '忘记密码？'}).click()
  const dialog = page.getByRole('dialog')
  assert.equal(await dialog.getByLabel('用户名', {exact:true}).inputValue(), 'network-test')
  await dialog.getByLabel('恢复码', {exact:true}).fill('A'.repeat(32))
  await dialog.getByLabel('新密码', {exact:true}).fill('test-only-input')
  await dialog.getByLabel('确认新密码').fill('mock-mismatch')
  await dialog.getByRole('button', {name:'重设密码'}).click()
  await dialog.getByText(/两次输入/).waitFor()
  assert.equal(calls['auth/password/reset'] || 0, 0)
  await dialog.getByLabel('确认新密码').fill('test-only-input')
  await dialog.locator('form').evaluate(f => { f.requestSubmit(); f.requestSubmit() })
  await dialog.getByText(/未收到完整结果/).waitFor()
  assert.equal(calls['auth/password/reset'], 1)
  assert.equal(await dialog.locator('code').count(), 0)
  await checkWidth()
  await page.keyboard.press('Escape')
  await dialog.waitFor({state:'hidden'})
  console.log('Password mismatch prevented submission, incomplete receipt was not retried or reported as success')
  await page.getByRole('button', {name: '注册食安档案'}).click()
  await page.getByPlaceholder('3-50位字符').fill('network-test')
  await page.getByPlaceholder('至少 10 个字符').fill('test-only-input')
  await checkWidth()
  await page.setViewportSize({width: 320, height: 720})
  await checkWidth()
  const account = await page.locator('#reg-username').boundingBox()
  const password = await page.locator('#reg-password').boundingBox()
  assert(password.y > account.y + account.height, 'Narrow phone registration should stack the inputs')
  // A rejected form must never look like a new account. Test locally with synthetic input.
  const secret = page.locator('#reg-password')
  const phone = page.locator('#reg-phone')
  await secret.fill('mock-nine')
  await phone.fill('1390000000')
  await submit.click()
  await page.getByText(/还没有创建账号/).waitFor()
  await page.getByText(/还差 1 个/).waitFor()
  await page.getByText(/11 位手机号，或留空/).waitFor()
  assert.equal(await page.evaluate(() => document.activeElement.id), 'reg-password')
  await checkWidth()
  await secret.fill('测'.repeat(25))
  await page.getByText(/超过 72 个/).waitFor()
  await secret.fill('测'.repeat(24))
  await submit.click()
  assert.equal(await page.evaluate(() => document.activeElement.id), 'reg-phone')
  assert.equal(calls['auth/register'] || 0, 0)
  await phone.fill('')
  await secret.fill('test-only-input')
  assert.equal(await page.locator('[aria-invalid=true]').count(), 0)
  await submit.click()
  await page.getByText(/未收到注册结果/).waitFor()
  await page.waitForTimeout(700)
  assert.equal(calls['auth/login'], 1)
  assert.equal(calls['auth/register'], 1)
  assert.equal(await page.getByText('注册成功').count(), 0)
  assert.equal(await page.evaluate(() => localStorage.getItem('foodsec_token')), null)
  console.log('Mobile layout and single submission on lost login and truncated registration')

  // An explicit rejection is different from a lost acknowledgement.
  const registerPath = '**/api/auth/register'
  const rejected = '暂时无法核实账号状态，请稍后重试'
  await page.route(registerPath, route => route.fulfill({status:503, json:{code:503, message:rejected}}))
  await submit.click()
  await page.getByText(rejected, { exact:true }).waitFor()
  await page.unroute(registerPath)
  await page.route(registerPath, route => ok(route, { id: 41, username: 'network-test', role: 'STUDENT' }))
  const registration = page.waitForResponse(r => r.url().endsWith('/api/auth/register'))
  await submit.click()
  await registration
  await page.getByText(/未收到注册结果/).first().waitFor()
  assert.equal(await page.getByText(/注册成功，账号已填好/).count(), 0)
  assert.equal(await secret.inputValue(), 'test-only-input')
  await page.unroute(registerPath)
  console.log('Explicit service rejection and incomplete registration kept separate')

  await page.locator('#reg-realname').fill('测'.repeat(51))
  await page.locator('#reg-dept').fill('测'.repeat(101))
  await page.locator('#reg-email').fill('incomplete@')
  await submit.click()
  assert.equal(await page.locator('form [aria-invalid=true]').count(),3)
  assert.equal(await page.evaluate(() => document.activeElement.id), 'reg-realname')
  assert.equal(calls['auth/register'],1)
  await checkWidth()
  await page.locator('#reg-realname').fill('')
  await page.locator('#reg-dept').fill('')
  await page.locator('#reg-email').fill('')
  await phone.fill('139 0000 0000')
  let submissions = 0
  await page.route(registerPath, async route => {
    submissions++
    assert.equal(route.request().postDataJSON().phone, '13900000000')
    await ok(route, {id:41,username:'network-test',role:'STUDENT',recoveryCode:Array(8).fill('AAAA').join('-')})
  })
  await page.locator('form').evaluate(f => {f.requestSubmit(); f.requestSubmit()})
  const registrationDialog = page.getByRole('dialog')
  await registrationDialog.getByText('注册成功，请保存恢复码').waitFor()
  assert.ok(page.url().endsWith('/register'))
  assert.ok(await registrationDialog.evaluate(el => el.scrollWidth <= el.clientWidth + 1))
  assert.equal(await secret.inputValue(), '')
  await page.keyboard.press('Escape')
  await registrationDialog.getByText(/关闭后无法再次查看/).waitFor()
  await registrationDialog.getByRole('button', {name: '已保存，返回登录'}).click()
  await page.getByText(/注册成功，账号已填好/).waitFor()
  assert.equal(await registrationDialog.count(),0)
  assert.equal(submissions,1)
  assert.equal(await username.inputValue(), 'network-test')
  assert.equal(await page.locator('#auth-password').inputValue(), '')
  await page.unroute(registerPath)
  console.log('Optional fields, formatted mobile number and double submit passed')

  await page.route('**/api/auth/login', route => ok(route, {token:'mock-session',user:{}}))
  await page.locator('#auth-password').fill('test-only-input')
  await submit.click()
  await page.getByText(/未收到登录结果/).first().waitFor()
  assert.equal(await page.evaluate(() => localStorage.getItem('foodsec_token')),null)
  await page.unroute('**/api/auth/login')
  console.log('No new session from an incomplete login')

  await page.setViewportSize({width: 1440, height: 900})
  await page.evaluate(() => localStorage.setItem('foodsec_token', 'test-session'))
  await page.goto(root)
  await page.getByText('页面未能加载').waitFor()
  assert.equal(calls['auth/info'], 2)
  await page.getByRole('navigation', {name:'饮食导航'}).getByRole('link', {name: '食品库'}).click()
  await page.getByText('页面未能加载').waitFor({state: 'detached'})
  await page.locator('main').getByText('正在加载页面…').waitFor({state: 'detached'})
  assert((await page.locator('main').innerText()).length > 20)
  assert.deepEqual(errors, [])
  console.log('Recovered session on 503 and kept navigation available after a failed module')

  // A new tab may sign out during the short backoff. No stale credential can be replayed.
  const info = '**/api/auth/info'
  let interrupted = 0
  await page.route(info, route => {
    interrupted++
    return route.fulfill({status: 503})
  })
  const unavailable = page.waitForResponse(r => r.status() === 503)
  await page.goto(root, {waitUntil: 'domcontentloaded'})
  await unavailable
  await page.evaluate(() => {
    localStorage.removeItem('foodsec_token')
    window.dispatchEvent(new StorageEvent('storage', {key: 'foodsec_token'}))
  })
  await username.waitFor()
  await page.waitForTimeout(700)
  assert.equal(interrupted, 1)
  await page.unroute(info)
  console.log('No retry after sign-out')

  let logoutCalls = 0
  await page.route('**/api/auth/logout', route => {
    logoutCalls++
    assert.equal(route.request().headers().authorization, 'Bearer logout-test')
    return route.fulfill({contentType: 'application/json', body: '{"code":200,'})
  })
  await page.evaluate(() => localStorage.setItem('foodsec_token', 'logout-test'))
  await page.goto(root + 'management')
  await page.getByRole('button', {name: /network-test/}).click()
  await page.getByRole('menuitem', {name: '退出登录'}).click()
  await username.waitFor()
  await page.getByText('未能确认服务器已注销这次登录。').waitFor()
  assert.equal(await page.evaluate(() => localStorage.getItem('foodsec_token')), null)
  assert.equal(logoutCalls, 1)
  console.log('Cleared local session and warned on incomplete logout response')

  await page.route('**/*.css', route => route.abort(), {times: 1})
  await page.reload()
  await page.getByText(/页面样式加载失败/).waitFor()
  await retry.click()
  await username.waitFor()
  assert.deepEqual(errors, [])
  console.log('Recovered from a failed stylesheet by reloading')
}

chromium.launch({channel: 'chrome', headless: true, args: ['--no-proxy-server']})
  .then(async browser => {
    try { await check(browser) } finally { await browser.close() }
  })
  .catch(error => { console.error(error); process.exitCode = 1 })
