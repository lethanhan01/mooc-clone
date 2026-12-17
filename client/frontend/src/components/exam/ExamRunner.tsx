import { useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Badge } from '@/components/ui/data-display'
import { Text } from '@/components/ui/typography'
import { ConfirmDialog } from '@/components/ui/overlay'
import { PageStateCard } from '@/components/shared/PageStateCard'
import { ExamShell } from '@/components/exam/ExamShell'
import { QuestionNavigator, type QuestionNavStatus } from '@/components/exam/QuestionNavigator'
import { QuestionRenderer } from '@/components/exam/QuestionRenderer'
import { extractInitialAnswersFromAttempt, isQuestionAnswered } from '@/components/exam/exam-session.utils'
import { useSubmitAnswerMutation, useSubmitExamMutation } from '@/hooks/queries'
import { attemptService } from '@/services/attempt.service'
import { useExamStore } from '@/stores/examStore'
import { formatDuration } from '@/lib/room-status'
import { toast } from '@/lib/toast'
import type { AttemptResultResponse } from '@/types'

export interface ExamRunnerProps {
  attemptId: number | null
  attemptData?: AttemptResultResponse
  isLoading: boolean
  isError?: boolean
  roomKey: string
  fallbackDurationSeconds: number
  endsAt?: string | null
  serverNow?: string | null
  title: string
  badgeLabel: string
  badgeTone: 'accent' | 'info'
  badgeHint: string
  loadingMessage: string
  errorMessage?: string
  backTo: string
  backLabel: string
  resultUrlForAttempt: (attemptId: number) => string
  submitLabel?: string
  confirmTitle: string
  confirmVariant?: 'primary' | 'danger'
  confirmLabel: string
  autoSubmitMessage: string
  manualSubmitSuccessMessage: string
  forceEnded?: boolean
  trackConfirmed?: boolean
  onAnswerError?: (message: string) => void
  hydratedRef: React.MutableRefObject<number | null>
  autoSubmittedRef: React.MutableRefObject<boolean>
}

