/**
 * @file StudentLiveExamPage.tsx
 * @route `/student/rooms/:roomId/exam`
 * (nằm trong `ProtectedRoute(allowedRoles=['student'])` + `ExamLayout`).
 * @description Trang làm bài thi chính thức (`EXAM`) và luyện tập (`PRACTICE`) trực tuyến.
 * Trang đóng vai trò **điều phối vòng đời lượt thi (attempt)** và giao lại toàn bộ phần
 * hiển thị câu hỏi, đồng bộ đáp án offline (`useExamOfflineSync`), đếm ngược và nộp bài
 * cho component dùng chung `ExamRunner`.
 *
 * Luồng giao tiếp & trạng thái:
 * - Query & Mutation:
 *   1. `useRoomDetailQuery(roomId)`: lấy thông tin phòng 1 lần khi vào thi (tắt polling trong lúc làm bài).
 *   2. `useAttemptResultQuery(matchingAttemptId)`: tải đề và đáp án đã lưu khi resume sau F5/reload.
 *   3. `useStartAttemptMutation()`: gửi `EXAM_START_REQ` (`0x20`) để mở lượt thi mới hoặc tiếp tục lượt dở.
 *   4. `attemptService.reportTabSwitch(matchingAttemptId)`: gửi cảnh báo chuyển tab/cửa sổ trong chế độ thi chính thức.
 * - Store `useExamStore` (persist qua file session trên Desktop hoặc `localStorage` để chịu được F5/mất mạng):
 *   giữ `activeAttemptId`, `activeRoomId`, `cachedAttempt`, đồng hồ `endsAtMs`/`clockOffsetMs` và hàng đợi offline.
 * - Sự kiện realtime (`gatewayClient.onBroadcast`): lắng nghe `EXAM_ENDED` (chuyển thẳng sang trang kết quả)
 *   và `SERVER_RECONNECTED` (gửi heartbeat và đồng bộ lại `serverNow`/cache).
 */
import { useCallback, useEffect, useMemo, useRef } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { useQueryClient } from '@tanstack/react-query'
import { ExamRunner } from '@/components/exam/ExamRunner'
import { extractInitialAnswersFromAttempt } from '@/components/exam/exam-session.utils'
import { attemptService, gatewayClient, queryKeys, roomService, useAttemptResultQuery, useRoomDetailQuery, useStartAttemptMutation } from '@/api'
import { useAuthStore, useExamStore } from '@/store'
import { appendStudentExamLog } from '@/utils/student-exam-log'
import { toast } from '@/utils/toast'

/**
 * So sánh hai mốc thời gian ISO-8601 và trả về mốc **sớm hơn** (đảm bảo thí sinh không
 * bao giờ được làm vượt quá thời hạn cá nhân `deadlineAt` hoặc giờ đóng phòng `room.endsAt`).
 *
 * @param a - Chuỗi thời gian ISO thứ nhất (có thể rỗng/`null`/`undefined`).
 * @param b - Chuỗi thời gian ISO thứ hai (có thể rỗng/`null`/`undefined`).
 * @returns Chuỗi ISO hợp lệ sớm hơn trong hai mốc; trả về mốc hợp lệ duy nhất nếu mốc kia lỗi,
 * hoặc `undefined` nếu cả hai đều không parse được.
 */
function pickEarlierIso(a?: string | null, b?: string | null): string | undefined {
  // Chuyển chuỗi ISO sang timestamp mili-giây (`NaN` nếu rỗng hoặc sai định dạng)
  const aMs = a ? Date.parse(a) : Number.NaN
  const bMs = b ? Date.parse(b) : Number.NaN
  // Cả hai đều hợp lệ -> trả về chuỗi ứng với timestamp nhỏ hơn (sớm hơn)
  if (Number.isFinite(aMs) && Number.isFinite(bMs)) return aMs <= bMs ? a! : b!
  if (Number.isFinite(aMs)) return a!
  if (Number.isFinite(bMs)) return b!
  return undefined
}

/**
 * Component điều phối phiên làm bài trực tuyến (hỗ trợ cả `EXAM` và `PRACTICE`).
 *
 * @returns Component `ExamRunner` được cấu hình đầy đủ theo chế độ thi hay luyện tập,
 * kèm các ref đồng bộ (`hydratedRef`, `autoSubmittedRef`) và xử lý ngoại lệ mất mạng/đóng phòng.
 */
