import type { QuestionType } from '@/mocks/teacher-workflow.fixtures'
import { Checkbox, Input } from '@/components/ui/forms'
import { Text } from '@/components/ui/typography'
import type { QuestionOptionDraft } from './question-editor.utils'

interface QuestionOptionsFieldsetProps {
  idPrefix: string
  type: QuestionType
  options: QuestionOptionDraft[]
  error?: string
  onContentChange: (index: number, value: string) => void
  onToggleCorrect: (index: number, checked: boolean) => void
}

export function QuestionOptionsFieldset({
  idPrefix,
  type,
  options,
  error,
  onContentChange,
  onToggleCorrect,
}: Readonly<QuestionOptionsFieldsetProps>) {
  const isFill = type === 'FILL'
  const visibleOptions = isFill ? options.slice(0, 1) : options

  return (
    <fieldset className="space-y-2 rounded-lg border border-line-subtle p-3">
      <legend className="px-1 text-sm font-medium">{isFill ? 'Đáp án đúng' : 'Các đáp án'}</legend>
      {isFill ? null : (
        <Text size="xs" tone="muted">
          Có thể chọn một hoặc nhiều đáp án đúng.
        </Text>
      )}
      {error ? (
        <Text role="alert" size="xs" className="text-status-danger-fg">
          {error}
        </Text>
      ) : null}
      {visibleOptions.map((option, index) => {
        const letter = String.fromCodePoint(65 + index)
        return (
          /* rogym-convention-exempt: NO_NONSEMANTIC_TAGS [Answer row] */
          <div key={option.key} className="flex flex-col gap-2 sm:flex-row sm:items-center">
            <Input
              aria-label={isFill ? 'Đáp án đúng' : `Đáp án ${letter}`}
              placeholder={isFill ? 'Đáp án đúng' : `Đáp án ${letter}`}
              value={option.content}
              onChange={(event) => onContentChange(index, event.target.value)}
            />
            {isFill ? null : (
              <Checkbox
                id={`${idPrefix}-correct-${index}`}
                label="Đúng"
                checked={option.isCorrect}
                onCheckedChange={(checked) => onToggleCorrect(index, Boolean(checked))}
                className="shrink-0"
              />
            )}
          </div>
        )
      })}
    </fieldset>
  )
}
