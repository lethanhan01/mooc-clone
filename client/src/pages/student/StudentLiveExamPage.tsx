import { useCallback, useEffect, useMemo, useRef } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { ExamRunner } from '@/components/exam/ExamRunner'
import { extractInitialAnswersFromAttempt } from '@/components/exam/exam-session.utils'
import { attemptService, gatewayClient, useAttemptResultQuery, useRoomDetailQuery, useStartAttemptMutation, useSubmitExamMutation } from '@/api'
import { useExamStore } from '@/store'
import { toast } from '@/utils/toast'

function pickEarlierIso(a?: string | null, b?: string | null): string | undefined {
  const aMs = a ? Date.parse(a) : Number.NaN
  const bMs = b ? Date.parse(b) : Number.NaN
  if (Number.isFinite(aMs) && Number.isFinite(bMs)) return aMs <= bMs ? a! : b!
  if (Number.isFinite(aMs)) return a!
  if (Number.isFinite(bMs)) return b!
  return undefined
}

export default function StudentLiveExamPage() {
  const { roomId = '' } = useParams()
  const numericRoomId = Number(roomId)
  const navigate = useNavigate()

  const { data: room, isLoading: isRoomLoading } = useRoomDetailQuery(roomId, { polling: true })
  const startAttemptMutation = useStartAttemptMutation()
  const submitExamMutation = useSubmitExamMutation()

  const activeAttemptId = useExamStore((s) => s.activeAttemptId)
  const activeRoomId = useExamStore((s) => s.activeRoomId)
  const cachedAttempt = useExamStore((s) => s.cachedAttempt)
  const startSession = useExamStore((s) => s.startSession)
  const setCachedAttempt = useExamStore((s) => s.setCachedAttempt)
  const syncServerClock = useExamStore((s) => s.syncServerClock)

  const resolvedRoomId = room?.id ?? (Number.isInteger(numericRoomId) && numericRoomId > 0 ? numericRoomId : 0)
  const matchingAttemptId =
    activeAttemptId && activeRoomId === resolvedRoomId && resolvedRoomId > 0 ? activeAttemptId : null

  const { data: fetchedAttempt, isLoading: isAttemptLoading, isError: isAttemptError } = useAttemptResultQuery(matchingAttemptId)
  const attemptData = fetchedAttempt ?? (cachedAttempt?.attemptId === matchingAttemptId ? cachedAttempt : undefined)

  useEffect(() => {
    if (fetchedAttempt && fetchedAttempt.attemptId === matchingAttemptId) {
      setCachedAttempt(fetchedAttempt)
    }
  }, [fetchedAttempt, matchingAttemptId, setCachedAttempt])

  const startedRoomRef = useRef<number | null>(null)
  const autoSubmittedRef = useRef(false)
  const hydratedRef = useRef<number | null>(null)

  const resultUrlForAttempt = useCallback(
    (id: number) => `/student/rooms/${resolvedRoomId || roomId}/summary?attemptId=${id}`,
    [resolvedRoomId, roomId]
  )

  useEffect(() => {
    if (!room || matchingAttemptId || startedRoomRef.current === room.id) return
    startedRoomRef.current = room.id
    startAttemptMutation
      .mutateAsync({ roomId: room.id, mode: room.mode === 'PRACTICE' ? 'PRACTICE' : 'EXAM' })
      .then((res) => {
        if (res.status && res.status !== 'IN_PROGRESS') {
          navigate(resultUrlForAttempt(res.attemptId), { replace: true })
          return
        }
        const hydrated = extractInitialAnswersFromAttempt(res)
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
        startedRoomRef.current = null
        toast.error(err instanceof Error ? err.message : 'Không thể khởi tạo lượt thi từ máy chủ')
        navigate(`/student/rooms/${room.id}/waiting`, { replace: true })
      })
  }, [room, matchingAttemptId, startAttemptMutation, startSession, navigate, resultUrlForAttempt])

  const isPractice = room?.mode === 'PRACTICE' || attemptData?.mode === 'PRACTICE'

  const effectiveEndsAt = useMemo(
    () => (isPractice ? undefined : pickEarlierIso(attemptData?.deadlineAt, room?.endsAt)),
    [isPractice, attemptData?.deadlineAt, room?.endsAt]
  )

  useEffect(() => {
    if (matchingAttemptId && !isPractice && effectiveEndsAt) {
      syncServerClock({ endsAt: effectiveEndsAt, serverNow: room?.serverNow ?? attemptData?.serverNow })
    }
  }, [matchingAttemptId, isPractice, effectiveEndsAt, room?.serverNow, attemptData?.serverNow, syncServerClock])

  useEffect(() => {
    return gatewayClient.onBroadcast((raw) => {
      if (!raw || typeof raw !== 'object') return
      const ev = raw as { eventType?: string; roomId?: number }
      if (
        (ev.eventType === 'FORCE_SUBMIT' || ev.eventType === 'EXAM_ENDED') &&
        Number(ev.roomId) === resolvedRoomId &&
        matchingAttemptId &&
        !autoSubmittedRef.current
      ) {
        autoSubmittedRef.current = true
        toast.warning('Phòng thi đã kết thúc — bài thi đang được nộp tự động')
        submitExamMutation
          .mutateAsync(matchingAttemptId)
          .then((res) => navigate(resultUrlForAttempt(res.attemptId)))
          .catch(() => navigate(resultUrlForAttempt(matchingAttemptId)))
      }
    })
  }, [resolvedRoomId, matchingAttemptId, submitExamMutation, navigate, resultUrlForAttempt])

  useEffect(() => {
    if (!matchingAttemptId || isPractice) return
    const onVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        attemptService.reportTabSwitch(matchingAttemptId).catch(() => {})
        toast.warning('Hệ thống đã ghi nhận thao tác rời cửa sổ thi!')
      }
    }
    document.addEventListener('visibilitychange', onVisibilityChange)
    return () => document.removeEventListener('visibilitychange', onVisibilityChange)
  }, [matchingAttemptId, isPractice])

  const isRoomEnded = room?.status?.toUpperCase() === 'ENDED' || room?.status === 'finished' || room?.status?.toUpperCase() === 'CANCELLED'
  const roomTag = resolvedRoomId > 0 ? `#${resolvedRoomId}` : roomId

  return (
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
      badgeHint={isPractice ? 'Không giới hạn thời lượng riêng · Làm nhiều lần · Có nút Xem đáp án' : 'Đáp án được tự động đồng bộ về máy chủ'}
      loadingMessage="Đang đồng bộ đề thi từ máy chủ…"
      errorMessage="Không thể tải đề thi từ máy chủ"
      backTo={`/student/rooms/${roomId}/waiting`}
      backLabel="Quay lại phòng chờ"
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
      trackConfirmed
      onAnswerError={(msg) => toast.error(msg)}
      hydratedRef={hydratedRef}
      autoSubmittedRef={autoSubmittedRef}
    />
  )
}
