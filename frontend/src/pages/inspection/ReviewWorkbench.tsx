import { useState } from 'react'
import { RefreshCw, ListFilter, Clock3 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { DomainFilterBar, DomainTag } from '@/components/ui/domain-switcher'
import { PaginationBar } from '@/components/ui/pagination'
import { Select } from '@/components/ui/select'
import { SmartSearchInput } from '@/components/ui/smart-search-input'
import { useAuth } from '@/context/AuthContext'
import type { AiReviewQueueItemVO, CanteenStall } from '@/types'
import { ReportActions } from './ReportActions'
import { queueReport } from './redactedReport'
import { ReviewSummary } from './ReviewSummary'
import { ReviewLearningPanel } from './ReviewLearningPanel'
import { ReviewQueue } from './ReviewQueue'
import { reviewLabels, isReviewStatus } from './reviewModel'
import { useReviewQueue, REVIEW_PAGE_SIZE } from './useReviewQueue'

interface Props {
  stalls: CanteenStall[]
  directoryFailed: boolean
  directoryLoading: boolean
  reloadDirectory: () => void
  revision: number
  refresh: () => void
  openLedger: (item: AiReviewQueueItemVO) => void
}

export function ReviewWorkbench({ stalls, directoryFailed, directoryLoading, reloadDirectory, revision, refresh, openLedger }: Props) {
  const { user, isAdmin, isStaffOrAdmin } = useAuth()
  const [expanded, setExpanded] = useState(false)
  const { data, error, loading, blocked, reload, dispatch, domain, keyword, stall, status, page } =
    useReviewQueue(stalls, !isAdmin, user?.stallId, revision)
  if (!isStaffOrAdmin) return null
  const choices = stalls.filter(item => (!domain || (item.dataDomain || 'CN') === domain)
    && (isAdmin || item.id === user?.stallId))
  const selectedMissing = stall && !choices.some(item => String(item.id) === stall)
  const activeFilters = [keyword.trim(), isAdmin && stall, status].filter(Boolean).length
  const reset = () => dispatch({ type: 'reset' })
  return <Card className="no-print min-w-0">
    <CardHeader className="space-y-3 p-3 sm:space-y-4 sm:p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <CardTitle className="text-base">复核工作台</CardTitle>
          </div>
          <p className="mt-1 hidden text-xs text-muted-foreground sm:block">{isAdmin
            ? '核对建档证据与原判后定案。对外演示请使用脱敏报告。'
            : '仅显示本档口记录。可核对证据，终审由监管员完成。'}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="outline" size="sm" type="button" disabled={loading || blocked} onClick={reload}>
            <RefreshCw size={14} />刷新
          </Button>
          <ReportActions label="本页脱敏展示" disabled={!data?.records.length} build={() => queueReport(data?.records ?? [])} />
        </div>
      </div>
      {directoryFailed && <div role="alert" className="text-sm">档口目录加载失败
        <Button type="button" variant="link" onClick={reloadDirectory}>重新加载档口</Button>
      </div>}
      {blocked ? <div role="status" className="py-5 text-center text-sm text-muted-foreground">
        {directoryFailed ? '获取所属档口后才能查看复核队列。'
          : user?.stallId && directoryLoading ? '正在核对所属档口…' : '当前账号没有可用的所属档口。'}
      </div> : <>
        <div className="flex flex-wrap items-center justify-between gap-2">
          {isAdmin ? <DomainFilterBar allowAll compact value={domain}
            onChange={value => dispatch({ type: 'domain', value })} /> : <DomainTag domain={domain} />}
          <Button type="button" size="sm" variant="outline" className="sm:hidden"
            aria-label="筛选条件" aria-expanded={expanded} aria-controls="review-filters"
            onClick={() => setExpanded(value => !value)}>
            <ListFilter size={14} />筛选{activeFilters > 0 ? ' · ' + activeFilters : ''}
          </Button>
          <Button type="button" size="sm" variant={status === 'REVIEW_REQUIRED' ? 'default' : 'outline'}
            aria-pressed={status === 'REVIEW_REQUIRED'}
            onClick={() => dispatch({ type: 'status', value: status === 'REVIEW_REQUIRED' ? '' : 'REVIEW_REQUIRED' })}>
            <Clock3 size={14} />待人工核验 · 未扣分 {data?.summary?.reviewRequiredCount ?? '—'}
          </Button>
        </div>
        <div id="review-filters" className={`${expanded ? 'grid' : 'hidden'} grid-cols-1 gap-2 sm:grid sm:grid-cols-2 lg:grid-cols-12`}>
          <SmartSearchInput scope="inspection" key={domain} dataDomain={domain} className="lg:col-span-4"
            value={keyword} onChange={value => dispatch({ type: 'keyword', value })}
            onSelectSuggestion={item => dispatch({ type: 'suggest', item, locked: !isAdmin })}
            placeholder="搜菜品 / 俗称 / 档口 / 拼音" />
          <Select aria-label="复核档口" className="lg:col-span-3" value={stall} disabled={!isAdmin}
            onChange={event => dispatch({ type: 'stall', value: event.target.value })}>
            {isAdmin && <option value="">全部档口 / 专柜</option>}
            {selectedMissing && <option value={stall}>所选档口暂不可用</option>}
            {choices.map(item => <option key={item.id} value={String(item.id)}>{item.stallName}</option>)}
          </Select>
          <Select aria-label="复核状态" className="lg:col-span-3" value={status}
            onChange={event => {
              const value = event.target.value
              if (isReviewStatus(value)) dispatch({ type: 'status', value })
            }}>
            <option value="">全部复核状态</option>
            {Object.entries(reviewLabels).map(([key, label]) => key === 'SPOT_CHECK' && !isAdmin
              ? null : <option key={key} value={key}>{label}</option>)}
          </Select>
          <Button type="button" variant="outline" className="lg:col-span-2" onClick={reset}>
            <ListFilter size={14} />清空筛选
          </Button>
        </div>
        {isAdmin && <ReviewLearningPanel revision={revision} sampling={status === 'SPOT_CHECK'}
          onSample={() => dispatch({ type: 'status', value: status === 'SPOT_CHECK' ? '' : 'SPOT_CHECK' })} />}
        {status === 'SPOT_CHECK' ? <p className="rounded-xl bg-muted/40 p-3 text-xs leading-relaxed">
          仅列出本阶段建档时未触发复核、尚未定案的非高危现场单。抽查顺序与模型分数无关。核对证据并同步定案后，符合条件的记录才会用于学习。
        </p> : !error && <ReviewSummary selected={status} summary={data?.summary} loading={loading}
          onSelect={value => dispatch({ type: 'status', value })} />}
      </>}
    </CardHeader>
    {!blocked && <CardContent className="space-y-3 px-3 sm:px-5">
      {error ? <div role="alert" className="py-8 text-center text-sm">
        复核队列加载失败<Button variant="outline" className="ml-3" onClick={reload}>重新加载队列</Button>
      </div> : loading ? <div role="status" className="py-8 text-center text-sm">正在加载复核队列…</div> : data && <>
        <h3 className="text-sm font-semibold" aria-live="polite">
          {status ? reviewLabels[status] : '全部复核工单'} · {data.total} 单
        </h3>
        {data.records.length ? <>
          <ReviewQueue records={data.records} admin={isAdmin} openLedger={openLedger} refresh={refresh} />
          <PaginationBar page={page} pageSize={REVIEW_PAGE_SIZE} total={data.total}
            onPageChange={value => dispatch({ type: 'page', value })} />
        </> : <div className="rounded-xl bg-muted/40 py-9 text-center text-sm text-muted-foreground">
          <p>当前范围内没有匹配的复核工单</p>
          {(keyword || status || (isAdmin && (domain || stall))) &&
            <Button type="button" size="sm" variant="link" onClick={reset}>查看全部可见工单</Button>}
        </div>}
      </>}
    </CardContent>}
  </Card>
}
