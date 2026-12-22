/**
 * @file useExamOfflineSync.ts
 * @description Cơ chế đồng bộ hàng đợi offline cho phiên làm bài khi kết nối TCP tới server chập chờn hoặc gián đoạn.
 *
 * Kiến trúc hàng đợi và lưu trữ:
 * - Bản thân hook KHÔNG đọc/ghi trực tiếp `localStorage` mà thao tác thông qua `useExamStore`
 *   (Zustand `persist` với adapter `examDiskStorage` — ưu tiên ghi file session trên Electron qua
 *   `window.gatewayApi.writeSessionFile`, fallback sang `localStorage` khi chạy trình duyệt thường).
 * - Hàng đợi gồm 3 thành phần tuần tự:
 *   1. `pendingSyncAnswers`: map `questionId -> SubmitAnswerRequest` (các câu đã Submit lúc offline).
 *   2. `pendingSyncFlags`: map `questionId -> boolean` (các thao tác gắn/bỏ cờ xem lại).
 *   3. `pendingSubmitAttemptId`: ID lượt thi bị kẹt lệnh nộp bài (`submitExam`) lúc mất mạng.
 *
 * Thứ tự xả hàng đợi (flush) bắt buộc để chống mất bài:
 *   Answers -> Flags -> Pending Submit.
 * Nhờ vậy, khi có mạng lại, mọi đáp án đều được ghi vào SQLite trên server trước khi server chấm điểm.
 *
 * Xử lý xung đột (conflict) & khóa đồng thời:
 * - Biến `syncingRef` đóng vai trò mutex phía client ngăn 2 luồng flush chạy chồng lên nhau.
 * - Khi gửi đáp án gặp lỗi KHÔNG phải lỗi mạng (ví dụ server đã tự đóng bài vì hết giờ),
 *   hook gọi `attemptService.getResult()` để kiểm tra trạng thái thật; nếu `status !== 'IN_PROGRESS'`
 *   thì xóa `pendingSubmitAttemptId` và chuyển thẳng về trang kết quả.
 *
 * Kích hoạt tự động:
 * - Khi hook mount (hoặc đổi `attemptId`): thử xả ngầm (`notifyOnSync = false`).
 * - Khi `gatewayClient` phát broadcast `SERVER_RECONNECTED`: xả lại có thông báo toast (`notifyOnSync = true`).
 */
import { useCallback, useEffect, useRef } from 'react'
import { useNavigate } from 'react-router-dom'
import { attemptService, gatewayClient } from '@/api'
import { useAuthStore, useExamStore } from '@/store'
import type { PendingExamEvent, SubmitAnswerRequest } from '@/types'
import { appendStudentExamLog, formatSelectedAnswerDetail } from '@/utils/student-exam-log'
import { toast } from '@/utils/toast'

/**
 * Phân loại một lỗi bất kỳ có phải do mất kết nối mạng / timeout hay không.
 *
 * Lưu ý thiết kế: chỉ trích xuất thông điệp từ `Error` hoặc `string` thuần (không gọi `String(obj)`
 * để tránh ép kiểu mặc định `"[object Object]"` hoặc bắt nhầm object lỗi nghiệp vụ).
 *
 * @param err Đối tượng lỗi bắt được trong `catch` hoặc callback `onError`.
 * @returns `true` nếu thông điệp (chữ thường) chứa `'kết nối'`, `'timeout'` hoặc `'network'`.
 */
export function isOfflineConnectError(err: unknown): boolean {
  let raw = ''
  if (err instanceof Error) {
    raw = err.message
  } else if (typeof err === 'string') {
    raw = err
  }
  const msg = raw.toLowerCase()
  return msg.includes('kết nối') || msg.includes('timeout') || msg.includes('network')
}

/**
 * Kết quả nội bộ của mỗi bước xả hàng đợi (answers hoặc flags).
 */
interface SyncStepResult {
  /** `true` nếu bước này chạy xong không bị ngắt bởi lỗi mất mạng hoặc bài thi đã đóng. */
  ok: boolean
  /** `true` nếu có ít nhất một mục thực sự được đồng bộ thành công lên server. */
  syncedAny: boolean
}

