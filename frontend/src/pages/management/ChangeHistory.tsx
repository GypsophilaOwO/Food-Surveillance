import { useCallback, useState } from 'react'
import { request } from '@/api/client'
import { Button } from '@/components/ui/button'
import { PaginationBar } from '@/components/ui/pagination'
import { QueryFailure } from '@/components/ui/query-failure'
import { useLatestQuery } from '@/hooks/useLatestQuery'
import { notify } from '@/lib/notify'

type Entry = {
  id: number; occurredAt: string; operatorId: number; action: string
  targetId?: number; beforeState?: string; afterState?: string
}
type Archived = { id: number; title: string; archivedAt: string }
import { label } from '@/lib/ownerCommands'

export function ChangeHistory({ revision, refresh }: { revision: number; refresh: () => void }) {
  const [page, setPage] = useState(1)
  const [busy, setBusy] = useState(false)
  const history = useLatestQuery(useCallback((signal: AbortSignal) =>
    request.get<{ records: Entry[]; total: number }>('/admin/site/changes', { signal, params: { page } }), [page]), 0, revision)
  const archived = useLatestQuery(useCallback((signal: AbortSignal) =>
    request.get<Archived[]>('/admin/site/archived-jobs', { signal }), []), 0, revision)
  async function restore(id: number, undo = false) {
    setBusy(true)
    try {
      await request.post(undo ? '/admin/site/changes/' + id + '/undo' : '/admin/site/archived-jobs/' + id + '/restore')
      notify(undo ? '已恢复变更前的状态' : '岗位已恢复')
      setPage(1)
      refresh()
    } catch { /* Shared error notification. */ }
    finally { setBusy(false) }
  }
  return <div className="min-w-0 space-y-4">
    <h3 className="font-medium">岗位回收站</h3>
    {archived.error ? <QueryFailure name="回收站" retry={archived.reload} /> :
      !archived.data ? '正在加载…' : archived.data.length ? archived.data.map(job =>
        <div key={job.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-muted/60 p-3">
          <span>{job.title} · {job.archivedAt}</span>
          <Button size="sm" variant="outline" disabled={busy} onClick={() => void restore(job.id)}>恢复岗位</Button>
        </div>) : <p className="text-muted-foreground">暂无归档岗位。</p>}
    <h3 className="font-medium">站主变更记录</h3>
    {history.error ? <QueryFailure name="变更记录" retry={history.reload} /> :
      !history.data ? '正在加载…' : <>
        {!history.data.records.length && <p className="text-muted-foreground">暂无站主变更。</p>}
        {history.data.records.map(row => <details key={row.id} className="min-w-0 border-b border-border pb-3">
          <summary className="cursor-pointer">{label[row.action] ?? row.action} {row.targetId && '#' + row.targetId}
            <span className="ml-2 text-xs text-muted-foreground">站主 #{row.operatorId} · {row.occurredAt}</span>
          </summary>
          <div className="mt-3 grid gap-3 md:grid-cols-2">
            {[row.beforeState, row.afterState].map((value, i) => <div key={i} className="min-w-0 rounded-xl bg-muted/60 p-3">
              <strong className="text-xs">{i ? '变更后' : '变更前'}</strong>
              <pre className="mt-2 max-h-64 overflow-auto whitespace-pre-wrap break-all text-xs">{value || '无对应记录'}</pre>
            </div>)}
          </div>
          {['STALL_STATUS','DISH_EDIT','DISH_STATUS'].includes(row.action) &&
            <Button className="mt-3" size="sm" variant="outline" disabled={busy}
              onClick={() => void restore(row.id, true)}>恢复变更前的状态</Button>}
        </details>)}
        <PaginationBar page={page} pageSize={8} total={history.data.total} onPageChange={setPage} />
      </>}
  </div>
}
