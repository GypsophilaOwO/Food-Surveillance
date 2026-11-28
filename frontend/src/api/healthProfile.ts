import { request } from './client'
import type { HealthProfileDTO, UserHealthProfile } from '@/types'

export const healthProfileApi = {
  getByUserId: (userId: number) => request.get<UserHealthProfile | null>(`/health-profile/${userId}`),
  save: (dto: HealthProfileDTO) => request.post<UserHealthProfile>('/health-profile/save', dto),
}
