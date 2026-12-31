import { useCallback, useMemo, useState, useSyncExternalStore, type ReactNode } from 'react'
import { ApiError, authApi, TOKEN_STORAGE_KEY, USER_STORAGE_KEY } from '@/api'
import { notify } from '@/lib/notify'
import { clearOcrDraft } from '@/lib/ocrDishDraft'
import { useLatestQuery } from '@/hooks/useLatestQuery'
import type { LoginDTO, LoginVO } from '@/types'
import { AuthContext } from './AuthContext'
import { ownerSession, type OwnerActivation } from '@/api/passkeys'

const sessionChanged = 'foodsec:session-changed'
const readToken = () => localStorage.getItem(TOKEN_STORAGE_KEY)

function subscribe(update: () => void) {
  const events = ['storage', 'pageshow', sessionChanged, 'foodsec:unauthorized']
  // Older builds cached an entire login response here, including a second copy of the token.
  localStorage.removeItem(USER_STORAGE_KEY)
  const onChange = (event: Event) => {
    if (event.type === sessionChanged || event.type === 'foodsec:unauthorized' ||
        (event instanceof StorageEvent && (event.key === TOKEN_STORAGE_KEY || event.key === null))) {
      clearOcrDraft()
    }
    update()
  }
  events.forEach(event => window.addEventListener(event, onChange))
  return () => events.forEach(event => window.removeEventListener(event, onChange))
}

export function AuthProvider({ children }: { children: ReactNode }) {
  // A cached user belongs to one token only. Verify sessions received from another tab.
  const token = useSyncExternalStore(subscribe, readToken)
  const [session, setSession] = useState<LoginVO | null>(null)
  const local = token && session?.token === token ? session.user : null
  const loadProfile = useCallback((signal: AbortSignal) => authApi.getCurrentInfo(signal, token), [token])
  const profile = useLatestQuery(token && !local ? loadProfile : null)
  const user = local ?? profile.data ?? null
  const clearSession = useCallback(() => {
    if (token !== readToken()) return false
    localStorage.removeItem(TOKEN_STORAGE_KEY)
    localStorage.removeItem(USER_STORAGE_KEY)
    setSession(null)
    window.dispatchEvent(new Event(sessionChanged))
    return true
  }, [token])
  const logout = useCallback(() => {
    if (clearSession() && token) void authApi.logout(token).catch(error => {
      if (!readToken() && !(error instanceof ApiError && error.code === 401)) {
        notify('已清除本机登录信息', { description: '未能确认服务器已注销这次登录。', variant: 'warning' })
      }
    })
  }, [token, clearSession])

  const accept = useCallback((response: LoginVO) => {
    localStorage.setItem(TOKEN_STORAGE_KEY, response.token)
    setSession(response)
    window.dispatchEvent(new Event(sessionChanged))
    return response.user
  }, [])

  const login = useCallback(async (dto: LoginDTO) => accept(await authApi.login(dto)), [accept])
  const loginOwner = useCallback(async (pending?: OwnerActivation) => accept(await ownerSession(pending)), [accept])

  const refreshProfile = useCallback(async () => {
    if (!token || token !== readToken()) return
    const current = await authApi.getCurrentInfo()
    if (token === readToken()) {
      setSession({ token, user: current })
    }
  }, [token])

  const value = useMemo(() => {
    const role = user?.role?.toUpperCase()
    return {
      user, token, loading: profile.loading,
      isAuthenticated: Boolean(token && user),
      isAdmin: role === 'ADMIN',
      isStaffOrAdmin: role === 'ADMIN' || role === 'STALL_STAFF',
      login, loginOwner, register: authApi.register, logout, clearSession, refreshProfile,
    }
  }, [user, token, profile.loading, login, loginOwner, logout, clearSession, refreshProfile])

  if (profile.error) {
    return <main className="flex min-h-screen flex-col items-center justify-center gap-4 text-sm">
      <p role="alert">暂时无法核验登录状态，请检查服务后重试。</p>
      <div className="flex gap-5">
        <button className="text-primary underline" onClick={profile.reload}>重新核验</button>
        <button onClick={logout}>退出登录</button>
      </div>
    </main>
  }
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}
