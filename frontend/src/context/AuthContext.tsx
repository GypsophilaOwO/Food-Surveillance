import { createContext, useContext } from 'react'
import type { LoginDTO, RegisterDTO, User } from '@/types'
import type { OwnerActivation } from '@/api/passkeys'

interface AuthContextValue {
  user: User | null
  token: string | null
  loading: boolean
  isAuthenticated: boolean
  isAdmin: boolean
  isStaffOrAdmin: boolean
  loginOwner: (pending?: OwnerActivation) => Promise<User>
  login: (dto: LoginDTO) => Promise<User>
  register: (dto: RegisterDTO) => Promise<User>
  logout: () => void
  clearSession: () => boolean
  refreshProfile: () => Promise<void>
}

export const AuthContext = createContext<AuthContextValue | null>(null)

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext)
  if (!ctx) throw new Error('useAuth 必须在 AuthProvider 内部使用')
  return ctx
}
