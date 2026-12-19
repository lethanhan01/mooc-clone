import { ChevronLeft, ChevronRight, Eye, EyeOff, Flag } from 'lucide-react'
import { Badge } from '@/components/ui/Badge'
import { Card } from '@/components/ui/Card'
import { Button } from '@/components/ui/Button'
import { Heading } from '@/components/ui/Typography'
import { cn } from '@/utils/cn'
import type { AttemptQuestionResponse } from '@/types'
import { normalizeQuestionType } from './exam-session.utils'

export interface QuestionRendererProps {
  question: AttemptQuestionResponse
  questionIndex: number
  totalQuestions: number
  selectedOptionId?: number
  selectedOptionIds?: number[]
  isFlagged: boolean
  allowRevealAnswer?: boolean
  isAnswerRevealed?: boolean
  onSelectSingle: (optionId: number) => void
  onToggleMulti: (optionId: number) => void
  onPrev: () => void
  onNext: () => void
  onToggleFlag: () => void
  onToggleRevealAnswer?: () => void
}

export function QuestionRenderer({
  question,
  questionIndex,
  totalQuestions,
  selectedOptionId,
  selectedOptionIds = [],
  isFlagged,
  allowRevealAnswer = false,
  isAnswerRevealed = false,
  onSelectSingle,
  onToggleMulti,
  onPrev,
  onNext,
  onToggleFlag,
  onToggleRevealAnswer,
}: Readonly<QuestionRendererProps>) {
  const kind = normalizeQuestionType(question.questionType)

  return (
    <Card as="article" className="space-y-4 rounded-xl border-line-subtle bg-surface-card p-5 shadow-none sm:p-6">
      <header className="flex items-start justify-between gap-2">
        <Heading level={2} className="text-base font-semibold leading-relaxed">
          {question.content}
        </Heading>
        <div className="flex shrink-0 items-center gap-1.5">
          <Badge tone="info" size="sm">
            {kind === 'MULTI' ? 'Nhiều đáp án' : 'Một đáp án'}
          </Badge>
          <Badge tone="neutral" size="sm">
            {question.difficulty}
          </Badge>
        </div>
      </header>

      <fieldset className="m-0 space-y-2 border-0 p-0">
        <legend className="sr-only">Chọn đáp án</legend>
        {question.options.map((opt, oi) => {
          const selected =
            kind === 'MULTI' ? selectedOptionIds.includes(opt.id) : selectedOptionId === opt.id
          const showCorrect = isAnswerRevealed && Boolean(opt.isCorrect)
          const showWrong = isAnswerRevealed && selected && !opt.isCorrect
          return (
            <Button
              key={opt.id}
              type="button"
              variant={selected && !showCorrect && !showWrong ? 'primary' : 'outline'}
              className={cn(
                'h-auto min-h-11 w-full justify-start whitespace-normal py-3 text-left',
                showCorrect && 'border-status-success-fg/60 bg-status-success-bg/50 font-semibold text-fg-primary',
                showWrong && 'border-status-danger-fg/60 bg-status-danger-bg/40 text-fg-primary'
              )}
              onClick={() => (kind === 'MULTI' ? onToggleMulti(opt.id) : onSelectSingle(opt.id))}
            >
              <strong className="mr-2">
                {kind === 'MULTI' ? (selected ? '☑' : '☐') : ''} {String.fromCodePoint(65 + oi)}.
              </strong>{' '}
              <span className="flex-1">{opt.content}</span>
              {showCorrect ? <span className="ml-2 text-xs font-semibold text-status-success-fg">✓ Đáp án đúng</span> : null}
              {showWrong ? <span className="ml-2 text-xs font-semibold text-status-danger-fg">✗ Chưa đúng</span> : null}
            </Button>
          )
        })}
      </fieldset>

      <footer className="flex flex-wrap items-center justify-between gap-2 pt-2">
        <div className="flex gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            leftIcon={<ChevronLeft size={16} />}
            disabled={questionIndex <= 0}
            onClick={onPrev}
          >
            Trước
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            rightIcon={<ChevronRight size={16} />}
            disabled={questionIndex >= totalQuestions - 1}
            onClick={onNext}
          >
            Sau
          </Button>
        </div>
        <div className="flex flex-wrap gap-2">
          {allowRevealAnswer ? (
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
          <Button
            type="button"
            variant={isFlagged ? 'secondary' : 'ghost'}
            size="sm"
            leftIcon={<Flag size={14} />}
            onClick={onToggleFlag}
          >
            Đánh dấu
          </Button>
        </div>
      </footer>
    </Card>
  )
}
