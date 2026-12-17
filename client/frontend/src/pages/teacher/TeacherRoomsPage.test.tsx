import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import TeacherRoomsPage from './TeacherRoomsPage'
import type { RoomSummaryDto } from '@/types'

const mockRefetch = vi.fn()
const mockDeleteMutateAsync = vi.fn()
const mockFinishMutateAsync = vi.fn()
const mockUseRoomsListQuery = vi.fn()

vi.mock('@/hooks/queries', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/hooks/queries')>()
  return {
    ...actual,
    useRoomsListQuery: () => mockUseRoomsListQuery(),
    useDeleteRoomMutation: () => ({ mutateAsync: mockDeleteMutateAsync }),
    useFinishRoomMutation: () => ({ mutateAsync: mockFinishMutateAsync }),
  }
})

const API_ROOMS: RoomSummaryDto[] = [
  {
    id: 1,
    roomCode: 'NET-WAIT01',
    roomName: 'Phòng Thi Thử Lập Trình Mạng - Ca 1',
    status: 'WAITING',
    durationSeconds: 900,
    totalQuestions: 6,
    participantsCount: 4,
    ownerDisplayName: 'Thầy Lê Văn Hướng',
  },
  {
    id: 4,
    roomCode: 'OS-RUN002',
    roomName: 'Đánh Giá Năng Lực Hệ Điều Hành',
    status: 'RUNNING',
    durationSeconds: 3600,
    totalQuestions: 8,
    participantsCount: 3,
    ownerDisplayName: 'Giáo viên Quản trị',
  },
  {
    id: 6,
    roomCode: 'FINAL-2026',
    roomName: 'Thi Kết Thúc Học Phần Tổng Hợp (IT4062)',
    status: 'ENDED',
    durationSeconds: 1800,
    totalQuestions: 10,
    participantsCount: 7,
    ownerDisplayName: 'Thầy Lê Văn Hướng',
  },
]

describe('TeacherRoomsPage card block layout', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockUseRoomsListQuery.mockReturnValue({
      data: API_ROOMS,
      isLoading: false,
      refetch: mockRefetch,
    })
  })

  it('renders room list as block cards instead of a table and shows all actions', () => {
    render(
      <MemoryRouter>
        <TeacherRoomsPage />
      </MemoryRouter>
    )

    expect(screen.queryByRole('table')).not.toBeInTheDocument()
    expect(screen.queryByText(/phòng mock/i)).not.toBeInTheDocument()

    expect(screen.getByText('NET-WAIT01')).toBeInTheDocument()
    expect(screen.getByText('Phòng Thi Thử Lập Trình Mạng - Ca 1')).toBeInTheDocument()
    expect(screen.getByText('OS-RUN002')).toBeInTheDocument()
    expect(screen.getByText('FINAL-2026')).toBeInTheDocument()

    expect(screen.getByRole('link', { name: 'Sửa đề' })).toHaveAttribute(
      'href',
      '/teacher/rooms/NET-WAIT01/questions'
    )
    expect(screen.getByRole('link', { name: 'Giám sát' })).toHaveAttribute(
      'href',
      '/teacher/rooms/OS-RUN002/monitor'
    )
    expect(screen.getByRole('button', { name: 'Đóng' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Xem điểm' })).toHaveAttribute(
      'href',
      '/teacher/rooms/FINAL-2026/results'
    )
    expect(screen.getAllByRole('link', { name: 'Chỉnh sửa' }).length).toBeGreaterThanOrEqual(1)
    expect(screen.getAllByRole('link', { name: 'Phân SV' }).length).toBeGreaterThanOrEqual(1)
    expect(screen.getAllByRole('link', { name: 'Log' }).length).toBeGreaterThanOrEqual(1)
  })

  it('filters block cards by status tabs and search query', () => {
    render(
      <MemoryRouter>
        <TeacherRoomsPage />
      </MemoryRouter>
    )

    fireEvent.click(screen.getByRole('button', { name: 'Đang thi' }))
    expect(screen.getByText('OS-RUN002')).toBeInTheDocument()
    expect(screen.queryByText('NET-WAIT01')).not.toBeInTheDocument()
    expect(screen.queryByText('FINAL-2026')).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Tất cả' }))
    fireEvent.change(screen.getByRole('textbox', { name: /tìm phòng thi/i }), {
      target: { value: 'FINAL-2026' },
    })
    expect(screen.getByText('FINAL-2026')).toBeInTheDocument()
    expect(screen.queryByText('NET-WAIT01')).not.toBeInTheDocument()

    fireEvent.change(screen.getByRole('textbox', { name: /tìm phòng thi/i }), {
      target: { value: 'NOT_FOUND_XYZ' },
    })
    expect(screen.getByText('Không có phòng thi phù hợp bộ lọc')).toBeInTheDocument()
  })

  it('triggers close room and delete confirmation actions from cards', () => {
    render(
      <MemoryRouter>
        <TeacherRoomsPage />
      </MemoryRouter>
    )

    fireEvent.click(screen.getByRole('button', { name: 'Đóng' }))
    expect(mockFinishMutateAsync).toHaveBeenCalledWith('OS-RUN002')

    const deleteButtons = screen.getAllByRole('button', { name: 'Xóa' })
    fireEvent.click(deleteButtons[0])
    expect(screen.getByText('Xóa phòng thi?')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Xóa phòng' }))
    expect(mockDeleteMutateAsync).toHaveBeenCalledWith(1)
  })
})
