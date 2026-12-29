// @vitest-environment jsdom
/**
 * @file ReportsPage.test.tsx
 * @description Kiểm thử giao diện 3 tab trạng thái (Chờ xử lý / Đã xử lý / Từ chối),
 * bộ lọc theo loại, form SYSTEM phía sinh viên, link nhảy nhanh và ghi chú phản hồi phía giáo viên.
 */
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useAuthStore } from '@/store'
import type { StudentReportDto } from '@/types'
import ReportsPage from './ReportsPage'

let mockReports: StudentReportDto[] = []
const mockRefetch = vi.fn()
const mockCreateMutateAsync = vi.fn()
const mockUpdateMutateAsync = vi.fn()
const mockToastSuccess = vi.fn()
const mockToastError = vi.fn()

vi.mock('@/api', () => ({
  useReportsQuery: () => ({ data: mockReports, isLoading: false, isError: false, refetch: mockRefetch }),
  useCreateReportMutation: () => ({ mutateAsync: mockCreateMutateAsync, isPending: false }),
  useUpdateReportMutation: () => ({ mutateAsync: mockUpdateMutateAsync, isPending: false }),
}))

vi.mock('@/utils/toast', () => ({
  toast: {
    success: (...args: unknown[]) => mockToastSuccess(...args),
    error: (...args: unknown[]) => mockToastError(...args),
  },
}))

const SAMPLE_REPORTS: StudentReportDto[] = [
  {
    id: 1,
    username: 'student_alice',
    displayName: 'Nguyễn Thị Alice',
    category: 'QUESTION',
    roomId: 4,
    roomName: 'Thi giữa kỳ',
    questionId: 501,
    bankId: 2,
    title: 'Lỗi câu 3',
    content: 'Đề bị thiếu đáp án D',
    status: 'OPEN',
    teacherNote: '',
    resolvedAt: null,
    createdAt: '2026-12-29T12:07:00Z',
  },
  {
    id: 2,
    username: 'student_bob',
    displayName: 'Trần Văn Bob',
    category: 'EXAM',
    roomId: 8,
    roomName: 'Thi cuối kỳ',
    questionId: null,
    bankId: null,
    title: 'Lỗi phòng thi #8',
    content: 'Không nộp bài được',
    status: 'RESOLVED',
    teacherNote: 'Đã kiểm tra log và ghi nhận điểm',
    resolvedAt: '2026-12-29T11:00:00Z',
    createdAt: '2026-12-29T10:00:00Z',
  },
  {
    id: 3,
    username: 'student_alice',
    displayName: 'Nguyễn Thị Alice',
    category: 'QUESTION',
    roomId: 4,
    roomName: 'Thi giữa kỳ',
    questionId: 777,
    bankId: null,
    title: 'Câu không còn ngân hàng',
    content: 'Kiểm tra giúp em',
    status: 'REJECTED',
    teacherNote: 'Đáp án đúng theo giáo trình',
    resolvedAt: '2026-12-29T11:30:00Z',
    createdAt: '2026-12-29T09:00:00Z',
  },
]

function renderPage(role: 'teacher' | 'student', path = role === 'teacher' ? '/teacher/reports' : '/student/reports') {
  useAuthStore.setState({
    user: {
      userId: role === 'teacher' ? '1' : '10',
      username: role === 'teacher' ? 'teacher' : 'student_alice',
      email: `${role}@hust.edu.vn`,
      fullName: role === 'teacher' ? 'Quản trị hệ thống' : 'Nguyễn Thị Alice',
      roles: [role],
    },
    isAuthenticated: true,
    hasHydrated: true,
  })
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/teacher/reports" element={<ReportsPage />} />
        <Route path="/student/reports" element={<ReportsPage />} />
      </Routes>
    </MemoryRouter>,
  )
}

