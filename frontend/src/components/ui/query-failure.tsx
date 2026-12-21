import { Button } from './button'

export function QueryFailure({ name, retry }: { name: string; retry: () => void }) {
  return (
    <div role="alert" className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-500/40 bg-amber-500/5 p-3 text-sm">
      <span>{name}加载失败，请重试。</span>
      <Button type="button" size="sm" variant="outline" onClick={retry}>重试</Button>
    </div>
  )
}
