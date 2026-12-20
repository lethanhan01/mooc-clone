/**
 * @file ProfilePage.tsx
 * @route `/profile` (nằm trong `ProtectedRoute` + `DashboardLayout`, dùng chung cho cả giáo viên và học sinh).
 * @description Trang quản lý hồ sơ cá nhân của tài khoản đang đăng nhập.
 *
 * Nghiệp vụ & phân quyền trên giao diện:
 * - Cả giáo viên và học sinh đều xem và cập nhật được Họ tên hiển thị (`displayName`) và Email (`email`).
 * - Trường Tên đăng nhập (`username`) bị **khóa cố định** (`disabled readOnly`) vì là định danh tài khoản.
 * - Khối đổi mật khẩu (`StudentPasswordChangeSection`) **chỉ hiển thị cho học sinh** (`!isTeacher`);
 *   tài khoản giáo viên không hiển thị mục này trên trang hồ sơ.
 *
 * Luồng giao tiếp & trạng thái:
 * - Khi mở trang: gọi `authService.getMe()` (`AUTH_LOGIN_REQ` với `action: 'me'`) để đồng bộ dữ liệu
 *   mới nhất từ server về form và Zustand store `useAuthStore` (`setUser`).
 * - Khi lưu: gọi `authService.updateProfile(...)` (`AUTH_LOGIN_REQ` với `action: 'update-profile'`).
 * - Sự kiện realtime: trang này không đăng ký lắng nghe broadcast/push nào.
 */
import { useEffect, useState } from 'react'
import { User } from 'lucide-react'
import { Badge } from '@/components/ui/Badge'
import { Card } from '@/components/ui/Card'
import { Form, FormField } from '@/components/ui/Form'
import { Input } from '@/components/ui/Input'
import { ButtonLink, SubmitButton } from '@/components/ui/Button'
import { Flex, Grid, VStack } from '@/components/ui/Layout'
import { Heading, Text } from '@/components/ui/Typography'
import { authService } from '@/api'
import { useAuthStore, getHomePathForRoles } from '@/store'
import { toast } from '@/utils/toast'
import { StudentPasswordChangeSection } from './StudentPasswordChangeSection'

/**
 * Component trang Hồ sơ cá nhân dùng chung cho giáo viên và học sinh.
 *
 * @returns Khối giao diện thông tin tài khoản, form cập nhật họ tên/email,
 * và (nếu là học sinh) section đổi mật khẩu `StudentPasswordChangeSection`;
 * trả về `null` nếu `user` chưa tồn tại trong `useAuthStore`.
 */
