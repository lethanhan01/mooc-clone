import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Badge } from '@/components/ui/Badge'
import { Text } from '@/components/ui/Typography'
import { ConfirmDialog } from '@/components/ui/ConfirmDialog'
import { PageStateCard } from '@/components/shared/PageStateCard'
import { ExamShell } from '@/components/exam/ExamShell'
import { QuestionNavigator, type QuestionNavStatus } from '@/components/exam/QuestionNavigator'
import { QuestionRenderer } from '@/components/exam/QuestionRenderer'
import { extractInitialAnswersFromAttempt, isQuestionAnswered } from '@/components/exam/exam-session.utils'
import { attemptService, gatewayClient, useSubmitAnswerMutation, useSubmitExamMutation } from '@/api'
import { useExamStore } from '@/store'
import { formatDuration } from '@/utils/room-status'
import { toast } from '@/utils/toast'
import type { AttemptResultResponse } from '@/types'

function isOfflineConnectError(err: unknown): boolean {
  const msg = (err instanceof Error ? err.message : String(err || '')).toLowerCase()
  return msg.includes('kết nối') || msg.includes('timeout') || msg.includes('network')
}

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
  unlimitedTime?: boolean
  allowRevealAnswer?: boolean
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
    textAnswers,
    flaggedQuestionIds: flagged,
    remainingSeconds,
    pendingSubmitAttemptId,
    startSession,
    selectAnswer: selectAnswerInStore,
    toggleMultiAnswer,
    setTextAnswer,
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
  const syncingRef = useRef(false)

  const flushPendingSync = useCallback(async (targetAttemptId: number, notifyOnSync = false): Promise<boolean> => {
    const curState = useExamStore.getState()
    if (curState.activeAttemptId !== targetAttemptId || syncingRef.current) return false
    const pendingAnsList = Object.values(curState.pendingSyncAnswers)
    const pendingFlagEntries = Object.entries(curState.pendingSyncFlags)
    const hasPendingSubmit = curState.pendingSubmitAttemptId === targetAttemptId
    if (pendingAnsList.length === 0 && pendingFlagEntries.length === 0 && !hasPendingSubmit) return true

    syncingRef.current = true
    try {
      let syncedAny = false
      for (const payload of pendingAnsList) {
        try {
          await attemptService.submitAnswer(targetAttemptId, payload)
          useExamStore.getState().clearPendingAnswer(payload.questionId)
          syncedAny = true
          if (trackConfirmed) {
            setConfirmedIds((prev) => (prev.includes(payload.questionId) ? prev : [...prev, payload.questionId]))
          }
        } catch (err) {
          if (isOfflineConnectError(err)) return false
          try {
            const latest = await attemptService.getResult(targetAttemptId)
            if (latest.status !== 'IN_PROGRESS') {
              useExamStore.getState().setPendingSubmit(null)
              navigate(resultUrlForAttempt(targetAttemptId), { replace: true })
              return false
            }
          } catch { /* ignore */ }
        }
      }

      for (const [qidStr, flagVal] of pendingFlagEntries) {
        const qid = Number(qidStr)
        try {
          await attemptService.toggleFlag(targetAttemptId, qid, Boolean(flagVal))
          useExamStore.getState().clearPendingFlag(qid)
          syncedAny = true
        } catch (err) {
          if (isOfflineConnectError(err)) return false
        }
      }

      if (useExamStore.getState().pendingSubmitAttemptId === targetAttemptId) {
        try {
          const res = await attemptService.submitExam(targetAttemptId)
          useExamStore.getState().setPendingSubmit(null)
          toast.success('Đã kết nối lại — hệ thống đã đồng bộ và chấm điểm bài làm của bạn')
          navigate(resultUrlForAttempt(res.attemptId))
          return true
        } catch (err) {
          if (isOfflineConnectError(err)) return false
        }
      } else if (notifyOnSync && syncedAny) {
        toast.success('Đã kết nối lại — đáp án lưu trên máy đã được đồng bộ lên server')
      }
      return true
    } finally {
      syncingRef.current = false
    }
  }, [navigate, resultUrlForAttempt, trackConfirmed])

  useEffect(() => {
    if (!attemptId) return
    void flushPendingSync(attemptId, false)
    return gatewayClient.onBroadcast((raw) => {
      if (!raw || typeof raw !== 'object') return
      const ev = raw as { eventType?: string }
      if (ev.eventType === 'SERVER_RECONNECTED') {
        void flushPendingSync(attemptId, true)
      }
    })
  }, [attemptId, flushPendingSync])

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
      cachedAttempt: attemptData,
      ...hydrated,
    })
    if (trackConfirmed) {
      setConfirmedIds(attemptData.answers.filter((a) => a.answeredAt).map((a) => a.questionId))
    }
    hydratedRef.current = attemptData.attemptId
  }, [attemptData, roomKey, fallbackDurationSeconds, endsAt, serverNow, trackConfirmed, startSession, navigate, resultUrlForAttempt, hydratedRef])

  useEffect(() => {
    if (!attemptId || unlimitedTime) return
    const id = window.setInterval(() => decrementTimer(), 1000)
    return () => window.clearInterval(id)
  }, [attemptId, unlimitedTime, decrementTimer])

  useEffect(() => {
    if (!attemptId || (!forceEnded && (unlimitedTime || remainingSeconds !== 0)) || autoSubmittedRef.current) return
    autoSubmittedRef.current = true
    ;(async () => {
      const synced = await flushPendingSync(attemptId, false)
      if (!synced) {
        setPendingSubmit(attemptId)
        toast.warning('Hết thời gian trong lúc mất kết nối — bài làm đã lưu trên máy và sẽ tự nộp khi kết nối lại')
        return
      }
      try {
        const res = await submitExamMutation.mutateAsync(attemptId)
        setPendingSubmit(null)
        toast.warning(autoSubmitMessage)
        navigate(resultUrlForAttempt(res.attemptId))
      } catch (err) {
        if (isOfflineConnectError(err)) {
          setPendingSubmit(attemptId)
          toast.warning('Mất kết nối server — bài làm đã lưu trên máy và sẽ tự nộp khi kết nối lại')
        } else {
          navigate(resultUrlForAttempt(attemptId))
        }
      }
    })()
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
        <div role="status" className="rounded-lg border border-amber-400/50 bg-amber-50 px-3 py-2 text-xs font-medium text-amber-900">
          Đã lưu bài nộp trên máy, đang chờ kết nối lại tới server để chấm điểm...
        </div>
      )}

      <QuestionRenderer
        question={currentQuestion}
        questionIndex={currentIndex}
        totalQuestions={questions.length}
        selectedOptionId={answers[currentQuestion.id]}
        selectedOptionIds={multiAnswers[currentQuestion.id] ?? []}
        answerText={textAnswers[currentQuestion.id] ?? ''}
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
        onChangeText={(txt) => {
          setTextAnswer(currentQuestion.id, txt)
          queuePendingAnswer({ questionId: currentQuestion.id, answerText: txt })
        }}
        onSubmitText={() => persistAnswer({ questionId: currentQuestion.id, answerText: textAnswers[currentQuestion.id] ?? '' })}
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
