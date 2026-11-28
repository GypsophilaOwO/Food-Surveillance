import { type ClassValue, clsx } from 'clsx'
import { twMerge } from 'tailwind-merge'

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs))
}

export function formatDateTime(value?: string | null): string {
  if (!value) return '--'
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return value.replace('T', ' ').slice(0, 19)
  return date.toLocaleString('zh-CN', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  })
}

export function formatPercent(value?: number | null, digits = 1): string {
  if (value === undefined || value === null || Number.isNaN(value)) return '--'
  return `${(value * 100).toFixed(digits)}%`
}

export function formatDishPrice(value?: number | null, domain?: string | null): string {
  const num = Number(value ?? 0).toFixed(2)
  const symbol = (domain || 'CN').toUpperCase() === 'US' ? '$' : '¥'
  return `${symbol}${num}`
}
