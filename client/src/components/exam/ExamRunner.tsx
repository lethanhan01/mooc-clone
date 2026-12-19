import { type RefObject, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Badge } from '@/components/ui/Badge'
import { Text } from '@/components/ui/Typography'
import { ConfirmDialog } from '@/components/ui/ConfirmDialog'
import { PageStateCard } from '@/components/shared/PageStateCard'
import { ExamShell } from '@/components/exam/ExamShell'
import { QuestionNavigator, type QuestionNavStatus } from '@/components/exam/QuestionNavigator'
import { QuestionRenderer } from '@/components/exam/QuestionRenderer'
import { extractInitialAnswersFromAttempt, isQuestionAnswered } from '@/components/exam/exam-session.utils'
import { isOfflineConnectError, useExamOfflineSync } from '@/components/exam/useExamOfflineSync'
import { attemptService, useSubmitAnswerMutation, useSubmitExamMutation } from '@/api'
import { useExamStore } from '@/store'
import { formatDuration } from '@/utils/room-status'
import { toast } from '@/utils/toast'
import type { AttemptResultResponse } from '@/types'

export interface ExamRunnerProps {
  attemptId: number | null
  attemptData?: AttemptResultResponse
  isLoading: boolean
  isError?: boolean
  roomId: number | null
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
  unlimitedTime?: boolean
  allowRevealAnswer?: boolean
  trackConfirmed?: boolean
  onAnswerError?: (message: string) => void
  hydratedRef: RefObject<number | null>
  autoSubmittedRef: RefObject<boolean>
}

