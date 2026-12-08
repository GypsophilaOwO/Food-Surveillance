import { request } from './client'
import type {
  AdminUserProfileSummary,
  DiseaseCatalogVO,
  HealthMemberDTO,
  HealthProfileDTO,
  UserHealthMember,
  UserHealthProfile,
} from '@/types'

export const healthProfileApi = {
  getByUserId: (userId: number) => request.get<UserHealthProfile | null>(`/health-profile/${userId}`),
  save: (dto: HealthProfileDTO) => request.post<UserHealthProfile>('/health-profile/save', dto),
  remove: (userId: number) => request.delete<void>(`/health-profile/${userId}`),
  listMembers: (userId?: number) =>
    request.get<UserHealthMember[]>('/health-profile/members', {
      params: userId ? { userId } : undefined,
    }),
  saveMember: (dto: HealthMemberDTO) =>
    request.post<UserHealthMember>('/health-profile/member/save', dto),
  deleteMember: (memberId: number) =>
    request.delete<void>(`/health-profile/member/${memberId}`),
  listAdminUsers: () =>
    request.get<AdminUserProfileSummary[]>('/health-profile/admin/users'),
  getDiseaseCatalog: () =>
    request.get<DiseaseCatalogVO>('/health-profile/disease-catalog'),
}
