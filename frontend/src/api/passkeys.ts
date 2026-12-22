import { ApiError, request } from './client'
import type { LoginVO } from '@/types'

export interface Challenge<T = PublicKeyCredentialRequestOptionsJSON> {
  requestId: string
  publicKey: T
}

function supported() {
  if (!window.isSecureContext || !window.PublicKeyCredential?.parseCreationOptionsFromJSON ||
      !PublicKeyCredential.parseRequestOptionsFromJSON || !PublicKeyCredential.prototype.toJSON) {
    throw new Error('请使用新版 Edge 或 Chrome，在本站 HTTPS 登录页验证设备')
  }
}

export function passkeyMessage(error: unknown) {
  if (error instanceof DOMException) {
    if (error.name === 'InvalidStateError') return '设备上已有本站密钥。请先尝试登录，若尚未登记，请重新发起绑定'
    if (error.name === 'NotAllowedError' || error.name === 'AbortError') return '未完成设备验证。请确认设备可用后重试'
    return '设备验证未完成，请检查浏览器和安全密钥是否支持此操作'
  }
  if (error instanceof ApiError || (error instanceof Error && !('isAxiosError' in error))) return error.message
  return '未能确认结果，请检查网络后重新登录。已创建设备密钥时可先尝试登录'
}

async function assertion(challenge: Challenge, signal?: AbortSignal) {
  supported()
  const publicKey = PublicKeyCredential.parseRequestOptionsFromJSON(challenge.publicKey)
  const key = await navigator.credentials.get({ publicKey, signal })
  if (!(key instanceof PublicKeyCredential)) throw new Error('未完成通行密钥验证')
  return { requestId: challenge.requestId, credential: key.toJSON() }
}

export async function confirmOwner(challenge: Challenge, signal: AbortSignal) {
  const result = await assertion(challenge, signal)
  const bytes = new TextEncoder().encode(JSON.stringify(result))
  return btoa(String.fromCharCode(...bytes)).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '')
}

export interface OwnerActivation {
  challenge: Challenge
  expiresAt: number
}

// Local cancellation leaves the server challenge untouched. Never retry a submitted proof.
export class DevicePromptInterrupted extends Error {}

export const activationExpired = '确认时间已过。请在站主工具中重新添加设备，使用新授权码。'

export async function beginOwnerEnrollment(permit: string): Promise<OwnerActivation> {
  supported()
  if (!/^[a-f0-9]{32}$/.test(permit)) throw new Error('请粘贴站主工具生成的 32 位一次性授权码')
  const config = { silentError: true }
  const create = await request.post<Challenge<PublicKeyCredentialCreationOptionsJSON>>(
    '/auth/passkey/enroll', { permit }, config)
  const publicKey = PublicKeyCredential.parseCreationOptionsFromJSON(create.publicKey)
  const key = await navigator.credentials.create({ publicKey })
  if (!(key instanceof PublicKeyCredential)) throw new Error('未完成设备绑定')
  const sentAt = Date.now()
  const challenge = await request.post<Challenge>('/auth/passkey/prove',
    { requestId: create.requestId, credential: key.toJSON() }, config)
  const allowed = challenge?.publicKey?.allowCredentials
  if (!challenge?.requestId || allowed?.length !== 1 || allowed[0].id !== key.id) {
    throw new Error('未收到对应新密钥的确认请求，绑定未完成')
  }
  const ttl = Math.min(challenge.publicKey.timeout ?? 120000, 120000)
  return { challenge, expiresAt: sentAt + ttl }
}

export async function ownerSession(pending?: OwnerActivation) {
  supported()
  const config = { silentError: true }
  const challenge = pending?.challenge ?? await request.post<Challenge>('/auth/passkey/start', {}, config)
  if (pending && Date.now() >= pending.expiresAt) throw new Error(activationExpired)
  let proof
  try {
    // On the second click, call WebAuthn directly in the user's gesture, without a network round trip.
    const options = pending ? { ...challenge, publicKey: {
      ...challenge.publicKey, timeout: Math.max(1, pending.expiresAt - Date.now()),
    } } : challenge
    proof = await assertion(options)
  } catch (error) {
    if (pending && Date.now() >= pending.expiresAt) throw new Error(activationExpired)
    if (pending && error instanceof DOMException && ['AbortError', 'NotAllowedError'].includes(error.name)) {
      throw new DevicePromptInterrupted('尚未确认绑定。请保持本页在前台，重新验证刚保存的密钥。')
    }
    throw error
  }
  if (pending && Date.now() >= pending.expiresAt) throw new Error(activationExpired)
  const session = await request.post<LoginVO>('/auth/passkey/finish', proof, config)
  if (!session?.token || session.user?.role !== 'ADMIN' || session.user?.id !== 1) {
    throw new Error('未收到完整的站主登录结果，请重新登录')
  }
  return session
}
