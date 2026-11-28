export type ToastVariant = 'default' | 'success' | 'warning' | 'destructive'

export interface ToastMessage {
  id: string
  title: string
  description?: string
  variant: ToastVariant
}

type Listener = (toast: ToastMessage) => void
const listeners = new Set<Listener>()

export function subscribeToasts(fn: Listener): () => void {
  listeners.add(fn)
  return () => {
    listeners.delete(fn)
  }
}

export function notify(
  title: string,
  options?: { description?: string; variant?: ToastVariant },
) {
  const item: ToastMessage = {
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    title,
    description: options?.description,
    variant: options?.variant ?? 'default',
  }
  listeners.forEach((fn) => fn(item))
}
