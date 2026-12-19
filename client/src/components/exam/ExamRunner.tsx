import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { ConfirmDialog } from '@/components/ui/ConfirmDialog'
import { PageStateCard } from '@/components/shared/PageStateCard'
import { ExamShell } from '@/components/exam/ExamShell'
import { QuestionNavigator } from '@/components/exam/QuestionNavigator'
import { QuestionRenderer } from '@/components/exam/QuestionRenderer'
import { answerSignature, extractInitialAnswersFromAttempt, normalizeQuestionType } from '@/components/exam/exam-session.utils'
import { attemptService, gatewayClient, useSubmitAnswerMutation, useSubmitExamMutation } from '@/api'
import { useAuthStore, useExamStore } from '@/store'
import { formatDuration } from '@/utils/room-status'
import { toast } from '@/utils/toast'
import type { AttemptQuestionResponse, AttemptResultResponse, SubmitAnswerRequest } from '@/types'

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
  onAnswerError?: (message: string) => void
  hydratedRef: React.MutableRefObject<number | null>
  autoSubmittedRef: React.MutableRefObject<boolean>
}

export function ExamRunner(props: Readonly<ExamRunnerProps>) {
  const {
    attemptId, attemptData, isLoading, isError = false, roomKey, fallbackDurationSeconds,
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

  const [confirmOpen, setConfirmOpen] = useState(false)
  const [submittingIds, setSubmittingIds] = useState<number[]>([])
  const [revealedIds, setRevealedIds] = useState<number[]>([])
  const syncingRef = useRef(false)

  const flushPendingSync = useCallback(async (targetAttemptId: number, notifyOnSync = false): Promise<boolean> => {
    const cur = useExamStore.getState()
    if (cur.activeAttemptId !== targetAttemptId || syncingRef.current) return false
    const pendingAns = Object.values(cur.pendingSyncAnswers)
    const pendingFlags = Object.entries(cur.pendingSyncFlags)
    const hasPendingSubmit = cur.pendingSubmitAttemptId === targetAttemptId
    if (pendingAns.length === 0 && pendingFlags.length === 0 && !hasPendingSubmit) return true

    syncingRef.current = true
    try {
      let syncedAny = false
      for (const payload of pendingAns) {
        try {
          await attemptService.submitAnswer(targetAttemptId, payload)
          useExamStore.getState().clearPendingAnswer(payload.questionId)
          syncedAny = true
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

      for (const [qidStr, flagVal] of pendingFlags) {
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
        toast.success('Đã kết nối lại — dữ liệu đã lưu trên máy được đồng bộ lên server')
      }
      return true
    } finally {
      syncingRef.current = false
    }
  }, [navigate, resultUrlForAttempt])

  const finishAttempt = useCallback(async (targetAttemptId: number, isAuto: boolean) => {
    const offlineMsg = isAuto
      ? 'Hết thời gian trong lúc mất kết nối — bài làm đã lưu trên máy và sẽ tự nộp khi kết nối lại'
      : 'Mất kết nối server — bài làm và yêu cầu nộp đã lưu trên máy, sẽ tự chấm khi có mạng'

    const synced = await flushPendingSync(targetAttemptId, false)
    if (!synced) {
      useExamStore.getState().setPendingSubmit(targetAttemptId)
      toast.warning(offlineMsg)
      return
    }
    try {
      const res = await submitExamMutation.mutateAsync(targetAttemptId)
      useExamStore.getState().setPendingSubmit(null)
      if (isAuto) toast.warning(autoSubmitMessage)
      else toast.success(manualSubmitSuccessMessage)
      navigate(resultUrlForAttempt(res.attemptId))
    } catch (err) {
      if (isOfflineConnectError(err)) {
        useExamStore.getState().setPendingSubmit(targetAttemptId)
        toast.warning(offlineMsg)
      } else if (isAuto) {
        navigate(resultUrlForAttempt(targetAttemptId))
      } else {
        toast.error(err instanceof Error ? err.message : 'Có lỗi khi nộp bài. Vui lòng thử lại.')
      }
    }
  }, [flushPendingSync, submitExamMutation, autoSubmitMessage, manualSubmitSuccessMessage, navigate, resultUrlForAttempt])

  useEffect(() => {
    if (!attemptId) return
    void flushPendingSync(attemptId, false)
    return gatewayClient.onBroadcast((raw) => {
      if (raw && typeof raw === 'object' && (raw as { eventType?: string }).eventType === 'SERVER_RECONNECTED') {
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
    useExamStore.getState().startSession({
      attemptId: attemptData.attemptId,
      roomCode: attemptData.roomCode ?? roomKey,
      durationSeconds: attemptData.durationSeconds ?? fallbackDurationSeconds,
      remainingSeconds: attemptData.remainingSeconds,
      endsAt: attemptData.deadlineAt ?? endsAt,
      serverNow: attemptData.serverNow ?? serverNow,
      cachedAttempt: attemptData,
      ...extractInitialAnswersFromAttempt(attemptData),
    })
    hydratedRef.current = attemptData.attemptId
  }, [attemptData, roomKey, fallbackDurationSeconds, endsAt, serverNow, navigate, resultUrlForAttempt, hydratedRef])

  useEffect(() => {
    if (!attemptId || unlimitedTime) return
    const id = window.setInterval(() => useExamStore.getState().decrementTimer(), 1000)
    return () => window.clearInterval(id)
  }, [attemptId, unlimitedTime])

  useEffect(() => {
    if (!attemptId || (!forceEnded && (unlimitedTime || store.remainingSeconds !== 0)) || autoSubmittedRef.current) return
    autoSubmittedRef.current = true
    void finishAttempt(attemptId, true)
  }, [attemptId, store.remainingSeconds, forceEnded, unlimitedTime, autoSubmittedRef, finishAttempt])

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

  const { answers, multiAnswers, textAnswers, submittedAnswers, flaggedQuestionIds, pendingSyncAnswers } = store
  const submittedCount = questions.filter((q) => Boolean(submittedAnswers[q.id])).length
  const unsubmittedDraftCount = questions.filter((q) => {
    const draft = answerSignature(q.questionType, answers[q.id], multiAnswers[q.id], textAnswers[q.id])
    return draft !== '' && draft !== (submittedAnswers[q.id] ?? '')
  }).length

  function handleSubmitQuestion(question: AttemptQuestionResponse) {
    if (!attemptId) return
    const kind = normalizeQuestionType(question.questionType)
    const sig = answerSignature(kind, answers[question.id], multiAnswers[question.id], textAnswers[question.id])
    const prevSig = submittedAnswers[question.id] ?? ''
    if (!sig || sig === prevSig) return

    const payload: SubmitAnswerRequest =
      kind === 'MULTI'
        ? { questionId: question.id, selectedOptionIds: multiAnswers[question.id] ?? [] }
        : kind === 'FILL'
          ? { questionId: question.id, answerText: (textAnswers[question.id] ?? '').trim() }
          : { questionId: question.id, selectedOptionId: answers[question.id] }

    setSubmittingIds((prev) => (prev.includes(question.id) ? prev : [...prev, question.id]))
    store.queuePendingAnswer(payload)
    store.markSubmittedAnswer(question.id, sig)

    submitAnswerMutation.mutate(
      { attemptId, payload },
      {
        onSuccess: () => store.clearPendingAnswer(question.id),
        onError: (err) => {
          if (isOfflineConnectError(err)) {
            toast.warning('Mất kết nối — câu trả lời đã lưu trên máy và sẽ tự đồng bộ')
            return
          }
          store.clearPendingAnswer(question.id)
          store.markSubmittedAnswer(question.id, prevSig)
          onAnswerError?.(err instanceof Error ? err.message : 'Không thể gửi câu trả lời lên máy chủ')
        },
        onSettled: () => setSubmittingIds((prev) => prev.filter((id) => id !== question.id)),
      }
    )
  }

  function handleToggleFlag(questionId: number) {
    if (!attemptId) return
    const nextFlagged = !flaggedQuestionIds.includes(questionId)
    store.toggleFlag(questionId)
    store.queuePendingFlag(questionId, nextFlagged)
    attemptService
      .toggleFlag(attemptId, questionId, nextFlagged)
      .then(() => store.clearPendingFlag(questionId))
      .catch(() => {})
  }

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
          onSelect={(qid) =>
            document.getElementById(`question-${qid}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' })
          }
        />
      }
    >
      {store.pendingSubmitAttemptId === attemptId ? (
        <div
          role="status"
          className="mb-3 rounded-lg border border-amber-400/50 bg-amber-50 px-3 py-2 text-xs font-medium text-amber-900"
        >
          Đã lưu bài nộp trên máy, đang chờ kết nối lại tới server để chấm điểm...
        </div>
      ) : null}

      <div className="divide-y divide-line-subtle">
        {questions.map((question, index) => {
          const draftSig = answerSignature(
            question.questionType,
            answers[question.id],
            multiAnswers[question.id],
            textAnswers[question.id]
          )
          const canSubmit = draftSig !== '' && draftSig !== (submittedAnswers[question.id] ?? '')

          return (
            <QuestionRenderer
              key={question.id}
              question={question}
              questionIndex={index}
              selectedOptionId={answers[question.id]}
              selectedOptionIds={multiAnswers[question.id] ?? []}
              answerText={textAnswers[question.id] ?? ''}
              canSubmit={canSubmit}
              isSubmitting={submittingIds.includes(question.id)}
              isFlagged={flaggedQuestionIds.includes(question.id)}
              isPendingOffline={Boolean(pendingSyncAnswers[question.id])}
              allowRevealAnswer={allowRevealAnswer}
              isAnswerRevealed={Boolean(allowRevealAnswer && revealedIds.includes(question.id))}
              onSelectSingle={(optionId) => store.selectAnswer(question.id, optionId)}
              onToggleMulti={(optionId) => store.toggleMultiAnswer(question.id, optionId)}
              onChangeText={(txt) => store.setTextAnswer(question.id, txt)}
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
