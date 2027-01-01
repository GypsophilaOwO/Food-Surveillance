import { useState } from 'react'
import { ScanSearch, ZoomOut } from 'lucide-react'
import type { PackageVision } from '@/types/vo'

const names = { ingredients: '配料表', nutrition: '营养表', warning: '致敏提示', zoom: '建议放大处' }
const colors = {
  ingredients: 'bg-emerald-800 text-white',
  nutrition: 'bg-sky-800 text-white',
  warning: 'bg-amber-800 text-white',
  zoom: 'bg-stone-800 text-white outline-dashed outline-1 outline-offset-2',
}

export function PackagePreview({ src, vision }: { src: string, vision?: PackageVision }) {
  const [selected, select] = useState<number | null>(null)
  const markers = vision?.markers ?? []
  const focus = selected == null ? null : markers[selected]
  const warning = markers.some(p => p.kind === 'warning')
  return <section aria-label="包装定位" className="min-w-0 overflow-hidden rounded-2xl border border-border bg-background">
    {vision && <div className="flex flex-wrap items-center gap-x-2 gap-y-1 px-4 py-3" role="status">
      <ScanSearch aria-hidden className="size-4 shrink-0 text-primary" />
      <strong className="text-sm">{vision.view === 'front' ? '包装正面' : '标签细节'}</strong>
      {vision.category && <span className="rounded-full bg-muted px-2 py-1 text-xs">
        {vision.review ? '待核对' : '可能是'} · {vision.category}
      </span>}
    </div>}
    <div className="flex justify-center overflow-hidden bg-muted/60">
      <div className="relative w-fit max-w-full overflow-hidden">
        <img src={src} alt="配料表预览" className="block max-h-72 w-auto max-w-full motion-safe:transition-transform"
          style={focus ? { transformOrigin: `${100 * focus.x}% ${100 * focus.y}%`, transform: 'scale(2.5)' } : undefined} />
        {!focus && markers.map(({kind,x,y}, i) =>
          <span key={kind} aria-hidden className={`pointer-events-none absolute grid size-6 -translate-x-1/2 -translate-y-1/2 place-items-center rounded-full border-2 border-white text-xs font-semibold shadow-md ${colors[kind]}`}
            style={{ left: `clamp(13px, ${x * 100}%, 100% - 13px)`, top: `clamp(13px, ${y * 100}%, 100% - 13px)` }}>{i+1}</span>)}
      </div>
    </div>
    {vision && <div className="space-y-2 px-4 py-3 text-sm leading-relaxed">
      {markers.length > 0 && <>
        <p className="text-xs text-muted-foreground">{focus ? '已放大，点选其他位置或查看全图' : '点下方标记，放大核对原图'}</p>
        <div className="flex flex-wrap gap-2">
          {markers.map(({kind,source}, i) =>
            <button type="button" key={kind} aria-pressed={selected === i}
              className="inline-flex min-h-10 items-center gap-1.5 rounded-xl border px-2 text-xs font-medium hover:bg-muted aria-pressed:border-primary aria-pressed:bg-muted"
              onClick={() => select(selected === i ? null : i)}>
              <span className={`inline-grid size-5 place-items-center rounded-full ${colors[kind]}`}>{i+1}</span>
              {names[kind]}{source === 'visual' && kind !== 'zoom' && '候选'}
            </button>)}
          {focus && <button type="button" className="inline-flex min-h-10 items-center gap-1 px-2 text-xs underline" onClick={() => select(null)}>
            <ZoomOut className="size-4" />查看全图
          </button>}
        </div>
      </>}
      {vision.guidance.map(note => <p className="font-medium text-amber-800 dark:text-amber-300" key={note}>{note}</p>)}
      <p className="text-muted-foreground">{vision.view === 'front'
        ? '品类仅供参考。请翻到背面，拍全配料表和致敏提示。'
        : warning ? '已标出疑似致敏提示。请对照原文，特别留意“可能含有”和共用生产线。'
        : '未定位到致敏提示，仍可能存在过敏原。请核对包装其他位置或补拍。'}</p>
    </div>}
  </section>
}
