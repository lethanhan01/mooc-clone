import { useState } from 'react'
import { KeyRound } from 'lucide-react'
import { Card } from '@/components/ui/data-display'
import { Form, FormField, Input } from '@/components/ui/forms'
import { SubmitButton } from '@/components/ui/actions'
import { Flex, Grid, VStack } from '@/components/ui/layout'
import { Heading, Text } from '@/components/ui/typography'
import { authService } from '@/services/auth.service'
import { toast } from '@/lib/toast'

type PasswordErrorState = {
  currentPassword?: string
  newPassword?: string
  confirmPassword?: string
  form?: string
}

export function StudentPasswordChangeSection() {
  const [currentPassword, setCurrentPassword] = useState('')
  const [newPassword, setNewPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [errors, setErrors] = useState<PasswordErrorState>({})
  const [isSubmitting, setIsSubmitting] = useState(false)

  async function handlePasswordSubmit() {
    const next: PasswordErrorState = {}
    if (!currentPassword.trim()) {
      next.currentPassword = 'Vui lòng nhập mật khẩu hiện tại'
    }
    if (!newPassword.trim() || newPassword.length < 6) {
      next.newPassword = 'Mật khẩu mới tối thiểu 6 ký tự'
    }
    if (!confirmPassword) {
      next.confirmPassword = 'Vui lòng xác nhận mật khẩu mới'
    } else if (confirmPassword !== newPassword) {
      next.confirmPassword = 'Xác nhận mật khẩu mới không khớp'
    }

    if (Object.keys(next).length > 0) {
      setErrors(next)
      return
    }

    setIsSubmitting(true)
    setErrors({})
    try {
      await authService.changePassword({ currentPassword, newPassword })
      setCurrentPassword('')
      setNewPassword('')
      setConfirmPassword('')
      toast.success('Đổi mật khẩu thành công')
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Không thể đổi mật khẩu'
      setErrors({ form: message })
      toast.error(message)
    } finally {
      setIsSubmitting(false)
    }
  }

  return (
    <Card as="section" className="p-6 sm:p-8 bg-surface-card border-line-subtle shadow-card rounded-2xl">
      <Flex align="center" gap={3} className="mb-4">
        <KeyRound size={18} className="text-action-accent shrink-0" />
        <VStack gap={0}>
          <Heading level={2} size="sm">
            Đổi mật khẩu
          </Heading>
          <Text size="sm" tone="muted">
            Cập nhật mật khẩu đăng nhập cho tài khoản học sinh của bạn
          </Text>
        </VStack>
      </Flex>

      <Form onSubmit={() => void handlePasswordSubmit()} noValidate className="space-y-4">
        {errors.form ? (
          <Card as="section" className="border-status-danger-border bg-status-danger-bg p-3">
            <Text role="alert" size="sm" className="font-medium text-status-danger-fg">
              {errors.form}
            </Text>
          </Card>
        ) : null}

        <FormField
          id="profile-current-password"
          label="Mật khẩu hiện tại:"
          error={errors.currentPassword}
          required
        >
          <Input
            id="profile-current-password"
            type="password"
            autoComplete="current-password"
            placeholder="Nhập mật khẩu hiện tại"
            value={currentPassword}
            onChange={(e) => {
              setCurrentPassword(e.target.value)
              setErrors((prev) => ({ ...prev, currentPassword: undefined, form: undefined }))
            }}
          />
        </FormField>

        <Grid cols={1} smCols={2} gap={3}>
          <FormField
            id="profile-new-password"
            label="Mật khẩu mới:"
            error={errors.newPassword}
            required
          >
            <Input
              id="profile-new-password"
              type="password"
              autoComplete="new-password"
              placeholder="Tối thiểu 6 ký tự"
              value={newPassword}
              onChange={(e) => {
                setNewPassword(e.target.value)
                setErrors((prev) => ({ ...prev, newPassword: undefined, form: undefined }))
              }}
            />
          </FormField>

          <FormField
            id="profile-confirm-password"
            label="Xác nhận mật khẩu mới:"
            error={errors.confirmPassword}
            required
          >
            <Input
              id="profile-confirm-password"
              type="password"
              autoComplete="new-password"
              placeholder="Nhập lại mật khẩu mới"
              value={confirmPassword}
              onChange={(e) => {
                setConfirmPassword(e.target.value)
                setErrors((prev) => ({ ...prev, confirmPassword: undefined, form: undefined }))
              }}
            />
          </FormField>
        </Grid>

        <SubmitButton
          variant="primary"
          loading={isSubmitting}
          loadingText="Đang đổi mật khẩu..."
          className="w-full justify-center uppercase tracking-wide mt-2"
        >
          Đổi mật khẩu
        </SubmitButton>
      </Form>
    </Card>
  )
}
