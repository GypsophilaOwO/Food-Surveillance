import { createContext, useContext } from 'react'

type Open = (mode: 'change' | 'reset', username: string) => void
export const PasswordContext = createContext<Open | null>(null)

export function usePasswords() {
  const open = useContext(PasswordContext)
  if (!open) throw new Error('缺少密码管理入口')
  return open
}
