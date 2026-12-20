/**
 * @file StudentPasswordChangeSection.tsx
 * @route Không phải route độc lập; được nhúng bên trong `ProfilePage` (`/profile`) khi `!isTeacher`.
 * @description Phân vùng biểu mẫu cho phép **học sinh** tự đổi mật khẩu đăng nhập.
 *
 * Luồng giao tiếp & trạng thái:
 * - API gọi: `authService.changePassword({ currentPassword, newPassword })`
 *   (gửi opcode `AUTH_LOGIN_REQ` `0x01` kèm `action: 'change-password'` qua TCP Gateway).
 * - Không thay đổi store `useAuthStore` trực tiếp và không lắng nghe sự kiện realtime.
 */
import { useState } from 'react'
import { KeyRound } from 'lucide-react'
import { Card } from '@/components/ui/Card'
import { Form, FormField } from '@/components/ui/Form'
import { Input } from '@/components/ui/Input'
import { SubmitButton } from '@/components/ui/Button'
import { Flex, Grid, VStack } from '@/components/ui/Layout'
import { Heading, Text } from '@/components/ui/Typography'
import { authService } from '@/api'
import { toast } from '@/utils/toast'

/**
 * Cấu trúc lưu trữ thông báo lỗi của form đổi mật khẩu.
 * - `currentPassword`, `newPassword`, `confirmPassword`: lỗi validation gắn dưới từng ô nhập.
 * - `form`: lỗi nghiệp vụ/server trả về chung cho cả biểu mẫu (ví dụ: sai mật khẩu hiện tại).
 */
type PasswordErrorState = { currentPassword?: string; newPassword?: string; confirmPassword?: string; form?: string }

/**
 * Component section đổi mật khẩu dành cho tài khoản học sinh.
 *
 * @returns Thẻ giao diện chứa form 3 ô mật khẩu (hiện tại, mới, xác nhận mới),
 * khối cảnh báo lỗi cấp form (nếu server từ chối) và nút submit.
 */
