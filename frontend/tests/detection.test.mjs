import { test, before, after, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import { build } from 'vite'
import { JSDOM } from 'jsdom'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { mkdtemp, unlink, writeFile, rmdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'

// 挂载真实检测页、React Router 和 Radix，仅模拟 HTTP 边界、登录角色及 canvas 绘图。
const entry = resolve('src/test-mount.tsx')
const fixture = {
  name: 'detection-ui-test',
  enforce: 'pre',
  resolveId(id) {
    if (id === entry || id.endsWith('/EChartBox') || id.endsWith('/AuthContext')) return id
  },
  load(id) {
    if (id.endsWith('/EChartBox')) return 'export function EChartBox() { return null }'
    if (id.endsWith('/AuthContext')) return 'export function useAuth() { return globalThis.testRole }'
    if (id === entry) return `
      import React, { act } from 'react'
      import { createRoot } from 'react-dom/client'
      import { MemoryRouter } from 'react-router-dom'
      import { CrossHazardPlaygroundPage } from '@/pages/surveillance/CrossHazardPlaygroundPage'
      import { crossHazardApi, dishApi, aiGovernanceApi } from '@/api'
      export { http, TOKEN_STORAGE_KEY, USER_STORAGE_KEY } from '@/api/client'
      crossHazardApi.listRules = async () => []
      crossHazardApi.getKnowledgeSummary = async () => ({})
      aiGovernanceApi.getPolicy = async () => ({ reviewConfidenceFloor: 0.78, pendingOrderThreshold: 55, autoBulletinThreshold: 80, policyMode: 'BALANCED' })
      export { act, crossHazardApi, dishApi }
      export { domainReport, metricPercent, caseCount, sampleLabel } from '@/lib/modelMetrics'
      export { retailCode, lookupPackage } from '@/pages/surveillance/packageReference'
      export function mount(url) {
        const root = createRoot(document.getElementById('root'))
        root.render(<React.StrictMode><MemoryRouter initialEntries={[url]}><CrossHazardPlaygroundPage /></MemoryRouter></React.StrictMode>)
        return root
      }
    `
  },
}
const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', {
  pretendToBeVisual: true, url: 'http://localhost/',
})
const w = dom.window
let app, root
const channels = []
const NativeChannel = globalThis.MessageChannel
const pending = []
const cn = { id: 1, dishName: '中餐样本', dataDomain: 'CN', status: 1 }
const us = { id: 3, dishName: '进口样本', dataDomain: 'US', status: 1 }

before(async () => {
  for (const key of ['window', 'document', 'Node', 'Element', 'HTMLElement', 'HTMLFormElement', 'HTMLInputElement',
    'HTMLSelectElement', 'MutationObserver', 'CustomEvent', 'Event', 'FocusEvent', 'MouseEvent', 'KeyboardEvent',
    'localStorage', 'sessionStorage', 'SVGElement', 'DocumentFragment', 'getComputedStyle', 'requestAnimationFrame',
    'cancelAnimationFrame', 'DOMRect', 'NodeFilter']) globalThis[key] = w[key]
  globalThis.IS_REACT_ACT_ENVIRONMENT = true
  // 浏览器版 React 的调度端口没有页面卸载事件，在测试结束时显式关闭。
  globalThis.MessageChannel = class extends NativeChannel {
    constructor() {
      super()
      channels.push(this)
    }
  }
  w.ResizeObserver = globalThis.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} }
  w.HTMLElement.prototype.getBoundingClientRect = () => new DOMRect(0, 0, 600, 28)
  const pointers = new WeakMap()
  w.Element.prototype.setPointerCapture = function (id) { pointers.set(this, id) }
  w.Element.prototype.hasPointerCapture = function (id) { return pointers.get(this) === id }
  w.Element.prototype.releasePointerCapture = function () { pointers.delete(this) }
  const result = await build({
    configFile: false, logLevel: 'error', resolve: { alias: { '@': resolve('src') } },
    define: { 'process.env.NODE_ENV': '"development"' }, plugins: [fixture],
    build: { write: false, lib: { entry, formats: ['es'] }, minify: false,
      rolldownOptions: { output: { codeSplitting: false } } },
  })
  const dir = await mkdtemp(resolve(tmpdir(), 'food-ui-'))
  const file = resolve(dir, 'test.mjs')
  await writeFile(file, result[0].output.find(o => o.isEntry).code)
  try {
    app = await import(pathToFileURL(file))
  } finally {
    await unlink(file)
    await rmdir(dir)
  }
})
afterEach(async () => {
  if (root) await app.act(async () => root.unmount())
  root = undefined
  pending.length = 0
})
after(() => {
  dom.window.close()
  globalThis.MessageChannel = NativeChannel
  for (const channel of channels) {
    channel.port1.close()
    channel.port2.close()
  }
})

