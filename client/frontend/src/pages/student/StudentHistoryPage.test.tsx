import React from 'react'
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import type { AttemptHistoryItem } from '@/types'
import {
  ALL_SUBJECTS_VALUE,
  attemptStatusLabel,
  buildChronologicalChartData,
  buildSubjectAverageChartData,
  computeHistorySummary,
  extractAvailableSubjects,
  filterAttemptsBySubject,
} from './student-history.utils'
import StudentHistoryPage from './StudentHistoryPage'

const mockUseMyAttemptsQuery = vi.fn()

vi.mock('@/hooks/queries', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/hooks/queries')>()
  return {
    ...actual,
    useMyAttemptsQuery: () => mockUseMyAttemptsQuery(),
  }
})

vi.mock('recharts', async (importOriginal) => {
  const actual = await importOriginal<typeof import('recharts')>()
  return {
    ...actual,
    ResponsiveContainer: ({ children }: { children?: React.ReactNode }) => {
      if (React.isValidElement(children)) {
        return React.cloneElement(
          children as React.ReactElement<{ width?: number; height?: number }>,
          { width: 640, height: 280 }
        )
      }
      return children ?? null
    },
  }
})

const SAMPLE_ATTEMPTS: AttemptHistoryItem[] = [
  {
    attemptId: 1,
    roomId: 6,
    roomCode: 'FINAL-2026',
    roomName: 'Thi Kết Thúc Học Phần Tổng Hợp (IT4062)',
    subject: 'Tổng hợp nhiều môn',
    topics: ['Lập trình Mạng (IT4062)', 'Hệ Quản trị Cơ sở Dữ liệu'],
    mode: 'EXAM',
    status: 'SUBMITTED',
    totalQuestions: 10,
    answeredCount: 10,
    correctCount: 9,
    wrongCount: 1,
    score10: 9.0,
    correctPercent: 90,
    startedAt: '2026-12-08T08:00:00Z',
    submittedAt: '2026-12-08T08:28:00Z',
    topicBreakdowns: [
      {
        topic: 'Lập trình Mạng (IT4062)',
        totalQuestions: 5,
        correctCount: 5,
        score10: 10.0,
        correctPercent: 100,
      },
      {
        topic: 'Hệ Quản trị Cơ sở Dữ liệu',
        totalQuestions: 5,
        correctCount: 4,
        score10: 8.0,
        correctPercent: 80,
      },
    ],
  },
  {
    attemptId: 9,
    roomId: 7,
    roomCode: 'NET-END01',
    roomName: 'Kiểm Tra Định Kỳ Lập Trình Mạng - Kíp 1',
    subject: 'Lập trình Mạng (IT4062)',
    topics: ['Lập trình Mạng (IT4062)'],
    mode: 'EXAM',
    status: 'SUBMITTED',
    totalQuestions: 9,
    answeredCount: 9,
    correctCount: 8,
    wrongCount: 1,
    score10: 8.89,
    correctPercent: 88.9,
    startedAt: '2026-12-07T09:00:00Z',
    submittedAt: '2026-12-07T09:18:00Z',
    topicBreakdowns: [
      {
        topic: 'Lập trình Mạng (IT4062)',
        totalQuestions: 9,
        correctCount: 8,
        score10: 8.89,
        correctPercent: 88.9,
      },
    ],
  },
  {
    attemptId: 16,
    roomId: null,
    roomCode: null,
    roomName: 'Luyện tập tự do (An toàn Thông tin & Bảo mật Mạng)',
    subject: 'An toàn Thông tin & Bảo mật Mạng',
    topics: ['An toàn Thông tin & Bảo mật Mạng'],
    mode: 'PRACTICE',
    status: 'SUBMITTED',
    totalQuestions: 8,
    answeredCount: 8,
    correctCount: 8,
    wrongCount: 0,
    score10: 10.0,
    correctPercent: 100,
    startedAt: '2026-12-09T10:00:00Z',
    submittedAt: '2026-12-09T10:05:00Z',
    topicBreakdowns: [
      {
        topic: 'An toàn Thông tin & Bảo mật Mạng',
        totalQuestions: 8,
        correctCount: 8,
        score10: 10.0,
        correctPercent: 100,
      },
    ],
  },
]

beforeAll(() => {
  if (typeof globalThis.ResizeObserver === 'undefined') {
    globalThis.ResizeObserver = class {
      observe() {}
      unobserve() {}
      disconnect() {}
    }
  }
  if (!Element.prototype.hasPointerCapture) {
    Element.prototype.hasPointerCapture = () => false
  }
  if (!Element.prototype.scrollIntoView) {
    Element.prototype.scrollIntoView = () => {}
  }
})

