import { useState, type FormEvent } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { ArrowLeft, ShieldCheck, UserPlus } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { useAuth } from '@/context/AuthContext'
import { notify } from '@/lib/notify'

export function RegisterPage() {
  const { register } = useAuth()
  const navigate = useNavigate()
  const [form, setForm] = useState({
    username: '',
    password: '',
    realName: '',
    email: '',
    phone: '',
    department: '',
  })
  const [submitting, setSubmitting] = useState(false)

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault()
    if (form.username.trim().length < 3 || form.password.length < 6) {
      notify('格式提示', {
        description: '用户名需至少 3 个字符，密码需至少 6 个字符',
        variant: 'warning',
      })
      return
    }
    setSubmitting(true)
    try {
      await register({
        username: form.username.trim(),
        password: form.password,
        realName: form.realName.trim() || undefined,
        email: form.email.trim() || undefined,
        phone: form.phone.trim() || undefined,
        department: form.department.trim() || undefined,
      })
      notify('注册成功', {
        description: '个人账号已创建，请使用新账号登录并完善饮食安全档案',
        variant: 'success',
      })
      navigate('/login')
    } catch {
      // 错误提示由 Axios 拦截器统一展示
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-background p-6">
      <div className="w-full max-w-md space-y-5">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-primary text-white">
              <ShieldCheck className="h-5 w-5" />
            </div>
            <span className="text-base font-bold">FoodSurveillance</span>
          </div>
          <Link
            to="/login"
            className="inline-flex items-center gap-1 text-xs font-medium text-muted-foreground hover:text-foreground"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            返回登录
          </Link>
        </div>

        <Card>
          <CardHeader>
            <CardTitle className="text-xl">创建个人食安档案账号</CardTitle>
            <CardDescription>
              注册后即可建立个人饮食安全与敏感成分档案，开启日常膳食风险预警
            </CardDescription>
          </CardHeader>
          <CardContent>
            <form onSubmit={handleSubmit} className="space-y-3.5">
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label className="text-xs font-medium">用户名 *</label>
                  <Input
                    value={form.username}
                    onChange={(e) => setForm({ ...form, username: e.target.value })}
                    placeholder="3-50个字符"
                    required
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-xs font-medium">密码 *</label>
                  <Input
                    type="password"
                    value={form.password}
                    onChange={(e) => setForm({ ...form, password: e.target.value })}
                    placeholder="至少6位"
                    required
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label className="text-xs font-medium">姓名 / 昵称</label>
                  <Input
                    value={form.realName}
                    onChange={(e) => setForm({ ...form, realName: e.target.value })}
                    placeholder="如：张先生（选填）"
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-xs font-medium">手机号码</label>
                  <Input
                    value={form.phone}
                    onChange={(e) => setForm({ ...form, phone: e.target.value })}
                    placeholder="11位手机号（选填）"
                  />
                </div>
              </div>

              <div className="space-y-1">
                <label className="text-xs font-medium">电子邮箱</label>
                <Input
                  type="email"
                  value={form.email}
                  onChange={(e) => setForm({ ...form, email: e.target.value })}
                  placeholder="name@example.com（选填）"
                />
              </div>

              <div className="space-y-1">
                <label className="text-xs font-medium">所属单位 / 部门</label>
                <Input
                  value={form.department}
                  onChange={(e) => setForm({ ...form, department: e.target.value })}
                  placeholder="如：学校、企业或所属部门（选填）"
                />
              </div>

              <Button type="submit" className="w-full" disabled={submitting}>
                <UserPlus className="h-4 w-4" />
                {submitting ? '正在提交注册...' : '确认注册'}
              </Button>
            </form>
          </CardContent>
        </Card>
      </div>
    </div>
  )
}
