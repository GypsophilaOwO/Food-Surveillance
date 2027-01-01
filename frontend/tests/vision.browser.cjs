// Private, fixed-denominator photo regression on the disposable loopback stack.
// node frontend/tests/vision.browser.cjs <sample directory> <new results.json>
const { chromium } = require('playwright')
const { execFileSync } = require('node:child_process')
const crypto = require('node:crypto')
const assert = require('node:assert/strict')
const path = require('node:path')
const fs = require('node:fs')
const root = 'http://127.0.0.1:19270/food'
const held = path.resolve(process.argv[2])
const output = path.resolve(process.argv[3])
const samples = fs.readFileSync(path.join(held, 'references.jsonl'), 'utf8').trim().split(/\r?\n/).map(JSON.parse)
assert.equal(new Set(samples.map(r => r.id)).size, samples.length)
assert.equal(new Set(samples.map(r => r.sha256)).size, samples.length)
assert(!fs.existsSync(output), 'Use a new output path')
function docker(...args) {
  return execFileSync('docker', args, { encoding: 'utf8', windowsHide: true }).trim()
}
assert.equal(docker('port', 'fs-qa270-frontend-1', '80/tcp'), '127.0.0.1:19270')
assert.equal(docker('inspect', 'fs-qa270-mysql-1', '--format', '{{range .Mounts}}{{.Name}}{{end}}'), 'fs-qa270_mysql_data')

async function check(browser) {
  const ctx = await browser.newContext({viewport:{width:390,height:850},isMobile:true,hasTouch:true})
  const page = await ctx.newPage()
  page.setDefaultTimeout(45000)
  const errors = []
  const results = {}
  page.on('pageerror', error => errors.push(error.name))
  await page.route('**/*', route => {
    const url = route.request().url()
    return url.startsWith(root + '/') || /^(blob|data):/.test(url) ? route.continue() : route.abort()
  })
  const user = {username:'lab' + crypto.randomBytes(7).toString('hex'),password:crypto.randomBytes(18).toString('hex')+'Aq'}
  const signup = await ctx.request.post(root + '/api/auth/register', {data:user, maxRedirects:0})
  assert.equal(signup.status(), 200)
  assert.equal((await signup.json()).code, 200)
  await page.goto(root + '/login')
  await page.locator('[autocomplete=username]:visible').first().fill(user.username)
  await page.locator('[autocomplete=current-password]:visible').first().fill(user.password)
  await page.locator('button[type=submit]:visible').first().click()
  await page.getByRole('link', {name:'扫条码 · 查配料'}).click()
  const panel = page.getByRole('region', {name:'包装定位'})
  const checkedKinds = new Set()
  for (const {id, sha256} of samples) {
    assert.match(id, /^[a-zA-Z0-9_-]+$/)
    const file = path.join(held, 'images', id + '.jpg')
    assert.equal(crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex'), sha256)
    const start = Date.now()
    const pending = page.waitForResponse(r => r.url().endsWith('/scan-label-image'), {timeout:47000})
    await page.getByLabel('从相册选择', {exact:true}).setInputFiles(file)
    const response = await pending
    const obj = await response.json()
    const {hasIngredientList, packageVision:vision, mlPrediction, personalHealthCheck} = obj.data ?? {}
    if (!hasIngredientList) assert.ok(!mlPrediction && !personalHealthCheck)
    if (vision) {
      await panel.getByRole('status').waitFor()
      if (vision.category) await panel.getByText(vision.category, {exact:false}).waitFor()
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1))
      assert.equal(vision.version, '2.7.0')
      assert.equal(hasIngredientList, !!mlPrediction)
      for (const [i, marker] of vision.markers.entries()) {
        if (checkedKinds.has(marker.kind)) continue
        await panel.getByRole('button').nth(i).click()
        await panel.getByRole('button', {name:'查看全图'}).click()
        checkedKinds.add(marker.kind)
      }
    }
    // Never retain OCR lines, uploaded bytes, credentials or personal results.
    results[id] = {vision,hasIngredientList,code:obj.code,ms:Date.now()-start}
    console.log(Object.keys(results).length, obj.code, results[id].ms, vision?.view)
  }
  fs.writeFileSync(output, JSON.stringify(results, null, 2), {flag:'wx'})
  assert.deepEqual(errors, [])
  assert(Object.values(results).every(r => r.code === 200 && r.vision))
}

;(async () => {
  const browser = await chromium.launch({channel:'chrome',headless:true,args:['--no-proxy-server']})
  try { await check(browser) } finally { await browser.close() }
})().catch(error => { console.error(error.message.substring(0,200)); process.exitCode = 1 })
