/**
 * @file LoginPage.tsx
 * @route `/login` (nằm trong `AuthLayout`, công khai cho người chưa đăng nhập).
 * @description Trang đăng nhập hệ thống thi trực tuyến (IT4062 - `mooc-clone`).
 * Cho phép cả học sinh (`student`) và giáo viên (`teacher` / `ADMIN`) đăng nhập
 * bằng tên đăng nhập hoặc email và mật khẩu.
 *
 * Luồng giao tiếp & trạng thái:
 * - API gọi: `authService.login(...)` gửi opcode `AUTH_LOGIN_REQ` (`0x01`) qua
 *   TCP Gateway (`gatewayClient.request` -> cầu nối `stdin`/`stdout` -> client C -> server C).
 * - Lưu phiên: ánh xạ phản hồi server bằng `mapAuthResponseToUser(...)` thành `AuthUser`
 *   (có thể kèm `token` nếu server trả về) rồi lưu vào Zustand store `useAuthStore`
 *   thông qua `setAuth(user)` (store tự persist xuống `sessionStorage` theo khóa `mooc-auth-storage`).
 * - Sự kiện realtime: trang này không đăng ký lắng nghe broadcast/push nào.
 * - Điều hướng sau đăng nhập: dựa vào `location.state.from` (nếu có và hợp quyền)
 *   hoặc đường dẫn mặc định theo vai trò từ `getHomePathForRoles(user.roles)`.
 */
import { useCallback, useEffect, useState, type SyntheticEvent } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { Lock, Mail, Server } from 'lucide-react'
import { Card } from '@/components/ui/Card'
import { Form, FormField } from '@/components/ui/Form'
import { Input } from '@/components/ui/Input'
import { Button, ButtonLink, SubmitButton } from '@/components/ui/Button'
import { Heading, Text } from '@/components/ui/Typography'
import { ServerConnectForm } from '@/components/shared/ServerConnectForm'
import { getHomePathForRoles, mapAuthResponseToUser, useAuthStore, type Role } from '@/store'
import { authService, gatewayClient, useRequestPasswordResetMutation } from '@/api'
import { toast } from '@/utils/toast'

/**
 * Component trang đăng nhập chính của ứng dụng Desktop.
 *
 * @returns Khối giao diện thẻ đăng nhập chứa form nhập tài khoản/mật khẩu
 * và liên kết chuyển sang trang đăng ký học sinh (`/register`).
 *
 * State nội bộ:
 * - `usernameOrEmail`: giá trị ô nhập tên đăng nhập hoặc địa chỉ email.
 * - `password`: giá trị ô nhập mật khẩu (không cắt khoảng trắng `trim()` để giữ nguyên mật khẩu thật).
 * - `loading`: cờ khóa nút submit và hiển thị trạng thái đang xử lý khi chờ server phản hồi.
 * - `errors`: thông báo lỗi hiển thị ngay dưới từng trường nhập liệu.
 */
