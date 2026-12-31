import { request } from './client'
import type { LoginDTO, LoginVO, RegisterDTO, RegisterVO, User } from '@/types'

export const authApi = {
  login: (dto: LoginDTO) => request.post<LoginVO>('/auth/login', dto),
  register: (dto: RegisterDTO) => request.post<RegisterVO>('/auth/register', dto),
  logout: (token?: string) =>
    request.post<void>('/auth/logout', undefined, {
      silentError: true,
      headers: token ? { Authorization: `Bearer ${token}` } : undefined,
    }),
  getCurrentInfo: (signal?: AbortSignal, token?: string | null) => request.get<User>('/auth/info', {
    signal, headers: token ? { Authorization: `Bearer ${token}` } : undefined,
  }),
  getUserById: (id: number) => request.get<User>(`/auth/user/${id}`),
}
