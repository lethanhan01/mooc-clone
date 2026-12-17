import { describe, expect, it, vi } from 'vitest'
import { screen } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { renderWithQueryClient } from '@/test/query-test-utils'
import StudentWaitingRoomPage from './StudentWaitingRoomPage'
import type { RoomDetailResponse } from '@/types'

const SAMPLE_ROOM: RoomDetailResponse = {
  id: 1,
  roomCode: 'NET101',
  name: 'Kiểm tra giữa kỳ Mạng máy tính',
  description: 'Phòng thi chính thức',
  topic: 'Mạng máy tính',
  easyCount: 2,
  mediumCount: 2,
  hardCount: 1,
  visibility: 'PUBLIC',
  status: 'WAITING',
  durationSeconds: 1800,
  maxParticipants: 100,
  subjectId: 1,
  bankId: 1,
  mode: 'EXAM',
}

vi.mock('@/hooks/queries', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/hooks/queries')>()
  return {
    ...actual,
    useRoomDetailQuery: () => ({ data: SAMPLE_ROOM, isLoading: false }),
    useAcademicCatalogQuery: () => ({
      data: {
        semesters: [],
        subjects: [{ id: 1, code: 'IT4062', name: 'Lập trình mạng', semesterId: 1, department: 'CNTT' }],
      },
    }),
    useJoinRoomMutation: () => ({ mutateAsync: vi.fn(), isPending: false }),
    useStartAttemptMutation: () => ({ mutateAsync: vi.fn(), isPending: false }),
  }
})

describe('StudentWaitingRoomPage', () => {
  it('displays Thông tin khóa học and removes the Mốc thời gian timeline section completely', () => {
    renderWithQueryClient(
      <MemoryRouter initialEntries={['/student/rooms/NET101/waiting']}>
        <Routes>
          <Route path="/student/rooms/:roomId/waiting" element={<StudentWaitingRoomPage />} />
        </Routes>
      </MemoryRouter>
    )

    expect(screen.getByRole('heading', { name: SAMPLE_ROOM.name })).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Thông tin khóa học' })).toBeInTheDocument()
    expect(screen.queryByText(/công cụ khóa học/i)).not.toBeInTheDocument()
    expect(screen.queryByText(/mốc thời gian/i)).not.toBeInTheDocument()
    expect(screen.queryByText(/được vào/i)).not.toBeInTheDocument()
    expect(screen.queryByText(/hết giờ đóng/i)).not.toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Thống kê bài làm' })).toBeInTheDocument()
  })
})