/**
 * Đối chiếu trạng thái lượt thi trực tiếp trên server sau khi một lệnh `submitAnswer` gặp lỗi
 * không phải lỗi mạng (nghi ngờ xung đột trạng thái: bài đã bị tự nộp hoặc đóng trên server).
 *
 * Side-effect:
 * - Nếu server trả `latest.status !== 'IN_PROGRESS'`, xóa `pendingSubmitAttemptId` và gọi
 *   `onFinished(targetAttemptId)` để điều hướng người dùng về trang kết quả.
 * - Nếu gọi `getResult` cũng lỗi, tạm bỏ qua và trả `true` để giữ luồng hiện tại không crash.
 *
 * @param targetAttemptId ID lượt thi cần xác minh trạng thái.
 * @param onFinished Callback xử lý khi phát hiện lượt thi đã kết thúc.
 * @returns `false` nếu xác nhận lượt thi đã đóng (nên dừng sync), `true` nếu vẫn đang làm dở.
 */
async function checkAttemptStillInProgress(
  targetAttemptId: number,
  onFinished: (attemptId: number) => void
): Promise<boolean> {
  try {
    const latest = await attemptService.getResult(targetAttemptId)
    if (latest.status !== 'IN_PROGRESS') {
      // Server đã chốt bài (ví dụ timer server hết giờ) -> bỏ cờ chờ nộp ở client và chuyển trang
      useExamStore.getState().setPendingSubmit(null)
      onFinished(targetAttemptId)
      return false
    }
  } catch {
    /* ignore */
  }
  return true
}

/**
 * Bước 1 của quy trình flush: đẩy lần lượt toàn bộ đáp án tồn đọng trong `pendingSyncAnswers` lên server.
 *
 * Hành vi khi gặp lỗi:
 * - Gửi thành công: xóa câu đó khỏi hàng đợi, bật `syncedAny = true` và báo qua `onAnswerSynced`.
 * - Lỗi mất kết nối (`isOfflineConnectError`): dừng ngay lập tức, giữ lại phần còn lại trong hàng đợi
 *   và trả `{ ok: false }` để thử lại khi có mạng.
 * - Lỗi nghiệp vụ khác: kiểm tra qua `checkAttemptStillInProgress()`; nếu bài đã đóng thì dừng flush,
 *   còn nếu bài vẫn mở thì bỏ qua câu lỗi và tiếp tục đồng bộ các câu kế tiếp.
 *
 * @param targetAttemptId ID lượt thi đang đồng bộ.
 * @param pendingAnsList Danh sách payload đáp án đang chờ gửi lại.
 * @param onAnswerSynced Callback tùy chọn nhận `questionId` mỗi khi một câu đồng bộ xong.
 * @param onFinished Callback khi phát hiện bài thi đã kết thúc trên server.
 * @returns `SyncStepResult` gồm trạng thái hoàn tất bước (`ok`) và cờ `syncedAny`.
 */
async function syncPendingAnswers(
  targetAttemptId: number,
  pendingAnsList: SubmitAnswerRequest[],
  onAnswerSynced: ((questionId: number) => void) | undefined,
  onFinished: (attemptId: number) => void,
  enableClientLog: boolean,
  startedAt: string | null | undefined
): Promise<SyncStepResult> {
  const username = useAuthStore.getState().user?.username
  let syncedAny = false
  for (const payload of pendingAnsList) {
    const ansDetail = formatSelectedAnswerDetail(undefined, payload)
    try {
      await attemptService.submitAnswer(targetAttemptId, payload)
      useExamStore.getState().clearPendingAnswer(payload.questionId)
      if (enableClientLog) {
        appendStudentExamLog({
          username,
          attemptId: targetAttemptId,
          startedAt,
          action: 'SYNC_ANSWER_OK',
          detail: `Q#${payload.questionId} | Đáp án: ${ansDetail}`,
        })
      }
      syncedAny = true
      onAnswerSynced?.(payload.questionId)
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : 'Lỗi không xác định'
      // Mạng lại mất giữa chừng -> ngắt ngay, không xóa hàng đợi để bảo toàn bài làm
      if (isOfflineConnectError(err)) {
        if (enableClientLog) {
          appendStudentExamLog({
            username,
            attemptId: targetAttemptId,
            startedAt,
            action: 'SYNC_ANSWER_FAIL',
            detail: `Q#${payload.questionId} | Đáp án: ${ansDetail} | Lỗi mạng: ${errMsg}`,
          })
        }
        return { ok: false, syncedAny }
      }
      if (enableClientLog) {
        appendStudentExamLog({
          username,
          attemptId: targetAttemptId,
          startedAt,
          action: 'SYNC_ANSWER_FAIL',
          detail: `Q#${payload.questionId} | Đáp án: ${ansDetail} | Lỗi: ${errMsg}`,
        })
      }
      // Lỗi khác (ví dụ Attempt already closed) -> hỏi lại trạng thái thật từ server
      const stillInProgress = await checkAttemptStillInProgress(targetAttemptId, onFinished)
      if (!stillInProgress) return { ok: false, syncedAny }
    }
  }
  return { ok: true, syncedAny }
}

