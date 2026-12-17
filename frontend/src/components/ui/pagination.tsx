import { type FormEvent } from 'react'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { Button } from './button'

interface PaginationBarProps {
  page: number
  pageSize: number
  total: number
  onPageChange: (nextPage: number) => void
}

export function PaginationBar({
  page,
  pageSize,
  total,
  onPageChange,
}: PaginationBarProps) {
  const totalPages = Math.max(1, Math.ceil(total / pageSize))
  if (total <= pageSize && page === 1) {
    return (
      <div className="flex items-center justify-between pt-3 text-xs text-muted-foreground">
        <span>共 {total} 条记录</span>
      </div>
    )
  }

  const handleJump = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    const input = e.currentTarget.elements.namedItem('jump') as HTMLInputElement
    const parsed = Number.parseInt(input.value, 10)
    if (Number.isNaN(parsed)) {
      input.value = String(page)
      return
    }
    const target = Math.max(1, Math.min(totalPages, parsed))
    input.value = String(target)
    if (target !== page) {
      onPageChange(target)
    }
  }

  return (
    <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3 text-xs text-muted-foreground">
      <span className="tabular-nums">
        第 {page} / {totalPages} 页 · 共 {total} 条
      </span>
      <div className="flex flex-wrap items-center gap-1.5">
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={page <= 1}
          onClick={() => onPageChange(page - 1)}
        >
          <ChevronLeft className="h-3.5 w-3.5" />
          上一页
        </Button>

        {totalPages > 1 && (
          <form
            onSubmit={handleJump}
            className="inline-flex items-center gap-1.5 rounded-full border border-border bg-background/80 px-2.5 py-0.5"
          >
            <span className="text-[11px] text-muted-foreground">跳至</span>
            <input
              type="text"
              inputMode="numeric"
              aria-label="输入目标页码"
              key={page}
              name="jump"
              defaultValue={page}
              onChange={(e) => { e.currentTarget.value = e.currentTarget.value.replace(/\D/g, '') }}
              onFocus={(e) => e.currentTarget.select()}
              className="h-6 w-11 rounded-md border border-border/80 bg-card px-1.5 text-center text-xs font-medium tabular-nums text-foreground outline-none transition focus:border-primary"
            />
            <span className="text-[11px] text-muted-foreground">页</span>
            <button
              type="submit"
              className="rounded-full bg-primary/[0.12] px-2 py-0.5 text-[11px] font-medium text-primary transition hover:bg-primary hover:text-primary-foreground"
            >
              跳转
            </button>
          </form>
        )}

        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={page >= totalPages}
          onClick={() => onPageChange(page + 1)}
        >
          下一页
          <ChevronRight className="h-3.5 w-3.5" />
        </Button>
      </div>
    </div>
  )
}
