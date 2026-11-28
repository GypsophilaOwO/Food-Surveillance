import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react'
import { authApi, TOKEN_STORAGE_KEY, USER_STORAGE_KEY } from '@/api'
import type { LoginDTO, RegisterDTO, User } from '@/types'

interface AuthContextValue {
  user: User | null
  token: string | null
  loading: boolean
  isAuthenticated: boolean
  isAdmin: boolean
  isStaffOrAdmin: boolean
  login: (dto: LoginDTO) => Promise<User>
  register: (dto: RegisterDTO) => Promise<User>
  logout: () => void
  refreshProfile: () => Promise<void>
}

const AuthContext = createContext<AuthContextValue | null>(null)

function readStoredUser(): User | null {
  try {
    const raw = localStorage.getItem(USER_STORAGE_KEY)
    return raw ? (JSON.parse(raw) as User) : null
  } catch {
    return null
  }
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [token, setToken] = useState<string | null>(() => localStorage.getItem(TOKEN_STORAGE_KEY))
  const [user, setUser] = useState<User | null>(() => readStoredUser())
  const [loading, setLoading] = useState<boolean>(Boolean(localStorage.getItem(TOKEN_STORAGE_KEY)))

  const logout = useCallback(() => {
    const activeToken = localStorage.getItem(TOKEN_STORAGE_KEY)
    localStorage.removeItem(TOKEN_STORAGE_KEY)
    localStorage.removeItem(USER_STORAGE_KEY)
    setToken(null)
    setUser(null)
    if (activeToken) {
      void authApi.logout(activeToken).catch(() => {})
    }
  }, [])

  const refreshProfile = useCallback(async () => {
    const currentToken = localStorage.getItem(TOKEN_STORAGE_KEY)
    if (!currentToken) {
      setLoading(false)
      return
    }
    try {
      const info = await authApi.getCurrentInfo()
      localStorage.setItem(USER_STORAGE_KEY, JSON.stringify(info))
      setUser(info)
    } catch {
      logout()
    } finally {
      setLoading(false)
    }
  }, [logout])

  useEffect(() => {
    void refreshProfile()
  }, [refreshProfile])

  useEffect(() => {
    const onUnauthorized = () => {
      logout()
    }
    window.addEventListener('foodsec:unauthorized', onUnauthorized)
    return () => window.removeEventListener('foodsec:unauthorized', onUnauthorized)
  }, [logout])

  const login = useCallback(async (dto: LoginDTO) => {
    const vo = await authApi.login(dto)
    localStorage.setItem(TOKEN_STORAGE_KEY, vo.token)
    localStorage.setItem(USER_STORAGE_KEY, JSON.stringify(vo.user))
    setToken(vo.token)
    setUser(vo.user)
    return vo.user
  }, [])

  const register = useCallback(async (dto: RegisterDTO) => {
    return authApi.register(dto)
  }, [])

  const value = useMemo<AuthContextValue>(() => {
    const role = (user?.role || '').toUpperCase()
    return {
      user,
      token,
      loading,
      isAuthenticated: Boolean(token && user),
      isAdmin: role === 'ADMIN',
      isStaffOrAdmin: role === 'ADMIN' || role === 'STALL_STAFF',
      login,
      register,
      logout,
      refreshProfile,
    }
  }, [user, token, loading, login, register, logout, refreshProfile])

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext)
  if (!ctx) throw new Error('useAuth 必须在 AuthProvider 内部使用')
  return ctx
}
