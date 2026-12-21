import { useState } from 'react'
import { request } from '@/api/client'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { notify } from '@/lib/notify'
import type { CanteenStall } from '@/types'

type Account = { id: number; username: string; stallId: number | null; accessVersion: number }

type Props = { stalls: CanteenStall[]; selected?: Account; onChanged?: () => void }

export function MerchantAccess({ stalls, selected, onChanged }: Props) {
  const [name, setName] = useState('')
  const [account, setAccount] = useState<Account | null>(selected ?? null)
  const [target, setTarget] = useState(selected?.stallId?.toString() ?? '')
  const [busy, setBusy] = useState(false)

  async function lookup() {
    if (busy || !name.trim()) return
    setBusy(true)
    setAccount(null)
    try {
      const user = await request.post<Account>('/auth/merchant/lookup', { username: name.trim() })
      setAccount(user)
      setTarget(user.stallId?.toString() ?? '')
    } catch {
      // The API client reports the lookup error.
    } finally { setBusy(false) }
  }

  async function assign() {
    if (busy || !account) return
    const stallId = target ? Number(target) : null
    const store = stalls.find(s => s.id === stallId)
    const action = store ? '将账号「' + account.username + '」绑定到「' + store.stallName + '」' :
      '解除账号「' + account.username + '」的门店权限'
    if ((stallId && !store) || !window.confirm('确认' + action + '？对方需要重新登录。')) return
    setBusy(true)
    try {
      const changed = await request.post<Account>('/auth/merchant/assign', {
        id: account.id, username: account.username, previousStallId: account.stallId, stallId,
        accessVersion: account.accessVersion,
      })
      setAccount(changed)
      notify('权限已更新', { description: '请通知该用户重新登录。' })
      onChanged?.()
    } catch {
      setAccount(null)
      onChanged?.()
    } finally { setBusy(false) }
  }

  const editor = account && <div className="mt-3 flex flex-wrap items-center gap-3 text-sm">
      <span className="break-all">{account.username} · {account.stallId ?
        '店家 · ' + (stalls.find(s => s.id === account.stallId)?.stallName ?? ('门店 #' + account.stallId)) : '个人账号'}</span>
      <select aria-label="绑定门店" value={target} onChange={e => setTarget(e.target.value)} disabled={busy}
        className="max-w-full rounded-xl border border-border bg-background px-3 py-2">
        <option value="">个人账号（无门店权限）</option>
        {stalls.map(s => <option key={s.id} value={s.id}>{s.stallName}</option>)}
      </select>
      <Button type="button" onClick={assign} disabled={busy || target === (account.stallId?.toString() ?? '')}>
        {target ? '确认绑定' : '解除绑定'}
      </Button>
    </div>
  if (selected) return editor
  return <details className="rounded-2xl border border-border bg-card px-5 py-4">
    <summary className="cursor-pointer text-sm font-semibold">管理店家账号</summary>
    <p className="mt-2 text-sm text-muted-foreground">先核对注册用户名和负责的门店。解除绑定后，该账号恢复为个人账号。</p>
    <form className="mt-3 flex flex-wrap gap-2" onSubmit={e => { e.preventDefault(); void lookup() }}>
      <Input className="max-w-xs" aria-label="店家注册用户名" placeholder="输入完整用户名" maxLength={50} disabled={busy}
        value={name} onChange={e => { setName(e.target.value); setAccount(null) }} />
      <Button type="submit" variant="outline" disabled={busy || !name.trim()}>查询账号</Button>
    </form>
    {editor}
  </details>
}
