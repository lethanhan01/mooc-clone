import { useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { Card } from '@/components/ui/data-display'
import { ButtonLink, SubmitButton } from '@/components/ui/actions'
import { Form, FormField, Select, Textarea } from '@/components/ui/forms'
import { Heading, Text } from '@/components/ui/typography'
import { useMockTeacherStore } from '@/stores/mockTeacherStore'
import type { Difficulty, QuestionType } from '@/mocks/teacher-workflow.fixtures'
import { toast } from '@/lib/toast'
import { QuestionOptionsFieldset } from './QuestionOptionsFieldset'
import { QuestionTopicFieldset } from './QuestionTopicFieldset'
import {
  DIFFICULTY_OPTIONS,
  QUESTION_TYPE_OPTIONS,
  changeQuestionTypeState,
  createOptionDrafts,
  getAvailableTopics,
  toggleOptionCorrectState,
  validateAndBuildQuestionPayload,
  type QuestionFormErrors,
} from './question-editor.utils'

export default function TeacherQuestionFormPage() {
  const { bankId = '' } = useParams()
  const navigate = useNavigate()
  const allQuestions = useMockTeacherStore((s) => s.questions)
  const addQuestion = useMockTeacherStore((s) => s.addQuestion)
  const bank = useMockTeacherStore((s) => s.banks.find((b) => b.id === bankId))

  const [type, setType] = useState<QuestionType>('SINGLE')
  const [autoPromotedMulti, setAutoPromotedMulti] = useState(false)
  const [content, setContent] = useState('')
  const [difficulty, setDifficulty] = useState<Difficulty>('EASY')
  const [topics, setTopics] = useState<string[]>([])
  const [options, setOptions] = useState(() => createOptionDrafts(undefined, 'SINGLE'))
  const [errors, setErrors] = useState<QuestionFormErrors>({})

  if (!bank) return <Text tone="muted">Không tìm thấy bộ câu hỏi.</Text>

  const availableTopics = getAvailableTopics(allQuestions, topics)

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    const { errors: nextErrors, payload } = validateAndBuildQuestionPayload({
      type,
      content,
      difficulty,
      topics,
      options,
    })
    setErrors(nextErrors)
    if (!payload) return

    addQuestion({
      bankId,
      ...payload,
    })
    toast.success('Đã thêm câu hỏi (mock)')
    navigate(`/teacher/question-banks/${bankId}`)
  }

  return (
    /* rogym-convention-exempt: NO_NONSEMANTIC_TAGS [Page stack] */
    <div className="space-y-4">
      <header>
        <Heading level={1} className="text-lg font-bold">
          Thêm câu hỏi
        </Heading>
        <Text size="sm" tone="muted">
          Bộ {bank.name}
        </Text>
      </header>

      <Card as="section" className="border border-line-subtle bg-surface-card p-4 shadow-none">
        <Form onSubmit={handleSubmit} noValidate className="space-y-3">
          <FormField id="q-type" label="Loại câu hỏi" required>
            <Select
              id="q-type"
              value={type}
              options={QUESTION_TYPE_OPTIONS}
              onValueChange={(value) => {
                const changed = changeQuestionTypeState({
                  nextType: value as QuestionType,
                  options,
                })
                setType(changed.type)
                setOptions(changed.options)
                setAutoPromotedMulti(changed.autoPromotedMulti)
                setErrors((p) => ({ ...p, options: undefined }))
              }}
            />
          </FormField>
          <FormField id="q-content" label="Nội dung câu hỏi" error={errors.content} required>
            <Textarea
              id="q-content"
              value={content}
              onChange={(e) => {
                setContent(e.target.value)
                setErrors((p) => ({ ...p, content: undefined }))
              }}
              rows={3}
            />
          </FormField>
          <FormField id="q-diff" label="Độ khó" required>
            <Select
              id="q-diff"
              value={difficulty}
              options={DIFFICULTY_OPTIONS}
              onValueChange={(value) => setDifficulty(value as Difficulty)}
            />
          </FormField>

          <QuestionTopicFieldset
            idPrefix="create-q"
            availableTopics={availableTopics}
            selectedTopics={topics}
            error={errors.topic}
            onToggleTopic={(topicName, checked) => {
              setTopics((prev) =>
                checked
                  ? prev.includes(topicName)
                    ? prev
                    : [...prev, topicName]
                  : prev.filter((item) => item !== topicName)
              )
              setErrors((p) => ({ ...p, topic: undefined }))
            }}
            onAddTopic={(newTopic) => {
              setTopics((prev) => (prev.includes(newTopic) ? prev : [...prev, newTopic]))
              setErrors((p) => ({ ...p, topic: undefined }))
            }}
          />

          <QuestionOptionsFieldset
            idPrefix="create-q"
            type={type}
            options={options}
            error={errors.options}
            onContentChange={(index, value) => {
              setOptions((prev) => prev.map((item, i) => (i === index ? { ...item, content: value } : item)))
              setErrors((p) => ({ ...p, options: undefined }))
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
              setErrors((p) => ({ ...p, options: undefined }))
            }}
          />

          <footer className="flex flex-wrap gap-2">
            <SubmitButton>Lưu câu hỏi</SubmitButton>
            <ButtonLink to={`/teacher/question-banks/${bankId}`} variant="outline" size="md">
              Hủy
            </ButtonLink>
          </footer>
        </Form>
      </Card>
    </div>
  )
}
