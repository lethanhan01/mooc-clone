import { useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { Card, Badge } from '@/components/ui/data-display'
import { ButtonLink } from '@/components/ui/actions'
import { Text } from '@/components/ui/typography'
import { ConfirmDialog } from '@/components/ui/overlay'
import { ExamShell } from '@/components/exam/ExamShell'
import { QuestionNavigator, type QuestionNavStatus } from '@/components/exam/QuestionNavigator'
import { QuestionRenderer } from '@/components/exam/QuestionRenderer'
import {
  extractInitialAnswersFromAttempt,
  isQuestionAnswered,
} from '@/components/exam/exam-session.utils'
import {
  useAttemptResultQuery,
  useRoomDetailQuery,
  useStartAttemptMutation,
  useSubmitAnswerMutation,
  useSubmitExamMutation,
} from '@/hooks/queries'
import { gatewayClient } from '@/services/gatewayClient'
import { useExamStore } from '@/stores/examStore'
import { formatDuration } from '@/lib/room-status'
import { toast } from '@/lib/toast'

export default function StudentLiveExamPage() {
  const { roomId = '' } = useParams()
  const navigate = useNavigate()

  const { data: room, isLoading: isRoomLoading } = useRoomDetailQuery(roomId, { polling: true })
  const startAttemptMutation = useStartAttemptMutation()
  const submitAnswerMutation = useSubmitAnswerMutation()
  const submitExamMutation = useSubmitExamMutation()

  const {
    activeAttemptId,
    activeRoomCode,
    currentIndex,
    answers,
    multiAnswers,
    textAnswers,
    flaggedQuestionIds: flagged,
    remainingSeconds,
    startSession,
    syncServerClock,
    selectAnswer: selectAnswerInStore,
    toggleMultiAnswer,
    setTextAnswer,
    toggleFlag,
    setCurrentIndex,
    decrementTimer,
  } = useExamStore()

  const matchingAttemptId =
    activeAttemptId && activeRoomCode?.toUpperCase() === roomId.toUpperCase()
      ? activeAttemptId
      : null

  const {
    data: attemptData,
    isLoading: isAttemptLoading,
    isError: isAttemptError,
  } = useAttemptResultQuery(matchingAttemptId)

  const [confirmOpen, setConfirmOpen] = useState(false)
  const [feedback, setFeedback] = useState<string | null>(null)
  const [confirmedIds, setConfirmedIds] = useState<number[]>([])
  const startedRoomRef = useRef<string | null>(null)
  const autoSubmitted = useRef(false)
  const hydratedRef = useRef<number | null>(null)

  useEffect(() => {
    if (!room || matchingAttemptId || startedRoomRef.current === room.roomCode) return
    startedRoomRef.current = room.roomCode
    startAttemptMutation
      .mutateAsync({
        roomCode: room.roomCode,
        mode: room.mode === 'PRACTICE' ? 'PRACTICE' : 'EXAM',
      })
      .then((res) => {
        if (res.status && res.status !== 'IN_PROGRESS') {
          navigate(`/student/rooms/${room.roomCode}/summary?attemptId=${res.attemptId}`, {
            replace: true,
          })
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
        setConfirmedIds(res.answers.filter((a) => a.answeredAt).map((a) => a.questionId))
        hydratedRef.current = res.attemptId
      })
      .catch((err) => {
        startedRoomRef.current = null
        toast.error(err instanceof Error ? err.message : 'Không thể khởi tạo lượt thi từ máy chủ')
      })
  }, [room, matchingAttemptId, startAttemptMutation, startSession, navigate])

  useEffect(() => {
    if (!attemptData || hydratedRef.current === attemptData.attemptId) return
    if (attemptData.status !== 'IN_PROGRESS') {
      navigate(`/student/rooms/${room?.roomCode ?? roomId}/summary?attemptId=${attemptData.attemptId}`, {
        replace: true,
      })
      return
    }
    const hydrated = extractInitialAnswersFromAttempt(attemptData)
    startSession({
      attemptId: attemptData.attemptId,
      roomCode: attemptData.roomCode ?? roomId,
      durationSeconds: attemptData.durationSeconds ?? room?.durationSeconds ?? 1800,
      endsAt: attemptData.deadlineAt ?? room?.endsAt,
      serverNow: attemptData.serverNow ?? room?.serverNow,
      ...hydrated,
    })
    setConfirmedIds(attemptData.answers.filter((a) => a.answeredAt).map((a) => a.questionId))
    hydratedRef.current = attemptData.attemptId
  }, [attemptData, room?.durationSeconds, room?.endsAt, room?.serverNow, room?.roomCode, roomId, startSession, navigate])

  useEffect(() => {
    if (matchingAttemptId && room?.endsAt) {
      syncServerClock({ endsAt: room.endsAt, serverNow: room.serverNow })
    }
  }, [matchingAttemptId, room?.endsAt, room?.serverNow, syncServerClock])

  useEffect(() => {
    if (!matchingAttemptId) return
    const id = window.setInterval(() => decrementTimer(), 1000)
    return () => window.clearInterval(id)
  }, [matchingAttemptId, decrementTimer])

  useEffect(() => {
    const unsubscribe = gatewayClient.onBroadcast((raw) => {
      if (!raw || typeof raw !== 'object') return
      const ev = raw as { eventType?: string; roomCode?: string }
      if (
        (ev.eventType === 'FORCE_SUBMIT' || ev.eventType === 'EXAM_ENDED') &&
        ev.roomCode?.toUpperCase() === (room?.roomCode ?? roomId).toUpperCase() &&
        matchingAttemptId &&
        !autoSubmitted.current
      ) {
        autoSubmitted.current = true
        toast.warning('Phòng thi đã kết thúc — bài thi đang được nộp tự động')
        submitExamMutation
          .mutateAsync(matchingAttemptId)
          .then((res) => {
            navigate(`/student/rooms/${room?.roomCode ?? roomId}/summary?attemptId=${res.attemptId}`)
          })
          .catch(() => {
            navigate(`/student/rooms/${room?.roomCode ?? roomId}/summary?attemptId=${matchingAttemptId}`)
          })
      }
    })
    return unsubscribe
  }, [room?.roomCode, roomId, matchingAttemptId, submitExamMutation, navigate])

  const isRoomEnded = room?.status?.toUpperCase() === 'ENDED' || room?.status === 'finished'

  useEffect(() => {
    if (matchingAttemptId && (remainingSeconds === 0 || isRoomEnded) && !autoSubmitted.current) {
      autoSubmitted.current = true
      submitExamMutation
        .mutateAsync(matchingAttemptId)
        .then((res) => {
          toast.warning('Hết thời gian làm bài — bài thi đã được nộp tự động')
          navigate(`/student/rooms/${room?.roomCode ?? roomId}/summary?attemptId=${res.attemptId}`)
        })
        .catch(() => {
          navigate(`/student/rooms/${room?.roomCode ?? roomId}/summary?attemptId=${matchingAttemptId}`)
        })
    }
  }, [remainingSeconds, isRoomEnded, matchingAttemptId, submitExamMutation, navigate, room, roomId])

  const questions = useMemo(() => attemptData?.questions ?? [], [attemptData])

  if (isRoomLoading || isAttemptLoading || !matchingAttemptId || questions.length === 0) {
    return (
      <Card as="section" className="space-y-3 rounded-xl border-line-subtle bg-surface-card p-8 text-center shadow-none">
        <Text tone="muted">
          {isAttemptError ? 'Không thể tải đề thi từ máy chủ' : 'Đang đồng bộ đề thi từ máy chủ…'}
        </Text>
        {isAttemptError ? (
          <ButtonLink to={`/student/rooms/${roomId}/waiting`} variant="outline" size="sm">
            Quay lại phòng chờ
          </ButtonLink>
        ) : null}
      </Card>
    )
  }

  const currentQuestion = questions[currentIndex] ?? questions[0]
  const answeredCount = questions.filter((q) =>
    isQuestionAnswered(q.id, q.questionType, answers, multiAnswers, textAnswers)
  ).length

  function navStatus(index: number, questionId: number, qtype?: string): QuestionNavStatus {
    if (index === currentIndex) return 'current'
    if (flagged.includes(questionId)) return 'flagged'
    if (confirmedIds.includes(questionId)) return 'confirmed'
    if (isQuestionAnswered(questionId, qtype, answers, multiAnswers, textAnswers)) return 'answered'
    return 'unanswered'
  }

  function showSavedFeedback() {
    setFeedback('Đã ghi nhận đáp án (Answer submitted)')
    window.setTimeout(() => setFeedback(null), 2500)
  }

  function persistAnswer(payload: {
    questionId: number
    selectedOptionId?: number | null
    selectedOptionIds?: number[]
    answerText?: string
  }) {
    if (!matchingAttemptId) return
    showSavedFeedback()
    submitAnswerMutation.mutate(
      { attemptId: matchingAttemptId, payload },
      {
        onSuccess: () => {
          setConfirmedIds((prev) =>
            prev.includes(payload.questionId) ? prev : [...prev, payload.questionId]
          )
        },
        onError: (err) => {
          toast.error(err instanceof Error ? err.message : 'Không thể lưu đáp án lên máy chủ')
        },
      }
    )
  }

  function handleSelectSingle(optionId: number) {
    selectAnswerInStore(currentQuestion.id, optionId)
    persistAnswer({ questionId: currentQuestion.id, selectedOptionId: optionId })
  }

  function handleToggleMulti(optionId: number) {
    const current = multiAnswers[currentQuestion.id] ?? []
    const nextIds = current.includes(optionId)
      ? current.filter((id) => id !== optionId)
      : [...current, optionId]
    toggleMultiAnswer(currentQuestion.id, optionId)
    persistAnswer({ questionId: currentQuestion.id, selectedOptionIds: nextIds })
  }

  function handleSaveFillText() {
    const val = textAnswers[currentQuestion.id] ?? ''
    persistAnswer({ questionId: currentQuestion.id, answerText: val })
  }

  async function handleSubmitExam() {
    setConfirmOpen(false)
    if (!matchingAttemptId) return
    try {
      const res = await submitExamMutation.mutateAsync(matchingAttemptId)
      toast.success('Nộp bài thi thành công')
      navigate(`/student/rooms/${room?.roomCode ?? roomId}/summary?attemptId=${res.attemptId}`)
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Có lỗi khi nộp bài thi. Vui lòng thử lại.')
    }
  }

  return (
    <ExamShell
      title={room?.name ?? attemptData?.roomName ?? 'Bài thi trực tuyến'}
      subtitle={`Câu ${currentIndex + 1}/${questions.length} · Đã trả lời ${answeredCount}`}
      timerLabel={formatDuration(remainingSeconds)}
      timerUrgent={remainingSeconds < 60}
      onSubmitClick={() => setConfirmOpen(true)}
      feedback={feedback}
      navigator={
        <QuestionNavigator
          items={questions.map((item, i) => ({
            id: item.id,
            status: navStatus(i, item.id, item.questionType),
          }))}
          onSelect={setCurrentIndex}
        />
      }
    >
      {/* rogym-convention-exempt: NO_NONSEMANTIC_TAGS [Live badge row] */}
      <div className="flex flex-wrap items-center gap-2">
        <Badge tone="accent" size="sm">
          Phiên trực tuyến · {room?.roomCode ?? roomId}
        </Badge>
        <Text size="xs" tone="muted">
          Đáp án được tự động đồng bộ về SQLite máy chủ
        </Text>
      </div>

      <QuestionRenderer
        question={currentQuestion}
        questionIndex={currentIndex}
        totalQuestions={questions.length}
        selectedOptionId={answers[currentQuestion.id]}
        selectedOptionIds={multiAnswers[currentQuestion.id] ?? []}
        answerText={textAnswers[currentQuestion.id] ?? ''}
        isFlagged={flagged.includes(currentQuestion.id)}
        onSelectSingle={handleSelectSingle}
        onToggleMulti={handleToggleMulti}
        onChangeText={(txt) => setTextAnswer(currentQuestion.id, txt)}
        onSubmitText={handleSaveFillText}
        onPrev={() => setCurrentIndex(currentIndex - 1)}
        onNext={() => setCurrentIndex(currentIndex + 1)}
        onToggleFlag={() => toggleFlag(currentQuestion.id)}
      />

      <ConfirmDialog
        open={confirmOpen}
        onClose={() => setConfirmOpen(false)}
        onConfirm={handleSubmitExam}
        title="Nộp bài thi?"
        description={`Bạn đã trả lời ${answeredCount}/${questions.length} câu hỏi. Sau khi nộp, hệ thống sẽ chấm điểm.`}
        variant="danger"
        confirmLabel="Xác nhận nộp bài"
      />
    </ExamShell>
  )
}