describe('student-history.utils', () => {
  it('extracts sorted unique subject names without generic placeholders', () => {
    expect(extractAvailableSubjects(SAMPLE_ATTEMPTS)).toEqual([
      'An toàn Thông tin & Bảo mật Mạng',
      'Hệ Quản trị Cơ sở Dữ liệu',
      'Lập trình Mạng (IT4062)',
    ])
  })

  it('computes partial subject breakdown scores when filtering multi-subject exams', () => {
    const filtered = filterAttemptsBySubject(SAMPLE_ATTEMPTS, 'Lập trình Mạng (IT4062)')
    expect(filtered).toHaveLength(2)
    expect(filtered[0].isPartialSubjectScore).toBe(true)
    expect(filtered[0].effectiveScore10).toBe(10.0)
    expect(filtered[0].effectiveCorrectCount).toBe(5)
    expect(filtered[0].effectiveTotalQuestions).toBe(5)
    expect(filtered[1].isPartialSubjectScore).toBe(false)
    expect(filtered[1].effectiveScore10).toBe(8.89)
  })

  it('builds chronological chart points sorted oldest to newest and excludes IN_PROGRESS', () => {
    const withInProgress: AttemptHistoryItem[] = [
      ...SAMPLE_ATTEMPTS,
      {
        ...SAMPLE_ATTEMPTS[2],
        attemptId: 99,
        status: 'IN_PROGRESS',
        submittedAt: null,
      },
    ]
    const rows = filterAttemptsBySubject(withInProgress, ALL_SUBJECTS_VALUE)
    const points = buildChronologicalChartData(rows)

    expect(points).toHaveLength(3)
    expect(points.map((p) => p.score10)).toEqual([8.89, 9, 10])
    expect(points[2].modeLabel).toBe('Luyện tập')
  })

  it('aggregates per-subject average scores and accuracy cleanly', () => {
    const subjectAverages = buildSubjectAverageChartData(SAMPLE_ATTEMPTS)
    const networkStats = subjectAverages.find((item) => item.subject === 'Lập trình Mạng (IT4062)')
    expect(networkStats).toBeDefined()
    expect(networkStats?.averageScore10).toBe(9.45)
    expect(networkStats?.attemptCount).toBe(2)
    expect(networkStats?.totalQuestions).toBe(14)
  })

  it('computes KPI summary and Vietnamese status labels', () => {
    const rows = filterAttemptsBySubject(SAMPLE_ATTEMPTS, ALL_SUBJECTS_VALUE)
    const summary = computeHistorySummary(rows)
    expect(summary).toEqual({
      totalCount: 3,
      examCount: 2,
      practiceCount: 1,
      averageScore10: 9.3,
      highestScore10: 10,
      averageAccuracy: 92.6,
    })
    expect(attemptStatusLabel('SUBMITTED')).toBe('Đã nộp')
    expect(attemptStatusLabel('AUTO_SUBMITTED')).toBe('Tự động nộp')
  })
})

describe('StudentHistoryPage', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockUseMyAttemptsQuery.mockReturnValue({
      data: SAMPLE_ATTEMPTS,
      isLoading: false,
      isError: false,
      refetch: vi.fn(),
    })
  })

  it('renders KPI stats, both real Recharts SVG charts, and exam score history rows', () => {
    render(
      <MemoryRouter>
        <StudentHistoryPage />
      </MemoryRouter>
    )

    expect(screen.getByRole('heading', { name: /lịch sử & biểu đồ kết quả thi/i })).toBeInTheDocument()
    expect(screen.getByText('Số bài đã làm')).toBeInTheDocument()
    expect(screen.getByText('9.30 / 10')).toBeInTheDocument()
    expect(screen.getAllByText('10.00 / 10').length).toBeGreaterThanOrEqual(1)

    expect(screen.getByRole('heading', { name: /biểu đồ tiến trình điểm số/i })).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: /điểm trung bình theo từng môn/i })).toBeInTheDocument()
    expect(screen.getByTestId('score-timeline-chart').querySelector('svg')).not.toBeNull()
    expect(screen.getByTestId('subject-average-chart').querySelector('svg')).not.toBeNull()

    expect(screen.getByText('FINAL-2026')).toBeInTheDocument()
    expect(screen.getByText('NET-END01')).toBeInTheDocument()
    expect(screen.getByText('9.00 / 10')).toBeInTheDocument()
    expect(screen.getByText('8.89 / 10')).toBeInTheDocument()
    expect(screen.getAllByText('10.00 / 10')).toHaveLength(2)

    const reviewLinks = screen.getAllByRole('link', { name: /xem lại/i })
    expect(reviewLinks).toHaveLength(3)
    expect(reviewLinks[0]).toHaveAttribute('href', '/student/rooms/FINAL-2026/summary?attemptId=1')
    expect(reviewLinks[2]).toHaveAttribute('href', '/student/practice/result?attemptId=16')
  })

  it('filters history table, KPI average, and chart subtitle when selecting a subject', () => {
    render(
      <MemoryRouter>
        <StudentHistoryPage />
      </MemoryRouter>
    )

    const combobox = screen.getByRole('combobox', { name: 'Chọn môn học' })
    fireEvent.click(combobox)
    const option = screen.getByRole('option', { name: 'Lập trình Mạng (IT4062)' })
    fireEvent.click(option)

    expect(screen.getByText(/lịch sử bài thi & kết quả điểm \(2\)/i)).toBeInTheDocument()
    expect(screen.getByText(/xu hướng điểm môn: lập trình mạng \(it4062\)/i)).toBeInTheDocument()
    expect(screen.getByText(/điểm phần môn trong đề tổng hợp \(9\.00\/10 toàn bài\)/i)).toBeInTheDocument()
    expect(screen.queryByText(/luyện tập tự do \(an toàn thông tin/i)).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: /xem tất cả môn/i }))
    expect(screen.getByText(/lịch sử bài thi & kết quả điểm \(3\)/i)).toBeInTheDocument()
  })

  it('renders empty state with practice link when student has no attempts', () => {
    mockUseMyAttemptsQuery.mockReturnValue({
      data: [],
      isLoading: false,
      isError: false,
      refetch: vi.fn(),
    })

    render(
      <MemoryRouter>
        <StudentHistoryPage />
      </MemoryRouter>
    )

    expect(screen.getByText(/chưa có lịch sử làm bài/i)).toBeInTheDocument()
    expect(screen.getByRole('link', { name: /luyện tập ngay/i })).toHaveAttribute(
      'href',
      '/student/practice'
    )
    expect(screen.queryByTestId('score-timeline-chart')).not.toBeInTheDocument()
  })
})
