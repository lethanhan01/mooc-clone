import { useCallback, useEffect, useRef } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { ExamRunner } from '@/components/exam/ExamRunner'
import { extractInitialAnswersFromAttempt } from '@/components/exam/exam-session.utils'
import { useAttemptResultQuery, useRoomDetailQuery, useStartAttemptMutation, useSubmitExamMutation } from '@/hooks/queries'
import { attemptService } from '@/services/attempt.service'
import { gatewayClient } from '@/services/gatewayClient'
import { useExamStore } from '@/stores/examStore'
import { toast } from '@/lib/toast'

export default function StudentLiveExamPage() {
  const { roomId = '' } = useParams()
  const navigate = useNavigate()

  const { data: room, isLoading: isRoomLoading } = useRoomDetailQuery(roomId, { polling: true })
  const startAttemptMutation = useStartAttemptMutation()
  const submitExamMutation = useSubmitExamMutation()

  const activeAttemptId = useExamStore((s) => s.activeAttemptId)
  const activeRoomCode = useExamStore((s) => s.activeRoomCode)
  const startSession = useExamStore((s) => s.startSession)
  const syncServerClock = useExamStore((s) => s.syncServerClock)

  const matchingAttemptId =
    activeAttemptId && activeRoomCode?.toUpperCase() === roomId.toUpperCase() ? activeAttemptId : null

  const { data: attemptData, isLoading: isAttemptLoading, isError: isAttemptError } = useAttemptResultQuery(matchingAttemptId)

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
          endsAt: res.deadlineAt ?? room.endsAt,
          serverNow: res.serverNow ?? room.serverNow,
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
    if (matchingAttemptId && room?.endsAt) {
      syncServerClock({ endsAt: room.endsAt, serverNow: room.serverNow })
    }
  }, [matchingAttemptId, room?.endsAt, room?.serverNow, syncServerClock])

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

  useEffect(() => {
    if (!matchingAttemptId) return
    const onVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        attemptService.reportTabSwitch(matchingAttemptId).catch(() => {})
        toast.warning('Hệ thống đã ghi nhận thao tác rời cửa sổ thi!')
      }
    }
    document.addEventListener('visibilitychange', onVisibilityChange)
    return () => document.removeEventListener('visibilitychange', onVisibilityChange)
  }, [matchingAttemptId])

  const isRoomEnded = room?.status?.toUpperCase() === 'ENDED' || room?.status === 'finished'

  return (
    <ExamRunner
      attemptId={matchingAttemptId}
      attemptData={attemptData}
      isLoading={isRoomLoading || isAttemptLoading}
      isError={isAttemptError}
      roomKey={resolvedCode}
      fallbackDurationSeconds={room?.durationSeconds ?? 1800}
      endsAt={room?.endsAt}
      serverNow={room?.serverNow}
      title={room?.name ?? attemptData?.roomName ?? 'Bài thi trực tuyến'}
      badgeLabel={`Phiên trực tuyến · ${resolvedCode}`}
      badgeTone="accent"
      badgeHint="Đáp án được tự động đồng bộ về SQLite máy chủ"
      loadingMessage="Đang đồng bộ đề thi từ máy chủ…"
      errorMessage="Không thể tải đề thi từ máy chủ"
      backTo={`/student/rooms/${roomId}/waiting`}
      backLabel="Quay lại phòng chờ"
      resultUrlForAttempt={resultUrlForAttempt}
      confirmTitle="Nộp bài thi?"
      confirmVariant="danger"
      confirmLabel="Xác nhận nộp bài"
      autoSubmitMessage="Hết thời gian làm bài — bài thi đã được nộp tự động"
      manualSubmitSuccessMessage="Nộp bài thi thành công"
      forceEnded={isRoomEnded}
      trackConfirmed
      onAnswerError={(msg) => toast.error(msg)}
      hydratedRef={hydratedRef}
      autoSubmittedRef={autoSubmittedRef}
    />
  )
}
