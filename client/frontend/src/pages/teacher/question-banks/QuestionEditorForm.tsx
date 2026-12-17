import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Badge, Card } from '@/components/ui/data-display'
import { ButtonLink, SubmitButton } from '@/components/ui/actions'
import { Form, FormField, Select, Textarea } from '@/components/ui/forms'
import { Heading, Text } from '@/components/ui/typography'
import { toast } from '@/lib/toast'
import type { CreateQuestionRequest, QuestionBankDto, QuestionResponse } from '@/types'
import { QuestionOptionsFieldset } from './QuestionOptionsFieldset'
import { QuestionTopicFieldset } from './QuestionTopicFieldset'
import {
  DIFFICULTY_OPTIONS,
  QUESTION_TYPE_OPTIONS,
  changeQuestionTypeState,
  createOptionDrafts,
  getAvailableTopics,
  parseTopicList,
  toEditorDifficulty,
  toEditorQuestionType,
  toggleOptionCorrectState,
  validateAndBuildQuestionPayload,
  type EditorDifficulty,
  type EditorQuestionType,
  type QuestionFormErrors,
} from './question-editor.utils'

export interface QuestionEditorFormProps {
  mode: 'create' | 'edit'
  bank: QuestionBankDto
  allQuestions: QuestionResponse[]
  initialQuestion?: QuestionResponse
  isSubmitting: boolean
  onSubmitPayload: (payload: CreateQuestionRequest) => Promise<unknown>
}