/**
 * Bước 2 của quy trình flush: đẩy lần lượt các thao tác gắn/bỏ cờ xem lại trong `pendingSyncFlags`.
 *
 * @param targetAttemptId ID lượt thi đang đồng bộ.
 * @param pendingFlagEntries Mảng cặp `[questionIdChuỗi, trạngTháiCờ]` lấy từ `Object.entries`.
 * @returns `{ ok: false }` nếu đứt mạng giữa chừng (giữ nguyên cờ chưa gửi); ngược lại `{ ok: true }`.
 */
async function syncPendingFlags(
  targetAttemptId: number,
  pendingFlagEntries: [string, boolean][]
): Promise<SyncStepResult> {
  let syncedAny = false
  for (const [qidStr, flagVal] of pendingFlagEntries) {
    const qid = Number(qidStr)
    try {
      await attemptService.toggleFlag(targetAttemptId, qid, Boolean(flagVal))
      useExamStore.getState().clearPendingFlag(qid)
      syncedAny = true
    } catch (err) {
      // Nếu mất kết nối thì dừng để chờ lần kết nối lại tiếp theo; lỗi khác không chặn luồng nộp bài
      if (isOfflineConnectError(err)) return { ok: false, syncedAny }
    }
  }
  return { ok: true, syncedAny }
}

/**
 * Bước 2.5: Xả các sự kiện giám sát (`TAB_SWITCH`) đã lưu đệm khi rớt mạng kèm `eventId` chống trùng.
 */
async function syncPendingEvents(
  targetAttemptId: number,
  events: PendingExamEvent[],
  onFinished: (attemptId: number) => void
): Promise<boolean> {
  for (const ev of events) {
    if (ev.attemptId !== targetAttemptId) continue
    try {
      await attemptService.reportTabSwitch(targetAttemptId, ev.eventId)
      useExamStore.getState().clearPendingEvent(ev.eventId)
    } catch (err) {
      if (isOfflineConnectError(err)) return false
      const stillInProgress = await checkAttemptStillInProgress(targetAttemptId, onFinished)
      if (!stillInProgress) return false
      useExamStore.getState().clearPendingEvent(ev.eventId)
    }
  }
  return true
}

/**
 * Bước 3 của quy trình flush: gửi bù lệnh nộp toàn bài (`submitExam`) nếu trước đó bị kẹt offline,
 * hoặc hiển thị thông báo đã đồng bộ đáp án khi kết nối vừa phục hồi.
 *
 * @param targetAttemptId ID lượt thi cần đồng bộ.
 * @param notifyOnSync `true` khi flush được kích hoạt bởi sự kiện `SERVER_RECONNECTED`.
 * @param syncedAny `true` nếu bước 1 hoặc bước 2 vừa gửi thành công ít nhất 1 mục.
 * @param onSubmitted Callback điều hướng tới trang kết quả sau khi nộp bài thành công.
 * @returns `false` nếu `submitExam` vẫn gặp lỗi mất kết nối; ngược lại `true`.
 */
