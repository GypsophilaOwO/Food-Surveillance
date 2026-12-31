// Destructive checks for a disposable local Compose project only. No public mode.
const assert = require('node:assert/strict')
const crypto = require('node:crypto')
const fs = require('node:fs')
const path = require('node:path')
const { chromium } = require('playwright')

const { device, enroll, header, origin, root } = require('./owner-device.cjs')
const { checkNavigation, checkRoleHome } = require('./site-navigation.cjs')
const qa = fs.realpathSync(path.resolve(__dirname, '../../target/qa252/lab'))
let authenticator, ownerToken
const username = 'test_' + crypto.randomBytes(6).toString('hex')
const password = crypto.randomBytes(15).toString('hex')
const delay = ms => new Promise(resolve => setTimeout(resolve, ms))

async function api(route, token, body, expected = 200, challengeOnly = false) {
  const headers = { 'Content-Type': 'application/json', Origin:origin }
  if (!challengeOnly && token && token === ownerToken && ['admin/site/status','auth/merchant/assign'].includes(route)) {
    headers['X-Owner-Confirmation'] = await header(authenticator,await api(route, token, body, 428, true))
  }
  if (token) headers.Authorization = 'Bearer ' + token
  if (body) await delay(550)
  const res = await fetch(root + '/api/' + route, {
    headers, redirect: 'error', method: body ? 'POST' : 'GET', body: body ? JSON.stringify(body) : undefined,
  })
  const result = await res.json().catch(() => ({}))
  assert.equal(result.code ?? res.status, expected, route + ' returned ' + (result.code ?? res.status))
  return result.data
}
const login = (expected, user = username, pass = password) => api('auth/login', null, { username: user, password: pass }, expected)

async function render(browser, token, role) {
  const admin = role === 'ADMIN'
  const page = admin ? authenticator : await browser.newPage({ viewport: { width: 1440, height: 940 } })
  await page.setViewportSize({width:1440,height:940})
  page.setDefaultTimeout(11000)
  await page.addInitScript(t => localStorage.setItem('foodsec_token', t), token)
  const privateReads = []
  if (!admin) page.on('request', r => {
    if (r.url().includes('/api/admin/site/')) privateReads.push(r.method())
  })
  await checkRoleHome(page, role)
  await page.goto(root + '/management?tab=site&view=events', { waitUntil: 'domcontentloaded' })
  await page.getByRole('tab', { name: /档口档案/ }).waitFor()
  const tab = page.getByRole('tab', { name: '账号与审计' })
  if (!admin) {
    await page.getByRole('heading', { name: '餐饮档口与进口专柜档案' }).waitFor()
    assert.equal(await tab.count(), 0)
    assert.equal(await page.getByText('网站运行概况').count(), 0)
    await checkNavigation(page, role)
    assert.deepEqual(privateReads, [])
    await page.close()
  } else {
    await tab.waitFor()
    await checkNavigation(page, role)
    await page.goto(root + '/management?tab=site')
    await page.getByText('查询正常', { exact: true }).waitFor()
    await page.getByText('模型就绪', { exact: true }).waitFor()
    await page.getByText('受保护账号', { exact: true }).waitFor()
    return page
  }
}

