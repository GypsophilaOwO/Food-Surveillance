import { useState, type FormEvent } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { ArrowRight, BrainCircuit, ChevronDown, ChevronUp, ShieldCheck } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Badge } from '@/components/ui/badge'
import { useAuth } from '@/context/AuthContext'
import { notify } from '@/lib/notify'

const QUICK_ROLES = [
  { label: '食安监管员', desc: '全场景巡检与风险总览', username: 'admin', role: 'ADMIN' },
  { label: '敏感受限人群', desc: '常见致敏原自动拦截', username: 'student_zhang', role: 'STUDENT' },
  { label: '慢病忌口人群', desc: '高尿酸与低嘌呤筛选', username: 'teacher_li', role: 'TEACHER' },
  { label: '档口负责人', desc: '窗口台账与整改上传', username: 'stall_wang', role: 'STALL_STAFF' },
]

export function LoginPage() {
  const { login } = useAuth()
  const navigate = useNavigate()
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [showQuickRoles, setShowQuickRoles] = useState(false)
  const [selectedRole, setSelectedRole] = useState('')
  const [submitting, setSubmitting] = useState(false)

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault()
    if (!username.trim() || !password.trim()) {
      notify('请填写用户名和密码', { variant: 'warning' })
      return
    }
    setSubmitting(true)
    try {
      const user = await login({ username: username.trim(), password })
      notify('登录成功', {
        description: `欢迎回来，${user.realName || user.username}`,
        variant: 'success',
      })
      navigate('/', { replace: true })
    } catch {
      // 拦截器已弹出具体提示
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <div className="grid min-h-screen bg-background lg:grid-cols-2">
      {/* Left Brand Wall (Shadcn Blocks style with Food Safety warmth) */}
      <div className="relative hidden flex-col justify-between bg-[#14532D] p-10 text-white lg:flex">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#10B981] text-white shadow-lg">
            <ShieldCheck className="h-6 w-6" />
          </div>
          <div>
            <div className="text-lg font-bold tracking-tight">FoodSurveillance</div>
            <div className="text-xs text-emerald-200/80">
              食品安全隐患排查 · 交叉配伍禁忌 · 个人餐盘四级预警
            </div>
          </div>
        </div>

        <div className="space-y-6">
          <Badge className="border-emerald-400/30 bg-emerald-900/60 text-emerald-100">
            <BrainCircuit className="h-3.5 w-3.5 text-[#A5B4FC]" />
            AI 智能食安守护引擎 · 实时在线
          </Badge>
          <h2 className="text-3xl font-bold leading-snug tracking-tight">
            从配料表成分相克到日常餐桌健康预警，让每一份食品的潜在风险清晰可见。
          </h2>
          <p className="max-w-md text-sm leading-relaxed text-emerald-100/80">
            覆盖现烹中餐窗口与进口包装食品专柜，提供致敏原排查、加工等级识别、温控变质模拟与巡检隐患闭环管理。
          </p>

          <div className="grid grid-cols-3 gap-4 pt-4">
            <div className="rounded-2xl border border-emerald-400/20 bg-emerald-950/50 p-4">
              <div className="text-2xl font-bold tabular-nums text-[#DCFCE7]">97.5%+</div>
              <div className="mt-1 text-xs text-emerald-200/75">智能风险评估准确度</div>
            </div>
            <div className="rounded-2xl border border-emerald-400/20 bg-emerald-950/50 p-4">
              <div className="text-2xl font-bold tabular-nums text-[#DCFCE7]">8 大类</div>
              <div className="mt-1 text-xs text-emerald-200/75 whitespace-nowrap">常见过敏原自动预警</div>
            </div>
            <div className="rounded-2xl border border-emerald-400/20 bg-emerald-950/50 p-4">
              <div className="text-2xl font-bold tabular-nums text-[#DCFCE7]">38万+</div>
              <div className="mt-1 text-xs text-emerald-200/75">行业权威食安知识底座</div>
            </div>
          </div>
        </div>

        <div className="text-xs text-emerald-200/60">
          FoodSurveillance · 食品健康安全溯源与个性化膳食预警平台
        </div>
      </div>

      {/* Right Login Card */}
      <div className="flex items-center justify-center p-6 sm:p-10">
        <div className="w-full max-w-md space-y-6">
          <div className="flex items-center gap-2 lg:hidden">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-primary text-white">
              <ShieldCheck className="h-5 w-5" />
            </div>
            <span className="text-base font-bold">FoodSurveillance</span>
          </div>

          <Card>
            <CardHeader>
              <CardTitle className="text-xl">账号登录</CardTitle>
              <CardDescription>
                欢迎使用食品安全溯源与个性化膳食预警平台
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-5">
              <form onSubmit={handleSubmit} className="space-y-4">
                <div className="space-y-1.5">
                  <label className="text-xs font-medium text-foreground">登录账号</label>
                  <Input
                    value={username}
                    onChange={(e) => {
                      setUsername(e.target.value)
                      setSelectedRole('')
                    }}
                    placeholder="请输入用户名或账号"
                    autoComplete="username"
                  />
                </div>
                <div className="space-y-1.5">
                  <label className="text-xs font-medium text-foreground">登录密码</label>
                  <Input
                    type="password"
                    value={password}
                    onChange={(e) => {
                      setPassword(e.target.value)
                      setSelectedRole('')
                    }}
                    placeholder="请输入登录密码"
                    autoComplete="current-password"
                  />
                </div>
                <Button type="submit" className="w-full" disabled={submitting}>
                  {submitting ? '正在验证身份...' : '立即登录'}
                  <ArrowRight className="h-4 w-4" />
                </Button>
              </form>

              <div className="border-t border-border pt-4">
                <button
                  type="button"
                  onClick={() => setShowQuickRoles((v) => !v)}
                  className="flex w-full items-center justify-center gap-1 text-xs font-medium text-muted-foreground transition hover:text-foreground"
                >
                  <span>体验角色快捷填充</span>
                  {showQuickRoles ? (
                    <ChevronUp className="h-3.5 w-3.5" />
                  ) : (
                    <ChevronDown className="h-3.5 w-3.5" />
                  )}
                </button>

                {showQuickRoles && (
                  <div className="mt-3 grid grid-cols-2 gap-2">
                    {QUICK_ROLES.map((acc) => {
                      const active = selectedRole === acc.username
                      return (
                        <button
                          key={acc.username}
                          type="button"
                          onClick={() => {
                            setUsername(acc.username)
                            setPassword('123456')
                            setSelectedRole(acc.username)
                          }}
                          className={`rounded-xl border px-3 py-2 text-left transition ${
                            active
                              ? 'border-primary bg-primary/5 ring-1 ring-primary/30'
                              : 'border-border bg-background hover:border-primary/60 hover:bg-secondary/60'
                          }`}
                        >
                          <div className="text-xs font-medium text-foreground">{acc.label}</div>
                          <div className="mt-0.5 text-[11px] text-muted-foreground">{acc.desc}</div>
                        </button>
                      )
                    })}
                  </div>
                )}
              </div>

              <div className="text-center text-xs text-muted-foreground">
                还没有账号？{' '}
                <Link to="/register" className="font-semibold text-primary hover:underline">
                  立即注册
                </Link>
              </div>
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  )
}
