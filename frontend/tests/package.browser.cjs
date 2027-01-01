// TEST_PACKAGE_UI=1 python -m scripts.test_trace_ui. Set FOOD_CATALOG_BASE for an additional live lookup.
const { chromium } = require('playwright')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')

// Encode an EAN-13 from its digits independently of the reader. No catalog data in the image.
async function image(page, barcode) {
  const data = await page.evaluate(barcode => {
    const canvas = document.createElement('canvas')
    canvas.width = 840
    canvas.height = 265
    const ctx = canvas.getContext('2d')
    ctx.fillStyle = '#fff'
    ctx.fillRect(0, 0, canvas.width, canvas.height)
    ctx.fillStyle = '#111'
    if (barcode === 'front') {
      ctx.fillStyle = '#178359'
      ctx.fillRect(0, 0, 840, 265)
      ctx.fillStyle = '#fff'
      ctx.font = 'bold 60px "Microsoft YaHei"'
      ctx.fillText('纯牛奶', 325, 140)
      ctx.font = '26px "Microsoft YaHei"'
      ctx.fillText('净含量 250 mL', 322, 204)
    } else if (barcode) {
      // 4006381333931. Leading 4 selects LGLLGG parity on the left.
      const left = ['0001101','0011001','0010011','0111101','0100011','0110001','0101111','0111011','0110111','0001011']
      const invert = s => [...s].map(v => v === '1' ? '0' : '1').join('')
      let bits = '101'
      ;[...'006381'].forEach((digit, i) => {
        bits += 'LGLLGG'[i] === 'L' ? left[digit] : [...invert(left[digit])].reverse().join('')
      })
      bits += '01010' + [...'333931'].map(digit => invert(left[digit])).join('') + '101'
      ;[...bits].forEach((bit,i) => { if (bit === '1') ctx.fillRect(135 + i * 6, 30, 6, 200) })
    } else {
      ctx.font = '32px "Microsoft YaHei"'
      ctx.fillText('配料表：生牛乳、白砂糖', 36, 81)
      ctx.fillText('本品与花生共用生产线。', 36, 161)
    }
    return canvas.toDataURL('image/png').split(',')[1]
  }, barcode)
  return {name:'sample.png', mimeType:'image/png', buffer:Buffer.from(data, 'base64')}
}

