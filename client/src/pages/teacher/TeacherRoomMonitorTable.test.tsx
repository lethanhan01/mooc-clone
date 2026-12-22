// @vitest-environment jsdom
/**
 * @file TeacherRoomMonitorTable.test.tsx
 * @description Kiểm thử render các bất biến quan trọng của bảng giám sát & kết quả hợp nhất:
 * - ABANDONED (kể cả có attemptId) không hiện "Xem bài làm" và click dòng không điều hướng.
 * - SUBMITTED có kết quả chi tiết hiện "Xem bài làm" và "đúng · sai".
 * - SUBMITTED chưa đồng bộ kết quả chi tiết (hasResultDetail: false) hiện "Đang đồng bộ", không hiện "0/10 đúng" hay "Chưa nộp".
 * - NOT_STARTED hiện "Chưa vào thi" và thanh lọc dùng role="group" + aria-pressed.
 */
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { TeacherRoomMonitorTable } from './TeacherRoomMonitorTable'
import type { UnifiedMonitorRow } from './room-monitor.utils'

const mockNavigate = vi.fn()

vi.mock('react-router-dom', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react-router-dom')>()
  return { ...actual, useNavigate: () => mockNavigate }
})

describe('TeacherRoomMonitorTable', () => {
  afterEach(() => {
    cleanup()
    mockNavigate.mockReset()
  })

  const sampleRows: UnifiedMonitorRow[] = [
    {
      userId: 1,
      username: 'sv01',
      displayName: 'An Nguyen',
      email: 'an@hust.edu.vn',
      attemptId: 99,
      status: 'SUBMITTED',
      connectionStatus: 'ONLINE',
      lastSeenAt: null,
      answeredCount: 10,
      totalQuestions: 10,
      correctCount: 8,
      wrongCount: 2,
      score10: 8.5,
      correctPercent: 80,
      tabSwitchCount: 1,
      submittedAt: '2026-12-22T07:05:00Z',
      hasResultDetail: true,
    },
    {
      userId: 2,
      username: 'sv02',
      displayName: 'Binh Tran',
      email: 'binh@hust.edu.vn',
      attemptId: 100,
      status: 'ABANDONED',
      connectionStatus: '',
      lastSeenAt: null,
      answeredCount: 0,
      totalQuestions: 10,
      correctCount: 0,
      wrongCount: 0,
      score10: 0,
      correctPercent: 0,
      tabSwitchCount: 0,
      submittedAt: null,
      hasResultDetail: true,
    },
    {
      userId: 3,
      username: 'sv03',
      displayName: 'Cuong Le',
      email: '',
      attemptId: null,
      status: 'SUBMITTED',
      connectionStatus: 'ONLINE',
      lastSeenAt: null,
      answeredCount: 10,
      totalQuestions: 10,
      correctCount: 0,
      wrongCount: 0,
      score10: 7.5,
      correctPercent: 0,
      tabSwitchCount: 0,
      submittedAt: null,
      hasResultDetail: false,
    },
    {
      userId: 4,
      username: 'sv04',
      displayName: 'Dung Pham',
      email: '',
      attemptId: null,
      status: 'NOT_STARTED',
      connectionStatus: '',
      lastSeenAt: null,
      answeredCount: 0,
      totalQuestions: 10,
      correctCount: 0,
      wrongCount: 0,
      score10: 0,
      correctPercent: 0,
      tabSwitchCount: 0,
      submittedAt: null,
      hasResultDetail: false,
    },
  ]

  it('enforces ABANDONED non-clickability, SUBMITTED link, desync fallback, NOT_STARTED label, and filter ARIA', () => {
    render(
      <MemoryRouter>
        <TeacherRoomMonitorTable
          roomId={42}
          rows={sampleRows}
          totalCount={sampleRows.length}
          statusFilter="all"
          onStatusFilterChange={vi.fn()}
          query=""
          onQueryChange={vi.fn()}
        />
      </MemoryRouter>
    )

    // 1. Filter bar uses role="group" with aria-pressed instead of incomplete tablist
    const filterGroup = screen.getByRole('group', { name: 'Lọc theo trạng thái làm bài' })
    expect(filterGroup).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Tất cả' }).getAttribute('aria-pressed')).toBe('true')
    expect(screen.getByRole('button', { name: 'Đã nộp bài' }).getAttribute('aria-pressed')).toBe('false')

    // 2. Only SUBMITTED with hasResultDetail + attemptId > 0 renders "Xem bài làm" link
    const detailLinks = screen.getAllByRole('link', { name: 'Xem bài làm' })
    expect(detailLinks).toHaveLength(1)
    expect(detailLinks[0].getAttribute('href')).toBe('/teacher/rooms/42/monitor/99')
    expect(screen.getByText('8/10 đúng')).toBeTruthy()

    // 3. ABANDONED (even with attemptId=100) shows "Không tham gia" and clicking row does NOT navigate
    expect(screen.getByText('Không tham gia')).toBeTruthy()
    fireEvent.click(screen.getByText('Binh Tran'))
    expect(mockNavigate).not.toHaveBeenCalled()

    // 4. SUBMITTED without result detail shows "Đang đồng bộ", never "0/10 đúng"
    expect(screen.getByText('Đang đồng bộ')).toBeTruthy()
    expect(screen.queryByText('0/10 đúng')).toBeNull()

    // 5. NOT_STARTED shows "Chưa vào thi" (not "Trong phòng chờ")
    expect(screen.getAllByText('Chưa vào thi').length).toBeGreaterThanOrEqual(1)
    expect(screen.queryByText('Trong phòng chờ')).toBeNull()
  })
})
