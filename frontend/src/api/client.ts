import type { Challenge } from './passkeys'
import { publicSite } from '@/lib/publicSite'
import axios, { AxiosError, type AxiosRequestConfig } from 'axios'
import { notify } from '@/lib/notify'
import type { ApiResult } from '@/types'

declare module 'axios' {
  export interface AxiosRequestConfig {
    silentError?: boolean
    retriedPublicRead?: boolean
  }
}

export const TOKEN_STORAGE_KEY = 'foodsec_token'
export const USER_STORAGE_KEY = 'foodsec_user'

export type OwnerPrompt = { path: string; operation: string; challenge: Challenge; resolve: (proof?: string) => void }

export class ApiError extends Error {
  code: number

  constructor(code: number, message: string) {
    super(message)
    this.name = 'ApiError'
    this.code = code
  }
}

export const http = axios.create({
  baseURL: import.meta.env.BASE_URL + 'api',
  timeout: publicSite ? 45000 : 15000,
})

// Only these small reads can be replayed. Never retry submissions or inference.
const portalReads = new Set([
  '/ml-inspection/dl-health', '/ml-inspection/overview-stats',
  '/cross-hazard/knowledge-summary', '/bulletin/active', '/auth/info',
  '/admin/site/overview', '/admin/site/accounts', '/admin/site/events',
])
const isPortalRead = (config: AxiosRequestConfig) =>
  publicSite && config.method === 'get' && portalReads.has(config.url ?? '')
const isAuthSubmission = (config: AxiosRequestConfig) =>
  publicSite && config.method === 'post' && (config.url === '/auth/login' || config.url === '/auth/register')

function completeAccount(value: unknown) {
  if (!value || typeof value !== 'object') return false
  const { id, username, role } = value as Record<string, unknown>
  return typeof id === 'number' && Number.isSafeInteger(id) && id > 0 &&
    typeof username === 'string' && !!username.trim() && typeof role === 'string' && !!role.trim()
}

const passwordAction = (path?: string) => path === '/admin/site/recovery' || path?.startsWith('/auth/password/')

function completeAuthResponse(path: string | undefined, data: unknown) {
  if (path === '/auth/register' && !completeAccount(data)) return false
  if (path === '/auth/register' || passwordAction(path)) {
    if (!data || typeof data !== 'object') return false
    const { username, recoveryCode } = data as Record<string, unknown>
    return typeof username === 'string' && !!username.trim() && typeof recoveryCode === 'string' &&
      /^[0-9A-F]{4}(-[0-9A-F]{4}){7}$/.test(recoveryCode)
  }
  if (path === '/auth/info') return completeAccount(data)
  if (path !== '/auth/login') return true
  if (!data || typeof data !== 'object' || !('token' in data) || !('user' in data)) return false
  return typeof data.token === 'string' && !!data.token.trim() && completeAccount(data.user)
}

http.interceptors.request.use((config) => {
  const token = localStorage.getItem(TOKEN_STORAGE_KEY)
  if (token && !config.headers.has('Authorization')) {
    config.headers.Authorization = `Bearer ${token}`
  }
  if (isPortalRead(config)) config.timeout = Math.min(config.timeout || 12000, 12000)
  return config
}, undefined, { synchronous: true })

function handleUnauthorized(config?: AxiosRequestConfig) {
  const token = localStorage.getItem(TOKEN_STORAGE_KEY)
  const sent = config?.headers?.Authorization
  // 登录表单的匿名错误仍须提示。旧请求不能清理刚切换的账号。
  if (!token) return !sent
  if (sent !== `Bearer ${token}`) return false
  localStorage.removeItem(TOKEN_STORAGE_KEY)
  localStorage.removeItem(USER_STORAGE_KEY)
  window.dispatchEvent(new CustomEvent('foodsec:unauthorized'))
  return true
}

// A gateway may return HTML or a truncated body with HTTP 200. In particular,
// do not confirm registration or store a session without a valid API result.
http.interceptors.response.use(response => {
  const { config, data } = response
  const emptyResult = config.url === '/admin/site/status' || config.url === '/auth/logout' ||
    config.url === '/admin/site/force-logout' || /^\/admin\/site\/(alerts|archived-jobs|changes)\/\d+\/(ack|restore|undo)$/.test(config.url ?? '')
  const siteAction = publicSite && config.method === 'post' &&
    (emptyResult || passwordAction(config.url) || ['/auth/merchant/lookup', '/auth/merchant/assign'].includes(config.url ?? ''))
  if (!isPortalRead(config) && !isAuthSubmission(config) && !siteAction) return response
  if (typeof data?.code !== 'number' ||
      (data.code === 200 && ((data.data == null && !emptyResult) ||
        (emptyResult && typeof data.message !== 'string') ||
        !completeAuthResponse(config.url, data.data)))) {
    throw new AxiosError('未收到完整响应', 'ERR_INCOMPLETE_RESPONSE', config)
  }
  return response
})

