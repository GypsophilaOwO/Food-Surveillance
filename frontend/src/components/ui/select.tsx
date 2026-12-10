import * as React from 'react'
import { ChevronDown } from 'lucide-react'
import {
  computeGlideDurationSec,
  readControlTypography,
  splitLayoutAndControlClasses,
  type ControlTypography,
} from '@/lib/marquee'
import { cn } from '@/lib/utils'

export type NativeSelectProps = React.SelectHTMLAttributes<HTMLSelectElement>

export const Select = React.forwardRef<HTMLSelectElement, NativeSelectProps>(
  (
    {
      className,
      children,
      value,
      defaultValue,
      title,
      onChange,
      onMouseEnter,
      onMouseLeave,
      onMouseDown,
      onBlur,
      ...props
    },
    forwardedRef,
  ) => {
    const innerRef = React.useRef<HTMLSelectElement | null>(null)
    const viewportRef = React.useRef<HTMLDivElement | null>(null)
    const trackRef = React.useRef<HTMLSpanElement | null>(null)

    const [hovered, setHovered] = React.useState(false)
    const [menuPressed, setMenuPressed] = React.useState(false)
    const [selectedLabel, setSelectedLabel] = React.useState('')
    const [typo, setTypo] = React.useState<ControlTypography | null>(null)
    const [overflowPx, setOverflowPx] = React.useState(0)
    const [shifted, setShifted] = React.useState(false)

    const { wrapperClass, controlClass } = React.useMemo(
      () => splitLayoutAndControlClasses(className),
      [className],
    )

    const setMergedRef = React.useCallback(
      (node: HTMLSelectElement | null) => {
        innerRef.current = node
        if (typeof forwardedRef === 'function') {
          forwardedRef(node)
        } else if (forwardedRef) {
          forwardedRef.current = node
        }
      },
      [forwardedRef],
    )

    const syncLabel = React.useCallback(() => {
      const el = innerRef.current
      if (!el) return
      const opt = el.selectedIndex >= 0 ? el.options[el.selectedIndex] : null
      setSelectedLabel(opt?.text?.trim() || '')
      setTypo(readControlTypography(el, 32))
    }, [])

    React.useLayoutEffect(() => {
      syncLabel()
    }, [syncLabel, value, defaultValue, children])

    const shouldProbe = hovered && !menuPressed && Boolean(selectedLabel)

    React.useLayoutEffect(() => {
      if (!shouldProbe) {
        setOverflowPx(0)
        setShifted(false)
        return
      }
      const vp = viewportRef.current
      const tr = trackRef.current
      if (!vp || !tr) return
      const exact = Math.ceil(tr.getBoundingClientRect().width - vp.clientWidth)
      if (exact > 1) {
        setOverflowPx(exact)
        const raf = window.requestAnimationFrame(() => setShifted(true))
        return () => window.cancelAnimationFrame(raf)
      }
      setOverflowPx(0)
      setShifted(false)
    }, [shouldProbe, selectedLabel, typo])

    const activeMarquee = shouldProbe && overflowPx > 1
    const durationSec = computeGlideDurationSec(overflowPx)

    return (
      <div
        className={cn('relative w-full', wrapperClass)}
        onMouseEnter={(e) => {
          syncLabel()
          setHovered(true)
          onMouseEnter?.(e as unknown as React.MouseEvent<HTMLSelectElement>)
        }}
        onMouseLeave={(e) => {
          setHovered(false)
          setMenuPressed(false)
          setShifted(false)
          setOverflowPx(0)
          onMouseLeave?.(e as unknown as React.MouseEvent<HTMLSelectElement>)
        }}
      >
        <select
          ref={setMergedRef}
          value={value}
          defaultValue={defaultValue}
          title={title}
          className={cn(
            'flex h-9 w-full appearance-none truncate rounded-xl border border-input bg-card py-1 pl-3 pr-8 text-sm shadow-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50',
            controlClass,
            activeMarquee && 'text-transparent',
          )}
          onMouseDown={(e) => {
            setMenuPressed(true)
            setShifted(false)
            onMouseDown?.(e)
          }}
          onBlur={(e) => {
            setMenuPressed(false)
            onBlur?.(e)
          }}
          onChange={(e) => {
            setMenuPressed(false)
            onChange?.(e)
            window.requestAnimationFrame(syncLabel)
          }}
          {...props}
        >
          {children}
        </select>

        <ChevronDown
          aria-hidden="true"
          className="pointer-events-none absolute right-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground"
        />

        {shouldProbe && typo && (
          <div
            ref={viewportRef}
            aria-hidden="true"
            className={cn(
              'pointer-events-none absolute inset-y-0 flex items-center overflow-hidden',
              activeMarquee && shifted && 'foodsec-marquee-viewport-shifted',
              !activeMarquee && 'opacity-0',
            )}
            style={{
              left: `${typo.padLeft}px`,
              right: `${typo.padRight}px`,
            }}
          >
            <span
              ref={trackRef}
              className="foodsec-marquee-track inline-block select-none whitespace-nowrap text-foreground"
              style={{
                fontSize: typo.fontSize,
                fontWeight: typo.fontWeight,
                fontFamily: typo.fontFamily,
                letterSpacing: typo.letterSpacing,
                transform: activeMarquee && shifted ? `translateX(-${overflowPx}px)` : 'translateX(0px)',
                transition:
                  activeMarquee && shifted
                    ? `transform ${durationSec}s cubic-bezier(0.22, 1, 0.36, 1) 0.12s`
                    : 'transform 0.25s ease-out',
              }}
            >
              {selectedLabel}
            </span>
          </div>
        )}
      </div>
    )
  },
)
Select.displayName = 'Select'