describe('ReportsPage', () => {
  beforeEach(() => {
    mockReports = SAMPLE_REPORTS
    mockRefetch.mockReset()
    mockCreateMutateAsync.mockReset()
    mockUpdateMutateAsync.mockReset()
    mockToastSuccess.mockReset()
    mockToastError.mockReset()
  })

  afterEach(() => {
    cleanup()
  })

  it('switches across 3 status tabs and filters by category', () => {
    renderPage('teacher')

    expect(screen.getByRole('tab', { name: 'Chờ xử lý (1)' }).getAttribute('aria-selected')).toBe('true')
    expect(screen.getByText(/Lỗi câu 3/)).toBeTruthy()
    expect(screen.queryByText(/Lỗi phòng thi #8/)).toBeNull()

    // Lọc theo Hệ thống -> không có mục OPEN nào
    fireEvent.click(screen.getByRole('button', { name: 'Hệ thống' }))
    expect(screen.getByText('Không có sự cố phù hợp.')).toBeTruthy()

    // Quay về Tất cả và chuyển sang tab Đã xử lý / Từ chối
    fireEvent.click(screen.getByRole('button', { name: 'Tất cả' }))
    fireEvent.click(screen.getByRole('tab', { name: 'Đã xử lý (1)' }))
    expect(screen.getByText(/Lỗi phòng thi #8/)).toBeTruthy()
    expect(screen.getByText(/Đã kiểm tra log và ghi nhận điểm/)).toBeTruthy()

    fireEvent.click(screen.getByRole('tab', { name: 'Từ chối (1)' }))
    expect(screen.getByText(/Câu không còn ngân hàng/)).toBeTruthy()
    expect(screen.getByText(/Đáp án đúng theo giáo trình/)).toBeTruthy()
  })

  it('renders teacher quick links for room and question, skipping question link when bankId is null', () => {
    renderPage('teacher')

    const roomLink = screen.getByRole('link', { name: /Phòng #4/ })
    expect(roomLink.getAttribute('href')).toBe('/teacher/rooms/4/monitor')
    const qLink = screen.getByRole('link', { name: /Câu #501/ })
    expect(qLink.getAttribute('href')).toBe('/teacher/question-banks/2/questions/501')

    fireEvent.click(screen.getByRole('tab', { name: 'Từ chối (1)' }))
    expect(screen.queryByRole('link', { name: /Câu #777/ })).toBeNull()
    expect(screen.getByText(/Câu #777/)).toBeTruthy()
  })

  it('requires teacherNote when rejecting and submits updateReport cleanly', async () => {
    mockUpdateMutateAsync.mockResolvedValue({
      id: 1,
      status: 'REJECTED',
      teacherNote: 'Sai kiến thức cơ bản',
      resolvedAt: '2026-12-29T13:00:00Z',
    })
    renderPage('teacher')

    fireEvent.click(screen.getByRole('button', { name: 'Xử lý' }))
    fireEvent.click(screen.getByRole('button', { name: 'Từ chối' }))
    fireEvent.click(screen.getByRole('button', { name: 'Lưu' }))

    expect(mockUpdateMutateAsync).not.toHaveBeenCalled()
    expect(mockToastError).toHaveBeenCalledWith('Vui lòng nhập lý do từ chối')

    fireEvent.change(screen.getByLabelText(/Ghi chú phản hồi/), { target: { value: '  Sai kiến thức cơ bản  ' } })
    fireEvent.click(screen.getByRole('button', { name: 'Lưu' }))

    await waitFor(() => {
      expect(mockUpdateMutateAsync).toHaveBeenCalledWith({
        reportId: 1,
        status: 'REJECTED',
        teacherNote: 'Sai kiến thức cơ bản',
      })
    })
    expect(mockToastSuccess).toHaveBeenCalled()
  })

  it('submits SYSTEM-only report for student and shows teacher feedback in list', async () => {
    mockCreateMutateAsync.mockResolvedValue({ id: 99 })
    renderPage('student')

    fireEvent.change(screen.getByLabelText(/Tên lỗi/), { target: { value: '  Lỗi hiển thị  ' } })
    fireEvent.change(screen.getByLabelText(/Miêu tả lỗi/), { target: { value: '  Trang bị trắng  ' } })
    fireEvent.click(screen.getByRole('button', { name: 'Gửi báo cáo' }))

    await waitFor(() => {
      expect(mockCreateMutateAsync).toHaveBeenCalledWith({
        category: 'SYSTEM',
        title: 'Lỗi hiển thị',
        content: 'Trang bị trắng',
      })
    })

    fireEvent.click(screen.getByRole('tab', { name: 'Đã xử lý (1)' }))
    expect(screen.getByText(/Đã kiểm tra log và ghi nhận điểm/)).toBeTruthy()
  })
})