async function run() {
  const port = Number(process.env.TRACE_HTTP_PORT)
  assert.ok(port && process.env.TRACE_UI_PASSWORD)
  const csp = fs.readFileSync('nginx.conf', 'utf8').match(/Content-Security-Policy "(.+?)" always/)[1]
  const { preview } = await import('vite')
  const server = await preview({configFile:false, base:'/food/', preview:{
    host:'127.0.0.1', port:0, headers:{ 'Content-Security-Policy': csp },
    proxy:{'/food/api': {target:'http://127.0.0.1:' + port, rewrite: p => p.slice(5)}},
  }})
  const base = 'http://127.0.0.1:' + server.httpServer.address().port + '/food'
  const directory = path.resolve('../target/package-browser')
  fs.mkdirSync(directory, { recursive:true })
  const browser = await chromium.launch({channel:'chrome', headless:true})
  const page = await browser.newPage({viewport:{width:375,height:812}, isMobile:true, hasTouch:true})
  page.setDefaultTimeout(18000)
  const errors = []
  page.on('pageerror', e => errors.push(e.message))
  const button = name => page.getByRole('button',{name,exact:true})
  const see = text => page.getByText(text,{exact:false}).first().waitFor()
  const shot = name => page.screenshot({path:path.join(directory,name+'.png')})
  const width = async () => assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), 'mobile overflow')
  let requests = 0
  page.on('request',r => { if (r.url().includes('openfoodfacts.org')) errors.push('browser contacted external catalog') })
  await page.route('**/food/api/cross-hazard/package/*', async route => {
    requests++
    const req = route.request()
    const url = new URL(req.url())
    assert.equal(req.method(), 'GET')
    assert.equal(url.search,'')
    assert.ok(req.headers().authorization)
    if (requests === 1) {
      assert.equal(url.pathname, '/food/api/cross-hazard/package/4006381333931')
      return route.fulfill({json:{code:200,data:{code:'4006381333931',name:'包装测试样品',brand:'',quantity:'',ingredients:''}}})
    }
    if (requests === 2) return route.fulfill({json:{code:200,data:null}})
    if (requests === 3) return route.fulfill({json:{code:503}})
    return route.continue()
  })
  try {
    await page.goto(base+'/login')
    await page.locator('[autocomplete=username]:visible').first().fill('trace_consumer')
    await page.locator('[autocomplete=current-password]:visible').first().fill(process.env.TRACE_UI_PASSWORD)
    await page.locator('button[type=submit]:visible').first().click()
    const open = page.getByRole('link',{name:'扫条码 · 查配料'})
    await open.waitFor()
    await width()
    await page.waitForTimeout(3600) // let the sign-in notification clear the camera controls
    await shot('discover')
    await open.click()
    const code = page.getByLabel('商品条码',{exact:true})
    await see('核对手里的配料表')
    await width()
    await shot('start')
    await code.fill('4006381333932')
    await button('查询').click()
    await see('校验位有误')
    await page.getByLabel('条码照片',{exact:true}).setInputFiles(await image(page,true))
    await see('请比对包装上的数字')
    assert.equal(await code.inputValue(), '4006381333931')
    assert.equal(requests,0)
    await button('查询').click()
    await see('包装测试样品')
    await see('公开库缺少配料表')
    await width()
    await code.fill('3017620422003')
    assert.equal(await page.getByText('包装测试样品').count(),0)
    await button('查询').click()
    await see('暂未收录')
    await see('不用重扫')
    await button('查询').click()
    await see('暂时无法核实条码资料')
    const edit = page.locator('#label-text')
    const submit = async text => {
      await edit.fill(text)
      const done = page.waitForResponse(r => r.url().endsWith('/scan-label-text'))
      await button('按填写的文字核对').click()
      return (await done).json()
    }
    assert.notEqual((await submit('食品名称：牛奶')).code,200)
    await see('未能完成核对')
    assert.equal((await submit('配料表：生牛乳。')).data.personalHealthCheck.verdict,'NO_PROFILE')
    await page.getByRole('button',{name:/前往建立个人健康档案/}).click()
    await see('已在本页暂存包装文字')
    await shot('profile')
    await page.getByPlaceholder('如：低嘌呤, 低盐, 避开生鲜冷食').fill('少油')
    await button('保存本人档案并返回核对').click()
    await edit.waitFor()
    assert.equal(await edit.inputValue(), '配料表：生牛乳。')
    assert.equal((await submit('配料表：生牛乳。')).data.personalHealthCheck.verdict, 'NO_RISK_ITEMS')
    await see('本人档案已保存，暂无过敏原')
    await page.getByRole('button',{name:/补充本人档案/}).click()
    await see('已在本页暂存包装文字')
    await button('+ 牛奶').click()
    await button('+ 花生').click()
    await button('+ 鸡蛋').click()
    const [saved] = await Promise.all([
      page.waitForResponse(r => r.url().endsWith('/health-profile/save')),
      button('保存本人档案并返回核对').click(),
    ])
    assert.equal((await saved.json()).code,200)
    await edit.waitFor()
    assert.equal(await edit.inputValue(), '配料表：生牛乳。')
    assert.equal((await submit('配料表：生牛乳。')).data.personalHealthCheck.verdict, 'AVOID')
    await page.goto(base+'/')
    const search = page.getByLabel('食品关键词')
    await search.fill('4006381333931')
    await search.press('Enter')
    await code.waitFor()
    assert.equal(await code.inputValue(),'4006381333931')
    assert.equal(requests,3)
    const scanned = page.waitForResponse(r => r.url().endsWith('/scan-label-image'), {timeout:45000})
    await page.getByLabel('从相册选择',{exact:true}).setInputFiles(await image(page,false))
    const data = (await (await scanned).json()).data
    if (process.env.DL_PACKAGE_VISION === 'required') {
      assert.equal(data.packageVision.version, '2.7.0')
      assert.equal(data.packageVision.view, 'label')
      const panel = page.getByRole('region', { name:'包装定位' })
      const first = panel.getByRole('button').first()
      await first.click()
      await panel.getByRole('button', { name:'查看全图' }).click()
      await width()
    }
    assert.equal(data.personalHealthCheck.verdict,'AVOID')
    await see('过敏原【牛奶】匹配')
    await see('可能含有【花生】')
    assert.ok((await edit.inputValue()).includes('牛乳'))
    await width()
    await shot('allergy')
    await button('校对原文').click()
    assert.ok(await edit.evaluate(el => el === document.activeElement))
    await edit.fill('配料：水、大豆蛋白。可能含有花生。')
    assert.equal(await page.getByText('不建议食用',{exact:true}).count(),0)
    const updated = (await submit('配料：水、大豆蛋白。可能含有花生。')).data
    assert.equal(updated.personalHealthCheck.verdict,'CAUTION')
    assert.deepEqual(updated.personalHealthCheck.matchedUserAllergens,[])
    await see('可能含有【花生】')
    await width()
    await shot('corrected')
    await code.fill('123')
    assert.equal(await edit.inputValue(),'')
    assert.equal(await page.getByText('可能含有【花生】',{exact:false}).count(),0)
    const foreign = await submit('Ingredients : Huile de soja, navet assaisonne, piment, cacahuete.')
    assert.equal(foreign.data.personalHealthCheck.verdict, 'AVOID')
    await see('过敏原【花生】匹配')
    await button('查下一件').click()
    await see('核对手里的配料表')
    assert.equal(await code.inputValue(),'')
    assert.equal(await edit.inputValue(),'')
    assert.equal(await page.getByText('过敏原【花生】匹配',{exact:false}).count(),0)
    assert.equal(requests,3)
    if (process.env.DL_PACKAGE_VISION === 'required') {
      const response = page.waitForResponse(r => r.url().endsWith('/scan-label-image'), { timeout:45000 })
      await page.getByLabel('从相册选择',{exact:true}).setInputFiles(await image(page,'front'))
      const front = (await (await response).json()).data
      assert.equal(front.hasIngredientList,false)
      assert.equal(front.packageVision.version,'2.7.0')
      assert.ok(!front.personalHealthCheck && !front.mlPrediction)
      await see('尚未评估风险')
      assert.equal(await edit.inputValue(),'')
      await width()
      await shot('photo-guidance')
    }
    // Optional local photo replay. Keep the sample and its images outside the repository.
    if (process.env.TEST_PACKAGE_SAMPLE) {
      const sample = JSON.parse(process.env.TEST_PACKAGE_SAMPLE)
      const endpoint = '**/food/api/cross-hazard/package/' + sample.code
      await page.route(endpoint, route => route.fulfill({json:{code:200,data:null}}))
      await page.getByLabel('条码照片',{exact:true}).setInputFiles(sample.barcodePhoto)
      await see('请比对包装上的数字')
      assert.equal(await code.inputValue(), sample.code)
      await button('查询').click()
      await see('暂未收录')
      await page.unroute(endpoint)
      for (const photo of sample.labels) {
        const [reply] = await Promise.all([
          page.waitForResponse(r => r.url().endsWith('/scan-label-image'), {timeout:45000}),
          page.getByLabel('从相册选择',{exact:true}).setInputFiles(photo),
        ])
        const payload = await reply.json()
        assert.equal(payload.code, 200)
        assert.deepEqual(payload.data.detectedIngredients, sample.ingredients)
        assert.equal(payload.data.personalHealthCheck.verdict, sample.verdict)
        for (const [field, value] of Object.entries(sample.nutrition ?? {})) {
          assert.equal(payload.data.extractedNutrition[field], value, field)
        }
        await see(sample.message)
        await width()
        await button('查下一件').click()
        assert.equal(await edit.inputValue(),'')
      }
      if (sample.frontOnly) {
        await page.getByLabel('从相册选择',{exact:true}).setInputFiles(sample.frontOnly)
        await page.getByRole('alert').filter({hasText:'把标题和全部配料拍在一起'}).waitFor({timeout:45000})
        assert.equal(await page.getByText(sample.message,{exact:false}).count(),0)
        await width()
        if (sample.transcription) {
          const checked = await submit(sample.transcription)
          assert.equal(checked.data.personalHealthCheck.verdict, sample.verdict)
          await see(sample.message)
          await button('查下一件').click()
        }
      }
      console.log('Local photo replay passed:',sample.labels.length)
    }
    if (process.env.FOOD_CATALOG_BASE) {
      await code.fill('6921168509256')
      for (let i = 0; i < 3; i++) {
        const reply = page.waitForResponse(r => r.url().endsWith('/package/6921168509256'))
        await button('查询').click()
        const payload = await (await reply).json()
        if (payload.code === 200 && payload.data?.code === '6921168509256') break
        console.log('catalog response',payload.code)
      }
      await see('农夫山泉')
      await width()
      await shot('catalog-live')
    }
    await page.goto(base+'/dishes?domain=ALL')
    await page.locator('.food-tile').first().waitFor()
    await width()
    await shot('foods')
    await page.locator('.food-tile').first().getByText('查看详情').click()
    await see('配料明细')
    await width()
    await shot('details')
    await page.keyboard.press('Escape')
    await page.setViewportSize({width:1440,height:925})
    await page.goto(base+'/')
    await open.waitFor()
    await shot('home-desktop')
    await open.click()
    await code.waitFor()
    await shot('check-desktop')
    await width()
    await page.getByTitle('切换深色护眼主题').click()
    await page.setViewportSize({width:320,height:760})
    await width()
    await shot('check-dark')
    await page.goto(base+'/')
    await open.waitFor()
    await width()
    await shot('home-dark')
    await page.getByRole('link',{name:'常见过敏原'}).click()
    await page.locator('.food-tile').first().waitFor()
    assert.equal(new URL(page.url()).searchParams.get('clinicalTag'),'GB_ALLERGEN')
    await width()
    await page.getByRole('link',{name:'查包装食品',exact:true}).click()
    await code.waitFor()
    await page.getByRole('link',{name:'发现',exact:true}).click()
    await page.getByRole('button',{name:'进口包装食品'}).click()
    await page.locator('.preview-grid a[href*="domain=US"]').first().waitFor()
    await page.getByRole('combobox', {name:'食品范围'}).selectOption('US')
    await page.getByRole('button',{name:'燕麦',exact:true}).click()
    await page.locator('.food-tile').first().waitFor()
    assert.equal(new URL(page.url()).searchParams.get('keyword'),'燕麦')
    await width()
    await page.goto(base+'/')
    await page.getByRole('link',{name:/点餐前查一查/}).click()
    const meal = page.getByRole('button',{name:/番茄炒鸡蛋/}).first()
    await meal.click()
    const tray = page.getByRole('button',{name:/查看餐盘 · 已选 1 项/})
    await tray.waitFor()
    assert(await tray.evaluate(el => el.getBoundingClientRect().bottom <= innerHeight - 60))
    await tray.click()
    await page.getByRole('spinbutton',{name:/番茄炒鸡蛋 本餐份量/}).fill('130')
    await width()
    await shot('meal-dark')
    assert.deepEqual(errors,[])
    console.log('PASS consumer GTIN photo, fallback, label validation, profile, live OCR and corrected text, stale result and mobile widths')
  } catch (error) {
    await shot('failed')
    throw error
  } finally {
    await browser.close()
    await server.close()
  }
}
run().catch(error => {console.error(error);process.exitCode=1})
