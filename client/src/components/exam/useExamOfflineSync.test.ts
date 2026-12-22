// @vitest-environment jsdom
/**
 * @file useExamOfflineSync.test.ts
 * @description Bộ kiểm thử đơn vị (Vitest + Testing Library `renderHook`) cho module `useExamOfflineSync`.
 *
 * Chiến lược cô lập phụ thuộc (mocking):
 * - Mock `react-router-dom` (`useNavigate`) để kiểm tra lệnh điều hướng mà không cần dựng Router thật.
 * - Mock `@/api` gồm `attemptService` (`submitAnswer`, `toggleFlag`, `submitExam`, `getResult`) và
 *   `gatewayClient.onBroadcast` (lưu callback vào `broadcastListener` để giả lập sự kiện từ server/native).
 * - Mock `@/utils/toast` để xác minh thông báo hiển thị đúng nội dung và đúng số lần.
 * - Sử dụng `useExamStore` THẬT (được reset ở `beforeEach`) để kiểm chứng thay đổi thực tế trong hàng đợi Zustand.
 */
import { renderHook, act, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { isOfflineConnectError, useExamOfflineSync } from './useExamOfflineSync'
import { useAuthStore, useExamStore } from '@/store'
import { readStudentExamLogLines } from '@/utils/student-exam-log'

// Tập hàm giả (spy/mock) và biến giữ listener broadcast hiện tại để chủ động phát sự kiện trong test
const mockNavigate = vi.fn()
const mockSubmitAnswer = vi.fn()
const mockToggleFlag = vi.fn()
const mockSubmitExam = vi.fn()
const mockGetResult = vi.fn()
const mockReportTabSwitch = vi.fn()
const mockToastSuccess = vi.fn()
let broadcastListener: ((raw: unknown) => void) | null = null
const mockUnsubscribe = vi.fn(() => {
  broadcastListener = null
})

// Giả lập điều hướng React Router
vi.mock('react-router-dom', () => ({
  useNavigate: () => mockNavigate,
}))

// Giả lập tầng API gọi server và kênh broadcast push từ Electron/native client
vi.mock('@/api', () => ({
  attemptService: {
    submitAnswer: (...args: unknown[]) => mockSubmitAnswer(...args),
    toggleFlag: (...args: unknown[]) => mockToggleFlag(...args),
    submitExam: (...args: unknown[]) => mockSubmitExam(...args),
    getResult: (...args: unknown[]) => mockGetResult(...args),
    reportTabSwitch: (...args: unknown[]) => mockReportTabSwitch(...args),
  },
  gatewayClient: {
    onBroadcast: (cb: (raw: unknown) => void) => {
      broadcastListener = cb
      return mockUnsubscribe
    },
  },
}))

// Giả lập toast để khẳng định số lần và nội dung thông báo thành công
vi.mock('@/utils/toast', () => ({
  toast: {
    success: (...args: unknown[]) => mockToastSuccess(...args),
  },
}))

/**
 * Nhóm test kiểm tra hàm phân loại lỗi kết nối `isOfflineConnectError`.
 */
describe('isOfflineConnectError', () => {
  /**
   * Kịch bản 1: Xác minh hàm nhận diện đúng cả `Error` lẫn `string` chứa từ khóa
   * `'kết nối'`, `'timeout'`, `'network'` (không phân biệt hoa/thường).
   */
  it('detects Error and string messages indicating offline/network/timeout errors', () => {
    expect(isOfflineConnectError(new Error('Mất kết nối máy chủ'))).toBe(true)
    expect(isOfflineConnectError(new Error('Request TIMEOUT'))).toBe(true)
    expect(isOfflineConnectError('Network unreachable')).toBe(true)
  })

  /**
   * Kịch bản 2: Xác minh hàm trả `false` cho lỗi nghiệp vụ, object tùy ý, `null`, `undefined`,
   * hoặc số nguyên (chống lỗi ép kiểu `String(obj)` gây nhận diện sai).
   */
  it('returns false for non-offline errors and arbitrary objects without default object stringification', () => {
    expect(isOfflineConnectError(new Error('Câu hỏi không hợp lệ'))).toBe(false)
    expect(isOfflineConnectError({ code: 'NETWORK' })).toBe(false)
    expect(isOfflineConnectError(null)).toBe(false)
    expect(isOfflineConnectError(undefined)).toBe(false)
    expect(isOfflineConnectError(408)).toBe(false)
  })
})

/**
 * Nhóm test kiểm tra luồng đồng bộ hàng đợi offline của hook `useExamOfflineSync`.
 */
describe('useExamOfflineSync', () => {
  // Trước mỗi test: xóa lịch sử mock, hủy listener cũ và khởi tạo lại phiên thi mẫu attemptId=42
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

  /**
   * Kịch bản 1 (Happy path): Hàng đợi có đủ cả 3 loại dữ liệu — đáp án (q=101), cờ (q=101),
   * và lệnh nộp treo (attempt=42). Khi mount hook:
   * - Cả 3 API phải được gọi đúng tham số theo trình tự answers -> flags -> submitExam.
   * - Callback `onAnswerSynced(101)` được kích hoạt.
   * - Toàn bộ hàng đợi trong `useExamStore` được dọn sạch, điều hướng `/result/42`, hiện 1 toast.
   * - Khi `unmount()`, hàm hủy đăng ký broadcast (`mockUnsubscribe`) được gọi đúng 1 lần.
   */
  it('flushes queued answers, flags, and pending submit in order', async () => {
    const onAnswerSynced = vi.fn()
    mockSubmitAnswer.mockResolvedValue({})
    mockToggleFlag.mockResolvedValue({})
    mockSubmitExam.mockResolvedValue({ attemptId: 42 })

    // Nạp sẵn 3 mục tồn đọng vào hàng đợi offline trong Zustand store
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

    // Nhường một microtask để chuỗi promise async trong effect flush hoàn tất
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

    // Kiểm tra cleanup listener broadcast tránh rò rỉ bộ nhớ
    unmount()
    expect(mockUnsubscribe).toHaveBeenCalledTimes(1)
  })

  /**
   * Kịch bản 2 (Mất kết nối khi đang sync): `submitAnswer` từ chối với lỗi `'Mất kết nối server'`.
   * Kỳ vọng: `flushPendingSync` trả về `false`, đáp án câu 202 vẫn được giữ nguyên trong
   * `pendingSyncAnswers` để chống mất bài, và không bắn toast thành công.
   */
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

  /**
   * Kịch bản 3 (Xung đột trạng thái — bài đã nộp sẵn trên server): `submitAnswer` báo lỗi nghiệp vụ
   * (`'Attempt already closed'`), sau đó hook gọi `getResult(42)` và nhận `status: 'SUBMITTED'`.
   * Kỳ vọng: xóa cờ `pendingSubmitAttemptId` và `navigate('/result/42', { replace: true })`.
   */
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

  /**
   * Kịch bản 4 (Tự đồng bộ khi có mạng lại qua broadcast): Hook mount khi hàng đợi đang trống,
   * sau đó có câu 404 bị xếp hàng và `gatewayClient` phát sự kiện `SERVER_RECONNECTED`.
   * Kỳ vọng: hook tự gửi câu 404 lên server và hiện đúng thông báo toast đã đồng bộ đáp án.
   */
  it('flushes with notification when SERVER_RECONNECTED broadcast arrives', async () => {
    mockSubmitAnswer.mockResolvedValue({})

    renderHook(() =>
      useExamOfflineSync({
        attemptId: 42,
        resultUrlForAttempt: (id) => `/result/${id}`,
      })
    )

    // Chờ lần flush âm thầm ban đầu khi mount hoàn tất (lúc này hàng đợi còn rỗng)
    await act(async () => {
      await Promise.resolve()
    })

    // Giả lập học sinh vừa bấm Submit câu 404 trong lúc mất mạng
    useExamStore.getState().queuePendingAnswer({ questionId: 404, selectedOptionId: 5 })

    // Giả lập kênh broadcast báo server đã kết nối lại
    await act(async () => {
      broadcastListener?.({ eventType: 'SERVER_RECONNECTED' })
      await Promise.resolve()
    })

    expect(mockSubmitAnswer).toHaveBeenCalledWith(42, { questionId: 404, selectedOptionId: 5 })
    expect(mockToastSuccess).toHaveBeenCalledWith('Đã kết nối lại — đáp án lưu trên máy đã được đồng bộ lên server')
  })

  it('retains pendingEvents on offline error and flushes them with eventId on reconnect', async () => {
    mockReportTabSwitch.mockRejectedValueOnce(new Error('Mất kết nối server'))
    useExamStore.getState().queuePendingEvent({ eventId: 'ts-42-evt1', attemptId: 42, action: 'tab-switch' })

    const { result } = renderHook(() =>
      useExamOfflineSync({
        attemptId: 42,
        resultUrlForAttempt: (id) => `/result/${id}`,
      })
    )

    let ok = true
    await act(async () => {
      ok = await result.current.flushPendingSync(42, false)
    })

    expect(ok).toBe(false)
    expect(useExamStore.getState().pendingEvents).toHaveLength(1)

    mockReportTabSwitch.mockResolvedValueOnce({ logged: true, duplicate: false })
    await act(async () => {
      broadcastListener?.({ eventType: 'SERVER_RECONNECTED' })
      await Promise.resolve()
    })

    expect(mockReportTabSwitch).toHaveBeenCalledWith(42, 'ts-42-evt1')
    expect(useExamStore.getState().pendingEvents).toEqual([])
  })

  it('logs NETWORK_DISCONNECTED, NETWORK_RECONNECTED, and SYNC_ANSWER_OK when enableClientLog is true', async () => {
    localStorage.clear()
    useAuthStore.setState({
      user: { userId: '10', username: 'sv01', email: 'sv01@hust.edu.vn', fullName: 'SV 01', roles: ['student'] },
      isAuthenticated: true,
      hasHydrated: true,
    })
    mockSubmitAnswer.mockResolvedValueOnce({ ok: true })

    const startedAt = '2026-12-22T08:00:00Z'
    renderHook(() =>
      useExamOfflineSync({
        attemptId: 42,
        startedAt,
        resultUrlForAttempt: (id) => `/result/${id}`,
        enableClientLog: true,
      })
    )

    act(() => {
      useExamStore.getState().queuePendingAnswer({ questionId: 12, selectedOptionId: 101 })
      broadcastListener?.({ eventType: 'SERVER_DISCONNECTED', message: 'Mất kết nối TCP' })
      broadcastListener?.({ eventType: 'SERVER_RECONNECTED' })
    })

    await waitFor(() => {
      expect(mockSubmitAnswer).toHaveBeenCalledWith(42, { questionId: 12, selectedOptionId: 101 })
    })

    const lines = readStudentExamLogLines('sv01', 0, 42, startedAt)
    expect(lines.some((l) => l.includes('] [NETWORK_DISCONNECTED] '))).toBe(true)
    expect(lines.some((l) => l.includes('] [NETWORK_RECONNECTED] '))).toBe(true)
    expect(lines.some((l) => l.includes('] [SYNC_ANSWER_OK] ') && l.includes('Q#12'))).toBe(true)
  })

  it('logs SYNC_ANSWER_FAIL and keeps pending answer when offline sync fails with network error', async () => {
    localStorage.clear()
    useAuthStore.setState({
      user: { userId: '10', username: 'sv01', email: 'sv01@hust.edu.vn', fullName: 'SV 01', roles: ['student'] },
      isAuthenticated: true,
      hasHydrated: true,
    })
    mockSubmitAnswer.mockRejectedValueOnce(new Error('Không thể kết nối đến server'))

    const startedAt = '2026-12-22T08:05:00Z'
    renderHook(() =>
      useExamOfflineSync({
        roomId: 5,
        attemptId: 42,
        startedAt,
        resultUrlForAttempt: (id) => `/result/${id}`,
        enableClientLog: true,
      })
    )

    act(() => {
      useExamStore.getState().queuePendingAnswer({ questionId: 15, selectedOptionIds: [201, 202] })
      broadcastListener?.({ eventType: 'SERVER_RECONNECTED' })
    })

    await waitFor(() => {
      expect(mockSubmitAnswer).toHaveBeenCalledTimes(1)
    })

    const lines = readStudentExamLogLines('sv01', 5, 42, startedAt)
    expect(lines.some((l) => l.includes('] [SYNC_ANSWER_FAIL] ') && l.includes('Q#15'))).toBe(true)
    expect(useExamStore.getState().pendingSyncAnswers[15]).toEqual({ questionId: 15, selectedOptionIds: [201, 202] })
  })

  it('does not write any client log when enableClientLog is explicitly false', async () => {
    localStorage.clear()
    useAuthStore.setState({
      user: { userId: '10', username: 'sv01', email: 'sv01@hust.edu.vn', fullName: 'SV 01', roles: ['student'] },
      isAuthenticated: true,
      hasHydrated: true,
    })
    mockSubmitAnswer.mockResolvedValueOnce({ ok: true })

    const startedAt = '2026-12-22T08:10:00Z'
    renderHook(() =>
      useExamOfflineSync({
        roomId: 5,
        attemptId: 42,
        startedAt,
        resultUrlForAttempt: (id) => `/result/${id}`,
        enableClientLog: false,
      })
    )

    act(() => {
      useExamStore.getState().queuePendingAnswer({ questionId: 12, selectedOptionId: 101 })
      broadcastListener?.({ eventType: 'SERVER_DISCONNECTED', message: 'Mất kết nối' })
      broadcastListener?.({ eventType: 'SERVER_RECONNECTED' })
    })

    await waitFor(() => {
      expect(mockSubmitAnswer).toHaveBeenCalledTimes(1)
    })

    expect(readStudentExamLogLines('sv01', 5, 42, startedAt)).toEqual([])
  })
})
