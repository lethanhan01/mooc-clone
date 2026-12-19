import { useCallback, useEffect, useRef } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { ExamRunner } from '@/components/exam/ExamRunner'
import { extractInitialAnswersFromAttempt } from '@/components/exam/exam-session.utils'
import { attemptService, gatewayClient, useAttemptResultQuery, useRoomDetailQuery, useStartAttemptMutation, useSubmitExamMutation } from '@/api'
import { useExamStore } from '@/store'
import { toast } from '@/utils/toast'

export default function StudentLiveExamPage() {
  const { roomId = '' } = useParams()
  const navigate = useNavigate()

  const { data: room, isLoading: isRoomLoading } = useRoomDetailQuery(roomId, { polling: true })
  const startAttemptMutation = useStartAttemptMutation()
  const submitExamMutation = useSubmitExamMutation()

  const activeAttemptId = useExamStore((s) => s.activeAttemptId)
  const activeRoomCode = useExamStore((s) => s.activeRoomCode)
  const cachedAttempt = useExamStore((s) => s.cachedAttempt)
  const startSession = useExamStore((s) => s.startSession)
  const setCachedAttempt = useExamStore((s) => s.setCachedAttempt)
  const syncServerClock = useExamStore((s) => s.syncServerClock)

  const matchingAttemptId =
    activeAttemptId && activeRoomCode?.toUpperCase() === roomId.toUpperCase() ? activeAttemptId : null

  const { data: fetchedAttempt, isLoading: isAttemptLoading, isError: isAttemptError } = useAttemptResultQuery(matchingAttemptId)
  const attemptData = fetchedAttempt ?? (cachedAttempt?.attemptId === matchingAttemptId ? cachedAttempt : undefined)

  useEffect(() => {
    if (fetchedAttempt && fetchedAttempt.attemptId === matchingAttemptId) {
      setCachedAttempt(fetchedAttempt)
    }
  }, [fetchedAttempt, matchingAttemptId, setCachedAttempt])

  const startedRoomRef = useRef<string | null>(null)
  const autoSubmittedRef = useRef(false)
  const hydratedRef = useRef<number | null>(null)
  const resolvedCode = room?.roomCode ?? roomId

  const resultUrlForAttempt = useCallback(
    (id: number) => `/student/rooms/${resolvedCode}/summary?attemptId=${id}`,
    [resolvedCode]
  )

  useEffect(() => {
    if (!room || matchingAttemptId || startedRoomRef.current === room.roomCode) return
    startedRoomRef.current = room.roomCode
    startAttemptMutation
      .mutateAsync({ roomCode: room.roomCode, mode: room.mode === 'PRACTICE' ? 'PRACTICE' : 'EXAM' })
      .then((res) => {
        if (res.status && res.status !== 'IN_PROGRESS') {
          navigate(resultUrlForAttempt(res.attemptId), { replace: true })
          return
        }
        const hydrated = extractInitialAnswersFromAttempt(res)
        startSession({
          attemptId: res.attemptId,
          roomCode: room.roomCode,
          durationSeconds: res.durationSeconds ?? room.durationSeconds,
          remainingSeconds: res.remainingSeconds,
          endsAt: res.deadlineAt ?? room.endsAt,
          serverNow: res.serverNow ?? room.serverNow,
          cachedAttempt: res,
          ...hydrated,
        })
        hydratedRef.current = res.attemptId
      })
      .catch((err) => {
        startedRoomRef.current = null
        toast.error(err instanceof Error ? err.message : 'Không thể khởi tạo lượt thi từ máy chủ')
      })
  }, [room, matchingAttemptId, startAttemptMutation, startSession, navigate, resultUrlForAttempt])

  useEffect(() => {
    if (matchingAttemptId && room?.mode !== 'PRACTICE' && room?.endsAt) {
      syncServerClock({ endsAt: room.endsAt, serverNow: room.serverNow })
    }
  }, [matchingAttemptId, room?.mode, room?.endsAt, room?.serverNow, syncServerClock])

  useEffect(() => {
    return gatewayClient.onBroadcast((raw) => {
      if (!raw || typeof raw !== 'object') return
      const ev = raw as { eventType?: string; roomCode?: string }
      if (
        (ev.eventType === 'FORCE_SUBMIT' || ev.eventType === 'EXAM_ENDED') &&
        ev.roomCode?.toUpperCase() === resolvedCode.toUpperCase() &&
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
  }, [resolvedCode, matchingAttemptId, submitExamMutation, navigate, resultUrlForAttempt])

  const isPractice = room?.mode === 'PRACTICE' || attemptData?.mode === 'PRACTICE'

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

  return (
    <ExamRunner
      attemptId={matchingAttemptId}
      attemptData={attemptData}
      isLoading={(isRoomLoading || isAttemptLoading) && !attemptData}
      isError={isAttemptError && !attemptData}
      roomKey={resolvedCode}
      fallbackDurationSeconds={room?.durationSeconds ?? 1800}
      endsAt={isPractice ? undefined : room?.endsAt}
      serverNow={room?.serverNow}
      title={room?.name ?? attemptData?.roomName ?? (isPractice ? 'Phòng luyện tập' : 'Bài thi trực tuyến')}
      badgeLabel={isPractice ? `Luyện tập · ${resolvedCode}` : `Phiên trực tuyến · ${resolvedCode}`}
      badgeTone={isPractice ? 'info' : 'accent'}
      badgeHint={isPractice ? 'Không giới hạn thời gian · Làm vô số lần · Có nút Xem đáp án' : 'Đáp án được tự động đồng bộ về máy chủ'}
      loadingMessage="Đang đồng bộ đề thi từ máy chủ…"
      errorMessage="Không thể tải đề thi từ máy chủ"
      backTo={`/student/rooms/${roomId}/waiting`}
      backLabel="Quay lại phòng chờ"
      resultUrlForAttempt={resultUrlForAttempt}
      submitLabel={isPractice ? 'Nộp bài luyện tập' : 'Nộp bài'}
      confirmTitle={isPractice ? 'Nộp bài luyện tập?' : 'Nộp bài thi?'}
      confirmVariant={isPractice ? 'primary' : 'danger'}
      confirmLabel="Xác nhận nộp bài"
      autoSubmitMessage="Phòng thi đã đóng — bài đã được nộp"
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
