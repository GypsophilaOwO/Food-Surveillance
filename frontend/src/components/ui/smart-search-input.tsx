import { useEffect, useRef, useState, type KeyboardEvent } from 'react'
import { Search, Sparkles, X } from 'lucide-react'
import { searchApi, type SearchScope } from '@/api'
import { Input } from '@/components/ui/input'
import { cn } from '@/lib/utils'
import type { SearchSuggestionVO } from '@/types'

interface SmartSearchInputProps {
  scope: SearchScope
  value: string
  onChange: (next: string) => void
  onSelectSuggestion?: (item: SearchSuggestionVO) => void
  dataDomain?: string
  placeholder?: string
  className?: string
  inputClassName?: string
  compact?: boolean
}

const MATCH_TAG_STYLE: Record<string, string> = {
  精准匹配: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300',
  '俗称/方言': 'bg-amber-500/15 text-amber-700 dark:text-amber-300',
  跳字模糊: 'bg-sky-500/15 text-sky-700 dark:text-sky-300',
  拼音匹配: 'bg-indigo-500/15 text-indigo-700 dark:text-indigo-300',
  E编码: 'bg-violet-500/15 text-violet-700 dark:text-violet-300',
  多词匹配: 'bg-teal-500/15 text-teal-700 dark:text-teal-300',
  '配方/关联': 'bg-muted text-muted-foreground',
}

export function SmartSearchInput({
  scope,
  value,
  onChange,
  onSelectSuggestion,
  dataDomain,
  placeholder = '支持菜名 / 俗称 / 跳字 / 拼音',
  className,
  inputClassName,
  compact = false,
}: SmartSearchInputProps) {
  const [open, setOpen] = useState(false)
  const [focused, setFocused] = useState(false)
  const [items, setItems] = useState<SearchSuggestionVO[]>([])
  const [activeIdx, setActiveIdx] = useState(-1)
  const containerRef = useRef<HTMLDivElement | null>(null)
  const skipNextFetchRef = useRef(false)

  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false)
        setFocused(false)
      }
    }
    document.addEventListener('mousedown', handleClickOutside)
    return () => document.removeEventListener('mousedown', handleClickOutside)
  }, [])

  useEffect(() => {
    const q = value.trim()
    if (!q || !focused) {
      setItems([])
      setOpen(false)
      return
    }
    if (skipNextFetchRef.current) {
      skipNextFetchRef.current = false
      return
    }
    let cancelled = false
    const timer = window.setTimeout(() => {
      searchApi
        .suggest({ scope, q, dataDomain: dataDomain || undefined, limit: 8 })
        .then((res) => {
          if (cancelled) return
          const list = Array.isArray(res) ? res : []
          setItems(list)
          setActiveIdx(-1)
          setOpen(list.length > 0)
        })
        .catch(() => {
          if (!cancelled) {
            setItems([])
            setOpen(false)
          }
        })
    }, 150)

    return () => {
      cancelled = true
      window.clearTimeout(timer)
    }
  }, [value, scope, dataDomain, focused])

  const pickItem = (item: SearchSuggestionVO) => {
    skipNextFetchRef.current = true
    setOpen(false)
    setActiveIdx(-1)
    if (onSelectSuggestion) {
      onSelectSuggestion(item)
    } else {
      onChange(item.fillValue)
    }
  }

  const handleKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (!open || items.length === 0) return
    if (e.key === 'ArrowDown') {
      e.preventDefault()
      setActiveIdx((prev) => (prev + 1) % items.length)
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      setActiveIdx((prev) => (prev <= 0 ? items.length - 1 : prev - 1))
    } else if (e.key === 'Enter' && activeIdx >= 0 && activeIdx < items.length) {
      e.preventDefault()
      pickItem(items[activeIdx])
    } else if (e.key === 'Escape') {
      setOpen(false)
    }
  }

  return (
    <div ref={containerRef} className={cn('relative', className)}>
      <Search
        className={cn(
          'pointer-events-none absolute z-10 text-muted-foreground',
          compact ? 'left-2.5 top-2.5 h-3.5 w-3.5' : 'left-3 top-2.5 h-4 w-4',
        )}
      />
      <Input
        value={value}
        onFocus={() => {
          setFocused(true)
          if (items.length > 0 && value.trim()) setOpen(true)
        }}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={handleKeyDown}
        placeholder={placeholder}
        className={cn(
          compact
            ? value
              ? 'h-9 pl-8 pr-7 text-xs'
              : 'h-9 pl-8 pr-3 text-xs'
            : value
              ? 'pl-9 pr-8'
              : 'pl-9 pr-3',
          inputClassName,
        )}
      />
      {value && (
        <button
          type="button"
          aria-label="清空搜索"
          onClick={() => {
            onChange('')
            setItems([])
            setOpen(false)
          }}
          className={cn(
            'absolute right-2 z-10 rounded p-0.5 text-muted-foreground transition hover:text-foreground',
            compact ? 'top-2' : 'top-2.5',
          )}
        >
          <X className="h-3.5 w-3.5" />
        </button>
      )}

      {open && items.length > 0 && (
        <div className="absolute left-0 right-0 top-full z-50 mt-1.5 min-w-[260px] overflow-hidden rounded-xl border border-border bg-card shadow-xl">
          <div className="max-h-72 overflow-y-auto divide-y divide-border/60">
            {items.map((item, idx) => (
              <button
                key={`${item.entityType}-${item.id ?? idx}-${item.label}`}
                type="button"
                onMouseDown={(e) => {
                  e.preventDefault()
                  pickItem(item)
                }}
                className={cn(
                  'flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-xs transition',
                  idx === activeIdx
                    ? 'bg-primary/10 text-foreground'
                    : 'hover:bg-muted/60',
                )}
              >
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5">
                    <span className="truncate font-semibold text-foreground">
                      {item.label}
                    </span>
                    {item.extraBadge && (
                      <span className="shrink-0 rounded bg-muted px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground">
                        {item.extraBadge}
                      </span>
                    )}
                  </div>
                  {item.subLabel && (
                    <div className="mt-0.5 truncate text-[11px] text-muted-foreground">
                      {item.subLabel}
                    </div>
                  )}
                </div>
                {item.matchTag && (
                  <span
                    className={cn(
                      'shrink-0 rounded-md px-1.5 py-0.5 text-[10px] font-medium whitespace-nowrap',
                      MATCH_TAG_STYLE[item.matchTag] || 'bg-muted text-muted-foreground',
                    )}
                  >
                    {item.matchTag}
                  </span>
                )}
              </button>
            ))}
          </div>
          <div className="flex items-center gap-1.5 border-t border-border/70 bg-muted/30 px-3 py-1.5 text-[10px] text-muted-foreground">
            <Sparkles className="h-3 w-3 shrink-0 text-primary" />
            <span>已启用通用智能匹配：支持方言俗称、跳字简称、全拼与首字母</span>
          </div>
        </div>
      )}
    </div>
  )
}