/** Khung thi dùng chung cho cả thi trực tuyến (Live Exam) và luyện tập (Practice Exam). */
export function ExamRunner({
  attemptId,
  attemptData,
  isLoading,
  isError = false,
  roomId,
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
  unlimitedTime = false,
  allowRevealAnswer = false,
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
    flaggedQuestionIds: flagged,
    remainingSeconds,
    pendingSubmitAttemptId,
    startSession,
    selectAnswer: selectAnswerInStore,
    toggleMultiAnswer,
    toggleFlag,
    setCurrentIndex,
    decrementTimer,
    queuePendingAnswer,
    clearPendingAnswer,
    queuePendingFlag,
    clearPendingFlag,
    setPendingSubmit,
  } = useExamStore()

  const [confirmOpen, setConfirmOpen] = useState(false)
  const [feedback, setFeedback] = useState<string | null>(null)
  const [confirmedIds, setConfirmedIds] = useState<number[]>([])
  const [revealedIds, setRevealedIds] = useState<number[]>([])
  const feedbackTimerRef = useRef<number | null>(null)

  const handleAnswerSynced = useCallback(
    (questionId: number) => {
      if (!trackConfirmed) return
      setConfirmedIds((prev) => (prev.includes(questionId) ? prev : [...prev, questionId]))
    },
    [trackConfirmed]
  )

  const { flushPendingSync } = useExamOfflineSync({
    attemptId,
    resultUrlForAttempt,
    onAnswerSynced: handleAnswerSynced,
  })

  useEffect(() => {
    if (!attemptData || hydratedRef.current === attemptData.attemptId) return
    if (attemptData.status !== 'IN_PROGRESS') {
      navigate(resultUrlForAttempt(attemptData.attemptId), { replace: true })
      return
    }
    const hydrated = extractInitialAnswersFromAttempt(attemptData)
    startSession({
      attemptId: attemptData.attemptId,
      roomId: attemptData.roomId ?? roomId,
      durationSeconds: attemptData.durationSeconds ?? fallbackDurationSeconds,
      endsAt: attemptData.deadlineAt ?? endsAt,
      serverNow: attemptData.serverNow ?? serverNow,
      cachedAttempt: attemptData,
      ...hydrated,
    })
    if (trackConfirmed) {
      setConfirmedIds(attemptData.answers.filter((a) => a.answeredAt).map((a) => a.questionId))
    }
    hydratedRef.current = attemptData.attemptId
  }, [attemptData, roomId, fallbackDurationSeconds, endsAt, serverNow, trackConfirmed, startSession, navigate, resultUrlForAttempt, hydratedRef])

  useEffect(() => {
    if (!attemptId || unlimitedTime) return
    const id = window.setInterval(() => decrementTimer(), 1000)
    return () => window.clearInterval(id)
  }, [attemptId, unlimitedTime, decrementTimer])

  useEffect(() => {
    if (!attemptId || (!forceEnded && (unlimitedTime || remainingSeconds !== 0)) || autoSubmittedRef.current) return
    autoSubmittedRef.current = true
    async function runAutoSubmit(targetAttemptId: number) {
      const synced = await flushPendingSync(targetAttemptId, false)
      if (!synced) {
        setPendingSubmit(targetAttemptId)
        toast.warning('Hết thời gian trong lúc mất kết nối — bài làm đã lưu trên máy và sẽ tự nộp khi kết nối lại')
        return
      }
      try {
        const res = await submitExamMutation.mutateAsync(targetAttemptId)
        setPendingSubmit(null)
        toast.warning(autoSubmitMessage)
        navigate(resultUrlForAttempt(res.attemptId))
      } catch (err) {
        if (isOfflineConnectError(err)) {
          setPendingSubmit(targetAttemptId)
          toast.warning('Mất kết nối server — bài làm đã lưu trên máy và sẽ tự nộp khi kết nối lại')
        } else {
          navigate(resultUrlForAttempt(targetAttemptId))
        }
      }
    }
    void runAutoSubmit(attemptId)
  }, [attemptId, remainingSeconds, forceEnded, unlimitedTime, autoSubmittedRef, submitExamMutation, autoSubmitMessage, navigate, resultUrlForAttempt, flushPendingSync, setPendingSubmit])

  useEffect(() => {
    return () => {
      if (feedbackTimerRef.current !== null) window.clearTimeout(feedbackTimerRef.current)
    }
  }, [])

  const questions = useMemo(() => attemptData?.questions ?? [], [attemptData])

  if ((isLoading && !attemptData) || !attemptId || questions.length === 0) {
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
    isQuestionAnswered(q.id, q.questionType, answers, multiAnswers)
  ).length

  function navStatus(index: number, questionId: number, qtype?: string): QuestionNavStatus {
    if (index === currentIndex) return 'current'
    if (flagged.includes(questionId)) return 'flagged'
    if (trackConfirmed && confirmedIds.includes(questionId)) return 'confirmed'
    if (isQuestionAnswered(questionId, qtype, answers, multiAnswers)) return 'answered'
    return 'unanswered'
  }

  function persistAnswer(payload: {
    questionId: number
    selectedOptionId?: number | null
    selectedOptionIds?: number[]
  }) {
    if (!attemptId) return
    queuePendingAnswer(payload)
    setFeedback('Đã lưu đáp án trên máy')
    if (feedbackTimerRef.current !== null) window.clearTimeout(feedbackTimerRef.current)
    feedbackTimerRef.current = window.setTimeout(() => setFeedback(null), 2500)

    submitAnswerMutation.mutate(
      { attemptId, payload },
      {
        onSuccess: () => {
          clearPendingAnswer(payload.questionId)
          setFeedback('Đã đồng bộ đáp án lên server')
          if (trackConfirmed) {
            setConfirmedIds((prev) => (prev.includes(payload.questionId) ? prev : [...prev, payload.questionId]))
          }
        },
        onError: (err) => {
          if (isOfflineConnectError(err)) {
            setFeedback('Mất kết nối — Đáp án đã lưu trên máy, sẽ tự đồng bộ')
            return
          }
          onAnswerError?.(err instanceof Error ? err.message : 'Không thể lưu đáp án lên máy chủ')
        },
      }
    )
  }

  async function handleManualSubmit() {
    setConfirmOpen(false)
    if (!attemptId) return
    try {
      const synced = await flushPendingSync(attemptId, false)
      if (!synced) {
        setPendingSubmit(attemptId)
        toast.warning('Mất kết nối server — bài làm và yêu cầu nộp đã lưu trên máy, sẽ tự chấm khi có mạng')
        return
      }
      const res = await submitExamMutation.mutateAsync(attemptId)
      setPendingSubmit(null)
      toast.success(manualSubmitSuccessMessage)
      navigate(resultUrlForAttempt(res.attemptId))
    } catch (err) {
      if (isOfflineConnectError(err)) {
        setPendingSubmit(attemptId)
        toast.warning('Mất kết nối server — bài làm và yêu cầu nộp đã lưu trên máy, sẽ tự chấm khi có mạng')
      } else {
        toast.error(err instanceof Error ? err.message : 'Có lỗi khi nộp bài. Vui lòng thử lại.')
      }
    }
  }

  return (
    <ExamShell
      title={title}
      subtitle={`Câu ${currentIndex + 1}/${questions.length} · Đã trả lời ${answeredCount}`}
      timerLabel={unlimitedTime ? 'Không giới hạn' : formatDuration(remainingSeconds)}
      timerUrgent={!unlimitedTime && remainingSeconds < 60}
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

      {pendingSubmitAttemptId === attemptId && (
        <output className="block rounded-lg border border-amber-400/50 bg-amber-50 px-3 py-2 text-xs font-medium text-amber-900">
          Đã lưu bài nộp trên máy, đang chờ kết nối lại tới server để chấm điểm...
        </output>
      )}

      <QuestionRenderer
        question={currentQuestion}
        questionIndex={currentIndex}
        totalQuestions={questions.length}
        selectedOptionId={answers[currentQuestion.id]}
        selectedOptionIds={multiAnswers[currentQuestion.id] ?? []}
        isFlagged={flagged.includes(currentQuestion.id)}
        allowRevealAnswer={allowRevealAnswer}
        isAnswerRevealed={Boolean(allowRevealAnswer && revealedIds.includes(currentQuestion.id))}
        onToggleRevealAnswer={() =>
          setRevealedIds((prev) =>
            prev.includes(currentQuestion.id)
              ? prev.filter((id) => id !== currentQuestion.id)
              : [...prev, currentQuestion.id]
          )
        }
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
        onPrev={() => setCurrentIndex(currentIndex - 1)}
        onNext={() => setCurrentIndex(currentIndex + 1)}
        onToggleFlag={() => {
          const nextFlagged = !flagged.includes(currentQuestion.id)
          toggleFlag(currentQuestion.id)
          if (attemptId) {
            queuePendingFlag(currentQuestion.id, nextFlagged)
            attemptService
              .toggleFlag(attemptId, currentQuestion.id, nextFlagged)
              .then(() => clearPendingFlag(currentQuestion.id))
              .catch(() => {})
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
