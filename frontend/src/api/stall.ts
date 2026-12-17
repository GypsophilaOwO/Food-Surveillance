import { request } from './client'
import type { CanteenStall } from '@/types'

export const stallApi = {
  list: (dataDomain?: string, signal?: AbortSignal) =>
    request.get<CanteenStall[]>('/stall/list', {
      signal,
      params: dataDomain ? { dataDomain } : undefined,
    }),
  getById: (id: number) => request.get<CanteenStall>(`/stall/${id}`),
  create: (stall: CanteenStall) => request.post<CanteenStall>('/stall/create', stall),
  updateStatus: (id: number, status: number) =>
    request.post<boolean>(`/stall/${id}/status`, null, { params: { status } }),
}
