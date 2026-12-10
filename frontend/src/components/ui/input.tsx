import * as React from 'react'
import {
  computeGlideDurationSec,
  readControlTypography,
  splitLayoutAndControlClasses,
  type ControlTypography,
} from '@/lib/marquee'
import { cn } from '@/lib/utils'

export type InputProps = React.InputHTMLAttributes<HTMLInputElement>

const MARQUEE_ALLOWED_TYPES = new Set([undefined, '', 'text', 'search', 'email', 'url', 'tel'])

export const Input = React.forwardRef<HTMLInputElement, InputProps>(
  (
    {
      className,
      type,
      placeholder,
      value,
      defaultValue,
      title,
      onMouseEnter,
      onMouseLeave,
      onFocus,
      onBlur,
      onChange,
      ...props
    },
    forwardedRef,
  ) => {
    const innerRef = React.useRef<HTMLInputElement | null>(null)
    const viewportRef = React.useRef<HTMLDivElement | null>(null)
    const trackRef = React.useRef<HTMLSpanElement | null>(null)

    const [hovered, setHovered] = React.useState(false)
    const [focused, setFocused] = React.useState(false)
    const [typo, setTypo] = React.useState<ControlTypography | null>(null)
    const [overflowPx, setOverflowPx] = React.useState(0)
    const [shifted, setShifted] = React.useState(false)

    const allowMarquee = MARQUEE_ALLOWED_TYPES.has(type)
    const { wrapperClass, controlClass } = React.useMemo(
      () => splitLayoutAndControlClasses(className),
      [className],
    )

    const setMergedRef = React.useCallback(
      (node: HTMLInputElement | null) => {
        innerRef.current = node
        if (typeof forwardedRef === 'function') {
          forwardedRef(node)
        } else if (forwardedRef) {
          forwardedRef.current = node
        }
      },
      [forwardedRef],
    )

    const liveValue =
      value !== undefined && value !== null
        ? String(value)
        : innerRef.current?.value || ''
    const hasValue = liveValue.length > 0
    const mode: 'placeholder' | 'value' | null = !allowMarquee
      ? null
      : !hasValue && placeholder
        ? 'placeholder'
        : hasValue && !focused
          ? 'value'
          : null
    const candidateText = mode === 'placeholder' ? (placeholder || '') : mode === 'value' ? liveValue : ''
    const shouldProbe = hovered && Boolean(mode) && Boolean(candidateText)

    // 在真正渲染出的 DOM span 上直接测量精确溢出像素，保证 0 误差停在最后一字右缘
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
    }, [shouldProbe, candidateText, typo])

    const activeMarquee = shouldProbe && overflowPx > 1
    const durationSec = computeGlideDurationSec(overflowPx)

    return (
      <div
        className={cn('relative w-full', wrapperClass)}
        onMouseEnter={(e) => {
          setTypo(readControlTypography(innerRef.current, 0))
          setHovered(true)
          onMouseEnter?.(e as unknown as React.MouseEvent<HTMLInputElement>)
        }}
        onMouseLeave={(e) => {
          setHovered(false)
          setShifted(false)
          setOverflowPx(0)
          onMouseLeave?.(e as unknown as React.MouseEvent<HTMLInputElement>)
        }}
      >
        <input
          type={type}
          placeholder={placeholder}
          value={value}
          defaultValue={defaultValue}
          title={title}
          className={cn(
            'flex h-9 w-full rounded-xl border border-input bg-card px-3 py-1 text-sm shadow-sm transition-colors placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50',
            controlClass,
            activeMarquee && mode === 'placeholder' && 'placeholder:text-transparent',
            activeMarquee && mode === 'value' && 'text-transparent',
          )}
          ref={setMergedRef}
          onFocus={(e) => {
            setFocused(true)
            onFocus?.(e)
          }}
          onBlur={(e) => {
            setFocused(false)
            onBlur?.(e)
          }}
          onChange={(e) => {
            onChange?.(e)
            if (value === undefined) {
              setTypo(readControlTypography(innerRef.current, 0))
            }
          }}
          {...props}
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
              className={cn(
                'foodsec-marquee-track inline-block select-none whitespace-nowrap',
                mode === 'placeholder' ? 'text-muted-foreground' : 'text-foreground',
              )}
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
              {candidateText}
            </span>
          </div>
        )}
      </div>
    )
  },
)
Input.displayName = 'Input'