export default function ProfilePage() {
  const user = useAuthStore((s) => s.user)
  const setUser = useAuthStore((s) => s.setUser)
  const [fullName, setFullName] = useState(user?.fullName ?? '')
  const [email, setEmail] = useState(user?.email ?? '')
  const [errors, setErrors] = useState<Record<string, string | undefined>>({})
  const [isSaving, setIsSaving] = useState(false)

  // Effect tải dữ liệu hồ sơ mới nhất từ server khi component mount (tránh dữ liệu cũ trong sessionStorage)
  useEffect(() => {
    // Cờ chống memory leak / cập nhật state khi component đã unmount trước lúc promise phản hồi
    let active = true
    authService
      .getMe()
      .then((profile) => {
        if (!active) return
        // Đổ dữ liệu mới nhất từ server vào 2 ô input của form
        setFullName(profile.displayName)
        setEmail(profile.email)
        // Đọc snapshot hiện tại từ store để giữ nguyên `roles` và `token` khi cập nhật hồ sơ
        const current = useAuthStore.getState().user
        if (current) {
          setUser({
            ...current,
            userId: String(profile.id),
            username: profile.username,
            fullName: profile.displayName,
            email: profile.email,
          })
        }
      })
      .catch((err: unknown) => {
        if (!active) return
        toast.error(err instanceof Error && err.message ? err.message : 'Không thể tải thông tin hồ sơ từ máy chủ')
      })
    // Cleanup: đánh dấu component đã unmount để bỏ qua kết quả async đến muộn
    return () => {
      active = false
    }
  }, [setUser])

  // Xác định vai trò để đổi mô tả phụ và ẩn/hiện khối đổi mật khẩu chỉ dành cho học sinh
  const isTeacher = Boolean(user?.roles.includes('teacher'))
  const roleLabel = isTeacher ? 'Giáo viên' : 'Học sinh'
  const username = user?.username ?? ''

  /**
   * Kiểm tra hợp lệ và gửi yêu cầu cập nhật họ tên hiển thị cùng email lên server.
   *
   * @returns `Promise<void>` (cập nhật state `errors`, `isSaving`, form inputs, `useAuthStore` và hiện toast).
   *
   * Các bước xử lý:
   * 1. Cắt khoảng trắng hai đầu cho `fullName` và `email`.
   * 2. Validate bắt buộc và kiểm tra email phải chứa `'@'`; nếu lỗi thì hiển thị dưới trường tương ứng và dừng.
   * 3. Bảo vệ null-check với `user` (phòng trường hợp store vừa bị xóa phiên).
   * 4. Gọi `authService.updateProfile({ displayName, email })`.
   * 5. Đồng bộ ngược kết quả từ server vào state form và `useAuthStore.setUser(...)` (giữ nguyên `roles`/`token`).
   * 6. Hiện toast thành công hoặc lỗi, và luôn tắt `isSaving` trong `finally`.
   */
  async function handleSubmit() {
    // Bước 1: Chuẩn hóa dữ liệu trước khi kiểm tra
    const trimmedName = fullName.trim()
    const trimmedEmail = email.trim()
    // Bước 2: Validate họ tên và email
    const next: Record<string, string> = {}
    if (!trimmedName) next.fullName = 'Họ tên không được trống'
    if (!trimmedEmail) next.email = 'Email không được trống'
    else if (!trimmedEmail.includes('@')) next.email = 'Địa chỉ email không hợp lệ'
    if (Object.keys(next).length > 0) return void setErrors(next)
    // Nếu không còn phiên người dùng trong store thì không gửi request
    if (!user) return

    // Bước 3: Khóa nút lưu và gọi API cập nhật hồ sơ qua TCP Gateway
    setIsSaving(true)
    try {
      const updated = await authService.updateProfile({ displayName: trimmedName, email: trimmedEmail })
      // Bước 4: Đồng bộ lại giá trị chuẩn hóa do server trả về vào form và store toàn cục
      setFullName(updated.displayName)
      setEmail(updated.email)
      setUser({
        ...user,
        username: updated.username,
        fullName: updated.displayName,
        email: updated.email,
      })
      toast.success('Đã lưu hồ sơ')
    } catch (err: unknown) {
      const msg = err instanceof Error && err.message ? err.message : 'Không thể cập nhật hồ sơ'
      toast.error(msg)
    } finally {
      // Bước 5: Luôn tắt trạng thái đang lưu
      setIsSaving(false)
    }
  }

  // Phòng vệ: nếu store chưa có thông tin người dùng thì không render giao diện hồ sơ
  if (!user) return null
  return (
    <VStack gap={6} className="max-w-3xl mx-auto">
      {/* Thẻ chính: hiển thị tóm tắt tài khoản và biểu mẫu cập nhật họ tên/email */}
      <Card as="article" className="p-6 sm:p-8 bg-surface-card border-line-subtle shadow-card rounded-2xl">
        {/* Phần tiêu đề trang và nút quay về trang chủ tương ứng với vai trò */}
        <Flex as="header" direction="column" gap={3} className="mb-6 sm:flex-row sm:items-start sm:justify-between">
          <VStack gap={1}>
            <Heading level={1} size="lg" className="font-extrabold text-fg-primary">Hồ sơ cá nhân</Heading>
            <Text size="sm" tone="muted">{isTeacher ? 'Quản lý thông tin tài khoản cá nhân' : 'Quản lý thông tin tài khoản và đổi mật khẩu cá nhân'}</Text>
          </VStack>
          <ButtonLink to={getHomePathForRoles(user.roles)} variant="outline" size="sm">Về trang chủ</ButtonLink>
        </Flex>
        {/* Dải tóm tắt định danh nhanh (8 ký tự đầu của mã user, họ tên và badge vai trò) */}
        <Flex align="center" gap={2} className="mb-6 rounded-xl bg-action-accent-soft px-4 py-3">
          <User size={18} className="text-action-accent shrink-0" />
          <Text size="sm" className="font-semibold text-fg-primary">Mã: {user.userId.slice(0, 8).toUpperCase()} · {user.fullName} · Vai trò: {roleLabel}</Text>
          <Badge tone="accent" size="sm" className="ml-auto">{roleLabel}</Badge>
        </Flex>
        {/* Biểu mẫu cập nhật họ tên và email; `username` được khóa chỉnh sửa */}
        <Form onSubmit={() => void handleSubmit()} noValidate className="space-y-4">
          <FormField id="profile-name" label="Họ và tên hiển thị:" error={errors.fullName} required>
            <Input id="profile-name" value={fullName} onChange={(e) => { setFullName(e.target.value); setErrors((p) => ({ ...p, fullName: undefined })) }} />
          </FormField>
          <Grid cols={1} smCols={2} gap={3}>
            {/* Tên đăng nhập chỉ đọc (`disabled` + `readOnly`) vì dùng làm khóa định danh phiên đăng nhập */}
            <FormField id="profile-username" label="Tên đăng nhập:"><Input id="profile-username" value={username ? `${username} (Cố định)` : ''} disabled readOnly /></FormField>
            <FormField id="profile-email" label="Địa chỉ Email:" error={errors.email} required>
              <Input id="profile-email" type="email" value={email} onChange={(e) => { setEmail(e.target.value); setErrors((p) => ({ ...p, email: undefined })) }} />
            </FormField>
          </Grid>
          <SubmitButton variant="primary" loading={isSaving} loadingText="Đang lưu..." className="w-full justify-center uppercase tracking-wide mt-2">Lưu cập nhật hồ sơ</SubmitButton>
        </Form>
      </Card>
      {/* Phân quyền UI: chỉ học sinh mới hiển thị form đổi mật khẩu tại trang Hồ sơ cá nhân */}
      {!isTeacher ? <StudentPasswordChangeSection /> : null}
    </VStack>
  )
}
