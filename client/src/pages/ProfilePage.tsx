/**
 * @file ProfilePage.tsx
 * @route `/profile` (nằm trong `ProtectedRoute` + `DashboardLayout`, dùng chung cho cả giáo viên và học sinh).
 * @description Trang xem hồ sơ cá nhân của tài khoản đang đăng nhập.
 *
 * Nghiệp vụ & phân quyền trên giao diện:
 * - Các trường Họ tên, Tên đăng nhập và Địa chỉ Email đều bị **khóa cố định** (`disabled readOnly`).
 * - Chỉ mật khẩu được phép thay đổi (`StudentPasswordChangeSection`, hiển thị cho học sinh `!isTeacher`).
 *
 * Luồng giao tiếp & trạng thái:
 * - Khi mở trang: gọi `authService.getMe()` (`AUTH_LOGIN_REQ` với `action: 'me'`) để đồng bộ dữ liệu
 *   mới nhất từ server về Zustand store `useAuthStore` (`setUser`).
 * - Sự kiện realtime: trang này không đăng ký lắng nghe broadcast/push nào.
 */
import { useEffect, useState } from 'react'
import { Card } from '@/components/ui/Card'
import { FormField } from '@/components/ui/Form'
import { Input } from '@/components/ui/Input'
import { ButtonLink } from '@/components/ui/Button'
import { Flex, Grid, VStack } from '@/components/ui/Layout'
import { Heading, Text } from '@/components/ui/Typography'
import { authService } from '@/api'
import { useAuthStore, getHomePathForRoles } from '@/store'
import { toast } from '@/utils/toast'
import { StudentPasswordChangeSection } from './StudentPasswordChangeSection'

/**
 * Component trang Hồ sơ cá nhân dùng chung cho giáo viên và học sinh.
 *
 * @returns Thẻ thông tin tài khoản ở chế độ chỉ đọc và (nếu là học sinh) section đổi mật khẩu
 * `StudentPasswordChangeSection`; trả về `null` nếu `user` chưa tồn tại trong `useAuthStore`.
 */
export default function ProfilePage() {
  const user = useAuthStore((s) => s.user)
  const setUser = useAuthStore((s) => s.setUser)
  const [fullName, setFullName] = useState(user?.fullName ?? '')
  const [email, setEmail] = useState(user?.email ?? '')

  // Effect tải dữ liệu hồ sơ mới nhất từ server khi component mount (tránh dữ liệu cũ trong sessionStorage)
  useEffect(() => {
    let active = true
    authService
      .getMe()
      .then((profile) => {
        if (!active) return
        setFullName(profile.displayName)
        setEmail(profile.email)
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
    return () => {
      active = false
    }
  }, [setUser])

  const isTeacher = Boolean(user?.roles.includes('teacher'))
  const username = user?.username ?? ''

  if (!user) return null
  return (
    <VStack gap={6} className="max-w-3xl mx-auto">
      {/* Thẻ chính: hiển thị thông tin tài khoản cố định (chỉ đọc) */}
      <Card as="article" className="p-6 sm:p-8 bg-surface-card border-line-subtle shadow-card rounded-2xl">
        <Flex as="header" direction="column" gap={3} className="mb-6 sm:flex-row sm:items-start sm:justify-between">
          <VStack gap={1}>
            <Heading level={1} size="lg" className="font-extrabold text-fg-primary">Hồ sơ cá nhân</Heading>
            <Text size="sm" tone="muted">
              {isTeacher ? 'Thông tin tài khoản cá nhân (cố định)' : 'Thông tin tài khoản cố định — chỉ được phép đổi mật khẩu'}
            </Text>
          </VStack>
          <ButtonLink to={getHomePathForRoles(user.roles)} variant="outline" size="sm">Về trang chủ</ButtonLink>
        </Flex>
        <div className="space-y-4">
          <FormField id="profile-name" label="Họ và tên hiển thị:">
            <Input id="profile-name" value={fullName} disabled readOnly />
          </FormField>
          <Grid cols={1} smCols={2} gap={3}>
            <FormField id="profile-username" label="Tên đăng nhập:">
              <Input id="profile-username" value={username} disabled readOnly />
            </FormField>
            <FormField id="profile-email" label="Địa chỉ Email:">
              <Input id="profile-email" type="email" value={email} disabled readOnly />
            </FormField>
          </Grid>
        </div>
      </Card>
      {/* Phân quyền UI: chỉ học sinh mới hiển thị form đổi mật khẩu tại trang Hồ sơ cá nhân */}
      {!isTeacher ? <StudentPasswordChangeSection /> : null}
    </VStack>
  )
}