/** Khung thi dùng chung cho cả thi trực tuyến (Live Exam) và luyện tập (Practice Exam). */
export function ExamRunner({
  attemptId,
  attemptData,
  isLoading,
  isError = false,
  roomKey,
  fallbackDurationSeconds,
  endsAt,
  serverNow,
  title,
  badgeLabel,
  badgeTone,
  badgeHint,
  loadingMessage,
  errorMessage,
  backTo,
  backLabel,
  resultUrlForAttempt,
  submitLabel = 'Nộp bài',
  confirmTitle,
  confirmVariant = 'danger',
  confirmLabel,
  autoSubmitMessage,
  manualSubmitSuccessMessage,
  forceEnded = false,
  trackConfirmed = false,
  onAnswerError,
  hydratedRef,
  autoSubmittedRef,
}: Readonly<ExamRunnerProps>) {
  const navigate = useNavigate()
  const submitAnswerMutation = useSubmitAnswerMutation()
  const submitExamMutation = useSubmitExamMutation()

  const {
    currentIndex,
    answers,
    multiAnswers,
    textAnswers,
    flaggedQuestionIds: flagged,
    remainingSeconds,
    startSession,
    selectAnswer: selectAnswerInStore,
    toggleMultiAnswer,
    setTextAnswer,
    toggleFlag,
    setCurrentIndex,
    decrementTimer,
  } = useExamStore()

  const [confirmOpen, setConfirmOpen] = useState(false)
  const [feedback, setFeedback] = useState<string | null>(null)
  const [confirmedIds, setConfirmedIds] = useState<number[]>([])
  const feedbackTimerRef = useRef<number | null>(null)

  useEffect(() => {
    if (!attemptData || hydratedRef.current === attemptData.attemptId) return
    if (attemptData.status !== 'IN_PROGRESS') {
      navigate(resultUrlForAttempt(attemptData.attemptId), { replace: true })
      return
    }
    const hydrated = extractInitialAnswersFromAttempt(attemptData)
    startSession({
      attemptId: attemptData.attemptId,
      roomCode: attemptData.roomCode ?? roomKey,
      durationSeconds: attemptData.durationSeconds ?? fallbackDurationSeconds,
      endsAt: attemptData.deadlineAt ?? endsAt,
      serverNow: attemptData.serverNow ?? serverNow,
      ...hydrated,
    })
    if (trackConfirmed) {
      setConfirmedIds(attemptData.answers.filter((a) => a.answeredAt).map((a) => a.questionId))
    }
    hydratedRef.current = attemptData.attemptId
  }, [attemptData, roomKey, fallbackDurationSeconds, endsAt, serverNow, trackConfirmed, startSession, navigate, resultUrlForAttempt, hydratedRef])

  useEffect(() => {
    if (!attemptId) return
    const id = window.setInterval(() => decrementTimer(), 1000)
    return () => window.clearInterval(id)
  }, [attemptId, decrementTimer])

  useEffect(() => {
    if (!attemptId || (!forceEnded && remainingSeconds !== 0) || autoSubmittedRef.current) return
    autoSubmittedRef.current = true
    submitExamMutation
      .mutateAsync(attemptId)
      .then((res) => {
        toast.warning(autoSubmitMessage)
        navigate(resultUrlForAttempt(res.attemptId))
      })
      .catch(() => {
        navigate(resultUrlForAttempt(attemptId))
      })
  }, [attemptId, remainingSeconds, forceEnded, autoSubmittedRef, submitExamMutation, autoSubmitMessage, navigate, resultUrlForAttempt])

  useEffect(() => {
    return () => {
      if (feedbackTimerRef.current !== null) window.clearTimeout(feedbackTimerRef.current)
    }
  }, [])

  const questions = useMemo(() => attemptData?.questions ?? [], [attemptData])

  if (isLoading || !attemptId || questions.length === 0) {
    return (
      <PageStateCard
        message={isError && errorMessage ? errorMessage : loadingMessage}
        backTo={isError || !isLoading ? backTo : undefined}
        backLabel={backLabel}
      />
    )
  }

  const currentQuestion = questions[currentIndex] ?? questions[0]
  const answeredCount = questions.filter((q) =>
    isQuestionAnswered(q.id, q.questionType, answers, multiAnswers, textAnswers)
  ).length

  function navStatus(index: number, questionId: number, qtype?: string): QuestionNavStatus {
    if (index === currentIndex) return 'current'
    if (flagged.includes(questionId)) return 'flagged'
    if (trackConfirmed && confirmedIds.includes(questionId)) return 'confirmed'
    if (isQuestionAnswered(questionId, qtype, answers, multiAnswers, textAnswers)) return 'answered'
    return 'unanswered'
  }

  function persistAnswer(payload: {
    questionId: number
    selectedOptionId?: number | null
    selectedOptionIds?: number[]
    answerText?: string
  }) {
    if (!attemptId) return
    setFeedback('Đã ghi nhận đáp án (Answer submitted)')
    if (feedbackTimerRef.current !== null) window.clearTimeout(feedbackTimerRef.current)
    feedbackTimerRef.current = window.setTimeout(() => setFeedback(null), 2500)

    submitAnswerMutation.mutate(
      { attemptId, payload },
      {
        onSuccess: () => {
          if (trackConfirmed) {
            setConfirmedIds((prev) => (prev.includes(payload.questionId) ? prev : [...prev, payload.questionId]))
          }
        },
        onError: (err) => {
          onAnswerError?.(err instanceof Error ? err.message : 'Không thể lưu đáp án lên máy chủ')
        },
      }
    )
  }

  async function handleManualSubmit() {
    setConfirmOpen(false)
    if (!attemptId) return
    try {
      const res = await submitExamMutation.mutateAsync(attemptId)
      toast.success(manualSubmitSuccessMessage)
      navigate(resultUrlForAttempt(res.attemptId))
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Có lỗi khi nộp bài. Vui lòng thử lại.')
    }
  }

  return (
    <ExamShell
      title={title}
      subtitle={`Câu ${currentIndex + 1}/${questions.length} · Đã trả lời ${answeredCount}`}
      timerLabel={formatDuration(remainingSeconds)}
      timerUrgent={remainingSeconds < 60}
      onSubmitClick={() => setConfirmOpen(true)}
      submitLabel={submitLabel}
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
      <header className="flex flex-wrap items-center gap-2">
        <Badge tone={badgeTone} size="sm">
          {badgeLabel}
        </Badge>
        <Text size="xs" tone="muted">
          {badgeHint}
        </Text>
      </header>

      <QuestionRenderer
        question={currentQuestion}
        questionIndex={currentIndex}
        totalQuestions={questions.length}
        selectedOptionId={answers[currentQuestion.id]}
        selectedOptionIds={multiAnswers[currentQuestion.id] ?? []}
        answerText={textAnswers[currentQuestion.id] ?? ''}
        isFlagged={flagged.includes(currentQuestion.id)}
        onSelectSingle={(optionId) => {
          selectAnswerInStore(currentQuestion.id, optionId)
          persistAnswer({ questionId: currentQuestion.id, selectedOptionId: optionId })
        }}
        onToggleMulti={(optionId) => {
          const current = multiAnswers[currentQuestion.id] ?? []
          const nextIds = current.includes(optionId) ? current.filter((id) => id !== optionId) : [...current, optionId]
          toggleMultiAnswer(currentQuestion.id, optionId)
          persistAnswer({ questionId: currentQuestion.id, selectedOptionIds: nextIds })
        }}
        onChangeText={(txt) => setTextAnswer(currentQuestion.id, txt)}
        onSubmitText={() => persistAnswer({ questionId: currentQuestion.id, answerText: textAnswers[currentQuestion.id] ?? '' })}
        onPrev={() => setCurrentIndex(currentIndex - 1)}
        onNext={() => setCurrentIndex(currentIndex + 1)}
        onToggleFlag={() => {
          const nextFlagged = !flagged.includes(currentQuestion.id)
          toggleFlag(currentQuestion.id)
          if (attemptId) {
            attemptService.toggleFlag(attemptId, currentQuestion.id, nextFlagged).catch(() => {})
          }
        }}
      />

      <ConfirmDialog
        open={confirmOpen}
        onClose={() => setConfirmOpen(false)}
        onConfirm={handleManualSubmit}
        title={confirmTitle}
        description={`Bạn đã trả lời ${answeredCount}/${questions.length} câu hỏi. Sau khi nộp, hệ thống sẽ chấm điểm.`}
        variant={confirmVariant}
        confirmLabel={confirmLabel}
      />
    </ExamShell>
  )
}
