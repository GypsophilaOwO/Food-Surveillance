import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { ShieldAlert } from 'lucide-react'
import { request, type OwnerPrompt } from '@/api/client'
import { Button } from '@/components/ui/button'
import { confirmOwner, passkeyMessage } from '@/api/passkeys'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { label } from '@/lib/ownerCommands'
import { notify } from '@/lib/notify'

type Alerts = { unread: number; latest: number; lastAt: string }

export function OwnerSecurity() {
  const [prompt, setPrompt] = useState<OwnerPrompt>()
  const [alerts, setAlerts] = useState<Alerts>()
  const [failed, setFailed] = useState(false)
  const [checking, setChecking] = useState(false)
  const device = useRef<AbortController | undefined>(undefined)
  const pending = useRef<OwnerPrompt | undefined>(undefined)

  useEffect(() => {
    const controller = new AbortController()
    let busy = false
    async function poll() {
      if (busy || document.hidden) return
      busy = true
      try {
        const data = await request.get<Alerts>('/admin/site/alerts', { signal: controller.signal, silentError: true })
        if (!Number.isInteger(data?.unread)) throw new Error()
        setAlerts(data)
        setFailed(false)
      } catch { if (!controller.signal.aborted) setFailed(true) }
      finally { busy = false }
    }
    function confirm(event: Event) {
      const action = (event as CustomEvent<OwnerPrompt>).detail
      if (pending.current) return
      event.preventDefault()
      pending.current = action
      setPrompt(action)
    }
    window.addEventListener('foodsec:confirm', confirm)
    document.addEventListener('visibilitychange', poll)
    void poll()
    const timer = window.setInterval(poll, 30000)
    return () => {
      window.removeEventListener('foodsec:confirm', confirm)
      document.removeEventListener('visibilitychange', poll)
      controller.abort()
      window.clearInterval(timer)
      device.current?.abort()
      pending.current?.resolve()
      pending.current = undefined
    }
  }, [])

  function finish(value?: string) {
    device.current?.abort()
    device.current = undefined
    setChecking(false)
    pending.current?.resolve(value)
    pending.current = undefined
    setPrompt(undefined)
  }

  async function acknowledge(id: number) {
    try {
      await request.post('/admin/site/alerts/' + id + '/ack')
      setAlerts(current => current?.latest === id ? undefined : current)
      notify('提醒已读，原始记录仍保留')
    } catch { /* Shared error notification. */ }
  }

  return <>
    {!!alerts?.unread && <div role="alert" className="flex flex-wrap items-center gap-x-4 gap-y-1 border-b border-amber-500/25 bg-amber-500/10 px-4 py-2 text-sm sm:px-5">
      <div className="flex items-start gap-2">
        <ShieldAlert aria-hidden className="mt-0.5 size-4 shrink-0 text-amber-600" />
        <div className="flex flex-wrap items-baseline gap-x-3">
          <span>{alerts.unread} 条账户安全提醒</span>
          <span className="whitespace-nowrap text-xs text-muted-foreground">最近一次 {alerts.lastAt}</span>
        </div>
      </div>
      <div className="flex items-center gap-2 max-sm:pl-6">
        <Link className="font-medium text-primary underline" to="/management?tab=site&view=events">查看审计记录</Link>
        <Button size="sm" variant="ghost" onClick={() => void acknowledge(alerts.latest)}>标为已读</Button>
      </div>
    </div>}
    {failed && <p className="px-5 py-2 text-sm text-muted-foreground">安全提醒暂不可用，将自动重试。</p>}
    <Dialog open={!!prompt} onOpenChange={open => { if (!open) finish() }}>
      {prompt && <DialogContent>
        <DialogHeader>
          <DialogTitle>站主安全确认</DialogTitle>
          <DialogDescription>此操作会修改网站数据。请核对操作，再用已绑定的通行密钥确认。该确认仅对本次请求生效。</DialogDescription>
        </DialogHeader>
        <p className="break-all rounded-lg bg-muted px-3 py-2 text-xs">{label[prompt.operation] ?? '变更'} · {prompt.path}</p>
        <div className="flex justify-end gap-2">
          <Button type="button" variant="outline" onClick={() => finish()}>取消</Button>
          <Button type="button" disabled={checking} onClick={async () => {
            if (device.current) return
            const controller = new AbortController()
            device.current = controller
            setChecking(true)
            try {
              const proof = await confirmOwner(prompt.challenge, controller.signal)
              if (!controller.signal.aborted && pending.current === prompt) finish(proof)
            } catch (error) {
              if (!controller.signal.aborted) {
                notify(passkeyMessage(error), { variant: 'warning' })
                finish()
              }
            }
          }}>{checking ? '等待设备验证…' : '用通行密钥确认'}</Button>
        </div>
      </DialogContent>}
    </Dialog>
  </>
}
