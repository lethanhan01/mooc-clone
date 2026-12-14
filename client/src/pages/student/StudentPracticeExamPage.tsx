import { useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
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
  useStartAttemptMutation,
  useSubmitAnswerMutation,
  useSubmitExamMutation,
} from '@/hooks/queries'
import { useExamStore } from '@/stores/examStore'
import { formatDuration } from '@/lib/room-status'
import { toast } from '@/lib/toast'

export default function StudentPracticeExamPage() {
  const navigate = useNavigate()
  const startAttemptMutation = useStartAttemptMutation()
  const submitAnswerMutation = useSubmitAnswerMutation()
  const submitExamMutation = useSubmitExamMutation()

  const activeAttemptId = useExamStore((s) => s.activeAttemptId)
  const activeRoomCode = useExamStore((s) => s.activeRoomCode)
  const currentIndex = useExamStore((s) => s.currentIndex)
  const answers = useExamStore((s) => s.answers)
  const multiAnswers = useExamStore((s) => s.multiAnswers)
  const textAnswers = useExamStore((s) => s.textAnswers)
  const flagged = useExamStore((s) => s.flaggedQuestionIds)
  const remainingSeconds = useExamStore((s) => s.remainingSeconds)
  const selectAnswerInStore = useExamStore((s) => s.selectAnswer)
  const toggleMultiAnswer = useExamStore((s) => s.toggleMultiAnswer)
  const setTextAnswer = useExamStore((s) => s.setTextAnswer)
  const toggleFlag = useExamStore((s) => s.toggleFlag)
  const setCurrentIndex = useExamStore((s) => s.setCurrentIndex)
  const decrementTimer = useExamStore((s) => s.decrementTimer)
  const startSession = useExamStore((s) => s.startSession)

  const [confirmOpen, setConfirmOpen] = useState(false)
  const [feedback, setFeedback] = useState<string | null>(null)
  const autoSubmitted = useRef(false)
  const startedRef = useRef(false)
  const hydratedRef = useRef<number | null>(null)

  const meta = useMemo(() => {
    try {
      const raw = sessionStorage.getItem('mooc-practice-meta')
      if (raw) return JSON.parse(raw) as { topic: string; difficulty: string; count: number }
    } catch {
      /* ignore */
    }
    return { topic: 'ALL', difficulty: 'MIXED', count: 5 }
  }, [])

  const practiceAttemptId =
    activeAttemptId && (!activeRoomCode || activeRoomCode === 'PRACTICE') ? activeAttemptId : null

  const { data: attemptData, isLoading } = useAttemptResultQuery(practiceAttemptId)

  useEffect(() => {
    if (practiceAttemptId || startedRef.current) return
    startedRef.current = true
    startAttemptMutation
      .mutateAsync({
        mode: 'PRACTICE',
        topic: meta.topic === 'ALL' ? '' : meta.topic,
        difficulty: meta.difficulty === 'MIXED' ? '' : meta.difficulty,
        questionCount: meta.count || 5,
        durationSeconds: (meta.count || 5) * 120,
      })
      .then((res) => {
        const hydrated = extractInitialAnswersFromAttempt(res)
        startSession({
          attemptId: res.attemptId,
          roomCode: 'PRACTICE',
          durationSeconds: res.durationSeconds ?? (meta.count || 5) * 120,
          endsAt: res.deadlineAt,
          serverNow: res.serverNow,
          ...hydrated,
        })
        hydratedRef.current = res.attemptId
      })
      .catch((err) => {
        toast.error(err instanceof Error ? err.message : 'Không thể khởi tạo phiên luyện tập')
      })
  }, [practiceAttemptId, startAttemptMutation, startSession, meta])

  useEffect(() => {
    if (!attemptData || hydratedRef.current === attemptData.attemptId) return
    if (attemptData.status !== 'IN_PROGRESS') {
      navigate(`/student/practice/result?attemptId=${attemptData.attemptId}`, { replace: true })
      return
    }
    const hydrated = extractInitialAnswersFromAttempt(attemptData)
    startSession({
      attemptId: attemptData.attemptId,
      roomCode: 'PRACTICE',
      durationSeconds: attemptData.durationSeconds ?? (meta.count || 5) * 120,
      endsAt: attemptData.deadlineAt,
      serverNow: attemptData.serverNow,
      ...hydrated,
    })
    hydratedRef.current = attemptData.attemptId
  }, [attemptData, meta.count, startSession, navigate])

  useEffect(() => {
    if (!practiceAttemptId) return
    const id = window.setInterval(() => decrementTimer(), 1000)
    return () => window.clearInterval(id)
  }, [practiceAttemptId, decrementTimer])

  useEffect(() => {
    if (practiceAttemptId && remainingSeconds === 0 && !autoSubmitted.current) {
      autoSubmitted.current = true
      submitExamMutation
        .mutateAsync(practiceAttemptId)
        .then((res) => {
          toast.warning('Hết thời gian luyện tập — bài đã được nộp')
          navigate(`/student/practice/result?attemptId=${res.attemptId}`)
        })
        .catch(() => toast.error('Không thể nộp bài luyện tập'))
    }
  }, [remainingSeconds, practiceAttemptId, submitExamMutation, navigate])

  const questions = attemptData?.questions ?? []

  if (isLoading || !practiceAttemptId || questions.length === 0) {
    return (
      <Card as="section" className="space-y-3 rounded-xl border-line-subtle bg-surface-card p-8 text-center shadow-none">
        <Text tone="muted">Đang chuẩn bị đề luyện tập từ ngân hàng câu hỏi…</Text>
        <ButtonLink to="/student/practice" variant="outline" size="sm">
          Chọn lại chủ đề
        </ButtonLink>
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
    if (isQuestionAnswered(questionId, qtype, answers, multiAnswers, textAnswers)) return 'answered'
    return 'unanswered'
  }

  function showSavedFeedback() {
    setFeedback('Đã ghi nhận đáp án (Answer submitted)')
    window.setTimeout(() => setFeedback(null), 2500)
  }

  function handleSelectSingle(optionId: number) {
    selectAnswerInStore(currentQuestion.id, optionId)
    showSavedFeedback()
    if (practiceAttemptId) {
      submitAnswerMutation.mutate({
        attemptId: practiceAttemptId,
        payload: { questionId: currentQuestion.id, selectedOptionId: optionId },
      })
    }
  }

  function handleToggleMulti(optionId: number) {
    const current = multiAnswers[currentQuestion.id] ?? []
    const nextIds = current.includes(optionId)
      ? current.filter((id) => id !== optionId)
      : [...current, optionId]
    toggleMultiAnswer(currentQuestion.id, optionId)
    showSavedFeedback()
    if (practiceAttemptId) {
      submitAnswerMutation.mutate({
        attemptId: practiceAttemptId,
        payload: { questionId: currentQuestion.id, selectedOptionIds: nextIds },
      })
    }
  }

  function handleSaveFillText() {
    showSavedFeedback()
    if (practiceAttemptId) {
      submitAnswerMutation.mutate({
        attemptId: practiceAttemptId,
        payload: { questionId: currentQuestion.id, answerText: textAnswers[currentQuestion.id] ?? '' },
      })
    }
  }

  async function handleSubmitPractice() {
    setConfirmOpen(false)
    if (!practiceAttemptId) return
    try {
      const res = await submitExamMutation.mutateAsync(practiceAttemptId)
      toast.success('Đã nộp bài luyện tập')
      navigate(`/student/practice/result?attemptId=${res.attemptId}`)
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Có lỗi khi nộp bài')
    }
  }

  return (
    <ExamShell
      title={`Luyện tập · ${meta.topic === 'ALL' ? 'Tổng hợp' : meta.topic}`}
      subtitle={`Câu ${currentIndex + 1}/${questions.length} · Đã trả lời ${answeredCount}`}
      timerLabel={formatDuration(remainingSeconds)}
      timerUrgent={remainingSeconds < 60}
      onSubmitClick={() => setConfirmOpen(true)}
      submitLabel="Nộp luyện tập"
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
      {/* rogym-convention-exempt: NO_NONSEMANTIC_TAGS [Practice badge row] */}
      <div className="flex flex-wrap items-center gap-2">
        <Badge tone="info" size="sm">
          Luyện tập
        </Badge>
        <Text size="xs" tone="muted">
          Cùng giao diện thi chính thức — dữ liệu lưu trên SQLite máy chủ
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
        onConfirm={handleSubmitPractice}
        title="Nộp bài luyện tập?"
        description={`Bạn đã trả lời ${answeredCount}/${questions.length} câu hỏi.`}
        variant="primary"
        confirmLabel="Nộp bài"
      />
    </ExamShell>
  )
}
