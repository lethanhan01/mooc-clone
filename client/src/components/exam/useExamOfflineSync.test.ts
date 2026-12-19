// @vitest-environment jsdom
import { renderHook, act } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { isOfflineConnectError, useExamOfflineSync } from './useExamOfflineSync'
import { useExamStore } from '@/store'

const mockNavigate = vi.fn()
const mockSubmitAnswer = vi.fn()
const mockToggleFlag = vi.fn()
const mockSubmitExam = vi.fn()
const mockGetResult = vi.fn()
const mockToastSuccess = vi.fn()
let broadcastListener: ((raw: unknown) => void) | null = null
const mockUnsubscribe = vi.fn(() => {
  broadcastListener = null
})

vi.mock('react-router-dom', () => ({
  useNavigate: () => mockNavigate,
}))

vi.mock('@/api', () => ({
  attemptService: {
    submitAnswer: (...args: unknown[]) => mockSubmitAnswer(...args),
    toggleFlag: (...args: unknown[]) => mockToggleFlag(...args),
    submitExam: (...args: unknown[]) => mockSubmitExam(...args),
    getResult: (...args: unknown[]) => mockGetResult(...args),
  },
  gatewayClient: {
    onBroadcast: (cb: (raw: unknown) => void) => {
      broadcastListener = cb
      return mockUnsubscribe
    },
  },
}))

vi.mock('@/utils/toast', () => ({
  toast: {
    success: (...args: unknown[]) => mockToastSuccess(...args),
  },
}))

describe('isOfflineConnectError', () => {
  it('detects Error and string messages indicating offline/network/timeout errors', () => {
    expect(isOfflineConnectError(new Error('Mất kết nối máy chủ'))).toBe(true)
    expect(isOfflineConnectError(new Error('Request TIMEOUT'))).toBe(true)
    expect(isOfflineConnectError('Network unreachable')).toBe(true)
  })

  it('returns false for non-offline errors and arbitrary objects without default object stringification', () => {
    expect(isOfflineConnectError(new Error('Câu hỏi không hợp lệ'))).toBe(false)
    expect(isOfflineConnectError({ code: 'NETWORK' })).toBe(false)
    expect(isOfflineConnectError(null)).toBe(false)
    expect(isOfflineConnectError(undefined)).toBe(false)
    expect(isOfflineConnectError(408)).toBe(false)
  })
})

describe('useExamOfflineSync', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    broadcastListener = null
    useExamStore.getState().clearSession()
    useExamStore.getState().startSession({
      attemptId: 42,
      roomId: 7,
      durationSeconds: 1800,
    })
  })

  it('flushes queued answers, flags, and pending submit in order', async () => {
    const onAnswerSynced = vi.fn()
    mockSubmitAnswer.mockResolvedValue({})
    mockToggleFlag.mockResolvedValue({})
    mockSubmitExam.mockResolvedValue({ attemptId: 42 })

    useExamStore.getState().queuePendingAnswer({ questionId: 101, selectedOptionId: 1 })
    useExamStore.getState().queuePendingFlag(101, true)
    useExamStore.getState().setPendingSubmit(42)

    const { unmount } = renderHook(() =>
      useExamOfflineSync({
        attemptId: 42,
        resultUrlForAttempt: (id) => `/result/${id}`,
        onAnswerSynced,
      })
    )

    await act(async () => {
      await Promise.resolve()
    })

    expect(mockSubmitAnswer).toHaveBeenCalledWith(42, { questionId: 101, selectedOptionId: 1 })
    expect(mockToggleFlag).toHaveBeenCalledWith(42, 101, true)
    expect(mockSubmitExam).toHaveBeenCalledWith(42)
    expect(onAnswerSynced).toHaveBeenCalledWith(101)
    expect(useExamStore.getState().pendingSyncAnswers).toEqual({})
    expect(useExamStore.getState().pendingSyncFlags).toEqual({})
    expect(useExamStore.getState().pendingSubmitAttemptId).toBeNull()
    expect(mockNavigate).toHaveBeenCalledWith('/result/42')
    expect(mockToastSuccess).toHaveBeenCalledTimes(1)

    unmount()
    expect(mockUnsubscribe).toHaveBeenCalledTimes(1)
  })

  it('aborts sync and keeps pending queue when offline error occurs', async () => {
    mockSubmitAnswer.mockRejectedValue(new Error('Mất kết nối server'))
    useExamStore.getState().queuePendingAnswer({ questionId: 202, selectedOptionId: 3 })

    const { result } = renderHook(() =>
      useExamOfflineSync({
        attemptId: 42,
        resultUrlForAttempt: (id) => `/result/${id}`,
      })
    )

    let synced = true
    await act(async () => {
      synced = await result.current.flushPendingSync(42, true)
    })

    expect(synced).toBe(false)
    expect(useExamStore.getState().pendingSyncAnswers[202]).toEqual({ questionId: 202, selectedOptionId: 3 })
    expect(mockToastSuccess).not.toHaveBeenCalled()
  })

  it('redirects to result page if non-offline error reveals attempt is already submitted', async () => {
    mockSubmitAnswer.mockRejectedValue(new Error('Attempt already closed'))
    mockGetResult.mockResolvedValue({ attemptId: 42, status: 'SUBMITTED' })
    useExamStore.getState().queuePendingAnswer({ questionId: 303, selectedOptionId: 2 })
    useExamStore.getState().setPendingSubmit(42)

    renderHook(() =>
      useExamOfflineSync({
        attemptId: 42,
        resultUrlForAttempt: (id) => `/result/${id}`,
      })
    )

    await act(async () => {
      await Promise.resolve()
    })

    expect(mockGetResult).toHaveBeenCalledWith(42)
    expect(useExamStore.getState().pendingSubmitAttemptId).toBeNull()
    expect(mockNavigate).toHaveBeenCalledWith('/result/42', { replace: true })
  })

  it('flushes with notification when SERVER_RECONNECTED broadcast arrives', async () => {
    mockSubmitAnswer.mockResolvedValue({})

    renderHook(() =>
      useExamOfflineSync({
        attemptId: 42,
        resultUrlForAttempt: (id) => `/result/${id}`,
      })
    )

    await act(async () => {
      await Promise.resolve()
    })

    useExamStore.getState().queuePendingAnswer({ questionId: 404, selectedOptionId: 5 })

    await act(async () => {
      broadcastListener?.({ eventType: 'SERVER_RECONNECTED' })
      await Promise.resolve()
    })

    expect(mockSubmitAnswer).toHaveBeenCalledWith(42, { questionId: 404, selectedOptionId: 5 })
    expect(mockToastSuccess).toHaveBeenCalledWith('Đã kết nối lại — đáp án lưu trên máy đã được đồng bộ lên server')
  })
})
