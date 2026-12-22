// Only for the throwaway fs-qa252 stack. Never read credentials from a public or development site.
const { chromium } = require('playwright')
const assert = require('node:assert/strict')
const crypto = require('node:crypto')
const { device, enroll, header, origin, root, sign } = require('./owner-device.cjs')
const confirm = Symbol('approve this change only')
let page
const user = { username: 'safe_' + crypto.randomBytes(5).toString('hex'), password: crypto.randomBytes(16).toString('hex') }
const wait = ms => new Promise(resolve => setTimeout(resolve,ms))
async function api(route, token, body, status = 200, confirmation, method = body ? 'POST' : 'GET') {
  if (confirmation === confirm) {
    const challenge = await api(route,token,body,428,null,method)
    confirmation = await header(page,challenge)
  }
  const headers = {'Content-Type':'application/json', Origin:origin}
  if (token) headers.Authorization = 'Bearer ' + token
  if (confirmation) headers['X-Owner-Confirmation'] = confirmation
  if (method !== 'GET') await wait(560)
  const response = await fetch(root + '/api/' + route, { method, headers, body: body && JSON.stringify(body), redirect: 'error' })
  const data = await response.json().catch(() => ({}))
  assert.equal(data.code ?? response.status, status, method + ' ' + route + ' returned ' + (data.code ?? response.status))
  return data.data
}

