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

  return (
    <div className="flex items-center justify-between border-t border-border pt-3 text-xs text-muted-foreground">
      <span className="tabular-nums">
        第 {page} / {totalPages} 页 · 共 {total} 条
      </span>
      <div className="flex items-center gap-1.5">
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
