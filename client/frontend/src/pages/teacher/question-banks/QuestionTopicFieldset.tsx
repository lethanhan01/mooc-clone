import { useState } from 'react'
import { Button } from '@/components/ui/actions'
import { Checkbox, Input } from '@/components/ui/forms'
import { Text } from '@/components/ui/typography'

interface QuestionTopicFieldsetProps {
  idPrefix: string
  availableTopics: string[]
  selectedTopics: string[]
  error?: string
  onToggleTopic: (topic: string, checked: boolean) => void
  onAddTopic: (topic: string) => void
}

export function QuestionTopicFieldset({
  idPrefix,
  availableTopics,
  selectedTopics,
  error,
  onToggleTopic,
  onAddTopic,
}: Readonly<QuestionTopicFieldsetProps>) {
  const [customTopic, setCustomTopic] = useState('')

  function handleAdd() {
    const trimmed = customTopic.trim()
    if (!trimmed) return
    onAddTopic(trimmed)
    setCustomTopic('')
  }

  return (
    <fieldset className="space-y-2 rounded-lg border border-line-subtle p-3">
      <legend className="px-1 text-sm font-medium">
        Chủ đề <strong aria-hidden="true" className="text-status-danger-fg">*</strong>
      </legend>
      {error ? (
        <Text role="alert" size="xs" className="text-status-danger-fg">
          {error}
        </Text>
      ) : null}
      {/* rogym-convention-exempt: NO_NONSEMANTIC_TAGS [Topic checkbox grid] */}
      <div className="grid grid-cols-1 gap-1 sm:grid-cols-2 md:grid-cols-3">
        {availableTopics.map((topicName, index) => (
          <Checkbox
            key={topicName}
            id={`${idPrefix}-topic-${index}`}
            label={topicName}
            checked={selectedTopics.includes(topicName)}
            onCheckedChange={(checked) => onToggleTopic(topicName, Boolean(checked))}
          />
        ))}
      </div>
      {/* rogym-convention-exempt: NO_NONSEMANTIC_TAGS [Custom topic add row] */}
      <div className="flex flex-col gap-2 pt-1 sm:flex-row sm:items-center">
        <Input
          id={`${idPrefix}-custom-topic`}
          aria-label="Thêm chủ đề mới"
          placeholder="Thêm chủ đề khác..."
          value={customTopic}
          onChange={(event) => setCustomTopic(event.target.value)}
        />
        <Button type="button" variant="outline" size="sm" onClick={handleAdd} className="shrink-0">
          Thêm chủ đề
        </Button>
      </div>
    </fieldset>
  )
}
