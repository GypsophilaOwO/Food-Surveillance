import { useRef, useState, type FormEvent, type ReactNode } from 'react'
import { useNavigate } from 'react-router-dom'
import { Check, Copy, KeyRound, ShieldCheck } from 'lucide-react'
import { ApiError, request, TOKEN_STORAGE_KEY } from '@/api/client'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { PasswordContext } from '@/context/PasswordContext'
import { useAuth } from '@/context/AuthContext'

type Mode = 'change' | 'recovery-code' | 'reset'
export type Receipt = { username: string; recoveryCode: string }
// Keep codes in this dialog only. Never put a receipt in a route, toast or browser storage.
export function CodeReceipt({ receipt, mode, close }: {
  receipt: Receipt; mode: Mode | 'assist' | 'register'; close: () => void
}) {
  const [message, setMessage] = useState('')
  const [confirmClose, setConfirmClose] = useState(false)
  const registered = mode === 'register'
  const assisted = mode === 'assist'
  const changed = mode === 'change' || mode === 'reset'
  const title = registered ? '注册成功，请保存恢复码' : assisted ? '临时恢复码已生成' : changed ? '密码已更新' : '个人恢复码已生成'
  function dismiss() {
    if (registered) setConfirmClose(true)
    else close()
  }
  async function copy() {
    try {
      await navigator.clipboard.writeText(receipt.recoveryCode)
      setMessage('已复制，请妥善保管并及时清理剪贴板。')
    } catch {
      setMessage('无法自动复制，请长按或选中上面的恢复码手动复制。')
    }
  }
  return <Dialog open onOpenChange={open => { if (!open) dismiss() }}>
    <DialogContent className="max-w-md grid-cols-[minmax(0,1fr)] p-5 sm:p-6" onInteractOutside={e => e.preventDefault()}>
      <DialogHeader>
        <DialogTitle className="flex items-center gap-2 pr-5 leading-6"><ShieldCheck className="size-5 shrink-0 text-primary" />{title}</DialogTitle>
        <DialogDescription className="break-all pt-1 text-sm leading-6">
          账号「{receipt.username}」{registered ? '已创建。请将恢复码存到密码管理器或其他安全的地方。' : changed ? '的所有设备已退出。请保存新恢复码，再用新密码登录。' :
            assisted ? '的临时码自签发起 10 分钟内有效，只能使用一次。' : '的旧恢复码已失效。请把新码保存在安全的地方。'}
        </DialogDescription>
      </DialogHeader>
      <div className="space-y-2 rounded-xl border border-primary/20 bg-primary/5 p-3 text-center">
        <p className="text-sm font-medium text-primary">{assisted ? '临时恢复码' : '个人恢复码'} · 仅显示这一次</p>
        <code className="mx-auto block max-w-[20ch] select-all break-all text-base font-semibold leading-7" dir="ltr">{receipt.recoveryCode}</code>
        <Button type="button" variant="outline" onClick={() => void copy()}><Copy className="size-4" />复制恢复码</Button>
        {message && <p role="status" className="text-xs">{message}</p>}
      </div>
      <p className="text-sm leading-6 text-muted-foreground">{assisted
        ? '只通过已核实的私密渠道交给本人。请对方在登录页点「忘记密码？」自行设置新密码。'
        : '忘记密码时，凭用户名和恢复码可重设密码。请勿向任何人透露，站主也不需要你的个人恢复码。'}</p>
      {confirmClose && <div className="rounded-xl bg-muted p-3 text-sm leading-6">
        <p role="alert">关闭后无法再次查看这份恢复码。如果现在不方便保存，登录后可从头像进入「密码与恢复码」重新生成。</p>
        <button type="button" onClick={close} className="mt-1 underline underline-offset-4">暂不保存，返回登录</button>
      </div>}
      <Button type="button" size="lg" onClick={close}><Check className="size-4" />{assisted ? '关闭' : registered || changed ? '已保存，返回登录' : '我已保存'}</Button>
    </DialogContent>
  </Dialog>
}

type Entry = { username: string; mode: Mode; token: string | null }
export function PasswordCenter({ children }: { children: ReactNode }) {
  const { token, clearSession } = useAuth()
  const navigate = useNavigate()
  const [entry, setEntry] = useState<Entry>()
  const [result, setResult] = useState<{ receipt: Receipt; mode: Mode; token: string | null }>()
  // Forget in-memory secrets on an account switch, even if that tab later logs out.
  if (entry && entry.token !== token) setEntry(undefined)
  if (result && result.token !== token) setResult(undefined)
  function finish(mode: Mode, receipt: Receipt) {
    const current = localStorage.getItem(TOKEN_STORAGE_KEY)
    if (current !== token && (current || mode !== 'change')) return
    setEntry(undefined)
    if (mode === 'change') clearSession()
    if (mode !== 'recovery-code') navigate('/login', { replace: true })
    setResult({ receipt, mode, token: mode === 'recovery-code' ? token : null })
  }
  return <PasswordContext.Provider value={(mode, username) => setEntry({ username, mode, token })}>
    {children}
    {entry && entry.token === token && <PasswordForm entry={entry} close={() => setEntry(undefined)} finish={finish} />}
    {result && result.token === token && <CodeReceipt {...result} close={() => setResult(undefined)} />}
  </PasswordContext.Provider>
}