test('旧账号的业务和 HTTP 401 均不影响新登录，当前账号过期仍正常退出', async () => {
  const { http, TOKEN_STORAGE_KEY: token, USER_STORAGE_KEY: user } = app
  const simulate = (transport, changeAccount, headers) => http.get('/fixture', {
    silentError: true, headers, adapter: async config => {
      if (changeAccount) {
        localStorage.setItem(token, 'new')
        localStorage.setItem(user, 'second')
      }
      const data = {code:401, message:'expired'}
      if (transport) throw { config, response: {status:401, data} }
      return {config, data, status:200, headers:{}, statusText:'OK'}
    },
  })
  for (const transport of [true, false]) {
    localStorage.setItem(token, 'old')
    await assert.rejects(simulate(transport, true), {code:401})
    assert.equal(localStorage.getItem(token), 'new')
    await assert.rejects(simulate(transport, false, {Authorization:'Bearer old'}), {code:401})
    assert.equal(localStorage.getItem(user), 'second')
    await assert.rejects(simulate(transport, false), {code:401})
    assert.equal(localStorage.getItem(token), null)
    assert.equal(localStorage.getItem(user), null)
  }
})

const act = async fn => app.act(async () => { await fn() })

test('包装条码保留前导零和校验位，公开库不得串号或补造配料', async t => {
  for (const code of ['96385074', '036000291452', '4006381333931']) assert.equal(app.retailCode(code), code)
  assert.equal(app.retailCode('0 36000-29145 2'), '036000291452')
  for (const invalid of ['03600029145', '00000000', '96385071', '4006381333932', '4006381333931/']) {
    assert.equal(app.retailCode(invalid), null)
  }
  const signal = new AbortController().signal
  const fake = t.mock.method(app.http, 'get', async () => ({
    data: { code: 200, data: { code:'036000291452', name:'中文样品', brand:'', quantity:'', ingredients:'' } },
  }))
  await assert.rejects(app.lookupPackage('123',signal))
  assert.equal(fake.mock.callCount(),0)
  const result = await app.lookupPackage('036000291452', signal)
  assert.equal(result.name, '中文样品')
  assert.equal(result.ingredients, '')
  assert.equal(fake.mock.calls[0].arguments[0],'/cross-hazard/package/036000291452')
  assert.equal(fake.mock.calls[0].arguments[1].signal,signal)
  await assert.rejects(app.lookupPackage('4006381333931',signal), /Unverified product/)
})
const wait = ms => act(() => new Promise(done => setTimeout(done, ms)))
const button = word => [...document.querySelectorAll('button')].find(b => b.textContent.includes(word))
const click = word => act(() => button(word).click())
const slider = i => document.querySelectorAll('[role=slider]')[i]
const value = i => Number(slider(i).getAttribute('aria-valuenow'))
const text = () => document.body.textContent
const pointer = (el, type, x) => act(() => {
  const ev = new w.MouseEvent(type, { bubbles: true, cancelable: true, button: 0, clientX: x })
  Object.defineProperties(ev, { isPrimary: { value: true }, pointerId: { value: 1 }, pointerType: { value: 'mouse' } })
  el.dispatchEvent(ev)
})
const publish = i => act(() => {
  const task = pending[i]
  const dish = task.dto.dishId === 1 ? cn : us
  task.resolve({ dishId: dish.id, dishName: dish.dishName, ingredientCount: 3, additiveCount: 0,
    overallSuggestion: 'Report-' + i, mlPrediction: { riskScore: 20, confidence: 0.87, predictedLevel: 'SAFE',
      modelArchitecture: 'Test', routedDomain: dish.dataDomain, predictionSet: ['SAFE'], classProbabilities: { SAFE: 0.87 } } })
})
async function start(admin = true, url = '/cross-hazard') {
  globalThis.testRole = { isAdmin: admin, isStaffOrAdmin: admin, user: null }
  app.dishApi.page = async params => ({ records: [params.dataDomain === 'US' ? us : cn], total: 1 })
  app.crossHazardApi.inspectDish = (dto, signal) => new Promise((resolve, reject) => pending.push({ dto, signal, resolve, reject }))
  await act(() => { root = app.mount(url) })
  await wait(40)
}
async function boot(admin = true) {
  await start(admin)
  assert.equal(pending.length, 1)
  await publish(0)
  assert.ok(text().includes('Report-0'))
}

