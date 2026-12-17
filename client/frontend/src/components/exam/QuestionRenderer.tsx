import { ChevronLeft, ChevronRight, Flag } from 'lucide-react'
import { Card, Badge } from '@/components/ui/data-display'
import { Button } from '@/components/ui/actions'
import { Input } from '@/components/ui/forms'
import { Heading, Text } from '@/components/ui/typography'
import type { AttemptQuestionResponse } from '@/types'
import { normalizeQuestionType } from './exam-session.utils'

export interface QuestionRendererProps {
  question: AttemptQuestionResponse
  questionIndex: number
  totalQuestions: number
  selectedOptionId?: number
  selectedOptionIds?: number[]
  answerText?: string
  isFlagged: boolean
  onSelectSingle: (optionId: number) => void
  onToggleMulti: (optionId: number) => void
  onChangeText: (text: string) => void
  onSubmitText?: () => void
  onPrev: () => void
  onNext: () => void
  onToggleFlag: () => void
}

export function QuestionRenderer({
  question,
  questionIndex,
  totalQuestions,
  selectedOptionId,
  selectedOptionIds = [],
  answerText = '',
  isFlagged,
  onSelectSingle,
  onToggleMulti,
  onChangeText,
  onSubmitText,
  onPrev,
  onNext,
  onToggleFlag,
}: Readonly<QuestionRendererProps>) {
  const kind = normalizeQuestionType(question.questionType)

  return (
    <Card as="article" className="space-y-4 rounded-xl border-line-subtle bg-surface-card p-5 shadow-none sm:p-6">
      <header className="flex items-start justify-between gap-2">
        <Heading level={2} className="text-base font-semibold leading-relaxed">
          {question.content}
        </Heading>
        {/* rogym-convention-exempt: NO_NONSEMANTIC_TAGS [Badges] */}
        <div className="flex shrink-0 items-center gap-1.5">
          <Badge tone="info" size="sm">
            {kind === 'MULTI' ? 'Nhiều đáp án' : kind === 'FILL' ? 'Điền đáp án' : 'Một đáp án'}
          </Badge>
          <Badge tone="neutral" size="sm">
            {question.difficulty}
          </Badge>
        </div>
      </header>

      {kind === 'FILL' ? (
        <fieldset className="m-0 space-y-3 border-0 p-0">
          <legend className="sr-only">Nhập câu trả lời</legend>
          <Text size="xs" tone="muted">
            Nhập câu trả lời ngắn gọn rồi bấm Lưu đáp án (hoặc chuyển câu để tự động lưu).
          </Text>
          {/* rogym-convention-exempt: NO_NONSEMANTIC_TAGS [Fill row] */}
          <div className="flex flex-col gap-2 sm:flex-row">
            <Input
              aria-label="Nhập câu trả lời"
              placeholder="Nhập đáp án của bạn..."
              value={answerText}
              onChange={(e) => onChangeText(e.target.value)}
              onBlur={() => onSubmitText?.()}
            />
            {onSubmitText ? (
              <Button type="button" variant="secondary" size="sm" onClick={onSubmitText}>
                Lưu đáp án
              </Button>
            ) : null}
          </div>
        </fieldset>
      ) : (
        <fieldset className="m-0 space-y-2 border-0 p-0">
          <legend className="sr-only">Chọn đáp án</legend>
          {question.options.map((opt, oi) => {
            const selected =
              kind === 'MULTI' ? selectedOptionIds.includes(opt.id) : selectedOptionId === opt.id
            return (
              <Button
                key={opt.id}
                type="button"
                variant={selected ? 'primary' : 'outline'}
                className="h-auto min-h-11 w-full justify-start whitespace-normal py-3 text-left"
                onClick={() => (kind === 'MULTI' ? onToggleMulti(opt.id) : onSelectSingle(opt.id))}
              >
                <strong className="mr-2">
                  {kind === 'MULTI' ? (selected ? '☑' : '☐') : ''} {String.fromCodePoint(65 + oi)}.
                </strong>{' '}
                {opt.content}
              </Button>
            )
          })}
        </fieldset>
      )}

      <footer className="flex flex-wrap items-center justify-between gap-2 pt-2">
        {/* rogym-convention-exempt: NO_NONSEMANTIC_TAGS [Nav buttons] */}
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
        <Button
          type="button"
          variant={isFlagged ? 'secondary' : 'ghost'}
          size="sm"
          leftIcon={<Flag size={14} />}
          onClick={onToggleFlag}
        >
          Đánh dấu
        </Button>
      </footer>
    </Card>
  )
}