function PasswordForm({ entry, close, finish }: {
  entry: Entry; close: () => void; finish: (mode: Mode, receipt: Receipt) => void
}) {
  const [mode, setMode] = useState(entry.mode)
  const [username, setUsername] = useState(entry.username)
  const [current, setCurrent] = useState('')
  const [code, setCode] = useState('')
  const [next, setNext] = useState('')
  const [confirm, setConfirm] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const pending = useRef(false)
  const reset = mode === 'reset'
  const issue = mode === 'recovery-code'
  function select(target: Mode) {
    if (target === mode || pending.current) return
    setMode(target)
    setError('')
    setCurrent('')
    setNext('')
    setConfirm('')
  }
  async function submit(event: FormEvent) {
    event.preventDefault()
    if (pending.current || entry.token !== localStorage.getItem(TOKEN_STORAGE_KEY)) return
    if (reset) {
      if (!username.trim()) return setError('请填写注册时使用的用户名。')
      if (username.trim().toLowerCase() === 'admin') return setError('站主请返回登录页，使用通行密钥或本机恢复工具。')
      if (!/^[a-f0-9]{32}$/i.test(code.replace(/[\s-]/g, ''))) return setError('请输入完整的 8 组恢复码，每组 4 位。')
    } else if (!current) return setError('请输入当前密码。')
    if (!issue) {
      if (!next.trim() || next.length < 10 || new TextEncoder().encode(next).length > 72)
        return setError('新密码至少 10 个字符，最多 72 个 UTF-8 字节，不能全为空格。')
      if (!reset && next === current) return setError('新密码不能与当前密码相同。')
      if (next !== confirm) return setError('两次输入的新密码不一致。')
    }
    pending.current = true
    setBusy(true)
    setError('')
    try {
      const body = reset ? { username: username.trim(), recoveryCode: code, newPassword: next }
        : { currentPassword: current, newPassword: issue ? undefined : next }
      const result = await request.post<Receipt>('/auth/password/' + mode, body, { silentError: true })
      finish(mode, result)
    } catch (err) {
      setError(err instanceof ApiError ? err.message : '暂时无法确认操作结果，请先核对登录状态。')
    } finally {
      pending.current = false
      setBusy(false)
    }
  }
  return <Dialog open onOpenChange={open => { if (!open && !pending.current) close() }}>
    <DialogContent className="max-w-md grid-cols-[minmax(0,1fr)] p-5 sm:p-6">
      <DialogHeader>
        <DialogTitle className="flex items-center gap-2 pr-6"><KeyRound className="size-5 text-primary" />{reset ? '找回密码' : '密码与恢复码'}</DialogTitle>
        <DialogDescription className="break-all pt-1 text-sm leading-6">
          {reset ? '输入用户名和个人恢复码，或使用站主核实身份后提供的临时恢复码。' : '当前账号 · ' + entry.username}
        </DialogDescription>
      </DialogHeader>
      {!reset && <div className="grid grid-cols-2 rounded-xl bg-muted p-1">
        <Button type="button" disabled={busy} variant={issue ? 'ghost' : 'outline'} aria-pressed={!issue}
          onClick={() => select('change')}>修改密码</Button>
        <Button type="button" disabled={busy} variant={issue ? 'outline' : 'ghost'} aria-pressed={issue}
          onClick={() => select('recovery-code')}>个人恢复码</Button>
      </div>}
      <form onSubmit={submit} className="space-y-3 text-sm">
        {reset ? <>
          <label className="block space-y-1.5"><span>用户名</span>
            <Input className="h-11 text-base" autoComplete="username" autoCapitalize="none" spellCheck={false}
              value={username} maxLength={50} onChange={e => setUsername(e.target.value)} /></label>
          <label className="block space-y-1.5"><span>恢复码</span>
            <Input className="h-11 text-base" autoComplete="one-time-code" autoCapitalize="none" spellCheck={false}
              placeholder="粘贴 8 组恢复码" value={code} maxLength={80} onChange={e => setCode(e.target.value)} /></label>
        </> : <>
          <input autoComplete="username" type="hidden" value={entry.username} />
          <label className="block space-y-1.5"><span>当前密码</span>
            <Input type="password" className="h-11 text-base" autoComplete="current-password"
              value={current} onChange={e => setCurrent(e.target.value)} /></label>
        </>}
        {!issue && <>
          <label className="block space-y-1.5"><span>新密码</span>
            <Input type="password" className="h-11 text-base" autoComplete="new-password" placeholder="至少 10 个字符"
              value={next} onChange={e => setNext(e.target.value)} /></label>
          <label className="block space-y-1.5"><span>确认新密码</span>
            <Input type="password" className="h-11 text-base" autoComplete="new-password"
              value={confirm} onChange={e => setConfirm(e.target.value)} /></label>
        </>}
        <p className="rounded-xl bg-muted/70 px-3 py-2 text-xs leading-5 text-muted-foreground">{issue
          ? '忘记密码时可用它找回账号。生成后只显示一次，此前的个人码和临时码都会失效。'
          : '更新后所有设备都需要重新登录，旧恢复码将失效。请保存下一步显示的新恢复码。'}</p>
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        <Button type="submit" className="w-full" size="lg" disabled={busy}>
          {busy ? '正在处理…' : issue ? '生成恢复码' : reset ? '重设密码' : '确认修改密码'}
        </Button>
      </form>
      {reset && <p className="text-xs leading-5 text-muted-foreground">没有恢复码？若其他设备仍能登录且记得原密码，可从头像进入「密码与恢复码」。否则请联系站主核实身份，切勿发送密码。</p>}
    </DialogContent>
  </Dialog>
}
