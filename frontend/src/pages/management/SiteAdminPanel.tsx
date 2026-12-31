import { useCallback, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { ChangeHistory } from './ChangeHistory'
import { History, Search, Users, X } from 'lucide-react'
import { ApiError, request, TOKEN_STORAGE_KEY } from '@/api/client'
import { CodeReceipt, type Receipt } from '@/pages/auth/PasswordCenter'
import { useAuth } from '@/context/AuthContext'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { PaginationBar } from '@/components/ui/pagination'
import { QueryFailure } from '@/components/ui/query-failure'
import { useLatestQuery } from '@/hooks/useLatestQuery'
import { notify } from '@/lib/notify'
import type { CanteenStall, DlHealthStatus } from '@/types'
import { MerchantAccess } from './MerchantAccess'
import { SiteMonitor } from './SiteMonitor'

const roles = { STUDENT: '个人', STALL_STAFF: '店家', ADMIN: '管理员', TEACHER: '教师' }
const actions = {
  PASSWORD_CHANGED: '修改密码', PASSWORD_RESET: '找回密码', PASSWORD_CHECK_FAILED: '当前密码核验失败',
  RECOVERY_CREATED: '生成个人恢复码', RECOVERY_ASSIST: '签发临时恢复码',
  REGISTER: '注册成功', LOGIN_SUCCESS: '登录成功', LOGIN_FAILED: '登录失败', LOGIN_LOCKED: '登录被锁定',
  LOGIN_DISABLED: '停用后尝试登录', LOGOUT: '主动退出', ASSIGN: '绑定门店', UNASSIGN: '解除绑定',
  SUSPEND: '停用账号', RESTORE: '恢复账号', FORCE_LOGOUT: '强制下线', ALERT_ACK: '提醒已读',
  KEY_BOUND: '站主绑定设备', KEY_RECOVERY: '站主恢复设备', KEY_FAILED: '通行密钥验证失败',
  MFA_FAILED: '动态码验证失败', CONFIRM_FAILED: '站主确认失败',
}
type Account = {
  id: number; username: string; role: keyof typeof roles; stallId: number | null; stallName?: string
  suspended: number; accessVersion: number; active: number; createdAt: string; lastLoginAt?: string; lastActiveAt?: string
}
type SiteEvent = {
  id: number; occurredAt: string; action: keyof typeof actions; subjectId?: number; username?: string
  operatorName?: string; previousStallName?: string; stallName?: string
}
type Page<T> = { records: T[]; total: number }
type Stores = { stalls?: CanteenStall[]; retryStalls: () => void }
const selectClass = 'max-w-full rounded-xl border border-border bg-background px-3 py-2 text-sm'
const size = 12

async function readPage<T>(path: string, params: object, signal: AbortSignal) {
  const data = await request.get<Page<T>>('/admin/site/' + path, { signal, params: { ...params, size }, silentError: true })
  if (!Array.isArray(data?.records) || !Number.isInteger(data.total)) throw new Error('数据不完整')
  return data
}

function Accounts({ revision, refresh, inspect, stalls, retryStalls }: Stores & {
  revision: number; refresh: () => void; inspect: (user: Account) => void
}) {
  const [filter, setFilter] = useState({ keyword: '', role: '', status: '', page: 1 })
  const [edit, setEdit] = useState<{ user: Account; store: boolean }>()
  const [saving, setSaving] = useState(false)
  const query = useLatestQuery(useCallback((signal: AbortSignal) =>
    readPage<Account>('accounts', filter, signal), [filter]), filter.keyword ? 220 : 0, revision)

  const { token } = useAuth()
  const [assist, setAssist] = useState<Account>()
  const [receipt, setReceipt] = useState<Receipt>()
  const [verified, setVerified] = useState(false)

  async function issueTemporaryCode(user: Account) {
    if (saving || !verified || !token || token !== localStorage.getItem(TOKEN_STORAGE_KEY)) return
    setSaving(true)
    setAssist(undefined)
    setVerified(false)
    try {
      const result = await request.post<Receipt>('/admin/site/recovery', {
        id: user.id, accessVersion: user.accessVersion,
      }, { silentError: true })
      if (token === localStorage.getItem(TOKEN_STORAGE_KEY)) setReceipt(result)
    } catch (error) {
      notify('未取得临时恢复码', { description: error instanceof ApiError ? error.message : '请刷新账号信息后再试。',
        variant: 'warning' })
    } finally {
      refresh()
      setSaving(false)
    }
  }

  async function revoke(user: Account) {
    if (saving) return
    setSaving(true)
    try {
      await request.post('/admin/site/force-logout', { id: user.id, accessVersion: user.accessVersion })
      notify('已撤销此账号所有设备的登录状态')
    } catch { /* Errors and cancellation are handled centrally. */ }
    finally { refresh(); setSaving(false) }
  }

  async function changeStatus(user: Account) {
    if (saving) return
    setSaving(true)
    try {
      await request.post('/admin/site/status', { id: user.id, accessVersion: user.accessVersion, suspended: !user.suspended })
      notify(user.suspended ? '账号已恢复，请重新登录' : '账号已停用')
    } catch {
      // The client reports conflicts and transport failures. Re-read instead of retrying a write.
    } finally {
      setEdit(undefined)
      refresh()
      setSaving(false)
    }
  }

  return <>
    <div className="flex flex-wrap items-center gap-2">
      <div className="relative w-full sm:max-w-xs">
        <Search className="absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
        <Input className="pl-9" type="search" placeholder="搜索用户名" aria-label="搜索用户名" maxLength={50}
          value={filter.keyword} onChange={e => setFilter({ ...filter, keyword: e.target.value, page: 1 })} />
      </div>
      <select aria-label="账号角色" className={selectClass} value={filter.role}
        onChange={e => setFilter({ ...filter, role: e.target.value, page: 1 })}>
        <option value="">全部角色</option>
        {Object.entries(roles).map(([key, title]) => <option key={key} value={key}>{title}</option>)}
      </select>
      <select aria-label="账号状态" className={selectClass} value={filter.status}
        onChange={e => setFilter({ ...filter, status: e.target.value, page: 1 })}>
        <option value="">全部状态</option><option value="active">近 5 分钟活跃</option><option value="suspended">已停用</option>
      </select>
    </div>
    {query.loading ? <p role="status">正在查询账号…</p> : !query.data ?
      <QueryFailure name="账号列表" retry={query.reload} /> : <>
        <ul className="divide-y divide-border">
          {!query.data.records.length && <li className="py-6 text-center text-muted-foreground">没有符合条件的账号</li>}
          {query.data.records.map(user => {
            const editable = user.id > 6 && (user.role === 'STUDENT' || user.role === 'STALL_STAFF')
            return <li key={user.id} className="grid items-center gap-3 py-4 lg:grid-cols-[1fr_1.2fr_auto]">
              <div className="min-w-0 space-y-1.5">
                <div className="flex flex-wrap items-center gap-2">
                  <strong className="break-all font-semibold">{user.username}</strong>
                  {user.suspended ? <span className="rounded-md bg-destructive/10 px-2 py-0.5 text-xs text-destructive">已停用</span> :
                    user.active ? <span className="rounded-md bg-emerald-500/10 px-2 py-0.5 text-xs text-emerald-700 dark:text-emerald-300">近期活跃</span> : null}
                </div>
                <p className="break-all text-xs text-muted-foreground">{roles[user.role] ?? user.role} · #{user.id}
                  {user.stallName && ' · ' + user.stallName}</p>
              </div>
              <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-xs tabular-nums">
                <dt className="text-muted-foreground">注册时间</dt><dd>{user.createdAt || '暂无记录'}</dd>
                <dt className="text-muted-foreground">最近登录</dt><dd>{user.lastLoginAt || '暂无记录'}</dd>
                <dt className="text-muted-foreground">最近活跃</dt><dd>{user.lastActiveAt || '暂无记录'}</dd>
              </dl>
              <div className="flex flex-wrap items-center justify-start gap-1 lg:justify-end">
                <Button variant="outline" size="sm" onClick={() => inspect(user)}>查看记录</Button>
                {!user.suspended && user.id > 6 && (editable || user.role === 'TEACHER') &&
                  <Button variant="outline" size="sm" disabled={saving}
                    onClick={() => { setVerified(false); setAssist(user) }}>协助找回</Button>}
                {(editable || user.id === 1) && <Button variant="ghost" size="sm" disabled={saving}
                  onClick={() => void revoke(user)}>{user.id === 1 ? '全部设备退出' : '强制下线'}</Button>}
                {editable ? <>
                  <Button variant="ghost" size="sm" disabled={!!user.suspended}
                    onClick={() => setEdit({ user, store: true })}>门店权限</Button>
                  <Button variant="ghost" size="sm" className={user.suspended ? 'text-primary' : 'text-destructive'}
                    onClick={() => setEdit({ user, store: false })}>{user.suspended ? '恢复' : '停用'}</Button>
                </> : <span className="px-3 text-xs text-muted-foreground">受保护账号</span>}
              </div>
            </li>
          })}
        </ul>
        <PaginationBar page={filter.page} pageSize={size} total={query.data.total}
          onPageChange={page => setFilter({ ...filter, page })} />
      </>}
    {receipt && <CodeReceipt mode="assist" receipt={receipt} close={() => setReceipt(undefined)} />}
    <Dialog open={!!assist} onOpenChange={open => { if (!open) setAssist(undefined) }}>
      {assist && <DialogContent className="max-w-md grid-cols-[minmax(0,1fr)]">
        <DialogHeader>
          <DialogTitle className="break-all pr-6 leading-6">协助找回 · {assist.username}（#{assist.id}）</DialogTitle>
          <DialogDescription className="text-sm leading-6">
            请先通过可信渠道核实本人。仅凭用户名、登记的手机号或邮箱无法证明身份。无法核实时请取消。
          </DialogDescription>
        </DialogHeader>
        <p className="text-sm leading-6">用站主通行密钥确认后会显示一次临时恢复码。持码人可在 10 分钟内重设密码，之前的临时码随即失效。</p>
        <label className="flex items-start gap-2 text-sm leading-5">
          <input type="checkbox" className="mt-0.5 size-4 shrink-0" checked={verified}
            onChange={event => setVerified(event.target.checked)} />已核实是账号本人，并确认接收渠道安全
        </label>
        <Button disabled={saving || !verified} onClick={() => void issueTemporaryCode(assist)}>用通行密钥确认签发</Button>
      </DialogContent>}
    </Dialog>
    <Dialog open={!!edit} onOpenChange={open => { if (!open && !saving) setEdit(undefined) }}>
      {edit && <DialogContent>
        <DialogHeader>
          <DialogTitle className="break-all pr-5">{edit.store ? '门店权限' : edit.user.suspended ? '恢复账号' : '停用账号'} · {edit.user.username}</DialogTitle>
          <DialogDescription>{edit.store ? '更换或解除门店绑定后，对方需要重新登录。' :
            edit.user.suspended ? '恢复后可重新登录，之前的登录凭证仍然失效。' : '该账号的所有设备将失去访问权限，原有业务记录会保留。'}</DialogDescription>
        </DialogHeader>
        {edit.store ? (stalls ? <MerchantAccess selected={edit.user} stalls={stalls}
          onChanged={() => { setEdit(undefined); refresh() }} /> : <QueryFailure name="门店" retry={retryStalls} />) :
          <div className="flex justify-end gap-2">
            <Button variant="outline" disabled={saving} onClick={() => setEdit(undefined)}>取消</Button>
            <Button variant={edit.user.suspended ? 'default' : 'destructive'} disabled={saving}
              onClick={() => changeStatus(edit.user)}>{edit.user.suspended ? '确认恢复' : '确认停用'}</Button>
          </div>}
      </DialogContent>}
    </Dialog>
  </>
}

function Events({ revision, subject, clear }: { revision: number; subject?: Account; clear: () => void }) {
  const [page, setPage] = useState(1)
  const [action, setAction] = useState('')
  const subjectId = subject?.id
  const query = useLatestQuery(useCallback((signal: AbortSignal) =>
    readPage<SiteEvent>('events', { page, subjectId, action: action || undefined }, signal), [page, action, subjectId]), 0, revision)
  return <>
    <div className="flex flex-wrap items-center gap-2">
      <select aria-label="审计类型" className={selectClass} value={action}
        onChange={e => { setAction(e.target.value); setPage(1) }}>
        <option value="">全部事件</option>
        {Object.entries(actions).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
      </select>
      {subject && <Button className="max-w-full" size="sm" variant="secondary" onClick={() => { clear(); setPage(1) }}>
        <span className="truncate">涉及账号 · {subject.username}</span><X className="size-4 shrink-0" aria-label="清除账号筛选" />
      </Button>}
    </div>
    {query.loading ? <p role="status">正在读取审计记录…</p> : !query.data ?
      <QueryFailure name="审计记录" retry={query.reload} /> : <>
        <ol className="divide-y divide-border">
          {!query.data.records.length && <li className="py-6 text-center text-muted-foreground">没有符合条件的审计记录</li>}
          {query.data.records.map(event => {
            const issue = ['LOGIN_FAILED', 'LOGIN_LOCKED', 'LOGIN_DISABLED', 'SUSPEND', 'MFA_FAILED', 'CONFIRM_FAILED', 'KEY_FAILED', 'KEY_RECOVERY'].includes(event.action)
            return <li key={event.id} className="grid items-center gap-x-5 gap-y-2 py-3 sm:grid-cols-[10rem_8rem_1fr] lg:grid-cols-[10rem_8rem_1fr_1.25fr]">
              <time className="text-xs tabular-nums text-muted-foreground">{event.occurredAt}</time>
              <span className={'flex items-center gap-2 font-medium ' + (issue ? 'text-amber-700 dark:text-amber-300' : '')}>
                <i className={'size-2 rounded-full ' + (issue ? 'bg-amber-500' : 'bg-emerald-500')} />{actions[event.action] ?? event.action}
              </span>
              <span className="break-all">{event.username || '未关联账号'}</span>
              {event.operatorName && <span className="break-all text-xs text-muted-foreground sm:col-span-3 lg:col-span-1">
                操作人 · {event.operatorName}
                {(event.action === 'ASSIGN' || event.action === 'UNASSIGN') &&
                  <span className="mt-1 block">{event.previousStallName || '个人'} → {event.stallName || '个人'}</span>}
              </span>}
            </li>
          })}
        </ol>
        <PaginationBar page={page} pageSize={size} total={query.data.total} onPageChange={setPage} />
      </>}
    <p className="text-xs text-muted-foreground">按事件从新到旧排列。未匹配账号或登录已被限流时，不保留输入的用户名。</p>
  </>
}

export function SiteAdminPanel({ health, onRestore, ...stores }: Stores & { onRestore: () => void; health: DlHealthStatus | null }) {
  const [revision, setRevision] = useState(0)
  const [params, setParams] = useSearchParams()
  const view = params.get('view')
  const events = view === 'events'
  const changes = view === 'changes'
  function show(next: string) {
    const copy = new URLSearchParams(params)
    if (next) copy.set('view', next)
    else copy.delete('view')
    setParams(copy, { replace: true })
  }
  const [subject, setSubject] = useState<Account>()
  const refresh = () => setRevision(n => n + 1)
  return <div className="min-w-0 space-y-4">
    <SiteMonitor health={health} revision={revision} refresh={refresh} />
    <section className="space-y-4 rounded-2xl border border-border bg-card p-4 text-sm sm:p-5">
      <div className="flex flex-wrap gap-2 border-b border-border pb-3">
        <Button aria-pressed={!events && !changes} variant={events || changes ? 'ghost' : 'secondary'} onClick={() => show('')}>
          <Users className="size-4" />账号管理
        </Button>
        <Button aria-pressed={events} variant={events ? 'secondary' : 'ghost'} onClick={() => { show('events'); setSubject(undefined) }}>
          <History className="size-4" />审计记录
        </Button>
        <Button aria-pressed={changes} variant={changes ? 'secondary' : 'ghost'} onClick={() => show('changes')}>
          变更与恢复
        </Button>
      </div>
      {changes ? <ChangeHistory revision={revision} refresh={() => { refresh(); onRestore() }} /> : events ? <Events revision={revision} subject={subject} clear={() => setSubject(undefined)} /> :
        <Accounts revision={revision} refresh={refresh} inspect={user => { setSubject(user); show('events') }} {...stores} />}
    </section>
  </div>
}