export default function StudentLiveExamPage() {
  // Lấy `roomId` từ URL và ép kiểu sang số để đối chiếu với `activeRoomId` trong store
  const { roomId = '' } = useParams()
  const numericRoomId = Number(roomId)
  const navigate = useNavigate()
  const queryClient = useQueryClient()

  // Không poll detail 3s khi đang thi; phòng đóng nhận qua PUSH EXAM_ENDED và serverNow qua OP_PING 15s
  const { data: room, isLoading: isRoomLoading } = useRoomDetailQuery(roomId)
  const startAttemptMutation = useStartAttemptMutation()

  // Đọc trạng thái phiên thi đang lưu trên đĩa / store (giúp resume lại khi F5 hoặc rớt mạng)
  const activeAttemptId = useExamStore((s) => s.activeAttemptId)
  const activeRoomId = useExamStore((s) => s.activeRoomId)
  const cachedAttempt = useExamStore((s) => s.cachedAttempt)
  const startSession = useExamStore((s) => s.startSession)
  const setCachedAttempt = useExamStore((s) => s.setCachedAttempt)
  const syncServerClock = useExamStore((s) => s.syncServerClock)

  // Ưu tiên `room.id` đã tải từ server; nếu chưa có thì tạm dùng `numericRoomId` nếu là số nguyên dương
  const resolvedRoomId = room?.id ?? (Number.isInteger(numericRoomId) && numericRoomId > 0 ? numericRoomId : 0)
  // Chỉ dùng lại `activeAttemptId` (resume sau F5) khi nó khớp đúng phòng hiện tại
  const matchingAttemptId =
    activeAttemptId && activeRoomId === resolvedRoomId && resolvedRoomId > 0 ? activeAttemptId : null

  // Khi resume, gọi server tải lại chi tiết lượt thi; nếu mất mạng thì fallback sang `cachedAttempt`
  const { data: fetchedAttempt, isLoading: isAttemptLoading, isError: isAttemptError } = useAttemptResultQuery(matchingAttemptId)
  const attemptData = fetchedAttempt ?? (cachedAttempt?.attemptId === matchingAttemptId ? cachedAttempt : undefined)

  // Effect 1: Mỗi khi tải được bản mới nhất từ server, cập nhật bản sao `cachedAttempt`
  // xuống `useExamStore` (store tự persist để lần reload/mất mạng sau vẫn giữ nguyên đề thi)
  useEffect(() => {
    if (fetchedAttempt && fetchedAttempt.attemptId === matchingAttemptId) {
      setCachedAttempt(fetchedAttempt)
    }
  }, [fetchedAttempt, matchingAttemptId, setCachedAttempt])

  // `startedRoomRef`: chặn gọi `startAttempt` trùng lặp trong React StrictMode hoặc re-render
  const startedRoomRef = useRef<number | null>(null)
  // `autoSubmittedRef`: cờ đảm bảo chỉ tự động nộp bài đúng 1 lần khi hết giờ hoặc nhận broadcast đóng phòng
  const autoSubmittedRef = useRef(false)
  // `hydratedRef`: đánh dấu attempt nào đã được nạp đáp án ban đầu vào store cho `ExamRunner`
  const hydratedRef = useRef<number | null>(null)

  /**
   * Tạo URL trang tóm tắt kết quả sau khi nộp bài.
   *
   * @param id - Mã lượt làm bài (`attemptId`).
   * @returns Đường dẫn `/student/rooms/<roomId>/summary?attemptId=<id>`.
   */
  const resultUrlForAttempt = useCallback(
    (id: number) => `/student/rooms/${resolvedRoomId || roomId}/summary?attemptId=${id}`,
    [resolvedRoomId, roomId]
  )

  // Effect 2: Tự động khởi tạo lượt thi mới (hoặc tiếp tục từ server) khi vào phòng
  // mà trong `useExamStore` chưa có `matchingAttemptId` khớp phòng này
  useEffect(() => {
    // Chờ `room` tải xong; bỏ qua nếu đã có attempt đang chạy hoặc đã từng gọi start cho phòng này
    if (!room || matchingAttemptId || startedRoomRef.current === room.id) return
    startedRoomRef.current = room.id
    startAttemptMutation
      .mutateAsync({ roomId: room.id, mode: room.mode === 'PRACTICE' ? 'PRACTICE' : 'EXAM' })
      .then((res) => {
        // Nếu server báo lượt này đã kết thúc (`SUBMITTED`, `TIMED_OUT`...), chuyển thẳng sang trang kết quả
        if (res.status && res.status !== 'IN_PROGRESS') {
          navigate(resultUrlForAttempt(res.attemptId), { replace: true })
          return
        }
        // Khôi phục các đáp án và câu đánh dấu cờ đã lưu trên server (nếu có khi resume từ thiết bị/lần mở khác)
        const hydrated = extractInitialAnswersFromAttempt(res)
        // Khởi tạo phiên trong `useExamStore` (kèm tính lệch đồng hồ server và chọn deadline sớm hơn)
        startSession({
          attemptId: res.attemptId,
          roomId: room.id,
          durationSeconds: res.durationSeconds ?? room.durationSeconds,
          remainingSeconds: res.remainingSeconds,
          endsAt: pickEarlierIso(res.deadlineAt, room.endsAt) ?? null,
          serverNow: res.serverNow ?? room.serverNow,
          cachedAttempt: res,
          ...hydrated,
        })
        hydratedRef.current = res.attemptId
      })
      .catch((err) => {
        // Mở lại ref để người dùng có thể thử lại; báo lỗi và đưa về trang phòng thi
        startedRoomRef.current = null
        toast.error(err instanceof Error ? err.message : 'Không thể khởi tạo lượt thi từ máy chủ')
        navigate(`/student/rooms/${room.id}/waiting`, { replace: true })
      })
  }, [room, matchingAttemptId, startAttemptMutation, startSession, navigate, resultUrlForAttempt])

  // Xác định chế độ luyện tập từ thông tin phòng hoặc dữ liệu lượt làm bài
  const isPractice = room?.mode === 'PRACTICE' || attemptData?.mode === 'PRACTICE'

  // Mốc kết thúc hiệu lực: luyện tập không giới hạn giờ (`undefined`), thi chính thức lấy mốc sớm hơn
  // giữa hạn cá nhân (`attemptData.deadlineAt`) và giờ đóng phòng (`room.endsAt`)
  const effectiveEndsAt = useMemo(
    () => (isPractice ? undefined : pickEarlierIso(attemptData?.deadlineAt, room?.endsAt)),
    [isPractice, attemptData?.deadlineAt, room?.endsAt]
  )
  const effectiveEndsAtRef = useRef<string | undefined>(effectiveEndsAt)
  effectiveEndsAtRef.current = effectiveEndsAt

  // Effect 3: Hiệu chỉnh độ lệch đồng hồ (`clockOffsetMs`) khi có dữ liệu phòng hoặc bài thi mới
  useEffect(() => {
    if (matchingAttemptId && !isPractice && effectiveEndsAt) {
      syncServerClock({ endsAt: effectiveEndsAt, serverNow: room?.serverNow ?? attemptData?.serverNow })
    }
  }, [matchingAttemptId, isPractice, effectiveEndsAt, room?.serverNow, attemptData?.serverNow, syncServerClock])

  // Effect 4: Lắng nghe sự kiện PUSH đóng phòng (`EXAM_ENDED`) và đồng bộ bù khi `SERVER_RECONNECTED`
  useEffect(() => {
    return gatewayClient.onBroadcast((raw) => {
      if (!raw || typeof raw !== 'object') return
      const ev = raw as { eventType?: string; roomId?: number }

      if (
        ev.eventType === 'EXAM_ENDED' &&
        Number(ev.roomId) === resolvedRoomId &&
        matchingAttemptId &&
        !autoSubmittedRef.current
      ) {
        autoSubmittedRef.current = true
        toast.warning('Phòng thi đã kết thúc — đang chuyển tới trang kết quả')
        appendStudentExamLog({
          username: useAuthStore.getState().user?.username,
          roomId: resolvedRoomId,
          attemptId: matchingAttemptId,
          action: 'EXAM_SUBMIT_OK',
          detail: 'mode=FORCE event=EXAM_ENDED',
        })
        // Xóa cache IN_PROGRESS (staleTime 5 phút) để trang /summary tải kết quả AUTO_SUBMITTED mới nhất
        queryClient.removeQueries({ queryKey: queryKeys.attempts.detail(String(matchingAttemptId)) })
        void queryClient.invalidateQueries({ queryKey: queryKeys.attempts.all })
        void queryClient.invalidateQueries({ queryKey: queryKeys.rooms.detail(roomId) })
        navigate(resultUrlForAttempt(matchingAttemptId), { replace: true })
        return
      }

      if (ev.eventType === 'SERVER_RECONNECTED') {
        if (!isPractice && resolvedRoomId > 0) {
          void roomService
            .heartbeat(resolvedRoomId)
            .then((res) => {
              const targetEndsAt = effectiveEndsAtRef.current
              if (res.serverNow && targetEndsAt) {
                syncServerClock({ endsAt: targetEndsAt, serverNow: res.serverNow })
              }
            })
            .catch(() => {})
        }
        void queryClient.invalidateQueries({ queryKey: queryKeys.rooms.detail(roomId) })
        if (matchingAttemptId) {
          void queryClient.invalidateQueries({ queryKey: queryKeys.attempts.detail(String(matchingAttemptId)) })
        }
      }
    })
  }, [resolvedRoomId, roomId, matchingAttemptId, isPractice, syncServerClock, queryClient, navigate, resultUrlForAttempt])

  // Effect 5: Gửi heartbeat 15s (đồng thời đồng bộ serverNow) + báo rời tab (`TAB_SWITCH`) lên server
  useEffect(() => {
    if (!matchingAttemptId || isPractice || resolvedRoomId <= 0) return
    const sendHeartbeat = () => {
      void roomService
        .heartbeat(resolvedRoomId)
        .then((res) => {
          const targetEndsAt = effectiveEndsAtRef.current
          if (res.serverNow && targetEndsAt) {
            syncServerClock({ endsAt: targetEndsAt, serverNow: res.serverNow })
          }
        })
        .catch(() => {})
    }
    sendHeartbeat()
    const hbTimer = window.setInterval(sendHeartbeat, 15000)

    const onVisibilityChange = () => {
      if (document.visibilityState !== 'hidden') return
      appendStudentExamLog({
        username: useAuthStore.getState().user?.username,
        roomId: resolvedRoomId,
        attemptId: matchingAttemptId,
        action: 'TAB_SWITCH',
        detail: '-',
      })
      void attemptService.reportTabSwitch(matchingAttemptId).catch(() => {})
      toast.warning('Hệ thống đã ghi nhận thao tác rời cửa sổ thi!')
    }
    document.addEventListener('visibilitychange', onVisibilityChange)
    return () => {
      window.clearInterval(hbTimer)
      document.removeEventListener('visibilitychange', onVisibilityChange)
    }
  }, [matchingAttemptId, isPractice, resolvedRoomId, syncServerClock])

  // Cờ báo phòng đã kết thúc/hủy (hỗ trợ cả trạng thái viết hoa lẫn `'finished'`) để `ExamRunner` ép nộp
  const isRoomEnded = room?.status?.toUpperCase() === 'ENDED' || room?.status === 'finished' || room?.status?.toUpperCase() === 'CANCELLED'
  const roomTag = resolvedRoomId > 0 ? `#${resolvedRoomId}` : roomId

  return (
    // Ủy quyền toàn bộ giao diện làm bài, hàng đợi offline (`useExamOfflineSync`),
    // đồng hồ đếm ngược, lưu đáp án và xác nhận/tự động nộp bài cho `ExamRunner`
    <ExamRunner
      attemptId={matchingAttemptId}
      attemptData={attemptData}
      isLoading={(isRoomLoading || isAttemptLoading) && !attemptData}
      isError={isAttemptError && !attemptData}
      roomId={resolvedRoomId > 0 ? resolvedRoomId : null}
      fallbackDurationSeconds={room?.durationSeconds ?? 1800}
      endsAt={effectiveEndsAt}
      serverNow={room?.serverNow}
      title={room?.name ?? attemptData?.roomName ?? (isPractice ? 'Phòng luyện tập' : 'Bài thi trực tuyến')}
      badgeLabel={isPractice ? `Luyện tập · ${roomTag}` : `Phiên trực tuyến · ${roomTag}`}
      badgeTone={isPractice ? 'info' : 'accent'}
      loadingMessage="Đang đồng bộ đề thi từ máy chủ…"
      errorMessage="Không thể tải đề thi từ máy chủ"
      backTo={`/student/rooms/${roomId}/waiting`}
      backLabel="Quay lại phòng thi"
      resultUrlForAttempt={resultUrlForAttempt}
      submitLabel={isPractice ? 'Nộp bài luyện tập' : 'Nộp bài'}
      confirmTitle={isPractice ? 'Nộp bài luyện tập?' : 'Nộp bài thi?'}
      confirmVariant={isPractice ? 'primary' : 'danger'}
      confirmLabel="Xác nhận nộp bài"
      autoSubmitMessage="Hết giờ hoặc phòng thi đã đóng — bài đã được nộp"
      manualSubmitSuccessMessage={isPractice ? 'Đã nộp bài luyện tập' : 'Nộp bài thi thành công'}
      forceEnded={isRoomEnded}
      unlimitedTime={isPractice}
      allowRevealAnswer={isPractice}
      onAnswerError={(msg) => toast.error(msg)}
      hydratedRef={hydratedRef}
      autoSubmittedRef={autoSubmittedRef}
    />
  )
}
