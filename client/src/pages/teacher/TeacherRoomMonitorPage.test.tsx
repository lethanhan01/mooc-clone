// @vitest-environment jsdom
/**
 * @file TeacherRoomMonitorPage.test.tsx
 * @description Kiểm thử hành vi đồng bộ 2 query của TeacherRoomMonitorPage:
 * - Báo lỗi rõ ràng và khóa Xuất Excel khi useRoomResultsQuery thất bại.
 * - Tự gọi refetchResults() 1 lần cuối khi room.status chuyển từ RUNNING sang ENDED qua polling.
 */
import { cleanup, render, screen } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import TeacherRoomMonitorPage from './TeacherRoomMonitorPage'
import type { RoomDetailResponse, RoomResultsResponse } from '@/types'

const mockRefetchRoom = vi.fn()
const mockRefetchResults = vi.fn()

let mockRoomQueryState: {
  data: RoomDetailResponse | undefined
  isLoading: boolean
  isError: boolean
  refetch: () => void
}
let mockResultsQueryState: {
  data: RoomResultsResponse | undefined
  isLoading: boolean
  isError: boolean
  refetch: () => void
}

vi.mock('@/api', () => ({
  gatewayClient: {
    onBroadcast: () => () => {},
  },
  useRoomDetailQuery: () => mockRoomQueryState,
  useRoomResultsQuery: () => mockResultsQueryState,
}))

function makeRoom(status: RoomDetailResponse['status']): RoomDetailResponse {
  return {
    id: 42,
    name: 'Phòng thi mạng',
    easyCount: 5,
    mediumCount: 3,
    hardCount: 2,
    status,
    durationSeconds: 1800,
    startsAt: '2026-12-22T08:00:00Z',
    endsAt: '2026-12-22T08:30:00Z',
    serverNow: '2026-12-22T08:10:00Z',
    mode: 'EXAM',
    monitorRows: [],
    participantUsernames: [],
  }
}

function renderPage() {
  return render(
    <MemoryRouter initialEntries={['/teacher/rooms/42/monitor']}>
      <Routes>
        <Route path="/teacher/rooms/:roomId/monitor" element={<TeacherRoomMonitorPage />} />
      </Routes>
    </MemoryRouter>
  )
}

describe('TeacherRoomMonitorPage query sync & error resilience', () => {
  afterEach(() => {
    cleanup()
    mockRefetchRoom.mockReset()
    mockRefetchResults.mockReset()
  })

  it('shows warning banner and disables Excel export when results query fails', () => {
    mockRoomQueryState = { data: makeRoom('ENDED'), isLoading: false, isError: false, refetch: mockRefetchRoom }
    mockResultsQueryState = { data: undefined, isLoading: false, isError: true, refetch: mockRefetchResults }

    renderPage()

    expect(screen.getByRole('alert')).toBeTruthy()
    const exportBtn = screen.getByRole('button', { name: /Xuất Excel/i }) as HTMLButtonElement
    expect(exportBtn.disabled).toBe(true)
  })

  it('triggers one final refetchResults when room transitions from RUNNING to ENDED via polling', () => {
    mockRoomQueryState = { data: makeRoom('RUNNING'), isLoading: false, isError: false, refetch: mockRefetchRoom }
    mockResultsQueryState = {
      data: {
        rows: [],
        summary: { submittedCount: 0, totalStudents: 0, averageScore10: 0, highestScore10: 0, passRate: 0 },
      },
      isLoading: false,
      isError: false,
      refetch: mockRefetchResults,
    }

    const { rerender } = renderPage()
    expect(mockRefetchResults).not.toHaveBeenCalled()

    mockRoomQueryState = { ...mockRoomQueryState, data: makeRoom('ENDED') }
    rerender(
      <MemoryRouter initialEntries={['/teacher/rooms/42/monitor']}>
        <Routes>
          <Route path="/teacher/rooms/:roomId/monitor" element={<TeacherRoomMonitorPage />} />
        </Routes>
      </MemoryRouter>
    )

    expect(mockRefetchResults).toHaveBeenCalledTimes(1)
  })
})