export default function LoginPage() {
  const [usernameOrEmail, setUsernameOrEmail] = useState('')
  const [password, setPassword] = useState('')
  const [loading, setLoading] = useState(false)
  const [errors, setErrors] = useState<{ usernameOrEmail?: string; password?: string }>({})
  const [serverConfig, setServerConfig] = useState({ host: '127.0.0.1', port: 8080 })
  const [editingServer, setEditingServer] = useState(false)
  // Trạng thái bật/tắt khung gửi yêu cầu quên mật khẩu (đặt ngoài <Form> đăng nhập để tránh submit nhầm).
  const [showReset, setShowReset] = useState(false)
  const [resetKey, setResetKey] = useState('')
  const [resetError, setResetError] = useState('')
  const resetMut = useRequestPasswordResetMutation()
  const setAuth = useAuthStore((s) => s.setAuth)
  const navigate = useNavigate()
  const location = useLocation()
  const isDesktop = gatewayClient.isDesktop()

  useEffect(() => {
    if (!isDesktop) return
    let active = true
    gatewayClient
      .getServerConfig()
      .then((cfg) => {
        if (active) setServerConfig({ host: cfg.host, port: cfg.port })
      })
      .catch(() => {})
    return () => {
      active = false
    }
  }, [isDesktop])

  /**
   * Tính toán đường dẫn đích để điều hướng người dùng sau khi đăng nhập thành công.
   *
   * @param roles - Danh sách vai trò đã được chuẩn hóa của người dùng (`'teacher'` / `'student'`).
   * @returns Đường dẫn hợp lệ để truyền vào `navigate(..., { replace: true })`.
   *
   * Thuật toán & kiểm tra phân quyền:
   * 1. Đọc `location.state.from` (do `ProtectedRoute` gắn vào khi chặn người chưa đăng nhập).
   *    Hỗ trợ cả 2 định dạng: chuỗi URL (`string`) hoặc object `{ pathname, search, hash }`.
   * 2. Nếu không có `targetPath`, đưa về trang chủ mặc định theo vai trò (`getHomePathForRoles`).
   * 3. Chặn leo thang quyền ở phía điều hướng:
   *    - Nếu đích bắt đầu bằng `/teacher` nhưng user không có vai trò `'teacher'` -> về trang chủ mặc định.
   *    - Nếu đích bắt đầu bằng `/student` nhưng user không phải `'student'` và cũng không phải `'teacher'` -> về trang chủ mặc định.
   * 4. Trường hợp hợp lệ thì quay lại đúng trang người dùng muốn truy cập ban đầu.
   *
   * Side-effect: Không có (chỉ đọc `location.state` và trả về chuỗi URL).
   */
  const getDestination = useCallback((roles: Role[] = []) => {
    // Lấy thông tin trang nguồn (`from`) từ state điều hướng của React Router
    const from = (location.state as { from?: { pathname?: string; search?: string; hash?: string } | string })?.from
    // Ghép thành chuỗi URL đầy đủ (bao gồm query string và hash nếu có)
    const targetPath = typeof from === 'string' ? from : from?.pathname ? `${from.pathname}${from.search || ''}${from.hash || ''}` : ''
    // Nếu không bị chuyển hướng từ trang nội bộ nào trước đó, dùng trang chủ mặc định theo role
    if (!targetPath) return getHomePathForRoles(roles)
    const isTeacher = roles.includes('teacher')
    // Không cho phép tài khoản không phải giáo viên quay lại route `/teacher/*`
    if (targetPath.startsWith('/teacher') && !isTeacher) return getHomePathForRoles(roles)
    // Đảm bảo route `/student/*` chỉ mở cho học sinh (hoặc giáo viên nếu có kiểm tra)
    if (targetPath.startsWith('/student') && !roles.includes('student') && !isTeacher) return getHomePathForRoles(roles)
    return targetPath
  }, [location.state])

  /**
   * Xử lý sự kiện submit biểu mẫu đăng nhập.
   *
   * @param e - Sự kiện submit từ thẻ `<Form>` (tùy chọn để có thể gọi linh hoạt).
   * @returns `Promise<void>` (cập nhật state lỗi, `loading`, store `useAuthStore`, toast và điều hướng).
   *
   * Quy trình từng bước:
   * 1. Ngăn hành vi tải lại trang mặc định của trình duyệt (`preventDefault`).
   * 2. Đọc dữ liệu từ React state; đồng thời dự phòng đọc từ `FormData(e.currentTarget)`
   *    để bắt kịp trường hợp trình duyệt/công cụ tự động autofill chưa kích hoạt `onChange`.
   * 3. Validate hai trường bắt buộc (`usernameOrEmail`, `password`); nếu thiếu thì báo lỗi và dừng.
   * 4. Gọi `authService.login(...)` (gửi gói TCP `AUTH_LOGIN_REQ`), ánh xạ response bằng
   *    `mapAuthResponseToUser(...)`, lưu user (và `token` nếu server cấp) vào `useAuthStore` qua `setAuth(user)`.
   * 5. Hiển thị toast thành công và chuyển hướng (`replace: true`) để nút Back không quay lại `/login`.
   * 6. Nếu thất bại, trích xuất thông báo lỗi từ nhiều cấu trúc lỗi có thể có rồi hiển thị ở trường mật khẩu + toast.
   * 7. Luôn tắt cờ `loading` trong khối `finally`.
   */
  async function handleSubmit(e?: SyntheticEvent<HTMLFormElement>) {
    // Chặn trình duyệt reload trang khi submit HTML form
    e?.preventDefault()
    // Bước 1: Lấy dữ liệu hiện tại từ state (`trim()` tên đăng nhập/email, giữ nguyên mật khẩu)
    let u = usernameOrEmail.trim()
    let p = password
    // Dự phòng trường hợp autofill hoặc submit trực tiếp mà React state chưa kịp cập nhật
    if (e?.currentTarget) {
      const fd = new FormData(e.currentTarget)
      const formU = typeof fd.get('usernameOrEmail') === 'string' ? String(fd.get('usernameOrEmail')).trim() : ''
      const formP = typeof fd.get('password') === 'string' ? String(fd.get('password')) : ''
      if (formU && !u) { u = formU; setUsernameOrEmail(formU) }
      if (formP && !p) { p = formP; setPassword(formP) }
    }

    // Bước 2: Validate dữ liệu bắt buộc trước khi gửi yêu cầu TCP xuống server
    const next: { usernameOrEmail?: string; password?: string } = {}
    if (!u) next.usernameOrEmail = 'Vui lòng nhập tên đăng nhập hoặc email'
    if (!p) next.password = 'Vui lòng nhập mật khẩu'
    // Nếu còn lỗi, cập nhật state `errors` để hiển thị dưới ô nhập và dừng sớm
    if (Object.keys(next).length > 0) return setErrors(next)

    // Bước 3: Bật trạng thái loading và gọi API đăng nhập qua Gateway Desktop
    setLoading(true)
    try {
      // `mapAuthResponseToUser` chuẩn hóa role (`TEACHER`/`ADMIN` -> `'teacher'`, còn lại -> `'student'`)
      // và giữ lại `token` (nếu server trả về) bên trong object `AuthUser`
      const user = mapAuthResponseToUser(await authService.login({ usernameOrEmail: u, password: p }))
      // Lưu `user` vào Zustand store (đồng thời đánh dấu `isAuthenticated = true` và lưu `sessionStorage`)
      setAuth(user)
      toast.success('Đăng nhập thành công!')
      // Chuyển hướng theo vai trò hoặc trang `from` trước đó; `replace: true` xóa `/login` khỏi history stack
      navigate(getDestination(user.roles), { replace: true })
    } catch (err: unknown) {
      // Bước 4: Chuẩn hóa thông báo lỗi (hỗ trợ cả dạng `response.data.message` lẫn `Error.message`)
      const message =
        (err as { response?: { data?: { message?: string } } })?.response?.data?.message ||
        (err instanceof Error && err.message ? err.message : '') ||
        'Tên đăng nhập hoặc mật khẩu không chính xác'
      // Gắn thông báo lỗi dưới ô mật khẩu để người dùng dễ thấy vị trí sai và hiện toast cảnh báo
      setErrors({ password: message })
      toast.error(message)
    } finally {
      // Bước 5: Luôn mở khóa nút submit dù đăng nhập thành công hay thất bại
      setLoading(false)
    }
  }

  return (
    <Card as="article" className="p-8 bg-surface border-line-subtle shadow-card rounded-2xl w-full">
      <header className="mb-6">
        <Heading level={1} className="text-2xl font-extrabold tracking-tight text-text-primary">Đăng nhập hệ thống</Heading>
        <Text size="sm" tone="muted" className="mt-1">Chào mừng bạn đến với Cổng thi trực tuyến</Text>
      </header>

      {/* Biểu mẫu đăng nhập; dùng `noValidate` để tự hiển thị lỗi tiếng Việt thay cho popup mặc định của trình duyệt */}
      <Form onSubmit={handleSubmit} noValidate className="space-y-4">
        {/* Ô nhập tên đăng nhập hoặc email; tự xóa lỗi của chính trường này khi người dùng gõ lại */}
        <FormField id="login-username-or-email" label="Tên đăng nhập hoặc Email:" error={errors.usernameOrEmail} required>
          <Input
            id="login-username-or-email"
            name="usernameOrEmail"
            aria-label="Tên đăng nhập hoặc Email"
            type="text"
            placeholder="Nhập tên đăng nhập hoặc email"
            value={usernameOrEmail}
            onChange={(e) => { setUsernameOrEmail(e.target.value); if (errors.usernameOrEmail) setErrors((p) => ({ ...p, usernameOrEmail: undefined })) }}
            leftIcon={<Mail size={16} />}
            autoComplete="username"
          />
        </FormField>

        {/* Ô nhập mật khẩu (ẩn ký tự); tự xóa lỗi mật khẩu ngay khi người dùng chỉnh sửa */}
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

        {/* Nút gửi yêu cầu đăng nhập; bị vô hiệu hóa và hiện spinner khi `loading === true` */}
        <SubmitButton loading={loading} variant="primary" className="w-full justify-center uppercase tracking-wide">
          Đăng nhập
        </SubmitButton>
      </Form>

      {/* Chân thẻ: liên kết đăng ký, quên mật khẩu và cấu hình địa chỉ máy chủ LAN (chỉ hiển thị khi chưa đăng nhập trên Desktop) */}
      <footer className="mt-6 space-y-3 border-t border-line-subtle pt-4 text-center">
        <div className="space-y-1.5 text-sm text-fg-muted">
          <p className="m-0">
            Bạn chưa có tài khoản?{' '}
            <ButtonLink to="/register" variant="link" size="sm" className="h-auto p-0 align-baseline text-sm font-semibold text-action-accent">
              Đăng ký ngay
            </ButtonLink>
          </p>
          <p className="m-0">
            <Button
              type="button"
              variant="link"
              size="sm"
              className="h-auto p-0 align-baseline text-sm font-medium text-action-accent"
              onClick={() => { setShowReset((v) => !v); setResetError('') }}
            >
              Quên mật khẩu?
            </Button>
          </p>
        </div>

        {/* Khung gửi yêu cầu quên mật khẩu nội tuyến (gộp chung vào bảng student_reports ở server). */}
        {showReset && (
          <div className="space-y-2 rounded-xl border border-line-subtle bg-surface-elevated/60 p-3 text-left">
            <Input
              aria-label="Tài khoản hoặc email quên mật khẩu"
              placeholder="Nhập tên đăng nhập hoặc email"
              value={resetKey}
              onChange={(e) => { setResetKey(e.target.value); if (resetError) setResetError('') }}
            />
            {resetError && (
              <p role="alert" className="m-0 text-xs font-medium text-status-danger-fg">{resetError}</p>
            )}
            <div className="flex justify-end gap-2">
              <Button type="button" variant="ghost" size="xs" onClick={() => { setShowReset(false); setResetError('') }}>Đóng</Button>
              <Button
                type="button"
                variant="primary"
                size="xs"
                loading={resetMut.isPending}
                onClick={() => {
                  const k = resetKey.trim()
                  if (!k) {
                    const msg = 'Vui lòng nhập tên đăng nhập hoặc email'
                    setResetError(msg)
                    return void toast.error(msg)
                  }
                  setResetError('')
                  resetMut.mutate(k, {
                    onSuccess: (res) => {
                      toast.success(res.message)
                      setResetKey('')
                      setResetError('')
                      setShowReset(false)
                    },
                    onError: (err) => {
                      const msg = err instanceof Error ? err.message : 'Không thể gửi yêu cầu'
                      setResetError(msg)
                      toast.error(msg)
                    },
                  })
                }}
              >
                Gửi yêu cầu
              </Button>
            </div>
          </div>
        )}

        {isDesktop && (
          <div className="rounded-xl border border-line-subtle bg-surface-elevated/60 p-3">
            {editingServer ? (
              <ServerConnectForm
                initialHost={serverConfig.host}
                initialPort={serverConfig.port}
                submitLabel="Kết nối"
                onCancel={() => setEditingServer(false)}
                onConnected={(cfg) => {
                  setServerConfig({ host: cfg.host, port: cfg.port })
                  setEditingServer(false)
                  toast.success(`Đã kết nối máy chủ ${cfg.host}:${cfg.port}`)
                }}
              />
            ) : (
              <div className="flex items-center justify-between gap-2 text-left">
                <div className="flex items-center gap-2 text-xs text-fg-secondary">
                  <Server size={14} className="shrink-0" />
                  <span>
                    Máy chủ: <strong className="font-semibold text-fg-primary">{serverConfig.host}:{serverConfig.port}</strong>
                  </span>
                </div>
                <Button type="button" variant="ghost" size="xs" onClick={() => setEditingServer(true)}>
                  Đổi máy chủ
                </Button>
              </div>
            )}
          </div>
        )}
      </footer>
    </Card>
  )
}
