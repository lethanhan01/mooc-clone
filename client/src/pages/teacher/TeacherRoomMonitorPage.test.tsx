// @vitest-environment jsdom
/**
 * @file TeacherRoomMonitorPage.test.tsx
 * @description Kiểm thử hành vi đồng bộ query và tích hợp tab Log text thuần của TeacherRoomMonitorPage:
 * - Báo lỗi rõ ràng và khóa Xuất Excel khi useRoomResultsQuery thất bại.
 * - Tự gọi refetchResults() 1 lần cuối khi room.status chuyển từ RUNNING sang ENDED qua polling.
 * - Lazy-load tab Log: mặc định không gọi API log; mở tab Log hoặc ?tab=logs mới tải và nút Cập nhật đồng bộ log.
 */
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import TeacherRoomMonitorPage from './TeacherRoomMonitorPage'
import type { RoomDetailResponse, RoomLogsTextResponse, RoomResultsResponse } from '@/types'

if (typeof globalThis.ResizeObserver === 'undefined') {
  globalThis.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver
}

const mockRefetchRoom = vi.fn()
const mockRefetchResults = vi.fn()
const mockGetRoomLogsText = vi.fn<(roomId: number | string, afterId?: number) => Promise<RoomLogsTextResponse>>()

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
  roomService: {
    getRoomLogsText: (roomId: number | string, afterId?: number) => mockGetRoomLogsText(roomId, afterId),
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

function makeEmptyResults(): RoomResultsResponse {
  return {
    rows: [],
    summary: { submittedCount: 0, totalStudents: 0, averageScore10: 0, highestScore10: 0, passRate: 0 },
  }
}

function renderPage(initialEntry = '/teacher/rooms/42/monitor') {
  return render(
    <MemoryRouter initialEntries={[initialEntry]}>
      <Routes>
        <Route path="/teacher/rooms/:roomId/monitor" element={<TeacherRoomMonitorPage />} />
      </Routes>
    </MemoryRouter>
  )
}

describe('TeacherRoomMonitorPage query sync, error resilience & Log tab integration', () => {
  afterEach(() => {
    cleanup()
    mockRefetchRoom.mockReset()
    mockRefetchResults.mockReset()
    mockGetRoomLogsText.mockReset()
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
      data: makeEmptyResults(),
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

  it('does not fetch logs on default students tab and lazy-loads plain-text logs when Log tab is clicked', async () => {
    mockRoomQueryState = { data: makeRoom('RUNNING'), isLoading: false, isError: false, refetch: mockRefetchRoom }
    mockResultsQueryState = { data: makeEmptyResults(), isLoading: false, isError: false, refetch: mockRefetchResults }
    mockGetRoomLogsText.mockResolvedValue({
      text: '[2026-12-22T08:05:00Z] [WARN] [TAB_SWITCH] userId=2 | 10.0.0.1 | roomId=42 count=1',
      lastId: 7,
      count: 1,
      hasMore: false,
    })

    renderPage()
    expect(mockGetRoomLogsText).not.toHaveBeenCalled()

    fireEvent.click(screen.getByRole('tab', { name: 'Log' }))

    await waitFor(() => {
      expect(mockGetRoomLogsText).toHaveBeenCalledWith(42, 0)
    })
    expect((await screen.findByTestId('room-logs-pre')).textContent).toContain('[TAB_SWITCH] userId=2')
  })

  it('opens Log tab directly from ?tab=logs and triggers full log reload from header button', async () => {
    mockRoomQueryState = { data: makeRoom('ENDED'), isLoading: false, isError: false, refetch: mockRefetchRoom }
    mockResultsQueryState = { data: makeEmptyResults(), isLoading: false, isError: false, refetch: mockRefetchResults }
    mockGetRoomLogsText
      .mockResolvedValueOnce({
        text: '[2026-12-22T08:05:00Z] [INFO] [START_EXAM] userId=2 | 10.0.0.1 | roomId=42',
        lastId: 7,
        count: 1,
        hasMore: false,
      })
      .mockResolvedValueOnce({
        text: [
          '[2026-12-22T08:05:00Z] [INFO] [START_EXAM] userId=2 | 10.0.0.1 | roomId=42',
          '[2026-12-22T08:06:00Z] [INFO] [SUBMIT_EXAM] userId=2 | 10.0.0.1 | roomId=42',
        ].join('\n'),
        lastId: 15,
        count: 2,
        hasMore: false,
      })

    renderPage('/teacher/rooms/42/monitor?tab=logs')

    await waitFor(() => {
      expect(mockGetRoomLogsText).toHaveBeenNthCalledWith(1, 42, 0)
    })

    fireEvent.click(screen.getByRole('button', { name: /Cập nhật/i }))
    await waitFor(() => {
      expect(mockGetRoomLogsText).toHaveBeenNthCalledWith(2, 42, 0)
    })
  })

  it('renders connected correct-count distribution chart and summary bands on ended room', () => {
    mockRoomQueryState = { data: makeRoom('ENDED'), isLoading: false, isError: false, refetch: mockRefetchRoom }
    mockResultsQueryState = {
      data: {
        rows: [
          { userId: 1, username: 'sv01', displayName: 'An', email: '', attemptId: 1, status: 'SUBMITTED', totalQuestions: 10, answeredCount: 10, correctCount: 9, wrongCount: 1, score10: 9, correctPercent: 90, submittedAt: null },
          { userId: 2, username: 'sv02', displayName: 'Binh', email: '', attemptId: 2, status: 'AUTO_SUBMITTED', totalQuestions: 10, answeredCount: 10, correctCount: 5, wrongCount: 5, score10: 5, correctPercent: 50, submittedAt: null },
        ],
        summary: { submittedCount: 2, totalStudents: 2, averageScore10: 7, highestScore10: 9, passRate: 100 },
      },
      isLoading: false,
      isError: false,
      refetch: mockRefetchResults,
    }

    renderPage()

    expect(screen.getByText('Phổ điểm theo số câu đúng')).toBeTruthy()
    expect(screen.getByText('Đã chấm: 2 bài · Số câu đúng (0–10, 11 cột)')).toBeTruthy()
    expect(screen.getByLabelText('Biểu đồ phổ điểm theo số câu đúng')).toBeTruthy()
    expect(screen.getByText('Dưới 5đ: 0 thí sinh')).toBeTruthy()
    expect(screen.getByText('Từ 5–<8đ: 1 thí sinh')).toBeTruthy()
    expect(screen.getByText('Từ 8–10đ: 1 thí sinh')).toBeTruthy()
  })
})