async function main(browser) {
  authenticator = await device(browser)
  const admin = ownerToken = await enroll(authenticator)
  await api('admin/site/accounts', null, null, 401)
  await api('admin/site/accounts?size=51', admin, null, 400)
  for (const id of [1, 2]) await api('admin/site/status', admin, { id, suspended: true, accessVersion: 0 }, 400)
  const user = await api('auth/register', null, { username, password, role: 'ADMIN' })
  assert.equal(user.role, 'STUDENT')
  const id = user.id
  const read = async () => (await api('admin/site/accounts?keyword=' + username, admin)).records[0]
  const fresh = await read()
  assert(!fresh.lastLoginAt && !fresh.lastActiveAt && !fresh.active)
  assert.deepEqual(Object.keys(fresh).sort(), ['id','username','role','createdAt','stallId','stallName',
    'lastLoginAt','lastActiveAt','suspended','active','accessVersion'].sort())
  await login(401, username, 'wrong-' + password)
  const personal = (await login()).token
  assert.equal((await read()).active, 1)
  for (const endpoint of ['overview', 'accounts', 'events']) {
    await api('admin/site/' + endpoint, personal, null, 403)
  }
  await api('admin/site/status', personal, { id, suspended: true, accessVersion: 0 }, 403)
  await render(browser, personal, 'STUDENT')
  console.log('Role isolation, protected accounts, active user and registration passed')

  const page = await render(browser, admin, 'ADMIN')
  async function confirmOwner() {
    await button('用通行密钥确认').click()
  }
  const errors = []
  page.on('pageerror', err => errors.push(err.name))
  const button = name => page.getByRole('button', { name, exact: true })
  const capture = async name => {
    for (const width of [1440, 390]) {
      await page.setViewportSize({ width, height: 960 })
      await page.waitForTimeout(200)
      assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), name + ' overflow')
      if (process.env.FS_QA_CAPTURE) await page.screenshot({ path: path.join(qa, '..', name + width + '.png') })
    }
  }
  await page.getByRole('searchbox', { name: '搜索用户名' }).fill(username)
  await page.getByText(username, { exact: true }).waitFor()
  await capture('accounts')
  await button('停用').click()
  await button('确认停用').click()
  await confirmOwner()
  await button('恢复').waitFor()
  assert.equal((await read()).active, 0)
  const permission = { id, username, previousStallId: null, stallId: 1, accessVersion: fresh.accessVersion }
  await api('auth/merchant/assign', admin, permission, 409)
  await api('auth/info', personal, null, 401)
  await login(401)
  await api('admin/site/status', admin, { id, suspended: false, accessVersion: 0 }, 409)
  await button('恢复').click()
  await button('确认恢复').click()
  await confirmOwner()
  await button('停用').waitFor()
  await api('auth/merchant/assign', admin, permission, 409)
  await api('auth/info', personal, null, 401)
  const restored = (await login()).token
  await button('门店权限').click()
  page.once('dialog', dialog => dialog.accept())
  await page.getByLabel('绑定门店', { exact: true }).selectOption('1')
  await button('确认绑定').click()
  await confirmOwner()
  await page.getByText(/店家 · #/).waitFor()
  await api('auth/info', restored, null, 401)
  const staff = await login()
  assert.equal(staff.user.stallId, 1)
  assert.equal(staff.user.role, 'STALL_STAFF')
  for (const endpoint of ['overview', 'accounts', 'events', 'changes', 'alerts']) {
    await api('admin/site/' + endpoint, staff.token, null, 403)
  }
  await render(browser, staff.token, 'STALL_STAFF')
  const current = await api('auth/merchant/lookup', admin, { username })
  assert.equal(current.accessVersion, 3)
  const changed = await api('auth/merchant/assign', admin, {
    ...permission, previousStallId: 1, stallId: null, accessVersion: current.accessVersion,
  })
  assert.equal(changed.accessVersion, 4)
  await api('auth/merchant/assign', admin, { ...permission, accessVersion: 2 }, 409)
  await api('auth/info', staff.token, null, 401)
  await api('auth/info', restored, null, 401)
  const again = await login()
  assert.equal(again.user.role, 'STUDENT')
  await api('auth/logout', again.token, {})
  await api('auth/info', again.token, null, 401)
  console.log('Suspension, restoration, stale request, store changes and logout passed')

  const history = await api('admin/site/events?size=50&subjectId=' + id, admin)
  assert.deepEqual(history.records.map(e => e.action).reverse(), [
    'REGISTER', 'RECOVERY_CREATED', 'LOGIN_FAILED', 'LOGIN_SUCCESS', 'SUSPEND', 'LOGIN_DISABLED', 'RESTORE',
    'LOGIN_SUCCESS', 'ASSIGN', 'LOGIN_SUCCESS', 'UNASSIGN', 'LOGIN_SUCCESS', 'LOGOUT',
  ])
  assert.equal(history.records.filter(row => row.operatorName === 'admin').length, 4)
  assert(!JSON.stringify(history).includes(password))
  const failed = await api('admin/site/events?subjectId=' + id + '&action=LOGIN_FAILED', admin)
  assert.equal(failed.total, 1)
  const more = await api('admin/site/events?size=2&page=2&subjectId=' + id, admin)
  assert.deepEqual(more.records, history.records.slice(2, 4))
  const metrics = await api('admin/site/overview', admin)
  assert(metrics.active >= 2 && metrics.redis && metrics.rejected >= 2 && metrics.successful >= 5)
  await button('查看记录').click()
  await page.locator('ol').getByText('主动退出', { exact: true }).first().waitFor()
  await capture('events')
  await page.getByLabel('审计类型').selectOption('LOGIN_FAILED')
  await page.getByText('共 1 条记录').waitFor()
  await page.route('**/api/admin/site/accounts**', r => r.fulfill({ status: 503, body: '' }))
  await button('账号管理').click()
  await page.getByText('账号列表加载失败，请重试。').waitFor()
  await page.unroute('**/api/admin/site/accounts**')
  await page.getByRole('alert').filter({ hasText: '账号列表' }).getByRole('button', { name: '重试' }).click()
  await page.getByText('受保护账号', { exact: true }).waitFor()
  assert.deepEqual(errors, [])
  console.log('Event details, pagination, metrics, responsive views and failure recovery passed')
}

;(async () => {
  const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--no-proxy-server'] })
  try { await main(browser) } finally { await browser.close() }
})().catch(error => { console.error(error.message.slice(0, 320)); process.exitCode = 1 })
