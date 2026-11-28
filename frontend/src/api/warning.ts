import { request } from './client'
import type { PersonalCheckDTO, PersonalWarningLog, PersonalWarningResultVO } from '@/types'

export const warningApi = {
  evaluate: (dto: PersonalCheckDTO) => request.post<PersonalWarningResultVO>('/warning/evaluate', dto),
  getHistory: (userId: number) => request.get<PersonalWarningLog[]>(`/warning/history/${userId}`),
}
