// Only address the disposable Windows QA site. Never export an authenticator's private key.
const assert = require('node:assert/strict')
const { execFileSync } = require('node:child_process')
const path = require('node:path')
assert.equal(process.env.FS_QA_PORT, '19252')
const origin = 'http://localhost:19252'
const root = origin + '/food'
const delay = ms => new Promise(resolve => setTimeout(resolve, ms))

function permit(recover = false) {
  const flags = ['-NoProfile', '-ExecutionPolicy', 'RemoteSigned', '-File',
    path.resolve(__dirname, 'qa-permit.ps1')]
  if (recover) flags.push('-Recover')
  const value = execFileSync('powershell.exe', flags, { encoding: 'utf8', windowsHide: true }).trim()
  if (!/^[a-f0-9]{32}$/.test(value)) throw Error('QA provisioning failed')
  return value
}

async function device(browser, synced = false) {
  const page = await browser.newPage({ viewport: { width: 390, height: 880 } })
  const session = await page.context().newCDPSession(page)
  await session.send('WebAuthn.enable')
  await session.send('WebAuthn.addVirtualAuthenticator', { options: {
    protocol: 'ctap2', ctap2Version: 'ctap2_1', transport: 'internal',
    hasResidentKey: true, hasUserVerification: true, isUserVerified: true,
    automaticPresenceSimulation: true, defaultBackupEligibility: synced, defaultBackupState: synced,
  } })
  page.setDefaultTimeout(12000)
  await page.goto(root + '/login')
  return page
}

async function sign(page, challenge) {
  return page.evaluate(async ({requestId,publicKey}) => {
    const key = await navigator.credentials.get({ publicKey: PublicKeyCredential.parseRequestOptionsFromJSON(publicKey) })
    return {requestId, credential:key.toJSON()}
  }, challenge)
}
async function header(page, data) {
  const proof = await sign(page, data.challenge)
  return Buffer.from(JSON.stringify(proof)).toString('base64url')
}

async function saveDevice(page, code = permit()) {
  await page.fill('#auth-username', 'admin')
  assert.equal(await page.locator('#auth-password').count(), 0)
  await page.getByRole('button', {name:'首次绑定或恢复设备'}).click()
  const input = page.locator('#owner-permit')
  assert.equal(await input.getAttribute('autocomplete'), 'one-time-code')
  assert.equal(await input.getAttribute('type'), 'text')
  await input.evaluate((element, value) => {
    const clipboardData = new DataTransfer()
    clipboardData.setData('text/plain',value)
    element.dispatchEvent(new ClipboardEvent('paste',{clipboardData, bubbles:true, cancelable:true}))
  },code)
  assert.equal(await input.inputValue(), '•'.repeat(32))
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1))
  await page.getByRole('button',{name:'保存通行密钥',exact:true}).click()
  await page.getByRole('button',{name:'确认绑定并登录'}).waitFor()
  assert.equal(await page.locator('#owner-permit').count(), 0)
  assert.equal(await page.evaluate(() => !!localStorage.getItem('foodsec_token')),false)
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1))
}
async function enroll(page, code = permit()) {
  const responses=[]
  const track = async res => {
    if(res.url().includes('/auth/passkey/')) {
      const reply = await res.json().catch(()=> ({}))
      responses.push([new URL(res.url()).pathname, res.status(), reply.code])
    }
  }
  page.on('response',track)
  try {
    await saveDevice(page, code)
    await page.getByRole('button',{name:'确认绑定并登录'}).click()
    await page.waitForURL(root + '/', {waitUntil:'domcontentloaded'})
  } catch (err) {
    throw Error('Binding failed ('+err.name+'), HTTP and API codes '+JSON.stringify(responses))
  } finally {page.off('response',track)}
  return page.evaluate(() => localStorage.getItem('foodsec_token'))
}
async function call(route, body, expected=200, source=origin, token) {
  // The disposable stack uses the same 12/minute account budget as the website.
  await delay(route.startsWith('auth/passkey/') ? 5200 : 560)
  const headers={'Content-Type':'application/json', Origin:source}
  if (token) headers.Authorization='Bearer '+token
  const res=await fetch(root+'/api/'+route,{headers,method:body?'POST':'GET',body:body && JSON.stringify(body),redirect:'error'})
  const result=await res.json().catch(()=>({}))
  assert.equal(result.code ?? res.status, expected, route+' got '+(result.code ?? res.status))
  return result.data
}
module.exports = {origin, root, permit, device, saveDevice, enroll, sign, header, call}