export function StudentPasswordChangeSection() {
  const [currentPassword, setCurrentPassword] = useState('')
  const [newPassword, setNewPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [errors, setErrors] = useState<PasswordErrorState>({})
  const [isSubmitting, setIsSubmitting] = useState(false)

  /**
   * Validate dữ liệu đổi mật khẩu và gửi yêu cầu cập nhật lên server.
   *
   * @returns `Promise<void>` (cập nhật `errors`, `isSubmitting`, xóa trắng 3 ô nhập khi thành công và hiện toast).
   *
   * Các bước xử lý:
   * 1. Validate cục bộ:
   *    - `currentPassword` không được rỗng (sau `trim()`).
   *    - `newPassword` không được rỗng và phải dài tối thiểu 6 ký tự.
   *    - `confirmPassword` phải có giá trị và trùng khớp tuyệt đối với `newPassword`.
   * 2. Nếu có lỗi cục bộ thì cập nhật `errors` và dừng sớm.
   * 3. Bật `isSubmitting`, xóa lỗi cũ rồi gọi `authService.changePassword(...)`.
   * 4. Thành công: reset cả 3 ô mật khẩu về chuỗi rỗng để đảm bảo an toàn và báo toast thành công.
   * 5. Thất bại: hiển thị lỗi ở cả banner `errors.form` (role="alert") và toast lỗi.
   * 6. Luôn tắt `isSubmitting` trong `finally`.
   */
  async function handlePasswordSubmit() {
    // Bước 1: Kiểm tra hợp lệ cả 3 trường mật khẩu
    const next: PasswordErrorState = {}
    if (!currentPassword.trim()) next.currentPassword = 'Vui lòng nhập mật khẩu hiện tại'
    if (!newPassword.trim() || newPassword.length < 6) next.newPassword = 'Mật khẩu mới tối thiểu 6 ký tự'
    if (!confirmPassword) next.confirmPassword = 'Vui lòng xác nhận mật khẩu mới'
    else if (confirmPassword !== newPassword) next.confirmPassword = 'Xác nhận mật khẩu mới không khớp'
    // Có lỗi validate -> dừng tại client, không gửi gói TCP xuống server
    if (Object.keys(next).length > 0) return void setErrors(next)

    // Bước 2: Khóa nút gửi và xóa lỗi cũ trước khi gọi server
    setIsSubmitting(true); setErrors({})
    try {
      await authService.changePassword({ currentPassword, newPassword })
      // Bước 3: Xóa trắng dữ liệu nhạy cảm trên các ô input sau khi đổi thành công
      setCurrentPassword(''); setNewPassword(''); setConfirmPassword('')
      toast.success('Đổi mật khẩu thành công')
    } catch (error) {
      // Bước 4: Hiển thị thông báo lỗi trả về từ server (ví dụ sai mật khẩu cũ) cả trong form và toast
      const msg = error instanceof Error ? error.message : 'Không thể đổi mật khẩu'
      setErrors({ form: msg }); toast.error(msg)
    } finally { setIsSubmitting(false) }
  }

  return (
    <Card as="section" className="p-6 sm:p-8 bg-surface-card border-line-subtle shadow-card rounded-2xl">
      {/* Tiêu đề section đổi mật khẩu kèm biểu tượng chìa khóa */}
      <Flex align="center" gap={3} className="mb-4">
        <KeyRound size={18} className="text-action-accent shrink-0" />
        <VStack gap={0}>
          <Heading level={2} size="sm">Đổi mật khẩu</Heading>
          <Text size="sm" tone="muted">Cập nhật mật khẩu đăng nhập cho tài khoản học sinh của bạn</Text>
        </VStack>
      </Flex>
      {/* Form đổi mật khẩu; tự xóa cả lỗi cấp trường lẫn `errors.form` mỗi khi người dùng nhập lại */}
      <Form onSubmit={() => void handlePasswordSubmit()} noValidate className="space-y-4">
        {/* Banner lỗi trả về từ server (gắn `role="alert"` để hỗ trợ trình đọc màn hình) */}
        {errors.form ? <Card as="section" className="border-status-danger-border bg-status-danger-bg p-3"><Text role="alert" size="sm" className="font-medium text-status-danger-fg">{errors.form}</Text></Card> : null}
        {/* Mật khẩu hiện tại dùng để xác thực lại phía server trước khi cho phép đổi */}
        <FormField id="profile-current-password" label="Mật khẩu hiện tại:" error={errors.currentPassword} required>
          <Input id="profile-current-password" type="password" autoComplete="current-password" placeholder="Nhập mật khẩu hiện tại" value={currentPassword}
            onChange={(e) => { setCurrentPassword(e.target.value); setErrors((p) => ({ ...p, currentPassword: undefined, form: undefined })) }} />
        </FormField>
        {/* Cặp ô mật khẩu mới và xác nhận lại xếp 2 cột trên màn hình `sm` trở lên */}
        <Grid cols={1} smCols={2} gap={3}>
          <FormField id="profile-new-password" label="Mật khẩu mới:" error={errors.newPassword} required>
            <Input id="profile-new-password" type="password" autoComplete="new-password" placeholder="Tối thiểu 6 ký tự" value={newPassword}
              onChange={(e) => { setNewPassword(e.target.value); setErrors((p) => ({ ...p, newPassword: undefined, form: undefined })) }} />
          </FormField>
          <FormField id="profile-confirm-password" label="Xác nhận mật khẩu mới:" error={errors.confirmPassword} required>
            <Input id="profile-confirm-password" type="password" autoComplete="new-password" placeholder="Nhập lại mật khẩu mới" value={confirmPassword}
              onChange={(e) => { setConfirmPassword(e.target.value); setErrors((p) => ({ ...p, confirmPassword: undefined, form: undefined })) }} />
          </FormField>
        </Grid>
        <SubmitButton variant="primary" loading={isSubmitting} loadingText="Đang đổi mật khẩu..." className="w-full justify-center uppercase tracking-wide mt-2">Đổi mật khẩu</SubmitButton>
      </Form>
    </Card>
  )
}
