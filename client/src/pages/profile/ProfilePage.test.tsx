import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import ProfilePage from './ProfilePage'
import { TopbarAvatarDropdown } from '@/components/shared/topbar/TopbarAvatarDropdown'
import { authService } from '@/services/auth.service'
import { useAuthStore } from '@/stores/authStore'

describe('ProfilePage & TopbarAvatarDropdown role-specific password change', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  describe('Teacher role', () => {
    beforeEach(() => {
      useAuthStore.getState().setAuth(
        {
          userId: 'teacher_1',
          email: 'admin@mooc.local',
          fullName: 'Giáo viên Quản trị',
          roles: ['teacher'],
        },
        'token'
      )
    })

    it('renders teacher ProfilePage without password change fields and saves profile updates', () => {
      render(
        <MemoryRouter>
          <ProfilePage />
        </MemoryRouter>
      )

      expect(screen.getByRole('heading', { name: 'Hồ sơ cá nhân' })).toBeInTheDocument()
      expect(screen.queryByText(/đổi mật khẩu/i)).not.toBeInTheDocument()
      expect(screen.queryByLabelText(/mật khẩu hiện tại/i)).not.toBeInTheDocument()
      expect(screen.queryByLabelText(/mật khẩu mới/i)).not.toBeInTheDocument()
      expect(screen.queryByLabelText(/xác nhận mật khẩu mới/i)).not.toBeInTheDocument()

      fireEvent.change(screen.getByLabelText(/họ và tên hiển thị/i), {
        target: { value: 'Thầy Nguyễn Văn An' },
      })
      fireEvent.change(screen.getByLabelText(/địa chỉ email/i), {
        target: { value: 'an.nv@mooc.local' },
      })
      fireEvent.click(screen.getByRole('button', { name: /lưu cập nhật hồ sơ/i }))

      const updated = useAuthStore.getState().user
      expect(updated?.fullName).toBe('Thầy Nguyễn Văn An')
      expect(updated?.email).toBe('an.nv@mooc.local')
    })

    it('renders teacher TopbarAvatarDropdown without Đổi mật khẩu menu item', () => {
      render(
        <MemoryRouter>
          <TopbarAvatarDropdown />
        </MemoryRouter>
      )

      fireEvent.click(screen.getByRole('button', { name: /menu người dùng/i }))
      expect(screen.getByText('Thay đổi thông tin')).toBeInTheDocument()
      expect(screen.getByText('Đăng xuất')).toBeInTheDocument()
      expect(screen.queryByText(/đổi mật khẩu/i)).not.toBeInTheDocument()
    })
  })

  describe('Student role', () => {
    beforeEach(() => {
      useAuthStore.getState().setAuth(
        {
          userId: '4',
          studentId: 'student_alice',
          email: 'alice@mooc.local',
          fullName: 'Nguyễn Thị Alice',
          roles: ['student'],
        },
        'student-token-123'
      )
    })

    it('renders Đổi mật khẩu section for student and validates inputs before calling backend', async () => {
      const spy = vi.spyOn(authService, 'changePassword')
      render(
        <MemoryRouter>
          <ProfilePage />
        </MemoryRouter>
      )

      expect(screen.getByRole('heading', { name: 'Đổi mật khẩu' })).toBeInTheDocument()

      fireEvent.click(screen.getByRole('button', { name: /đổi mật khẩu/i }))
      expect(screen.getByText(/vui lòng nhập mật khẩu hiện tại/i)).toBeInTheDocument()
      expect(screen.getByText(/mật khẩu mới tối thiểu 6 ký tự/i)).toBeInTheDocument()
      expect(screen.getByText(/vui lòng xác nhận mật khẩu mới/i)).toBeInTheDocument()
      expect(spy).not.toHaveBeenCalled()

      fireEvent.change(screen.getByLabelText(/mật khẩu hiện tại/i), { target: { value: 'password123' } })
      fireEvent.change(screen.getByLabelText(/^mật khẩu mới/i), { target: { value: 'newPass123' } })
      fireEvent.change(screen.getByLabelText(/xác nhận mật khẩu mới/i), { target: { value: 'mismatch123' } })
      fireEvent.click(screen.getByRole('button', { name: /đổi mật khẩu/i }))

      expect(screen.getByText(/xác nhận mật khẩu mới không khớp/i)).toBeInTheDocument()
      expect(spy).not.toHaveBeenCalled()
    })

    it('calls authService.changePassword and clears password inputs on success', async () => {
      const spy = vi
        .spyOn(authService, 'changePassword')
        .mockResolvedValueOnce({ success: true, message: 'Đổi mật khẩu thành công' })

      render(
        <MemoryRouter>
          <ProfilePage />
        </MemoryRouter>
      )

      const currentInput = screen.getByLabelText(/mật khẩu hiện tại/i) as HTMLInputElement
      const newInput = screen.getByLabelText(/^mật khẩu mới/i) as HTMLInputElement
      const confirmInput = screen.getByLabelText(/xác nhận mật khẩu mới/i) as HTMLInputElement

      fireEvent.change(currentInput, { target: { value: 'password123' } })
      fireEvent.change(newInput, { target: { value: 'AliceNew123' } })
      fireEvent.change(confirmInput, { target: { value: 'AliceNew123' } })
      fireEvent.click(screen.getByRole('button', { name: /đổi mật khẩu/i }))

      await waitFor(() => {
        expect(spy).toHaveBeenCalledWith({
          currentPassword: 'password123',
          newPassword: 'AliceNew123',
        })
      })
      await waitFor(() => {
        expect(currentInput.value).toBe('')
        expect(newInput.value).toBe('')
        expect(confirmInput.value).toBe('')
      })
    })

    it('displays inline error alert when current password is rejected by backend', async () => {
      vi.spyOn(authService, 'changePassword').mockRejectedValueOnce(
        new Error('Mật khẩu hiện tại không chính xác')
      )

      render(
        <MemoryRouter>
          <ProfilePage />
        </MemoryRouter>
      )

      fireEvent.change(screen.getByLabelText(/mật khẩu hiện tại/i), { target: { value: 'wrongPass' } })
      fireEvent.change(screen.getByLabelText(/^mật khẩu mới/i), { target: { value: 'AliceNew123' } })
      fireEvent.change(screen.getByLabelText(/xác nhận mật khẩu mới/i), { target: { value: 'AliceNew123' } })
      fireEvent.click(screen.getByRole('button', { name: /đổi mật khẩu/i }))

      expect(await screen.findByRole('alert')).toHaveTextContent('Mật khẩu hiện tại không chính xác')
    })

    it('renders Hồ sơ & Đổi mật khẩu in student TopbarAvatarDropdown', () => {
      render(
        <MemoryRouter>
          <TopbarAvatarDropdown />
        </MemoryRouter>
      )

      fireEvent.click(screen.getByRole('button', { name: /menu người dùng/i }))
      expect(screen.getByText('Hồ sơ & Đổi mật khẩu')).toBeInTheDocument()
    })
  })
})
