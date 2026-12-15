import { useRef, useState, type PointerEvent } from 'react'
import { Thermometer, Timer } from 'lucide-react'
import { Slider } from '@/components/ui/slider'

interface StorageConditionSliderProps {
  kind: 'hours' | 'temperature'
  value: number
  onCommit: (value: number) => void
  onDraggingChange: (dragging: boolean) => void
}

export function StorageConditionSlider({ kind, value, onCommit, onDraggingChange }: StorageConditionSliderProps) {
  const isHours = kind === 'hours'
  const label = isHours ? '出餐后存放时长' : '环境 / 备餐区温度'
  const pointer = useRef<number | null>(null)
  const [draft, setDraft] = useState<number | null>(null)
  const display = draft ?? value

  function endDrag(event: PointerEvent) {
    if (pointer.current !== event.pointerId) return
    pointer.current = null
    setDraft(null)
    onDraggingChange(false)
  }

  return (
    <div className="space-y-1">
      <div className="flex items-center justify-between gap-1 text-xs">
        <span className="flex items-center gap-1.5 font-semibold">
          {isHours
            ? <Timer className="h-3.5 w-3.5 text-primary" />
            : <Thermometer className="h-3.5 w-3.5 text-[#F97316]" />}
          {label}
        </span>
        <span className="w-[4.5rem] shrink-0 whitespace-nowrap rounded-md bg-muted py-0.5 text-center font-mono font-bold tabular-nums">
          {isHours ? `${display.toFixed(1)} h` : `${display.toFixed(0)} ℃`}
        </span>
      </div>
      <Slider
        aria-label={label}
        className="h-7 cursor-grab active:cursor-grabbing"
        min={isHours ? 0 : -5}
        max={isHours ? 12 : 45}
        step={isHours ? 0.5 : 1}
        value={[display]}
        onPointerDown={(event) => {
          if (!event.isPrimary || event.button !== 0) {
            event.preventDefault()
            return
          }
          pointer.current = event.pointerId
          onDraggingChange(true)
        }}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
        onLostPointerCapture={endDrag}
        onValueChange={([next]) => {
          // 拖动只更新本控件。Radix 在松手或键盘调节时提交最终值。
          if (pointer.current !== null) setDraft(next)
        }}
        onValueCommit={([next]) => onCommit(next)}
      />
      <div className="flex justify-between text-[10px] text-muted-foreground">
        {isHours ? (
          <><span>0h 刚出锅</span><span>2h 临界线</span><span>12h 超时</span></>
        ) : (
          <><span>-5℃ 冷冻</span><span>4℃ 冷藏</span><span>25℃ 常温</span><span>45℃ 高温</span></>
        )}
      </div>
    </div>
  )
}
