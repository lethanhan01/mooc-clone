/**
 * @file RegisterPage.tsx
 * @route `/register` (nằm trong `AuthLayout`, công khai cho người chưa đăng nhập).
 * @description Trang đăng ký tài khoản mới dành riêng cho **Học sinh**.
 * Tài khoản giáo viên không tự đăng ký ở trang này mà được quản trị/tạo sẵn phía hệ thống.
 *
 * Luồng giao tiếp & trạng thái:
 * - API gọi: `authService.register(...)` gửi opcode `AUTH_REGISTER_REQ` (`0x03`) qua TCP Gateway.
 * - Trang này **không** tự động đăng nhập và **không** lưu token/user vào `useAuthStore`;
 *   sau khi tạo tài khoản thành công, ứng dụng thông báo và chuyển về `/login` để học sinh tự đăng nhập.
 * - Sự kiện realtime: trang này không đăng ký lắng nghe broadcast/push nào.
 */
import { useState, type SyntheticEvent } from 'react'
import { useNavigate } from 'react-router-dom'
import { Card } from '@/components/ui/Card'
import { Form, FormField } from '@/components/ui/Form'
import { Input } from '@/components/ui/Input'
import { ButtonLink, SubmitButton } from '@/components/ui/Button'
import { Heading, Text } from '@/components/ui/Typography'
import { authService } from '@/api'
import { toast } from '@/utils/toast'

/**
 * Component trang đăng ký tài khoản học sinh.
 *
 * @returns Thẻ giao diện chứa form 5 trường (họ tên, tên đăng nhập, email, mật khẩu,
 * xác nhận mật khẩu) và liên kết quay lại `/login`.
 *
 * State nội bộ:
 * - `fullName`, `username`, `email`, `password`, `confirm`: dữ liệu controlled inputs.
 * - `loading`: cờ vô hiệu hóa nút đăng ký khi đang gửi yêu cầu lên server.
 * - `errors`: map lỗi theo tên từng trường (`fullName`, `username`, `email`, `password`, `confirm`).
 */
