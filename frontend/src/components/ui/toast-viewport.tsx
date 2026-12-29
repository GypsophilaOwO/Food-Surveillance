import { useEffect, useState } from 'react'
import { AlertTriangle, CheckCircle2, Info, X, XCircle } from 'lucide-react'
import { subscribeToasts, type ToastMessage } from '@/lib/notify'
import { cn } from '@/lib/utils'

export function ToastViewport() {
  const [items, setItems] = useState<ToastMessage[]>([])

  useEffect(() => {
    return subscribeToasts((toast) => {
      setItems((prev) => [...prev.slice(-3), toast])
      setTimeout(() => {
        setItems((prev) => prev.filter((t) => t.id !== toast.id))
      }, 4200)
    })
  }, [])

  if (items.length === 0) return null

  return (
    <div className="toast-viewport fixed bottom-4 right-4 z-[100] flex w-[360px] max-w-[92vw] flex-col gap-2">
      {items.map((item) => {
        const Icon =
          item.variant === 'success'
            ? CheckCircle2
            : item.variant === 'warning'
              ? AlertTriangle
              : item.variant === 'destructive'
                ? XCircle
                : Info

        return (
          <div
            key={item.id}
            className={cn(
              'flex items-start gap-3 rounded-2xl border bg-card p-3.5 shadow-lg transition-all',
              item.variant === 'destructive' && 'border-[#FECACA] bg-[#FEF2F2] text-[#991B1B] dark:bg-red-950/90 dark:text-red-100',
              item.variant === 'warning' && 'border-[#FDE68A] bg-[#FFFBEB] text-[#92400E] dark:bg-amber-950/90 dark:text-amber-100',
              item.variant === 'success' && 'border-[#A7F3D0] bg-[#ECFDF5] text-[#14532D] dark:bg-emerald-950/90 dark:text-emerald-100',
            )}
          >
            <Icon className="mt-0.5 h-4 w-4 shrink-0" />
            <div className="min-w-0 flex-1">
              <div className="text-sm font-semibold">{item.title}</div>
              {item.description && (
                <div className="mt-0.5 text-xs opacity-90 break-words">{item.description}</div>
              )}
            </div>
            <button
              type="button"
              onClick={() => setItems((prev) => prev.filter((t) => t.id !== item.id))}
              className="rounded p-0.5 opacity-60 hover:opacity-100"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        )
      })}
    </div>
  )
}