http.interceptors.response.use(
  async (response) => {
    const payload = response.data as ApiResult<unknown>
    if (payload && typeof payload === 'object' && 'code' in payload) {
      if (payload.code === 200) {
        return response
      }
      // Only a server-confirmed precondition can open this dialog. No retries on ambiguous writes.
      const config = response.config
      if (publicSite && payload.code === 428 && config.url?.startsWith('/') &&
          !config.url.startsWith('//') && !config.headers.has('X-Owner-Confirmation') &&
          config.method !== 'get' && config.headers.has('Authorization')) {
        const path = config.url
        const details = payload.data as { operation: string; challenge: Challenge }
        if (!details?.challenge?.publicKey || !details.challenge.requestId) throw new ApiError(428, '站主确认请求不完整')
        const proof = await new Promise<string | undefined>(resolve => {
          const event = new CustomEvent<OwnerPrompt>('foodsec:confirm', { cancelable: true, detail: { path, ...details, resolve } })
          if (window.dispatchEvent(event)) resolve(undefined)
        })
        if (!proof || config.signal?.aborted ||
            config.headers.get('Authorization') !== 'Bearer ' + localStorage.getItem(TOKEN_STORAGE_KEY)) {
          throw new ApiError(428, '已取消站主确认')
        }
        config.headers.set('X-Owner-Confirmation', proof)
        return http.request(config)
      }
      const msg = payload.message || '请求处理失败'
      const isSilent = Boolean(response.config.silentError)
      if (payload.code === 401) {
        if (handleUnauthorized(response.config) && !isSilent) {
          notify('认证失败 (401)', {
            description: msg,
            variant: 'destructive',
          })
        }
      } else if (payload.code === 403) {
        if (!isSilent) {
          notify('权限受限 (403)', {
            description: msg || '当前角色无权执行此操作',
            variant: 'warning',
          })
        }
      } else if (!isSilent) {
        notify(`请求失败 (${payload.code})`, {
          description: msg,
          variant: 'destructive',
        })
      }
      return Promise.reject(new ApiError(payload.code, msg))
    }
    return response
  },
  async (error: AxiosError<ApiResult<unknown>>) => {
    if (axios.isCancel(error) || error.code === 'ERR_CANCELED') {
      return Promise.reject(error)
    }
    const config = error.config
    const transient = error.response
      ? [502, 503, 504, 520, 521, 522, 523, 524].includes(error.response.status)
      : ['ERR_NETWORK', 'ECONNABORTED', 'ETIMEDOUT', 'ERR_INCOMPLETE_RESPONSE'].includes(error.code ?? '')
    if (config && isPortalRead(config) && transient && !config.retriedPublicRead) {
      await new Promise(resolve => setTimeout(resolve, 450))
      const token = localStorage.getItem(TOKEN_STORAGE_KEY)
      if (config.signal?.aborted || config.headers.get('Authorization') !== (token ? `Bearer ${token}` : undefined)) {
        throw new axios.CanceledError('页面或账号已切换')
      }
      return http.request({ ...config, retriedPublicRead: true })
    }
    const status = error.response?.status ?? 500
    const reply = error.response?.data
    const backendMessage = typeof reply?.message === 'string' ? reply.message.trim() : ''
    const fallbackMessage =
      status === 429
        ? '当前请求较多，请稍后再试'
        : status === 401
        ? '登录凭证已失效，请重新登录'
        : status === 413
          ? '上传文件体积超过限制（最大 5MB）'
          : status === 400
            ? '请求参数校验未通过'
            : '服务连接异常，请检查平台是否已启动，稍后重试'

    // A structured service refusal is conclusive. A gateway error or broken response is not.
    const authRejected = config && isAuthSubmission(config) && status === 503 && reply?.code === 503 && !!backendMessage
    const authUnconfirmed = config && isAuthSubmission(config) && transient && !authRejected
    const message = config && passwordAction(config.url) && transient
      ? config.url === '/admin/site/recovery' || config.url === '/auth/password/recovery-code'
        ? '未收到完整恢复码。请核对账号后重新生成，旧码可能已失效。'
        : '未收到完整结果。请先尝试用新密码登录，成功后再生成恢复码。'
      : authUnconfirmed
      ? config.url === '/auth/register'
        ? '未收到注册结果或完整恢复码。请先尝试登录，成功后可从头像进入「密码与恢复码」重新生成。'
        : '未收到登录结果。请检查网络后重新登录。'
      : backendMessage || fallbackMessage
    const relevant = status !== 401 || handleUnauthorized(error.config)
    if (relevant && !error.config?.silentError) {
      notify(
        authUnconfirmed
          ? '暂时无法确认结果'
          : authRejected
            ? '账号服务暂不可用'
          : status === 401
            ? '未登录或会话过期'
            : status === 403
              ? '权限受限 (403)'
              : `接口异常 (${status})`,
        {
          description: message,
          variant: status === 403 ? 'warning' : 'destructive',
        },
      )
    }
    return Promise.reject(new ApiError(status, message))
  },
)

export const request = {
  async get<T>(url: string, config?: AxiosRequestConfig): Promise<T> {
    const res = await http.get<ApiResult<T>>(url, config)
    return res.data.data
  },
  async post<T>(url: string, body?: unknown, config?: AxiosRequestConfig): Promise<T> {
    const res = await http.post<ApiResult<T>>(url, body, config)
    return res.data.data
  },
  async put<T>(url: string, body?: unknown, config?: AxiosRequestConfig): Promise<T> {
    const res = await http.put<ApiResult<T>>(url, body, config)
    return res.data.data
  },
  async delete<T>(url: string, config?: AxiosRequestConfig): Promise<T> {
    const res = await http.delete<ApiResult<T>>(url, config)
    return res.data.data
  },
}