export default function RegisterPage() {
  const [fullName, setFullName] = useState('')
  const [username, setUsername] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [confirm, setConfirm] = useState('')
  const [loading, setLoading] = useState(false)
  const [errors, setErrors] = useState<Record<string, string | undefined>>({})
  const navigate = useNavigate()

  /**
   * Xóa thông báo lỗi của một trường cụ thể ngay khi người dùng bắt đầu nhập lại.
   *
   * @param field - Tên khóa trường trong state `errors` (ví dụ: `'email'`, `'password'`).
   * @returns `void` (cập nhật state `errors` nếu trường đó đang có lỗi, tránh re-render thừa).
   */
  function clearError(field: string) {
    // Chỉ gọi `setErrors` khi trường này thực sự đang mang thông báo lỗi
    if (errors[field]) setErrors((prev) => ({ ...prev, [field]: undefined }))
  }

  /**
   * Kiểm tra hợp lệ biểu mẫu và gửi yêu cầu tạo tài khoản học sinh lên server.
   *
   * @param e - Sự kiện submit từ thẻ `<Form>`.
   * @returns `Promise<void>` (cập nhật `errors`, `loading`, hiện toast và chuyển về `/login` nếu thành công).
   *
   * Các bước xử lý:
   * 1. Ngăn reload trang mặc định (`e?.preventDefault()`).
   * 2. Validate toàn bộ 5 trường:
   *    - `fullName`, `username` không được rỗng sau khi `trim()`.
   *    - `email` không được rỗng và phải chứa ký tự `'@'`.
   *    - `password` tối thiểu 6 ký tự.
   *    - `confirm` phải khớp tuyệt đối với `password`.
   * 3. Nếu phát sinh bất kỳ lỗi nào thì lưu vào `errors` và dừng sớm (không gọi server).
   * 4. Gọi `authService.register(...)` (chuyển `fullName` thành `displayName` theo hợp đồng DTO của server).
   * 5. Thành công: hiển thị toast hướng dẫn và điều hướng về `/login` (`replace: true`).
   * 6. Thất bại: đọc message lỗi trả về (tên đăng nhập/email trùng, lỗi kết nối...) và hiển thị toast lỗi.
   * 7. Luôn đặt lại `loading = false` trong `finally`.
   */
  async function handleSubmit(e?: SyntheticEvent<HTMLFormElement>) {
    // Chặn hành vi submit mặc định gây tải lại trang
    e?.preventDefault()
    // Bước 1: Thu thập toàn bộ lỗi validate vào object tạm `next`
    const next: Record<string, string> = {}
    if (!fullName.trim()) next.fullName = 'Vui lòng nhập họ và tên'
    if (!username.trim()) next.username = 'Vui lòng nhập tên đăng nhập'
    if (!email.trim()) next.email = 'Vui lòng nhập email'
    else if (!email.trim().includes('@')) next.email = 'Địa chỉ email không hợp lệ'
    if (password.length < 6) next.password = 'Mật khẩu tối thiểu 6 ký tự'
    if (confirm !== password) next.confirm = 'Xác nhận mật khẩu không khớp'
    // Nếu có ít nhất 1 lỗi, hiển thị toàn bộ lỗi cùng lúc và không gửi gói tin lên server
    if (Object.keys(next).length > 0) {
      setErrors(next)
      return
    }

    // Bước 2: Gửi yêu cầu đăng ký lên server C qua opcode AUTH_REGISTER_REQ (0x03)
    setLoading(true)
    try {
      await authService.register({
        username: username.trim(),
        email: email.trim(),
        password,
        // Server sử dụng tên trường `displayName` cho họ và tên hiển thị
        displayName: fullName.trim(),
      })
      // Bước 3: Đăng ký thành công -> không tự lưu token/user mà chuyển người dùng sang trang đăng nhập
      toast.success('Đăng ký thành công', { description: 'Vui lòng đăng nhập với tài khoản mới tạo' })
      navigate('/login', { replace: true })
    } catch (err: unknown) {
      // Bước 4: Rút trích thông báo lỗi chi tiết nhất có thể để hiển thị qua toast
      const message =
        (err as { response?: { data?: { message?: string } } })?.response?.data?.message ||
        (err instanceof Error && err.message ? err.message : '') ||
        'Đăng ký thất bại. Vui lòng kiểm tra lại thông tin.'
      toast.error('Đăng ký không thành công', { description: message })
    } finally {
      // Bước 5: Luôn mở khóa nút submit sau khi yêu cầu kết thúc
      setLoading(false)
    }
  }

  return (
    <Card as="article" className="p-8 bg-surface border-line-subtle shadow-card rounded-2xl w-full">
      <header className="mb-6">
        <Heading level={1} className="text-2xl font-extrabold text-text-primary">
          Đăng ký tài khoản Học sinh
        </Heading>
        <Text size="sm" tone="muted" className="mt-1">
          Tạo tài khoản để tham gia phòng thi và luyện tập
        </Text>
      </header>

      {/* Form đăng ký; `noValidate` tắt HTML5 tooltip để đồng nhất hiển thị lỗi tiếng Việt */}
      <Form onSubmit={handleSubmit} noValidate className="space-y-4">
        {/* Họ tên đầy đủ, được gửi lên server dưới khóa `displayName` */}
        <FormField id="reg-fullname" label="Họ và tên học sinh:" error={errors.fullName} required>
          <Input
            id="reg-fullname"
            name="fullName"
            value={fullName}
            placeholder="Nhập họ và tên"
            onChange={(e) => {
              setFullName(e.target.value)
              clearError('fullName')
            }}
          />
        </FormField>
        {/* Tên đăng nhập duy nhất (sau khi tạo sẽ không sửa được trong trang Hồ sơ) */}
        <FormField id="reg-username" label="Tên đăng nhập:" error={errors.username} required>
          <Input
            id="reg-username"
            name="username"
            value={username}
            placeholder="Nhập tên đăng nhập"
            onChange={(e) => {
              setUsername(e.target.value)
              clearError('username')
            }}
          />
        </FormField>
        {/* Địa chỉ email liên hệ của học sinh */}
        <FormField id="reg-email" label="Địa chỉ Email:" error={errors.email} required>
          <Input
            id="reg-email"
            name="email"
            type="email"
            value={email}
            placeholder="Nhập email"
            onChange={(e) => {
              setEmail(e.target.value)
              clearError('email')
            }}
          />
        </FormField>

        {/* Cặp ô mật khẩu và xác nhận mật khẩu xếp 2 cột trên màn hình `sm` trở lên */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <FormField id="reg-password" label="Mật khẩu:" error={errors.password} required>
            <Input
              id="reg-password"
              name="password"
              type="password"
              value={password}
              onChange={(e) => {
                setPassword(e.target.value)
                clearError('password')
              }}
            />
          </FormField>
          <FormField id="reg-confirm" label="Xác nhận mật khẩu:" error={errors.confirm} required>
            <Input
              id="reg-confirm"
              name="confirm"
              type="password"
              value={confirm}
              onChange={(e) => {
                setConfirm(e.target.value)
                clearError('confirm')
              }}
            />
          </FormField>
        </div>

        <SubmitButton loading={loading} variant="primary" className="w-full justify-center uppercase tracking-wide">
          Đăng ký học sinh
        </SubmitButton>
      </Form>

      {/* Chân thẻ: liên kết quay lại trang đăng nhập nếu đã có tài khoản */}
      <footer className="mt-4 text-center">
        <Text size="sm" tone="muted">
          Đã có tài khoản?{' '}
          <ButtonLink to="/login" variant="ghost" size="sm" className="inline px-1 text-action-accent">
            Quay lại Đăng nhập
          </ButtonLink>
        </Text>
      </footer>
    </Card>
  )
}
