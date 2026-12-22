import { useEffect, useState } from 'react'
import { Activity, Clock3, RefreshCw } from 'lucide-react'
import { request } from '@/api/client'
import { Button } from '@/components/ui/button'
import { QueryFailure } from '@/components/ui/query-failure'
import type { DlHealthStatus } from '@/types'

type Logins = { successful: number; rejected: number }
type Overview = Logins & {
  total: number; active: number; suspended: number; redis: boolean; uptimeSeconds: number
  asOf: string; firstEventAt?: string; trend: (Logins & { dayLabel: string })[]
}
type Probe = { cloudflare: boolean; latency: number }

async function probe(signal: AbortSignal): Promise<Probe> {
  const start = performance.now()
  const response = await fetch(import.meta.env.BASE_URL + 'api/ready', {
    cache: 'no-store', signal: AbortSignal.any([signal, AbortSignal.timeout(10000)]),
  })
  if (!response.ok || (await response.text()).trim() !== 'UP') throw new Error('服务未就绪')
  return { cloudflare: response.headers.has('cf-ray'), latency: Math.round(performance.now() - start) }
}

function Trend({ data }: { data: Overview }) {
  // The site clock is in Shanghai. UTC arithmetic here only advances calendar dates.
  const today = Date.parse(data.asOf.slice(0, 10))
  const days = Array.from({ length: 7 }, (_, i) => {
    const date = new Date(today - (6 - i) * 86400000).toISOString().slice(0, 10)
    const row = data.trend.find(d => d.dayLabel === date)
    const known = data.firstEventAt && date >= data.firstEventAt.slice(0, 10)
    return { date, known, good: row?.successful ?? 0, bad: row?.rejected ?? 0 }
  })
  const max = Math.max(1, ...days.map(d => d.good + d.bad))
  return <div className="min-w-0 rounded-xl bg-muted/40 px-3 py-2.5">
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
      <span className="mr-auto font-medium text-foreground">近 7 天登录</span>
      <span><i className="mr-1 inline-block size-2 rounded-sm bg-emerald-500" />成功</span>
      <span><i className="mr-1 inline-block size-2 rounded-sm bg-amber-500" />未通过</span>
    </div>
    <div className="mt-2 grid grid-cols-7 text-center text-[11px] tabular-nums">
      {days.map(d => {
        const hint = d.date + (d.known ? '，成功 ' + d.good + ' 次，未通过 ' + d.bad + ' 次' : '，无审计记录')
        return <div key={d.date} title={hint} aria-label={hint} role="img">
          <div>{d.known ? d.good + d.bad : '—'}</div>
          <div className="mx-auto mt-1 flex h-10 w-1/2 max-w-7 flex-col justify-end overflow-hidden rounded-t bg-muted">
            {d.known && <>
              <div className="bg-amber-500" style={{ height: d.bad / max * 100 + '%' }} />
              <div className="bg-emerald-500" style={{ height: d.good / max * 100 + '%' }} />
            </>}
          </div>
          <div className="mt-1 text-muted-foreground">{d.date.slice(5).replace('-', '/')}</div>
        </div>
      })}
    </div>
  </div>
}

function Signal({ name, ok, value }: { name: string; ok?: boolean; value: string }) {
  return <div className="inline-flex items-center gap-1.5 text-xs">
    <span className={'size-2 shrink-0 rounded-full ' + (ok == null ? 'bg-muted-foreground/60' : ok ? 'bg-emerald-500' : 'bg-amber-500')} />
    <span className="font-medium">{name}</span><span className="text-muted-foreground">{value}</span>
  </div>
}

