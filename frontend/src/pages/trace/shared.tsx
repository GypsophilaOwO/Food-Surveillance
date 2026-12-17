import type { ReactNode } from 'react'
import { AlertCircle, LoaderCircle, PackageSearch } from 'lucide-react'
import { type Run, scenes } from '@/api/trace'

export const control = 'w-full min-w-0 rounded-xl border border-input bg-background px-3 py-2 text-sm text-foreground outline-none focus:ring-2 focus:ring-ring disabled:opacity-70'
export const panel = 'rounded-2xl border bg-card p-4 sm:p-5'
export const muted = 'text-xs leading-5 text-muted-foreground'
export function Field({label, children}: {label: string; children: ReactNode}) {
  return <label className="grid min-w-0 content-start gap-1.5 text-sm font-medium">{label}{children}</label>
}
export function State({error, empty, retry}: {error?: string; empty?: string; retry?: () => void}) {
  const Icon = error ? AlertCircle : empty ? PackageSearch : LoaderCircle
  return <div role="status" className={`flex items-center justify-center gap-2 px-4 py-8 text-sm ${error ? 'text-destructive' : 'text-muted-foreground'}`}>
    <Icon className={`h-5 w-5 shrink-0 ${!error && !empty ? 'animate-spin' : ''}`} />{error || empty || '正在查询记录…'}
    {error && retry && <button type="button" className="underline underline-offset-4" onClick={retry}>重试</button>}
  </div>
}
export function Tag({warn, children}: {warn?: boolean; children: ReactNode}) {
  return <span className={`inline-flex max-w-full items-center break-all rounded-full px-2.5 py-1 text-xs font-medium ${warn ? 'bg-amber-500/10 text-amber-800 dark:text-amber-300' : 'bg-emerald-500/10 text-emerald-800 dark:text-emerald-300'}`}>{children}</span>
}
export function RunLabel({run}: {run: Run}) {
  return <div className="min-w-0 space-y-1 break-words">
    <div className="font-semibold">{run.dishName} <span className="text-xs font-normal text-muted-foreground">{run.meal} · {run.pot}</span></div>
    <div className={muted}>{run.stallName} · {scenes[run.scene]} · {run.startsAt.slice(0,16)} 至 {run.endsAt.slice(0,10) === run.startsAt.slice(0,10) ? run.endsAt.slice(11,16) : run.endsAt.slice(0,16)}</div>
  </div>
}
