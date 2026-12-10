import { describe, expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import StudentWaitingRoomPage from './StudentWaitingRoomPage'
import { MOCK_ROOMS } from '@/mocks/teacher-workflow.fixtures'

vi.mock('@/hooks/queries', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/hooks/queries')>()
  return {
    ...actual,
    useRoomDetailQuery: () => ({ data: undefined, isLoading: false }),
    useStartAttemptMutation: () => ({ mutateAsync: vi.fn() }),
  }
})

describe('StudentWaitingRoomPage', () => {
  it('displays Thông tin khóa học and removes the Mốc thời gian timeline section completely', () => {
    const firstRoom = MOCK_ROOMS[0]
    render(
      <MemoryRouter initialEntries={[`/student/rooms/${firstRoom.id}/waiting`]}>
        <Routes>
          <Route path="/student/rooms/:roomId/waiting" element={<StudentWaitingRoomPage />} />
        </Routes>
      </MemoryRouter>
    )

    expect(screen.getByRole('heading', { name: firstRoom.name })).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Thông tin khóa học' })).toBeInTheDocument()
    expect(screen.queryByText(/công cụ khóa học/i)).not.toBeInTheDocument()
    expect(screen.queryByText(/mốc thời gian/i)).not.toBeInTheDocument()
    expect(screen.queryByText(/mở phòng/i)).not.toBeInTheDocument()
    expect(screen.queryByText(/được vào/i)).not.toBeInTheDocument()
    expect(screen.queryByText(/hết giờ đóng/i)).not.toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Thống kê bài làm' })).toBeInTheDocument()
  })
})