async function main(browser) {
  const owner = {username:'admin', password:crypto.randomBytes(20).toString('hex')}
  await api('auth/login',null,owner,401)
  page = await device(browser)
  const errors = []
  page.on('pageerror', e => errors.push(e.name))
  const token = await enroll(page)
  assert(token)
  await api('auth/login',null,{ ...owner, otp:'000000' },401)
  await page.getByText(/条账户安全提醒/).first().waitFor()
  const alerts = await api('admin/site/alerts',token)
  assert(alerts.unread >= 2)
  await api('admin/site/alerts/' + alerts.latest + '/ack',token,{})
  assert.equal((await api('admin/site/alerts',token)).unread,0)
  console.log('Mobile owner login, password and legacy OTP rejection and persistent alerts passed')

  const account = await api('auth/register',null,{ ...user, role:'ADMIN' })
  const id = account.id
  assert.equal(account.role,'STUDENT')
  const personal = (await api('auth/login',null,user)).token
  for (const route of ['alerts','changes','archived-jobs']) await api('admin/site/'+route,personal,null,403)
  await api('health-profile/save',personal,{userId:id,allergens:'qa-only'})
  await api('health-profile/admin/users',token,null,403)
  for (const route of ['health-profile/'+id,'health-profile/members?userId='+id,'warning/history/'+id]) {
    await api(route,token,null,403)
  }
  await api('health-profile/'+id,token,null,403,null,'DELETE')
  assert.equal((await api('health-profile/'+id,personal)).allergens,'qa-only')
  const stall = (await api('stall/list',token))[0]
  const toggle = 'stall/'+stall.id+'/status?status='
  const wrongTarget = await header(page,await api(toggle+(1-stall.status),token,{},428))
  await api(toggle+stall.status,token,{},403,wrongTarget)
  await api(toggle+(1-stall.status),token,{},403,wrongTarget)
  await api(toggle+(1-stall.status),token,{},403,'x'.repeat(40))
  assert.equal((await api('stall/'+stall.id,token)).status,stall.status)
  const signed = await header(page,await api(toggle+(1-stall.status),token,{},428))
  await api(toggle+(1-stall.status),token,{},200,signed)
  await api(toggle+(1-stall.status),token,{},403,signed)
  console.log('Per-action challenge, wrong target, one-time proof and legacy confirmation rejection passed')
  const diff = (await api('admin/site/changes',token)).records[0]
  assert.equal(diff.action,'STALL_STATUS')
  assert.equal(JSON.parse(diff.beforeState).status,stall.status)
  assert.equal(JSON.parse(diff.afterState).status,1-stall.status)
  assert(!JSON.stringify(diff).includes(signed))
  const undo = 'admin/site/changes/'+diff.id+'/undo'
  await api(undo,token,{},428)
  await api(undo,token,{},200,confirm)
  await api(undo,token,{},409,confirm)
  assert.equal((await api('stall/'+stall.id,token)).status,stall.status)
  const dish = await api('dish/1',token)
  const edit = { ...dish.dish, dishName: 'QA' + dish.dish.dishName, ingredients: dish.relations }
  await api('dish/1',token,edit,200,confirm,'PUT')
  const previous = (await api('admin/site/changes',token)).records[0]
  assert.equal(previous.action,'DISH_EDIT')
  await api('admin/site/changes/'+previous.id+'/undo',token,{},200,confirm)
  assert.equal((await api('dish/1',token)).dish.dishName,dish.dish.dishName)
  console.log('Stall and full recipe rollback, stale undo rejection passed')
  const policy = await api('ai-governance/policy',token)
  await api('ai-governance/policy',token,policy,428)
  await api('ai-governance/policy',token,policy,200,confirm)
  console.log('Self-only health records, denied writes, policy and recorded changes passed')

  const job = await api('job-position',token,{title:user.username},200,confirm)
  await api('job-position/'+job.id,token,null,428,null,'DELETE')
  await api('job-position/'+job.id,token,null,200,confirm,'DELETE')
  assert(!(await api('job-position/list',personal)).some(item => item.id===job.id))
  await page.goto(root+'/management?tab=site&view=changes')
  const button = name => page.getByRole('button',{name,exact:true})
  await button('恢复岗位').first().click()
  await page.getByRole('button',{name:'用通行密钥确认'}).click()
  await page.getByText('岗位已恢复',{exact:true}).first().waitFor()
  assert((await api('job-position/list',personal)).some(item => item.id===job.id))
  await api('admin/site/archived-jobs/'+job.id+'/restore',token,{},409,confirm)
  await page.locator('details').first().click()
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth+1))
  assert.deepEqual(errors,[])
  await api('admin/site/force-logout',token,{id,accessVersion:0},428)
  await api('admin/site/force-logout',token,{id,accessVersion:0},200,confirm)
  await api('auth/info',personal,null,401)
  await api('admin/site/force-logout',token,{id,accessVersion:0},409,confirm)
  console.log('Archive, UI restore, conflict protection, mobile history, forced logout passed')

  const scan = { requestId: crypto.randomUUID(), envTemp:35, storageHours:8, maxDishes:2 }
  const preview = await api('ai-governance/batch-scan',token,scan)
  assert.equal(preview.createdWorkOrders,0)
  assert.equal(preview.reviewRequiredRecords,0)
  await api('ai-governance/batch-scan',token,{...scan,autoCreateWorkOrders:true},428)
  const body = {requestId:crypto.randomUUID(),dishId:1,currentEnvTemp:22,currentStorageHours:3}
  await api('ml-inspection/run',token,body,428)
  const saved = await api('ml-inspection/run',token,body,200,confirm)
  const replay = await api('ml-inspection/run',token,body,200,confirm)
  assert.equal(saved.inspectionId,replay.inspectionId)
  const logged = await api('admin/site/changes',token)
  assert(logged.records.some(item => item.action==='INSPECT_DISH' && item.targetId===saved.inspectionId))
  assert(!JSON.stringify(logged).includes('qa-only'))
  console.log('Read-only scan, privileged inspection, audit and idempotent replay passed')
  const next = await api('auth/passkey/finish',null,await sign(page,await api('auth/passkey/start',null,{})))
  await api('auth/info',token,null,401)
  const self = (await api('admin/site/accounts?role=ADMIN',next.token)).records
  assert.equal(self.length,1)
  assert.equal(self[0].id,1)
  await api('admin/site/force-logout',next.token,{id:1,accessVersion:self[0].accessVersion},200,confirm)
  await api('auth/info',next.token,null,401)
  console.log('Single owner, session replacement and all-device revocation passed')
}
;(async () => {
  const browser = await chromium.launch({channel:'chrome', headless:true, args:['--no-proxy-server']})
  try { await main(browser) } finally { await browser.close() }
})().catch(error => { console.error(error.message.slice(0,320)); process.exitCode = 1 })
