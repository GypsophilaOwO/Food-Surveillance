// Use only with the throwaway role fixtures in site-admin.browser.cjs.
const assert = require('node:assert/strict')
const { root } = require('./owner-device.cjs')

async function checkRoleHome(page, role) {
  const main = page.locator('main')
  const requests = []
  const track = request => {
    const url = new URL(request.url())
    if (url.pathname.includes('/api/')) requests.push(url)
  }
  page.on('request', track)
  try {
    await page.goto(root + '/')
    if (role === 'ADMIN') {
      await main.getByRole('heading', { name: '食品安全监管中心' }).waitFor()
      const source = main.getByRole('group', { name: '巡检数据来源' })
      await main.getByText('89.3%', { exact: true }).waitFor()
      await source.getByRole('button', { name: /正式巡检/ }).click()
      await main.getByText('暂无正式巡检待办', { exact: true }).waitFor()
      assert.equal(await main.getByText('89.3%', { exact: true }).count(), 0)
      await source.getByRole('button', { name: /模拟巡检/ }).click()
      await main.getByRole('button', { name: '进口包装', exact: true }).click()
      const risk = main.locator('.board-levels a').filter({ hasText: '高危' })
      await risk.waitFor()
      const target = new URL(await risk.getAttribute('href'), root)
      assert.equal(target.searchParams.get('level'), 'HIGH_HAZARD')
      assert.equal(target.searchParams.get('source'), 'DEMO')
      assert.equal(target.searchParams.get('domain'), 'US')
      await main.getByRole('link', { name: '详细分析' }).click()
      await main.getByRole('button', { name: '模型评测报告' }).waitFor()
      await main.getByRole('link', { name: '返回监管大屏' }).click()
      await main.getByRole('button', { name: '进口包装', pressed: true }).waitFor()
      await risk.waitFor()
    } else if (role === 'STALL_STAFF') {
      await main.getByRole('heading', { name: '川湘家常热炒档' }).waitFor()
      await main.getByText('暂无待整改任务').waitFor()
      await main.locator('.shop-lists section').last().getByRole('link').nth(1).waitFor()
      const reads = requests.filter(url => /\/(dish\/page|ml-inspection\/detail-page)$/.test(url.pathname))
      assert(reads.length >= 4)
      for (const url of reads) {
        assert.equal(url.searchParams.get('stallId'), '1')
        assert.notEqual(url.searchParams.get('demo'), 'true')
      }
      assert(!requests.some(url => /\/(overview-stats|analytics)$/.test(url.pathname)))
      for (const href of await main.locator('.shop-counters a').evaluateAll(links => links.map(a => a.href))) {
        const params = new URL(href).searchParams
        assert.equal(params.get('stallId'), '1')
        if (href.includes('/inspections')) assert.equal(params.get('source'), 'FIELD')
      }
    } else {
      await main.getByRole('search', { name: '查找食品' }).waitFor()
      assert.equal(await main.locator('.data-board, .shop-home').count(), 0)
      // Only swap the profile response in the browser. The session is still a disposable consumer.
      const info = '**/api/auth/info'
      for (const role of ['TEACHER', 'STALL_STAFF']) {
        await page.route(info, async route => {
          const response = await route.fetch()
          const json = await response.json()
          json.data = { ...json.data, role, stallId: null }
          await route.fulfill({ response, json })
        }, { times: 1 })
        requests.length = 0
        await page.reload()
        if (role === 'TEACHER') {
          await main.getByRole('search', { name: '查找食品' }).waitFor()
        } else {
          await main.getByRole('heading', { name: '尚未绑定门店' }).waitFor()
          assert(!requests.some(url => /\/(overview-stats|analytics|dish\/page|ml-inspection\/detail-page)$/.test(url.pathname)))
        }
      }
      await page.reload()
      await main.getByRole('search', { name: '查找食品' }).waitFor()
    }
    for (const width of [1440, 1024, 768, 390, 320]) {
      await page.setViewportSize({width, height: 820})
      assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), role + ' home overflow at ' + width)
    }
    await page.setViewportSize({ width: 1440, height: 940 })
    console.log(role, 'home view and scope passed')
  } finally { page.off('request', track) }
}

