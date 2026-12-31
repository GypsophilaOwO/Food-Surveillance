// Only the disposable, loopback-bound fs-qa252 stack. owner-device checks the port and test volume.
const { chromium } = require('playwright')
const { randomBytes } = require('node:crypto')
const assert = require('node:assert/strict')
const { root, origin, device, enroll, header, permit } = require('./owner-device.cjs')

const pause = ms => new Promise(resolve => setTimeout(resolve, ms))
const secret = () => randomBytes(16).toString('hex')
const username = 'qa_' + secret().slice(0, 14)
const initial = secret(), changed = secret(), recovered = secret(), merchant = secret()
const endpoint = 'auth/password/'
const button = (page, name) => page.getByRole('button', { name, exact: true })
const modal = page => page.getByRole('dialog')
let stage = 'start'

async function send(path, token, body, proof) {
  const headers = { 'Content-Type': 'application/json', Origin: origin }
  if (token) headers.Authorization = 'Bearer ' + token
  if (proof) headers['X-Owner-Confirmation'] = proof
  const res = await fetch(root + '/api/' + path, {
    method: body ? 'POST' : 'GET', headers, body: body && JSON.stringify(body), redirect: 'error',
  })
  const result = await res.json().catch(() => ({ code: res.status }))
  if (result.data?.recoveryCode) assert.ok(res.headers.get('cache-control')?.split(/,\s*/).includes('no-store'))
  return result
}
async function api(path, token, body, expected = 200, proof) {
  if (body) await pause(path.startsWith('auth/') ? 5100 : 580)
  const result = await send(path, token, body, proof)
  assert.equal(result.code, expected, path + ' returned ' + result.code + ', expected ' + expected)
  return result.data
}
async function receipt(page) {
  await modal(page).locator('code').waitFor()
  const code = await modal(page).locator('code').textContent()
  assert.ok(/^[0-9A-F]{4}(-[0-9A-F]{4}){7}$/.test(code))
  assert.ok(await modal(page).evaluate(d => d.scrollWidth <= d.clientWidth + 1))
  assert.ok(await page.evaluate(value =>
    ![location.href, JSON.stringify(localStorage), JSON.stringify(sessionStorage)].some(x => x.includes(value)), code))
  return code
}
async function form(page) {
  await page.getByRole('button', { name: /账号菜单/ }).click()
  await page.getByRole('menuitem', { name: '密码与恢复码' }).click()
  await modal(page).waitFor()
}
async function setPassword(page, password) {
  for (const label of ['新密码', '确认新密码'])
    await modal(page).getByLabel(label, { exact: true }).fill(password)
}

