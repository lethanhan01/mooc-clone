import { beforeEach, describe, expect, it } from 'vitest'
import { render, screen } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import DashboardLayout from '@/layouts/DashboardLayout'
import { useAuthStore } from '@/stores/authStore'

describe('Student Taskbar Layout vs Teacher Sidebar Layout', () => {
  beforeEach(() => {
    useAuthStore.getState().clearAuth()
  })

  it('renders top horizontal StudentTaskbar without sidebar and without Phòng thi của bạn for student role', () => {
    useAuthStore.getState().setAuth(
      {
        userId: 'stu_1',
        email: 'alice@mooc.local',
        fullName: 'Nguyễn Thị Alice',
        roles: ['student'],
      },
      'token'
    )

    render(
      <MemoryRouter initialEntries={['/student/history']}>
        <Routes>
          <Route element={<DashboardLayout />}>
            <Route path="/student/history" element={<div>Student History Page</div>} />
          </Route>
        </Routes>
      </MemoryRouter>
    )

    expect(screen.queryByRole('complementary', { name: /thanh điều hướng chính/i })).not.toBeInTheDocument()
    const banner = screen.getByRole('banner')
    expect(banner).toHaveClass('bg-surface-card', 'z-30', 'sticky', 'top-0')
    expect(banner).not.toHaveClass('bg-surface')

    const nav = screen.getByRole('navigation', { name: /thanh điều hướng học sinh/i })
    expect(nav).toBeInTheDocument()

    expect(screen.getByRole('link', { name: 'Trang chủ' })).toHaveAttribute('href', '/student/dashboard')
    expect(screen.getByRole('link', { name: 'Luyện tập' })).toHaveAttribute('href', '/student/practice')
    const historyLink = screen.getByRole('link', { name: 'Lịch sử & Biểu đồ' })
    expect(historyLink).toHaveAttribute('href', '/student/history')
    expect(historyLink).toHaveAttribute('aria-current', 'page')
    expect(screen.queryByText(/phòng thi của bạn/i)).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: /menu người dùng/i })).toBeInTheDocument()
  })

  it('keeps vertical left Sidebar for teacher role', () => {
    useAuthStore.getState().setAuth(
      {
        userId: 'teacher_1',
        email: 'admin@mooc.local',
        fullName: 'Giáo viên Quản trị',
        roles: ['teacher'],
      },
      'token'
    )

    render(
      <MemoryRouter initialEntries={['/teacher/dashboard']}>
        <Routes>
          <Route element={<DashboardLayout />}>
            <Route path="/teacher/dashboard" element={<div>Teacher Dashboard</div>} />
          </Route>
        </Routes>
      </MemoryRouter>
    )

    expect(screen.getByRole('complementary', { name: /thanh điều hướng chính/i })).toBeInTheDocument()
    expect(screen.queryByRole('navigation', { name: /thanh điều hướng học sinh/i })).not.toBeInTheDocument()
  })

  it('uses solid bg-surface-card token on Topbar', async () => {
    const { Topbar } = await import('./Topbar')
    render(
      <MemoryRouter>
        <Topbar />
      </MemoryRouter>
    )
    const banner = screen.getByRole('banner')
    expect(banner).toHaveClass('bg-surface-card', 'z-30')
    expect(banner).not.toHaveClass('bg-surface')
  })
})
