// @vitest-environment jsdom
import type { RefObject } from 'react'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ExamRunner } from './ExamRunner'
import { useAuthStore, useExamStore } from '@/store'
import { readStudentExamLogLines } from '@/utils/student-exam-log'
import type { AttemptResultResponse } from '@/types'

const mockNavigate = vi.fn()
const mockSubmitAnswerMutate = vi.fn()
const mockSubmitExamMutateAsync = vi.fn()
const mockToastSuccess = vi.fn()
const mockToastWarning = vi.fn()
const mockToastError = vi.fn()

vi.mock('react-router-dom', () => ({
  useNavigate: () => mockNavigate,
}))

let broadcastHandler: ((payload: unknown) => void) | null = null

vi.mock('@/api', () => ({
  attemptService: {
    submitAnswer: vi.fn().mockResolvedValue({}),
    toggleFlag: vi.fn().mockResolvedValue({ isFlagged: true }),
    submitExam: vi.fn().mockResolvedValue({ attemptId: 99 }),
    getResult: vi.fn().mockResolvedValue({ attemptId: 99, status: 'IN_PROGRESS' }),
    reportTabSwitch: vi.fn().mockResolvedValue({ logged: true }),
  },
  gatewayClient: {
    onBroadcast: (cb: (payload: unknown) => void) => {
      broadcastHandler = cb
      return () => {
        if (broadcastHandler === cb) broadcastHandler = null
      }
    },
  },
  useSubmitAnswerMutation: () => ({
    mutate: mockSubmitAnswerMutate,
  }),
  useSubmitExamMutation: () => ({
    mutateAsync: mockSubmitExamMutateAsync,
  }),
}))

vi.mock('@/utils/toast', () => ({
  toast: {
    success: (...args: unknown[]) => mockToastSuccess(...args),
    warning: (...args: unknown[]) => mockToastWarning(...args),
    error: (...args: unknown[]) => mockToastError(...args),
  },
}))

const SAMPLE_ATTEMPT: AttemptResultResponse = {
  attemptId: 99,
  userId: 5,
  username: 'sv01',
  displayName: 'Sinh viên 01',
  roomId: 12,
  roomName: 'Kiểm tra giữa kỳ',
  mode: 'EXAM',
  status: 'IN_PROGRESS',
  startedAt: '2026-12-22T06:00:00Z',
  deadlineAt: '2099-12-22T06:30:00Z',
  serverNow: '2026-12-22T06:00:00Z',
  durationSeconds: 1800,
  remainingSeconds: 1800,
  totalQuestions: 2,
  answeredCount: 0,
  correctCount: 0,
  wrongCount: 0,
  unansweredCount: 2,
  score10: 0,
  correctPercent: 0,
  answers: [
    { questionId: 10, position: 1 },
    { questionId: 20, position: 2 },
  ],
  questions: [
    {
      id: 10,
      topic: 'TCP',
      difficulty: 'EASY',
      questionType: 'SINGLE_CHOICE',
      content: 'Câu hỏi 1',
      status: 'ACTIVE',
      position: 1,
      options: [
        { id: 101, content: 'Đáp án A1', position: 1 },
        { id: 102, content: 'Đáp án B1', position: 2 },
      ],
    },
    {
      id: 20,
      topic: 'UDP',
      difficulty: 'EASY',
      questionType: 'SINGLE_CHOICE',
      content: 'Câu hỏi 2',
      status: 'ACTIVE',
      position: 2,
      options: [
        { id: 201, content: 'Đáp án A2', position: 1 },
        { id: 202, content: 'Đáp án B2', position: 2 },
      ],
    },
  ],
}

function renderRunner(forceEnded = false, opts?: { preHydrated?: boolean; unlimitedTime?: boolean }) {
  const hydratedRef: RefObject<number | null> = { current: opts?.preHydrated ? SAMPLE_ATTEMPT.attemptId : null }
  const autoSubmittedRef: RefObject<boolean> = { current: false }
  return render(
    <ExamRunner
      attemptId={99}
      attemptData={SAMPLE_ATTEMPT}
      isLoading={false}
      roomId={12}
      fallbackDurationSeconds={1800}
      unlimitedTime={opts?.unlimitedTime}
      title="Kiểm tra giữa kỳ"
      badgeLabel="Thi chính thức"
      badgeTone="accent"
      loadingMessage="Đang tải..."
      backTo="/student/dashboard"
      backLabel="Quay lại"
      resultUrlForAttempt={(id) => `/student/rooms/12/summary?attemptId=${id}`}
      confirmTitle="Nộp bài thi?"
      confirmLabel="Xác nhận nộp bài"
      autoSubmitMessage="Hết giờ"
      manualSubmitSuccessMessage="Nộp bài thành công"
      forceEnded={forceEnded}
      hydratedRef={hydratedRef}
      autoSubmittedRef={autoSubmittedRef}
    />
  )
}

