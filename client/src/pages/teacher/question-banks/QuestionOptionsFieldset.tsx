import { Plus, Trash2 } from 'lucide-react'
import { Button } from '@/components/ui/Button'
import { Checkbox } from '@/components/ui/Checkbox'
import { Input } from '@/components/ui/Input'
import { Text } from '@/components/ui/Typography'
import { MAX_OPTIONS, MIN_OPTIONS, type QuestionOptionDraft } from './question-editor.utils'

interface QuestionOptionsFieldsetProps {
  idPrefix: string
  options: QuestionOptionDraft[]
  error?: string
  onContentChange: (index: number, value: string) => void
  onToggleCorrect: (index: number, checked: boolean) => void
  onAddOption: () => void
  onRemoveOption: (index: number) => void
}

export function QuestionOptionsFieldset({
  idPrefix,
  options,
  error,
  onContentChange,
  onToggleCorrect,
  onAddOption,
  onRemoveOption,
}: Readonly<QuestionOptionsFieldsetProps>) {
  return (
    <fieldset className="space-y-2 rounded-lg border border-line-subtle p-3">
      <legend className="px-1 text-sm font-medium">Các đáp án ({options.length}/{MAX_OPTIONS})</legend>
      <Text size="xs" tone="muted">
        Nhập từ {MIN_OPTIONS} đến {MAX_OPTIONS} phương án và chọn một hoặc nhiều đáp án đúng.
      </Text>
      {error ? (
        <Text role="alert" size="xs" className="text-status-danger-fg">
          {error}
        </Text>
      ) : null}
      {options.map((option, index) => {
        const letter = String.fromCodePoint(65 + index)
        return (
          <div key={option.key} className="flex flex-col gap-2 sm:flex-row sm:items-center">
            <Input
              aria-label={`Đáp án ${letter}`}
              placeholder={`Đáp án ${letter}`}
              value={option.content}
              onChange={(event) => onContentChange(index, event.target.value)}
            />
            <Checkbox
              id={`${idPrefix}-correct-${index}`}
              label="Đúng"
              checked={option.isCorrect}
              onCheckedChange={(checked) => onToggleCorrect(index, Boolean(checked))}
              className="shrink-0"
            />
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="shrink-0"
              aria-label={`Xóa đáp án ${letter}`}
              disabled={options.length <= MIN_OPTIONS}
              onClick={() => onRemoveOption(index)}
            >
              <Trash2 size={14} />
            </Button>
          </div>
        )
      })}
      <div className="pt-1">
        <Button
          type="button"
          variant="outline"
          size="sm"
          leftIcon={<Plus size={14} />}
          disabled={options.length >= MAX_OPTIONS}
          onClick={onAddOption}
        >
          Thêm đáp án
        </Button>
      </div>
    </fieldset>
  )
}