async function syncPendingSubmit(
  targetAttemptId: number,
  notifyOnSync: boolean,
  syncedAny: boolean,
  onSubmitted: (attemptId: number) => void,
  enableClientLog: boolean,
  startedAt: string | null | undefined
): Promise<boolean> {
  const username = useAuthStore.getState().user?.username
  if (useExamStore.getState().pendingSubmitAttemptId === targetAttemptId) {
    try {
      const res = await attemptService.submitExam(targetAttemptId)
      useExamStore.getState().setPendingSubmit(null)
      if (enableClientLog) {
        appendStudentExamLog({
          username,
          attemptId: targetAttemptId,
          startedAt: res.startedAt ?? startedAt,
          action: 'EXAM_SUBMIT_OK',
          detail: 'mode=OFFLINE_RETRY | Đã đồng bộ và nộp bài thành công',
        })
      }
      toast.success('Đã kết nối lại — hệ thống đã đồng bộ và chấm điểm bài làm của bạn')
      onSubmitted(res.attemptId)
      return true
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : 'Lỗi kết nối'
      // Vẫn còn mất kết nối -> trả false để giữ cờ pendingSubmitAttemptId cho lần retry sau
      if (isOfflineConnectError(err)) {
        if (enableClientLog) {
          appendStudentExamLog({
            username,
            attemptId: targetAttemptId,
            startedAt,
            action: 'EXAM_SUBMIT_QUEUED',
            detail: `mode=OFFLINE_RETRY | Lỗi mạng: ${errMsg}`,
          })
        }
        return false
      }
    }
  } else if (notifyOnSync && syncedAny) {
    // Không có lệnh nộp treo, nhưng có đáp án/cờ vừa được đẩy lên bù sau khi kết nối lại
    toast.success('Đã kết nối lại — đáp án lưu trên máy đã được đồng bộ lên server')
  }
  return true
}

/**
 * Tham số đầu vào của custom hook `useExamOfflineSync`.
 */
export interface UseExamOfflineSyncOptions {
  /** ID lượt làm bài đang hoạt động (`null` thì hook không làm gì). */
  attemptId: number | null
  /** Mốc bắt đầu lượt thi từ server (`startedAt`) dùng để định danh khóa tệp log không trùng. */
  startedAt?: string | null
  /** Hàm tạo URL trang kết quả từ `attemptId` (dùng khi chuyển trang sau khi tự nộp/phát hiện bài đã đóng). */
  resultUrlForAttempt: (attemptId: number) => string
  /** Callback tùy chọn được gọi mỗi khi một câu hỏi trong hàng đợi đồng bộ thành công. */
  onAnswerSynced?: (questionId: number) => void
  /** Bật ghi log cục bộ cho bài thi chính thức (`EXAM`); mặc định `false` (bỏ qua `PRACTICE`). */
  enableClientLog?: boolean
}

/**
 * Custom hook quản lý đồng bộ hàng đợi offline cho màn hình thi và luyện tập.
 *
 * Side-effect:
 * - Gọi `flushPendingSync(attemptId, false)` ngay khi mount hoặc đổi `attemptId`.
 * - Đăng ký lắng nghe broadcast từ `gatewayClient`; hễ nhận `eventType === 'SERVER_RECONNECTED'`
 *   thì tự động chạy `flushPendingSync(attemptId, true)` để đồng bộ và báo toast cho người dùng.
 * - Tự động hủy đăng ký listener khi unmount.
 *
 * @param options Cấu hình mô tả tại `UseExamOfflineSyncOptions`.
 * @returns Object chứa hàm `flushPendingSync(targetAttemptId, notifyOnSync)` để `ExamRunner`
 *   chủ động gọi trước khi thực hiện nộp bài.
 */
