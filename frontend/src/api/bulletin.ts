import { request } from './client'
import type { EarlyWarningBulletin } from '@/types'

export const bulletinApi = {
  getActive: () => request.get<EarlyWarningBulletin[]>('/bulletin/active'),
  publish: (bulletin: EarlyWarningBulletin) =>
    request.post<EarlyWarningBulletin>('/bulletin/publish', bulletin),
  revoke: (id: number) => request.post<boolean>(`/bulletin/${id}/revoke`),
}
