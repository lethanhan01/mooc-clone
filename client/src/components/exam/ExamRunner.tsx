/**
 * @file ExamRunner.tsx
 * @description Bộ điều phối trung tâm (container component) cho cả màn hình thi chính thức lẫn luyện tập.
 *
 * Luồng dữ liệu và vòng đời chính:
 * 1. Nhận `attemptData` (đề thi, đáp án cũ, hạn chót `deadlineAt`, giờ server `serverNow`) từ trang cha.
 * 2. Hydrate đúng một lần mỗi `attemptId` (kiểm soát bằng `hydratedRef`) vào `useExamStore` (Zustand).
 *    Nếu trạng thái trên server đã khác `IN_PROGRESS` thì điều hướng thẳng về trang kết quả.
 * 3. Đếm ngược theo đồng hồ máy chủ: `useExamStore` tính độ lệch `clockOffsetMs = serverNow - clientNow`
 *    và `endsAtMs`, sau đó `ExamRunner` chạy `setInterval` mỗi 1 giây gọi `decrementTimer()` để cập nhật
 *    `remainingSeconds` dựa trên mốc server thay vì chỉ trừ cơ học (chống lệch/chỉnh giờ máy trạm).
 * 4. Tự động nộp bài (`autoSubmit`): khi `forceEnded` bật hoặc `remainingSeconds === 0` (trừ chế độ
 *    `unlimitedTime`), dùng `autoSubmittedRef` bảo đảm chỉ kích hoạt đúng một lần.
 * 5. Lưu từng câu hỏi (optimistic + hàng đợi offline): khi bấm `Submit` một câu, UI lập tức đưa payload
 *    vào `pendingSyncAnswers` và cập nhật `submittedAnswers`, rồi mới gọi `submitAnswerMutation`.
 *    - Nếu thành công: xóa khỏi hàng đợi offline.
 *    - Nếu lỗi mất kết nối (`isOfflineConnectError`): giữ nguyên trong hàng đợi để `useExamOfflineSync`
 *      tự động đồng bộ khi có mạng lại.
 *    - Nếu lỗi nghiệp vụ từ server: xóa khỏi hàng đợi và hoàn tác (rollback) `submittedAnswers` về `prevSig`.
 * 6. Nộp toàn bài (`finishAttempt`): luôn thử `flushPendingSync()` trước khi gọi `submitExamMutation`.
 *    Nếu mất kết nối giữa chừng thì gắn `pendingSubmitAttemptId` để `useExamOfflineSync` tự nộp lại
 *    ngay khi nhận sự kiện broadcast `SERVER_RECONNECTED`.
 *
 * Lưu ý cho sinh viên bảo vệ:
 * - Component này KHÔNG xử lý chống gian lận chuyển tab (`blur`/`visibilitychange`) hay phím tắt.
 * - Dữ liệu phiên thi được persist qua `useExamStore` (`window.gatewayApi` file session trên Electron
 *   hoặc `localStorage` khi chạy trình duyệt thường).
 */