export function useExamOfflineSync({
  attemptId,
  startedAt,
  resultUrlForAttempt,
  onAnswerSynced,
  enableClientLog = false,
}: Readonly<UseExamOfflineSyncOptions>) {
  const navigate = useNavigate()
  // Cờ mutex chống race condition khi nhiều trigger (mount, broadcast, bấm nộp bài) gọi flush đồng thời
  const syncingRef = useRef(false)

  /**
   * Xả toàn bộ hàng đợi offline của `targetAttemptId` theo thứ tự: đáp án -> cờ đánh dấu -> nộp bài.
   *
   * @param targetAttemptId ID lượt thi cần flush.
   * @param notifyOnSync Có hiển thị toast xác nhận đồng bộ đáp án hay không; mặc định `false`.
   * @returns `true` nếu hàng đợi trống hoặc toàn bộ các bước đã xong; `false` nếu bị chặn,
   *   sai `activeAttemptId`, đang có luồng flush khác chạy, hoặc gặp lỗi mất mạng/bài đã đóng.
   */
  const flushPendingSync = useCallback(
    async (targetAttemptId: number, notifyOnSync = false): Promise<boolean> => {
      const curState = useExamStore.getState()
      // Bảo vệ không flush nhầm sang lượt thi khác và không chạy song song 2 lần
      if (curState.activeAttemptId !== targetAttemptId || syncingRef.current) return false

      const pendingAnsList = Object.values(curState.pendingSyncAnswers)
      const pendingFlagEntries = Object.entries(curState.pendingSyncFlags)
      const pendingEventList = curState.pendingEvents.filter((ev) => ev.attemptId === targetAttemptId)
      const hasPendingSubmit = curState.pendingSubmitAttemptId === targetAttemptId
      // Thoát nhanh nếu không có bất kỳ dữ liệu tồn đọng nào cần gửi
      if (pendingAnsList.length === 0 && pendingFlagEntries.length === 0 && pendingEventList.length === 0 && !hasPendingSubmit) {
        return true
      }

      syncingRef.current = true
      try {
        const resolvedStartedAt = startedAt ?? curState.cachedAttempt?.startedAt
        const goFinished = (finishedId: number) => navigate(resultUrlForAttempt(finishedId), { replace: true })
        // 1. Đồng bộ toàn bộ đáp án đã Submit lúc offline trước
        const answerStep = await syncPendingAnswers(
          targetAttemptId,
          pendingAnsList,
          onAnswerSynced,
          goFinished,
          enableClientLog,
          resolvedStartedAt
        )
        if (!answerStep.ok) return false

        // 2. Đồng bộ các trạng thái gắn/bỏ cờ xem lại
        const flagStep = await syncPendingFlags(targetAttemptId, pendingFlagEntries)
        if (!flagStep.ok) return false

        // 3. Đồng bộ các sự kiện giám sát (`TAB_SWITCH`) tồn đọng kèm `eventId` chống trùng
        const eventsOk = await syncPendingEvents(targetAttemptId, pendingEventList, goFinished)
        if (!eventsOk) return false

        // 4. Cuối cùng mới gửi bù lệnh nộp toàn bài (nếu có) hoặc hiện toast đồng bộ thành công
        return await syncPendingSubmit(
          targetAttemptId,
          notifyOnSync,
          answerStep.syncedAny || flagStep.syncedAny,
          (submittedId) => navigate(resultUrlForAttempt(submittedId)),
          enableClientLog,
          resolvedStartedAt
        )
      } finally {
        // Luôn nhả khóa mutex kể cả khi có nhánh return sớm hoặc exception
        syncingRef.current = false
      }
    },
    [navigate, resultUrlForAttempt, onAnswerSynced, enableClientLog, startedAt]
  )

  useEffect(() => {
    if (!attemptId) return
    // Thử đồng bộ âm thầm ngay khi vào lại trang làm bài (trường hợp vừa reload sau khi rớt mạng)
    void flushPendingSync(attemptId, false)
    // Lắng nghe thông báo từ tầng native/Electron khi kết nối TCP tới server gián đoạn hoặc khôi phục
    return gatewayClient.onBroadcast((raw) => {
      if (!raw || typeof raw !== 'object') return
      const ev = raw as { eventType?: string; message?: string }
      const resolvedStartedAt = startedAt ?? useExamStore.getState().cachedAttempt?.startedAt
      if (ev.eventType === 'SERVER_DISCONNECTED' && enableClientLog) {
        appendStudentExamLog({
          username: useAuthStore.getState().user?.username,
          attemptId,
          startedAt: resolvedStartedAt,
          action: 'NETWORK_DISCONNECTED',
          detail: ev.message || 'Mất kết nối tới server',
        })
      } else if (ev.eventType === 'SERVER_RECONNECTED') {
        if (enableClientLog) {
          appendStudentExamLog({
            username: useAuthStore.getState().user?.username,
            attemptId,
            startedAt: resolvedStartedAt,
            action: 'NETWORK_RECONNECTED',
            detail: 'Đã khôi phục kết nối tới server',
          })
        }
        void flushPendingSync(attemptId, true)
      }
    })
  }, [attemptId, startedAt, flushPendingSync, enableClientLog])

  return { flushPendingSync }
}
