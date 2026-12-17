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
    gatewayClient
      .getStatus()
      .then((st) => {
        if (!active) return
        setServerHost(st.host)
        setServerPort(String(st.port))
        setServerConnected(st.connected)
      })
      .catch(() => {})
    return () => {
      active = false
    }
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

  const getDestination = useCallback(
    (roles: Role[] = []) => {
      const stateFrom = (location.state as { from?: { pathname?: string; search?: string; hash?: string } | string })?.from
      let targetPath = ''
      if (typeof stateFrom === 'string' && stateFrom.length > 0) {
        targetPath = stateFrom
      } else if (stateFrom && typeof stateFrom === 'object' && stateFrom.pathname) {
        targetPath = `${stateFrom.pathname}${stateFrom.search || ''}${stateFrom.hash || ''}`
      }

      if (targetPath) {
        // Sanitize destination to prevent unauthorized redirects
        const isTeacherTarget = targetPath.startsWith('/teacher')
        const isStudentTarget = targetPath.startsWith('/student')
        const userIsTeacher = roles.includes('teacher')
        const userIsStudent = roles.includes('student')

        if (isTeacherTarget && !userIsTeacher) {
          return getHomePathForRoles(roles)
        }
        if (isStudentTarget && !userIsStudent && !userIsTeacher) {
          return getHomePathForRoles(roles)
        }
        return targetPath
      }
      return getHomePathForRoles(roles)
    },
    [location.state]
  )

  async function handleSubmit(e?: SyntheticEvent<HTMLFormElement>) {
    e?.preventDefault()
    let u = usernameOrEmail.trim()
    let p = password

    // Fallback: Đọc dữ liệu từ form native phòng trường hợp browser autofill không kích hoạt React onChange
    if (e?.currentTarget) {
      const formData = new FormData(e.currentTarget)
      const rawU = formData.get('usernameOrEmail')
      const rawP = formData.get('password')
      const formU = typeof rawU === 'string' ? rawU.trim() : ''
      const formP = typeof rawP === 'string' ? rawP : ''
      if (formU && !u) {
        u = formU
        setUsernameOrEmail(formU)
      }
      if (formP && !p) {
        p = formP
        setPassword(formP)
      }
    }

    const newErrors: { usernameOrEmail?: string; password?: string } = {}
    if (!u) newErrors.usernameOrEmail = 'Vui lòng nhập tên đăng nhập hoặc email'
    if (!p) newErrors.password = 'Vui lòng nhập mật khẩu'
    if (Object.keys(newErrors).length > 0) {
      setErrors(newErrors)
      return
    }

    setLoading(true)
    try {
      const authData = await authService.login({
        usernameOrEmail: u,
        password: p,
      })
      const loggedInUser = mapAuthResponseToUser(authData)
      setAuth(loggedInUser)
      toast.success('Đăng nhập thành công!')
      navigate(getDestination(loggedInUser.roles), { replace: true })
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
        <Heading level={1} className="text-2xl font-extrabold tracking-tight text-text-primary">
          Đăng nhập hệ thống
        </Heading>
        <Text size="sm" tone="muted" className="mt-1">
          Chào mừng bạn đến với Cổng thi trực tuyến
        </Text>
      </header>

      <Form onSubmit={handleSubmit} noValidate className="space-y-4">
        <FormField
          id="login-username-or-email"
          label="Tên đăng nhập hoặc Email:"
          error={errors.usernameOrEmail}
          required
        >
          <Input
            id="login-username-or-email"
            name="usernameOrEmail"
            aria-label="Tên đăng nhập hoặc Email"
            type="text"
            placeholder="taikhoan@mooc.edu.vn"
            value={usernameOrEmail}
            onChange={(e) => {
              setUsernameOrEmail(e.target.value)
              if (errors.usernameOrEmail) {
                setErrors((prev) => ({ ...prev, usernameOrEmail: undefined }))
              }
            }}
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
            onChange={(e) => {
              setPassword(e.target.value)
              if (errors.password) {
                setErrors((prev) => ({ ...prev, password: undefined }))
              }
            }}
            leftIcon={<Lock size={16} />}
            autoComplete="current-password"
          />
        </FormField>

        <SubmitButton
          loading={loading}
          variant="primary"
          className="w-full justify-center uppercase tracking-wide"
        >
          Đăng nhập
        </SubmitButton>
      </Form>

      <footer className="mt-6 space-y-3 border-t border-line-subtle pt-4 text-center">
        <Text size="sm" tone="muted">
          Bạn chưa có tài khoản?{' '}
          <ButtonLink to="/register" variant="ghost" size="sm" className="inline px-1 text-action-accent">
            Đăng ký ngay
          </ButtonLink>
        </Text>

        {/* rogym-convention-exempt: NO_NONSEMANTIC_TAGS [TCP Server endpoint bar] */}
        <div className="rounded-xl border border-line-subtle bg-surface-subtle/50 p-3 text-left">
          <div className="flex items-center justify-between gap-2">
            <span className="flex items-center gap-2 text-xs font-medium text-text-secondary">
              <Server size={14} />
              <span>
                TCP Server: <code className="font-mono">{serverHost}:{serverPort}</code>
              </span>
              {serverConnected !== null ? (
                <span
                  className={`inline-block h-2 w-2 rounded-full ${serverConnected ? 'bg-emerald-500' : 'bg-rose-500'}`}
                  title={serverConnected ? 'Đã kết nối TCP' : 'Chưa kết nối TCP'}
                />
              ) : null}
            </span>
            <Button type="button" variant="ghost" size="sm" onClick={() => setServerOpen((o) => !o)}>
              {serverOpen ? 'Thu gọn' : 'Đổi máy chủ'}
            </Button>
          </div>
          {serverOpen ? (
            <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-[1fr_92px_auto]">
              <Input
                id="tcp-server-host"
                aria-label="Địa chỉ IP máy chủ"
                placeholder="192.168.1.10"
                value={serverHost}
                onChange={(e) => setServerHost(e.target.value)}
              />
              <Input
                id="tcp-server-port"
                aria-label="Cổng TCP"
                type="number"
                min={1}
                max={65535}
                value={serverPort}
                onChange={(e) => setServerPort(e.target.value)}
              />
              <Button type="button" variant="outline" size="md" disabled={connectingServer} onClick={handleApplyServer}>
                {connectingServer ? 'Đang nối...' : 'Kết nối TCP'}
              </Button>
            </div>
          ) : null}
        </div>
      </footer>
    </Card>
  )
}
