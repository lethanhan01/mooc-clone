import { useState } from 'react'
import { Button } from '@/components/ui/Button'
import { Input } from '@/components/ui/Input'
import { Text } from '@/components/ui/Typography'
import { cn } from '@/utils/cn'

interface QuestionTopicFieldsetProps {
  idPrefix: string
  availableTopics: string[]
  selectedTopic: string
  error?: string
  onSelectTopic: (topic: string) => void
}

export function QuestionTopicFieldset({
  idPrefix,
  availableTopics,
  selectedTopic,
  error,
  onSelectTopic,
}: Readonly<QuestionTopicFieldsetProps>) {
  const [customTopic, setCustomTopic] = useState('')

  function handleAdd() {
    const trimmed = customTopic.trim()
    if (!trimmed) return
    onSelectTopic(trimmed)
    setCustomTopic('')
  }

  return (
    <fieldset className="space-y-2 rounded-lg border border-line-subtle p-3">
      <legend className="px-1 text-sm font-medium">
        Chủ đề (chọn 1) <strong aria-hidden="true" className="text-status-danger-fg">*</strong>
      </legend>
      {error ? (
        <Text role="alert" size="xs" className="text-status-danger-fg">
          {error}
        </Text>
      ) : null}
      <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2 md:grid-cols-3">
        {availableTopics.map((topicName, index) => {
          const checked = selectedTopic === topicName
          const inputId = `${idPrefix}-topic-${index}`
          return (
            <label
              key={topicName}
              htmlFor={inputId}
              className={cn(
                'flex cursor-pointer items-center gap-2 rounded-lg border px-2.5 py-2 text-sm transition-colors',
                checked
                  ? 'border-brand-primary bg-brand-primary/10 font-medium text-fg-primary'
                  : 'border-line-subtle bg-surface-card text-fg-secondary hover:bg-surface-sunken'
              )}
            >
              <input
                id={inputId}
                type="radio"
                name={`${idPrefix}-topic`}
                value={topicName}
                checked={checked}
                onChange={() => onSelectTopic(topicName)}
                className="h-4 w-4 accent-brand-primary"
              />
              <span className="truncate">{topicName}</span>
            </label>
          )
        })}
      </div>
      <div className="flex flex-col gap-2 pt-1 sm:flex-row sm:items-center">
        <Input
          id={`${idPrefix}-custom-topic`}
          aria-label="Thêm chủ đề mới"
          placeholder="Nhập chủ đề mới..."
          value={customTopic}
          onChange={(event) => setCustomTopic(event.target.value)}
        />
        <Button type="button" variant="outline" size="sm" onClick={handleAdd} className="shrink-0">
          Thêm & chọn
        </Button>
      </div>
    </fieldset>
  )
}