async function checkNavigation(page, role) {
  const admin = role === 'ADMIN'
  const staff = role === 'STALL_STAFF'
  const tabs = page.getByRole('tablist', { name: '基础档案与风控策略' })
  const engine = page.locator('header [aria-controls="engine-detail"]')
  const detail = page.locator('#engine-detail')
  const sidebar = page.locator('aside')
  const actions = sidebar.getByRole('region', { name: admin || staff ? '食安待办' : '饮食助手' })
  const resize = async width => {
    await page.setViewportSize({ width, height: 720 })
    await page.waitForTimeout(240)
  }
  await tabs.getByRole('tab', { name: /档口档案/ }).click()
  await page.getByRole('heading', { name: '餐饮档口与进口专柜档案' }).waitFor()
  assert.equal(await tabs.getByRole('tab').count(), admin ? 7 : staff ? 6 : 5)
  for (const width of [1440, 1138, 1024, 768, 390, 320]) {
    await resize(width)
    const sizes = await tabs.evaluate(list => {
      const rect = list.getBoundingClientRect()
      const fits = el => el.scrollWidth <= el.clientWidth + 1 &&
        el.getBoundingClientRect().left >= rect.left && el.getBoundingClientRect().right <= rect.right
      const all = Array.from(list.children)
      return {
        inside: fits(list) && all.every(fits) && document.documentElement.scrollWidth <= innerWidth + 1,
        rows: new Set(all.map(el => el.offsetTop)).size,
      }
    })
    assert(sizes.inside, role + ' navigation overflow at ' + width)
    if (width === 1440) assert.equal(sizes.rows, 1)
    if (admin && width === 1138) assert.equal(sizes.rows, 2)
  }

  await tabs.getByRole('tab', { name: /食安岗位/ }).click()
  await page.getByRole('heading', { name: '食品安全管理岗位中心' }).waitFor()
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), 'jobs overflow')
  await tabs.getByRole('tab', { name: 'AI 风控策略' }).click()
  await page.getByRole('heading', { name: /全站 AI 智能风控策略/ }).waitFor()
  assert.equal(new URL(page.url()).searchParams.get('tab'), 'ai-policy')
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), 'policy overflow')
  await engine.click()
  await detail.waitFor()
  assert(await detail.evaluate(el => el.getBoundingClientRect().left >= 0 && el.getBoundingClientRect().right <= innerWidth))
  await page.keyboard.press('Escape')
  await detail.waitFor({ state: 'hidden' })

  await resize(1138)
  await engine.hover()
  await detail.waitFor()
  if (admin || staff) await page.getByTitle('收起侧边栏').click()
  else await page.getByRole('button', { name: '打开导航' }).click()
  await detail.waitFor({ state: 'hidden' })
  assert.equal(await sidebar.getByText(/智能风控引擎|AI 引擎在线/).count(), 0)
  await actions.getByRole('link').first().waitFor()
  if (!admin && !staff) await page.getByRole('button', { name: '关闭导航' }).click()
  await resize(390)
  await page.getByRole('button', { name: '打开导航' }).click()
  await actions.getByText(admin ? '正式台账' : staff ? '本店 · 正式台账' : '饮食助手', { exact: true }).waitFor()
  if (!admin && !staff) {
    const profile = actions.getByRole('link', { name: '个人健康档案' })
    assert.equal(await profile.getAttribute('href'), new URL(root).pathname + '/personal-warning')
    await actions.getByRole('link', { name: '查询食材成分' }).click()
    await page.waitForURL(root + '/management?tab=ingredients')
  } else {
    const links = actions.getByRole('link')
    const statuses = staff ? ['PENDING', 'REJECTED'] : ['REVIEW_REQUIRED', 'SUBMITTED']
    await actions.locator('a .tabular-nums').filter({ hasText: /^\d+$/ }).first().waitFor()
    for (const [index, status] of statuses.entries()) {
      const params = new URL(await links.nth(index).getAttribute('href'), root).searchParams
      assert.equal(params.get('status'), status)
      assert.equal(params.get('source'), 'FIELD')
      assert.equal(params.get('domain'), 'ALL')
      assert.equal(params.get('stallId'), staff ? '1' : null)
    }
    const path = staff ? '**/ml-inspection/detail-page**' : '**/ml-inspection/overview-stats**'
    await page.route(path, route => route.fulfill({ status: 403, json: {code: 403} }))
    await page.evaluate(() => window.dispatchEvent(new Event('foodsec:inspections-changed')))
    const retry = actions.getByRole('button', { name: /待办数暂不可用/ })
    await retry.waitFor()
    assert.deepEqual(await actions.locator('a .tabular-nums').allTextContents(), ['—', '—'])
    await page.unroute(path)
    await retry.click()
    await actions.locator('a .tabular-nums').filter({ hasText: /^\d+$/ }).first().waitFor()
    const reading = page.waitForRequest(r => r.url().includes('/ml-inspection/detail-page?') &&
      new URL(r.url()).searchParams.get('status') === statuses[0] && new URL(r.url()).searchParams.get('size') !== '1')
    await links.first().click()
    const params = new URL((await reading).url()).searchParams
    assert.equal(params.get('stallId'), staff ? '1' : null)
    assert.notEqual(params.get('demo'), 'true')
  }
  await sidebar.waitFor({ state: 'hidden' })
  await resize(1440)
  if (admin || staff) await page.getByTitle('展开侧边栏').click()
  console.log(role, 'responsive tabs, mobile engine details and sidebar links passed')
}

module.exports = { checkNavigation, checkRoleHome }
