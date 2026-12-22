// @vitest-environment jsdom
/**
 * @file StudentExamSummaryPage.test.tsx
 * @description Kiểm thử tích hợp 2 tab "Số liệu" | "Nhật ký bài làm" trên trang Số liệu bài làm (cho cả EXAM và PRACTICE).
 */
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useAuthStore, useExamStore } from '@/store'
import { appendStudentExamLog } from '@/utils/student-exam-log'
import type { AttemptResultResponse, RoomDetailResponse } from '@/types'
import StudentExamSummaryPage from './StudentExamSummaryPage'

let mockRoom: RoomDetailResponse | undefined
let mockResult: AttemptResultResponse | undefined

vi.mock('@/api', () => ({
  useRoomDetailQuery: () => ({ data: mockRoom, isLoading: false }),
  useAttemptResultQuery: () => ({ data: mockResult, isLoading: false }),
}))

function renderPage(initialEntry: string) {
  return render(
    <MemoryRouter initialEntries={[initialEntry]}>
      <Routes>
        <Route path="/student/rooms/:roomId/summary" element={<StudentExamSummaryPage />} />
      </Routes>
    </MemoryRouter>
  )
}

describe('StudentExamSummaryPage tabs', () => {
  beforeEach(() => {
    localStorage.clear()
    sessionStorage.clear()
    useAuthStore.setState({
      user: { userId: '10', username: 'sv01', email: 'sv01@hust.edu.vn', fullName: 'Nguyễn Văn A', roles: ['student'] },
      isAuthenticated: true,
      hasHydrated: true,
    })
    useExamStore.getState().clearSession()
  })

  afterEach(() => {
    cleanup()
    localStorage.clear()
  })

  it('shows Số liệu and Nhật ký bài làm tabs for EXAM and switches cleanly', () => {
    mockRoom = {
      id: 5,
      name: 'Thi giữa kỳ Mạng máy tính',
      mode: 'EXAM',
      status: 'ENDED',
      durationSeconds: 1800,
      easyCount: 5,
      mediumCount: 3,
      hardCount: 2,
    } as RoomDetailResponse
    mockResult = {
      attemptId: 42,
      userId: 10,
      username: 'sv01',
      displayName: 'Nguyễn Văn A',
      roomId: 5,
      roomName: 'Thi giữa kỳ Mạng máy tính',
      mode: 'EXAM',
      status: 'SUBMITTED',
      startedAt: '2026-12-22T08:00:00Z',
      submittedAt: '2026-12-22T08:25:00Z',
      totalQuestions: 10,
      answeredCount: 10,
      correctCount: 8,
      wrongCount: 2,
      unansweredCount: 0,
      score10: 8,
      correctPercent: 80,
      answers: [],
    }
    appendStudentExamLog({
      username: 'sv01',
      roomId: 5,
      attemptId: 42,
      startedAt: '2026-12-22T08:00:00Z',
      action: 'ANSWER_SUBMIT_QUEUED',
      detail: 'Câu 4 (Q#20) | Đáp án: C (id=303) | Lỗi mạng',
      now: new Date(Date.UTC(2026, 11, 22, 8, 12, 0)),
    })

    renderPage('/student/rooms/5/summary?attemptId=42')

    const summaryTab = screen.getByRole('tab', { name: 'Số liệu' })
    const logTab = screen.getByRole('tab', { name: 'Nhật ký bài làm' })
    expect(summaryTab.getAttribute('aria-selected')).toBe('true')
    expect(logTab.getAttribute('aria-selected')).toBe('false')
    expect(screen.queryByTestId('student-logs-pre')).toBeNull()

    fireEvent.click(logTab)
    expect(logTab.getAttribute('aria-selected')).toBe('true')
    expect(screen.getByTestId('student-logs-pre').textContent).toContain('[ANSWER_SUBMIT_QUEUED]')
  })

  it('shows Nhật ký bài làm tab for PRACTICE mode as well with per-attempt student log', () => {
    mockRoom = {
      id: 9,
      name: 'Luyện tập chương 2',
      mode: 'PRACTICE',
      status: 'RUNNING',
      durationSeconds: 0,
      easyCount: 5,
      mediumCount: 0,
      hardCount: 0,
    } as RoomDetailResponse
    mockResult = {
      attemptId: 55,
      userId: 10,
      username: 'sv01',
      displayName: 'Nguyễn Văn A',
      roomId: 9,
      roomName: 'Luyện tập chương 2',
      mode: 'PRACTICE',
      status: 'SUBMITTED',
      startedAt: '2026-12-22T08:00:00Z',
      submittedAt: '2026-12-22T08:10:00Z',
      totalQuestions: 5,
      answeredCount: 5,
      correctCount: 5,
      wrongCount: 0,
      unansweredCount: 0,
      score10: 10,
      correctPercent: 100,
      answers: [],
    }
    appendStudentExamLog({
      username: 'sv01',
      roomId: 9,
      attemptId: 55,
      startedAt: '2026-12-22T08:00:00Z',
      action: 'SESSION_START',
      detail: 'roomId=9 attemptId=55 | Luyện tập chương 2',
      now: new Date(Date.UTC(2026, 11, 22, 8, 0, 0)),
    })

    renderPage('/student/rooms/9/summary?attemptId=55')

    expect(screen.getByText('Thông tin')).toBeTruthy()
    expect(screen.getByText('Ngày giờ báo cáo')).toBeTruthy()
    const logTab = screen.getByRole('tab', { name: 'Nhật ký bài làm' })
    fireEvent.click(logTab)
    expect(screen.getByTestId('student-logs-pre').textContent).toContain('[SESSION_START]')
  })

  it('hides Ngày giờ báo cáo card when there is no submitted result', () => {
    mockRoom = {
      id: 9,
      name: 'Luyện tập - Cơ sở dữ liệu (IT3090)',
      mode: 'PRACTICE',
      status: 'RUNNING',
      durationSeconds: 0,
      easyCount: 5,
      mediumCount: 0,
      hardCount: 0,
    } as RoomDetailResponse
    mockResult = undefined

    renderPage('/student/rooms/9/summary')

    expect(screen.getByText('Thông tin')).toBeTruthy()
    expect(screen.getByText('Chưa có dữ liệu kết quả cho lượt thi này.')).toBeTruthy()
    expect(screen.queryByText('Ngày giờ báo cáo')).toBeNull()
  })

  it('hides Ngày giờ báo cáo card when submittedAt is null', () => {
    mockRoom = {
      id: 9,
      name: 'Luyện tập - Cơ sở dữ liệu (IT3090)',
      mode: 'PRACTICE',
      status: 'RUNNING',
      durationSeconds: 0,
      easyCount: 5,
      mediumCount: 0,
      hardCount: 0,
    } as RoomDetailResponse
    mockResult = {
      attemptId: 56,
      userId: 10,
      username: 'sv01',
      displayName: 'Nguyễn Văn A',
      roomId: 9,
      roomName: 'Luyện tập - Cơ sở dữ liệu (IT3090)',
      mode: 'PRACTICE',
      status: 'IN_PROGRESS',
      startedAt: '2026-12-22T08:00:00Z',
      submittedAt: null,
      totalQuestions: 5,
      answeredCount: 1,
      correctCount: 0,
      wrongCount: 0,
      unansweredCount: 4,
      score10: 0,
      correctPercent: 0,
      answers: [],
    }

    renderPage('/student/rooms/9/summary?attemptId=56')

    expect(screen.queryByText('Ngày giờ báo cáo')).toBeNull()
  })
})
