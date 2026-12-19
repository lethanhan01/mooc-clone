import { Eye, EyeOff, Flag } from 'lucide-react'
import { Button } from '@/components/ui/Button'
import { Input } from '@/components/ui/Input'
import { cn } from '@/utils/cn'
import type { AttemptQuestionResponse } from '@/types'
import { normalizeQuestionType } from './exam-session.utils'

export interface QuestionRendererProps {
  question: AttemptQuestionResponse
  questionIndex: number
  selectedOptionId?: number
  selectedOptionIds?: number[]
  answerText?: string
  canSubmit: boolean
  isSubmitting: boolean
  isFlagged: boolean
  isPendingOffline?: boolean
  allowRevealAnswer?: boolean
  isAnswerRevealed?: boolean
  onSelectSingle: (optionId: number) => void
  onToggleMulti: (optionId: number) => void
  onChangeText: (text: string) => void
  onSubmitQuestion: () => void
  onToggleFlag: () => void
  onToggleRevealAnswer?: () => void
}

export function QuestionRenderer({
  question,
  questionIndex,
  selectedOptionId,
  selectedOptionIds = [],
  answerText = '',
  canSubmit,
  isSubmitting,
  isFlagged,
  isPendingOffline = false,
  allowRevealAnswer = false,
  isAnswerRevealed = false,
  onSelectSingle,
  onToggleMulti,
  onChangeText,
  onSubmitQuestion,
  onToggleFlag,
  onToggleRevealAnswer,
}: Readonly<QuestionRendererProps>) {
  const kind = normalizeQuestionType(question.questionType)
  const correctFillAnswers = question.options.filter((o) => Boolean(o.isCorrect)).map((o) => o.content)

  return (
    <article id={`question-${question.id}`} className="scroll-mt-24 py-6 first:pt-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center rounded-full bg-action-primary px-3.5 py-1 text-sm font-bold text-white">
            Câu {questionIndex + 1}
          </span>
          {kind === 'MULTI' ? (
            <span className="text-xs font-medium text-fg-muted">(Chọn nhiều đáp án)</span>
          ) : kind === 'FILL' ? (
            <span className="text-xs font-medium text-fg-muted">(Điền đáp án)</span>
          ) : null}
        </div>

        <button
          type="button"
          onClick={onToggleFlag}
          aria-pressed={isFlagged}
          className={cn(
            'inline-flex cursor-pointer items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs font-medium transition-colors',
            isFlagged
              ? 'border-amber-400 bg-amber-50 text-amber-800 hover:bg-amber-100'
              : 'border-line-subtle bg-transparent text-fg-muted hover:border-amber-400 hover:text-amber-700'
          )}
        >
          <Flag size={13} className={isFlagged ? 'fill-amber-500 text-amber-600' : undefined} />
          {isFlagged ? 'Đã đánh dấu' : 'Đánh dấu'}
        </button>
      </div>

      <p className="mt-2 mb-0 text-sm text-fg-secondary">
        {allowRevealAnswer ? '1 điểm (luyện tập)' : '1 điểm (tính điểm, ẩn kết quả)'}
      </p>

      <p className="mt-3 mb-4 whitespace-pre-line text-[15px] leading-relaxed text-fg-primary">
        {question.content}
      </p>

      {kind === 'FILL' ? (
        <fieldset className="m-0 space-y-2.5 border-0 p-0">
          <legend className="sr-only">Nhập câu trả lời cho câu {questionIndex + 1}</legend>
          <Input
            aria-label={`Nhập câu trả lời câu ${questionIndex + 1}`}
            placeholder="Nhập đáp án của bạn..."
            className="max-w-md"
            value={answerText}
            onChange={(e) => onChangeText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && canSubmit && !isSubmitting) {
                e.preventDefault()
                onSubmitQuestion()
              }
            }}
          />
          {isAnswerRevealed ? (
            <p className="m-0 max-w-md rounded-lg border border-status-success-fg/40 bg-status-success-bg/40 px-3 py-2 text-sm text-fg-primary">
              Đáp án đúng: <strong>{correctFillAnswers.length > 0 ? correctFillAnswers.join(', ') : '—'}</strong>
            </p>
          ) : null}
        </fieldset>
      ) : (
        <fieldset className="m-0 space-y-2 border-0 p-0">
          <legend className="sr-only">Chọn đáp án cho câu {questionIndex + 1}</legend>
          {question.options.map((opt) => {
            const selected =
              kind === 'MULTI' ? selectedOptionIds.includes(opt.id) : selectedOptionId === opt.id
            const showCorrect = isAnswerRevealed && Boolean(opt.isCorrect)
            const showWrong = isAnswerRevealed && selected && !opt.isCorrect

            return (
              <label
                key={opt.id}
                className={cn(
                  'flex cursor-pointer items-start gap-3 rounded-lg px-2 py-1.5 text-[15px] leading-snug text-fg-primary transition-colors hover:bg-surface-card-hover',
                  showCorrect && 'bg-status-success-bg/50 font-medium',
                  showWrong && 'bg-status-danger-bg/40'
                )}
              >
                <input
                  type={kind === 'MULTI' ? 'checkbox' : 'radio'}
                  name={`question-${question.id}`}
                  checked={selected}
                  onChange={() => (kind === 'MULTI' ? onToggleMulti(opt.id) : onSelectSingle(opt.id))}
                  className="mt-1 h-4 w-4 shrink-0 cursor-pointer accent-action-primary"
                />
                <span className="flex-1">{opt.content}</span>
                {showCorrect ? (
                  <span className="shrink-0 text-xs font-semibold text-status-success-fg">✓ Đáp án đúng</span>
                ) : null}
                {showWrong ? (
                  <span className="shrink-0 text-xs font-semibold text-status-danger-fg">✗ Chưa đúng</span>
                ) : null}
              </label>
            )
          })}
        </fieldset>
      )}

      <div className="mt-5 flex flex-wrap items-center gap-3">
        <button
          type="button"
          disabled={!canSubmit || isSubmitting}
          onClick={onSubmitQuestion}
          className={cn(
            'rounded-md px-5 py-2 text-sm font-medium transition-colors',
            canSubmit && !isSubmitting
              ? 'cursor-pointer bg-action-primary text-white hover:bg-action-primary-hover'
              : 'cursor-not-allowed bg-slate-300 text-slate-500'
          )}
        >
          {isSubmitting ? 'Đang gửi...' : 'Submit'}
        </button>

        {allowRevealAnswer && onToggleRevealAnswer ? (
          <Button
            type="button"
            variant={isAnswerRevealed ? 'primary' : 'outline'}
            size="sm"
            leftIcon={isAnswerRevealed ? <EyeOff size={14} /> : <Eye size={14} />}
            onClick={onToggleRevealAnswer}
          >
            {isAnswerRevealed ? 'Ẩn đáp án' : 'Xem đáp án'}
          </Button>
        ) : null}

        {isPendingOffline ? (
          <span className="text-xs font-medium text-amber-700">Đã lưu trên máy, chờ đồng bộ…</span>
        ) : null}
      </div>
    </article>
  )
}
