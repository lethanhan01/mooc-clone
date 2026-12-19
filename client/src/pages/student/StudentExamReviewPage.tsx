import { useNavigate, useSearchParams, useParams } from 'react-router-dom'
import { Badge } from '@/components/ui/Badge'
import { Card } from '@/components/ui/Card'
import { Button, ButtonLink } from '@/components/ui/Button'
import { Heading, Text } from '@/components/ui/Typography'
import { PageStateCard } from '@/components/shared/PageStateCard'
import { useClearCompletedExamSession } from '@/components/exam/AttemptSummaryParts'
import { normalizeQuestionType } from '@/components/exam/exam-session.utils'
import { useRoomDetailQuery, useAttemptResultQuery } from '@/api'
import { useExamStore } from '@/store'

export default function StudentExamReviewPage() {
  const { roomId = '' } = useParams()
  const [searchParams] = useSearchParams()
  const navigate = useNavigate()
  const storeAttemptId = useExamStore((s) => s.activeAttemptId)
  const clearSession = useExamStore((s) => s.clearSession)
  const attemptId = searchParams.get('attemptId') || storeAttemptId

  const { data: room } = useRoomDetailQuery(roomId === 'PRACTICE' ? '' : roomId, { polling: false })
  const { data: result, isLoading: isResultLoading } = useAttemptResultQuery(attemptId)

  useClearCompletedExamSession(result)

  if (isResultLoading) {
    return <PageStateCard message="Đang tải chi tiết bài làm..." />
  }

  if (!result) {
    return (
      <PageStateCard
        message="Chưa có kết quả bài nộp để xem lại"
        backTo={`/student/rooms/${roomId}/summary`}
        backLabel="Về trang kết quả"
      />
    )
  }

  const answersMap = new Map(result.answers.map((ans) => [ans.questionId, ans]))
  const questions = result.questions ?? []
  const isPractice = result.mode === 'PRACTICE' || room?.mode === 'PRACTICE'
  const isRoomClosed = room?.status?.toUpperCase() === 'ENDED' || room?.status?.toUpperCase() === 'CANCELLED'

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <header className="space-y-1">
        <Heading level={1} className="text-2xl font-extrabold">
          Xem lại bài làm chi tiết
        </Heading>
        <Text size="sm" tone="muted">
          {room?.name ?? result.roomName ?? 'Phòng thi'} · Điểm {result.score10.toFixed(1)}/10 ·{' '}
          {result.correctCount}/{result.totalQuestions} đúng
        </Text>
      </header>

      <ol className="m-0 list-none space-y-4 p-0">
        {questions.map((q, i) => {
          const ans = answersMap.get(q.id)
          const kind = normalizeQuestionType(q.questionType)
          const selectedIds =
            kind === 'MULTI'
              ? ans?.selectedOptionIds ?? []
              : ans?.selectedOptionId
                ? [ans.selectedOptionId]
                : []
          const unanswered =
            kind === 'FILL' ? !ans?.answerText?.trim() : selectedIds.length === 0
          const isCorrect = Boolean(ans?.isCorrect)
          const correctOpts = q.options.filter((o) => Boolean(o.isCorrect))

          let cardBorderBg = 'border-line-subtle bg-surface'
          let badgeTone: 'neutral' | 'accent' | 'danger' = 'neutral'
          let badgeText = 'Bỏ trống'

          if (!unanswered) {
            if (isCorrect) {
              cardBorderBg = 'border-status-success-fg/40 bg-status-success-bg/30'
              badgeTone = 'accent'
              badgeText = 'Đúng'
            } else {
              cardBorderBg = 'border-status-danger-fg/40 bg-status-danger-bg/30'
              badgeTone = 'danger'
              badgeText = 'Sai'
            }
          }

          return (
            <li key={q.id}>
              <Card as="article" className={`space-y-3 rounded-2xl border p-5 shadow-card ${cardBorderBg}`}>
                <header className="flex flex-wrap items-start justify-between gap-2">
                  <Heading level={2} className="text-sm font-semibold leading-relaxed">
                    Câu {i + 1}. {q.content}
                  </Heading>
                  <Badge tone={badgeTone} size="sm">
                    {badgeText}
                  </Badge>
                </header>

                {kind === 'FILL' ? (
                  <p className="m-0 rounded-xl border border-line-subtle bg-surface-card px-3 py-2 text-sm">
                    Câu trả lời của bạn:{' '}
                    <strong>{ans?.answerText?.trim() ? ans.answerText : '— (Bỏ trống)'}</strong>
                  </p>
                ) : (
                  <ul className="m-0 list-none space-y-1.5 p-0">
                    {q.options.map((opt, oi) => {
                      const isSel = selectedIds.includes(opt.id)
                      const isAns = Boolean(opt.isCorrect)
                      let optionClass = 'border-transparent text-text-secondary'
                      if (isAns) {
                        optionClass = 'border-status-success-fg/50 bg-status-success-bg/50 font-medium'
                      } else if (isSel) {
                        optionClass = 'border-status-danger-fg/50 bg-status-danger-bg/40'
                      }
                      return (
                        <li key={opt.id} className={`rounded-xl border px-3 py-2 text-sm ${optionClass}`}>
                          <strong>{String.fromCodePoint(65 + oi)}.</strong> {opt.content}
                          {isAns ? ' ✓ (Đáp án đúng)' : null}
                          {isSel && !isAns ? ' (Lựa chọn của bạn)' : null}
                        </li>
                      )
                    })}
                  </ul>
                )}

                {(!isCorrect || unanswered) && correctOpts.length > 0 ? (
                  <p className="text-xs text-text-muted">
                    Đáp án chính xác: {correctOpts.map((o) => o.content).join(', ')}
                  </p>
                ) : null}
              </Card>
            </li>
          )
        })}
      </ol>

      <footer className="flex flex-wrap gap-2">
        {isPractice && roomId !== 'PRACTICE' && !isRoomClosed ? (
          <Button
            type="button"
            variant="primary"
            onClick={() => {
              clearSession()
              navigate(`/student/rooms/${roomId}/exam`)
            }}
          >
            Làm lại bài luyện tập
          </Button>
        ) : null}
        <ButtonLink to={`/student/rooms/${roomId}/summary?attemptId=${attemptId ?? ''}`} variant="outline">
          Về trang kết quả
        </ButtonLink>
        <ButtonLink to="/student/dashboard" variant="ghost">
          Về trang chủ
        </ButtonLink>
      </footer>
    </div>
  )
}
