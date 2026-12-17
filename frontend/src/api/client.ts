import axios, { AxiosError, type AxiosRequestConfig } from 'axios'
import { notify } from '@/lib/notify'
import type { ApiResult } from '@/types'

declare module 'axios' {
  export interface AxiosRequestConfig {
    silentError?: boolean
  }
}

export const TOKEN_STORAGE_KEY = 'foodsec_token'
export const USER_STORAGE_KEY = 'foodsec_user'

export class ApiError extends Error {
  code: number

  constructor(code: number, message: string) {
    super(message)
    this.name = 'ApiError'
    this.code = code
  }
}

export const http = axios.create({
  baseURL: '/api',
  timeout: 15000,
})

http.interceptors.request.use((config) => {
  const token = localStorage.getItem(TOKEN_STORAGE_KEY)
  if (token && !config.headers.has('Authorization')) {
    config.headers.Authorization = `Bearer ${token}`
  }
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

http.interceptors.response.use(
  (response) => {
    const payload = response.data as ApiResult<unknown>
    if (payload && typeof payload === 'object' && 'code' in payload) {
      if (payload.code === 200) {
        return response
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
  (error: AxiosError<ApiResult<unknown>>) => {
    if (axios.isCancel(error) || error.code === 'ERR_CANCELED') {
      return Promise.reject(error)
    }
    const status = error.response?.status ?? 500
    const backendMessage = error.response?.data?.message
    const fallbackMessage =
      status === 401
        ? '登录凭证已失效，请重新登录'
        : status === 413
          ? '上传文件体积超过限制（最大 5MB）'
          : status === 400
            ? '请求参数校验未通过'
            : '服务连接异常，请检查平台是否已启动，稍后重试'

    const message = backendMessage || fallbackMessage
    const relevant = status !== 401 || handleUnauthorized(error.config)
    if (relevant && !error.config?.silentError) {
      notify(
        status === 401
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