test('跨域乱序响应不能更新下拉框、推演或建档对象', async () => {
  await boot()
  const menus = []
  app.dishApi.page = (params, signal) => new Promise(resolve => menus.push({ params, signal, resolve }))
  await click('进口专柜')
  assert.ok(button('写入巡检台账').disabled)
  await click('现烹中餐')
  assert.ok(menus[0].signal.aborted)
  await act(() => menus[1].resolve({ records: [cn] }))
  await act(() => menus[0].resolve({ records: [us] }))
  await wait(155)
  assert.equal(button('现烹中餐').getAttribute('aria-pressed'), 'true')
  assert.equal(document.querySelector('select').value, '1')
  assert.ok(!text().includes(us.dishName))
  assert.ok(pending.every(task => task.dto.dishId === 1))
  assert.ok(!button('写入巡检台账').disabled)
  await click('进口专柜')
  await act(() => menus[2].resolve({ records: [us] }))
  await wait(40)
  assert.equal(pending.at(-1).dto.dishId, 3)
  assert.ok(!text().includes('Report-0'))
  await publish(pending.length - 1)
  assert.equal(document.querySelector('select').value, '3')
})

test('迟到的直达菜品详情不能把当前分区切回去', async () => {
  const details = []
  app.dishApi.getDetail = (id, signal) => new Promise(resolve => details.push({ id, signal, resolve }))
  await start(true, '/cross-hazard?dishId=1')
  await click('进口专柜')
  assert.ok(details.length > 0 && details.every(d => d.signal.aborted))
  await act(() => details.forEach(d => d.resolve({ dish: cn })))
  await wait(50)
  assert.equal(button('进口专柜').getAttribute('aria-pressed'), 'true')
  assert.equal(document.querySelector('select').value, '3')
  assert.equal(pending.at(-1).dto.dishId, 3)
})

test('新分区列表失败或返回空集时不会检测上一分区菜品', async () => {
  await boot()
  app.dishApi.page = async () => { throw new Error('模拟列表加载失败') }
  await click('进口专柜')
  assert.ok(button('重载菜品'))
  assert.ok(!text().includes('Report-0'))
  app.dishApi.page = async () => ({ records: [], total: 0 })
  await click('重载菜品')
  await wait(40)
  assert.equal(document.querySelector('select').value, '')
  assert.ok(button('写入巡检台账').disabled)
  assert.equal(pending.length, 1)
})

test('预览接口返回其他菜品或错误分区时不显示、不允许建档', async () => {
  await start()
  const respond = (i, dishId, routedDomain) => act(() => pending[i].resolve({
    dishId, dishName: '错误目标', mlPrediction: { routedDomain, predictedLevel: 'SAFE' },
  }))
  await respond(0, us.id, 'CN')
  assert.ok(button('重新推演') && !text().includes('错误目标'))
  await click('重新推演')
  await wait(40)
  await respond(1, cn.id, 'US')
  assert.ok(button('重新推演') && !text().includes('错误目标'))
  assert.ok(!button('写入巡检台账'))
})

