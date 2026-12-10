/**
 * 通用溢出检测与丝滑悬浮滑动辅助工具
 * 采用真实 DOM 样式测量，确保滑至最后一个字的右边缘精准停止，零多余留白。
 */

const LAYOUT_TOKEN_RE =
  /^(?:[a-z0-9-]+:)*(?:col-span-|col-start-|col-end-|row-span-|w-|min-w-|max-w-|flex-|shrink|grow|basis-|self-|justify-self-|place-self-|order-|m-|mt-|mb-|ml-|mr-|mx-|my-)/

export function splitLayoutAndControlClasses(className?: string): {
  wrapperClass: string
  controlClass: string
} {
  if (!className || !className.trim()) {
    return { wrapperClass: '', controlClass: '' }
  }
  const wrapperTokens: string[] = []
  const controlTokens: string[] = []
  for (const token of className.trim().split(/\s+/)) {
    if (!token) continue
    if (LAYOUT_TOKEN_RE.test(token)) {
      wrapperTokens.push(token)
    } else {
      controlTokens.push(token)
    }
  }
  return {
    wrapperClass: wrapperTokens.join(' '),
    controlClass: controlTokens.join(' '),
  }
}

export interface ControlTypography {
  padLeft: number
  padRight: number
  fontSize: string
  fontWeight: string
  fontFamily: string
  letterSpacing: string
}

export function readControlTypography(
  el: HTMLElement | null,
  minRightReservePx = 0,
): ControlTypography | null {
  if (!el || typeof window === 'undefined') return null
  const cs = window.getComputedStyle(el)
  return {
    padLeft: parseFloat(cs.paddingLeft) || 12,
    padRight: Math.max(parseFloat(cs.paddingRight) || 12, minRightReservePx),
    fontSize: cs.fontSize || '14px',
    fontWeight: cs.fontWeight || '400',
    fontFamily: cs.fontFamily || 'inherit',
    letterSpacing: cs.letterSpacing || 'normal',
  }
}

/**
 * 根据精确溢出像素计算平滑过渡时长（匀速约 48px/s，保证丝滑且不拖沓）。
 */
export function computeGlideDurationSec(overflowPx: number): number {
  return Number(Math.min(3.8, Math.max(0.45, overflowPx / 48 + 0.35)).toFixed(2))
}