/** Form thêm/sửa câu hỏi dùng chung cho cả Create và Edit trong Ngân hàng đề. */
export function QuestionEditorForm({
  mode,
  bank,
  allQuestions,
  initialQuestion,
  isSubmitting,
  onSubmitPayload,
}: Readonly<QuestionEditorFormProps>) {
  const navigate = useNavigate()
  const isEdit = mode === 'edit'
  const initType = toEditorQuestionType(initialQuestion?.questionType)

  const [type, setType] = useState<EditorQuestionType>(initType)
  const [autoPromotedMulti, setAutoPromotedMulti] = useState(false)
  const [content, setContent] = useState(initialQuestion?.content ?? '')
  const [difficulty, setDifficulty] = useState<EditorDifficulty>(() =>
    toEditorDifficulty(initialQuestion?.difficulty)
  )
  const [topics, setTopics] = useState<string[]>(() =>
    initialQuestion?.topic ? parseTopicList(initialQuestion.topic) : []
  )
  const [options, setOptions] = useState(() => createOptionDrafts(initialQuestion?.options, initType))
  const [errors, setErrors] = useState<QuestionFormErrors>({})

  const availableTopics = getAvailableTopics(allQuestions, topics)
  const idPrefix = isEdit ? 'edit-q' : 'create-q'

  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault()
    const { errors: nextErrors, payload } = validateAndBuildQuestionPayload({
      type,
      content,
      difficulty,
      topics,
      options,
    })
    setErrors(nextErrors)
    if (!payload) return

    try {
      await onSubmitPayload({
        bankId: bank.id,
        topic: payload.topic,
        difficulty: payload.difficulty,
        questionType: payload.type,
        content: payload.content,
        options: payload.options.map((opt, idx) => ({
          content: opt.content,
          position: idx + 1,
          isCorrect: opt.isCorrect,
        })),
      })
      toast.success(isEdit ? 'Đã cập nhật câu hỏi' : 'Đã thêm câu hỏi vào ngân hàng câu hỏi')
      navigate(`/teacher/question-banks/${bank.id}`)
    } catch (err) {
      toast.error(err instanceof Error ? err.message : isEdit ? 'Không thể cập nhật câu hỏi' : 'Không thể lưu câu hỏi')
    }
  }

  const typeField = (
    <FormField id="q-type" label="Loại câu hỏi" required>
      <Select
        id="q-type"
        value={type}
        options={QUESTION_TYPE_OPTIONS}
        onValueChange={(value) => {
          const changed = changeQuestionTypeState({ nextType: value as EditorQuestionType, options })
          setType(changed.type)
          setOptions(changed.options)
          setAutoPromotedMulti(changed.autoPromotedMulti)
          setErrors((prev) => ({ ...prev, options: undefined }))
        }}
      />
    </FormField>
  )

  const contentField = (
    <FormField id="q-content" label="Nội dung câu hỏi" error={errors.content} required>
      <Textarea
        id="q-content"
        value={content}
        rows={3}
        onChange={(event) => {
          setContent(event.target.value)
          setErrors((prev) => ({ ...prev, content: undefined }))
        }}
      />
    </FormField>
  )

  return (
    <div className="space-y-4">
      <header className="flex flex-wrap items-center gap-2">
        <Heading level={1} className="text-lg font-bold">
          {isEdit ? 'Chi tiết câu hỏi' : 'Thêm câu hỏi'}
        </Heading>
        {isEdit ? (
          <>
            <Badge tone="info" size="sm">
              {type}
            </Badge>
            <Badge tone="neutral" size="sm">
              {difficulty}
            </Badge>
          </>
        ) : null}
      </header>
      <Text size="sm" tone="muted">
        {isEdit ? `${bank.name} · sửa nội dung câu hỏi và đáp án rồi lưu.` : `Bộ ${bank.name}`}
      </Text>

      <Card as="section" className="border border-line-subtle bg-surface-card p-4 shadow-none">
        <Form onSubmit={(e) => void handleSubmit(e)} noValidate className="space-y-3">
          {isEdit ? contentField : typeField}
          {isEdit ? typeField : contentField}

          <FormField id="q-diff" label="Độ khó" required>
            <Select
              id="q-diff"
              value={difficulty}
              options={DIFFICULTY_OPTIONS}
              onValueChange={(value) => setDifficulty(value as EditorDifficulty)}
            />
          </FormField>

          <QuestionTopicFieldset
            idPrefix={idPrefix}
            availableTopics={availableTopics}
            selectedTopics={topics}
            error={errors.topic}
            onToggleTopic={(topicName, checked) => {
              setTopics((prev) =>
                checked ? (prev.includes(topicName) ? prev : [...prev, topicName]) : prev.filter((item) => item !== topicName)
              )
              setErrors((prev) => ({ ...prev, topic: undefined }))
            }}
            onAddTopic={(newTopic) => {
              setTopics((prev) => (prev.includes(newTopic) ? prev : [...prev, newTopic]))
              setErrors((prev) => ({ ...prev, topic: undefined }))
            }}
          />

          <QuestionOptionsFieldset
            idPrefix={idPrefix}
            type={type}
            options={options}
            error={errors.options}
            onContentChange={(index, value) => {
              setOptions((prev) => prev.map((item, i) => (i === index ? { ...item, content: value } : item)))
              setErrors((prev) => ({ ...prev, options: undefined }))
            }}
            onToggleCorrect={(index, checked) => {
              const toggled = toggleOptionCorrectState({
                options,
                index,
                checked,
                currentType: type,
                autoPromotedMulti,
              })
              setOptions(toggled.options)
              setType(toggled.nextType)
              setAutoPromotedMulti(toggled.nextAutoPromotedMulti)
              setErrors((prev) => ({ ...prev, options: undefined }))
            }}
          />

          <footer className="flex flex-wrap gap-2">
            <SubmitButton loading={isSubmitting}>{isEdit ? 'Lưu chỉnh sửa' : 'Lưu câu hỏi'}</SubmitButton>
            <ButtonLink to={`/teacher/question-banks/${bank.id}`} variant="outline" size="md">
              {isEdit ? 'Quay lại ngân hàng' : 'Hủy'}
            </ButtonLink>
          </footer>
        </Form>
      </Card>
    </div>
  )
}
