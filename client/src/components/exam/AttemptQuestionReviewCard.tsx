/**
 * @file AttemptQuestionReviewCard.tsx
 * @description Thẻ hiển thị chi tiết một câu hỏi đã chấm (Đúng / Sai / Bỏ trống)
 * dùng chung cho màn hình xem lại bài của Sinh viên và màn hình xem chi tiết của Giáo viên.
 */
import { Badge } from '@/components/ui/Badge'
import { Card } from '@/components/ui/Card'
import { Heading } from '@/components/ui/Typography'
import { normalizeQuestionType } from '@/components/exam/exam-session.utils'
import type { AttemptAnswerResponse, AttemptQuestionResponse } from '@/types'

/** Trạng thái kết quả của một câu hỏi trong lượt làm bài. */
export type QuestionOutcome = 'correct' | 'wrong' | 'unanswered'

const OUTCOME_STYLE: Record<QuestionOutcome, { card: string; tone: 'neutral' | 'accent' | 'danger'; label: string }> = {
  correct: { card: 'border-status-success-fg/40 bg-status-success-bg/30', tone: 'accent', label: 'Đúng' },
  wrong: { card: 'border-status-danger-fg/40 bg-status-danger-bg/30', tone: 'danger', label: 'Sai' },
  unanswered: { card: 'border-line-subtle bg-surface', tone: 'neutral', label: 'Bỏ trống' },
}

/**
 * Phân loại câu hỏi theo đáp án đã lưu (`correct` / `wrong` / `unanswered`) và trích danh sách ID đã chọn.
 */
export function classifyAttemptQuestion(question: AttemptQuestionResponse, answer?: AttemptAnswerResponse) {
  const isMulti = normalizeQuestionType(question.questionType) === 'MULTI'
  const selectedIds = isMulti ? (answer?.selectedOptionIds ?? []) : answer?.selectedOptionId ? [answer.selectedOptionId] : []
  const outcome: QuestionOutcome = selectedIds.length === 0 ? 'unanswered' : answer?.isCorrect ? 'correct' : 'wrong'
  return {
    outcome,
    selectedIds,
    correctOpts: question.options.filter((o) => Boolean(o.isCorrect)),
    isFlagged: Boolean(answer?.isFlagged),
  }
}

export interface AttemptQuestionReviewCardProps {
  question: AttemptQuestionResponse
  questionNumber: number
  answer?: AttemptAnswerResponse
  wrongSelectionLabel?: string
  showMetadata?: boolean
}

/**
 * Thẻ hiển thị câu hỏi A/B/C/D kèm đánh dấu đáp án chuẩn và lựa chọn của thí sinh.
 */
export function AttemptQuestionReviewCard({
  question,
  questionNumber,
  answer,
  wrongSelectionLabel = ' (Lựa chọn của bạn)',
  showMetadata = false,
}: Readonly<AttemptQuestionReviewCardProps>) {
  const { outcome, selectedIds, correctOpts, isFlagged } = classifyAttemptQuestion(question, answer)
  const style = OUTCOME_STYLE[outcome]

  return (
    <Card as="article" className={`space-y-3 rounded-2xl border p-5 shadow-card ${style.card}`}>
      <header className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0 flex-1 space-y-1">
          <Heading level={2} className="text-sm font-semibold leading-relaxed">
            Câu {questionNumber}. {question.content}
          </Heading>
          {showMetadata && (question.topic || question.difficulty) ? (
            <p className="m-0 text-xs text-fg-muted">{[question.topic, question.difficulty].filter(Boolean).join(' · ')}</p>
          ) : null}
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          {isFlagged ? <Badge tone="warning" size="sm">Đánh dấu</Badge> : null}
          <Badge tone={style.tone} size="sm">{style.label}</Badge>
        </div>
      </header>

      <ul className="m-0 list-none space-y-1.5 p-0">
        {question.options.map((opt, oi) => {
          const isSel = selectedIds.includes(opt.id)
          const isAns = Boolean(opt.isCorrect)
          const optCls = isAns
            ? 'border-status-success-fg/50 bg-status-success-bg/50 font-medium'
            : isSel
              ? 'border-status-danger-fg/50 bg-status-danger-bg/40'
              : 'border-transparent text-text-secondary'
          return (
            <li key={opt.id} className={`rounded-xl border px-3 py-2 text-sm ${optCls}`}>
              <strong>{String.fromCodePoint(65 + oi)}.</strong> {opt.content}
              {isAns ? (isSel ? ' ✓ (Đáp án đúng · Đã chọn)' : ' ✓ (Đáp án đúng)') : null}
              {isSel && !isAns ? wrongSelectionLabel : null}
            </li>
          )
        })}
      </ul>

      {outcome !== 'correct' && correctOpts.length > 0 ? (
        <p className="m-0 text-xs text-text-muted">Đáp án chính xác: {correctOpts.map((o) => o.content).join(', ')}</p>
      ) : null}
    </Card>
  )
}
