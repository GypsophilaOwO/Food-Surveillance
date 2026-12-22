// Run only against the disposable local account stack. No host credentials or clipboard access.
const assert = require('node:assert/strict')
const { chromium } = require('playwright')
const { root, device, saveDevice } = require('./owner-device.cjs')

async function check(browser) {
  const page = await device(browser)
  const confirm = page.getByRole('button', { name: '确认绑定并登录' })
  const checks = []
  page.on('request', request => {
    if (request.url().includes('/auth/passkey/')) checks.push(request.url().split('/').pop())
  })
  await page.evaluate(() => {
    const original = navigator.credentials.get.bind(navigator.credentials)
    let cancel = true
    navigator.credentials.get = (...args) => {
      if (!cancel) return original(...args)
      cancel = false
      return Promise.reject(new DOMException('Cancelled', 'NotAllowedError'))
    }
  })
  await saveDevice(page)
  assert.deepEqual(checks, ['enroll', 'prove'])
  await confirm.click()
  await page.getByText(/尚未确认绑定/).waitFor()
  assert.deepEqual(checks, ['enroll', 'prove'])
  await confirm.click()
  await page.waitForURL(root + '/')
  assert.deepEqual(checks, ['enroll', 'prove', 'finish'])
  assert(await page.evaluate(() => !!localStorage.getItem('foodsec_token')))
  await page.close()
  console.log('Cancelled local prompt, second click completed the original binding with a single submission')

  const timeout = await device(browser)
  let submits = 0
  timeout.on('request', req => { if (req.url().endsWith('/passkey/finish')) submits++ })
  // Shorten the browser timer, retaining the real server-side ceremony and authenticator.
  await timeout.route('**/auth/passkey/prove', async route => {
    const response = await route.fetch()
    const json = await response.json()
    json.data.publicKey.timeout = 2500
    await route.fulfill({ response, json })
  })
  await saveDevice(timeout)
  await timeout.getByText(/确认时间已过/).waitFor()
  assert.equal(await timeout.locator('#owner-permit').inputValue(), '')
  assert.equal(submits, 0)
  await timeout.close()
  console.log('Expired approval returned to the empty binding form without requesting a login')

  const lost = await device(browser)
  let attempts = 0
  await lost.route('**/auth/passkey/finish', async route => {
    if (++attempts === 1) {
      const response = await route.fetch()
      assert.equal((await response.json()).code, 200)
      return route.abort()
    }
    await route.continue()
  })
  await saveDevice(lost)
  await lost.getByRole('button', { name: '确认绑定并登录' }).click()
  await lost.getByText(/未能确认绑定结果/).waitFor()
  assert.equal(attempts, 1)
  assert.equal(await lost.evaluate(() => !!localStorage.getItem('foodsec_token')), false)
  await lost.getByRole('button', { name: '使用通行密钥登录' }).click()
  await lost.waitForURL(root + '/')
  assert.equal(attempts, 2)
  await lost.close()
  console.log('Dropped confirmation response was not replayed. A fresh sign-in succeeded')
}

;(async () => {
  const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--no-proxy-server'] })
  try { await check(browser) } finally { await browser.close() }
})().catch(error => { console.error(error.message.slice(0, 260)); process.exitCode = 1 })
