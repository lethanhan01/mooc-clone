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

export default function ProfilePage() {
  const user = useAuthStore((s) => s.user)
  const setUser = useAuthStore((s) => s.setUser)
  const [fullName, setFullName] = useState(user?.fullName ?? '')
  const [email, setEmail] = useState(user?.email ?? '')
  const [errors, setErrors] = useState<Record<string, string | undefined>>({})
  const [isSaving, setIsSaving] = useState(false)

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
  const roleLabel = isTeacher ? 'Giáo viên' : 'Học sinh'
  const username = user?.username ?? ''

  async function handleSubmit() {
    const trimmedName = fullName.trim()
    const trimmedEmail = email.trim()
    const next: Record<string, string> = {}
    if (!trimmedName) next.fullName = 'Họ tên không được trống'
    if (!trimmedEmail) next.email = 'Email không được trống'
    else if (!trimmedEmail.includes('@')) next.email = 'Địa chỉ email không hợp lệ'
    if (Object.keys(next).length > 0) return void setErrors(next)
    if (!user) return

    setIsSaving(true)
    try {
      const updated = await authService.updateProfile({ displayName: trimmedName, email: trimmedEmail })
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
      setIsSaving(false)
    }
  }

  if (!user) return null
  return (
    <VStack gap={6} className="max-w-3xl mx-auto">
      <Card as="article" className="p-6 sm:p-8 bg-surface-card border-line-subtle shadow-card rounded-2xl">
        <Flex as="header" direction="column" gap={3} className="mb-6 sm:flex-row sm:items-start sm:justify-between">
          <VStack gap={1}>
            <Heading level={1} size="lg" className="font-extrabold text-fg-primary">Hồ sơ cá nhân</Heading>
            <Text size="sm" tone="muted">{isTeacher ? 'Quản lý thông tin tài khoản cá nhân' : 'Quản lý thông tin tài khoản và đổi mật khẩu cá nhân'}</Text>
          </VStack>
          <ButtonLink to={getHomePathForRoles(user.roles)} variant="outline" size="sm">Về trang chủ</ButtonLink>
        </Flex>
        <Flex align="center" gap={2} className="mb-6 rounded-xl bg-action-accent-soft px-4 py-3">
          <User size={18} className="text-action-accent shrink-0" />
          <Text size="sm" className="font-semibold text-fg-primary">Mã: {user.userId.slice(0, 8).toUpperCase()} · {user.fullName} · Vai trò: {roleLabel}</Text>
          <Badge tone="accent" size="sm" className="ml-auto">{roleLabel}</Badge>
        </Flex>
        <Form onSubmit={() => void handleSubmit()} noValidate className="space-y-4">
          <FormField id="profile-name" label="Họ và tên hiển thị:" error={errors.fullName} required>
            <Input id="profile-name" value={fullName} onChange={(e) => { setFullName(e.target.value); setErrors((p) => ({ ...p, fullName: undefined })) }} />
          </FormField>
          <Grid cols={1} smCols={2} gap={3}>
            <FormField id="profile-username" label="Tên đăng nhập:"><Input id="profile-username" value={username ? `${username} (Cố định)` : ''} disabled readOnly /></FormField>
            <FormField id="profile-email" label="Địa chỉ Email:" error={errors.email} required>
              <Input id="profile-email" type="email" value={email} onChange={(e) => { setEmail(e.target.value); setErrors((p) => ({ ...p, email: undefined })) }} />
            </FormField>
          </Grid>
          <SubmitButton variant="primary" loading={isSaving} loadingText="Đang lưu..." className="w-full justify-center uppercase tracking-wide mt-2">Lưu cập nhật hồ sơ</SubmitButton>
        </Form>
      </Card>
      {!isTeacher ? <StudentPasswordChangeSection /> : null}
    </VStack>
  )
}