describe('ExamRunner per-question submit & autoSubmit contract', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    useExamStore.getState().clearSession()
    mockSubmitAnswerMutate.mockImplementation(
      (_vars: unknown, opts?: { onSuccess?: () => void; onSettled?: () => void }) => {
        opts?.onSuccess?.()
        opts?.onSettled?.()
      }
    )
    mockSubmitExamMutateAsync.mockResolvedValue({ attemptId: 99, status: 'SUBMITTED' })
  })

  afterEach(() => {
    cleanup()
  })

  it('only sends explicitly submitted questions and passes autoSubmit: false on manual submit', async () => {
    renderRunner(false)

    // Chọn đáp án câu 1 và bấm Submit câu 1
    fireEvent.click(screen.getByLabelText('Đáp án A1'))
    const submitButtons = screen.getAllByRole('button', { name: 'Submit' })
    fireEvent.click(submitButtons[0])

    expect(mockSubmitAnswerMutate).toHaveBeenCalledTimes(1)
    expect(mockSubmitAnswerMutate).toHaveBeenCalledWith(
      { attemptId: 99, payload: { questionId: 10, selectedOptionId: 101 } },
      expect.any(Object)
    )
    expect(screen.queryByText('Đã gửi')).toBeNull()

    // Chọn nháp câu 2 nhưng KHÔNG bấm Submit
    fireEvent.click(screen.getByLabelText('Đáp án A2'))
    expect(mockSubmitAnswerMutate).toHaveBeenCalledTimes(1)

    // Bấm nộp bài và xác nhận
    fireEvent.click(screen.getByRole('button', { name: 'Nộp bài' }))
    fireEvent.click(screen.getByRole('button', { name: 'Xác nhận nộp bài' }))

    await waitFor(() => {
      expect(mockSubmitExamMutateAsync).toHaveBeenCalledWith({ attemptId: 99, autoSubmit: false })
    })
    // Không bao giờ tự gửi câu nháp câu 2 khi nộp bài
    expect(mockSubmitAnswerMutate).toHaveBeenCalledTimes(1)
  })

  it('allows changing an already-submitted question and re-submitting it', () => {
    renderRunner(false)

    fireEvent.click(screen.getByLabelText('Đáp án A1'))
    const submitButtons = screen.getAllByRole('button', { name: 'Submit' })
    fireEvent.click(submitButtons[0])

    fireEvent.click(screen.getByLabelText('Đáp án B1'))
    fireEvent.click(submitButtons[0])

    expect(mockSubmitAnswerMutate).toHaveBeenCalledTimes(2)
    expect(mockSubmitAnswerMutate).toHaveBeenLastCalledWith(
      { attemptId: 99, payload: { questionId: 10, selectedOptionId: 102 } },
      expect.any(Object)
    )
  })

  it('passes autoSubmit: true on forceEnded timeout without sending unsubmitted drafts', async () => {
    mockSubmitExamMutateAsync.mockResolvedValue({ attemptId: 99, status: 'AUTO_SUBMITTED' })
    renderRunner(true)

    await waitFor(() => {
      expect(mockSubmitExamMutateAsync).toHaveBeenCalledWith({ attemptId: 99, autoSubmit: true })
    })
    expect(mockSubmitAnswerMutate).not.toHaveBeenCalled()
  })

  it('writes [SESSION_START] even when parent pre-hydrated hydratedRef and in PRACTICE unlimitedTime mode', () => {
    localStorage.clear()
    useAuthStore.setState({
      user: { userId: '5', username: 'sv01', email: 'sv01@mooc.local', fullName: 'Sinh viên 01', roles: ['student'] },
      isAuthenticated: true,
      hasHydrated: true,
    })

    renderRunner(false, { preHydrated: true, unlimitedTime: true })

    const lines = readStudentExamLogLines('sv01', 12, 99, SAMPLE_ATTEMPT.startedAt)
    expect(lines).toHaveLength(1)
    expect(lines[0]).toContain('[SESSION_START] sv01 | CLIENT | roomId=12 attemptId=99')
  })

  it('logs NETWORK_DISCONNECTED and NETWORK_RECONNECTED on gateway connection pushes', () => {
    localStorage.clear()
    useAuthStore.setState({
      user: { userId: '5', username: 'sv01', email: 'sv01@mooc.local', fullName: 'Sinh viên 01', roles: ['student'] },
      isAuthenticated: true,
      hasHydrated: true,
    })

    renderRunner(false)
    broadcastHandler?.({ eventType: 'SERVER_DISCONNECTED', message: 'Mất TCP' })
    broadcastHandler?.({ eventType: 'SERVER_RECONNECTED' })

    const lines = readStudentExamLogLines('sv01', 12, 99, SAMPLE_ATTEMPT.startedAt)
    expect(lines.some((l) => l.includes('[NETWORK_DISCONNECTED]') && l.includes('Mất TCP'))).toBe(true)
    expect(lines.some((l) => l.includes('[NETWORK_RECONNECTED]'))).toBe(true)
  })
})