export function SiteMonitor({ health, revision, refresh }: {
  health: DlHealthStatus | null; revision: number; refresh: () => void
}) {
  const [data, setData] = useState<Overview | null>()
  const [path, setPath] = useState<Probe | null>()
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    const controller = new AbortController()
    const { signal } = controller
    let running = false
    async function load() {
      if (running || document.hidden) return
      running = true
      setBusy(true)
      const [overview, ready] = await Promise.allSettled([
        request.get<Overview>('/admin/site/overview', { signal, silentError: true }),
        probe(signal),
      ])
      if (signal.aborted) return
      const next = overview.status === 'fulfilled' && overview.value
      setData(next && Array.isArray(next.trend) && Number.isFinite(Date.parse(next.asOf?.slice(0, 10))) ? next : null)
      setPath(ready.status === 'fulfilled' ? ready.value : null)
      setBusy(false)
      running = false
    }
    void load()
    const timer = window.setInterval(load, 30000)
    document.addEventListener('visibilitychange', load)
    return () => {
      controller.abort()
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange', load)
    }
  }, [revision])
  const gpu = !health || health.status === 'UNKNOWN' ? undefined :
    Boolean(health.status === 'UP' && health.cudaAvailable && health.device?.startsWith('cuda') &&
      !health.forceRuleFallback && health.cnFoodModelLoaded && health.usFoodModelLoaded && health.inspectionModelLoaded)
  const metrics = data && [
    ['账号总数', data.total, '含管理员 · 已停用 ' + data.suspended],
    ['近 5 分钟活跃', data.active, '按账号去重'],
    ['登录成功', data.successful, '近 24 小时 · 次'],
    ['登录未通过', data.rejected, '近 24 小时 · 不含通行密钥验证'],
  ] as const
  return <section className="space-y-4 rounded-2xl border border-border bg-card p-4 sm:p-5" aria-label="网站运行概况">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h2 className="flex items-center gap-2 font-semibold"><Activity className="size-5 text-primary" />网站运行概况</h2>
      <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
        {data && <span>概况每 30 秒更新 · {data.asOf.slice(11)}</span>}
        <Button size="sm" variant="outline" onClick={refresh} disabled={busy}>
          <RefreshCw className={'size-3.5 ' + (busy ? 'animate-spin' : '')} />刷新全部
        </Button>
      </div>
    </div>
    {data === null ? <QueryFailure name="运行概况" retry={refresh} /> : !data ?
      <p role="status" className="text-sm text-muted-foreground">正在读取运行状态…</p> :
      <div className="grid gap-4 xl:grid-cols-[1.8fr_1fr]">
        <dl className="grid grid-cols-2 gap-x-3 gap-y-5 self-center md:grid-cols-4">
          {metrics?.map(([title, value, note]) => <div key={title} className="space-y-1.5">
            <dt className="text-sm font-medium text-muted-foreground">{title}</dt>
            <dd className="text-3xl font-semibold tabular-nums">{value}</dd>
            <dd className="text-xs text-muted-foreground">{note}</dd>
          </div>)}
        </dl>
        <Trend data={data} />
      </div>}
    <div className="flex flex-wrap items-center gap-x-5 gap-y-2 border-t border-border pt-3">
      <Signal name={path?.cloudflare ? 'Cloudflare' : '当前访问链路'} ok={path === undefined ? undefined : !!path}
        value={path ? '就绪 · ' + path.latency + ' ms' : path === null ? '未通过就绪检查' : '检测中'} />
      <Signal name="MySQL" ok={data ? true : undefined} value={data ? '查询正常' : '待确认'} />
      <Signal name="Redis" ok={data?.redis} value={data ? data.redis ? '连接正常' : '连接异常' : '待确认'} />
      <Signal name="GPU 推理" ok={gpu} value={gpu == null ? '待确认' : gpu ? '模型就绪' : health?.forceRuleFallback ? '规则模式' : '未就绪'} />
      {data && <span className="inline-flex items-center gap-1.5 text-xs text-muted-foreground">
        <Clock3 className="size-3.5" />后端已运行 {Math.floor(data.uptimeSeconds / 3600)} 小时 {Math.floor(data.uptimeSeconds / 60) % 60} 分钟
      </span>}
    </div>
    <p className="text-xs leading-relaxed text-muted-foreground">
      活跃指近期有认证请求，含自动刷新，退出后也可能短时计入。链路延迟取自当前浏览器。仅统计到达应用的登录请求，按北京时间显示。
      {data && (data.firstEventAt ? '首条审计记录于 ' + data.firstEventAt + '，此前日期用 — 表示。' : '暂未收到审计记录。')}
    </p>
  </section>
}