import { type RefObject, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { ConfirmDialog } from '@/components/ui/ConfirmDialog'
import { PageStateCard } from '@/components/shared/PageStateCard'
import { ExamShell } from '@/components/exam/ExamShell'
import { QuestionNavigator } from '@/components/exam/QuestionNavigator'
import { QuestionRenderer } from '@/components/exam/QuestionRenderer'
import { answerSignature, extractInitialAnswersFromAttempt, normalizeQuestionType } from '@/components/exam/exam-session.utils'
import { isOfflineConnectError, useExamOfflineSync } from '@/components/exam/useExamOfflineSync'
import { attemptService, useSubmitAnswerMutation, useSubmitExamMutation } from '@/api'
import { useAuthStore, useExamStore } from '@/store'
import { formatDuration } from '@/utils/room-status'
import { appendStudentExamLog, formatSelectedAnswerDetail, hasStudentExamLog, type StudentExamLogAction } from '@/utils/student-exam-log'
import { toast } from '@/utils/toast'
import type { AttemptQuestionResponse, AttemptResultResponse, SubmitAnswerRequest } from '@/types'

/**
 * Toàn bộ cấu hình và ref điều khiển vòng đời được trang cha (`ExamPage` / `PracticePage`)
 * truyền vào `ExamRunner` để dùng chung một logic làm bài cho nhiều chế độ khác nhau.
 */
export interface ExamRunnerProps {
  /** ID lượt làm bài hiện tại (`null` nếu chưa tạo hoặc chưa tải xong). */
  attemptId: number | null
  /** Dữ liệu chi tiết lượt làm bài từ server (gồm câu hỏi, đáp án đã lưu, hạn nộp, giờ server). */
  attemptData?: AttemptResultResponse
  /** Cờ đang tải dữ liệu lượt làm bài từ server. */
  isLoading: boolean
  /** Cờ báo truy vấn dữ liệu lượt làm bài thất bại. */
  isError?: boolean
  /** ID phòng thi dự phòng nếu `attemptData.roomId` không có. */
  roomId: number | null
  /** Thời lượng làm bài dự phòng (giây) khi server chưa trả `durationSeconds` / `deadlineAt`. */
  fallbackDurationSeconds: number
  /** Thời điểm kết thúc phòng thi (ISO string) dự phòng khi `attemptData.deadlineAt` trống. */
  endsAt?: string | null
  /** Mốc thời gian hiện tại của server (ISO string) dự phòng để tính `clockOffsetMs`. */
  serverNow?: string | null
  /** Tiêu đề hiển thị trên header của `ExamShell`. */
  title: string
  /** Nhãn badge chế độ (ví dụ "Thi chính thức", "Luyện tập"). */
  badgeLabel: string
  /** Tông màu của badge chế độ. */
  badgeTone: 'accent' | 'info'
  /** Thông điệp hiển thị khi đang tải hoặc chưa có câu hỏi. */
  loadingMessage: string
  /** Thông điệp hiển thị khi truy vấn lỗi (`isError === true`). */
  errorMessage?: string
  /** Đường dẫn quay lại truyền vào `PageStateCard` khi lỗi hoặc không có dữ liệu. */
  backTo: string
  /** Nhãn nút quay lại trên `PageStateCard`. */
  backLabel: string
  /** Hàm sinh URL trang kết quả tương ứng với `attemptId` (tách biệt đường dẫn thi vs luyện tập). */
  resultUrlForAttempt: (attemptId: number) => string
  /** Nhãn nút nộp bài ở header; mặc định `'Nộp bài'`. */
  submitLabel?: string
  /** Tiêu đề hộp thoại xác nhận nộp bài. */
  confirmTitle: string
  /** Kiểu nút xác nhận trong `ConfirmDialog` (`'danger'` cho thi thật, `'primary'` cho luyện tập). */
  confirmVariant?: 'primary' | 'danger'
  /** Nhãn nút xác nhận bên trong `ConfirmDialog`. */
  confirmLabel: string
  /** Toast cảnh báo hiển thị sau khi hệ thống tự động nộp bài thành công. */
  autoSubmitMessage: string
  /** Toast thành công hiển thị sau khi thí sinh chủ động nộp bài. */
  manualSubmitSuccessMessage: string
  /** Khi `true` (ví dụ server broadcast phòng thi đã đóng), cưỡng chế tự động nộp bài ngay. */
  forceEnded?: boolean
  /** Khi `true` (thường ở chế độ luyện tập), tắt bộ đếm ngược và auto-submit theo thời gian. */
  unlimitedTime?: boolean
  /** Khi `true`, cho phép mở nút "Xem đáp án" trên từng câu hỏi trong `QuestionRenderer`. */
  allowRevealAnswer?: boolean
  /** Callback tùy chọn báo lỗi nghiệp vụ khi gửi đáp án một câu hỏi thất bại. */
  onAnswerError?: (message: string) => void
  /** Ref do trang cha giữ để đảm bảo mỗi `attemptId` chỉ hydrate vào store đúng một lần. */
  hydratedRef: RefObject<number | null>
  /** Ref do trang cha giữ để đảm bảo luồng auto-submit không chạy lặp nhiều lần. */
  autoSubmittedRef: RefObject<boolean>
}

/**
 * Component chạy toàn bộ phiên làm bài thi/luyện tập: hydrate phiên từ server, đếm ngược theo
 * giờ máy chủ, lưu từng câu kèm hàng đợi offline, gắn cờ xem lại, tự nộp khi hết giờ và mở
 * hộp thoại xác nhận khi nộp thủ công.
 *
 * @param props Cấu hình phiên làm bài mô tả tại `ExamRunnerProps`.
 * @returns `PageStateCard` khi chưa sẵn sàng, hoặc giao diện `ExamShell` đầy đủ khi đã có câu hỏi.
 */
export function ExamRunner(props: Readonly<ExamRunnerProps>) {
  const {
    attemptId, attemptData, isLoading, isError = false, roomId, fallbackDurationSeconds,
    endsAt, serverNow, title, badgeLabel, badgeTone, loadingMessage, errorMessage,
    backTo, backLabel, resultUrlForAttempt, submitLabel = 'Nộp bài',
    confirmTitle, confirmVariant = 'danger', confirmLabel,
    autoSubmitMessage, manualSubmitSuccessMessage,
    forceEnded = false, unlimitedTime = false, allowRevealAnswer = false,
    onAnswerError, hydratedRef, autoSubmittedRef,
  } = props

  const navigate = useNavigate()
  const user = useAuthStore((s) => s.user)
  const store = useExamStore()
  const submitAnswerMutation = useSubmitAnswerMutation()
  const submitExamMutation = useSubmitExamMutation()

  // Trạng thái UI cục bộ không cần persist xuống đĩa
  const [confirmOpen, setConfirmOpen] = useState(false)
  // Mảng questionId đang có request submitAnswer bay lên server (khóa nút Submit của riêng câu đó)
  const [submittingIds, setSubmittingIds] = useState<number[]>([])
  // Mảng questionId vừa gửi thành công lên server để hiển thị chữ "Đã gửi" trong 2 giây
  const [sentNoticeIds, setSentNoticeIds] = useState<number[]>([])
  const sentTimersRef = useRef<Record<number, number>>({})
  const loggedSessionAttemptRef = useRef<number | null>(null)
  // Mảng questionId đang bật hiển thị đáp án đúng trong chế độ luyện tập
  const [revealedIds, setRevealedIds] = useState<number[]>([])

  const hideSentNotice = useCallback((questionId: number) => {
    const timer = sentTimersRef.current[questionId]
    if (timer !== undefined) {
      window.clearTimeout(timer)
      delete sentTimersRef.current[questionId]
    }
    setSentNoticeIds((prev) => (prev.includes(questionId) ? prev.filter((id) => id !== questionId) : prev))
  }, [])

  const showSentNotice = useCallback((questionId: number) => {
    const prevTimer = sentTimersRef.current[questionId]
    if (prevTimer !== undefined) {
      window.clearTimeout(prevTimer)
    }
    setSentNoticeIds((prev) => (prev.includes(questionId) ? prev : [...prev, questionId]))
    sentTimersRef.current[questionId] = window.setTimeout(() => {
      delete sentTimersRef.current[questionId]
      setSentNoticeIds((prev) => prev.filter((id) => id !== questionId))
    }, 1000)
  }, [])

  // Hủy toàn bộ timer thông báo "Đã gửi" đang chạy khi rời màn hình làm bài
  useEffect(() => {
    const timers = sentTimersRef.current
    return () => {
      Object.values(timers).forEach((t) => window.clearTimeout(t))
    }
  }, [])

  // Đăng ký cơ chế đồng bộ tự động khi mount và khi nhận sự kiện SERVER_RECONNECTED
  const resolvedRoomId = attemptData?.roomId ?? roomId ?? useExamStore.getState().cachedAttempt?.roomId ?? 0
  const { flushPendingSync } = useExamOfflineSync({
    roomId: resolvedRoomId,
    attemptId,
    startedAt: attemptData?.startedAt,
    resultUrlForAttempt,
    enableClientLog: true,
  })

  const logExamEvent = useCallback(
    (targetAttemptId: number | null, action: StudentExamLogAction, detail: string) => {
      if (!targetAttemptId) return
      appendStudentExamLog({
        username: user?.username,
        roomId: attemptData?.roomId ?? roomId ?? useExamStore.getState().cachedAttempt?.roomId ?? 0,
        attemptId: targetAttemptId,
        startedAt: attemptData?.startedAt ?? useExamStore.getState().cachedAttempt?.startedAt,
        action,
        detail,
      })
    },
    [roomId, user?.username, attemptData?.roomId, attemptData?.startedAt]
  )

  /**
   * Kết thúc và nộp toàn bộ bài làm (dùng chung cho cả nộp thủ công lẫn tự động nộp khi hết giờ).
   *
   * Các bước xử lý tuần tự:
   * 1. Xả hết hàng đợi đáp án/cờ offline (`flushPendingSync`) trước khi chốt bài để không mất điểm
   *    các câu đã bấm Submit lúc rớt mạng.
   * 2. Nếu xả hàng đợi thất bại (vẫn mất mạng): ghi nhớ `pendingSubmitAttemptId` trong store và
   *    cảnh báo người dùng; bài sẽ tự nộp ngay khi kết nối phục hồi.
   * 3. Nếu đồng bộ xong: gọi `submitExamMutation.mutateAsync`, xóa cờ chờ nộp, hiện toast phù hợp
   *    và chuyển trang sang kết quả.
   * 4. Xử lý lỗi khi gọi `submitExam`:
   *    - Lỗi kết nối: lưu `pendingSubmitAttemptId` để thử lại sau.
   *    - Đang auto-submit mà gặp lỗi khác (ví dụ server đã tự chốt bài do hết giờ): chuyển thẳng
   *      tới trang kết quả để xem trạng thái thật.
   *    - Nộp thủ công gặp lỗi nghiệp vụ: báo toast lỗi để thí sinh thử lại.
   */
  const finishAttempt = useCallback(async (targetAttemptId: number, isAuto: boolean) => {
    const modeTag = isAuto ? 'AUTO' : 'MANUAL'
    const offlineMsg = isAuto
      ? 'Hết thời gian trong lúc mất kết nối — bài làm đã lưu trên máy và sẽ tự nộp khi kết nối lại'
      : 'Mất kết nối server — bài làm và yêu cầu nộp đã lưu trên máy, sẽ tự chấm khi có mạng'

    // Luôn cố gắng đẩy mọi đáp án/cờ tồn đọng lên server trước khi gọi submitExam
    const synced = await flushPendingSync(targetAttemptId, false)
    if (!synced) {
      useExamStore.getState().setPendingSubmit(targetAttemptId)
      logExamEvent(targetAttemptId, 'EXAM_SUBMIT_QUEUED', `mode=${modeTag} | Mất kết nối khi đồng bộ đáp án chờ`)
      toast.warning(offlineMsg)
      return
    }
    try {
      const res = await submitExamMutation.mutateAsync({ attemptId: targetAttemptId, autoSubmit: isAuto })
      useExamStore.getState().setPendingSubmit(null)
      const submittedNow = Object.keys(useExamStore.getState().submittedAnswers).length
      const totalNow = attemptData?.questions?.length ?? 0
      logExamEvent(targetAttemptId, 'EXAM_SUBMIT_OK', `mode=${modeTag} | submitted=${submittedNow}/${totalNow}`)
      if (isAuto) toast.warning(autoSubmitMessage)
      else toast.success(manualSubmitSuccessMessage)
      navigate(resultUrlForAttempt(res.attemptId))
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : 'Có lỗi khi nộp bài'
      if (isOfflineConnectError(err)) {
        // Mất mạng ngay lúc gửi lệnh submitExam -> đánh dấu chờ nộp để tự đồng bộ lại
        useExamStore.getState().setPendingSubmit(targetAttemptId)
        logExamEvent(targetAttemptId, 'EXAM_SUBMIT_QUEUED', `mode=${modeTag} | Lỗi mạng: ${errMsg}`)
        toast.warning(offlineMsg)
      } else if (isAuto) {
        logExamEvent(targetAttemptId, 'EXAM_SUBMIT_ERROR', `mode=${modeTag} | Lỗi: ${errMsg}`)
        // Với auto-submit, khả năng cao server timer đã chốt bài trước nên mở trang kết quả luôn
        navigate(resultUrlForAttempt(targetAttemptId))
      } else {
        logExamEvent(targetAttemptId, 'EXAM_SUBMIT_ERROR', `mode=${modeTag} | Lỗi: ${errMsg}`)
        toast.error(err instanceof Error ? err.message : 'Có lỗi khi nộp bài. Vui lòng thử lại.')
      }
    }
  }, [flushPendingSync, submitExamMutation, autoSubmitMessage, manualSubmitSuccessMessage, navigate, resultUrlForAttempt, logExamEvent, attemptData?.questions?.length])

  // Effect 1: Nạp dữ liệu khởi tạo lượt thi từ server vào Zustand store đúng 1 lần cho mỗi attemptId
  useEffect(() => {
    if (!attemptData || hydratedRef.current === attemptData.attemptId) return
    // Nếu lượt thi đã nộp/đã chấm trước đó (ví dụ nhấn Back), chuyển ngay sang trang kết quả
    if (attemptData.status !== 'IN_PROGRESS') {
      navigate(resultUrlForAttempt(attemptData.attemptId), { replace: true })
      return
    }
    // startSession đồng thời lưu endsAtMs + clockOffsetMs và gộp an toàn với hàng đợi offline
    // cục bộ nếu đúng cùng attemptId đang làm dở
    useExamStore.getState().startSession({
      attemptId: attemptData.attemptId,
      roomId: attemptData.roomId ?? roomId,
      durationSeconds: attemptData.durationSeconds ?? fallbackDurationSeconds,
      remainingSeconds: attemptData.remainingSeconds,
      endsAt: attemptData.deadlineAt ?? endsAt,
      serverNow: attemptData.serverNow ?? serverNow,
      cachedAttempt: attemptData,
      ...extractInitialAnswersFromAttempt(attemptData),
    })
    hydratedRef.current = attemptData.attemptId
  }, [attemptData, roomId, fallbackDurationSeconds, endsAt, serverNow, navigate, resultUrlForAttempt, hydratedRef])

  // Effect 1b: Ghi SESSION_START/SESSION_RESUME độc lập với hydratedRef (tránh bị bỏ qua khi trang cha hydrate sẵn)
  useEffect(() => {
    if (!attemptData || attemptData.status !== 'IN_PROGRESS') return
    if (loggedSessionAttemptRef.current === attemptData.attemptId) return
    const targetRoomId = attemptData.roomId ?? roomId ?? 0
    const sessionAction = hasStudentExamLog(user?.username, targetRoomId, attemptData.attemptId, attemptData.startedAt)
      ? 'SESSION_RESUME'
      : 'SESSION_START'
    logExamEvent(
      attemptData.attemptId,
      sessionAction,
      `roomId=${targetRoomId} attemptId=${attemptData.attemptId} | ${title}`
    )
    loggedSessionAttemptRef.current = attemptData.attemptId
  }, [attemptData, roomId, user?.username, logExamEvent, title])

  // Effect 2: Nhịp đồng hồ đếm ngược 1 giây (tắt khi chế độ không giới hạn thời gian).
  // Trong store, `decrementTimer()` tính lại từ `endsAtMs - (Date.now() + clockOffsetMs)`
  // nếu có hạn chót server, nên không bị cộng dồn sai số khi tab trình duyệt ngủ/throttle.
  useEffect(() => {
    if (!attemptId || unlimitedTime) return
    const id = window.setInterval(() => useExamStore.getState().decrementTimer(), 1000)
    return () => window.clearInterval(id)
  }, [attemptId, unlimitedTime])

  // Effect 3: Kích hoạt tự động nộp bài đúng 1 lần khi phòng bị ép kết thúc (forceEnded)
  // hoặc đồng hồ chạm 0 (chỉ khi store đã hydrate đúng attemptId này để tránh bắn sớm khi mount)
  useEffect(() => {
    const timedOut = !unlimitedTime && store.activeAttemptId === attemptId && store.remainingSeconds === 0
    if (!attemptId || (!forceEnded && !timedOut) || autoSubmittedRef.current) return
    autoSubmittedRef.current = true
    void finishAttempt(attemptId, true)
  }, [attemptId, store.activeAttemptId, store.remainingSeconds, forceEnded, unlimitedTime, autoSubmittedRef, finishAttempt])

  // Memo hóa danh sách câu hỏi để tránh tạo tham chiếu mảng mới mỗi lần render
  const questions = useMemo(() => attemptData?.questions ?? [], [attemptData])

  // Màn hình chắn (guard) khi đang tải dữ liệu lần đầu, lỗi, thiếu attemptId hoặc đề không có câu hỏi
  if ((isLoading && !attemptData) || !attemptId || questions.length === 0) {
    return (
      <PageStateCard
        message={isError && errorMessage ? errorMessage : loadingMessage}
        backTo={backTo}
        backLabel={backLabel}
      />
    )
  }

  const { answers, multiAnswers, submittedAnswers, flaggedQuestionIds, pendingSyncAnswers } = store
  // Số câu đã từng bấm Submit thành công (hoặc đang nằm trong hàng đợi offline chờ đồng bộ)
  const submittedCount = questions.filter((q) => Boolean(submittedAnswers[q.id])).length
  // Số câu đã chọn nháp (hoặc đổi đáp án) nhưng chưa bấm Submit lại — dùng cảnh báo trong ConfirmDialog
  const unsubmittedDraftCount = questions.filter((q) => {
    const draft = answerSignature(q.questionType, answers[q.id], multiAnswers[q.id])
    return draft !== '' && draft !== (submittedAnswers[q.id] ?? '')
  }).length

  /**
   * Lưu và gửi đáp án cho một câu hỏi cụ thể theo mô hình optimistic update + hàng đợi offline.
   *
   * Luồng xử lý:
   * 1. Tính chữ ký `sig` hiện tại; bỏ qua nếu chưa chọn gì hoặc trùng y nguyên bản `prevSig` đã Submit.
   * 2. Đóng gói `SubmitAnswerRequest` theo dạng `MULTI` (`selectedOptionIds`) hay `SINGLE` (`selectedOptionId`).
   * 3. Ghi trước vào hàng đợi `pendingSyncAnswers` và cập nhật `submittedAnswers` ngay lập tức
   *    để bảo toàn dữ liệu trên đĩa nếu ứng dụng bị đóng đột ngột trong lúc request đang gửi.
   * 4. Gọi API `submitAnswerMutation.mutate`:
   *    - Thành công: xóa khỏi hàng đợi offline.
   *    - Lỗi mất kết nối: giữ nguyên trong hàng đợi + hiện toast cảnh báo vàng.
   *    - Lỗi nghiệp vụ từ server: xóa khỏi hàng đợi, hoàn tác `submittedAnswers` về `prevSig`
   *      và báo ngược lên `onAnswerError`.
   *    - `onSettled`: mở lại nút `Submit` cho câu hỏi này.
   */
  function handleSubmitQuestion(question: AttemptQuestionResponse) {
    if (!attemptId) return
    const kind = normalizeQuestionType(question.questionType)
    const sig = answerSignature(kind, answers[question.id], multiAnswers[question.id])
    const prevSig = submittedAnswers[question.id] ?? ''
    // Tránh gửi request thừa khi chưa chọn hoặc không có thay đổi so với lần Submit trước
    if (!sig || sig === prevSig) return

    const payload: SubmitAnswerRequest =
      kind === 'MULTI'
        ? { questionId: question.id, selectedOptionIds: multiAnswers[question.id] ?? [] }
        : { questionId: question.id, selectedOptionId: answers[question.id] }

    const questionNumber = questions.findIndex((q) => q.id === question.id) + 1
    const baseDetail = `Câu ${questionNumber} (Q#${question.id}) | Đáp án: ${formatSelectedAnswerDetail(question, payload)}`

    setSubmittingIds((prev) => (prev.includes(question.id) ? prev : [...prev, question.id]))
    hideSentNotice(question.id)
    // Đưa vào hàng đợi trước khi gọi mạng để đảm bảo an toàn dữ liệu khi rớt mạng/sập app
    store.queuePendingAnswer(payload)
    store.markSubmittedAnswer(question.id, sig)

    submitAnswerMutation.mutate(
      { attemptId, payload },
      {
        onSuccess: () => {
          store.clearPendingAnswer(question.id)
          logExamEvent(attemptId, 'ANSWER_SUBMIT_OK', baseDetail)
          showSentNotice(question.id)
        },
        onError: (err) => {
          const errMsg = err instanceof Error ? err.message : 'Không thể gửi câu trả lời lên máy chủ'
          if (isOfflineConnectError(err)) {
            // Mất kết nối: giữ nguyên trạng thái đã lưu cục bộ + hàng đợi để tự đồng bộ lại sau
            logExamEvent(attemptId, 'ANSWER_SUBMIT_QUEUED', `${baseDetail} | Lỗi mạng: ${errMsg} (đã lưu hàng đợi offline)`)
            toast.warning('Mất kết nối — câu trả lời đã lưu trên máy và sẽ tự đồng bộ')
            return
          }
          // Lỗi từ server (không phải lỗi mạng): hoàn tác chữ ký đã Submit để thí sinh sửa/gửi lại
          store.clearPendingAnswer(question.id)
          store.markSubmittedAnswer(question.id, prevSig)
          logExamEvent(attemptId, 'ANSWER_SUBMIT_ERROR', `${baseDetail} | Từ chối: ${errMsg}`)
          onAnswerError?.(errMsg)
        },
        onSettled: () => setSubmittingIds((prev) => prev.filter((id) => id !== question.id)),
      }
    )
  }

  /**
   * Đảo trạng thái gắn cờ xem lại của một câu hỏi theo cơ chế optimistic + hàng đợi offline.
   * Nếu API `toggleFlag` thất bại (do mất mạng hoặc lỗi tạm), cờ vẫn nằm trong `pendingSyncFlags`
   * để `useExamOfflineSync` gửi bù khi đồng bộ lại (nuốt lỗi `.catch(() => {})` để không vỡ UI).
   */
  function handleToggleFlag(questionId: number) {
    if (!attemptId) return
    const nextFlagged = !flaggedQuestionIds.includes(questionId)
    store.toggleFlag(questionId)
    store.queuePendingFlag(questionId, nextFlagged)
    attemptService
      .toggleFlag(attemptId, questionId, nextFlagged)
      .then(() => store.clearPendingFlag(questionId))
      .catch(() => { })
  }

  // Soạn mô tả cảnh báo trong ConfirmDialog; nhấn mạnh số câu nháp chưa bấm Submit nếu có
  const confirmDescription =
    unsubmittedDraftCount > 0
      ? `Bạn đã Submit ${submittedCount}/${questions.length} câu hỏi. Còn ${unsubmittedDraftCount} câu đã chọn nháp nhưng chưa bấm Submit (chỉ các câu đã Submit mới được tính điểm).`
      : `Bạn đã Submit ${submittedCount}/${questions.length} câu hỏi. Sau khi nộp, hệ thống sẽ chấm điểm.`

  return (
    <ExamShell
      title={title}
      badgeLabel={badgeLabel}
      badgeTone={badgeTone}
      subtitle={`Đã Submit ${submittedCount}/${questions.length} câu`}
      timerLabel={unlimitedTime ? 'Không giới hạn' : formatDuration(store.remainingSeconds)}
      // Đổi màu đồng hồ sang đỏ khi còn dưới 60 giây (không áp dụng cho chế độ không giới hạn)
      timerUrgent={!unlimitedTime && store.remainingSeconds < 60}
      onSubmitClick={() => setConfirmOpen(true)}
      submitLabel={submitLabel}
      navigator={
        <QuestionNavigator
          studentLabel={user?.username || user?.fullName}
          studentEmail={user?.email}
          items={questions.map((q) => ({
            id: q.id,
            submitted: Boolean(submittedAnswers[q.id]),
            flagged: flaggedQuestionIds.includes(q.id),
          }))}
          // Cuộn mượt đến đúng thẻ <article id="question-{qid}"> khi bấm số câu bên cột trái
          onSelect={(qid) =>
            document.getElementById(`question-${qid}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' })
          }
        />
      }
    >
      {/* Banner thông báo khi người dùng/timer đã bấm nộp nhưng đang bị kẹt offline chờ server */}
      {store.pendingSubmitAttemptId === attemptId ? (
        <div
          role="status"
          className="mb-3 rounded-lg border border-amber-400/50 bg-amber-50 px-3 py-2 text-xs font-medium text-amber-900"
        >
          Đã lưu bài nộp trên máy, đang chờ kết nối lại tới server để chấm điểm...
        </div>
      ) : null}

      {/* Danh sách toàn bộ câu hỏi trong lượt thi ngăn cách bằng đường kẻ mảnh */}
      <div className="divide-y divide-line-subtle">
        {questions.map((question, index) => {
          // So sánh chữ ký nháp hiện tại với chữ ký đã Submit để bật/tắt nút Submit của câu này
          const draftSig = answerSignature(
            question.questionType,
            answers[question.id],
            multiAnswers[question.id]
          )
          const canSubmit = draftSig !== '' && draftSig !== (submittedAnswers[question.id] ?? '')

          return (
            <QuestionRenderer
              key={question.id}
              question={question}
              questionIndex={index}
              selectedOptionId={answers[question.id]}
              selectedOptionIds={multiAnswers[question.id] ?? []}
              canSubmit={canSubmit}
              isSubmitting={submittingIds.includes(question.id)}
              justSent={sentNoticeIds.includes(question.id)}
              isFlagged={flaggedQuestionIds.includes(question.id)}
              isPendingOffline={Boolean(pendingSyncAnswers[question.id])}
              allowRevealAnswer={allowRevealAnswer}
              isAnswerRevealed={Boolean(allowRevealAnswer && revealedIds.includes(question.id))}
              onSelectSingle={(optionId) => {
                hideSentNotice(question.id)
                store.selectAnswer(question.id, optionId)
              }}
              onToggleMulti={(optionId) => {
                hideSentNotice(question.id)
                store.toggleMultiAnswer(question.id, optionId)
              }}
              onSubmitQuestion={() => handleSubmitQuestion(question)}
              onToggleFlag={() => handleToggleFlag(question.id)}
              onToggleRevealAnswer={() =>
                setRevealedIds((prev) =>
                  prev.includes(question.id) ? prev.filter((id) => id !== question.id) : [...prev, question.id]
                )
              }
            />
          )
        })}
      </div>

      {/* Hộp thoại xác nhận trước khi chốt nộp toàn bài */}
      <ConfirmDialog
        open={confirmOpen}
        onClose={() => setConfirmOpen(false)}
        onConfirm={() => {
          setConfirmOpen(false)
          if (attemptId) void finishAttempt(attemptId, false)
        }}
        title={confirmTitle}
        description={confirmDescription}
        variant={confirmVariant}
        confirmLabel={confirmLabel}
      />
    </ExamShell>
  )
}
