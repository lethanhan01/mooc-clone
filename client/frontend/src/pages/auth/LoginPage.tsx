import { useCallback, useEffect, useState, type SyntheticEvent } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { Lock, Mail, Server } from 'lucide-react'
import { Card } from '@/components/ui/data-display'
import { Form, FormField, Input } from '@/components/ui/forms'
import { Button, ButtonLink, SubmitButton } from '@/components/ui/actions'
import { Heading, Text } from '@/components/ui/typography'
import { getHomePathForRoles, mapAuthResponseToUser, useAuthStore, type Role } from '@/stores/authStore'
import { authService } from '@/services/auth.service'
import { gatewayClient } from '@/services/gatewayClient'
import { toast } from '@/lib/toast'

export default function LoginPage() {
  const initialTarget = gatewayClient.getServerTarget()
  const [usernameOrEmail, setUsernameOrEmail] = useState('')
  const [password, setPassword] = useState('')
  const [loading, setLoading] = useState(false)
  const [errors, setErrors] = useState<{ usernameOrEmail?: string; password?: string }>({})
  const [serverOpen, setServerOpen] = useState(false)
  const [serverHost, setServerHost] = useState(initialTarget.host)
  const [serverPort, setServerPort] = useState(String(initialTarget.port))
  const [serverConnected, setServerConnected] = useState<boolean | null>(null)
  const [connectingServer, setConnectingServer] = useState(false)
  const setAuth = useAuthStore((s) => s.setAuth)
  const navigate = useNavigate()
  const location = useLocation()

  useEffect(() => {
    let active = true
    gatewayClient.getStatus().then((st) => {
      if (!active) return
      setServerHost(st.host)
      setServerPort(String(st.port))
      setServerConnected(st.connected)
    }).catch(() => {})
    return () => { active = false }
  }, [])

  async function handleApplyServer() {
    setConnectingServer(true)
    try {
      const res = await gatewayClient.configureServer(serverHost, Number(serverPort))
      setServerHost(res.host)
      setServerPort(String(res.port))
      setServerConnected(res.connected)
      setServerOpen(false)
      toast.success(`Đã kết nối TCP tới Server C (${res.host}:${res.port})`)
    } catch (err) {
      setServerConnected(false)
      toast.error(err instanceof Error ? err.message : 'Không thể kết nối tới Server C')
    } finally {
      setConnectingServer(false)
    }
  }

  const getDestination = useCallback((roles: Role[] = []) => {
    const from = (location.state as { from?: { pathname?: string; search?: string; hash?: string } | string })?.from
    const targetPath = typeof from === 'string' ? from : from?.pathname ? `${from.pathname}${from.search || ''}${from.hash || ''}` : ''
    if (!targetPath) return getHomePathForRoles(roles)
    const isTeacher = roles.includes('teacher')
    if (targetPath.startsWith('/teacher') && !isTeacher) return getHomePathForRoles(roles)
    if (targetPath.startsWith('/student') && !roles.includes('student') && !isTeacher) return getHomePathForRoles(roles)
    return targetPath
  }, [location.state])

  async function handleSubmit(e?: SyntheticEvent<HTMLFormElement>) {
    e?.preventDefault()
    let u = usernameOrEmail.trim()
    let p = password
    if (e?.currentTarget) {
      const fd = new FormData(e.currentTarget)
      const formU = typeof fd.get('usernameOrEmail') === 'string' ? String(fd.get('usernameOrEmail')).trim() : ''
      const formP = typeof fd.get('password') === 'string' ? String(fd.get('password')) : ''
      if (formU && !u) { u = formU; setUsernameOrEmail(formU) }
      if (formP && !p) { p = formP; setPassword(formP) }
    }

    const next: { usernameOrEmail?: string; password?: string } = {}
    if (!u) next.usernameOrEmail = 'Vui lòng nhập tên đăng nhập hoặc email'
    if (!p) next.password = 'Vui lòng nhập mật khẩu'
    if (Object.keys(next).length > 0) return setErrors(next)

    setLoading(true)
    try {
      const user = mapAuthResponseToUser(await authService.login({ usernameOrEmail: u, password: p }))
      setAuth(user)
      toast.success('Đăng nhập thành công!')
      navigate(getDestination(user.roles), { replace: true })
    } catch (err: unknown) {
      const message =
        (err as { response?: { data?: { message?: string } } })?.response?.data?.message ||
        (err instanceof Error && err.message ? err.message : '') ||
        'Tên đăng nhập hoặc mật khẩu không chính xác'
      setErrors({ password: message })
      toast.error(message)
    } finally {
      setLoading(false)
    }
  }

  return (
    <Card as="article" className="p-8 bg-surface border-line-subtle shadow-card rounded-2xl w-full">
      <header className="mb-6">
        <Heading level={1} className="text-2xl font-extrabold tracking-tight text-text-primary">Đăng nhập hệ thống</Heading>
        <Text size="sm" tone="muted" className="mt-1">Chào mừng bạn đến với Cổng thi trực tuyến</Text>
      </header>

      <Form onSubmit={handleSubmit} noValidate className="space-y-4">
        <FormField id="login-username-or-email" label="Tên đăng nhập hoặc Email:" error={errors.usernameOrEmail} required>
          <Input
            id="login-username-or-email"
            name="usernameOrEmail"
            aria-label="Tên đăng nhập hoặc Email"
            type="text"
            placeholder="taikhoan@mooc.edu.vn"
            value={usernameOrEmail}
            onChange={(e) => { setUsernameOrEmail(e.target.value); if (errors.usernameOrEmail) setErrors((p) => ({ ...p, usernameOrEmail: undefined })) }}
            leftIcon={<Mail size={16} />}
            autoComplete="username"
          />
        </FormField>

        <FormField id="login-password" label="Mật khẩu:" error={errors.password} required>
          <Input
            id="login-password"
            name="password"
            aria-label="Mật khẩu"
            type="password"
            placeholder="••••••••"
            value={password}
            onChange={(e) => { setPassword(e.target.value); if (errors.password) setErrors((p) => ({ ...p, password: undefined })) }}
            leftIcon={<Lock size={16} />}
            autoComplete="current-password"
          />
        </FormField>

        <SubmitButton loading={loading} variant="primary" className="w-full justify-center uppercase tracking-wide">
          Đăng nhập
        </SubmitButton>
      </Form>

      <footer className="mt-6 space-y-3 border-t border-line-subtle pt-4 text-center">
        <Text size="sm" tone="muted">
          Bạn chưa có tài khoản?{' '}
          <ButtonLink to="/register" variant="ghost" size="sm" className="inline px-1 text-action-accent">Đăng ký ngay</ButtonLink>
        </Text>

        <div className="rounded-xl border border-line-subtle bg-surface-subtle/50 p-3 text-left">
          <div className="flex items-center justify-between gap-2">
            <span className="flex items-center gap-2 text-xs font-medium text-text-secondary">
              <Server size={14} />
              <span>TCP Server: <code className="font-mono">{serverHost}:{serverPort}</code></span>
              {serverConnected !== null && (
                <span
                  className={`inline-block h-2 w-2 rounded-full ${serverConnected ? 'bg-emerald-500' : 'bg-rose-500'}`}
                  title={serverConnected ? 'Đã kết nối TCP' : 'Chưa kết nối TCP'}
                />
              )}
            </span>
            <Button type="button" variant="ghost" size="sm" onClick={() => setServerOpen((o) => !o)}>
              {serverOpen ? 'Thu gọn' : 'Đổi máy chủ'}
            </Button>
          </div>
          {serverOpen && (
            <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-[1fr_92px_auto]">
              <Input id="tcp-server-host" aria-label="Địa chỉ IP máy chủ" placeholder="192.168.1.10" value={serverHost} onChange={(e) => setServerHost(e.target.value)} />
              <Input id="tcp-server-port" aria-label="Cổng TCP" type="number" min={1} max={65535} value={serverPort} onChange={(e) => setServerPort(e.target.value)} />
              <Button type="button" variant="outline" size="md" disabled={connectingServer} onClick={handleApplyServer}>
                {connectingServer ? 'Đang nối...' : 'Kết nối TCP'}
              </Button>
            </div>
          )}
        </div>
      </footer>
    </Card>
  )
}