async function run(browser) {
  stage = 'QA registration'
  const owner = await device(browser)
  const admin = await enroll(owner, permit(true))
  const ownerCall = async (path, payload, status) => {
    const challenge = await api(path, admin, payload, 428)
    return api(path, admin, payload, status, await header(owner, challenge))
  }
  await pause(5100)
  const signup = await browser.newPage({ viewport: { width: 1440, height: 900 } })
  signup.setDefaultTimeout(12000)
  await signup.goto(root + '/register')
  await signup.fill('#reg-username', username)
  await signup.fill('#reg-password', secret())
  const returned = signup.waitForResponse(r => r.url().endsWith('/api/auth/register'))
  await signup.locator('form button[type=submit]').click()
  const response = await returned
  assert.ok(response.headers()['cache-control']?.split(/,\s*/).includes('no-store'))
  const user = (await response.json()).data
  assert.deepEqual(Object.keys(user).sort(), ['id','recoveryCode','role','username'])
  assert.equal(user.role, 'STUDENT')
  const code = await receipt(signup)
  assert.ok(user.recoveryCode === code)
  assert.ok(signup.url().endsWith('/register'))
  assert.ok(await signup.evaluate(() => !localStorage.getItem('foodsec_token')))
  await button(signup, '已保存，返回登录').click()
  await signup.waitForURL(root + '/login')
  assert.equal(await signup.inputValue('#auth-username'), username)
  assert.ok(!(await signup.inputValue('#auth-password')))
  assert.equal(await modal(signup).count(), 0)
  await signup.close()
  await api('auth/register', null, { username, password: secret() }, 400)
  const firstReset = await api(endpoint + 'reset', null, { username, recoveryCode: code, newPassword: initial })
  assert.ok(firstReset.recoveryCode !== code)
  await api(endpoint + 'reset', null, { username, recoveryCode: code, newPassword: secret() }, 400)
  console.log('Registration returned a single-use code, duplicate registration preserved it, reset before first login passed')
  const login = (password, status) => api('auth/login', null, { username, password }, status)
  const first = await login(initial)
  const account = async () => (await api('admin/site/accounts?keyword=' + username, admin)).records[0]
  const access = async () => ({ id: user.id, accessVersion: (await account()).accessVersion })
  const reset = (recoveryCode, newPassword, status, name = username) =>
    api(endpoint + 'reset', null, { username: name, recoveryCode, newPassword }, status)
  assert.equal(first.user.role, 'STUDENT')
  assert.ok(!('recoveryCode' in first.user) && !('recoveryCode' in first))
  assert.ok(!('recoveryCode' in await api('auth/info', first.token)))
  stage = 'mobile credentials'
  const mobile = await browser.newPage({ viewport: { width: 320, height: 700 }, isMobile: true, hasTouch: true })
  mobile.setDefaultTimeout(11000)
  await mobile.goto(root + '/login')
  await mobile.fill('#auth-username', username)
  await mobile.fill('#auth-password', initial)
  await button(mobile, '进入食安厨房').click()
  await form(mobile)
  await button(mobile, '个人恢复码').click()
  await modal(mobile).getByLabel('当前密码').fill(secret())
  await button(mobile, '生成恢复码').click()
  await modal(mobile).getByText(/当前密码不正确/).waitFor()
  await modal(mobile).getByLabel('当前密码').fill(initial)
  await button(mobile, '生成恢复码').click()
  const personal = await receipt(mobile)
  await button(mobile, '我已保存').click()
  await api('auth/info', first.token)
  stage = 'password change'
  await form(mobile)
  await modal(mobile).getByLabel('当前密码').fill(initial)
  await setPassword(mobile, changed)
  await button(mobile, '确认修改密码').click()
  const rotated = await receipt(mobile)
  assert.ok(rotated !== personal)
  await button(mobile, '已保存，返回登录').click()
  assert.ok(await mobile.evaluate(() => !localStorage.getItem('foodsec_token')))
  await api('auth/info', first.token, null, 401)
  await login(initial, 401)
  const second = await login(changed)
  await reset(personal, recovered, 400)
  console.log('Mobile issue and change passed, old login, password and code rejected')

  stage = 'mobile reset'
  await mobile.fill('#auth-username', 'admin')
  assert.equal(await button(mobile, '忘记密码？').count(), 0)
  await mobile.fill('#auth-username', username)
  await button(mobile, '忘记密码？').click()
  await modal(mobile).getByLabel('恢复码', { exact: true }).fill(rotated.toLowerCase().replaceAll('-', ' '))
  await setPassword(mobile, recovered)
  await button(mobile, '重设密码').click()
  const saved = await receipt(mobile)
  await button(mobile, '已保存，返回登录').click()
  await api('auth/info', second.token, null, 401)
  await reset(rotated, secret(), 400)
  const third = await login(recovered)
  await api('admin/site/recovery', third.token, await access(), 403)
  await api(endpoint + 'change', admin, { currentPassword: initial, newPassword: secret() }, 403)
  await reset(saved, secret(), 400, 'admin')
  await ownerCall('admin/site/recovery', { id: 1, accessVersion: 0 }, 400)
  console.log('Reset, single use, owner exclusion and user permissions passed')

  stage = 'store assignment'
  await ownerCall('auth/merchant/assign', { ...await access(), username, previousStallId: null, stallId: 1 })
  await reset(saved, secret(), 400)
  const staff = await login(recovered)
  assert.equal(staff.user.role, 'STALL_STAFF')
  await api('admin/site/recovery', staff.token, await access(), 403)
  await mobile.evaluate(token => localStorage.setItem('foodsec_token', token), staff.token)
  await mobile.goto(root + '/')
  await form(mobile)
  await button(mobile, '个人恢复码').click()
  await modal(mobile).getByLabel('当前密码').fill(recovered)
  await pause(5100)
  await button(mobile, '生成恢复码').click()
  const storeCode = await receipt(mobile)
  await mobile.close()
  stage = 'assisted recovery with owner verification'
  await owner.setViewportSize({ width: 1440, height: 900 })
  await owner.goto(root + '/management?tab=site')
  await owner.getByRole('button', { name: /账号菜单/ }).click()
  assert.equal(await owner.getByRole('menuitem', { name: '密码与恢复码' }).count(), 0)
  await owner.keyboard.press('Escape')
  await owner.getByLabel('搜索用户名').fill(username)
  await button(owner.locator('li').filter({ hasText: username }), '协助找回').click()
  assert.ok(await button(owner, '用通行密钥确认签发').isDisabled())
  await modal(owner).getByRole('checkbox').check()
  await button(owner, '用通行密钥确认签发').click()
  await button(owner, '用通行密钥确认').click()
  const temporary = await receipt(owner)
  await modal(owner).getByRole('button', { name: '关闭', exact: true }).first().click()
  await reset(temporary, merchant, 200)
  await api('auth/info', staff.token, null, 401)
  await reset(temporary, secret(), 400)
  await reset(storeCode, secret(), 400)
  const result = await login(merchant)
  assert.equal(result.user.role, 'STALL_STAFF')
  assert.equal(result.user.stallId, 1)
  console.log('Passkey-assisted recovery passed, preserved store, revoked old codes and session')

  stage = 'concurrent redemption'
  const finalPassword = secret()
  const issued = await api(endpoint + 'change', result.token, { currentPassword: merchant, newPassword: finalPassword })
  await pause(10500)
  const request = { username, recoveryCode: issued.recoveryCode, newPassword: secret() }
  const race = await Promise.all([send(endpoint + 'reset', null, request), send(endpoint + 'reset', null, request)])
  assert.deepEqual(race.map(x => x.code).sort(), [200, 400])
  const audit = await api('admin/site/events?size=50&subjectId=' + user.id, admin)
  for (const event of ['PASSWORD_RESET', 'PASSWORD_CHANGED', 'RECOVERY_ASSIST', 'RECOVERY_CREATED', 'PASSWORD_CHECK_FAILED'])
    assert.ok(audit.records.some(item => item.action === event))
  const auditText = JSON.stringify(audit)
  for (const value of [code, firstReset.recoveryCode, personal, rotated, saved, temporary, initial, changed, recovered, merchant])
    assert.ok(!auditText.includes(value))
  console.log('Two simultaneous uses produced one success. Credential-free audit events present.')
}
;(async () => {
  const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--no-proxy-server'] })
  try { await run(browser) } finally { await browser.close() }
})().catch(error => {
  console.error(stage, error.name, error.message.split('\n')[0].slice(0, 130), error.stack.split('\n').find(l => l.includes(' at ') && l.includes('password.browser.cjs')))
  process.exitCode = 1
})