test('连续拖动、停顿、松手和快速换滑杆时保持报告并丢弃旧结果', async () => {
  await boot()
  const hours = slider(0), temp = slider(1)
  const report = [...document.querySelectorAll('span')].find(el => el.textContent === 'Report-0')
  await pointer(hours, 'pointerdown', 75)
  for (const x of [110, 220, 400, 565, 300]) {
    await pointer(hours, 'pointermove', x)
    assert.equal(value(0), Math.round(x / 25) * 0.5)
    assert.equal(hours, slider(0))
    assert.equal(temp, slider(1))
    assert.ok(report.isConnected && button('写入巡检台账').disabled)
  }
  await wait(270)
  assert.equal(pending.length, 1)
  await pointer(hours, 'pointerup', 300)
  await wait(155)
  assert.equal(pending.length, 2)
  assert.ok(text().includes('上次报告'))
  await pointer(temp, 'pointerdown', 360)
  assert.ok(pending[1].signal.aborted)
  await pointer(temp, 'pointermove', 48)
  assert.equal(value(1), -1)
  await pointer(temp, 'pointermove', 408)
  await publish(1)
  assert.ok(report.isConnected && !text().includes('Report-1'))
  await pointer(temp, 'pointerup', 408)
  await wait(155)
  assert.equal(pending.length, 3)
  assert.equal(pending[2].dto.currentStorageHours, 6)
  assert.equal(pending[2].dto.currentEnvTemp, 29)
  await publish(2)
  assert.ok(text().includes('Report-2') && !button('写入巡检台账').disabled)
})

test('取消拖动、键盘连按和失败重试，旧报告禁止导出', async () => {
  await boot(false)
  const temp = slider(1)
  for (const end of ['pointercancel', 'lostpointercapture', 'pointerup']) {
    await pointer(temp, 'pointerdown', 360)
    await pointer(temp, 'pointermove', 120)
    assert.ok(button('打印 / 导出评估单').disabled)
    if (end === 'pointerup') await pointer(temp, 'pointermove', 360)
    await pointer(temp, end, 360)
    assert.equal(value(1), 25)
    assert.ok(!button('打印 / 导出评估单').disabled)
  }
  for (let k = 0; k < 3; k++) await act(() => temp.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true })))
  assert.equal(value(1), 28)
  await wait(155)
  assert.equal(pending.length, 2)
  await act(() => pending[1].reject(new Error('模拟超时')))
  assert.ok(text().includes('Report-0') && button('重新推演'))
  await click('重新推演')
  await wait(155)
  assert.ok(button('打印 / 导出评估单').disabled)
  await publish(2)
  assert.ok(!button('打印 / 导出评估单').disabled)
  await click('重置')
  await wait(155)
  assert.equal(value(1), 25)
  assert.equal(pending.length, 4)
})

test('评测报告按分区读取，缺失或非法数值不会伪装成实测值', () => {
  const metrics = { accuracy: 0.91, domainModels: { US: { domainCode: 'US', accuracy: 0 } } }
  assert.equal(app.domainReport(metrics, 'CN'), undefined)
  assert.equal(app.metricPercent(app.domainReport(metrics, 'US').accuracy), '0.0%')
  metrics.domainModels.CN = metrics.domainModels.US
  assert.equal(app.domainReport(metrics, 'CN'), undefined)
  for (const value of [undefined, null, NaN, Infinity, -0.01, 1.05, '1']) {
    assert.equal(app.metricPercent(value), '暂无数据')
  }
  assert.equal(app.caseCount(0, 6), '0/6 通过')
  assert.equal(app.caseCount(7, 6), '暂无数据')
  assert.equal(app.caseCount(0, 0), '暂无数据')
  assert.equal(app.sampleLabel(null), '样本数未知')
})
